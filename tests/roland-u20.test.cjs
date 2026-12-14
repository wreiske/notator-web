const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { File } = require("node:buffer");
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
const { U20BankPanel } = require("../components/tracks/U20BankPanel.tsx");
const { CompanionBank } = require("../components/tracks/K1BankPanel.tsx");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");
const {
  readSetupFile,
  readCompanionFiles,
} = require("../lib/midi/setup-file.ts");
const {
  u20Patch,
  u20Timbre,
  u20Parts,
  u20Libraries,
  rhythmLayer,
  silentKey,
} = require("../lib/midi/roland-u20.ts");
const {
  stageLocalParts,
  songMap,
  localVoice,
} = require("../lib/midi/channel-map.ts");
const { area, blocks, packets } = require("./roland-u20-fixture.cjs");
async function setup(t, options = {}, programs = [2]) {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setArrangeMode(false);
  d.createTrack(1, 0);
  packets(options).forEach((p, i) => d.addSysexPacket(1, 0, i, p));
  programs.forEach((pc, i) => d.insertEvent(1, 0, 12, 16 + i, pc, 0, 0));
  d.setTrackNotes(1, 0, [
    { start: 20, end: 45, key: 40, velocity: 90 },
    { start: 50, end: 88, key: 63, velocity: 89 },
  ]);
  return d;
}
test("Roland control channel selects a layered bank without rewriting MIDI or song bytes", async (t) => {
  const d = await setup(t);
  const song = d.songData(),
    before = d.toBytes();
  const baseline = d.exportMidi("Set", song.channelConfig, []);
  const a = analyzeDeviceSetup(song);
  assert.deepEqual(a.warnings, []);
  const [lib] = a.u20;
  assert.equal(lib.unit, 17);
  assert.equal(lib.selected, 2);
  assert.equal(lib.setup.receiveTimbre, false);
  assert.equal(a.channels[0].profile.name, "Night Set");
  const plan = suggestOpeningMap(song);
  assert.ok(plan);
  const map = plan.map;
  assert.equal(localVoice(map, 0, 0).name, "Night Set");
  assert.equal(map.overrides.size, 0);
  assert.deepEqual(
    map.profiles[0].layers.map((v) => [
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
      [33, 0, 59, 1, 127, -12, -4, 64],
      [60, 60, 127, 32, 111, 0, 5, 1],
    ],
  );
  assert.deepEqual(
    d.exportMidi("Set", map.config, [...map.overrides]),
    baseline,
  );
  assert.deepEqual(d.toBytes(), before);
  const html = renderToStaticMarkup(
    createElement(U20BankPanel, { library: lib, stage() {}, listen() {} }),
  );
  for (const word of [
    "Night Set",
    "I-13",
    "Low End",
    "Horns",
    "SN-U110-06",
    "32–111",
  ])
    assert.ok(html.includes(word), word);
});
test("Temporary patches, control mode, card slots and ambiguous changes stay distinct", async (t) => {
  const doc = await setup(t, { temp: true, control: false }, []);
  const a = analyzeDeviceSetup(doc.songData());
  assert.deepEqual(a.warnings, []);
  assert.equal(a.u20[0].selected, 128);
  assert.equal(a.channels[0].profile.layers.length, 2);
  const card = await setup(t, { card: true }, [66]);
  assert.equal(
    analyzeDeviceSetup(card.songData()).channels[0].profile.layers[1].gm,
    60,
  );
  assert.equal(u20Patch(66), "C-13");
  assert.equal(u20Timbre(194), "C-B13");
  for (const [options, programs] of [
    [{ control: false }, [2]],
    [{}, [2, 5]],
    [{}, []],
    [{ temp: true, control: false }, [44]],
  ]) {
    const x = await setup(t, options, programs),
      s = analyzeDeviceSetup(x.songData());
    assert.equal(s.channels[0].profile, undefined);
    assert.ok(s.u20[0].reason);
  }
  const s = card.songData().rolandU20;
  s.libraries[0].completePlayback = false;
  assert.equal(u20Libraries(s)[0].parts.length, 0);
});
test("DEADNITE offers a slot hint only, then reads separate sound & timbre files together", async (t) => {
  const d = await openSonDocument(
    readFileSync(
      join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"),
    ),
  );
  t.after(() => d.close());
  const initial = d.toBytes(),
    song = d.songData(),
    a = analyzeDeviceSetup(song);
  assert.equal(a.u20, undefined);
  const html = renderToStaticMarkup(
    createElement(CompanionBank, { setup: a, stage() {}, listen() {} }),
  );
  assert.match(html, /U-20 I-13\?/);
  assert.equal(a.channels[10].program, null);
  const p = packets();
  const files = p.map((bytes, i) => new File([bytes], i + ".syx"));
  const {
    u20: [lib],
  } = await readCompanionFiles(files.reverse());
  assert.equal(lib.selected, undefined);
  const parts = u20Parts(lib, lib.patches[0]).parts.map((v) => ({
    ...v.profile,
    channel: v.channel,
    port: 2,
  }));
  const cfg = song.channelConfig;
  const map = stageLocalParts(songMap(cfg), parts, cfg);
  assert.equal(localVoice(map, 0, 2).name, "Night Set");
  assert.equal(localVoice(map, 0, 0), undefined);
  assert.deepEqual(
    d.exportMidi("DEADNITE", map.config, [...map.overrides]),
    d.exportMidi("DEADNITE", cfg, []),
  );
  assert.deepEqual(d.toBytes(), initial);
  await assert.rejects(
    readCompanionFiles([
      new File([p[0].slice(0, 9)], "a"),
      new File([p[0].slice(9)], "b"),
    ]),
    /complete/,
  );
  await assert.rejects(
    readSetupFile(Buffer.concat(p.slice(0, -1))),
    /ncomplete/,
  );
  p[1][39] ^= 1;
  await assert.rejects(readSetupFile(Buffer.concat(p)), /checksum/);
});

test("Rhythm assignments follow source keys, mute targets and Latin percussion card zones", async () => {
  const kit = Buffer.alloc(784);
  kit.write("Drums");
  kit.set([127, 0, 64, 7, 206, 185, 143, 136, 46, 42, 247, 1], 14);
  kit.set([1, 1, 64, 7, 206, 185, 143, 136, 54, 34, 247, 1], 26);
  kit.set([27, 1, 64, 7, 206, 185, 143, 136, 70, 77, 247, 1], 38);
  const {
    u20: [lib],
  } = await readSetupFile(Buffer.concat(blocks(5 * area, kit)));
  const r = lib.rhythms[0];
  assert.equal(r.instruments.length, 64);
  const a = r.instruments.slice(0, 3).map((k) => rhythmLayer(k));
  assert.deepEqual(
    a.map((x) => [x.low, x.drumKey, x.muteKey, x.gate, x.pan, x.level]),
    [
      [35, 46, 42, false, 64, 127],
      [36, 54, undefined, false, 64, 127],
      [37, 74, 77, false, 64, 127],
    ],
  );
  const html = renderToStaticMarkup(
    createElement(U20BankPanel, {
      library: lib,
      companion: true,
      stage() {},
      listen() {},
    }),
  );
  for (const word of ["GM drum 46", "SN-U110-02", "3 voice zones", "Drums"])
    assert.ok(html.includes(word), word);
});

test(
  "Independent U-220 DT1 setup, including card and blank keys",
  { skip: !process.env.SON_U220_INIT },
  async () => {
    const {
      u20: [lib],
    } = await readSetupFile(
      Buffer.concat(
        ["Timbre", "Multi", "Drum"].map((ty) =>
          readFileSync(
            join(process.env.SON_U220_INIT, "RolandU220" + ty + ".init"),
          ),
        ),
      ),
    );
    assert.equal(lib.unit, 17);
    const { parts, missing } = u20Parts(lib, lib.patches[0]);
    assert.deepEqual(missing, [0, 1, 2, 3, 4, 5]);
    const kit = parts[0];
    assert.equal(kit.channel, 9);
    assert.equal(kit.profile.layers.length, 63);
    assert.deepEqual(
      lib.rhythms[0].instruments.filter(silentKey).map((k) => k.key),
      [98],
    );
    assert.equal(kit.profile.layers[20].drumKey, 49);
    assert.equal(kit.profile.layers[20].cents, 1200);
    assert.equal(kit.profile.layers[19].drumKey, 54);
  },
);

const { timbreLayers } = require("../lib/midi/roland-u20.ts");
const { u20Structure, u20Velocity } = require("../lib/midi/u20-voice.ts");
const { auditionLayers } = require("../lib/midi/device-profile.ts");

test("all 128 internal U-20 tones have an audition, with preset-specific detuning, octaves and velocity thresholds", () => {
  const tone = {
    number: 0,
    media: 0,
    name: "Probe",
    fine: -3,
    coarse: 2,
    adsr: [8, 8, 8, 8],
    level: 121,
    detune: 12,
  };
  const structures = {};
  for (let n = 1; n <= 128; n++) {
    const t = { ...tone, tone: n };
    const layers = timbreLayers(t);
    assert(layers.length, "tone " + n);
    assert(auditionLayers(layers).length > 0, "audition " + n);
    const kind = u20Structure(t);
    structures[kind] = (structures[kind] ?? 0) + 1;
    if (kind === "Detune") {
      assert.deepEqual(
        layers.map((v) => v.cents),
        [-3, 21],
      );
      assert.equal(timbreLayers({ ...t, detune: 0 }).length, 1);
      assert.equal(layers[1].u20.mix, layers[0].u20.mix);
    } else if (kind === "Octave") {
      assert.deepEqual(
        layers.map((v) => v.shift),
        [2, -10],
      );
    } else if (kind === "Velocity switch") {
      assert.deepEqual(
        layers.map((v) => [v.minVelocity, v.maxVelocity]),
        [
          [1, 99],
          [100, 127],
        ],
      );
      assert.deepEqual(
        auditionLayers(layers).map((h) => h.velocity),
        [94, 100],
      );
      assert.deepEqual(
        timbreLayers(t, {
          level: 90,
          low: 31,
          high: 79,
          minVelocity: 105,
          maxVelocity: 120,
          pan: 4,
        }).map((v) => v.minVelocity),
        [105],
      );
    } else if (kind === "Velocity mix") {
      assert.deepEqual(
        auditionLayers(layers).map((h) => h.velocity),
        [40, 115],
      );
    }
  }
  assert.deepEqual(structures, {
    "Velocity mix": 9,
    Tone: 82,
    Detune: 25,
    Octave: 6,
    "Velocity switch": 6,
  });
  const card = timbreLayers({ ...tone, tone: 6, media: 1 });
  assert.equal(card.length, 1);
  assert.equal(card[0].cents, -3);
  assert(u20Velocity(-7, 1) > u20Velocity(-7, 127));
  assert.equal(u20Velocity(0, 1), u20Velocity(0, 127));
  assert(u20Velocity(7, 1) < u20Velocity(7, 127));
  assert.equal(u20Velocity(null, 82), 82 / 127);
});

test("U-20 remembers signed pressure, envelope and controller masks independently for stacked parts", async (t) => {
  const options = {
    edit(p, tones) {
      p[27] = 105;
      p[30] |= 128;
      p[43] |= 128;
      tones.set([5, 0x70, 0x1f, 117, 0x8f, 0x18], 12);
      tones.set([28, 0, 0x88, 99, 0x88, 0x88], 44);
    },
  };
  const doc = await setup(t, options),
    before = doc.toBytes();
  const [bank] = u20Libraries(doc.songData().rolandU20);
  const patch = bank.patches[0];
  assert(patch.rhythmReceiveVolume && patch.rhythmReceiveHold);
  assert.deepEqual(
    bank.timbres.map((t) => [t.velocitySensitivity, t.pressureSensitivity]),
    [
      [7, -7],
      [0, 0],
    ],
  );
  const {
    parts: [part],
  } = u20Parts(bank, patch);
  const layers = part.profile.layers;
  assert.deepEqual(
    layers.map((t) => [
      t.u20.mix.receiveVolume,
      t.u20.mix.receivePan,
      t.receiveHold,
    ]),
    [
      [true, false, true],
      [true, false, true],
      [false, true, false],
      [false, true, false],
    ],
  );
  assert.equal(layers[0].u20.mix.pressure, -7);
  assert.deepEqual(
    layers.slice(2).map((t) => [t.minVelocity, t.maxVelocity, t.gm]),
    [
      [32, 99, 28],
      [100, 111, 27],
    ],
  );
  assert(layers[0].u20.envelope.attack < 0.008);
  assert(layers[0].u20.envelope.release > 0.5);
  const html = renderToStaticMarkup(
    createElement(U20BankPanel, { library: bank, stage() {}, listen() {} }),
  );
  for (const word of ["Detune 7", "Switch at 100", "Volume · Hold", "Receives"])
    assert(html.includes(word), word);
  assert.deepEqual(doc.toBytes(), before);
});
