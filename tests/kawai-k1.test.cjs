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
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  K1BankPanel,
  CompanionBank,
} = require("../components/tracks/K1BankPanel.tsx");
const {
  k1Slot,
  k1Libraries,
  k1Parts,
  k1DelayMs,
} = require("../lib/midi/kawai-k1.ts");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const {
  localVoice,
  stageLocalParts,
  mappedChannels,
  songMap,
} = require("../lib/midi/channel-map.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");
const { readSetupFile } = require("../lib/midi/setup-file.ts");
function message(number, name, channel = 0) {
  const p = Buffer.alloc(number < 64 ? 87 : 75);
  p.set(Buffer.from(name.padEnd(10)));
  p[10] = 100;
  if (number < 64) {
    p[22] = 2;
    p[23] = 50;
    p[27] = 84;
    p[31] = 96;
    p[35] = 3;
    p[39] = 100;
  } else {
    p.set([1, 2, 2, 1, 1], 11);
    p.set([0, 60, 70, 12, 13], 19);
    p.set([59, 127, 90, 77, 77], 27);
    p.set([16, 32, 0x42, 17, 16], 35);
    p.set([64, 80, 32, 64, 0], 43);
    p.set([36, 24, 20], 51);
    p.set([50, 51, 49], 59);
    p.set([99, 88, 77, 66, 55], 67);
  }
  return Buffer.from([
    240,
    64,
    channel,
    32,
    0,
    3,
    0,
    number,
    ...p,
    p.reduce((a, b) => a + b, 165) & 127,
    247,
  ]);
}
function packets() {
  return [message(1, "Bass"), message(2, "Brass"), message(76, "Dance")];
}
async function setup(t) {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setArrangeMode(false);
  d.createTrack(1, 0);
  packets().forEach((p, i) => d.addSysexPacket(1, 0, i, p));
  d.insertEvent(1, 0, 12, 5, 108, 0, 0);
  d.setTrackNotes(1, 0, [{ start: 10, end: 80, key: 64, velocity: 80 }]);
  return d;
}
test("K1 Multi selects a split and velocity layers without a GM program override", async (t) => {
  const d = await setup(t);
  const song = d.songData(),
    bytes = d.toBytes(),
    a = analyzeDeviceSetup(song);
  assert.deepEqual(a.warnings, []);
  assert.equal(a.k1.length, 1);
  assert.equal(a.k1[0].selected, 76);
  const plan = suggestOpeningMap(song);
  assert.ok(plan);
  assert.deepEqual(mappedChannels(plan.map), [0]);
  assert.equal(localVoice(plan.map, 0).name, "Dance");
  assert.equal(plan.map.overrides.size, 0);
  assert.equal(plan.map.config.programs[0], song.channelConfig.programs[0]);
  const layers = plan.map.profiles[0].layers;
  assert.deepEqual(
    layers.map((v) => [
      v.gm,
      v.low,
      v.high,
      v.minVelocity,
      v.maxVelocity,
      v.shift,
      v.cents,
      v.pan,
    ]),
    [
      [33, 0, 59, 1, 127, 12, 0, 64],
      [61, 60, 127, 1, 63, 0, 2, 1],
      [61, 70, 90, 64, 127, -4, -2, 127],
    ],
  );
  assert.deepEqual(d.toBytes(), bytes);
  const text = renderToStaticMarkup(
    createElement(K1BankPanel, { library: a.k1[0], stage() {}, listen() {} }),
  );
  assert.match(text, /Dance/);
  assert.match(text, /Brass/);
  assert.match(text, /Multi B-5/);
  assert.match(text, /Layer K1 sources/);
});

