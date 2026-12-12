const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");

const data = (params) => ({ kind: "data", params });
const attrs = (params) => ({ kind: "attrs", params });

async function setup(t) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  const roll = doc.pianoRoll(1, 0);
  const note = {
    startFileTick: 13,
    endFileTick: 61,
    key: 60,
    velocity: 97,
    channel: 2,
    releaseVelocity: 37,
    viaNoteOn: false,
  };
  doc.applyPianoRoll(1, 0, roll, [
    note,
    { ...note, key: 72, velocity: 81, startFileTick: 49, endFileTick: 118 },
    { ...note, key: 65, channel: 5, startFileTick: 141, endFileTick: 200 },
  ]);
  doc.renameTrack(1, 0, "ABCDEFGH");
  return doc;
}

test("Review follows exact source IDs through sorting, deletion, and groove", async (t) => {
  const doc = await setup(t);
  const original = doc.toBytes();
  const before = doc.pianoRoll(1, 0);
  const cmd = data({
    enKeyRange: true,
    keyLowest: 61,
    keyHighest: 90,
    enDelay: true,
    delay: 29,
    enGroove: true,
    groove: -3,
  });
  const preview = doc.batchEdit(1, 0, cmd);
  assert.equal(preview.ppq, 384);
  assert.equal(preview.removedNotes, 1);
  assert.equal(preview.removed, 2);
  assert.equal(preview.unpairedAfter, 0);
  assert.deepEqual(doc.toBytes(), original);
  const after = doc.batchEdit(1, 0, cmd, preview.revision);
  assert.deepEqual(after, preview);
  const track = doc.eventList(1, 0);
  for (const e of preview.examples) {
    if (e.after == null) {
      assert.equal(e.before[1], 60);
      continue;
    }
    const match = track.find(
      (x) => x.data1 === e.after[1] && x.data2 === e.after[3],
    );
    assert.equal(match.fileTick, e.after[0]);
  }
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(doc.pianoRoll(1, 0), before);
  assert.equal(doc.patternTracks(1)[0].name, "ABCDEFGH");
  doc.undoTrack();
  assert.equal(doc.pianoRoll(1, 0).notes.length, 2);
});

test("Notation filters are conjunctive, tick-exact and keep multichannel releases", async (t) => {
  const doc = await setup(t);
  const before = doc.eventList(1, 0);
  const saved = doc.pianoRoll(1, 0);
  const cmd = attrs({
    channelEqual: 2,
    pitchMode: "equal",
    pitchLo: 60,
    pitchAnyOctave: true,
    lengthMode: "inside",
    lengthLo: 48,
    lengthHi: 69,
    positionMode: "inside",
    positionStart: 13,
    positionEnd: 49,
    velocityMode: "outside",
    velocityLo: 1,
    velocityHi: 96,
    attr1Enharmonic: -1,
    attr2Flag: 8,
    attr3Mode: 96,
    attr4Offset: 11,
    attr5Flag: 16,
    attr6Dir: 32,
    attr7Stem: 8,
    attr8Glyph: 13,
    attr9Glyph: 2,
    attr10Glyph: 7,
  });
  const p = doc.batchEdit(1, 0, cmd);
  assert.equal(p.events, 1);
  assert.ok(p.examples[0].notation);
  assert.equal(p.examples[0].before[0], 13);
  doc.batchEdit(1, 0, cmd, p.revision);
  assert.deepEqual(doc.pianoRoll(1, 0).notes, saved.notes);
  const file = await openSonDocument(doc.toBytes());
  t.after(() => file.close());
  const a = file.noteAttributes(1, 0, p.examples[0].index);
  assert.equal(a.enharmonicShift, -1);
  assert.equal(a.accidentalDistance, 3);
  assert.equal(a.xOffset, 11);
  assert.equal(a.miniatureSize, true);
  assert.equal(a.velArticulation, 7);
  assert.equal(a.gateArticulation, 2);
  doc.undoTrack();
  assert.deepEqual(doc.eventList(1, 0), before);
  assert.deepEqual(doc.pianoRoll(1, 0), saved);
});

