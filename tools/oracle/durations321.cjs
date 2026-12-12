// Notator SL 3.21. Read the actual 180 dpi raster at F3 and A3 (MIDI
// 65/69). Dots and ties are visible even when a beam obscures a flag.
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { engraveTrack } = require("../../lib/score/engraver.ts");

function* cases() {
  // One of every written length on a 1/64 display grid. Break at the
  // same tick with a second note, an explicit gap or the next downbeat.
  for (const mode of ["hold", "legato", "rest", "plain", "inter"]) {
    for (let n = 1; n <= 64; n += 8) {
      yield {
        name: mode + n,
        rest: mode !== "plain",
        inter: mode === "inter",
        notes: Array.from({ length: 8 }, (_, j) => {
          const start = 768 * j,
            end = start + (n + j) * 12;
          return [
            ...(mode === "rest" ? [] : [{ start, end, key: 65, velocity: 80 }]),
            ...((mode === "legato" || mode === "rest") && end < start + 768
              ? [{ start: end, end: start + 768, key: 69, velocity: 80 }]
              : []),
          ];
        }).flat(),
      };
    }
  }
  // Move the attack and next onset independently, varying the release
  // around half the gap and within one and two display subdivisions.
  for (const mode of ["normal", "interpret", "raw", "interpretOnly"]) {
    for (const start of [0, 4, 8, 12]) {
      for (const step of start
        ? [8, 12, 16, 24, 32, 48]
        : [4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64]) {
        if (mode === "raw" && step > 16) continue;
        const half = Math.floor(step / 2);
        const gates = [
          1,
          Math.max(2, Math.floor(step / 4)),
          half - 1,
          half,
          half + 1,
          Math.floor((step * 3) / 4),
          step - 2,
          step - 1,
        ];
        yield {
          name: mode + start + "at" + step,
          rest: mode === "normal" || mode === "interpret",
          inter: mode === "interpret" || mode === "interpretOnly",
          notes: gates.flatMap((gate, j) => {
            const a = j * 768 + start * 12,
              b = a + step * 12;
            return [
              { start: a, end: a + 12 * gate, key: 65, velocity: 80 },
              ...(b < (j + 1) * 768
                ? [{ start: b, end: (j + 1) * 768, key: 69, velocity: 80 }]
                : []),
            ];
          }),
        };
      }
    }
  }
  for (const offset of [0, 1, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44]) {
    for (let first = 1; first + offset <= 64; first += 8) {
      yield {
        name: "offset" + offset + "len" + first,
        rest: false,
        inter: false,
        notes: Array.from({ length: 8 }, (_, j) => {
          const start = j * 768 + offset * 12;
          return {
            start,
            end: Math.min((j + 1) * 768, start + (first + j) * 12),
            key: 65,
            velocity: 80,
          };
        }),
      };
    }
  }
}

async function prepare(root, driver) {
  const prt = readFileSync(driver);
  if (prt.length !== 464 || prt[46] !== 4 || ((prt[55] >> 4) & 3) !== 2)
    throw Error("Use the 180 dpi Notator IMG printer adaptation");
  prt.writeUInt16BE(800, 44);
  prt.writeUInt16BE(1760, 48);
  prt.fill(32, 244, 274);
  prt.write("C:\\PROBE.IMG", 244, "ascii");
  mkdirSync(root);
  for (const c of cases()) {
    const d = await newSonDocument();
    try {
      d.loadPrt(prt);
      d.setPrintPageLayout({
        ...d.printPageLayout(),
        rangeStart: 0,
        rangeEnd: 6144,
        flag3e8: true,
        barsOrSize3ef: 1,
        barNumbersOn: false,
        pageNumbersOn: false,
        flag3efBit0On: false,
      });
      d.setTrackNotes(1, 0, c.notes);
      d.setTrackStaffStyle(1, 0, {
        ...d.trackStaffStyle(1, 0),
        upperClef: 1,
        upperKey: 7,
        displayQuantize: 13,
        interpretation: c.inter,
        showRests: c.rest,
      });
      writeFileSync(join(root, c.name + ".SON"), d.toBytes(), { flag: "wx" });
    } finally {
      d.close();
    }
  }
  writeFileSync(
    join(root, "keys.json"),
    JSON.stringify([
      [-960, "keypress 18"],
      [-858, "keypress 25"],
      [-716, "keypress 25"],
      [2726, "capture"],
      [2868, "keypress 28"],
      [2950, "keypress 18"],
      [3052, "capture"],
    ]),
  );
  writeFileSync(join(root, "clock.bin"), Buffer.alloc(180, 0xfe));
}

