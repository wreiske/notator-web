const test = require("node:test");
const assert = require("node:assert/strict");
const {setup,on,off,track,near}=require("./playback-fixture.cjs");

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

for (const arrange of [true,false]) {
  test(`layout changes keep held notes and queued releases at live tempo in ${arrange?"Arrange":"Pattern"}`,async t=>{
    const {engine,synth,output,pump,clocks}=setup(t,[
      [track([on(0,63),off(384,63),on(480,66),off(576,66)])],
    ],768);
    engine.setArrangeMode(arrange);
    engine.setTempo(100);
    engine.setMidiClockEnabled(true);
    await engine.start();
    const panics=synth.panic.mock.callCount();
    const queue=engine.scheduledTracks;
    for(let i=1;i<=100;i++){
      pump(i/50);
      if(i===12||i===57||i===76){
        const tick=engine.getSongTick();
        const next={...engine.song,undoSlot:32};
        engine.refreshSong(next,"notation");
        assert.equal(engine.song,next);
        assert.equal(engine.scheduledTracks,queue);
        assert.equal(synth.panic.mock.callCount(),panics);
        assert.equal(engine.getSongTick(),tick);
        assert.equal(engine.getTempo(),100);
      }
    }
    assert.deepEqual(output.map(e=>e.slice(0,2)),[["on",63],["off",63],["on",66],["off",66]]);
    for(const [i,at]of [0,1.2,1.5,1.8].entries()) near(output[i][2],at);
    assert.ok(clocks.length>72);
    for(let i=1;i<clocks.length;i++)near(clocks[i]-clocks[i-1],.025);
  });
}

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

