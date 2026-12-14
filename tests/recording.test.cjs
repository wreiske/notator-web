const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { recordingBackend } = require("../lib/playback/recording.ts");

const window = {
  cycle: false,
  left: 0,
  release: 768,
  transpose: 0,
  audible: () => true,
};
async function setup(t) {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setInputHandling({
    ...d.inputHandling(),
    thruModeByte: 255,
    sysexThru: true,
  });
  d.setArrangeMode(true);
  d.setHiRes1536(true);
  const outputs = [],
    refresh = [],
    notices = [];
  const host = {
    doc: () => d,
    song: () => d.songData(),
    selected: () => 0,
    output: (o) => outputs.push(o),
    refresh: (p) => refresh.push(p),
    notice: (text) => notices.push(text),
    error: assert.fail,
  };
  return {
    d,
    host,
    backend: recordingBackend(host),
    outputs,
    refresh,
    notices,
  };
}

test("take on an empty track retains pickups and survives a save, Undo and Redo", async (t) => {
  const { d, backend: b, host, refresh } = await setup(t);
  host.selected = () => 1;
  assert.deepEqual(b.start("overdub", 1, window), { slot: 33 });
  b.punchIn(-384);
  host.selected = () => 6;
  assert.deepEqual(b.ingestMidi(-123.5, [0x95, 66, 116]), [
    { port: 0, bytes: [0x90, 66, 116] },
  ]);
  b.ingestMidi(-40.5, [0x85, 66, 42]);
  b.ingestMidi(-17.5, [0x95, 69, 81]);
  b.ingestMidi(48.5, [0x85, 69, 41]);
  b.punchOut(56.5);
  assert.equal(b.commit(1), 4);
  assert.deepEqual(refresh, [1]);
  const copy = await openSonDocument(d.toBytes());
  t.after(() => copy.close());
  const events = copy.eventSnapshot(1, 1).events;
  assert.deepEqual(
    events.map((e) => [e.fileTick, e.channel, e.data2]),
    [
      [-247, 5, 116],
      [-81, 5, 42],
      [0, 5, 81],
      [97, 5, 41],
    ],
  );
  assert.equal(copy.undoTrack(), 33);
  assert.deepEqual(copy.songData().patterns[1].tracks, []);
  assert.equal(copy.undoTrack(), 33);
  assert.deepEqual(copy.eventSnapshot(1, 1).events, events);
});

test("3.21 thinning runs on Stop before overdub and leaves the original controls intact", async (t) => {
  const { d, backend: b, host, notices } = await setup(t);
  const input = (at, value) => b.ingestMidi(at, [0xb2, 11, value]);
  b.start("fresh", 1, window);
  b.punchIn(0);
  input(20, 61);
  input(21, 73);
  b.punchOut(40);
  assert.equal(b.commit(1), 2);
  const original = d.eventSnapshot(1, 0).events;
  assert.deepEqual(original.map(e => e.data2), [61, 73]);
  host.thinEvents = () => true;
  b.start("overdub", 1, window);
  b.punchIn(0);
  assert.equal(input(22, 81)[0].bytes[2], 81);
  assert.equal(input(29, 92)[0].bytes[2], 92);
  input(36.5, 108);
  b.punchOut(41);
  assert.equal(b.commit(1), 2);
  assert.match(notices.at(-1), /thinning removed 1 rapid change\./);
  const copy = await openSonDocument(d.toBytes());
  t.after(() => copy.close());
  assert.deepEqual(copy.eventSnapshot(1, 0).events.map(e => e.data2), [61, 73, 92, 108]);
  assert.equal(d.undoTrack(), 32);
  assert.deepEqual(d.eventSnapshot(1, 0).events, original);
});

test("silent Punch edits are visible, persist, undo and leave Undo alone on a miss", async (t) => {
  const { d, backend: b, refresh } = await setup(t);
  d.setTrackNotes(1, 0, [
    { start: 48, end: 64, key: 68, velocity: 67 },
    { start: 96, end: 144, key: 70, velocity: 83 },
  ]);
  d.renameTrack(1, 0, "Custom");
  b.start("punch", 1, window);
  b.punchIn(28);
  b.punchOut(88);
  assert.equal(b.commit(1), 0);
  assert.deepEqual(refresh, [1]);
  assert.deepEqual(
    d.pianoRoll(1, 0).notes.map((n) => n.key),
    [70],
  );
  const before = d.toBytes();
  b.start("punch", 1, window);
  b.punchIn(32);
  b.punchOut(48);
  b.commit(1);
  assert.deepEqual(refresh, [1]);
  assert.deepEqual(d.toBytes(), before);
  const copy = await openSonDocument(before);
  t.after(() => copy.close());
  assert.equal(copy.undoTrack(), 32);
  assert.equal(copy.songData().tracks[0].name, "Custom");
  assert.deepEqual(
    copy.pianoRoll(1, 0).notes.map((n) => n.key),
    [68, 70],
  );
  assert.equal(copy.undoTrack(), 32);
  assert.deepEqual(
    copy.pianoRoll(1, 0).notes.map((n) => n.key),
    [70],
  );
});

