const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
require("./register.cjs");
const { SynthFallback } = require("../lib/midi/synth-fallback.ts");

// Exercise the actual vendored player's async decode and envelope pooling
// against a controllable clock, without requiring speakers or the CDN.
const playerScript = fs.readFileSync(require.resolve("../public/webaudiofont/WebAudioFontPlayer.js"), "utf8");

function param() {
  return {
    events: [],
    setValueAtTime(...args) { this.events.push(["set", ...args]); },
    setTargetAtTime(...args) { this.events.push(["target", ...args]); },
    cancelScheduledValues(t) { this.events = this.events.filter(e => e[2] < t); },
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
}

function fixture(t) {
  const zone = () => ({ keyRangeLow: 0, keyRangeHigh: 127, originalPitch: 6000,
    coarseTune: 0, fineTune: 0, loopStart: 1, loopEnd: 100, sampleRate: 44100,
    buffer: { duration: 1 } });
  const piano = { zones: [zone()] };
  const other = { zones: [zone()] };
  const kit = { zones: [zone()] };
  const sources = [], decodes = [], requests = [];
  const globals = {
    atob,
    _tone_0000_FluidR3_GM_sf2_file: piano,
    _tone_0010_FluidR3_GM_sf2_file: other,
    _tone_0320_FluidR3_GM_sf2_file: other,
    _drum_35_0_SBLive_sf2: kit,
    _drum_36_0_SBLive_sf2: kit,
    _drum_38_0_SBLive_sf2: kit,
    _drum_42_0_SBLive_sf2: kit,
    _drum_44_0_SBLive_sf2: kit,
    _drum_46_0_SBLive_sf2: kit,
  };
  vm.runInNewContext(playerScript, globals);
  class Context {
    currentTime = 1;
    state = "suspended";
    resume() { this.state = "running"; }
    close() { this.state = "closed"; }
    createGain() { return { gain: param(), connect() {} }; }
    createStereoPanner() { return { pan: param(), connect() {} }; }
    createBuffer() {}
    decodeAudioData() {
      return new Promise(resolve => decodes.push(() => resolve({ duration: 1 })));
    }
    createBufferSource() {
      const node = {
        detune: param(), playbackRate: param(), connect() {}, disconnect() {},
        start(time) { this.startTime = time; }, stop(time) { this.stopTime = time; },
      };
      sources.push(node);
      return node;
    }
    createOscillator() { return Object.assign(this.createBufferSource(), { frequency: param() }); }
  }
  global.AudioContext = global.OfflineAudioContext = Context;
  global.window = globals;
  global.document = {
    createElement() { return {}; },
    head: { appendChild(script) { requests.push(script.src); script.onerror(); } },
  };
  const synth = new SynthFallback();
  t.after(() => {
    synth.destroy();
    delete global.AudioContext;
    delete global.OfflineAudioContext;
    delete global.window;
    delete global.document;
  });
  return { synth, piano, other, kit, sources, decodes, requests };
}

test("Atari transients retrigger one channel, survive a natural cut and obey Panic", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  const ctx = synth.getAudioContext();
  ctx.sampleRate = 48000;
  ctx.createBuffer = (channels, frames, rate) => {
    const pcm = new Float32Array(frames);
    return { duration: frames / rate, getChannelData: () => pcm };
  };
  synth.playClick(true, 1.1, true);
  synth.playClick(false, 1.12, true);
  assert.equal(sources[0].stopTime, 1.12);
  const second = sources[1];
  const pcm = second.buffer.getChannelData(0);
  assert(Math.max(...pcm) > 0.5);
  assert(Math.max(...pcm.slice(4800).map(Math.abs)) < 0.001);
  ctx.currentTime = 1.121;
  synth.panic(true);
  assert.equal(second.stopTime, undefined);
  synth.panic();
  assert.equal(second.stopTime, 1.121);
  synth.playClick(true, 1.24, true);
  synth.panic(true);
  assert.equal(sources[2].stopTime, 1.121);
});

test("U-20 layers keep live mixer moves through controller lookahead and retire together", async t => {
  const { synth, sources } = fixture(t);
  const { timbreLayers } = require("../lib/midi/roland-u20.ts");
  const layers = timbreLayers({ number: 0, name: "Piano", tone: 1, media: 0, level: 127, coarse: 0, fine: 0 });
  assert.equal(layers.length, 2);
  await synth.init();
  await synth.preloadForSong([0, 1]);
  synth.setProfiles([{ channel: 0, port: 0, layers }]);
  synth.controlChange(0, 7, 61, 1.1);
  synth.noteOn(0, 60, 90, 1.12);
  const strips = synth.roland.channels.get(0);
  assert.equal(strips.size, 1);
  const { input, pan } = [...strips.values()][0];
  synth.setChannelMix(0, 44, 80);
  assert.equal(input.gain.events.at(-1)[2], 1.1);
  assert(Math.abs(input.gain.events.at(-1)[1] - (61 / 127) * (44 / 127)) < 1e-6);
  assert.equal(pan.pan.events.at(-1)[1], 16 / 63);
  synth.setProfiles([], true);
  assert.equal(synth.roland.channels.size, 0);
  assert.equal(synth.retiring.size, 1);
  synth.noteOff(0, 60, 1.2);
  const old = sources.filter(s => s.startTime === 1.12);
  assert.equal(old.length, 2);
  old[0].onended();
  assert.equal(synth.retiring.size, 1);
  old[1].onended();
  assert.equal(synth.retiring.size, 0);
  assert(!synth.player.envelopes.some(e => e.target === input));
});

