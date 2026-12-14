// 3.21 overload with saved TRUE Program and TRUE Volume switches.
// The probes use 7D messages, file-backed MIDI and a memory-only sink.
const { cases: series, source, main } = require("./transfer-series321.cjs");
const { cases: near } = require("./close-transfers321.cjs");
const assert = require("node:assert/strict");
const cases = {};
for (const [tempo, scale] of [
  [120, 2],
  [180, 1],
  [144, 2],
  [144.01, 2],
  [92.11, 1],
  [130, 1],
  [189.75, 2],
  [240, 1],
]) {
  for (const [family, i, layout] of [
    ["attack", 0, 0],
    ["early", 1, 1],
    ["lead", 2, 2],
    ["later", 0, 3],
    ["near", 1, 4],
    ["late", 2, 5],
    ["three", 0, 6],
    ["busy", 0, 7],
  ]) {
    const name = [family, tempo, scale, i].join("_");
    // The "three" probe has an intentionally lost SysEx tail. Here
    // keep both packets, so we can inspect full MIDI channel output.
    const original = series[name] ?? near[name];
    const transfers = original.transfers.filter((t) => !t.skipped);
    for (const flags of [0, 1, 2, 3]) {
      const setup = {
        ...original,
        transfers,
        flags,
        configure(doc) {
          doc.setSongFlags({
            ...doc.songFlags(),
            flag32bBit5: !!(flags & 1),
            flag32bBit6: !!(flags & 2),
          });
          const times = new Set();
          for (const { tick, small } of transfers) {
            if (tick >= 80) times.add(tick - 66);
            if (small) times.add(tick + 1);
            else {
              times.add(tick);
              times.add(tick + 90);
              times.add(tick + 622);
            }
          }
          times.add(original.end - 40);
          for (const slot of layout & 1 ? [6, 8] : [6]) {
            doc.createTrack(1, slot);
            const track = doc
              .songData()
              .patterns[1].tracks.find((t) => t.trackIndex === slot);
            const ch = slot === 6 ? 5 : 14;
            doc.setTrackParams(1, slot, { ...track.params, channel: ch });
            let serial = 0;
            for (const t of Array.from(times).sort((a, b) => a - b)) {
              const n = serial++ + ch;
              const events = [
                [10, 71, 12 + n],
                [12, 30 + n, 0],
                [13, 90 + n, 0],
                [14, 0, 70 + n],
                [11, 7, 99 - n],
                [11, 10, 47 + n],
                [11, 11, 120 - n],
                [11, 1, 41 + n],
                [11, 71, 30 + n],
                [11, 64, n % 2 ? 0 : 100],
              ];
              for (const [j, [kind, a, b]] of events.entries()) {
                const tick = t + ((j + layout) % events.length);
                assert(doc.insertEvent(1, slot, kind, tick, a, b, ch - 1) >= 0);
              }
            }
          }
        },
      };
      cases[name + "_" + flags] = setup;
    }
  }
}
module.exports = { cases, source };
if (require.main === module) void main(cases);
