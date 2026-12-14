// Uninterrupted opening F0..F7, notes every 31 ticks. Only Hatari file
// MIDI and an in-memory browser output are used.
const fs = require("node:fs"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process"),
  assert = require("node:assert/strict");
const { input } = require("./setup321.cjs");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { chooseLanding } = require("../../lib/playback/setup-jump.ts");
const cases = {};
for (const [tempo, scale, length] of [
  [92, 1, 17411],
  [116, 1, 14142],
  [181.2, 1, 10123],
  [242, 1, 7664],
  [61, 2, 13711],
  [115.56, 2, 7753],
  [144, 2, 6351],
  [144.01, 2, 6193],
  [152, 2, 6270],
  [180, 2, 5012],
  [223, 2, 4375],
  [249.99, 2, 3980],
]) {
  for (const [i, extra] of [0, 219, 650, 1172].entries()) {
    const key = [tempo, scale, length + extra].join("_");
    cases[key] = {
      tempo,
      scale,
      length: length + extra,
      clock: i !== 1,
      stride: 31,
    };
  }
}
async function record(dir, keys) {
  fs.mkdirSync(dir, { recursive: true });
  for (const key of keys) {
    const spec = cases[key];
    const dest = join(dir, key);
    const src = dest + ".SON";
    const bytes = await input(spec);
    fs.writeFileSync(src, bytes, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        src,
        "--work",
        dest,
        "--seconds",
        String(Math.ceil((16 * 60 * spec.scale) / spec.tempo) + 3),
      ],
      { env: { ...process.env, ORACLE_SETUP: "1" }, timeout: 70000 },
    );
    console.log(key, "recorded");
  }
}
async function compareOne(dir, key, bytes, opening, alternate = false) {
  const path = join(dir, key);
  const saved = fs.readFileSync(path + ".SON");
  assert.deepEqual(bytes, saved, "different synthetic input");
  const doc = await openSonDocument(bytes);
  try {
    const s = doc.songData(),
      end = s.stopTick;
    const events = JSON.parse(fs.readFileSync(join(path, "setup.json")));
    const lag = events.filter((t) => t.branch === "lag"),
      positions = events.filter((t) => t.branch === "locate");
    assert.equal(lag.length, 1);
    const diff = lag[0].live - lag[0].processed;
    assert(diff === 0x600 || (s.fileTickScale === 2 && diff === 0x601));
    assert.equal(positions.length, 2);
    const expected = wire(join(path, "midi.txt"));
    const tr = [];
    let jump;
    // Run the normal player first to prove that it still keeps all notes.
    const direct = await playback(doc, s, 0, end, [], (engine) => {
      engine.setDinTiming(true);
      jump = engine.inspectSetupJump(1, 0);
      engine.setDinTiming(false);
      assert(!jump.reason, jump.reason);
      if (alternate) jump = chooseLanding(jump, jump.alternate.position);
    });
    // N:15c7c requests a seek. The position is sampled again at N:17514,
    // even with clock output disabled. Keep older, off-edge traces useful.
    const raw = events.filter((t) => t.branch === "align").at(-1) ?? positions[1];
    const measured = Math.floor(raw.live / (48 * s.fileTickScale));
    assert.equal(jump.position, measured, "landing");
    const timerError = Math.abs(
      raw.live - (opening?.liveTick ?? doc.sysexTiming(1, 0).peakLag),
    );
    assert(timerError <= 8, "timer outside the uncertainty band");
    const initial = direct.messages.filter(
      (m) => m.bytes[0] === 240 || m.tick >= jump.resume,
    );
    const stopped = expected.messages.splice(-16).map((m) => m.bytes);
    assert.deepEqual(
      stopped,
      Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
    );
    const original = expected.messages.filter((m) => m.bytes[0] !== 242);
    const spp = expected.messages
      .filter((m) => m.bytes[0] === 242)
      .map((m) => m.bytes[1] + 128 * m.bytes[2]);
    if (spp[0] === 0 && !direct.spp.length) spp.shift();
    assert.deepEqual(
      spp,
      direct.spp.concat(direct.clocks.length ? [measured] : []),
    );
    assert.deepEqual(
      original.map((m) => m.bytes),
      initial.map((m) => m.bytes),
      "note suffix",
    );
    assert.equal(
      direct.messages.length - initial.length,
      jump.attacks + jump.releases,
    );
    assert.equal(
      expected.clocks.length,
      direct.clocks.length ? direct.clocks.length - jump.resume / 8 + 1 : 0,
    );
    // Use the comparison as an expectation only. The scheduler sees just
    // a local request from the same read-only inspector as the browser.
    const paced = await playback(
      doc,
      s,
      0,
      end,
      tr,
      null,
      { ...direct, spp, messages: initial, clocks: expected.clocks },
      false,
      jump,
    );
    assert.deepEqual(expected.transport, direct.transport);
    const stream = tr.filter((m) => m.bytes[0] < 248);
    const after = stream.findIndex((m) => m.bytes[0] === 240);
    assert(after >= 0);
    const packets = stream.slice(after);
    const offset = expected.messages.findIndex((m) => m.bytes[0] === 240);
    assert.deepEqual(
      packets.map((m) => m.bytes),
      expected.messages.slice(offset).map((m) => m.bytes),
      "setup, position and notes",
    );
    assert.deepEqual(doc.toBytes(), new Uint8Array(bytes), "source modified");
    const firstPulse = expected.clocks[0] ?? original[0].time;
    const zero = firstPulse - (paced.pulses[0] ?? paced.packets[0]);
    const diffs = (a, b) => a.map((n, i) => Math.abs(n - b[i] - zero));
    if (expected.clocks.length) {
      const count = opening?.packets ?? 1;
      const at = expected.messages[offset + count];
      assert.equal(at.bytes[0], 242);
      assert(expected.clocks[0] < at.time && at.time < expected.clocks[1]);
      const index = tr.findIndex((p) => p.bytes[0] === 240);
      assert.deepEqual(
        tr.slice(index - 1, index + count + 2).map((p) => p.bytes[0]),
        [248, ...Array(count).fill(240), 242, 248],
      );
    }
    return {
      timerError,
      attacks: jump.attacks,
      releases: jump.releases,
      positions: spp.filter(Boolean).length,
      messages: diffs(
        original.map((m) => m.time),
        paced.packets,
      ),
      pulses: diffs(expected.clocks, paced.pulses),
    };
  } finally {
    doc.close();
  }
}
function stats(seq) {
  seq.sort((a, b) => a - b);
  const at = (n) => +(seq[Math.floor(n * (seq.length - 1))] || 0).toFixed(3);
  return { n: seq.length, median: at(0.5), p99: at(0.99), max: at(1) };
}
async function compare(dir, keys) {
  let n = 0,
    attacks = 0,
    releases = 0,
    positions = 0;
  const timer = [],
    packets = [],
    pulses = [];
  for (const key of keys) {
    try {
      const q = await compareOne(dir, key, await input(cases[key]));
      n++;
      attacks += q.attacks;
      releases += q.releases;
      positions += q.positions;
      timer.push(q.timerError);
      packets.push(...q.messages);
      pulses.push(...q.pulses);
    } catch (err) {
      console.error(
        key,
        err.message.slice(0, 230),
        err.stack.split("\n").find((line) => line.includes("at ")),
      );
      process.exitCode = 1;
    }
  }
  console.log({
    n,
    attacks,
    releases,
    positions,
    timerError: stats(timer),
    packetsMs: stats(packets),
    pulsesMs: stats(pulses),
  });
}

if (require.main === module) {
  const [dir, op, ...ids] = process.argv.slice(2);
  const keys = ids.length ? ids : Object.keys(cases);
  assert(dir && ["record", "compare"].includes(op));
  for (const key of keys) assert(Object.hasOwn(cases, key));
  if (op === "record") void record(dir, keys);
  else void compare(dir, keys);
}
module.exports = { cases, compareOne, stats };
