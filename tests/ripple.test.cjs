const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { digest } = require("../tools/oracle/single321.cjs");
const { cases, source, actual } = require("../tools/oracle/ripple321.cjs");
const expected = require("./fixtures/ripple321.json");
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");
const {
  eventGlobalOffset,
  eventSourceTick,
  eventChain,
} = require("../lib/notator/event-playback.ts");
const {
  filterEvents,
  LAST_TICK,
  FIRST_TICK,
} = require("../lib/notator/event-list.ts");
const { watchTrackEdit } = require("../lib/playback/track-edit.ts");

test("296 Insert Mode, Pickup Clock, loop and comment saves match 3.21", async () => {
  assert.equal(Object.keys(cases).length, 296);
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  for (const [name, p] of Object.entries(cases))
    assert.equal(digest(await actual(p)), expected[name], name);
});

async function fixture(t, p) {
  const d = await openSonDocument(await source(p));
  t.after(() => d.close());
  return d;
}

test("Insert mode moves a stored suffix through a ghost, tracks its reordered cursor and restores the loop header", async (t) => {
  const d = await fixture(t, { hi: true, loop: true, overlap: true });
  d.createTrack(1, 1);
  d.setTrackParams(1, 1, {
    ...d.songData().tracks.find((t) => t.trackIndex === 1).params,
    ghostOf: 32,
    delay: 15,
  });
  const snap = () => d.eventSnapshot(1, 1);
  const s = snap();
  assert.equal(s.sourceSlot, 32);
  assert.equal(s.loopFileTicks, 1536);
  const edit = (s, value) =>
    d.applyEventEdit(1, 1, s, { kind: "ripple", index: 1, value });
  const bytes = Buffer.from(d.toBytes());
  for (const boundary of [LAST_TICK, LAST_TICK + 1, FIRST_TICK - 1]) {
    assert.throws(() => edit(s, boundary), /outside/);
    assert.deepEqual(Buffer.from(d.toBytes()), bytes);
  }
  const change = watchTrackEdit(d, 1, 1);
  const at = edit(s, -3);
  assert.equal(at, 0);
  assert.equal(change(), "music");
  const after = snap();
  assert.deepEqual(after.events, d.eventSnapshot(1, 0).events);
  assert.equal(after.events[0].data1, 62);
  assert.equal(after.events[0].fileTick, -3);
  assert.equal(after.loopFileTicks, 754);
  assert.equal(after.events.find((e) => e.loopMarker).fileTick, 754);
  assert.equal(after.events[after.events[1].partner].fileTick, 378);
  assert.throws(() => edit(s, 1), /changed/);
  const reload = await openSonDocument(d.toBytes());
  t.after(() => reload.close());
  assert.equal(reload.eventSnapshot(1, 1).loopFileTicks, 754);
  d.applyEventEdit(1, 1, after, { kind: "undo" });
  assert.deepEqual(snap().events, s.events);
  assert.equal(snap().loopFileTicks, s.loopFileTicks);
});

test("an event comment survives notation edits, preserves Atari characters and never changes a note's playback", async (t) => {
  const d = await fixture(t, { attr: true });
  const snap = () => d.eventSnapshot(1, 0),
    index = 2;
  const s = snap(),
    before = d.noteAttributes(1, 0, index);
  const written = "áÉté 12345 café";
  const comment = (text) =>
    d.applyEventEdit(1, 0, snap(), { kind: "comment", index, text });
  const change = watchTrackEdit(d, 1, 0);
  comment(written);
  assert.deepEqual(change(), { notes: 32 });
  assert.deepEqual(d.noteAttributes(1, 0, index), before);
  const after = snap();
  assert.equal(after.events[index].comment, written);
  assert.equal(after.events[index].text, s.events[index].text);
  assert.equal(
    filterEvents(after.events, "Notes", "café", -1, 1, [])[0].index,
    index,
  );
  assert.deepEqual(after.preview, s.preview);
  const bytes = Buffer.from(d.toBytes());
  for (const text of ["☁", "a\nb", "x".repeat(81), "á".repeat(41)]) {
    assert.throws(() => comment(text), /Atari/);
    assert.deepEqual(Buffer.from(d.toBytes()), bytes);
  }
  d.setNoteAttributes(1, 0, index, { ...before, xOffset: -3 });
  assert.equal(snap().events[index].comment, written);
  comment("");
  assert.equal(snap().events[index].comment, undefined);
  assert.equal(snap().events[index].extRecords, 1);
  assert.equal(d.noteAttributes(1, 0, index).xOffset, -3);
  d.applyEventEdit(1, 0, snap(), { kind: "undo" });
  assert.equal(snap().events[index].comment, written);
  comment("a".repeat(80));
  assert.equal(snap().events[index].comment.length, 80);
});

