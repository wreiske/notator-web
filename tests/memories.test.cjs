const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, near } = require("./playback-fixture.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  livePlaybackSource,
} = require("../lib/son-parser/wasm-adapter.ts");
const { recordingBackend } = require("../lib/playback/recording.ts");
const { src, cases } = require("../tools/oracle/memories321.cjs");
const sample = async (t, name = "double-take-A") => {
  const bytes = await src(cases.find((c) => c.name === name)),
    d = await openSonDocument(bytes);
  t.after(() => d.close());
  return { bytes, d, rev: d.arrangementSnapshot().revision };
};
test("F3–F10 copy both raw positions at 384 PPQ without changing any other field", async (t) => {
  const { d } = await sample(t, "high-store-7");
  const original = d.playerSong().transport;
  assert.deepEqual(
    [original.leftLocator, original.rightLocator],
    [77.5, 1111.5],
  );
  const before = Buffer.from(d.toBytes());
  for (let k = 3; k <= 10; k++) {
    assert.deepEqual(d.locatorMemory(k, true), { left: 77.5, right: 1111.5 });
    const at = 4 * (k - 2);
    for (const base of [0x388, 0x3b0])
      before.writeUInt32BE(before.readUInt32BE(base), base + at);
    assert(before.equals(Buffer.from(d.toBytes())));
  }
  for (const k of [2, 3.5, 11, NaN, 0x100000003])
    assert.throws(() => d.locatorMemory(k, false));
  d.setTransport({
    ...original,
    cycle: true,
    leftLocator: 8,
    rightLocator: 125,
  });
  d.locatorMemory(7, false);
  assert.deepEqual(d.playerSong().transport, { ...original, cycle: true });
});
test("Alt+F1…F10 mirror the two high bits in the pickup, including after reopening", async (t) => {
  const { d, rev } = await sample(t);
  d.muteGroup(3, false, 0, rev);
  const r = d.arrangementSnapshot();
  for (let k = 1; k <= 10; k++) d.muteGroup(k, true, 0, r.revision);
  const b = Buffer.from(d.toBytes());
  for (let i = 0; i < 10; i++) {
    assert.equal(b.readUInt16BE(40 + 2 * i), 0xc08b);
    assert.equal(b.readUInt16BE(740 + 2 * i), 0x8003);
  }
  assert.equal(b.readUInt16BE(0x2f8), 0);
  const arr = b.readUInt32BE(1036) + 44;
  assert.equal(b.subarray(arr + 6, arr + 12).toString("hex"), "83001e00c08b");
  assert.equal(b.readUInt16BE(arr + 22), 0x8003);
  const copy = await openSonDocument(b);
  t.after(() => copy.close());
  assert.deepEqual(copy.performanceMemories(), d.performanceMemories());
  assert.throws(() => d.muteGroup(1, false, 0, rev), /changed/);
  for (const i of [-1, NaN, 0x100000000, 1 / 2])
    assert.throws(() => d.muteGroup(1, false, i, r.revision));
  assert.equal(d.muteGroup(10, false, 0, r.revision), false);
  d.undoArrangement(r.revision);
  assert.equal(d.arrangementSnapshot().entries[0].muteMask, 0);
});
test("recorded group recall is private to the active take until commit", async (t) => {
  const { d, bytes, rev } = await sample(t);
  const read = () => d.playerSong().arrangement[0].chains[0];
  const armed = () => {
    d.recordStart("overdub", 1, 5);
    d.recordInPattern(false, 0, 0, 0);
    assert.equal(d.recordGroupRecall(80, 3, 0, rev), 0x408b);
    assert.equal(d.recordGroupRecall(81, 3, 0, rev), 0);
    assert.equal(read().muteMask, 0x408b);
    assert.equal(read().muteMaskHi, 0);
    assert(bytes.equals(Buffer.from(d.toBytes())));
  };
  armed();
  d.recordCancel();
  assert.equal(read().muteMask, 0);
  armed();
  const result = d.recordCommit();
  assert.equal(result.eventsWritten, 5);
  assert.equal(result.groupsSaved, true);
  assert.equal(read().muteMask, 0xc08b);
  assert.equal(read().muteMaskHi, 0x8003);
  const b = Buffer.from(d.toBytes());
  const at = b.readUInt32BE(1024 + 37 * 4) + 44 + 12;
  assert.equal(
    b.subarray(at, at + 30).toString("hex"),
    "03701e50020003701e50040003701e50080003701e50100003701e501e00",
  );
});
test("a conflicting change preserves newer mutes and the recorded MIDI", async (t) => {
  const { d, rev } = await sample(t);
  d.recordStart("overdub", 1, 5);
  d.recordGroupRecall(40, 3, 0, rev);
  d.applyArrangement(rev, [
    { index: 0, entry: { ...d.arrangementSnapshot().entries[0], muteMask: 6 } },
  ]);
  assert.throws(() => d.recordGroupRecall(96, 4, 0, rev), /changed/);
  const result = d.recordCommit();
  assert.equal(result.groupsSaved, false);
  assert.equal(result.eventsWritten, 5);
  assert.equal(d.arrangementSnapshot().entries[0].muteMask, 6);
});
const note = (key, start, end) => ({ key, start, end, velocity: 94 });
async function live(t, arrange, high) {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setArrangeMode(arrange);
  if (high) d.setHiRes1536(true);
  d.setTransport({
    ...d.playerSong().transport,
    cycle: false,
    countInTicks: 0,
    playClick: false,
    midiClick: false,
  });
  d.createTrack(1, 0);
  d.setTrackNotes(1, 0, [
    note(50, 0, 380),
    note(54, 290, 370),
    note(64, 530, 580),
  ]);
  d.createTrack(1, 1);
  d.setTrackNotes(1, 1, [note(60, 0, 609), note(65, 437, 479)]);
  let r = d.arrangementSnapshot();
  d.applyArrangement(r.revision, [
    { index: 0, entry: { ...r.entries[0], muteMask: 1 } },
  ]);
  d.muteGroup(3, true, 0, d.arrangementSnapshot().revision);
  d.muteGroup(4, false, 0, d.arrangementSnapshot().revision);
  const song = d.playerSong();
  const f = setup(
    t,
    [song.tracks],
    song.totalTicks,
    song,
    livePlaybackSource(() => d),
  );
  f.engine.setTempo(100);
  f.engine.setMidiClockEnabled(true);
  f.engine.setPlaybackBuffer("auto");
  return { ...f, d };
}
for (const arrange of [false, true])
  for (const hi of [false, true])
    test(
      "live recalls release one held key, preserve the other and resume at the next attack · " +
        (arrange ? "Arrange" : "Pattern") +
        " · " +
        (hi ? 384 : 192),
      async (t) => {
        const { engine, synth, clocks, output, d, pump } = await live(
          t,
          arrange,
          hi,
        );
        await engine.start();
        const panics = synth.panic.mock.callCount();
        let release;
        for (let i = 1; i <= 103; i++) {
          pump(i / 50);
          if (i === 8 || i === 52) {
            const was = engine.getSongTick(),
              q = engine.spans.at(-1);
            if (i === 8) release = engine.timeAt(q, q.nextTick) - 10;
            assert(
              d.muteGroup(
                i === 8 ? 3 : 4,
                false,
                0,
                d.arrangementSnapshot().revision,
              ),
            );
            engine.refreshSong(d.playerSong(), "mutes");
            near(engine.getSongTick(), was);
            assert.equal(engine.getTempo(), 100);
            assert.equal(synth.panic.mock.callCount(), panics);
          }
        }
        const attacks = output.filter((e) => e[0] === "on").map((e) => e[1]);
        assert.deepEqual(attacks.sort(), [50, 60, 64, 65]);
        for (const key of attacks)
          assert.equal(
            output.filter((e) => e[0] === "off" && e[1] === key).length,
            1,
          );
        near(output.find((e) => e[0] === "off" && e[1] === 50)[2], release);
        near(output.find((e) => e[0] === "off" && e[1] === 60)[2], 609 / 320);
        assert(clocks.length > 40);
        for (let i = 1; i < clocks.length; i++)
          near(clocks[i] - clocks[i - 1], 60 / (100 * 24));
      },
    );
