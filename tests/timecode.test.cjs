const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  livePlaybackSource,
} = require("../lib/son-parser/wasm-adapter.ts");
const { songSyncMode } = require("../lib/playback/engine.ts");
const { setup } = require("./playback-fixture.cjs");

const hour = 25 * 60 * 60;
function fields(frame) {
  return [
    32 + Math.floor(frame / hour),
    Math.floor(frame / 1500) % 60,
    Math.floor(frame / 25) % 60,
    frame % 25,
  ];
}
function stream(frame) {
  const pieces = fields(frame)
    .reverse()
    .flatMap((n) => [n & 15, n >> 4]);
  return pieces.map((x, i) => [0xf1, x + 16 * i]);
}
async function setupTimecode(t, scale = 1) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  if (scale === 2) doc.setHiRes1536(true);
  doc.setArrangeMode(false);
  doc.setSongFlags({ ...doc.songFlags(), displaySyncMode: 2 });
  doc.setTransport({
    ...doc.songData().transport,
    cycle: false,
    playClick: false,
    midiClick: false,
    countInTicks: 0,
  });
  doc.createFixedRef(0, 3072, 1200000, hour * 80, 1);
  doc.setTrackNotes(
    1,
    0,
    Array.from({ length: 12 }, (_, i) => ({
      start: 96 * i,
      end: 96 * i + 67,
      key: 60 + i,
      velocity: 98,
    })),
  );
  const p = setup(t, [[]]);
  const { engine, pump } = p;
  engine.loadSong(
    doc.songData(),
    livePlaybackSource(() => doc),
  );
  engine.setSyncMode(songSyncMode(doc.songFlags().displaySyncMode));
  const feed = async (at, list) => {
    pump(at);
    for (const msg of list) {
      const value = doc.readMtc(msg, at * 1000);
      if (value) await engine.onTimecode(value, at * 1000);
    }
  };
  const forward = (at, frame) => feed(at, stream(hour + frame - 2));
  const reverse = (at, frame) => feed(at, stream(hour + frame).reverse());
  const locate = (at, frame) =>
    feed(at, [[0xf0, 127, 127, 1, 1, ...fields(hour + frame), 0xf7]]);
  return { ...p, doc, feed, forward, reverse, locate };
}

for (const scale of [1, 2])
  test(
    "two-frame windows follow the .REF across a stalled timer at scale " +
      scale,
    async (t) => {
      const { forward, reverse, locate, engine, output, clocks, pump } =
        await setupTimecode(t, scale);
      engine.setMidiClockEnabled(true);
      engine.setTempo(53);
      engine.setCycle(true);
      engine.setLocators(0, 192);
      assert.equal(engine.getClockState(), "ready");
      await locate(0, 25);
      assert.equal(engine.getSongTick(), 384);
      assert.equal(output.length, 0);
      await reverse(0.08, 15);
      assert.ok(Math.abs(engine.getSongTick() - 230.4) < 1);
      assert.equal(output.length, 0);
      for (let i = 0; i < 15; i++) await forward(0.2 + 0.08 * i, 2 * i);
      assert.equal(engine.getClockState(), "locked");
      assert.equal(engine.getEffectiveBpm(), 120);
      assert.ok(Math.abs(engine.getSongTick() - 430) < 2);
      pump(1.43);
      const attacks = output.filter((e) => e[0] === "on");
      assert.deepEqual(
        attacks.map((e) => e[1]),
        [60, 61, 62, 63, 64],
      );
      attacks.forEach((e, i) =>
        assert.ok(Math.abs(e[2] - 0.2 - i * 0.25) < 0.003),
      );
      assert.equal(clocks.length, 58);
      assert.ok(clocks.every((x, i) => !i || x > clocks[i - 1]));
      pump(1.7);
      assert.equal(engine.getClockState(), "waiting");
      assert.ok(Math.abs(engine.getSongTick() - 460.8) < 1);
      await forward(2, 50);
      assert.equal(engine.getClockState(), "locked");
      assert.equal(engine.getSongTick(), 768);
      assert.equal(output.filter((e) => e[0] === "on").at(-1)[1], 68);
      engine.stop();
      await forward(2.08, 52);
      assert.equal(engine.getState(), "stopped");
      await forward(2.16, 54);
      assert.equal(engine.getState(), "stopped");
      await locate(2.24, 0);
      await forward(2.32, 0);
      assert.equal(engine.getClockState(), "locked");
      await reverse(2.4, 25);
      assert.equal(engine.getClockState(), "ready");
      assert.equal(engine.getSongTick(), 384);
    },
  );

