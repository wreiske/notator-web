const {
  test,
  assert,
  window,
  document,
  act,
  h,
  $,
  button,
  click,
  setValue,
  press,
  mount,
} = require("./dom.cjs");
const { EventMatrix } = require("../components/tracks/EventMatrix.tsx");
const { matrixSource } = require("../lib/notator/event-graphics.ts");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { source } = require("../tools/oracle/matrix321.cjs");

const {
  repeatDelay,
  repeatInterval,
} = require("../lib/notator/matrix-mouse.ts");
const delay = repeatDelay(1, false, false);
const afterLift = repeatDelay(1, false, false, true);

async function matrix(t, hi = false, apply = false, bytes) {
  const doc = await openSonDocument(bytes ?? await source({ hi }));
  t.after(() => doc.close());
  let snapshot = doc.eventSnapshot(1, 0);
  const edits = [],
    sounds = [];
  const view = (revision) =>
    h(EventMatrix, {
      snapshot: { ...snapshot, revision },
      shown: snapshot.events,
      signatures: [],
      cursor: 0,
      focus: -1,
      snap: hi ? 96 : 48,
      channel: 0,
      select() {},
      edit: (op) => {
        edits.push(op);
        if (apply) {
          doc.applyEventEdit(1, 0, snapshot, op);
          snapshot = doc.eventSnapshot(1, 0);
          return snapshot.revision;
        }
      },
      audition: (key, velocity) => sounds.push([key, velocity]),
    });
  const update = await mount(t, view(snapshot.revision));
  const grid = $('svg[aria-label="Notes by pitch and time"]');
  grid.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 528,
    height: 164,
  });
  grid.setPointerCapture = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pointer = (name, target = grid, opts = {}) =>
    act(() => {
      const e = new window.MouseEvent(name, {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 297,
        clientY: 52,
        ...opts,
      });
      Object.assign(e, {
        pointerType: opts.pointerType ?? "mouse",
        pointerId: 1,
        isPrimary: true,
      });
      target.dispatchEvent(e);
    });
  const wait = (ms) => act(() => t.mock.timers.tick(ms));
  const toggle = $(".matrix-repeat select");
  assert.equal(toggle.value, "direct");
  return {
    grid,
    wait,
    pointer,
    toggle,
    edits,
    sounds,
    doc,
    snapshot,
    change: () => update(view("different revision")),
    refresh: () => update(view(snapshot.revision)),
    close: () => update(null),
  };
}

test("Matrix repeat is opt-in, mouse-only, and a held blank can end unchanged", async (t) => {
  const { wait, pointer, toggle, edits, sounds } = await matrix(t);
  await pointer("pointerdown");
  await wait(2000);
  await pointer("pointerup");
  assert.equal(edits.length, 1);
  assert.equal(edits[0].notes.length, 1);
  await setValue(toggle, "repeat");
  await pointer("pointerdown");
  await wait(delay - 1);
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
  const { pointer, wait, toggle, edits, sounds, doc, snapshot } =
    await matrix(t);
  await setValue(toggle, "repeat");
  await pointer("pointerdown", $('[data-note="0"]'), {
    clientX: 267,
    clientY: 10,
  });
  assert.equal($(".matrix-readout").textContent, "Erase 1");
  await wait(afterLift);
  await wait(340);
  await wait(340);
  assert.deepEqual(sounds, [
    [65, 55],
    [65, 55],
  ]);
  assert.deepEqual(edits, []);
  await pointer("pointerup");
  assert.equal(edits.length, 1);
  const i = doc.applyEventEdit(1, 0, snapshot, edits[0]);
  const after = doc.eventSnapshot(1, 0);
  assert.deepEqual(matrixSource(after.events, i), {
    index: i,
    key: 65,
    velocity: 55,
    fileTick: 48,
    channel: 0,
    length: 192,
  });
  doc.applyEventEdit(1, 0, after, { kind: "undo" });
  assert.deepEqual(doc.eventList(1, 0), snapshot.events);
});

