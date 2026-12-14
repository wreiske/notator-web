const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, on, off, track, near } = require("./playback-fixture.cjs");
const { MidiWire, stStartTiming, AtariServiceCounter, AtariRunningStatus } = require("../lib/playback/midi-wire.ts");
const { stDoubleStep, TempoClock } = require("../lib/playback/tempo-clock.ts");
const { MidiPerformance } = require("../lib/midi/performance.ts");

function device(id) {
  return {
    id,
    name: id,
    sysexEnabled: true,
    packets: [],
    clearCount: 0,
    send(bytes, time) {
      this.packets.push({ bytes, time });
    },
    clear() {
      this.clearCount++;
    },
    notes() {
      return this.packets.filter(
        (p) => p.bytes[0] >> 4 === 9 && p.bytes[2] > 0,
      );
    },
  };
}
function dump(size, tick = 0) {
  return {
    tick,
    type: "sysex",
    data: [240, 125, ...new Array(size - 3).fill(2), 247],
  };
}
const direct = { hold: 0, offset: 0 };
test("reconstruct the 3.21 status byte over 90 recorded counter traces", () => {
  const runs = Object.entries(require("./fixtures/din-counter321.json"));
  assert.equal(runs.length, 90);
  let bytesSaved = 0;
  let packets = 0;
  for (const [name, { seed, missed, positions, lengths }] of runs) {
    const state = new AtariRunningStatus(new AtariServiceCounter(seed, missed));
    const sizes = positions.map(tick => state.size(0x92, 3, undefined, tick));
    assert.equal(sizes.join(""), lengths, name);
    bytesSaved += sizes.filter(n => n === 2).length;
    packets += sizes.length;
  }
  assert.deepEqual({ packets, bytesSaved }, { packets: 5370, bytesSaved: 4395 });
});

test("the 3.21 counter takes 254 completed services and never advances during a nested scan", () => {
  for (let phase = 0; phase < 254; phase++) {
    const c = new AtariServiceCounter(8 + phase * 4, [1, 5, 6, 37, 254, 255, 511]);
    let word = 8 + phase * 4, wraps = 0;
    for (let t = 0; t <= 770; t++) {
      if (t && ![1, 5, 6, 37, 254, 255, 511].includes(t)) word += 4;
      if (word === 1024) {
        word = 8;
        wraps++;
      }
      assert.equal(c.wrapsAt(t), wraps);
    }
  }
  for (const word of [0, 4, 9, 1024, NaN]) assert.throws(() => new AtariServiceCounter(word));
  for (const skipped of [[0], [1, 1], [2, 1], [2.1], [NaN]])
    assert.throws(() => new AtariServiceCounter(8, skipped));
});

test("a recorded service phase affects only the reservation on a paced Atari run", async t => {
  for (const [atari, skips, span] of [
    [true, [], 3],
    [true, [1, 2], 2],
    [false, [], 2],
  ]) await t.test([atari, skips].join("/"), async t => {
    const a = device("A");
    const { engine, pump } = setup(t, [[track([on(0, 60), on(8, 61), on(8, 62)])]], 384);
    engine.setMidiOutput(a);
    engine.setAtariTiming(atari);
    engine.setDinTiming(true, true, new AtariServiceCounter(0x3e0, skips));
    await engine.start();
    pump(0.02);
    assert.deepEqual(a.notes().map(p=>p.bytes.length), [3,3,3]);
    near(a.notes()[2].time - a.notes()[1].time, span * 0.32);
  });
});

test("Studio check counts completed reservations, ignores gates and separates parallel DIN links", async t => {
  const a = device("A"), b = device("B");
  const { engine } = setup(t, [[track([])]], 1920);
  const wire = new MidiWire(0, {
    hold: 40,
    offset: 0,
    runningStatus: true,
    observe: (n, reserved, wait) => engine.timingCheck.din(n, reserved, wait),
  }, () => {});
  wire.output(a, 1).send([144, 61, 100], 0);
  wire.output(a, 2).send([144, 62, 100], 0);
  wire.output(b, 1).send([144, 64, 100], 0);
  wire.output(a).afterSend(0, () => {});
  wire.output(a, 1).send([144, 65, 100], 0);
  wire.mute(slot => slot !== 2);
  wire.flush(0);
  const v = engine.getPlaybackTiming();
  assert.deepEqual([v.dinMessages, v.dinBytes, v.dinSaved], [3, 8, 1]);
  near(v.dinWaitMs, 0.96);
  assert.equal(b.notes()[0].time, a.notes()[0].time);
  engine.resetPlaybackTiming();
  assert.equal(engine.getPlaybackTiming().dinMessages, 0);
  assert.equal(engine.getPlaybackTiming().dinWaitMs, 0);
  const rejected = { ...device("failed"), send: () => false };
  wire.output(rejected).send([128, 60, 0], 0);
  assert(wire.flush(0));
  assert.equal(engine.getPlaybackTiming().dinBytes, 0);
});

