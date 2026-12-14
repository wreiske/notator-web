const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, source, actual } = require("../tools/oracle/live321.cjs");
const expected = require("./fixtures/live321.json");
const {
  LiveTransformSlots,
} = require("../components/dialogs/LiveTransformSlots.tsx");
const { keyRemote } = require("../lib/midi/key-remote.ts");
const { NOTATOR_INPUT_LABELS } = require("../lib/midi/midi-manager.ts");

test("Realtime Transform matches monitored output and reopened 3.21 takes", async () => {
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  for (const [name, plan] of Object.entries(cases)) {
    assert.deepEqual(await actual(plan), expected[name], name);
  }
});
async function setup(t, plan) {
  const d = await openSonDocument(await source(plan));
  t.after(() => d.close());
  return d;
}
test("Each port has two ordered slots and preserves unrelated bits", async (t) => {
  const doc = await setup(t, cases.order);
  const input = doc.inputHandling();
  const n = doc.liveTransformNames();
  assert.equal(n.length, 10);
  assert.deepEqual(n.slice(0, 2), ["Realtime", "Realtime"]);
  input.ports[1].param3 = 8 | 0xc1;
  input.ports[2].param2 = 4 | 0xc2;
  doc.setInputHandling(input);
  const send = (p) => doc.thruProcessMidi(1, 0, p, [0x92, 60, 88]);
  assert.deepEqual(
    [0, 1, 2].map((p) => send(p).transformed[0][1]),
    [36, 30, 72],
  );
  assert.deepEqual(doc.inputHandling(), input);
  const ui = LiveTransformSlots({
    value: input,
    names: n,
    onChange: (v) => {
      assert.equal(v.ports[1].param3, 0xc5);
      assert.equal(input.ports[1].param3, 0xc9);
    },
  });
  const html = renderToStaticMarkup(
    createElement(LiveTransformSlots, {
      value: input,
      names: n,
      onChange() {},
    }),
  );
  assert.equal((html.match(/<select/g) || []).length, 6);
  for (const label of NOTATOR_INPUT_LABELS) assert.ok(html.includes(label));
  const all = [];
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node?.props) return;
    if (node.type === "select") all.push(node.props);
    visit(node.props.children);
  }
  visit(ui);
  assert.deepEqual(
    all.map((x) => x.value),
    [1, 2, 2, 0, 0, 1],
  );
  all[2].onChange({ target: { value: "1" } });
});
test("Data latches belong to input ports, independent of the destination channel or recording", async (t) => {
  const d = await setup(t, cases.latch);
  const i = d.inputHandling();
  for (const p of i.ports) p.param3 = 4;
  d.setInputHandling(i);
  for (const port of [2, 0, 1])
    d.thruProcessMidi(1, 0, port, [0xe0 + port, 0, 70 + port]);
  d.recordStart("fresh", 1, 0);
  d.recordPunchIn(0);
  for (const port of [0, 2, 1]) {
    const out = d.recordIngestMidi(port, 30 + port, [0xc7, 41]);
    assert.deepEqual(out.transformed, [[0xb7, 41, 70 + port]]);
  }
  d.recordCommit();
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => e.data2),
    [70, 71, 72],
  );
});
test("SysEx updates the second input byte before live Transform, except when masked", async (t) => {
  for (const [mask, expected] of [[0, [3, 88]], [8, [31, 43]], [136, [33, 33]]]) {
    const d = await setup(t, { ...cases.latch, mask });
    d.recordStart("fresh", 1, 0);
    d.recordPunchIn(0);
    d.recordIngestMidi(0, 0, [128, 13, 33]);
    const send = (bytes) => d.recordIngestMidi(0, 42, bytes).thru;
    send([240, 125, 54, 67, 80, 93, 106, 119, 5, 18, 31, 44, 247]);
    send([176, 7, 3]);
    assert.deepEqual(send([196, 76])[0].bytes, [180, 76, expected[0]]);
    send([240, 125, 43, 56, 247]);
    send([177, 7, 88]);
    assert.deepEqual(send([195, 78])[0].bytes, [179, 78, expected[1]]);
    d.recordCommit();
    assert.deepEqual(
      d.eventSnapshot(1, 0).events.filter(e => e.status === 11 && e.data1 > 7).map(e => e.data2),
      expected,
    );
  }
});
test("Key Remote and Drop consume generated control events and never retrigger on release", async (t) => {
  for (const [plan, events, cmd] of [
    [
      cases.intoKey,
      [
        [0xb3, 64, 48],
        [0xb3, 64, 0],
      ],
      "Cycle",
    ],
    [
      cases.toDrop,
      [
        [0x94, 62, 90],
        [0x94, 62, 0],
      ],
      "Drop",
    ],
  ]) {
    const d = await setup(t, plan),
      actions = [];
    for (const data of events)
      assert.equal(
        keyRemote(d, d.songFlags(), { data }, (c) => actions.push(c)),
        true,
      );
    assert.deepEqual(actions, [cmd]);
  }
});
test("A generated note pair reaches Step Input before forced channels even when Thru is off", async (t) => {
  const d = await setup(t, cases.copyFixed);
  d.setInputHandling({
    ...d.inputHandling(),
    thruModeByte: 0,
    sysexThru: false,
  });
  const m = d.thruProcessMidi(1, 0, 0, [0x92, 60, 95]);
  assert.deepEqual(m.transformed, [
    [0x92, 60, 95],
    [0x92, 67, 95],
  ]);
  assert.deepEqual(m.thru, []);
  assert.ok(m.recordable);
  const sx = [0xf0, 0x7d, 1, 2, 3, 0xf7];
  assert.equal(d.thruProcessMidi(1, 0, 0, sx).transformed, undefined);
  const i = d.inputHandling();
  i.ports[0].filterMask = 2;
  d.setInputHandling(i);
  assert.equal(d.thruProcessMidi(1, 0, 0, [0x82, 60, 22]).recordable, false);
  assert.equal(d.thruProcessMidi(1, 0, 0, [0x92, 60, 66]).recordable, false);
});
