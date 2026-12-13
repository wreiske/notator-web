// Compare holds, gaps and compound pulses on complete 3.21 print pages.
// Build each input through the public Rust adapter. No example songs,
// original fonts or rendered pages are needed in the repository.
const assert = require("node:assert/strict");
const { cases, reference, surface } = require("./staff321.cjs");
const { compare, bitmap, distance, summarize } = require("./sheet-diff.cjs");

const entries = {};
const note = (start, end, key = 65) => ({ key, start, end, velocity: 80 });
const add = (name, events, p = {}) => {
  const dpi = p.dpi ?? 180,
    size = p.size ?? 0;
  entries[name] = {
    dpi,
    width: { 72: size === 2 ? 1344 : 672, 180: 1144, 300: 1544 }[dpi],
    height: { 72: size === 2 ? 1600 : 1024, 180: 1700, 300: 2100 }[dpi],
    flags: [size],
    gaps: [65],
    fixed: 1,
    bars: 1,
    staff: { showRests: false, interpretation: false },
    events,
    ...p,
  };
};
for (const i of [
  1, 2, 3, 4, 6, 7, 8, 10, 12, 14, 15, 16, 17, 18, 20, 22, 24, 28, 30, 31, 32,
  34, 36, 40, 44, 46, 47, 48, 52, 54, 56, 58, 60, 61, 62, 63,
]) {
  const t = i * 12;
  add("restE" + i, [note(0, t)]);
  add("restB" + i, [note(t, 768)]);
}
for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [key, ev] of Object.entries({
      quarter: [note(192, 384), note(576, 768)],
      half: [note(384, 576)],
      eighth: [note(96, 192), note(288, 384), note(480, 576), note(672, 768)],
      small: [12, 24, 48, 96, 192, 384].map((t) => note(t, 2 * t)),
      manual: [0, 384, 576, 672, 720, 744, 756].map((start, i, a) =>
        note(start, a[i + 1] ?? 768, 0),
      ),
      whole: [note(768, 960)],
    })) {
      add("rest" + dpi + "_" + size + "_" + key, ev, {
        size,
        dpi,
        ...(key === "whole" ? { bars: 2, fixed: 2 } : {}),
      });
    }
  }
for (const d of [4, 8, 16, 2, 32, 6, 12, 24, 48]) {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16]) {
    const t = (n * 768) / d;
    if (t > 3200) continue;
    const o = { ticks: t, meter: [n, d] };
    add("restN" + n + "d" + d, [note(0, Math.min(192, t))], o);
    add("restM" + n + "d" + d, [note(0, t)], o);
  }
}

for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [name, keys] of Object.entries({
      up: [65],
      down: [74],
      stack: [64, 67, 69],
      hi: [79],
      lo: [60],
    })) {
      const o = { dpi, size };
      const events = (a, b) => keys.map((k) => note(a, b, k));
      add("tie" + dpi + "_" + size + "_" + name, events(96, 768), o);
      add("cross" + dpi + "_" + size + "_" + name, events(384, 1152), {
        ...o,
        bars: 2,
        fixed: 2,
      });
      if (name !== "hi" && name !== "lo")
        add("crossline" + dpi + "_" + size + "_" + name, events(384, 1152), {
          ...o,
          bars: 2,
        });
    }
  }

for (const d of [8, 16])
  for (const n of [3, 6, 9, 12, 15, 18]) {
    const t = (n * 768) / d,
      q = 768 / d;
    const o = { ticks: t, meter: [n, d] };
    const addNotes = (code, events) =>
      add("pulse" + n + "d" + d + "_" + code, events, o);
    for (let g = 1; g <= n; g++) {
      if (g === n || (n >= 12 && n !== 18)) continue;
      addNotes("end" + g, [note(0, g * q)]);
      addNotes("start" + g, [note(g * q, t)]);
    }
    for (const k of [1, 2]) {
      addNotes(
        "grid" + k,
        Array.from({ length: n * k }, (_, i) =>
          note((i * q) / k, ((i + 1) * q) / k),
        ),
      );
    }
  }

for (const [n, d] of [
  [36, 8],
  [36, 16],
  [16, 4],
  [18, 4],
  [54, 16],
]) {
  const q = 768 / d,
    t = n * q;
  for (const k of [
    1, 2, 3, 5, 7, 9, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
    27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 38, 39, 40, 42, 45, 48, 51, 54,
  ]) {
    if (k > n) continue;
    add("long" + n + "d" + d + "e" + k, [note(0, k * q)], {
      ticks: t,
      meter: [n, d],
    });
  }
}

function suite(key, p) {
  if (/^(tie|cross)/.test(key)) return "Ties";
  if (/^(pulse|long)/.test(key)) return "Compound and long bars";
  if (!p.meter) return "Rests";
  return [6, 12, 24, 48].includes(p.meter[1])
    ? "Triplet denominators"
    : "Ordinary denominators";
}
async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, entries);
  const groups = new Map();
  const staff = [];
  for (const key of names.length ? names : Object.keys(entries)) {
    const p = entries[key];
    assert(p, "Unknown printed duration test " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const category = suite(key, p);
    let result;
    if (category === "Triplet denominators") {
      // The last column can add a stray 3 below the score in 3.21.
      // Keep the complete comparison and also measure the area through
      // the bottom flag of a 64th rest (five spaces past the top).
      const size = surface(p);
      const a = bitmap(path, size);
      const b = await require("./staff-raster.cjs").render(p);
      const measure = (x, y) => ({
        wanted: distance(x, y, size.width),
        drawn: distance(y, x, size.width),
      });
      result = measure(a, b);
      const n = (size.width / 8) * (p.gaps[0] * 2 + 5 * 12);
      const region = measure(a.subarray(0, n), b.subarray(0, n));
      staff.push(region);
      assert.equal(summarize([region]).distance9, 0, key);
      assert.equal(result.drawn[9], 0, key);
    } else result = await compare(path, p);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(result);
    const stats = summarize([result]);
    if (process.env.SON_PRINT_DETAILS) console.log(key, stats);
    if (category !== "Triplet denominators" || p.ticks % 3 === 0)
      assert.equal(stats.distance9, 0, key);
  }
  for (const [category, pages] of groups)
    console.log(category, summarize(pages));
  if (staff.length)
    console.log("Triplet denominators through the staff", summarize(staff));
}
if (require.main === module) void main();
module.exports = { entries };