test("Punch boundaries release the right sounding notes but save source pitch, channel and tick", async (t) => {
  const { d, backend: b, outputs } = await setup(t);
  d.setTrackNotes(1, 0, [{ start: 48, end: 151, key: 59, velocity: 67 }]);
  d.setTrackParams(1, 0, {
    ...d.songData().patterns[1].tracks[0].params,
    channel: 7,
    port: 1,
    transpose: 3,
  });
  d.setArrangeTransposeDisabledMask(1, 0);
  b.start("punch", 1, { ...window, transpose: 4 });
  b.punchIn(63.5);
  assert.deepEqual(outputs, [{ port: 1, bytes: [0x96, 66, 0] }]);
  assert.deepEqual(b.ingestMidi(71, [0x94, 64, 93], 1), [
    { port: 1, bytes: [0x96, 71, 93] },
  ]);
  b.punchOut(182.5);
  assert.deepEqual(outputs[1], { port: 1, bytes: [0x96, 71, 0] });
  b.commit(1);
  assert.deepEqual(
    d
      .eventSnapshot(1, 0)
      .events.map((e) => [e.fileTick, e.channel, e.data1, e.data2]),
    [
      [96, 0, 59, 67],
      [127, 0, 59, 0],
      [142, 4, 64, 93],
      [365, 4, 64, 0],
    ],
  );
});

test("a replaced document cannot receive a stale commit", async (t) => {
  const { d, host, backend: b, refresh } = await setup(t);
  const other = await newSonDocument();
  t.after(() => other.close());
  const before = d.toBytes(),
    next = other.toBytes();
  b.start("fresh", 1, window);
  b.punchIn(0);
  b.ingestMidi(84, [0x91, 65, 104]);
  host.doc = () => other;
  b.punchOut(166);
  b.commit(1);
  assert.deepEqual(d.toBytes(), before);
  assert.deepEqual(other.toBytes(), next);
  assert.deepEqual(refresh, []);
});

test("the pending Cycle preview keeps half ticks, layers and routing without modifying the song", async (t) => {
  const { d, backend: b, outputs } = await setup(t);
  d.setArrangeMode(false);
  d.createTrack(1, 0);
  d.setTrackParams(1, 0, {
    ...d.songData().patterns[1].tracks[0].params,
    channel: 10,
    port: 3,
    delay: 5,
    velocity: 5,
  });
  const before = d.toBytes();
  b.start("fresh", 1, { ...window, cycle: true, release: 384 });
  b.punchIn(0);
  b.ingestMidi(23, [0x91, 52, 91]);
  b.ingestMidi(68, [0x81, 52, 50]);
  const a = b.preview(0, 384);
  assert.equal(a.port, 3);
  assert.deepEqual(a.eventChannels, [9, 9]);
  assert.deepEqual(
    a.events.map((e) => [e.tick, e.note, e.velocity]),
    [
      [25.5, 52, 96],
      [70.5, 52, 50],
    ],
  );
  assert.deepEqual(d.toBytes(), before);
  b.cycleWrap();
  b.ingestMidi(82, [0x95, 64, 96]);
  const held = b.preview(0, 384);
  assert.deepEqual(
    held.events.map((e) => e.tick),
    [25.5, 70.5, 84.5, 384],
  );
  assert.deepEqual(d.toBytes(), before);
  assert.deepEqual(outputs, []);
  b.ingestMidi(124.5, [0x85, 64, 58]);
  const two = b.preview(0, 384);
  b.punchOut(192);
  b.commit(1);
  assert.deepEqual(d.patternTracks(1)[0].events, two.events);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => e.channel),
    [0, 0, 1, 1],
  );
  assert.equal(b.preview(0, 384), null);
});

const { setup: player, near } = require("./playback-fixture.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");