test("preloading before init waits for a single decode and never replays late notes", async t => {
  const { synth, piano, sources, decodes } = fixture(t);
  delete piano.zones[0].buffer;
  piano.zones[0].file = "AQID";
  const preload = Promise.all([synth.preloadForSong([0]), synth.preloadForSong([0])]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(decodes.length, 1);
  assert.equal(synth.getAudioContext(), null);
  await synth.init();
  synth.noteOn(0, 60, 90, 1.02);
  synth.noteOff(0, 60, 1.08);
  assert.equal(sources[0].type, "triangle");
  assert.equal(sources[0].startTime, 1.02);
  assert.equal(sources[0].stopTime, 1.08 + 0.065);
  decodes[0]();
  await preload;
  assert.equal(sources.length, 1);
  synth.noteOn(0, 60, 90, 1.1);
  assert.equal(sources[1].buffer, piano.zones[0].buffer);
});

test("large instruments yield between zones while decoding all samples before playback", async t => {
  const { synth, piano, sources, decodes } = fixture(t);
  const zone = { ...piano.zones[0], buffer: undefined, file: "AQID" };
  piano.zones = [{ ...zone }, { ...zone }, { ...zone }];
  const visits = [];
  let now = 0;
  t.mock.method(performance, "now", () => (now += 6));
  window.scheduler = { async yield() { visits.push(decodes.length); } };
  const task = synth.preloadForSong([0]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(visits, [1, 2]);
  assert.equal(decodes.length, 3);
  decodes[0]();
  decodes[2]();
  await synth.init();
  synth.noteOn(0, 60, 90, 1.02);
  assert.equal(sources[0].type, "triangle");
  decodes[1]();
  await task;
  synth.noteOn(0, 61, 90, 1.2);
  assert.ok(piano.zones.every(z => z.buffer));
  assert.ok(sources[1].buffer);
});

test("destroying a player while unpacking does not decode the rest or publish a partial patch", async t => {
  const { synth, piano, decodes } = fixture(t);
  const zone = { ...piano.zones[0], buffer: undefined, file: "AQID" };
  piano.zones = [{ ...zone }, { ...zone }];
  let now = 0;
  t.mock.method(performance, "now", () => (now += 6));
  window.scheduler = { async yield() { synth.destroy(); } };
  await synth.preloadForSong([0]);
  assert.equal(decodes.length, 1);
  decodes[0]();
  assert.equal(piano.zones[1].buffer, undefined);
  assert.equal(synth.getAudioContext(), null);
});

test("mapped drum hits survive one-tick gates and closed hats damp only their own kit", async t => {
  const { synth, sources } = fixture(t);
  synth.setDrumChannels(new Set([8, 9]));
  await synth.preloadForSong([], [38, 42, 44, 46]);
  await synth.init();
  synth.noteOn(8, 38, 127, 1.01, 1);
  const tail = sources[0].stopTime;
  synth.noteOff(8, 38, 1.015, 1);
  assert.equal(sources[0].stopTime, tail);
  synth.noteOn(8, 46, 110, 1.02, 2);
  synth.noteOn(9, 46, 110, 1.03, 3);
  synth.noteOn(8, 46, 0, 1.035, 2);
  synth.noteOn(8, 42, 100, 1.05, 4);
  assert.equal(sources[1].stopTime, 1.05 + 0.065);
  assert.ok(sources[2].stopTime > 1.5);
  synth.noteOn(9, 44, 110, 1.08, 5);
  assert.equal(sources[2].stopTime, 1.08 + 0.065);
  assert.equal(sources[0].stopTime, tail);
  synth.getAudioContext().currentTime = 1.1;
  synth.silenceTrack(1);
  assert.equal(sources[0].stopTime, 1.1 + 0.012);
});

test("overlapping key strikes release independently with sustain and pitch bend", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([0]);
  synth.noteOn(0, 60, 100, 1.01);
  synth.controlChange(0, 64, 127, 1.02);
  synth.pitchWheel(0, 4096, 1.03);
  synth.noteOn(0, 60, 80, 1.04);
  synth.noteOff(0, 60, 1.05);
  synth.controlChange(0, 64, 0, 1.06);
  assert.deepEqual(sources[0].detune.events, [["set", 100, 1.03]]);
  assert.deepEqual(sources[1].detune.events, [["set", 100, 1.04]]);
  assert.equal(sources[0].stopTime, 1.06 + 0.065);
  assert.ok(sources[1].stopTime > 2);
  synth.noteOn(0, 60, 0, 1.1);
  assert.equal(sources[1].stopTime, 1.1 + 0.065);
  const ctx = synth.getAudioContext();
  ctx.currentTime = 1.2;
  synth.noteOn(0, 60, 80);
  assert.equal(synth.player.envelopes.length, 2, "reuse ended envelopes");
});

test("panic silences queued samples, release tails and clicks and discards future controls", async t => {
  const { synth, piano, other, kit, sources } = fixture(t);
  await synth.preloadForSong([0, 1], [36]);
  await synth.init();
  const ctx = synth.getAudioContext();
  ctx.state = "suspended";
  await synth.init();
  assert.equal(ctx.state, "running");
  synth.programChange(0, 1, 1.1);
  synth.controlChange(0, 7, 0, 1.11);
  synth.controlChange(0, 10, 127, 1.11);
  synth.pitchWheel(0, 8191, 1.11);
  synth.noteOn(0, 64, 100, 1.12);
  synth.noteOff(0, 64, 1.13);
  synth.noteOn(9, 36, 100, 1.15);
  synth.playClick(true, 1.15);
  synth.noteOn(0, 60, 100);
  assert.equal(sources[0].buffer, other.zones[0].buffer);
  assert.equal(sources[1].buffer, kit.zones[0].buffer);
  assert.equal(sources[3].buffer, piano.zones[0].buffer);
  synth.panic();
  assert.deepEqual(sources.map(s => s.stopTime), [1, 1, 1, 1]);
  assert.deepEqual(synth.channelGains[0].gain.events, [["set", 100 / 127, 1]]);
  assert.deepEqual(synth.channelPanners[0].pan.events, [["set", 0, 1]]);
  ctx.currentTime = 1.2;
  synth.noteOn(0, 64, 100);
  assert.equal(sources[4].buffer, piano.zones[0].buffer);
  assert.deepEqual(sources[4].detune.events, []);
});

test("a failed sound download keeps time without retrying on each note", async t => {
  const { synth, requests, sources } = fixture(t);
  t.mock.method(console, "warn", () => {});
  await synth.init();
  await synth.preloadForSong([2]);
  synth.programChange(0, 2);
  synth.noteOn(0, 60, 100, 1.02);
  synth.noteOn(0, 72, 100, 1.04);
  assert.equal(requests.length, 1);
  assert.deepEqual(sources.map(s => s.startTime), [1.02, 1.04]);
  synth.panic();
  assert.deepEqual(sources.map(s => s.stopTime), [1, 1]);
});

test("mute cancels scheduled strikes and sustain on only the intended slot", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([0]);
  synth.noteOn(0, 60, 100); // keyboard preview
  synth.noteOn(0, 60, 100, 1, 2);
  synth.noteOn(0, 60, 100, 1, 3);
  synth.controlChange(0, 64, 127);
  synth.noteOff(0, 60, 1.01, 3);
  synth.controlChange(0, 64, 0, 1.02);
  assert.equal(sources[2].stopTime, 1.02 + 0.065);
  synth.noteOn(0, 60, 100, 1.12, 3);
  synth.noteOff(0, 60, 1.14, 3);
  synth.noteOn(0, 61, 100, 1.16, 3);
  synth.playClick(false, 1.15);
  synth.getAudioContext().currentTime = 1.015;
  synth.silenceTrack(3);
  assert.ok(sources[0].stopTime > 2 && sources[1].stopTime > 2);
  assert.equal(sources[2].stopTime, 1.015 + 0.012);
  assert.equal(sources[3].stopTime, 1.015);
  assert.equal(sources[4].stopTime, 1.015);
  assert.ok(sources[5].stopTime > 1.15);
  synth.cancelClicks();
  assert.equal(sources[5].stopTime, 1.015);
});

