const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
require("../lib/son-parser-wasm/son_parser.js").initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const {
  newSonDocument,
  openSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const { BulkTransfer, dumpCommands } = require("../lib/midi/bulk-transfer.ts");
const { sendSerialDump } = require("../lib/midi/serial-dump.ts");
const { templateMessage } = require("../lib/midi/performance.ts");
const packet = (n) => ({ kind: "packet", bytes: [0xf0, 0x7d, n, 0xf7] });
const restart = (count) => ({ kind: "waitBytesRestart", count });
function output(t, raw = false) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const sent = [],
    errors = [];
  const transfer = new BulkTransfer({
    raw,
    send: (bytes, time) => sent.push({ bytes, time }),
    error: (msg) => errors.push(msg),
  });
  t.after(() => transfer.cancel());
  return {
    sent,
    errors,
    transfer,
    advance(ticks) {
      now += ticks;
      t.mock.timers.tick(ticks);
    },
  };
}

test("P_USER 120 and 127 count ST bytes together and ignore early replies and clocks", (t) => {
  const { transfer, sent, advance, errors } = output(t);
  transfer.enqueue(
    [packet(1), { kind: "ignoreBytes", count: 5 }, restart(4), packet(2)],
    100,
    32,
  );
  assert.deepEqual(sent, [{ bytes: packet(1).bytes, time: 100 }]);
  assert.equal(transfer.receive([0x90, 33, 99]), false);
  advance(110);
  assert.equal(transfer.receive([0x90, 33, 99], 1), false);
  assert.equal(transfer.receive([0xf8, 0xfe]), false);
  assert.ok(transfer.receive([0x90, 33, 99]));
  assert.equal(sent.length, 1);
  advance(600);
  assert.ok(transfer.receive([0xc0, 5]));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].time, 710);
  assert.equal(transfer.receive([0xc0, 6]), false);
  advance(700);
  assert.deepEqual(errors, []);
});

test("EOX accepts any port, times out without sending the next packet and cancels cleanly", (t) => {
  const { transfer, sent, advance, errors } = output(t);
  const wait = { kind: "waitEox", timeoutUnits: 10 };
  transfer.enqueue([wait, packet(1)], undefined, 32);
  assert.equal(transfer.receive([0x90, 33, 99]), false);
  assert.equal(transfer.receive(packet(2).bytes, 2), true);
  assert.equal(sent.length, 1);
  transfer.enqueue([wait, packet(3)], undefined, 32);
  advance(71);
  assert.equal(errors.length, 1);
  assert.equal(transfer.receive([0xf7]), false);
  transfer.enqueue([packet(3)]);
  assert.equal(sent.length, 1);
  transfer.cancel();
  transfer.enqueue([wait, packet(4)], undefined, 32);
  transfer.cancelMuted((slot) => slot !== 32);
  advance(500);
  assert.equal(errors.length, 1);
  assert.equal(sent.length, 1);
});

test("a delayed 3.21 input stream can release two packets and a partial reply gets a fresh budget", (t) => {
  const { transfer, sent, errors, advance } = output(t);
  transfer.enqueue([packet(1), restart(5), packet(2), restart(2), packet(3)]);
  advance(750);
  assert.ok(transfer.receive([0x90, 37, 71]));
  advance(700);
  assert.ok(transfer.receive([0xc0, 21]));
  assert.deepEqual(sent.map((s) => s.bytes), [packet(1).bytes, packet(2).bytes]);
  advance(1198);
  assert.deepEqual(errors, []);
  assert.equal(transfer.receive([0xf8, 0xfe]), false);
  advance(53);
  assert.equal(errors.length, 1);
  assert.equal(sent.length, 2);
});

test("the upper EOX range shares one timeout and never advances on an incomplete reply", (t) => {
  const { transfer, errors, sent, advance } = output(t);
  for (const timeoutUnits of [128, 255]) {
    const wait = {kind: "waitEox", timeoutUnits};
    transfer.enqueue([wait, packet(1), wait, packet(2)]);
    advance(1712);
    assert.equal(transfer.receive([0xf0, 0x7d, 6]), false);
    assert.equal(transfer.receive([0xf7], 2), true);
    advance(1801);
    assert.equal(transfer.aborted, true);
    transfer.cancel();
  }
  assert.equal(errors.length, 2);
  assert.deepEqual(sent.map((s) => s.bytes), [packet(1).bytes, packet(1).bytes]);
});