test("the live Cycle includes late notes exactly once in subsequent passes and on commit", async (t) => {
  const { d, backend, refresh } = await setup(t);
  d.setArrangeMode(false);
  d.setTrackNotes(1, 0, [{ start: 12, end: 16, key: 57, velocity: 75 }]);
  d.setTransport({
    ...d.songData().transport,
    cycle: true,
    leftLocator: 0,
    rightLocator: 384,
    countInTicks: 0,
    playClick: false,
    midiClick: false,
  });
  const { engine, pump, output } = player(t, [[]]);
  engine.loadSong(
    d.songData(),
    livePlaybackSource(() => d),
  );
  engine.setClassicCycle(false);
  engine.setRecordingBackend(backend);
  engine.setRecordMode("fresh");
  engine.setRecordArmed(true);
  await engine.start();
  function advance(start, end) {
    for (let i = start; i <= end; i++) pump(i / 32);
  }
  advance(1, 4);
  engine.recordIncomingMidi([0x95, 61, 89]);
  advance(5, 8);
  engine.recordIncomingMidi([0x85, 61, 42]);
  advance(9, 29);
  // Second pass already queued. A new note must still play late in it.
  engine.recordIncomingMidi([0x94, 65, 82]);
  advance(30, 31);
  engine.recordIncomingMidi([0x84, 65, 44]);
  advance(32, 49);
  engine.recordIncomingMidi([0x9a, 67, 114]);
  advance(50, 53);
  engine.recordIncomingMidi([0x8a, 67, 37]);
  advance(54, 91);
  engine.stop();
  const notes = output.filter((e) => e[0] === "on");
  assert.deepEqual(
    notes.map((e) => e[1]),
    [61, 65, 61, 67, 65],
  );
  [1.125, 1 + 29 / 32, 2.125, 2 + 17 / 32, 2 + 29 / 32].forEach((at, i) =>
    near(notes[i][2], at),
  );
  assert.deepEqual(refresh, [1]);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => [e.channel, e.fileTick, e.data1]),
    [
      [0, 96, 61],
      [0, 192, 61],
      [1, 408, 67],
      [1, 504, 67],
      [0, 696, 65],
      [0, 744, 65],
    ],
  );
});

test("automatic punch masks queued notes only within its range and clips the held source", async (t) => {
  const { d, backend, outputs } = await setup(t);
  d.setArrangeMode(false);
  d.setTrackNotes(1, 0, [
    { start: 0, end: 244, key: 59, velocity: 67 },
    { start: 220, end: 236, key: 65, velocity: 99 },
    { start: 313, end: 335, key: 68, velocity: 81 },
  ]);
  d.setTransport({
    ...d.songData().transport,
    autodrop: true,
    leftLocator: 192,
    rightLocator: 288,
  });
  const { engine, pump, output } = player(t, [[]]);
  engine.loadSong(
    d.songData(),
    livePlaybackSource(() => d),
  );
  engine.setRecordingBackend(backend);
  engine.setPunchActive(true);
  await engine.start();
  for (let i = 1; i <= 18; i++) pump(i / 32);
  engine.recordIncomingMidi([0x91, 61, 93]);
  for (let i = 19; i <= 29; i++) pump(i / 32);
  engine.stop();
  assert.deepEqual(
    output.filter((e) => e[0] === "on").map((e) => e[1]),
    [59, 68],
  );
  assert.deepEqual(
    outputs.map((m) => m.bytes),
    [
      [0x90, 59, 0],
      [0x90, 61, 0],
    ],
  );
  assert.deepEqual(
    d.pianoRoll(1, 0).notes.map((n) => [n.key, n.startFileTick, n.endFileTick]),
    [
      [59, 0, 384],
      [61, 432, 576],
      [68, 626, 670],
    ],
  );
});

for (const auto of [false, true]) {
  for (const replace of [true, false]) {
    test(`Punch Cycle ${replace ? "Replace" : "Overdub"} via ${auto ? "Autodrop" : "Drop"} has its own setting`, async (t) => {
      const { d, backend } = await setup(t);
      d.setArrangeMode(false);
      d.setTrackNotes(1, 0, [
        { start: 186, end: 215, key: 70, velocity: 82 },
        { start: 480, end: 507, key: 71, velocity: 84 },
      ]);
      d.setTransport({ ...d.songData().transport, cycle: true, autodrop: auto,
        leftLocator: 0, rightLocator: 384, countInTicks: 0, playClick: false, midiClick: false });
      const { engine, pump, output } = player(t, [[]]);
      engine.loadSong(d.songData(), livePlaybackSource(() => d));
      engine.setClassicCycle(false);
      engine.setRecordingBackend(backend);
      if (!replace) engine.setCycleReplace(false, "punch");
      engine.setCycleReplace(!replace);
      engine.setPunchActive(true);
      await engine.start();
      for (let i = 1; i <= 62; i++) {
        pump(i / 32);
        if (i === 3 && !auto) assert.equal(engine.toggleDrop(), true);
        if (i === 6) engine.recordIncomingMidi([0x95, 61, 87]);
        if (i === 8) engine.recordIncomingMidi([0x85, 61, 40]);
        if (i === 21) engine.recordIncomingMidi([0x96, 62, 87]);
        if (i === 23) engine.recordIncomingMidi([0x86, 62, 40]);
        if (i === 44) engine.recordIncomingMidi([0x98, 64, 85]);
        if (i === 46) engine.recordIncomingMidi([0x88, 64, 40]);
        if (i === 47) {
          assert.equal(backend.layerState() >= 0, !replace);
          engine.setCycleReplace(!replace, "punch");
        }
      }
      engine.stop();
      assert.deepEqual(output.filter(e => e[0] === "on").map(e => e[1]), replace ? [61] : [61,62]);
      const notes = () => d.pianoRoll(1,0).notes.map(n => n.key);
      assert.deepEqual(notes(), replace ? [61,64,71] : [61,64,62,71]);
      assert.equal(d.undoTrack(), 32);
      assert.deepEqual(notes(), [70,71]);
    });
  }
}

