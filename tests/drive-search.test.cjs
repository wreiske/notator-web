const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { searchFiles } = require("../lib/archive/search.ts");

function song(filename, catalog, overrides = {}) {
  return {
    id: filename,
    filename,
    file_size: null,
    folder: "/",
    created_at: "",
    revision: 1,
    user_id: "hidden-owner",
    share_token: "hidden-token",
    catalog,
    ...overrides,
  };
}

const deadnite = song(
  "DEADNITE.SON",
  {
    disk: "disk_002",
    diskDate: "1995-07-16",
    category: "Arrangement",
    bpm: 110,
    meter: "4/4",
    hardware: ["Alesis HR-16", "Kawai K-1", "Roland U-20"],
    tracks: ["Deep synth bass", "Kick"],
    instruments: ["Brass", "Drums"],
    sections: ["Setup", "Verse"],
    copies: ["disk_001/DEADNITE.SON"],
    sysex: 0,
  },
  { file_size: 400, created_at: "2026-10-01 19:02:00" },
);
const cafe = song(
  "Café Noir.son",
  {
    disk: "disk_020",
    category: "Setup",
    bpm: 80,
    tracks: ["Synth", "Bass", "Bassoon"],
    hardware: ["Sound Canvas"],
    instruments: ["Piano"],
    sysex: 7,
    notepad: true,
  },
  { file_size: 70, revision: 2, created_at: "2026-11-01 19:02:00" },
);
const broken = song("BLANK.SON", {
  disk: "disk_010",
  category: "Needs recovery",
  issue: "Empty file",
});
const plain = song("Untitled.son", undefined, { folder: "/Demos" });
const songs = Object.freeze([plain, deadnite, broken, cafe]);

test("filename matches outrank catalog hits, with exact names first", () => {
  const prefix = song("BASSLINE.SON");
  const partial = song("DBASS.SON");
  const exact = song("BASS.SON");
  const files = Object.freeze([deadnite, partial, prefix, exact]);
  const rows = searchFiles(files, "bass");
  assert.deepEqual(rows, [exact, prefix, partial, deadnite]);
  assert.equal(rows[0], exact);
  assert.equal(files[0], deadnite);
  assert.deepEqual(searchFiles(files, "title:bass -line"), [exact, partial]);
});

test("all terms can match across fields, ignoring accents, punctuation and case", () => {
  for (const query of [
    "nite HR16 k-1 u20 1995 4/4",
    "gear:hr16 track:bass instrument:BRASS section:verse",
    "gear:k1 hardware:u-20 category:arrangement",
    'disk:2 gear:"Alesis HR-16" kick',
  ])
    assert.deepEqual(searchFiles(songs, query), [deadnite], query);
  assert.deepEqual(searchFiles(songs, "CAFE_NOIR piano"), [cafe]);
  assert.deepEqual(searchFiles(songs, "instrument:kick"), []);
  assert.deepEqual(searchFiles(songs, "gear:bass"), []);
  assert.deepEqual(searchFiles(songs, "folder:demos"), [plain]);
  assert.deepEqual(searchFiles(songs, "hidden"), []);
});

test("a phrase stays in one field and respects word boundaries, even when excluded", () => {
  assert.deepEqual(searchFiles(songs, "synth bass"), [cafe, deadnite]);
  assert.deepEqual(searchFiles(songs, "“synth bass”"), [deadnite]);
  assert.deepEqual(searchFiles(songs, '"synth bass"'), [deadnite]);
  assert.deepEqual(searchFiles(songs, 'bass -track:"synth bass"'), [cafe]);
  assert.deepEqual(searchFiles(songs, 'track:"syn"'), []);
  assert.deepEqual(searchFiles(songs, 'gear:"sound canvas'), [cafe]);
  assert.deepEqual(searchFiles(songs, "bass -gear:k1 -kick"), [cafe]);
});

test("numeric disk labels match the source disk exactly, ignoring leading zeroes", () => {
  for (const query of [
    "disk 2",
    "disk_002",
    "disk:2",
    'disk:"Disk 2"',
    "disk:002",
  ])
    assert.deepEqual(searchFiles(songs, query), [deadnite], query);
  assert.deepEqual(searchFiles(songs, "disk:1"), []);
  assert.deepEqual(searchFiles(songs, "bass -disk 2"), [cafe]);
});

test("tempo uses inclusive ranges and numeric comparisons, skipping unknowns", () => {
  const fractional = song("Loop 1.son", { bpm: 90.5 });
  const files = [...songs, fractional];
  assert.deepEqual(searchFiles(files, "bpm:80-110"), [
    cafe,
    deadnite,
    fractional,
  ]);
  assert.deepEqual(searchFiles(files, "bpm:>90 bpm:<=90.5"), [fractional]);
  assert.deepEqual(searchFiles(files, "bpm:90.5"), [fractional]);
  assert.deepEqual(searchFiles(files, "bpm:>=80 bpm:<90.5"), [cafe]);
  assert.deepEqual(searchFiles(files, "bpm:<80"), []);
  assert.deepEqual(searchFiles(files, "bpm:90oops"), []);
});

test("status searches distinguish edits, copies, recovery and original setup data", () => {
  assert.deepEqual(searchFiles(songs, "is:duplicate -is:edited"), [deadnite]);
  assert.deepEqual(searchFiles(songs, "is:sysex is:edited is:notepad"), [cafe]);
  assert.deepEqual(searchFiles(songs, 'is:damaged "empty file"'), [broken]);
  assert.deepEqual(searchFiles(songs, "-is:damaged -is:duplicate -is:edited"), [
    plain,
  ]);
  assert.deepEqual(searchFiles(songs, "is:unknown"), []);
  assert.deepEqual(searchFiles(songs, "[.*"), []);
});

test("sorts numerically and keeps missing values last in both directions", () => {
  for (const [by, first, second] of [
    ["date", deadnite, cafe],
    ["size", cafe, deadnite],
    ["bpm", cafe, deadnite],
    ["disk", deadnite, cafe],
  ]) {
    const files = [plain, deadnite, cafe];
    assert.deepEqual(
      searchFiles(files, "", { by, direction: "asc" }),
      [first, second, plain],
      by,
    );
    assert.deepEqual(
      searchFiles(files, "", { by, direction: "desc" }),
      [second, first, plain],
      by,
    );
  }
  const two = song("Song 2.son");
  const ten = song("Song 10.son");
  assert.deepEqual(searchFiles([ten, two], "  "), [two, ten]);
  assert.deepEqual(
    searchFiles([two, ten], "song", { by: "name", direction: "desc" }),
    [ten, two],
  );
});