test("pressure, pedal release and RPN bend range follow their own key and channel", async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([0]);
  synth.noteOn(1,60,90,1.02);
  synth.noteOn(1,62,90,1.02);
  synth.noteOn(0,60,90,1.02);
  synth.polyPressure(1,60,127,1.03);
  const [pressure,plain]=[...synth.voices[1]];
  assert.deepEqual(pressure.pressure.gain.events,[["target",1.2,1.03,0.005]]);
  assert.equal(plain.pressure,undefined);
  assert.equal([...synth.voices[0]][0].pressure,undefined);
  synth.channelPressure(1,127,1.04);
  assert.deepEqual(synth.channelGains[1].gain.events.at(-1),["target",100/127*1.2,1.04,.005]);
  synth.controlChange(1,101,0,1.05);
  synth.controlChange(1,100,0,1.05);
  synth.controlChange(1,6,12,1.05);
  synth.controlChange(1,38,50,1.05);
  synth.pitchWheel(1,4096,1.06);
  assert.deepEqual(sources[0].detune.events.at(-1),["set",625,1.06]);
  assert.deepEqual(sources[2].detune.events,[]);
  synth.controlChange(1,121,0,1.07);
  assert.deepEqual(pressure.pressure.gain.events.at(-1),["target",1,1.07,.005]);
  assert.deepEqual(sources[0].detune.events.at(-1),["set",0,1.07]);
});

test("logical ports isolate patches, mixer, release and pending master volume changes",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([0,1]);
  const {synthLane}=require("../lib/midi/synth-fallback.ts");
  const b=synthLane(0,1);
  synth.programChange(b,1,1.01);
  synth.controlChange(b,7,99,1.02);
  synth.setPortVolume(1,0.8);
  synth.setPortVolume(1,0.1,1.3);
  synth.noteOn(0,60,100,1.02);
  synth.noteOn(b,60,100,1.02);
  synth.noteOff(b,60,1.05);
  assert.ok(sources[0].stopTime>2);
  assert.ok(sources[1].stopTime<1.3);
  assert.equal(synth.channelAt(0,1.1).program,0);
  assert.equal(synth.channelAt(b,1.1).program,1);
  assert.equal(synth.channelAt(0,1.1).volume,100);
  assert.equal(synth.channelAt(b,1.1).volume,99);
  synth.getAudioContext().currentTime=1.09;
  synth.panic();
  assert.deepEqual(synth.portGains[1].gain.events.at(-1),["set",0.8,1.09]);
  assert.deepEqual(synth.portGains[0].gain.events.at(-1),["set",1,1.09]);
  assert.equal(synth.portGains[1].gain.events.some(e=>e[2]===1.3),false);
  assert.equal(synth.masterGain.gain.value,0.55);
  synth.resetControllers();
  assert.deepEqual(synth.portGains[1].gain.events.at(-1),["set",1,1.09]);
});