test("Undo while recording advances backwards even on a silent layer, leaving Slot 2 intact", async (t) => {
  const { d, backend: b, outputs } = await setup(t);
  d.setArrangeMode(false);
  const before = d.toBytes();
  b.start("fresh", 1, { ...window, cycle: true });
  b.punchIn(0);
  assert.equal(b.layerState(), 0);
  b.ingestMidi(68, [0x95, 64, 103]);
  assert.equal(b.layerState(), 16);
  b.deleteLayer();
  assert.equal(b.layerState(), 15);
  assert.deepEqual(outputs, [{ port: 0, bytes: [0x90, 64, 0] }]);
  b.ingestMidi(125, [0x98, 70, 107]);
  b.ingestMidi(165, [0x88, 70, 45]);
  b.cycleWrap();
  b.ingestMidi(130, [0x99, 67, 84]);
  b.ingestMidi(150, [0x89, 67, 40]);
  b.cycleWrap();
  assert.equal(b.layerState(), (0x8001 << 4) | 1);
  b.deleteLayer();
  assert.equal(b.layerState(), 0x8001 << 4);
  b.ingestMidi(205, [0x98, 61, 103]);
  b.ingestMidi(215, [0x88, 61, 103]);
  b.deleteLayer(15);
  assert.equal(b.layerState(), 16);
  assert.throws(() => b.deleteLayer(256), /Invalid/);
  assert.deepEqual(d.toBytes(), before);
  b.punchOut(240);
  b.commit(1);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => [e.data1, e.channel]),
    [
      [67, 0],
      [67, 0],
      [61, 0],
      [61, 0],
    ],
  );
});

test("Cycle Replace keeps an empty pass, preserves the prefix, and clips its held key at the new input", async (t) => {
  const { d, backend: b } = await setup(t);
  d.setArrangeMode(false);
  b.start("fresh", 1, { ...window, cycle: true, replace: true });
  assert.equal(b.layerState(), -1);
  assert.throws(() => b.deleteLayer(), /numbered layers/);
  b.punchIn(0);
  b.ingestMidi(43, [0x95, 64, 100]);
  b.ingestMidi(130, [0x85, 64, 34]);
  b.ingestMidi(144, [0x95, 69, 111]);
  b.ingestMidi(240, [0x85, 69, 24]);
  b.cycleWrap();
  const first = b.preview(0, 768);
  b.cycleWrap();
  assert.deepEqual(b.preview(0, 768), first);
  b.ingestMidi(99.5, [0x99, 72, 89]);
  b.ingestMidi(228, [0x89, 72, 84]);
  b.punchOut(316);
  b.commit(1);
  const notes = d.pianoRoll(1, 0).notes;
  assert.deepEqual(
    notes.map((n) => [n.key, n.startFileTick, n.endFileTick, n.channel]),
    [
      [64, 86, 199, 5],
      [72, 199, 456, 9],
    ],
  );
});

test("Cycle Replace closes stacked attacks together and reports them once, including after a silent lap", async (t) => {
  const { d, backend: b, notices } = await setup(t);
  d.setArrangeMode(false);
  b.start("fresh", 1, { ...window, cycle: true, replace: true });
  b.punchIn(0);
  for (const at of [32, 55, 84]) b.ingestMidi(at, [0x95, 61, 88]);
  for (const at of [102, 310, 442]) b.ingestMidi(at, [0x85, 61, 46]);
  b.cycleWrap();
  b.cycleWrap();
  b.ingestMidi(211.5, [0x98, 70, 110]);
  b.ingestMidi(296, [0x88, 70, 52]);
  b.punchOut(324);
  b.commit(1);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.filter(e => e.data1 === 61)
      .map(e => [e.fileTick, e.channel, e.data2]),
    [[64, 5, 88], [110, 5, 88], [168, 5, 88], [204, 5, 46], [423, 5, 0], [423, 5, 0]],
  );
  assert.match(notices.at(-1), /Cycle Replace clipped 2 held notes/);
  b.start("fresh", 1, window);
  b.punchIn(0);
  b.ingestMidi(40, [0x92, 63, 89]);
  b.ingestMidi(64, [0x82, 63, 34]);
  b.punchOut(85);
  b.commit(1);
  assert.doesNotMatch(notices.at(-1), /clipped/);
});

