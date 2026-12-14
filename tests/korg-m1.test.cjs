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

test("an M1 edit buffer exposes the two pitches, delay, amp and filter stages in the bank and audition", async () => {
  const { input } = require("../tools/oracle/korg-voices321.cjs");
  const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
  const { M1BankPanel } = require("../components/tracks/M1BankPanel.tsx");
  const { m1Audition } = require("../lib/midi/korg-m1.ts");
  const probe = await input(18, 2);
  const d = await openSonDocument(probe.bytes);
  try {
    const s = d.songData(),
      [library] = m1Libraries(s.korgM1);
    const [part] = probe.profiles(s);
    assert.deepEqual(
      part.layers.map((l) => [l.gm, l.level, l.shift, l.cents, l.delayMs]),
      [
        [39, 60, -12, 0, 0],
        [36, 53, 18, -25, 6],
      ],
    );
    const html = renderToStaticMarkup(
      createElement(M1BankPanel, {
        library,
        actions: { stage() {}, listen() {} },
      }),
    );
    for (const text of [
      "Hear M1 oscillator 1",
      "Hear M1 oscillator 2",
      "Envelope settings",
      "Aftertouch and modulation",
      "Time by stage",
      "Pitch velocity",
      "Cutoff 66",
      "-25¢",
      "PCM 18 + 68",
    ])
      assert(html.includes(text), text);
    const p = library.programs[0];
    p.oscillators[0].level = 0;
    assert.deepEqual(
      m1Audition(library, "program", 0).parts[0].layers.map((l) => l.m1.number),
      [2],
    );
    p.oscillators[1].amp.fill(0);
    assert.match(m1Audition(library, "program", 0).warnings[0], /no audible/);
    p.oscillators = null;
    const basic = m1Audition(library, "program", 0);
    assert.match(basic.warnings[0], /unknown oscillator/);
    assert.equal(basic.parts[0].layers.length, 2);
    assert.deepEqual(Buffer.from(d.toBytes()), probe.bytes);
  } finally {
    d.close();
  }
});

test("M1 attack and release time masks have independent switches, polarity and key centers", () => {
  const { m1Times, m1Dynamics } = require("../lib/midi/m1-voice.ts");
  const o = {
    amp: [36, 99, 36, 72, 36, 64, 36],
    center: 60,
    timeKey: 99,
    timeVelocity: 99,
    keyMask: 0x23,
    velocityMask: 0x8c,
    velocity: 99,
    keyTrack: 0,
  };
  assert.deepEqual(m1Times(o, 60, 64), [0.032, 0.032, 0.032, 0.032]);
  assert.deepEqual(m1Times(o, 120, 127), [0.008, 0.128, 0.008, 0.128]);
  assert.deepEqual(m1Times(o, 0, 1), [0.128, 0.008, 0.128, 0.008]);
  const filter = {
    ...o,
    filter: [...o.amp, -40],
    filterCenter: 50,
    filterTimeKey: 99,
    filterTimeVelocity: 99,
    filterKeyMask: 0x13,
    filterVelocityMask: 0x4c,
  };
  assert.deepEqual(
    m1Times(filter, 110, 127, true),
    [0.128, 0.008, 0.128, 0.008],
  );
  assert.deepEqual(m1Times(filter, 50, 64, true), [0.032, 0.032, 0.032, 0.032]);
  assert.deepEqual(
    [1, 127].map((v) => m1Dynamics(o, 60, v)),
    [0, 1],
  );
  assert.deepEqual(
    [1, 127].map((v) => m1Dynamics({ ...o, velocity: -99 }, 60, v)),
    [1, 0],
  );
  assert.equal(m1Dynamics({ ...o, keyTrack: 99 }, 24, 127), 0.5);
});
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

