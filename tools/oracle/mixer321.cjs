// File-only reference for the 64-channel MIDI Mixer. All captures use
// synthetic automation. No host MIDI inputs or outputs are opened.
const fs = require("node:fs"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process");
const { song } = require("./launch321.cjs");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const assert = require("node:assert/strict");
async function input(scale, kind) {
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const gestures = [
      (i) => ({ kind: "level", level: i - 1 }),
      () => ({ kind: "flag", flagType: 6, on: true }),
      (i) => ({ kind: "level", level: i + 63 }),
      () => ({ kind: "flag", flagType: 6, on: false }),
      (i) => ({ kind: "level", level: 191 - (i - 1) }),
      () => ({ kind: "flag", flagType: 6, on: true }),
      (i) => ({ kind: "level", level: 256 - i }),
      () => ({ kind: "flag", flagType: 6, on: false }),
    ];
    if (kind !== "control")
      for (const [pass, act] of gestures.entries())
        for (let index = 1; index <= 64; index++) {
          const tick = pass * 192 + (index - 1) * 3;
          if (kind === "switches" && (pass === 1 || pass === 3))
            d.addMidiMixerEvent(1, 0, tick, {
              index,
              kind: "flag",
              flagType: (index - 1) % 6,
              on: pass === 1,
            });
          else if (
            kind === "locate" &&
            (pass === 1 || pass === 3) &&
            index % 2 === 1
          )
            continue;
          else d.addMidiMixerEvent(1, 0, tick, { index, ...act(index) });
        }
    if (kind === "locate")
      d.setTransport({
        ...d.songData().transport,
        cycle: true,
        leftLocator: 576 * scale,
        rightLocator: 1536 * scale,
      });
    if (kind === "control") {
      d.createTrack(1, 0);
      for (let k = 0; k < 128; k++) d.insertEvent(1, 0, 11, k * 6, k, 64, 0);
      let tick = 768;
      for (const cc of [7, 42, 64, 120, 121, 123])
        for (let value = 0; value < 128; value++)
          d.insertEvent(1, 0, 11, (tick += 2), cc, value, 0);
    }
    if (kind.startsWith("chase")) {
      d.setSongFlags({
        ...d.songFlags(),
        flag32bBit5: true,
        flag32bBit6: true,
      });
      d.setTransport({
        ...d.songData().transport,
        cycle: true,
        leftLocator: 576,
        rightLocator: 1536,
      });
      d.createTrack(1, 1);
      if (kind.endsWith("pattern")) d.setArrangeMode(false);
      for (const [k, t] of [12, 250, 668, 1120].entries()) {
        d.insertEvent(1, 1, 12, t, 21 + k, 0, 0);
        d.insertEvent(1, 1, 11, t + 4, 7, 112 - k, 0);
        d.insertEvent(1, 1, 11, t + 12, 42, 93 - k, 0);
      }
    }
    if (kind === "ports")
      d.setTrackParams(1, 0, {
        ...d.songData().patterns[1].tracks[0].params,
        channel: 21,
      });
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
const cases = [
  "faders",
  "switches",
  "ports",
  "locate",
  "chase",
  "chasepattern",
  "control",
];
async function main() {
  const [dir, mode, ...groups] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  if (mode === "record") fs.mkdirSync(dir, { recursive: true });
  const counts = {
    songs: 0,
    mixer: 0,
    program: 0,
    control: 0,
    positions: 0,
    cycles: 0,
  };
  for (const scale of [1, 2])
    for (const kind of groups.length ? groups : cases) {
      assert(cases.includes(kind));
      const key = kind + "-" + scale,
        src = join(dir, key + ".SON"),
        bytes = await input(scale, kind);
      let dst = join(dir, key);
      if (mode === "record") {
        fs.writeFileSync(src, bytes, { flag: "wx" });
        const seconds = kind.startsWith("chase") || kind === "locate" ? 9 : 18;
        for (const length of [seconds, seconds + 1]) {
          if (length > seconds) dst += "-long";
          execFileSync("python3", [
            "-B",
            join(__dirname, "midi321.py"),
            src,
            "--work",
            dst,
            "--seconds",
            String(length),
          ]);
          try {
            wire(join(dst, "midi.txt"));
            break;
          } catch (err) {
            if (length > seconds || !err.message.includes("ended during"))
              throw err;
          }
        }
        continue;
      }
      assert.deepEqual(fs.readFileSync(src), bytes);
      if (fs.existsSync(dst + "-long")) dst += "-long";
      const d = await openSonDocument(bytes);
      try {
        let chased = 0,
          continued = false;
        const original = wire(join(dst, "midi.txt"), (status) => {
            if (status === 0xfb) continued = true;
            if (!continued && status < 0xf0) chased++;
          }),
          s = d.songData(),
          loop = s.transport.cycle;
        const expected = original.messages.map((m) => m.bytes);
        if (!loop) {
          assert.deepEqual(
            expected.splice(-16),
            Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
            key + " Stop sweep",
          );
        }
        const timeline = [],
          paced = [];
        const end = loop ? 4608 : s.stopTick;
        const direct = await playback(d, s, 0, end, timeline, null, null, true);
        await playback(d, s, 0, end, paced, null, direct, true);
        const musical = (trace) =>
          trace.filter((m) => m.bytes[0] < 248).map((m) => m.bytes);
        for (const trace of [timeline, paced]) {
          const actual = musical(trace);
          if (loop) {
            assert(
              original.messages.filter((m) => m.bytes[0] === 242).length >= 2,
            );
            assert.equal(trace[0].bytes[0], 242, key + " Position");
            assert(continued && chased >= 64);
            assert.equal(
              trace.findIndex((m) => m.bytes[0] === 251),
              1 + chased,
              key + " Continue after SPP and all chased settings",
            );
            assert.equal(trace[2 + chased].bytes[0], 248, key + " first pulse");
          } else assert.equal(expected.length, actual.length, key);
          for (let i = 0; i < expected.length; i++)
            assert.deepEqual(actual[i], expected[i], key + " packet " + i);
        }
        counts.songs++;
        if (loop) counts.cycles++;
        for (const [b] of expected) {
          if (b === 242) counts.positions++;
          else if (b >> 4 === 14) counts.mixer++;
          else if (b >> 4 === 11) counts.control++;
          else if (b >> 4 === 12) counts.program++;
          else assert.fail("Unexpected MIDI message");
        }
        console.log(key, expected.length);
      } finally {
        d.close();
      }
    }
  if (mode === "compare") console.log(counts);
}
void main();
