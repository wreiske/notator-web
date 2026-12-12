const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cases,
  actual,
  digest,
  source,
  sheets,
} = require("../tools/oracle/format321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { formatEdit } = require("../lib/score/line-format.ts");
const {
  scoreParts,
  STAFF_HIDDEN,
  STAFF_EMPTY,
  STAFF_VOCAL,
} = require("../lib/score/staff-layout.ts");
const { changeStaff } = require("../lib/score/staff-edit.ts");
const { engraveTrack } = require("../lib/score/engraver.ts");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreView } = require("../components/score/ScoreView.tsx");

test("Page Preview • Format Part, Format Score and staff gestures from 3.21", async () => {
  const refs = require("./format321.json");
  assert.deepEqual(Object.keys(refs), Object.keys(cases));
  for (const [name, p] of Object.entries(cases))
    assert.equal(digest(await actual(p)), refs[name], name);
});
async function open(t, p = {}) {
  const d = await openSonDocument(await source(p));
  t.after(() => d.close());
  return d;
}
const track = (d, i = 0) =>
  d
    .songData()
    .patterns.find((p) => p.index === 1)
    .tracks.find((t) => t.trackIndex === i);
const options = { staffMode: "auto", keyFifths: null, displayQuantize: 0 };
function score(d, written = true) {
  const s = d.songData();
  return engraveTrack(
    track(d),
    s.signatures,
    1536,
    768,
    {
      ...options,
      arrangeTranspose: 2,
      written,
      fileTickScale: s.fileTickScale,
      range: { start: 0, end: 1536 },
    },
    d.trackScoreMetadata(1, 0),
  );
}
const chords = (s) =>
  s.measures.flatMap((m) =>
    m.staves.treble.items.filter((i) => i.kind === "chord"),
  );
test("Written and Playback address the same source, with independent positions, durations and pitches", async (t) => {
  for (const scale of [1, 2]) {
    const d = await open(t, { hi: scale === 2 });
    d.setTrackNotes(1, 0, [{ start: 0, end: 96, key: 60, velocity: 75 }]);
    d.setTrackLoop(1, 0, 1);
    d.setTrackParams(1, 0, {
      ...track(d).params,
      transpose: 5,
      delay: 48 * scale,
    });
    const v = chords(score(d, false)).filter((c) => !c.notes[0].tiedFromPrev);
    assert.equal(v.length, 8);
    assert.deepEqual(
      v.map((h) => h.notes[0].pitch),
      Array(8).fill(67),
    );
    assert.equal(v[0].absTick, 48);
    const w = chords(score(d));
    assert.equal(w.length, 1);
    assert.equal(w[0].absTick, 0);
    assert.equal(w[0].notes[0].pitch, 60);
    assert.equal(w[0].notes[0].sourceEvent, v[1].notes[0].sourceEvent);
    assert(
      d.insertScoreNote(
        1,
        0,
        { start: 960, end: 1344, key: 75, velocity: 64 },
        2,
        true,
      ),
    );
    const inserted = d.trackScoreMetadata(1, 0).notes.at(-1);
    assert.deepEqual(
      [inserted.fileTick, inserted.endFileTick, inserted.pitch],
      [960 * scale, 1344 * scale, 75],
    );
    assert(
      d.placeScoreSymbol(
        1,
        0,
        { subtype: 60, value: 0, tick: 912, text: "Only here" },
        true,
      ) >= 0,
    );
    const symbols = (s) =>
      s.measures.flatMap((m) =>
        m.symbols.filter((e) => e.subtype === 60).map((e) => e.tick),
      );
    assert.deepEqual(symbols(score(d)), [912]);
    assert.deepEqual(symbols(score(d, false)), []);
    const copy = await openSonDocument(d.toBytes());
    try {
      assert.deepEqual(symbols(score(copy)), [912]);
      assert.equal(
        copy.trackScoreMetadata(1, 0).notes.at(-1).fileTick,
        960 * scale,
      );
    } finally {
      copy.close();
    }
  }
});
test("Line edits leave the other view intact, protect unrelated changes and undo atomically", async (t) => {
  const p = { ...cases.partAndScore, hi: true };
  const d = await open(t, p);
  const meta = () => d.trackScoreMetadata(1, 0);
  const sig = () =>
    track(d).symbols.map((s) => [s.subtype, s.fileTick, s.value]);
  const before = sig();
  const initial = meta().revision;
  const page = sheets(d, p).pages[0];
  assert.throws(() => formatEdit(page, 1, "grow", true, false, 2), /one bar/);
  const move = formatEdit(page, 0, "grow", true, false, 2);
  assert.deepEqual(move.lines, [
    { fileTick: 0, bars: 3 },
    { fileTick: 4608, bars: 2 },
  ]);
  assert(d.applyScoreFormat(1, 0, initial, move));
  const after = sig();
  assert.notDeepEqual(after, before);
  assert.deepEqual(
    after.filter((s) => s[0] === 85),
    before.filter((s) => s[0] === 85),
  );
  assert.throws(() => d.applyScoreFormat(1, 0, initial, move), /changed/);
  assert.throws(
    () =>
      d.applyScoreFormat(1, 0, meta().revision, {
        ...move,
        lines: [...move.lines, ...move.lines],
      }),
    /1–127/,
  );
  assert.deepEqual(sig(), after);
  assert(d.applyScoreFormat(1, 0, meta().revision, { kind: "undo" }));
  assert.deepEqual(sig(), before);
  assert(d.applyScoreFormat(1, 0, meta().revision, { kind: "undo" }));
  assert.deepEqual(sig(), after);
  const release = formatEdit(
    sheets(d, p).pages[0],
    0,
    "releasePage",
    true,
    false,
    2,
  );
  assert(d.applyScoreFormat(1, 0, meta().revision, release));
  assert(!sig().some((row) => row[0] === 84));
  assert(sig().some((row) => row[0] === 85));
  assert.deepEqual(
    d.eventList(1, 0).filter((e) => e.status === 9 && e.data2 > 0).length,
    64,
  );
});