test("K1 source tuning, fixed key, and key/velocity scaling survive a Multi assignment", async (t) => {
  const d = await setup(t);
  const { k1Gain, k1EnvelopeTime } = require("../lib/midi/k1-voice.ts");
  const [bank] = k1Libraries(d.songData().kawaiK1);
  const section = bank.multis[0].sections[1];
  const active = bank.singles.find((v) => v.number === section.single);
  const source = {
    ...active.sources[0],
    wave: 1,
    coarse: 7,
    fine: 25,
    sustain: 78,
    velocityLevel: 50,
    velocityCurve: 1,
    keyLevel: 0,
    attack: 35,
    delay: 39,
  };
  active.sources = [
    source,
    {
      ...source,
      wave: 45,
      keyTrack: false,
      coarse: 0,
      fixed: 84,
      fine: -50,
      velocityLevel: -50,
      level: 50,
    },
    { ...source, muted: true },
    { ...source, level: 0 },
  ];
  const single = k1Parts(bank, active, 4, "sources").parts[0].profile.layers;
  assert.equal(single.length, 2);
  assert.equal(single[0].k1.oscillator, "sine");
  assert.deepEqual(
    single.map((x) => [x.fixed, x.shift, x.cents, x.delayMs, x.k1.source]),
    [
      [undefined, 7, 50, 226, 1],
      [60, 0, -100, 226, 2],
    ],
  );
  assert.equal(single[0].k1.attack, k1EnvelopeTime(35));
  assert.equal(single[0].k1.sustain, 0.78);
  assert(
    single[0].level > single[1].level &&
      single[0].level + single[1].level <= 128,
  );
  assert.equal(k1Gain(single[0].k1, 65, 127), 1);
  assert.equal(k1Gain(single[1].k1, 65, 127), 0);
  const multi = {
    ...bank.multis[0],
    sections: [{ ...section, transpose: 12, tune: 50 }],
  };
  const [a, b] = k1Parts(bank, multi, 4, "sources").parts[0].profile.layers;
  assert.deepEqual(
    [a.low, a.high, a.minVelocity, a.maxVelocity, a.shift, a.cents],
    [60, 127, 1, 63, 19, 150],
  );
  assert.deepEqual([b.fixed, b.cents], [60, 0]);
  active.keyCurve = 5;
  active.sources[0].keyLevel = 50;
  active.sources[1].keyLevel = -50;
  const layers = k1Parts(bank, active, 0, "sources").parts[0].profile.layers;
  assert.deepEqual(
    layers.map((l) => [l.low, l.high]),
    [
      [66, 127],
      [0, 65],
    ],
  );
  assert.equal(k1Gain(layers[0].k1, 65, 127), 0);
  assert.equal(k1Gain(layers[0].k1, 66, 127), 1);
  for (const v of layers)
    for (let velocityCurve = 1; velocityCurve <= 8; velocityCurve++) {
      for (let vel = 1; vel < 128; vel++) {
        const value = k1Gain({ ...v.k1, velocityCurve }, vel, vel);
        assert(value >= 0 && value <= 1);
      }
    }
  const times = Array.from({ length: 101 }, (_, i) => k1EnvelopeTime(i));
  assert(times.every((v, i) => v > 0 && (!i || v > times[i - 1])));
});
test("K1 source mode follows the wave number even when a patch is named Piano", async (t) => {
  const d = await setup(t);
  const [bank] = k1Libraries(d.songData().kawaiK1);
  const p = bank.singles[0];
  p.name = "Piano";
  const byWave = new Map();
  for (let wave = 1; wave <= 256; wave++) {
    p.sources[0].wave = wave;
    const plan = k1Parts(bank, p, 0, "sources");
    if (wave >= 243 && wave <= 250) {
      assert.deepEqual(plan.missing, [0]);
      continue;
    }
    const [l] = plan.parts[0].profile.layers;
    assert.equal(l.k1.wave, wave);
    assert(Number.isInteger(l.gm) && l.gm >= 0 && l.gm <= 127);
    byWave.set(wave, l.k1.oscillator ?? l.drumKey ?? l.gm);
  }
  assert.equal(byWave.size, 248);
  for (const [w, expected] of [
    [13, "sine"],
    [14, "sawtooth"],
    [39, "triangle"],
    [72, 17],
    [98, 6],
    [129, 114],
    [138, 16],
    [176, 104],
    [203, 12],
    [205, 36],
    [223, 48],
    [239, "noise"],
  ]) {
    assert.equal(byWave.get(w), expected);
  }
});

