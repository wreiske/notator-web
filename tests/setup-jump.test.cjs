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
  jumpSteps,
} = require("../lib/playback/setup-jump.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const later = require("../tools/oracle/later321.cjs");
const series = require("../tools/oracle/transfer-series321.cjs");
const nearby = require("../tools/oracle/close-transfers321.cjs");
const controls = require("../tools/oracle/jump-controls321.cjs");
const rows = require("../tools/oracle/row-jump321.cjs");
const windowJumps = require("../tools/oracle/window-jump321.cjs");
const chainJumps = require("../tools/oracle/chain-jump321.cjs");
const arrangeJumps = require("../tools/oracle/arrange-jump321.cjs");
const arrange = require("../tools/oracle/arrange-jump321.cjs");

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
  engine.setLocateChaseProvider((tick, arr, pat) =>
    doc.locateChase(tick, arr, pat, false),
  );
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
async function checkCapturedJumps(generator, fixture, peak) {
  assert.deepEqual(Object.keys(generator.cases), Object.keys(fixture));
  const totals = {
    jumps: 0,
    alternate: 0,
    held: 0,
    changes: 0,
    restores: 0,
    attacks: 0,
    releases: 0,
    messages: 0,
    clocks: 0,
  };
  let synthOnly = 0, strikes = 0;
  for (const [name, p] of Object.entries(generator.cases)) {
    const [live, digest] = fixture[name];
    const result = await later.compare(await generator.source(p), p, live);
    assert.equal(result.actual, digest, name);
    assert(result.timerError <= peak, name);
    if (result.synth !== undefined) {
      synthOnly++;
      strikes += result.synth;
    }
    for (const k of Object.keys(totals)) {
      totals[k] += result[k];
    }
  }
  return { ...totals, synthOnly, strikes };
}

test("72 Atari transfers cross row changes, including the exact boundary and synth-only skips", async () => {
  const fixture = require("./fixtures/row-jump321.json");
  const totals = await checkCapturedJumps(rows, fixture, 2);
  assert.deepEqual(totals, {
    jumps: 72,
    alternate: 0,
    held: 224,
    changes: 48,
    restores: 16,
    attacks: 3012,
    releases: 3204,
    messages: 8318,
    clocks: 13856,
    synthOnly: 8,
    strikes: 456,
  });
});

test("96 later setup tracks keep earlier transfers and up to three jump destinations", async () => {
  const fixture = require("./fixtures/arrange-jump321.json");
  const totals = await checkCapturedJumps(arrangeJumps, fixture, 4);
  assert.deepEqual(totals, {
    jumps: 160,
    alternate: 0,
    held: 376,
    changes: 400,
    restores: 128,
    attacks: 6574,
    releases: 6864,
    messages: 11832,
    clocks: 13860,
    synthOnly: 16,
    strikes: 1000,
  });
});

test("104 multi-chain jumps release keys per track, even when the channels and pitches agree", async () => {
  const fixture = require("./fixtures/chain-jump321.json");
  const totals = await checkCapturedJumps(chainJumps, fixture, 4);
  assert.deepEqual(totals, {
    jumps: 104,
    alternate: 0,
    held: 1016,
    changes: 120,
    restores: 64,
    attacks: 7636,
    releases: 8536,
    messages: 21838,
    clocks: 22472,
    synthOnly: 0,
    strikes: 0,
  });
});

test("128 jumps without a Stop marker compare through the next full bars in Arrange and Pattern", async () => {
  const fixture = require("./fixtures/window-jump321.json");
  const totals = await checkCapturedJumps(windowJumps, fixture, 2);
  assert.deepEqual(totals, {
    jumps: 128,
    alternate: 0,
    held: 288,
    changes: 0,
    restores: 0,
    attacks: 2440,
    releases: 2696,
    messages: 10496,
    clocks: 40816,
    synthOnly: 0,
    strikes: 0,
  });
});

test("a second restart choice on the first tick of the next window is still playable", async (t) => {
  const bytes = await windowJumps.source({
    ...windowJumps.cases.early_1_120_2, position: 635,
  });
  const { engine, advance, clock, doc } = await local(t, bytes);
  const jump = engine.inspectSetupJump(1, 0);
  assert.equal(jump.position, 31);
  assert.equal(jump.alternate?.resume, 1536);
  await engine.start(false, chooseLanding(jump, 32));
  advance(4400);
  assert(clock.includes(32));
  assert(Buffer.from(doc.toBytes()).equals(bytes));
});

test("delayed jumps reproduce the message order and clocks in 336 original 3.21 runs", async () => {
  const fixture = require("./fixtures/later321.json");
  assert.equal(Object.keys(fixture).length, 336);
  const totals = await checkCapturedJumps(later, fixture, 2);
  assert.deepEqual(totals, {
    jumps: 336,
    changes: 0,
    restores: 0,
    synthOnly: 0,
    strikes: 0,
    alternate: 9,
    held: 1670,
    attacks: 13095,
    releases: 14491,
    messages: 43397,
    clocks: 122934,
  });
});

test("684 restarts across 432 runs preserve simultaneous attacks and key sweeps", async () => {
  const fixture = require("./fixtures/transfer-series321.json");
  assert.equal(Object.keys(fixture).length, 432);
  const totals = await checkCapturedJumps(series, fixture, 4);
  assert.deepEqual(totals, {
    jumps: 684,
    changes: 0,
    restores: 0,
    synthOnly: 0,
    strikes: 0,
    alternate: 52,
    held: 2045,
    attacks: 26451,
    releases: 27736,
    messages: 41678,
    clocks: 48810,
  });
});

test("504 short gaps keep intervening traffic and restrict skipped packets to the synth", async () => {
  const fixture = require("./fixtures/close-transfers321.json");
  assert.equal(Object.keys(fixture).length, 504);
  const totals = await checkCapturedJumps(nearby, fixture, 6);
  assert.deepEqual(totals, {
    jumps: 504,
    alternate: 18,
    held: 1716,
    changes: 0,
    restores: 0,
    synthOnly: 180,
    strikes: 5828,
    attacks: 18541,
    releases: 19892,
    messages: 38715,
    clocks: 46134,
  });
});

test("288 Atari restarts reproduce the held releases and just the enabled program and level restores", async () => {
  const fixture = require("./fixtures/jump-controls321.json");
  assert.equal(Object.keys(fixture).length, 256);
  const totals = await checkCapturedJumps(controls, fixture, 4);
  assert.deepEqual(totals, {
    jumps: 288,
    alternate: 43,
    held: 880,
    changes: 12992,
    restores: 448,
    synthOnly: 0,
    strikes: 0,
    attacks: 11602,
    releases: 12310,
    messages: 33624,
    clocks: 26222,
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

test("a jump across four rows releases the original chord at SPP and resumes in the shown pattern", async (t) => {
  const bytes = await rows.source(rows.cases.held_120_1);
  const { engine, doc, song, advance, attacks, releases, clock } = await local(
    t,
    bytes,
  );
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
  assert.match(panel.textContent, /Arrange row 5 · Pattern 5/);
  assert.match(panel.textContent, /56 note starts and 60 releases/);
  assert.equal(clock.length + attacks.length, 0);
  await act(async () => button("Play Atari jump").click());
  await engine.start(false, selected);
  advance(3600);
  assert.deepEqual(attacks.slice(-4), [43, 23, 63, 94]);
  assert.equal(releases.includes(94), false);
  advance(1650);
  assert.deepEqual(releases.slice(3, 7), [94, 63, 43, 23]);
  assert.equal(attacks[7], 80);
  assert(clock.includes(40));
  engine.stop();
  attacks.length = 0;
  clock.length = 0;
  await engine.start();
  advance(3600);
  assert(attacks.length > 40);
  assert(!clock.includes(40));
  assert(Buffer.from(doc.toBytes()).equals(bytes));
});

test("later pattern inspection includes earlier jumps, validates the destination and restores both TRUE settings", async (t) => {
  const p = arrange.cases.chase_120_1;
  const { engine, clock } = await local(t, await arrange.source(p));
  const check = () => engine.inspectSetupJump(p.pattern, 0);
  const jump = check();
  assert.deepEqual(
    jumpSteps(jump).map((s) => [s.through, s.destination.row, s.chase.length]),
    [
      [58, 5, 2],
      [3130, 13, 2],
    ],
  );
  const swapped = chooseLanding(jump, jump.following[0].alternate.position, 1);
  assert.equal(swapped.following[0].destination.pattern, 13);
  const stale = structuredClone(swapped);
  stale.following[0].destination.pattern++;
  await assert.rejects(engine.start(false, stale), /changed/);
  assert.equal(clock.length, 0);
});

test("a setup packet in a skipped row blocks a device even if routing changes after inspection", async (t) => {
  const { engine, clock } = await local(
    t,
    await rows.source(rows.cases.skip_120_1),
  );
  const check = () => engine.inspectSetupJump(1, 0);
  const jump = check();
  assert.equal(jump.skipped, 1);
  assert.equal(jump.packets[1].tick, 416);
  assert(jump.packets[1].skipped);
  const sent = [];
  engine.setMidiOutput({ id: "A", send: (b) => sent.push(b) });
  engine.setDinTiming(true);
  sent.length = 0;
  assert.match(check().reason, /incomplete setup/);
  await assert.rejects(engine.start(false, jump), /incomplete setup/);
  assert.equal(clock.length + sent.length, 0);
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
test("a skipped packet is counted and malformed data, hardware commands, waits or crossed windows prevent replay", async (t) => {
  const { doc } = await local(t);
  const timing = doc.sysexTiming(1, 0),
    parts = doc.rowTracks(0),
    slot = parts[0].slot;
  const check = (tracks, end = 6144) =>
    checkOpening(timing, slot, tracks, end, 1, 0, doc.openingTiming);
  const sysex = parts[0].events[0];
  assert.equal(check(parts).attacks, 15);
  assert(check(parts, 911).reason);
  const onset = { type: "note_on", tick: 0, note: 64, velocity: 75 };
  const hit = check([...parts, { slot: 99, port: 0, events: [onset] }]);
  assert.equal(
    hit.attacks,
    15,
    "notes at the transfer tick play before the jump",
  );
  const omitted = check([
    ...parts,
    { slot: 99, port: 0, events: [{ ...sysex, tick: 10 }] },
  ]);
  assert.equal(omitted.skipped, 1);
  assert.equal(omitted.packets[1].skipped, true);
  for (const event of [
    { type: "hardware", tick: 48, message: { kind: "midiByte", value: 127 } },
    { ...onset, tick: -1 },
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
test("a local jump shows and recalls only the saved TRUE settings, in channel order", async (t) => {
  const bytes = await controls.source(controls.cases.early_120_2_1_3);
  const { engine, doc, song, advance, clock } = await local(t, bytes);
  const heard = [];
  const synth = engine.getSynth();
  t.mock.method(synth, "programChange", (channel, pc) => heard.push([192 + channel, pc]));
  t.mock.method(synth, "controlChange", (channel, cc, v) => heard.push([176 + channel, cc, v]));
  const check = () => engine.inspectSetupJump(1, 0);
  let chosen;
  await mount(t, h(SysexEditorDialog, {
    open: true, song, doc, local: true, patternIndex: 1, selectedTrack: 0,
    onCheckJump: check, onPlayJump: async (p) => { chosen = p; },
    onSendDump: () => assert.fail(), onEnableSysex: () => assert.fail(), onClose() {},
  }));
  await click($("#btn-check-setup-jump"));
  const panel = $('section[aria-label="Atari jump replay"]');
  assert.match(panel.textContent, /58 other MIDI changes skipped/);
  assert.match(panel.textContent, /Restored at restart \(4\)/);
  assert.match(panel.textContent, /Ch 14Program · PC 46/);
  assert.match(panel.textContent, /Ch 5Volume \(CC7\) · 92/);
  await act(async () => button("Play Atari jump").click());
  assert.deepEqual(chosen.chase, [[205, 46], [189, 7, 83], [196, 37], [180, 7, 92]]);
  const other = chooseLanding(chosen, chosen.alternate.position);
  assert.deepEqual(chooseLanding(other, chosen.position), chosen);
  await assert.rejects(engine.start(false, { ...chosen, chase: [[205, 99]] }), /changed/);
  engine.setLocateChaseProvider(() => ({ messages: [{ port: 1, bytes: [0xc0, 23] }] }));
  assert.match(check().reason, /other MIDI ports/);
  engine.setLocateChaseProvider(() => ({ messages: [{ port: 0, bytes: [0xf0, 1, 0xf7] }] }));
  assert.match(check().reason, /device-specific/);
  engine.setLocateChaseProvider((tick, arr, pat) => doc.locateChase(tick, arr, pat, false));
  assert.deepEqual(heard, []);
  assert.deepEqual(clock, []);
  await engine.start(false, chosen);
  advance(2690);
  assert.deepEqual(heard.slice(-4), chosen.chase);
  assert(Buffer.from(doc.toBytes()).equals(bytes));
});

test("a series rechecks every restart independently before the first packet", async (t) => {
  const { engine, clock, doc, song, attacks, releases, advance } = await local(
    t,
    await series.source(series.cases.third_120_2_1),
  );
  const original = engine.inspectSetupJump(1, 0);
  assert(!original.reason, original.reason);
  const positions = (plan) => jumpSteps(plan).map((step) => step.position);
  assert.deepEqual(positions(original), [18, 42, 68]);
  const alternate = chooseLanding(original, 43, 1);
  assert.deepEqual(positions(alternate), [18, 43, 68]);
  assert.deepEqual(original, chooseLanding(alternate, 42, 1));
  assert.deepEqual(chooseLanding(original, 69, 1), original);
  assert.deepEqual(chooseLanding(original, 43, 9), original);
  for (const other of [
    { ...original, following: [] },
    { ...original, following: original.following.slice().reverse() },
    {
      ...original,
      following: original.following.map((step, i) =>
        i ? step : { ...step, resume: 80 * 48 },
      ),
    },
    { ...original, packets: original.packets.slice(0, 2) },
  ])
    await assert.rejects(engine.start(false, other), /changed/);
  assert.deepEqual(clock, []);
  assert.deepEqual(attacks, []);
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
      onPlayJump: async (plan) => {
        selected = plan;
      },
      onSendDump: () => assert.fail(),
      onEnableSysex: () => assert.fail(),
      onClose() {},
    }),
  );
  await click(button("Compare Atari jump"));
  const panel = $('section[aria-label="Atari jump replay"]');
  assert.match(panel.textContent, /3 Atari jumps/);
  const groups = panel.querySelectorAll("fieldset");
  assert.equal(groups.length, 3);
  for (const i of [1, 2])
    await click(groups[i].querySelector('[aria-pressed="false"]'));
  assert.deepEqual(clock, []);
  await act(async () => button("Play Atari jump").click());
  assert.deepEqual(positions(selected), [18, 43, 69]);
  await engine.start(false, selected);
  advance(9950);
  for (const key of [74, 75, 76]) {
    assert.equal(attacks.filter((n) => n === key).length, 1);
    assert.equal(releases.filter((n) => n === key).length, 1);
  }
  assert.deepEqual(
    clock.filter((b) => b > 0 && b < 240),
    [18, 43, 69],
  );
  engine.stop();
  clock.length = attacks.length = releases.length = 0;
  await engine.start();
  advance(9950);
  assert.deepEqual(
    clock.filter((b) => b > 0 && b < 240),
    [],
  );
  assert(attacks.length > 110, "Start keeps the whole passage");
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
