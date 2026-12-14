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
const sx = (n, k = 12) => [
  240,
  ...Array.from({ length: n }, (_, i) => (i ? (i + k) % 127 : 125)),
  247,
];
const packetNotes = [
  sx(12),
  380,
  [145, 62, 103],
  100,
  sx(59),
  810,
  [129, 62, 18],
  325,
  sx(97),
];
const sysexCases = {
  sxTwo: { short: true, data: [sx(2), 200, sx(2, 35)] },
  sxAfter: { short: true, data: [sx(2), 240, sx(3, 21)] },
  sxTail: { short: true, data: [sx(3), 240, sx(2, 64)] },
  sxLast: { short: true, data: [[176, 23, 123], 310, sx(2)] },
  sxRun: { short: true, data: [sx(2), 320, sx(2), 180, [177, 61, 28]] },
  sxLastOff: {
    short: true,
    silent: true,
    data: [sx(2), 160, sx(2, 18), 50, sx(2, 61)],
  },
  sxEndless: { data: [sx(7), 890, sx(9), 620, sx(8), 200, sx(6)] },
  sxBlocks: {
    data: [sx(1536), 250, sx(769), 50, sx(385), 70, sx(30), 42, sx(18)],
  },
  sxAll: {
    data: [
      sx(6),
      110,
      [184, 72, 53],
      580,
      sx(17),
      150,
      [176, 7, 58],
      940,
      sx(127),
    ],
    again: true,
  },
  sxCount: {
    burst: true,
    data: Array.from({ length: 260 }, (_, i) => [sx(4, i % 125), 4]).flat(),
  },
  sxTight: { data: [sx(10), sx(15), sx(17), sx(301), sx(128), sx(63), sx(21)] },
  sxMix: {
    data: [
      sx(36),
      40,
      [192, 29],
      35,
      [192, 76],
      92,
      sx(55),
      188,
      [144, 69, 96],
      250,
      [128, 69, 87],
    ],
  },
  sxSingle: { data: [sx(11)] },
  sxBasic: { data: packetNotes },
  sxOnly: { data: [sx(3), 480, sx(266), 180, sx(4), 410, sx(17)] },
  sxLarge: { data: [sx(1861), 290, sx(257)] },
  sxShort: { short: true, data: [sx(2)] },
  sxMasked: { data: packetNotes, mask: 128 },
  sxMuted: { data: packetNotes, silent: true },
  sxCycle: {
    data: [sx(9), 2430, sx(471), 630, sx(32)],
    cycle: true,
    grab: 148,
  },
  sxStopped: { data: packetNotes, stop: true },
  sxNext: { data: packetNotes, next: true },
  sxShift: { data: packetNotes, shift: true },
  sxClose: {
    data: [
      sx(3),
      37,
      [177, 61, 110],
      19,
      [177, 61, 33],
      3,
      [192, 60],
      380,
      [192, 67],
    ],
  },
};
const cases = {
  ...sysexCases,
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
    if (p.mask) input.ports[0].filterMask = p.mask;
    d.setInputHandling({
      ...input,
      thruModeByte: p.silent ? 0 : 255,
      sysexThru: !p.silent,
    });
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
    heldCases = 0,
    packets = 0;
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
          packets += result.packets ?? 0;
          if (result.partial) heldCases++;
        } catch (e) {
          console.error(key);
          throw e;
        }
      }
      total++;
    }
  assert.ok(total);
  console.log({ mode, total, comparedRecords: events, packets, heldCases });
}
// Only discard the unused seven bits of padding after a short final
// extension. The ST leaves old receive data in those bytes. The player
// writes zero there when making a new recording.
function cleanPacketPadding(bytes) {
  const b = Buffer.from(bytes);
  for (let i = 44; i < b.length; i += 6) {
    if (!(b[i] & 128)) continue;
    const n = ((b[i + 1] >> 7) << 2) | ((b[i + 4] >> 7) << 1) | (b[i + 5] >> 7);
    assert(n > 0 && n <= 6);
    for (let j = n; j < 6; j++) b[i + j] &= 128;
  }
  return b;
}

module.exports = { block, cleanPacketPadding };
if (require.main === module)
  main().catch((e) => {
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
  // alone in these cases, when N:14862 omits EOX for two bytes,
  // and during bursts where Thru can drop bytes at a clock pulse.
  // Do not repair or compare that output stream.
  const pulses =
    p.stacked || p.held || p.short || p.burst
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
  const packets = inputs.some((msg) => msg.bytes[0] === 240);
  const filtered = (msg) => p.mask === 128 && msg.bytes[0] === 240;
  assert.equal(times.length, inputs.filter((msg) => !filtered(msg)).length);
  const original = readFileSync(join(file, "result.SON"));
  const d = await openSonDocument(song);
  try {
    d.bufferIncludeSysEx(packets);
    let pass = 0,
      i = 0;
    const advance = (ms) => {
      while (pass < wraps.length && ms > wraps[pass].time) {
        d.bufferClear();
        pass++;
      }
    };
    for (const msg of inputs) {
      advance(msg.time);
      d.thruProcessMidi(1, 0, 0, msg.bytes, 0, times[i] ?? times.at(-1));
      if (!filtered(msg)) i++;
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
    const kept = d.bufferPacketCount();
    if (d.bufferSize()) {
      const result = d.bufferRecover(
        destination,
        track,
        release == null ? times.at(-1) : release / scale,
        !!p.upper,
        packets,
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
    if (packets) {
      assert.equal(d.bufferPacketCount(), 0);
      const ref = await openSonDocument(original);
      try {
        const stored = ref.extractBulkDump(destination, track);
        assert.equal(kept, stored.filter((s) => s.step === "packet").length);
        assert.deepEqual(d.extractBulkDump(destination, track), stored);
      } finally {
        ref.close();
      }
    }
    const bytes = Buffer.from(d.toBytes());
    for (const slot of [32, 33, 48, 64, 80]) {
      assert.deepEqual(
        block(bytes, slot),
        packets
          ? cleanPacketPadding(block(original, slot))
          : block(original, slot),
        "slot " + slot,
      );
    }
    const length = block(original, 16 + destination * 16 + track).length;
    return {
      count: length ? (length - 44) / 6 : 0,
      packets: kept,
      partial: false,
    };
  } finally {
    d.close();
  }
}