test("recording backend captures changes without restarting or tearing down the active take", async (t) => {
  const { d, engine, pump, synth } = await live(t, true, true);
  const notices = [];
  const backend = recordingBackend({
    doc: () => d,
    song: () => d.playerSong(),
    selected: () => 2,
    output: () => {},
    refresh: () => engine.refreshSong(d.playerSong()),
    notice: (s) => notices.push(s),
    error: assert.fail,
  });
  engine.setRecordingBackend(backend);
  engine.setRecordMode("overdub");
  engine.setRecordArmed(true);
  await engine.start();
  const v = d.arrangementSnapshot().revision;
  const panics = synth.panic.mock.callCount();
  for (let i = 1; i <= 55; i++) {
    pump(i / 50);
    if (i === 12 || i === 37) {
      assert.equal(engine.recordGroupRecall(i === 12 ? 3 : 4, 0, v), 1);
      engine.refreshSong(d.playerSong(), "mutes");
      assert(engine.getRecordArmed());
      assert.equal(synth.panic.mock.callCount(), panics);
    }
  }
  engine.stop();
  assert.match(notices.at(-1), /2 MIDI/);
  const changes = d.eventSnapshot(1, 2).events;
  assert.deepEqual(
    changes.map((e) => [e.data1, e.data2]),
    [
      [3, 1],
      [4, 1],
    ],
  );
  assert.equal(d.arrangementSnapshot().entries[0].muteMask, 0);
});

