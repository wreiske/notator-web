// Cross arrangement changes during a long port A transfer. File-only.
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
  [206, 1],
  [224, 2],
  [96, 1],
  [168, 1],
]) {
  for (const mode of [
    "one",
    "several",
    "held",
    "late",
    "boundary",
    "silent",
    "skip",
    "chase",
    "over",
  ]) {
    const position = mode === "late" ? 688 : mode === "boundary" ? 130 : 111;
    const edges =
      mode === "one"
        ? [768]
        : mode === "boundary"
          ? [384, 768, scale === 1 ? 1920 : 1008]
          : mode === "late"
            ? [768, 1152, 1536, 1920]
            : [384, 768, 1152, 1536];
    const length =
      511 + Math.round(1810 / (((tempo * 192 * scale) / 60000) * 0.32064));
    cases[[mode, tempo, scale].join("_")] = {
      mode,
      tempo,
      scale,
      position,
      edges,
      length,
      end: 3072,
      clock: mode !== "silent",
      flags: mode === "chase" ? 3 : 0,
      transfers:
        mode === "skip" ? [{ tick: position }, { skipped: true }] : undefined,
    };
  }
}
async function source(p) {
  const d = await openSonDocument(await input({ ...p, stride: 0 }));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    const first = d.arrangeEntries()[0];
    for (const [i, tick] of p.edges.entries())
      assert(d.insertArrangeEntry({ ...first, pattern: i + 2, tick }) >= 0);
    const stop = p.end;
    if (p.flags)
      d.setSongFlags({
        ...d.songFlags(),
        flag32bBit5: true,
        flag32bBit6: true,
      });
    assert(d.insertArrangeEntry({ ...end, tick: stop }) >= 0);
    const points = [0, ...p.edges, stop];
    for (const [j, at] of points.slice(0, -1).entries()) {
      const pat = j + 1,
        span = points[j + 1] - at;
      if (j) d.createTrack(pat, 1);
      const notes = [];
      for (let start = 0; start < span - 20; start += 32) {
        const key = 40 + ((j * 7 + start / 32) % 48);
        notes.push({ start, end: start + 20, key, velocity: 66 + j });
      }
      if (
        !j &&
        ["held", "silent", "boundary", "chase", "skip", "over"].includes(p.mode)
      ) {
        for (const key of [23, 63, 94])
          notes.push({
            start: p.position - 8,
            end: p.position + 74,
            key,
            velocity: 84,
          });
      }
      if (!j && p.mode === "over")
        notes.push({
          start: p.position - 2,
          end: span + 122,
          key: 34,
          velocity: 75,
        });
      if (j === 1 && p.mode === "skip") {
        d.createTrack(pat, 0);
        assert(d.addSysexPacket(pat, 0, 32, [0x7d, 17, 18, 19]) >= 0);
      }
      d.setTrackNotes(pat, 1, notes);
      if (p.flags) {
        d.insertEvent(pat, 1, 12, 4, 20 + j, 0, 0);
        d.insertEvent(pat, 1, 11, 48, 7, 78 + j, 0);
      }
      const a = d
        .songData()
        .patterns[pat].tracks.find((t) => t.trackIndex === 1);
      d.setTrackParams(pat, 1, { ...a.params, channel: 2 + j });
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
module.exports = { cases, source };
if (require.main === module) void main(cases, source);
