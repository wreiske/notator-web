// Exercise the actual 3.21 RMG faders. The Atari writes to a virtual output only.
// The three input registers at C:178c6 are independent of the saved six-byte records.
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { plan } = require("./gesture321.cjs");
const select = "28 @65 302,124 l L @44 50 @80 @730 ";
const stop = " @38 114 @64 462,372 l L @70 c";
const hold = "57 @52 ",
  play = "112 @26 " + hold;
const change = "86,106 l L @23 ",
  port = "42,142 l L @23 ";
const number = "238,106 l L @23 ",
  group = "14,348 l L @23 76,348 l L @25 ";
const remove = "318,142 l L @48 350,230 l L @65 ";
function drag(x = 76, y = 300) {
  return `${x},206 l @10 ${x},234 @14 ${x},270 @12 ${x},${y} @14 L @28 `;
}
const up = "76,278 l @10 76,246 @12 76,218 @10 L @26 ";
const sweep = drag() + drag(138, 284) + drag(46, 314);
const cases = {};
function add(name, actions, options = {}) {
  cases[name] = { actions: select + actions + stop, ...options };
}
for (const [name, step] of [
  ["key", -1],
  ["volume", 0],
  ["program", 1],
  ["pressure", 2],
  ["bend", 3],
  ["one", 4],
  ["two", 5],
  ["three", 6],
  ["four", 7],
]) {
  const load = step < 0 ? "86,106 r R @23 " : change.repeat(step);
  add(name, load + hold + sweep);
  add(name + "Play", load + play + drag(), { play: true });
}
for (let p = 1; p <= 5; p++)
  add("port" + p, port.repeat(p) + hold + drag(), { port: p });
add("up", hold + drag() + drag(46) + up);
add("programUp", change + hold + drag() + up);
add("controller", hold + drag() + number + drag());
add("switch", hold + drag() + change + drag());
add("number", hold + "18,332 l L @20 44,332 r R @22 " + drag());
add("copy", hold + drag() + "444,142 l L @28 ");
add("link", group + hold + drag());
add("clip", hold + drag() + group + up);
add("linkPlay", group + play + drag(), { play: true });
add("snapshot", drag() + "10,366 r R @65 " + up + hold + "10,366 l L @38 ", {
  skip: 6,
});
add("free", drag(), { skip: 3 });
add("ready", drag() + hold + "14,332 r R @35 ", { skip: 3 });
add("recall", "10,366 r R @65 " + hold + "10,366 l L @38 ");
add("readyPlay", drag() + play + drag(138), { skip: 3, play: true });
add("alternate", hold + drag() + number + drag() + "238,106 r R @24 " + drag());
add("revisit", hold + drag() + change + drag() + "86,106 r R @23 " + drag());
add("secondUser", change.repeat(4) + hold + drag() + change + drag());
add("userUp", change.repeat(4) + hold + drag() + up);
for (let bank = 1; bank <= 4; bank++) {
  const load = change.repeat(bank + 3);
  add(
    "knob" + bank,
    load +
      hold +
      "78,180 l L @36 78,180 l L @36 78,180 r R @26 138,180 l L @25 ",
  );
}
for (const [name, gesture, erase] of [
  ["dubbing", hold + drag(76, 292)],
  ["twoMoves", hold + drag(76, 292) + drag(138)],
  ["delete", drag(76, 292) + remove, 2],
  ["replace", hold + drag(76, 292) + remove, 2],
  ["second", hold + drag(76, 292) + drag(138) + remove, 4],
  ["linked", group + hold + drag(76, 292) + remove, 2],
  ["timed", play + drag(76, 292) + remove, 2],
]) {
  add(name, gesture, {
    prior: true,
    erase,
    skip: name === "delete" ? 3 : 0,
    play: name === "timed",
  });
}

for (const [instrument, selector] of [
  ["Volume", ""],
  ["Program", change],
  ["Knob", change.repeat(4)],
  ["Linked", group],
]) {
  for (const mode of [1, 5]) {
    add("time" + instrument + mode, selector + play + drag(), {
      prior: true,
      play: true,
      mode,
    });
  }
}

const slot = 33;
function block(bytes) {
  const start = bytes.readUInt32BE(1024 + slot * 4);
  if (start === bytes.readUInt32BE(1024)) return Buffer.alloc(0);
  assert(start >= 0x1d40 && bytes[start + 2] === 44);
  let end = start + 44;
  while (
    end + 6 <= bytes.length &&
    ![0x7fffffff, 0x000fffff].includes(bytes.readUInt32BE(end))
  )
    end += 6;
  assert(end + 6 <= bytes.length);
  return bytes.subarray(start, end);
}
async function source(scale, prior) {
  const d = await newSonDocument();
  try {
    if (scale === 2) d.setHiRes1536(true);
    d.setArrangeMode(false);
    d.setTransport({
      ...d.songData().transport,
      cycle: false,
      countInTicks: 0,
      midiClick: false,
      playClick: false,
      leftLocator: 0,
      rightLocator: 384,
    });
    d.setInputHandling({
      ...d.inputHandling(),
      thruModeByte: 255,
      sysexThru: true,
    });
    if (prior)
      d.setTrackNotes(1, 1, [
        { start: 0, end: 48, key: 65, velocity: 60 },
        { start: 65, end: 85, key: 67, velocity: 68 },
        { start: 112, end: 136, key: 71, velocity: 75 },
      ]);
    const bytes = Buffer.from(d.toBytes());
    if (prior) {
      const b = block(bytes);
      assert.equal(b.length, 44 + 36);
      b[3] = 0;
      b.write("** OK **", 22, "ascii");
      // CC7 on ch3 and ch5, CC8 on ch3, two changes on ch3 plus a real note pair.
      Buffer.from(
        "07b01e00680207b01e008c0408b01e004a0207b01e124202",
        "hex",
      ).copy(b, 44);
    }
    return bytes;
  } finally {
    d.close();
  }
}

