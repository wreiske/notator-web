const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const {
  sendToPort,
  clearPending,
  MIDI_HANDOFF_MS,
} = require("../lib/midi/port-queue.ts");
const { MidiManager } = require("../lib/midi/midi-manager.ts");
const { panic } = require("../lib/midi/web-midi.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

function timers(t) {
  let now = 0;
  const tasks = new Map();
  t.mock.method(performance, "now", () => now);
  t.mock.method(global, "setTimeout", (f, delay) => {
    tasks.set(f, now + delay);
    return f;
  });
  t.mock.method(global, "clearTimeout", (f) => tasks.delete(f));
  return {
    tasks,
    set(time) {
      now = time;
    },
    pump(time) {
      while (tasks.size) {
        const [f, due] = [...tasks.entries()].sort((a, b) => a[1] - b[1])[0];
        if (due > time) break;
        tasks.delete(f);
        now = Math.max(now, due);
        f();
      }
      now = time;
    },
  };
}

function output(id = "A") {
  const log = [];
  return {
    id,
    name: id,
    type: "output",
    state: "connected",
    log,
    send(data, at) {
      log.push({
        data: [...data],
        at: at ?? performance.now(),
        submitted: performance.now(),
      });
    },
  };
}

async function manager(t, ...devices) {
  const outputs = new Map(devices.map((o) => [o.id, o]));
  const old = Object.getOwnPropertyDescriptor(navigator, "requestMIDIAccess");
  Object.defineProperty(navigator, "requestMIDIAccess", {
    configurable: true,
    value: async () => ({ inputs: new Map(), outputs }),
  });
  t.after(() => {
    if (old) Object.defineProperty(navigator, "requestMIDIAccess", old);
    else delete navigator.requestMIDIAccess;
  });
  const m = new MidiManager();
  assert(await m.init());
  m.selectOutput(devices[0].id);
  return m;
}

test("a native cancelable port keeps the full horizon and the engine's order", (t) => {
  const time = timers(t);
  const port = output();
  let clears = 0;
  port.clear = () => clears++;
  sendToPort(port, [144, 71, 96], 101);
  sendToPort(port, [248], 23);
  assert.deepEqual(
    port.log.map((m) => m.at),
    [101, 23],
  );
  assert.equal(time.tasks.size, 0);
  clearPending(port);
  assert.equal(clears, 1);
});

test("a shared port keeps timestamp ties, clocks and unmodified byte copies through a late callback", async (t) => {
  const time = timers(t);
  const port = output(),
    m = await manager(t, port);
  m.selectPortOutput(1, port.id);
  const a = m.getMidiOutputForEngine(),
    b = m.getMidiOutputForPort(1);
  const data = [144, 71, 96];
  b.send(data, 137);
  m.sendRealtime(248, 96);
  a.send(data, 96);
  data[1] = 54;
  b.send([144, 71, 0], 96);
  m.sendSpp(50, 70);
  assert.equal(time.tasks.size, 1);
  assert.equal(port.log.length, 0);
  time.pump(70 - MIDI_HANDOFF_MS);
  assert.deepEqual(
    port.log.map((m) => m.data),
    [[242, 50, 0]],
  );
  time.set(102); // The previous delivery timer hasn't run.
  b.send([144, 72, 61], 102);
  time.pump(140);
  assert.deepEqual(
    port.log.map((m) => [m.at, ...m.data]),
    [
      [70, 242, 50, 0],
      [96, 248],
      [96, 144, 71, 96],
      [96, 144, 71, 0],
      [102, 144, 72, 61],
      [137, 144, 71, 96],
    ],
  );
  assert.equal(time.tasks.size, 0);
  m.destroy();
});

test("Stop and Panic clear every later attack, sustain and clock, including A/B aliases", async (t) => {
  const time = timers(t);
  const a = output(),
    b = output("other"),
    m = await manager(t, a, b);
  m.selectPortOutput(1, a.id);
  m.selectPortOutput(2, b.id);
  const first = m.getMidiOutputForEngine(),
    alias = m.getMidiOutputForPort(1);
  for (let stop = 0; stop <= 150; stop++) {
    const start = stop * 500;
    time.pump(start);
    a.log.length = b.log.length = 0;
    for (let tick = 0; tick <= 150; tick += 5) {
      alias.send([144, tick % 90, 90], start + tick);
      m.sendRaw([176, 64, 127], 1, start + tick);
      m.sendRealtime(248, start + tick);
    }
    m.sendRealtime(248, start + 148, 2);
    time.pump(start + stop);
    if (stop % 2 === 0) panic(first);
    else m.panic();
    m.sendRealtime(252);
    // An immediate restart cannot be silenced by the preceding Stop.
    m.sendRealtime(250);
    time.pump(start + 300);
    const idx = a.log.findIndex((m) => m.data.join() === "176,64,0");
    assert(idx >= 0);
    const stopMessage = a.log.at(-2);
    assert.deepEqual(stopMessage.data, [252]);
    assert(stopMessage.at - start - stop <= MIDI_HANDOFF_MS);
    assert(a.log.slice(0, idx).every((event) => event.at <= a.log[idx].at));
    assert(
      a.log
        .slice(idx, -2)
        .every((event) => event.data[0] >> 4 === 11 && event.data[2] === 0),
    );
    assert.deepEqual(a.log.at(-1).data, [250]);
    assert(a.log.at(-1).at >= stopMessage.at);
    assert.equal(
      b.log.filter((m) => m.data[0] === 248).length,
      Number(stop % 2 === 0 || stop + MIDI_HANDOFF_MS >= 148),
    );
  }
  assert.equal(time.tasks.size, 0);
  m.destroy();
});

test("teardown, hot-unplug and reuse of the same ID cannot replay staged messages", async (t) => {
  const time = timers(t);
  const p = output(),
    m = await manager(t, p);
  const port = m.getMidiOutputForEngine();
  port.send([144, 44, 96], 100);
  p.state = "disconnected";
  m.access.onstatechange();
  p.state = "connected";
  m.access.onstatechange();
  time.pump(110);
  assert.equal(p.log.length, 0);
  port.send([144, 44, 96], 200);
  const replacement = output();
  m.access.outputs.set(p.id, replacement);
  m.access.onstatechange();
  m.sendRaw([176, 1, 1], 0, 245);
  m.destroy();
  time.pump(300);
  assert.equal(time.tasks.size, 0);
  assert.equal(p.log.length + replacement.log.length, 0);
});

test("a failing clear falls back locally and a disconnected port retires the batch", (t) => {
  const time = timers(t),
    p = output();
  p.clear = () => {
    throw Error("unsupported");
  };
  clearPending(p);
  sendToPort(p, [248], 120);
  sendToPort(p, [248], 200);
  assert.equal(p.log.length, 0);
  const send = p.send;
  p.send = () => {
    throw new DOMException("device removed", "InvalidStateError");
  };
  time.pump(161);
  p.send = send;
  time.pump(222);
  assert.equal(time.tasks.size, 0);
  assert.equal(p.log.length, 0);
  assert.throws(() => sendToPort(p, [248], Infinity), /timestamp/);
});

test("Studio check counts sends once per port and resets without losing a pending release", async (t) => {
  const time = timers(t);
  const a = output(),
    b = output("B");
  b.clear = () => {};
  const m = await manager(t, a, b);
  m.selectPortOutput(2, b.id);
  const engine = new PlaybackEngine();
  engine.setMidiOutput(m.getMidiOutputForEngine(), (p) =>
    m.getMidiOutputForPort(p),
  );
  const values = () => engine.getPlaybackTiming().outputs;
  const earlier = m.getMidiOutputForPort(0),
    alias = m.getMidiOutputForPort(1);
  earlier.send([144, 65, 96], 110);
  alias.send([248], 118);
  earlier.send([144, 65, 0], 160);
  m.sendRealtime(248, 150, 2);
  m.sendRealtime(250);
  assert.deepEqual(
    values().map((v) => [v.name, v.local, v.pending, v.sent]),
    [
      ["A", true, 3, 0],
      ["B", false, 0, 1],
    ],
  );
  time.set(119);
  time.pump(120);
  assert.deepEqual(values()[0], {
    name: "A",
    id: "A",
    local: true,
    sent: 2,
    late: 1,
    worstMs: 9,
    errors: 0,
    pending: 1,
    cleared: 0,
    waitMs: 0,
  });
  engine.resetPlaybackTiming();
  assert.equal(values()[1].sent, 0);
  assert.equal(values()[0].pending, 1);
  time.pump(153);
  alias.send([248], 250);
  alias.clear();
  assert.deepEqual(values()[0], {
    name: "A",
    id: "A",
    local: true,
    sent: 1,
    late: 0,
    worstMs: 0,
    errors: 0,
    pending: 0,
    cleared: 1,
    waitMs: 7,
  });
  assert.deepEqual(a.log.at(-1).data, [144, 65, 0]);
  m.destroy();
});

test("revoking SysEx or cancelling the song clears staged dumps without losing releases", async (t) => {
  const time = timers(t);
  const a = output(),
    m = await manager(t, a);
  m._sysexEnabled = true;
  const engine = new PlaybackEngine();
  const out = m.getMidiOutputForEngine();
  engine.setMidiOutput(out);
  for (const at of [50, 120, 150, 240]) {
    out.send([0xf0, 125, 14, 247], at);
    out.send([144, 62, 0], at);
  }
  engine.setAllowSongSysEx(false);
  assert.equal(out.readTiming().cleared, 4);
  out.send([0xf0, 125, 13, 247], 100);
  await m.toggleSysex();
  assert.equal(out.readTiming().cleared, 5);
  time.pump(300);
  assert.deepEqual(
    a.log.map((p) => [p.data[0], p.at]),
    [
      [144, 50],
      [144, 120],
      [144, 150],
      [144, 240],
    ],
  );
  m.destroy();
});

test("a rejected delayed packet counts once and preserves later note releases", async (t) => {
  const time = timers(t);
  const a = output(),
    m = await manager(t, a);
  const out = m.getMidiOutputForEngine();
  const send = a.send;
  a.send = (bytes, at) => {
    if (bytes[0] === 247) throw new TypeError("invalid packet");
    return send(bytes, at);
  };
  out.send([144, 60, 127], 20);
  out.send([247], 50);
  out.send([144, 60, 0], 51);
  out.send([248], 90);
  time.pump(100);
  assert.equal(out.readTiming().errors, 1);
  assert.deepEqual(
    a.log.map((p) => p.data),
    [[144, 60, 127], [144, 60, 0], [248]],
  );
  m.destroy();
});
