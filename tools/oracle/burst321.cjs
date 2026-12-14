// One interrupt can enqueue whole packets from several tracks. Test
// merged and consecutive writes and the separate timer-entry watchdog.
// Hatari uses file MIDI. The browser's sink is always memory only.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { input } = require("./setup321.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { compareOne, stats } = require("./overload321.cjs");
const {
  atariTickRate,
  stDoubleStep,
} = require("../../lib/playback/tempo-clock.ts");
const { stStartTiming } = require("../../lib/playback/midi-wire.ts");
const { livePlaybackSource } = require("../../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../../lib/playback/engine.ts");
const burst = {},
  timer = {},
  scan = {},
  density = {},
  edge = {};

for (const [tempo, scale, total] of [
  [120, 2, 8192],
  [181.2, 1, 10240],
  [221, 2, 5432],
]) {
  for (const shares of [
    [50, 50],
    [75, 25],
    [10, 30, 40, 20],
    [90, 10],
    [80, 80],
  ]) {
    for (const mode of ["zero", "steps", "tracks"]) {
      const counts = shares.map((s) => Math.floor((total * s) / 100));
      burst[[tempo, scale, shares.join("-"), mode].join("_")] = {
        tempo,
        scale,
        mode,
        counts,
      };
    }
  }
}
// A set of packet lengths on both sides of 3,000 timer entries.
// Byte comparison rejects a changed input in a future build.
function lengthAt(tempo, scale, delta) {
  const step = stDoubleStep(tempo, scale) ? 2 : 1;
  const rate = (atariTickRate(tempo, scale) * scale) / step / 1000;
  const opening = stStartTiming(tempo, tempo, scale);
  const hold = opening.hold + opening.dataDelay;
  return Math.round(511 + ((2999 + delta) / rate - hold) / 0.32064);
}
for (const [tempo, scale] of [
  [92, 1],
  [180, 1],
  [250, 1],
  [60, 2],
  [120, 2],
  [144, 2],
  [144.01, 2],
  [180, 2],
  [250, 2],
]) {
  for (const [i, delta] of [
    -250, -130, -80, -45, -25, -12, -6, -3, -1, 0, 2, 5, 12, 50, 160,
  ].entries()) {
    const length = lengthAt(tempo, scale, delta);
    timer[[tempo, scale, delta].join("_")] = {
      tempo,
      scale,
      counts: [length],
      clock: !!(i % 2),
    };
  }
}
for (const [tempo, scale] of [
  [81, 1],
  [146.72, 1],
  [220.21, 1],
  [71, 2],
  [116, 2],
  [143.8, 2],
  [152, 2],
  [204.31, 2],
  [244, 2],
]) {
  for (const stride of [5, 43]) {
    for (const [i, delta] of [-115, -86, -66, -55, -38, -29].entries()) {
      scan[[tempo, scale, delta, stride].join("_")] = {
        tempo,
        scale,
        counts: [lengthAt(tempo, scale, delta)],
        stride,
        until: 3040,
        clock: i % 3 !== 1,
      };
    }
  }
}

// Additional tempos and three independent densities approaching the
// same cutoff with many notes on both sides of the landing.
for (const [tempo, scale] of [
  [84, 1],
  [140, 1],
  [202, 1],
  [231.43, 1],
  [62, 2],
  [136, 2],
  [144.05, 2],
  [180.4, 2],
  [249.55, 2],
]) {
  for (const stride of [3, 12, 70]) {
    for (const [i, delta] of [-218, -149, -107, -80, -61, -44].entries()) {
      density[[tempo, scale, delta, stride].join("_")] = {
        tempo,
        scale,
        counts: [lengthAt(tempo, scale, delta)],
        stride,
        until: 3040,
        clock: i % 4 !== 2,
      };
    }
  }
}

// Put the end of a packet directly on either side of a sixteenth.
function boundaries(suite, points) {
  for (const [tempo, scale, spp] of points) {
    const step = stDoubleStep(tempo, scale) ? 2 : 1;
    const rate = (atariTickRate(tempo, scale) * scale) / 1000;
    const stamp = stStartTiming(tempo, tempo, scale);
    for (const [i, shift] of [
      -4, -2, -1.5, -1.1, -0.8, -0.5, -0.2, 0, 0.2, 0.5, 1, 2,
    ].entries()) {
      const length = Math.round(
        511 +
          ((spp * 48 * scale + shift * step) / rate - stamp.offset) / 0.32064,
      );
      suite[[tempo, scale, shift].join("_")] = {
        tempo,
        scale,
        counts: [length],
        until: 2930,
        clock: i % 4 !== 2,
      };
    }
  }
}
boundaries(edge, [
  [86, 1, 39],
  [219, 1, 51],
  [67, 2, 21],
  [127.32, 2, 25],
  [144, 2, 18],
  [144.01, 2, 21],
  [152, 2, 40],
  [182.5, 2, 29],
  [210, 2, 36],
  [229.88, 2, 20],
  [250, 2, 39],
]);
// Different tempi and landing positions held back from the phase estimate.
const extra = {};
boundaries(extra, [
  [77, 1, 34],
  [104.2, 1, 42],
  [163.17, 1, 47],
  [234.44, 1, 58],
  [58.75, 2, 17],
  [110, 2, 23],
  [140.23, 2, 28],
  [147, 2, 46],
  [176.25, 2, 20],
  [203.63, 2, 24],
  [240, 2, 53],
]);

