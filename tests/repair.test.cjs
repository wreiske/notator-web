const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { TrackList } = require("../components/tracks/TrackList.tsx");

async function broken(t, prefix = true) {
  const song = await newSonDocument();
  t.after(() => song.close());
  song.createTrack(1, 0);
  if (prefix)
    song.setTrackNotes(1, 0, [{ key: 36, start: 0, end: 48, velocity: 106 }]);
  song.createTrack(1, 1);
  const clean = Buffer.from(song.toBytes());
  const start = clean.readUInt32BE(0x400 + 32 * 4);
  const end = start + clean[start + 2] + (prefix ? 12 : 0);
  assert.deepEqual(
    [...clean.subarray(end, end + 6)],
    [127, 255, 255, 255, 0, 0],
  );
  const original = Buffer.from(clean);
  // A system record in place of the end marker must never become a setup command.
  original.set([0x12, 0xf0, 0x20, 0, 0, 0], end);
  const doc = await openSonDocument(original);
  t.after(() => doc.close());
  return { doc, clean, original };
}

test("repair creates an editable copy and preserves the entire original including Undo", async (t) => {
  const { doc, clean, original } = await broken(t);
  const tracks = doc.songData().patterns.find((p) => p.index === 1).tracks;
  assert.ok(tracks[0].recovered);
  const html = renderToStaticMarkup(
    createElement(TrackList, {
      tracks,
      activeTrackIndices: new Set(),
      mutedTracks: new Set(),
      soloedTracks: new Set(),
      selectedTrackIndex: 0,
    }),
  );
  assert.match(html, /Recovery options for track 1/);
  assert.throws(() => doc.eventSnapshot(1, 0));
  assert.deepEqual(Buffer.from(doc.repairedTrackCopy(1, 0)), clean);
  assert.deepEqual(Buffer.from(doc.toBytes()), original);
  doc.applyEventEdit(1, 1, doc.eventSnapshot(1, 1), {
    kind: "insert",
    fileTick: 0,
    record: { kind: "midi", status: 11, channel: 0, data1: 10, data2: 42 },
  });
  const before = doc.toBytes();
  const copy = await openSonDocument(doc.repairedTrackCopy(1, 0));
  t.after(() => copy.close());
  assert.equal(copy.eventSnapshot(1, 0).events.length, 2);
  assert.deepEqual(
    copy.eventSnapshot(1, 1).events,
    doc.eventSnapshot(1, 1).events,
  );
  copy.applyEventEdit(1, 0, copy.eventSnapshot(1, 0), {
    kind: "delete",
    indices: [0],
  });
  assert.equal(copy.eventSnapshot(1, 0).events.length, 0);
  assert.deepEqual(doc.toBytes(), before);
  doc.applyEventEdit(1, 1, doc.eventSnapshot(1, 1), { kind: "undo" });
  // The single Undo slot now stores the post-edit track for Redo.
  assert.equal(doc.eventSnapshot(1, 1).events.length, 0);
  assert.throws(() => doc.eventSnapshot(1, 0));
  doc.applyEventEdit(1, 1, doc.eventSnapshot(1, 1), { kind: "undo" });
  assert.deepEqual(doc.toBytes(), before);
});

test("repair rejects an empty prefix, a healthy track and out-of-range slots", async (t) => {
  const { doc, original } = await broken(t, false);
  for (const [p, tr] of [
    [1, 0],
    [1, 1],
    [99, 15],
    [1, 16],
    [100, 0],
  ])
    assert.throws(() => doc.repairedTrackCopy(p, tr));
  assert.deepEqual(Buffer.from(doc.toBytes()), original);
});
