const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");

const { initSync, SonDocument } = require("../lib/son-parser-wasm/son_parser.js");
const { suggestChannelMap } = require("../lib/midi/auto-map.ts");
initSync({ module: readFileSync(join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm")) });

const note = { type: "note_on", tick: 0, velocity: 90, note: 60 };
const program = { type: "program_change", tick: 0, program: 0 };

function track(name, channel, extras) {
  return { name, channel, trackIndex: 0, played: [note], ...extras };
}

function song(tracks, extras) {
  return {
    tracks,
    patterns: [{ index: 1, tracks }],
    arrangement: [],
    instrumentNames: [],
    ...extras,
  };
}

test("DEADNITE uses the whole arrangement, including its original channel 9 drum kit", (t) => {
  const bytes = readFileSync(join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"));
  const doc = new SonDocument(bytes);
  t.after(() => doc.free());
  const data = doc.songData();
  assert.equal(data.activePatternIndex, 16);
  const map = suggestChannelMap(data);
  assert.equal(map.length, 96);
  assert.ok(map.slice(16).every(s => !s.used && s.program === null && !s.drum));
  assert.deepEqual(map.slice(0,16).map(s => s.program), [
    33, 61, null, 0, 52, 16, null, 0, null, null, null, null, null, null, null, null,
  ]);
  assert.deepEqual(map.flatMap((s, i) => s.drum ? [i] : []), [8]);
  assert.equal(map[8].conflict, false);
  assert.equal(map[8].hasProgramChange, true);
  assert.equal(map[8].names.includes("kick"), true);
  assert.equal(map[8].names.includes("snare"), true);
  assert.equal(map[8].names.some(name => /tempo|hr-16/i.test(name)), false);
  assert.deepEqual(map[0].names, ["BASS"]);
  assert.equal(map[4].names[0], "choir");
  assert.deepEqual(map.flatMap((s, i) => s.fromMuted ? [i] : []), [4]);
  assert.equal(map[7].names[0], "k-1piano");
  assert.equal(map[2].used, true);
  assert.equal(map[9].used, false);
  assert.equal(map[10].hasProgramChange, true);
  assert.equal(map[10].used, false);
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
});

test("original-channel notes and program changes follow per-event output including lead-in", () => {
  const map = suggestChannelMap(song([
    track("Hammond", 0, {
      played: [note, program, note],
      playedChannels: [4, 6, 8],
      leadIn: [program],
      leadInChannels: [5],
    }),
    track("", 9),
    track("trumpet", 10, { played: [program] }),
    track("kick", 11, { played: [], events: [note] }),
    track("snare", 12, { played: [{ ...note, velocity: 0 }] }),
    track("bass", 13, { played: [{ ...note, tick: 768 }], loopTicks: 768 }),
  ]));
  assert.deepEqual(map.flatMap((s, i) => s.used ? [i] : []), [4, 8, 9]);
  assert.deepEqual(map.flatMap((s, i) => s.hasProgramChange ? [i] : []), [5, 6, 10]);
  assert.equal(map[4].program, 16);
  assert.equal(map[8].program, 16);
  assert.equal(map[9].program, null);
  assert.deepEqual(map[10].names, []);
});

test("uses both banks and all chains, with repeated rows and unarranged alternatives", () => {
  const map = suggestChannelMap(song([], {
    tracks32Mode: true,
    arrangeMode: true,
    patterns: [
      { index: 1, tracks: [track("organ", 1), track("piano", 1, { trackIndex: 1 })] },
      { index: 2, tracks: [track("strings", 2), track("trumpet", 2, { trackIndex: 1 })] },
      { index: 3, tracks: [track("piano", 2)] },
      { index: 4, tracks: [track("kick", 3)] },
    ],
    arrangement: [
      { chains: [{ pattern: 1, muteMask: 3 }] },
      { chains: [
        { pattern: 1, muteMask: 2, upperActive: true, muteMaskHi: 2 },
        { pattern: 4, muteMask: 0 },
      ] },
    ],
  }));
  assert.equal(map[1].program, 16);
  assert.equal(map[2].program, 48);
  assert.equal(map[3].drum, true);
});

test("retains uncertainty and uses channel names only as a fallback for matching notes", () => {
  const map = suggestChannelMap(song([
    track("melody", 0),
    track("organ", 1),
    track("part B", 2),
    track("piano", 3), track("brass", 3),
    track("Bass", 4), track("snare", 4),
    track("KICK", 5), track("kick", 5), track("bass", 5),
    track("Brass", 6), track("Piano", 6, { params: { muted: true } }),
  ], { instrumentNames: ["flute", "drums", "PRG 85", "Piano"] }));
  assert.equal(map[0].program, 73);
  assert.deepEqual(map[0].names, ["flute", "melody"]);
  assert.equal(map[1].program, 16);
  assert.deepEqual(map[2].names, ["part B"]);
  assert.equal(map[2].program, null);
  for (const i of [3, 4, 5]) {
    assert.equal(map[i].conflict, true);
    assert.equal(map[i].program, null);
    assert.equal(map[i].drum, false);
  }
  assert.equal(map[6].program, 61);
});

test("common short labels map to GM without fuzzy substring matches", () => {
  const labels = ["bass dr", "H.H.", "BD", "TOMS", "Snr", "SYN BASS", "E.Piano", "BASSOON",
    "Pno 1", "Gtr", "cello", "Clavi", "organize", "hatred", "stringer", "Solo"];
  const map = suggestChannelMap(song(labels.map((name, i) => track(name, i))));
  assert.deepEqual(map.map(s => s.drum ? "kit" : s.program), [
    "kit", "kit", "kit", "kit", "kit", 38, 4, 70, 0, 25, 42, 7, null, null, null, null,
  ]);
});

test("complete GM names preserve numbered variants and compound instrument names", () => {
  const { GM_INSTRUMENTS } = require("../lib/midi/gm-instruments.ts");
  for (let i = 0; i < 128; i += 16) {
    const tracks = GM_INSTRUMENTS.slice(i, i + 16).map((label, ch) => track(label, ch));
    assert.deepEqual(suggestChannelMap(song(tracks)).map(s => s.program), tracks.map((_, ch) => i + ch));
  }
});

test("a generic bass part can share a more specific bass sound without overriding competing patches", () => {
  const map = suggestChannelMap(song([
    track("bass", 0), track("stringbs", 0),
    track("bass", 1), track("synbass", 1), track("slap", 1),
    track("e.bass", 2), track("stringbs", 2),
  ]));
  assert.equal(map[0].program, 43);
  assert.deepEqual(map[0].names, ["stringbs", "bass"]);
  assert.equal(map[1].conflict, true);
  assert.equal(map[2].conflict, true);
});

test("Auto Map uses the audible port's label and flags competing device names", () => {
  const portInstrumentNames = [
    ["Piano", "Piano", "Piano", "Piano", "Piano"],
    [], [], [], ["Organ", "Organ", "*UNIT.E", "Kick", "Organ"],
    ["Bass", "Bass", "*UNIT.F", "Snare", "Bass"],
  ];
  const at = (port, ch, muted = false) => track("", ch, { params: { port, muted } });
  const hints = suggestChannelMap(song([
    at(4, 0), at(5, 0, true),
    at(5, 1),
    at(4, 2), at(5, 2),
    at(4, 3), at(5, 3),
    at(4, 4), at(5, 4),
  ], { portInstrumentNames, instrumentNames: portInstrumentNames[0] }));
  assert.equal(hints[0].program, 16);
  assert.deepEqual(hints[0].names, ["Organ"]);
  assert.equal(hints[1].program, 33);
  assert.deepEqual(hints[1].names, ["Bass"]);
  assert.equal(hints[2].program, null);
  assert.deepEqual(hints[2].names, []);
  assert.equal(hints[3].drum, true);
  assert.equal(hints[3].conflict, false);
  assert.equal(hints[4].program, null);
  assert.equal(hints[4].conflict, true);
  assert.deepEqual(hints[4].names, ["Organ", "Bass"]);
});
