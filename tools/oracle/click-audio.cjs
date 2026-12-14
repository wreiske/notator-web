// Offline only. Compare the onsets in Hatari PCM with the register writes,
// then compare isolated reference beats with real, speaker-free Web Audio.
require("../../tests/register.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { OfflineAudioContext } = require("node-web-audio-api");
const { SynthFallback } = require("../../lib/midi/synth-fallback.ts");
const { cases } = require("./click321.cjs");
const { readFileSync: read } = fs;

function onsets(pcm, sr) {
  const indices = [];
  let prev = -Infinity;
  for (let i = 0; i < pcm.length; i++) {
    if (pcm[i] < 10000 / 32768) continue;
    if (i - prev > 0.01 * sr) indices.push(i);
    prev = i;
  }
  return indices;
}
function statistics(sr) {
  let count = 0;
  const magnitudes = Array(32).fill(0),
    energy = Array(161).fill(0);
  return {
    add(pcm, at) {
      const n = ++count;
      const step = (sr * (32 * 384)) / 8010613;
      for (let i = 0; i < 32; i++) {
        // Keep a quarter millisecond away from each envelope transition.
        const lo = at + Math.round(i * step + sr * 0.00027),
          hi = at + Math.round((i + 1) * step - sr * 0.00027);
        let min = Infinity,
          max = -Infinity;
        for (let j = lo; j < hi; j++) {
          min = Math.min(min, pcm[j]);
          max = Math.max(max, pcm[j]);
        }
        magnitudes[i] += max - min;
      }
      // Fit the main spectral peak in the first 32 isolated beats.
      if (n > 32) return;
      for (let k = 0; k < energy.length; k++) {
        const angle = (2 * Math.PI * (2111 + k / 8)) / sr;
        const a = Math.cos(angle),
          b = Math.sin(angle);
        let re = 1,
          im = 0,
          x = 0,
          y = 0;
        for (let i = at; i < at + Math.round(32 * step); i++) {
          x += re * pcm[i];
          y += im * pcm[i];
          const prior = re;
          re = re * a - im * b;
          im = prior * b + im * a;
        }
        energy[k] += x * x + y * y;
      }
    },
    report() {
      assert(count >= 32);
      const hz = 2111 + energy.indexOf(Math.max(...energy)) / 8;
      return {
        count,
        hz,
        level: magnitudes[0] / count,
        curve: magnitudes.map((m) => m / magnitudes[0]),
      };
    },
  };
}
function readReference(folder) {
  let seen = 0,
    muted = 0,
    longest = 0;
  const stats = statistics(44100);
  for (const key of Object.keys(cases)) {
    const dir = path.join(folder, key);
    assert(fs.existsSync(path.join(dir, "click.json")), key);
    const { pulses } = JSON.parse(read(path.join(dir, "click.json")));
    const wav = read(path.join(dir, "click.wav"));
    assert.equal(wav.toString("ascii", 0, 4), "RIFF");
    assert.equal(wav.readUInt32LE(24), 44100);
    assert.equal(wav.toString("ascii", 36, 40), "data");
    assert.equal(wav.length - 44, wav.readUInt32LE(40));
    const pcm = new Float32Array((wav.length - 44) / 4);
    for (let i = 0; i < pcm.length; i++)
      pcm[i] = wav.readInt16LE(44 + 4 * i) / 32768;
    // TOS's key click precedes playback. The Stop reinitialization
    // is audible even when there are no click beats.
    const starts = onsets(pcm, 44100).slice(1);
    if (!pulses.length) {
      assert.equal(starts.length, 1, key);
      muted++;
      continue;
    }
    assert.equal(starts.length, pulses.length, key);
    seen += starts.length;
    for (let i = 1; i < starts.length; i++) {
      const elapsed = (starts[i] - starts[0]) / 44100;
      const chip = (pulses[i][1] - pulses[0][1]) / 8021247;
      longest = Math.max(longest, 1000 * Math.abs(elapsed - chip));
      if (starts[i] - starts[i - 1] > 4410 && starts[i + 1] - starts[i] > 4410)
        stats.add(pcm, starts[i]);
    }
  }
  return { seen, muted, longest, reference: stats.report() };
}

async function render(sr) {
  const ctx = new OfflineAudioContext(2, Math.ceil(5.2 * sr), sr);
  Object.defineProperty(ctx, "state", { get: () => "running" });
  const saved = global.AudioContext;
  const synth = new SynthFallback();
  try {
    global.AudioContext = class {
      constructor() {
        return ctx;
      }
    };
    await synth.init();
  } finally {
    if (saved) global.AudioContext = saved;
    else delete global.AudioContext;
  }
  const times = Array.from({ length: 32 }, (_, i) => 0.1 + i * 0.15167);
  for (let i = 0; i < 32; i++) synth.playClick(i % 4 === 0, times[i], true);
  // Exercise rapid retriggers as well as separated beats.
  for (let i = 0; i < 10; i++) times.push(4.96 + 0.02 * i);
  for (const time of times.slice(32)) synth.playClick(false, time, true);
  const audio = await ctx.startRendering();
  const pcm = Float32Array.from(audio.getChannelData(0), (x) => x / 0.55);
  const starts = onsets(pcm, sr);
  assert.equal(starts.length, times.length);
  const stats = statistics(sr);
  let latest = 0;
  for (let i = 0; i < starts.length; i++) {
    latest = Math.max(latest, 1000 * Math.abs(starts[i] / sr - times[i]));
    if (i < 32) stats.add(pcm, starts[i]);
  }
  return { latest, ...stats.report() };
}
async function main() {
  const { seen, muted, longest, reference } = readReference(process.argv[2]);
  assert.equal(muted, 216);
  assert(longest < 1, "Audio and chip intervals differ by at least 1 ms");
  assert(Math.abs(reference.hz - 2121.45) < 0.5);
  console.log({
    seen,
    muted,
    longest,
    beats: reference.count,
    hz: reference.hz,
    level: reference.level,
  });
  for (const sr of [32000, 44100, 48000, 88200, 96000]) {
    const { latest, hz, level, curve } = await render(sr);
    const difference = Math.max(
      ...curve.map((x, i) => Math.abs(x - reference.curve[i])),
    );
    console.log(sr, { hz, level, latest, difference });
    assert(Math.abs(hz - reference.hz) < 0.5);
    assert(Math.abs(level - reference.level) < 0.005);
    assert(latest < 0.35);
    assert(difference < 0.005);
  }
}
if (require.main === module) void main();
