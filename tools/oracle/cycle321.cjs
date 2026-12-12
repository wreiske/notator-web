// File-only reference for saved Cycle mode. Recording requires Notator SL
// and Hatari. The player sends into memory, never a physical MIDI output.
const { readFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { wire } = require("./midi-reference.cjs");
const { playback, openSonDocument } = require("./midi-corpus.cjs");

// Left, exclusive right in file ticks, file tick scale and clock out.
// 44..47 distinguish locating on START from locating on wrap.
const cases = [
  [0, 384, 1, 1],
  [1, 384, 1, 1],
  [44, 384, 1, 1],
  [45, 384, 1, 1],
  [46, 384, 1, 1],
  [47, 384, 1, 1],
  [47, 384, 1, 0],
  [47, 384, 2, 0],
  [3, 1001, 2, 0],
  [31, 1034, 2, 1],
  [96, 601, 1, 0],
  [192, 383, 1, 1],
  [432, 777, 1, 1],
  [34, 443, 1, 1],
  [0, 1537, 1, 1],
  [456, 1553, 1, 1],
  [928, 987, 1, 0],
  [1, 187, 1, 0],
  [57, 244, 1, 1],
  [0, 161, 1, 1],
  [0, 162, 1, 1],
  [0, 161, 2, 1],
  [0, 162, 2, 1],
];

function record(dir, index, [left, right, scale, clock]) {
  const path = join(dir, index + ".SON");
  const mode = ["cycle", left, right, scale * 192, clock].join("-");
  execFileSync("cargo", [
    "run",
    "--quiet",
    "--locked",
    "--manifest-path",
    "crates/son-parser/Cargo.toml",
    "--example",
    "performance_probe",
    "--",
    path,
    mode,
  ]);
  execFileSync("python3", [
    "-B",
    "tools/oracle/midi321.py",
    path,
    "--seconds",
    "6",
    "--work",
    join(dir, String(index)),
  ]);
}

async function compare(dir, index, [left, right, scale, clock]) {
  const doc = await openSonDocument(readFileSync(join(dir, index + ".SON")));
  try {
    const song = doc.songData();
    assert.deepEqual(
      [
        song.transport.leftLocator * scale,
        song.transport.rightLocator * scale,
        song.fileTickScale,
        Number(!doc.songFlags().midiClockTxOff),
      ],
      [left, right, scale, clock],
    );
    assert.ok(song.transport.cycle);
    const ref = wire(join(dir, String(index), "midi.txt"));
    // Panic CC123 on explicit STOP is not part of the stored track.
    const expected = ref.messages.filter(
      ({ bytes: b }) => !((b[0] & 240) === 176 && b[1] === 123 && b[2] === 0),
    );
    const timeline = [];
    const run = await playback(doc, song, 0, 3840, timeline);
    assert.equal(run.late, 0, "past-due scheduler output");
    const actual = timeline.filter((m) => m.bytes[0] < 248);
    assert.deepEqual(
      actual.slice(0, expected.length).map((m) => m.bytes),
      expected.map((m) => m.bytes),
    );
    assert.deepEqual(run.transport, ref.transport);
    const stops = right - left < 162;
    assert.equal(run.closed, stops);
    if (stops) {
      assert.equal(actual.length, expected.length);
      assert.equal(run.clocks.length, ref.clocks.length);
    }
    // Compare every F8 count between position pointers. Time-limited open
    // captures can end anywhere during the final partial pass.
    let pulses = 0;
    const counts = timeline.flatMap(({ bytes: [b] }) => {
      if (b === 248) pulses++;
      return b === 242 ? [pulses] : [];
    });
    const targets = expected
      .filter((m) => m.bytes[0] === 242)
      .map((m) => ref.clocks.filter((t) => t < m.time).length);
    assert.deepEqual(counts.slice(0, targets.length), targets);
    const markers = (events) =>
      events.filter(({ bytes: b }) => b[0] === 176 && b[1] === 11);
    const a = markers(actual),
      b = markers(expected);
    assert.ok(b.length > 1);
    const diff = Math.max(
      ...b.map((m, j) =>
        Math.abs(m.time - b[0].time - (a[j].time - a[0].time)),
      ),
    );
    assert.ok(diff < 20, "Controller drift " + diff + "ms");
    return { messages: expected.length, pointers: targets.length, diff };
  } finally {
    doc.close();
  }
}
async function main() {
  const [folder, action] = process.argv.slice(2);
  if (!folder || !["compare", "record"].includes(action))
    throw Error(
      "Usage: node tools/oracle/cycle321.cjs DIRECTORY record|compare",
    );
  const dir = resolve(folder);
  if (action === "record") mkdirSync(dir);
  let messages = 0,
    pointers = 0,
    worst = 0;
  for (const [index, c] of cases.entries()) {
    if (action === "record") record(dir, index, c);
    try {
      const result = await compare(dir, index, c);
      messages += result.messages;
      pointers += result.pointers;
      worst = Math.max(worst, result.diff);
      console.log("cycle", index, "ok", result.messages);
    } catch (e) {
      console.error("Failed at cycle", index);
      throw e;
    }
  }
  console.log({
    cases: cases.length,
    messages,
    pointers,
    maxControllerMs: worst,
  });
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
