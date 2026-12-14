// Staff, note and bar positions in synthetic Notator 3.21 Page Preview
// images. Only geometric measurements are stored in the test fixture.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { printer, sheets, digest } = require("./format321.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { plan } = require("./gesture321.cjs");
const { legacyInkWidth } = require("../../lib/score/img.ts");
const {
  printedAccidental,
  printedKeyStrokes,
} = require("../../lib/score/print-spacing.ts");
const { cancelledFifths } = require("../../lib/score/notation.ts");
const {
  tickInMeasureToX,
  TREBLE_SHARP_POS,
  TREBLE_FLAT_POS,
} = require("../../lib/score/engraver.ts");

const cases = {},
  narrow = {};
for (const dpi of [72, 180, 300]) {
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      cases[`pair${dpi}_${i}${j}`] = { dpi, flags: [i, j] };
  for (const [key, params] of Object.entries({
    wider: { gaps: [48, 18] },
    closer: { gaps: [18, 50] },
    max: { gaps: [127, 127] },
    zero: { gaps: [0, 0] },
    brace: { flags: [0, 16] },
    bracket: { flags: [0, 4] },
    both: { flags: [0, 20] },
    joined: { flags: [0, 128] },
    mini: { flags: [0, 149] },
    hidden: { flags: [32, 0] },
    blank: { flags: [0, 64] },
    grand: { lower: 32 },
    raised: { lower: 48, flags: [1] },
  }))
    cases[key + dpi] = { dpi, ...params, fixed: 2, bars: 6 };
}
for (const pair of ["01", "10", "02", "12", "23"])
  for (const [key, rhythm] of Object.entries({
    duple: [4, 2],
    bottom: [2, 4],
    top: [4, 1],
    bass: [1, 4],
    late: [3, 4],
    rest: [4, 3],
    fast: [8, 2],
    slow: [1, 1],
  }))
    cases[pair + key] = { dpi: 180, flags: Array.from(pair, Number), rhythm };
function dense(n, width, start = 0) {
  // Sheets that fail to fit even one beat can reprint the same notes
  // indefinitely. Keep those as forward progress tests, separately.
  const bucket =
    width < { 4: 192, 8: 216, 16: 288, 32: 448 }[n] ? narrow : cases;
  bucket[`wrap${n}_${width}${start ? "s" : ""}`] = {
    dpi: 180,
    width,
    start,
    rhythm: [n],
    flags: [8],
  };
}
for (const width of [
  128, 152, 176, 192, 200, 208, 216, 224, 240, 248, 264, 272, 288, 304, 320,
  328, 336, 352, 368, 384, 392, 400, 408, 416, 424, 432, 448, 464, 472, 480,
  496, 512,
])
  dense(4, width);
for (const n of [8, 16, 32])
  for (const width of [160, 216, 288, 352, 448, 496, 528, 672]) dense(n, width);
