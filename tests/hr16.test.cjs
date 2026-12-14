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
const { Hr16BankPanel } = require("../components/tracks/Hr16BankPanel.tsx");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const { suggestChannelMap } = require("../lib/midi/auto-map.ts");
const {
  hrKit,
  hrLibraries,
  hrSongInfo,
  hrCents,
  hrProfile,
  hrAllocation,
} = require("../lib/midi/hr16.ts");
const { hrPreview, playHrPreview } = require("../lib/midi/hr16-preview.ts");

const { packet } = require("./hr16-fixture.cjs");

async function setup(t) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setArrangeMode(false);
  doc.createTrack(1, 0);
  doc.addSysexPacket(1, 0, 0, packet());
  doc.insertEvent(1, 0, 12, 2, 8, 0, 1);
  doc.setTrackNotes(1, 0, [{ start: 4, end: 8, key: 36, velocity: 88 }]);
  doc.setTrackParams(1, 0, {
    ...doc.songData().patterns[1].tracks[0].params,
    channel: 9,
  });
  const song = doc.songData();
  return { doc, song, hr: song.hr16, m: song.hr16.banks[0].memory };
}
test("HR-16 selected pattern supplies the local mix and remains a separate read-only sequence", async (t) => {
  const { doc, song, hr, m } = await setup(t);
  const bytes = doc.toBytes();
  const result = analyzeDeviceSetup(song);
  assert.deepEqual(hr.warnings, []);
  assert.equal(hr.banks.length, 1);
  assert.deepEqual(
    hr.timeline.map((x) => x.change.kind),
    ["load", "program"],
  );
  assert.equal(m.patterns[0].clocks, 192);
  const lib = result.hr16[0];
  assert.equal(lib.selected, 8, JSON.stringify([lib.reason, hr.timeline]));
  assert.equal(lib.inferred, true);
  const html = renderToStaticMarkup(
    createElement(Hr16BankPanel, { library: lib }),
  );
  assert.match(html, /Likely pattern.*08/);
  const part = result.channels[8].profile;
  assert.equal(part.kit, "HR-16 pattern 08");
  assert.deepEqual(
    part.triggers.map((p) => p.gm),
    [35, 40, 42, 44, 46, 39, 54, 65, 48, 48, 45, 41, 51, 49, 49, 69],
  );
  assert.equal(part.triggers[0].pan, 64);
  assert.equal(part.triggers[0].level, 127);
  assert.equal(part.triggers[0].hrTune, 0);
  assert.deepEqual(
    part.triggers.map((p) => p.hrPad),
    [...Array(16).keys()],
  );
  assert.match(html, /1 pattern · 1 song/);
  const songFile = doc.exportHr16Midi(0, lib.slot, true, 0);
  assert.equal(Buffer.from(songFile.subarray(0, 4)).toString(), "MThd");
  assert.throws(
    () => doc.exportHr16Midi(0, lib.slot + 1, false, 8),
    /unavailable/,
  );
  assert.deepEqual(doc.toBytes(), bytes);
});
test("all 32 HR-16 Tune settings preserve the sample, trigger and physical voice in a fixed kit or a pattern", async (t) => {
  const { m } = await setup(t);
  const p = m.patterns[0];
  assert.equal(hrCents(0), 0);
  assert.equal(hrCents(15) - hrCents(-16), 1800);
  const voices = new Map(
    [...p.pads.keys()]
      .map((i) => hrAllocation(i))
      .map((x) => [x.group, x.voices]),
  );
  assert.equal(
    [...voices.values()].reduce((a, b) => a + b),
    15,
  );
  for (let n = -16; n <= 15; n++) {
    for (const pad of p.pads) pad.tune = n;
    const fixed = hrProfile(m, p, 1, 11);
    const audition = hrPreview(m, p);
    assert(audition.profiles[0].hrPreview);
    assert.equal(fixed.hrPreview, undefined);
    for (const [i, trigger] of fixed.triggers.entries()) {
      assert.equal(trigger.note, m.triggers[i]);
      assert.equal(trigger.hrTune, n);
      assert.equal(trigger.hrPad, i);
      assert.deepEqual(audition.profiles[0].triggers[i], {
        ...trigger,
        note: i,
      });
    }
    if (n > -16) assert(hrCents(n) > hrCents(n - 1));
  }
});
test("HR-16 matching uses effective channels and declines ambiguous, disabled, manual or changing kits", async (t) => {
  const { doc, hr } = await setup(t);
  assert.equal(hr.timeline[1].change.channel, 8);
  for (const change of [
    (s) => {
      s.banks[0].memory.manual = true;
    },
    (s) => {
      s.banks[0].memory.receive = false;
    },
    (s) => {
      s.banks[0].memory.programSelect = false;
    },
    (s) => {
      s.banks[0].memory.channel = 0;
    },
    (s) => {
      s.timeline[1].port = 2;
    },
    (s) => {
      s.timeline[1].change.channel = 1;
    },
    (s) => {
      s.timeline.push({
        port: 0,
        change: { kind: "program", channel: 8, program: 9 },
      });
    },
    (s) => {
      s.timeline.push({
        port: 0,
        change: { kind: "select", song: true, number: 0 },
      });
    },
    (s) => {
      s.banks.push(s.banks[0]);
    },
    (s) => {
      s.warnings.push("Incomplete");
    },
    (s) => {
      s.banks[0].memory.songs[0].number = 8;
    },
  ]) {
    const bad = structuredClone(hr);
    change(bad);
    const [l] = hrLibraries(bad);
    assert.ok(l.reason);
    assert.equal(l.kit, undefined);
  }
  const command = structuredClone(hr);
  command.timeline[1].change = { kind: "select", song: false, number: 8 };
  command.banks[0].memory.programSelect = false;
  assert.equal(hrLibraries(command)[0].inferred, false);
  assert.equal(hrLibraries(command)[0].selected, 8);
  doc.setTrackParams(1, 0, {
    ...doc.songData().patterns[1].tracks[0].params,
    channel: 1,
  });
  assert.equal(hrLibraries(doc.songData().hr16)[0].selected, undefined);
});
test("HR-16B and uncertain ROMs retain pad roles. Shared trigger keys are left alone", async (t) => {
  const { m } = await setup(t);
  const p = m.patterns[0];
  m.version = "B2.00";
  assert.equal(hrKit(m, p).original, false);
  assert.equal(hrKit(m, p).triggers[0].gm, 36);
  m.version = null;
  p.pads[0].voice = 11;
  assert.equal(hrKit(m, p).original, false);
  m.version = "2.00";
  m.triggers[0] = m.triggers[1];
  assert.equal(hrKit(m, p).triggers[0].gm, undefined);
  assert.equal(hrKit(m, p).triggers[1].gm, undefined);
  assert.equal(hrKit(m, p).triggers[1].hrPad, undefined);
  assert.equal(hrKit(m, p).triggers[1].hrTune, undefined);
  assert.equal(hrKit(m, p, true).triggers[1].hrPad, 1);
  assert.equal(hrKit(m, p, true).triggers[0].gm, 38);
  assert.equal(hrPreview(m, p, 1).profiles[0].triggers[1].gm, 40);
});
test("preview retains pattern steps, tempo ratios, simultaneous hits and the weakest drum dynamic", async (t) => {
  const { m } = await setup(t);
  const plan = hrPreview(m, m.songs[0]);
  assert.equal(plan.seconds, 3);
  assert.deepEqual(
    [...plan.notes()].map((h) => [h.time, h.velocity]),
    [
      [0, 127],
      [0, 47],
      [1, 15],
      [2, 127],
      [2, 47],
      [2.5, 15],
    ],
  );
  assert.equal(hrSongInfo(m, { steps: [] }).reason, "No pattern steps.");
  assert.throws(() => hrPreview(m, { steps: [99] }), /unreadable/);
  const copy = structuredClone(m.patterns[0]);
  copy.number = 9;
  copy.pads[0].voice = 1;
  m.patterns.push(copy);
  const sequence = hrPreview(m, { steps: [8, 9] });
  assert.equal(sequence.profiles[0].triggers[16].gm, 36);
  assert.deepEqual(
    [...sequence.notes()].map((h) => h.key),
    [0, 1, 0, 16, 17, 16],
  );
});
test("audio scheduling only queues near hits and skips stale attacks after a stalled callback", async (t) => {
  const { m } = await setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const plan = hrPreview(m, m.songs[0]);
  const audio = { currentTime: 20 },
    hits = [];
  let stop = 0,
    done = 0;
  const synth = {
    setDrumChannels() {},
    setProfiles() {},
    getAudioContext: () => audio,
    noteOn: (...a) => hits.push(a),
    panic: () => stop++,
  };
  const cancel = playHrPreview(
    synth,
    plan,
    () => {},
    () => done++,
  );
  assert.deepEqual(
    hits.map((h) => h[3]),
    [20.06, 20.06],
  );
  audio.currentTime = 21.95;
  t.mock.timers.tick(36);
  assert.deepEqual(
    hits.map((h) => h[3]),
    [20.06, 20.06, 22.06, 22.06],
  );
  cancel();
  audio.currentTime = 22.5;
  t.mock.timers.tick(500);
  assert.equal(stop, 1);
  assert.equal(hits.length, 4);
  assert.equal(done, 0);
});
test(
  "local HR-16 archive banks match the selected local kit without changing the shared file",
  { skip: !process.env.SON_HR16_PAIRS },
  async (t) => {
    const ids = ["053", "106", "117", "118"];
    const counts = [],
      selected = [];
    for (const id of ids) {
      const doc = await openSonDocument(
        readFileSync(join(process.env.SON_HR16_PAIRS, id + ".in.SON")),
      );
      t.after(() => doc.close());
      const bytes = doc.toBytes(),
        song = doc.songData(),
        analysis = analyzeDeviceSetup(song),
        [lib] = analysis.hr16;
      assert.ok(!lib.scheduled && lib.kit);
      const map = suggestChannelMap(song, analysis);
      assert.deepEqual(map[8].profile.triggers, lib.kit);
      counts.push(lib.memory.patterns.length);
      selected.push(lib.selected);
      assert.ok(
        doc.exportHr16Midi(lib.index, lib.slot, false, lib.selected).length >
          30,
      );
      assert.deepEqual(doc.toBytes(), bytes);
    }
    assert.deepEqual(counts, [65, 34, 34, 55]);
    assert.deepEqual(selected, [8, 51, 51, 20]);
  },
);

