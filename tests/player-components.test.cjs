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
const { PlayerNotice } = require("../components/ui/PlayerNotice.tsx");
const { CommandMenu } = require("../components/ui/CommandMenu.tsx");
const { deferDialog } = require("../components/ui/deferDialog.tsx");
const { TrackList } = require("../components/tracks/TrackList.tsx");
const { useScoreDock } = require("../components/tracks/useScoreDock.ts");
const { yieldToBrowser } = require("../lib/playback/yield.ts");

globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = clearTimeout;

test("without a task scheduler, song loading still yields past the current microtasks", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let resumed = false;
  const pending = yieldToBrowser().then(() => { resumed = true; });
  await Promise.resolve();
  assert.equal(resumed, false);
  t.mock.timers.tick(1);
  await pending;
  assert.equal(resumed, true);
});

test("song notes open directly and a replacement notice gets its own timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = [];
  const dismiss = () => events.push("dismiss");
  const openNotepad = () => events.push("notepad");
  const message = (notice) => h(PlayerNotice, { notice, dismiss, openNotepad });
  const update = await mount(t, message({ message: "Notes", notepad: true }));
  assert.equal($('[role="status"]').textContent, "Notes");
  await act(() => button("Open Notepad").focus());
  await act(() => t.mock.timers.tick(7000));
  assert.deepEqual(events, []);
  await click(button("Open Notepad"));
  assert.deepEqual(events, ["dismiss", "notepad"]);
  await update(null);
  await update(message({ message: "Saved" }));
  await act(() => t.mock.timers.tick(3000));
  await update(message({ message: "Changed" }));
  assert.equal(button("Open Notepad"), undefined);
  await act(() => t.mock.timers.tick(501));
  assert.equal(events.length, 2);
  await act(() => t.mock.timers.tick(3000));
  assert.equal(events.length, 3);
  await update(message({ message: "Ready" }));
  await click(button("Dismiss notification"));
  await update(null);
  await act(() => t.mock.timers.tick(7000));
  assert.equal(events.length, 4);
});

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

test("the landscape and menu save actions reuse the same private copy dialog through rotation", async (t) => {
  const { SaveCopy } = require("../components/cloud/CloudBar.tsx");
  const ref = { current: null };
  const save = () => assert.fail("opening the dialog must not upload a file");
  const view = (checking) =>
    h(SaveCopy, { ref, name: "ALEXA.SON", onCopy: save, disabled: checking });
  const render = await mount(t, view(true));
  await act(() => ref.current.open());
  assert.equal($("dialog"), null);
  await render(view(false));
  await act(() => ref.current.open());
  assert.equal($("dialog input").value, "ALEXA");
  await setValue($("dialog input"), "Edited song");
  await render(view(false));
  assert.equal($("dialog input").value, "Edited song");
  await click(button("Cancel"));
  await click(button("Save to My Files"));
  assert.equal(all("dialog").length, 1);
  assert.equal($("dialog input").value, "ALEXA");
});

test("named transport controls distinguish stepping a beat from jumping a bar", async (t) => {
  const { TransportControlsPanel } = require("../components/transport/TransportControlsPanel.tsx");
  const moves = [];
  await mount(t, h(TransportControlsPanel, {
    getSongTick: () => 0,
    leftLocator: 0,
    rightLocator: 768,
    playbackState: "stopped",
    onStepBars: (delta) => moves.push(["bar", delta]),
    onStepBeats: (delta) => moves.push(["beat", delta]),
  }));
  for (const [name, key] of [
    ["Rewind 1 bar", "["], ["Step back 1 beat", null],
    ["Step forward 1 beat", null], ["Forward 1 bar", "]"],
  ]) {
    const control = $(`button[aria-label="${name}"]`);
    assert.equal(control.getAttribute("aria-keyshortcuts"), key);
    await click(control);
  }
  assert.deepEqual(moves, [["bar", -1], ["beat", -1], ["beat", 1], ["bar", 1]]);
});

