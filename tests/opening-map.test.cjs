const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");

const {
  initSync,
  SonDocument,
} = require("../lib/son-parser-wasm/son_parser.js");
const {
  suggestOpeningMap,
  readOpenMapMode,
  saveOpenMapMode,
} = require("../lib/midi/opening-map.ts");
initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});

function fixture(name) {
  const bytes = readFileSync(join(__dirname, "..", name));
  const doc = new SonDocument(bytes);
  try {
    const song = doc.songData();
    const before = structuredClone(song.channelConfig);
    const result = suggestOpeningMap(song);
    assert.deepEqual(song.channelConfig, before);
    assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
    return result;
  } finally {
    doc.free();
  }
}

test("opening DEADNITE proposes only bass, brass, organ and the HR-16 kit", () => {
  const { map, suggestions } = fixture(
    "crates/son-parser/tests/fixtures/DEADNITE.SON",
  );
  assert.deepEqual([...map.overrides], [0, 1, 5, 8]);
  assert.equal(map.manual.size, 0);
  assert.deepEqual(map.config.programs.slice(0, 6), [33, 61, 0, 0, 0, 16]);
  assert.ok(
    suggestions[4].fromMuted,
    "full review still has access to the choir hint",
  );
  assert.ok(suggestions[8].hasProgramChange);
  assert.ok(map.drums.has(8));
  assert.equal(map.config.channels[8], 9);
});

test("explicitly voiced demos, piano scores and empty templates open without prompts", () => {
  for (const name of [
    "ALEXA'S",
    "AUTOLOAD",
    "DRUMMAP",
    "EXAMPLE",
    "POLYPHON",
    "N_TUPLET",
  ])
    assert.equal(fixture("public/demos/" + name + ".SON"), null, name);
  assert.deepEqual(
    [...fixture("public/demos/SAVING02.SON").map.overrides],
    [0, 3, 4, 6, 7, 11],
  );
});

const note = { type: "note_on", note: 64, velocity: 90, tick: 0 };
const pc = (program) => ({ type: "program_change", program, tick: 0 });
function track(channel, name, played = [note]) {
  return { name, channel, trackIndex: channel, played };
}
function song(...tracks) {
  return {
    patterns: [{ index: 1, tracks }],
    tracks,
    instrumentNames: [],
    arrangement: [],
    channelConfig: {
      channels: Array.from({ length: 16 }, (_, i) => i),
      programs: Array(16).fill(0),
      volumes: Array(16).fill(96),
      pans: Array(16).fill(64),
    },
  };
}

test("opening leaves explicit piano, changing patches, ambiguous names and matching kits alone", () => {
  const data = song(
    track(0, "bass", [pc(0), note]),
    track(1, "organ", [pc(16), note, pc(18), note]),
    track(2, "brass"),
    track(2, "strings"),
    track(3, "HR-16", [pc(8), pc(9)]),
    track(3, "kick"),
    track(4, "bass"),
    track(5, ""),
    track(9, "snare"),
    track(11, "piano"),
    track(12, "brass", []),
  );
  data.channelConfig.programs[4] = 37;
  assert.equal(suggestOpeningMap(data), null);
});

test("a melody on channel 10 uses a spare channel without displacing notes or setup messages", () => {
  const { map } = suggestOpeningMap(
    song(track(0, ""), track(1, "", [pc(42)]), track(9, "piano")),
  );
  assert.deepEqual([...map.overrides], [9]);
  assert.equal(map.drums.has(9), false);
  assert.equal(map.config.channels[9], 2);
});

test("a full GM port skips unroutable melodies without losing other matches", () => {
  const tracks = Array.from({ length: 16 }, (_, i) =>
    track(i, i === 9 ? "piano" : ""),
  );
  assert.equal(suggestOpeningMap(song(...tracks)), null);
  tracks[3].name = "organ";
  const { map } = suggestOpeningMap(song(...tracks));
  assert.ok(map.drums.has(9));
  assert.deepEqual([...map.overrides], [3]);
});

test("opening preference defaults to ask, remembers explicit choices and tolerates blocked storage", (t) => {
  const saved = global.window;
  t.after(() => {
    if (saved === undefined) delete global.window;
    else global.window = saved;
  });
  const values = new Map();
  global.window = {
    localStorage: {
      setItem: (key, value) => values.set(key, value),
      getItem: (key) => values.get(key),
    },
  };
  assert.equal(readOpenMapMode(), "ask");
  for (const mode of ["auto", "original", "ask"]) {
    assert.equal(saveOpenMapMode(mode), true);
    assert.equal(readOpenMapMode(), mode);
  }
  global.window = {
    get localStorage() {
      throw Error("Unavailable");
    },
  };
  assert.equal(readOpenMapMode(), "ask");
  assert.equal(saveOpenMapMode("auto"), false);
});