test("a malformed comment extension, pseudo event or loop flag cannot be overwritten as text", async (t) => {
  const d = await fixture(t, { status: 12, loop: true, symbol: true });
  const s = d.eventSnapshot(1, 0);
  for (const e of s.events.filter((e) => e.status < 8))
    assert.throws(() =>
      d.applyEventEdit(1, 0, s, {
        kind: "comment",
        index: e.index,
        text: "bad",
      }),
    );
  const index = s.events.find((e) => e.status === 12).index;
  const baseline = d.nonNoteRevision(1, 0);
  d.applyEventEdit(1, 0, s, { kind: "comment", index, text: "abc" });
  assert.deepEqual(d.nonNoteRevision(1, 0), baseline);
  const bytes = Buffer.from(d.toBytes());
  const first = bytes.readUInt32BE(1024 + 4 * 32) + 44;
  const ext = first + index * 6 + 6;
  bytes[ext + 6 + 2] = 0x80;
  const re = await openSonDocument(bytes);
  t.after(() => re.close());
  const damaged = re.eventSnapshot(1, 0);
  assert.equal(damaged.events[index].comment, undefined);
  assert.throws(() =>
    re.applyEventEdit(1, 0, damaged, { kind: "comment", index, text: "" }),
  );
  assert.deepEqual(Buffer.from(re.toBytes()), bytes);
});

test("event display switches combine source types, hide paired releases and leave timing edits available", async (t) => {
  const d = await fixture(t, { mixed: true });
  const snapshot = d.eventSnapshot(1, 0);
  const { events } = snapshot;
  const typed = (...keys) => filterEvents(events, new Set(keys), "", -1, 1, []);
  assert.deepEqual(
    typed("Control", "Program").map((e) => e.status),
    [11, 12],
  );
  assert.equal(typed("Note off").length, 3);
  assert.equal(typed("Note on").length, 3);
  const ui = renderToStaticMarkup(
    createElement(EventListEditor, {
      snapshot,
      trackName: "List",
      signatures: [],
      cursor: 0,
      onClose() {},
      onApply() {},
      onReload() {},
    }),
  );
  assert.match(ui, /aria-keyshortcuts="Shift\+I"/);
  assert.match(ui, /Add comment on event 0/);
  assert.match(ui, /Display individual MIDI types/);
  assert.doesNotMatch(ui, /Add comment on event 6"/);
});

test("global display and Pickup Clock select the same delayed chain and loop, keeping exact odd file ticks", () => {
  const main = [{ start: 192, zero: 213, end: 2040, chain: 0 }];
  const t = {
    windows: main,
    opened: 300,
    scale: 2,
    loop: 383,
    edge: 385,
    arranged: true,
    choices: new Map([[1, [{ start: 250, zero: 401, end: 2020, chain: 1 }]]]),
  };
  for (const timeline of [t, eventChain(t, 1)])
    for (const now of [253, 595, 597, 598, 601, 800, 1345]) {
      const local = eventSourceTick(timeline, now / 2);
      assert.equal(eventGlobalOffset(timeline, now / 2) + local, now);
    }
  assert.equal(eventGlobalOffset(t, 3000), 213);
  assert.equal(eventSourceTick(t, 3000), null);
  assert.equal(eventGlobalOffset({ ...t, arranged: false }, 321), 0);
});