test("the Punch Cycle picker warns about the original part and locks during recording", async (t) => {
  const { TransportControlsPanel } = require("../components/transport/TransportControlsPanel.tsx");
  const changes = [];
  const panel = (punch, recordingActive = false) => h(TransportControlsPanel, {
    getSongTick: () => 0, leftLocator: 0, rightLocator: 768, playbackState: "stopped",
    punchActive: punch, recordArmed: !punch, cycleEnabled: true, recordingActive,
    cycleReplace: punch, onChangeCycleReplace: change => changes.push(change),
  });
  const render = await mount(t, panel(true));
  const punch = () => $('select[aria-label="Punch Cycle mode"]');
  assert.equal(punch().value, "replace");
  assert.match(document.body.textContent, /even in silence/);
  await setValue(punch(), "overdub");
  assert.deepEqual(changes, [false]);
  await render(panel(true,true));
  assert.equal(punch().disabled,true);
  await render(panel(false));
  assert.equal(punch(), null);
  assert.equal($('select[aria-label="Record Cycle mode"]').value, "overdub");
  assert.doesNotMatch(document.body.textContent, /even in silence/);
});

test("MIDI thinning is opt-in, explained and locked for the current recording", async (t) => {
  const { TransportControlsPanel } = require("../components/transport/TransportControlsPanel.tsx");
  const changes = [];
  const panel = (props = {}) => h(TransportControlsPanel, {
    getSongTick: () => 0, leftLocator: 0, rightLocator: 768, playbackState: "stopped",
    recordArmed: true, onChangeThinEvents: x => changes.push(x), ...props,
  });
  const render = await mount(t, panel());
  const box = () => Array.from(document.querySelectorAll('input[type="checkbox"]'))
    .find(input => input.parentElement.textContent.includes("MIDI thinning"));
  assert.equal(box().checked, false);
  await click(box());
  assert.deepEqual(changes, [true]);
  await render(panel({ thinEvents: true, recordingActive: true }));
  assert.equal(box().disabled, true);
  assert.match(document.body.textContent, /Notes and SysEx stay intact/);
  await render(panel({ thinEvents: true, countInBeatsRemaining: 4 }));
  assert.equal(box().disabled, true);
  await render(panel({ recordMode: "tempo" }));
  assert.equal(box(), undefined);
});

test("full score owns focus, respects nested tools and gives focus back on Escape", async (t) => {
  const { ScoreEditorModal } = require("../components/score/ScoreEditorModal.tsx");
  // Exercise the nested dialog without rendering a print root or a canvas.
  t.mock.method(require("../components/score/score-output.tsx"), "imageSheets", () => {
    throw Error("No rasterizer in this test");
  });
  const cancel = (dialog) => act(() => {
    assert.equal(dialog.dispatchEvent(new Event("cancel", { cancelable: true })), false);
  });
  const opener = h("button", null, "Full Score");
  const render = await mount(t, h("div", null, opener));
  const trigger = button("Full Score");
  trigger.focus();
  const close = t.mock.fn();
  const track = { name: "Piano", trackIndex: 0, slot: 0, channel: 0, params: { channel: 1 }, events: [], symbols: [] };
  await render(h("div", null, opener, h(ScoreEditorModal, {
    tracks: [track], selectedTrackIndex: 0, selectedTrackSlot: 0, songName: "Demo",
    totalTicks: 768, ticksPerMeasure: 768, currentTick: 0, isPlaying: false, onClose: close,
  })));
  const editor = $("dialog#score-editor-modal[open]");
  assert(editor.contains(document.activeElement));
  await press(document.activeElement, "p", { code: "KeyP" });
  assert.equal($("#score-mode-page").getAttribute("aria-selected"), "true");
  await press($("#score-track-select"), "p", { code: "KeyP" });
  assert.equal($("#score-mode-page").getAttribute("aria-selected"), "true");
  await click($("#score-options-toggle"));
  $("#btn-export-score-img").focus();
  await act(async () => $("#btn-export-score-img").click());
  const image = $("dialog#score-image[open]");
  await press(image.querySelector("button"), "p", { code: "KeyP" });
  assert.equal($("#score-mode-page").getAttribute("aria-selected"), "true");
  await cancel(image);
  assert(document.activeElement === $("#btn-export-score-img"));
  assert.equal($("#score-options-toggle").getAttribute("aria-expanded"), "true");
  const dismissOptions = new window.KeyboardEvent("keydown", {
    key: "Escape", bubbles: true, cancelable: true,
  });
  await act(() => {
    assert.equal(document.activeElement.dispatchEvent(dismissOptions), false);
  });
  assert(document.activeElement === $("#score-options-toggle"));
  assert.equal($("#score-options-toggle").getAttribute("aria-expanded"), "false");
  await click($("#btn-mobile-score-tools"));
  await cancel(editor);
  assert(document.activeElement === $("#btn-mobile-score-tools"));
  // Some platform Back requests close the surface even after preventDefault.
  await act(() => {
    editor.close();
    editor.dispatchEvent(new Event("close"));
  });
  assert(editor.open);
  await press(document.activeElement, "Escape", { repeat: true });
  assert.equal(close.mock.callCount(), 0);
  await cancel(editor);
  assert.equal(close.mock.callCount(), 1);
  await render(h("div", null, opener));
  assert(document.activeElement === trigger);
});