test("internal hardware profiles preserve source keys while applying split, transpose, trigger, gate and choke",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([0],[36,42,46]);
  synth.setProfiles([
    {channel:0,port:0,mix:{shift:-12,low:50,high:100,bend:12}},
    {channel:9,port:0,triggers:[
      {note:10,gm:36},{note:60,gm:46,group:5},{note:61,gm:42,group:5,gate:true},
      {note:62,gm:42,receive:false},
    ]},
  ]);
  synth.noteOn(0,49,100);
  synth.noteOn(0,101,100);
  synth.noteOn(9,62,100);
  assert.equal(sources.length,0);
  synth.noteOn(0,72,100);
  assert.equal([...synth.voices[0]][0].sounding,60);
  synth.noteOff(0,72,1.02);
  assert.ok(sources[0].stopTime<1.1);
  synth.noteOn(9,10,100);
  assert.equal([...synth.voices[9]][0].sounding,36);
  synth.noteOn(9,60,100,1.02);
  synth.noteOff(9,60,1.03);
  assert.ok(sources[2].stopTime>1.3);
  synth.noteOn(9,61,100,1.04);
  assert.ok(sources[2].stopTime<1.2);
  synth.noteOff(9,61,1.05);
  assert.ok(sources[3].stopTime<1.2);
  assert.equal(synth.channelAt(0,1).bendSemitones,12);
  synth.setProfiles([]);
  assert.equal(synth.channelAt(0,1).bendSemitones,2);
  assert.equal(synth.drumSample(9,10),10);
});

async function m1Probe(n) {
  const { input } = require("../tools/oracle/korg-voices321.cjs");
  const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
  const probe = await input(n, 1);
  const d = await openSonDocument(probe.bytes);
  try { return probe.profiles(d.songData())[0]; } finally { d.close(); }
}

test("M1 MULTI follows both programs, respects their bend and keeps the old releases", async t => {
  const { synth, piano, sources } = fixture(t);
  const part = await m1Probe(64);
  await synth.init();
  for (let n = 0; n < 128; n++) synth.presets.set(n, piano);
  synth.setProfiles([part]);
  synth.programChange(1, 5, 1.2);
  synth.noteOn(1, 60, 96, 1.1);
  synth.noteOn(1, 60, 96, 1.22);
  assert.deepEqual([...synth.voices[1]].map(v => v.sounding), [65, 54, 77, 46]);
  synth.pitchWheel(1, -4096, 1.24);
  assert.deepEqual(sources.map(s => s.detune.events.at(-1)[1]), [538, 495, 338, 323]);
  synth.noteOff(1, 60, 1.28);
  assert.deepEqual([...synth.voices[1]].map(v => v.state), ["released", "released", "held", "held"]);
  synth.noteOff(1, 60, 1.3);
  assert(sources.every(s => s.stopTime < 1.5));
});

test("M1 delayed oscillator cancels on early release, Hold survives key up and clears on mute", async t => {
  const { synth, piano, sources } = fixture(t);
  const part = await m1Probe(18);
  await synth.init();
  for (let n = 0; n < 128; n++) synth.presets.set(n, piano);
  synth.setProfiles([part]);
  synth.noteOn(0, 60, 100, 1.2, 0);
  synth.noteOff(0, 60, 1.203, 0);
  assert.equal(sources[1].startTime, 1.206);
  assert.equal(sources[1].stopTime, 1.203);
  assert(sources[0].stopTime > 1.203);
  const hold = structuredClone(part);
  for (const l of hold.layers) { l.m1.hold = true; l.assignment = "solo"; }
  synth.setProfiles([hold]);
  synth.noteOn(0, 62, 90, 1.35, 1);
  synth.noteOn(0, 64, 90, 1.4, 1);
  synth.noteOff(0, 62, 1.42, 1);
  synth.noteOff(0, 64, 1.5, 1);
  assert(sources.slice(2,4).every(s => s.stopTime < 1.42));
  assert(sources.slice(-2).every(s => s.stopTime > 1.5));
  synth.silenceTrack(1);
  assert(sources.slice(-2).every(s => s.stopTime <= 1.35));
});

test("M1 dynamic patch changes, pitch and drum regions are isolated to the selected port", async t => {
  const {synth,sources} = fixture(t);
  await synth.init();
  await synth.preloadForSong([0,1],[36]);
  const m1={initial:12,changes:true,cents:5,minVelocity:20,maxVelocity:98,
    voices:{12:{drum:false,gm:0,shift:0},46:{drum:false,gm:1,shift:12}}};
  synth.setProfiles([
    {port:0,channel:1,m1},
    {port:0,channel:2,m1:{...m1,voices:{12:{drum:true,gm:0,shift:0}}},triggers:[{gm:36,pitch:-.5,note:40}]},
  ]);
  synth.noteOn(1,60,10);
  synth.noteOn(1,60,100);
  synth.noteOn(2,42,70);
  assert.equal(sources.length,0);
  synth.programChange(1,46,1.05);
  synth.noteOn(1,60,70,1.02);
  synth.noteOn(1,60,70,1.06);
  assert.deepEqual([...synth.voices[1]].map(v=>v.sounding),[60,72]);
  synth.noteOn(2,40,76,1.06);
  assert.equal([...synth.voices[2]][0].sounding,36);
  assert.equal(synth.isDrumLane(18),false);
  const timeline=[{fileTick:123,port:0,change:{kind:"program",channel:1,program:46}}];
  synth.chaseBanks({timeline},123,1.10);
  assert.equal(synth.channelAt(1,1.10).program,12);
  synth.chaseBanks({timeline},124,1.12);
  assert.equal(synth.channelAt(1,1.12).program,46);
  synth.chaseBanks({timeline},0,1.14);
  assert.equal(synth.channelAt(1,1.14).program,12);
  assert.deepEqual(sources[2].detune.events.at(-1),["set",-45,1.06]);
  synth.pitchWheel(2,4096,1.07);
  assert.deepEqual(sources[2].detune.events.at(-1),["set",55,1.07]);
  synth.noteOff(2,40,1.09);
  assert.ok(sources[2].stopTime>1.3);
});