test("a restart chain plays at the first packet while editing retains all original positions", async (t) => {
  for (const high of [false,true]) {
    const doc = await newSonDocument();
    t.after(() => doc.close());
    doc.setHiRes1536(high);
    doc.createTrack(1,0);
    const add = n => doc.addSysexPacket(1,0,n,[0x7d,n,1]);
    add(6);
    doc.addSysexHandshake(1,0,13,restart(3));
    add(35);
    doc.addSysexHandshake(1,0,40,restart(0));
    add(45);
    doc.addSysexHandshake(1,0,52,{kind:"waitEox",timeoutUnits:128});
    add(66);
    add(90);
    const bytes = doc.toBytes();
    const track = doc.patternTracks(1)[0];
    assert.deepEqual(track.events.map(e=>e.tick),[6,6,6,6,6,52,66,90]);
    assert.deepEqual(doc.songData().patterns[1].tracks[0].events.map(e=>e.tick),[6,35,45,66,90]);
    assert.deepEqual(doc.extractBulkDump(1,0).map(e=>e.message?.tick??e.tick),[6,13,35,40,45,52,66,90]);
    assert.deepEqual(doc.reassembleSysexStreams(1,0).map(e=>e.tick),[6,35,45,66,90]);
    assert.deepEqual(doc.toBytes(),bytes);
  }
});

async function split(t, count = 2) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.createTrack(1, 0);
  assert.equal(doc.addSysexPacket(1, 0, 20, [0x7d, 2]), 0);
  assert.equal(
    doc.addSysexHandshake(1, 0, 30, { kind: "waitBytesContinue", count }),
    1,
  );
  assert.equal(doc.addSysexPacket(1, 0, 40, [3, 0]), 2);
  assert.equal(doc.addSysexHandshake(1, 0, 50, restart(3)), 3);
  assert.equal(doc.addSysexPacket(1, 0, 60, [0x7d, 4]), 4);
  const steps = doc.extractBulkDump(1, 0);
  assert.deepEqual(
    steps.map((s) => s.message?.tick ?? s.tick),
    [20, 30, 40, 50, 60],
  );
  const streams = doc.reassembleSysexStreams(1, 0);
  assert.deepEqual(streams[0], {
    tick: 20,
    eventIndex: 0,
    lastEventIndex: 2,
    bytes: [0xf0, 0x7d, 2, 3, 0, 0xf7],
    waits: [[3, count]],
  });
  const events = doc.patternTracks(1)[0].events;
  assert.deepEqual(
    events.map((e) => e.type),
    ["sysex", "hardware", "sysex"],
  );
  assert.deepEqual(events[0].waits, streams[0].waits);
  assert.deepEqual(events[0].data, streams[0].bytes);
  return dumpCommands(steps, streams);
}

test("P_USER 126 preserves the packet without extra F0/F7 pairs and Web MIDI preflights the whole batch", async (t) => {
  const { transfer, sent, errors } = output(t);
  transfer.enqueue([packet(0), ...(await split(t))]);
  assert.equal(sent.length, 0);
  assert.match(errors[0], /inside a packet/);
  transfer.cancel();
  transfer.enqueue(await split(t, 0));
  assert.deepEqual(
    sent.map((m) => m.bytes),
    [[0xf0, 0x7d, 2, 3, 0, 0xf7]],
  );
  transfer.receive([0x90, 44, 65]);
  assert.deepEqual(sent[1].bytes, packet(4).bytes);
});

function adapter(onWrite) {
  let input;
  const events = [];
  const port = {
    open: async (options) => events.push(options),
    readable: new ReadableStream({
      start(controller) {
        input = controller;
      },
      cancel() {
        events.push("cancel");
      },
    }),
    writable: new WritableStream({
      write(value) {
        events.push(Array.from(value));
        onWrite(value, (bytes) => input.enqueue(Uint8Array.from(bytes)));
      },
    }),
    close: async () => events.push("closed"),
  };
  return { events, port, requestPort: async () => port };
}

test("a raw adapter pauses mid-packet, resumes after the exact reply and waits again before restarting", async (t) => {
  const access = adapter((bytes, respond) => {
    if (bytes[0] === 0xf0 && bytes[2] === 2) respond([3, 0xf8, 1]);
    if (bytes[0] === 3) respond([5, 6, 7]);
  });
  await sendSerialDump(
    await split(t),
    () => {},
    new AbortController().signal,
    access,
  );
  assert.deepEqual(access.events, [
    { baudRate: 31250 },
    [0xf0, 0x7d, 2],
    [3, 0, 0xf7],
    packet(4).bytes,
    "cancel",
    "closed",
  ]);
  assert.equal(access.port.writable.locked, false);
  assert.equal(access.port.readable.locked, false);
});

