const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join, delimiter } = require("node:path");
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
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");
const {
  songMap,
  stageLocalParts,
  localVoice,
  mappedChannels,
} = require("../lib/midi/channel-map.ts");
const {
  gsProfile,
  gsProfiles,
  gsKitPart,
  gsTriggers,
} = require("../lib/midi/sound-canvas.ts");
const { gsTone, gsPad } = require("../lib/midi/gs-tones.ts");
const { readSetupFile } = require("../lib/midi/setup-file.ts");

function packet(area, offset, bytes, unit = 16) {
  const body = [area, offset >> 7, offset & 127, ...bytes];
  return Buffer.from([
    240,
    65,
    unit,
    66,
    18,
    ...body,
    -body.reduce((s, b) => s + b) & 127,
    247,
  ]);
}
function voice(block, program = 33, ch = 0, bank = 0) {
  const b = Buffer.alloc(35);
  b.set([bank, program, ch]);
  b.fill(1, 3, 21);
  b.set([0, 52, 8, 2, 84, 91, 69, 34, 34, 82, 16, 17, 88, 111], 21);
  return packet(64, (16 + block) * 128, b);
}
function drum() {
  const b = Buffer.alloc(908);
  b.write("POWER", 896);
  [55, 106, 3, 119, 100, 22, 17].forEach((v, row) => (b[row * 128 + 38] = v));
  const bytes = [...b].flatMap((x) => [x >> 4, x & 15]),
    out = [];
  for (let i = 0; i < bytes.length; i += 121)
    out.push(packet(73, 2048 + i, bytes.slice(i, i + 121)));
  return out;
}
async function create(t, packets, pattern = 1) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setArrangeMode(false);
  doc.createTrack(1, 0);
  if (pattern !== 1) doc.createTrack(pattern, 0);
  packets.forEach((p, i) =>
    assert.ok(doc.addSysexPacket(pattern, 0, i, p) >= 0),
  );
  doc.insertEvent(1, 0, 12, 40, 1, 0, 0);
  doc.insertEvent(1, 0, 11, 41, 0, 127, 0);
  doc.insertEvent(1, 0, 12, 42, 64, 0, 0);
  doc.setTrackNotes(1, 0, [{ start: 48, end: 73, key: 54, velocity: 100 }]);
  return doc;
}

test("Rust DT1 view, bank timeline and local playback preserve the original program stream", async (t) => {
  const doc = await create(t, [voice(1)]);
  const s = doc.songData(),
    before = doc.toBytes();
  const baseline = doc.exportMidi("Set", s.channelConfig, []);
  const a = analyzeDeviceSetup(s),
    plan = suggestOpeningMap(s);
  assert.deepEqual(a.warnings, []);
  assert.equal(a.gs[0].unit, 16);
  assert.deepEqual(
    s.soundCanvas.programs.map((m) => m.change.kind),
    ["program", "bank", "program"],
  );
  const p = plan.map.profiles[0];
  assert.equal(p.gs.load.slot, a.gs[0].slot);
  assert.equal(p.gs.load.before, 0);
  assert.equal(p.gs.number, 1);
  assert.equal(p.gs.program, 33);
  assert.deepEqual(
    [
      p.mix.shift,
      p.mix.low,
      p.mix.high,
      p.gs.mix.depth,
      p.gs.mix.offset,
      p.gs.mix.fine,
    ],
    [-12, 34, 82, 91, 69, 2],
  );
  assert.equal(localVoice(plan.map, 0, 0).gm, 33);
  assert.equal(localVoice(plan.map, 0, 1), undefined);
  assert.deepEqual(mappedChannels(plan.map), [0]);
  assert.equal(plan.map.overrides.size, 0);
  assert.deepEqual(doc.exportMidi("Set", plan.map.config, []), baseline);
  assert.deepEqual(doc.toBytes(), before);
});

test("stored backup parts need review and can be routed on different ports", async (t) => {
  const d = await create(t, [voice(1)], 2);
  const song = d.songData(),
    a = analyzeDeviceSetup(song);
  const l = a.gs[0];
  assert.equal(l.completePlayback, false);
  assert.equal(a.channels[0].backup, true);
  assert.ok(!suggestOpeningMap(song)?.map.profiles.some((p) => p.gs));
  const original = song.channelConfig;
  const draft = stageLocalParts(
    songMap(original),
    [...gsProfiles(l, 1), ...gsProfiles(l, 4)],
    original,
  );
  assert.deepEqual(
    draft.profiles.map((p) => [p.port, p.channel]),
    [
      [1, 0],
      [4, 0],
    ],
  );
  assert.ok(draft.profiles.every((p) => !p.gs.load));
  assert.equal(localVoice(draft, 0, 0), undefined);
  assert.deepEqual(draft.config, original);
});

