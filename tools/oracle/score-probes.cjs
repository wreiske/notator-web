// Anonymous, deterministic score probes. Compare the resulting .SONs in
// the 3.21 editor with the head, pitch and event tests in tests/score.test.cjs.
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
require("../../tests/register.cjs");
const { initSync } = require("../../lib/son-parser-wasm/son_parser.js");
initSync({
  module: readFileSync(
    join(__dirname, "../../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");

async function generate(dir) {
  mkdirSync(dir);
  for (let clef = 0; clef < 8; clef++) {
    const doc = await newSonDocument();
    try {
      doc.setTrackNotes(
        1,
        0,
        Array.from({ length: 14 }, (_, i) => ({
          start: 192 * i,
          end: 192 * (i + 1),
          key: 71,
          velocity: 92,
        })),
      );
      doc.renameTrack(1, 0, "Heads");
      doc.setTrackStaffStyle(1, 0, {
        ...doc.trackStaffStyle(1, 0),
        upperClef: clef,
      });
      for (const [i, n] of doc.trackScoreMetadata(1, 0).notes.entries()) {
        doc.setNoteAttributes(1, 0, n.eventIndex, {
          ...n.attrs,
          notehead: i,
          stemDir: "up",
        });
      }
      writeFileSync(join(dir, `clef${clef}.SON`), doc.toBytes(), {
        flag: "wx",
      });
    } finally {
      doc.close();
    }
  }
  const doc = await newSonDocument();
  try {
    doc.setTrackNotes(
      1,
      0,
      Array.from({ length: 8 }, (_, i) => ({
        start: 192 * i,
        end: 192 * (i + 1),
        key: 65,
        velocity: 92,
      })),
    );
    doc.renameTrack(1, 0, "Changes");
    for (const [subtype, tick, value] of [
      [80, 384, 0],
      [82, 384, 8],
      [80, 768, 5],
      [82, 1152, 7],
    ]) {
      doc.addSymbol(1, 0, subtype, tick, value, 0, null, 0, 0);
    }
    writeFileSync(join(dir, "changes.SON"), doc.toBytes(), { flag: "wx" });
  } finally {
    doc.close();
  }
}
if (!process.argv[2])
  throw new Error("Provide a new scratch directory for the probes");
generate(process.argv[2]).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
