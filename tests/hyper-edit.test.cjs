const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const {
  digest,
  apply,
  cases,
  body,
  source,
  edit,
} = require("../tools/oracle/hyper321.cjs");
const expected = require("./fixtures/hyper321.json");
test("3.21 Hyper Edit strokes match the saved event records and Undo is one gesture", async () => {
  assert.equal(Object.keys(expected).length, 120);
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  for (const [name, p] of Object.entries(cases)) {
    const src = await source(p);
    const d = await openSonDocument(src);
    try {
      const before = d.hyperSnapshot(1, 0, 0);
      const preview = d.previewHyperEdit(1, 0, 0, before.revision, edit(p));
      assert.deepEqual(Buffer.from(d.toBytes()), src, name);
      const changed = apply(d, p);
      assert.deepEqual(
        d.hyperSnapshot(1, 0, preview.snapshot.setIndex),
        preview.snapshot,
        name,
      );
      assert.equal(preview.trackChanged || preview.setChanged, changed, name);
      if (name === "bank") assert.equal(preview.unmatchedReleases, 2);
      const after = Buffer.from(d.toBytes());
      assert.equal(digest(body(after)), expected[name], name);
      assert.equal(preview.trackChanged, !body(src).equals(body(after)), name);
      if (!changed) assert.deepEqual(src, after, name);
      else if (preview.trackChanged) {
        const snap = d.hyperSnapshot(1, 0, 0);
        assert.equal(snap.canUndo, true, name);
        assert.equal(d.undoTrack(), 32, name);
        assert.deepEqual(body(Buffer.from(d.toBytes())), body(src), name);
      }
    } finally {
      d.close();
    }
  }
});
test("Empty lanes are inert until a hit is drawn. Invalid or stale edits do not consume Undo", async () => {
  const d = await newSonDocument();
  try {
    const s = d.hyperSnapshot(1, 0, 0),
      p = edit(cases.ramp);
    const commit = (edit, snapshot = s) =>
      d.applyHyperEdit(1, 0, 0, snapshot.revision, edit);
    const initial = Buffer.from(d.toBytes());
    assert.equal(s.lanes.length, 16);
    assert.equal(commit({ ...p, erase: true }), false);
    for (const bad of [
      { lane: 16 },
      { points: [] },
      { points: [...p.points, { fileTick: 0xfffff, value: 120 }] },
      { fixed: 0 },
      { points: [...p.points, { fileTick: 2, value: 128 }] },
    ])
      assert.throws(() => commit({ ...p, ...bad }));
    assert.deepEqual(Buffer.from(d.toBytes()), initial);
    assert.ok(commit(p));
    assert.throws(() => commit(p), /changed/);
    const t = d.hyperSnapshot(1, 0, 0);
    assert.deepEqual(
      t.lanes[0].map((e) => [e.fileTick, e.value]),
      [
        [96, 48],
        [144, 80],
        [192, 104],
        [240, 48],
      ],
    );
    assert.equal(commit(p, t), false);
    assert.equal(d.undoTrack(), 32);
    assert.equal(d.hyperSnapshot(1, 0, 0).lanes[0].length, 0);
    const sets = d.hyperSets();
    sets[0].lanes[0].delay = 3;
    assert.ok(d.setHyperSets(sets));
    assert.throws(() => commit(p), /changed/);
    assert.throws(() => d.applyHyperEdit(1, 0, 1, s.revision, p), /changed/);
    const delayed = d.hyperSnapshot(1, 0, 0);
    assert.ok(commit(p, delayed));
    assert.equal(d.hyperSnapshot(1, 0, 0).lanes[0][0].fileTick, 99);
  } finally {
    d.close();
  }
});
test("A view of SysEx is read only and an odd file tick survives a high resolution stroke", async () => {
  const d = await newSonDocument();
  try {
    d.setHiRes1536(true);
    const sets = d.hyperSets();
    Object.assign(sets[0].lanes[0], { delay: 1, length: 3 });
    sets[0].lanes[1].statusChannel = 0xf0;
    d.setHyperSets(sets);
    const s = d.hyperSnapshot(1, 0, 0),
      p = edit(cases.hi);
    assert.equal(s.fileTickScale, 2);
    assert.equal(s.grids[4], 96);
    assert.throws(
      () => d.applyHyperEdit(1, 0, 0, s.revision, { ...p, lane: 1 }),
      /SysEx/,
    );
    assert.ok(d.applyHyperEdit(1, 0, 0, s.revision, p));
    const file = await openSonDocument(d.toBytes());
    try {
      assert.deepEqual(
        file.eventSnapshot(1, 0).events.map((e) => e.fileTick),
        [97, 100],
      );
      assert.equal(file.hyperSnapshot(1, 0, 0).lanes[0][0].value, 80);
    } finally {
      file.close();
    }
  } finally {
    d.close();
  }
});

