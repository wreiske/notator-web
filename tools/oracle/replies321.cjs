// Probe the ST serial input parser using only generated MIDI files.
const {
  keys,
  record,
  generate,
  input,
  serial,
  replay,
} = require("./bulk321.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const sx = [240, 125, 10, 11, 247],
  note = [144, 37, 71];
const cases = {};
const eox = (reply) => ({ reply, eox: 128 });
const probes = {
  packet: { reply: sx, restart: 5 },
  packet4: { reply: sx, restart: 4 },
  bridge: { reply: sx, continue: 5, second: [192, 9], after: 420 },
  interleaved: { reply: [240, 125, 248, 12, 254, 247], continue: 4 },
  standalone: { reply: [247], restart: 1 },
  chained: { reply: [...sx, ...sx], restart: 9 },
  syxDrop: { reply: sx, ignore: 5, restart: 6 },
  quarter: { reply: [241, 1], restart: 2, ignore: 2 },
  position: { reply: [242, 0, 0], restart: 3, ignore: 4 },
  songSelect: { reply: [243, 1], restart: 1, ignore: 3 },
  tune: { reply: [246], restart: 1, ignore: 3 },
  clock: { reply: [248, 254, 248, 254], restart: 1, ignore: 2 },
  channel: { reply: note, ignore: 1, restart: 3 },
  bareData: { reply: [9, 8, 7], ignore: 3, restart: 3 },
  end: eox(sx),
  bareEnd: eox([247]),
  open: eox(sx.slice(0, -1)),
  interrupted: eox([240, 125, ...note]),
  interruptedOne: eox([240, ...note]),
  nested: eox([240, 125, 240, 125]),
  ordinary: eox(note),
  realtime: eox([240, 125, 248, 254]),
  timeCode: eox([240, 125, 241, 2]),
  afterEnd: eox([...sx, ...note]),
};
const initial = new Set(Object.keys(probes));
// Different channel statuses and reply lengths after the first capture.
// Every sample is directed to Hatari's file input.
for (const status of [0x80, 0x91, 0xa4, 0xb7, 0xc0, 0xdc, 0xef]) {
  const msg = [status, 42, ...((status & 0xe0) === 0xc0 ? [] : [27])];
  probes["channel" + status] = {
    reply: [...msg, 247],
    ignore: 2,
    continue: msg.length + 1,
  };
  probes["interrupt" + status] = eox([240, 125, 254, ...msg]);
}
Object.assign(probes, {
  before: { reply: [241, 0, ...sx], restart: 5 },
  both: { reply: [240, 125, 247, 192, 2], restart: 5 },
  gap: {
    reply: [240, 125, 247],
    second: [247, 1, 2, 3],
    after: 1300,
    restart: 5,
  },
  inTime: {
    reply: [240, 125, 247],
    second: [240, 2, 247],
    after: 1600,
    continue: 4,
  },
  withStatus: eox([240, 125, 243, 4, 247]),
  interruptAfterClock: eox([240, 248, 125, 248, 192, 1]),
  joined: eox([240, 125, 1, 240, 77, 247]),
  endAfterClock: eox([248, 247]),
});
for (const scale of [1, 2])
  for (const [key, s] of Object.entries(probes))
    cases[key + "_" + scale] = { ...s, scale };
const {
  parseReplies,
  transferCheck,
} = require("../../lib/midi/transfer-check.ts");
const { stReplyByte } = require("../../lib/midi/bulk-transfer.ts");
async function compare(path, s, counts) {
  const src = await generate(s);
  assert.deepEqual(fs.readFileSync(path + ".SON"), src);
  assert.deepEqual(fs.readFileSync(path + ".bin"), input(s));
  assert.equal(fs.readFileSync(path + ".json", "utf8"), keys);
  const d = await openSonDocument(src);
  try {
    const trace = JSON.parse(fs.readFileSync(join(path, "setup.json")));
    const branch = (k) => trace.filter((e) => e.branch === k);
    const originalIn = [...s.reply, ...(s.second || [])];
    const read = serial(join(path, "input.txt"));
    assert.deepEqual(
      read.map((p) => p.byte),
      originalIn.filter((b) => b !== 254),
    );
    const entered = trace.filter(
      (e) => e.branch === "status" || e.branch === "data",
    );
    assert.deepEqual(
      entered.map((e) => e.input),
      originalIn.filter(stReplyByte),
    );
    const dropped = trace.filter(
      (e) => e.branch === "dropStatus" || e.branch === "dropData",
    );
    const discard = s.ignore ?? 0;
    assert.equal(dropped.length, Math.min(discard, entered.length));
    const count = s.restart ?? s.continue ?? 0;
    for (const [i, r] of entered.entries()) {
      assert.equal(r.branch, r.input >= 128 ? "status" : "data");
      assert.equal(r.count, (count - i) & 65535);
      assert.equal(r.discard, Math.max(0, discard - i));
      if (i < discard) assert.equal(dropped[i].discard, discard - i);
    }
    const timed = trace.filter((e) => e.branch.endsWith("Timeout"));
    const eox = s.eox !== undefined;
    const done = branch(eox ? "eoxDone" : "byteDone");
    assert.equal(done.length, 1);
    const typed = parseReplies(
      originalIn.map((b) => b.toString(16).padStart(2, "0")).join(" "),
    );
    assert.equal(typed.error, undefined);
    const reply = typed.rows[0];
    assert.equal(reply.counted, entered.length);
    if (eox) {
      assert.equal(branch("eox").length, 1);
      assert.equal(done[0].waiting, timed.length);
      assert.equal(timed.length, Number(!reply.interrupted && !reply.f7));
      const end = branch("end").find((e) => e.waiting);
      if (reply.interrupted) assert(end && end.input !== 247);
      else if (reply.f7) assert.equal(end.input, 247);
      else assert(!end);
    } else {
      assert.equal(branch("bytes")[0].count, count);
      assert.equal(done[0].count, Math.max(0, count - entered.length));
      assert.equal(timed.length, Number(reply.counted < count));
    }
    const steps = d.extractBulkDump(1, 0);
    const live = transferCheck(
      steps,
      d.reassembleSysexStreams(1, 0),
      d.atariDumpPlan(1, 0),
      typed.rows,
    );
    assert.equal(live.original.timeouts, timed.length);
    assert.equal(live.original.waits, 1);
    assert(live.web, live.error);
    const track = d.patternTracks(1)[0];
    const origin = serial(join(path, "midi.txt")).find(
      (v) => v.byte === 240,
    ).time;
    const arrivals = read.map((v) => ({
      ...v,
      time: v.time - origin + 6000 / 384,
    }));
    const { writes, timeout } = replay(track.events, arrivals);
    assert.equal(Number(timeout), live.web.stopped);
    assert.equal(Number(timeout), eox ? Number(!reply.f7) : timed.length);
    const expected = wire(join(path, "midi.txt"))
      .messages.filter((p) => p.bytes[0] === 240)
      .flatMap((p) => p.bytes);
    assert.deepEqual(
      expected,
      track.events
        .filter((e) => e.type === "sysex")
        .flatMap((e) => Array.from(e.data)),
    );
    assert.equal(expected.length, live.original.bytes);
    const sent = writes.flatMap((e) => e.bytes);
    assert.equal(sent.length + Number(live.web.close), live.web.bytes);
    assert.deepEqual(sent, expected.slice(0, sent.length));
    if (!timeout) assert.equal(sent.length, expected.length);
    if (!timeout && !eox) {
      const unlock = arrivals.filter((r) => stReplyByte(r.byte))[count - 1];
      assert(Math.abs(writes[1].time - unlock.time) < 0.001);
    }
    assert.deepEqual(Buffer.from(d.toBytes()), src);
    counts.runs++;
    counts.counted += entered.length;
    counts.dropped += dropped.length;
    counts.raw += originalIn.length;
    counts.atariTimeout += timed.length;
    counts.webTimeout += Number(timeout);
    counts.eox += Number(eox);
    counts.interrupted += Number(reply.interrupted);
    counts.extraStop += Number(timeout && !timed.length);
    counts.sent += expected.length;
  } finally {
    d.close();
  }
}
async function main() {
  const [dir, cmd, ...names] = process.argv.slice(2);
  const ids =
    names.length === 1 && names[0] === "initial"
      ? Object.keys(cases).filter((key) => initial.has(key.split("_")[0]))
      : names.length
        ? names
        : Object.keys(cases);
  if (cmd === "list") return console.log(ids.join(" "));
  assert(dir && ["record", "compare"].includes(cmd));
  fs.mkdirSync(dir, { recursive: true });
  const counts = {
    runs: 0,
    raw: 0,
    counted: 0,
    dropped: 0,
    atariTimeout: 0,
    webTimeout: 0,
    eox: 0,
    interrupted: 0,
    extraStop: 0,
    sent: 0,
  };
  for (const key of ids) {
    assert(Object.hasOwn(cases, key));
    try {
      const path = join(dir, key),
        s = cases[key];
      if (cmd === "record") {
        await record(path, s, "replies");
        console.log(key);
      } else await compare(path, s, counts);
    } catch (e) {
      console.error(key);
      throw e;
    }
  }
  if (cmd === "compare") console.log(counts);
}
if (require.main === module) void main();
module.exports = { cases };
