const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const {
  buildPatternTracksView,
  trackInputTarget,
  trackSelection,
} = require("../lib/notator/track-selection.ts");
const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const { openSonDocument } = require("../lib/son-parser/wasm-adapter.ts");

test("DEADNITE follows the selected score slot across sparse patterns and gaps", async (t) => {
  const file = join(
    __dirname,
    "../crates/son-parser/tests/fixtures/DEADNITE.SON",
  );
  const doc = await openSonDocument(readFileSync(file));
  t.after(() => doc.close());
  const song = doc.songData();
  const view = (pattern) => buildPatternTracksView(song, pattern, false);
  const bass = view(1)[6].trackIndex;
  assert.equal(bass, 8);
  for (const [pattern, index] of [
    [1, 6],
    [2, 5],
    [3, 4],
    [7, 1],
    [1, 6],
  ]) {
    assert.deepEqual(trackSelection(view(pattern), bass), { slot: 8, index });
    assert.equal(
      trackInputTarget(song, pattern, bass).source,
      view(pattern)[index],
    );
  }
  const hat = 3;
  const missing = trackSelection(view(3), hat);
  assert.deepEqual(missing, { slot: hat, index: -1 });
  assert.deepEqual(trackInputTarget(song, 3, hat), {
    pattern: 3,
    track: hat,
    source: undefined,
  });
  const next = trackSelection(view(4), missing.slot);
  assert.equal(view(4)[next.index].trackIndex, hat);
});

test("a fresh selection defaults to the first populated slot, even after an empty pattern", () => {
  assert.deepEqual(trackSelection([], null), { slot: 0, index: -1 });
  assert.deepEqual(trackSelection([{ trackIndex: 10 }], null), {
    slot: 10,
    index: 0,
  });
});

test("32-track score and input preserve T18 without aliasing T2 when the upper bank is missing", () => {
  const upper = { trackIndex: 1, channel: 8 };
  const song = {
    tracks32Mode: true,
    patterns: [
      { index: 1, tracks: [{ trackIndex: 0 }, { trackIndex: 1 }] },
      { index: 2, tracks: [upper] },
      { index: 3, tracks: [{ trackIndex: 1 }] },
      { index: 99, tracks: [{ trackIndex: 1 }] },
    ],
  };
  const view = (pattern) => buildPatternTracksView(song, pattern, true);
  const chosen = view(1)[2].trackIndex;
  assert.equal(chosen, 17);
  assert.deepEqual(trackInputTarget(song, 1, chosen), {
    pattern: 2,
    track: 1,
    source: upper,
  });
  const gap = trackSelection(view(3), chosen);
  assert.deepEqual(gap, { slot: 17, index: -1 });
  assert.deepEqual(trackInputTarget(song, 3, chosen), {
    pattern: 4,
    track: 1,
    source: undefined,
  });
  assert.deepEqual(trackSelection(view(1), gap.slot), { slot: 17, index: 2 });
  assert.equal(trackInputTarget(song, 99, chosen), null);
  assert.equal(
    trackInputTarget({ ...song, tracks32Mode: false }, 1, chosen),
    null,
  );
});