test("K1 memory writes do not select patches and competing assignments stay unresolved", async (t) => {
  const d = await setup(t),
    { kawaiK1: source } = d.songData();
  for (const change of [
    (s) => s.timeline.pop(),
    (s) => {
      s.timeline.at(-1).port = 3;
    },
    (s) =>
      s.timeline.push({
        port: 0,
        change: { kind: "program", channel: 0, program: 3 },
      }),
    (s) => s.banks.splice(0, 1),
    (s) =>
      s.banks.push({
        ...s.banks[0],
        memory: { ...s.banks[0].memory, external: true },
      }),
    (s) => s.warnings.push("Incomplete"),
  ]) {
    const s = structuredClone(source);
    change(s);
    assert.ok(k1Libraries(s).every((lib) => !lib.parts.length));
  }
  const p = structuredClone(source);
  p.banks[2].memory.multis[0].sections[0].channel = 3;
  p.timeline.push({
    port: 0,
    change: { kind: "program", channel: 3, program: 2 },
  });
  assert.deepEqual(
    k1Libraries(p)[0].parts.map((p) => p.channel),
    [0],
  );
});
test("K1 companion files use a temporary document, validate checksums and never write to the song", async (t) => {
  const d = await openSonDocument(
    readFileSync(
      join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"),
    ),
  );
  t.after(() => d.close());
  const bytes = d.toBytes();
  const s = d.songData(),
    a = analyzeDeviceSetup(s);
  assert.equal(a.k1, undefined);
  assert.equal(s.kawaiK1, undefined);
  assert.match(
    renderToStaticMarkup(
      createElement(CompanionBank, { setup: a, stage() {}, listen() {} }),
    ),
    /Multi B-5/,
  );
  assert.equal(k1Slot(108), k1Slot(76));
  const file = Buffer.concat(packets());
  const {
    k1: [lib],
  } = await readSetupFile(file);
  assert.equal(lib.singles.length, 2);
  assert.equal(lib.multis.length, 1);
  const staged = k1Parts(lib, lib.multis[0]).parts.map((p) => ({
    ...p.profile,
    channel: p.channel,
    port: 2,
  }));
  const map = stageLocalParts(
    songMap(s.channelConfig),
    staged,
    s.channelConfig,
  );
  assert.equal(localVoice(map, 0, 0), undefined);
  assert.equal(localVoice(map, 0, 2).name, "Dance");
  assert.ok(map.manual.has(32));
  assert.ok(!map.manual.has(0));
  assert.equal(map.overrides.size, 0);
  assert.deepEqual(d.toBytes(), bytes);
  file[20] ^= 1;
  await assert.rejects(readSetupFile(file), /checksum/);
  await assert.rejects(readSetupFile(file.subarray(0, -1)), /complete SysEx/);
  await assert.rejects(
    readSetupFile(Uint8Array.from([240, 1, 0x90, 247])),
    /complete SysEx/,
  );
  await assert.rejects(readSetupFile(new Uint8Array(2097153)), /2 MB/);
});
test(
  "factory bank from MIDI and SysEx agrees and exposes the K1 drum split",
  { skip: !process.env.SON_K1_FACTORY },
  async () => {
    const mid = readFileSync(process.env.SON_K1_FACTORY);
    const {
      k1: [bank],
    } = await readSetupFile(mid);
    const raw = [];
    for (let i = 0; i < mid.length; i++) {
      if (mid[i] !== 240) continue;
      let j = i + 1;
      while (mid[j++] & 128) {}
      const end = mid.indexOf(247, j);
      assert.ok(end > j);
      raw.push(240, ...mid.subarray(j, end + 1));
      i = end;
    }
    const {
      k1: [syx],
    } = await readSetupFile(Uint8Array.from(raw));
    assert.deepEqual(syx, bank);
    assert.equal(bank.singles.length, 64);
    assert.equal(bank.multis.length, 32);
    const all = [...bank.singles, ...bank.multis].flatMap((p) => {
      const { parts, missing } = k1Parts(bank, p, 0, "sources");
      assert.deepEqual(missing, []);
      return parts;
    });
    assert.equal(all.length, 134);
    assert(
      all.every((p) => p.profile.layers.every((l) => l.k1 && l.level > 0)),
    );
    assert.equal(all.slice(0, 64).flatMap((p) => p.profile.layers).length, 239);
    const split = k1Parts(bank, bank.multis[12]);
    assert.deepEqual(
      split.parts[0].profile.layers.map((l) => [l.low, l.high, l.gm]),
      [
        [60, 127, 4],
        [60, 127, 61],
        [0, 59, 38],
      ],
    );
    const zones = k1Parts(bank, bank.singles[61]).parts[0].profile.layers;
    assert.deepEqual(
      zones.map((v) => [v.low, v.high, v.drumKey]),
      [
        [0, 65, 36],
        [66, 127, 38],
      ],
    );
    assert.ok(bank.multis.every((p) => k1Parts(bank, p).parts.length > 0));
    assert.deepEqual(
      bank.singles
        .filter((p) => !k1Parts(bank, p).parts.length)
        .map((p) => p.number),
      [],
    );
    const beat = k1Parts(bank, bank.singles[7]).parts[0].profile.layers;
    assert.deepEqual(
      beat.map((l) => [l.drumKey, l.delayMs, l.level, l.bendUp, l.assignment]),
      [
        [36, 0, 99, 3, "poly1"],
        [42, 226, 126, 3, "poly1"],
        [38, 480, 126, 3, "poly1"],
        [42, 703, 126, 3, "poly1"],
      ],
    );
    assert.equal(
      bank.multis.flatMap((p) => k1Parts(bank, p).missing).length,
      0,
    );
  },
);