async function run() {
  const [path, mode, ...filter] = process.argv.slice(2);
  assert(
    path && ["record", "compare"].includes(mode),
    "Use faders321.cjs DIR record|compare [keys...]",
  );
  const dir = resolve(path);
  mkdirSync(dir, { recursive: true });
  const stats = { sessions: 0, moves: 0, events: 0, messages: 0, errors: 0 };
  for (const scale of [1, 2])
    for (const [name, p] of Object.entries(cases)) {
      const key = name + scale;
      if (filter.length && !filter.includes(key)) continue;
      const file = join(dir, key),
        song = await source(scale, p.prior);
      if (p.mode !== undefined) block(song)[4] = 4;
      const steps = plan({
        actions: p.actions.trim().replace(/\s+/g, " "),
        capture: false,
      });
      const last = JSON.parse(steps).at(-1)[0];
      for (const [suffix, data] of [
        [".SON", song],
        [".json", Buffer.from(steps)],
        [".bin", Buffer.alloc(180, 254)],
      ]) {
        if (mode === "record")
          writeFileSync(file + suffix, data, { flag: "wx" });
        else assert.deepEqual(readFileSync(file + suffix), data, key + suffix);
      }
      if (mode === "record") {
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            file + ".SON",
            "--input",
            file + ".bin",
            "--editor",
            file + ".json",
            "--work",
            file,
            "--seconds",
            String(Math.ceil((last + 220) / 71)),
            "--faders",
            ...(p.mode === undefined
              ? []
              : ["--record-ticks", "--quantize-mode", String(p.mode)]),
            "--save-result",
          ],
          { stdio: "pipe" },
        );
        console.log(key);
      } else {
        try {
          await compare(file, song, p, stats);
        } catch (e) {
          stats.errors++;
          console.error(key, e.message.slice(0, 400));
        }
      }
      stats.sessions++;
    }
  assert(stats.sessions);
  console.log(stats);
  if (stats.errors) process.exitCode = 1;
}
module.exports = { cases, block };
if (require.main === module) void run();

// Check the complete header, all recorded leads (including their unused
// bits), the order of equal-time overdubs and any surviving original notes.
async function compare(file, song, p, stats) {
  const trace = JSON.parse(readFileSync(join(file, "faders.json")));
  assert(trace.length, "No fader activity");
  const doc = await openSonDocument(song);
  try {
    const moves = trace.map(([fileTick, byte, n, value]) => {
      const status = byte >> 4,
        channel = byte & 15;
      return {
        fileTick,
        value,
        fader: { status, channel, number: status >= 12 ? 0 : n },
      };
    });
    stats.moves += moves.length;
    const f = doc.faderTrack(1, 1);
    const selected = moves.slice(p.skip ?? 0);
    const erase =
      p.erase == null ? [] : [{ status: 11, channel: p.erase, number: 7 }];
    const res = doc.recordFaders(1, 1, {
      port: p.port ?? 0,
      revision: f.revision,
      moves: selected,
      previewed: !!p.skip,
      quantizeMode: p.mode,
      erase,
    });
    const want = block(readFileSync(join(file, "result.SON")));
    const current = block(Buffer.from(doc.toBytes()));
    stats.events += res.recorded;
    if (!want.equals(current)) {
      let offset = 0;
      while (
        offset < Math.min(want.length, current.length) &&
        want[offset] === current[offset]
      )
        offset++;
      assert.fail(
        `at ${offset} Atari[${want.length}]=${want.subarray(offset, offset + 52).toString("hex")} Rust[${current.length}]=${current.subarray(offset, offset + 52).toString("hex")}${JSON.stringify(trace).slice(0, 85)}`,
      );
    }
    if (p.prior) return;
    if (p.port) {
      assert.equal(
        readFileSync(join(file, "midi.txt"), "utf8").trim(),
        "",
        "wrong port",
      );
      return;
    }
    const expected = moves.flatMap((m, i) => {
      const bytes = doc.faderMessage(m);
      // Program changes go directly to MIDI during the drag. Only the
      // release takes the path through C:178c6. The upward drag starts
      // from 52, the other program gestures from the top.
      return m.fader.status === 12
        ? [[bytes[0], i && p.actions.includes(up) ? 88 : 86], bytes, bytes]
        : [bytes];
    });
    let actual = wire(join(file, "midi.txt")).messages.map((m) => m.bytes);
    if (!selected.length) {
      // Keypad Enter while stopped sends Reset after the unarmed audition.
      assert.deepEqual(actual[expected.length], [0xd0, 0]);
      actual = actual.slice(0, expected.length);
    }
    if (p.play) {
      const stop = actual.findIndex((m) => m[0] === 0xb0 && m[1] === 123);
      assert(stop > 0);
      actual = actual.slice(0, stop);
    }
    assert.deepEqual(expected, actual);
    stats.messages += actual.length;
  } finally {
    doc.close();
  }
}
