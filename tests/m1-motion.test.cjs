const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { m1Pitch, m1DelayMs } = require("../lib/midi/m1-voice.ts");
const { M1Generators, m1MovesFilter } = require("../lib/midi/m1-motion.ts");

function param() {
  const points = [];
  return {
    points,
    setValueAtTime: (v, at) => points.push([v, at]),
    setTargetAtTime: (v, at) => points.push([v, at]),
    linearRampToValueAtTime: (v, at) => points.push([v, at]),
    cancelScheduledValues(at) {
      while (points.length && points.at(-1)[1] >= at) points.pop();
    },
  };
}
function context() {
  const waves = [],
    gains = [];
  function source() {
    const node = {
      offset: param(),
      frequency: param(),
      connect() {},
      disconnect() {},
      start(t) {
        this.startTime = t;
      },
      stop() {
        this.stopped = true;
      },
    };
    waves.push(node);
    return node;
  }
  return {
    currentTime: 1,
    waves,
    gains,
    createConstantSource: source,
    createOscillator: source,
    createGain() {
      const gain = { gain: param(), connect() {}, disconnect() {} };
      gains.push(gain);
      return gain;
    },
  };
}

test("M1 pitch uses signed stages and monotonic velocity sensitivity, including key-up mid-attack", () => {
  const ctx = context();
  const o = { pitch: [-99, 36, 99, 36, 27, -99, 99, 99] };
  for (const [velocity, length, level] of [
    [1, 0.128, 0],
    [64, 0.032, 1200],
    [127, 0.008, 1200],
  ]) {
    const v = m1Pitch(ctx, param(), o, velocity, 1);
    const source = ctx.waves.at(-1);
    const points = source.offset.points;
    assert.deepEqual(points.slice(0, 2), [
      [-level, 1],
      [level, 1 + length],
    ]);
    v.release(1 + length / 2);
    assert.equal(points.length, 3);
    assert(Math.abs(points[1][0]) < 1e-6);
    assert.equal(points[2][0], -level);
    v.close();
    assert(source.stopped);
  }
  assert.equal(m1Pitch(ctx, param(), { pitch: null }, 50, 1), undefined);
});

test("M1 generators share phase per program and port, split by key sync and honor the oscillator mask", () => {
  const ctx = context();
  const bank = new M1Generators();
  const modulation = {
    pitch: [0xa1, 45, 36, 5],
    filter: [0x62, 42, 0, 0],
    pressure: [0, 30, 0, 15, 0],
    joystick: [0, 99, 3, 99, 3],
  };
  const state = { pressure: 0, modulation: 0, cc2: 0, wheel: 0 };
  const connect = (lane, number, at) => {
    assert(m1MovesFilter({ modulation, number }));
    const voice = bank.connect(
      ctx,
      lane,
      { modulation, number },
      param(),
      param(),
      at,
    );
    voice.update(state, at);
    return voice;
  };
  const a = connect(0, 1, 2);
  const b = connect(0, 1, 3);
  const c = connect(0, 2, 4);
  const other = connect(16, 2, 5);
  assert.deepEqual(
    ctx.waves.map((w) => [w.type, w.startTime]),
    [
      ["sawtooth", 2],
      ["sawtooth", 1],
      ["sawtooth", 3],
      ["sawtooth", 1],
    ],
  );
  const [pitch, filter] = ctx.gains.map((g) => g.gain.points);
  assert.equal(pitch.at(-1)[1], 2 + m1DelayMs(36) / 1000);
  const initial = pitch.at(-1)[0];
  a.update({ ...state, cc2: 127 }, 2.1);
  assert.equal(pitch.at(-1)[0], initial);
  assert(filter.at(-1)[0] < 0);
  a.update({ ...state, modulation: 127 }, 2.2);
  assert(pitch.at(-1)[0] > initial);
  assert(Math.abs(filter.at(-1)[0]) === 0);
  a.close();
  assert(ctx.waves[0].stopped && !ctx.waves[1].stopped);
  b.close();
  assert(!ctx.waves[1].stopped);
  c.close();
  assert(ctx.waves[1].stopped && !ctx.waves[3].stopped);
  other.close();
  assert(ctx.waves.every((w) => w.stopped));
});
