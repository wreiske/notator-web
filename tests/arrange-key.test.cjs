const {
  test,
  assert,
  h,
  $,
  button,
  click,
  setValue,
  press,
  mount,
} = require("./dom.cjs");
const { useKeyCommands } = require("../components/transport/useKeyCommands.ts");
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { digest } = require("../tools/oracle/matrix321.cjs");
const probe = require("../tools/oracle/arrange-key321.cjs");

function Player({ doc, view, enabled, toggle, blocked = false, live = false }) {
  const keys = useKeyCommands({
    main: view === "main" && !blocked,
    liveGroups: live,
    doc: () => doc,
    arrange: toggle,
    context: { slot: 0, tracks: 16 },
    playingBuffer: false,
    run: assert.fail,
    open: assert.fail,
    select: assert.fail,
    rename: assert.fail,
    toggle: assert.fail,
  });
  if (view === "main")
    return h(
      "section",
      {},
      h("button", {}, "Player"),
      h("input"),
      h("div", { role: "dialog" }, h("button", {}, "Another dialog")),
    );
  const snapshot = doc.eventSnapshot(1, 0);
  return h(EventListEditor, {
    snapshot,
    trackName: "Arrange keys",
    initialMatrix: view === "matrix",
    signatures: [],
    cursor: 0,
    onClose: assert.fail,
    onApply: assert.fail,
    onReload: assert.fail,
    onCommand: keys.eventCommand,
    playback: {
      playing: false,
      blocked,
      arrange: { enabled, toggle },
      display: { subscribe: () => () => {}, snapshot: () => ({ song: 0 }) },
      timeline: {
        windows: [{ start: 0, end: 1024, zero: 0, chain: 0 }],
        opened: 0,
        scale: snapshot.fileTickScale,
        loop: 0,
      },
    },
  });
}
async function key(el, opts = {}) {
  const { caps, ...rest } = opts;
  await press(el, rest.shiftKey || caps ? "A" : "a", { code: "KeyA", ...rest });
}
test("Plain A and Shift+A match 72 saved 3.21 song headers and track bodies", async (t) => {
  const expected = require("./fixtures/arrange-key321.json");
  const update = await mount(t, null);
  assert.deepEqual(Object.keys(expected), Object.keys(probe.cases));
  for (const [name, p] of Object.entries(probe.cases)) {
    const doc = await openSonDocument(await probe.source(p));
    let enabled = p.enable;
    const toggle = () => doc.setArrangeMode((enabled = !enabled));
    try {
      await update(
        h(Player, { key: name, doc, view: p.view, enabled, toggle }),
      );
      const matrix = p.view === "matrix";
      if (matrix) await setValue($(".matrix-repeat select"), "atari");
      const surface =
        p.view === "main"
          ? button("Player")
          : matrix
            ? $(".matrix-sheet svg")
            : $("#event-list-dialog");
      for (const stroke of probe.keys(p)) await key(surface, stroke);
      const [mode, hash] = expected[name];
      assert.equal(doc.toBytes()[0x324], mode, name);
      assert.equal(digest(await probe.track(p)), hash, name);
    } finally {
      await update(null);
      doc.close();
    }
  }
});
test("A respects text, repeat, other dialogs and the recording and clock locks", async (t) => {
  const doc = await openSonDocument(await probe.source({ enable: false }));
  t.after(() => doc.close());
  let calls = 0;
  const show = (view, blocked = false) =>
    h(Player, {
      key: view,
      doc,
      view,
      blocked,
      live: true,
      enabled: false,
      toggle: () => calls++,
    });
  const update = await mount(t, show("main"));
  const variants = [
    { repeat: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { isComposing: true },
  ];
  for (const opts of variants) await key(button("Player"), opts);
  await key($("input"));
  await key(button("Another dialog"));
  assert.equal(calls, 0);
  await key(button("Player"));
  assert.equal(calls, 1);
  await update(show("main", true));
  await key(button("Player"));
  await update(show("list", true));
  const dialog = $("#event-list-dialog");
  assert(button("Arrange").disabled);
  await click(button("Arrange"));
  await key(dialog);
  assert.equal(calls, 1);
  await update(show("list"));
  for (const opts of variants) await key(dialog, opts);
  await key($('input[aria-label="Search events"]'));
  assert.equal(calls, 1);
  await click(button("Arrange"));
  assert.equal(calls, 2);
});
