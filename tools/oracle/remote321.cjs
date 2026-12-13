// Send synthetic note and pedal streams into 3.21's file-backed MIDI port.
// Compare the live MIDI output and a re-opened .SON with Rust's input path.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { keyRemote } = require("../../lib/midi/key-remote.ts");
const f = (n) => Buffer.alloc(n, 254);
function probes(base, pedal) {
  const r = (n) => [0x90, base + n, 95, f(700), 0x80, base + n, 33, f(1000)];
  const play = (n, ch = 1) => [
    0x90 + ch,
    n,
    91,
    f(500),
    0x80 + ch,
    n,
    67,
    f(700),
  ];
  const cc = (v) => [0xb4, pedal, v, f(700)];
  return {
    record: [r(1), play(61, 2), play(62, 3), r(2)],
    next: [r(10), r(1), play(56, 5), r(2)],
    previous: [r(10), r(8), r(1), play(56, 5), r(2)],
    pedal: [
      r(0),
      play(66),
      cc(99),
      play(67),
      cc(0),
      play(68),
      cc(85),
      play(69),
      r(2),
    ],
    merge: [r(0), r(6), play(66), r(6), f(1000), play(67), r(2)],
    cycle: [r(9), r(1), play(55), r(2)],
    pickup: [r(1), play(55, 8), play(52, 11), play(54, 13), r(2)],
    fixed: [r(1), play(61, 8), play(62, 11), r(2)],
    original: [r(1), play(61, 8), play(62, 11), r(2)],
    layers: [r(1), play(55, 7), f(2540), play(59, 8), f(900), r(2)],
    transport: [
      play(base - 1),
      play(base + 11),
      r(0),
      r(7),
      r(5),
      r(4),
      r(4),
      play(59),
      r(2),
    ],
    punch: [r(0), r(3), play(66), r(6), play(67), r(2)],
  };
}
async function generate(hi, name, base, pedal) {
  const d = await newSonDocument();
  try {
    if (hi) d.setHiRes1536(true);
    d.setArrangeMode(false);
    d.setSongFlags({
      ...d.songFlags(),
      midiRemoteControl: true,
      remoteBasicNote: base,
      dropControlCc: pedal,
    });
    d.setTransport({
      ...d.songData().transport,
      cycle: false,
      countInTicks: 0,
      playClick: false,
      midiClick: false,
      leftLocator: 0,
      rightLocator: 384,
    });
    d.setInputHandling({
      ...d.inputHandling(),
      thruModeByte: 255,
      sysexThru: true,
    });
    if (name === "pickup")
      d.setTransport({ ...d.songData().transport, countInTicks: 384 });
    if (name === "layers")
      d.setTransport({
        ...d.songData().transport,
        cycle: true,
        rightLocator: 576,
      });
    if (["merge", "punch", "fixed", "original"].includes(name)) {
      d.setTrackNotes(1, 0, [
        { start: 32, end: 116, key: 70, velocity: 90 },
        { start: 1240, end: 1312, key: 71, velocity: 60 },
      ]);
      d.renameTrack(1, 0, "RECORD");
      if (name === "fixed" || name === "original") {
        d.setTransport({
          ...d.songData().transport,
          cycle: true,
          rightLocator: 1152,
        });
        d.setTrackParams(1, 0, {
          ...d.songData().tracks[0].params,
          channel: name === "fixed" ? 7 : 0,
        });
      }
    }
    return d.toBytes();
  } finally {
    d.close();
  }
}
async function compare(dest, src, name, scale) {
  const d = await openSonDocument(src);
  const original = await openSonDocument(
    readFileSync(join(dest, "result.SON")),
  );
  try {
    const input = wire(join(dest, "input.txt")).messages;
    const actual = wire(join(dest, "midi.txt"));
    const flags = d.songFlags(),
      through = [],
      actions = [];
    let target = 0,
      active = false,
      punch = false,
      armed = false;
    const wraps = actual.messages.filter((m) => m.bytes[0] === 242);
    let pass = 0;
    const tick = (ms) => {
      // Incoming ACIA events are sampled on the ST timer. Interpolate
      // between adjacent 24 PPQN pulses with no per-note alignment.
      const c = pass
        ? actual.clocks.filter((t) => t > wraps[pass - 1].time)
        : actual.clocks;
      let i = c.findIndex((t) => t >= ms);
      if (i < 0) i = c.length - 1;
      // Clock output begins at bar 1. Extrapolate the negative pickup
      // from the regular pulses after the first beat.
      if (i < 1)
        return name === "pickup"
          ? Math.floor((8 * scale * (ms - c[0])) / ((c[16] - c[4]) / 12)) /
              scale
          : 0;
      return (
        Math.floor(8 * scale * (i - 1 + (ms - c[i - 1]) / (c[i] - c[i - 1]))) /
        scale
      );
    };
    const start = (mode, time) => {
      d.recordStart(mode, 1, target);
      d.recordPunchIn(tick(time));
      active = true;
    };
    const stop = (time) => {
      if (!active) return;
      d.recordPunchOut(tick(time));
      d.recordCommit();
      active = false;
    };
    for (const { bytes: data, time } of input) {
      while (active && pass < wraps.length && time > wraps[pass].time) {
        const { noteOffs } = d.recordCycleWrap();
        through.push(...noteOffs.map((o) => o.bytes));
        pass++;
      }
      if (
        keyRemote(d, flags, { data }, (action) => {
          actions.push(action);
          switch (action) {
            case "Record":
              start("fresh", time);
              break;
            case "Stop":
              stop(time);
              break;
            case "Next track":
              target++;
              break;
            case "Previous track":
              target--;
              break;
            case "Punch":
              armed = true;
              break;
            case "Cycle":
              d.setTransport({ ...d.songData().transport, cycle: true });
              break;
            case "Drop":
              if (active) stop(time);
              else {
                punch = armed;
                start(
                  punch
                    ? "punch"
                    : d.songData().tracks.length
                      ? "overdub"
                      : "fresh",
                  time,
                );
              }
          }
        })
      )
        continue;
      const monitor = active
        ? d.recordIngestMidi(0, tick(time), data)
        : d.thruProcessMidi(1, target, 0, data);
      through.push(...monitor.thru.map((o) => o.bytes));
    }
    assert.ok(!active);
    assert.equal(
      original.songData().transport.cycle,
      d.songData().transport.cycle,
    );
    const notes = actual.messages
      .filter(
        (m) =>
          [8, 9].includes(m.bytes[0] >> 4) &&
          m.bytes[1] !== 70 &&
          m.bytes[1] !== 71,
      )
      .map((m) => m.bytes);
    if (name === "layers") {
      assert.equal(pass, 1);
      // The first note also sounds from the up-to-date take, before Stop.
      assert.deepEqual(notes.slice(0, through.length), through, "MIDI Thru");
      assert.deepEqual(
        notes.slice(through.length),
        through.slice(0, 2),
        "Cycle playback",
      );
    } else assert.deepEqual(through, notes, "MIDI Thru");
    if (name === "transport") {
      assert.ok(
        actual.messages.some((m) => m.bytes[0] === 242 && m.bytes[1] === 16),
        "seek",
      );
      assert.ok(actual.transport.includes(251), "continue");
    } else {
      assert.equal(actual.transport[0], 250);
      assert.equal(actual.transport.at(-1), 252);
    }
    const recorded = original.songData().tracks;
    assert.equal(recorded.length, d.songData().tracks.length);
    let maxError = 0,
      count = 0;
    for (const track of recorded) {
      const slot = track.trackIndex;
      const a = original.eventSnapshot(1, slot).events,
        b = d.eventSnapshot(1, slot).events;
      const values = ({ status, channel, data1, data2 }) => [
        status,
        channel,
        data1,
        data2,
      ];
      assert.deepEqual(a.map(values), b.map(values), "recorded events");
      const hdr = (doc) => {
        const b = Buffer.from(doc.toBytes()),
          offset = b.readUInt32BE(1024 + track.slot * 4);
        return b.subarray(offset, offset + 44);
      };
      assert.deepEqual(hdr(d), hdr(original), "recorded track header");
      for (const [i, event] of a.entries()) {
        maxError = Math.max(maxError, Math.abs(event.fileTick - b[i].fileTick));
        count++;
      }
    }
    return { count, maxError, actions };
  } finally {
    d.close();
    original.close();
  }
}

