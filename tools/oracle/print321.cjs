// Compare printed columns in a synthetic score against Notator 3.21. The
// printer adaptation, .SONs, captured pages and MIDI files stay outside Git.
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { engraveTrack } = require("../../lib/score/engraver.ts");
const names = [
  ...Array.from({ length: 10 }, (_, i) => "song" + i),
  ...Array.from({ length: 15 }, (_, i) => "track" + (i + 1)),
];
const [mode, folder, driver] = process.argv.slice(2);

async function prepare(root) {
  const prt = readFileSync(driver);
  if (prt.length !== 464 || prt[46] !== 4 || ((prt[55] >> 4) & 3) !== 2)
    throw Error("Use a current Notator 180 dpi image printer");
  prt.writeUInt16BE(1808, 44);
  prt.writeUInt16BE(896, 48);
  prt.fill(32, 244, 274);
  prt.write("C:\\PROBE.IMG", 244, "ascii");
  mkdirSync(root);
  const d = await newSonDocument();
  try {
    d.loadPrt(prt);
    d.setPrintPageLayout({
      ...d.printPageLayout(),
      rangeStart: 0,
      rangeEnd: 3072,
      flag3e8: true,
      flag3e9: false,
      barNumbersOn: false,
      pageNumbersOn: false,
      barsOrSize3ef: 1,
      flag3efBit0On: false,
    });
    d.setTrackNotes(
      1,
      0,
      [12, 16, 24, 32].flatMap((count, i) =>
        Array.from({ length: count }, (_, j) => ({
          start: 768 * i + (768 * j) / count,
          end: 768 * i + (768 * (j + 1)) / count,
          key: 65,
          velocity: 80,
        })),
      ),
    );
    const style = d.trackStaffStyle(1, 0);
    for (const name of names) {
      const i = Number(name.replace(/\D/g, ""));
      const song = name.startsWith("song");
      d.setTrackStaffStyle(1, 0, {
        ...style,
        upperClef: 1,
        upperKey: 7,
        displayQuantize: song ? 0 : i,
      });
      const bytes = Buffer.from(d.toBytes());
      if (song) bytes.writeUInt16BE(i, 32);
      writeFileSync(join(root, name + ".SON"), bytes, { flag: "wx" });
    }
    writeFileSync(
      join(root, "keys.json"),
      JSON.stringify([
        [-960, "keypress 18"],
        [-858, "keypress 25"],
        [-716, "keypress 25"],
        [1906, "capture"],
        [2048, "keypress 28"],
        [2130, "keypress 18"],
        [2232, "capture"],
      ]),
    );
    writeFileSync(join(root, "clock.bin"), Buffer.alloc(180, 0xfe));
  } finally {
    d.close();
  }
}

async function compare(root, name) {
  const data = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    join(root, name, "PROBE.IMG"),
    "-c:v",
    "pbm",
    "-f",
    "image2pipe",
    "-",
  ]);
  const header = "P4\n1808 896\n";
  if (data.toString("ascii", 0, header.length) !== header)
    throw Error("Unexpected probe dimensions");
  const runs = (y) => {
    const out = [];
    let n = 0;
    for (let x = 53; x < 1808; x++) {
      if (data[header.length + 226 * y + (x >> 3)] & (128 >> (x & 7))) n++;
      else if (n) {
        out.push(n);
        n = 0;
      }
    }
    return out;
  };
  // Fixed F3 pitch and 180 dpi give a filled section 42 rows below
  // the upper staff line. Triplet numerals have a six-dot horizontal.
  const original = [68, 284, 500, 716].map((y) => {
    const heads = runs(y + 42).filter((n) => n >= 12).length;
    let groups = 0;
    for (let i = y - 53; i < y - 14; i++)
      groups = Math.max(groups, runs(i).filter((n) => n === 6).length);
    return heads + "/" + groups;
  });
  const doc = await openSonDocument(readFileSync(join(root, name + ".SON")));
  try {
    const s = doc.songData();
    const t = s.patterns
      .find((p) => p.index === 1)
      .tracks.find((t) => t.trackIndex === 0);
    const sc = engraveTrack(
      t,
      s.signatures,
      3072,
      s.ticksPerMeasure,
      {
        displayQuantize: 0,
        staffMode: "auto",
        keyFifths: null,
        fileTickScale: s.fileTickScale,
        range: { start: 0, end: 3072 },
      },
      doc.trackScoreMetadata(1, 0),
    );
    const web = sc.measures.map(({ staves: { treble: staff } }) => {
      const heads = staff.items.filter((i) => i.kind === "chord").length;
      const groups =
        staff.tuplets.length + staff.beams.filter((b) => b.tupletCount).length;
      return heads + "/" + groups;
    });
    console.log(name, original.join(" "));
    if (original.join(" ") !== web.join(" ")) {
      console.error("  web", web.join(" "));
      process.exitCode = 1;
    }
  } finally {
    doc.close();
  }
}

(async () => {
  if (folder && mode === "prepare" && driver) return prepare(resolve(folder));
  if (folder && mode === "compare") {
    const selected = process.argv.slice(4);
    for (const name of selected.length ? selected : names) {
      if (!names.includes(name)) throw Error("Unknown probe");
      await compare(resolve(folder), name);
    }
    return;
  }
  throw Error("Use prepare DIR IMG180_0.PRT or compare DIR [song4 track8 ...]");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
