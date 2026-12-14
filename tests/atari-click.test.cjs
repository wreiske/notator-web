const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cases,
  build,
  replay,
  groups,
} = require("../tools/oracle/click321.cjs");
const { renderAtariClick } = require("../lib/midi/atari-click.ts");

test("the sound chip and optional MIDI click match 432 Notator 3.21 captures", async () => {
  const results = {};
  let ticks = 0,
    midi = 0,
    clocks = 0;
  for (const p of Object.values(cases)) {
    const { data } = await replay(await build(p));
    ticks += data.sound.length;
    midi += data.midi.length;
    clocks += data.clocks;
    results[p.key] = data;
  }
  assert.deepEqual([ticks, midi, clocks], [5352, 2676, 65424]);
  assert.deepEqual(groups(results), require("./fixtures/click321.json"));
});

test("the Atari click has a fixed period, descending envelope and no persistent DC", () => {
  for (const rate of [16000, 32000, 44100, 48000, 88200, 96000, 192000]) {
    for (const start of [0, 12.345, 36000.01]) {
      const pcm = new Float32Array(Math.ceil(rate * 0.14));
      renderAtariClick(pcm, rate, start);
      const rises = [];
      for (let i = 1; i < rate * 0.01; i++)
        if (pcm[i] >= 0.1 && pcm[i - 1] < 0.1) rises.push(i);
      assert(rises.length >= 19);
      const duration = (rises.at(-1) - rises[0]) / rate;
      assert(Math.abs(duration - (rises.length - 1) / 2121.45) < 2 / rate);
      assert(Math.abs(Math.max(...pcm) - 0.53) < 0.01);
      assert(
        Math.max(...pcm.slice(Math.ceil(rate * 0.1)).map(Math.abs)) < 0.001,
      );
    }
  }
});