test("Full score hides muted or excluded parts, retains allocated empty parts and checks the physical slot for ghosts", async (t) => {
  const d = await open(t, { parts: 2 });
  d.setTrackParams(1, 1, { ...track(d, 1).params, ghostOf: 32 });
  const { parts, meta } = sheets(d, { full: true });
  assert.equal(parts.length, 2);
  assert.notEqual(meta[1].styleRevision, meta[1].revision);
  const edit = changeStaff(parts, meta, 1, {
    kind: "toggle",
    control: "mini",
    all: true,
  });
  const initial = d.toBytes();
  assert(d.applyStaffChanges(edit));
  const after = d.toBytes();
  assert.equal(d.trackStaffStyle(1, 1).raw25, 1);
  assert.throws(() => d.applyStaffChanges(edit), /changed/);
  assert.equal(d.undoTrack(), 32);
  assert.deepEqual(d.toBytes(), initial);
  assert.equal(d.undoTrack(), 32);
  assert.deepEqual(d.toBytes(), after);
  const style = d.trackStaffStyle(1, 0);
  d.setTrackStaffStyle(1, 0, { ...style, raw25: STAFF_HIDDEN });
  d.createTrack(1, 2);
  assert.deepEqual(
    sheets(d, { full: true }).parts.map((t) => t.trackIndex),
    [1, 2],
  );
  d.setTrackParams(1, 1, { ...track(d, 1).params, muted: true });
  assert.deepEqual(
    sheets(d, { full: true }).parts.map((t) => t.trackIndex),
    [2],
  );
  assert.equal(scoreParts([track(d, 1)], {}).length, 0);
});
test("Vocal removes automatic beams, Empty retains captions and signs, and neither edits the performance", async (t) => {
  const d = await open(t);
  d.setTrackNotes(
    1,
    0,
    Array.from({ length: 8 }, (_, i) => ({
      start: i * 96,
      end: i * 96 + 96,
      key: 65,
      velocity: 83,
    })),
  );
  const beats = () => score(d).measures[0].staves.treble.beams;
  assert.equal(beats().length, 4);
  const s = d.trackStaffStyle(1, 0);
  const played = track(d).played;
  d.setTrackStaffStyle(1, 0, { ...s, raw25: STAFF_VOCAL });
  assert.equal(beats().length, 0);
  const second = d.trackScoreMetadata(1, 0).notes[1];
  d.setNoteAttributes(1, 0, second.eventIndex, {
    ...second.attrs,
    beamMode: "beamOn",
  });
  assert.equal(beats().length, 1);
  d.placeScoreSymbol(1, 0, { subtype: 60, value: 0, tick: 96, text: "Pencil" });
  d.setTrackStaffStyle(1, 0, {
    ...s,
    raw25: STAFF_EMPTY,
    upperGap: 66,
    lowerGap: 71,
  });
  assert.deepEqual(track(d).played, played);
  const { parts, meta } = sheets(d, { full: true });
  const svg = renderToStaticMarkup(
    createElement(ScoreView, {
      tracks: parts,
      trackMetaBySlot: meta,
      signatures: d.songData().signatures,
      options: { ...options, written: true, range: { start: 0, end: 768 } },
      totalTicks: 768,
      ticksPerMeasure: 768,
      currentTick: 0,
      isPlaying: false,
      output: true,
      pageMode: true,
      imagePage: { width: 896, height: 1432, dpi: 180 },
    }),
  );
  assert.match(svg, /Pencil/);
  assert.match(svg, /data-staff-line/);
  assert.doesNotMatch(svg, /data-head=|data-part-name=|data-staff-grip/);
  const { upperGap, lowerGap, ...oldStyle } = d.trackStaffStyle(1, 0);
  d.setTrackStaffStyle(1, 0, { ...oldStyle, interpretation: true });
  const saved = d.trackStaffStyle(1, 0);
  assert.deepEqual([saved.upperGap, saved.lowerGap], [upperGap, lowerGap]);
});