test("ST service counts follow tempo changes across pickups and open repeats", () => {
  const tail = {
    start: 200,
    length: 100,
    read: () => [
      { tick: 0, bpm: 144.01 },
      { tick: 50, bpm: 144 },
    ],
  };
  for (const scale of [1, 2]) {
    const clock = new TempoClock(
      [
        { tick: -100, bpm: 130 },
        { tick: -50, bpm: 170 },
        { tick: 50, bpm: 144 },
      ],
      120,
      192,
      tail,
      scale,
    );
    assert.equal(clock.services(-100), -50 * (scale + 1));
    assert.equal(clock.services(0), 0);
    assert.equal(clock.services(50.5), 50 + scale / 2);
    const before = 50 + 150 * scale;
    for (const window of [0, 1, 99, 2, 0, 117]) {
      const at = 200 + window * 100;
      const count = before + window * 50 * (scale + 1);
      assert.equal(clock.services(at), count);
      assert.equal(clock.services(at + 51), count + 50 + scale);
    }
  }
});

test("DIN status history expires after a quiet interval on the ST service clock", () => {
  const a = device("a");
  const wire = new MidiWire(0, { ...direct, runningStatus: true }, () => {});
  // Leave just under, then exactly half a wrap between repeated statuses.
  // A cancelled packet and an intervening empty gate must not refresh it.
  const send = (service, slot = 1) =>
    wire.output(a, slot, undefined, service).send([144, 60, 100], 0);
  send(0);
  send(126);
  send(145, 2);
  wire.output(a).afterSend(0, () => {});
  send(253);
  send(253);
  send(507);
  send(508);
  send(2);
  send(2);
  wire.mute((slot) => slot !== 2);
  wire.flush(0);
  assert.equal(a.packets.length, 8);
  [0, 3, 5, 8, 10, 13, 15, 18].forEach((n, i) =>
    near(a.packets[i].time, n * 0.32),
  );
});

test("the scheduler uses service time for running status only in Atari timing", async (t) => {
  for (const [atari, scale, tempo, bytes] of [
    [false, 2, 120, 2],
    [true, 1, 120, 2],
    [true, 2, 144, 3],
    [true, 2, 144.01, 2],
  ])
    await t.test([atari, scale, tempo].join("/"), async (t) => {
      const a = device("A");
      const { engine, pump } = setup(
        t,
        [[track([on(0, 60), on(80, 61), on(80, 62)])]],
        384,
        { fileTickScale: scale, tempo },
      );
      engine.setMidiOutput(a);
      engine.setAtariTiming(atari);
      engine.setDinTiming(true, true);
      await engine.start();
      for (let step = 1; step <= 14; step++) pump(step * 0.02);
      const notes = a.notes();
      assert.equal(notes.length, 3);
      near(notes[2].time - notes[1].time, bytes * 0.32);
    });
});

test("DIN running status changes cable reservations while keeping complete API messages", () => {
  for (const runningStatus of [false, true]) {
    const a = device("a");
    const wire = new MidiWire(0, { ...direct, runningStatus }, () => {});
    const lane = wire.output(a, 1);
    const second = wire.output(a, 2);
    lane.send([144, 60, 88], 0);
    second.send([144, 64, 99], 0);
    lane.send([144, 60, 0], 0);
    wire.transport("a", 0, 1, (at) => a.send([248], at));
    second.send([144, 65, 87], 0);
    second.send([192, 8], 0);
    assert.equal(wire.flush(0), undefined);
    // The status is still live in the next scheduler batch.
    lane.send([192, 11], 1);
    lane.send([193, 12], 1);
    lane.send([240, 125, 247], 1);
    lane.send([193, 13], 1);
    lane.send([193, 14], 1);
    assert.equal(wire.flush(1), undefined);
    assert.deepEqual(a.packets.map((p) => p.bytes[0]),
      [144,144,144,248,144,192,192,193,240,193,193]);
    const expected = runningStatus
      ? [0,3,5,7,8,11,13,14,16,19,21]
      : [0,3,6,9,10,13,15,17,19,22,24];
    a.packets.forEach((p, i) => near(p.time, expected[i] * 0.32));
  }
});