test("moving to another cell stops the hold and continues the visible stroke", async (t) => {
  const { wait, pointer, toggle, edits, sounds } = await matrix(t);
  await setValue(toggle, "repeat");
  await pointer("pointerdown");
  await wait(delay);
  await pointer("pointermove", undefined, { clientX: 298 });
  await pointer("pointermove", undefined, { clientX: 313 });
  await wait(2000);
  await pointer("pointerup");
  assert.deepEqual(sounds, [
    [69, 80],
    [71, 80],
  ]);
  assert.deepEqual(
    edits[0].notes.map((n) => n.key),
    [71],
  );
});

test("a cancelled or stale Matrix hold never edits or auditions again", async (t) => {
  const { grid, wait, pointer, toggle, edits, sounds, change, close } =
    await matrix(t);
  await setValue(toggle, "repeat");
  for (const abort of [
    () => pointer("pointercancel"),
    () => pointer("lostpointercapture"),
    () => press(grid, "Escape"),
    () =>
      act(() => {
        window.dispatchEvent(new Event("blur"));
      }),
    () =>
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      }),
    change,
    close,
  ]) {
    await pointer("pointerdown");
    const n = sounds.length;
    await abort();
    await wait(delay);
    await wait(340);
    await pointer("pointerup");
    assert.equal(sounds.length, n);
    assert.deepEqual(edits, []);
  }
});

test("Atari mouse respects Control on blanks and lifted notes, including a stationary pixel of jitter", async (t) => {
  const { pointer, toggle, edits } = await matrix(t, true);
  await setValue(toggle, "atari");
  await pointer("pointerdown", undefined, { ctrlKey: true });
  await pointer("pointermove", undefined, { clientX: 298, ctrlKey: true });
  assert.equal($(".matrix-readout").textContent, "No change");
  await pointer("pointerup");
  assert.deepEqual(edits, []);
  const p = { clientX: 267, clientY: 10, ctrlKey: true };
  await pointer("pointerdown", $('[data-note="0"]'), p);
  await pointer("pointerup");
  assert.deepEqual(edits[0].erase, [0]);
  assert.deepEqual(edits[0].notes, [
    {
      fileTick: 96,
      key: 65,
      length: 384,
      velocity: 55,
      channel: 0,
      copyFrom: undefined,
    },
  ]);
});

test("Atari mouse polls the latest row, lifts a second note and stamps it in the same edit", async (t) => {
  const { pointer, toggle, edits, wait, snapshot, doc, sounds } =
    await matrix(t);
  // (800.003 + 320) - 800.003 rounds just above 320. A nominally
  // on-time poll must not push this next repeat one millisecond late.
  let clock = 800.003 - afterLift;
  t.mock.method(performance, "now", () => clock);
  await setValue(toggle, "atari");
  await pointer("pointerdown", $('[data-note="0"]'), {
    clientX: 267,
    clientY: 10,
  });
  await pointer("pointermove", undefined, { clientX: 310, clientY: 34 });
  await pointer("pointermove", undefined, { clientX: 243, clientY: 52 });
  clock = 800.003;
  await wait(afterLift);
  assert.equal($(".matrix-readout").textContent, "Erase 2");
  await pointer("pointermove", undefined, { clientX: 301, clientY: 84 });
  const repeat = repeatInterval(1, false, { edit: { notes: [], erase: [0, 2] } });
  await wait(repeat - 1);
  assert.deepEqual(sounds, []);
  clock += repeat;
  await wait(1);
  assert.deepEqual(edits, []);
  await pointer("pointerup");
  assert.deepEqual(sounds, [[69, 60]]);
  assert.deepEqual(edits[0].erase, [0, 2]);
  assert.deepEqual(edits[0].notes, [
    {
      fileTick: 672,
      key: 69,
      velocity: 60,
      length: 100,
      channel: 0,
      copyFrom: undefined,
    },
  ]);
  doc.applyEventEdit(1, 0, snapshot, edits[0]);
  const next = doc.eventSnapshot(1, 0);
  assert.equal(next.events.filter((e) => e.note && e.data2 > 0).length, 2);
  doc.applyEventEdit(1, 0, next, { kind: "undo" });
  assert.deepEqual(doc.eventList(1, 0), snapshot.events);
});

