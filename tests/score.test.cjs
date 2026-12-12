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
const {
  newSonDocument,
  openSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  engraveTrack,
  extractRawNotes,
  staffPosToMidiPitch,
  tickToScoreX,
  scoreXToTick,
} = require("../lib/score/engraver.ts");
const { staffAt } = require("../lib/score/notation.ts");

const options = { staffMode: "auto", displayQuantize: 48, keyFifths: null };
function track(doc, slot = 0) {
  return doc
    .songData()
    .patterns.find((p) => p.index === 1)
    .tracks.find((t) => t.trackIndex === slot);
}
function score(doc, slot = 0, bars = 4, overrides = {}) {
  return engraveTrack(
    track(doc, slot),
    [],
    bars * 768,
    768,
    {
      ...options,
      fileTickScale: doc.songData().fileTickScale,
      ...overrides,
    },
    doc.trackScoreMetadata(1, slot),
  );
}
function heads(sc, staff = sc.staffIds[0]) {
  return sc.measures.flatMap((m) =>
    m.staves[staff].items.flatMap((item) => item.notes ?? []),
  );
}
function notes(count, pitch = 71, step = 192) {
  return Array.from({ length: count }, (_, i) => ({
    start: step * i,
    end: step * (i + 1),
    key: pitch,
    velocity: 92,
  }));
}

test("all fourteen 3.21 noteheads and eight clef positions survive the full WASM to score path", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(14));
  for (const [i, n] of doc.trackScoreMetadata(1, 0).notes.entries()) {
    doc.setNoteAttributes(1, 0, n.eventIndex, {
      ...n.attrs,
      notehead: i,
      stemDir: "up",
    });
  }
  const expected = [
    "normal",
    "x",
    "boxedX",
    "openDiamond",
    "diamond",
    "openTriangle",
    "triangle",
    "slash",
    "boldX",
    "wideSlash",
    "circledX",
    "openInverted",
    "inverted",
    "shaded",
  ];
  // Relative to bottom line on the original 6px staff. B (MIDI 71).
  const positions = [16, 4, -3, 11, 8, 10, 12, 23];
  for (const [clef, pos] of positions.entries()) {
    doc.setTrackStaffStyle(1, 0, {
      ...doc.trackStaffStyle(1, 0),
      upperClef: clef,
    });
    const sc = score(doc);
    assert.deepEqual(
      heads(sc).map((h) => h.headStyle),
      expected,
    );
    assert.ok(heads(sc).every((h) => h.staffPos === pos));
    assert.equal(staffPosToMidiPitch(pos, sc.staffIds[0], 0, clef), 71);
  }
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  assert.equal(reopened.trackStaffStyle(1, 0).upperClef, 7);
  assert.deepEqual(
    heads(score(reopened)).map((h) => h.headStyle),
    expected,
  );
});

test("mid-bar clef and key changes take effect at the same tick, including after realignment", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(8, 65));
  for (const [subtype, tick, value] of [
    [80, 384, 0],
    [82, 384, 8],
    [80, 768, 5],
    [82, 1152, 7],
  ]) {
    assert.ok(doc.addSymbol(1, 0, subtype, tick, value, 0, null, 0, 0) >= 0);
  }
  const sc = score(doc, 0, 2);
  const hs = heads(sc);
  assert.deepEqual(
    hs.map((h) => h.staffPos),
    [1, 1, 13, 13, 7, 7, 7, 7],
  );
  assert.deepEqual(
    hs.map((h) => h.accidental),
    [null, null, "natural", null, "natural", null, null, null],
  );
  for (const [i, h] of hs.entries()) {
    const tick = i * 192;
    const state = staffAt(sc.signs.treble, tick);
    assert.equal(
      staffPosToMidiPitch(h.staffPos, "treble", state.keyFifths, state.clef),
      i === 2 || i === 3 || i === 4 || i === 5 ? 66 : 65,
    );
    assert.equal(scoreXToTick(sc, tickToScoreX(sc, tick)), tick);
  }
  assert.equal(sc.measures[0].signWidths.get(384), 45);
});

test("a repeated note edits exactly its source pair through a delayed, transposed ghost and Undo", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, [
    { start: 17, end: 71, key: 52, velocity: 91 },
    { start: 75, end: 122, key: 52, velocity: 65 },
  ]);
  doc.setTrackLoop(1, 0, 1);
  doc.createTrack(1, 1);
  doc.setTrackParams(1, 1, {
    ...track(doc, 1).params,
    ghostOf: 32,
    transpose: 5,
    delay: 15,
  });
  const before = doc.eventList(1, 0);
  const hs = heads(score(doc, 1, 2, { arrangeTranspose: 2 }));
  const head = hs.find((h) => h.isLoopRepeat && h.velocity === 65);
  assert.ok(head);
  assert.deepEqual(
    [head.sourceTick, head.sourcePitch, head.pitch],
    [75, 52, 59],
  );
  assert.equal(doc.deleteScoreNote(1, 1, head.sourceEvent, 17, 52), false);
  assert.equal(doc.deleteScoreNote(1, 1, head.sourceEvent, 75, 52), true);
  assert.deepEqual(
    doc.trackScoreMetadata(1, 0).notes.map((n) => n.tick),
    [17],
  );
  assert.equal(doc.trackScoreMetadata(1, 1).notes.length, 1);
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(doc.eventList(1, 0), before);
  assert.equal(
    doc.insertScoreNote(
      1,
      1,
      { start: 192 + 15 + 144, end: 192 + 15 + 240, key: 63, velocity: 88 },
      2,
    ),
    true,
  );
  const inserted = doc.trackScoreMetadata(1, 0).notes.at(-1);
  assert.deepEqual(
    [inserted.tick, inserted.endFileTick, inserted.pitch],
    [144, 192, 56],
  );
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(doc.eventList(1, 0), before);
});

test("overlapping unisons on separate channels retain their own releases and odd file ticks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  doc.setTrackNotes(1, 0, [
    { start: 1, end: 50, key: 60, velocity: 80 },
    { start: 2, end: 90, key: 60, velocity: 70 },
  ]);
  const raw = doc.toBytes();
  const view = new DataView(raw.buffer, raw.byteOffset);
  const base = view.getUint32(0x400 + 32 * 4) + 44;
  // Keep the output forced to channel 1. Source channels still matter.
  for (let i = 0; i < 4; i++) {
    const pos = base + 6 * i;
    view.setUint32(pos, view.getUint32(pos) + 1);
    if (i === 1 || i === 3) raw[pos + 5] = (raw[pos + 5] & 0xf0) | 1;
  }
  const copy = await openSonDocument(raw);
  t.after(() => copy.close());
  const meta = copy.trackScoreMetadata(1, 0);
  const got = extractRawNotes(track(copy), 0, 768, 2, 0, meta);
  assert.deepEqual(
    got.map((n) => [n.sourceEvent, n.channel, n.start, n.end]),
    [
      [0, 0, 1.5, 50.5],
      [1, 1, 2.5, 90.5],
    ],
  );
  assert.equal(copy.deleteScoreNote(1, 0, 0, 1, 60), true);
  assert.deepEqual(
    copy
      .trackScoreMetadata(1, 0)
      .notes.map((n) => [n.channel, n.fileTick, n.endFileTick]),
    [[1, 5, 181]],
  );
});