test("the MIDI click pair frames itself and a removed packet never changes running status", () => {
  const a = device("a");
  const wire = new MidiWire(0, { ...direct, runningStatus: true }, () => {});
  const out = wire.output(a, 1);
  const click = wire.output(a, undefined, "click");
  out.send([144, 55, 75], 0);
  wire.output(a, 2).send([145, 64, 78], 0);
  out.send([144, 57, 99], 0);
  click.send([144, 84, 64], 0);
  click.send([144, 84, 0], 0);
  out.send([144, 56, 34], 0);
  out.send([144, 65, 33], 0);
  wire.mute((slot) => slot !== 2);
  wire.flush(0);
  assert.equal(a.packets.length, 6);
  [0,3,5,8,10,13].forEach((n, i) => near(a.packets[i].time, n * 0.32));
});

test("a held-key flush reserves a full status per note even between compressed releases", () => {
  const a = device("A");
  const wire = new MidiWire(0, { ...direct, runningStatus: true }, () => {});
  const channel = wire.output(a, 1);
  const held = wire.output(a, 1, "release");
  channel.send([144, 64, 90], 0);
  channel.send([144, 60, 90], 0);
  held.send([144, 64, 0], 0);
  held.send([144, 60, 0], 0);
  channel.send([144, 66, 80], 0);
  channel.send([144, 66, 0], 0);
  held.send([145, 72, 0], 0);
  channel.send([145, 77, 80], 0);
  channel.send([145, 77, 0], 0);
  wire.flush(0);
  assert.equal(a.packets.length, 9);
  [0, 3, 5, 8, 11, 13, 15, 18, 21].forEach((n, i) =>
    near(a.packets[i].time, n * 0.32));
});

test("an Arrange reset and clock on a second cable take effect in queue order", () => {
  const a = device("A"), clock = device("B");
  const wire = new MidiWire(0, { ...direct, runningStatus: true }, () => {});
  const track = wire.output(a, 1);
  track.send([144, 62, 80], 0);
  track.send([144, 64, 80], 0);
  track.send([144, 69, 80], 1);
  // Queue the pulse last, between the second and third attacks.
  wire.transport(clock.id, 0.5, 1, t => clock.send([248], t));
  track.send([144, 71, 80], 1);
  wire.resetStatus(1);
  track.send([144, 73, 80], 1);
  track.send([144, 75, 80], 1);
  wire.flush(0);
  assert.equal(a.packets.length, 6);
  [0, 3, 5, 8, 10, 13].forEach((n, i) => near(a.packets[i].time, n * 0.32));
  assert.deepEqual(clock.packets, [{ time: 0.5, bytes: [248] }]);
});

test("the player distinguishes a forced cut from a stored 9n release at the same tick", async t => {
  const a = device("A");
  const { engine } = setup(t, [[track([
    on(0, 60), on(0, 64),
    { ...off(0, 64), viaNoteOn: true, forced: true },
    { ...off(0, 60), viaNoteOn: true },
    on(0, 69),
  ])]]);
  engine.setMidiOutput(a);
  engine.setDinTiming(true, true);
  await engine.start();
  const notes = a.packets.filter(p => p.bytes[0] === 144);
  assert.deepEqual(notes.map(p => p.bytes[1]), [60, 64, 64, 60, 69]);
  [0, 3, 5, 8, 10].forEach((n, i) => near(notes[i].time - notes[0].time, n * 0.32));
});