test("a high-resolution lift reveals the next bar and Escape restores the view", async (t) => {
  const { grid, pointer, toggle, edits, wait } = await matrix(t, true);
  await setValue(toggle, "atari");
  const first = () => $('[data-note="0"]');
  const next = () => $('[data-note="4"]');
  assert(first() && !next());
  const lift = () =>
    pointer("pointerdown", $('[data-note="2"]'), {
      clientX: 243,
      clientY: 102,
    });
  await lift();
  assert(next() && !first());
  await press(grid, "Escape");
  assert(first() && !next());
  await lift();
  await wait(repeatDelay(2, false, false));
  await pointer("pointerup");
  assert.equal(edits.length, 1);
  assert.equal(edits[0].notes[0].fileTick, 1536 + 768);
  assert.deepEqual(edits[0].erase, [2]);
});

test("Atari mouse leaves Alt for the ordinary axis while Direct still edits velocity", async (t) => {
  const { pointer, toggle, edits } = await matrix(t);
  for (const mode of ["direct", "atari"]) {
    await setValue(toggle, mode);
    await pointer("pointerdown", $('[data-note="0"]'), {
      clientX: 267,
      clientY: 10,
      button: 0,
      altKey: true,
    });
    await pointer("pointermove", undefined, {
      clientX: 291,
      clientY: 12,
      button: 0,
      altKey: true,
    });
    await pointer("pointerup");
  }
  assert.deepEqual(
    edits.map((e) => e.notes.map((n) => [n.key, n.velocity])),
    [[[65, 53]], [[68, 55]]],
  );
});

test("Atari mouse reaches the two-row margin and changes axes only with the second button", async (t) => {
  const { pointer, toggle, edits, grid, doc, snapshot } = await matrix(t);
  await setValue(toggle, "atari");
  const send = (event, x, y, buttons = 1) =>
    pointer(event, grid, { clientX: x, clientY: y, button: 0, buttons });
  await send("pointermove", 240, 46, 0);
  assert.equal(grid.dataset.grab, "body");
  await send("pointermove", 240, 45, 0);
  assert.equal(grid.dataset.grab, undefined);
  await send("pointermove", 240, 62, 0);
  assert.equal(grid.dataset.grab, "length");
  await send("pointerdown", 267, 10);
  await send("pointermove", 270, 13);
  await send("pointerup", 270, 13, 0);
  assert.equal(edits.length, 0);
  for (const both of [false, true]) {
    await send("pointerdown", 267, 10);
    await send("pointermove", 291, 10);
    await send("pointermove", 291, 10, both ? 3 : 1);
    await send("pointermove", 291, 44, both ? 3 : 1);
    await send("pointerup", 291, 44, 0);
  }
  assert.deepEqual(
    edits.map((e) => e.notes.map((n) => [n.key, n.fileTick, n.length])),
    [[[68, 0, 192]], [[68, 240, 192]]],
  );
  doc.applyEventEdit(1, 0, snapshot, edits[1]);
  doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), { kind: "undo" });
  assert.deepEqual(doc.eventSnapshot(1, 0).events, snapshot.events);
});

test("Atari mouse reuses the lifted note across clicks but drops old indices and unrelated revisions", async (t) => {
  const { pointer, toggle, edits, refresh, change } = await matrix(
    t,
    false,
    true,
  );
  await setValue(toggle, "atari");
  for (const [x, y] of [
    [243, 52],
    [313, 52],
    [337, 82],
    [353, 100],
  ]) {
    if (x === 353) await change();
    await pointer("pointerdown", undefined, { clientX: x, clientY: y });
    await pointer("pointerup");
    await refresh();
  }
  assert.deepEqual(edits[0].erase, [2]);
  assert.deepEqual(
    edits
      .slice(1)
      .map((e) => e.notes.map((n) => [n.velocity, n.length, n.copyFrom])),
    [[[60, 100, undefined]], [[60, 100, undefined]], [[80, 95, undefined]]],
  );
});

