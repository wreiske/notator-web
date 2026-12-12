const assert = require("node:assert/strict");
require("./register.cjs");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

const on = (tick, note = 60) => ({ type: "note_on", tick, note, velocity: 96 });
const off = (tick, note = 60) => ({ type: "note_off", tick, note });
function track(events, slot = 0, offsetTicks = 0) {
  return {
    slot,
    channel: 0,
    pattern: 1,
    chain: 0,
    indexInPattern: slot,
    offsetTicks,
    events,
  };
}

// Inject independent audio and wall clocks. A pump represents one timer callback,
// so tests can simulate long frames without sleeping or needing a MIDI device.
function setup(t, rows, length = 192, options = {}, source = {}) {
  let time = 0;
  const output = [],
    clicks = [],
    activity = [],
    displayed = [],
    clocks = [];
  const engine = new PlaybackEngine();
  const ctx = {
    get currentTime() {
      return 10 + time;
    },
  };
  const synth = engine.getSynth();
  t.mock.method(performance, "now", () => time * 1000);
  for (const name of ["init", "panic", "resetControllers", "preloadForSong"]) {
    t.mock.method(synth, name, () => {});
  }
  t.mock.method(synth, "getAudioContext", () => ctx);
  t.mock.method(synth, "playClick", (_, when) => clicks.push(when - 10));
  t.mock.method(synth, "noteOn", (_, key, vel, when) =>
    output.push(["on", key, when - 10, time]),
  );
  t.mock.method(synth, "noteOff", (_, key, when) =>
    output.push(["off", key, (when ?? ctx.currentTime) - 10, time]),
  );
  const song = {
    ticksPerBeat: 192,
    ticksPerMeasure: 768,
    tempo: 120,
    activePatternIndex: 1,
    patterns: [{ index: 1, tracks: rows[0], totalTicks: length }],
    tracks: rows[0],
    arrangement: rows.map((_, i) => ({
      patternIndex: 1,
      tickPosition: i * length,
      lengthTicks: length,
      chains: [],
    })),
    ...options,
  };
  engine.loadSong(song, {
    rowTracks: (i) => rows[i],
    patternTracks: () => rows[0],
    patternTempoMap: () => song.tempoMap,
    ...source,
  });
  engine.setCallbacks({
    onArrangementChange: (i) => displayed.push(i),
    onTrackEvent: (_, e) => activity.push(e.note),
  });
  engine.setMidiClockTransport({
    sendSpp() {},
    sendRealtime(status, timestamp) {
      if (status === 0xf8) clocks.push(timestamp / 1000);
    },
  });
  t.after(() => engine.unloadSong());
  function pump(at) {
    time = at;
    clearTimeout(engine.schedulerTimer);
    engine.scheduleLoop();
  }
  return {
    engine,
    synth,
    output,
    clicks,
    activity,
    displayed,
    clocks,
    pump,
    advanceAudio: (at) => {
      time = at;
    },
  };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} ≠ ${expected}`);
}

module.exports = { setup, on, off, track, near };