test("the offline 3.21 clock keeps the sounding channel separate from the stored release and repairs only on Stop", async (t) => {
  for (const late of [true, false]) {
    const { d, backend: b } = await setup(t);
    d.setArrangeMode(false);
    d.createTrack(1, 0);
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: 7,
    });
    assert.throws(() => d.recordAtariBoundaryClock([0], false), /Start a take/);
    b.start("fresh", 1, { ...window, cycle: true, replace: true });
    assert.throws(() => d.recordAtariBoundaryClock([NaN], false), /finite/);
    assert.throws(() => d.recordAtariBoundaryClock(Array(129).fill(2), true), /128/);
    b.punchIn(0);
    b.ingestMidi(64, [0x95, 61, 87]);
    b.ingestMidi(196, [0x85, 61, 59]);
    b.ingestMidi(270, [0xb3, 7, 90]);
    b.cycleWrap();
    d.recordAtariBoundaryClock([late ? 144 : 145.5], late);
    const cut = d.recordIngestMidi(0, 144, [0x98, 66, 90]);
    assert.equal(cut.cycleReleases, 1);
    assert.deepEqual(
      cut.thru.map(o => o.bytes),
      late ? [[0x96, 61, 0]] : [[0x96, 66, 90], [0x96, 61, 0]],
    );
    assert.deepEqual(b.ingestMidi(218, [0x88, 66, 50]).map(o => o.bytes), [[0x86, 66, 50]]);
    assert.deepEqual(
      b.preview(0, 768).events.filter(e => e.note === 61).map(e => e.tick),
      [64, late ? 144 : 145.5],
    );
    b.punchOut(250);
    b.commit(1);
    const events = d.eventSnapshot(1, 0).events.filter(e => e.data1 === 61);
    assert.deepEqual(events.map(e => [e.fileTick, e.channel]), [
      [128, 5], [224, 5], [late ? 288 : 291, 3],
    ]);
  }
});

test("Quantize All sorts a consumed remote key on the live lap and keeps displacement in the repaired release", async (t) => {
  const { source, timingCases } = require("../tools/oracle/record-cycle321.cjs");
  const spec = timingCases["1152_earlier_2_2_0_5"];
  const d = await openSonDocument((await source(spec)).song);
  t.after(() => d.close());
  const input = (tick, bytes, releases = []) => {
    d.recordAtariBoundaryClock(releases.map(t => t / 2), false);
    return d.recordIngestMidi(0, tick / 2, bytes);
  };
  d.recordStart("fresh", 1, 0, false, 0, 5);
  d.recordCycleReplace(true);
  d.recordPunchIn(0);
  assert.equal(input(86, [0x80, 37, 33]).control, "keyRelease");
  const ticks = [261, 377, 651, 675, 1166, 1256];
  ticks.forEach((at, i) => input(at, spec.events[i].slice(1)));
  d.recordObservePosition(1335 / 2);
  d.recordCycleWrap();
  assert.equal(d.recordObservePosition(1161 / 2), "relocate");
  assert.equal(d.recordPreview(0, 1152).events.length, 6);
  d.recordObservePosition(1210 / 2);
  d.recordCycleWrap();
  input(613, [0x94, 70, 87], [614]);
  input(713, [0x84, 70, 59]);
  d.recordObservePosition(1065 / 2);
  d.recordPunchOut(1429 / 2);
  d.recordCommit();
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map(e => [e.fileTick, e.data1, e.channel, e.data2]),
    [[192, 60, 6, 87], [384, 60, 6, 59], [576, 61, 7, 87], [576, 61, 5, 0],
      [576, 70, 4, 87], [768, 61, 7, 0], [768, 70, 4, 59]],
  );
});

test("Cycle Replace cuts at the current note position after an observed timing edit", async (t) => {
  for (const hi of [false, true]) {
    for (const [at, cut, grid] of [[332, 313, 288], [350, 369, 384]]) {
      for (const retime of [false, true]) {
        const { d, backend: b, host } = await setup(t);
        d.setArrangeMode(false);
        d.setHiRes1536(hi);
        d.setTrackNotes(1, 0, [{ start: 0, end: 48, key: 57, velocity: 75 }]);
        d.quantizeTrack(1, 0, 2, 0); // Eighth notes, Musical Quantize I.
        host.quantizeMode = () => 0;
        b.start("fresh", 1, { ...window, cycle: true, replace: true, release: 960 });
        b.punchIn(0);
        b.ingestMidi(at, [0x97, 61, 87]);
        b.ingestMidi(at + 12, [0x87, 61, 59]);
        b.observePosition(740);
        b.cycleWrap();
        assert.equal(!!b.observePosition(retime ? 617 : 770), retime);
        b.cycleWrap();
        const current = retime ? grid : at;
        assert.equal(b.preview(0, 960).events[0].tick, current);
        b.ingestMidi(cut, [0x94, 70, 87]);
        b.ingestMidi(cut + 50, [0x84, 70, 59]);
        b.punchOut(675);
        b.commit(1);
        const notes = d.pianoRoll(1, 0).notes;
        assert.equal(notes.some((n) => n.key === 57), false);
        assert.equal(notes.some((n) => n.key === 61), current < cut);
        assert.equal(notes.filter((n) => n.key === 70).length, 1);
      }
    }
  }
});

