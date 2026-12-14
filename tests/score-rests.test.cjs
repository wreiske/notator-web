const test = require("node:test");
const assert = require("node:assert/strict");
const { song, surface } = require("../tools/oracle/staff321.cjs");
const { entries, endMarks } = require("../tools/oracle/rests321.cjs");
const { suites } = require("../tools/oracle/off-grid321.cjs");
const { sheets } = require("../tools/oracle/format321.cjs");
const { tieSide, tieStrokes } = require("../lib/score/spans.ts");
const { scorePulse, rhythmAtoms } = require("../lib/score/rhythm.ts");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreView } = require("../components/score/ScoreView.tsx");

const pulse = (numerator, denominator) => ({
  startTick: 0,
  numerator,
  denominator,
});
const common = pulse(4, 4);
function spell(start, end, rest = false, bar = common, previous = 0) {
  const atoms = rhythmAtoms(start, end, [], rest, bar, previous);
  assert.equal(
    atoms.reduce((sum, e) => sum + e.ticks, 0),
    end - start,
  );
  return atoms.map((a) => a.type + ".".repeat(a.dots ?? 0));
}

test("3.21 spells rests on their own divisions and preserves the middle of the bar", () => {
  assert.deepEqual(spell(192, 768, true), ["quarter", "half"]);
  assert.deepEqual(spell(12, 768, true), [
    "sixtyfourth",
    "thirtysecond",
    "sixteenth",
    "eighth",
    "quarter",
    "half",
  ]);
  assert.deepEqual(spell(0, 576, true), ["half", "quarter"]);
  assert.deepEqual(spell(192, 480), ["quarter", "eighth"]);
  assert.deepEqual(spell(0, 288), ["quarter."]);
  assert.deepEqual(spell(0, 1536, false, pulse(8, 4)), ["whole", "whole"]);
});

test("3.21 compound pulses control tied notes, subsequent rests and dots", () => {
  for (const n of [3, 6, 9, 12, 15, 18]) {
    assert.equal(scorePulse(pulse(n, 8)), 288);
    assert.equal(scorePulse(pulse(n, 16)), 144);
    for (const d of [2, 4, 6, 12, 24, 32, 48])
      assert.equal(scorePulse(pulse(n, d)), 192);
  }
  assert.equal(scorePulse(pulse(7, 8)), 192);
  const large = pulse(18, 8);
  assert.deepEqual(spell(0, 672, false, large), ["half.", "eighth"]);
  assert.deepEqual(spell(0, 1344, false, large), ["whole.."]);
  assert.deepEqual(spell(0, 672, false, pulse(18, 16)), ["half.."]);
  assert.deepEqual(spell(0, 576, true, pulse(6, 8)), [
    "quarter",
    "eighth",
    "quarter",
    "eighth",
  ]);
  assert.deepEqual(spell(1152, 1728, true, pulse(36, 16), 384), [
    "quarter",
    "eighth",
    "eighth",
    "sixteenth",
    "eighth",
    "sixteenth",
  ]);
});
test("3.21 keeps separate sides for chord ties and the 72 dpi tie curve", () => {
  assert.deepEqual(
    [0, 1, 2].map((i) => tieSide(i, 3, 1)),
    [1, 1, -1],
  );
  assert.deepEqual(
    [0, 1, 2].map((i) => tieSide(i, 3, -1)),
    [1, -1, -1],
  );
  assert.equal(tieSide(0, 1, 1, 1), -1);
  assert.equal(tieSide(0, 1, -1, 2), 1);
  assert.deepEqual(tieStrokes(0, 12, -1, false), []);
  const paths = tieStrokes(128, 12, 1, false);
  assert.deepEqual(
    paths.map((p) => [p[0], p.at(-1)]),
    [
      [
        [0, 6],
        [128, 6],
      ],
      [
        [0, 7],
        [128, 7],
      ],
    ],
  );
  const [low] = tieStrokes(128, 6, -1, true);
  assert.deepEqual(low.slice(0, 2), [
    [1, -4],
    [2, -5],
  ]);
  assert.deepEqual(low.slice(-2), [
    [126, -5],
    [127, -4],
  ]);
});