test("the memory keys leave editing, menus and modified browser commands alone", () => {
  const { memoryKey, muteSummary } = require("../lib/notator/memory-keys.ts");
  const { assignable, atariKey } = require("../lib/notator/atari-keys.ts");
  for (let k = 1; k <= 12; k++)
    for (const altKey of [true, false])
      for (const shiftKey of [true, false]) {
        const e = { code: "F" + k, altKey, shiftKey };
        const enabled = k <= 10 && (altKey || k > 2);
        assert.deepEqual(
          memoryKey(e),
          enabled
            ? { bank: altKey ? "groups" : "locators", key: k, store: shiftKey }
            : null,
        );
        for (const flag of [
          "ctrlKey",
          "metaKey",
          "isComposing",
          "defaultPrevented",
        ])
          assert.equal(memoryKey({ ...e, [flag]: true }), null);
        if (k <= 10) assert.equal(assignable(atariKey(e.code, 2)), k <= 2);
      }
  assert.equal(muteSummary({ low: 0xfffc, high: 0 }, false), "Muted 3–16");
  assert.equal(
    muteSummary({ low: 0xc08b, high: 0x8003 }, true),
    "Muted 1–2, 4, 8, 15–18, 32",
  );
});
test("continued chain A receives its own group on a fractional chain B launch", async (t) => {
  const { d } = await sample(t, "high-take-A");
  const { launchIndex } = require("../lib/notator/arrangement.ts");
  const r = d.arrangementSnapshot();
  d.applyArrangement(r.revision, [
    { entry: { ...r.entries[0], pattern: 2, chain: 1, tick: 372.5 } },
  ]);
  const row = d.playerSong().arrangement[1];
  assert.equal(row.tickPosition, 372.5);
  const a = d.arrangementSnapshot();
  assert.equal(launchIndex(a.entries, row), 1);
  d.recordStart("overdub", 1, 5);
  assert.equal(
    d.recordGroupRecall(387, 3, launchIndex(a.entries, row, 0), a.revision),
    0x408b,
  );
  const states = () =>
    d.playerSong().arrangement.map((r) => r.chains.map((c) => c.muteMask));
  assert.deepEqual(states(), [[0x408b], [0x408b, 0]]);
  d.recordCommit();
  assert.deepEqual(states(), [[0xc08b], [0xc08b, 0]]);
});
test("a locator recall changes both edges in a single seek and leaves Cycle alone", async (t) => {
  const { engine, pump } = await live(t, false, true);
  engine.setLocators(0, 500);
  engine.setCycle(true);
  await engine.start();
  pump(0.25);
  const spy = t.mock.method(engine, "seekSongTick");
  engine.setLocators(19.5, 70.5, true);
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(spy.mock.calls[0].arguments[0], 19.5);
  assert.deepEqual(engine.getLocators(), { left: 19.5, right: 70.5 });
  assert(engine.getCycle());
});
test("a live mute removes a future tempo change while keeping timestamps already issued", async (t) => {
  const { d, engine, clocks, output, pump, synth } = await live(t, true, true);
  d.recordStart("overdub", 1, 0);
  d.recordInPattern(false, 0, 0, 0);
  assert(d.recordTempo(310.5, 60));
  d.recordCommit();
  const s = d.playerSong();
  assert.equal(s.tempoMap.find((e) => e.tick === 310.5)?.bpm, 60);
  engine.refreshSong(s);
  engine.setTempo(100);
  await engine.start();
  const panics = synth.panic.mock.callCount();
  for (let n = 1; n < 105; n++) {
    pump(n / 50);
    if (n === 10) {
      const tick = engine.getSongTick();
      d.muteGroup(3, false, 0, d.arrangementSnapshot().revision);
      const after = d.playerSong();
      assert(!after.tempoMap.some((e) => e.bpm === 60));
      engine.refreshSong(after, "mutes");
      assert.equal(engine.getSongTick(), tick);
    }
  }
  near(output.find((e) => e[0] === "on" && e[1] === 65)[2], 437 / 320);
  for (let i = 1; i < clocks.length; i++)
    near(clocks[i] - clocks[i - 1], 60 / (100 * 24));
  assert.equal(synth.panic.mock.callCount(), panics);
});