test("Delayed percussion • preserve both strikes and hold preview through the last active layer", () => {
  const { auditionLayers } = require("../lib/midi/device-profile.ts");
  const delays = Array.from({ length: 101 }, (_, i) => k1DelayMs(i));
  assert.deepEqual(
    [delays[0], delays[39], delays[55], delays[61], delays[100]],
    [0, 226, 480, 703, 15000],
  );
  assert.equal(
    delays.every((v, i) => !i || v > delays[i - 1]),
    true,
  );
  const source = (wave, delay, level = 100) => ({
    wave,
    delay,
    level,
    sustain: 0,
    muted: false,
  });
  const p = {
    name: "Drum roll",
    number: 5,
    poly: 1,
    bend: 2,
    level: 100,
    keyCurve: 1,
    sources: [
      source(206, 61),
      source(206, 0),
      source(206, 0, 20),
      { ...source(207, 100), muted: true },
    ],
  };
  const { parts } = k1Parts({ channel: 2 }, p);
  const layers = parts[0].profile.layers;
  assert.deepEqual(
    layers.map((l) => [l.drumKey, l.delayMs, l.level]),
    [
      [38, 0, 127],
      [38, 703, 127],
    ],
  );
  const presses = auditionLayers([
    ...layers,
    { ...layers[0], delayMs: 4000, low: 67 },
  ]);
  assert.deepEqual(
    presses.map((v) => [
      v.note,
      Math.round(v.offset * 1000),
      Math.round(v.duration * 1000),
    ]),
    [
      [60, 0, 1013],
      [67, 1063, 4310],
    ],
  );
  const text = renderToStaticMarkup(
    createElement(K1BankPanel, {
      library: { singles: [p], multis: [], channel: 2, port: 0 },
      listen() {},
      stage() {},
    }),
  );
  assert.match(text, /703 ms/);
  assert.match(text, /Snare/);
  assert.match(text, /Poly 2/);
  assert.equal(
    k1Parts({ channel: 0 }, { ...p, sources: [source(249, 61)] }).parts.length,
    0,
  );
});

