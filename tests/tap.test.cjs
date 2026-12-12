const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { probe } = require("../tools/oracle/tap321.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { recordingBackend } = require("../lib/playback/recording.ts");
const { songSyncMode } = require("../lib/playback/engine.ts");
const { tempoTap } = require("../lib/midi/tempo-tap.ts");
const { setup } = require("./playback-fixture.cjs");

async function player(t, scale, opts = {}) {
  const { engine, pump, output, clocks } = setup(t, [[]]);
  const doc = await openSonDocument((await probe(scale, opts))[0]);
  t.after(() => doc.close());
  engine.loadSong(
    doc.songData(),
    livePlaybackSource(() => doc),
  );
  engine.setSyncMode(songSyncMode(doc.songFlags().displaySyncMode));
  engine.setMidiClockEnabled(!doc.songFlags().midiClockTxOff);
  engine.setRecordingBackend(
    recordingBackend({
      doc: () => doc,
      song: () => doc.songData(),
      selected: () => 0,
      output() {},
      refresh: () => engine.refreshSong(doc.songData()),
      notice() {},
      error: assert.fail,
    }),
  );
  const tempos = [],
    starts = [];
  const host = {
    current: () => doc,
    tempo: (b, save) => tempos.push([b, save]),
    started: () => starts.push(1),
    error: assert.fail,
  };
  let now = 0;
  const to = (at) => {
    while (now + 99 < at) {
      now += 83;
      pump(now / 1000);
    }
    now = at;
    pump(at / 1000);
  };
  const send = async (
    at,
    data = [0x93, 65, 102],
    delay = 0,
    remote = false,
  ) => {
    to(at + delay);
    const result = tempoTap(doc, engine, host, { timestamp: at, data }, remote);
    if (!remote) engine.recordIncomingMidi(data, 0, at, true);
    await result?.launch;
    return result;
  };
  return { engine, doc, to, tempos, starts, send, output, clocks };
}
for (const scale of [1, 2]) {
  test(
    "tap detection and all eleven divisions at " + 192 * scale + " PPQN",
    async (t) => {
      const { engine, doc, send } = await player(t, scale, { last: 3 });
      assert.equal(engine.getSyncMode(), "tap");
      assert.equal(await send(0, [0x94, 62, 99]), undefined);
      assert.equal(await send(1, [0x93, 62, 0]), undefined);
      assert.equal(await send(2, [0x83, 62, 127]), undefined);
      assert.equal((await send(3, [0x93, 115, 98])).preTapsRemaining, 4);
      assert.equal((await send(503, [0x90, 10, 86])).preTapsRemaining, 3);
      assert.equal((await send(3000)).preTapsRemaining, 4);
      for (const [index, base] of [
        192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 1,
      ].entries()) {
        const c = doc.tapStepConfig(index);
        assert.equal(c.tapStepTicks, base === 1 ? 1 : base * scale);
        assert.equal(c.debounceTicks, c.tapStepTicks >> 4);
        assert.equal(c.midiNote, 60);
        assert.equal(c.midiVelocity, 64);
      }
      await engine.start();
      assert.equal(await send(3500), undefined);
      assert.equal(engine.getTempo(), 120);
    },
  );
  test(
    "Tap Record captures the downbeat and the Stop adjustment at " +
      192 * scale +
      " PPQN",
    async (t) => {
      const { doc, engine, starts, send, tempos, clocks } = await player(
        t,
        scale,
      );
      engine.setRecordMode("fresh");
      engine.setRecordArmed(true);
      engine.setCountInTicks(768);
      for (let i = 0; i < 5; i++) {
        const result = await send(i * 500);
        assert.equal(result.startPlayback, i === 4);
        assert.equal(engine.isRecordingActive(), i === 4);
        if (i < 4) await send(i * 500 + 100, [0x83, 65, 75]);
      }
      assert.deepEqual(starts, [1]);
      assert.deepEqual(tempos, [[120.04, false]]);
      await send(2100, [0x83, 65, 75]);
      await send(2510, [0x93, 65, 108], 21);
      await send(2610, [0x83, 65, 45]);
      await send(3012, [0x9e, 38, 95], 0, true);
      engine.stop();
      const result = await openSonDocument(doc.toBytes());
      t.after(() => result.close());
      const e = result.eventSnapshot(1, 0).events;
      assert.deepEqual(
        e.filter((x) => x.status === 9).map((x) => [x.fileTick, x.data2]),
        [
          [0, 102],
          [192 * scale, 108],
        ],
      );
      assert.deepEqual(
        e.filter((x) => x.status === 8).map((x) => x.data2),
        [75, 45],
      );
      const commands = e.filter((x) => x.status === 7);
      assert.equal(commands[0].commandValue, 1200400);
      assert.deepEqual(
        commands.map((e) => e.fileTick),
        [0, 192 * scale, 384 * scale],
      );
      assert.ok(commands[1].commandValue < commands[0].commandValue);
      assert.ok(clocks.length >= 48);
      assert.ok(clocks.every((v, i) => i === 0 || v > clocks[i - 1]));
      assert.equal(result.undoTrack(), 32);
      assert.equal(result.eventSnapshot(1, 0).events.length, 8);
    },
  );
}
test("tempo-only take leaves notes, monitoring and Slot 5 intact", async (t) => {
  const { doc, engine, to } = await player(t, 2);
  const ref = doc.refTrack();
  engine.setRecordMode("tempo");
  engine.setRecordArmed(true);
  await engine.start();
  to(250);
  assert.equal(engine.recordIncomingMidi([0x90, 111, 99]), false);
  engine.recordIncomingNoteOn(103, 99);
  engine.recordIncomingNoteOff(103);
  assert.equal(engine.recordTempo(105.1234), true);
  to(500);
  engine.stop();
  const e = doc.eventSnapshot(1, 0).events;
  assert.equal(e.length, 9);
  assert.deepEqual(
    e.filter((x) => x.status === 7).map((x) => [x.fileTick, x.commandValue]),
    [[192, 1051234]],
  );
  assert.deepEqual(doc.refTrack(), ref);
});
test("screen mute recording is restricted to the target track bank", async (t) => {
  const { doc, engine, to } = await player(t, 1);
  engine.setRecordArmed(true);
  await engine.start();
  to(250);
  engine.toggleMute(35);
  engine.toggleMute(51);
  engine.toggleSolo(34);
  to(500);
  engine.toggleMute(35);
  engine.stop();
  const e = doc.eventSnapshot(1, 0).events;
  assert.deepEqual(
    e.filter((x) => x.status === 7).map((x) => [x.fileTick, x.data1, x.data2]),
    [
      [96, 3, 4],
      [192, 4, 4],
    ],
  );
});