test("cancelling during a mid-packet reply ends the interrupted message and releases the adapter", async (t) => {
  const ctrl = new AbortController();
  const access = adapter((bytes) => {
    if (bytes[0] === 0xf0) ctrl.abort();
  });
  await assert.rejects(
    sendSerialDump(await split(t), () => {}, ctrl.signal, access),
    { name: "AbortError" },
  );
  assert.deepEqual(access.events, [
    { baudRate: 31250 },
    [0xf0, 0x7d, 2],
    [0xf7],
    "cancel",
    "closed",
  ]);
});

test("malformed templates cannot inject a second message or reset the device", () => {
  for (const bytes of [
    [0x90, 44, 1, 0xf0, 0x7d, 0xf7],
    [0x90, 128, 1],
    [0x80],
    [0xff],
    [0xf0, 0x7d, 0xff, 0xf7],
    [0xf0, 5],
  ]) {
    assert.equal(templateMessage(bytes, 0), null);
  }
  assert.deepEqual(templateMessage([0xb3, 11, 98], 12), {
    event: { type: "control_change", controller: 11, value: 98, tick: 12 },
    channel: 3,
  });
});

test("the mixer remembers muted levels across a locate without bending internal voices or mapped channels", async (t) => {
  const doc = await newSonDocument();
  const engine = new PlaybackEngine();
  t.after(() => {
    engine.destroy();
    doc.close();
  });
  engine.loadSong(doc.songData(), doc);
  const synth = engine.getSynth();
  t.mock.method(synth, "pitchWheel");
  engine.setLocateChaseProvider(() => ({
    messages: [
      { kind: "rmgSwitch", port: 0, bytes: [0xef, 0x53, 31] },
      { kind: "rmgSwitch", port: 0, bytes: [0xef, 0x23, 0] },
    ],
  }));
  engine.applyLocateChase(192);
  assert.equal(synth.pitchWheel.mock.callCount(), 0);
  const wire = [];
  engine.setMidiOutput(null, (port) => ({
    id: String(port),
    send: (bytes) => wire.push([port, bytes]),
  }));
  engine.channelConfig.channels[15] = 0;
  engine.applyLocateChase(192);
  const send = (event) =>
    engine.dispatchEvent(
      3,
      { type: "hardware", tick: 0, message: { kind: "mixer", event } },
      undefined,
      3,
    );
  const unmute = { kind: "flag", index: 64, flagType: 6, on: false };
  send(unmute);
  send({ ...unmute, on: true });
  send({ kind: "level", index: 64, level: 88 });
  send(unmute);
  assert.deepEqual(wire, [
    [0, [0xef, 0x53, 31]],
    [0, [0xef, 0x23, 0]],
    [0, [0xef, 0x43, 31]],
    [0, [0xef, 0x23, 0]],
    [0, [0xef, 0x13, 44]],
    [0, [0xef, 3, 44]],
  ]);
});

test("device queues cancel on mute, port changes, panic and trust changes", (t) => {
  const { sent } = output(t);
  const engine = new PlaybackEngine();
  t.after(() => engine.destroy());
  const outputDevice = { id: "a", send: (bytes) => sent.push(bytes) };
  engine.setMidiOutput(outputDevice);
  const pair = () => {
    engine.dispatchEvent(
      0,
      {
        type: "hardware",
        tick: 0,
        message: { kind: "handshake", handshake: restart(1) },
      },
      undefined,
      0,
      32,
    );
    engine.dispatchEvent(
      0,
      { type: "sysex", tick: 0, data: packet(8).bytes },
      undefined,
      0,
      32,
    );
  };
  pair();
  engine.setAllowSongSysEx(false);
  pair();
  engine.setAllowSongSysEx(true);
  assert.equal(engine.receiveDeviceReply([0xf7], 0, 12), false);
  pair();
  engine.setMidiOutput({ ...outputDevice, id: "b" });
  assert.equal(engine.receiveDeviceReply([0xf7], 0, 13), false);
  pair();
  engine.cancelDeviceTransfers();
  assert.equal(engine.receiveDeviceReply([0xf7], 0, 14), false);
  pair();
  engine.toggleMute(32);
  assert.equal(engine.receiveDeviceReply([0xf7], 0, 15), false);
  assert.equal(sent.length, 0);
});

