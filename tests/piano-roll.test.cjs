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
  openSonDocument,
  newSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  pianoRollTarget,
  resolveNotes,
  toEditedNotes,
  moveNote,
  sourceTick,
  sourceToEntry,
  loopInstances,
  loopHitCount,
} = require("../lib/notator/piano-roll.ts");

function targetFor(song, pattern, index, row = -1) {
  const { tracks, totalTicks } = song.patterns[pattern];
  const track = tracks.find((t) => t.trackIndex === index);
  const target = pianoRollTarget(
    { ...song, activePatternIndex: pattern, tracks, totalTicks },
    track,
    row,
  );
  assert.ok(target);
  return target;
}

// Compare all attacks to the engine, regardless of the editor's drawing order.
function checkPlayback(doc, target, expected) {
  const { track, length, offset, rowIndex, pattern } = target;
  const notes = resolveNotes(track.events, track.loopTicks || length);
  const hits = loopInstances(notes, track.loopTicks, length, offset);
  const parts =
    rowIndex < 0 ? doc.patternTracks(pattern) : doc.rowTracks(rowIndex);
  const part = parts.find((p) => p.slot === track.slot);
  const ordered = (a, b) => a[0] - b[0] || a[1] - b[1];
  assert.equal(loopHitCount(notes, track.loopTicks, length, offset), expected);
  assert.equal(hits.length, expected);
  assert.deepEqual(
    hits.map((n) => [n.startTick, n.note]).sort(ordered),
    part.events
      .filter((e) => e.type === "note_on")
      .map((e) => [e.tick, e.note])
      .sort(ordered),
  );
  return notes;
}

test("a four-hit kick shows twelve bars and editing a repeat saves just one source change", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const kick = [0, 192, 384, 576].map((start) => ({
    start,
    end: start + 45,
    key: 36,
    velocity: 100,
  }));
  doc.setTrackNotes(4, 9, kick);
  doc.setTrackLoop(4, 9, 4);
  // A different track sets the pattern length and moves T10 to compact index 1.
  doc.setTrackNotes(4, 1, [{ start: 9178, end: 9210, key: 50, velocity: 90 }]);
  const target = targetFor(doc.songData(), 4, 9);
  assert.equal(target.length, 9216);
  const notes = checkPlayback(doc, target, 48);
  assert.deepEqual(toEditedNotes(notes), kick);
  const loop = target.track.loopTicks;
  const bar = 10 * loop;
  const visible = loopInstances(
    notes,
    loop,
    target.length,
    0,
    bar + 3,
    bar + 384,
  );
  assert.deepEqual(
    visible.map((n) => n.startTick).sort((a, b) => a - b),
    [bar, bar + 192],
  );
  const hit = visible.find((n) => n.startTick === bar + 192);
  assert.equal(hit.id, notes[1].id);
  const edited = notes.map((n) =>
    n.id === hit.id ? moveNote(n, hit.startTick + 24, loop) : n,
  );
  assert.deepEqual(toEditedNotes(edited)[1], {
    start: 216,
    end: 261,
    key: 36,
    velocity: 100,
  });
  assert.deepEqual(
    doc.setTrackNotes(
      target.filePattern,
      target.fileTrack,
      toEditedNotes(edited),
    ),
    { kept: 3, changed: 1, inserted: 0, deleted: 0 },
  );

  const saved = await openSonDocument(doc.toBytes().slice());
  t.after(() => saved.close());
  const reopened = targetFor(saved.songData(), 4, 9);
  assert.equal(reopened.track.loopTicks, loop);
  assert.deepEqual(
    toEditedNotes(checkPlayback(saved, reopened, 48)),
    toEditedNotes(edited),
  );
});

