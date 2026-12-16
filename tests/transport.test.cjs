const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

const on = (tick, note) => ({ type: "note_on", tick, note, velocity: 96 });
const off = (tick, note) => ({ type: "note_off", tick, note });

// Each row is a distinct one-beat pattern. Keep the two clocks at different
// origins so a Web Audio timestamp cannot be mistaken for a MIDI timestamp.
function setup(t, patterns) {
  const rows = patterns.map((tracks, i) => tracks.map((events, slot) => ({
    slot, channel: 0, pattern: i + 1, chain: 0, indexInPattern: slot, offsetTicks: 0, events,
  })));
  const engine = new PlaybackEngine();
  const synth = engine.getSynth();
  const output = [], positions = [], modes = [];
  let elapsed = 0;
  const ctx = { get currentTime() { return 10 + elapsed / 1000; } };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(synth, "init", () => {});
  t.mock.method(synth, "getAudioContext", () => ctx);
  t.mock.method(synth, "noteOn", (_, note, velocity, when) => output.push(["on", note, when - 10]));
  t.mock.method(synth, "noteOff", (_, note, when) => output.push(["off", note, (when ?? ctx.currentTime) - 10]));
  engine.loadSong({
    ticksPerBeat: 192, ticksPerMeasure: 768, tempo: 120, activePatternIndex: 1,
    tracks: rows[0],
    patterns: rows.map((tracks, i) => ({ index: i + 1, tracks, totalTicks: 192 })),
    arrangement: rows.map((_, i) => ({
      patternIndex: i + 1, tickPosition: i * 192, lengthTicks: 192, chains: [],
    })),
  }, {
    rowTracks: i => rows[i], patternTracks: n => rows[n - 1], patternTempoMap: () => [],
  });
  engine.setCallbacks({
    onPositionChange: (_, tick) => positions.push(tick),
    onArrangeModeChange: enabled => modes.push(enabled),
  });
  t.after(() => engine.stop(true));
  function advanceTo(ms, interval = 20) {
    while (elapsed < ms) {
      const step = Math.min(interval, ms - elapsed);
      elapsed += step;
      t.mock.timers.tick(step);
    }
  }
  return { engine, output, positions, modes, advanceTo };
}

test("muting after MIDI lookahead leaves no stuck attack or gaps on another slot", async t => {
  const { engine, advanceTo } = setup(t, [[
    [on(0, 60), on(48, 64), off(140, 60), off(144, 64)],
    [on(0, 71), on(36, 67), off(128, 67), off(136, 71)],
  ]]);
  const pending = [], held = new Set();
  function sounding() {
    pending.sort((a, b) => a.when - b.when);
    while (pending.length && pending[0].when <= performance.now()) {
      const { bytes: [status, note, velocity] } = pending.shift();
      if (status === 0x90 && velocity) held.add(note);
      if (status === 0x80 || (status === 0x90 && !velocity)) held.delete(note);
      if (status === 0xb0 && note === 123) held.clear();
    }
    return [...held].sort();
  }
  engine.setMidiOutput({
    id: "hardware",
    send(bytes, when = performance.now()) { pending.push({ bytes, when }); },
    clear() { sounding(); pending.length = 0; },
  });
  await engine.start();
  advanceTo(20);
  assert.deepEqual(sounding(), [60, 71]);
  assert.ok(pending.some(p => p.bytes[0] === 0x90 && p.bytes[1] === 64));
  engine.toggleMute(0);
  assert.deepEqual(sounding(), [71]);
  advanceTo(180);
  assert.deepEqual(sounding(), [67, 71]);
  advanceTo(420);
  assert.deepEqual(sounding(), [], "a queued attack must not survive its muted release");
});

const twoPatterns = [
  [[on(0, 60), off(48, 60)]],
  [[on(0, 62), off(48, 62)]],
];

test("choosing a pattern during playback leaves Arrange and loops just the selection", async t => {
  const { engine, output, modes, advanceTo } = setup(t, twoPatterns);
  engine.setLoop(true);
  await engine.start();
  advanceTo(60);
  output.length = 0;
  engine.setCurrentPattern(2);
  assert.equal(engine.isUsingArrangement(), false);
  assert.deepEqual(modes, [false]);
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 0);
  advanceTo(1160);
  assert.deepEqual(output.filter(e => e[0] === "on").map(e => e[1]), [62, 62, 62]);
});

