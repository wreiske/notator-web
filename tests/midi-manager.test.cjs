const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const {
  MidiManager,
  PORT_OUTPUT_SYNTH,
} = require("../lib/midi/midi-manager.ts");

function devices(t, { sysex = false } = {}) {
  const input = (id) => ({
    id,
    name: id,
    state: "connected",
    onmidimessage: null,
  });
  const outputs = [];
  const output = (id) => ({
    id,
    name: id,
    state: "connected",
    send(bytes, at) {
      outputs.push([id, Array.from(bytes), at]);
    },
    clear() {
      outputs.push([id, "clear"]);
    },
  });
  const access = {
    sysexEnabled: sysex,
    inputs: new Map(["keys", "pads", "module"].map((id) => [id, input(id)])),
    outputs: new Map(["drum", "bass"].map((id) => [id, output(id)])),
  };
  const previous = Object.getOwnPropertyDescriptor(
    navigator,
    "requestMIDIAccess",
  );
  const requests = [];
  Object.defineProperty(navigator, "requestMIDIAccess", {
    configurable: true,
    value: async (options) => {
      requests.push(options.sysex);
      if (options.sysex && !sysex) throw Error("No device memory access");
      return { ...access, sysexEnabled: options.sysex };
    },
  });
  const saved = new Map();
  const window = {
    localStorage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, val) => saved.set(key, val),
      removeItem: (key) => saved.delete(key),
    },
  };
  const old = Object.getOwnPropertyDescriptor(global, "window");
  Object.defineProperty(global, "window", {
    value: window,
    configurable: true,
  });
  t.after(() => {
    if (previous)
      Object.defineProperty(navigator, "requestMIDIAccess", previous);
    else delete navigator.requestMIDIAccess;
    if (old) Object.defineProperty(global, "window", old);
    else delete global.window;
  });
  const send = (id, bytes) =>
    access.inputs
      .get(id)
      .onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: 175 });
  return { input, access, requests, outputs, send, saved };
}

test("three inputs survive hot-plug, reassignment, reload, stale callbacks and cleanup", async (t) => {
  const { input, access, send, saved } = devices(t);
  saved.set("notator_midi_input_id", "keys");
  const manager = new MidiManager();
  await manager.init();
  const received = [];
  manager.on("midiMessage", (m) => received.push([m.port, m.note]));
  assert.deepEqual(manager.portInputIds, ["keys", null, null]);
  manager.selectInput("pads", 1);
  manager.selectInput("module", 2);
  send("keys", [0x93, 35, 127]);
  send("pads", [0x95, 38, 123]);
  send("module", [0x84, 36, 25]);
  const old = access.inputs.get("pads");
  const stale = old.onmidimessage;
  old.state = "disconnected";
  manager.access.onstatechange();
  assert.equal(old.onmidimessage, null);
  assert.deepEqual(manager.portInputIds, ["keys", "pads", "module"]);
  access.inputs.set("pads", input("pads"));
  manager.access.onstatechange();
  stale({ data: new Uint8Array([0x90, 1, 1]), timeStamp: 1 });
  send("pads", [0x90, 42, 96]);
  manager.selectInput("pads", 0);
  send("pads", [0x90, 47, 96]);
  send("keys", [0x90, 32, 96]);
  assert.deepEqual(received, [
    [0, 35],
    [1, 38],
    [2, 36],
    [1, 42],
    [0, 47],
  ]);
  assert.deepEqual(manager.portInputIds, ["pads", null, "module"]);
  manager.destroy();
  for (const p of access.inputs.values()) assert.equal(p.onmidimessage, null);
  const restored = new MidiManager();
  await restored.init();
  assert.deepEqual(restored.portInputIds, ["pads", null, "module"]);
  restored.destroy();
});

test("MIDI clock only follows the song port and device replies never leak to Thru", async (t) => {
  const { outputs, send } = devices(t, { sysex: true });
  const manager = new MidiManager();
  await manager.init();
  assert.equal(manager.getSelectedOutput(), null);
  manager.selectOutput("bass");
  manager.selectPortOutput(1, "drum");
  manager.selectPortOutput(4, PORT_OUTPUT_SYNTH);
  manager.selectInput("module");
  manager.toggleMidiThru();
  await manager.toggleSysex();
  manager.sendSpp(16390, 101, 1);
  manager.sendRealtime(0xf8, 103, 1);
  manager.sendRealtime(0xfa, 105, 4);
  manager.sendRealtime(0xfc, 106);
  const seen = [];
  const detach = manager.setInputConsumer(
    (m) => m.type === "sysex" && m.port === 0,
  );
  manager.on("midiMessage", (m) => seen.push(m.type));
  send("module", [0xf0, 0x7d, 4, 0xf7]);
  send("module", [0xf8]);
  send("module", [0x91, 42, 87]);
  detach();
  send("module", [0xf0, 0x7d, 5, 0xf7]);
  assert.deepEqual(seen, ["clock", "note_on", "sysex"]);
  assert.deepEqual(outputs, [
    ["drum", [0xf2, 127, 127], 101],
    ["drum", [0xf8], 103],
    ["bass", [0xfc], 106],
    ["bass", [0x91, 42, 87], undefined],
    ["bass", [0xf0, 0x7d, 5, 0xf7], undefined],
  ]);
  manager.destroy();
});

test("denied SysEx access retains normal input and blocks raw, playback and thru dumps", async (t) => {
  const { outputs, requests, send, saved } = devices(t);
  const manager = new MidiManager();
  await manager.init();
  manager.selectInput("keys");
  manager.selectOutput("bass");
  manager.toggleMidiThru();
  await manager.toggleSysex();
  assert.deepEqual(requests, [false, true, false]);
  assert.equal(manager.sysexEnabled, false);
  assert.equal(manager.initialized, true);
  assert.equal(saved.get("notator_midi_sysex"), "false");
  const dump = [0xf0, 0x7d, 1, 0xf7];
  assert.equal(manager.sendRaw(dump), false);
  manager.getMidiOutputForEngine().send(dump);
  send("keys", dump);
  send("keys", [0xb1, 7, 43]);
  assert.deepEqual(outputs, [["bass", [0xb1, 7, 43], undefined]]);
  manager.destroy();
});