test("Cycle Replace keeps one-byte channel data on Stop or wrap until a new note or controller cuts the pass", async (t) => {
  const { d, backend: b } = await setup(t);
  d.setArrangeMode(false);
  let cuts = 0;
  b.start("fresh", 1, { ...window, cycle: true, replace: true, onCycleCut: () => cuts++ });
  b.punchIn(0);
  b.ingestMidi(30, [0xc4, 10]);
  b.ingestMidi(184, [0x95, 64, 87]);
  b.ingestMidi(235, [0x85, 64, 59]);
  b.ingestMidi(600, [0xb6, 7, 59]);
  b.cycleWrap();
  b.ingestMidi(90, [0xd9, 88]);
  b.cycleWrap();
  b.ingestMidi(120, [0xc3, 63]);
  assert.equal(cuts, 0);
  b.ingestMidi(360, [0xb8, 7, 45]);
  b.ingestMidi(405, [0xc3, 14]);
  b.ingestMidi(408, [0xe1, 64, 0]);
  assert.equal(cuts, 1);
  b.cycleWrap();
  b.ingestMidi(100, [0xc2, 21]);
  b.punchOut(140);
  b.commit(1);
  assert.deepEqual(d.eventSnapshot(1, 0).events.map((e) => [e.fileTick, e.channel, e.data1]), [
    [60, 4, 10], [180, 9, 88], [200, 2, 21], [368, 5, 64], [470, 5, 64],
    [720, 8, 7], [810, 3, 14], [816, 1, 64],
  ]);
});

test("replacing a note across the locator also erases its automatic release", async (t) => {
  const { d, backend: b } = await setup(t);
  d.setArrangeMode(false);
  b.start("fresh", 1, { ...window, cycle: true, replace: true });
  b.punchIn(0);
  b.ingestMidi(615, [0x95, 63, 87]);
  b.cycleWrap();
  b.ingestMidi(72, [0x85, 63, 59]);
  b.punchOut(114);
  b.commit(1);
  assert.deepEqual(d.eventSnapshot(1, 0).events.map((e) => [e.fileTick, e.channel, e.data1]), [[144, 5, 63]]);
});

test("Cycle layer selection is unavailable when recorded events need their original channels", async (t) => {
  const { d, backend: b } = await setup(t);
  d.createTrack(1, 0);
  d.setTrackParams(1, 0, {
    ...d.songData().patterns[1].tracks[0].params,
    channel: 0,
  });
  b.start("fresh", 1, { ...window, cycle: true });
  b.ingestMidi(0, [0x92, 65, 99]);
  b.ingestMidi(91, [0x82, 65, 67]);
  b.cycleWrap();
  b.ingestMidi(42, [0x96, 66, 103]);
  b.ingestMidi(72, [0x86, 66, 33]);
  assert.equal(b.layerState(), -1);
  assert.throws(() => b.deleteLayer(2), /numbered layers/);
  b.punchOut(99);
  b.commit(1);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => e.channel),
    [2, 6, 6, 2],
  );
});

test("the layer picker lists just occupied layers, including layer 16", () => {
  const { createElement } = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { CycleLayers } = require("../components/transport/CycleLayers.tsx");
  const render = (state) =>
    renderToStaticMarkup(createElement(CycleLayers, { state, onDelete() {} }));
  const html = render(0x80015);
  assert.ok(
    html.includes("Layer 6 of 16") &&
      html.includes("Layer 16") &&
      html.includes("Layer 1<"),
  );
  assert.equal(html.match(/<option/g)?.length, 3);
  assert.doesNotMatch(render(-1), /<select/);
});

test("a delayed Drop pedal uses the MIDI arrival ticks for both Punch boundaries", async (t) => {
  const { d, backend } = await setup(t);
  d.setArrangeMode(false);
  d.setTrackNotes(1, 0, [
    { start: 16, end: 25, key: 60, velocity: 81 },
    { start: 55, end: 65, key: 62, velocity: 82 },
    { start: 115, end: 125, key: 64, velocity: 83 },
  ]);
  d.setTransport({ ...d.songData().transport, cycle: false, autodrop: false, countInTicks: 0 });
  const { engine, pump, advanceAudio } = player(t, [[]]);
  engine.loadSong(d.songData(), livePlaybackSource(() => d));
  engine.setRecordingBackend(backend);
  engine.setPunchActive(true);
  await engine.start();
  pump(0.0625);
  // Both callbacks run 100 ms late. The gate spans ticks 48–96.
  advanceAudio(0.225);
  assert.equal(engine.toggleDrop(125), true);
  engine.recordIncomingMidi([0x93, 70, 96], 0, 156.25);
  advanceAudio(0.35);
  assert.equal(engine.toggleDrop(250), false);
  engine.stop();
  assert.deepEqual(d.pianoRoll(1, 0).notes.map(n => [n.key, n.startFileTick, n.endFileTick]), [
    [60, 32, 50], [70, 120, 192], [64, 230, 250],
  ]);
});

