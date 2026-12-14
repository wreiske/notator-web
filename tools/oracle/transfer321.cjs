// Reconstruct 3.21's writes and gate entries independently of safe sends.
// The verification trace can have missing or duplicate F7 bytes. It is
// never submitted to the normal MIDI sender or to a real device.
const { keys, cases, generate, input } = require("./bulk321.cjs");
const { dumpCommands } = require("../../lib/midi/bulk-transfer.ts");
const {
  transferBytes,
  readTransferCapture,
} = require("../../lib/midi/transfer-bytes.ts");
const { transferCheck } = require("../../lib/midi/transfer-check.ts");
const { sendSerialDump } = require("../../lib/midi/serial-dump.ts");
const { song } = require("./launch321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process");
// c/r = continue/restart, e = EOX, q = long count, z = zero count.
// s substitutes a two-byte payload, l breaks adjacency with the payload
// (leading wait or intervening controller), d ends after the first wait.
const fixtures = [
  "cc",
  "cr",
  "rc",
  "rr",
  "cq",
  "rq",
  "sc",
  "sr",
  "cs",
  "rs",
  "cl",
  "rl",
  "lc",
  "lr",
  "ce",
  "re",
  "cd",
  "rd",
  "ec",
  "er",
  "cz",
  "rz",
];
const receive = Buffer.concat([
  Buffer.alloc(1600, 254),
  Buffer.from([144, 48, 67]),
  Buffer.alloc(350, 254),
  Buffer.from([192, 23]),
  Buffer.alloc(250, 254),
  Buffer.from([240, 125, 247]),
]);
async function source(name, scale) {
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    while (d.arrangeEntries().length > 1) d.deleteArrangeEntry(1);
    d.setInputHandling({
      ...d.inputHandling(),
      sysexThru: false,
      thruModeByte: 0,
    });
    d.setSongFlags({ ...d.songFlags(), midiClockTxOff: true });
    d.createTrack(1, 0);
    const command = (tick, key, n) =>
      assert(
        d.addSysexHandshake(
          1,
          0,
          tick,
          key === "e"
            ? { kind: "waitEox", timeoutUnits: 128 }
            : {
                kind: key === "r" ? "waitBytesRestart" : "waitBytesContinue",
                count: key === "z" ? 0 : n,
              },
        ) >= 0,
      );
    const add = (tick, n, k = 5) =>
      assert(d.addSysexPacket(1, 0, tick, [125, n, 6, 7, 8].slice(0, k)) >= 0);
    if (name[0] === "l") command(2, name[1], 3);
    add(6, 40, name[0] === "s" ? 2 : 5);
    if (name[0] === "s") command(13, name[1], 3);
    else if (name[0] !== "l") command(13, name[0], 3);
    if (name[1] === "l") d.insertEvent(1, 0, 11, 17, 11, 55, 0);
    if (name[1] !== "d") {
      add(192, 50, name[1] === "s" ? 2 : 5);
      if ("rczeq".includes(name[1]))
        command(204, name[1], name[1] === "q" ? 8 : 2);
      add(302, 60);
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

function observed(path) {
  const bytes = [];
  let inside = false;
  for (const line of fs.readFileSync(path, "utf8").trim().split("\n")) {
    const v = parseInt(line.split(" ")[1], 16);
    if (v >= 248) continue;
    if (v >= 128) inside = v === 240;
    if (inside || v === 247) bytes.push(v);
  }
  return bytes;
}
function gateTrace(rows) {
  const gates = [];
  let waiting = false;
  for (const row of rows) {
    const { branch, value, processed } = row;
    if (branch === "byteDone") waiting = false;
    if (branch === "bytes" && !waiting) {
      gates.push([branch, value, processed]);
      waiting = true;
    }
    if (branch === "eox" || branch === "ignore")
      gates.push([branch, value, processed]);
  }
  assert(!waiting);
  return gates;
}
function original(steps, plan, scale) {
  const bytes = [],
    gates = [],
    parts = [];
  for (const [k, { action: a, eventIndex, tick }] of plan.entries()) {
    const event = steps[k];
    assert.equal(event.eventIndex, eventIndex);
    switch (a.kind) {
      case "payload":
        if (a.start) bytes.push(240);
        bytes.push(...event.message.data);
        if (a.end) bytes.push(247);
        break;
      case "bytes":
        gates.push(["bytes", a.count, tick * scale]);
        if (a.count) parts.push({ at: bytes.length, count: a.count });
        if (a.trailingEox) bytes.push(247);
        if (a.readsEnd) {
          if (a.restart) bytes.push(240);
          bytes.push(...plan[k].endData);
        }
        break;
      case "eox":
        gates.push(["eox", a.budget, tick * scale]);
        if (a.budget) parts.push({ at: bytes.length, count: 0 });
        break;
      case "ignore":
        gates.push(["ignore", a.count, tick * scale]);
        break;
      case "skipped":
        break;
      default:
        assert.fail("Unknown trace step");
    }
  }
  return { bytes, gates, parts };
}

// Use real duplex Web Streams and supply a successful reply at each
// observed gate. Also check the outgoing prefix at that exact boundary,
// before sending the final byte of a fragmented reply.
async function duplex(commands, expected, parts) {
  const sent = [];
  let reader,
    index = 0;
  const port = {
    open: async (options) => assert.equal(options.baudRate, 31250),
    close: async () => {},
    readable: new ReadableStream({
      start(c) {
        reader = c;
      },
    }),
    writable: new WritableStream({
      async write(chunk) {
        sent.push(...chunk);
        const gate = parts[index];
        if (!gate) return;
        assert(sent.length <= gate.at);
        if (sent.length !== gate.at) return;
        assert.deepEqual(sent, expected.slice(0, gate.at));
        index++;
        const reply = gate.count
          ? Array.from({ length: gate.count }, (_, n) => n + 1)
          : [240, 125, 247];
        reader.enqueue(Uint8Array.from([254, ...reply.slice(0, -1), 248]));
        await new Promise(setImmediate);
        reader.enqueue(Uint8Array.of(reply.at(-1)));
      },
    }),
  };
  await sendSerialDump(commands, () => {}, new AbortController().signal, {
    requestPort: async () => port,
  });
  assert.equal(index, parts.length);
  assert.deepEqual(sent, expected);
  assert(!port.readable.locked && !port.writable.locked);
}

async function compare(folder, file, counts) {
  assert.deepEqual(fs.readFileSync(folder + ".SON"), file);
  const doc = await openSonDocument(file);
  try {
    const steps = doc.extractBulkDump(1, 0),
      streams = doc.reassembleSysexStreams(1, 0),
      plan = doc.atariDumpPlan(1, 0);
    const { bytes, gates, parts } = original(
      steps,
      plan,
      doc.songData().fileTickScale,
    );
    const ref = observed(join(folder, "midi.txt"));
    const log = JSON.parse(fs.readFileSync(join(folder, "setup.json")));
    assert.deepEqual(bytes, ref);
    assert.deepEqual(gates, gateTrace(log));
    const check = (choice) => transferCheck(steps, streams, plan, choice);
    const all = check("all"),
      missing = check("none");
    if (ref.length) {
      const capture = readTransferCapture(
        fs.readFileSync(join(folder, "midi.txt")),
        true,
      );
      assert.deepEqual(Array.from(capture), ref);
    }
    for (const result of [all, missing]) {
      const preview = transferBytes(steps, streams, plan, result);
      assert.deepEqual(Array.from(preview.original), ref);
      assert.equal(preview.browser?.length, result.web?.bytes);
    }
    assert.equal(all.original.bytes, ref.length);
    assert.equal(missing.original.bytes, ref.length);
    assert.equal(
      all.original.timeouts,
      gates.filter(([kind, count]) => kind === "eox" && !count).length,
    );
    assert.equal(
      missing.original.timeouts,
      parts.length + all.original.timeouts,
    );
    if (
      all.web &&
      !all.web.stopped &&
      // Low EOX windows exist only on the web. There is no original
      // successful reply gate at which to feed an adapter a response.
      !all.original.immediate &&
      !all.original.short &&
      !all.original.skipped &&
      !all.original.readsEnd &&
      !plan.some(({ action: a }) => a.trailingEox)
    ) {
      await duplex(dumpCommands(steps, streams), ref, parts);
      counts.duplex++;
      counts.replies += parts.length;
      if (all.serial) counts.splits++;
    }
    assert.deepEqual(Buffer.from(doc.toBytes()), file);
    counts.runs++;
    counts.bytes += ref.length;
    counts.gates += gates.length;
    counts.timeouts += log.filter((e) => e.branch.endsWith("Timeout")).length;
    counts.short += all.original.short;
    counts.orphan += all.original.readsEnd;
  } finally {
    doc.close();
  }
}

async function main() {
  const [root, mode] = process.argv.slice(2);
  assert(root && ["record", "compare", "bulk"].includes(mode));
  if (mode === "record") fs.mkdirSync(root);
  const counts = {
    runs: 0,
    bytes: 0,
    gates: 0,
    timeouts: 0,
    short: 0,
    orphan: 0,
    duplex: 0,
    replies: 0,
    splits: 0,
  };
  const check = async (key, bytes, stream) => {
    const folder = join(root, key);
    if (mode === "record") {
      for (const [suffix, value] of [
        [".SON", bytes],
        [".bin", stream],
        [".json", keys],
      ])
        fs.writeFileSync(folder + suffix, value, { flag: "wx" });
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          folder + ".SON",
          "--work",
          folder,
          "--input",
          folder + ".bin",
          "--editor",
          folder + ".json",
          "--seconds",
          "5",
        ],
        { env: { ...process.env, ORACLE_BULK: "1" }, stdio: "pipe" },
      );
    } else {
      assert.deepEqual(fs.readFileSync(folder + ".bin"), stream);
      assert.equal(fs.readFileSync(folder + ".json", "utf8"), keys);
      try {
        await compare(folder, bytes, counts);
      } catch (e) {
        console.error(key);
        throw e;
      }
    }
  };
  if (mode === "bulk") {
    for (const [name, s] of Object.entries(cases))
      await check(name, await generate(s), input(s));
  } else
    for (const key of fixtures)
      for (const scale of [1, 2])
        await check(key + "-" + scale, await source(key, scale), receive);
  if (mode !== "record") console.log(counts);
}
if (require.main === module) void main();
module.exports = { source, original, compare, gateTrace, receive };