test("K1 AM is local to one Multi section and requires two overlapping sources", () => {
  const source = {
    wave: 1,
    level: 90,
    keyTrack: true,
    coarse: 0,
    fine: 0,
    attack: 0,
    decay: 0,
    sustain: 100,
    release: 0,
    delay: 0,
    velocityLevel: 0,
    velocityCurve: 1,
    keyLevel: 0,
  };
  const p = {
    level: 100,
    number: 1,
    keyCurve: 5,
    modulation: [1, 2],
    sources: [source, { ...source, keyLevel: 50 }, source, source],
  };
  const s = {
    single: 1,
    poly: 0,
    mode: 1,
    level: 100,
    transpose: 0,
    tune: 0,
    output: 1,
    channel: 0,
    low: 0,
    high: 127,
  };
  const lib = { channel: 0, singles: [p] };
  const layers = k1Parts(
    lib,
    { number: 64, level: 100, sections: [s, s, { ...s, high: 65 }] },
    0,
    "sources",
  ).parts[0].profile.layers;
  assert.deepEqual(
    layers.map((l) => l.k1.am?.pair),
    [0, 0, 1, 1, 2, 2, 3, 3, undefined, 5, 5],
  );
  for (const modulation of [[0, 0], [3, 3], undefined]) {
    const layers = k1Parts(lib, { ...p, modulation }, 0, "sources").parts[0]
      .profile.layers;
    assert(layers.every((l) => !l.k1.am));
  }
  const split = { ...p, sources: [{ ...source, keyLevel: -50 }, p.sources[1]] };
  assert(
    k1Parts(lib, split, 0, "sources").parts[0].profile.layers.every(
      (l) => !l.k1.am,
    ),
  );
});

test("K1 saw and square sources keep distinct spectra and share only within an audio context", () => {
  const { k1Wave, k1Oscillator } = require("../lib/midi/k1-voice.ts");
  let built = 0;
  const context = () => ({
    createOscillator: () => ({
      frequency: {
        setValueAtTime(hz) {
          assert(hz === 440 || hz === 7040);
        },
      },
      setPeriodicWave(value) {
        this.shape = value;
      },
    }),
    createPeriodicWave(cos, sin) {
      built++;
      assert(cos.every((v) => v === 0));
      return sin;
    },
  });
  const get = (ctx, wave) =>
    k1Wave(ctx, { wave, oscillator: k1Oscillator(wave) }, 69, 0);
  const ctx = context();
  const shapes = new Set();
  for (let wave = 14; wave <= 39; wave++) {
    const v = get(ctx, wave).shape;
    assert.equal(v, get(ctx, wave).shape);
    assert.equal(v[1], 1);
    assert.equal(v[0], 0);
    assert(v.every((x) => Number.isFinite(x) && x >= 0));
    if (wave >= 33 && wave !== 38) assert(v.every((x, k) => k % 2 || x === 0));
    if ([16, 20, 24].includes(wave)) assert(v[2] > 1);
    shapes.add([...v].map((x) => x.toFixed(3)).join(","));
  }
  assert.equal(shapes.size, 26);
  assert.equal(built, 26);
  assert.notEqual(get(ctx, 20).shape, get(context(), 20).shape);
  assert.equal(built, 27);
  assert.equal(
    get({ createOscillator: ctx.createOscillator }, 20).type,
    "sawtooth",
  );
  assert.equal(get(ctx, 13).type, "sine");
});
