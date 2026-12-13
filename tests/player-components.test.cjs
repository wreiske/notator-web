const {
  test,
  assert,
  window,
  document,
  act,
  h,
  $,
  all,
  button,
  click,
  press,
  setValue,
  mount,
} = require("./dom.cjs");
const { useState } = require("react");
const { FileDropZone } = require("../components/ui/FileDropZone.tsx");
const { CommandMenu } = require("../components/ui/CommandMenu.tsx");
const { deferDialog } = require("../components/ui/deferDialog.tsx");
const { TrackList } = require("../components/tracks/TrackList.tsx");
const { useScoreDock } = require("../components/tracks/useScoreDock.ts");

globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = clearTimeout;

test("open locally accepts a single SON and explains disk, backup and batch alternatives", async (t) => {
  const loaded = [],
    errors = [];
  await mount(
    t,
    h(FileDropZone, {
      onFileLoad: (...args) => loaded.push(args),
      onError: (message) => errors.push(message),
    }),
  );
  const bytes = new ArrayBuffer(16);
  const drop = async (...names) =>
    act(async () => {
      const e = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
        dataTransfer: { files: names.map((name) => ({ name, arrayBuffer: async () => bytes })) },
      });
      $("#file-drop-zone").dispatchEvent(e);
      assert.equal(e.defaultPrevented, true);
    });
  await drop("KICK.SoN");
  await drop("OLD.ST");
  await drop("OLD.BON");
  await drop("BASS.SON", "HATS.SON");
  assert.deepEqual(loaded, [[bytes, "KICK.SoN"]]);
  assert.match(errors[0], /Library & disk images/);
  assert.match(errors[1], /Library & disk images/);
  assert.match(errors[2], /My files/);
});

test("the command menu browses groups and searches live enabled commands without firing disabled ones", async (t) => {
  const choose = [];
  const menu = (version) =>
    h(CommandMenu, {
      menus: [
        {
          label: "Edit",
          items: [
            { label: "Undo", disabled: true, onClick: () => choose.push("disabled") },
            { separator: true },
            { label: "Edit notes", suffix: "E", onClick: () => choose.push(version) },
          ],
        },
        { label: "File", items: [{ label: "Open" }] },
      ],
    });
  const render = await mount(t, menu(1));
  await click(button("Player menu"));
  assert.equal(document.activeElement, $("input[type=search]"));
  await click(button("Edit"));
  assert.equal(all(".command-list button").length, 2);
  await click(button("Undo"));
  await click(button("All menus"));
  const input = $("input[type=search]");
  await setValue(input, "missing");
  assert.equal($('[role="status"]').textContent, "No matching commands");
  await setValue(input, "EDIT   notes");
  assert.equal(all(".command-list button").length, 1);
  await render(menu(2));
  await press(input, "ArrowDown");
  assert.equal(document.activeElement, $(".command-list button"));
  await click(document.activeElement);
  assert.deepEqual(choose, [2]);
  assert.equal($("dialog"), null);
  await click(button("Player menu"));
  assert.equal($("input").value, "");
  await act(() => {
    $("dialog").dispatchEvent(new Event("cancel", { cancelable: true }));
  });
  assert.equal($("dialog"), null);
});

test("a touch menu opens for browsing without summoning a software keyboard", async (t) => {
  t.mock.method(window, "matchMedia", () => ({ matches: false }));
  await mount(t, h(CommandMenu, { menus: [{ label: "File", items: [{ label: "Open" }] }] }));
  await click(button("Player menu"));
  assert.notEqual(document.activeElement, $("input"));
  await click(button("File"));
  assert(button("Open"));
});

