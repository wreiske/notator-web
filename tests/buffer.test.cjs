const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join, delimiter } = require("node:path");
const test = require("node:test");
const { setup, on, off, track, near } = require("./playback-fixture.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

test("Browser synth • long frames and background timers preserve every note and clock deadline", async (t) => {
  let elapsed = 0;
  const timer = t.mock.method(performance, "now", () => elapsed);
  async function perform(doc, mode) {
    const engine = new PlaybackEngine(),
      synth = engine.getSynth();
    const events = [],
      clocks = [];
    elapsed = 0;
    let step = 0,
      attacks = 0;
    const ctx = {
      get currentTime() {
        return 13 + elapsed / 1000;
      },
    };
    try {
      for (const method of [
        "init",
        "panic",
        "playClick",
        "resetControllers",
        "preloadForSong",
      ])
        synth[method] = () => {};
      synth.getAudioContext = () => ctx;
      function note(on, channel, key, velocity, time, slot) {
        const ms = (time - 13) * 1000;
        assert.ok(
          !elapsed || ms > elapsed,
          "late " + mode + " note " + key + " at " + elapsed,
        );
        events.push([Math.round(ms * 10000), on, channel, key, velocity, slot]);
        if (on) attacks++;
      }
      synth.noteOn = (channel, key, v, time, slot) =>
        note(true, channel, key, v, time, slot);
      synth.noteOff = (channel, key, time, slot) =>
        note(false, channel, key, 0, time, slot);
      engine.setAtariTiming(true);
      engine.loadSong(
        doc.songData(),
        livePlaybackSource(() => doc),
      );
      engine.setEndingMode("finite");
      engine.setMidiClockEnabled(true);
      engine.setMidiClockTransport({
        sendSpp() {},
        sendRealtime(b, ts) {
          if (b === 248) clocks.push(Math.round(ts * 10000));
        },
      });
      engine.setPlaybackBuffer(mode === "reference" ? "live" : "auto");
      engine.setBackgroundPlayback(mode === "hidden");
      await engine.start();
      while (engine.getState() === "playing") {
        assert.ok(elapsed < 600000, "finite run exceeds ten minutes");
        clearTimeout(engine.schedulerTimer);
        elapsed +=
          mode === "hidden"
            ? step % 4 === 0
              ? 1050
              : 1000
            : mode === "busy" && step % 53 === 10
              ? 320
              : 20;
        step++;
        // Replay the same document through the live edit path. Any lost
        // voices or duplicate clock packets change the reference stream.
        if (mode === "editing" && step % 197 === 8) {
          const tail = engine.spans.at(-1);
          const track =
            tail?.tracks.find((t) => t.active.size) ?? tail?.tracks[0];
          if (track) {
            const head = engine.spans[0];
            engine.refreshSong(engine.song, { notes: track.slot });
            assert.ok(
              engine.spans[0] === head,
              "a note edit must not restart the transport",
            );
          }
        }
        engine.scheduleLoop();
      }
      return { events, clocks, attacks };
    } finally {
      engine.destroy();
      // The mock records a stack for every timer read across the archive.
      timer.mock.resetCalls();
    }
  }
  async function compare(path, name, attacks) {
    const doc = await openSonDocument(readFileSync(path));
    try {
      const expected = await perform(doc, "reference");
      if (attacks != null) assert.equal(expected.attacks, attacks, name);
      for (const mode of ["busy", "hidden", "editing"]) {
        const got = await perform(doc, mode);
        assert.equal(
          got.events.length,
          expected.events.length,
          name + " " + mode,
        );
        assert.deepEqual(got, expected, name + " " + mode);
      }
      return expected;
    } finally {
      doc.close();
    }
  }
  for (const [name, attacks] of [
    ["DEADNITE", 9437],
    ["ALEXA'S", 9611],
    ["SAVING02", 3543],
    ["SAVINGRC", 2542],
    ["DRUMMAP", 94],
  ]) {
    const dir =
      name === "DEADNITE"
        ? "../crates/son-parser/tests/fixtures"
        : "../public/demos";
    await compare(join(__dirname, dir, name + ".SON"), name, attacks);
  }
  if (process.env.SON_BUFFER_PAIRS) {
    const archive = { songs: 0, attacks: 0, releases: 0, clocks: 0 };
    for (const dir of process.env.SON_BUFFER_PAIRS.split(delimiter)) {
      for (const name of readdirSync(dir)
        .filter((p) => p.endsWith(".in.SON"))
        .sort()) {
        try {
          const result = await compare(join(dir, name), name);
          archive.songs++;
          archive.attacks += result.attacks;
          archive.releases += result.events.length - result.attacks;
          archive.clocks += result.clocks.length;
        } catch (e) {
          t.diagnostic(dir + " " + name);
          throw e;
        }
      }
    }
    t.diagnostic(JSON.stringify(archive));
  }
});

test("Visibility changes • fill immediately, leave the cursor audible and cancel all lookahead on stop", async (t) => {
  const { engine, output, advanceAudio, pump, displayed } = setup(t, [
    [track([on(0), off(96)])],
    [track([on(0, 62), off(96, 62)])],
    [track([on(0, 63), off(96, 63)])],
  ]);
  engine.setPlaybackBuffer("auto");
  await engine.start();
  assert.deepEqual(
    output.map((e) => e[1]),
    [60, 60],
  );
  advanceAudio(0.035);
  engine.setBackgroundPlayback(true);
  assert.deepEqual(
    output.map((e) => e[1]),
    [60, 60, 62, 62, 63],
  );
  assert.deepEqual(displayed, [0]);
  pump(1.08);
  assert.deepEqual(displayed, [0, 1, 2]);
  engine.setBackgroundPlayback(false);
  pump(1.18);
  assert.deepEqual(
    output.map((e) => e[1]),
    [60, 60, 62, 62, 63, 63],
  );
  engine.stop();
  assert.equal(engine.localNotes.length, 0);
  assert.equal(engine.schedulerTimer, null);
});

test("Auto • hardware, armed recording, live tempo and external sync keep the short queue", async (t) => {
  const { engine } = setup(t, [[track([on(120), off(140)])]]);
  engine.setPlaybackBuffer("auto");
  assert.equal(engine.aheadSeconds(0), 0.38);
  engine.setBackgroundPlayback(true);
  engine.setPortOutputResolver((p) =>
    p === 5 ? { id: "F", send() {}, clear() {} } : null,
  );
  assert.equal(engine.aheadSeconds(0), 0.15);
  engine.setPortOutputResolver(null);
  engine.setRecordArmed(true);
  assert.equal(engine.aheadSeconds(0), 0.15);
  engine.setRecordArmed(false);
  for (const mode of ["tap", "midiClock", "mtc"]) {
    engine.setSyncMode(mode);
    assert.equal(engine.aheadSeconds(0), 0.15);
  }
  engine.setSyncMode("internal");
  assert.equal(engine.aheadSeconds(0), 1.2);
  engine.setBackgroundPlayback(false);
  await engine.start();
  engine.setTempo(100);
  assert.equal(engine.aheadSeconds(11), 0.15);
  assert.equal(engine.aheadSeconds(13), 0.38);
  engine.setPlaybackBuffer("live");
  assert.equal(engine.aheadSeconds(13), 0.15);
});

test("Mute • restore only future synth attacks, their track cuts and lights, including a following row", async (t) => {
  const { engine, output, pump, activity, clocks } = setup(
    t,
    [
      [
        track([on(0), off(18), on(48, 64)]),
        track([on(36, 81), off(88, 81)], 1),
      ],
      [track([on(4, 65), off(32, 65)])],
    ],
    96,
  );
  engine.setPlaybackBuffer("auto");
  engine.setMidiClockEnabled(true);
  engine.toggleMute(0);
  await engine.start();
  pump(0.06);
  assert.deepEqual(
    output.map((e) => e[1]),
    [81, 81],
  );
  const ticks = clocks.length;
  engine.toggleMute(0);
  assert.deepEqual(
    output.map((e) => e[1]),
    [81, 81, 64, 64, 65, 65],
  );
  near(output[2][2], 0.125);
  near(output[3][2], 0.25);
  near(output[4][2], 0.25 + 4 / 384);
  assert.equal(clocks.length, ticks);
  pump(0.16);
  pump(0.3);
  assert.deepEqual(activity, [81, 64, 65]);
});
test("Solo • bringing back a slot never repeats another slot, elapsed note or a MIDI command", async (t) => {
  const { engine, synth, output, pump } = setup(t, [
    [
      track([on(72, 60), off(96, 60)]),
      track(
        [
          on(8, 67),
          off(18, 67),
          { type: "program_change", program: 93, tick: 74 },
          on(88, 68),
          off(113, 68),
        ],
        1,
      ),
    ],
  ]);
  const pc = t.mock.method(synth, "programChange", () => {});
  engine.setPlaybackBuffer("auto");
  await engine.start();
  pump(0.08);
  engine.toggleSolo(0);
  engine.toggleSolo(1);
  assert.deepEqual(
    output.map((e) => e[1]),
    [67, 67, 60, 68, 60, 68, 68, 68],
  );
  assert.equal(pc.mock.callCount(), 1);
  engine.toggleSolo(1);
  engine.toggleSolo(0);
  assert.equal(pc.mock.callCount(), 1);
  assert.deepEqual(
    output.slice(-2).map((e) => e[1]),
    [68, 68],
  );
});
