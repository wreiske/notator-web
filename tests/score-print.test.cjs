const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const {
  engraveTrack,
  alignEngravedTracks,
} = require("../lib/score/engraver.ts");
const { paginateScore, scoreRange } = require("../lib/score/pages.ts");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreView } = require("../components/score/ScoreView.tsx");

const sheet = (dpi, wide = false) => ({
  dpi,
  width: wide
    ? { 72: 1408, 180: 2208, 300: 3240 }[dpi]
    : dpi === 72
      ? 424
      : 1064,
  height: wide
    ? { 72: 208, 180: 330, 300: 600 }[dpi]
    : { 72: 280, 180: 710, 300: 1770 }[dpi],
});
const tones = (count, step = 192) =>
  Array.from({ length: count }, (_, i) => ({
    start: i * step,
    end: (i + 1) * step,
    key: 65,
    velocity: 80,
  }));
function fixture(d, rangeEnd = 3072) {
  const song = d.songData(),
    t = song.patterns
      .find((p) => p.index === 1)
      .tracks.find((t) => t.trackIndex === 0);
  const meta = d.trackScoreMetadata(1, 0);
  const layout = {
    ...d.printPageLayout(),
    rangeEnd: rangeEnd * song.fileTickScale,
  };
  const options = {
    staffMode: "auto",
    displayQuantize: 0,
    keyFifths: null,
    fileTickScale: song.fileTickScale,
    range: scoreRange(layout, song.fileTickScale),
  };
  const scores = alignEngravedTracks([
    engraveTrack(t, song.signatures, 3072, 768, options, meta),
  ]);
  return { scores, layout, t, meta, options };
}
function lines({ scores, layout }, page, distance = 50, overrides = {}) {
  return paginateScore(
    scores,
    126,
    page,
    { ...layout, ...overrides },
    distance,
  )[0].systems.map((sys) => [
    Math.round(sys.y + 46 * sys.scale),
    sys.x,
    ...sys.scores[0].measures.map((m) =>
      Math.round(sys.x + (m.x + m.width) * sys.scale),
    ),
  ]);
}

test("105 original IMG lines preserve natural widths and trailing whole rests", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  // Number of notes, distance, then both right barlines in printer dots
  // from unadjusted 72, 180 and 300 dpi IMG prints on Notator SL 3.21.
  const measured = [
    [1, 10, 79, 106, 163, 217, 254, 339],
    [1, 30, 101, 150, 208, 307, 324, 479],
    [1, 50, 124, 196, 253, 397, 394, 619],
    [1, 70, 146, 240, 298, 487, 465, 761],
    [2, 10, 92, 119, 189, 243, 296, 381],
    [2, 30, 126, 175, 257, 356, 402, 557],
    [2, 50, 160, 232, 325, 469, 506, 731],
    [2, 70, 194, 288, 393, 582, 612, 908],
    [3, 50, 177, 249, 359, 503, 560, 785],
    [4, 10, 124, 151, 253, 307, 394, 479],
    [4, 20, 128, 166, 265, 342, 414, 534],
    [4, 23, 136, 177, 277, 360, 434, 564],
    [4, 25, 140, 184, 285, 373, 446, 583],
    [4, 30, 148, 197, 305, 404, 478, 633],
    [4, 39, 168, 227, 341, 460, 530, 717],
    [4, 40, 168, 229, 345, 467, 538, 728],
    [4, 49, 188, 259, 381, 523, 594, 816],
    [4, 50, 188, 260, 385, 529, 598, 823],
    [4, 51, 192, 265, 389, 535, 606, 835],
    [4, 60, 208, 291, 425, 592, 662, 922],
    [4, 70, 228, 322, 461, 650, 722, 1018],
    [4, 80, 248, 354, 501, 713, 786, 1117],
    [4, 90, 268, 385, 541, 775, 846, 1212],
    [6, 50, 210, 282, 425, 569, 662, 887],
    [8, 10, 188, 215, 381, 435, 594, 679],
    [8, 30, 188, 237, 381, 480, 594, 749],
    [8, 50, 228, 300, 461, 605, 722, 947],
    [8, 70, 268, 362, 541, 730, 850, 1146],
    [12, 50, 252, 324, 521, 665, 830, 1055],
    [16, 10, 316, 343, 637, 691, 994, 1079],
    [16, 30, 316, 365, 637, 736, 994, 1149],
    [16, 50, 316, 388, 637, 781, 994, 1219],
    [16, 70, 332, 426, 685, 874, 1058, 1354],
    [24, 50, 444, 516, 893, 1037, 1394, 1619],
    [32, 50, 444, 516, 893, 1037, 1394, 1619],
  ];
  for (const [n, s, ...ends] of measured) {
    d.setTrackNotes(1, 0, tones(n, 768 / n));
    const f = fixture(d, 1536);
    // The mixed 1/16 + triplet grid puts 32 attacks in 24 columns.
    assert.equal(f.meta.notes.length, n);
    assert.equal(
      f.scores[0].measures[0].staves.treble.items.filter(
        (i) => i.kind === "chord",
      ).length,
      n === 32 ? 24 : n,
    );
    for (const [idx, dpi] of [72, 180, 300].entries()) {
      assert.deepEqual(
        lines(f, sheet(dpi, true), s),
        [[[34, 68, 113][idx], 0, ...ends.slice(idx * 2, idx * 2 + 2)]],
        [n, s, dpi].join("/"),
      );
    }
  }
});