test("a pending editor can be closed and reopened without losing its owner or reloading the chunk", async (t) => {
  let resolve,
    requested = 0;
  const Tool = deferDialog(() => {
    requested++;
    return new Promise((r) => {
      resolve = r;
    });
  });
  function Player() {
    const [open, setOpen] = useState(false);
    return h(
      "div",
      null,
      h("input", { defaultValue: "Local edit" }),
      h("button", { onClick: () => setOpen(true) }, "Edit"),
      open && h(Tool, { onClose: () => setOpen(false) }),
    );
  }
  await mount(t, h(Player));
  const input = $("input");
  assert.equal(requested, 0);
  await click(button("Edit"));
  assert($("progress[aria-label=Loading]"));
  await click(button("Close Opening tool…"));
  await act(async () => {
    resolve(() => h("p", null, "Ready"));
  });
  assert.equal($("dialog, p"), null);
  await click(button("Edit"));
  assert.equal($("p").textContent, "Ready");
  assert.equal(requested, 1);
  assert.equal($("input"), input);
});

test("a failed editor download can be dismissed without discarding song changes", async (t) => {
  let closed = 0;
  const Tool = deferDialog(async () => {
    throw Error("offline");
  });
  await mount(t, h(Tool, { onClose: () => closed++ }));
  assert.match($('[role="alert"]').textContent, /song is still open/);
  await click(button("Close Couldn’t load this tool"));
  assert.equal(closed, 1);
});

test("the score remembers split and compact preferences separately as its available space changes", async (t) => {
  let resize,
    workspace,
    detached = false;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      resize = callback;
    }
    observe(node) {
      workspace = node;
    }
    disconnect() {
      detached = true;
    }
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  function Dock() {
    const { measure, visible, toggle, compact } = useScoreDock();
    return h(
      "main",
      { ref: measure },
      h(
        "button",
        { onClick: toggle },
        (compact ? "single" : "split") + (visible ? " score" : " tracks"),
      ),
    );
  }
  const render = await mount(t, h(Dock));
  const height = async (size) =>
    act(() => {
      Object.defineProperty(workspace, "clientHeight", { configurable: true, value: size });
      resize();
    });
  await height(493);
  await click(button("single tracks"));
  assert(button("single score"));
  await height(494);
  await click(button("split score"));
  assert(button("split tracks"));
  await height(320);
  assert(button("single score"));
  await height(780);
  assert(button("split tracks"));
  await render(null);
  assert(detached);
});

test("tap selects by array index, double-click opens once, and edit shortcuts follow the selection", async (t) => {
  const calls = [];
  const tracks = ["Bass", "Kick"].map((name, i) => ({
    name,
    trackIndex: i * 3,
    channel: i,
    params: { channel: i + 1, ghostOf: 0 },
    events: [],
    symbols: [],
  }));
  function Player() {
    const [selectedTrackIndex, onSelectTrack] = useState(0);
    return h(TrackList, {
      tracks,
      selectedTrackIndex,
      onSelectTrack,
      mutedTracks: new Set(),
      soloedTracks: new Set(),
      activeTrackIndices: new Set(),
      onTrackDoubleClick: (i) => calls.push(["roll", i]),
      onOpenEvents: (i) => calls.push(["events", i]),
      onToggleMute: (i) => calls.push(["mute", i]),
      onToggleSolo: (i) => calls.push(["solo", i]),
      onRenameTrack: (i, name) => calls.push(["rename", i, name]),
    });
  }
  await mount(t, h(Player));
  const kick = button("Kick · Select track 4");
  await click(kick);
  assert.equal(kick.getAttribute("aria-pressed"), "true");
  assert.equal($("input"), null);
  await act(() => {
    kick.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  await click(button("Piano roll"));
  await click(button("Events"));
  await click(button("Solo track 1, Bass"));
  await click(button("Mute track 4, Kick"));
  await click(button("Rename selected track"));
  assert.equal(document.activeElement.id, "track-rename-input-1");
  await setValue(document.activeElement, "KICKDRUMS");
  await press(document.activeElement, "Enter");
  assert.deepEqual(calls, [
    ["roll", 1],
    ["roll", 1],
    ["events", 1],
    ["solo", 0],
    ["mute", 1],
    ["rename", 1, "KICKDRUM"],
  ]);
});
