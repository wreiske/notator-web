// Synthetic clefs and meters at all twelve printer and staff combinations.
const assert = require("node:assert/strict");
const { cases, surface, reference } = require("./staff321.cjs");
const { bitmap, distance, ink, summarize } = require("./sheet-diff.cjs");
const entries = {};
for (const dpi of [72, 180, 300])
  for (const size of [0, 1, 2, 3]) {
    const base = {
      dpi,
      width: { 72: size === 2 ? 1344 : 672, 180: 1144, 300: 1544 }[dpi],
      height: { 72: size === 2 ? 1600 : 1024, 180: 1700, 300: 2100 }[dpi],
      flags: [size],
      gaps: [65],
      fixed: 1,
      bars: 1,
    };
    const add = (name, options) => {
      const k = "clef" + dpi + "_" + size + "_" + name;
      entries[k] = { ...base, ...options };
    };
    for (const [upperClef, key] of [43, 65, 77, 53, 57, 53, 50, 31].entries()) {
      add("c" + upperClef, { staff: { upperClef }, seq: [key] });
    }
    for (const [n, d] of [
      [2, 2],
      [3, 4],
      [5, 8],
      [6, 8],
      [7, 16],
      [8, 32],
      [9, 12],
      [10, 4],
      [12, 8],
      [13, 16],
      [19, 24],
      [24, 48],
      [38, 32],
      [49, 16],
      [57, 48],
      [61, 24],
      [75, 48],
      [86, 48],
      [94, 48],
      [1, 6],
      [11, 2],
      [4, 4],
      [99, 32],
    ]) {
      const ticks = (n * 768) / d;
      add("n" + n + "d" + d, {
        ticks,
        meter: [n, d],
        events: [
          { key: 65, start: 0, end: Math.min(192, ticks), velocity: 80 },
        ],
      });
    }
    for (const i of [2, 4])
      add("common" + i, { common: true, meter: [i, i], seq: [65] });
    add("change", {
      seq: [65],
      bars: 3,
      fixed: 3,
      changes: [
        [768, 12, 8],
        [1920, 5, 8],
      ],
      ticks: 2400,
      events: [
        0, 192, 384, 576, 768, 960, 1152, 1344, 1536, 1728, 1920, 2112, 2304,
      ].map((start) => ({
        start,
        end: Math.min(start + 192, 2400),
        velocity: 80,
        key: 65,
      })),
    });
  }

// Keep staff rules, initial barline and notes outside the comparison.
// The region starts high enough to include the octave above the G clef.
const spacings = {
  72: [6, 4, 20, 2],
  180: [12, 6, 4, 20],
  300: [20, 12, 6, 4],
};
const end = { 20: 152, 12: 97, 6: 47, 4: 32, 2: 16 };
function shape(data, p, part) {
  const { width } = surface(p);
  const step = spacings[p.dpi][p.flags[0]],
    top = Math.trunc((step * p.gaps[0]) / 6);
  const margin = { 72: 1, 180: 2, 300: 3 }[p.dpi],
    hair = step === 20 ? 2 : 1;
  const split = { 20: 94, 12: 61, 6: 28, 4: 18, 2: 9 }[step];
  const from = part === "sign" ? split : margin,
    to = part === "sign" ? end[step] : split;
  const region = Buffer.alloc(20 * 8 * step);
  for (let y = -2 * step; y < 6 * step; y++) {
    if (y >= 0 && y < 4 * step + hair && y % step < hair) continue;
    for (let x = from; x < to; x++)
      if (ink(data, width, x, y + top))
        region[(y + 2 * step) * 20 + (x >> 3)] |= 128 >> (x & 7);
  }
  return region;
}
function symbols(a, b, p, part) {
  const x = shape(a, p, part),
    y = shape(b, p, part);
  return { wanted: distance(x, y, 160), drawn: distance(y, x, 160) };
}
async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, entries);
  const pages = [],
    clefs = [],
    signs = [];
  for (const key of names.length ? names : Object.keys(entries)) {
    const p = entries[key];
    assert(p, "Unknown clef case " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const size = surface(p);
    const { render } = require("./staff-raster.cjs");
    const a = bitmap(path, size),
      b = await render(p);
    const c = symbols(a, b, p, "clef"),
      m = symbols(a, b, p, "sign");
    assert.equal(summarize([c]).distance9, 0, key + " clef");
    assert.equal(summarize([m]).distance9, 0, key + " time signature");
    clefs.push(c);
    signs.push(m);
    pages.push({
      wanted: distance(a, b, size.width),
      drawn: distance(b, a, size.width),
    });
    if (process.env.SON_PRINT_DETAILS)
      console.log(key, summarize([c]), summarize([m]));
  }
  if (mode === "compare") {
    console.log("Opening clefs", summarize(clefs));
    console.log("Opening meters", summarize(signs));
    console.log("Full pages including rhythm and rests", summarize(pages));
  }
}
if (require.main === module) void main();
module.exports = { entries, symbols };
