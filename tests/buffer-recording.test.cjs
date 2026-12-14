const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  livePlaybackSource,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  monitorPerformance,
  recoverPerformance,
  emptySlots,
} = require("../lib/playback/buffer.ts");
const { setup } = require("./playback-fixture.cjs");

async function fixture(t, cycle = false) {
  const run = setup(t, [[]]);
  const doc = await newSonDocument();
  doc.setHiRes1536(true);
  doc.setArrangeMode(false);
  doc.setSongFlags({ ...doc.songFlags(), tracks32PerPattern: true });
  doc.setTransport({
    ...doc.songData().transport,
    cycle,
    leftLocator: 0,
    rightLocator: 384,
    countInTicks: 0,
    playClick: false,
    midiClick: false,
  });
  doc.setInputHandling({
    ...doc.inputHandling(),
    thruModeByte: 255,
    sysexThru: true,
  });
  doc.setTrackNotes(1, 0, [{ start: 1, end: 3200, key: 31, velocity: 83 }]);
  doc.createTrack(1, 1);
  doc.renameTrack(1, 1, "READY");
  const song = doc.playerSong();
  const { engine } = run;
  const outputs = [];
  const updates = [];
  engine.loadSong(
    song,
    livePlaybackSource(() => doc),
  );
  engine.setClassicCycle(false);
  engine.setCallbacks({ onBufferReset: () => doc.bufferClear() });
  t.mock.method(engine, "liveMessage", (bytes, port) =>
    outputs.push({ bytes, port }),
  );
  t.after(() => {
    engine.setCallbacks({});
    doc.close();
  });
  const send = (bytes, timestamp, monitor = true, listen = true) =>
    monitorPerformance(
      engine,
      doc,
      song,
      1,
      0,
      bytes,
      0,
      timestamp,
      monitor,
      listen,
      (state) => updates.push(state),
    );
  const keep = (slot) => recoverPerformance(engine, doc, song, slot);
  return { ...run, doc, song, outputs, updates, send, keep };
}

test("buffered dumps require an opt-in, keep complete payloads and are never echoed at recovery", async t => {
  const { doc, engine, send, outputs, pump, keep, song } = await fixture(t);
  const packet = [240, 125, 55, 71, 52, 4, 23, 67, 88, 101, 247];
  const original = doc.toBytes();
  await engine.start();
  pump(0.125);
  send(packet, 125, false);
  assert.equal(doc.bufferPacketCount(), 0);
  doc.bufferIncludeSysEx(true);
  send(packet, 125, false);
  assert.equal(doc.bufferPacketCount(), 1);
  assert.throws(() => keep(0), /empty/);
  assert.equal(doc.bufferPacketCount(), 1);
  pump(0.25);
  send([176, 7, 62], 248, false);
  send([176, 7, 85], 250, false);
  assert.deepEqual(doc.toBytes(), original);
  assert.deepEqual(outputs, []);
  const r = recoverPerformance(engine, doc, song, 1, true);
  assert.equal(r.packets, 1);
  assert.equal(r.eventsWritten, 2);
  assert.equal(r.thinnedEvents, 1);
  assert.equal(doc.bufferPacketCount(), 0);
  assert.deepEqual(outputs, []);
  engine.stop();
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  assert.deepEqual(copy.extractBulkDump(1, 1)[0].message.data, packet.slice(1, -1));
  assert.equal(copy.eventSnapshot(1, 1).events[1].data2, 85);
  assert.equal(copy.undoTrack(), 33);
  assert.equal(copy.eventSnapshot(1, 1).events.length, 0);
});

test("oversize packets leave a visible warning and no partial event", async t => {
  const { doc, engine, send, pump, updates, keep } = await fixture(t);
  doc.bufferIncludeSysEx(true);
  await engine.start();
  pump(0.125);
  send([240, 125, ...new Array(100000).fill(1), 247], 125, false);
  assert.equal(doc.bufferSize(), 0);
  assert.equal(updates.at(-1), "oversize");
  send([240, 125, 9, 247], 125, false);
  assert.equal(updates.at(-1), "recent");
  assert.equal(keep(1).packets, 1);
  assert.equal(doc.extractBulkDump(1, 1)[0].message.hasEox, true);
  engine.stop();
});

test("listening has no document effects and recovery uses the final cursor, including tracks 17–32", async (t) => {
  const { doc, song, engine, send, outputs, updates, pump, keep } =
    await fixture(t);
  assert.equal(emptySlots(song, 1).length, 31);
  assert.equal(emptySlots(song, 99).length, 16);
  assert.equal(emptySlots(song, 1)[0], 1);
  assert.deepEqual(emptySlots(song, 0), []);
  const original = doc.toBytes();
  send([0xb0, 7, 110]);
  assert.equal(doc.bufferSize(), 0);
  assert.throws(() => keep(1), /playback/);
  await engine.start();
  pump(0.125);
  send([0x95, 67, 116], 125);
  pump(0.25);
  send([0x85, 67, 42], 250);
  send([0xc3, 5], 250, false);
  send([0xb0, 11, 86], 250, true, false);
  send([0xf0, 0x7d, 34, 70, 0xf7], 250, false);
  assert.equal(doc.bufferSize(), 3);
  assert.equal(updates.at(-1), "ready");
  assert.deepEqual(
    outputs.map((o) => o.bytes),
    [
      [176, 7, 110],
      [144, 67, 116],
      [128, 67, 42],
      [176, 11, 86],
    ],
  );
  assert.throws(() => keep(0), /empty/);
  assert.equal(doc.bufferSize(), 3);
  assert.deepEqual(doc.toBytes(), original);
  const result = keep(18);
  assert.equal(result.eventsWritten, 3);
  assert.equal(result.committedSlot, 50);
  assert.ok(result.undoSaved);
  assert.equal(outputs.length, 4);
  assert.throws(() => keep(2), /Play some MIDI/);
  engine.stop();
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  const events = copy.eventSnapshot(2, 2).events;
  assert.deepEqual(
    events.map((e) => [e.fileTick, e.status, e.channel, e.data1, e.data2]),
    [
      [96, 9, 5, 67, 116],
      [192, 8, 5, 67, 42],
      [192, 12, 3, 5, 42],
    ],
  );
  assert.equal(copy.undoTrack(), 50);
  assert.equal(copy.songData().patterns[2].tracks.length, 0);
  assert.equal(copy.undoTrack(), 50);
  assert.deepEqual(copy.eventSnapshot(2, 2).events, events);
});

