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
  rollNotes,
  rollCenterPitch,
  rollEdits,
  appendTake,
  copyNotes,
  toEditedNotes,
  moveNote,
  sourceTick,
  sourceToEntry,
  loopInstances,
  loopHitCount,
} = require("../lib/notator/piano-roll.ts");

test("an auto-centered grid frames every pitch or favors the busiest register in landscape", () => {
  const drums = [36, 36, 36, 38, 42, 42, 49].map(note => ({note}));
  assert.equal(rollCenterPitch(drums, 14), 42.5);
  assert.equal(rollCenterPitch(drums, 13.8), 42);
  assert.equal(rollCenterPitch(drums, 7), 39);
  assert.equal(rollCenterPitch(drums, 0), 36);
  assert.equal(rollCenterPitch([{note: 127}], 15), 127);
  assert.equal(rollCenterPitch([], 24), 66);
});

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
  assert.equal(target.offset, 192.5);
  const note = { id: 1, note: 36, velocity: 100, startTick: 0, endTick: 45 };
  const instances = loopInstances([note], 192, target.length, target.offset);
  assert.deepEqual(
    instances.map((n) => [n.startTick, n.endTick]),
    [
      [0, 44.5],
      [191.5, 236.5],
      [383.5, 428.5],
      [575.5, 612],
    ],
  );
  // The first note is already sounding when this row begins.
  assert.equal(loopHitCount([note], 192, target.length, target.offset), 3);
  assert.equal(pianoRollTarget(song, { ...view, slot: 66 }, 0), null);
});

test("full resolution source editing, preview, cut, paste and cloud-safe stale guard", async (t) => {
  const base = await newSonDocument();
  base.createTrack(1, 5);
  const bytes = base.toBytes().slice();
  base.close();
  bytes[0x32f] |= 1;
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  const params = doc
    .songData()
    .patterns[1].tracks.find((t) => t.trackIndex === 5).params;
  doc.setTrackParams(1, 5, { ...params, channel: 0, delay: 9 });
  const r0 = doc.pianoRoll(1, 5);
  assert.equal(r0.fileTickScale, 2);
  const attack = {
    key: 36,
    velocity: 100,
    channel: 2,
    releaseVelocity: 48,
    viaNoteOn: false,
  };
  doc.applyPianoRoll(1, 5, r0, [
    { ...attack, startFileTick: 1, endFileTick: 31 },
    {
      ...attack,
      startFileTick: 3,
      endFileTick: 33,
      channel: 9,
      releaseVelocity: 0,
      viaNoteOn: true,
    },
    {
      ...attack,
      startFileTick: 37,
      key: 51,
      releaseVelocity: 0,
      viaNoteOn: true,
    },
  ]);
  doc.setTrackLoop(1, 5, 1);
  const roll = doc.pianoRoll(1, 5);
  const notes = rollNotes(roll, roll.loopFileTicks / 2);
  assert.deepEqual(
    notes.map((n) => [n.startTick, n.endTick, n.channel, n.openEnd]),
    [
      [0.5, 15.5, 2, false],
      [1.5, 16.5, 9, false],
      [18.5, 192, 2, true],
    ],
  );
  const original = doc.toBytes().slice();
  assert.deepEqual(doc.applyPianoRoll(1, 5, roll, rollEdits(notes, roll)), {
    kept: 3,
    deleted: 0,
    inserted: 0,
    changed: 0,
  });
  assert.deepEqual(doc.toBytes(), original);
  const target = targetFor(doc.songData(), 1, 5);
  assert.equal(target.offset, -4.5);
  const shown = loopInstances(
    notes,
    target.track.loopTicks,
    target.length,
    target.offset,
  ).filter((n) => n.startTick < 192);
  const played = doc.patternTracks(1).find((t) => t.slot === roll.sourceSlot);
  assert.deepEqual(
    shown.map((n) => n.startTick),
    [5, 6, 23],
  );
  assert.deepEqual(
    played.events
      .filter((e) => e.type === "note_on" && e.tick < 192)
      .map((e) => e.tick),
    shown.map((n) => n.startTick),
  );
  const pasted = copyNotes(notes.slice(0, 2), 43.5, 192, 4);
  assert.deepEqual(
    pasted.map((n) => [n.id, n.copyFrom, n.startTick]),
    [
      [4, 0, 43.5],
      [5, 1, 44.5],
    ],
  );
  const edit = rollEdits(
    [{ ...notes[1], velocity: 71 }, notes[2], ...pasted],
    roll,
  );
  const preview = await openSonDocument(original);
  t.after(() => preview.close());
  assert.deepEqual(preview.applyPianoRoll(1, 5, roll, edit), {
    kept: 1,
    deleted: 1,
    inserted: 2,
    changed: 1,
  });
  doc.applyPianoRoll(1, 5, roll, edit);
  assert.deepEqual(preview.toBytes(), doc.toBytes());
  const latest = doc.toBytes().slice();
  const r2 = doc.pianoRoll(1, 5);
  assert.deepEqual(
    r2.notes.map((n) => [
      n.startFileTick,
      n.endFileTick,
      n.channel,
      n.releaseVelocity,
      n.viaNoteOn,
    ]),
    [
      [3, 33, 9, 0, true],
      [37, undefined, 2, 0, true],
      [87, 117, 2, 48, false],
      [89, 119, 9, 0, true],
    ],
  );
  assert.throws(() => doc.applyPianoRoll(1, 5, roll, []), /changed after/);
  assert.throws(
    () => doc.applyPianoRoll(1, 5, r2, [...r2.notes, r2.notes[0]]),
    /Duplicate/,
  );
  assert.deepEqual(doc.toBytes(), latest);
  assert.equal(doc.undoTrack(), roll.sourceSlot);
  assert.deepEqual(doc.pianoRoll(1, 5), roll);
  const take = appendTake(roll, [
    { start: 88.5, end: 93, key: 60, channel: 5, velocity: 90 },
  ]);
  assert.deepEqual(doc.applyPianoRoll(1, 5, roll, take), {
    kept: 3,
    changed: 0,
    inserted: 1,
    deleted: 0,
  });
  assert.equal(doc.pianoRoll(1, 5).notes[3].startFileTick, 177);
});

