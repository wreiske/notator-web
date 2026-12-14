// Arrangement changes on multiple chains during a setup jump.
// File-backed MIDI adapter only.
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const base = require("./row-jump321.cjs");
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
    "line",
    "four",
    "split",
    "release",
    "late",
    "cross",
    "tied",
    "overlap",
    "shared",
    "swap",
    "transpose",
    "branch",
    "unison",
  ]) {
    const initial =
      mode === "late" ? "late" : mode === "branch" ? "chase" : "held";
    cases[[mode, tempo, scale].join("_")] = {
      ...base.cases[[initial, tempo, scale].join("_")],
      overlay: mode,
      heldAt,
    };
  }
}
// The other transfer series put one track on each channel in ascending
// order. Here several tracks can own the same MIDI channel, or channels
// can be reversed. Model N:14bd2 from the original row's active slots.
function heldAt(doc, tick) {
  const result = [];
  for (const t of doc.rowTracks(0).reverse()) {
    const keys = new Map();
    for (const [i, e] of t.events.entries()) {
      if (e.tick > tick) break;
      if (e.type !== "note_on" && e.type !== "note_off") continue;
      const channel = t.eventChannels?.[i] ?? t.channel;
      const bit = (e.note + channel * 16) & 127;
      if (e.type === "note_on" && e.velocity)
        keys.set(bit, [144 + channel, e.note, 0]);
      else keys.delete(bit);
    }
    for (const bit of [...keys.keys()].sort((a, b) => b - a))
      result.push({ bytes: keys.get(bit) });
  }
  return result;
}
async function source(p) {
  const d = await openSonDocument(await base.source(p));
  try {
    const first = d.arrangeEntries()[0];
    const mode = p.overlay;
    const span = [
      "four",
      "release",
      "tied",
      "shared",
      "swap",
      "branch",
      "unison",
    ].includes(mode)
      ? 3
      : 1;
    for (let chain = 1; chain <= span; chain++) {
      const channel =
        mode === "shared" || mode === "unison"
          ? 2
          : mode === "swap"
            ? 16 - chain
            : 8 + chain;
      const changes =
        mode === "split" ||
        mode === "branch" ||
        (mode === "cross" && chain === 1);
      const points = changes ? [0, 576, 1344, 2496] : [0];
      for (const [i, at] of points.entries()) {
        const pat = 10 * chain + i;
        assert(
          d.insertArrangeEntry({
            ...first,
            chain,
            pattern: pat,
            tick: at,
            transpose: mode === "transpose" ? 5 : 0,
          }) >= 0,
        );
        const notes = [];
        for (let t = at + 7; t < (points[i + 1] ?? p.end) - 48; t += 89)
          notes.push({
            key: 42 + ((i + chain + t) % 25),
            start: t - at,
            end: t - at + 15,
            velocity: 80 + chain,
          });
        if (!i) {
          const shift = mode === "unison" ? 0 : chain;
          for (const key of [31 + shift, 76 + shift, 98 + shift]) {
            const start = p.position - (mode === "tied" ? 0 : 12);
            const end =
              mode === "release"
                ? p.position + 2050 / p.scale
                : mode === "cross"
                  ? 900
                  : p.position + 40;
            notes.push({ key, start, end, velocity: 93 + chain });
          }
          if (mode === "overlap")
            notes.push({
              key: 77,
              start: p.position - 4,
              end: p.position + 85,
              velocity: 82,
            });
        }
        d.createTrack(pat, chain);
        d.setTrackNotes(pat, chain, notes);
        const tr = d
          .songData()
          .patterns[pat].tracks.find((t) => t.trackIndex === chain);
        d.setTrackParams(pat, chain, { ...tr.params, channel });
        if (mode === "branch") {
          d.insertEvent(pat, chain, 12, 10, 32 + chain + i, 0, 0);
          d.insertEvent(pat, chain, 11, 55, 7, 90 + chain + i, 0);
        }
      }
      assert(
        d.insertArrangeEntry({ ...first, pattern: 0, chain, tick: p.end }) >= 0,
      );
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
module.exports = { cases, source };
if (require.main === module) void main(cases, source);