test("the dock shows the newest track and never leaves a stale part interactive during playback", async (t) => {
  const { NotationTimeline } = require("../components/tracks/NotationTimeline.tsx");
  const openScore = t.mock.fn();
  const tracks = ["Bass", "Kick"].map((name, trackIndex) => ({
    name,
    trackIndex,
    channel: 0,
    params: { channel: 1 },
    events: [],
    symbols: [],
  }));
  const view = (index, playing = false) =>
    h(NotationTimeline, {
      tracks,
      ticksPerMeasure: 768,
      totalTicks: 768,
      ticksPerBeat: 192,
      currentTick: 0,
      selectedTrackIndex: index,
      selectedTrackSlot: index,
      isPlaying: playing,
      onOpenFullScore: openScore,
    });
  const render = await mount(t, view(0));
  assert($('[aria-label="Music score for Bass"]'));
  await render(view(1));
  assert($('[aria-label="Music score for Kick"]'));
  assert.equal($(".score-track-label").textContent, "T2: Kick");
  await click($('button[aria-label="Full Score"]'));
  assert.equal(openScore.mock.callCount(), 1);
  assert.equal($("[inert]"), null);
  await render(view(0, true));
  assert($('[aria-label="Music score for Bass"]'));
  assert.equal($("[inert]"), null);
  await render(view(2, true));
  assert.equal($("#notator-score-scroll"), null);
  assert.match($("#docked-score-panel").textContent, /Track 3 will appear/);
});

