// Short gaps between complete SysEx packets before and after a locate.
// Use only with file-backed Hatari. Each payload uses development ID 7D.
const { source, main } = require("./transfer-series321.cjs");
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
  [240, 2],
  [61.25, 2],
  [144, 1],
  [160, 2],
]) {
  for (const [kind, start, gap, amount, after = 0] of [
    ["follow", 192, 0, 0, 1],
    ["lost", 0, 0, 0, 120],
    ["tail", 47, 0, 0, 450],
    ["next", 360, 1, 0.75],
    ["early", 6, 4, 0.5],
    ["tick", 73, 7, 0.25],
    ["eighth", 0, 8, 0.5],
    ["busy", 288, 14, 0.1],
    ["late", 381, 32, 0.6],
    ["near", 192, 86, 0.7],
    ["lead", 0, 48, 128],
    ["rest", 248, 56, 192],
    ["three", 96, 36, 0.4, 12],
    ["mixed", 0, 20, 0.45, 240],
  ])
    for (let j = 0; j < 3; j++) {
      const step = 48 * scale,
        t = start + gap;
      const lag =
        j === 0
          ? 1690
          : Math.ceil((t * scale + 1570) / step) * step -
            t * scale +
            (j === 1 ? -2 : 1);
      const rate = ((tempo * 192 * scale) / 60000) * 0.32064;
      const head =
        amount >= 1 ? amount : Math.round((511 + lag / rate) * amount);
      const used = Math.max(0, head - (gap * scale) / rate);
      const length = 511 + Math.round(lag / rate - used);
      const transfers = [];
      if (head) transfers.push({ tick: start, length: head, small: true });
      transfers.push({ tick: t, length });
      if (after)
        transfers.push({
          tick: t + after,
          length: [21, 128, 519][j],
          small: true,
          skipped: true,
        });
      const end = 768 * Math.ceil((t + 2100 / scale + 192) / 768);
      cases[[kind, tempo, scale, j].join("_")] = {
        tempo,
        scale,
        transfers,
        end,
        clock: j !== 2,
        same: j === 1,
        hit: j !== 0,
        burst: true,
      };
    }
}
module.exports = { cases, source };
if (require.main === module) void main(cases);