test("the next Atari stamp has the new gate after a resize", async (t) => {
  const { pointer, toggle, edits, refresh } = await matrix(t, false, true);
  await setValue(toggle, "atari");
  await pointer("pointerdown", undefined, {
    button: 0,
    buttons: 1,
    clientX: 267,
    clientY: 20,
  });
  await pointer("pointermove", undefined, {
    button: 0,
    buttons: 1,
    clientX: 267,
    clientY: 30,
  });
  await pointer("pointerup");
  await refresh();
  await pointer("pointerdown");
  await pointer("pointerup");
  assert.equal(edits[0].notes[0].length, 272);
  assert.equal(edits[1].notes[0].length, 272);
  assert.equal(edits[1].notes[0].velocity, 55);
});

test("the first repeat depends on the sampled gate and the file resolution", async (t) => {
  const { pointer, toggle, edits, wait, sounds } = await matrix(t, true);
  await setValue(toggle, "atari");
  const at = repeatDelay(2, true, false);
  assert(at < repeatDelay(2, false, false));
  assert(at > repeatDelay(1, true, false));
  await pointer("pointerdown", $('[data-note="0"]'), {
    clientX: 267,
    clientY: 10,
    button: 0,
  });
  await pointer("pointerup");
  await pointer("pointerdown");
  await wait(at - 1);
  assert.match($(".matrix-readout").textContent, /384 ticks/);
  await wait(1);
  assert.equal($(".matrix-readout").textContent, "No change");
  await pointer("pointerup");
  assert.deepEqual(edits, []);
  assert.deepEqual(sounds, [
    [65, 55],
    [69, 55],
  ]);
});

test("Matrix keys stay local to the editor, respect text fields and preserve the Direct shortcuts", async (t) => {
  const {
    EventListEditor,
  } = require("../components/tracks/EventListEditor.tsx");
  const doc = await openSonDocument(await source({}));
  t.after(() => doc.close());
  await mount(
    t,
    h(EventListEditor, {
      snapshot: doc.eventSnapshot(1, 0),
      initialMatrix: true,
      trackName: "Keys",
      signatures: [],
      cursor: 0,
      onClose() {},
      onApply() {
        assert.fail("unexpected edit");
      },
      onReload() {},
    }),
  );
  const ctl = $(".matrix-repeat select");
  const grid = $('svg[aria-label="Notes by pitch and time"]');
  const keypress = (el, code, opts) => press(el, code, { code, ...opts });
  const keys = () => $(".matrix-navigation").textContent;
  assert.match(keys(), /1\/96/);
  await keypress(grid, "PageDown");
  assert.match(keys(), /Bar 1/);
  await setValue(ctl, "atari");
  await keypress(ctl, "PageDown");
  assert.match(keys(), /Bar 1/);
  await keypress(grid, "PageDown");
  assert.match(keys(), /Bar 2/);
  await keypress(grid, "NumpadParenLeft");
  assert.match(keys(), /Bar 1/);
  await keypress(grid, "IntlBackslash");
  assert.match(keys(), /1\/64/);
  await keypress(grid, "IntlBackslash", { shiftKey: true });
  assert.match(keys(), /1\/96/);
  await keypress(grid, "PageUp", { ctrlKey: true });
  assert.match(keys(), /Bar 1/);
  await setValue(ctl, "direct");
  await keypress(grid, "KeyZ");
  assert.match(keys(), /1\/64/);
  await keypress(grid, "KeyC");
  assert.match(keys(), /Bar 2/);
});

