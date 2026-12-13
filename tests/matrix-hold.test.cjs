const { test, assert, window, document, act, h, $, click, press, mount } = require("./dom.cjs");
const { EventMatrix } = require("../components/tracks/EventMatrix.tsx");
const { matrixRepeat, matrixSource } = require("../lib/notator/event-graphics.ts");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { source } = require("../tools/oracle/matrix321.cjs");

async function matrix(t) {
  const doc = await openSonDocument(await source({}));
  t.after(() => doc.close());
  const snapshot = doc.eventSnapshot(1, 0);
  const edits = [], sounds = [];
  const view = (revision) => h(EventMatrix, {
    snapshot: { ...snapshot, revision },
    shown: snapshot.events, signatures: [], cursor: 0, focus: -1,
    snap: 48, channel: 0, select() {},
    edit: (op) => edits.push(op),
    audition: (key, velocity) => sounds.push([key, velocity]),
  });
  const update = await mount(t, view(snapshot.revision));
  const grid = $('svg[aria-label="Notes by pitch and time"]');
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 528, height: 164 });
  grid.setPointerCapture = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pointer = (name, target = grid, opts = {}) => act(() => {
    const e = new window.MouseEvent(name, {
      bubbles: true, cancelable: true, button: 2, clientX: 297, clientY: 52, ...opts,
    });
    Object.assign(e, { pointerType: opts.pointerType ?? "mouse", pointerId: 1, isPrimary: true });
    target.dispatchEvent(e);
  });
  const wait = (ms) => act(() => t.mock.timers.tick(ms));
  const toggle = $(".matrix-repeat input");
  assert.equal(toggle.checked, false);
  return { grid, wait, pointer, toggle, edits, sounds, doc, snapshot,
    change: () => update(view("different revision")), close: () => update(null) };
}

test("Matrix repeat is opt-in, mouse-only, and a held blank can end unchanged", async (t) => {
  const { wait, pointer, toggle, edits, sounds } = await matrix(t);
  await pointer("pointerdown");
  await wait(2000);
  await pointer("pointerup");
  assert.equal(edits.length, 1);
  assert.equal(edits[0].notes.length, 1);
  await click(toggle);
  await pointer("pointerdown");
  await wait(matrixRepeat.delay - 1);
  assert.match($(".matrix-readout").textContent, /95 ticks/);
  await wait(1);
  assert.equal($(".matrix-readout").textContent, "No change");
  await pointer("pointerup");
  await wait(2000);
  assert.equal(edits.length, 1);
  assert.equal(sounds.length, 2);
  await pointer("pointerdown", undefined, { pointerType: "pen" });
  await wait(2000);
  await pointer("pointerup");
  assert.equal(edits.length, 2);
  assert.equal(sounds.length, 3);
});

test("lifting a held note redeposits at the snapped row, with one Rust undo", async (t) => {
  const { pointer, wait, toggle, edits, sounds, doc, snapshot } = await matrix(t);
  await click(toggle);
  await pointer("pointerdown", $('[data-note="0"]'), { clientX: 267, clientY: 10 });
  assert.equal($(".matrix-readout").textContent, "Erase 1");
  await wait(matrixRepeat.delay);
  await wait(matrixRepeat.interval);
  await wait(matrixRepeat.interval);
  assert.deepEqual(sounds, [[65, 55], [65, 55]]);
  assert.deepEqual(edits, []);
  await pointer("pointerup");
  assert.equal(edits.length, 1);
  const i = doc.applyEventEdit(1, 0, snapshot, edits[0]);
  const after = doc.eventSnapshot(1, 0);
  assert.deepEqual(matrixSource(after.events, i), {
    index: i, key: 65, velocity: 55, fileTick: 48, channel: 0, length: 192,
  });
  doc.applyEventEdit(1, 0, after, { kind: "undo" });
  assert.deepEqual(doc.eventList(1, 0), snapshot.events);
});

test("moving to another cell stops the hold and continues the visible stroke", async (t) => {
  const { wait, pointer, toggle, edits, sounds } = await matrix(t);
  await click(toggle);
  await pointer("pointerdown");
  await wait(matrixRepeat.delay);
  await pointer("pointermove", undefined, { clientX: 298 });
  await pointer("pointermove", undefined, { clientX: 313 });
  await wait(2000);
  await pointer("pointerup");
  assert.deepEqual(sounds, [[69, 80], [71, 80]]);
  assert.deepEqual(edits[0].notes.map((n) => n.key), [71]);
});

test("a cancelled or stale Matrix hold never edits or auditions again", async (t) => {
  const { grid, wait, pointer, toggle, edits, sounds, change, close } = await matrix(t);
  await click(toggle);
  for (const abort of [
    () => pointer("pointercancel"),
    () => pointer("lostpointercapture"),
    () => press(grid, "Escape"),
    () => act(() => { window.dispatchEvent(new Event("blur")); }),
    () => act(() => { document.dispatchEvent(new Event("visibilitychange")); }),
    change, close,
  ]) {
    await pointer("pointerdown");
    const n = sounds.length;
    await abort();
    await wait(matrixRepeat.delay);
    await wait(matrixRepeat.interval);
    await pointer("pointerup");
    assert.equal(sounds.length, n);
    assert.deepEqual(edits, []);
  }
});
