const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, source, apply } = require("../tools/oracle/fast321.cjs");
const {
  fastSummary,
  fastKey,
  fastSource,
} = require("../lib/notator/fast-events.ts");
const expected = require("./fixtures/fast321.json");

test("3.21 Fast Transform, Delete and Keep reproduce the saved tracks at both resolutions", async () => {
  assert.equal(Object.keys(expected).length, 89);
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  let count = 0;
  for (const [name, plan] of Object.entries(cases)) {
    const { bytes, events } = await apply(plan);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      expected[name],
      name,
    );
    count += events;
  }
  assert.equal(count, 1325);
});
test("T advances through identical values, skips releases and keeps the last meaningful Undo", async (t) => {
  const d = await openSonDocument(await source(cases["note-data1-next"]));
  t.after(() => d.close());
  const before = d.eventSnapshot(1, 0),
    ev = before.events;
  const info = fastSummary(ev[0], ev);
  assert.ok(fastSource(ev[0]));
  assert.equal(fastSource(ev[2]), false);
  assert.equal(fastSource(ev[5]), false);
  assert.equal(info.group, "C3");
  assert.equal(info.following, 4);
  assert.equal(info.matches, 2);
  assert.equal(info.others, 3);
  assert.equal(info.fields.length, "Length");
  const apply = (index) =>
    d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), {
      kind: "fast",
      index,
      field: "data1",
      action: "next",
    });
  assert.equal(apply(0), 3);
  const a = d.eventSnapshot(1, 0);
  assert.equal(a.events[3].data1, 60);
  assert.equal(a.events[5].data1, 60);
  assert.equal(a.events[5].data2, 0);
  assert.deepEqual(a.events[1], ev[1]);
  assert.equal(apply(3), 6);
  const b = d.eventSnapshot(1, 0);
  assert.equal(b.revision, a.revision);
  d.applyEventEdit(1, 0, b, { kind: "undo" });
  assert.deepEqual(d.eventSnapshot(1, 0).events, ev);
});
test("Fast shortcuts preserve browser shortcuts and map the 3.21 modifier combinations", () => {
  const t = { key: "t", code: "KeyT" };
  assert.equal(fastKey(t), "next");
  assert.equal(fastKey({ ...t, metaKey: true }), undefined);
  assert.equal(fastKey({ ...t, ctrlKey: true }), undefined);
  assert.equal(fastKey({ ...t, repeat: true }), undefined);
  assert.equal(fastKey({ ...t, shiftKey: true }), "all");
  assert.equal(
    fastKey({ ...t, shiftKey: true, altKey: true, key: "ˇ" }),
    "all",
  );
  assert.equal(fastKey({ key: "Delete" }), undefined);
  assert.equal(fastKey({ key: "Delete", shiftKey: true }), "delete");
  assert.equal(
    fastKey({ key: "Delete", shiftKey: true, altKey: true }),
    "keep",
  );
  const cmds = [
    { index: 0, status: 7, data1: 7, movable: true },
    { index: 1, status: 7, data1: 120, movable: false },
  ];
  const summary = fastSummary(cmds[0], cmds);
  assert.equal(summary.group, "P_USER 7");
  assert.ok(summary.protectedCommands);
});
