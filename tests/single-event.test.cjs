const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const {
  cases,
  source,
  gesture,
  actual,
  digest,
} = require("../tools/oracle/single321.cjs");
const expected = require("./fixtures/single321.json");
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");
const {
  afterTimingEdit,
  canTimeEvent,
} = require("../lib/notator/event-list.ts");

test("196 single-event timing, insertion and deletion saves match Notator SL", async () => {
  assert.equal(Object.keys(cases).length, 196);
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  for (const [name, p] of Object.entries(cases))
    assert.equal(digest(await actual(p)), expected[name], name);
});

test("FORMAT, including sixth notes and individual file ticks, initializes both event views", async (t) => {
  for (const [hi, format, division] of [
    [false, 1, 6],
    [true, 0, 4],
    [true, 4, 16],
    [true, 10, 0],
  ]) {
    const d = await openSonDocument(await source({ hi, format }));
    t.after(() => d.close());
    const snapshot = d.eventSnapshot(1, 0);
    assert.equal(snapshot.formatDivision, division);
    const ui = renderToStaticMarkup(
      createElement(EventListEditor, {
        snapshot,
        initialMatrix: true,
        trackName: "Events",
        signatures: [],
        cursor: 0,
        onClose() {},
        onApply() {},
        onReload() {},
      }),
    );
    assert.match(ui, /aria-keyshortcuts="Q"/);
    assert.match(ui, /aria-keyshortcuts="Shift\+Q"/);
    assert.match(
      ui,
      new RegExp('<option value="' + division + '" selected="">'),
    );
  }
});

test("Q tracks reordered events, advances in the filtered view and preserves Undo on no-op and errors", async (t) => {
  const p = cases.lowoverNext;
  const d = await openSonDocument(await source(p));
  t.after(() => d.close());
  const snapshot = () => d.eventSnapshot(1, 0);
  const initial = snapshot();
  const cmd = gesture(p, initial);
  const index = d.applyEventEdit(1, 0, initial, cmd);
  const s = snapshot();
  assert.equal(s.events[index].fileTick, 384);
  assert.equal(s.events[index].data1, 62);
  assert.equal(s.events[index - 1].data1, 67);
  const visible = s.events.filter(canTimeEvent);
  assert.equal(s.events[afterTimingEdit(visible, index)].data1, 70);
  assert.equal(afterTimingEdit(visible.slice(0, 2), index), visible[1].index);
  assert.equal(afterTimingEdit([], index), -1);
  assert.equal(canTimeEvent(s.events[s.events[index].partner]), false);
  for (const bad of [
    { division: 7 },
    { index: s.events[index].partner },
    { index: 999 },
  ])
    assert.throws(() => d.applyEventEdit(1, 0, s, { ...cmd, index, ...bad }));
  assert.throws(
    () =>
      d.applyEventEdit(1, 0, initial, {
        kind: "quickInsert",
        index,
        note: true,
      }),
    /changed/,
  );
  assert.equal(d.applyEventEdit(1, 0, s, { ...cmd, index }), index);
  assert.equal(snapshot().revision, s.revision);
  d.applyEventEdit(1, 0, s, { kind: "undo" });
  assert.deepEqual(snapshot().events, initial.events);
});

test("raw Insert shortcuts initialize empty tracks, including high-resolution gates", async (t) => {
  for (const note of [false, true]) {
    const d = await newSonDocument();
    t.after(() => d.close());
    d.setHiRes1536(true);
    const snapshot = () => d.eventSnapshot(1, 0);
    d.applyEventEdit(1, 0, snapshot(), { kind: "quickInsert", note });
    const s = snapshot(),
      first = s.events[0];
    assert.equal(first.status, note ? 9 : 11);
    assert.equal(first.fileTick, 0);
    assert.equal(first.data1, note ? 64 : 1);
    if (note) assert.equal(s.events[first.partner].fileTick, 190);
    assert.throws(() =>
      d.applyEventEdit(1, 0, s, { kind: "quickInsert", note }),
    );
    d.applyEventEdit(1, 0, s, { kind: "undo" });
    assert.equal(snapshot().events.length, 0);
  }
});