test("the dock renders nearby bars while retaining the whole loop for scroll, resize and export", async (t) => {
  const { ScoreView } = require("../components/score/ScoreView.tsx");
  let resize,
    observing = false;
  globalThis.ResizeObserver = class {
    constructor(fn) {
      resize = fn;
    }
    observe() {
      observing = true;
    }
    disconnect() {
      observing = false;
    }
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  const props = {
    tracks: [
      {
        name: "Bass",
        trackIndex: 0,
        channel: 0,
        params: {},
        symbols: [],
        loopTicks: 768,
        events: [
          { type: "note_on", note: 48, tick: 0, velocity: 96 },
          { type: "note_off", note: 48, tick: 192, velocity: 0 },
        ],
      },
    ],
    options: { staffMode: "auto", displayQuantize: 0, keyFifths: null },
    totalTicks: 96 * 768,
    ticksPerMeasure: 768,
    currentTick: 0,
    isPlaying: false,
    zoom: 0.95,
    compact: true,
  };
  const render = await mount(t, h(ScoreView, props));
  const pane = $("#notator-score-scroll");
  const svg = $("#notator-score-svg");
  const width = Number(svg.getAttribute("width"));
  let size = 390;
  Object.defineProperty(pane, "clientWidth", { get: () => size });
  const bars = () => all("g[data-bar]").map((n) => Number(n.getAttribute("data-bar")));
  const scroll = async (x) =>
    act(() => {
      pane.scrollLeft = x;
      pane.dispatchEvent(new Event("scroll"));
    });
  await act(() => resize());
  assert.equal(observing, true);
  assert.equal(bars()[0], 1);
  assert.ok(bars().length < 30);
  const firstBar = $('[data-bar="1"]').outerHTML;
  const firstCount = bars().length;
  size = 1780;
  await act(() => resize());
  assert.ok(bars().length > firstCount);
  await scroll(width / 2);
  assert(!bars().includes(1));
  assert(bars().includes(50));
  assert.equal(Number(svg.getAttribute("width")), width);
  await scroll(width - size);
  assert.equal(bars().at(-1), 96);
  const end = $('[data-bar="96"]').outerHTML;
  await render(h(ScoreView, { ...props, tracks: [{ ...props.tracks[0] }] }));
  assert.equal(pane.scrollLeft, width - size, "refreshing the same part preserves manual scroll");
  const otherPattern = [{ ...props.tracks[0], slot: 32 }];
  await render(h(ScoreView, { ...props, tracks: otherPattern, totalTicks: 8 * 768 }));
  assert.equal(pane.scrollLeft, 0, "a new pattern at tick zero starts at the first bar");
  await scroll(0);
  await render(h(ScoreView, props));
  await render(h(ScoreView, { ...props, currentTick: 64 * 768, catchPlayhead: false }));
  assert.equal(pane.scrollLeft, 0, "a disabled catch never forces the score to scroll");
  await render(h(ScoreView, { ...props, currentTick: 72 * 768 }));
  assert.ok(pane.scrollLeft > width / 2, "a paused seek reveals the new playhead position");
  await scroll(width - size);
  // The browser hasn't delivered any scroll events for these jumps.
  await render(h(ScoreView, { ...props, isPlaying: true, currentTick: 0 }));
  assert(bars().includes(1));
  assert($('[data-sounding="true"]'));
  await render(h(ScoreView, { ...props, isPlaying: true, currentTick: 47 * 768 }));
  assert(bars().includes(48));
  assert($('[data-sounding="true"]'));
  await render(h(ScoreView, { ...props, totalTicks: 4 * 768 }));
  assert.deepEqual(bars(), [1, 2, 3, 4]);
  await render(h(ScoreView, props));
  await scroll(0);
  assert.equal($('[data-bar="1"]').outerHTML, firstBar);
  await render(h(ScoreView, { ...props, svgExportRef: { current: null } }));
  assert.equal(observing, false);
  assert.equal(bars().length, 96);
  assert.equal($('[data-bar="96"]').outerHTML, end);
  await render(h(ScoreView, { ...props, compact: false }));
  assert.equal(bars().length, 96);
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
  const measure = t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", () => ({
    height: 620,
  }));
  const render = await mount(t, h(Dock));
  assert(button("split score"), "reserve the dock before the first resize delivery");
  const height = async (size) =>
    act(() => {
      resize([{ target: workspace, contentRect: { height: size } }]);
    });
  await height(493.75);
  await click(button("single tracks"));
  assert(button("single score"));
  await height(494);
  await click(button("split score"));
  assert(button("split tracks"));
  await height(320);
  assert(button("single score"));
  await height(780);
  assert(button("split tracks"));
  assert.equal(measure.mock.callCount(), 0, "opening and rotating must not force synchronous layout");
  await render(null);
  assert(detached);
});

test("the score falls back to measuring a short workspace without ResizeObserver", async (t) => {
  const measure = t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", () => ({
    height: 340,
  }));
  function Dock() {
    const { measure, visible, toggle } = useScoreDock();
    return h("main", { ref: measure }, h("button", { onClick: toggle }, visible ? "Tracks" : "Score"));
  }
  await mount(t, h(Dock));
  await click(button("Score"));
  assert(button("Tracks"));
  assert.equal(measure.mock.callCount(), 1);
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

test("rotation keeps a later track below the sticky header without scrolling the player", async (t) => {
  const observers = new Map();
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(node) {
      observers.set(node, this.callback);
    }
    disconnect() {
      for (const [node, callback] of observers) {
        if (callback === this.callback) observers.delete(node);
      }
    }
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  const tracks = [0, 10].map((trackIndex) => ({
    name: "Part",
    trackIndex,
    channel: 0,
    params: { channel: 1 },
    events: [],
    symbols: [],
  }));
  const props = {
    tracks,
    mutedTracks: new Set(),
    soloedTracks: new Set(),
    activeTrackIndices: new Set(),
  };
  const render = await mount(t, h(TrackList, { ...props, selectedTrackIndex: 1 }));
  const list = $("table").parentElement;
  const selected = $('tr[aria-current="true"]');
  const container = list.parentElement;
  container.scrollTop = 40;
  list.getBoundingClientRect = () => ({ top: 100 });
  Object.defineProperties(list, { clientHeight: { value: 126 }, scrollHeight: { value: 666 } });
  Object.defineProperty($("thead"), "offsetHeight", { value: 26 });
  selected.getBoundingClientRect = () => ({
    top: 526 - list.scrollTop,
    bottom: 566 - list.scrollTop,
  });
  observers.get(list)();
  assert.equal(list.scrollTop, 340);
  list.scrollTop = 411;
  observers.get(list)();
  assert.equal(list.scrollTop, 400);
  // The user may still browse other rows between layout changes.
  list.scrollTop = 6;
  await render(h(TrackList, { ...props, selectedTrackIndex: 1, activeTrackIndices: new Set([0]) }));
  assert.equal(list.scrollTop, 6);
  await click(button("Used only"));
  assert.equal(list.scrollTop, 6, "a selection change must not force layout before the browser");
  observers.get(list)();
  assert.equal(list.scrollTop, 340);
  assert.equal(container.scrollTop, 40);
  await render(null);
  assert.equal(observers.size, 0);
});