test("Revision rejects source or outcome drift and protects the current Undo", async (t) => {
  const doc = await setup(t);
  const cmd = data({ enTranspose: true, transpose: 7 });
  const p = doc.batchEdit(1, 0, cmd);
  const current = doc.toBytes();
  assert.throws(
    () =>
      doc.batchEdit(1, 0, data({ ...cmd.params, transpose: 2 }), p.revision),
    /changed/,
  );
  assert.deepEqual(doc.toBytes(), current);
  doc.renameTrack(1, 0, "Changed");
  const renamed = doc.toBytes();
  assert.throws(() => doc.batchEdit(1, 0, cmd, p.revision), /changed/);
  assert.deepEqual(doc.toBytes(), renamed);
  for (const bad of [
    data({ enRange: true, rangeStart: 50, rangeEnd: 40 }),
    data({ enKeyRange: true, keyHighest: 0 }),
    data({ enGroove: true, groove: 16 }),
    attrs({ attr8Glyph: 15 }),
    attrs({ channelEqual: 16 }),
    attrs({ lengthMode: "outside", lengthLo: 12, lengthHi: 3 }),
    attrs({ attr4Offset: -16 }),
  ]) {
    assert.throws(() => doc.batchEdit(1, 0, bad));
  }
  assert.deepEqual(doc.toBytes(), renamed);
});

test("No-op edits leave the backup and Yamaha channel untouched, SysEx changes are counted", async (t) => {
  const doc = await setup(t);
  doc.addSysexPacket(1, 0, 32, [0x43, 0x2d, 0x0b, 0x11]);
  const original = doc.toBytes();
  for (const cmd of [
    data({}),
    data({ enRange: true, rangeStart: 0, rangeEnd: 999 }),
    attrs({}),
    attrs({ attr2Flag: 0 }),
  ]) {
    const p = doc.batchEdit(1, 0, cmd);
    assert.equal(p.changed, false);
    doc.batchEdit(1, 0, cmd, p.revision);
  }
  assert.deepEqual(doc.toBytes(), original);
  const p = doc.batchEdit(1, 0, data({ enTranspose: true, transpose: 3 }));
  assert.equal(p.systemExclusive, 1);
  assert.deepEqual(doc.toBytes(), original);
});

test("Normalize bakes header fields once and is reversible, including the original name", async (t) => {
  const doc = await setup(t);
  doc.setTrackParams(1, 0, {
    ...doc.songData().patterns[1].tracks[0].params,
    transpose: -3,
    delay: 5,
  });
  const before = doc.pianoRoll(1, 0);
  const cmd = { kind: "normalize" };
  const p = doc.batchEdit(1, 0, cmd);
  assert.equal(p.header.delay, 5);
  assert.equal(p.header.transpose, -3);
  assert.equal(p.headerChanged, true);
  doc.batchEdit(1, 0, cmd, p.revision);
  assert.equal(doc.pianoRoll(1, 0).notes[0].startFileTick, 18);
  assert.equal(doc.pianoRoll(1, 0).notes[0].key, 57);
  assert.equal(doc.songData().patterns[1].tracks[0].params.delay, 0);
  doc.undoTrack();
  assert.deepEqual(doc.pianoRoll(1, 0), before);
});

test("Processing uses true 384 PPQ boundaries and reports an unmatched off after filtering on a rewritten channel", async (t) => {
  const doc = await setup(t);
  const p = doc.batchEdit(
    1,
    0,
    data({
      enChannel: true,
      channel: 6,
      enKeyRange: true,
      keyLowest: 61,
      keyHighest: 90,
      enRange: true,
      rangeStart: 13,
      rangeEnd: 49,
    }),
  );
  assert.equal(p.unpairedAfter, 1);
  assert.equal(p.removedNotes, 1);
  assert.equal(p.unpairedBefore, 0);
  assert.equal(p.notes, 1);
});

