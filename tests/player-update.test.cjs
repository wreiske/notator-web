const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join, delimiter } = require("node:path");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");

function checked(doc) {
  const patch = doc.playerSong();
  assert.deepEqual(patch, doc.songData());
  return patch;
}

test("shared player views include linked changes and stay independent from full song reads", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.createTrack(1, 0);
  doc.setTrackNotes(1, 0, [{ start: 12, end: 74, key: 62, velocity: 100 }]);
  doc.createTrack(1, 6);
  doc.createTrack(3, 9);
  doc.setTrackParams(3, 9, {
    ...doc.songData().patterns[3].tracks[0].params,
    ghostOf: 32,
    transpose: 5,
    delay: 27,
  });
  const original = checked(doc);
  const saved = structuredClone(original);
  const independent = doc.songData();
  independent.patterns[1].tracks[0].events[0].note = 10;
  const same = checked(doc);
  assert.equal(same.tracks[0], original.tracks[0]);
  assert.equal(same.patterns[3].tracks[0], original.patterns[3].tracks[0]);
  doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
    kind: "set",
    index: 0,
    field: "data1",
    value: 65,
  });
  const edited = checked(doc);
  assert.notEqual(edited.tracks[0], same.tracks[0]);
  assert.notEqual(edited.patterns[3].tracks[0], same.patterns[3].tracks[0]);
  assert.equal(edited.tracks[1], same.tracks[1]);
  assert.equal(edited.patterns[3].tracks[0].played[0].note, 70);
  doc.undoTrack();
  checked(doc);
  doc.deleteTrack(1, 0);
  const removed = checked(doc);
  assert.deepEqual(
    removed.tracks.map((t) => t.slot),
    [38],
  );
  doc.createTrack(1, 0);
  checked(doc);
  doc.setHiRes1536(true);
  const high = checked(doc);
  assert.notEqual(high.tracks[1], removed.tracks[0]);
  doc.setTempo(141);
  checked(doc);
  doc.setHiRes1536(false);
  checked(doc);
  assert.deepEqual(original, saved);
});

test("a full read and player update agree before and after a note edit, Undo and a tempo change", async (t) => {
  const paths = [
    join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"),
  ];
  if (process.env.SON_PLAYER_PAIRS)
    for (const dir of process.env.SON_PLAYER_PAIRS.split(delimiter))
      for (const f of readdirSync(dir).sort())
        if (f.endsWith(".in.SON")) paths.push(join(dir, f));
  let files = 0,
    edits = 0,
    unchanged = 0;
  for (const path of paths) {
    const doc = await openSonDocument(readFileSync(path));
    try {
      const before = checked(doc);
      const same = checked(doc);
      files++;
      for (const p of before.patterns)
        for (const [i, tr] of p.tracks.entries()) {
          assert.equal(same.patterns[p.index].tracks[i], tr);
          unchanged++;
        }
      const chosen = before.patterns
        .flatMap((p) => p.tracks)
        .find(
          (t) =>
            !t.recovered &&
            !t.params.ghostOf &&
            t.events.some((e) => e.type === "note_on"),
        );
      if (chosen) {
        const p = (chosen.slot >> 4) - 1,
          k = chosen.slot & 15;
        const rows = doc.eventSnapshot(p, k);
        const attack = rows.events.find(
          (e) => e.status === 9 && e.data2 > 0 && e.extRecords === 0,
        );
        if (attack) {
          doc.applyEventEdit(p, k, rows, {
            kind: "set",
            index: attack.index,
            field: "data2",
            value: attack.data2 === 100 ? 99 : 100,
          });
          checked(doc);
          doc.undoTrack();
          checked(doc);
          edits++;
        }
      }
      doc.setTempo(128);
      checked(doc);
    } finally {
      doc.close();
    }
  }
  assert.ok(edits);
  t.diagnostic(JSON.stringify({ files, edits, unchanged }));
});