test("the first Stop holds a later row and the second rewinds to row one", async t => {
  const { engine, output, advanceTo } = setup(t, twoPatterns);
  await engine.start();
  advanceTo(625);
  engine.stop();
  assert.equal(engine.getState(), "stopped");
  assert.equal(engine.getCurrentTick(), 48);
  assert.equal(engine.getSongTick(), 240);
  engine.stop();
  assert.equal(engine.getCurrentEntryTickPosition(), 0);
  assert.equal(engine.getSongTick(), 0);
  output.length = 0;
  await engine.cont();
  assert.deepEqual(output[0].slice(0, 2), ["on", 60]);
});

const attacks = output => output.filter(event => event[0] === "on").map(event => event[1]);

test("a pending song Start cannot rewind a newly opened editor", async t => {
  const { engine, output } = setup(t, twoPatterns);
  engine.seekSongTick(240);
  const starting = engine.start();
  engine.beginEditor(192);
  await starting;
  assert.equal(engine.getSongTick(), 240);
  assert.deepEqual(attacks(output), []);
  engine.endEditor();
});

test("opening the piano roll retracts next-row lookahead and ends on the audible row", async t => {
  const { engine, output, advanceTo } = setup(t, twoPatterns);
  // Emulate the synth cancelling queued voices on a transport panic.
  t.mock.method(engine.getSynth(), "panic", () => {
    while (output.at(-1)?.[2] > performance.now() / 1000) output.pop();
  });
  await engine.start();
  advanceTo(400);
  assert.deepEqual(attacks(output), [60, 62], "row two is queued but not audible yet");
  const before = engine.getCurrentTick();
  engine.beginEditor(192);
  assert.equal(engine.getCurrentTick(), before);
  assert.equal(engine.getState(), "playing");
  advanceTo(600);
  assert.deepEqual(attacks(output), [60]);
  assert.notEqual(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 0);

  engine.endEditor();
  output.length = 0;
  await engine.play();
  advanceTo(1200);
  assert.equal(engine.getCurrentEntryTickPosition(), 192);
  assert.deepEqual(attacks(output), [60, 62]);
});

test("piano roll playback, region looping and Stop stay in row two, then restore the song cycle", async t => {
  const { engine, output, advanceTo } = setup(t, [
    twoPatterns[0],
    [[on(24, 62), off(48, 62), on(120, 64), off(144, 64)]],
    [[on(0, 65), off(48, 65)]],
  ]);
  engine.setLoop(true);
  engine.setLocators(0, 288);
  engine.setCycle(true);
  engine.jumpToArrangementEntry(1);
  engine.beginEditor(192);
  await engine.play();
  advanceTo(540);
  assert.deepEqual(attacks(output), [62, 64], "the song locator halfway through this row is ignored");
  assert.notEqual(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 192);

  output.length = 0;
  engine.setLoopRegion(24, 96);
  engine.seekTo(24);
  await engine.play();
  advanceTo(1040);
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getCurrentEntryTickPosition(), 192);
  assert.deepEqual(attacks(output), [62, 62, 62, 62]);
  engine.stopEditor();
  assert.notEqual(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 192 + 24);
  engine.endEditor();
  assert.equal(engine.getLoop(), true);
  assert.equal(engine.getCycle(), true);
  assert.deepEqual(engine.getLocators(), { left: 0, right: 288 });
  assert.deepEqual(engine.getLoopRegion(), { start: -1, end: -1 });
  output.length = 0;
  await engine.play();
  advanceTo(1280);
  assert.equal(engine.getCurrentEntryTickPosition(), 0);
  assert.deepEqual(attacks(output), [62, 60]);
});

test("changing the piano roll region live cancels queued wraps and a stalled timer stays in the row", async t => {
  const { engine, advanceTo } = setup(t, twoPatterns);
  engine.jumpToArrangementEntry(1);
  engine.beginEditor(192);
  await engine.play();
  advanceTo(320);
  engine.setLoopRegion(24, 72);
  assert.equal(engine.getCurrentTick(), 24, "cursor beyond new end jumps to the region start");
  advanceTo(1370, 1050); // 8 full 125 ms loops and 50 ms
  assert.equal(engine.getCurrentEntryTickPosition(), 192);
  assert.equal(engine.getCurrentTick(), 24 + 19);
  engine.setLoopRegion(-1, -1);
  advanceTo(1530);
  assert.ok(engine.getCurrentTick() > 72, "the latest wrap was cancelled");
  advanceTo(2530, 1000);
  assert.notEqual(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 192);
});