test("a timestamped press before the UI wrap uses the correct pass once", async (t) => {
  const { d, backend: b } = await setup(t);
  d.setArrangeMode(false);
  d.setTransport({
    ...d.songData().transport,
    cycle: true,
    leftLocator: 0,
    rightLocator: 384,
    autodrop: true,
    countInTicks: 0,
  });
  const { engine, pump, advanceAudio } = player(t, [[]]);
  engine.loadSong(
    d.songData(),
    livePlaybackSource(() => d),
  );
  engine.setClassicCycle(false);
  const layers = [];
  engine.setCallbacks({ onRecordingLayers: (value) => layers.push(value) });
  engine.setRecordingBackend(b);
  engine.setRecordArmed(true);
  await engine.start();
  for (let i = 1; i <= 31; i++) pump(i / 32);
  advanceAudio(1.02);
  engine.recordIncomingMidi([0x91, 61, 96], 1, 1006);
  assert.equal(b.layerState(), 33);
  pump(1.03);
  engine.recordIncomingMidi([0x81, 61, 70], 1, 1028);
  assert.equal(b.layerState(), 33);
  assert.ok(engine.deleteRecordingLayer());
  assert.deepEqual(layers, [0, 1, 33, 0]);
  engine.recordIncomingMidi([0x91, 62, 96], 1, 1030);
  pump(1.12);
  engine.recordIncomingMidi([0x81, 62, 70], 1, 1110);
  engine.stop();
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => [e.fileTick, e.data1, e.channel]),
    [
      [23, 62, 0],
      [84, 62, 0],
    ],
  );
  assert.equal(layers.at(-1), -1);
});

test("a take uses the active Functions mode at Stop and leaves old overdub notes alone", async (t) => {
  for (const change of [false, true]) {
    const { d, backend, host } = await setup(t);
    d.setHiRes1536(false);
    d.setArrangeMode(false);
    d.setTrackNotes(1, 0, [
      { start: 32, end: 116, key: 70, velocity: 90 },
      { start: 1240, end: 1312, key: 71, velocity: 60 },
    ]);
    // Keep the old notes off grid, like the original merge test.
    const bytes = Buffer.from(d.toBytes());
    bytes[bytes.readUInt32BE(1024 + 4 * 32) + 4] = 4;
    const doc = await openSonDocument(bytes);
    t.after(() => doc.close());
    host.doc = () => doc;
    host.song = () => doc.songData();
    host.quantizeMode = () => (change ? 1 : 3);
    const ticks = () => doc.eventSnapshot(1, 0).events.map((e) => e.fileTick);
    assert.deepEqual(backend.start("overdub", 1, window), { slot: 32 });
    backend.punchIn(195);
    backend.ingestMidi(404, [0x91, 66, 91]);
    backend.ingestMidi(466, [0x81, 66, 67]);
    for (const bad of [6, -1, 1.25, 256, NaN]) {
      assert.throws(() => doc.recordQuantizeMode(bad), /quantize mode/);
      assert.throws(
        () => doc.recordStart("fresh", 1, 0, false, 0, bad),
        /quantize mode/,
      );
    }
    if (change) doc.recordQuantizeMode(3);
    backend.punchOut(553);
    assert.equal(backend.commit(1), 2);
    assert.deepEqual(ticks(), [32, 116, 384, 480, 1240, 1312]);
    assert.equal(doc.undoTrack(), 32);
    assert.deepEqual(ticks(), [32, 116, 1240, 1312]);
  }
});

test("All processes the high resolution take once per visible rewind and removes the temporary end record", async (t) => {
  const { d, backend: b, host } = await setup(t);
  d.setArrangeMode(false);
  d.setTrackNotes(1, 0, [{ start: 12, end: 48, key: 57, velocity: 75 }]);
  d.quantizeTrack(1, 0, 4, 5);
  host.quantizeMode = () => 5;
  assert.deepEqual(b.start("fresh", 1, { ...window, cycle: true }), {
    slot: 32,
  });
  b.punchIn(0);
  b.ingestMidi(251 / 2, [0x98, 61, 91]);
  b.ingestMidi(375 / 2, [0x88, 61, 67]);
  b.ingestMidi(548 / 2, [0xb8, 7, 20]);
  b.ingestMidi(630 / 2, [0x9b, 62, 91]);
  b.ingestMidi(754 / 2, [0x8b, 62, 67]);
  b.cycleWrap();
  assert.equal(b.observePosition(301 / 2), undefined);
  const ticks = () => b.preview(0, 768).events.map((e) => e.tick * 2);
  assert.deepEqual(ticks(), [251, 375, 548, 630, 754]);
  b.cycleWrap();
  assert.equal(b.observePosition(196 / 2), "relocate");
  assert.equal(b.observePosition(196 / 2), undefined);
  const snapped = [288, 384, 576, 672, 768];
  assert.deepEqual(ticks(), snapped);
  assert.equal(b.commit(1), 5);
  assert.deepEqual(
    d.eventSnapshot(1, 0).events.map((e) => e.fileTick),
    snapped,
  );
});