test("RMG templates and mixer faders always write their complete status", async t => {
  const a = device("A");
  const events = [
    ...[[198, 11], [198, 24], [182, 10, 11], [182, 10, 24]].map(bytes => ({
      type: "hardware", tick: 0, message: { kind: "rmg", bytes },
    })),
    ...[22, 48].map(level => ({
      type: "hardware", tick: 0,
      message: { kind: "mixer", event: { kind: "level", index: 1, level } },
    })),
    on(0, 60),
  ];
  const { engine } = setup(t, [[track(events)]], 192, {}, {
    mixerBytes: event => [224, 0, event.level / 2],
  });
  engine.setMidiOutput(a);
  engine.setDinTiming(true, true);
  await engine.start();
  const data = a.packets.filter(p => p.time !== undefined);
  assert.deepEqual(data.map(p => p.bytes[0]), [198, 198, 182, 182, 224, 224, 144]);
  [0, 2, 4, 7, 10, 13, 16].forEach((n, i) =>
    near(data[i].time - data[0].time, n * 0.32));
});

test("the ST opening scan holds tracks, leaves the MIDI click ahead of F8 and drains a dump independently", () => {
  const a = device("a"),
    b = device("b");
  const timing = stStartTiming(120, 120, 2);
  const wire = new MidiWire(100, timing, () => {});
  const first = 100 + timing.hold;
  const trackA = wire.output(a, 0);
  wire.output(a).send([153, 33, 89], 100);
  wire.transport(a.id, 100, 1, (at) => a.send([248], at));
  trackA.send(dump(2048).data, 100);
  trackA.send([144, 62, 101], 106);
  wire.output(b, 1).send([145, 63, 97], 100);
  assert.equal(wire.flush(100), undefined);
  near(a.packets[0].time, first);
  near(a.packets[1].time, first + 0.96);
  near(a.packets[2].time, first + 2.95);
  near(b.packets[0].time, first + 2.95);
  assert.equal(a.packets.length, 3);
  wire.flush(700);
  near(a.notes()[1].time, first + 2.95 + 2048 * 0.32064);
  assert.equal(a.packets.length, 4);
  // A later packet sent after the queue has drained follows its own time.
  trackA.send([192, 8], 1300);
  wire.flush(1300);
  near(a.packets[4].time, 1300 + timing.offset);
});

test("a late ST dump still waits for transmission, with a reply gate after F7", () => {
  const a = device("a");
  const wire = new MidiWire(0, stStartTiming(150, 120, 2), () => {});
  const out = wire.output(a, 1);
  let gate;
  out.sendDump(dump(1024).data, 0);
  out.afterSend(0, (ts) => {
    gate = ts;
  });
  wire.flush(200);
  assert.equal(a.packets[0].time, 200);
  assert.equal(gate, undefined);
  wire.flush(450);
  near(gate, 200 + 1024 * 0.32064);
});

test("duplicate routes share one cable, clock and packet times keep stable order, different outputs stay independent", () => {
  const a = device("1"),
    b = device("1"),
    c = device("2");
  const notes = [],
    cable = new MidiWire(100, direct, (note) => notes.push(note));
  const first = cable.output(a, 2),
    second = cable.output(b, 3),
    other = cable.output(c, 4);
  first.send([144, 62, 100], 110);
  second.send([194, 8], 100);
  second.send([146, 61, 99], 100);
  cable.transport("1", 100, 1, (t) => a.send([248], t));
  other.send([148, 55, 70], 100);
  assert.equal(cable.flush(100), undefined);
  near(b.packets[0].time, 100);
  near(b.packets[1].time, 100.64);
  near(a.packets[0].time, 101.6);
  near(a.packets[1].time, 110);
  near(c.packets[0].time, 100);
  assert.equal(notes.length, 3);
  assert.equal(notes[0].slot, 3);
  assert.equal(cable.busy(110), true);
  assert.equal(cable.busy(111), false);
  cable.cancel();
  assert.equal(first.send([142, 61, 0], 211), false);
});

