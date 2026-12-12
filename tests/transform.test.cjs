const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, source } = require("../tools/oracle/fast321.cjs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  TransformDialog,
} = require("../components/dialogs/TransformDialog.tsx");
const {
  MatchFields,
  ResultFields,
  OperationFields,
  ScopeFields,
} = require("../components/dialogs/TransformFields.tsx");
const {
  condition,
  factoryModel,
  slotLabel,
  openPreset,
  template,
  examples,
  describeSample,
  reviewWarnings,
} = require("../lib/notator/transform.ts");
const target = {
  pattern: 1,
  track: 0,
  ppq: 384,
  left: 0,
  right: 1536,
  fromLocators: true,
  initialTab: "data",
  transform: "transform",
};
async function setup(t) {
  const song = await openSonDocument(await source(cases["note-data1-all-hi"]));
  t.after(() => song.close());
  return song;
}
function build(d, i = 0, extra = {}) {
  return {
    base: d.transformBank(1, 0).revision,
    preset: template(i, target),
    index: 3,
    seed: 987654,
    action: "apply",
    ...extra,
  };
}
function run(d, cmd, track = 0) {
  const before = d.toBytes();
  const p = d.transformEdit(1, track, cmd);
  assert.deepEqual(d.toBytes(), before);
  const saved = d.transformEdit(1, track, cmd, p.revision);
  assert.deepEqual(p, saved);
  return p;
}
const options = {
  fromPattern: 1,
  toPattern: 2,
  includeMuted: false,
  allChannels: false,
};
const params = (d, p, t) =>
  d
    .songData()
    .patterns.find((v) => v.index === p)
    .tracks.find((x) => x.trackIndex === t).params;