test("missing references, mismatched rates, partial frames and out-of-range locates cannot start", async (t) => {
  const { engine, doc, feed, forward, output } = await setupTimecode(t);
  await feed(0, stream(hour - 2).slice(0, 5));
  await feed(0.2, stream(hour - 2).slice(5));
  assert.equal(engine.getClockState(), "ready");
  await forward(0.28, -3);
  assert.equal(output.length, 0);
  doc.setSmpteFps(0);
  await forward(0.36, 0);
  assert.equal(engine.getClockState(), "ready");
  doc.deleteRefTrack();
  assert.equal(doc.hasTimecode(), false);
  await forward(0.44, 0);
  assert.equal(engine.getClockState(), "ready");
  assert.equal(output.length, 0);
});

test("manual start ignores tape motion until stop and a song switch cancels pending audio startup", async (t) => {
  const { engine, locate, forward, synth } = await setupTimecode(t);
  await engine.start();
  assert.equal(engine.getClockState(), "local");
  await locate(0.1, 25);
  assert.ok(engine.getSongTick() < 60);
  await forward(0.18, 28);
  assert.equal(engine.getClockState(), "local");
  engine.stop();
  let release;
  synth.init = () =>
    new Promise((done) => {
      release = done;
    });
  const p = forward(0.26, 30);
  engine.unloadSong();
  release();
  await p;
  assert.equal(engine.getState(), "stopped");
});

test("frame entry, sparse reference edits and odd file ticks survive a save", async (t) => {
  const { doc } = await setupTimecode(t, 2);
  assert.equal(doc.formatTimecode(1, doc.tickToSmpte(0)), "01:00:00:00");
  assert.equal(doc.parseTimecode(2, "00:01:00;00"), -1);
  assert.equal(doc.parseTimecode(2, "00:01:00;02.01"), 144001);
  assert.equal(doc.parseTimecode(1, "7200000"), hour * 80);
  assert.equal(doc.parseTimecode(1, "00:00:00:25"), -1);
  assert.equal(doc.parseTimecode(1, "00:00:00:24.80"), -1);
  doc.createFixedRef(0.5, 768.5, 1200000, hour * 80, 1);
  assert.equal(doc.smpteToTick(hour * 80), 0.5);
  assert.equal(doc.tickToSmpte(0.5), hour * 80);
  doc.shiftRefTicks(0.5);
  assert.equal(doc.tickToSmpte(1), hour * 80);
  assert.equal(doc.smpteToTick(hour * 80), 1);
  const other = await openSonDocument(doc.toBytes());
  t.after(() => other.close());
  assert.equal(other.tickToSmpte(1), hour * 80);
  assert.equal(other.songFlags().displaySyncMode, 2);
});
for (const scale of [1, 2]) {
  test(
    "Fittime, Undo and ramp endpoints use song coordinates at scale " + scale,
    async (t) => {
      const d = await newSonDocument();
      t.after(() => d.close());
      if (scale === 2) d.setHiRes1536(true);
      const tick = scale === 2 ? 112.5 : 112;
      const state = {
        startTick: tick,
        endTick: tick + 768,
        smpteSubframes: 4000,
        tempo10000: 1200000,
      };
      for (const [code, fps] of [
        [0, 24],
        [1, 25],
        [2, 30],
        [3, 30],
      ]) {
        const s = { ...state, smpteSubframes: fps * 160 };
        assert.deepEqual(
          d.fittimeComputeTempo({ ...s, tempo10000: 0 }, true, code),
          s,
        );
        assert.deepEqual(
          d.fittimeComputeEndTick({ ...s, endTick: 0 }, code),
          s,
        );
      }
      assert.equal(d.hasTimecode(), false);
      const result = d.fittimeInsertTempoEvent(state, 1, 0);
      assert.equal(result.startTick, tick + 768);
      assert.equal(d.eventSnapshot(1, 0).events[0].fileTick, tick * scale);
      assert.equal(d.undoTrack(), 32);
      assert.equal(d.songData().patterns[1].tracks.length, 0);
      d.createFixedRef(tick, tick + 384, state.tempo10000, 0, 1);
      const values = () => d.refTrack().events.map((e) => e.tempo10000);
      assert.equal(
        d.transformTempoEvents(65535, 0, tick, tick + 384, {
          op: "linearRampByTick",
          startTick: tick,
          endTick: tick + 384,
          start10000: 1000000,
          end10000: 1200000,
        }),
        3,
      );
      assert.deepEqual(values(), [1000000, 1100000, 1200000]);
      assert.equal(
        d.transformTempoEvents(65535, 0, tick, tick + 384, {
          op: "offset",
          delta10000: 50000,
        }),
        3,
      );
      assert.deepEqual(values(), [1050000, 1150000, 1250000]);
      assert.equal(d.undoTrack(), 5);
      assert.deepEqual(values(), [1000000, 1100000, 1200000]);
      assert.equal(d.shiftRefSmpte(80), true);
      assert.equal(d.tickToSmpte(tick), 80);
      assert.equal(d.undoTrack(), 5);
      assert.equal(d.tickToSmpte(tick), 0);
    },
  );
}