test("event operations are individually undoable, including the first controller", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  assert.throws(() => doc.insertEvent(4, 2, 9, 0, 1, 2, 0));
  assert.deepEqual(doc.eventList(4, 2), []);
  const index = doc.insertEvent(4, 2, 11, 0, 1, 2, 0);
  const first = doc.eventList(4, 2);
  doc.undoTrack();
  assert.deepEqual(doc.eventList(4, 2), []);
  doc.undoTrack();
  doc.updateEvent(4, 2, index, { data2: 100 });
  assert.equal(doc.eventList(4, 2)[0].data2, 100);
  doc.undoTrack();
  assert.deepEqual(doc.eventList(4, 2), first);
  assert.ok(doc.deleteEvent(4, 2, index));
  doc.undoTrack();
  assert.deepEqual(doc.eventList(4, 2), first);
});

test("an empty destination accepts a single undoable multichannel take", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const before = doc.toBytes().slice();
  const empty = doc.pianoRoll(5, 4);
  doc.applyPianoRoll(5, 4, empty, []);
  assert.deepEqual(doc.toBytes(), before);
  const take = appendTake(empty, [
    {
      start: 12,
      end: 19,
      key: 60,
      velocity: 78,
      channel: 4,
      releaseVelocity: 18,
    },
    { start: 13, end: 17, key: 60, velocity: 91, channel: 8 },
  ]);
  assert.throws(() =>
    doc.applyPianoRoll(5, 4, empty, [...take, { ...take[1], endFileTick: 0 }]),
  );
  assert.deepEqual(doc.toBytes(), before);
  doc.applyPianoRoll(5, 4, empty, take);
  assert.deepEqual(
    doc
      .pianoRoll(5, 4)
      .notes.map((n) => [n.channel, n.endFileTick, n.releaseVelocity]),
    [
      [4, 19, 18],
      [8, 17, 0],
    ],
  );
  doc.undoTrack();
  assert.deepEqual(doc.eventList(5, 4), []);
  doc.undoTrack();
  assert.equal(doc.pianoRoll(5, 4).notes.length, 2);
});

