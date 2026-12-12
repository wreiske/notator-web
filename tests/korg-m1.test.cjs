const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { m1Libraries, m1Triggers, m1Voice } = require("../lib/midi/korg-m1.ts");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const {
  localVoice,
  mappedChannels,
  setSound,
} = require("../lib/midi/channel-map.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");
const {
  DeviceSetupPanel,
} = require("../components/tracks/DeviceSetupPanel.tsx");
function setup() {
  const parts = [1, 2].map((channel, index) => ({
    channel,
    index,
    program: index,
    level: 88,
    detune: -2,
    pan: 5,
    transpose: 0,
    low: 0,
    high: 127,
    minVelocity: 1,
    maxVelocity: 127,
    programChanges: true,
  }));
  const memory = {
    globalChannel: 0,
    card: false,
    buffer: false,
    programs: [
      { name: "Solo", mode: 0, sound: 91, octave: 0 },
      { name: "Beat", mode: 2, sound: 0, octave: -1 },
      { name: "Sax", mode: 0, sound: 34, octave: 0 },
    ],
    combinations: [
      { name: "First", kind: 4, parts },
      { name: "Test Combi", kind: 4, parts },
      { name: "Last", kind: 4, parts },
    ],
    global: {
      tune: 0,
      transpose: 0,
      kits: [[{ key: 24, pan: 5, tune: 5, level: 0, decay: 0, instrument: 1 }]],
    },
  };
  return {
    banks: [{ port: 0, slot: 32, memory }],
    warnings: [],
    timeline: [
      { port: 0, slot: 32, fileTick: 0, change: { kind: "load", index: 0 } },
      {
        port: 0,
        slot: 33,
        fileTick: 1,
        change: { kind: "mode", channel: 0, mode: 0 },
      },
      {
        port: 0,
        slot: 34,
        fileTick: 2,
        change: { kind: "program", channel: 0, program: 1 },
      },
      {
        port: 0,
        slot: 35,
        fileTick: 3,
        change: { kind: "program", channel: 1, program: 2 },
      },
    ],
  };
}
function song() {
  const track = (channel, events) => ({
    channel,
    trackIndex: channel,
    slot: 32 + channel,
    name: "",
    events,
    params: { port: 0 },
  });
  const on = { type: "note_on", note: 36, velocity: 99, tick: 4 };
  const tracks = [
    track(0, [
      { type: "sysex", tick: 1, data: [240, 66, 48, 25, 78, 0, 16, 247] },
      { type: "hardware", tick: 2, message: { kind: "rmg", bytes: [192, 1] } },
    ]),
    track(1, [{ type: "program_change", tick: 3, program: 2 }, on]),
    track(2, [on]),
  ];
  return {
    korgM1: setup(),
    patterns: [{ index: 1, tracks }],
    activePatternIndex: 1,
    tracks,
    arrangement: [],
    instrumentNames: [],
    channelConfig: {
      programs: Array(16).fill(0),
      channels: Array.from({ length: 16 }, (_, i) => i),
      pans: Array(16).fill(64),
      volumes: Array(16).fill(100),
    },
  };
}
test("an enabled M1 combination is selected by the global RMG program, without rewriting hardware or export channels", () => {
  const source = song();
  const before = structuredClone(source);
  const result = suggestOpeningMap(source);
  assert.deepEqual(source, before);
  const { map, setup } = result;
  assert.equal(setup.m1[0].selected, 1);
  assert.deepEqual(setup.channels[0].programs, [1]);
  assert.deepEqual(mappedChannels(map), [1, 2]);
  assert.equal(localVoice(map, 1).gm, 81);
  assert.equal(localVoice(map, 1, 1), undefined);
  assert.equal(localVoice(map, 2).drum, true);
  assert.deepEqual([...map.overrides], []);
  assert.deepEqual(map.config, source.channelConfig);
  assert.equal(map.profiles[0].m1.voices[2].gm, 66);
  assert.equal(map.profiles[1].triggers.at(-1).note, 36);
  assert.deepEqual(mappedChannels({ ...map, useProfiles: false }), []);
  assert.equal(
    localVoice(setSound(map, 1, 13, source.channelConfig), 1),
    undefined,
  );
  const markup = renderToStaticMarkup(
    createElement(DeviceSetupPanel, { setup }),
  );
  assert.match(markup, /Selected I01/);
  assert.match(markup, /Test Combi/);
  assert.match(markup, /Search saved M1 sounds/);
});
test("backups, ambiguous selections, duplicate banks and card patches do not become live parts", () => {
  for (const change of [
    (s) => s.timeline.shift(),
    (s) => s.timeline.splice(1, 1),
    (s) => (s.timeline[2].port = 1),
    (s) => (s.timeline[2].change.channel = 2),
    (s) =>
      s.timeline.push({
        port: 0,
        change: { kind: "program", channel: 0, program: 0 },
      }),
    (s) => s.banks.push(s.banks[0]),
    (s) => (s.banks[0].memory.card = true),
    (s) => (s.banks[0].memory.buffer = true),
    (s) => s.warnings.push("Invalid data"),
  ]) {
    const s = setup();
    change(s);
    assert.ok(m1Libraries(s).every((lib) => lib.parts.length === 0));
  }
  assert.equal(
    m1Voice({ name: "Card", mode: 0, sound: 106, octave: 0 }, 6),
    null,
  );
  const s = song();
  s.korgM1.banks[0].memory.programs[0].sound = 106;
  assert.equal(analyzeDeviceSetup(s).channels[1].profile, undefined);
});
test("M1 drums fill downward until another root, with octave, pitch and choke mapping", () => {
  const kit = [
    { key: 24, instrument: 1, tune: 5, level: 0, pan: 5 },
    { key: 31, instrument: 4, tune: 0, level: 0, pan: 5 },
    { key: 41, instrument: 11, tune: -10, level: 0, pan: 0 },
  ];
  const pads = m1Triggers(kit, -12);
  const at = (n) => pads.find((p) => p.note === n);
  assert.equal(at(36).gm, 36);
  assert.equal(at(36).pitch, 0.5);
  assert.equal(at(37).gm, 38);
  assert.equal(at(37).pitch, -6);
  assert.equal(at(53).group, 1);
  assert.equal(at(53).pitch, -1);
  assert.equal(at(53).pan, 1);
  assert.equal(at(54), undefined);
});