test("a Ctrl hold measures the first draw at the old cursor, then follows the lift to the new page", async (t) => {
  const density = require("../tools/oracle/matrix-density321.cjs");
  const { body } = require("../tools/oracle/mark321.cjs");
  const { digest, gesture } = require("../tools/oracle/matrix321.cjs");
  const name = "48_1_1_1";
  const p = density.cases[name];
  const bytes = await density.source(p);
  const { pointer, toggle, edits, wait, doc, snapshot } = await matrix(
    t,
    true,
    true,
    bytes,
  );
  await setValue(toggle, "atari");
  const [[x, y]] = p.points;
  const opts = { clientX: x - 65 + 32, clientY: y - 228, ctrlKey: true };
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  await pointer("pointerdown", undefined, opts);
  assert.equal($(".matrix-readout").textContent, "No change");
  // The Atari paints two notes on the original page, then eleven
  // after scrolling. Wait for each timer at its own deadline.
  const at = (frames) => Math.floor((frames * 501 * 224 * 1000) / 8021247);
  for (const end of [at(58), at(65), at(p.held)]) {
    while (clock < end) {
      clock += 1;
      await wait(1);
    }
    if (end === at(58))
      assert.equal($(".matrix-readout").textContent, "No change");
    if (end === at(65))
      assert.match($(".matrix-readout").textContent, /A3 · 2\.1\.4\.1/);
  }
  await pointer("pointerup", undefined, opts);
  const predicted = gesture(p, snapshot);
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].notes, predicted.notes);
  assert.equal(edits[0].notes[0].fileTick, 1536 + 288);
  const [, hash] = require("./fixtures/matrix-density321.json").cases[name];
  assert.equal(digest(body(Buffer.from(doc.toBytes()))), hash);
});

test("Ctrl-click tests the original pointer row again even when snapping puts the note three rows below it", async (t) => {
  const { pointer, toggle, edits, doc } = await matrix(t, true, true);
  await setValue(toggle, "atari");
  // 96 file ticks per grid line, eight per pixel. Rows nine and ten
  // snap to the same start, but only ten is in the two-row hit margin.
  for (const y of [10, 9]) {
    await pointer("pointerdown", undefined, { clientY: y, ctrlKey: true });
    if (y === 10) assert.equal($(".matrix-readout").textContent, "No change");
    else assert.match($(".matrix-readout").textContent, /\+2/);
    await pointer("pointerup");
  }
  assert.equal(edits.length, 1);
  assert.equal(edits[0].kind, "atariStamp");
  assert.deepEqual(
    edits[0].notes.map((n) => [n.fileTick, n.key, n.velocity]),
    [
      [96, 69, 80],
      [96, 69, 80],
    ],
  );
  const snapshot = doc.eventSnapshot(1, 0);
  assert.equal(
    snapshot.events.filter(
      (e) => e.fileTick === 96 && e.data1 === 69 && e.data2 > 0,
    ).length,
    2,
  );
  doc.applyEventEdit(1, 0, snapshot, { kind: "undo" });
  assert.equal(doc.eventSnapshot(1, 0).events.length, 6);
});

const {
  velocityDelay,
  velocityInterval,
} = require("../lib/notator/matrix-velocity.ts");
const leftKey = { clientX: 267, clientY: 10, button: 0, buttons: 1 };
const rightKey = { ...leftKey, button: 2, buttons: 2 };