test("local splits release all layers of exactly one strike, including velocity gaps and overlapping tracks", async t => {
  const { synth, sources, piano, other } = fixture(t);
  await synth.preloadForSong([0, 1]);
  await synth.init();
  const voice = { low: 60, high: 92, minVelocity: 40, maxVelocity: 127,
    name: "Layer", gm: 0, pan: 1, level: 99, shift: 0, cents: 0 };
  const layers = [voice, { ...voice, gm: 1, pan: 127, shift: 12, cents: -8 }];
  synth.setProfiles([{ channel: 9, port: 1, name: "Split", layers }]);
  assert.equal(synth.isDrumLane(25), false);
  assert.equal(synth.isDrumLane(9), true);
  synth.noteOn(25, 60, 30, 1, 16);
  synth.noteOn(25, 59, 110, 1, 16);
  synth.noteOn(25, 60, 100, 1.01, 16);
  synth.noteOn(25, 60, 110, 1.02, 17);
  synth.noteOn(25, 60, 110, 1.03, 16);
  assert.equal(sources.length, 6);
  assert.equal(sources[0].buffer, piano.zones[0].buffer);
  assert.equal(sources[1].buffer, other.zones[0].buffer);
  assert.deepEqual(sources[1].detune.events, [["set",-8,1.01]]);
  const states = () => [...synth.voices[25]].map(v => v.state[0]).join("");
  assert.equal(states(), "hhhhhh");
  synth.noteOff(25, 60, 1.04, 16);
  assert.equal(states(), "hhhhhh");
  synth.noteOff(25, 60, 1.05, 16);
  assert.equal(states(), "rrhhhh");
  synth.controlChange(25, 64, 127, 1.06);
  synth.noteOff(25, 60, 1.07, 17);
  assert.equal(states(), "rrsshh");
  synth.controlChange(25, 64, 0, 1.08);
  assert.equal(states(), "rrrrhh");
  synth.silenceTrack(16);
  assert.equal(states(), "rrrrrr");
  assert.equal(synth.strikes[25].size, 0);
});

test("U-series rhythm mute targets are directional source keys, with per-key envelope mode", async t => {
  const { synth } = fixture(t);
  await synth.preloadForSong([], [42,46]);
  await synth.init();
  const base = { gm:0, minVelocity:1, maxVelocity:127, name:"Kit", level:127,
    pan:64, shift:0, cents:0, drumKey:46, rhythm:true, gate:false };
  const layers = [{...base, low:60,high:60,muteKey:61,drumKey:42},
    {...base,low:61,high:61},{...base,low:62,high:62,gate:true}];
  synth.setProfiles([{ port:1,channel:2,layers }]);
  const states=()=>[...synth.voices[18]].map(v=>v.state[0]).join("");
  synth.noteOn(18,61,100,1);
  synth.noteOff(18,61,1.01);
  synth.noteOn(18,62,100,1.02);
  assert.equal(states(),"hh");
  synth.noteOn(18,60,100,1.04);
  assert.equal(states(),"rhh");
  synth.noteOn(18,61,100,1.05);
  assert.equal(states(),"rhhh");
  synth.noteOff(18,62,1.06);
  assert.equal(states(),"rrhh");
  synth.noteOff(18,60,1.07);
  assert.equal(states(),"rrhh");
});

test("U-series melodic layers retain different pedal responses and asymmetric bend at attack and in flight", async t => {
  const {synth,sources}=fixture(t);
  await synth.preloadForSong([0]);
  await synth.init();
  const base={gm:0,minVelocity:1,maxVelocity:127,low:0,high:127,level:127,pan:64,shift:0,cents:4};
  const layers=[{...base,bendDown:-12,bendUp:2,receiveHold:false},
    {...base,bendDown:-2,bendUp:0,receiveHold:true}];
  synth.setProfiles([{port:0,channel:3,layers}]);
  synth.pitchWheel(3,-4096,1.01);
  synth.noteOn(3,63,100,1.02);
  assert.deepEqual(sources.map(v=>v.detune.events.at(-1)[1]),[-596,-96]);
  synth.pitchWheel(3,4096,1.03);
  assert.deepEqual(sources.map(v=>v.detune.events.at(-1)[1]),[104,4]);
  synth.controlChange(3,64,127,1.04);
  synth.noteOff(3,63,1.05);
  assert.deepEqual([...synth.voices[3]].map(v=>v.state),["released","sustained"]);
});

const { gsProfile } = require("../lib/midi/sound-canvas.ts");
function canvasPart(overrides={}, kit, setup) {
  const p={number:1,channel:2,program:1,bank:0,poly:true,assign:1,receive:255,
    rhythm:0,pedals:255,bulk:false,
    mix:{shift:0,fine:0,scale:Array(12).fill(0),level:100,pan:64,bend:2,low:0,high:127,
      depth:64,offset:64,chorus:0,reverb:40},...overrides};
  return gsProfile({kits:kit?[kit]:[],parts:[p],unit:16,slot:32,completePlayback:true,
    port:1,common:null},p,1,setup);
}

test("SC-55 mono retriggers keep slot ownership and reject late releases, including sustain",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  const part=canvasPart({poly:false});
  synth.setProfiles([part]);
  await synth.preloadForSong([0,1]);
  synth.noteOn(18,60,90,1.01,7);
  synth.noteOn(2,61,90,1.02,7);
  synth.noteOn(18,60,90,1.03,7);
  synth.noteOff(18,60,1.04,7);
  assert.ok(sources[0].stopTime<1.05);
  assert.ok(sources[1].stopTime>2 && sources[2].stopTime>2);
  synth.controlChange(18,64,127,1.05);
  synth.noteOff(18,60,1.06,7);
  assert.equal([...synth.voices[18]][1].state,"sustained");
  synth.noteOn(18,68,110,1.07,8);
  assert.ok(sources[2].stopTime<1.09);
  synth.programChange(18,0,1.09);
  assert.equal(synth.setProfiles([part]).size,0);
  assert.equal(synth.channelAt(18,1.1).program,0);
  assert.ok(sources[3].stopTime>2);
  synth.setProfiles([]);
  assert.equal(sources[3].stopTime,1);
  assert.ok(sources[1].stopTime>2);
});

