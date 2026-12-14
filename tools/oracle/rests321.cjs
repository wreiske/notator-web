// Compare holds, gaps and compound pulses on complete 3.21 print pages.
// Build each input through the public Rust adapter. No example songs,
// original fonts or rendered pages are needed in the repository.
const assert = require("node:assert/strict");
const { cases, reference, surface, partProbes } = require("./staff321.cjs");
const { compare, bitmap, distance, summarize } = require("./sheet-diff.cjs");

const { entries, add, note } = partProbes();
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

// Additional controls for the end mark. Keep them separate so earlier
// captures of the 812-page suite remain directly comparable.
function endMarks() {
  const p = entries.restM1d6;
  const low = { dpi: 72, width: 672, height: 1024 };
  return {
    small: { ...p, ...low },
    large: { ...p, dpi: 300, width: 1544, height: 2100 },
    multi: { ...p, events: [note(0, 36), note(48, 84), note(96, 116)] },
    stacc: { ...p, events: [note(12, 24)] },
    quarter: entries.restN2d6,
    narrow: { ...p, width: 680 },
    simple: { ...p, fixed: 0 },
    short: { ...entries.restM1d48, ...low },
    short2: { ...entries.restM1d24, ...low },
    rest: { ...p, staff: { ...p.staff, showRests: true } },
    m2: { ...p, events: [note(0, 24), note(128, 224)], bars: 2, ticks: 256, fixed: 2 },
    m3: { ...p, events: [note(0, 24), note(128, 224), note(256, 320)], bars: 3, ticks: 384, fixed: 3 },
    q32: { ...p, staff: { ...p.staff, displayQuantize: 12 } },
    q16: { ...p, staff: { ...p.staff, displayQuantize: 10 } },
    qdef: { ...p, staff: { ...p.staff, displayQuantize: 0 } },
  };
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
  const control = names[0] === "end-marks";
  if (control) names.shift();
  const probes = control ? endMarks() : entries;
  Object.assign(cases, probes);
  const groups = new Map();
  const clean = [];
  for (const key of names.length ? names : Object.keys(probes)) {
    const p = probes[key];
    assert(p, "Unknown printed duration test " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const other = control && (p.bars !== 1 || p.staff.displayQuantize != null);
    const category = other ? "Other grids and line lengths" :
      control ? "End bracket controls" : suite(key, p);
    let result;
    if (control || category === "Triplet denominators") {
      // Check both normal output and the optional historical printer mark.
      const size = surface(p);
      const a = bitmap(path, size);
      const { render } = require("./staff-raster.cjs");
      const b = await render(p);
      const legacy = await render(p, { legacyEndBracket: true });
      const measure = (x, y) => ({
        wanted: distance(x, y, size.width),
        drawn: distance(y, x, size.width),
      });
      result = measure(a, legacy);
      const normal = measure(a, b);
      if (!control) clean.push(normal);
      const step = { 72: 6, 180: 12, 300: 20 }[size.dpi];
      const n = (size.width / 8) * (Math.floor(p.gaps[0] * step / 6) + 5 * step);
      assert.deepEqual(b.subarray(0, n), legacy.subarray(0, n), key);
      const marked = other ? ["q16", "qdef", "m2"].includes(key)
        : p.fixed === 1 && p.ticks % 3 !== 0;
      assert.equal(normal.drawn[9], 0, key);
      assert.equal(normal.wanted[9] > 0, marked, key);
      if (!marked) assert.deepEqual(b, legacy, key);
    } else result = await compare(path, p);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(result);
    const stats = summarize([result]);
    if (process.env.SON_PRINT_DETAILS) console.log(key, stats);
    assert.equal(stats.distance5, 0, key);
  }
  for (const [category, pages] of groups)
    console.log(category, summarize(pages));
  if (clean.length)
    console.log("Triplet denominators without the extra mark", summarize(clean));
}
if (require.main === module) void main();
module.exports = { entries, endMarks };