for (const mode of ["Arrange", "Pattern"]) {
  test(`${mode} audition uses unsaved Rust tracks only inside the editor and shares the live mix`, async t => {
    const phrase = note => [on(0, note), off(48, note)];
    const { engine, output } = setup(t, [twoPatterns[0], [62, 69, 76].map(phrase)]);
    if (mode === "Arrange") engine.jumpToArrangementEntry(1);
    else engine.setCurrentPattern(2);
    const preview = [80, 81, 82].map((note, slot) => ({
      slot, channel: 0, pattern: 2, chain: mode === "Arrange" ? 0 : -1,
      indexInPattern: slot, offsetTicks: 0, events: phrase(note),
    }));
    engine.toggleMute(0);
    engine.beginEditor(192);
    engine.prepareEditorPlayback(preview);
    await engine.play();
    assert.deepEqual(attacks(output), [81, 82], "mute set before opening remains in effect");

    engine.stopEditor();
    engine.toggleSolo(1);
    output.length = 0;
    await engine.play();
    assert.deepEqual(attacks(output), [81], "Stop keeps the draft and solo isolates the requested file slot");

    output.length = 0;
    engine.endEditor();
    assert.equal(engine.getState(), "playing");
    assert.equal(engine.isUsingArrangement(), mode === "Arrange");
    assert.deepEqual(attacks(output), [69], "closing restores the source while keeping solo and playback");
    engine.pause();
    engine.seekTo(0);
    engine.toggleSolo(1);
    output.length = 0;
    await engine.play();
    assert.deepEqual(attacks(output), [69, 76]);
  });
}

test("opening and closing the piano roll during playback keeps the song playing across rows", async t => {
  const { engine, output, advanceTo } = setup(t, twoPatterns);
  await engine.start();
  advanceTo(80);
  assert.equal(engine.getState(), "playing");
  engine.beginEditor(192);
  advanceTo(380); // lookahead reaches end of row 1 while editor is open, before row 1 finishes at 500ms
  assert.equal(engine.getState(), "playing");
  engine.endEditor();
  assert.equal(engine.getState(), "playing");
  advanceTo(650);
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getCurrentEntryTickPosition(), 192);
  assert.deepEqual(attacks(output), [60, 62]);
});

test("closing the piano roll with an active editor loop restores song Cycle without stopping", async t => {
  const { engine, output, advanceTo } = setup(t, twoPatterns);
  engine.setLocators(0, 384);
  engine.setCycle(true);
  await engine.start();
  advanceTo(100);
  engine.beginEditor(192);
  engine.setLoopRegion(0, 96);
  advanceTo(180);
  engine.endEditor();
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getCycle(), true);
  assert.deepEqual(engine.getLoopRegion(), { start: -1, end: -1 });
  output.length = 0;
  advanceTo(1200);
  assert.equal(engine.getState(), "playing");
  assert.deepEqual(attacks(output), [62, 60]);
});

test("closing the piano roll while paused or stopped never starts playback", async t => {
  const { engine, advanceTo } = setup(t, twoPatterns);
  engine.beginEditor(192);
  engine.endEditor();
  assert.equal(engine.getState(), "stopped");

  await engine.start();
  advanceTo(80);
  engine.pause();
  assert.equal(engine.getState(), "paused");
  engine.beginEditor(192);
  engine.endEditor();
  assert.equal(engine.getState(), "paused");
});

test("same-tick releases and retriggers retain the order supplied by Rust", async t => {
  const { engine, output } = setup(t, [[[
    on(0, 60), off(24, 60), on(24, 60), off(24, 60), on(24, 60), off(48, 60),
  ]]]);
  await engine.start();
  assert.deepEqual(output.map(e => e[0]), ["on", "off", "on", "off", "on", "off"]);
  assert.deepEqual(output.map(e => e[2]), [0, 0.0625, 0.0625, 0.0625, 0.0625, 0.125]);
});

test("live tempo changes preserve queued notes and phase across the following row", async t => {
  const phrase = base => [0, 48, 96, 144].flatMap((tick, i) => [
    on(tick, base + i), off(tick + 24, base + i),
  ]);
  const { engine, output, positions, advanceTo } = setup(t, [[phrase(60)], [phrase(64)]]);
  await engine.start();
  advanceTo(40);
  const before = engine.getSongTick();
  engine.setTempo(60);
  assert.equal(engine.getSongTick(), before);
  advanceTo(1450);
  const notes = output.filter(e => e[0] === "on");
  assert.deepEqual(notes.map(e => e[1]), [60, 61, 62, 63, 64, 65, 66, 67]);
  assert.deepEqual(notes.slice(0, 2).map(e => e[2]), [0, 0.125]);
  for (let i = 3; i < notes.length; i++) {
    assert.ok(Math.abs(notes[i][2] - notes[i - 1][2] - 0.25) < 1e-7);
  }
  assert.ok(positions.every((tick, i) => !i || tick >= positions[i - 1]));
  assert.equal(engine.getEffectiveBpm(), 60);
});