test("editor keeps adjacent unisons distinct even when new releases land on existing attacks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const note = (start, end) => ({ start, end, key: 65, velocity: 80 });
  const notes = (n) =>
    Array.from({ length: n }, (_, i) =>
      note((i * 768) / n, ((i + 1) * 768) / n),
    );
  const read = (d, track) =>
    d.pianoRoll(1, track).notes.map((n) => [n.startFileTick, n.endFileTick]);
  const pairs = (n) => notes(n).map((a) => [a.start, a.end]);
  doc.setTrackNotes(1, 0, notes(4));
  doc.setTrackNotes(1, 0, notes(8));
  assert.deepEqual(read(doc, 0), pairs(8));
  const first = doc.toBytes();
  doc.setTrackNotes(1, 0, notes(8));
  assert.deepEqual(doc.toBytes(), first);
  doc.setTrackNotes(1, 0, notes(32));
  assert.deepEqual(read(doc, 0), pairs(32));
  doc.createTrack(1, 1);
  for (const n of notes(4).reverse())
    assert.equal(doc.insertScoreNote(1, 1, n, 0), true);
  assert.deepEqual(read(doc, 1), pairs(4));
  doc.createTrack(1, 2);
  const roll = doc.pianoRoll(1, 2);
  const keys = notes(8)
    .reverse()
    .map(({ start, end }, i) => ({
      key: 65,
      velocity: 80,
      startFileTick: start,
      endFileTick: end,
      channel: 3,
      viaNoteOn: !!(i & 1),
      releaseVelocity: i & 1 ? 0 : 35,
    }));
  doc.applyPianoRoll(1, 2, roll, keys);
  assert.deepEqual(read(doc, 2), pairs(8));
  const saved = doc.pianoRoll(1, 2);
  assert.deepEqual(
    saved.notes.map((n) => n.releaseVelocity),
    [0, 35, 0, 35, 0, 35, 0, 35],
  );
  const shifted = saved.notes.map((n, i) => ({
    ...n,
    key: i === 0 ? 64 : n.key,
  }));
  doc.applyPianoRoll(1, 2, saved, shifted);
  const change = doc.pianoRoll(1, 2);
  doc.applyPianoRoll(
    1,
    2,
    change,
    change.notes.map((n) => ({ ...n, key: 65 })),
  );
  assert.deepEqual(read(doc, 2), pairs(8));
  const restored = await openSonDocument(doc.toBytes());
  t.after(() => restored.close());
  assert.deepEqual(read(restored, 0), pairs(32));
  assert.deepEqual(read(restored, 1), pairs(4));
  assert.deepEqual(read(restored, 2), pairs(8));
  assert.equal(doc.undoTrack(), saved.sourceSlot);
  assert.deepEqual(doc.pianoRoll(1, 2), change);
});

test("transposing ALEXA'S keeps the order of every event through a roll save and reopen", async (t) => {
  const original = readFileSync(join(__dirname, "../public/demos/ALEXA'S.SON"));
  const d = await openSonDocument(original);
  t.after(() => d.close());
  const before = d.eventList(2, 0);
  const roll = d.pianoRoll(2, 0);
  assert.equal(roll.notes.length, 64);
  d.applyPianoRoll(
    2,
    0,
    roll,
    roll.notes.map((n) => ({ ...n, key: n.key + 1 })),
  );
  const check = await openSonDocument(d.toBytes());
  t.after(() => check.close());
  assert.deepEqual(
    check.eventList(2, 0),
    before.map((e) =>
      e.status === 9 || e.status === 8 ? { ...e, data1: e.data1 + 1 } : e,
    ),
  );
  assert.equal(d.undoTrack(), roll.sourceSlot);
  assert.deepEqual(d.eventList(2, 0), before);
});

test("changing a pitch across a boundary moves just the conflicting release", async (t) => {
  for (const mode of ["view", "roll", "channel"]) {
    const d = await newSonDocument();
    t.after(() => d.close());
    const two = [
      { start: 0, end: 48, key: 72, velocity: 85 },
      { start: 48, end: 96, key: 60, velocity: 91 },
    ];
    d.setTrackNotes(1, 0, two);
    const list = () => d.eventList(1, 0).map((e) => [e.data1, e.data2]);
    // Higher pitches originally sort behind a lower attack at tick 48.
    assert.deepEqual(list(), [
      [72, 85],
      [60, 91],
      [72, 0],
      [60, 0],
    ]);
    if (mode === "view") {
      d.setTrackNotes(
        1,
        0,
        two.map((n) => ({ ...n, key: 60 })),
      );
    } else {
      const roll = d.pianoRoll(1, 0);
      d.applyPianoRoll(
        1,
        0,
        roll,
        roll.notes.map((n, i) => ({
          ...n,
          key: 60,
          channel: mode === "channel" ? i : 0,
        })),
      );
    }
    assert.deepEqual(
      list(),
      mode === "channel"
        ? [
            [60, 85],
            [60, 91],
            [60, 0],
            [60, 0],
          ]
        : [
            [60, 85],
            [60, 0],
            [60, 91],
            [60, 0],
          ],
    );
    assert.deepEqual(
      d.pianoRoll(1, 0).notes.map((n) => [n.startFileTick, n.endFileTick]),
      [
        [0, 48],
        [48, 96],
      ],
    );
  }
});
