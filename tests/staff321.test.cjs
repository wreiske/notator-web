const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cases,
  narrow,
  song,
  surface,
  layout,
} = require("../tools/oracle/staff321.cjs");
const { sheets, digest } = require("../tools/oracle/format321.cjs");
const { formatEdit } = require("../lib/score/line-format.ts");
const { tickToScoreX, scoreXToTick } = require("../lib/score/engraver.ts");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreView } = require("../components/score/ScoreView.tsx");

test("GEM • 3.21 mixed staff sizes, grouped parts and split measures", async () => {
  const refs = require("./staff321.json");
  assert.deepEqual(Object.keys(refs), Object.keys(cases));
  for (const [key, p] of Object.entries(cases))
    assert.equal(digest(JSON.stringify(await layout(p))), refs[key], key);
});
test("Over-wide bars • every attack stays independently addressable, even when a beat cannot fit", async () => {
  for (const [key, p] of Object.entries({ ...narrow, ...cases })) {
    if (!p.width) continue;
    const d = await song(p);
    try {
      const { pages } = sheets(d, { full: false }, surface(p));
      const seen = [];
      const start = p.start ?? 0,
        count = p.rhythm?.[0] ?? 4,
        bars = p.bars ?? 2;
      let last = start;
      for (const s of pages.flatMap((p) => p.systems)) {
        assert.equal(s.firstTick, last, key);
        assert.ok(s.endTick > s.firstTick, key);
        last = s.endTick;
        const t = s.scores[0];
        assert.ok(t.totalWidth * s.scale <= p.width, key);
        for (const m of t.measures) {
          for (const it of m.staves.treble.items) {
            if (it.kind !== "chord") continue;
            const head = it.notes[0];
            seen.push(head.sourceTick);
            assert.equal(head.sourceTick, it.absTick, key);
            assert.equal(scoreXToTick(t, m.x + it.x), it.absTick, key);
            assert.equal(tickToScoreX(t, it.absTick), m.x + it.x, key);
          }
        }
      }
      assert.equal(last, bars * 768, key);
      assert.deepEqual(
        seen,
        Array.from(
          { length: count * bars },
          (_, i) => (i * 768) / count,
        ).filter((t) => t >= start),
        key,
      );
    } finally {
      d.close();
    }
  }
});
test("Continuations • Fix Page saves the line ending at the bar, beams reindex and the SVG keeps the right targets", async (t) => {
  const p = cases.wrap16_352;
  const d = await song(p);
  t.after(() => d.close());
  const img = surface(p);
  d.setTrackStaffStyle(1, 0, { ...d.trackStaffStyle(1, 0), raw25: 0 });
  d.setPrintPageLayout({
    ...d.printPageLayout(),
    barNumbersOn: true,
    barNumberStep: 1,
  });
  d.placeScoreSymbol(1, 0, {
    subtype: 60,
    text: "End phrase",
    tick: 576,
    value: 0,
  });
  const draw = () => sheets(d, { full: false }, img);
  const { parts, pages, meta } = draw();
  const page = pages[0],
    systems = page.systems;
  assert.equal(systems[0].scores[0].measures[0].openEnd, true);
  assert.equal(systems[1].scores[0].measures[0].continued, true);
  assert.throws(
    () => formatEdit(page, 0, "grow", false, false, 1),
    /continues/,
  );
  const edit = formatEdit(page, 0, "fix", true, false, 1);
  assert.deepEqual(edit.lines, [
    { fileTick: 576, bars: 1 },
    { fileTick: 1152, bars: 1 },
  ]);
  for (const s of systems) {
    for (const m of s.scores[0].measures) {
      const staff = m.staves.treble;
      assert.ok(staff.beams.length);
      for (const beam of staff.beams)
        for (const i of beam.itemIndices)
          assert.equal(staff.items[i].beamGroupId, beam.id);
    }
  }
  const svg = renderToStaticMarkup(
    createElement(ScoreView, {
      tracks: parts,
      trackMetaBySlot: meta,
      signatures: d.songData().signatures,
      options: {
        staffMode: "auto",
        displayQuantize: 0,
        keyFifths: null,
        written: true,
        range: { start: 0, end: 1536 },
      },
      printLayout: d.printPageLayout(),
      totalTicks: 1536,
      ticksPerMeasure: 768,
      currentTick: 0,
      isPlaying: false,
      output: true,
      pageMode: true,
      imagePage: img,
    }),
  );
  assert.equal(svg.match(/data-head=/g)?.length, 32);
  assert.equal(svg.match(/End phrase/g)?.length, 1);
  assert.equal(svg.match(/data-bar-number=/g)?.length, 2);
  d.applyScoreFormat(1, 0, meta[0].revision, edit);
  assert.deepEqual(
    draw().pages[0].systems.map((s) => s.firstTick),
    systems.map((s) => s.firstTick),
  );
  d.setPrintPageLayout({ ...d.printPageLayout(), barsOrSize3ef: 2 });
  assert.equal(draw().pages[0].systems.length, 1);
});

test("Printed signs follow the system at the top of the page for every part, independently of the displayed number", async (t) => {
  const p = cases["firstStave-page2"];
  const d = await song(p);
  t.after(() => d.close());
  const img = surface(p);
  const labels = d.printPageLayout();
  d.setPrintPageLayout({
    ...labels,
    printKey: "firstStave",
    pageNumbersOn: true,
    pageNumberOffset: 8,
  });
  const { parts, pages, meta } = sheets(d, { full: true }, img);
  assert.equal(pages.length, 3);
  assert.deepEqual(
    pages.map((p) => p.number),
    [9, 10, 11],
  );
  for (const page of pages) {
    assert.equal(page.systems.length, 2);
    for (const [i, sys] of page.systems.entries()) {
      assert.equal(sys.scores.length, 2);
      for (const score of sys.scores) {
        assert.equal(score.measures[0].showTimeSig, i === 0);
        for (const id of score.staffIds) {
          assert.equal(score.signs[id][0].changeClef, i === 0);
          assert.equal(score.signs[id][0].changeKey, i === 0);
        }
      }
    }
  }
  function draw() {
    return renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: parts,
        trackMetaBySlot: meta,
        signatures: d.songData().signatures,
        options: {
          staffMode: "auto",
          displayQuantize: 0,
          keyFifths: null,
          written: true,
          fullScore: true,
          separateBars: true,
          range: { start: 0, end: 768 * p.bars },
        },
        printLayout: d.printPageLayout(),
        totalTicks: p.bars * 768,
        ticksPerMeasure: 768,
        currentTick: 0,
        isPlaying: false,
        output: true,
        pageMode: true,
        imagePage: img,
      }),
    );
  }
  for (const [flag, n] of [
    ["firstStave", 6],
    ["firstPage", 2],
    ["allStaves", 12],
    ["none", 0],
  ]) {
    d.setPrintPageLayout({ ...labels, printClef: flag, printSignature: flag });
    const svg = draw();
    assert.equal((svg.match(/ data-clef=/g) ?? []).length, n, flag);
    assert.equal(svg.match(/data-head=/g)?.length, p.bars * 8);
  }
});