test("ALEXA'S matches Rust in both a short pattern and an extended arrangement row", async (t) => {
  const bytes = readFileSync(join(__dirname, "../public/demos/ALEXA'S.SON"));
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  const song = doc.songData();
  const drums = targetFor(song, 1, 0, 1);
  const notes = checkPlayback(doc, drums, 140);
  assert.equal(notes.length, 70);
  assert.equal(checkPlayback(doc, targetFor(song, 2, 0), 80).length, 64);
  assert.equal(checkPlayback(doc, targetFor(song, 2, 0, 3), 128).length, 64);
  doc.setTrackNotes(drums.filePattern, drums.fileTrack, toEditedNotes(notes));

  // This crash is stored beyond the loop flag. It must survive a save.
  const crash = targetFor(song, 7, 14);
  const hidden = checkPlayback(doc, crash, 0);
  assert.equal(hidden.length, 1);
  assert.ok(hidden[0].startTick >= crash.track.loopTicks);
  doc.setTrackNotes(crash.filePattern, crash.fileTrack, toEditedNotes(hidden));
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
});

test("nested releases pair LIFO and clipping a loop never shortens the original", () => {
  const on = (tick, velocity) => ({
    type: "note_on",
    tick,
    note: 36,
    velocity,
  });
  const notes = resolveNotes(
    [
      on(20, 110),
      on(50, 70),
      on(72, 0),
      { type: "note_off", tick: 130, note: 36 },
      on(144, 80),
    ],
    96,
  );
  assert.deepEqual(
    loopInstances(notes, 96, 192)
      .map((n) => n.endTick)
      .sort((a, b) => a - b),
    [72, 96, 168, 192],
  );
  assert.deepEqual(toEditedNotes(notes), [
    { key: 36, velocity: 110, start: 20, end: 130 },
    { key: 36, velocity: 70, start: 50, end: 72 },
    { key: 36, velocity: 80, start: 144, end: 145 },
  ]);
  assert.equal(sourceTick(-12, 96), 84);
  assert.equal(sourceTick(-12, 0), 0);
});

test("seeking in Source follows the current pass and respects partial repeats", () => {
  const target = { length: 612, offset: 193, track: { loopTicks: 192 } };
  assert.equal(sourceToEntry(0, 0, target), 191);
  assert.equal(sourceToEntry(0, 400, target), 383);
  assert.equal(sourceToEntry(40, 600, target), 423);
  assert.equal(sourceToEntry(192, 0, target), null);
  assert.equal(sourceToEntry(4, 0, { ...target, offset: -12 }), 16);
  assert.equal(sourceToEntry(50, 0, { ...target, length: 32 }), null);
});

test("continued rows apply file resolution, upper-bank mute and partial cycles", () => {
  const upper = { trackIndex: 1, slot: 65, params: { delay: 9 } };
  const song = {
    activePatternIndex: 2,
    tracks32Mode: true,
    fileTickScale: 2,
    patterns: [{ index: 3, tracks: [upper] }],
    arrangement: [
      {
        tickPosition: 960,
        lengthTicks: 612,
        chains: [
          {
            pattern: 2,
            offsetTicks: 197,
            muteMask: 0,
            muteMaskHi: 2,
            upperActive: true,
          },
        ],
      },
    ],
  };
  const view = { ...upper, trackIndex: 17 };
  const target = pianoRollTarget(song, view, 0);
  assert.deepEqual(
    [target.filePattern, target.fileTrack, target.rowMuted],
    [3, 1, true],
  );
  assert.equal(target.base, 960);
  assert.equal(target.offset, 193);
  const note = { id: 1, note: 36, velocity: 100, startTick: 0, endTick: 45 };
  const instances = loopInstances([note], 192, target.length, target.offset);
  assert.deepEqual(
    instances.map((n) => [n.startTick, n.endTick]),
    [
      [0, 44],
      [191, 236],
      [383, 428],
      [575, 612],
    ],
  );
  // The first note is already sounding when this row begins.
  assert.equal(loopHitCount([note], 192, target.length, target.offset), 3);
  assert.equal(pianoRollTarget(song, { ...view, slot: 66 }, 0), null);
});
