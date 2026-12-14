// Isolated print comparisons for slurs, wedges, lines and arrows.
// Strip the same staff without its marks to recover the pen positions.
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { cases, surface, reference } = require("./staff321.cjs");

const pages = {};
const row = (subtype, values, at = () => ({})) =>
  values.map((value, i) => ({
    subtype,
    tick: i * 768,
    channel: 0,
    lengthTicks: 576,
    value,
    yOffset: 15,
    ...at(i),
  }));
const curve = (a, opts) => row(64, a, opts);
const line = (a, opts) => row(65, a, opts);
for (const dpi of [180, 72, 300]) {
  const base = {
    dpi,
    width: { 72: 448, 180: 896, 300: 1400 }[dpi],
    bars: 4,
    fixed: 2,
  };
  const add = (name, marks, opts = {}) => {
    const id = "span" + dpi + name;
    pages[id] = { ...base, marks, ...opts };
    cases[id] = pages[id];
  };
  const vals = [60, 63, 65, 68];
  add("blank", []);
  add("curve", curve(vals));
  add(
    "flat",
    curve([64, 64, 64, 64], (i) => ({ y2Offset: [0, 4, -6, 1][i] })),
  );
  add(
    "spread",
    curve([54, 57, 71, 74], (i) => ({ yOffset: i >= 2 ? 18 : 11 })),
  );
  add(
    "steep",
    curve([56, 60, 68, 72], (i) => ({
      yOffset: [19, 12, 12, 19][i],
      y2Offset: [8, -8, -8, 8][i],
    })),
  );
  add(
    "rise",
    curve([62, 62, 66, 66], (i) => ({
      y2Offset: [2, -2, 3, -3][i],
      xOffset: [3, 4, -2, 1][i],
      x2Offset: [-5, 1, 2, -2][i],
    })),
  );
  add(
    "short",
    curve(vals, () => ({ lengthTicks: 192 })),
  );
  add(
    "half",
    curve(vals, () => ({ lengthTicks: 384 })),
  );
  add(
    "bent",
    curve([59, 69, 69, 59], (i) => ({
      yOffset: [10, 18, 10, 18][i],
      y2Offset: [-7, 7, -7, 7][i],
      lengthTicks: 192,
    })),
  );
  add(
    "wedge",
    line([8, 10, 5, 7], (i) => ({ kind: i % 2 })),
  );
  add(
    "wide",
    line([1, 2, 4, 14], (i) => ({
      kind: 1 - (i % 2),
      xOffset: 5 - i * 3,
      x2Offset: i * 3 - 5,
    })),
  );
  add(
    "plains",
    line([62, 64, 66, 68], (i) => ({
      kind: 2,
      xOffset: [1, -3, 2, -4][i],
      x2Offset: 4 - i * 3,
    })),
  );
  add(
    "ending",
    line([64, 68, 60, 64], (i) => ({ kind: 3, text: i % 2 ? "1." : "" })),
  );
  add(
    "arrows",
    line([56, 56, 68, 68], (i) => ({ kind: i + 4 })),
  );
  add(
    "tail",
    line([80, 60, 50, 68], (i) => ({ kind: i + 4, lengthTicks: 192 })),
  );
  add(
    "motion",
    line([4, 6, 69, 65], (i) => ({
      tick: 96 + i * 768,
      lengthTicks: 384,
      kind: i,
    })),
  );
  for (const k of [0, 1, 2, 5, 8, 15])
    add("weight" + k, curve(vals), { weight: k });
  for (const n of [1, 2, 3]) {
    add("small" + n + "blank", [], { flags: [n] });
    add("small" + n, curve(vals), { flags: [n] });
    add(
      "small" + n + "line",
      line([6, 8, 66, 68], (i) => ({ kind: i })),
      { flags: [n] },
    );
  }
  for (const [kind, value] of [
    [-1, 61],
    [0, 8],
    [1, 8],
    [2, 71],
    [3, 64],
    [4, 64],
    [5, 55],
  ])
    add("split" + (kind + 1), [
      {
        subtype: kind === -1 ? 64 : 65,
        kind: Math.max(0, kind),
        tick: 768 + 192,
        lengthTicks: 960,
        value,
        yOffset: 14,
        channel: 0,
      },
    ]);
  add("longblank", [], { bars: 6 });
  for (const len of [0, 1, 48, 95, 96, 97, 192, 768, 1776]) {
    for (const subtype of [64, 65]) {
      const id = "break" + subtype + "t" + len;
      add(
        id,
        [
          {
            subtype,
            tick: 960,
            lengthTicks: 576 + len,
            value: subtype === 64 ? 61 : 9,
            kind: 0,
            yOffset: 14,
            channel: 0,
            x2Offset: 2,
            y2Offset: 1,
          },
        ],
        { bars: len > 1536 ? 6 : 4 },
      );
    }
  }
  for (const k of [0, 1, 2, 3])
    add(
      "ramp" + k,
      line([60 + k, 71 - k, 70 + k, 63 - k], () => ({
        kind: 2,
        xOffset: 7 * k - 9,
        x2Offset: 4 - k,
      })),
    );
  add(
    "middle",
    curve([65, 68, 64, 62], (i) => ({
      tick: i * 768 + 48,
      lengthTicks: 384,
      xOffset: 3 - i * 2,
      x2Offset: 2 * i - 1,
    })),
  );
  add(
    "edges",
    curve(vals, () => ({ lengthTicks: 768 })),
  );
  add(
    "origin",
    curve([60, 62, 66, 68], (i) => ({
      yOffset: [0, 4, -1, 10][i],
      y2Offset: 1,
    })),
  );
  add(
    "reverse",
    curve([67, 67, 62, 62], (i) => ({
      lengthTicks: 6,
      xOffset: i % 2 ? 4 : 0,
      x2Offset: -3,
      y2Offset: 4,
    })),
  );
  add(
    "upright",
    line([55, 75, 50, 78], (i) => ({
      lengthTicks: 6,
      kind: i < 2 ? 2 : i + 2,
      xOffset: 2,
      x2Offset: 2,
    })),
  );
}
function projections() {
  const entries = {};
  for (const dpi of [72, 180, 300]) {
    const p = pages["span" + dpi + "break64t97"];
    for (const tick of [0, 384, 768, 960, 1152, 1344])
      for (const after of [1, 2, 3, 4]) {
        const mark = {
          ...p.marks[0],
          tick,
          lengthTicks: 1536 + 96 + after - tick,
        };
        entries["carry" + dpi + "_" + tick + "_" + after] = {
          ...p,
          marks: [mark],
        };
      }
  }
  return entries;
}
const frames = new Map();
const ink = (data, i) => (data[i >> 3] >> (7 - (i & 7))) & 1;
function nearest(data, i, width) {
  const column = i % width;
  for (let y = -1; y <= 1; y++)
    for (let x = -1; x <= 1; x++)
      if (column + x >= 0 && column + x < width && ink(data, i + x + y * width))
        return true;
  return false;
}
async function frame(dir, name, path) {
  if (frames.has(name)) return frames.get(name);
  const p = pages[name];
  const { height } = surface(p),
    { width } = p;
  const pbm = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      path ?? (await reference(resolve(dir), name, false)),
      "-c:v",
      "pbm",
      "-f",
      "image2pipe",
      "-",
    ],
    { maxBuffer: 4e6 },
  );
  const byteLength = (height * width) / 8;
  const original = pbm.subarray(pbm.indexOf(10, 3) + 1);
  assert.equal(original.length, byteLength);
  const bitmap = await require("./staff-raster.cjs").render(p, {
    legacySlurs: true,
  });
  assert.equal(bitmap.length, byteLength);
  const f = { original, bitmap };
  if (!p.marks.length) frames.set(name, f);
  return f;
}
async function check(dir, name, p, path) {
  const prefix = p.flags ? "small" + p.flags[0] : p.bars === 6 ? "long" : "";
  const base = await frame(dir, "span" + p.dpi + prefix + "blank");
  const image = await frame(dir, name, path);
  if (!p.marks.length) return;
  const { width } = p,
    { bitmap, original } = image;
  const totals = [0, 0, 0, 0, 0, 0];
  for (let b = 0; b < bitmap.length; b++) {
    const bg = base.original[b] | base.bitmap[b];
    if (!((original[b] | bitmap[b]) & ~bg)) continue;
    for (let z = 0; z < 8; z++) {
      if (bg & (128 >> z)) continue;
      const i = b * 8 + z,
        src = ink(original, i),
        dst = ink(bitmap, i);
      totals[0] += src;
      totals[1] += dst;
      if (src === dst) continue;
      totals[src ? 2 : 3]++;
      if (!nearest(src ? bitmap : original, i, width)) {
        totals[src ? 4 : 5]++;
      }
    }
  }
  const [source, output, missing, added, farMissing, farAdded] = totals;
  assert(source > 0 && output > 0, name + " has no exposed marks");
  if (name === "span180break64t97")
    assert.equal(missing + added, 0, "16-bit slur continuation changed");
  // Shorten a border by a dot or round the slope of a diagonal slightly
  // differently, but don't allow whole lines or arrowheads to disappear.
  assert(
    farMissing === 0 &&
      farAdded <= 2 &&
      missing + added <= Math.max(16, 0.08 * source),
    [name, ...totals].join(" "),
  );
  return { source, output, missing, added, farMissing, farAdded };
}

