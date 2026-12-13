// Isolated React interactions. No server or browser is required.
// All media, navigation and network resources in these tests are local doubles.
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
require("./register.cjs");
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "https://example.invalid/" });
const { window } = dom;
const { document } = window;
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "HTMLDetailsElement",
  "CustomEvent",
  "self",
  "MouseEvent",
  "Event",
  "HTMLInputElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
]) {
  globalThis[key] = window[key];
}
window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
window.HTMLElement.prototype.scrollTo = window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = async () => {
  throw Error("Unexpected request");
};

const { act, createElement: h } = require("react");
const { createRoot } = require("react-dom/client");
const { Listen } = require("../components/site/Listen.tsx");
const { GuideList } = require("../components/site/GuideList.tsx");
const { DemoMix, LoopLab, GrooveLab } = require("../components/site/Audition.tsx");
const { HistoryExample, SelectExample, ScoreDemo } = require("../components/site/TourDemos.tsx");
const { Checklist } = require("../components/site/Checklist.tsx");
const { guideCards } = require("../lib/site/guides.ts");
const { checkCount } = require("../lib/site/checklist.ts");
const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const button = (name) =>
  all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === name);
const click = async (node) => {
  assert(node, "control missing");
  await act(() => node.click());
};
const press = async (node, key, opts) =>
  act(() => {
    node.dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }),
    );
  });
const setValue = async (node, value) =>
  act(() => {
    const proto = Object.getPrototypeOf(node);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
    node.dispatchEvent(
      new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
    );
  });
async function mount(t, item) {
  const root = createRoot($("#root"));
  t.after(() => act(() => root.unmount()));
  await act(async () => {
    root.render(item);
  });
}
test.after(() => window.close());

test("the directory combines topic and keyword filters and recovers from an empty result", async (t) => {
  await mount(t, h(GuideList, { items: guideCards }));
  assert.equal(all(".nt-catalog li").length, guideCards.length);
  await click(button("MIDI & hardware"));
  const input = $("input");
  await setValue(input, "HR16");
  assert(all(".nt-catalog a").some((a) => a.pathname === "/guides/hr16"));
  await click(button("Scores"));
  assert.equal(all(".nt-catalog a").length, 0);
  await click(button("Show all guides"));
  assert.equal(document.activeElement, input);
  assert.equal(all(".nt-catalog li").length, guideCards.length);
});

test("the compatibility directory filters by status and device without losing access to the full list", async (t) => {
  await mount(t, h(Checklist));
  assert.equal(all(".nt-register li").length, checkCount);
  await click(button("Unverified"));
  assert(all(".nt-register li").every((li) => li.querySelector(".nt-open")));
  await setValue($("input"), "Kawai");
  assert(!$(".nt-register"));
  await click(button("Show all checks"));
  await setValue($("input"), "K-1");
  assert.equal($(".nt-register h3 a").textContent.startsWith("Kawai"), true);
  await click(button("Clear checklist search"));
  assert.equal(all(".nt-register li").length, checkCount);
});

test("a deep link from search reveals a check hidden by the current filter", async (t) => {
  await mount(t, h(Checklist));
  await click(button("Unverified"));
  const id = "check-midi-clock-input";
  assert.equal(document.getElementById(id), null);
  const queued = [];
  globalThis.requestAnimationFrame = (fn) => queued.push(fn);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
  });
  await act(() => {
    window.dispatchEvent(new window.CustomEvent("notator:find", { detail: id }));
  });
  assert.equal(queued.length, 1);
  queued[0]();
  const row = document.getElementById(id);
  assert.equal(row.querySelector(".nt-result-link").hash, "#" + id);
  assert.equal(all(".nt-register li").length, checkCount);
});

test("keyboard search loads public data on demand and returns focus to the trigger", async (t) => {
  const { PathnameContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { Header } = require("../components/site/Header.tsx");
  const { AuthProvider } = require("../lib/auth/AuthContext.tsx");
  const { searchIndex } = require("../lib/site/discovery.ts");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(url);
    return Response.json(searchIndex());
  });
  await mount(t, h(PathnameContext.Provider, { value: "/" }, h(AuthProvider, null, h(Header))));
  const trigger = button("Search site");
  assert.deepEqual(requests, []);
  await click(button("Open menu"));
  assert(!$(".nt-mini-nav").hidden);
  await press(window, "Escape");
  assert($(".nt-mini-nav").hidden);
  await press(window, "k", { ctrlKey: true });
  const input = $('[role="combobox"]');
  assert.equal(document.activeElement, input);
  assert.deepEqual(requests, ["/site-search.json"]);
  await setValue(input, "recover files");
  assert.equal($('[aria-selected="true"]').pathname, "/guides/recover-damaged-songs");
  const first = input.getAttribute("aria-activedescendant");
  await press(input, "ArrowUp");
  assert.notEqual(input.getAttribute("aria-activedescendant"), first);
  await press(input, "ArrowDown");
  assert.equal(input.getAttribute("aria-activedescendant"), first);
  await click(button("Close search"));
  assert.equal($("dialog"), null);
  assert.equal(document.activeElement, trigger);
});