test("companion setup files isolate timeline, keep a private export snapshot and leave the listening song intact", async (t) => {
  const {
    readSetupFile,
    readCompanionFiles,
  } = require("../lib/midi/setup-file.ts");
  const { bankHint } = require("../lib/midi/device-setup.ts");
  const { songTriggers } = require("../lib/midi/auto-map.ts");
  const { hrProfile } = require("../lib/midi/hr16.ts");
  const {
    stageLocalParts,
    localVoice,
    songMap,
  } = require("../lib/midi/channel-map.ts");
  const { doc, m } = await setup(t);
  const raw = Buffer.from(packet());
  const original = doc.toBytes();
  const saved = doc.exportHr16Midi(
    0,
    doc.songData().hr16.banks[0].slot,
    false,
    8,
  );
  const d = await openSonDocument(
    readFileSync(
      join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"),
    ),
  );
  t.after(() => d.close());
  const dead = d.songData(),
    before = d.toBytes(),
    midi = d.exportMidi("Original");
  const analysis = analyzeDeviceSetup(dead);
  const hint = bankHint(analysis, "Alesis HR-16");
  assert.deepEqual(hint, { channel: 8, port: 0, program: 8 });
  const summary = songTriggers(dead, 0, 8);
  const played = summary.map((p) => p.note);
  assert.equal(summary.find((p) => p.note === 68).name, "hitimbal");
  assert.ok(summary.find((p) => p.note === 62).family.includes(69));
  assert.ok(summary.find((p) => p.note === 65).family.includes(49));
  assert.deepEqual(
    played,
    [36, 38, 41, 42, 43, 44, 45, 46, 48, 49, 50, 62, 63, 64, 65, 67, 68],
  );
  assert.deepEqual(songTriggers(dead, 4, 8), []);
  const syx = await readSetupFile(raw);
  const son = await readCompanionFiles([new File([original], "memory.SoN")]);
  const smf = await readCompanionFiles([
    new File([doc.exportMidi("Backup")], "memory.mid"),
  ]);
  raw.fill(0);
  for (const setup of [syx, son, smf]) {
    const [lib] = setup.hr16;
    assert.equal(lib.selected, undefined);
    assert.equal(lib.scheduled, false);
    assert.deepEqual(lib.memory, m);
    assert.deepEqual(
      await setup.exportHr16(lib.index, lib.slot, false, 8),
      saved,
    );
    await assert.rejects(
      setup.exportHr16(lib.index, lib.slot + 1, false, 8),
      /unavailable/,
    );
    const part = hrProfile(m, m.patterns[0], hint.port, hint.channel);
    assert.equal(part.hr16Kit, 8);
    assert.deepEqual(
      played.filter((key) => !part.triggers.some((t) => t.note === key)),
      [43, 50, 64],
    );
    const map = stageLocalParts(songMap(dead.channelConfig), [part]);
    assert.equal(localVoice(map, 8, 0).drum, true);
    assert.equal(localVoice(map, 8, 1), undefined);
    assert.deepEqual(
      d.exportMidi("Original", map.config, [...map.overrides]),
      midi,
    );
  }
  assert.deepEqual(doc.toBytes(), original);
  assert.deepEqual(d.toBytes(), before);
  const many = await readCompanionFiles([
    new File([Buffer.from(packet())], "one.syx"),
    new File([Buffer.from(packet())], "two.syx"),
  ]);
  assert.equal(many.hr16.length, 2);
  assert.deepEqual(
    await many.exportHr16(1, many.hr16[1].slot, false, 8),
    saved,
  );
  const duplicate = {
    ...m,
    triggers: m.triggers.map((k, i) => (i === 1 ? m.triggers[0] : k)),
  };
  assert.ok(
    !hrProfile(duplicate, m.patterns[0], 0, 0).triggers.some(
      (p) => p.note === m.triggers[0],
    ),
  );
  assert.equal(
    hrProfile(
      { ...m, triggers: m.triggers.map(() => 36) },
      m.patterns[0],
      0,
      0,
    ),
    undefined,
  );
  await assert.rejects(
    readCompanionFiles([
      new File([original], "memory.SON"),
      new File([raw], "one.syx"),
    ]),
    /one SON file/,
  );
});