test("3.21 justifies columns in integer dots at the configured margins and staff pitch", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setTrackNotes(1, 0, tones(12));
  const f = fixture(d);
  for (const [dpi, normal, fixed, inset, small] of [
    [
      72,
      [
        [34, 0, 240, 423],
        [142, 0, 164, 236],
      ],
      [[34, 0, 153, 259, 366, 423]],
      [
        [34, 60, 251, 393],
        [142, 60, 224, 296],
      ],
      [[34, 0, 124, 196, 268, 295]],
    ],
    [
      180,
      [
        [68, 0, 430, 746, 1062],
        [284, 0, 205],
      ],
      [[68, 0, 378, 649, 919, 1062]],
      [
        [68, 120, 623, 1002],
        [284, 120, 457, 601],
      ],
      [[68, 0, 253, 397, 541, 595]],
    ],
    [
      300,
      [
        [113, 0, 615, 1061],
        [472, 0, 523, 748],
      ],
      [[113, 0, 400, 661, 923, 1061]],
      [
        [113, 180, 971],
        [472, 180, 971],
        [831, 180, 703, 928],
      ],
      [[113, 0, 394, 619, 844, 929]],
    ],
  ]) {
    const page = sheet(dpi);
    assert.deepEqual(lines(f, page), normal);
    assert.deepEqual(lines(f, page, 50, { barsOrSize3ef: 4 }), fixed);
    assert.deepEqual(lines(f, page, 50, { marginA: 60, marginB: 30 }), inset);
    assert.deepEqual(lines(f, page, 10), small);
    const xml = renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: [{ ...f.t, name: "Part & <1>" }],
        trackMetaBySlot: { 0: f.meta },
        printLayout: { ...f.layout, flag3efBit0On: true },
        options: f.options,
        pageMode: true,
        output: true,
        imagePage: page,
        totalTicks: 3072,
        ticksPerMeasure: 768,
        currentTick: 0,
        isPlaying: false,
        theme: "atari",
      }),
    );
    assert.equal(xml.match(/data-part-name="0"/g)?.length, normal.length);
    assert.ok(xml.includes("Part &amp; &lt;1&gt;"));
    assert.ok(!/Infinity|NaN/.test(xml));
  }
});

test("a held whole note cut at each sixteenth uses the original 45 excerpt widths", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setTrackNotes(1, 0, tones(2, 768));
  for (const [dpi, ends] of [
    [
      72,
      [76, 76, 89, 84, 108, 105, 121, 106, 126, 126, 139, 134, 158, 155, 171],
    ],
    [
      180,
      [
        157, 157, 183, 174, 222, 216, 248, 217, 257, 257, 283, 274, 322, 316,
        348,
      ],
    ],
    [
      300,
      [
        244, 244, 285, 270, 345, 336, 386, 338, 400, 400, 441, 426, 501, 492,
        542,
      ],
    ],
  ]) {
    for (const [i, end] of ends.entries()) {
      const f = fixture(d, (i + 1) * 48);
      assert.equal(
        lines(f, sheet(dpi))[0][2],
        end,
        [dpi, (i + 1) * 48].join("/"),
      );
    }
  }
});

test("all 64 releases on a 1/64 grid reproduce the original heads, dots and rest correction", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  const plain = [
    "q,q,q.,q,qq,q.,q..,q,qq,qq,qq.,q.,q.q,q..,q...,q",
    "qq,qq,qq.,qq,qqq,qq.,qq..,q.,q.q,q.q,q.q.,q..,q..q,q...,q....,h",
    "hq,hq,hq.,hq,hqq,hq.,hq..,hq,hqq,hqq,hqq.,hq.,hq.q,hq..,hq...,h.",
    "h.q,h.q,h.q.,h.q,h.qq,h.q.,h.q..,h..,h..q,h..q,h..q.,h...,h...q,h....,h.....,w",
  ].flatMap((s) => s.split(","));
  const legato = tones(64, 768).map((n, i) => ({
    ...n,
    end: n.start + 12 * (i + 1),
  }));
  d.setTrackNotes(1, 0, legato);
  const source = d.trackScoreMetadata(1, 0).notes;
  for (const [showRests, interpretation] of [
    [false, false],
    [true, false],
    [true, true],
  ]) {
    d.setTrackStaffStyle(1, 0, {
      ...d.trackStaffStyle(1, 0),
      displayQuantize: 13,
      showRests,
      interpretation,
    });
    const f = fixture(d, 768 * 64);
    const written = f.scores[0].measures.map((m) =>
      m.staves.treble.items
        .filter((it) => it.kind === "chord")
        .map(
          (it) =>
            (it.durationType === "whole"
              ? "w"
              : it.durationType === "half"
                ? "h"
                : "q") + ".".repeat(it.dots ?? 0),
        )
        .join(""),
    );
    const interpreted = Array.from({ length: 64 }, (_, i) =>
      i < 24 ? "q" : i < 40 ? "h" : i < 56 ? "h." : "w",
    );
    assert.deepEqual(
      written,
      interpretation
        ? interpreted
        : showRests
          ? [...plain.slice(0, 61), "w", "w", "w"]
          : plain,
    );
    assert.deepEqual(d.trackScoreMetadata(1, 0).notes, source);
  }
});

