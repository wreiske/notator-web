const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");

const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({ module: readFileSync(join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm")) });
const { openSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const { suggestChannelMap } = require("../lib/midi/auto-map.ts");
const { autoMap, songMap } = require("../lib/midi/channel-map.ts");

function setup(t) {
  const engine = new PlaybackEngine();
  const synth = engine.getSynth();
  t.after(() => engine.destroy());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => 12000);
  t.mock.method(synth, "init", () => {});
  t.mock.method(synth, "getAudioContext", () => ({ currentTime: 5 }));
  t.mock.method(synth, "programChange");
  t.mock.method(synth, "setChannelMix");
  t.mock.method(synth, "noteOn");
  t.mock.method(synth, "preloadForSong");
  return { engine, synth };
}

function connectPort(engine) {
  const messages = [];
  const output = { id: "A", send(bytes) { messages.push([...bytes]); } };
  engine.setPortOutputResolver(port => port === 0 ? output : null);
  return messages;
}

function has(messages, ...bytes) {
  return messages.some(data => bytes.every((value, i) => data[i] === value));
}

async function deadnite(t) {
  const bytes = readFileSync(join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"));
  const doc = await openSonDocument(bytes);
  const song = doc.songData();
  const { engine, synth } = setup(t);
  t.after(() => doc.close());
  engine.loadSong(song, doc);
  engine.setLocateChaseProvider((tick, arrange, pattern) => doc.locateChase(tick, arrange, pattern));
  const map = autoMap(songMap(song.channelConfig), suggestChannelMap(song), song.channelConfig);
  // Model the user also adjusting the HR-16 source's mix before Apply.
  const config = structuredClone(map.config);
  config.volumes[8] = 115;
  config.pans[8] = 55;
  engine.applyChannelConfig(config, map.drums, map.overrides);
  return { engine, synth, song, doc, bytes };
}

test("DEADNITE keeps separate synth channels, mixes and drum samples after seeking", async t => {
  const { engine, synth, song, doc, bytes } = await deadnite(t);
  const drums = synth.preloadForSong.mock.calls.flatMap(call => call.arguments[1] ?? []);
  for (const key of [36, 38, 42, 49]) assert.ok(drums.includes(key), `missing drum ${key}`);
  assert.deepEqual(synth.getDrumChannels(), new Set([8, 9, 25, 41, 57, 73, 89]));
  const mixes = synth.setChannelMix.mock.calls.map(call => call.arguments);
  assert.ok(has(mixes, 8, 115, 55));
  assert.ok(!has(mixes, 9, 115, 55));

  await engine.start();
  const intro = song.arrangement[1].tickPosition;
  engine.seekSongTick(intro);
  engine.seekSongTick(intro + 2688);
  engine.seekSongTick(song.arrangement[2].tickPosition + 192);
  const notes = synth.noteOn.mock.calls.map(call => call.arguments);
  assert.ok(has(notes, 8, 36, 121), "kick");
  assert.ok(has(notes, 8, 38, 121), "snare");
  assert.ok(!has(notes, 9, 36), "synth must keep the source channel");
  assert.ok(has(notes, 0, 41, 121), "bass");
  assert.ok(has(notes, 1, 84, 92), "brass");
  assert.ok(has(notes, 5, 84, 92), "organ");
  const programs = synth.programChange.mock.calls.map(call => call.arguments);
  assert.ok(has(programs, 0, 33) && has(programs, 1, 61) && has(programs, 5, 16));
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes, "playback mapping must not edit the .SON");
});

test("DEADNITE sends mapped programs at Start and routes drum attacks and releases to GM", async t => {
  const { engine, song } = await deadnite(t);
  const messages = connectPort(engine); // selected after applying the mapping
  await engine.start();
  assert.ok(has(messages, 0xc0, 33) && has(messages, 0xc1, 61) && has(messages, 0xc5, 16));
  assert.ok(has(messages, 0xb9, 7, 115) && has(messages, 0xb9, 10, 55), "source mix goes to GM drums");
  assert.ok(!has(messages, 0xc8, 8) && !has(messages, 0xc9, 8), "suppress the HR-16 setup patch");
  assert.ok(has(messages, 0xca, 2) && has(messages, 0xcf, 108), "retain unrelated setup changes");

  const intro = song.arrangement[1].tickPosition;
  engine.seekSongTick(intro);
  engine.seekSongTick(intro + 5562);
  assert.ok(has(messages, 0x99, 36, 121));
  assert.ok(has(messages, 0x99, 38, 127));
  assert.ok(has(messages, 0x99, 38, 0), "first snare uses a velocity-zero Note On release");
  assert.ok(has(messages, 0xd9, 7), "drum pressure follows the mapped notes");
  assert.ok(!has(messages, 0x98) && !has(messages, 0x88));
  assert.ok(has(messages, 0x90, 41, 121), "melodic notes keep their own channel");
});

// DEADNITE disables TRUE Program. Exercise locate chase and later program
// events on a mixed-channel track with both overridden and untouched sources.
function mixedSong(engine) {
  const channelConfig = {
    channels: Array.from({ length: 16 }, (_, i) => i),
    programs: Array(16).fill(0), volumes: Array(16).fill(100), pans: Array(16).fill(64),
  };
  const track = {
    slot: 32, chain: -1, pattern: 1, indexInPattern: 0, channel: 0,
    eventChannels: [0, 8, 8, 0, 2, 8],
    events: [
      { type: "program_change", tick: 0, program: 12 },
      { type: "note_on", tick: 12, note: 36, velocity: 96 },
      { type: "note_off", tick: 24, note: 36 },
      { type: "program_change", tick: 120, program: 18 },
      { type: "program_change", tick: 120, program: 43 },
      { type: "program_change", tick: 120, program: 17 },
    ],
  };
  engine.loadSong({
    tempo: 120, ticksPerBeat: 192, ticksPerMeasure: 768, activePatternIndex: 1,
    channelConfig, tracks: [track], arrangement: [],
    patterns: [{ index: 1, tracks: [track], totalTicks: 192 }],
  }, { patternTracks: () => [track], patternTempoMap: () => [] });
  engine.setLocateChaseProvider(tick => ({
    messages: tick ? [[0xc0, 93], [0xc2, 42], [0xc8, 19], [0xb8, 1, 32]]
      .map(bytes => ({ port: 0, bytes })) : [],
  }));
  return channelConfig;
}

function applyMixedMap(engine) {
  const config = structuredClone(mixedSong(engine));
  config.channels[8] = 9;
  config.programs[0] = 33;
  engine.applyChannelConfig(config, new Set([8, 9]), new Set([0, 8]));
}

test("applying and restoring programs does not reprogram unrelated hardware ports", async t => {
  const { engine, song } = await deadnite(t);
  const messages = [[], []];
  const devices = messages.map((bus, i) => ({ id: String(i), send(bytes) { bus.push([...bytes]); } }));
  engine.setPortOutputResolver(port => devices[port] ?? null);
  await engine.start();
  assert.ok(has(messages[0], 0xc0, 33));
  assert.ok(!has(messages[1], 0xc0, 33));
  engine.applyChannelConfig(song.channelConfig, new Set([9]));
  assert.ok(has(messages[0], 0xc0, 0));
  assert.ok(!has(messages[1], 0xc0, 0));
});

test("synth overrides survive scheduled and chased program changes until a new song", async t => {
  const { engine, synth } = setup(t);
  applyMixedMap(engine);
  await engine.start();
  engine.seekSongTick(96);
  const programs = synth.programChange.mock.calls.map(call => call.arguments);
  assert.ok(has(programs, 0, 33));
  for (const patch of [12, 18, 93]) assert.ok(!has(programs, 0, patch));
  assert.ok(has(programs, 2, 42) && has(programs, 2, 43));

  synth.programChange.mock.resetCalls();
  mixedSong(engine);
  await engine.start();
  assert.deepEqual(synth.getDrumChannels(), new Set([9]));
  assert.ok(has(synth.programChange.mock.calls.map(call => call.arguments), 0, 12));
});

test("MIDI overrides filter only selected programs and reset routing on song replacement", async t => {
  const { engine } = setup(t);
  applyMixedMap(engine);
  const messages = connectPort(engine);
  await engine.start();
  engine.seekSongTick(96);
  assert.ok(has(messages, 0xc0, 33));
  for (const patch of [12, 18, 93]) assert.ok(!has(messages, 0xc0, patch));
  assert.ok(has(messages, 0xc2, 42) && has(messages, 0xc2, 43));
  for (const patch of [19, 17]) assert.ok(!has(messages, 0xc9, patch) && !has(messages, 0xc8, patch));
  assert.ok(has(messages, 0xb9, 1, 32), "chased controls use the MIDI destination");
  assert.ok(has(messages, 0x99, 36) && has(messages, 0x89, 36));

  mixedSong(engine);
  messages.length = 0;
  await engine.start();
  assert.ok(has(messages, 0xc0, 12));
  assert.ok(has(messages, 0x98, 36) && has(messages, 0x88, 36));
  assert.ok(!has(messages, 0x99, 36));
});

test("shared files cannot transmit setup SysEx to an attached device through playback or chase",async t=>{
  const {engine}=setup(t);
  mixedSong(engine);
  const messages=connectPort(engine);
  const bytes=[0xf0,0x7d,0x01,0xf7];
  engine.setLocateChaseProvider(()=>({messages:[{port:0,bytes}]}));
  engine.setAllowSongSysEx(false);
  engine.dispatchEvent(0,{type:"sysex",data:bytes});
  engine.applyLocateChase(96);
  assert.ok(!has(messages,0xf0));
  engine.setAllowSongSysEx(true);
  engine.dispatchEvent(0,{type:"sysex",data:bytes});
  assert.ok(has(messages,...bytes));
});

test("a profile and universal volume affect only the intended synth port, never the external keys",async t=>{
  const {engine,synth}=setup(t);
  mixedSong(engine);
  const profile={name:"Test",port:1,channel:8,triggers:[{note:77,gm:36}],
    mix:{low:0,high:127,shift:0,level:61,pan:98,bend:12}};
  const original=engine.song.channelConfig;
  const map=structuredClone(original);
  map.pans[8]=21;
  engine.applyChannelConfig(map,new Set([8]),new Set([8]),[profile]);
  assert.equal(synth.channelAt(24,0).volume,61);
  assert.equal(synth.channelAt(24,0).pan,21,"manual pan wins");
  assert.equal(synth.channelAt(8,0).volume,original.volumes[8]);
  assert.equal(synth.drumSample(24,77),36);
  const volumes=t.mock.method(synth,"setPortVolume");
  engine.setAllowSongSysEx(false);
  const fade={type:"sysex",data:[240,127,127,4,1,127,63,247]};
  engine.dispatchEvent(0,fade,5.03,1);
  assert.deepEqual(volumes.mock.calls[0].arguments,[1,8191/16383,5.03]);
  const physical=[];
  engine.setPortOutputResolver(port=>port===1?{id:"B",send:b=>physical.push(b)}:null);
  engine.dispatchEvent(8,fade,5.04,1);
  engine.dispatchEvent(8,{type:"note_on",note:77,velocity:94},5.05,1);
  assert.equal(volumes.mock.calls.length,1);
  assert.equal(physical.some(b=>b[0]===240),false);
  assert.ok(has(physical,152,77,94));
  engine.applyChannelConfig(original,new Set([9]));
  assert.equal(synth.channelAt(24,0).volume,original.volumes[8]);
  assert.equal(synth.drumSample(24,77),77);
});

test("switching a listening bank keeps DEADNITE running and sends nothing to the actual MIDI port", async t => {
  const {engine,synth,song}=await deadnite(t);
  const sent=connectPort(engine);
  await engine.start();
  engine.seekSongTick(song.arrangement[1].tickPosition);
  assert.ok(sent.length>0);
  const scheduler = engine.schedulerTimer;
  const spans = engine.spans;
  const active = engine.scheduledTracks;
  const notes = synth.noteOn.mock.calls.length;
  const before=sent.length;
  const panic=t.mock.method(synth,"panic");
  const bank={channel:8,port:0,hr16Kit:8,name:"Pattern 08",triggers:[{note:36,gm:35}]};
  for (const parts of [[bank],[{...bank,hr16Kit:12}],[]]) {
    engine.applyChannelConfig(structuredClone(engine.channelConfig),synth.getDrumChannels(),
      new Set(engine.programOverrides),parts);
    assert.equal(engine.schedulerTimer,scheduler);
    assert.equal(engine.spans,spans);
    assert.equal(engine.scheduledTracks,active);
    assert.equal(synth.noteOn.mock.calls.length,notes);
    assert.equal(panic.mock.calls.length,0);
    assert.equal(sent.length,before);
  }
  const changed=structuredClone(engine.channelConfig);
  changed.volumes[8]--;
  engine.applyChannelConfig(changed,synth.getDrumChannels(),engine.programOverrides);
  assert.ok(sent.length>before);
});

const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");
const { bankHint } = require("../lib/midi/device-setup.ts");

async function sixParts() {
  const d = await newSonDocument();
  for (const [port, name] of [
    "kick",
    "bass",
    "brass",
    "piano",
    "HR-16",
    "organ",
  ].entries()) {
    d.setTrackNotes(1, port, [
      { key: 36 + port, start: 12, end: 32, velocity: 94 },
    ]);
    if (port === 3 || port === 4)
      d.insertEvent(1, port, 12, 0, port === 4 ? 8 : 0, 0, 1);
    d.setTrackParams(1, port, {
      ...d.songData().patterns[1].tracks[port].params,
      channel: 1,
      port,
    });
    d.renameTrack(1, port, name);
  }
  return d;
}

test("Auto Map keeps six song parts on channel one independent through start, live MIDI, chase and release", async (t) => {
  const d = await sixParts();
  t.after(() => d.close());
  const bytes = d.toBytes();
  const song = d.playerSong();
  const { map, setup: devices } = suggestOpeningMap(song);
  const config = structuredClone(map.config);
  assert.deepEqual([...map.overrides], [0, 16, 32, 64, 80]);
  assert.deepEqual(bankHint(devices, "Alesis HR-16"), {
    port: 4,
    channel: 0,
    program: 8,
  });
  assert.deepEqual(devices.channels[48].programs, [0]);
  assert.deepEqual(devices.channels[0].programs, []);
  assert.equal(config.programs[16], 33);
  assert.equal(config.programs[32], 61);
  assert.equal(config.programs[80], 16);
  assert.deepEqual(
    [...map.drums].filter((ch) => ch % 16 === 0),
    [0, 64],
  );
  config.volumes[16] = 47;
  config.pans[32] = 19;
  const { engine, synth } = setup(t);
  engine.loadSong(song, d);
  engine.applyChannelConfig(config, map.drums, map.overrides, map.profiles);
  assert.equal(synth.isDrumLane(0), true);
  assert.equal(synth.isDrumLane(16), false);
  assert.equal(synth.isDrumLane(64), true);
  assert.equal(synth.isDrumLane(80), false);
  assert.equal(synth.channelAt(16, 0).volume, 47);
  assert.equal(synth.channelAt(0, 0).volume, 100);
  const mix = synth.setChannelMix.mock.calls.map((call) => call.arguments);
  assert.ok(has(mix, 32, 100, 19) && !has(mix, 0, 100, 19));
  const programs = synth.programChange.mock.calls.map((call) => call.arguments);
  assert.ok(
    has(programs, 16, 33) && has(programs, 32, 61) && has(programs, 80, 16),
  );
  assert.deepEqual(engine.routeMidiBytes([0x90, 36, 80], 0), [0x99, 36, 80]);
  assert.deepEqual(engine.routeMidiBytes([0x90, 36, 80], 1), [0x90, 36, 80]);
  assert.deepEqual(
    engine.routeMidiBytes([0xf0, 125, 1, 0xf7], 4),
    [0xf0, 125, 1, 0xf7],
  );
  const messages = Array.from({ length: 6 }, () => []);
  engine.setPortOutputResolver((p) => ({
    id: "ABCDEF"[p],
    send: (b) => messages[p].push([...b]),
  }));
  engine.setLocateChaseProvider((tick) => ({
    messages: tick
      ? messages.flatMap((_, port) =>
          [
            [0xc0, 51 + port],
            [0xb0, 0, 31 + port],
            [0xb0, 1, 45 + port],
          ].map((bytes) => ({ port, bytes })),
        )
      : [],
  }));
  await engine.start();
  engine.seekSongTick(80);
  for (const [p, m] of messages.entries()) {
    const ch = p === 0 || p === 4 ? 9 : 0;
    assert.ok(
      has(m, 0x90 | ch, 36 + p, 94) && has(m, 0x90 | ch, 36 + p, 0),
      `notes on port ${p}`,
    );
    assert.ok(has(m, 0xb0 | ch, 1, 45 + p));
    assert.equal(has(m, 0xc0 | ch, 51 + p), p === 3);
    assert.equal(has(m, 0xb0 | ch, 0, 31 + p), p === 3);
    assert.equal(has(m, 0xb0 | ch, 7, 47), p === 1);
    assert.equal(has(m, 0xb0 | ch, 10, 19), p === 2);
    for (const [part, program] of [
      [1, 33],
      [2, 61],
      [5, 16],
    ])
      assert.equal(
        has(m, 0xc0 | ch, program),
        p === part,
        `patch ${program} on ${p}`,
      );
    assert.ok(engine.liveMessage([0xc0, 75], p));
    assert.equal(has(m, 0xc0 | ch, 75), p === 3);
  }
  engine.stop();
  messages.forEach((m) => (m.length = 0));
  const reset = songMap(song.channelConfig);
  engine.applyChannelConfig(reset.config, reset.drums);
  for (const [p, m] of messages.entries()) {
    assert.equal(has(m, 0xb0, 7, 100), p === 1);
    assert.equal(has(m, 0xb0, 10, 64), p === 2);
    assert.equal(has(m, 0xc0, 8), p === 4);
    if (p === 3) assert.equal(m.length, 0);
  }
  assert.deepEqual(d.toBytes(), bytes);
});