const {
  hyperBar,
  gridCenters,
  lanePointer,
  lanePath,
  laneTarget,
} = require("../lib/notator/hyper.ts");
const {
  alignEngravedTracks,
  engraveTrack,
  tickToScoreX,
} = require("../lib/score/engraver.ts");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
const { HyperEditor } = require("../components/dialogs/HyperEditor.tsx");

test("Delayed Hyper cells follow a changing meter and clip to the visible part of a bar", async () => {
  const d = await newSonDocument();
  try {
    d.setHiRes1536(true);
    const signatures = [
      { bar: 0, tick: 0, numerator: 4, denominator: 4, barTicks: 768 },
      { bar: 1, tick: 624, numerator: 7, denominator: 8, barTicks: 672 },
    ];
    const a = hyperBar(signatures, 768, 2, 1),
      b = hyperBar(signatures, 768, 2, 2),
      c = hyperBar(signatures, 768, 2, 3);
    assert.deepEqual(
      [a.start, a.end, b.start, b.end, c.start, c.end],
      [0, 1248, 1248, 2592, 2592, 3936],
    );
    assert.equal(b.beatTicks, 192);
    const snapshot = d.hyperSnapshot(1, 0, 0);
    const lane = snapshot.set.lanes[0];
    assert.equal(laneTarget(lane), "C1");
    assert.deepEqual(
      gridCenters(snapshot, { ...lane, delay: -3 }, b),
      Array.from({ length: 14 }, (_, i) => 1248 + (i + 1) * 96 - 3),
    );
    assert.deepEqual(lanePointer(8.8, 12, 1344, 127, b, 4), {
      fileTick: 1256,
      value: 115,
    });
    assert.deepEqual(lanePointer(99999, -10, 1344, 127, b, 4), {
      fileTick: b.end - 1,
      value: 127,
    });
    const hits = [
      { fileTick: 1247, value: 32 },
      { fileTick: 1256, value: 115 },
      { fileTick: 2592, value: 96 },
    ];
    assert.equal(lanePath(hits, b, 1344, 127), "M8 127V12");
    assert.equal(hyperBar([], 768, 1, 0).start, -0x1e00);
  } finally {
    d.close();
  }
});

test("Hyper Edit shows a populated source and locks noteheads to the beat without moving the printed staff", async () => {
  for (const hi of [false, true]) {
    const d = await newSonDocument();
    try {
      if (hi) d.setHiRes1536(true);
      d.createTrack(1, 0);
      d.setTrackNotes(
        1,
        0,
        [0, 1, 2, 3].map((i) => ({
          key: 36,
          velocity: 64 + i,
          start: 768 + i * 192,
          end: 864 + i * 192,
        })),
      );
      const song = d.songData(),
        scale = hi ? 2 : 1;
      const before = Buffer.from(d.toBytes());
      const markup = renderToStaticMarkup(
        createElement(HyperEditor, {
          doc: d,
          song,
          pattern: 1,
          track: 0,
          cursor: 846,
          onUpgrade: () => {},
          onChanged: () => {},
        }),
      );
      assert.equal([...markup.matchAll(/role="slider"/g)].length, 16);
      assert.match(markup, /Lane 1 · C1 · 4 events/);
      assert.match(
        markup,
        hi
          ? /M0 40V20M288 40V20M576 40V19M864 40V19/
          : /M0 40V20M144 40V20M288 40V19M432 40V19/,
      );
      const track = song.patterns
        .find((p) => p.index === 1)
        .tracks.find((t) => t.trackIndex === 0);
      const options = {
        staffMode: "bass",
        displayQuantize: 12,
        keyFifths: 0,
        fileTickScale: scale,
        range: { start: 768, end: 1536 },
      };
      const original = engraveTrack(
        track,
        song.signatures,
        1536,
        768,
        options,
        d.trackScoreMetadata(1, 0),
      );
      const old = structuredClone(original);
      const [score] = alignEngravedTracks([original], {
        origin: 100,
        width: 672,
      });
      assert.equal(score.measures.length, 1);
      assert.equal(score.measures[0].barNumber, 2);
      assert.deepEqual(
        score.measures[0].staves.bass.items
          .filter((i) => i.kind === "chord")
          .map((i) => i.x),
        [100, 268, 436, 604],
      );
      assert.deepEqual(
        [0, 1, 2, 3].map((i) => tickToScoreX(score, 768 + i * 192)),
        [100, 268, 436, 604],
      );
      assert.deepEqual(original, old);
      assert.deepEqual(Buffer.from(d.toBytes()), before);
    } finally {
      d.close();
    }
  }
});