dense(4, 224, 192);
dense(4, 352, 192);
dense(4, 208, -192);
const later = {};
function sequence(name, config, count = 4) {
  for (let page = 1; page <= count; page++) {
    const key = `${name}-page${page}`;
    later[key] = { ...config, page };
  }
}
for (const dpi of [72, 180, 300]) {
  const ratio = dpi === 72 ? 0.5 : dpi === 300 ? 5 / 3 : 1;
  const width = Math.round(72 * ratio) * 8;
  const h = Math.floor(390 * ratio);
  sequence("solo" + dpi, { dpi, width, height: h, bars: 9, fixed: 2 }, 5);
  sequence("group" + dpi, {
    dpi,
    height: Math.floor(710 * ratio),
    bars: 15,
    fixed: 2,
    flags: [0, 20],
  });
  sequence("automatic" + dpi, { dpi, width, height: h, bars: 18 });
}
for (const scope of ["none", "allStaves", "firstStave", "firstPage"]) {
  sequence(
    scope,
    {
      dpi: 180,
      height: 680,
      bars: 11,
      fixed: 2,
      layout: { printSignature: scope, printClef: scope },
    },
    3,
  );
}
sequence(
  "margins",
  {
    dpi: 180,
    width: 768,
    height: 490,
    bars: 15,
    layout: { marginA: 4, marginB: 9 },
  },
  3,
);
sequence("split", { dpi: 180, lower: 34, height: 520, bars: 10, fixed: 2 }, 4);
sequence(
  "partial",
  { dpi: 180, width: 352, height: 320, bars: 3, rhythm: [16], flags: [8] },
  6,
);
sequence(
  "pickup",
  { dpi: 180, width: 384, height: 500, bars: 12, start: -192 },
  4,
);
sequence(
  "halfway",
  { dpi: 180, width: 384, height: 500, bars: 12, start: 384 },
  4,
);
// These fixed-width systems cover complete and partial 32-dot
// strips, screen-width transitions and very narrow sheets.
const edges = {};
const borderWidths = {
  72: [
    128, 160, 224, 352, 544, 608, 704, 736, 800, 832, 928, 992, 1024, 1088,
    1248, 1344, 1376, 1440, 1472, 1528, 1536, 1664, 1792, 1800, 1920, 2080,
    2240, 2304,
  ],
  180: [
    128, 160, 192, 224, 256, 320, 416, 480, 544, 560, 608, 640, 704, 736, 768,
    800, 832, 864, 896, 928, 960, 992, 1024, 1088, 1152, 1216, 1280, 1344, 1408,
    1600, 1728, 1792, 1920, 2304, 2400, 2496, 2688, 2696, 2752, 2912, 3008,
    3072, 3136, 3200,
  ],
  300: [
    192, 224, 256, 288, 320, 352, 384, 416, 448, 480, 512, 544, 576, 608, 632,
    640, 648, 672, 704, 736, 768, 800, 832, 864, 896, 928, 992, 1024, 1088,
    1152, 1216, 1280, 1344, 1408, 1536, 1600, 1728, 1920, 3200, 3520, 3936,
    4160, 4480, 4488, 4576, 4736, 4928,
  ],
};
for (const dpi of [72, 180, 300]) {
  for (const width of borderWidths[dpi])
    edges[`edge${dpi}w${width}`] = {
      width,
      dpi,
      fixed: 1,
      bars: 1,
      checkEdge: true,
      height: dpi === 180 ? 256 : dpi === 72 ? 160 : 388,
    };
}
const keys = {};
for (const dpi of [72, 180, 300]) {
  const unit = { 72: 8, 180: 16, 300: 25 }[dpi];
  const sheet = {
    dpi,
    width: { 72: 448, 180: 896, 300: 1400 }[dpi],
    height: unit * 22,
    fixed: 2,
    bars: 2,
  };
  for (let k = -7; k <= 7; k++)
    keys[`key${dpi}s${k + 7}`] = { ...sheet, fifths: k };
  for (const at of [768, 384])
    for (const [fifths, endKey] of [
      [0, 4],
      [4, 0],
      [4, 2],
      [2, 4],
      [4, -3],
      [-3, 4],
      [-3, -1],
      [-1, -3],
      [3, 3],
      [0, 0],
      [-2, 0],
    ]) {
      keys[`km${dpi}t${at}a${fifths + 7}b${endKey + 7}`] = {
        ...sheet,
        fifths,
        at,
        endKey,
      };
    }
  const taller = { ...sheet, fifths: -3, height: unit * 36 };
  for (const header of [true, false])
    for (const clef of [true, false])
      for (const key of [true, false]) {
        keys[`ko${dpi}h${+header}c${+clef}k${+key}`] = {
          ...taller,
          header,
          layout: {
            printClef: clef ? "allStaves" : "none",
            printKey: key ? "allStaves" : "none",
          },
        };
      }
  for (const endKey of [-1, 0, -6, -4]) {
    keys[`kr${dpi}k${7 + endKey}`] = {
      ...taller,
      fifths: -4,
      at: 768,
      endKey,
      fixed: 1,
    };
  }
}
const notes = {};
for (const dpi of [72, 180, 300]) {
  const options = {
    repeat: [66],
    alternate: [65, 66],
    cancel: [66, 65],
    restore: [66, 66, 65, 65],
    last: [65, 65, 65, 66],
    third: [65, 65, 66, 65],
    semitone: [65, 66, 67, 66],
    pivot: [66, 67, 65, 67],
    eflat: [67, 68, 67, 68],
  };
  const p = {
    dpi,
    width: { 72: 448, 180: 896, 300: 1400 }[dpi],
    height: { 72: 176, 180: 352, 300: 550 }[dpi],
    fixed: 2,
    bars: 2,
  };
  for (const [key, seq] of Object.entries(options))
    notes["acc" + dpi + key] = { ...p, seq };
  for (const k of [-3, -2, -1, 1, 2, 3, 4])
    notes["acc" + dpi + "s" + (7 + k)] = {
      ...p,
      seq: [65, 66, 66, 65],
      fifths: k,
    };
  for (const acc of [0, 1, 2, 3])
    for (const courtesy of [true, false])
      notes["acc" + dpi + "d" + acc + "c" + +courtesy] = {
        ...p,
        seq: [66],
        acc,
        courtesy,
      };
  for (const [key, seq] of Object.entries({
    call: [65],
    flat: [68],
    second: [65, 66],
    natural: [65, 67],
  }))
    notes["acc" + dpi + "force" + key] = { ...p, seq, courtesy: true };
}
Object.assign(cases, later, edges, keys, notes);
function surface(p) {
  const [width, height] = {
    72: [448, 712],
    180: [896, 1432],
    300: [1488, 2384],
  }[p.dpi];
  return { width: p.width ?? width, height: p.height ?? height, dpi: p.dpi };
}
async function song(p, native = false) {
  const d = await newSonDocument();
  try {
    if (native) printer(d, surface(p));
    if (p.fonts) {
      const fonts = d.scoreFonts();
      fonts.directory = p.fonts.directory;
      for (const [i, filename] of p.fonts.names.entries()) {
        fonts.slots[i + 3] = {
          ...fonts.slots[i + 3], filename, active: !p.fonts.skip,
        };
      }
      const styles = d.scoreFontStyles();
      styles.globalFlag = p.fonts.globalFlag !== false;
      if (p.fonts.chordStyles) styles.textStyleA.splice(2, 2, ...p.fonts.chordStyles);
      styles.styles[p.fonts.styleIndex ?? 2] = {
        fontSlots: p.fonts.slots ?? [4, 5, 6],
        scales: [0, 1, 2].map(() => p.fonts.scale ?? "scale1To1"),
      };
      d.setScoreFonts(fonts);
      d.setScoreFontStyles(styles);
    }
    if (p.weight != null)
      d.setGlobalScoreParams({ ...d.globalScoreParams(), nibbleA: p.weight });
    if (p.slope) {
      const [nibbleB, nibbleC, nibbleD] = p.slope;
      d.setGlobalScoreParams({ ...d.globalScoreParams(), nibbleB, nibbleC, nibbleD });
    }
    if (p.meter) assert(d.setTimeSignature(...p.meter));
    if (p.changes) {
      for (const args of p.changes) assert(d.changeMeter(...args));
    }
    if (p.common)
      d.setGlobalScoreParams({ ...d.globalScoreParams(), flag0: true, flag1: true });
    const bars = p.bars ?? 2;
    d.setPrintPageLayout({
      ...d.printPageLayout(),
      rangeStart: p.start ?? 0,
      rangeEnd: p.ticks ?? bars * 768,
      flag3e8: true,
      flag3e9: false,
      barNumbersOn: false,
      pageNumbersOn: false,
      barsOrSize3ef: p.fixed ?? 0,
      ...p.layout,
    });
    for (let i = 0; i < (p.width || p.lower ? 1 : 2); i++) {
      const count = p.rhythm?.[i] ?? 4,
        delta = count === 3 ? 192 : 768 / count;
      d.setTrackNotes(
        1,
        i,
        p.events ?? Array.from({ length: bars * count }, (_, n) => {
          const start =
            Math.floor(n / count) * 768 +
            (n % count) * delta +
            (count === 3 ? 192 : 0);
          const k = p.at != null && start >= p.at ? p.endKey : p.fifths;
          // Follow F4 in the current key, including F flat and F sharp.
          const key = p.seq
            ? p.seq[n % p.seq.length]
            : (k > 0 ? 66 : k === -7 ? 64 : 65) + 2 * i;
          return { start, end: start + delta, key, velocity: 80 };
        }),
      );
      if (p.fifths != null && !p.header)
        d.addSymbol(1, i, 82, 0, p.fifths + 7, 0, null, 0, 0);
      if (p.at != null)
        d.addSymbol(1, i, 82, p.at, p.endKey + 7, 0, null, 0, 0);
      if (p.attributes) {
        const notes = d.trackScoreMetadata(1, i).notes;
        for (const [index, attributes] of Object.entries(p.attributes)) {
          const note = notes[index];
          d.setNoteAttributes(1, i, note.eventIndex, { ...note.attrs, ...attributes });
        }
      }
      if (p.acc != null || p.courtesy) {
        const first = d.trackScoreMetadata(1, i).notes[0];
        d.setNoteAttributes(1, i, first.eventIndex, {
          ...first.attrs,
          accidentalDistance: p.acc ?? 0,
          courtesyFlag: !!p.courtesy,
        });
      }
      if (i === 0 && p.marks)
        for (const mark of p.marks)
          assert(
            d.placeScoreSymbol(1, i, mark, true) >= 0,
            "Invalid test symbol",
          );
      const s = d.trackStaffStyle(1, i);
      d.setTrackStaffStyle(1, i, {
        ...s,
        ...(p.header ? { upperKey: p.fifths + 7 } : {}),
        displayQuantize: p.width ? 13 : s.displayQuantize,
        upperGap: p.gaps?.[i] ?? 34,
        lowerGap: p.lower ?? s.lowerGap,
        splitEnabled: !!p.lower,
        raw25: p.flags?.[i] ?? 0,
        ...p.staff,
      });
    }
    return d;
  } catch (e) {
    d.close();
    throw e;
  }
}
async function reference(dir, name, record) {
  const p = cases[name],
    path = join(dir, name),
    d = await song(p, true);
  const actions =
    "28 @55 18 @80 " +
    (p.width ? "" : "22 @65 ") +
    "25 @95 " +
    (p.page > 1 ? "440,42 " + "l L @65 ".repeat(p.page - 1) + "c " : "") +
    "25 @" +
    ((p.dpi === 300 ? 2350 : 1350) + (p.extraVbl ?? 0)) +
    " c 28 @80 18 @88";
  const files = [
    [".SON", Buffer.from(d.toBytes())],
    [".json", Buffer.from(plan({ actions, capture: false }))],
    [".bin", Buffer.alloc(180, 254)],
  ];
  d.close();
  if (record) {
    mkdirSync(dir, { recursive: true });
    for (const [ext, data] of files)
      writeFileSync(path + ext, data, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        path + ".SON",
        "--input",
        path + ".bin",
        "--editor",
        path + ".json",
        "--work",
        path,
        "--seconds",
        String(
          (p.dpi === 300 ? 32 : 18) +
            (p.page > 1 ? 6 : 0) +
            Math.ceil((p.extraVbl ?? 0) / 60),
        ),
        "--print-img",
        "--save-result",
      ],
      { stdio: "pipe" },
    );
  }
  for (const [ext, data] of files)
    assert(
      readFileSync(path + ext).equals(data),
      "Changed probe " + name + ext,
    );
  return join(path, "PROBE.IMG");
}
function signatureMarks(s, t, part, id, y) {
  const result = [];
  const pos = (k) => (k > 0 ? TREBLE_SHARP_POS : TREBLE_FLAT_POS);
  for (const ch of t.signs[id]) {
    if (!ch.changeKey) continue;
    const m = t.measures.find(
      (m) => m.startTick <= ch.tick && ch.tick < m.startTick + m.lengthTicks,
    );
    const base = s.x + m.x * s.scale;
    const noteLeft =
      tickInMeasureToX(m, ch.tick - m.startTick) * s.scale - part.unit / 2;
    const marks = printedKeyStrokes(
      ch,
      part,
      ch.tick === s.firstTick,
      noteLeft,
    );
    const add = (kind, x, n) =>
      result.push({
        kind,
        x: Math.round(base + x),
        y: y + ((8 - n) * part.step) / 2,
      });
    const count = cancelledFifths(ch);
    for (let i = 0; i < count; i++)
      add(
        "natural",
        marks.natural + i * marks.step,
        pos(ch.previousKey)[Math.abs(ch.previousKey) - count + i],
      );
    for (let i = 0; i < Math.abs(ch.keyFifths); i++)
      add(
        ch.keyFifths > 0 ? "sharp" : "flat",
        marks.key + i * marks.step,
        pos(ch.keyFifths)[i],
      );
  }
  return result;
}
// These probes use F4 and G4 on treble staves. Three steps of
// continuous ink identify a stem, four a bar. At the smallest size, or
// when a zero gap puts one staff directly on another, they can merge.
async function layout(p) {
  const d = await song(p);
  try {
    const { geometry: g, pages } = sheets(d, { full: !p.width }, surface(p));
    const sheet = pages[(p.page ?? 1) - 1];
    assert(sheet, "Missing page " + p.page);
    return sheet.systems.flatMap((s) =>
      s.scores.flatMap((t, i) => {
        const part = g.parts[i];
        return t.staffIds.map((id, j) => {
          const y = Math.round(s.y + (j ? part.lower : part.top) * s.scale);
          const bars = t.measures
            .filter((m) => !m.openEnd)
            .map((m) => Math.round(s.x + (m.x + m.width) * s.scale));
          const attacks = [],
            signs = [];
          const stems =
            t.staffStyle?.raw25 & 64
              ? []
              : t.measures.flatMap((m) =>
                  m.staves[id].items
                    .filter(
                      (it) =>
                        it.kind === "chord" && it.durationType !== "whole",
                    )
                    .map((it) => {
                      const left =
                        s.x + (m.x + it.x) * s.scale - g.metrics.unit / 2;
                      if (p.seq) {
                        assert.equal(it.notes.length, 1);
                        const n = it.notes[0];
                        const head = y + ((8 - n.staffPos) * part.step) / 2;
                        attacks.push(head);
                        if (n.accidental) {
                          const mark = printedAccidental(
                            n.accidental,
                            1 + (n.accidentalDistance ?? 0),
                            part,
                          );
                          signs.push({
                            kind: n.accidental,
                            x: Math.round(left) + mark.x,
                            y: head,
                          });
                        }
                      }
                      return Math.round(left) + (part.unit & ~1);
                    }),
                );
          return {
            y,
            step: part.step,
            ...(p.seq ? { attacks } : {}),
            ...(p.fifths != null || p.seq
              ? {
                  accidentals: [...signatureMarks(s, t, part, id, y), ...signs],
                }
              : {}),
            ...(p.checkEdge
              ? { inkWidth: legacyInkWidth(p.width, p.dpi) }
              : {}),
            x: s.x,
            right: Math.round(s.x + t.totalWidth * s.scale),
            bars,
            stems,
          };
        });
      }),
    );
  } finally {
    d.close();
  }
}
function check(path, p, rows) {
  const { width: w, height: h } = surface(p);
  const data = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    path,
    "-c:v",
    "pbm",
    "-f",
    "image2pipe",
    "-",
  ]);
  const header = "P4\n" + w + " " + h + "\n";
  assert.equal(data.subarray(0, header.length).toString(), header);
  assert.equal(data.length, header.length + (w >> 3) * h);
  const ink = (x, y) =>
    data[header.length + (w >> 3) * y + (x >> 3)] & (128 >> (x & 7));
  const columns = (x, y, n) => {
    const hits = [];
    let prev = false;
    for (let a = x; a < w; a++) {
      let b = 0;
      while (b <= n && ink(a, y + b)) b++;
      if (b > n && !prev) hits.push(a);
      prev = b > n;
    }
    return hits;
  };
  const available = legacyInkWidth(w, p.dpi);
  for (let a = available; a < w; a++)
    for (let y = 0; y < h; y++)
      assert.equal(ink(a, y), 0, "Ink in clipped column");
  if (p.checkEdge && available === w)
    for (const { y, step } of rows)
      for (let i = y; i <= y + 4 * step; i++)
        assert.ok(ink(w - 1, i), "Incomplete right border");
  const lines = new Set();
  // A tall clef can extend onto the neighboring staff and erase a few
  // dots there. Read the rules and verticals after the clef, including
  // for a miniature part sharing the same horizontal space.
  const safe = Math.max(...rows.map((r) => r.step)) * 3;
  for (const {
    y,
    step,
    x,
    right,
    bars,
    stems,
    attacks,
    accidentals = [],
  } of rows) {
    // Check the uninterrupted part of the left stem of each glyph.
    // Both verticals in a sharp can also reach the stem detector.
    const glyphs = new Set();
    for (const mark of accidentals) {
      const [lo, hi] = {
        72: { sharp: [-6, 9], flat: [-9, 5], natural: [-8, 6] },
        180: { sharp: [-18, 20], flat: [-23, 8], natural: [-19, 12] },
        300: { sharp: [-30, 32], flat: [-34, 12], natural: [-29, 17] },
      }[p.dpi][mark.kind];
      for (let i = lo; i < hi; i++)
        assert.ok(
          ink(mark.x, mark.y + i),
          `Missing ${mark.kind} at ${mark.x},${mark.y + i}`,
        );
      glyphs.add(mark.x);
      if (mark.kind === "sharp") {
        glyphs.add(mark.x + { 72: 3, 180: 7, 300: 9 }[p.dpi]);
      }
    }
    for (let j = 0; j <= 4; j++) {
      const r = y + j * step;
      lines.add(r);
      for (
        let a = Math.max(x + safe, Math.floor((right + x) / 2));
        a < right;
        a++
      )
        if (!ink(a, r)) throw Error("Missing staff line at " + [a, r]);
    }
    // E sharp through A flat span an extra 1.5 steps. Check each
    // entire stem above its head and also count all ink columns in
    // the interval common to every pitch.
    if (attacks)
      for (const [i, head] of attacks.entries()) {
        const top = head - 3.5 * step;
        for (let j = 0; j <= 3 * step; j++)
          assert.ok(
            ink(stems[i], top + j),
            `Missing stem at ${stems[i]},${top + j}`,
          );
      }
    const all = columns(
      x,
      y + (attacks ? step / 2 : 0),
      (attacks ? 2 : 3) * step,
    ).filter((a) => a === x || (a > x + safe && !glyphs.has(a)));
    // Only a one-dot pen on a flush right edge loses a complete line.
    const visible = bars.filter((b) => b < available);
    // On two extremely narrow sheets the last stem lies outside
    // the page. Another touches the final bar, forming one run at
    // three steps and separate ink at the bottom of the bar.
    const expected = [x, ...visible, ...stems]
      .sort((a, b) => a - b)
      .filter(
        (a, i, starts) =>
          !p.checkEdge || (a < available && (!i || a > starts[i - 1] + 1)),
      );
    assert.deepEqual(all, expected);
    if (step > 2 && p.gaps?.[0] !== 0)
      assert.deepEqual(
        columns(x, y, 4 * step).filter((a) => a === x || a > x + safe),
        [x, ...visible],
      );
  }
  for (let y = 0; y < h; y++) {
    if (lines.has(y) || lines.has(y - 1)) continue;
    // A very compressed row can join adjacent F4 heads into a
    // solid band in the bottom space. A full staff spans the page.
    const heads =
      p.checkEdge &&
      rows.some((r) => y > r.y + 3 * r.step && y < r.y + 4 * r.step);
    let len = 0;
    for (let a = 0; a < w; a++) {
      len = ink(a, y) ? len + 1 : 0;
      if (len > Math.max(58, w * (heads ? 0.75 : 0.38)))
        throw Error("Unexpected staff at " + y);
    }
  }
}
async function main() {
  const [dir, cmd, ...list] = process.argv.slice(2);
  assert(dir && ["compare", "export", "record"].includes(cmd));
  const result = {};
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const path = await reference(dir, name, cmd === "record");
      const rows = await layout(cases[name]);
      check(path, cases[name], rows);
      result[name] = digest(JSON.stringify(rows));
    } catch (e) {
      process.exitCode = 1;
      console.error(name, e.message.slice(0, 260));
    }
  }
  if (cmd === "export" && !process.exitCode)
    console.log(JSON.stringify(result, null, 2));
  else console.log(Object.keys(result).length, "printed staff checks", cmd);
}
if (require.main === module) void main();
// The single-staff comparisons share a page geometry and a 1/64 grid.
function partProbes() {
  const entries = {};
  const note = (start, end, key = 65) => ({ key, start, end, velocity: 80 });
  const add = (name, events, p = {}) => {
    const dpi = p.dpi ?? 180,
      size = p.size ?? 0;
    entries[name] = {
      dpi,
      width: { 72: size === 2 ? 1344 : 672, 180: 1144, 300: 1544 }[dpi],
      height: { 72: size === 2 ? 1600 : 1024, 180: 1700, 300: 2100 }[dpi],
      flags: [size],
      gaps: [65],
      fixed: 1,
      bars: 1,
      staff: { showRests: false, interpretation: false },
      events,
      ...p,
    };
  };
  return { entries, add, note };
}
module.exports = {
  partProbes,
  cases,
  narrow,
  later,
  edges,
  keys,
  notes,
  song,
  surface,
  reference,
  layout,
  check,
};
