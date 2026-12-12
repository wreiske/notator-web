// 3.21 traces at the virtual Human Touch driver. Never opens an audio or MIDI device.
const { newSonDocument } = (() => {
  require("./midi-corpus.cjs");
  return require("../../lib/son-parser/wasm-adapter.ts");
})();
const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { execFileSync } = require("node:child_process");
const cases = [1, 2].flatMap((scale) =>
  [0, 1].flatMap((run) =>
    [0, 1].map((tx) => ({ scale, run, tx, name: "touch" + scale + run + tx })),
  ),
);
async function probe({ scale, run, tx }) {
  const doc = await newSonDocument();
  try {
    if (scale === 2) doc.setHiRes1536(true);
    doc.setArrangeMode(false);
    doc.setTempo(120);
    doc.setTransport({
      ...doc.songData().transport,
      cycle: false,
      countInTicks: 0,
      midiClick: false,
      playClick: false,
    });
    doc.setTempoInterpreter({ ...doc.tapStepConfig(0), humanTouchSync: !!run });
    doc.setSongFlags({
      ...doc.songFlags(),
      displaySyncMode: 0,
      midiClockTxOff: !tx,
    });
    doc.setTrackNotes(1, 1, [
      { key: 80, velocity: 90, start: 0, end: 50 },
      { key: 81, velocity: 90, start: 760, end: 766 },
    ]);
    for (const [subtype, value, tick] of [
      [21, 1, 5],
      [22, 3, 9],
      [23, 5, 11],
      [24, 20, 13],
      [21, 2, 16],
      [25, 1, 24],
      [101, 0, 48],
      [21, 5, 56],
      [21, 3, 56],
      [25, 0, 73],
      [101, 1, 88],
      [25, 1, 104],
      [25, 0, 136],
      [24, 63, 150],
      [22, 6, 160],
      [23, 6, 168],
    ]) {
      doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
        kind: "insert",
        fileTick: tick * scale,
        record: { kind: "command", subtype, value, channel: 0 },
      });
    }
    return doc.toBytes();
  } finally {
    doc.close();
  }
}
async function run() {
  const dir = resolve(process.argv[2] || "tmp/parity/touch");
  mkdirSync(dir, { recursive: true });
  for (const c of cases) {
    const out = join(dir, c.name);
    const song = out + ".SON";
    writeFileSync(song, await probe(c));
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        song,
        "--touch",
        "--work",
        out,
        "--seconds",
        "5",
        "--save-result",
      ],
      { stdio: "inherit" },
    );
  }
}
module.exports = { cases, probe };
if (require.main === module) void run();
