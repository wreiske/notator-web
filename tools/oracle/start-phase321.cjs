// The song and the first timer reading are inputs. No MIDI is supplied
// to the player. Compare against the file-backed Atari stream afterwards.
const { cases, build } = require("./click321.cjs");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { counterSchedule } = require("../../lib/playback/recorded-counter.ts");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const keys = Object.keys(cases).filter((k) => {
  const p = cases[k];
  return { 12: 2, 16: 0, 4: 1, 6: 3 }[p.denom] === p.mode;
});
const delays = [0, 1, 3, 7];
function validatePrefix(text) {
  const bytes = text
    .split("\n")
    .filter(Boolean)
    .map((s) => parseInt(s.split(" ")[1], 16))
    .filter((b) => b !== 254);
  if (bytes[0] === 250) return [];
  assert.deepEqual(bytes.slice(0, 4), [242, 0, 0, 250]);
  return [0];
}

async function one(file, bytes, expected) {
  const d = await openSonDocument(bytes);
  try {
    const song = d.songData();
    const profile = await counterSchedule(
      fs.readFileSync(join(file, "counter.json"), "utf8"),
      d.toBytes(),
      song,
      song.tempoMap,
    );
    assert.notEqual(profile.launchTick, undefined);
    const width = [];
    const ref = wire(join(file, "midi.txt"), (status, size, sent) => {
      if (status < 240) width.push(size + (sent ? 0 : -1));
    });
    const prefix = validatePrefix(
      fs.readFileSync(join(file, "midi.txt"), "utf8"),
    );
    const spp = ref.messages
      .filter((m) => m.bytes[0] === 242)
      .map((m) => m.bytes[1] + 128 * m.bytes[2]);
    assert.deepEqual(prefix, spp);
    const trace = [];
    const got = await playback(
      d,
      song,
      0,
      song.stopTick + 1,
      trace,
      (engine) => engine.useDinCounter(profile),
      { ...expected, spp: prefix },
    );
    assert.deepEqual(
      trace
        .filter((m) => m.bytes[0] === 242 || m.bytes[0] === 250)
        .map((m) => m.bytes),
      [...(prefix.length ? [[242, 0, 0]] : []), [250]],
    );
    assert.deepEqual(ref.transport, expected.transport);
    assert.equal(ref.clocks.length, got.pulses.length);
    const packets = ref.messages
      .filter((m) => m.bytes[0] !== 242)
      .map((m) => m.bytes);
    const resets = Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]);
    assert.deepEqual(packets.splice(-16), resets);
    assert.deepEqual(
      packets,
      expected.messages.map((m) => m.bytes),
    );
    assert.deepEqual(width.slice(0, -16), got.reserved);
    return {
      tick: profile.launchTick,
      pointer: spp.length,
      unrecorded: expected.spp.length,
      channels: packets.length,
      clocks: ref.clocks.length,
      omitted: packets.filter((m, i) => m.length !== got.reserved[i]).length,
    };
  } finally {
    d.close();
  }
}

async function baseline(bytes) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.songData();
    const expected = await playback(d, s, 0, s.stopTick + 1, []);
    assert(expected.closed);
    return expected;
  } finally {
    d.close();
  }
}
async function main() {
  const [out, op, part = "0", parts = "1"] = process.argv.slice(2),
    root = resolve(out);
  assert(["record", "progress", "compare", "export"].includes(op));
  if (op !== "record") assert.equal(process.env.NOTATOR_DIN, "running");
  const stats = {
    sources: 0,
    comparisons: 0,
    spp: 0,
    extra: 0,
    changed: 0,
    channels: 0,
    clocks: 0,
    omitted: 0,
    errors: 0,
  };
  let index = 0;
  const results = {};
  fs.mkdirSync(root, { recursive: true });
  for (const key of keys) {
    if (index++ % Number(parts) !== Number(part)) continue;
    const p = cases[key],
      bytes = await build(p);
    const source = join(root, key + ".SON");
    if (op === "record" && !fs.existsSync(source))
      fs.writeFileSync(source, bytes);
    assert(bytes.equals(fs.readFileSync(source)));
    const expected = await baseline(bytes),
      readings = [];
    for (const delay of delays) {
      const file = join(root, "r" + key + "_" + delay);
      if (op === "record") {
        if (!fs.existsSync(file))
          execFileSync(
            "python3",
            [
              "-B",
              join(__dirname, "midi321.py"),
              source,
              "--work",
              file,
              "--seconds",
              "8",
            ],
            {
              timeout: 90000,
              env: {
                ...process.env,
                ORACLE_STATUS: "counter",
                ORACLE_COUNTER_DELAY: String(delay),
              },
            },
          );
        continue;
      }
      if (op === "progress" && !fs.existsSync(join(file, "counter.json")))
        continue;
      try {
        const r = await one(file, bytes, expected);
        stats.comparisons++;
        stats.spp += r.pointer;
        stats.extra += Number(r.pointer !== r.unrecorded);
        stats.channels += r.channels;
        stats.clocks += r.clocks;
        stats.omitted += r.omitted;
        readings.push([r.tick, r.pointer]);
      } catch (e) {
        if (stats.errors++ < 3)
          console.error(key, delay, e.stack.slice(0, 540));
      }
    }
    if (readings.length) {
      results[key] = readings;
      stats.sources++;
      stats.changed += Number(new Set(readings.map((r) => r[1])).size > 1);
    }
  }
  if (op === "record") return;
  console.error(stats);
  assert.equal(stats.errors, 0);
  if (op === "export") {
    assert.equal(stats.comparisons, 192);
    console.log(
      "{\n" +
        Object.entries(results)
          .map(([k, r]) => "  " + JSON.stringify(k) + ": " + JSON.stringify(r))
          .join(",\n") +
        "\n}",
    );
  }
}
module.exports = { keys, delays };
if (require.main === module) void main();