async function main() {
  const [dir, mode] = process.argv.slice(2);
  assert.ok(
    dir && ["record", "compare"].includes(mode),
    "Use: node tools/oracle/remote321.cjs DIR record|compare",
  );
  const root = resolve(dir);
  if (mode === "record") mkdirSync(root, { recursive: true });
  const actions = new Set();
  let cases = 0,
    count = 0,
    max = 0;
  for (const [scale, base, pedal] of [
    [1, 36, 65],
    [2, 24, 68],
  ])
    for (const [name, parts] of Object.entries(probes(base, pedal))) {
      const key = name + scale;
      const dest = join(root, key),
        file = dest + ".SON",
        midi = dest + ".bin";
      const src = await generate(scale === 2, name, base, pedal);
      const stream = Buffer.concat([
        f(1000),
        ...parts.flat().map((x) => (typeof x === "number" ? Buffer.of(x) : x)),
        f(670),
      ]);
      if (mode === "record") {
        writeFileSync(file, src, { flag: "wx" });
        writeFileSync(midi, stream, { flag: "wx" });
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            file,
            "--input",
            midi,
            "--work",
            dest,
            "--seconds",
            "8",
            "--save-result",
          ],
          { stdio: "inherit" },
        );
        continue;
      }
      assert.ok(readFileSync(file).equals(src));
      assert.ok(readFileSync(midi).equals(stream));
      try {
        const res = await compare(dest, src, name, scale);
        res.actions.forEach((x) => actions.add(x));
        console.log(
          key,
          res.count,
          "events",
          res.maxError,
          "file ticks",
          res.actions.join(", "),
        );
        cases++;
        count += res.count;
        max = Math.max(max, res.maxError);
      } catch (e) {
        console.error(key, e.message);
        process.exitCode = 1;
      }
    }
  if (mode === "compare") {
    console.log({ cases, count, max, commands: actions.size });
    assert.equal(actions.size, 11);
    assert.equal(cases, 2 * Object.keys(probes(36, 65)).length);
    assert.ok(max <= 4, "large deviation from input timestamps");
  }
}
module.exports = { generate, probes, f };
if (require.main === module) main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