test("hidden mobile panels wait for first use, pause subscriptions, and preserve edits", async (t) => {
  const { WorkstationPanel } = require("../components/tracks/WorkstationPanel.tsx");
  const { useEffect } = require("react");
  let renders = 0,
    listeners = 0;
  function Params() {
    renders++;
    useEffect(() => {
      listeners++;
      return () => {
        listeners--;
      };
    }, []);
    return h("input", { defaultValue: "draft" });
  }
  const view = (visible) => h(WorkstationPanel, { visible }, h(Params));
  const render = await mount(t, view(false));
  assert.equal(renders, 0);
  await render(view(true));
  assert.equal(listeners, 1);
  const input = $("input");
  await setValue(input, "25");
  await render(view(false));
  assert.equal(listeners, 0);
  await render(view(true));
  assert.equal(listeners, 1);
  assert.equal($("input"), input);
  assert.equal(input.value, "25");
});

const point = async (node, type, x, y, extra = {}) =>
  act(() => {
    node.dispatchEvent(
      Object.assign(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          button: 0,
        }),
        {
          pointerType: "touch",
          isPrimary: true,
          pointerId: 1,
          ...extra,
        },
      ),
    );
  });

test("matrix hand and empty-space touch drags navigate without painting notes", async (t) => {
  const { EventMatrix } = require("../components/tracks/EventMatrix.tsx");
  const changes = [];
  await mount(
    t,
    h(EventMatrix, {
      snapshot: { events: [], fileTickScale: 1, revision: "1" },
      shown: [],
      signatures: [],
      focus: -1,
      cursor: 0,
      snap: 24,
      channel: 1,
      select: () => assert.fail("pan selected a note"),
      edit: (change) => changes.push(change),
    }),
  );
  const sheet = $('svg[aria-label="Notes by pitch and time"]');
  sheet.setPointerCapture = () => {};
  sheet.getBoundingClientRect = () => ({ top: 0, left: 0, width: 528, height: 164 });
  await point(sheet, "pointerdown", 230, 70);
  await point(sheet, "pointermove", 170, 70);
  await point(sheet, "pointerup", 170, 70);
  assert.equal(sheet.parentElement.scrollLeft, 60);
  await click(button("Pan"));
  await point(sheet, "pointerdown", 180, 72, { pointerType: "pen" });
  await point(sheet, "pointermove", 156, 70, { pointerType: "pen" });
  await point(sheet, "pointercancel", 156, 70, { pointerType: "pen" });
  assert.equal(sheet.parentElement.scrollLeft, 84);
  assert.deepEqual(changes, []);
  await click(button("Velocity"));
  await click(button("Select"));
  assert.equal(button("Velocity").getAttribute("aria-pressed"), "false");
  assert.equal(button("Select").getAttribute("aria-pressed"), "true");
});

