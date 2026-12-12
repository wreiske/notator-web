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
  const { pitchProbe } = require("./pitch-probes.cjs");
  for (let n = 0; n < 30; n++) {
    const bytes = await pitchProbe(newSonDocument, n % 15, n >= 15);
    writeFileSync(join(dir, `pitch-${n}.SON`), bytes, { flag: "wx" });
  }
  for (const key of [7, 0, 14, 10, 5]) {
    for (let code = 1; code <= 5; code++) {
      const bytes = await pitchProbe(newSonDocument, key, false, 0, code);
      writeFileSync(join(dir, `shift-${key}-${code}.SON`), bytes, {
        flag: "wx",
      });
    }
  }
  const { cases, drumProbe } = require("./drum-probes.cjs");
  for (const name of cases)
    writeFileSync(
      join(dir, `drum-${name}.SON`),
      await drumProbe(newSonDocument, name),
      { flag: "wx" },
    );
  const { variants, symbolProbe } = require("./symbol-probes.cjs");
  for (const name of Object.keys(variants))
    writeFileSync(
      join(dir, `mark-${name}.SON`),
      await symbolProbe(newSonDocument, name),
      { flag: "wx" },
    );
  const { voices, voiceProbe } = require("./voice-probes.cjs");
  for (const name of Object.keys(voices))
    writeFileSync(
      join(dir, `voice-${name}.SON`),
      await voiceProbe(newSonDocument, name),
      { flag: "wx" },
    );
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
      if (clef === 1) {
        const layout = doc.printPageLayout();
        for (const [name, overrides] of Object.entries({
          partial: { rangeStart: 192, rangeEnd: 1088 },
          left: { rangeStart: 768, rangeEnd: 2304, flag3e8: false },
          fixed: { rangeEnd: 6912, barsOrSize3ef: 3 },
          justified: { flag3efBit1: true },
          margins: {
            barsOrSize3ef: 1,
            marginA: 60,
            marginB: 30,
            barNumberOffset: 45,
            barNumberStep: 1,
          },
        })) {
          doc.setPrintPageLayout({ ...layout, ...overrides });
          writeFileSync(join(dir, `page-${name}.SON`), doc.toBytes(), {
            flag: "wx",
          });
        }
        doc.setPrintPageLayout(layout);
      }
      writeFileSync(join(dir, `clef${clef}.SON`), doc.toBytes(), {
        flag: "wx",
      });
    } finally {
      doc.close();
    }
  }
  // Put each demo pattern first by swapping its sixteen slot pointers.
  // This only touches scratch copies and also leaves the original zoom
  // and display data in place for direct comparison with 3.21.
  const demo = readFileSync(join(__dirname, "../../public/demos/N_TUPLET.SON"));
  for (let i = 1; i <= 8; i++) {
    const probe = Buffer.from(demo),
      first = 0x400 + 32 * 4,
      other = 0x400 + (i + 1) * 64;
    demo.copy(probe, first, other, other + 64);
    demo.copy(probe, other, first, first + 64);
    writeFileSync(join(dir, `tuplet${i}.SON`), probe, { flag: "wx" });
  }
  for (const [name, flags] of Object.entries({
    "rest-correction": {},
    literal: { showRests: false },
    interpret: { interpretation: true },
  })) {
    const probe = await newSonDocument();
    try {
      probe.setTrackNotes(
        1,
        0,
        [11, 83, 128, 154].map((len, i) => ({
          start: i * 192,
          end: i * 192 + len,
          key: 72,
          velocity: 90,
        })),
      );
      probe.setTrackStaffStyle(1, 0, {
        ...probe.trackStaffStyle(1, 0),
        ...flags,
      });
      writeFileSync(join(dir, `${name}.SON`), probe.toBytes(), { flag: "wx" });
    } finally {
      probe.close();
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