test("A named Transform set, original attacks and linked releases survive saving, undo and redo", async (t) => {
  const d = await setup(t),
    before = d.toBytes();
  const b = d.transformBank(1, 0);
  assert.equal(b.ppq, 384);
  assert.equal(b.sets.length, 11);
  assert.ok(b.canStore);
  assert.deepEqual(b.sets[0].model, factoryModel());
  const e = build(d, 0, { action: "both" });
  e.preset.name = "Höhe → Oktave";
  const p = run(d, e);
  assert.deepEqual(
    p.tracks.map((s) => s.slot),
    [32],
  );
  assert.equal(p.matched, 5);
  assert.ok(p.stored);
  const [s] = p.tracks[0].examples;
  assert.equal(s.before.data1, 60);
  assert.equal(s.after.data1, 72);
  assert.equal(s.before.length, s.after.length);
  assert.match(describeSample(s.before), /C3/);
  const out = d.toBytes(),
    copy = await openSonDocument(out);
  t.after(() => copy.close());
  assert.deepEqual(copy.transformBank(1, 0).sets[3], e.preset);
  assert.deepEqual(
    copy.pianoRoll(1, 0).notes.map((n) => n.key),
    [72, 74, 72, 81, 57],
  );
  assert.equal(copy.eventSnapshot(1, 0).events[2].data2, 28);
  assert.equal(copy.eventSnapshot(1, 0).events[2].data1, 72);
  assert.deepEqual(d.transformHistory(), {
    slot: 32,
    stored: true,
    tracks: 1,
    redo: false,
  });
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), before);
  assert.ok(d.transformHistory().redo);
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), out);
});
test("Pattern ranges honor track channels and mute flags, skip links and undo the entire transaction", async (t) => {
  const d = await setup(t);
  assert.equal(d.copyTrackToPattern(1, 0, 2), 0);
  assert.equal(d.copyTrackToPattern(1, 0, 2), 1);
  assert.equal(d.copyTrackToPattern(1, 0, 2), 2);
  assert.equal(d.copyTrackToPattern(1, 0, 3), 0);
  d.setTrackParams(2, 1, { ...params(d, 2, 1), muted: true });
  d.setTrackParams(2, 2, { ...params(d, 2, 2), channel: 7 });
  d.createTrack(1, 1);
  d.setTrackParams(1, 1, { ...params(d, 1, 1), ghostOf: 32 });
  const original = d.toBytes();
  assert.equal(d.transformBank(1, 1).slot, 32);
  const multi = build(d, 0, { range: options });
  const first = run(d, multi);
  assert.deepEqual(
    first.tracks.map((t) => t.slot),
    [32, 48],
  );
  assert.equal(first.skippedLinks, 1);
  assert.equal(d.pianoRoll(2, 0).notes[0].key, 72);
  assert.equal(d.pianoRoll(2, 1).notes[0].key, 60);
  assert.equal(d.pianoRoll(2, 2).notes[0].key, 60);
  assert.equal(d.pianoRoll(3, 0).notes[0].key, 60);
  assert.equal(params(d, 1, 1).ghostOf, 32);
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), original);
  const every = run(
    d,
    build(d, 3, {
      range: { ...options, includeMuted: true, allChannels: true },
      action: "both",
    }),
  );
  assert.deepEqual(
    every.tracks.map((t) => t.slot),
    [32, 48, 49, 50],
  );
  for (const row of every.tracks) {
    assert.equal(row.attacksAfter, row.attacksBefore * 2);
  }
  assert.equal(d.pianoRoll(2, 1).notes.length, 10);
  assert.equal(d.transformHistory().tracks, 4);
  const out = d.toBytes();
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), original);
  assert.ok(d.undoTransform());
  assert.deepEqual(d.toBytes(), out);
});
test("Only the reviewed output and requested operation can commit, and a subsequent edit invalidates Undo", async (t) => {
  const d = await setup(t),
    original = d.toBytes(),
    c = build(d, 5);
  const p = d.transformEdit(1, 0, c);
  assert.deepEqual(p, d.transformEdit(1, 0, c));
  for (const v of [
    { ...c, seed: 45 },
    { ...c, action: "both" },
    { ...c, range: options },
    { ...c, index: 2 },
  ]) {
    assert.throws(() => d.transformEdit(1, 0, v, p.revision), /changed/);
  }
  assert.deepEqual(original, d.toBytes());
  d.renameTrack(1, 0, "LATER");
  assert.throws(() => d.transformEdit(1, 0, c, p.revision), /changed/);
  assert.equal(d.transformHistory(), undefined);
  const edit = build(d, 5);
  const edited = run(d, edit);
  assert.ok(edited.tracks[0].examples.length);
  d.renameTrack(1, 0, "LAST");
  const later = d.toBytes();
  assert.equal(d.transformHistory(), undefined);
  assert.equal(d.undoTransform(), false);
  assert.deepEqual(d.toBytes(), later);
});
test("Keep C3 keeps all other event types, stored-only preserves events and source links resolve once", async (t) => {
  const d = await setup(t);
  d.createTrack(1, 1);
  d.setTrackParams(1, 1, { ...params(d, 1, 1), ghostOf: 32 });
  const first = d.eventSnapshot(1, 0).events;
  const p = run(d, build(d, 6, { action: "store" }));
  assert.equal(p.tracks.length, 0);
  assert.ok(p.stored);
  assert.deepEqual(d.eventSnapshot(1, 0).events, first);
  const bank = d.transformBank(1, 1);
  const draft = openPreset(bank, true);
  assert.equal(draft.index, 3);
  const cmd = build(d, 6);
  const removed = run(d, cmd, 1);
  assert.deepEqual(
    removed.tracks.map((t) => [t.slot, t.matched, t.after]),
    [[32, 3, 9]],
  );
  assert.equal(removed.tracks[0].examples[0].after, undefined);
  assert.ok(reviewWarnings(cmd, removed)[0].includes("6 event"));
  assert.deepEqual(
    d.pianoRoll(1, 0).notes.map((n) => n.key),
    [60, 60],
  );
  assert.equal(
    d.eventSnapshot(1, 0).events.filter((e) => e.status === 11).length,
    5,
  );
  assert.equal(params(d, 1, 1).ghostOf, 32);
});
test("Boundary requests fail before changing any track or preset", async (t) => {
  const d = await setup(t),
    before = d.toBytes();
  for (const [settings, msg] of [
    [{ mode: 9 }, /Choose/],
    [{ process: 6 }, /processing/],
    [{ resultChannel: 16 }, /channel/],
    [{ process: 5, opAdd: true, add: -7681 }, /end the track/],
    [{ process: 2, opAdd: true, add: 2000, opMap: true }, /cannot be applied/],
    [{ resultStatus: 240 }, /Exclusive/],
  ]) {
    const op = build(d, 0, { action: "both" });
    Object.assign(op.preset.model, settings);
    assert.throws(() => d.transformEdit(1, 0, op), msg);
  }
  assert.throws(
    () =>
      d.transformEdit(
        1,
        0,
        build(d, 0, { range: { ...options, toPattern: 100 } }),
      ),
    /pattern range/,
  );
  assert.deepEqual(d.toBytes(), before);
});
test("All built-in starting points and filters render without writing the document", async (t) => {
  const d = await setup(t),
    before = d.toBytes();
  const render = (component, props) =>
    renderToStaticMarkup(createElement(component, props));
  const props = { target, doc: d, onApply: () => {}, onClose: () => {} };
  const markup = render(TransformDialog, props);
  assert.match(markup, /Multiple tracks/);
  assert.match(markup, /10 · Transform/);
  assert.match(markup, /Preview/);
  assert.match(
    render(TransformDialog, {
      ...props,
      target: { ...target, transform: "delete-keep-events" },
    }),
    /Remove matches/,
  );
  assert.equal(slotLabel(32), "P1 · T1");
  for (let i = 0; i < examples.length; i++) {
    const edit = build(d, i);
    const preview = d.transformEdit(1, 0, edit);
    assert.ok(preview.revision);
    const fields = { target, model: edit.preset.model, update: () => {} };
    for (const v of [MatchFields, ResultFields, OperationFields])
      assert.match(render(v, fields), /<select/);
  }
  assert.match(
    render(ScopeFields, {
      value: options,
      channel: 1,
      pattern: 1,
      onChange: () => {},
    }),
    /Include muted/,
  );
  assert.deepEqual(
    condition(factoryModel(), "position", "inside", target).position,
    [0, 1536],
  );
  assert.deepEqual(
    condition(factoryModel(), "channel", "outside", target).channel,
    [0, 16],
  );
  assert.deepEqual(before, d.toBytes());
});
