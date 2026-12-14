const { test, assert, h, $, button, mount, click, act } = require("./dom.cjs");
const {
  SysexEditorDialog,
} = require("../components/dialogs/SysexEditorDialog.tsx");
const { cases, input } = require("../tools/oracle/setup321.cjs");
const {
  source,
  burst,
  timer,
  scan,
  muted,
} = require("../tools/oracle/burst321.cjs");
const {
  openSonDocument,
  playback,
} = require("../tools/oracle/midi-corpus.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const {
  checkOpening,
  chooseLanding,
} = require("../lib/playback/setup-jump.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const later = require("../tools/oracle/later321.cjs");

async function local(t, key = "bank_120_2") {
  const doc = await openSonDocument(
    key instanceof Uint8Array
      ? key
      : typeof key === "string"
        ? await input(cases[key])
        : await source(key),
  );
  const song = doc.songData(),
    engine = new PlaybackEngine(),
    synth = engine.getSynth(),
    attacks = [],
    releases = [],
    clock = [];
  let ms = 0;
  t.mock.method(performance, "now", () => ms);
  for (const name of [
    "init",
    "panic",
    "playClick",
    "resetControllers",
    "preloadForSong",
  ])
    t.mock.method(synth, name, () => {});
  t.mock.method(synth, "noteOn", (_, key) => attacks.push(key));
  t.mock.method(synth, "noteOff", (_, key) => releases.push(key));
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
    releases,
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
test("delayed jumps reproduce the message order and clocks in 336 original 3.21 runs", async () => {
  const fixture = require("./fixtures/later321.json");
  assert.equal(Object.keys(fixture).length, 336);
  assert.deepEqual(Object.keys(later.cases), Object.keys(fixture));
  const totals = {
    alternate: 0,
    held: 0,
    attacks: 0,
    releases: 0,
    messages: 0,
    clocks: 0,
  };
  for (const [name, p] of Object.entries(later.cases)) {
    const [live, digest] = fixture[name];
    const result = await later.compare(await later.source(p), p, live);
    assert.equal(result.actual, digest, name);
    assert(result.timerError <= 2, name);
    for (const k of Object.keys(totals)) totals[k] += result[k];
  }
  assert.deepEqual(totals, {
    alternate: 11,
    held: 1670,
    attacks: 13095,
    releases: 14491,
    messages: 43397,
    clocks: 122934,
  });
});

test("a later dump keeps the opening, closes held keys without Clock Tx, and needs confirmation", async (t) => {
  const bytes = await later.source(later.cases["92.11_1_384_1"]);
  const { engine, doc, song, advance, attacks, releases, clock } = await local(
    t,
    bytes,
  );
  engine.setMidiClockEnabled(false);
  let selected;
  await mount(
    t,
    h(SysexEditorDialog, {
      open: true,
      song,
      doc,
      local: true,
      patternIndex: 1,
      selectedTrack: 0,
      onCheckJump: () => engine.inspectSetupJump(1, 0),
      onPlayJump: async (p) => {
        selected = p;
      },
      onSendDump: () => assert.fail(),
      onEnableSysex: () => assert.fail(),
      onClose() {},
    }),
  );
  await click(button("Compare Atari jump"));
  const panel = $('section[aria-label="Atari jump replay"]');
  assert.match(panel.textContent, /Transfer at/);
  assert.match(panel.textContent, /Earlier notes play normally/);
  assert.equal(selected, undefined);
  assert.deepEqual(attacks, []);
  await act(async () => button("Play Atari jump").click());
  assert.equal(selected.through, 384);
  assert.equal(selected.position, 50);
  await engine.start(false, selected);
  advance(3800);
  const starts = attacks.length;
  assert(starts > 15);
  assert.deepEqual(attacks.slice(-6), [37, 52, 93, 28, 47, 83]);
  assert(!releases.includes(93));
  advance(2800);
  assert.equal(attacks.length, starts);
  advance(2100);
  assert.deepEqual(
    releases.slice(releases.indexOf(83), releases.indexOf(83) + 6),
    [83, 47, 28, 93, 52, 37],
  );
  assert(attacks.length > starts);
  assert.deepEqual(clock, []);
  assert(Buffer.from(doc.toBytes()).equals(bytes));
});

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
  plan.packets[0].data[2] ^= 1;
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
test("a later packet, malformed packet, controller, reply gate or crossed window prevents replay", async (t) => {
  const { doc } = await local(t);
  const timing = doc.sysexTiming(1, 0),
    parts = doc.rowTracks(0),
    slot = parts[0].slot;
  const check = (tracks, end = 6144) =>
    checkOpening(timing, slot, tracks, end, 1, 0, doc.openingTiming);
  const sysex = parts[0].events[0];
  assert.equal(check(parts).attacks, 15);
  assert(check(parts, 911).reason);
  for (const event of [
    { ...sysex, tick: 10 },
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
test("opening tracks share one ring and recheck every packet and mute before send", async (t) => {
  const { engine, clock, doc } = await local(t, burst["120_2_50-50_tracks"]);
  assert.equal(doc.sysexTiming(1, 0).risk, "low");
  assert.equal(doc.sysexTiming(1, 2).risk, "low");
  const jump = engine.inspectSetupJump(1, 0);
  assert.equal(jump.position, 19);
  assert.equal(jump.bytes, 8192);
  assert.equal(jump.packets.length, 2);
  assert.equal(jump.skipped, 0);
  jump.packets[1].data[3] ^= 1;
  await assert.rejects(engine.start(false, jump), /changed/);
  assert.equal(clock.length, 0);
  const next = engine.inspectSetupJump(1, 2);
  engine.toggleMute(next.packets[0].slot);
  await assert.rejects(engine.start(false, next), /No opening jump/);
  assert.equal(clock.length, 0);
});

test("a later packet the Atari missed is synth-only, including when routing changes during inspection", async (t) => {
  const { engine, clock } = await local(t, burst["120_2_90-10_steps"]);
  const plan = engine.inspectSetupJump(1, 0);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.bytes, 7372);
  assert.equal(plan.position, 17);
  const sent = [];
  engine.setMidiOutput({ id: "A", send: (b) => sent.push(b) });
  engine.setDinTiming(true);
  sent.length = 0;
  const refusal = engine.inspectSetupJump(1, 0);
  assert.match(refusal.reason, /incomplete setup/);
  await assert.rejects(engine.start(false, plan), /incomplete setup/);
  assert.equal(clock.length + sent.length, 0);
});

test("a timer stop withholds replay for a long setup", async (t) => {
  const { doc, engine } = await local(t, timer["120_2_50"]);
  const timing = doc.sysexTiming(1, 0);
  assert.equal(timing.watchdog, "likely");
  assert.equal(timing.songPosition, undefined);
  assert.match(engine.inspectSetupJump(1, 0).reason, /stop playback/);
});
test("the same setup may overrun the stop timer only with a dense note scan", async (t) => {
  const { engine, doc } = await local(t, scan["220.21_1_-115_5"]);
  const plan = engine.inspectSetupJump(1, 0);
  assert.equal(doc.sysexTiming(1, 0).watchdog, undefined);
  assert.match(plan.reason, /stop playback/);
  const track = doc
    .songData()
    .patterns.find((p) => p.index === 1)
    .tracks.find((t) => t.trackIndex === 1);
  engine.toggleMute(track.slot);
  assert.match(engine.inspectSetupJump(1, 0).reason, /stop playback/);
});

test("a stored mute still costs interrupt time without sending its notes", async (t) => {
  const { engine, doc } = await local(t, muted["143.8_2_-115_5"]);
  assert.equal(doc.rowTracks(0).length, 1);
  assert.match(engine.inspectSetupJump(1, 0).reason, /stop playback/);
});

test("only the two predicted restart positions can be selected and each has its own note count", async (t) => {
  const { engine, clock, doc, song, advance } = await local(
    t,
    scan["152_2_-115_43"],
  );
  const primary = engine.inspectSetupJump(1, 0);
  assert.equal(primary.position, 60);
  assert.equal(primary.alternate.position, 59);
  const second = chooseLanding(primary, 59);
  assert(second.attacks < primary.attacks);
  assert.deepEqual(chooseLanding(second, 60), primary);
  assert.equal(chooseLanding(primary, 45), primary);
  await assert.rejects(
    engine.start(false, { ...primary, position: 58, resume: 58 * 48 }),
    /changed/,
  );
  assert.equal(clock.length, 0);
  let selected;
  await mount(
    t,
    h(SysexEditorDialog, {
      open: true,
      song,
      doc,
      local: true,
      patternIndex: 1,
      selectedTrack: 0,
      onSendDump: () => assert.fail(),
      onEnableSysex: () => assert.fail(),
      onCheckJump: () => engine.inspectSetupJump(1, 0),
      onPlayJump: async (p) => {
        selected = p;
      },
      onClose() {},
    }),
  );
  await click(button("Compare Atari jump"));
  const selector =
    'section[aria-label="Atari jump replay"] button[aria-pressed="false"]';
  assert($(selector));
  await click($(selector));
  await act(async () => button("Play Atari jump").click());
  assert.equal(selected.position, 59);
  assert.equal(clock.length, 0);
  await engine.start(false, selected);
  advance(6500);
  assert(clock.includes(59));
  assert(!clock.includes(60));
});

test("the multi-track inspection lists source lanes even if a packet alone is short", async (t) => {
  const { engine, doc, song, clock } = await local(
    t,
    burst["120_2_50-50_tracks"],
  );
  await mount(
    t,
    h(SysexEditorDialog, {
      open: true,
      song,
      doc,
      local: true,
      patternIndex: 1,
      selectedTrack: 0,
      onSendDump: () => assert.fail(),
      onEnableSysex: () => assert.fail(),
      onCheckJump: () => engine.inspectSetupJump(1, 0),
      onPlayJump: () => assert.fail(),
      onClose() {},
    }),
  );
  await click(button("Check opening tracks"));
  const panel = $('section[aria-label="Atari jump replay"]');
  assert.match(panel.textContent, /2 opening packets on port A/);
  assert.match(panel.textContent, /8,192 bytes/);
  assert.match(panel.textContent, /P1 T1/);
  assert.match(panel.textContent, /P1 T3/);
  assert.equal(clock.length, 0);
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
