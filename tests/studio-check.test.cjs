const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { setup, on, off, track, near } = require("./playback-fixture.cjs");
const { ClockCheck } = require("../lib/midi/clock-check.ts");
const {
  summarizeReturn,
  measureReturn,
} = require("../lib/playback/audio-return.ts");

test("scheduler counts audible late and dropped attacks, not releases, muted notes or idle time", async (t) => {
  const { engine, pump, advanceAudio, output } = setup(
    t,
    [[track([on(0), off(65), on(72), on(91), on(128)]), track([on(68)], 1)]],
    1920,
  );
  engine.toggleMute(1);
  await engine.start();
  pump(0.25);
  const v = engine.getPlaybackTiming();
  assert.equal(v.callbacks, 2);
  assert.equal(v.queueMs, 150);
  assert.equal(v.maxGapMs, 250);
  assert.equal(v.overruns, 1);
  assert.equal(v.attacks, 4);
  assert.equal(v.skipped, 1);
  assert.equal(v.late, 1);
  near(v.worstLateMs, 62.5);
  assert.equal(output.filter((e) => e[0] === "on").length, 3);
  engine.pause();
  advanceAudio(10);
  await engine.cont();
  assert.equal(engine.getPlaybackTiming().maxGapMs, 250);
  engine.resetPlaybackTiming();
  assert.equal(engine.getPlaybackTiming().attacks, 0);
  pump(10.05);
  pump(11);
  assert.equal(engine.getPlaybackTiming().recoveries, 1);
  engine.loadSong(engine.song, engine.source);
  assert.equal(engine.getPlaybackTiming().callbacks, 0);
});

test("a gap uses the previous queue size, including the transition out of a hidden tab", async (t) => {
  const { engine, pump, advanceAudio } = setup(
    t,
    [[track([on(0), on(180), on(460)])]],
    1920,
  );
  engine.setPlaybackBuffer("auto");
  await engine.start();
  assert.equal(engine.getPlaybackTiming().queueMs, 380);
  advanceAudio(0.2);
  engine.setBackgroundPlayback(true);
  assert.equal(engine.getPlaybackTiming().queueMs, 1200);
  engine.setBackgroundPlayback(false);
  pump(1.25);
  const v = engine.getPlaybackTiming();
  assert.equal(v.queueMs, 380);
  assert.equal(v.maxGapMs, 1050);
  assert.equal(v.overruns + v.late + v.skipped + v.recoveries, 0);
});

test("clock diagnostic ignores notes and active sense, keeps groups and resets at Start and Continue", () => {
  const meter = new ClockCheck();
  meter.receive(0xfa, 0);
  for (let i = 0; i <= 24; i++) {
    meter.receive(0xf8, i * 20);
    meter.receive(0x90, i * 20);
    meter.receive(0xfe, i * 20 + 1);
  }
  const v = meter.read();
  assert.equal(v.transport, "Start");
  assert.equal(v.bpm, 125);
  assert.equal(v.jitter, 0);
  assert.equal(v.longest, 20);
  for (let i = 0; i < 3; i++) {
    meter.receive(0xf8, 480 + 40 * i);
    meter.receive(0xf8, 520 + 40 * i);
  }
  meter.receive(0xf8, NaN);
  meter.receive(0xf8, 10);
  const b = meter.read();
  assert.equal(b.pulses, 31);
  assert.equal(b.grouped, 3);
  assert.equal(b.gaps, 3);
  assert.equal(b.jitter, 20);
  assert.equal(b.bpm, 125);
  meter.receive(0xfc, 610);
  meter.receive(0xf8, 5000);
  assert.equal(meter.read().longest, 40);
  meter.receive(0xfb, 5100);
  assert.equal(meter.read().bpm, undefined);
  for (let i = 0; i <= 120; i++) meter.receive(0xf8, 5200 + i * 25);
  assert.equal(meter.read().intervals, 96);
  assert.equal(meter.read().bpm, 100);
  assert.equal(meter.read().gaps, 0);
});

test("quantized MIDI timestamps cannot be mistaken for a clean clock", () => {
  const m = new ClockCheck();
  for (let i = 0; i < 240; i++) m.receive(0xf8, 5);
  assert.equal(m.read().bpm, undefined);
  assert.equal(m.read().jitter, undefined);
  assert.equal(m.read().grouped, 96);
});

