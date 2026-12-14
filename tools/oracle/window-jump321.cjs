// A setup without a P_PATT 0, in Arrange or Pattern mode. Capture only
// on the file adapter and compare a finite musical prefix on each run.
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { input } = require("./setup321.cjs");
const { main } = require("./transfer-series321.cjs");
const cases = {};
for (const [tempo, scale] of [
  [120, 1],
  [120, 2],
  [144, 2],
  [144.01, 2],
  [183.5, 1],
  [224, 2],
  [108, 1],
  [210, 1],
]) {
  for (const arrange of [true, false]) {
    for (const [mode, position] of [
      ["early", 57],
      ["middle", 1062],
      ["left", 1535],
      ["boundary", 1536],
      ["right", 1537],
      ["later", 1925],
      ["loop", 2901],
      ["long", 3100],
    ]) {
      const length =
        511 + Math.round(1794 / (((tempo * 192 * scale) / 60000) * 0.32064));
      cases[[mode, +arrange, tempo, scale].join("_")] = {
        mode,
        arrange,
        tempo,
        scale,
        length,
        position,
        clock: true,
        open: true,
        end: Math.ceil((position + 2048 / scale + 480) / 384) * 384,
      };
    }
  }
}

async function source(p) {
  const d = await openSonDocument(await input({ ...p, stride: 0 }));
  try {
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    d.setArrangeMode(p.arrange);
    const notes = [];
    for (let start = 7; start < p.end + 850; start += 71) {
      notes.push({
        key: 32 + (notes.length % 50),
        velocity: 77,
        start,
        end: start + 33,
      });
    }
    for (const key of [21, 95]) {
      notes.push({
        key,
        velocity: 85,
        start: p.position - 12,
        end: p.position + 112,
      });
    }
    d.setTrackNotes(1, 1, notes);
    if (p.mode === "loop" || p.mode === "long") {
      d.setTrackNotes(1, 2, [{ key: 36, velocity: 93, start: 1, end: 40 }]);
      assert(d.setTrackLoop(1, 2, 3));
      const t = d.songData().patterns[1].tracks.find((t) => t.trackIndex === 2);
      d.setTrackParams(1, 2, { ...t.params, channel: 3 });
    }
    const song = d.songData();
    assert.equal(song.stopTick ?? null, null);
    assert.equal(song.arrangeMode, p.arrange);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
module.exports = { cases, source };
if (require.main === module) void main(cases, source);