test("independent drum banks join split nibbles and reject damaged packets", async () => {
  const data = drum();
  const {
    gs: [l],
  } = await readSetupFile(Buffer.concat([...data].reverse()));
  const k = l.kits[0];
  assert.equal(k.name, "POWER");
  assert.equal(k.number, 2);
  const p = gsKitPart(k, 5),
    profile = gsProfile(l, p, 4);
  assert.equal(profile.channel, 5);
  assert.equal(profile.port, 4);
  const snare = profile.triggers.find((k) => k.note === 38);
  assert.equal(snare.gate, true);
  assert.equal(snare.level, 106);
  assert.equal(snare.pitch, 55);
  assert.equal(snare.gm, 38);
  assert.match(snare.label, /snare/);
  const edited = Buffer.concat(data);
  edited[8] ^= 4;
  await assert.rejects(readSetupFile(edited), /checksum/i);
  const partial = await readSetupFile(
    Buffer.concat([voice(1), ...data.slice(1)]),
  );
  assert.equal(partial.gs[0].parts.length, 1);
  assert.equal(partial.gs[0].kits.length, 0);
  assert.match(partial.gsWarnings.join(" "), /incomplete/i);
});

test("ambiguous receivers, note-off parts and unknown variations are not selected as a group", async () => {
  const disabled = voice(5, 14, 3);
  disabled[8 + 8] = 0;
  disabled[disabled.length - 2] = (disabled.at(-2) + 1) & 127;
  const {
    gs: [l],
  } = await readSetupFile(
    Buffer.concat([
      voice(1),
      voice(2, 36, 0),
      voice(3, 0, 1, 74),
      voice(4, 32, 16),
      disabled,
      voice(6, 127, 5, 3),
    ]),
  );
  assert.equal(l.parts.length, 6);
  assert.deepEqual(
    gsProfiles(l).map((p) => p.channel),
    [5],
  );
  assert.equal(gsProfile(l, l.parts[0]).gs.gm, 33);
  assert.equal(gsProfile(l, l.parts[2]), undefined);
  assert.equal(gsProfile(l, l.parts[4]), undefined);
  assert.equal(gsProfiles(l)[0].name, "Explosion");
});
test("SC-55 banks, percussion, effects and CM-64 select distinct GM proxies", () => {
  assert.equal(gsTone(127, 64).gm, 32);
  assert.equal(gsTone(8, 25).gm, 25);
  assert.equal(gsTone(2, 25), undefined);
  for (let n = 0; n < 128; n++) {
    assert.ok(gsTone(127, n).gm >= 0 && gsTone(127, n).gm < 128);
    assert.equal(gsTone(0, n).gm, n);
  }
  assert.equal(gsPad(16, 55).gm, 55);
  assert.equal(gsPad(56, 55).gm, 35);
  assert.equal(gsPad(56, 78).sampleProgram, 123);
  assert.equal(gsPad(127, 102).sampleProgram, 123);
  assert.equal(gsPad(48, 44).sampleProgram, 47);
  assert.equal(gsPad(56, 22), undefined);
  const normal = gsTriggers({ kits: [] }, { rhythm: 1, program: 0 });
  assert.equal(normal.length, 62);
  assert.equal(normal.at(-1).receive, false);
  assert.equal(normal.find((k) => k.note === 46).group, 1);
});

if (process.env.SON_GS_PAIRS)
  test("archived GS setups are safe to inspect and audition without mutating songs", async (t) => {
    let libs = 0,
      parts = 0,
      profiles = 0,
      backup = 0,
      open = 0,
      keys = 0;
    for (const dir of process.env.SON_GS_PAIRS.split(delimiter)) {
      for (const file of readdirSync(dir).filter((n) =>
        n.endsWith(".in.SON"),
      )) {
        const bytes = readFileSync(join(dir, file));
        if (!bytes.includes(65)) continue;
        const d = await openSonDocument(bytes);
        try {
          const s = d.songData();
          if (!s.soundCanvas?.libraries?.length) continue;
          const a = analyzeDeviceSetup(s);
          for (const l of a.gs) {
            libs++;
            parts += l.parts.length;
            for (const k of l.kits)
              keys += gsTriggers(l, gsKitPart(k, 9)).length;
          }
          for (const p of a.channels.filter((x) => x.profile?.gs)) {
            profiles++;
            if (p.backup) backup++;
          }
          const map = suggestOpeningMap(s)?.map;
          for (const p of map?.profiles ?? [])
            if (p.gs) {
              assert.ok(p.gs.load);
              assert.ok(!map.overrides.has(p.channel));
              open++;
            }
          assert.deepEqual(d.toBytes(), new Uint8Array(bytes));
        } finally {
          d.close();
        }
      }
    }
    assert.ok(libs > 0 && parts >= libs && keys && profiles && open && backup);
    t.diagnostic(JSON.stringify({ libs, parts, keys, profiles, backup, open }));
  });
