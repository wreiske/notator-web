const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  livePlaybackSource,
} = require("../lib/son-parser/wasm-adapter.ts");
const { TapeInput, planStripe, writeStripe } = require("../lib/midi/ltc.ts");
const { setup } = require("./playback-fixture.cjs");

async function owner(t, code, sf) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setArrangeMode(false);
  doc.setSongFlags({ ...doc.songFlags(), displaySyncMode: 2 });
  doc.setTransport({
    ...doc.songData().transport,
    cycle: false,
    playClick: false,
    midiClick: false,
    countInTicks: 0,
  });
  doc.createFixedRef(0, 1536, 1200000, sf, code);
  doc.setTrackNotes(
    1,
    0,
    Array.from({ length: 12 }, (_, i) => ({
      key: i + 60,
      start: 96 * i,
      end: 96 * i + 60,
      velocity: 90,
    })),
  );
  return doc;
}

// Execute the deployed edge detector. No browser, live audio or permissions.
function audio(sr, channel, fn) {
  const env = {
    sampleRate: sr,
    currentFrame: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: fn };
    },
    registerProcessor: (name, cls) => {
      assert.equal(name, "ltc-edges");
      env.processor = new cls({ processorOptions: { channel } });
    },
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../public/ltc-edges.js"), "utf8"),
    env,
  );
  return (block, offset) => {
    env.currentFrame = offset;
    const noisy = Float32Array.from(
      block,
      (v, i) => v / 32768 + 0.011 + Math.sin((i + offset) * 0.658) * 0.004,
    );
    const silent = new Float32Array(block.length);
    assert.equal(
      env.processor.process([channel ? [silent, noisy] : [noisy, silent]]),
      true,
    );
  };
}

for (const [code, sr] of [
  [0, 44100],
  [1, 48000],
  [2, 44100],
  [3, 96000],
]) {
  test(
    "WAV stripe to worklet and WASM through midnight · " + code + " / " + sr,
    async (t) => {
      const doc = await owner(t, code, 23);
      const stripe = planStripe(doc, doc.refTrack(), sr, 1);
      assert.equal(stripe.code, code);
      const pieces = [];
      await writeStripe(
        doc,
        stripe,
        new AbortController().signal,
        (b) => pieces.push(Buffer.from(b)),
        () => {},
      );
      const bytes = Buffer.concat(pieces);
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
      assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
      assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
      assert.equal(bytes.readUInt16LE(20), 1);
      assert.equal(bytes.readUInt16LE(22), 1);
      assert.equal(bytes.readUInt32LE(24), sr);
      assert.equal(bytes.readUInt32LE(40), stripe.samples * 2);
      assert.equal(bytes.length, 44 + stripe.samples * 2);
      const signal = new Int16Array(
        bytes.buffer,
        bytes.byteOffset + 44,
        stripe.samples,
      );
      const hits = [];
      const process = audio(sr, code % 2, (data) => {
        assert.deepEqual(Object.keys(data), ["edges", "channels", "peak"]);
        hits.push(...doc.readLtcEdges(data.edges, sr));
      });
      for (let i = 0; i < signal.length; i += 128)
        process(signal.subarray(i, i + 128), i);
      assert.equal(hits.length, stripe.frames - 2);
      assert.equal(hits[0].frame, stripe.first + 2);
      const first = hits.find((x) => x.window);
      assert.equal(first.frame, 0);
      assert.equal(first.window.tick, 0);
      assert.ok(first.window.delay > 0);
      assert.ok(
        hits.every(
          (h) =>
            h.step === 1 && h.direction === 1 && Math.abs(1 - h.speed) < 0.002,
        ),
      );
      assert.equal(hits.at(-1).issue, "range");
      const control = new AbortController();
      let writes = 0;
      await assert.rejects(
        writeStripe(
          doc,
          stripe,
          control.signal,
          () => {
            writes++;
            control.abort();
          },
          () => {},
        ),
        { name: "AbortError" },
      );
      assert.equal(writes, 1);
    },
  );
}

test("late worklet frames follow the reference without a restart every label, then hold on stop", async (t) => {
  const sr = 48000;
  const doc = await owner(t, 1, 80 * 25 * 3600);
  const { engine, pump, output } = setup(t, [[]]);
  engine.loadSong(
    doc.songData(),
    livePlaybackSource(() => doc),
  );
  engine.setSyncMode("mtc");
  const pcm = doc.ltcPcm(1, 25 * 3600 - 5, sr, 0, 2 * sr);
  const packets = [];
  const process = audio(sr, 1, (data) =>
    packets.push(...doc.readLtcEdges(data.edges, sr)),
  );
  for (let i = 0; i < pcm.length; i += 128)
    process(pcm.subarray(i, i + 128), i);
  for (const packet of packets) {
    pump(packet.edge / sr + 0.006);
    if (packet.frame === 25 * 3600 + 30) engine.stop();
    await engine.onTimecode(packet, (packet.edge / sr) * 1000);
  }
  assert.equal(engine.getState(), "stopped");
  const attacks = output.filter((e) => e[0] === "on");
  assert.deepEqual(
    attacks.map((e) => e[1]),
    [60, 61, 62, 63, 64],
  );
  attacks.forEach((e, i) => assert.ok(Math.abs(e[2] - 0.2 - i * 0.25) < 0.009));
});

