const {
  test,
  assert,
  window,
  act,
  h,
  $,
  setValue,
  mount,
} = require("./dom.cjs");
const { createRef } = require("react");
const { EventMatrix } = require("../components/tracks/EventMatrix.tsx");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { body } = require("../tools/oracle/mark321.cjs");
const { digest } = require("../tools/oracle/matrix321.cjs");
const {
  cases,
  source,
  actual,
  trail,
  summaries,
} = require("../tools/oracle/matrix-combinations321.cjs");

function send(grid, [x, y, buttons], type, mask) {
  // The Matrix in 3.21 starts at (65,228). The SVG has a 32 px gutter.
  const e = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x - 33,
    clientY: y - 228,
    buttons: type === "pointerup" ? 0 : buttons,
    button: buttons === 2 ? 2 : 0,
    shiftKey: !!(mask & 1),
    ctrlKey: !!(mask & 2),
    altKey: !!(mask & 4),
  });
  Object.assign(e, { pointerType: "mouse", pointerId: 1, isPrimary: true });
  grid.dispatchEvent(e);
}

async function screenRunner(t) {
  const render = await mount(t, null);
  const ref = createRef();
  let zoom = 0,
    grid;
  return async (name, p, bytes) => {
    const d = await openSonDocument(bytes);
    try {
      const snapshot = d.eventSnapshot(1, 0);
      const { fileTickScale, formatDivision } = snapshot;
      let edit;
      await render(
        h(EventMatrix, {
          ref,
          snapshot: { ...snapshot, revision: name },
          shown: snapshot.events,
          signatures: [],
          cursor: 0,
          focus: 0,
          channel: 0,
          select() {},
          snap: formatDivision ? (768 * fileTickScale) / formatDivision : 1,
          edit(op) {
            assert(!edit, name);
            edit = op;
          },
        }),
      );
      if (!grid) {
        grid = $('svg[aria-label="Notes by pitch and time"]');
        grid.getBoundingClientRect = () => ({
          left: 0,
          top: 0,
          width: 528,
          height: 164,
        });
        grid.setPointerCapture = () => {};
        await setValue($(".matrix-repeat select"), "atari");
      }
      while (zoom !== p.z) {
        const step = Math.sign(p.z - zoom);
        await act(() => ref.current.zoom(step));
        zoom += step;
      }
      const path = trail(p);
      if (p.mode === "sample") {
        const note = path.shift();
        await act(() => {
          send(grid, note, "pointerdown", 0);
          send(grid, note, "pointerup", 0);
        });
      }
      await act(() => {
        send(grid, path[0], "pointerdown", p.mask);
        // Ctrl+right dispatches twice in the player from one physical press.
        if (!p.right)
          for (const point of path.slice(1))
            send(grid, point, "pointermove", p.mask);
        send(grid, path.at(-1), "pointerup", p.mask);
      });
      if (edit) d.applyEventEdit(1, 0, snapshot, edit);
      return body(Buffer.from(d.toBytes()));
    } finally {
      d.close();
    }
  };
}

test("Matrix saved Format, zoom, modifier and gesture combinations reproduce all 15,360 tracks", async (t) => {
  const screen = await screenRunner(t);
  const inputs = new Map(),
    hashes = {};
  let screens = 0;
  for (const [key, p] of Object.entries(cases)) {
    const group = [+p.hi, p.z, p.format].join("_");
    if (!inputs.has(group)) inputs.set(group, await source(p));
    const bytes = inputs.get(group);
    const events = await actual(p, bytes);
    hashes[key] = digest(events);
    if (
      process.env.SON_MATRIX_UI === "1" ||
      (p.pass === (p.format + 2 * p.z + 8) % 8 &&
        p.mask === (p.format + 3 * p.z + 16) % 8)
    ) {
      const got = await screen(key, p, bytes);
      assert.deepEqual(got, events, key);
      screens++;
    }
  }
  assert.equal(inputs.size, 240);
  assert.equal(screens, process.env.SON_MATRIX_UI === "1" ? 15360 : 240);
  assert.deepEqual(
    summaries(hashes),
    require("./fixtures/matrix-combinations321.json"),
  );
});
