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
  function advanceTo(ms) {
    while (elapsed < ms) {
      const step = Math.min(20, ms - elapsed);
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
