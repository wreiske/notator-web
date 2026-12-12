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
const { hrKit, hrLibraries, hrSongInfo } = require("../lib/midi/hr16.ts");
const { hrPreview, playHrPreview } = require("../lib/midi/hr16-preview.ts");

function packet() {
  const b = Buffer.alloc(0x443);
  b.set(
    [
      9, 1, 1, 34, 36, 38, 42, 44, 46, 39, 67, 68, 48, 45, 41, 63, 51, 49, 65,
      62,
    ],
    0xc8,
  );
  b[0xdd] = 1;
  b.set([0x27, 0xb5], 0xfe);
  b[0x2d8] = 120;
  b.writeUInt16BE(0x8600, 0x210);
  b.writeUInt16BE(0x863c, 0x302);
  b.writeUInt16LE(0x8200 + b.length, 0x2cd);
  b.writeUInt16LE(0x7d00 - b.length, 0x2d1);
  b.set([60, 0, 3, 0], 0x400);
  [4, 15, 23, 25, 26, 46, 45, 31, 20, 20, 19, 22, 28, 30, 30, 37].forEach(
    (n, i) => b.set([n, 227, 112], 0x404 + 3 * i),
  );
  b.set(
    [128, 112, 33, 224, 0, 224, 128, 255, 7, 0, 100, 8, 150, 8, 255],
    0x434,
  );
  const data = [240, 0, 0, 14, 1, 0];
  let bits = 0,
    word = 0;
  for (const x of b) {
    word = (word << 8) | x;
    bits += 8;
    while (bits >= 7) {
      bits -= 7;
      data.push((word >> bits) & 127);
    }
  }
  if (bits) data.push((word << (7 - bits)) & 127);
  return [...data, 247];
}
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
  const songFile = doc.exportHr16Midi(0, lib.slot, true, 0);
  assert.equal(Buffer.from(songFile.subarray(0, 4)).toString(), "MThd");
  assert.throws(
    () => doc.exportHr16Midi(0, lib.slot + 1, false, 8),
    /unavailable/,
  );
  assert.deepEqual(doc.toBytes(), bytes);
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