// Regenerate with the performance_probe example and midi321.py. The
// corresponding Rust test runs on every checkout without a proprietary app.
if (
  process.env.SON_321_MIDI &&
  require("node:fs").existsSync(join(process.env.SON_321_MIDI, "probe.SON"))
) {
  test("the generated probe matches the Atari's entire hardware MIDI sequence", async (t) => {
    const folder = process.env.SON_321_MIDI;
    const { capture, timing } = require("../tools/oracle/midi-reference.cjs");
    const oracle = capture(folder, "probe");
    const doc = await openSonDocument(readFileSync(join(folder, "probe.SON")));
    const engine = new PlaybackEngine();
    t.after(() => {
      engine.destroy();
      doc.close();
    });
    const synth = engine.getSynth();
    let time = 0;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(performance, "now", () => time);
    t.mock.method(synth, "init", () => {});
    t.mock.method(synth, "preloadForSong", () => {});
    t.mock.method(synth, "getAudioContext", () => ({
      currentTime: 5 + time / 1000,
    }));
    const song = doc.songData();
    const sent = [];
    engine.loadSong(song, doc);
    engine.setMidiOutput({
      id: "atari",
      sysexEnabled: true,
      send(bytes, stamp) {
        if (stamp !== undefined)
          sent.push({
            time: stamp,
            bytes,
            tick: Math.round((stamp * song.tempo * 192) / 60000),
          });
      },
    });
    await engine.start();
    while (engine.getState() === "playing" && time < 10000) {
      time += 21;
      t.mock.timers.tick(21);
    }
    assert.equal(engine.getState(), "stopped");
    assert.deepEqual(
      sent.map((m) => m.bytes),
      oracle.messages.map((m) => m.bytes),
    );
    const diff = timing(sent, oracle);
    t.diagnostic(JSON.stringify(diff));
    assert.ok(diff.max < 15);
    assert.ok(diff.maxVsMidiClock < 6);
  });
}

test("the player reads mixer and track data from the latest document after replacement",()=>{
  const {livePlaybackSource}=require("../lib/son-parser/wasm-adapter.ts");
  const fake=value=>({
    rowTracks:()=>[value],patternTracks:()=>[value],patternTempoMap:()=>[value],
    mixerBytes:(event,muted,level)=>[value,Number(muted),level],
  });
  let doc=fake(1);
  const source=livePlaybackSource(()=>doc);
  assert.deepEqual(source.mixerBytes({},true,66),[1,1,66]);
  doc=fake(2);
  assert.deepEqual(source.mixerBytes({},false,36),[2,0,36]);
  assert.deepEqual(source.rowTracks(0),[2]);
  assert.deepEqual(source.patternTracks(1),[2]);
  assert.deepEqual(source.patternTempoMap(1),[2]);
  doc=null;
  assert.equal(source.mixerBytes({},true,15),null);
  assert.deepEqual(source.rowTracks(0),[]);
});

function longPacket(size, waits) {
  return {
    kind: "packet",
    bytes: [0xf0, 0x7d, ...new Array(size - 3).fill(1), 0xf7],
    waits,
  };
}

test("a raw byte wait includes the transmission time of earlier packets and fragments", (t) => {
  const { transfer, sent, errors, advance } = output(t, true);
  // The first packet occupies 5,232 ms. The next 2,400 bytes before
  // the wait take another 768 ms. Leave 1,250 ms to receive each byte.
  transfer.enqueue([longPacket(16350),longPacket(2404,[[2400,2]]),packet(1)]);
  assert.deepEqual(sent.map(x=>x.bytes.length),[16350,2400]);
  advance(7249);
  assert.deepEqual(errors, []);
  assert.equal(transfer.receive([0xf8,1]), true);
  advance(1249);
  assert.equal(transfer.receive([2]), true);
  assert.deepEqual(sent.map(x=>x.bytes.length),[16350,2400,4,4]);
  assert.equal(transfer.waiting, false);
  assert.deepEqual(errors, []);
});

test("raw EOX waits start their timeout after transmission and reset on cancel", (t) => {
  const { transfer, sent, errors, advance } = output(t, true);
  const wait = { kind:"waitEox",timeoutUnits:10 };
  transfer.enqueue([longPacket(16350),wait,packet(1)]);
  advance(5301);
  assert.equal(transfer.waiting,true);
  advance(2);
  assert.equal(errors.length,1);
  assert.equal(sent.length,1);
  transfer.cancel();
  transfer.enqueue([longPacket(16350),wait]);
  transfer.cancel();
  transfer.enqueue([wait]);
  advance(71);
  assert.equal(errors.length,2);
});