test("SC-55 pitch offsets, velocity, masks and pedal edges use the effective lane",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([0,1]);
  const part=canvasPart({receive:4|16,pedals:2|1});
  const mix=part.gs.mix;
  mix.scale[0]=-11;
  mix.fine=5;
  mix.depth=32;
  mix.offset=62;
  synth.setProfiles([part]);
  const attack=synth.startVoice.bind(synth);
  const levels=[];
  synth.startVoice=(a,...args)=>{levels.push(a.velocity);return attack(a,...args)};
  const ch=18;
  synth.controlChange(ch,7,55,1.01);
  synth.controlChange(ch,10,55,1.01);
  synth.controlChange(ch,64,127,1.01);
  synth.pitchWheel(ch,8191,1.01);
  synth.channelPressure(ch,127,1.01);
  synth.programChange(ch,0,1.01);
  synth.noteOn(ch,60,100,1.02);
  synth.polyPressure(ch,60,90,1.03);
  const hz=440*2**((-9-.11)/12);
  assert.ok(Math.abs(sources[0].detune.events.at(-1)[1] - (-11+1200*Math.log2((hz+.5)/hz)))<1e-7);
  assert.equal([...synth.voices[ch]][0].pressure,undefined);
  const s=synth.channelAt(ch,1.04);
  assert.deepEqual([s.volume,s.pan,s.sustain,s.bend,s.pressure,s.program],[100,64,false,0,0,1]);
  synth.controlChange(ch,66,127,1.04);
  synth.controlChange(ch,67,127,1.04);
  synth.noteOn(ch,64,100,1.05);
  synth.noteOff(ch,60,1.06);
  synth.noteOff(ch,64,1.06);
  assert.deepEqual(levels,[46,32]);
  assert.ok(sources[0].stopTime>2 && sources[1].stopTime<1.15);
  synth.controlChange(ch,66,0,1.2);
  assert.ok(sources[0].stopTime<1.3);
});

test("SC-55 rhythm parts outside ch 10 respect pitch, choke, release and SFX program changes",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([],[46,42]);
  const kit={number:2,name:"POWER",keys:[
    {note:46,pitch:62,level:100,group:1,gate:false,receive:true},
    {note:42,pitch:60,level:80,group:1,gate:true,receive:true},
    {note:36,receive:false}
  ]};
  synth.setProfiles([canvasPart({rhythm:2,program:16},kit)]);
  assert.ok(synth.isDrumLane(18));
  assert.ok(!synth.isDrumLane(2));
  synth.noteOn(18,36,100);
  synth.noteOn(18,46,100,1.01);
  synth.noteOff(18,46,1.02);
  assert.equal(sources.length,1);
  assert.equal(sources[0].detune.events.at(-1)[1],200);
  assert.ok(sources[0].stopTime>1.3);
  synth.noteOn(18,42,100,1.03);
  synth.noteOff(18,42,1.04);
  assert.ok(sources[0].stopTime<1.1 && sources[1].stopTime<1.12);
  synth.programChange(18,56,1.05);
  synth.noteOn(18,55,100,1.06);
  assert.equal([...synth.voices[18]].at(-1).sounding,35);
  synth.noteOn(18,29,100,1.07);
  assert.equal(sources.length,3);
});

test("SC-55 program chase and live write agree across units, slots, bank changes and equal ticks",async t=>{
  const {synth}=fixture(t);
  await synth.init();
  const m={fileTick:5,port:1,slot:32,number:1,unit:16,address:64*16384+17*128+1,before:1};
  const setup={toneLoads:[m],programs:[
    {fileTick:5,port:1,change:{kind:"program",channel:2,program:0}},
    {fileTick:5,port:1,change:{kind:"bank",channel:2,bank:127}},
    {fileTick:6,port:2,change:{kind:"program",channel:2,program:0}},
    {fileTick:7,port:1,change:{kind:"program",channel:2,program:64}},
  ]};
  synth.setProfiles([canvasPart({},undefined,setup)]);
  const state=()=>{const s=synth.channelAt(18,1);return [s.program,s.pendingBank,s.gsTone]};
  synth.chaseSoundCanvas(setup,7);
  assert.deepEqual(state(),[1,127,1]);
  synth.chaseSoundCanvas(setup,8);
  assert.deepEqual(state(),[64,127,32]);
  const dt1=[240,65,16,66,18,64,17,0,0,1,46,247];
  synth.soundCanvasPacket(dt1,1,39);
  synth.soundCanvasPacket(dt1,0,32);
  synth.soundCanvasPacket(dt1.with(2,3),1,32);
  synth.soundCanvasPacket(dt1.with(10,45),1,32);
  assert.deepEqual(state(),[64,127,32]);
  synth.soundCanvasPacket(dt1,1,32);
  assert.deepEqual(state(),[1,0,1]);
  synth.controlChange(18,0,127);
  assert.deepEqual(state(),[1,127,1]);
  synth.programChange(18,64);
  assert.deepEqual(state(),[64,127,32]);
  synth.chaseSoundCanvas(setup,0);
  assert.deepEqual(state(),[1,0,1]);
});

