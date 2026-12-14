// The debugger supplies elapsed timer inputs before the first scan.
// Only after playing do we compare timestamps to actual ACIA writes.
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { song } = require("./launch321.cjs");
const { counterSchedule } = require("../../lib/playback/recorded-counter.ts");
const cases = [];
for (const bpm of [
  25, 38, 45, 60, 83, 100, 120, 143.99, 144, 144.01, 145, 160, 180, 211, 250,
])
  for (const scale of [1, 2])
    for (const tracks of [1, 4, 16]) cases.push([bpm, scale, tracks].join("_"));

function summary(list) {
  const round = (x) => +x.toFixed(4);
  const array = list.toSorted((a, b) => a - b);
  return {
    n: list.length,
    mean: round(list.reduce((a, b) => a + b, 0) / list.length),
    p99: round(array[Math.floor(array.length * 0.99)]),
    max: round(array.at(-1)),
  };
}
function stats() {
  const clock = [],
    messages = [],
    first = [],
    after = [],
    relative = [];
  const at = (x, y) => Math.abs(x - y);
  return {
    add(pulses, packets, actual) {
      assert.equal(pulses.length, 24);
      assert.equal(packets.length, actual.notes.length);
      first.push(at(pulses[0], actual.clock[0]));
      const align = (xs, ys, list) => {
        assert.equal(xs.length, ys.length);
        for (const [i, t] of xs.entries()) {
          list.push(at(t, ys[i]));
          relative.push(at(t - pulses[0], ys[i] - actual.clock[0]));
        }
      };
      align(pulses, actual.clock, clock);
      align(packets, actual.notes, messages);
      after.push(at(pulses.at(-1), actual.clock.at(-1)));
    },
    report() {
      return {
        first: summary(first),
        last: summary(after),
        clock: summary(clock),
        notes: summary(messages),
        fromFirstPulse: summary(relative),
      };
    },
  };
}
function measured(dir, run) {
  const path = join(dir, "midi.txt");
  const { messages, clocks, transport } = wire(path);
  const bytes = fs
    .readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(" "))
    .filter((row) => row[1] !== "fe");
  const t = (Number(bytes[0][0]) * 224000) / 8021247;
  assert.equal(transport[0], 250);
  assert(clocks.length >= 24);
  const pointer = messages[0]?.bytes[0] === 242;
  if (pointer) assert.deepEqual(messages.shift().bytes, [242, 0, 0]);
  assert.deepEqual(
    bytes.slice(0, pointer ? 4 : 1).map((row) => row[1]),
    pointer ? ["f2", "00", "00", "fa"] : ["fa"],
  );
  const notes = messages.slice(0, run.messages.length).map((m, i) => {
    assert.deepEqual(m.bytes, run.messages[i].bytes);
    return m.time - t;
  });
  return { pointer, notes, clock: clocks.slice(0, 24).map((x) => x - t) };
}
async function compare(key, input, dir, baseline, recorded) {
  const doc = await openSonDocument(input);
  try {
    const s = doc.songData();
    const text = fs.readFileSync(join(dir, "counter.json"), "utf8");
    const p = await counterSchedule(text, doc.toBytes(), s, s.tempoMap);
    assert(p.startup, key);
    const direct = await playback(doc, s, 0, 192, []);
    const options = { ...direct, runningStatus: true };
    const ordinary = await playback(doc, s, 0, 192, [], null, options);
    const trace = [];
    const replay = await playback(
      doc,
      s,
      0,
      192,
      trace,
      (e) => e.useDinCounter(p),
      { ...options, spp: p.launchTick >= 2 ? [0] : [] },
    );
    const actual = measured(dir, direct);
    assert.deepEqual(
      trace.filter((m) => [242, 250].includes(m.bytes[0])).map((m) => m.bytes),
      actual.pointer ? [[242, 0, 0], [250]] : [[250]],
    );
    baseline.add(ordinary.pulses, ordinary.packets, actual);
    recorded.add(replay.pulses, replay.packets, actual);
    const { launchTick, rewindTick, scanCycles } = JSON.parse(text);
    // Only the first and last F8 timestamps from each synthetic launch
    // are needed by the portable regression, in integer scanlines.
    const lines = (t) => Math.round((t * 8021247) / 224000);
    return [
      launchTick,
      rewindTick,
      scanCycles,
      lines(actual.clock[0]),
      lines(actual.clock.at(-1)),
    ];
  } finally {
    doc.close();
  }
}
async function main() {
  const [out, op, part = "0", parts = "1"] = process.argv.slice(2);
  assert(out && ["record", "progress", "compare", "export"].includes(op));
  const dir = resolve(out),
    initial = stats(),
    recorded = stats(),
    results = {};
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, key] of cases.entries()) {
    if (op === "record" && i % Number(parts) !== Number(part)) continue;
    const path = join(dir, key),
      source = path + ".SON";
    if (op === "progress" && !fs.existsSync(join(path, "counter.json")))
      continue;
    const input = await song(...key.split("_").map(Number));
    if (op === "record") {
      if (!fs.existsSync(source))
        fs.writeFileSync(source, input, { flag: "wx" });
      assert.deepEqual(fs.readFileSync(source), input);
      if (!fs.existsSync(join(path, "counter.json")))
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            source,
            "--work",
            path,
            "--seconds",
            "5",
          ],
          { timeout: 90000, env: { ...process.env, ORACLE_STATUS: "counter" } },
        );
      continue;
    }
    assert.deepEqual(fs.readFileSync(source), input);
    results[key] = await compare(key, input, path, initial, recorded);
  }
  if (op === "record") return;
  console.error(
    JSON.stringify(
      { estimate: initial.report(), recorded: recorded.report() },
      null,
      2,
    ),
  );
  if (op === "export")
    console.log(
      "{\n" +
        Object.entries(results)
          .map(([k, r]) => "  " + JSON.stringify(k) + ": " + JSON.stringify(r))
          .join(",\n") +
        "\n}",
    );
}
module.exports = { cases };
if (require.main === module) void main();
