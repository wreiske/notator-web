// Shift+Return from playback in an actual 3.21 session. Capture reads
// the MIDI input tick before any editing and compares the full saved stream.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { factoryModel } = require("../../lib/notator/transform.ts");

const notes = [
  [0x91, 61, 89],
  590,
  [0x81, 61, 76],
  930,
  [0x92, 64, 110],
  630,
  [0x82, 64, 59],
];
const cc = [
  [0xb2, 61, 89],
  590,
  [0xb5, 61, 76],
  930,
  [0xc8, 11],
  630,
  [0xd2, 89],
];
const mixed = [
  [0x91, 61, 89],
  330,
  [0xb2, 7, 107],
  640,
  [0xc3, 16],
  170,
  [0xe1, 56, 67],
  454,
  [0xd0, 29],
  201,
  [0xa1, 61, 77],
  452,
  [0x91, 61, 0],
];
const second = [
  ...notes.slice(0, 3),
  1800,
  [0x96, 72, 112],
  520,
  [0x86, 72, 36],
];
const cases = {
  notes: {},
  mixed: { data: mixed },
  control: { data: cc },
  single: { data: [[0x9c, 64, 90], 870, [0x8c, 64, 21]] },
  stacked: {
    stacked: true,
    data: [[0x93, 62, 91], 430, [0x92, 72, 104], 550, [0x93, 62, 112]],
  },
  held: { held: true, data: [[0x91, 62, 90]] },
  next: { next: true },
  transform: { shift: true },
  cycleFirst: { cycle: true, data: notes.slice(0, 3), grab: 77 },
  cycleSecond: { cycle: true, data: second, grab: 148 },
  cycleFinal: {
    cycle: true,
    data: [...second, 917, [0x91, 67, 110], 1800, [0x81, 67, 68]],
  },
  cycleCleared: { cycle: true },
  stopped: { stop: true },
  repeat: { again: true },
  arrange: { arrange: true },
  earlierRepeat: { arrange: true, later: 1, grab: 274 },
  wholeBar: { arrange: true, later: 2, at: 1536, grab: 364 },
  barThree: { arrange: true, later: 2, at: 576, three: true, grab: 255 },
  shadow: { arrange: true, later: 2, shadow: true, gap: 7900, grab: 274 },
  upper: { arrange: true, later: 3, upper: true, gap: 7900, grab: 274 },
  later: { arrange: true, later: 2, gap: 7900, grab: 274 },
  earlier: { arrange: true, later: 2, grab: 274 },
  reprise: { arrange: true, later: 1, gap: 7900, grab: 274 },
  upbeat: { arrange: true, later: 2, gap: 7900, grab: 274, upbeat: 60 },
  split: { arrange: true, later: 2, gap: 6400, grab: 274, upbeat: 24 },
  shifted: { arrange: true, later: 2, gap: 7100, grab: 274, transpose: 7 },
};
async function source(p, scale) {
  const d = await newSonDocument();
  try {
    if (scale === 2) d.setHiRes1536(true);
    if (p.three) d.setTimeSignature(3, 4);
    if (p.upper) d.setSongFlags({ ...d.songFlags(), tracks32PerPattern: true });
    if (p.arrange) {
      d.insertArrangeEntry({
        tick: 0,
        pattern: 1,
        chain: 0,
        name: "Into",
        transpose: 0,
        muteMask: 0,
        upbeatTicks: 0,
      });
      if (p.shadow)
        d.insertArrangeEntry({
          tick: 0,
          pattern: 2,
          chain: 1,
          name: "Other",
          transpose: 0,
          muteMask: 0,
          upbeatTicks: 48,
        });
      if (p.later)
        d.insertArrangeEntry({
          tick: p.at ?? 768,
          pattern: p.later,
          chain: 0,
          name: "Second",
          transpose: p.transpose ?? 0,
          muteMask: 0,
          upbeatTicks: p.upbeat ?? 0,
        });
      d.insertArrangeEntry({
        tick: p.later ? 3072 : 1536,
        pattern: 0,
        chain: 0,
        name: "",
        transpose: 0,
        muteMask: 0,
        upbeatTicks: 0,
      });
    }
    d.setArrangeMode(!!p.arrange);
    if (p.next || p.shift) {
      d.setTrackNotes(1, 0, [{ start: 25, end: 70, key: 79, velocity: 85 }]);
      d.renameTrack(1, 0, "READY");
      d.setTrackParams(1, 0, {
        ...d.songData().patterns[1].tracks[0].params,
        channel: 8,
      });
    }
    d.setTransport({
      ...d.songData().transport,
      cycle: !!p.cycle,
      countInTicks: 0,
      midiClick: false,
      playClick: false,
      leftLocator: 0,
      rightLocator: 384,
    });
    const input = d.inputHandling();
    if (p.shift) {
      input.ports[0].param3 = 4;
      const { revision } = d.transformBank(1, 0);
      const model = {
        ...factoryModel(),
        data1Cond: "inside",
        data1: [40, 96],
        process: 2,
        opAdd: true,
        add: 7,
      };
      const cmd = {
        base: revision,
        preset: { name: "Realtime", model },
        index: 1,
        seed: 1,
        action: "store",
      };
      d.transformEdit(1, 0, cmd, d.transformEdit(1, 0, cmd).revision);
    }
    d.setInputHandling({ ...input, thruModeByte: 255, sysexThru: true });
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
const grab = (at) => [
  [at - 9, "keydown 42"],
  [at, "keypress 28"],
  [at + 12, "keyup 42"],
];
function keys(p) {
  return JSON.stringify([
    [-450, "keypress 28"],
    [-340, "keypress 114"],
    [-274, "keypress 114"],
    ...(p.upper
      ? [
          [-195, "relmouse -16 17"],
          [-140, "leftdown"],
          [-134, "leftup"],
        ]
      : []),
    [16, "keypress 112"],
    ...(p.next || p.shift ? [[125, "keypress 80"]] : []),
    ...(p.stop ? [[151, "keypress 114"]] : []),
    ...grab(p.grab ?? 205),
    ...(p.again ? [[245, "keypress 80"], ...grab(296)] : []),
    [417, "keypress 114"],
  ]);
}
function stream(p) {
  return Buffer.concat(
    [p.gap ?? 2400, ...(p.data ?? notes), 700].map((item) =>
      typeof item === "number" ? Buffer.alloc(item, 254) : Buffer.from(item),
    ),
  );
}
async function main() {
  const [dir, mode, ...filter] = process.argv.slice(2);
  assert.ok(
    dir && ["record", "compare"].includes(mode),
    "Use buffer321.cjs DIR record|compare [names...]",
  );
  mkdirSync(dir, { recursive: true });
  let total = 0,
    events = 0,
    heldCases = 0;
  for (const scale of [1, 2])
    for (const [name, p] of Object.entries(cases)) {
      const key = name + scale;
      if (filter.length && !filter.includes(key)) continue;
      const file = resolve(dir, key);
      const song = await source(p, scale);
      for (const [suffix, data] of [
        [".SON", song],
        [".json", Buffer.from(keys(p))],
        [".bin", stream(p)],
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
            "9",
            "--save-result",
            "--record-ticks",
          ],
          { stdio: "inherit" },
        );
      } else {
        try {
          const result = await compare(file, song, p, scale);
          events += result.count;
          if (result.partial) heldCases++;
        } catch (e) {
          console.error(key);
          throw e;
        }
      }
      total++;
    }
  assert.ok(total);
  console.log({ mode, total, comparedRecords: events, heldCases });
}
module.exports = { block };
if (require.main === module) main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

function block(bytes, slot) {
  const cursor = bytes.readUInt32BE(1024 + 4 * slot);
  if (cursor === bytes.readUInt32BE(1024)) return Buffer.alloc(0);
  assert.ok(cursor >= 0x1d40 && bytes[cursor + 2] === 44);
  let end = cursor + 44;
  while (
    end + 6 <= bytes.length &&
    ![0x7fffffff, 0x000fffff].includes(bytes.readUInt32BE(end))
  )
    end += 6;
  assert.ok(end + 6 <= bytes.length);
  return bytes.subarray(cursor, end); // omit the sentinel and its unused trailing word
}
async function compare(file, song, p, scale) {
  const path = join(file, "midi.txt");
  // The ST can reissue a note status halfway through the automatic
  // release in the stacked input test. Measure the transport via F8
  // alone in these cases. Do not repair or compare that output stream.
  const pulses =
    p.stacked || p.held
      ? {
          clocks: readFileSync(path, "utf8")
            .trim()
            .split("\n")
            .filter((s) => s.endsWith(" f8"))
            .map((s) => (parseInt(s, 10) * 224000) / 8021247),
          messages: [],
        }
      : wire(path);
  const stop = pulses.clocks.at(-1);
  assert.ok(
    stop > 500 && stop < (p.stop ? 151 : (p.grab ?? 205)) * 15 + 100,
    "transport did not stop",
  );
  const wraps = p.cycle
    ? pulses.messages.filter((m) => m.bytes[0] === 242 && m.time < stop)
    : [];
  const inputs = wire(join(file, "input.txt")).messages;
  const stamps = JSON.parse(readFileSync(join(file, "record.json")));
  const times = stamps
    .filter(([kind]) => kind === "midi")
    .map(([, tick]) => tick / scale);
  assert.equal(times.length, inputs.length);
  const original = readFileSync(join(file, "result.SON"));
  const d = await openSonDocument(song);
  try {
    let pass = 0;
    const advance = (ms) => {
      while (pass < wraps.length && ms > wraps[pass].time) {
        d.bufferClear();
        pass++;
      }
    };
    for (const [i, msg] of inputs.entries()) {
      advance(msg.time);
      d.thruProcessMidi(1, 0, 0, msg.bytes, 0, times[i]);
    }
    advance(stop);
    if (p.stop) d.bufferClear();
    assert.deepEqual(
      Buffer.from(d.toBytes()),
      song,
      "monitoring changed the file",
    );
    const track = p.next || p.shift ? 1 : 0;
    const release = stamps
      .filter(([kind]) => kind === "release" || kind === "close")
      .at(-1)?.[1];
    const destination = p.upper ? p.later + 1 : (p.later ?? 1);
    if (d.bufferSize()) {
      const result = d.bufferRecover(
        destination,
        track,
        release == null ? times.at(-1) : release / scale,
        !!p.upper,
      );
      assert.equal(result.committedSlot, 16 + destination * 16 + track);
      assert.ok(result.undoSaved);
    }
    if (p.again) assert.throws(() => d.bufferRecover(1, 1, 0));
    assert.equal(d.bufferSize(), 0);
    if (p.stacked || (p.held && block(original, 32).length === 50)) {
      // A fixed output channel in 3.21 can release multiple held keys
      // on just the last input channel (N:14750, N:145d2 and N:14d04).
      // Compare only through the last received record in these two cases.
      // Require separate per-channel closures at the measured stop tick.
      const prefix = 44 + inputs.length * 6;
      const saved = block(original, 32);
      const actual = block(Buffer.from(d.toBytes()), 32);
      assert.deepEqual(actual.subarray(0, prefix), saved.subarray(0, prefix));
      const ends = stamps.filter(([kind]) => kind === "release");
      assert.ok(release > times.at(-1) * scale);
      assert.equal(saved.length, prefix + 6 * ends.length);
      assert.deepEqual(
        d
          .eventSnapshot(1, 0)
          .events.slice(inputs.length)
          .map((e) => [e.fileTick, e.status, e.channel, e.data1, e.data2]),
        [
          ...(p.stacked
            ? [
                [release, 9, 2, 72, 0],
                [release, 9, 3, 62, 0],
                [release, 9, 3, 62, 0],
              ]
            : [[release, 9, 1, 62, 0]]),
        ],
      );
      return { count: inputs.length, partial: true };
    }
    for (const slot of [32, 33, 48, 64, 80]) {
      assert.deepEqual(
        block(Buffer.from(d.toBytes()), slot),
        block(original, slot),
        "slot " + slot,
      );
    }
    const length = block(original, 16 + destination * 16 + track).length;
    return { count: length ? (length - 44) / 6 : 0, partial: false };
  } finally {
    d.close();
  }
}