test("timestamped MIDI sees the new Cycle pass exactly once even before the UI timer", async (t) => {
  const { doc, engine, send, pump, advanceAudio, keep } = await fixture(
    t,
    true,
  );
  await engine.start();
  for (let i = 1; i < 32; i++) pump(i / 32);
  send([0x93, 59, 87], 965);
  assert.equal(doc.bufferSize(), 1);
  advanceAudio(1.02);
  send([0x91, 61, 96], 1006);
  assert.equal(doc.bufferSize(), 1);
  pump(1.03);
  assert.equal(doc.bufferSize(), 1);
  send([0x81, 61, 70], 1028);
  assert.equal(keep(1).eventsWritten, 2);
  assert.equal(doc.songData().patterns[1].tracks[1].name, "READY");
  assert.deepEqual(
    doc.eventSnapshot(1, 1).events.map((e) => [e.fileTick, e.data1, e.channel]),
    [
      [4, 61, 1],
      [21, 61, 1],
    ],
  );
});

test("Stop, seek, pause, Record and Punch discard the unarmed performance", async (t) => {
  const { doc, engine, send, pump, keep } = await fixture(t);
  await engine.start();
  pump(0.125);
  const input = () => {
    send([0x92, 65, 97]);
    assert.equal(doc.bufferSize(), 1);
  };
  input();
  engine.seekSongTick(100);
  assert.equal(doc.bufferSize(), 0);
  input();
  engine.pause();
  assert.equal(doc.bufferSize(), 0);
  await engine.start();
  input();
  engine.setPunchActive(true);
  assert.equal(doc.bufferSize(), 0);
  assert.equal(engine.bufferPosition(), undefined);
  engine.setPunchActive(false);
  input();
  engine.setRecordArmed(true);
  assert.equal(doc.bufferSize(), 0);
  assert.equal(engine.bufferPosition(), undefined);
  engine.setRecordArmed(false);
  input();
  engine.stop();
  assert.equal(doc.bufferSize(), 0);
  assert.throws(() => keep(1), /playback/);
  assert.equal(doc.songData().patterns[1].tracks[1].events.length, 0);
});

test("performance filtering, empty slots and the accessible keyboard alternative", async (t) => {
  const { doc, song, send, engine, pump, keep } = await fixture(t);
  const handling = doc.inputHandling();
  handling.ports[0].filterMask = 1 << 3;
  doc.setInputHandling(handling);
  await engine.start();
  pump(0.1);
  send([0xb1, 7, 100]);
  assert.equal(doc.bufferSize(), 0);
  send([0x95, 63, 91]);
  send([0x97, 69, 88]);
  send([0x95, 63, 116]);
  pump(0.25);
  const result = keep(3);
  assert.equal(result.eventsWritten, 6);
  assert.deepEqual(
    doc
      .eventSnapshot(1, 3)
      .events.slice(3)
      .map((e) => [e.fileTick, e.channel, e.data1, e.data2]),
    [
      [192, 7, 69, 0],
      [192, 5, 63, 0],
      [192, 5, 63, 0],
    ],
  );
  assert.equal(emptySlots(doc.playerSong(), 1).includes(3), false);
  const {
    BufferRecording,
  } = require("../components/transport/BufferRecording.tsx");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { createElement } = require("react");
  const render = (slot, state = "ready", enabled = true, overrides = {}) =>
    renderToStaticMarkup(
      createElement(BufferRecording, {
        slot,
        pattern: 1,
        slots: emptySlots(song, 1),
        state,
        enabled,
        playing: true,
        onChange() {},
        onKeep() {},
        onSelect() {},
        ...overrides,
      }),
    );
  assert.match(render(1), /aria-keyshortcuts="Shift\+Enter"/);
  assert.match(render(0), /button[^>]*disabled/);
  assert.doesNotMatch(render(1), />Track 1</);
  assert.match(render(1), />Track 32</);
  assert.match(render(1, "recent"), /Buffer full/);
  assert.doesNotMatch(render(1), /Include SysEx/);
  assert.doesNotMatch(render(1, "oversize"), /Keep take/);
  const packets = render(1, "ready", true, {
    includeSysEx: true,
    packets: 2,
    onChangeSysEx() {},
    onChangeThin() {},
  });
  assert.match(packets, /Keep with SysEx/);
  assert.match(packets, /2 SysEx packets in this take/);
  assert.match(packets, /change hardware/);
  assert.match(packets, /3.21 MIDI thinning/);
  assert.doesNotMatch(render(1, "empty"), /Keep take/);
  assert.doesNotMatch(render(1, "ready", false), /Keep take/);
});