function fakeAudio(t) {
  const resources = { stopped: 0, closed: 0, wait: [], connections: 0 };
  const stream = {
    track: {
      stop() {
        resources.stopped++;
      },
      label: "Tape",
    },
    getTracks() {
      return [this.track];
    },
    getAudioTracks() {
      return [this.track];
    },
  };
  const env = {
    navigator: {
      mediaDevices: {
        getUserMedia: (opts) => {
          assert.equal(opts.audio.echoCancellation, false);
          assert.equal(opts.audio.deviceId.exact, "line");
          return new Promise((resolve) =>
            resources.wait.push(() => resolve(stream)),
          );
        },
      },
    },
    AudioContext: class {
      sampleRate = 48000;
      currentTime = 1;
      audioWorklet = { addModule: async () => {} };
      async close() {
        resources.closed++;
      }
      async resume() {
        resources.ctx = this;
      }
      createMediaStreamSource() {
        return {
          connect() {
            resources.connections++;
          },
          disconnect() {},
        };
      }
    },
    AudioWorkletNode: class {
      constructor(ctx, name, opts) {
        assert.equal(opts.numberOfOutputs, 0);
        resources.node = this;
      }
      port = { close() {} };
      disconnect() {}
    },
  };
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() =>
      old
        ? Object.defineProperty(globalThis, key, old)
        : delete globalThis[key],
    );
  }
  return { ...{ resources, stream } };
}

test("cancel, release on late permission, mono guard, device unplug and owner change", async (t) => {
  const { resources, stream } = fakeAudio(t);
  const input = new TapeInput();
  const doc = await owner(t, 1, 0);
  let released = 0,
    valid = true;
  const connect = () =>
    input.listen(
      doc,
      "line",
      1,
      () => valid,
      () => assert.fail("unexpected playback"),
      () => released++,
    );
  const first = connect();
  assert.equal(input.get().phase, "opening");
  input.stop();
  const second = connect();
  resources.wait[1]();
  await second;
  resources.wait[0]();
  await first;
  assert.equal(input.get().phase, "listening");
  assert.equal(resources.stopped, 1);
  assert.equal(resources.connections, 1);
  const send = () =>
    resources.node.port.onmessage({
      data: { channels: 1, edges: [], peak: 0 },
    });
  send();
  assert.match(input.get().message, /Mono/);
  const third = connect();
  resources.wait[2]();
  await third;
  stream.track.onended();
  assert.match(input.get().message, /disconnected/);
  const last = connect();
  resources.wait[3]();
  await last;
  valid = false;
  send();
  assert.equal(input.active(), false);
  assert.equal(resources.stopped, 4);
  assert.equal(resources.closed, 4);
  assert.equal(released, 4);
});

test("audio hits feed one trigger per transient, permit live threshold changes and ignore the other channel", async (t) => {
  const { resources } = fakeAudio(t);
  const doc = await owner(t, 1, 0);
  doc.setTempoInterpreter({
    ...doc.tapStepConfig(0),
    audioTriggerAlways: true,
    debounceTicks: 12,
  });
  const input = new TapeInput();
  const hits = [];
  const ready = input.triggers(
    doc,
    "line",
    1,
    () => true,
    -20,
    (time, action) => hits.push([Math.round(time), action]),
  );
  resources.wait[0]();
  await ready;
  assert.equal(input.listeningToTape(), false);
  const node = resources.node;
  const env = {
    sampleRate: 48000,
    currentFrame: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: (data) => node.port.onmessage({ data }) };
    },
    registerProcessor: (name, cls) => {
      env.processor = new cls({
        processorOptions: { channel: 1, trigger: 0.1 },
      });
    },
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../public/ltc-edges.js"), "utf8"),
    env,
  );
  node.port.postMessage = (data) => env.processor.port.onmessage({ data });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  resources.ctx.currentTime = 0;
  for (let i = 0; i < 48000; i += 128) {
    if (i === 24064) input.setSensitivity(-40);
    env.currentFrame = i;
    now = (i + 128) / 48;
    resources.ctx.currentTime = now / 1000;
    const block = Float32Array.from({ length: 128 }, (_, n) => {
      const ms = (i + n) / 48;
      const pulse = [100, 130, 175, 260, 450, 605, 800].some(
        (at) => ms >= at && ms < at + 15,
      );
      return !pulse
        ? 0.001
        : (ms < 400 ? 0.5 : 0.045) * Math.cos((i + n) * 0.12);
    });
    env.processor.process([[block.map(() => 0.9), block]]);
  }
  assert.deepEqual(hits, [
    [100, 2],
    [260, 2],
    [605, 2],
    [800, 2],
  ]);
  input.stop();
});