test("Atari Click plays alongside MIDI Click and lets the final beat finish on natural Stop", async t => {
  const transport = { playClick: true, midiClick: true, midiTiming: { port: 0, channel: 3, note: 50, velocity: 95 } };
  const {engine, clicks, synth, pump} = setup(t, [[track([])]], 192, {transport, stopTick: 192});
  const sent = [];
  engine.setMidiOutput({ id: "m", send(b, at) { if (at !== undefined) sent.push(b); } });
  engine.setAtariClick(true);
  await engine.start();
  pump(0.44);
  pump(0.501);
  assert.deepEqual(clicks, [0, 0.5]);
  assert.deepEqual(synth.playClick.mock.calls.map(c => c.arguments[2]), [true, true]);
  assert.deepEqual(sent, [[147,50,95],[147,50,0],[147,50,95],[147,50,0]]);
  assert.equal(engine.getState(), "stopped");
  assert.equal(synth.panic.mock.calls.at(-1).arguments[0], true);
  await engine.start();
  engine.stop(true);
  assert.equal(synth.panic.mock.calls.at(-1).arguments[0], false);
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

test("Start keeps the silent part of the first bar through pause and play", async t => {
  const { engine, output, pump, clocks, clicks } = setup(t, [[track([on(0), off(18)])]], 96, {
    arrangement: [{ patternIndex: 1, tickPosition: 288, lengthTicks: 96, chains: [] }],
    startTick: 0, stopTick: 384,
  });
  engine.setMidiClockEnabled(true);
  engine.setClickEnabled(true);
  await engine.start();
  assert.equal(engine.getSongTick(), 0);
  assert.equal(engine.getPatternTick(), 0);
  near(clocks[0], 0);
  near(clicks[0], 0);
  pump(0.25);
  assert.equal(engine.getSongTick(), 96);
  engine.pause();
  pump(0.5);
  await engine.play();
  assert.equal(engine.getSongTick(), 96);
  assert.equal(output.length, 0);
  pump(0.875);
  near(output[0][2], 1);
  pump(1.25);
  assert.equal(engine.getState(), "stopped");
  assert.equal(engine.getSongTick(), 0);
});

function streaming(t, arrangeMode, stopTick) {
  const calls = [];
  const make = (from, count) => {
    calls.push([from, count]);
    assert.equal(count, 3072);
    const events = from ? [off(0.5), on(24, 62)] : [on(0, 43), off(2, 43), on(1535.5)];
    return [track(events, 0, from / 2)];
  };
  const tracks = [{ ...track([on(0, 42), off(24, 42)]), loopTicks: 192, trackIndex: 0, params: {} }];
  const result = setup(t, [tracks], 192, {
    stopTick, arrangeMode, fileTickScale: 2,
    atariStop: { pollAfter: 518912, lastTick: 519424 },
    patterns: [{ index: 0, tracks: [] }, { index: 1, totalTicks: 192, tracks }],
    arrangement: [{ patternIndex: 1, tickPosition: 0, lengthTicks: 192, chains: [{
      chain: 0, pattern: 1, offsetTicks: 0, muteMask: 0,
    }] }],
  }, {
    openRowTracks: make,
    openPatternTracks: (pattern, ...args) => {
      assert.equal(pattern, 1);
      return make(...args);
    },
  });
  return { ...result, calls };
}

for (const arrange of [true, false]) {
  test(`stored loops stream across windows at 384 PPQN in ${arrange ? "Arrange" : "Pattern"} mode`, async t => {
    const { engine, output, pump, calls } = streaming(t, arrange);
    await engine.start();
    for (let i = 1; i <= 42; i++) pump(i / 10);
    assert.deepEqual(output.map(x => x.slice(0, 2)), [
      ["on", 43], ["off", 43], ["on", 60], ["off", 60], ["on", 62],
    ]);
    near(output[2][2], 1535.5 / 384);
    near(output[3][2], 1536.5 / 384);
    assert.deepEqual(calls.at(-1), [3072, 3072]);
    engine.pause();
    engine.seekSongTick(1536000);
    assert.equal(engine.getSongTick(), 1536000);
    assert.deepEqual(calls.at(-1), [3072000, 3072]);
    await engine.play();
    assert.equal(output.at(-1)[1], 62);
    const n = calls.length;
    pump(400.2);
    assert.equal(engine.getState(), "playing");
    assert.equal(calls.length, n + 1, "one direct locate after suspension");
    engine.setEndingMode("finite");
    pump(400.22);
    assert.equal(engine.getState(), "stopped");
  });
}

for (const arrange of [true, false]) {
  test(`Atari limit includes the final interrupt in ${arrange ? "Arrange" : "Pattern"} mode`, async t => {
    const { engine, pump, clocks } = streaming(t, arrange);
    engine.setEndingMode("atari");
    engine.setMidiClockEnabled(true);
    engine.seekSongTick(519408);
    assert.equal(engine.getSongTick(), 519408);
    await engine.play();
    pump(0.02);
    assert.equal(engine.getState(), "playing");
    pump(0.05);
    assert.equal(engine.getState(), "stopped");
    assert.equal(clocks.length, 3);
    engine.seekSongTick(519600);
    assert.equal(engine.getSongTick(), 519424);
    engine.setEndingMode("untilStop");
    engine.seekSongTick(519600);
    assert.equal(engine.getSongTick(), 519600);
  });
}

// Use short rows to exercise both sides of the measured 3.21 timer
// interrupt without scheduling 45 minutes of unrelated music.
function timerRows(t, edge) {
  const result = setup(
    t,
    [
      [track([on(0), off(12), on(127, 61), on(128, 62), on(129, 63)])],
      [track([on(0, 70), on(1, 71), on(2, 72), on(3, 73)])],
      [track([on(0, 80)])],
    ],
    128,
    {
      arrangeMode: true,
      stopTick: 384,
      atariStop: { lastTick: edge, pollAfter: edge - 8 },
    },
  );
  result.engine.setMidiClockEnabled(true);
  return result;
}

for (const [edge, keys] of [
  [127, [60, 61]],
  [128, [60, 61, 70]],
  [130, [60, 61, 70, 71, 72]],
]) {
  test(`Atari limit at ${edge} wins over a later Stop and row changes`, async (t) => {
    const { engine, pump, output, clocks } = timerRows(t, edge);
    engine.setEndingMode("atari");
    await engine.start();
    for (let n = 1; n <= 22; n++) pump(n / 50);
    assert.equal(engine.getState(), "stopped");
    assert.deepEqual(
      output.filter((x) => x[0] === "on").map((x) => x[1]),
      keys,
    );
    assert.equal(clocks.length, Math.floor(edge / 8) + 1);
    engine.seekSongTick(320);
    assert.equal(engine.getSongTick(), edge);
    engine.jumpToArrangementEntry(2);
    assert.equal(engine.getSongTick(), edge);
    engine.setEndingMode("auto");
    engine.seekSongTick(320);
    assert.equal(engine.getSongTick(), 320);
    engine.setEndingMode("atari");
    assert.equal(engine.getSongTick(), edge);
  });
}

test("a recorded Atari ending uses the final scan and discards it on returning to the fixed limit", async (t) => {
  const { engine, pump, output, clocks } = timerRows(t, 128);
  const measured = { startTick: 0, lastTick: 130, liveTick: 136, displayStop: false };
  assert.throws(() => engine.setEndingMode("atari", { ...measured, lastTick: NaN }), RangeError);
  engine.setEndingMode("atari", measured);
  await engine.start();
  for (let n = 1; n <= 22; n++) pump(n / 50);
  assert.equal(engine.getState(), "stopped");
  assert.deepEqual(output.filter((x) => x[0] === "on").map((x) => x[1]), [60, 61, 70, 71, 72]);
  assert.equal(clocks.length, 17);
  engine.seekSongTick(200);
  assert.equal(engine.getSongTick(), 130);
  engine.setEndingMode("atari");
  assert.equal(engine.getSongTick(), 128);
  engine.setEndingMode("atari", { ...measured, lastTick: 125, displayStop: true });
  assert.equal(engine.getSongTick(), 125);
  engine.setEndingMode("auto");
  engine.seekSongTick(200);
  assert.equal(engine.getSongTick(), 200);
});

test("a saved Stop before the timer limit wins", async (t) => {
  const { engine, pump, clocks } = timerRows(t, 512);
  engine.setEndingMode("atari");
  await engine.start();
  for (let n = 1; n <= 55; n++) pump(n / 50);
  assert.equal(engine.getState(), "stopped");
  assert.equal(clocks.length, 49);
});

test("a measured cutoff stays local to one set of transport settings", (t) => {
  const {engine} = timerRows(t, 128);
  const receive = () => {
    engine.setEndingMode("atari", {startTick:0, lastTick:130, liveTick:136, displayStop:false});
    assert.equal(engine.getRecordedLimit(),130);
  };
  const moves = [
    () => engine.setLoop(true),
    () => engine.setLoop(false),
    () => engine.setTempo(101),
    () => engine.setCycle(true),
    () => engine.setLocators(10, 96),
    () => engine.setAtariTiming(true),
    () => engine.setArrangeMode(false),
    () => engine.setPatternLengthTicks(46),
    () => engine.setSyncMode("midiClock"),
    () => engine.setEndingMode("finite"),
  ];
  for (const move of moves) {
    receive();
    move();
    assert.equal(engine.getRecordedLimit(),undefined,String(move));
  }
});

test("a stall and a whole-song loop respect the selected ending", async (t) => {
  const { engine, pump, output } = timerRows(t, 130);
  engine.setEndingMode("atari");
  await engine.start();
  pump(0.89);
  assert.equal(engine.getState(), "stopped");
  engine.setLoop(true);
  await engine.start();
  pump(1.51);
  assert.equal(engine.getState(), "playing");
  engine.setLoop(false);
  assert(engine.getSongTick() <= 130);
  engine.stop();
  engine.setEndingMode("auto");
  await engine.start();
  for (let n = 1; n <= 55; n++) pump(1.51 + n / 50);
  assert.equal(engine.getState(), "stopped");
  assert(output.some((x) => x[1] === 80));
});

test("a locate beyond SPP range keeps Continue without claiming the last representable bar", async t => {
  const { engine } = streaming(t, true);
  const log = [];
  engine.setMidiClockTransport({
    sendSpp: n => log.push(n),
    sendRealtime: b => { if (b !== 248) log.push(b); },
  });
  engine.setMidiClockEnabled(true);
  engine.seekSongTick(16383 * 48);
  await engine.play();
  assert.deepEqual(log, [16383, 251]);
  engine.pause();
  log.length = 0;
  engine.seekSongTick(16384 * 48);
  await engine.play();
  assert.deepEqual(log, [251]);
});

test("manual stop never overrides a real P_PATT 0 or an editor audition", async t => {
  const { engine, pump, calls, output } = streaming(t, true, 192);
  engine.setEndingMode("untilStop");
  await engine.start();
  pump(0.52);
  assert.equal(engine.getState(), "stopped");
  assert.equal(calls.length, 0);
  assert.equal(output[0][1], 42);
  engine.setArrangeMode(false);
  engine.beginEditor(192);
  engine.prepareEditorPlayback([track([on(0, 77)])]);
  await engine.play();
  pump(1.05);
  assert.notEqual(engine.getState(), "playing");
  assert.equal(output.findLast(x => x[0] === "on")[1], 77);
  engine.endEditor();
  engine.setPatternLengthTicks(0);
  await engine.play();
  pump(3.5);
  assert.equal(engine.getState(), "playing");
});

test("a locator returning to an earlier playback window reloads the earlier events", async t => {
  const { engine, pump, output } = streaming(t, true);
  engine.setLocators(0, 1596);
  engine.setCycle(true);
  await engine.start();
  for (let i = 1; i <= 44; i++) pump(i / 10);
  assert.deepEqual(output.filter(v => v[0] === "on").map(v => v[1]), [43, 60, 62, 43]);
  near(output.findLast(v => v[0] === "on")[2], 1596 / 384);
});

test("P_PATT 0 closes its own chain before the remaining chains play their final tick", async t => {
  const { engine, pump, output } = setup(t, [[
    track([on(0, 62), off(96, 62)]),
    { ...track([on(0, 65), off(96, 65)], 1), chain: 1 },
  ]], 96, { stopTick: 96, stopMask: 2 });
  await engine.start();
  pump(0.2);
  assert.deepEqual(output.map(x => x.slice(0, 2)), [["on",62],["on",65],["off",65],["off",62]]);
});

test("the ST click and F8 precede row releases, including at the terminal bar", async t => {
  const { engine, pump, clocks } = setup(t, [
    [track([on(0), off(192)])], [track([on(0, 61), off(192, 61)])],
  ], 192, {
    transport: { playClick: true, midiClick: true, midiTiming: { port: 0, channel: 15, note: 35, velocity: 84 } },
    stopTick: 384,
  });
  const sent = [];
  engine.setMidiOutput({id: "A", send(bytes, when) {
    if (when !== undefined) sent.push([Math.round(when), bytes[1]]);
  }});
  engine.setMidiClockEnabled(true);
  await engine.start();
  for (let i = 1; i <= 20; i++) pump(i / 20);
  assert.deepEqual(sent, [
    [0, 35], [0, 35], [0, 60],
    [500, 35], [500, 35], [500, 60], [500, 61],
    [1000, 35], [1000, 35], [1000, 61],
  ]);
  assert.equal(clocks.length, 49);
});

test("meter changes retain the absolute click phase and affect the next tick", async t => {
  const { engine, pump, clicks } = setup(t, [[track([])]], 960, {
    signatures: [
      { tick: 0, numerator: 5, denominator: 16, barTicks: 240 },
      { tick: 240, numerator: 1, denominator: 2, barTicks: 384 },
      { tick: 624, numerator: 3, denominator: 16, barTicks: 144 },
    ],
  });
  engine.setClickEnabled(true);
  await engine.start();
  for (let i = 1; i <= 25; i++) pump(i / 10);
  assert.deepEqual(clicks.map(t => Math.round(t * 384)),
    [0, 48, 96, 144, 192, 240, 384, 672, 720, 768, 816, 864, 912]);
});

// Capture recipe in tools/oracle/321.md. The probe has one attack at every
// clock boundary and a release halfway to the next.
const settleAudio = () => new Promise(resolve => setImmediate(resolve));
const clockProbe = () => Array.from({length:192},(_,i) => [
  on(i*8,30+i%90),off(i*8+4,30+i%90),
]).flat();

test("MIDI slave primes the first tick then grants just eight ticks per pulse, even across clock gaps", async t => {
  const { engine, pump, output, clocks, synth } = setup(t, [[track(clockProbe())]], 1536);
  const states = [];
  engine.setCallbacks({onClockStateChange: state => states.push(state)});
  engine.setSyncMode("midiClock");
  engine.setMidiClockEnabled(true);
  engine.onExternalMidiRealtime(0xfa);
  await settleAudio();
  pump(.13);
  const keys = () => output.filter(e=>e[0]==="on").map(e=>e[1]);
  assert.deepEqual(keys(), [30]);
  for (let i=0;i<8;i++) {
    pump(.14+i*.02);
    engine.onExternalMidiRealtime(0xf8);
  }
  pump(.44);
  assert.equal(engine.getSongTick(),64);
  assert.deepEqual(keys(), [30,31,32,33,34,35,36,37,38]);
  const panics = synth.panic.mock.callCount();
  pump(.85);
  pump(6);
  assert.equal(synth.panic.mock.callCount(), panics+1);
  assert.equal(engine.getSongTick(),64);
  engine.onExternalMidiRealtime(0xf8);
  pump(6.1);
  assert.deepEqual(keys().slice(8),[38,39]);
  assert.equal(engine.getSongTick(),72);
  engine.onExternalMidiRealtime(0xfc);
  assert.deepEqual(states,["ready","locked","waiting","locked","ready"]);
  assert.equal(engine.getState(),"paused");
  assert.deepEqual(clocks,[]);
});

test("external Continue skips the attack already heard before Stop, but honours an explicit SPP", async t => {
  const {engine,pump,output} = setup(t, [[track(clockProbe())]], 1536);
  engine.setSyncMode("midiClock");
  engine.onExternalMidiRealtime(0xfa);
  await settleAudio();
  for(let i=0;i<10;i++){
    pump(i*.029);
    engine.onExternalMidiRealtime(0xf8);
  }
  pump(.30);
  engine.onExternalMidiRealtime(0xfc);
  assert.equal(engine.getSongTick(),80);
  for(let i=0;i<7;i++){
    pump(.60+i*.026);
    engine.onExternalMidiRealtime(0xf8);
  }
  assert.equal(engine.getSongTick(),80);
  engine.onExternalMidiRealtime(0xfb);
  await settleAudio();
  for(let i=0;i<10;i++){
    pump(.80+i*.026);
    engine.onExternalMidiRealtime(0xf8);
  }
  pump(1.1);
  engine.onExternalMidiRealtime(0xfc);
  assert.deepEqual(output.filter(e=>e[0]==="on").map(e=>e[1]),Array.from({length:21},(_,i)=>30+i));
  output.length = 0;
  engine.onExternalMidiSpp(11);
  engine.onExternalMidiSpp(0x4000);
  engine.onExternalMidiSpp(-1);
  assert.equal(engine.getSongTick(),528);
  engine.onExternalMidiRealtime(0xfb);
  await settleAudio();
  for(let i=0;i<6;i++){
    pump(1.4+i*.038);
    engine.onExternalMidiRealtime(0xf8);
  }
  pump(1.8);
  assert.deepEqual(output.filter(e=>e[0]==="on").map(e=>e[1]),[96,97,98,99,100,101,102]);
});

test("incoming pulses drive high-resolution notes, recording and tempo changes independently of the tempo map", async t => {
  const {engine,pump,output} = setup(t, [[track([on(.5),off(2),on(24),off(25)])]], 4096,
    { fileTickScale:2,tempoMap:[{tick:0,bpm:25},{tick:16,bpm:200}] });
  const events = [];
  engine.setRecordingBackend({
    start(){}, punchIn(){}, punchOut(){}, cancel(){}, commit(){ return events.length; },
    ingestMidi(tick) { events.push(tick); },
  });
  engine.setRecordArmed(true);
  engine.setSyncMode("midiClock");
  for(let i=0;i<5;i++){
    pump(i*.01);
    engine.onExternalMidiRealtime(0xf8);
  }
  assert.equal(engine.getState(),"stopped");
  engine.onExternalMidiRealtime(0xfa);
  await settleAudio();
  engine.onExternalMidiRealtime(0xf8);
  near(output[0][2], .040625);
  pump(.041);
  engine.recordIncomingMidi([0x90,50,91]);
  pump(.05);
  engine.onExternalMidiRealtime(0xf8);
  pump(.06);
  engine.onExternalMidiRealtime(0xf8);
  near(output[2][2],.07);
  for (let i=0;i<12;i++){
    pump(.16+i*.1+(i%2===1?.0002:0));
    engine.onExternalMidiRealtime(0xf8);
  }
  pump(1.39);
  assert.equal(engine.getSongTick(),120);
  near(engine.getEffectiveBpm(),25);
  engine.recordIncomingMidi([0x80,50,91]);
  assert.deepEqual(events,[.5,120]);
  engine.onExternalMidiRealtime(0xfc);
  assert.equal(engine.tempo,120);
  assert.equal(engine.getEffectiveBpm(),200);
});

test("an eight-tick pulse traverses rows and a cycle without losing its remainder", async t => {
  const {engine, pump, output, displayed} = setup(t,
    [[track([on(0,60),on(4,61)])],[track([on(0,62),on(2,63)])]],5);
  engine.setSyncMode("midiClock");
  engine.setLocators(0,9);
  engine.setCycle(true);
  engine.onExternalMidiRealtime(0xfa);
  await settleAudio();
  engine.onExternalMidiRealtime(0xf8);
  pump(.03);
  assert.equal(engine.getSongTick(),8);
  engine.onExternalMidiRealtime(0xf8);
  pump(.07);
  assert.equal(engine.getSongTick(),7);
  assert.deepEqual(displayed,[0,1,0,1]);
  assert.deepEqual(output.filter(e=>e[0]==="on").map(e=>e[1]),[60,61,62,63,60,61,62,63]);
});

test("external Stop cancels pending audio startup, and a local Start can audition in slave mode", async t => {
  const { engine, synth, output, pump } = setup(t, [[track(clockProbe())]], 1536);
  engine.setSyncMode("midiClock");
  let resolve;
  synth.init.mock.mockImplementationOnce(() => new Promise(r=>{ resolve=r; }));
  engine.onExternalMidiRealtime(0xfa);
  engine.onExternalMidiRealtime(0xf8);
  engine.onExternalMidiRealtime(0xfc);
  resolve();
  await settleAudio();
  assert.equal(engine.getState(),"stopped");
  assert.deepEqual(output,[]);
  await engine.start();
  assert.equal(engine.getClockState(),"local");
  engine.onExternalMidiRealtime(0xfc);
  pump(.25);
  assert.equal(engine.getSongTick(),96);
  engine.stop(true);
  assert.equal(engine.getClockState(),"ready");
  engine.setSyncMode("internal");
  engine.onExternalMidiRealtime(0xfa);
  await settleAudio();
  assert.equal(engine.getState(),"stopped");
  assert.equal(engine.getClockState(),"internal");
});

test("a delayed audio unlock locates directly without bursting missed setup messages", async t => {
  const { engine, synth, output, pump } = setup(t, [[track(clockProbe())]], 1536);
  engine.setSyncMode("midiClock");
  let resolve;
  synth.init.mock.mockImplementationOnce(() => new Promise(r=>{ resolve=r; }));
  engine.onExternalMidiRealtime(0xfa);
  for (let i=0;i<20;i++){
    pump(i*.02);
    engine.onExternalMidiRealtime(0xf8);
  }
  resolve();
  await settleAudio();
  pump(.5);
  assert.deepEqual(output.filter(e=>e[0]==="on").map(e=>e[1]),[49,50]);
  assert.equal(engine.getSongTick(),160);
});

test("an indefinite tempo track keeps phase on both sides of a window and through a seek", async t => {
  const { TempoClock } = require("../lib/playback/tempo-clock.ts");
  const changes = (start, length) => {
    const out=[];
    for(let i=start;i<start+length;i+=192) {
      if(i%576===0 || i%576===192) out.push({tick:i-start,bpm:i%576===0?100:150});
    }
    return out;
  };
  const initial = changes(0,768);
  const clock = new TempoClock(initial,120,192,{start:768,length:1536,read:changes});
  const secs = tick => Math.floor(tick/576)*1.4+Math.min(192,tick%576)/320+Math.max(0,tick%576-192)/480;
  for(const tick of [0,192,767.5,768,769,1536,2233,2304,1728000,2304.5,769,1700001,0]){
    near(clock.seconds(tick),secs(tick));
    near(clock.tick(secs(tick)),tick);
    assert.equal(clock.bpm(tick,192),tick%576<192?100:150);
  }
  assert.ok(clock.recent.size<=3);
  const calls=[];
  const lane=track([]);
  Object.assign(lane,{trackIndex:0,loopTicks:576,tempoEvents:initial});
  const pattern={index:1,tracks:[lane],totalTicks:768};
  const {engine,pump,output}=setup(t, [[lane]], 768,
    {fileTickScale:2,arrangeMode:false,patterns:[{index:0,tracks:[]},pattern],tempoMap:initial},
    {
      openPatternTracks:()=>[track([on(0),off(1),on(768),off(769)])],
      openTempoMap(pattern,start,length) {
        calls.push([pattern,start,length]);
        return changes(start/2,length/2);
      }
    });
  await engine.start();
  for(let i=1;i<=500;i++) pump(i*.045);
  const notes=output.filter(e=>e[0]==="on");
  assert.ok(notes.length>10);
  for(const [i,note] of notes.entries()) near(note[2],secs(i*768));
  assert.deepEqual(calls[0],[1,1536,3072]);
  engine.seekSongTick(768);
  assert.equal(engine.getEffectiveBpm(),150);
  pump(22.9);
  assert.equal(engine.getSongTick(),960);
});

test("odd locator seeks and paused pattern position stay on the 384 PPQN grid", async t => {
  const { engine, output } = setup(t, [[track([on(16,50),on(16.5,51),on(17,52)])]], 768, {fileTickScale: 2});
  engine.setLocators(16.5,322.5);
  assert.deepEqual(engine.getLocators(),{left:16.5,right:322.5});
  engine.seekPatternTick(16.5);
  assert.equal(engine.getSongTick(),16.5);
  engine.seekSongTick(17.5);
  assert.equal(engine.getSongTick(),17.5);
  engine.setCycle(true);
  await engine.start();
  assert.deepEqual(output.map(e=>e[1]),[51,52]);
  near(output[1][2] - output[0][2],0.5/384);
});

test("a saved ST cycle sends the end clocks before SPP, cuts held notes and honors pre-roll", async t => {
  const transport = { cycle: true, leftLocator: 0, rightLocator: 384 };
  const { engine, output, pump } = setup(t, [
    [track([on(0, 60), off(48, 60), on(336, 62), on(367, 64), off(376, 62)])],
  ], 768, { transport }, {
    cycleTiming: () => ({ start: 0, release: 367, rewind: 0, lead: 16 }),
  });
  const pulses = [], spp = [];
  engine.setMidiClockTransport({
    sendSpp(b) { spp.push([b, pulses.length]); },
    sendRealtime(b, time) { if (b === 248) pulses.push(time); },
  });
  engine.setMidiClockEnabled(true);
  await engine.start();
  for (let i = 1; i < 110; i++) pump(i * .02);
  assert.deepEqual(spp, [[0, 48], [0, 96]]);
  assert.deepEqual(output.filter(m => m[0] === "on").map(m => m[1]), [60, 62, 60, 62, 60]);
  near(output[3][2], 367 / 384);
  near(output[4][2], 383 / 384);
  near(output[8][2], 766 / 384);
});

test("classic cycles below the minimum play through, with exact cycles available explicitly", async t => {
  const transport = { cycle: true, leftLocator: 0, rightLocator: 161 };
  const { engine, output, pump } = setup(t, [
    [track([on(0),off(2),on(161, 64),off(165,64)])],
  ], 768, { transport }, {
    cycleTiming: () => ({ start: 0, release: null, rewind: 0, lead: 16 }),
  });
  await engine.start();
  for (let i = 1; i < 30; i++) pump(i * .02);
  assert.deepEqual(output.filter(m => m[0] === "on").map(m => m[1]), [60,64]);
  engine.setClassicCycle(false);
  for (let i = 30; i < 57; i++) pump(i * .02);
  assert.deepEqual(output.filter(m => m[0] === "on").map(m => m[1]), [60,64,60,60]);
  assert.deepEqual(engine.getLocators(), {left:0, right:161});
});

test("resuming after a long stall during the silent classic pre-roll keeps the next downbeat", async t => {
  const transport = { cycle: true, leftLocator: 0, rightLocator: 384 };
  const { engine, pump, output } = setup(t, [
    [track([on(0), off(8), on(370, 71)])],
  ], 768, { transport }, {
    cycleTiming: () => ({ start: 0, release: 367, rewind: 0, lead: 16 }),
  });
  await engine.start();
  pump((383 * 16 - 4) / 384);
  const attacks = output.filter(m => m[0] === "on");
  assert.deepEqual(attacks.map(m => m[1]), [60, 60]);
  near(attacks[1][2], 383 * 16 / 384);
});

test("Notator's 16-bit Timer A carries at the file clock rate on either side of 144 BPM", () => {
  const { TempoClock, atariTickRate } = require("../lib/playback/tempo-clock.ts");
  const interrupt = 16 * 110 / 2457600;
  // One accumulator revolution generates this many view ticks.
  for (const [bpm, scale, ticks] of [
    [100, 1, 15018], [123.4567, 1, 18539], [100, 2, 15018],
    [144, 2, 43251 / 2], [144.01, 2, 21627], [250, 2, 37545]
  ]) {
    near(atariTickRate(bpm, scale) * interrupt * 65536, ticks);
    const c = new TempoClock([{ tick: 192.5, bpm: 150 }], bpm, 192, undefined, scale);
    const secs = interrupt * 65536 * (192.5 / ticks + 192 / 22527);
    near(c.seconds(384.5), secs);
    near(c.tick(secs), 384.5);
    assert.equal(c.bpm(0,192),bpm);
    assert.equal(c.bpm(192.5,192),150);
  }
});

test("Atari clock rate keeps the nominal tempo display and uses the new rate on resume", async t => {
  const {engine,pump,clocks} = setup(t, [[track([])]], 1536, { tempo:100 });
  engine.setAtariTiming(true);
  engine.setMidiClockEnabled(true);
  near(engine.getEffectiveBpm(),100);
  await engine.start();
  pump(0.09);
  const tick = 16 * 110 / 2457600 * 65536 / 15018;
  near(clocks[3],24*tick);
  engine.pause();
  const before = engine.getSongTick();
  engine.setAtariTiming(false);
  assert.equal(engine.getSongTick(),before);
  clocks.length=0;
  await engine.play();
  pump(0.14);
  near(clocks[2]-clocks[1],0.025);
});

test("Drop merges by default and occupied-track Punch waits for Drop to replace", async t=>{
  const {engine,pump}=setup(t,[[track([on(32),off(256)])]],1536);
  const takes=[];
  engine.setRecordingBackend({
    start(mode){takes.push(mode)},punchIn(){},ingestMidi(){},punchOut(){},cancel(){},
    commit(){takes.push("saved");return 1;}
  });
  engine.setRecordMode("fresh");
  await engine.start();
  pump(.1);
  assert.ok(engine.toggleDrop());
  pump(.3);
  assert.equal(engine.toggleDrop(),false);
  engine.setPunchActive(true);
  pump(.5);
  assert.equal(engine.isRecordingActive(),false);
  assert.deepEqual(takes,["overdub","saved"]);
  assert.equal(engine.toggleDrop(),true);
  pump(.52);
  engine.stop();
  assert.deepEqual(takes,["overdub","saved","punch","saved"]);
  assert.equal(engine.getRecordArmed(),false);
  assert.equal(engine.getPunchActive(),false);
  engine.setPunchActive(true,true);
  assert.equal(engine.isRecordingActive(),true);
  engine.stop();
  assert.equal(engine.isRecordingActive(),false);
});

test("an invalid recording target does not open a punch or fall through to another track", async t=>{
  const {engine}=setup(t,[[track([])]],768);
  const forbidden=()=>assert.fail("invalid take");
  engine.setRecordingBackend({
    start:()=>false,punchIn:forbidden,ingestMidi:forbidden,punchOut:forbidden,cancel:forbidden,commit:forbidden,
  });
  engine.setRecordArmed(true);
  await engine.start();
  assert.equal(engine.getRecordArmed(),false);
  engine.recordIncomingMidi([0x90,73,95]);
  engine.stop();
});

test("signed pickups, click phase and a fractional count-in share the downbeat under jitter", async t=>{
  const transport = {playClick:false,midiClick:false,countInTicks:250.5,cycle:false};
  const {engine,output,pump,clocks,clicks}=setup(t,[[track([on(0)])]],1536,{fileTickScale:2,transport});
  const marks=[], counts=[];
  engine.setMidiClockEnabled(true);
  engine.setCallbacks({onCountInChange:n=>counts.push(n)});
  engine.setRecordingBackend({
    start(){},punchIn:t=>marks.push(t),ingestMidi:t=>marks.push(t),
    punchOut:t=>marks.push(t), cancel(){},commit(){return 2},
  });
  engine.setRecordArmed(true);
  await engine.start();
  assert.ok(engine.isRecordingActive());
  assert.deepEqual(marks,[-250.5]);
  assert.deepEqual(counts,[2]);
  const first = 250.5/384;
  for(const at of [.1,.22,.35,.47,.586]) pump(at);
  engine.recordIncomingMidi([0x95,65,119],0,250);
  assert.deepEqual(marks,[-250.5,-154.5]);
  assert.equal(engine.getSongTick(),0);
  assert.deepEqual(counts,[2,1]);
  near(clicks[0],58.5/384);
  near(clicks[1],first);
  near(clocks[0],first);
  near(output[0][2],first);
  pump(.70);
  engine.recordIncomingMidi([0x85,65,46],0,687.5);
  assert.deepEqual(marks,[-250.5,-154.5,13.5]);
  assert.deepEqual(counts,[2,1,0]);
  assert.equal(engine.getSongTick(),18);
  engine.stop();
  assert.equal(marks.at(-1),18);
});

test("stopping during count-in closes a held pickup at the signed position and cancels launch", async t=>{
  const {engine, output, pump}=setup(t,[[track([on(0)])]],1536);
  engine.setCountInTicks(768);
  const marks=[];
  engine.setRecordingBackend({
    start(){},punchIn:t=>marks.push(t),ingestMidi:t=>marks.push(t),
    punchOut:t=>marks.push(t),cancel(){},commit(){marks.push("saved");return 2},
  });
  engine.setRecordArmed(true);
  await engine.start();
  pump(.125);
  engine.recordIncomingNoteOn(66,111);
  pump(.25);
  engine.stop();
  pump(2.3);
  assert.deepEqual(marks,[-768,-720,-672,"saved"]);
  assert.equal(engine.getState(),"stopped");
  assert.deepEqual(output,[]);
});

test("recording clicks use the Atari defaults independently of the playback click switch",async t=>{
  const transport = {playClick:false,midiClick:true,countInTicks:384,
    midiTiming:{port:0,channel:2,note:0,velocity:0}};
  const {engine,pump}=setup(t,[[track([])]],1536,{transport});
  const packets=[];
  engine.setMidiOutput({send(bytes,time){if(bytes[0]===0x92)packets.push([bytes,time])}});
  engine.setRecordArmed(true);
  await engine.start();
  for(let i=1;i<=14;i++)pump(i/10);
  assert.equal(packets.length,6);
  for(let i=0;i<6;i++){
    assert.deepEqual(packets[i][0],[0x92,84,i%2?0:64]);
    near(packets[i][1],500*(1+(i>>1)));
  }
});

test("a late input across an Arrange transition stays on its take's source timeline",async t=>{
  const rows = [[track([])],[track([])],[track([])]];
  const arrangement=rows.map((_,i)=>({
    patternIndex:i<2?4:6,tickPosition:i*192,lengthTicks:192,
    chains:[{pattern:i<2?4:6,offsetTicks:i===1?48.5:0,transpose:-5}]
  }));
  const {engine,pump}=setup(t,rows,192,{arrangement,fileTickScale:2});
  const marks=[];
  engine.setRecordingBackend({
    start(mode,pat,win){marks.push([mode,pat,win.transpose])},
    punchIn:t=>marks.push(t),ingestMidi:t=>marks.push(t),
    punchOut:t=>marks.push(t),cancel(){},commit:p=>{marks.push(["saved",p]);return 2},
  });
  await engine.start();
  for(let i=1;i<=6;i++)pump(i/10);
  engine.toggleDrop();
  pump(.81);
  pump(1.05);
  engine.recordIncomingMidi([0x95,66,93],0,875);
  engine.recordIncomingMidi([0x85,66,62],0,1031.25);
  engine.stop();
  assert.deepEqual(marks,[["overdub",4,-5],86.5,192.5,252.5,259.5,["saved",4]]);
});