const muted = Object.fromEntries(
  Object.entries(scan)
    .filter(
      ([k, v]) =>
        v.stride === 5 && [-115, -86, -55, -38].includes(+k.split("_")[2]),
    )
    .map(([key, spec]) => [key, { ...spec, mute: true }]),
);

async function source({
  tempo,
  scale,
  counts,
  mode,
  clock = true,
  stride = 31,
  until,
  mute,
}) {
  const first = await input({
    tempo,
    scale,
    length: counts[0],
    clock,
    stride,
    until,
  });
  if (counts.length === 1 && !mute) return first;
  const doc = await openSonDocument(first);
  try {
    if (mute) {
      const lane = doc
        .songData()
        .patterns.find((p) => p.index === 1)
        .tracks.find((t) => t.trackIndex === 1);
      doc.setTrackParams(1, 1, { ...lane.params, muted: true });
    }
    for (let i = 1; i < counts.length; i++) {
      const t = mode === "tracks" ? i + 1 : 0;
      if (t) doc.setTrackNotes(1, t, []);
      const payload = [
        125,
        ...Array.from({ length: counts[i] - 3 }, (_, j) => (j + i) & 127),
      ];
      assert(doc.addSysexPacket(1, t, mode === "steps" ? i : 0, payload) >= 0);
    }
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}

async function record(dir, cases, ids) {
  mkdirSync(dir, { recursive: true });
  for (const key of ids) {
    const path = join(dir, key),
      spec = cases[key];
    writeFileSync(path + ".SON", await source(spec), { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        path + ".SON",
        "--work",
        path,
        "--seconds",
        String(Math.ceil((960 * spec.scale) / spec.tempo) + 3),
      ],
      { env: { ...process.env, ORACLE_SETUP: "timer" }, timeout: 90000 },
    );
    console.log(key, "recorded");
  }
}

function inspect(doc, song, device, pattern = 1) {
  const engine = new PlaybackEngine();
  try {
    engine.setAtariTiming(true);
    engine.loadSong(
      song,
      livePlaybackSource(() => doc),
    );
    engine.setMidiClockEnabled(!doc.songFlags().midiClockTxOff);
    engine.setLocateChaseProvider((tick, arrange, pattern) =>
      doc.locateChase(tick, arrange, pattern, false),
    );
    if (device) {
      engine.setMidiOutput({
        id: "memory",
        send: () => assert.fail("unexpected send during inspection"),
      });
      engine.setDinTiming(true);
    }
    return engine.inspectSetupJump(pattern, 0);
  } finally {
    // Don't count normal Panic on teardown as an inspection.
    engine.setMidiOutput(null);
    engine.destroy();
  }
}

async function compare(dir, cases, ids) {
  const report = {
    cases: 0,
    packets: 0,
    bytes: 0,
    watchdogDuring: 0,
    watchdogAfter: 0,
    likely: 0,
    possible: 0,
    possibleButPlayed: 0,
    skippedPackets: 0,
    synthOnly: 0,
    synthAttacks: 0,
    full: 0,
    shifted: 0,
    crossed: 0,
    offered: 0,
    alternate: 0,
  };
  const errors = [],
    packets = [],
    pulses = [];
  for (const key of ids) {
    const cmd = cases[key],
      bytes = await source(cmd);
    const path = join(dir, key);
    assert.deepEqual(bytes, readFileSync(path + ".SON"), "input differs");
    const doc = await openSonDocument(bytes);
    try {
      const events = JSON.parse(readFileSync(join(path, "setup.json")));
      const { messages } = wire(join(path, "midi.txt"));
      const song = doc.songData();
      const inputPackets = doc
        .rowTracks(0)
        .flatMap((t) => t.events.filter((e) => e.type === "sysex"))
        .sort((a, b) => a.tick - b.tick);
      const timerEnd =
        (3000 * (stDoubleStep(cmd.tempo, cmd.scale) ? 2 : 1)) / cmd.scale;
      const count = song.patterns
        .find((p) => p.index === 1)
        .tracks.flatMap((t) => t.events)
        .filter((e) => e.type !== "sysex" && e.tick < timerEnd).length;
      const plan = doc.openingTiming(
        inputPackets.map((e) => ({
          tick: e.tick * cmd.scale,
          bytes: e.data.length,
        })),
        count,
      );
      assert.equal(inputPackets.length, cmd.counts.length);
      const dumps = messages.filter((m) => m.bytes[0] === 240);
      assert.equal(
        dumps.length,
        events.filter((e) => e.branch === "queued").length,
      );
      assert.equal(dumps.length, plan.packets, "packets before relocation");
      for (const [i, m] of dumps.entries())
        assert.deepEqual(
          m.bytes,
          Array.from(inputPackets[i].data),
          "dump " + i,
        );
      assert.equal(
        plan.bytes,
        dumps.reduce((n, m) => n + m.bytes.length, 0),
      );
      report.cases++;
      report.packets += dumps.length;
      report.bytes += plan.bytes;
      const timerAt = events.findIndex((e) => e.branch === "watchdog");
      if (timerAt >= 0) {
        if (events[timerAt].carries !== undefined)
          assert.equal(events[timerAt].carries, 3000);
        assert(plan.watchdog, "watchdog not detected");
        if (timerAt < events.findLastIndex((e) => e.branch === "queued"))
          report.watchdogDuring++;
        else report.watchdogAfter++;
      }
      const jump = inspect(doc, song, false);
      if (plan.watchdog) {
        report[plan.watchdog]++;
        assert(!plan.songPosition);
        assert.match(jump.reason, /stop playback/);
        if (timerAt < 0) {
          assert.equal(plan.watchdog, "possible", "false definite stop");
          report.possibleButPlayed++;
        }
      } else {
        const request = events.filter((e) => e.branch === "locate")[1];
        const aligned = events.filter((e) => e.branch === "align").at(-1);
        assert(request);
        if (cases === edge || cases === extra)
          assert(
            aligned && events.indexOf(aligned) > events.indexOf(request),
            "edge comparison needs the timer trace at N:17514",
          );
        const locate = aligned ?? request;
        assert(!jump.reason, jump.reason);
        const measured = Math.floor(locate.live / (48 * cmd.scale));
        if (request.live !== locate.live) report.shifted++;
        if (Math.floor(request.live / (48 * cmd.scale)) !== measured)
          report.crossed++;
        const alternate = jump.position !== measured;
        if (jump.alternate) report.offered++;
        if (alternate) {
          // Measure first-choice misses explicitly. For those cases only,
          // use the other button, never a position taken from the trace.
          report.alternate++;
          assert.equal(
            jump.alternate?.position,
            measured,
            "landing outside the offered pair",
          );
        }
        assert.equal(jump.skipped, inputPackets.length - dumps.length);
        errors.push(Math.abs(locate.live - plan.liveTick));
        assert(errors.at(-1) <= 8, "timer estimate outside phase margin");
        if (jump.skipped) {
          report.skippedPackets += jump.skipped;
          report.synthOnly++;
          assert.match(inspect(doc, song, true).reason, /incomplete setup/);
          const notes = [];
          await playback(
            doc,
            song,
            0,
            song.stopTick,
            [],
            (engine) => {
              engine.setMidiOutput(null, () => null);
              engine.getSynth().noteOn = (_, n) => notes.push(n);
              engine.getSynth().noteOff = () => {};
            },
            undefined,
            false,
            jump,
          );
          const starts = messages
            .filter(({ bytes: b }) => b[0] >> 4 === 9 && b[2] > 0)
            .map((m) => m.bytes[1]);
          assert.deepEqual(notes, starts, "synth suffix");
          report.synthAttacks += starts.length;
        } else {
          const q = await compareOne(dir, key, bytes, plan, alternate);
          packets.push(...q.messages);
          pulses.push(...q.pulses);
          report.full++;
        }
      }
      assert.deepEqual(doc.toBytes(), new Uint8Array(bytes));
    } catch (e) {
      console.error(
        key,
        e.message.slice(0, 160),
        e.stack.split("\n").find((x) => x.includes(" at ")),
      );
      process.exitCode = 1;
    } finally {
      doc.close();
    }
  }
  console.log({
    ...report,
    errors: stats(errors),
    packetsMs: stats(packets),
    pulsesMs: stats(pulses),
  });
}

if (require.main === module) {
  const [dir, cmd, suite, ...keys] = process.argv.slice(2);
  const cases = { burst, timer, scan, density, edge, extra, muted }[suite];
  assert(
    dir && cases && ["record", "compare"].includes(cmd),
    "burst321.cjs DIR record|compare burst|timer|scan|density|edge|extra|muted [keys...]",
  );
  const ids = keys.length ? keys : Object.keys(cases);
  for (const key of ids) assert(Object.hasOwn(cases, key), key);
  void (cmd === "record" ? record : compare)(dir, cases, ids);
}
module.exports = {
  source,
  burst,
  timer,
  scan,
  density,
  edge,
  extra,
  muted,
  inspect,
};
