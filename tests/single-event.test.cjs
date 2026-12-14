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

test("3.21 handshake edits keep the saved tick, eighth bit and surrounding packets", async () => {
  const h = require("../tools/oracle/handshake-edit321.cjs");
  const { body } = require("../tools/oracle/mark321.cjs");
  const saved = require("./fixtures/handshake-edit321.json");
  assert.deepEqual(Object.keys(h.cases), Object.keys(saved));
  let commands = 0, edits = 0, edges = 0, quick = 0;
  for (const [name, p] of Object.entries(h.cases)) {
    const b = await h.source(p);
    const expected = Buffer.from(saved[name], "hex");
    const old = h.stored(body(b), p.field);
    if (h.requested(p) === old) edges++;
    else if (expected.equals(body(b))) {
      // A missed click proves only that the track stayed intact.
      // Compare the actual field edit using the longer press below.
      const retry = h.repeatKey(name);
      assert(retry && saved[retry] !== saved[name], name);
      assert.equal(h.requested(p), h.requested(h.cases[retry]));
      quick++;
      continue;
    } else {
      edits++;
      if (p.field === "data1") commands++;
    }
    assert.deepEqual(await h.actual(b, p), expected, name);
  }
  assert.deepEqual({ edits, commands, edges, quick }, { edits: 152, commands: 40, edges: 18, quick: 26 });
});

test("both SysExcl fields match 3.21 event list saves with nonstandard extensions", async () => {
  const probe = require("../tools/oracle/packet-edit321.cjs");
  const saves = require("./fixtures/packet-edit321.json");
  assert.equal(Object.keys(saves).length, 192);
  assert.deepEqual(Object.keys(probe.cases), Object.keys(saves));
  for (const [key, p] of Object.entries(probe.cases)) {
    const bytes = await probe.source(p);
    assert.equal((await probe.actual(bytes, p)).toString("hex"), saves[key], key);
  }
});

test("SysExcl exposes both lead bytes but leaves the packet anchored to its waits", async t => {
  const layout = require("../tools/oracle/packet-layout321.cjs");
  const data = await layout.source(layout.cases["2_2_4_1"]);
  const doc = await openSonDocument(data);
  t.after(() => doc.close());
  const get = () => doc.eventSnapshot(1, 0);
  const snapshot = get();
  const ui = renderToStaticMarkup(createElement(EventListEditor, {
    snapshot, trackName: "Setup", signatures: [], cursor: 0,
    onApply() {}, onReload() {}, onClose() {},
  }));
  assert.match(ui, /Event 0 data 1/);
  assert.match(ui, /Event 0 data 2/);
  assert.match(ui, /7D 01 · \+2 ext\./);
  assert.doesNotMatch(ui, /data-midi-entry=|Event 0 channel/);
  assert(!snapshot.events[0].movable);
  const set = (field, value) => doc.applyEventEdit(1, 0, get(), { kind: "set", index: 0, field, value });
  assert.throws(() => set("fileTick", 20));
  assert.throws(() => set("channel", 5));
  set("data2", 127);
  const expected = Buffer.from(data);
  const offset = expected.indexOf(Buffer.from("7df01e0c0300", "hex"));
  assert(offset > 0);
  expected[offset + 4] = 255;
  const body = require("../tools/oracle/mark321.cjs").body;
  assert.deepEqual(body(Buffer.from(doc.toBytes())), body(expected));
  doc.applyEventEdit(1, 0, get(), { kind: "undo" });
  assert.deepEqual(body(Buffer.from(doc.toBytes())), body(data));
});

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