// Read runs of solid ink across the middle of each head. Half notes
// and whole notes have different hollow centers. The dots are four ink
// pixels wide at 8-pixel intervals. Do not infer the result from the MIDI.
function reference(file) {
  const data = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-c:v",
    "pbm",
    "-f",
    "image2pipe",
    "-",
  ]);
  const header = "P4\n800 1760\n";
  if (
    data.length !== header.length + 176000 ||
    data.toString("ascii", 0, header.length) !== header
  )
    throw Error("Expected a complete 800 × 1760 scan");
  const row = (y) => {
    const runs = new Map();
    let n = 0;
    for (let x = 0; x <= 800; x++) {
      if (
        x < 800 &&
        data[header.length + y * 100 + (x >> 3)] & (128 >> (x & 7))
      )
        n++;
      else if (n) {
        runs.set(x - n, n);
        n = 0;
      }
    }
    let answer = "";
    for (const [x, size] of runs) {
      if (x < 86 || x > 780) continue;
      if (size === 17) answer += "q";
      else if (size === 3 && runs.get(x + 14) === 3) answer += "h";
      else if (size === 6 && runs.get(x + 14) === 6) answer += "w";
      else continue;
      for (let d = x + 23; runs.get(d) === 4; d += 8) answer += ".";
    }
    return answer;
  };
  return Array.from({ length: 8 }, (_, i) => [
    row(110 + i * 216),
    row(98 + i * 216),
  ]);
}

async function compare(root, names) {
  let checked = 0,
    errors = 0,
    heads = 0,
    dots = 0;
  for (const { name } of cases()) {
    if (names.length && !names.includes(name)) continue;
    const ref = reference(join(root, name, "PROBE.IMG"));
    const doc = await openSonDocument(readFileSync(join(root, name + ".SON")));
    try {
      const s = doc.songData();
      const t = s.patterns
        .find((p) => p.index === 1)
        .tracks.find((t) => t.trackIndex === 0);
      const sc = engraveTrack(
        t,
        s.signatures,
        6144,
        s.ticksPerMeasure,
        {
          staffMode: "auto",
          keyFifths: null,
          displayQuantize: 0,
          fileTickScale: s.fileTickScale,
          range: { start: 0, end: 6144 },
        },
        doc.trackScoreMetadata(1, 0),
      );
      if (sc.measures.length !== ref.length)
        throw Error(name + " changed bar count");
      for (const [i, m] of sc.measures.entries()) {
        const items = m.staves.treble.items;
        const web = [65, 69].map((key) =>
          items
            .filter(
              (it) =>
                it.kind === "chord" &&
                it.notes.some((n) => n.sourcePitch === key),
            )
            .map(
              (it) =>
                (it.durationType === "whole"
                  ? "w"
                  : it.durationType === "half"
                    ? "h"
                    : "q") + ".".repeat(it.dots ?? Number(it.dotted)),
            )
            .join(""),
        );
        checked++;
        heads += ref[i].join("").replaceAll(".", "").length;
        dots += ref[i].join("").split(".").length - 1;
        if (web.join("/") !== ref[i].join("/")) {
          console.error(
            name,
            i + 1,
            "3.21",
            ref[i].join("/"),
            "web",
            web.join("/"),
          );
          errors++;
        }
      }
    } finally {
      doc.close();
    }
  }
  if (!checked) throw Error("No matching score probes");
  console.log({ checked, heads, dots, errors });
  if (errors) process.exitCode = 1;
}
const [mode, root, ...rest] = process.argv.slice(2);
if (mode === "prepare" && root && rest.length === 1)
  void prepare(root, rest[0]);
else if (mode === "compare" && root) void compare(root, rest);
else throw Error("Use prepare DIR IMG180_0.PRT or compare DIR [name ...]");