test("a held M1 pad and a new strike share the wheel range without losing kit tuning",async t=>{
  const {synth,sources}=fixture(t);
  await synth.init();
  await synth.preloadForSong([],[36]);
  synth.setProfiles([{port:0,channel:5,m1:{
    initial:1,voices:{1:{drum:true,gm:0,shift:0}},cents:5,minVelocity:1,maxVelocity:127
  },triggers:[{note:47,gm:36,pitch:-.5}]}]);
  synth.noteOn(5,47,105,1.01);
  synth.pitchWheel(5,4096,1.02);
  synth.noteOn(5,47,105,1.03);
  assert.deepEqual(sources.map(x=>x.detune.events.at(-1)[1]),[55,55]);
  assert.ok([...synth.voices[5]].every(x=>x.sounding===36&&x.note===47));
});

test("delayed K1 attacks belong to one key across release, damper, retrigger and mute",async t=>{
  const {synth,sources}=fixture(t);
  await synth.preloadForSong([],[42]);
  await synth.init();
  const hat={drumKey:42,low:0,high:127,minVelocity:1,maxVelocity:127,level:99,gm:0,pan:64,cents:0,
    delayMs:226,gate:true,bendUp:3,bendDown:-3,assignment:"poly1"};
  synth.setProfiles([{channel:2,port:0,layers:[hat]}]);
  synth.noteOn(2,60,90,1.01,3);
  synth.pitchWheel(2,4096,1.1);
  assert.equal(sources[0].startTime,1.01+.226);
  assert.deepEqual(sources[0].detune.events.at(-1),["set",150,sources[0].startTime]);
  synth.noteOff(2,60,1.22,3);
  assert.equal(sources[0].stopTime,1.22);
  synth.noteOn(2,60,94,1.3,3);
  synth.controlChange(2,64,127,1.31);
  synth.noteOff(2,60,1.32,3);
  assert.ok(sources[1].stopTime>1.7);
  synth.controlChange(2,64,0,1.61);
  assert.equal(sources[1].stopTime,1.61+.065);
  synth.noteOn(2,60,100,1.7,5);
  synth.noteOn(2,60,100,1.74,6);
  assert.equal(sources[2].stopTime,1.74);
  synth.noteOff(2,60,1.8,5);
  assert.ok(sources[3].stopTime>1.97);
  synth.silenceTrack(6);
  assert.equal(sources[3].stopTime,1);
});

test("K1 Solo resumes the previous key with its own release, Poly 2 overlaps keys and no stale solo survives panic",async t=>{
  const {synth,sources}=fixture(t);
  await synth.preloadForSong([0]);
  await synth.init();
  const layer={gm:0,low:0,high:127,minVelocity:1,maxVelocity:127,level:127,pan:64,shift:0,cents:0};
  const solo={...layer,assignment:"solo"};
  synth.setProfiles([{channel:0,port:0,layers:[solo]},{channel:1,port:0,layers:[{...layer,assignment:"poly2",poly:2}]}]);
  synth.noteOn(0,60,90,1,3);
  synth.noteOn(0,64,90,1.03,4);
  synth.noteOff(0,64,1.07,4);
  assert.deepEqual([...synth.voices[0]].map(v=>[v.note,v.slot,v.state]),[
    [60,3,"released"],[64,4,"released"],[60,3,"held"]
  ]);
  synth.noteOff(0,60,1.1,3);
  assert.equal(sources[2].stopTime,1.1+.065);
  synth.noteOn(1,60,88,1.12,5);
  synth.noteOn(1,60,85,1.16,5);
  assert.ok(sources[3].stopTime>2);
  synth.noteOff(1,60,1.21,5);
  assert.equal(sources[3].stopTime,1.21+.065);
  assert.ok(sources[4].stopTime>2);
  synth.noteOn(0,60,90,1.24,3);
  synth.noteOn(0,64,90,1.28,4);
  synth.silenceTrack(3);
  synth.noteOff(0,64,1.33,4);
  assert.equal(sources.length,7);
  synth.noteOn(0,61,80,1.4,3);
  synth.panic();
  assert.equal(synth.soloKeys.size,0);
})

test("restored and live notes see queued bends and cannot miss their damper release", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([0]);
  synth.controlChange(0, 64, 127, 1.025);
  synth.pitchWheel(0, 4096, 1.12);
  synth.pitchWheel(0, -4096, 1.16);
  synth.controlChange(0, 64, 0, 1.21);
  synth.noteOn(0, 64, 92, 1.05, 6);
  synth.noteOff(0, 64, 1.09, 6);
  assert.equal(sources[0].stopTime, 1.21 + 0.065);
  assert.deepEqual(sources[0].detune.events, [["set",100,1.12], ["set",-100,1.16]]);
  synth.noteOn(0, 61, 92, 1.125);
  synth.noteOff(0, 61, 1.195);
  assert.equal(sources[1].stopTime, 1.21 + 0.065);
  assert.deepEqual(sources[1].detune.events, [["set",100,1.125], ["set",-100,1.16]]);
});

test("a queued sostenuto edge catches exactly those keys down before it, including a later damper handover", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([0]);
  synth.controlChange(0,66,127,1.08);
  synth.controlChange(0,64,127,1.17);
  synth.controlChange(0,66,0,1.2);
  synth.controlChange(0,64,0,1.28);
  synth.noteOn(0,60,100,1.02,2);
  synth.noteOn(0,62,100,1.09,2);
  synth.noteOff(0,60,1.12,2);
  synth.noteOff(0,62,1.13,2);
  assert.equal(sources[0].stopTime,1.28+0.065);
  assert.equal(sources[1].stopTime,1.13+0.065);
});