const {
  processTarget,
  initialData,
  loadHeader,
  describeChange,
} = require("../lib/notator/processing.ts");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  ProcessDataDialog,
} = require("../components/dialogs/ProcessDataDialog.tsx");

test("Located processing pins track 17 across a delayed, continued chain and preserves half ticks", async (t) => {
  const doc = await setup(t);
  const song = doc.songData();
  const physical = song.patterns[1].tracks[0];
  const row = { tickPosition: 768, chains: [{ pattern: 0, offsetTicks: 72 }] };
  const track = {
    ...physical,
    trackIndex: 16,
    params: { ...physical.params, delay: 5 },
  };
  Object.assign(song, {
    tracks32Mode: true,
    activePatternIndex: 0,
    tracks: [track],
    arrangement: [row],
  });
  const pinned = processTarget(song, track, 0, 768.5, 816, "data");
  assert.deepEqual(pinned, {
    pattern: 1,
    track: 0,
    left: 140,
    right: 235,
    initialTab: "data",
    ppq: 384,
    fromLocators: true,
  });
  assert.equal(
    processTarget(song, { ...track, recovered: true }, 0, 0, 100, "attrs"),
    null,
  );
  const cmd = data({
    ...initialData(pinned),
    enRange: true,
    enTranspose: true,
    transpose: 1,
  });
  song.activePatternIndex = 1;
  const p = doc.batchEdit(pinned.pattern, pinned.track, cmd);
  assert.equal(p.notes, 1);
  assert.equal(p.examples[0].before[0], 141);
  assert.deepEqual(describeChange(p.examples[0]), {
    label: "F3 · 141",
    result: "F#3",
  });
  assert.equal(loadHeader(pinned, p).enQuantize, false);
});

test("Processing a linked track reviews and edits only the source, preserving its alias on undo", async (t) => {
  const doc = await setup(t);
  doc.createTrack(1, 1);
  doc.setTrackParams(1, 1, {
    ...doc.songData().patterns[1].tracks[1].params,
    ghostOf: 32,
  });
  const cmd = data({ enTranspose: true, transpose: 3 });
  const p = doc.batchEdit(1, 1, cmd);
  assert.equal(p.sourceSlot, 32);
  assert.throws(() => doc.batchEdit(1, 0, cmd, p.revision), /changed/);
  doc.batchEdit(1, 1, cmd, p.revision);
  assert.equal(doc.pianoRoll(1, 0).notes[0].key, 63);
  assert.equal(doc.undoTrack(), 32);
  assert.equal(doc.pianoRoll(1, 1).notes[0].key, 60);
  assert.equal(doc.songData().patterns[1].tracks[1].params.ghostOf, 32);
});

test("All Process Track tabs render against the same document without mutating it", async (t) => {
  const doc = await setup(t);
  const before = doc.toBytes();
  const target = {
    pattern: 1,
    track: 0,
    left: 0,
    right: 3072,
    ppq: 384,
    fromLocators: true,
  };
  const render = (initialTab, quickGrid) =>
    renderToStaticMarkup(
      createElement(ProcessDataDialog, {
        doc,
        target: { ...target, initialTab, quickGrid },
        onClose() {},
        onApply() {},
      }),
    );
  const controls = render("data");
  assert.match(controls, /Song templates/);
  assert.match(controls, /User 16/);
  assert.match(controls, /Start tick/);
  assert.match(render("data", 4), /First changes/);
  const attributes = render("attrs");
  for (const label of [
    "Pitch filter",
    "Length filter",
    "Position filter",
    "Notehead",
    "Velocity mark",
    "Miniature",
    "Courtesy accidental",
    "Shaded",
  ])
    assert.ok(attributes.includes(label), label);
  assert.equal((attributes.match(/Keep existing/g) || []).length, 10);
  assert.match(render("normalize"), /Quantize and groove stay as recorded/);
  assert.deepEqual(doc.toBytes(), before);
});
