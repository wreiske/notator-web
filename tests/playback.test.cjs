const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

const on = (tick, note = 60) => ({ type: "note_on", tick, note, velocity: 96 });
const off = (tick, note = 60) => ({ type: "note_off", tick, note });
function track(events, slot = 0, offsetTicks = 0) {
  return { slot, channel: 0, pattern: 1, chain: 0, indexInPattern: slot, offsetTicks, events };
}

// Inject independent audio and wall clocks. A pump represents one timer callback,
// so tests can simulate long frames without sleeping or needing a MIDI device.
function setup(t, rows, length = 192, options = {}) {
  let time = 0;
  const output = [], clicks = [], activity = [], displayed = [], clocks = [];
  const engine = new PlaybackEngine();
  const ctx = { get currentTime() { return 10 + time; } };
  const synth = engine.getSynth();
  t.mock.method(performance, "now", () => time * 1000);
  for (const name of ["init", "panic", "resetControllers", "preloadForSong"]) {
    t.mock.method(synth, name, () => {});
  }
  t.mock.method(synth, "getAudioContext", () => ctx);
  t.mock.method(synth, "playClick", (_, when) => clicks.push(when - 10));
  t.mock.method(synth, "noteOn", (_, key, vel, when) => output.push(["on", key, when - 10, time]));
  t.mock.method(synth, "noteOff", (_, key, when) => output.push(["off", key, (when ?? ctx.currentTime) - 10, time]));
  const song = {
    ticksPerBeat: 192, ticksPerMeasure: 768, tempo: 120, activePatternIndex: 1,
    patterns: [{ index: 1, tracks: rows[0], totalTicks: length }], tracks: rows[0],
    arrangement: rows.map((_, i) => ({
      patternIndex: 1, tickPosition: i * length, lengthTicks: length, chains: [],
    })),
    ...options,
  };
  engine.loadSong(song, {
    rowTracks: i => rows[i], patternTracks: () => rows[0], patternTempoMap: () => song.tempoMap,
  });
  engine.setCallbacks({
    onArrangementChange: i => displayed.push(i),
    onTrackEvent: (_, e) => activity.push(e.note),
  });
  engine.setMidiClockTransport({
    sendSpp() {},
    sendRealtime(status, timestamp) { if (status === 0xf8) clocks.push(timestamp / 1000); },
  });
  t.after(() => engine.stop(true));
  function pump(at) {
    time = at;
    clearTimeout(engine.schedulerTimer);
    engine.scheduleLoop();
  }
  return { engine, synth, output, clicks, activity, displayed, clocks, pump };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} ≠ ${expected}`);
}

test("a delayed timer over a row boundary still gives perfectly spaced downbeats", async t => {
  const { engine, pump, output, displayed, activity, clocks, clicks } = setup(t, [
    [track([on(0), off(192)])], [track([on(0, 62)])],
  ]);
  engine.setMidiClockEnabled(true);
  engine.setClickEnabled(true);
  await engine.start();
  pump(0.42);
  assert.deepEqual(output.map(e => e[1]), [60, 60, 62]);
  near(output[2][2], 0.5);
  near(clicks[1], 0.5);
  near(clocks[clocks.findIndex(c => c >= 0.499)], 0.5);
  assert.deepEqual(displayed, [0]);
  assert.deepEqual(activity, [60]);
  pump(0.54);
  assert.deepEqual(displayed, [0, 1]);
  assert.equal(engine.getSongTick(), 207);
  assert.equal(output.length, 3);
});

test("resume requeues notes inside the former lookahead window", async t => {
  const { engine, output, pump } = setup(t, [[track([on(24)])]]);
  await engine.start();
  pump(0.03);
  engine.pause();
  output.length = 0;
  await engine.cont();
  assert.equal(output.length, 1);
  assert.equal(output[0][1], 60);
});

test("cycle is half-open and its clock, click and note starts repeat without drift", async t => {
  const { engine, output, pump, clicks, clocks } = setup(t, [[track([on(0), off(18), on(24, 70)])]], 192, { arrangeMode: false });
  engine.setLocators(0, 24);
  engine.setCycle(true);
  engine.setMidiClockEnabled(true);
  engine.setClickEnabled(true);
  await engine.start();
  for (let i = 1; i < 200; i++) pump(i * 0.02);
  const notes = output.filter(e => e[0] === "on");
  assert.ok(notes.length >= 64);
  for (const [i, note] of notes.entries()) {
    assert.equal(note[1], 60);
    near(note[2], i / 16);
    near(clicks[i], i / 16);
    near(clocks[3 * i], i / 16);
  }
});

test("an upbeat carries sustained notes across offset zero, then releases at the boundary", async t => {
  const { engine, output, pump } = setup(t, [
    [track([on(150)], 0, -192)], [track([])], [track([on(0, 64)])],
  ]);
  await engine.start();
  for (let i = 1; i <= 53; i++) pump(i / 50);
  assert.deepEqual(output.map(e => e.slice(0, 2)), [["on", 60], ["off", 60], ["on", 64]]);
  near(output[1][2], 1);
});

test("tempo map and track ordering survive a multi-row cycle", async t => {
  const { engine, output, pump } = setup(t, [
    [track([on(120, 62)]), track([on(96, 60)], 1)], [track([on(0, 64), on(96, 70)])],
  ], 192, { tempoMap: [{ tick: 0, bpm: 120 }, { tick: 192, bpm: 60 }] });
  engine.setLocators(96, 288);
  engine.setCycle(true);
  await engine.start();
  for (let i = 1; i < 56; i++) pump(i / 50);
  const notes = output.filter(e => e[0] === "on");
  assert.deepEqual(notes.map(e => e[1]), [60, 62, 64, 60, 62, 64]);
  near(notes[2][2], 0.25);
  near(notes[3][2], 0.75);
  near(notes[5][2], 1);
});

test("Stop cancels an outstanding async Start, including after song replacement", async t => {
  const { engine, synth, output } = setup(t, [[track([on(0)])]]);
  let resolve;
  synth.init.mock.mockImplementation(() => new Promise(r => { resolve = r; }));
  const starting = engine.start();
  engine.stop();
  resolve();
  await starting;
  assert.equal(engine.getState(), "stopped");
  assert.equal(output.length, 0);
});

test("refreshing an edit keeps transport position, mute, and playback state", async t => {
  const { engine, output, pump } = setup(t, [
    [track([])], [track([on(96)]), track([on(96, 67)], 1)],
  ]);
  engine.toggleMute(1);
  await engine.start();
  for (let i = 1; i <= 28; i++) pump(i / 50);
  const tick = engine.getSongTick();
  assert.ok(tick > 192);
  engine.refreshSong({ ...engine.song });
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), tick);
  for (let i = 29; i <= 40; i++) pump(i / 50);
  assert.deepEqual(output.map(e => e[1]), [60]);
});

test("closing while playing detaches the document before it is freed", async t => {
  const { engine } = setup(t, [[track([on(0)])]]);
  const source = engine.source;
  await engine.start();
  engine.unloadSong();
  source.rowTracks = () => assert.fail("attempt to read a closed document");
  await engine.cont();
  assert.equal(engine.getState(), "stopped");
  assert.equal(engine.getSongTick(), 0);
  engine.destroy();
});

test("a sparse lower bank does not shift upper track activity out of view", async t => {
  const upper = { ...track([on(0)], 8), indexInPattern: 16, pattern: 2 };
  const base = track([]);
  const { engine } = setup(t, [[base, upper]], 192, {
    tracks32Mode: true,
    patterns: [{ index: 1, tracks: [base], totalTicks: 192 }, { index: 2, tracks: [upper], totalTicks: 384 }],
    arrangeMode: false,
  });
  const lights = [];
  engine.setCallbacks({ onTrackEvent: i => lights.push(i) });
  await engine.start();
  assert.deepEqual(lights, [1]);
  assert.equal(engine.getCurrentEntryTotalTicks(), 384);
});

test("a suspended tab skips elapsed cycles instead of replaying a backlog", async t => {
  const { engine, pump, output, clocks } = setup(t, [[track([on(0), off(12)])]], 192, { arrangeMode: false });
  engine.setLocators(0, 24);
  engine.setCycle(true);
  engine.setMidiClockEnabled(true);
  await engine.start();
  output.length = 0;
  clocks.length = 0;
  pump(60.02);
  assert.equal(engine.getSongTick(), 7);
  assert.ok(output.length < 10, "old attacks and releases were replayed");
  const notes = output.filter(e => e[0] === "on");
  assert.equal(notes.length, 2);
  near(notes[0][2], 60.0625);
  near(notes[1][2], 60.125);
  assert.ok(clocks.every(c => c >= 60.01));
});

test("changing MIDI output clears the old queue and requeues future attacks on the new port", async t => {
  const { engine, pump } = setup(t, [[track([on(0), on(48, 64), off(84), off(108, 64)])]]);
  const before = [], after = [];
  const port = (id, messages) => ({
    id, clear() { messages.length = 0; },
    send(bytes, time) { messages.push({ bytes, time }); },
  });
  engine.setMidiOutput(port("old", before));
  await engine.start();
  pump(0.025);
  assert.equal(before.filter(m => m.bytes[0] === 0x90).length, 2);
  engine.setMidiOutput(port("new", after));
  assert.ok(before.some(m => m.bytes[1] === 123));
  assert.ok(!before.some(m => m.bytes[0] === 0x90));
  assert.deepEqual(after.filter(m => m.bytes[0] === 0x90).map(m => m.bytes[1]), [64]);
  assert.equal(engine.getState(), "playing");
});

test("suspension across a tempo boundary resumes in the correct row and keeps phase", async t => {
  const { engine, pump, output } = setup(t, [
    [track([on(96)])], [track([on(0, 62), on(96, 64)])],
  ], 192, { tempoMap: [{ tick: 192, bpm: 60 }] });
  await engine.start();
  pump(0.905);
  assert.equal(engine.getSongTick(), 269);
  assert.deepEqual(output.map(e => e[1]), [64]);
  near(output[0][2], 1);
  pump(2.0);
  assert.equal(engine.getState(), "stopped");
});

test("enabling a cycle behind the playhead goes to its start without a catch-up burst", async t => {
  const { engine, pump, output } = setup(t, [[track([on(0), off(48)])]], 768);
  await engine.start();
  for (let i = 1; i <= 40; i++) pump(i / 50);
  output.length = 0;
  engine.setLocators(0, 96);
  engine.setCycle(true);
  assert.equal(engine.getSongTick(), 0);
  assert.deepEqual(output.map(e => e[0]), ["on", "off"]);
  near(output[0][2], 0.8);
});

test("a rejected audio start is recoverable and reports a usable message", async t => {
  const { engine, synth } = setup(t, [[track([on(0)])]]);
  const errors = [];
  engine.setCallbacks({ onError: e => errors.push(e) });
  synth.init.mock.mockImplementationOnce(async () => { throw new Error("Audio not allowed"); });
  await engine.start();
  assert.equal(engine.getState(), "stopped");
  assert.match(errors[0], /audio permissions/);
  await engine.start();
  assert.equal(engine.getState(), "playing");
});

test("MIDI Click selects its own port and external clock is never echoed", async t => {
  const transport = {
    playClick: true, midiClick: true,
    midiTiming: {port: 5, channel: 15, note: 35, velocity: 84, clockPort: 3},
  };
  const { engine, clicks, clocks } = setup(t, [[track([])]], 768, {transport});
  const sent = [];
  engine.setPortOutputResolver(port => ({
    id: String(port),
    send(bytes, stamp) { if (stamp !== undefined) sent.push([port, bytes, stamp]); },
  }));
  engine.setMidiClockEnabled(true);
  engine.setSyncMode("midiClock");
  await engine.start();
  assert.deepEqual(sent, [[5, [0x9f,35,84], 0], [5, [0x9f,35,0], 0]]);
  assert.deepEqual(clicks, []);
  assert.deepEqual(clocks, []);
});

test("a MIDI click mapped to the internal synth still plays once", async t => {
  const transport = { playClick: true, midiClick: true, midiTiming: {port: 2, velocity: 80} };
  const {engine, clicks} = setup(t, [[track([])]], 768, {transport});
  await engine.start();
  assert.deepEqual(clicks, [0]);
});

test("the armed Slot 1 recorder receives the logical input number and exact MIDI bytes", async t => {
  const {engine} = setup(t, [[track([])]], 768);
  const events = [];
  engine.setRecordingBackend({
    start(){}, punchIn(){}, punchOut(){}, cancel(){}, commit(){ return events.length; },
    ingestMidi(tick, bytes, port) { events.push({tick,bytes,port}); },
  });
  engine.setRecordArmed(true);
  await engine.start();
  engine.recordIncomingMidi([0x92,48,94],2);
  engine.recordIncomingMidi([0x82,48,28],2);
  engine.recordIncomingMidi([0xb1,64,127],1);
  assert.deepEqual(events, [
    {tick:0,bytes:[0x92,48,94],port:2},{tick:0,bytes:[0x82,48,28],port:2},{tick:0,bytes:[0xb1,64,127],port:1}
  ]);
});

test("fallback input pairs repeated punches on their own MIDI channels and preserves release form", async t => {
  const {engine,pump} = setup(t, [[track([])]], 768);
  const notes = [];
  engine.setCallbacks({onRecordedTake: batch => notes.push(...batch)});
  engine.setRecordArmed(true);
  await engine.start();
  engine.recordIncomingMidi([0x92,48,94]);
  engine.recordIncomingMidi([0x99,48,90]);
  pump(0.01);
  engine.recordIncomingMidi([0x92,48,105]);
  engine.recordIncomingMidi([0x99,48,0]);
  pump(0.02);
  engine.recordIncomingMidi([0x82,48,28]);
  pump(0.03);
  engine.recordIncomingMidi([0x82,48,34]);
  engine.setRecordArmed(false);
  assert.deepEqual(notes.sort((a,b)=>a.velocity-b.velocity)
    .map(n=>[n.channel,n.velocity,n.releaseVelocity,n.viaNoteOn]), [
    [9,90,0,true], [2,94,34,false], [2,105,28,false]
  ]);
});

test("nonzero first row starts with its real SPP and Continue, including the final F8 on a stop row",async t=>{
  const {engine,pump}=setup(t,[[track([on(0),off(20)])]],48,{
    arrangement:[{patternIndex:1,tickPosition:768,lengthTicks:48,chains:[]}],stopTick:816,
  });
  const wire=[];
  engine.setMidiClockEnabled(true);
  engine.setMidiClockTransport({
    sendSpp:n=>wire.push(["spp",n]),sendRealtime:b=>wire.push(b),
  });
  await engine.start();
  pump(0.14);
  assert.deepEqual(wire,[["spp",16],0xfb,...Array(7).fill(0xf8),0xfc]);
});

test("clock switches take effect after the matching pulse and raw transport bytes have their own route",async t=>{
  const hw=(tick,kind,values)=>({type:"hardware",tick,message:{kind,...values}});
  const {engine,pump,clocks}=setup(t,[[track([
    hw(8,"clockSwitch",{enabled:false}),hw(16,"midiByte",{value:0xfa}),
    hw(24,"midiByte",{value:0xff}),hw(32,"clockSwitch",{enabled:true}),
    hw(40,"midiByte",{value:0x7c}),hw(48,"midiByte",{value:0xfc}),
  ])]],192);
  engine.setMidiClockEnabled(true);
  const raw=[];
  engine.setMidiOutput({id:"port",send(bytes,stamp){if(stamp!==undefined)raw.push([...bytes])}});
  await engine.start();
  assert.deepEqual(clocks.map(t=>Math.round(t*384)),[0,8,40,48,56]);
  assert.deepEqual(raw,[[250],[252]]);
  pump(0.1);
  assert.ok(clocks.length>5);
});

test("a future switch is cancelled by pause, and a shared file cannot enable or inject clock",async t=>{
  const event={type:"hardware",tick:24,message:{kind:"clockSwitch",enabled:true}};
  const {engine,clocks}=setup(t,[[track([event])]],192);
  await engine.start();
  assert.deepEqual(clocks.map(t=>Math.round(t*384)),[32,40,48,56]);
  engine.pause();
  assert.equal(engine.clockSwitches.length,0);
  clocks.length=0;
  engine.setAllowSongSysEx(false);
  await engine.start();
  assert.equal(clocks.length,0);
});