test("a pre-roll crossing the reference start keeps the first attack at its subframe", async (t) => {
  const { doc, output, forward } = await setupTimecode(t);
  doc.createFixedRef(0, 768, 1200000, hour * 80 + 41, 1);
  await forward(0, -2);
  assert.equal(output.length, 0);
  await forward(0.08, 0);
  assert.equal(output.length, 1);
  assert.ok(Math.abs(output[0][2] - 0.1005) < 0.0001);
  await forward(0.16, 2);
  assert.equal(output.length, 1);
});

// Optional corpus check. Use the archived 25-fps one-hour reference with a
// 94 BPM guide and a different song tempo. No wall clock or hardware needed.
const source = process.env.SON_321_PAL_REF;
for (const input of ["MTC", "LTC"]) test(
  "follow every message and outgoing clock in the 801-point reference via " + input,
  { skip: !source },
  async (t) => {
    const doc = await openSonDocument(require("node:fs").readFileSync(source));
    t.after(() => doc.close());
    const song = doc.songData(),
      start = song.startTick || 0;
    assert.equal(doc.smpteFps(), 1);
    assert.equal(doc.refTrack().events.length, 801);
    assert.equal(doc.tickToSmpte(0), hour * 80);
    assert.equal(song.stopTick, 44544);
    const expected = await require("../tools/oracle/midi-corpus.cjs").playback(
      doc,
      song,
      start,
      song.stopTick,
    );
    const { engine, pump, clocks } = setup(t, [[]]);
    engine.loadSong(
      song,
      livePlaybackSource(() => doc),
    );
    engine.setSyncMode("mtc");
    const recv = [];
    const sink = {
      id: "A",
      send(bytes, time) {
        if (time != null) recv.push({ bytes, time });
      },
      clear() {},
    };
    const spare = { id: "other", send() {}, clear() {} };
    engine.setMidiOutput(sink, (p) => (p === 0 ? sink : spare));
    engine.setMidiClockEnabled(true);
    engine.setLocateChaseProvider((a, b, c) => doc.locateChase(a, b, c, false));
    if (input === "MTC") {
      for (let i = 0; i < 4000; i++) {
        const at = i * 0.08;
        pump(at);
        for (const m of stream(hour + i * 2 - 2)) {
          const r = doc.readMtc(m, at * 1000);
          if (r) await engine.onTimecode(r, at * 1000);
        }
        if (engine.getState() === "stopped" && i > 0) break;
      }
    } else {
      const sr = 48000;
      let high = false;
      for (let i = 0; i < 320; i++) {
        const pcm = doc.ltcPcm(1, hour - 5, sr, i * sr, sr);
        const edges = [];
        for (let j = 0; j < pcm.length; j++) {
          if (high ? pcm[j] < -550 : pcm[j] > 550) {
            high = !high;
            edges.push(i * sr + j);
          }
        }
        for (const packet of doc.readLtcEdges(Uint32Array.from(edges), sr)) {
          const at = packet.edge / sr - 0.2;
          if (at < 0) continue;
          pump(at);
          await engine.onTimecode(packet, at * 1000);
          if (engine.getState() === "stopped") break;
        }
        if (engine.getState() === "stopped") break;
      }
    }
    assert.equal(engine.getState(), "stopped");
    recv.sort((a, b) => a.time - b.time);
    assert.equal(recv.length, expected.messages.length);
    assert.equal(clocks.length, expected.clocks.length);
    let max = 0;
    for (const [i, m] of expected.messages.entries()) {
      assert.deepEqual(recv[i].bytes, m.bytes);
      const diff = Math.abs(
        recv[i].time - (doc.tickToSmpte(m.tick) - hour * 80) / 2,
      );
      max = Math.max(diff, max);
    }
    t.diagnostic(
      JSON.stringify({ messages: recv.length, clocks: clocks.length, max }),
    );
    assert.ok(max < 1);
  },
);