module.exports = { pages, check, projections };
if (require.main === module) {
  const [dir, mode, ...filter] = process.argv.slice(2);
  assert.ok(dir && ["record", "compare"].includes(mode));
  (async () => {
    const sweep = filter[0] === "projections";
    if (sweep) filter.shift();
    const samples = sweep
      ? {
          ...Object.fromEntries(
            Object.entries(pages).filter(([key]) => /^span\d+blank$/.test(key)),
          ),
          ...projections(),
        }
      : pages;
    Object.assign(cases, samples);
    Object.assign(pages, samples);
    let count = 0;
    const stats = {
      pages: 0,
      exact: 0,
      source: 0,
      output: 0,
      missing: 0,
      added: 0,
      farMissing: 0,
      farAdded: 0,
    };
    for (const [name, p] of Object.entries(samples)) {
      if (filter.length && !filter.includes(name)) continue;
      try {
        const path = await reference(resolve(dir), name, mode === "record");
        if (mode === "compare") {
          const diff = await check(dir, name, p, path);
          if (diff) {
            for (const [key, n] of Object.entries(diff)) stats[key] += n;
            if (!diff.missing && !diff.added) stats.exact++;
            stats.pages++;
          }
        }
        count++;
        if (mode === "record") console.log(name);
      } catch (e) {
        console.error(name, (e.stderr?.toString() || e.message).slice(-260));
        process.exitCode = 1;
      }
    }
    console.log({ count, mode, ...(mode === "compare" ? stats : {}) });
  })();
}