test("the public sign-in button opens the original email form outside editorial styles", async (t) => {
  const { PathnameContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { Header } = require("../components/site/Header.tsx");
  const { AuthProvider } = require("../lib/auth/AuthContext.tsx");
  await mount(
    t,
    h(
      PathnameContext.Provider,
      { value: "/" },
      h(AuthProvider, null, h("div", { className: "nt-site" }, h(Header))),
    ),
  );
  await click($("#login-trigger-btn"));
  assert($("#login-modal").open);
  assert.equal($(".nt-site #login-modal"), null);
  assert.equal(document.activeElement, $("#login-email-input"));
  await setValue($("#login-email-input"), "test@example.invalid");
  await click(button("I already have a code"));
  assert.equal(document.activeElement, $("#login-otp-input"));
  await click($("#login-close-btn"));
  assert.equal($("#login-modal"), null);
});

test("preview seeking before metadata, playback, song changes and mute all use the selected audio", async (t) => {
  const media = window.HTMLMediaElement.prototype;
  let paused = true;
  t.mock.method(media, "load", () => {});
  t.mock.method(media, "pause", function () {
    paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  t.mock.method(media, "play", async function () {
    paused = false;
    this.dispatchEvent(new Event("playing"));
  });
  await mount(t, h(Listen));
  const audio = $("audio");
  Object.defineProperty(audio, "paused", { get: () => paused });
  assert.equal(audio.preload, "none");
  await setValue($('input[type="range"]'), "6.5");
  await act(() => {
    audio.dispatchEvent(new Event("loadedmetadata"));
  });
  assert.equal(audio.currentTime, 6.5);
  await click($(".nt-play"));
  assert.match($(".nt-play").ariaLabel, /Pause preview/);
  await click(button("Next demo"));
  assert.match(audio.src, /saving02\.mp3$/);
  assert.equal($(".nt-in-player").search, "?demo=saving02");
  assert.equal(paused, false);
  await click(button("Mute preview"));
  assert(audio.muted);
  await click($(".nt-play"));
  await setValue($("select"), "2");
  assert.equal(paused, true);
  assert.match(audio.src, /savingrc\.mp3$/);
  await click(button("Next demo"));
  assert.match(audio.src, /alexa\.mp3$/);
  await click(button("Previous demo"));
  assert.match(audio.src, /savingrc\.mp3$/);
});

test("the mixer starts stems together, isolates and restores channels, then releases audio on exit", async (t) => {
  const downloads = [],
    starts = [],
    volume = [];
  let closed = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    downloads.push(url);
    return new Response(new Uint8Array(2));
  });
  globalThis.AudioContext = class {
    currentTime = 1;
    state = "running";
    async resume() {}
    async close() {
      closed++;
      this.state = "closed";
    }
    async decodeAudioData() {
      return { duration: 10.32 };
    }
    createBufferSource() {
      return { connect: (x) => x, start: (s) => starts.push(s) };
    }
    createGain() {
      const gain = {
        value: 1,
        setTargetAtTime(v) {
          this.value = v;
        },
      };
      volume.push(gain);
      return { gain, connect() {} };
    }
  };
  await mount(t, h(DemoMix));
  assert.equal(downloads.length, 0);
  await click(button("Mute Keys"));
  await click(button("Play four-bar mix"));
  assert.deepEqual(starts, [1.04, 1.04, 1.04, 1.04]);
  assert.equal(downloads.length, 4);
  assert.deepEqual(
    volume.map((v) => v.value),
    [1, 1, 1, 0],
  );
  await click(button("Solo Bass"));
  assert.deepEqual(
    volume.map((v) => v.value),
    [0, 1, 0, 0],
  );
  await click(button("Reset mix"));
  assert.deepEqual(
    volume.map((v) => v.value),
    [1, 1, 1, 1],
  );
  await act(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
  assert.equal(closed, 1);
  assert(button("Play four-bar mix"));
});

test("a cancelled mixer load cannot start playback after the promises resolve", async (t) => {
  let resume;
  const ready = new Promise((r) => {
    resume = r;
  });
  t.mock.method(globalThis, "fetch", () => ready.then(() => new Response(new Uint8Array(2))));
  let played = 0;
  globalThis.AudioContext = class {
    async resume() {}
    async close() {}
    async decodeAudioData() {
      return { duration: 10 };
    }
    createBufferSource() {
      played++;
    }
  };
  await mount(t, h(DemoMix));
  await click(button("Play four-bar mix"));
  await click(button("Cancel four-bar mix"));
  await act(async () => {
    resume();
    await ready;
  });
  assert.equal(played, 0);
  assert(button("Play four-bar mix"));
});

test("interactive lessons change local examples without cloud writes or device access", async (t) => {
  await mount(
    t,
    h(
      "main",
      null,
      h(HistoryExample),
      h(ScoreDemo),
      h(SelectExample, { device: true }),
      h(GrooveLab),
      h(LoopLab),
    ),
  );
  await click(button("Restore example revision 2"));
  assert.equal($(".nt-history li b").textContent, "r4");
  assert.match($(".nt-history li").textContent, /Added a bass/);
  await click(button("Reset example"));
  assert.equal(all(".nt-history li").length, 3);
  await click(button("U-20"));
  assert.equal($(".nt-choice a").pathname, "/guides/roland-u20");
  await click(button("Quintuplets"));
  assert.match($("img").src, /pattern-8\.svg$/);
  await click(button("16 E"));
  assert.match($(".nt-groove-lab .nt-console-foot").textContent, /16 ticks/);
  await click(button("Beat 2"));
  assert.equal(all(".nt-repeats [data-on=true]").length, 12);
  await click(button("Reset loop"));
  assert.equal(all(".nt-repeats [data-on=true]").length, 16);
});