async function render(p, legacyEndBracket = false, legacyBracketStrips) {
  const d = await song(p);
  try {
    const imagePage = surface(p);
    const { parts, meta, pages } = sheets(d, { full: false }, imagePage);
    const data = d.songData(),
      totalTicks = p.ticks ?? p.bars * 768;
    const markup = renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: parts,
        trackMetaBySlot: meta,
        signatures: data.signatures,
        options: {
          staffMode: "auto",
          graphics: d.globalScoreParams(),
          displayQuantize: 0,
          keyFifths: null,
          written: true,
          range: { start: 0, end: totalTicks },
        },
        printLayout: d.printPageLayout(),
        totalTicks,
        ticksPerMeasure: data.ticksPerMeasure,
        currentTick: 0,
        isPlaying: false,
        theme: "atari",
        output: true,
        pageMode: true,
        imagePage: { ...imagePage, legacyEndBracket, legacyBracketStrips },
      }),
    );
    return {
      markup,
      bracket: pages[0].systems[0].legacyEndBracket,
      measures: pages.flatMap((p) =>
        p.systems.flatMap((s) => s.scores[0].measures),
      ),
    };
  } finally {
    d.close();
  }
}
test("a 3.21 end bracket is an optional printer mark, never a musical triplet", async () => {
  const p = entries.restM1d6;
  const normal = await render(p);
  assert.match(normal.markup, /data-legacy-end-bracket="available"/);
  assert.doesNotMatch(normal.markup, /data-tuplet=/);
  const original = await render(p, true);
  assert.equal(original.markup.match(/data-tuplet="3"/g)?.length, 1);
  assert.deepEqual(original.measures, normal.measures);
  for (const other of [
    entries.restM3d6, entries.restM1d4, { ...p, fixed: 0 },
    { ...p, staff: { ...p.staff, displayQuantize: 12 } },
    { ...p, flags: [1] }, { ...p, ticks: 120 },
  ]) {
    const { markup, bracket } = await render(other, true);
    assert.equal(bracket, undefined);
    assert.doesNotMatch(markup, /data-legacy-end-bracket/);
  }
});
test("the display column continues across 1/6 bars while sounding times stay on the source", async () => {
  const { m2, m3, q16, qdef } = endMarks();
  for (const [p, ties] of [[m2, 7], [m3, 11]]) {
    const { markup, measures } = await render(p);
    assert.equal(markup.match(/data-tie=/g)?.length, ties);
    assert.deepEqual(measures.map(m => m.staves.treble.items[0].tickInMeasure),
      p.bars === 2 ? [0, 4] : [0, 4, 8]);
    const heads = measures.flatMap(m => m.staves.treble.items.flatMap(i => i.notes ?? []));
    for (const [tick, end] of [[0, 24], [128, 224], ...(p.bars === 3 ? [[256, 320]] : [])]) {
      const slices = heads.filter(h => h.sourceTick === tick);
      let cursor = tick;
      for (const h of slices) {
        assert.equal(h.playStartTick, cursor);
        assert.ok(h.playEndTick >= cursor);
        cursor = h.playEndTick;
      }
      assert.equal(cursor, end);
    }
  }
  const q = (await render(q16)).measures[0].staves.treble.items;
  assert.deepEqual(q.map(i => i.durationTicks), [96, 24, 24]);
  assert.equal(q.at(-1).kind, "rest");
  const [dotted] = (await render(qdef)).measures[0].staves.treble.items;
  assert.equal(dotted.durationTicks, 144);
  assert.equal(dotted.notes[0].playEndTick, 128);
  for (const p of [qdef, q16, m2, suites.attacks.silence6]) {
    const { markup } = await render(p, true);
    assert.equal(markup.match(/data-tuplet="3"/g)?.length, 1);
  }
});
test("an off-page tie or downbeat requires explicit archival output", async () => {
  const p = suites.grid.q9_1d6;
  const normal = await render(p);
  const matched = await render(p, true);
  assert.match(normal.markup, /data-legacy-end-tie="available"/);
  assert.equal(normal.markup.match(/data-tie=/g)?.length, 1);
  assert.equal(matched.markup.match(/data-tie=/g)?.length, 2);
  assert.deepEqual(matched.measures, normal.measures);
  const wide = suites.coarse.coarse24_3_180;
  const all = await render(wide);
  const clipped = await render(wide, true);
  assert.match(all.markup, /data-legacy-overflow="1"/);
  assert.equal(all.markup.match(/data-head=/g)?.length, 3);
  assert.equal(clipped.markup.match(/data-head=/g)?.length, 2);
  assert.equal(clipped.markup.match(/data-tuplet="3"/g)?.length, 1);
  assert.deepEqual(clipped.measures, all.measures);
});
test("an off-page note supplies a default stem, overridden only on the selected output strips", async () => {
  const p = suites.pitches.end76;
  const high = await render(p, true);
  const low = await render(suites.pitches.end65, true);
  assert.match(high.markup, /data-bracket-auto="-1"/);
  assert.match(low.markup, /data-bracket-auto="1"/);
  const mixed = await render(p, true, [0, 0, 0, 0, 1]);
  assert.match(mixed.markup, /clip-path="url\(#bracket-/);
  assert.equal(mixed.markup.match(/data-tuplet="3"/g)?.length, 2);
  assert.deepEqual(mixed.measures, high.measures);
  const untouched = await render(p, false, [0, 0, 0, 0, 1]);
  assert.doesNotMatch(untouched.markup, /data-bracket-auto|data-tuplet/);
  assert.equal(untouched.markup.match(/data-head=/g)?.length, 3);
  const single = await render(suites.coarse.coarse24_2_180, true, [1, -1, 1]);
  assert.doesNotMatch(single.markup, /data-bracket-auto/);
});
test("the end bracket retains the screen start but centers across the entire printer span", async () => {
  for (const [p, left, right] of [
    [entries.restM1d48, 573, 1168],
    [entries.restM1d24, 570, 1170],
    [entries.restM1d12, 574, 1174],
    [entries.restM1d6, 566, 1183],
    [entries.restN2d6, 0, 1197],
    [entries.restM7d6, 0, 1222],
    [{ ...entries.restM1d6, width: 680 }, 566, 719],
    [{ ...entries.restM1d48, dpi: 72, width: 672, height: 1024 }, 573, 684],
  ]) {
    const { bracket } = await render(p, true);
    const scale = (p.dpi === 72 ? 6 : 12) / 9;
    assert.equal(Math.round(bracket.left * scale), left);
    assert.equal(Math.round(bracket.right * scale), right);
  }
});
test("an unbroken tie crosses a barline but has two ends across systems", async () => {
  for (const [key, arcs] of [
    ["cross180_0_up", 1],
    ["crossline180_0_up", 2],
    ["crossline180_0_stack", 6],
    ["cross72_1_down", 1],
  ]) {
    const { markup } = await render(entries[key]);
    assert.equal(markup.match(/data-tie=/g)?.length, arcs, key);
  }
});
test("partial rests, whole bars, and off-grid releases print without a false tie", async () => {
  const quarter = await render(entries.rest180_0_quarter);
  assert.equal(quarter.markup.match(/data-rest="quarter"/g)?.length, 2);
  assert.match(
    (await render(entries.rest180_0_whole)).markup,
    /data-rest="bar"/,
  );
  const p = entries.restM1d24;
  const { measures, markup } = await render({
    ...p,
    ticks: 64,
    bars: 2,
    fixed: 2,
  });
  const first = measures[0].staves.treble.items;
  assert.equal(first.length, 1);
  assert.equal(first[0].durationType, "thirtysecond");
  assert.equal(first[0].durationTicks, 36);
  assert.equal(first[0].dots, 1);
  assert.equal(first[0].notes[0].playEndTick, 32);
  assert.equal(measures[0].lengthTicks, 32);
  assert.ok(measures[1].staves.treble.items.every((t) => t.kind === "rest"));
  assert.match(markup, /data-augmentation-dot="1"/);
  assert.doesNotMatch(markup, /data-tie=/);
});

const { entries: groups } = require("../tools/oracle/tuplets321.cjs");
const { bracketLevel } = require("../components/score/TupletSign.tsx");
const { snapTuplet } = require("../lib/score/rhythm.ts");

test("tuplet spans cross beats but stop beaming at gaps or vocal notes", async () => {
  const first = async (key) =>
    (await render(groups["group180_0_" + key])).measures[0].staves.treble;
  const cross = await first("cross");
  assert.deepEqual(
    cross.beams.map((b) => b.itemIndices),
    [[0, 1, 2, 3, 4]],
  );
  assert.equal(cross.beams[0].tupletCount, 5);
  const rest = await first("rest");
  assert.deepEqual(
    rest.beams.map((b) => b.itemIndices),
    [
      [0, 1],
      [3, 4],
    ],
  );
  assert.equal(rest.tuplets.length, 1);
  assert.deepEqual(rest.tuplets[0], {
    startItemIdx: 0,
    endItemIdx: 4,
    dir: 1,
    count: 5,
  });
  const vocal = await first("vocal");
  assert.equal(vocal.beams.length, 0);
  assert.equal(bracketLevel(vocal.items.slice(0, 5), [], 1), 14);
  assert.doesNotMatch(
    (await render(groups.group180_0_hidden)).markup,
    /data-tuplet=/,
  );
});

test("display quantization distinguishes mixed and fixed triplets with one interior attack", async () => {
  for (const code of [2, 5, 8, 11, 14]) {
    assert.doesNotMatch(
      (await render(groups["trip" + code + "_missing"])).markup,
      /data-tuplet=/,
    );
    assert.match(
      (await render(groups["trip" + (code + 1) + "_missing"])).markup,
      /data-tuplet="3"/,
    );
    assert.match(
      (await render(groups["trip" + code + "_up"])).markup,
      /data-tuplet="3"/,
    );
  }
});

test("short explicit groups use rounded windows and retain their silent slots", async () => {
  const { measures, markup } = await render(groups.tup5_14_auto);
  const { items } = measures[0].staves.treble;
  const g = items[0].group;
  assert.equal(g.end, 48);
  assert.equal(snapTuplet(21, g), 21);
  assert.equal(snapTuplet(22, g), 24);
  assert.deepEqual(
    items.slice(0, 14).map((it) => it.kind),
    [...Array(8).fill("chord"), ...Array(6).fill("rest")],
  );
  assert.equal(items[7].notes[0].sourceTick, 22);
  assert.equal(items[7].notes[0].playStartTick, 22);
  assert.match(markup, /data-tuplet="14"/);
  assert.match(
    (await render(groups.alter180_0_dflat)).markup,
    /data-accidental="doubleFlat"/,
  );
});

const { entries: heads } = require("../tools/oracle/heads321.cjs");
const { miniatureMetrics } = require("../lib/score/stems.ts");
const { NOTEHEADS } = require("../lib/score/notation.ts");
test("3.21 miniature heads share the left column edge and stop at the smallest size", async () => {
  for (const [step, smaller, width] of [
    [20, 12, 16 / 25],
    [12, 6, 8 / 16],
    [6, 4, 6 / 8],
    [4, 4, 1],
    [2, 2, 1],
  ]) {
    assert.deepEqual(miniatureMetrics(step), {
      step: smaller,
      width,
      height: smaller / step,
    });
  }
  for (const voice of ["low", "high"]) {
    const [big, tiny] = await Promise.all(
      [0, 1].map(async (size) => {
        const { markup } = await render(heads["varhead180_0_" + voice + size]);
        const list = Array.from(
          markup.matchAll(
            /<g transform="translate\(([^,]+), [^)]+\) scale\(([^ ]+) ([^)]+)\)" data-head="([^"]+)"/g,
          ),
        );
        assert.deepEqual(
          list.map((m) => m[4]),
          NOTEHEADS.map(([style]) => style),
        );
        return list.map(([, x, sx, sy]) => [+x - 4.8 * Number(sx), +sx, +sy]);
      }),
    );
    for (let i = 0; i < big.length; i++) {
      assert.ok(Math.abs(tiny[i][0] - big[i][0]) < 1e-6);
      assert.equal(tiny[i][1], big[i][1] / 2);
      assert.equal(tiny[i][2], 0.5);
    }
  }
});
test("the shaded editing marker leaves a bare stem or an empty whole note on paper", async () => {
  const { markup } = await render(heads.mini180_0_upnone);
  assert.match(markup, /data-head="shaded"><title>[^<]+<\/title><\/g>/);
  const whole = await render(heads.mini180_0_upblank);
  assert.match(whole.markup, /data-head="shaded"><title>[^<]+<\/title><\/g>/);
  assert.equal(
    (markup.match(/<line /g) ?? []).length,
    (whole.markup.match(/<line /g) ?? []).length + 1,
  );
  for (const dur of [384, 768]) {
    const printed = await render(heads["oval180_0_high" + dur]);
    assert.match(
      printed.markup,
      /data-head="normal"><title>[^<]+<\/title><path [^>]*fill-rule="evenodd"/,
    );
  }
});