// An in-memory delay line returns only earlier samples. Run the actual
// deployed audio processor without using an input or output device.
function loop(sr, delays, gain = -0.45, noise = 0.001) {
  const posted = [];
  const env = {
    sampleRate: sr,
    currentFrame: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: (v) => posted.push(v) };
    },
    registerProcessor: (name, cls) => {
      assert.equal(name, "studio-return");
      env.node = new cls();
    },
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../public/studio-return.js"), "utf8"),
    env,
  );
  const n = sr * 4;
  const buf = new Float32Array(n);
  let seed = 121,
    power = 0;
  for (let i = 0; i < n; i += 128) {
    env.currentFrame = i;
    const input = Float32Array.from({ length: 128 }, (_, k) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const t = (i + k) / sr;
      const d = delays[t < 1.18 ? 0 : t < 1.98 ? 1 : t < 2.92 ? 2 : 3];
      return (
        (buf[i + k - Math.round((sr * d) / 1000)] || 0) * gain +
        0.012 +
        noise * (seed / 2 ** 31 - 1)
      );
    });
    const out = buf.subarray(i, i + 128);
    const active = env.node.process([[input]], [[out]]);
    for (const s of out) {
      assert(Math.abs(s) <= 0.03001);
      power += s * s;
    }
    if (!active) break;
  }
  assert.equal(posted.length, 1);
  assert(power > 0);
  return Array.from(posted[0]);
}

test("quiet sweeps find an inverted noisy return at 16–192 kHz with no microphone monitoring", () => {
  for (const sr of [16000, 44100, 48000, 96000, 192000]) {
    const times = [31.7, 32.1, 32.4, 32.2];
    const a = loop(sr, times);
    assert.equal(a.length, 4);
    a.forEach((v, i) =>
      assert(Math.abs(v - times[i]) < 0.2, JSON.stringify({ sr, a })),
    );
    assert(Math.abs(summarizeReturn(a, sr).median - 32.15) < 0.2);
  }
});

test("missing, unstable or noise-only returns give no latency estimate", () => {
  const a = loop(48000, [120, 125, 302, undefined], 0.7);
  assert.equal(a[3], null);
  assert.equal(summarizeReturn(a, 48000).median, undefined);
  const later = loop(48000, [1000, 1000, 1000, 1000]);
  assert.equal(summarizeReturn(later, 48000).median, undefined);
  assert.equal(summarizeReturn([42, null, null, 42], 48000).median, undefined);
  assert.equal(summarizeReturn([12, 10, null, 18], 48000).median, 12);
  for (const noise of [0, 0.1])
    assert.deepEqual(loop(44100, [], 0, noise), [null, null, null, null]);
});

function fakeDevices(t) {
  const r = { closed: 0, stopped: 0, disconnected: 0, requests: 0 };
  const mic = new EventTarget();
  mic.stop = () => r.stopped++;
  const s = { getTracks: () => [mic], getAudioTracks: () => [mic] };
  r.granted = new Promise((resolve) => (r.allow = () => resolve(s)));
  const env = {
    window: new EventTarget(),
    document: new EventTarget(),
    navigator: {
      mediaDevices: {
        getUserMedia({ audio }) {
          assert(
            !audio.echoCancellation &&
              !audio.autoGainControl &&
              !audio.noiseSuppression,
          );
          r.requests++;
          return r.granted;
        },
      },
    },
    AudioContext: class {
      sampleRate = 48000;
      audioWorklet = {
        addModule: async (url) => {
          assert.equal(url, "/studio-return.js");
        },
      };
      async resume() {}
      async close() {
        r.closed++;
      }
      createMediaStreamSource() {
        return {
          connect() {},
          disconnect() {
            r.disconnected++;
          },
        };
      }
    },
    AudioWorkletNode: class {
      port = { close() {} };
      constructor(_ctx, name) {
        assert.equal(name, "studio-return");
        r.node = this;
      }
      connect() {}
      disconnect() {
        r.disconnected++;
      }
    },
  };
  for (const [k, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value, configurable: true });
    t.after(() =>
      old ? Object.defineProperty(globalThis, k, old) : delete globalThis[k],
    );
  }
  return { r, mic };
}

test("abort while awaiting permission closes the graph and releases a late grant", async (t) => {
  const { r } = fakeDevices(t);
  await assert.rejects(measureReturn(AbortSignal.abort()), /cancelled/);
  assert.equal(r.requests, 0);
  const ac = new AbortController();
  const check = measureReturn(ac.signal);
  ac.abort();
  await assert.rejects(check, /cancelled/);
  assert.equal(r.closed, 1);
  r.allow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.stopped, 1);
  assert(!r.node);
});

for (const action of ["hidden", "unplug", "success", "error"])
  test(
    "audio test releases input, nodes and context on " + action,
    async (t) => {
      const { r, mic } = fakeDevices(t);
      const check = measureReturn(new AbortController().signal);
      r.allow();
      await new Promise((resolve) => setImmediate(resolve));
      if (action === "hidden") {
        document.hidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
      }
      if (action === "unplug") mic.dispatchEvent(new Event("ended"));
      if (action === "error") r.node.onprocessorerror();
      if (action === "success") {
        r.node.port.onmessage({ data: [21, 19, 20, 20] });
        assert.equal((await check).median, 20);
      } else await assert.rejects(check, /cancelled|disconnected|stopped/);
      assert.equal(r.closed, 1);
      assert.equal(r.stopped, 1);
      assert.equal(r.disconnected, 2);
    },
  );