test("ties keep a stronger beat visible and extra dots belong to one editable note", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setTrackNotes(1, 0, [
    { start: 144, end: 528, key: 65, velocity: 80 },
    { start: 768, end: 768 + 756, key: 65, velocity: 80 },
  ]);
  d.setTrackStaffStyle(1, 0, {
    ...d.trackStaffStyle(1, 0),
    displayQuantize: 13,
    showRests: false,
    interpretation: false,
  });
  const f = fixture(d, 1536);
  const [a, b] = f.scores[0].measures.map((m) =>
    m.staves.treble.items.filter((i) => i.kind === "chord"),
  );
  assert.deepEqual(
    a.map((i) => i.durationTicks),
    [48, 192, 144],
  );
  assert.deepEqual(
    a.map((i) => i.notes[0].tiedFromPrev),
    [false, true, true],
  );
  assert.equal(new Set(a.map((i) => i.notes[0].sourceEvent)).size, 1);
  assert.equal(b.length, 1);
  assert.equal(b[0].dots, 5);
  const xml = renderToStaticMarkup(
    createElement(ScoreView, {
      tracks: [f.t],
      trackMetaBySlot: { 0: f.meta },
      printLayout: f.layout,
      options: f.options,
      pageMode: true,
      output: true,
      imagePage: sheet(180),
      totalTicks: 1536,
      ticksPerMeasure: 768,
      currentTick: 0,
      isPlaying: false,
      theme: "atari",
    }),
  );
  assert.equal(xml.match(/data-augmentation-dot/g)?.length, 6);
});

test("crowded 15-bar systems compress horizontally without scaling staff height", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  for (const [label, step] of [
    ["eighths", 96],
    ["sixteenths", 48],
  ]) {
    const count = (15 * 768) / step;
    d.setTrackNotes(1, 0, tones(count, step));
    const f = fixture(d, 15 * 768);
    for (const [dpi, nominal, expectedWidth] of [
      [72, 6 / 9, 423],
      [180, 12 / 9, 1062],
      [300, 20 / 9, 1061],
    ]) {
      const page = sheet(dpi);
      const pages = paginateScore(
        f.scores,
        126,
        page,
        { ...f.layout, barsOrSize3ef: 15 },
        50,
      );
      const sys = pages[0].systems[0];
      assert.ok(
        Math.abs(sys.scale - nominal) < 1e-9,
        `${label}/${dpi}: expected nominal scale ${nominal}, got ${sys.scale}`,
      );
      assert.equal(
        Math.round(sys.scores[0].totalWidth * sys.scale),
        expectedWidth,
        `${label}/${dpi}: total width`,
      );
      for (const m of sys.scores[0].measures) {
        assert.ok(m.width > 0, `${label}/${dpi}: bar ${m.barNumber} width > 0`);
        for (let i = 1; i < m.tickAnchors.length - 1; i++) {
          assert.ok(
            m.tickAnchors[i].x >= m.tickAnchors[i - 1].x,
            `${label}/${dpi}: bar ${m.barNumber} non-decreasing attack anchor ${i}`,
          );
        }
        const barEnd = m.tickAnchors.at(-1).x;
        assert.equal(barEnd, m.width, `${label}/${dpi}: bar ${m.barNumber} closing anchor`);
        assert.ok(barEnd >= 0, `${label}/${dpi}: bar ${m.barNumber} end >= 0`);
      }
      const xml = renderToStaticMarkup(
        createElement(ScoreView, {
          tracks: [f.t],
          trackMetaBySlot: { 0: f.meta },
          printLayout: { ...f.layout, barsOrSize3ef: 15 },
          options: f.options,
          pageMode: true,
          output: true,
          imagePage: page,
          totalTicks: 15 * 768,
          ticksPerMeasure: 768,
          currentTick: 0,
          isPlaying: false,
          theme: "atari",
        }),
      );
      assert.ok(!/Infinity|NaN/.test(xml), `${label}/${dpi}: no NaN/Infinity`);
      const scaleAttr = Number(xml.match(/data-print-scale="([^"]+)"/)?.[1]);
      assert.ok(
        Math.abs(scaleAttr - nominal) < 1e-9,
        `${label}/${dpi}: data-print-scale=${scaleAttr}`,
      );
    }
  }
});
