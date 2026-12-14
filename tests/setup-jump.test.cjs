const { test, assert, h, $, button, mount, click, act } = require("./dom.cjs");
const {
  SysexEditorDialog,
} = require("../components/dialogs/SysexEditorDialog.tsx");
const { cases, input } = require("../tools/oracle/setup321.cjs");
const {
  openSonDocument,
  playback,
} = require("../tools/oracle/midi-corpus.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { checkOpening } = require("../lib/playback/setup-jump.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

async function local(t, key = "bank_120_2") {
  const doc = await openSonDocument(await input(cases[key]));
  const song = doc.songData(),
    engine = new PlaybackEngine(),
    synth = engine.getSynth(),
    attacks = [],
    clock = [];
  let ms = 0;
  t.mock.method(performance, "now", () => ms);
  for (const name of [
    "init",
    "panic",
    "playClick",
    "resetControllers",
    "preloadForSong",
    "noteOff",
  ])
    t.mock.method(synth, name, () => {});
  t.mock.method(synth, "noteOn", (_, key) => attacks.push(key));
  t.mock.method(synth, "getAudioContext", () => ({
    currentTime: 12 + ms / 1000,
  }));
  engine.setAtariTiming(true);
  engine.loadSong(
    song,
    livePlaybackSource(() => doc),
  );
  engine.setMidiClockEnabled(true);
  engine.setMidiClockTransport({
    sendSpp: (spp) => clock.push(spp),
    sendRealtime: (b) => clock.push(b),
  });
  t.after(() => {
    engine.destroy();
    doc.close();
  });
  return {
    doc,
    engine,
    song,
    attacks,
    clock,
    advance(n) {
      const until = ms + n;
      for (; ms <= until; ms += 31) {
        clearTimeout(engine.schedulerTimer);
        engine.scheduleLoop();
      }
    },
  };
}
test("one synth replay cuts only the opening notes and a normal Start plays them again", async (t) => {
  const { doc, engine, attacks, clock, advance } = await local(t);
  const source = doc.toBytes();
  const plan = engine.inspectSetupJump(1, 0);
  assert.equal(plan.output, undefined);
  assert.deepEqual(
    [plan.attacks, plan.releases, plan.resume, plan.position],
    [15, 14, 912, 19],
  );
  assert.equal(clock.length, 0);
  await engine.start(false, plan);
  advance(3000);
  assert.deepEqual(attacks, [55]);
  assert.deepEqual(clock.slice(0, 4), [250, 248, 19, 248]);
  engine.stop();
  attacks.length = 0;
  clock.length = 0;
  await engine.start();
  advance(3000);
  assert.deepEqual(
    attacks,
    Array.from({ length: 16 }, (_, i) => 40 + i),
  );
  assert(!clock.includes(19));
  assert.deepEqual(doc.toBytes(), source);
});
test("setup replay refuses a different packet, output or session before any MIDI is sent", async (t) => {
  const { engine, clock, attacks } = await local(t);
  const plan = engine.inspectSetupJump(1, 0);
  plan.packet[2] ^= 1;
  await assert.rejects(engine.start(false, plan), /changed/);
  assert.deepEqual(clock, []);
  assert.deepEqual(attacks, []);
  const sent = [];
  const out = { id: "A", name: "Virtual synth", send: (b) => sent.push(b) };
  engine.setMidiOutput(out);
  assert.match(engine.inspectSetupJump(1, 0).reason, /DIN cable/);
  engine.setDinTiming(true);
  const midi = engine.inspectSetupJump(1, 0);
  assert.equal(midi.output.id, "A");
  engine.setMidiOutput({ ...out, id: "B" });
  sent.length = clock.length = 0;
  await assert.rejects(engine.start(false, midi), /changed/);
  assert.equal(sent.length + clock.length, 0);
  engine.setAllowSongSysEx(false);
  assert.match(engine.inspectSetupJump(1, 0).reason, /local song/);
  engine.setAllowSongSysEx(true);
  const fresh = engine.inspectSetupJump(1, 0);
  await engine.start(false, fresh, AbortSignal.abort());
  assert.equal(sent.length + clock.length, 0);
  engine.setTempo(135);
  assert.match(engine.inspectSetupJump(1, 0).reason, /saved tempo/);
});
test("a second packet, malformed packet, controller, reply gate or crossed window prevents replay", async (t) => {
  const { doc } = await local(t);
  const timing = doc.sysexTiming(1, 0),
    parts = doc.rowTracks(0),
    slot = parts[0].slot;
  const check = (tracks, end = 6144) =>
    checkOpening(timing, slot, tracks, end, 1, 0);
  const sysex = parts[0].events[0];
  assert.equal(check(parts).attacks, 15);
  assert(check(parts, 911).reason);
  for (const event of [
    sysex,
    { type: "control_change", tick: 48, controller: 7, value: 120 },
    { type: "note_on", tick: 0, note: 64, velocity: 75 },
  ])
    assert(check([...parts, { slot: 99, port: 0, events: [event] }]).reason);
  const data = Array.from(sysex.data);
  data[10] = 0xff;
  for (const part of [
    { ...sysex, data },
    { ...sysex, waits: [[22, 43]] },
  ])
    assert(check([{ ...parts[0], events: [part] }, parts[1]]).reason);
});
for (const [tempo, spp, count] of [
  [120, 19, 3],
  [180, 29, 0],
]) {
  test(
    "Atari setup replay retains the ST suffix and places SPP before the resumed F8 at " +
      tempo +
      " BPM",
    async (t) => {
      const doc = await openSonDocument(
        await input(cases["bank_" + tempo + "_2"]),
      );
      t.after(() => doc.close());
      const song = doc.songData();
      let jump;
      const baseline = await playback(doc, song, 0, 1920, [], (engine) => {
        engine.setDinTiming(true);
        jump = engine.inspectSetupJump(1, 0);
        engine.setDinTiming(false);
      });
      const trace = [];
      const messages = baseline.messages.filter(
        (m) => m.bytes[0] === 240 || m.tick >= spp * 48,
      );
      const clocks = baseline.clocks.slice(spp * 6 - 1);
      const paced = await playback(
        doc,
        song,
        0,
        1920,
        trace,
        null,
        { ...baseline, messages, clocks, spp: [...baseline.spp, spp] },
        false,
        jump,
      );
      assert.equal(paced.packets.length, count + 1);
      const i = trace.findIndex((m) => m.bytes[0] === 240);
      assert.deepEqual(
        trace.slice(i - 1, i + 3).map((m) => m.bytes[0]),
        [248, 240, 242, 248],
      );
      assert.equal(trace[i + 1].bytes[1], spp);
      assert(Math.abs(paced.pulses[1] - paced.pulses[0] - 2630.65) < 4);
    },
  );
}
test("opening a comparison never sends, cloud songs have no replay, and a second action is required", async (t) => {
  const { engine, doc, song, clock } = await local(t);
  let requested = 0;
  const view = (local) =>
    h(SysexEditorDialog, {
      open: true,
      song,
      doc,
      local,
      patternIndex: 1,
      selectedTrack: 0,
      onSendDump: () => assert.fail(),
      onEnableSysex: () => assert.fail(),
      onCheckJump: () => engine.inspectSetupJump(1, 0),
      onPlayJump: async (p) => {
        assert.equal(p.attacks, 15);
        requested++;
      },
      onClose() {},
    });
  const update = await mount(t, view(false));
  assert.equal(button("Compare Atari jump"), undefined);
  await update(view(true));
  await click(button("Compare Atari jump"));
  assert.match(
    $('section[aria-label="Atari jump replay"]').textContent,
    /15 note starts and 14 releases/,
  );
  assert.equal(requested, 0);
  assert.deepEqual(clock, []);
  await act(async () => button("Play Atari jump").click());
  assert.equal(requested, 1);
});
