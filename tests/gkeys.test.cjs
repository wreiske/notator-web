const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, actual, source } = require("../tools/oracle/gkeys321.cjs");
const { digest } = require("../tools/oracle/single321.cjs");
const expected = require("./fixtures/gkeys321.json");
const {
  timingScope,
  initialTiming,
  recalledTiming,
  rememberTiming,
} = require("../lib/notator/timing.ts");
const {
  GrooveDesignDialog,
} = require("../components/dialogs/GrooveDesignDialog.tsx");
const { historyNotice } = require("../lib/notator/transform.ts");

async function fixture(t, p = {}) {
  const d = await openSonDocument(await source({ hi: false, ...p }));
  t.after(() => d.close());
  return d;
}
test("272 panel gestures, timing shortcuts and repeated dynamics match 3.21", async () => {
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  assert.equal(Object.keys(expected).length, 272);
  for (const [name, p] of Object.entries(cases))
    assert.equal(digest(await actual(p)), expected[name], name);
});

const grid = { kind: "quantize", index: 4, mode: 1, range: 48, strength: 100 };
test("modifier scopes match the physical channel and bank, including muted parts and recording defaults", async (t) => {
  const d = await fixture(t, { variant: "upper" });
  const bytes = d.toBytes();
  for (const [shiftKey, altKey, slots] of [
    [false, false, [32]],
    [true, false, [32, 33, 34, 35, 37]],
    [false, true, [32, 33, 37]],
    [true, true, [32, 33, 37, 48, 69]],
  ]) {
    const scope = timingScope({ shiftKey, altKey });
    const report = d.patternTiming(1, 0, scope, grid);
    const targets = report.group?.targets;
    if (scope === "track") assert.equal(targets, undefined);
    else {
      assert.deepEqual(
        targets.map((t) => t.slot),
        slots,
      );
      assert.equal(targets.find((t) => t.slot === 37).muted, true);
      assert.equal(report.group.emptyDefault, scope === "pattern");
      assert.deepEqual(report.group.noteSlots, slots);
      assert.equal(report.group.damaged, 0);
    }
    assert.deepEqual(d.toBytes(), bytes);
    assert.equal(d.transformHistory(), undefined);
  }
  const g = d.patternTiming(1, 0, "pattern", grid);
  d.patternTiming(1, 0, "pattern", grid, g.revision);
  d.createTrack(5, 2);
  const actual = d
    .songData()
    .patterns.find((p) => p.index === 5)
    ?.tracks.find((t) => t.trackIndex === 2);
  assert.equal(actual.params.quantize, 4);
  assert.equal(d.transformHistory(), undefined);
  assert.ok(!d.undoTransform());
});

test("pattern preview and one Undo cover the gesture, including shared setup values, without clobbering edits", async (t) => {
  const d = await fixture(t, { variant: "ghost" });
  const edit = (cmd, rev) => d.patternTiming(1, 0, "pattern", cmd, rev);
  const cmd = {
    kind: "groove",
    index: 1,
    template: { ...d.userGrooves()[0], strength: 55 },
  };
  const stale = edit(cmd);
  d.renameTrack(3, 5, "After");
  const original = d.toBytes();
  assert.throws(() => edit(cmd, stale.revision), /changed/);
  const preview = edit(cmd);
  assert.ok(preview.group.targets.find((t) => t.slot === 33).linked);
  assert.ok(!preview.group.noteSlots.includes(33));
  assert.throws(() => edit({ ...cmd, index: -6 }, preview.revision), /changed/);
  assert.deepEqual(d.toBytes(), original);
  const result = edit(cmd, preview.revision);
  assert.deepEqual(result, preview);
  const bytes = d.toBytes();
  assert.notDeepEqual(bytes, original);
  assert.equal(d.userGrooves()[0].strength, 55);
  const h = d.transformHistory();
  assert.match(historyNotice(h), /Undid timing/);
  assert.deepEqual(h.noteSlots, preview.group.noteSlots);
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), original);
  assert.match(historyNotice(d.transformHistory()), /Reapplied timing/);
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), bytes);
  d.renameTrack(2, 0, "new");
  assert.equal(d.transformHistory(), undefined);
  const saved = d.toBytes();
  assert.ok(!d.undoTransform());
  assert.deepEqual(saved, d.toBytes());
});

test("the main-screen Fix resets offsets without moving an event and keeps its backup across Q", async (t) => {
  const d = await fixture(t, { prior: "grid" });
  const original = d.pianoRoll(1, 0);
  d.renameTrack(1, 0, "*Track");
  const before = d.eventList(1, 0);
  const fix = { kind: "fix" };
  const report = d.timingEdit(1, 0, fix);
  assert.deepEqual(report.changes, []);
  assert.ok(report.fixed > 0);
  d.timingEdit(1, 0, fix, report.revision);
  assert.deepEqual(d.eventList(1, 0), before);
  assert.equal(d.songData().tracks[0].name, "*Fixed");
  const off = { ...grid, index: 10 };
  d.patternTiming(
    1,
    0,
    "track",
    off,
    d.patternTiming(1, 0, "track", off).revision,
  );
  assert.deepEqual(d.pianoRoll(1, 0).notes, original.notes);
  assert.equal(d.undoTrack(), 32);
  assert.equal(d.songData().tracks[0].name, "*Undo*");
  assert.equal(d.songData().tracks[0].params.quantize, 4);
});

test("controller moves trigger full scheduling while group previews reject unreviewable edits", async (t) => {
  const d = await fixture(t);
  const before = d.toBytes(),
    report = d.patternTiming(1, 0, "pattern", { ...grid, mode: 5 });
  assert.equal(report.group.noteSlots, undefined);
  for (const cmd of [
    { kind: "fix" },
    { kind: "humanize", seed: 1234, amount: 3 },
    { kind: "dynamic", index: 1, template: d.userGrooves()[0] },
    {
      kind: "groove",
      index: 3,
      template: { ...d.userGrooves()[0], pattern: 75 },
    },
    { ...grid, index: 26 },
  ])
    assert.throws(() => d.patternTiming(1, 0, "pattern", cmd));
  assert.deepEqual(d.toBytes(), before);
});

test("Q and G remember non-off choices independently and V requires a selected user groove", async (t) => {
  const d = await fixture(t);
  const memory = initialTiming();
  const key = (k) =>
    recalledTiming(d, memory, k, 1, d.songData().tracks[0].params);
  assert.equal(key("q").index, 11);
  assert.equal(key("g").index, -2);
  rememberTiming(memory, grid);
  rememberTiming(memory, { kind: "groove", index: 1 });
  rememberTiming(memory, { ...grid, index: 10 });
  rememberTiming(memory, { kind: "groove", index: 0 });
  assert.equal(key("q").index, 4);
  assert.equal(key("g").index, 1);
  assert.throws(() => key("v"), /user groove/);
});

test("Groove Design spells out the affected tracks and future defaults before applying a Shift gesture", async (t) => {
  const d = await fixture(t);
  const bytes = d.toBytes();
  const html = renderToStaticMarkup(
    createElement(GrooveDesignDialog, {
      open: true,
      doc: d,
      song: d.songData(),
      patternIndex: 1,
      selectedTrack: 0,
      initialTab: "preset",
      initialIndex: -2,
      initialScope: "pattern",
      onDocumentMutated() {},
      onClose() {},
    }),
  );
  assert.match(html, /shared default for future recordings/);
  assert.match(html, /Apply to group/);
  assert.match(html, /5 tracks/);
  assert.match(html, /P1T5/);
  assert.deepEqual(d.toBytes(), bytes);
});