test("VELOC selects, repeats in ones or tens across notes and saves one undoable edit", async (t) => {
  const { pointer, toggle, edits, wait, sounds, doc, snapshot } = await matrix(
    t,
    false,
    true,
  );
  await setValue(toggle, "atari");
  await click(button("Velocity"));
  const delay = velocityDelay(1, false, 1);
  const repeat = velocityInterval(1, 1);
  await pointer("pointerdown", undefined, leftKey);
  await wait(delay - 1);
  assert.deepEqual(sounds, [[65, 55]]);
  await wait(1);
  assert.match($(".matrix-readout").textContent, /v56/);
  await pointer("pointermove", undefined, { ...leftKey, buttons: 3 });
  await wait(repeat);
  assert.match($(".matrix-readout").textContent, /v66/);
  // Blank space makes no new note. Moving onto D changes the selection
  // before changing velocity. Right and both then lower it by 11.
  await pointer("pointermove", undefined, { ...rightKey, clientX: 288 });
  await wait(repeat);
  const d = { ...rightKey, clientX: 243, clientY: 52 };
  await pointer("pointermove", undefined, d);
  await wait(velocityInterval(1, 2));
  assert.deepEqual(sounds, [
    [65, 55],
    [62, 60],
  ]);
  await wait(velocityInterval(1, 2));
  await pointer("pointermove", undefined, { ...d, buttons: 3 });
  await wait(velocityInterval(1, 2));
  assert.equal(edits.length, 0);
  await pointer("pointerup");
  await wait(1000);
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].erase, []);
  assert.deepEqual(
    edits[0].notes.map((n) => [n.key, n.velocity]),
    [
      [65, 66],
      [62, 49],
    ],
  );
  const next = doc.eventSnapshot(1, 0);
  assert.equal(next.events.length, 6);
  doc.applyEventEdit(1, 0, next, { kind: "undo" });
  assert.deepEqual(doc.eventSnapshot(1, 0).events, snapshot.events);
});

test("VELOC never lifts on right click or changes a velocity on hover, blur, Esc, stale revision or a reversed stroke", async (t) => {
  const { pointer, toggle, wait, edits, grid, change } = await matrix(t, true);
  await setValue(toggle, "atari");
  await click(button("Velocity"));
  await pointer("pointermove", undefined, {
    ...rightKey,
    buttons: 0,
    ctrlKey: true,
  });
  await press(grid, "Control", { ctrlKey: true });
  await pointer("pointerdown", undefined, rightKey);
  await pointer("pointerup");
  await pointer("pointerdown", undefined, rightKey);
  await pointer("pointermove", undefined, leftKey);
  await wait(velocityDelay(2, true, 2));
  await pointer("pointerup");
  for (const stop of [
    () => press(grid, "Escape"),
    () => act(() => window.dispatchEvent(new window.Event("blur"))),
    change,
  ]) {
    await pointer("pointerdown", undefined, rightKey);
    assert.match($(".matrix-readout").textContent, /v54/);
    await stop();
    await wait(400);
    await pointer("pointerup");
  }
  assert.deepEqual(edits, []);
});

test("VELOC only resets the clicked note, while pen and Direct keep the vertical drag", async (t) => {
  const { pointer, toggle, edits } = await matrix(t);
  await setValue(toggle, "atari");
  await click(button("Velocity"));
  await pointer("pointerdown", undefined, { ...rightKey, ctrlKey: true });
  await pointer("pointerup");
  for (const mode of ["atari", "direct"]) {
    await setValue(toggle, mode);
    const p = { ...leftKey, pointerType: mode === "atari" ? "pen" : "mouse" };
    await pointer("pointerdown", $('[data-note="0"]'), p);
    await pointer("pointermove", undefined, { ...p, clientY: 14 });
    await pointer("pointerup");
  }
  assert.deepEqual(
    edits.map((e) => e.notes.map((n) => [n.key, n.velocity])),
    [[[65, 1]], [[65, 51]], [[65, 51]]],
  );
});