test("on the piano roll touch pans empty space, ignores secondary touches and draws only with the pencil", async (t) => {
  const { PianoRollEditor } = require("../components/tracks/PianoRollEditor.tsx");
  const saved = [];
  const close = t.mock.fn();
  const track = {
    name: "Kick",
    trackIndex: 0,
    channel: 9,
    slot: 0,
    loopTicks: 0,
    params: { port: 0, channel: 10 },
  };
  const roll = { sourceSlot: 0, fileTickScale: 1, defaultChannel: 9, notes: [] };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => null);
  t.mock.getter(window.Element.prototype, "clientWidth", () => 375);
  t.mock.getter(window.HTMLElement.prototype, "offsetWidth", () => 375);
  t.mock.getter(window.Element.prototype, "clientHeight", () => 320);
  await mount(
    t,
    h(PianoRollEditor, {
      target: { track, roll, length: 768, offset: 0, pattern: 1 },
      ticksPerMeasure: 768,
      ticksPerBeat: 192,
      currentTick: 0,
      loopStart: 0,
      loopEnd: 768,
      isPlaying: false,
      loopEnabled: false,
      onSave: (notes) => saved.push(notes),
      onClose: close,
    }),
  );
  const canvas = $('canvas[aria-label="Note grid"]');
  canvas.setPointerCapture = () => {};
  const grid = canvas.parentElement;
  canvas.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    width: canvas.width,
    height: canvas.height,
  });
  const top = grid.scrollTop;
  await point(canvas, "pointerdown", 130, 800);
  await point(canvas, "pointermove", 120, 780);
  await point(canvas, "pointerup", 120, 780);
  assert.equal(grid.scrollTop, top + 20);
  await click(button("draw"));
  await point(canvas, "pointerdown", 132, 670, { isPrimary: false });
  await point(canvas, "pointerdown", 92, 800);
  await point(canvas, "pointerup", 92, 800);
  await click(button("Inspector"));
  await press(button("Inspector"), "Escape");
  assert.equal(button("Inspector").getAttribute("aria-expanded"), "false");
  assert(document.activeElement === canvas);
  assert(button("Delete (1)"));
  await press(canvas, "Escape");
  assert(button("Delete (0)"));
  assert.equal(close.mock.callCount(), 0);
  assert($("dialog#piano-roll-editor[open]"));
  await click(button("Save"));
  assert.equal(saved[0].length, 1);
  assert.equal(saved[0][0].key, 70);
  assert.equal(saved[0][0].startFileTick, 192);
});

test("the selected tab follows the strip after layout, including a change of orientation", async (t) => {
  const { SegmentedControl } = require("../components/ui/SegmentedControl.tsx");
  const observers = new Set();
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      observers.add(this.callback);
    }
    disconnect() {
      observers.delete(this.callback);
    }
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  const view = (value, orientation = "horizontal") =>
    h(SegmentedControl, {
      value,
      orientation,
      onChange() {},
      ariaLabel: "Test tabs",
      options: ["A", "B", "C"].map((label) => ({ label, value: label })),
    });
  const render = await mount(t, view("A"));
  const list = $('[role="tablist"]');
  Object.defineProperties(list, {
    clientWidth: { value: 140 },
    scrollWidth: { value: 250 },
    clientHeight: { value: 100 },
    scrollHeight: { value: 155 },
  });
  list.getBoundingClientRect = () => ({ left: 0, right: 140, top: 10, bottom: 110 });
  button("C").getBoundingClientRect = () => ({ left: 150, right: 210, top: 102, bottom: 136 });
  await render(view("C"));
  assert.equal(list.scrollLeft, 0);
  assert.equal(observers.size, 1);
  observers.forEach((follow) => follow());
  assert.equal(list.scrollLeft, 73);
  await render(view("C", "vertical"));
  assert.equal(list.scrollTop, 0);
  observers.forEach((follow) => follow());
  assert.equal(list.scrollTop, 29);
  assert.equal(list.scrollLeft, 73);
  await render(null);
  assert.equal(observers.size, 0);
});

test("landscape tabs use vertical navigation and keep keyboard focus within the panel switcher", async (t) => {
  const { SegmentedControl } = require("../components/ui/SegmentedControl.tsx");
  function Switcher() {
    const [value, onChange] = useState("Tracks");
    return h(SegmentedControl, {
      value,
      onChange,
      variant: "bar",
      orientation: "vertical",
      ariaLabel: "Workstation panels",
      options: ["Arrange", "Tracks", "Params", "Controls"].map((label) => ({
        label,
        value: label,
      })),
    });
  }
  await mount(t, h(Switcher));
  assert.equal($('[role="tablist"]').getAttribute("aria-orientation"), "vertical");
  await press(button("Tracks"), "ArrowDown");
  assert.equal(document.activeElement, button("Params"));
  assert.equal(button("Params").getAttribute("aria-selected"), "true");
  await press(button("Params"), "ArrowUp");
  assert.equal(document.activeElement, button("Tracks"));
  await press(button("Tracks"), "Home");
  await press(button("Arrange"), "ArrowUp");
  assert.equal(document.activeElement, button("Controls"));
});
