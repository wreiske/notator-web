// Replay the timing of every F8 from midi321.py through the input meter.
// Use one continuous clock per file. This checks arrival time independently
// of deliberate Start/Continue resets (covered in studio-check.test.cjs).
const { createHash } = require("node:crypto");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { wire } = require("./midi-reference.cjs");
require("../../tests/register.cjs");
const { ClockCheck } = require("../../lib/midi/clock-check.ts");

function compare(folder) {
  const counts = { files: 0, pulses: 0, beats: 0, maxBpmError: 0 };
  const jitter = [];
  let gapWindows = 0;
  for (const d of readdirSync(folder).sort()) {
    if (!/^\d+$/.test(d)) continue; // Exclude scratch and abandoned captures.
    const path = join(folder, d, "midi.txt");
    const meta = JSON.parse(
      readFileSync(join(folder, d, "capture.json"), "utf8"),
    );
    assert.equal(
      createHash("sha256").update(readFileSync(path)).digest("hex"),
      meta.wire,
      "Damaged capture",
    );
    const { clocks } = wire(path);
    counts.files++;
    counts.pulses += clocks.length;
    const meter = new ClockCheck();
    for (let i = 0; i < clocks.length; i++) {
      meter.receive(0xf8, clocks[i]);
      if (!i || i % 24) continue;
      const v = meter.read();
      assert.equal(v.pulses, i + 1);
      assert.equal(v.intervals, Math.min(i, 96));
      const ms = clocks[i] - clocks[i - 24];
      assert(ms > 0);
      const err = Math.abs(v.bpm - 60000 / ms);
      assert(err < 1e-8);
      counts.maxBpmError = Math.max(counts.maxBpmError, err);
      counts.beats++;
      const gaps = clocks
        .slice(i - v.intervals + 1, i + 1)
        .map((v, k) => v - clocks[i - Math.min(i, 96) + k]);
      assert.equal(Math.max(...gaps), v.longest);
      assert.equal(v.grouped, gaps.filter((g) => !g).length);
      if (v.jitter !== undefined) jitter.push(v.jitter);
      if (v.gaps) gapWindows++;
    }
    assert.equal(meter.read().pulses, clocks.length);
  }
  assert(counts.beats > 0, "No measured clocks in " + folder);
  jitter.sort((a, b) => a - b);
  const percentile = (p) =>
    Number(jitter[Math.ceil(p * jitter.length) - 1].toFixed(3));
  return {
    ...counts,
    windows: jitter.length,
    gapWindows,
    medianJitterMs: percentile(0.5),
    p95JitterMs: percentile(0.95),
  };
}
const folders = process.argv.slice(2);
assert(
  folders.length,
  "usage: node tools/oracle/studio-clock.cjs <take-folder> …",
);
folders.forEach((folder) => console.log(folder, compare(folder)));
