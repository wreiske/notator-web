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
