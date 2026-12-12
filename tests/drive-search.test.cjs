const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { searchFiles } = require("../lib/archive/search.ts");
const { fileTimestamp } = require("../lib/archive/dates.ts");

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

test("disk dates retain the original clock and never borrow the upload date", () => {
  const atari = song("ATARI.SON", {
    diskCreated: "1986-01-01T00:01:00",
    diskModified: "1987-04-22T23:59:58",
  });
  function onDisk(iso) {
    const date = new Date(iso + "Z");
    const options = { timeZone: "UTC" };
    return {
      iso,
      date: date.toLocaleDateString(undefined, {
        ...options,
        dateStyle: "medium",
      }),
      time: date.toLocaleTimeString(undefined, {
        ...options,
        timeStyle: "medium",
      }),
    };
  }
  assert.deepEqual(
    fileTimestamp(atari, "created"),
    onDisk(atari.catalog.diskCreated),
  );
  assert.deepEqual(
    fileTimestamp(atari, "modified"),
    onDisk(atari.catalog.diskModified),
  );
  const copy = song("COPY.SON", undefined, {
    source_modified_at: atari.catalog.diskModified,
  });
  assert.deepEqual(
    fileTimestamp(copy, "modified"),
    fileTimestamp(atari, "modified"),
  );
  assert.equal(fileTimestamp(deadnite, "created"), null);
  assert.deepEqual(fileTimestamp(deadnite, "modified"), {
    ...onDisk("1995-07-16T00:00:00"),
    iso: "1995-07-16",
    time: "",
  });
  assert.equal(fileTimestamp(cafe, "modified"), null);
  assert.equal(
    fileTimestamp(song("BAD.SON", { diskDate: "1987-02-31" }), "modified"),
    null,
  );
});

test("browser upload times and library timestamps display in the viewer's zone", () => {
  const iso = "2025-01-01T02:03:04.000Z";
  const file = song("NEW.SON", undefined, {
    source_modified_at: iso,
    created_at: "2026-02-03 04:05:06",
  });
  for (const [field, value] of [
    ["modified", iso],
    ["added", "2026-02-03T04:05:06Z"],
  ]) {
    const date = new Date(value);
    assert.deepEqual(fileTimestamp(file, field), {
      iso: value,
      date: date.toLocaleDateString(undefined, { dateStyle: "medium" }),
      time: date.toLocaleTimeString(undefined, { timeStyle: "medium" }),
    });
  }
  assert.equal(fileTimestamp(file, "created"), null);
  const local = new Date(iso);
  const key = [
    local.getFullYear(),
    String(local.getMonth() + 1).padStart(2, "0"),
    String(local.getDate()).padStart(2, "0"),
  ].join("-");
  assert.deepEqual(searchFiles([file], "modified:" + key), [file]);
});

test("search and sort use original timestamps independently of the date added", () => {
  const a = song("A.SON", {
    diskCreated: "1986-01-01T00:00:00",
    diskModified: "1987-04-22T23:59:58",
  });
  const b = song("B.SON", {
    diskCreated: "1987-01-01T00:00:00",
    diskModified: "1987-04-22T00:01:00",
  });
  const files = [a, cafe, b];
  assert.deepEqual(searchFiles(files, "created:1986 modified:1987"), [a]);
  assert.deepEqual(searchFiles(files, "modified:1987-04-22"), [a, b]);
  assert.deepEqual(searchFiles(files, "modified:2026"), []);
  assert.deepEqual(
    searchFiles(files, "", { by: "created", direction: "asc" }),
    [a, b, cafe],
  );
  assert.deepEqual(
    searchFiles(files, "", { by: "modified", direction: "asc" }),
    [b, a, cafe],
  );
  assert.deepEqual(
    searchFiles(files, "", { by: "modified", direction: "desc" }),
    [a, b, cafe],
  );
});
