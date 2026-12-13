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
  return async (next) =>
    act(async () => {
      root.render(next);
    });
}
test.after(() => window.close());

module.exports = {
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
};