test("a DIN reply gate follows the actual end of queued data, including traffic from another slot", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const errors = [],
    sender = new MidiPerformance((msg) => errors.push(msg));
  const raw = device("a"),
    wire = new MidiWire(0, direct, () => {});
  const out = wire.output(raw, 1);
  const queue = (command, slot = 1) => sender.queue(out, command, 0, slot);
  queue({ kind: "packet", bytes: dump(16350).data });
  wire.output(raw, 2).send([192, 65], 0);
  queue({ kind: "waitBytesRestart", count: 2 });
  queue({ kind: "packet", bytes: dump(5).data });
  wire.flush(0);
  assert.equal(raw.packets.length, 1);
  assert.equal(sender.receive([1, 2], 0, 850), false);
  now = 5200;
  t.mock.timers.tick(now);
  wire.flush(now);
  near(raw.packets[1].time, 5232);
  assert.equal(sender.receive([1, 2], 0, 5232.5), false);
  assert.equal(sender.receive([1, 248, 2], 0, 5233), true);
  now = 5240;
  wire.flush(now);
  assert.equal(raw.packets.length, 3);
  near(raw.packets[2].time, 5240);
  assert.deepEqual(errors, []);
  sender.cancelTransfers();
});

test("terminal Stop lets a setup dump drain without losing the final attack, release or pulse", async (t) => {
  const output = device("A");
  const { engine, pump, clocks } = setup(
    t,
    [[track([dump(3000), on(4), off(42)])]],
    96,
    { stopTick: 96 },
  );
  engine.setMidiOutput(output);
  engine.setMidiClockEnabled(true);
  engine.setDinTiming(true);
  await engine.start();
  assert.equal(output.packets.filter((p) => p.bytes[0] === 240).length, 1);
  assert.equal(output.notes().length, 0);
  for (let i = 1; i <= 8; i++) pump(i / 10);
  assert.equal(engine.getState(), "playing");
  pump(0.84);
  assert.equal(output.notes().length, 1);
  assert.ok(output.notes()[0].time >= 960);
  const release = output.packets.find((p) => p.bytes[0] === 128);
  assert.ok(release.time > output.notes()[0].time);
  assert.equal(clocks.length, 13);
  pump(1.04);
  assert.equal(engine.getState(), "stopped");
});

for (const st of [false, true])
  for (const op of ["stop", "mute", "panic", "disconnect", "solo"])
    test(`${st ? "Atari" : "Standard"} queued MIDI behind a setup dump can be cancelled by ${op}`, async (t) => {
      const a = device("A"),
        b = device("B");
      const { engine, pump } = setup(
        t,
        [[track([dump(3500)]), track([on(8, 67), off(40, 67)], 1)]],
        1536,
      );
      engine.setMidiOutput(a);
      engine.setDinTiming(true);
      engine.setAtariTiming(st);
      await engine.start();
      assert.equal(a.notes().length, 0);
      if (op === "stop") engine.stop();
      if (op === "mute") engine.toggleMute(1);
      if (op === "panic") engine.panic();
      if (op === "disconnect") engine.setMidiOutput(b);
      if (op === "solo") engine.toggleSolo(0);
      for (let i = 1; i <= 15; i++) pump(i / 10);
      assert.equal(a.notes().length, 0);
      if (op === "disconnect") assert.equal(b.notes().length, 1);
    });
for (const paced of [false, true]) {
  test(`locate chases between SPP and Continue, then keeps the mix on ST repeats (paced=${paced})`, async (t) => {
    const { engine, pump } = setup(t, [[track([on(96), off(120)])]], 768, {
      transport: { cycle: true, leftLocator: 96, rightLocator: 480 },
    }, {
      cycleTiming: () => ({ start: 96, release: 463, rewind: 96, lead: 16 }),
    });
    const out = device("A");
    engine.setMidiOutput(out);
    engine.setMidiClockEnabled(true);
    engine.setDinTiming(paced);
    engine.setMidiClockTransport({
      sendSpp: (pos, at) => out.send([242, pos, 0], at),
      sendRealtime: (b, at) => out.send([b], at),
    });
    const levels = Array.from({ length: 64 }, (_, i) => ({
      kind: "rmgSwitch", port: 0,
      bytes: [0xef - (i & 15), 3 - (i >> 4), 64 - i],
    }));
    const chases = [];
    engine.setLocateChaseProvider((tick) => {
      chases.push(tick);
      return { messages: levels };
    });
    await engine.start();
    for (let i = 1; i <= 115; i++) pump(i / 50);
    assert.deepEqual(chases, [96]);
    assert.deepEqual(out.packets.slice(0, 66).map((p) => p.bytes), [
      [242, 2, 0], ...levels.map((m) => m.bytes), [251],
    ]);
    assert.equal(out.packets.filter((p) => p.bytes[0] === 242).length, 3);
    assert.equal(out.notes().length, 3);
    if (paced) {
      near(out.packets[65].time - out.packets[0].time, 65 * 0.96);
      assert.ok(out.notes()[0].time >= out.packets[65].time + 0.32);
    }
    engine.pause();
    await engine.play();
    assert.equal(chases.length, 2);
    assert.ok(chases[1] > 96);
  });
}