test("number-row pairs expire after a second. Empty patterns keep song, Undo and view state separate", async (t) => {
  const { PatternDigits } = require("../lib/notator/memory-keys.ts");
  const digits = new PatternDigits();
  const { d, bytes } = await sample(t, "normal-store-7");
  assert.equal(digits.press(0, 0, d), null);
  assert.equal(digits.press(2, 20, d), 2);
  assert.equal(digits.press(1, 1019, d), 21);
  assert.equal(digits.press(7, 1020, d), 7);
  assert.equal(digits.press(5, 2021, d), 5);
  assert.equal(digits.press(0, 2022, d), 50);
  assert.equal(digits.press(7, 2023, d), 7);
  assert.equal(digits.press(3, 2024, {}), 3);
  assert(d.inspectPattern(99));
  assert(!d.inspectPattern(37));
  assert.throws(() => d.inspectPattern(65537));
  const s = d.playerSong();
  assert.equal(s.patterns.length, 100);
  assert.equal(s.patterns[99].index, 99);
  assert.deepEqual(s.patterns[99].tracks, []);
  assert.deepEqual(d.patternTracks(99), []);
  assert(bytes.equals(Buffer.from(d.toBytes())));
  d.setTransport({ ...s.transport, cycle: true });
  assert.equal(d.playerSong().patterns[99].index, 99);
  assert(d.createTrack(99, 0));
  assert.equal(d.playerSong().patterns[99].tracks[0].slot, 1600);
});
test("in Pattern mode a different pattern follows the selected Arrange cursor, including the upper bank", async (t) => {
  const { d, rev } = await sample(t, "double-take-P");
  const first = d.arrangementSnapshot().entries[0];
  d.applyArrangement(rev, [
    {
      entry: {
        ...first,
        pattern: 3,
        chain: 2,
        tick: 0,
        muteMask: 3,
        muteMaskHi: 2,
      },
    },
  ]);
  const keys = (p) =>
    d
      .patternTracks(p)
      .filter((t) => t.events.length)
      .map((t) => t.slot);
  assert.equal(keys(1).length, 32);
  d.patternMuteSource(0, 2);
  assert.equal(keys(1).length, 29);
  assert.equal(keys(1)[0], 34);
  assert(!keys(1).includes(49));
  assert.equal(keys(2).length, 14);
  assert.equal(keys(2)[0], 50);
  d.setArrangeMode(true);
  assert.equal(keys(1).length, 32);
});
test("a note edit after a mute can keep the queue even as Arrange tracks drop out", async (t) => {
  const { d, engine, pump, output, synth } = await live(t, true, true);
  await engine.start();
  const queue = engine.spans[0],
    panics = synth.panic.mock.callCount();
  pump(0.11);
  d.muteGroup(3, false, 0, d.arrangementSnapshot().revision);
  engine.refreshSong(d.playerSong(), "mutes");
  pump(0.25);
  d.setTrackNotes(1, 1, [note(60, 0, 609), note(70, 437, 479)]);
  engine.refreshSong(d.playerSong(), { notes: 33 });
  assert.equal(engine.spans[0], queue);
  for (let n = 14; n < 100; n++) pump(n / 50);
  assert.equal(synth.panic.mock.callCount(), panics);
  assert.deepEqual(
    output.filter((e) => e[0] === "on").map((e) => e[1]),
    [50, 60, 70],
  );
});
