const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  cases,
  source,
  applyInputs,
  track,
} = require("../tools/oracle/input321.cjs");
const {
  MidiEntry,
  entryLabels,
  midiEditable,
} = require("../lib/notator/midi-entry.ts");
const expected = require("./fixtures/input321.json");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");

test("All original 3.21 MIDI In runs reproduce the saved track, including extensions and releases", async () => {
  assert.equal(Object.keys(expected).length, 33);
  let count = 0;
  for (const [name, plan] of Object.entries(cases)) {
    const song = await openSonDocument(await source(plan));
    try {
      const next = await applyInputs(
        song,
        plan,
        plan.messages.map((bytes, i) => ({ time: 938 * i, bytes })),
      );
      count += next.events.length;
      assert.equal(
        createHash("sha256")
          .update(track(Buffer.from(song.toBytes())))
          .digest("hex"),
        expected[name],
        name,
      );
    } finally {
      song.close();
    }
  }
  assert.equal(count, 169);
});
test("MIDI In latches on a matching message, preserves note attributes and releases, and takes a single Undo", async (t) => {
  const d = await openSonDocument(await source(cases["note-both"]));
  t.after(() => d.close());
  const style = { kind: "attrs", params: { attr8Glyph: 8, attr4Offset: 4 } };
  d.batchEdit(1, 0, style, d.batchEdit(1, 0, style).revision);
  const snapshot = d.eventSnapshot(1, 0);
  const original = d.pianoRoll(1, 0);
  const marks = d.noteAttributes(1, 0, 0);
  const cursor = new MidiEntry(snapshot.events[0], "both");
  for (const bytes of [
    [0x91, 49],
    [0x81, 49, 61],
    [0x91, 44, 0],
    [0xb0, 7, 119],
    [0x91, 128, 1],
    [0x91, 40, 0.5],
    [0xf8],
  ])
    assert.equal(cursor.take(bytes), null);
  const cmd = cursor.take(new Uint8Array([0x98, 71, 112]));
  assert.deepEqual(cmd, {
    kind: "midiInput",
    index: 0,
    column: "both",
    bytes: [0x98, 71, 112],
  });
  assert.equal(cursor.take([0x99, 78, 113]), null);
  assert.equal(d.applyEventEdit(1, 0, snapshot, cmd), 0);
  const updated = d.pianoRoll(1, 0);
  assert.deepEqual(updated.notes[0], {
    ...original.notes[0],
    key: 71,
    velocity: 112,
  });
  assert.deepEqual(d.noteAttributes(1, 0, 0), marks);
  assert.throws(() => d.applyEventEdit(1, 0, snapshot, cmd), /changed/);
  d.undoTrack();
  assert.deepEqual(d.pianoRoll(1, 0), original);
  assert.deepEqual(d.noteAttributes(1, 0, 0), marks);
});
test("Malformed and mismatched event messages are harmless even when sent directly to Rust", async (t) => {
  const d = await openSonDocument(await source(cases["note-data1"]));
  t.after(() => d.close());
  const snapshot = d.eventSnapshot(1, 0),
    old = d.toBytes();
  assert.equal(midiEditable(snapshot.events[1]), false);
  for (const bytes of [
    [],
    [0x90, 40],
    [0x90, 40, 0],
    [0x90, 40, 83, 2],
    [0x90, 40, 128],
    [0xb0, 66, 91],
    [0x80, 40, 88],
    [0xf0, 1, 2],
  ]) {
    assert.throws(() =>
      d.applyEventEdit(1, 0, snapshot, {
        kind: "midiInput",
        index: 0,
        column: "data1",
        bytes,
      }),
    );
  }
  assert.throws(() =>
    d.applyEventEdit(1, 0, snapshot, {
      kind: "midiInput",
      index: 1,
      column: "both",
      bytes: [0x80, 50, 40],
    }),
  );
  assert.deepEqual(d.toBytes(), old);
  const ui = renderToStaticMarkup(
    createElement(EventListEditor, {
      trackName: "Test",
      snapshot,
      signatures: [],
      cursor: 0,
      onApply() {},
      onReload() {},
      onClose() {},
      midiIn: { connected: true, connect() {} },
    }),
  );
  assert.match(ui, /MIDI In/);
  assert.match(ui, /data-midi-entry="data1"/);
  assert.match(ui, /data-midi-entry="data2"/);
  assert.deepEqual(entryLabels(snapshot.events[0]), [
    "Pitch and velocity",
    "Pitch",
    "Velocity",
  ]);
});