test("above 144.00 high resolution starts with the 3.21 zero position preamble", async (t) => {
  assert.equal(stDoubleStep(144, 2), false);
  assert.equal(stDoubleStep(144.01, 1), false);
  assert.equal(stDoubleStep(144.01, 2), true);
  const { engine } = setup(t, [[track([on(0)])]], 768, {
    fileTickScale: 2,
    tempo: 144.01,
  });
  const output = device("A"),
    marks = [];
  engine.setMidiClockTransport({
    sendSpp: (pos) => marks.push(["spp", pos]),
    sendRealtime: (s, t) => marks.push([s, t]),
  });
  engine.setMidiOutput(output);
  engine.setMidiClockEnabled(true);
  engine.setDinTiming(true);
  engine.setAtariTiming(true);
  await engine.start();
  assert.deepEqual(
    marks.slice(0, 3).map((m) => m[0]),
    ["spp", 250, 248],
  );
  assert.equal(marks[0][1], 0);
  near(marks[2][1] - marks[1][1], 0.32);
  near(marks[2][1], stStartTiming(144.01, 144.01, 2).hold);
  assert.ok(output.notes()[0].time > marks[2][1]);
});

test("an EOX reply past the ending unlocks the last packet and keeps the cursor at Stop", async (t) => {
  const events = [
    dump(3000),
    {
      type: "hardware",
      tick: 2,
      message: {
        kind: "handshake",
        handshake: { kind: "waitEox", timeoutUnits: 80 },
      },
    },
    dump(40, 4),
  ];
  const { engine, pump } = setup(t, [[track(events)]], 48, { stopTick: 48 });
  const output = device("A");
  engine.setMidiOutput(output);
  engine.setDinTiming(true);
  await engine.start();
  for (let i = 1; i <= 10; i++) pump(i / 10);
  assert.equal(engine.getState(), "playing");
  assert.equal(engine.getSongTick(), 48);
  assert.equal(engine.receiveDeviceReply([247], 2, 952), false);
  assert.equal(engine.receiveDeviceReply([247], 2, 1000), true);
  pump(1.02);
  assert.deepEqual(
    output.packets.filter((m) => m.bytes[0] === 240).map((m) => m.bytes.length),
    [3000, 40],
  );
  assert.equal(engine.getState(), "playing");
  pump(1.05);
  assert.equal(engine.getState(), "stopped");
});

test("local permission revocation drops unsent device data on a busy cable", async (t) => {
  const { engine, pump } = setup(
    t,
    [[track([dump(3000), dump(3000, 4)])]],
    768,
  );
  const output = device("A");
  engine.setMidiOutput(output);
  engine.setDinTiming(true);
  await engine.start();
  engine.setAllowSongSysEx(false);
  for (let i = 1; i <= 13; i++) pump(i / 10);
  assert.equal(output.packets.filter((m) => m.bytes[0] === 240).length, 1);
});

test("live Thru still goes straight to the output and a second cable never waits for A", async (t) => {
  const a = device("A"),
    b = device("B");
  const { engine } = setup(
    t,
    [[track([dump(3000)]), { ...track([on(8, 73)], 1), port: 1 }]],
    1536,
  );
  engine.setMidiOutput(a, (p) => (p === 1 ? b : a));
  engine.setDinTiming(true);
  await engine.start();
  near(b.notes()[0].time, 1000 / 48);
  engine.liveMessage([144, 64, 83], 0);
  assert.equal(a.notes()[0].time, undefined);
});