test("a queued GM attack, an HR-16 hit and a layered strike share a key through two live bank switches", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([0,1], [36,38,46]);
  const part={name:"Kit",port:1,channel:8,hr16Kit:0,triggers:[
    {note:60,gm:36,level:88,pan:22},{note:40,gm:38,level:0}
  ]};
  synth.noteOn(24,60,86,1.05,2);
  synth.setProfiles([part],true);
  assert.equal(synth.isDrumLane(24),true);
  assert.equal(synth.isDrumLane(8),false);
  synth.noteOn(24,60,90,1.12,2);
  synth.noteOn(24,46,80,1.14,2); // no assigned pad keeps its key
  synth.noteOn(24,40,80,1.15,2);
  synth.noteOff(24,40,1.16,2);
  assert.deepEqual([...synth.voices[24]].map(v=>v.sounding),[60,36,46]);
  const tail = sources[1].stopTime;
  const hatTail = sources[2].stopTime;
  assert.ok(hatTail>2);
  synth.noteOff(24,60,1.17,2);
  assert.equal(sources[0].stopTime,1.17+0.065);
  assert.equal(sources[1].stopTime,tail);
  const layer={gm:1,low:0,high:127,minVelocity:1,maxVelocity:127,level:100,pan:64,cents:0,shift:0};
  synth.setProfiles([{port:1,channel:8,layers:[layer,{...layer,shift:12}]}],true);
  synth.noteOn(24,60,80,1.19,2);
  synth.noteOff(24,60,1.25,2);
  assert.equal(sources[1].stopTime,tail);
  assert.ok(sources[3].stopTime>2);
  synth.setProfiles([],true);
  synth.noteOff(24,60,1.27,2);
  assert.equal(sources[3].stopTime,1.27+0.065);
  assert.equal(sources[4].stopTime,1.27+0.065);
  synth.noteOff(24,46,1.28,2);
  assert.equal(sources[2].stopTime,hatTail);
  assert.equal(synth.strikes[24].size,0);
});

test("HR-16 voice ownership follows the pads across swapped samples and stays on its port", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([], [36,38,42,46]);
  const part = { channel: 9, port: 0, hr16Kit: 0, triggers: [
    { note: 60, gm: 46, hrPad: 0, hrTune: -16 },
    { note: 61, gm: 42, hrPad: 1, hrTune: 15 },
    { note: 62, gm: 36, hrPad: 2, hrTune: 0 },
    { note: 63, gm: 36, hrPad: 3, hrTune: -1 },
    { note: 64, gm: 38, hrPad: 4, hrTune: 1 },
    { note: 65, gm: 36, hrPad: 5, hrTune: 0 },
    { note: 66, gm: 36, hrPad: 13, hrTune: 0 },
  ] };
  synth.setProfiles([part, { ...part, port: 1 }]);
  synth.noteOn(9,60,127,1.01);
  synth.noteOn(9,61,127,1.02);
  synth.noteOn(9,42,127,1.03); // unknown key uses the ordinary GM fallback
  assert.deepEqual(sources[0].detune.events,[["set",-929,1.01]]);
  assert.deepEqual(sources[1].detune.events,[["set",871,1.02]]);
  assert.ok(sources[0].stopTime > 2);
  synth.noteOn(9,60,127,1.04);
  assert.equal(sources[0].stopTime,1.04 + 0.012);
  synth.noteOff(9,60,1.05);
  assert.ok(sources[3].stopTime > 2);
  synth.noteOn(9,65,127,1.06);
  synth.noteOn(25,62,127,1.07);
  synth.noteOn(9,62,127,1.08);
  synth.noteOn(9,64,127,1.14);
  synth.noteOn(9,63,127,1.10); // inserted into the lookahead window
  assert.ok(sources[4].stopTime > 2 && sources[5].stopTime > 2);
  assert.equal(sources[6].stopTime,1.10 + 0.012);
  assert.equal(sources[8].stopTime,1.14 + 0.012);
  assert.ok(sources[7].stopTime > 2);
  assert.deepEqual(sources[8].detune.events,[["set",-58,1.10]]);
  synth.noteOn(9,66,127,1.2);
  synth.noteOn(9,66,127,1.3);
  assert.ok(sources[9].stopTime > 2);
  sources[10].onended(); // a short second sample still counts for alternation
  synth.noteOn(9,66,127,1.4);
  assert.equal(sources[9].stopTime,1.4 + 0.012);
  assert.ok(sources[11].stopTime > 2);
  synth.noteOn(9,66,127,1.6);
  synth.noteOn(9,66,127,1.7);
  synth.noteOn(9,66,127,1.5);
  assert.equal(sources[11].stopTime,1.6 + 0.012);
  assert.equal(sources[14].stopTime,1.7 + 0.012);
  assert.ok(sources[12].stopTime > 2 && sources[13].stopTime > 2);
  assert.ok(sources[4].stopTime > 2);
});

test("HR-16 previews share physical hat pads across pattern banks, including at a common tick", async t => {
  const { synth, sources } = fixture(t);
  await synth.init();
  await synth.preloadForSong([], [36,38]);
  synth.setDrumChannels(new Set([0,1,2]));
  const p = { port:0, channel:0, hrPreview:true, triggers:[{note:4,hrPad:4,gm:36}] };
  synth.setProfiles([p,{...p,channel:1,triggers:[{note:2,hrPad:2,gm:38}]},
    {...p,channel:2,hrPreview:false}]);
  synth.noteOn(0,4,127,1.04);
  synth.noteOn(2,4,127,1.04);
  synth.noteOn(1,2,127,1.04);
  assert.equal(sources[0].stopTime,1.04);
  assert.ok(sources[1].stopTime > 2 && sources[2].stopTime > 2);
  synth.panic();
  assert.equal(synth.hrPools.size,0);
});
