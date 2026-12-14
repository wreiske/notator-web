const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { keyRemote, remotePitch, remoteDisplayQueue } = require("../lib/midi/key-remote.ts");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
const {
  KeyRemoteSettings,
} = require("../components/dialogs/KeyRemoteSettings.tsx");
test("display polls latch one remote key and pedal independently and Stop cancels pending work", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setSongFlags({ ...doc.songFlags(), midiRemoteControl: true, remoteBasicNote: 36, dropControlCc: 65 });
  const flags = doc.songFlags(), actions = [];
  let id = 0;
  const jobs = new Map();
  const q = remoteDisplayQueue(cmd => actions.push(cmd), fn => {
    jobs.set(++id, fn);
    return id;
  }, n => jobs.delete(n));
  const frame = () => {
    const calls = [...jobs.values()];
    jobs.clear();
    calls.forEach(cb => cb());
  };
  const send = data => assert.ok(keyRemote(doc, flags, { data }, q.press));
  send([0xb4, 65, 90]);
  send([0xb4, 65, 0]);
  send([0x90, 36, 100]);
  frame();
  send([0x90, 39, 100]);
  send([0x80, 39, 40]);
  assert.deepEqual(actions, []);
  frame();
  assert.deepEqual(actions, ["Punch", "Drop"]);
  send([0x90, 42, 100]);
  frame();
  send([0x90, 38, 90]);
  assert.equal(jobs.size, 0);
  assert.deepEqual(actions, ["Punch", "Drop", "Stop"]);
  send([0x90, 37, 90]);
  q.clear();
  frame();
  frame();
  assert.equal(actions.length, 3);
  const html = renderToStaticMarkup(createElement(KeyRemoteSettings, {
    flags, polling: true, onChange() {}, onPollingChange() {},
  }));
  assert.match(html, /Display polls/);
  assert.match(html, /Early notes can miss Punch/);
});

test("Key Remote stores the Basic Note and Drop controller and consumes both releases", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setSongFlags({
    ...d.songFlags(),
    midiRemoteControl: true,
    remoteBasicNote: 48,
    dropControlCc: 68,
  });
  const bytes = d.toBytes();
  assert.deepEqual([...bytes.slice(0x373, 0x375)], [48, 68]);
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  const flags = doc.songFlags();
  const actions = [];
  const key = (data, port = 0) =>
    keyRemote(doc, flags, { data, port }, (cmd) => actions.push(cmd));
  for (let i = 0; i < 11; i++) {
    assert.equal(key([0x9f, 48 + i, 1], i % 3), true);
    assert.equal(key([0x8f, 48 + i, 49], i % 3), true);
    assert.equal(key([0x9f, 48 + i, 0], i % 3), true);
  }
  assert.equal(key([0xb8, 68, 1]), true);
  assert.equal(key([0xb8, 68, 0]), true);
  assert.equal(key([0xb8, 65, 100]), false);
  for (const pitch of [0, 6, 36, 47, 59, 61])
    assert.equal(key([0x90, pitch, 109]), false);
  assert.deepEqual(actions, [
    "Start",
    "Record",
    "Stop",
    "Punch",
    "Continue",
    "Rewind",
    "Drop",
    "Forward",
    "Previous track",
    "Cycle",
    "Next track",
    "Drop",
  ]);
  const html = renderToStaticMarkup(
    createElement(KeyRemoteSettings, { flags, onChange() {} }),
  );
  assert.equal(remotePitch(36), "C1");
  assert.ok(html.includes("C2"));
  for (const label of actions) assert.ok(html.includes(label));
  const input = doc.inputHandling();
  input.ports[1].filterMask = 10;
  doc.setInputHandling(input);
  const count = actions.length;
  assert.ok(key([0x90, 48, 127], 1));
  assert.ok(key([0xb0, 68, 127], 1));
  assert.equal(actions.length, count);
  doc.recordStart("fresh", 1, 1);
  for (const data of [
    [0x90, 49, 80],
    [0x80, 49, 12],
    [0xb1, 68, 75],
    [0xb1, 68, 0],
  ]) {
    const r = doc.recordIngestMidi(0, 0, data);
    assert.equal(r.recordable, false);
    assert.deepEqual(r.thru, []);
  }
  doc.recordIngestMidi(0, 96, [0x95, 80, 100]);
  doc.recordIngestMidi(0, 144, [0x85, 80, 43]);
  doc.recordCommit();
  const tr = doc.songData().patterns[1].tracks[0];
  assert.equal(tr.trackIndex, 1);
  assert.equal(tr.params.channel, 1);
  assert.deepEqual(
    doc.eventList(1, 1).map((e) => e.channel),
    [5, 5],
  );
  assert.deepEqual(tr.playedChannels, [0, 0]);
  assert.deepEqual(
    tr.played.map((e) => e.velocity),
    [100, 43],
  );
  doc.setSongFlags({ ...flags, midiRemoteControl: false });
  assert.ok(doc.thruProcessMidi(1, 1, 0, [0x90, 49, 127]).recordable);
  assert.ok(doc.thruProcessMidi(1, 1, 0, [0xb1, 68, 80]).recordable);
});
