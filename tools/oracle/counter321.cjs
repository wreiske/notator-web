// Supply clock inputs, never MIDI data, to the three paced replays.
// Compare their packet reservations with the wire after scheduling.
const { join } = require("node:path");
const { readFileSync, existsSync, writeFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const { plans, build, factor, intervals } = require("./idle321.cjs");
const { sequence, playback, openSonDocument } = require("./midi-corpus.cjs");
const { AtariServiceCounter } = require("../../lib/playback/midi-wire.ts");
const { wire } = require("./midi-reference.cjs");
const { checkStatus } = require("./status321.cjs");

async function compare(root, name, fixture) {
  const plan = plans[name];
  assert(plan, name);
  const path = join(root, name);
  const data = await build(plan);
  assert.deepEqual(readFileSync(path + ".SON"), data);
  const read = (f) => JSON.parse(readFileSync(join(path, f), "utf8"));
  // At N:14bac a different pair of state words may relocate playback
  // on every release. Keep these restarts apart from counter effects.
  if (existsSync(join(path, "setup.json"))) {
    const marks = read("setup.json");
    const where = marks.filter((m) => m.branch === "locate");
    if (where[0]?.releaseSeek) {
      const releases = marks.filter((m) => m.branch === "off");
      assert(releases.length > 0 && releases.every((m) => m.releaseSeek));
      assert.equal(
        marks.filter((m) => m.branch === "release").length,
        releases.length,
      );
      assert.equal(where.length, releases.length + 1);
      return { seeks: releases.length };
    }
  }
  const { seed, start, skips } = read("counter.json");
  assert.equal(start, 0);
  const step = plan.scale / factor(plan);
  const last =
    16 +
    intervals[plan.family].reduce(
      (n, v) => n + Math.ceil(v / factor(plan)) * factor(plan),
      0,
    );
  const missed = [];
  let tails = 0;
  for (const [tick, depth, busy] of skips) {
    const service = tick / step;
    if (service > last) continue;
    assert(depth > 0 || busy);
    if (busy) tails++;
    missed.push(service);
  }
  const counter = new AtariServiceCounter(seed, missed);
  const initial = new AtariServiceCounter(seed);
  const d = await openSonDocument(data);
  try {
    const song = d.songData(),
      seq = sequence(song, d);
    const direct = await playback(d, song, seq.start, seq.stop, []);
    const paced = (profile) =>
      playback(
        d,
        song,
        seq.start,
        seq.stop,
        [],
        (engine) => engine.setDinTiming(true, true, profile),
        direct,
      );
    const estimate = await paced(),
      keyed = await paced(initial),
      measured = await paced(counter);
    const observed = [];
    const cap = wire(join(path, "midi.txt"), (status, size, sent) => {
      if (status < 240)
        observed.push([size, sent, status, status === observed.at(-1)?.[2]]);
    });
    assert.deepEqual(cap.clocks, []);
    assert.deepEqual(
      cap.messages.splice(-16).map((m) => m.bytes),
      Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
    );
    assert.deepEqual(
      cap.messages.map((m) => m.bytes),
      direct.messages.map((m) => m.bytes),
      name,
    );
    const audit = checkStatus(path, observed, measured.reserved);
    const sizes = observed.slice(0, -16).map(([n, full]) => (full ? n : n - 1));
    const errors = (p) => p.reserved.filter((n, i) => n !== sizes[i]).length;
    const expected = direct.messages.length;
    assert.equal(expected, sizes.length);
    assert.equal(expected, intervals[plan.family].length * 2);
    // Store only synthetic event positions and the independently captured
    // clock and length data. No song files or emulator state are needed in CI.
    if (fixture) {
      const positions = direct.messages.map((m) => m.tick * factor(plan));
      assert(
        direct.messages.every(
          (m) => m.bytes[0] === 0x92 && m.bytes.length === 3,
        ),
      );
      fixture[name] = { seed, missed, positions, lengths: sizes.join("") };
    }
    const result = {
      songs: 1,
      messages: expected,
      sweep: 16,
      omissions: sizes.filter((n) => n === 2).length,
      nested: missed.length - tails,
      tails,
      estimate: errors(estimate),
      seed: errors(keyed),
      withBusy: errors(measured),
    };
    if (result.withBusy) {
      console.error(name, result, audit.missed);
      for (const [i, n] of measured.reserved.entries())
        if (n !== sizes[i])
          console.error("at", i, direct.messages[i].tick, seed, sizes[i], n);
      process.exitCode = 1;
    }
    return result;
  } finally {
    d.close();
  }
}
async function main() {
  const [dir, ...keys] = process.argv.slice(2);
  assert(
    dir &&
      process.env.NOTATOR_DIN === "running" &&
      process.env.NOTATOR_CLOCK !== "exact",
  );
  const totals = {};
  const file = process.env.ORACLE_COUNTER_FIXTURE;
  const fixture = file ? {} : undefined;
  for (const key of keys.length ? keys : Object.keys(plans)) {
    try {
      const sample = await compare(dir, key, fixture);
      if (sample.seeks) console.log(key, sample);
      for (const [k, v] of Object.entries(sample))
        totals[k] = (totals[k] || 0) + v;
    } catch (e) {
      console.error(key, e.message.slice(0, 162));
      process.exitCode = 1;
    }
  }
  console.log(totals);
  if (file && !process.exitCode) {
    const rows = Object.entries(fixture).map(
      ([key, data]) => `  ${JSON.stringify(key)}: ${JSON.stringify(data)}`,
    );
    writeFileSync(file, "{\n" + rows.join(",\n") + "\n}\n", { flag: "wx" });
  }
}
if (require.main === module) void main();
module.exports = { compare };