test("manual auditions keep M1 dual oscillators, layers and velocity splits on the correct receive channel", () => {
  const { m1Audition, m1Libraries } = require("../lib/midi/korg-m1.ts");
  const [lib] = m1Libraries(setup());
  const [a, b] = lib.combinations[1].parts;
  lib.global.transpose = 2;
  lib.global.tune = -6;
  a.transpose = 3;
  a.maxVelocity = 60;
  b.program = 2;
  b.minVelocity = 61;
  lib.programs[0] = {
    ...lib.programs[0],
    mode: 1,
    second: 31,
    secondOctave: -1,
  };
  const snap = structuredClone(lib);
  const one = m1Audition(lib, "program", 0, 5, 12);
  assert.deepEqual(
    one.parts[0].layers.map((l) => [l.gm, l.shift, l.cents]),
    [
      [81, 2, -6],
      [48, -10, -6],
    ],
  );
  assert.equal(one.parts[0].layers[0].level, 64);
  const multi = m1Audition(lib, "combination", 1, 3, 8);
  assert.equal(multi.multi, true);
  assert.deepEqual(
    multi.parts.map((p) => [p.port, p.channel]),
    [
      [3, 1],
      [3, 2],
    ],
  );
  assert.deepEqual(
    multi.parts.map((p) => p.layers.length),
    [2, 1],
  );
  assert.deepEqual(lib, snap);
  for (const kind of [1, 2, 3]) {
    lib.combinations[1].kind = kind;
    const { parts, multi, warnings } = m1Audition(lib, "combination", 1, 3, 8);
    assert.deepEqual(warnings, []);
    assert.equal(multi, false);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].channel, 8);
    assert.deepEqual(
      parts[0].layers.map((l) => [
        l.shift,
        l.cents,
        l.minVelocity,
        l.maxVelocity,
      ]),
      [
        [5, -8, 1, 60],
        [-7, -8, 1, 60],
        [2, -8, 61, 127],
      ],
    );
  }
  b.program = 102;
  const partial = m1Audition(lib, "combination", 1);
  assert.match(partial.warnings[0], /card/);
  assert.equal(partial.parts[0].layers.length, 2);
  lib.card = true;
  const card = m1Audition(lib, "combination", 1);
  assert.match(card.warnings[0], /internal/);
  assert.deepEqual(
    card.parts[0].layers.map((l) => l.gm),
    [66],
  );
  lib.programs[2].sound = 180;
  assert.equal(m1Audition(lib, "program", 2).parts.length, 0);
  assert.equal(m1Audition(lib, "combination", 1).parts.length, 0);
});
test("manual drum zones honor source octave, pitch, silent regions, levels and missing cards", () => {
  const { m1Audition, m1Libraries } = require("../lib/midi/korg-m1.ts");
  const [lib] = m1Libraries(setup());
  const zones = lib.global.kits[0];
  zones.push(
    { ...zones[0], instrument: 11, key: 27, tune: -3, pan: 10 },
    { ...zones[0], key: 31, level: -99 },
    { ...zones[0], key: 33, instrument: 150 },
  );
  const direct = m1Audition(lib, "kit", 0);
  assert.match(direct.warnings[0], /external PCM/);
  const { auditionLayers } = require("../lib/midi/device-profile.ts");
  const audition = direct.parts[0].layers;
  assert.deepEqual(
    auditionLayers(audition)
      .slice(0, 2)
      .map((p) => p.note),
    [24, 27],
  );
  assert.deepEqual(
    auditionLayers(audition, 25).map((p) => p.note),
    [25],
  );
  assert.deepEqual(auditionLayers(audition, 30), []);
  const hi = direct.parts[0].layers.at(-1);
  assert.deepEqual(
    [hi.low, hi.high, hi.drumKey, hi.group, hi.cents, hi.pan],
    [27, 27, 42, 1, -30, 127],
  );
  const prog = m1Audition(lib, "program", 1);
  const layers = prog.parts[0].layers;
  assert.equal(layers.at(-1).low, 39);
  assert.equal(layers.find((l) => l.low === 36).cents, 50);
  assert.equal(layers.find((l) => l.low === 35).cents, -50);
  assert.equal(layers.find((l) => l.low === 36).drumKey, 36);
  assert.equal(
    layers.find((l) => l.low === 11),
    undefined,
  );
  delete lib.global;
  assert.equal(m1Audition(lib, "program", 1).parts.length, 0);
});