test("Matrix divider changes visible time, the hit row and the keyboard without editing a note", async (t) => {
  const { grid, pointer, edits, sounds, toggle } = await matrix(t);
  const divider = $('[role="separator"][aria-label="Matrix height"]');
  divider.setPointerCapture = () => {};
  assert.equal(divider.getAttribute("aria-controls"), grid.id);
  const rows = () => Number(divider.getAttribute("aria-valuenow"));
  const drag = (name, y) =>
    pointer(name, divider, { button: 0, clientY: y, buttons: 1 });
  const count = () => grid.querySelectorAll("[data-note]").length;
  assert.equal(rows(), 144);
  assert.equal(count(), 3);
  await drag("pointerdown", 0);
  await drag("pointermove", 48);
  assert.equal(rows(), 96);
  assert.equal(count(), 2);
  await press(divider, "Escape");
  await drag("pointerup", 48);
  assert.equal(rows(), 144);
  await drag("pointerdown", 0);
  await drag("pointermove", 96);
  await drag("pointerup", 96);
  assert.equal(rows(), 48);
  assert.equal(count(), 1);
  assert.equal(grid.getAttribute("viewBox"), "0 0 528 68");
  await press(divider, "ArrowUp");
  assert.equal(rows(), 64);
  await press(divider, "ArrowDown");
  assert.equal(rows(), 48);
  await press(divider, "Home");
  assert.equal(rows(), 256);
  await press(divider, "End");
  assert.equal(rows(), 0);
  assert.equal(count(), 0);
  await pointer("pointerdown", grid, leftKey);
  assert.deepEqual(sounds, [[65, 80]]);
  assert.deepEqual(edits, []);
  await press(divider, "Enter");
  assert.equal(rows(), 144);
  await setValue(toggle, "atari");
  await drag("pointerdown", 0);
  await drag("pointermove", 96);
  await drag("pointerup", 96);
  await pointer("pointerdown", grid, {
    ...rightKey,
    clientX: 300,
    clientY: 63,
  });
  await pointer("pointerup");
  assert.equal(edits[0].notes[0].fileTick, 192);
});

test("switching to a single-pane viewport restores a collapsed grid", async (t) => {
  let onResize;
  const media = window.matchMedia;
  window.matchMedia = () => ({
    matches: true,
    addEventListener: (_, fn) => {
      onResize = fn;
    },
    removeEventListener: () => {},
  });
  t.after(() => (window.matchMedia = media));
  const { grid, edits } = await matrix(t);
  await press($('[role="separator"]'), "End");
  assert.equal(grid.getAttribute("viewBox"), "0 0 528 20");
  await act(() => onResize());
  assert.equal(grid.getAttribute("viewBox"), "0 0 528 164");
  assert.deepEqual(edits, []);
});

test("Atari LOWEST and ZOOM accept either mouse button and step without editing notes", async (t) => {
  const { matrixFieldRepeat } = require("../lib/notator/matrix-mouse.ts");
  const { toggle, pointer, wait, edits, sounds, close } = await matrix(t);
  const fields = () => Array.from(document.querySelectorAll(".matrix-field"));
  assert.equal(fields().length, 0);
  await setValue(toggle, "atari");
  const [low, zoom] = fields();
  low.setPointerCapture = zoom.setPointerCapture = () => {};
  const values = () => fields().map(el => el.textContent);
  const start = (el, button = 0) => pointer("pointerdown", el, { button });
  const up = el => pointer("pointerup", el);
  assert.deepEqual(values(), ["C1", "1/96"]);
  await start(low, 2);
  const down = matrixFieldRepeat("lowest", false);
  await wait(down.delay - 1);
  assert.deepEqual(values(), ["C0", "1/96"]);
  await wait(1);
  await wait(down.interval);
  await up(low);
  assert.deepEqual(values(), ["C-2", "1/96"]);
  await start(low, 2);
  await up(low);
  assert.equal(low.textContent, "C-2");
  await start(low);
  await pointer("lostpointercapture", low);
  await wait(2000);
  assert.equal(low.textContent, "C-1");
  for(let i=0;i<6;i++) await press(low, "ArrowUp");
  assert.equal(low.textContent, "C3");
  await click(low);
  assert.equal(low.textContent, "C3");
  await start(zoom, 2);
  await up(zoom);
  assert.equal(zoom.textContent, "1/64");
  await start(zoom);
  await wait(matrixFieldRepeat("zoom",true).delay);
  assert.equal(zoom.textContent, "1/128");
  await press(zoom,"Escape");
  await wait(1000);
  assert.equal(zoom.textContent, "1/128");
  await press(zoom,"ArrowLeft");
  assert.equal(zoom.textContent, "1/96");
  await start(zoom,2);
  await close();
  await wait(2000);
  assert.deepEqual(edits, []);
  assert.deepEqual(sounds, []);
});