test("changing Cycle timing honors the latched deadline without replaying dispatched notes", () => {
  const { updateCycleCursor } = require("../lib/playback/cycle-timing.ts");
  const cursor = (ticks, nextEventIndex) => ({
    events: ticks.map((tick) => ({ tick })),
    nextEventIndex,
  });
  const old = cursor([100, 150, 170, 200], 1);
  const edited = cursor([96, 144, 144, 192], 0);
  updateCycleCursor(old, edited, "retime");
  assert.deepEqual(edited, cursor([96, 150, 150, 192], 1));
  const sorted = cursor([96, 120, 192, 240], 2);
  updateCycleCursor(old, sorted, "relocate");
  assert.deepEqual(sorted, cursor([96, 120, 192, 240], 2));
  assert.deepEqual(old, cursor([100, 150, 170, 200], 1));
  updateCycleCursor(cursor([100], 1), sorted, "retime");
  assert.equal(sorted.nextEventIndex, 4);
});

for (const keyboard of [false, true]) {
  test(`Cycle Replace cuts the audible pass and preserves the backing track with ${keyboard ? "keys" : "MIDI"}`, async (t) => {
    const { d, backend } = await setup(t);
    d.setArrangeMode(false);
    d.setTrackNotes(1, 0, [{ start: 0, end: 336, key: 57, velocity: 75 }]);
    d.setTransport({ ...d.songData().transport, cycle: true, leftLocator: 0,
      rightLocator: 384, countInTicks: 0, playClick: false, midiClick: false });
    const { engine, pump, output } = player(t, [[]]);
    engine.loadSong(d.songData(), livePlaybackSource(() => d));
    engine.setClassicCycle(false);
    engine.setRecordingBackend(backend);
    engine.setRecordMode("overdub");
    engine.setCycleReplace(true);
    engine.setRecordArmed(true);
    await engine.start();
    // Include the last backing release in the scheduler's lookahead,
    // before it starts projecting the fourth lap at 96.
    for (let i = 1; i <= 89; i++) {
      pump(i / 32);
      if (i === 5) engine.recordIncomingMidi([0x95, 61, 89]);
      if (i === 18) engine.recordIncomingMidi([0x85, 61, 42]);
      if (i === 23) engine.recordIncomingMidi([0x95, 65, 89]);
      if (i === 26) engine.recordIncomingMidi([0x85, 65, 42]);
      if (i === 42) {
        if (keyboard) engine.recordIncomingNoteOn(67, 90);
        else engine.recordIncomingMidi([0x98, 67, 90]);
      }
      if (i === 45) {
        if (keyboard) engine.recordIncomingNoteOff(67);
        else engine.recordIncomingMidi([0x88, 67, 70]);
      }
    }
    engine.stop();
    const times = (action, key) => output
      .filter(([type, note]) => type === action && key === note)
      .map(([, , at]) => Math.round(at * 32));
    assert.deepEqual(times("on", 57), [0, 32, 64]);
    assert.deepEqual(times("off", 57), [28, 60, 92]);
    assert.deepEqual(times("on", 61), [37, 69]);
    assert.deepEqual(times("off", 61), [42, 74]);
    assert.deepEqual(times("on", 65), []);
    assert.deepEqual(times("on", 67), [74]);
    assert.deepEqual(d.pianoRoll(1, 0).notes.map((n) => n.key), [57, 61, 67]);
  });
}

test("the scheduler retimes a live overdub without retriggering it or cutting the backing track", async (t) => {
  const { d, backend } = await setup(t);
  d.setArrangeMode(false);
  d.setTrackNotes(1, 0, [{ start: 0, end: 336, key: 57, velocity: 75 }]);
  d.quantizeTrack(1, 0, 4, 1);
  d.setTransport({
    ...d.songData().transport,
    cycle: true,
    leftLocator: 0,
    rightLocator: 384,
    countInTicks: 0,
    playClick: false,
    midiClick: false,
  });
  const { engine, pump, output } = player(t, [[]]);
  engine.loadSong(
    d.songData(),
    livePlaybackSource(() => d),
  );
  engine.setClassicCycle(false);
  engine.setRecordingBackend(backend);
  engine.setRecordMode("overdub");
  engine.setRecordArmed(true);
  const updates = [];
  const observe = backend.observePosition;
  backend.observePosition = (tick) => {
    const update = observe(tick);
    if (update) updates.push(update);
    return update;
  };
  await engine.start();
  for (let i = 1; i <= 91; i++) {
    pump(i / 32);
    if (i === 5 || i === 19)
      engine.recordIncomingMidi([0x95, i === 5 ? 61 : 65, 89]);
    if (i === 9 || i === 23)
      engine.recordIncomingMidi([0x85, i === 9 ? 61 : 65, 42]);
  }
  engine.stop();
  const positions = (action, key) =>
    output
      .filter(([type, note]) => type === action && key === note)
      .map(([, , at]) => Math.round(at * 32));
  assert.deepEqual(updates, ["retime", "retime"]);
  assert.deepEqual(positions("on", 57), [0, 32, 64]);
  assert.deepEqual(positions("off", 57), [28, 60, 92]);
  assert.deepEqual(positions("on", 61), [37, 68]);
  assert.deepEqual(positions("on", 65), [52, 84]);
});
