// Setup tracks selected in a later Arrange row. The synthetic 7D data
// and Atari MIDI are confined to files.
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { main } = require("./transfer-series321.cjs");
const cases = {};
const row = 384;
for (const [tempo, scale] of [
  [120, 1],
  [120, 2],
  [144, 2],
  [144.01, 2],
  [210, 2],
  [97.32, 1],
  [250, 1],
  [156.75, 1],
]) {
  for (const [n, mode] of [
    "intro",
    "memory",
    "first",
    "last",
    "two",
    "chase",
    "both",
    "skip",
    "middle",
    "after",
    "three",
    "edge",
  ].entries()) {
    const jump = (m, near = false) => ({
      tick: m * row + (near ? 341 : mode === "edge" ? 0 : 53 + n),
      length:
        511 +
        Math.round(
          ([1732, 1805, 1766][n % 3] + m) /
            (((tempo * 192 * scale) / 60000) * 0.32064),
        ),
    });
    const gap = scale === 1 ? 7 : 4;
    const transfers = [];
    if (["memory", "after"].includes(mode))
      transfers.push({ tick: 84, length: 131, small: true, skipped: mode === "after" });
    const patterned = [
      "two",
      "chase",
      "both",
      "skip",
      "middle",
      "after",
      "three",
    ];
    if (patterned.includes(mode))
      transfers.push(jump(mode === "middle" ? 1 : 0, mode === "both"));
    if (mode === "skip")
      transfers.push({ tick: row + 80, small: true, skipped: true, length: 77 });
    const m = patterned.includes(mode)
      ? gap + (mode === "middle" ? 2 : 1)
      : mode === "last"
        ? 4
        : mode === "first"
          ? 2
          : 1;
    transfers.push(jump(m, ["last", "both", "after"].includes(mode)));
    if (mode === "three") transfers.push(jump(m + gap));
    const last = transfers.at(-1);
    const end = row * Math.ceil((last.tick + 2016 / scale + 180) / row);
    cases[[mode, tempo, scale].join("_")] = {
      mode,
      tempo,
      scale,
      transfers,
      end,
      clock: !["last", "middle", "three"].includes(mode),
      flags: ["memory", "chase", "after", "three"].includes(mode) ? 3 : 0,
      pattern: Math.floor(last.tick / row) + 1,
    };
  }
}
async function source(p) {
  const d = await openSonDocument(await song(p.tempo, p.scale, 0));
  try {
    d.setSongFlags({
      ...d.songFlags(),
      flag32bBit5: !!p.flags,
      flag32bBit6: !!p.flags,
      midiClockTxOff: !p.clock,
    });
    const first = d.arrangeEntries()[0],
      stop = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    for (let at = 0; at < p.end; at += row) {
      const pat = 1 + at / row;
      if (at)
        assert(d.insertArrangeEntry({ ...first, pattern: pat, tick: at }) >= 0);
      const notes = [];
      for (let t = 0; t < row - 23; t += 32)
        notes.push({
          key: 42 + ((5 * pat + t / 32) % 45),
          start: t,
          end: t + 23,
          velocity: 65 + pat,
        });
      for (const [j, v] of p.transfers.entries()) {
        const tick = v.tick - at;
        if (tick < 0 || tick >= row) continue;
        d.createTrack(pat, 0);
        assert(
          d.addSysexPacket(pat, 0, tick, [
            0x7d,
            ...Array.from(
              { length: v.length - 3 },
              (_, i) => (i + 2 * j) & 127,
            ),
          ]) >= 0,
        );
        if (!v.skipped && !v.small)
          for (const key of [35, 96])
            notes.push({
              key,
              start: Math.max(0, tick - 4),
              end: Math.min(row - 1, tick + 35),
              velocity: 85,
            });
      }
      d.createTrack(pat, 1);
      d.setTrackNotes(pat, 1, notes);
      if (p.flags) {
        d.insertEvent(pat, 1, 12, 12, 27 + pat, 0, 0);
        d.insertEvent(pat, 1, 11, 34, 7, 90 + pat, 0);
      }
      const tr = d
        .songData()
        .patterns[pat].tracks.find((t) => t.trackIndex === 1);
      d.setTrackParams(pat, 1, { ...tr.params, channel: 2 + (pat % 6) });
    }
    assert(d.insertArrangeEntry({ ...stop, tick: p.end }) >= 0);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
module.exports = { cases, source };
if (require.main === module) void main(cases, source);