test("DIN is opt-in and leaves the internal synth at its regular time", async (t) => {
  const { engine, pump, output } = setup(t, [[track([on(0), off(12)])]], 768);
  engine.setDinTiming(true);
  engine.setAtariTiming(true);
  await engine.start();
  near(output[0][2], 0);
  pump(0.1);
  engine.stop();
  const a = device("A");
  engine.setMidiOutput(a);
  engine.setDinTiming(false);
  await engine.start();
  near(a.notes()[0].time, 100);
});
test("an unavailable port cancels the run and reports which setting to check", async (t) => {
  const { engine } = setup(t, [[track([on(0)])]]);
  const a = device("A"),
    warnings = [];
  a.send = () => false;
  engine.setCallbacks({ onDeviceNotice: (text) => warnings.push(text) });
  engine.setMidiOutput(a);
  engine.setDinTiming(true);
  await engine.start();
  assert.equal(engine.getState(), "stopped");
  assert.match(warnings[0], /MIDI output/);
});

test("fully routed MIDI ignores startup stalls and quantized Web Audio time", async t => {
  for (const din of [false, true]) await t.test(din ? "DIN" : "direct", async t => {
    const events = Array.from({ length: 36 }, (_, i) => on(i * 16, 31 + i));
    const { engine, pump, synth, clicks, clocks } = setup(t, [[track(events)]], 960);
    const a = device("A");
    let audioTime = 10;
    synth.getAudioContext.mock.mockImplementation(() => ({ currentTime: audioTime }));
    engine.setMidiOutput(a);
    engine.setMidiClockEnabled(true);
    engine.setDinTiming(din, true);
    engine.setClickEnabled(true);
    await engine.start();
    for (let ms = 20; ms <= 1460; ms += 20) {
      // Simulate a slow cold audio start followed by uneven render blocks.
      audioTime = 10 + Math.max(0, Math.floor((ms - 57) / 12) * 0.012);
      pump(ms / 1000);
    }
    assert.equal(a.notes().length, events.length);
    assert(clocks.length > 70);
    for (const [i, note] of a.notes().entries()) {
      const ideal = i * 1000 / 24;
      // When paced, the same-tick F8 owns the first 0.32 ms.
      assert(Math.abs(note.time - ideal) <= (din ? 0.32001 : 0.00001));
    }
    for (const [i, at] of clocks.entries()) near(at, i / 48);
    assert(clicks.length >= 3);
    assert(clicks[1] >= 0.43 && clicks[1] < 0.45);
    engine.pause();
    assert.equal(engine.getCurrentTick(), Math.floor(1.46 * 384));
  });
});

test("a synth route keeps the audio clock, including after a hardware switch", async t => {
  const { engine, pump, synth } = setup(t, [[track([on(0), on(128), off(192)])]], 960);
  const a = device("A");
  let audioTime = 10;
  synth.getAudioContext.mock.mockImplementation(() => ({ currentTime: audioTime }));
  engine.setMidiOutput(a);
  await engine.start();
  pump(0.08);
  assert.equal(engine.getCurrentTick(), Math.floor(0.08 * 384));
  engine.setMidiOutput(a, port => port === 0 ? a : null);
  const tick = engine.getCurrentTick();
  pump(0.15);
  near(engine.getCurrentTick(), tick);
  audioTime += 0.1;
  pump(0.25);
  assert.equal(engine.getCurrentTick(), tick + Math.floor(0.1 * 384));
});

test("the wire and the first event share tick zero despite elapsed browser time", async t => {
  for (const mixed of [false, true]) await t.test(mixed ? "mixed" : "all MIDI", async t => {
    const { engine } = setup(t, [[track([on(0), off(24)])]], 1920);
    const a = device("A");
    const starts = [];
    let wall = 1000;
    performance.now.mock.mockImplementation(() => wall += 0.1);
    engine.setMidiOutput(a, port => mixed && port ? null : a);
    engine.setMidiClockEnabled(true);
    engine.setAtariTiming(true);
    engine.setDinTiming(true, true, new AtariServiceCounter(16, [], 0, 1, {
      advanced: 3, scanMs: 15, opening: {
        waitingTicks: 1,
        earliest(due) {
          starts.push(due);
          return due > 1e-6 && due < 1 ? 90 : due;
        },
      },
    }));
    await engine.start();
    assert(starts.length >= 2);
    near(starts[0], 0);
    near(starts[1], 0);
    assert(a.notes()[0].time - 1000 < 30);
  });
});
