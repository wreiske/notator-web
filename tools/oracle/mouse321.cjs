// Reproduce monochrome Matrix input timing with Hatari. The original
// redraw can land either side of a button-up. Keep the first result
// and each distinct later result for the same pointer trail.
const { existsSync } = require("node:fs");
const { resolve, join } = require("node:path");
const assert = require("node:assert/strict");
const {
  cases: base,
  digest,
  actual,
  source,
  actions,
} = require("./matrix321.cjs");
const { editorSession } = require("./mark321.cjs");
const groups = {
  modifiers: {},
  held: {},
  grid: {},
  paths: {},
  crossing: {},
  follow: {},
  interior: {},
};

for (const hi of [false, true]) {
  const tag = hi ? "hi" : "lo";
  for (const name of [
    "lowPitch",
    "lowMove",
    "lowLength",
    "lowGraphic",
    "beamLength14",
    "draw280",
    "erase",
    "paint",
    "deposit16",
    "sample",
  ]) {
    for (let mask = 0; mask < 8; mask++) {
      const item = { ...base[name], hi, mask, control: !!(mask & 2) };
      groups.modifiers[tag + "_" + name + "_" + mask] = item;
      // Release well clear of the next repeat in a separate run.
      if (["paint", "deposit16"].includes(name))
        groups.interior[tag + "_" + name + "_" + mask + "_safe"] = {
          ...item,
          held: 21,
        };
    }
  }
  for (const dy of [
    0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 26, 28, 40, 44, 46, 62, 76, 82,
    108,
  ])
    groups.grid["grid" + +hi + "at" + dy] = {
      ...base.draw280,
      hi,
      points: [[330, 228 + dy]],
    };
  for (const control of [false, true]) {
    const prefix = +hi + "c" + +control;
    for (const name of ["paint", "deposit16", "sweep", "chord", "carry"]) {
      for (const held of [10, 16, 25, 34, 42, 53])
        groups.paths["path" + prefix + "k" + name + "t" + held] = {
          ...base[name],
          hi,
          held,
          control,
        };
    }
    for (const pick of [2, 0])
      for (const held of [20, 45, 69, 92, 115]) {
        const item = base[pick ? "sample" : "sampleFirst"];
        groups.crossing[
          "pick" + +hi + "n" + pick + "c" + +control + "t" + held
        ] = { ...item, hi, control, held, aim: true };
      }
    const a = [300, 238],
      b = hi ? [276, 330] : [276, 280],
      c = [334, 312];
    for (const [name, points] of Object.entries({
      ab: [a, b],
      ba: [b, a],
      abc: [a, b, c],
      cab: [c, a, b],
      ba2: [b, a, [334, 340]],
      aa: [a, [300, 248]],
      a2: [a, [300, 312]],
      abc2: [a, c, b],
    }))
      for (const held of [19, 26, 54]) {
        const index = points[0] === a ? 0 : points[0] === b ? 2 : null;
        groups.crossing["cross" + prefix + name + "t" + held] = {
          index,
          points,
          right: true,
          hi,
          held,
          control,
        };
      }
    const scale = hi ? 2 : 1;
    const press = { ...base.erase, hi, control, held: control ? 16 : 60 };
    for (const tick of [
      1024, 1102, 1104, 1106, 1134, 1136, 1140, 1152, 1156, 1192, 1248, 1400,
      1500, 1536, 1800, 2280, 2610, 3160, 4900,
    ])
      groups.follow["follow" + prefix + "n" + tick] = {
        ...press,
        next: tick / scale,
      };
    for (const delta of [-120, -32, -4, -1, 0, 1, 4, 32, 120])
      groups.follow["over" + prefix + "d" + delta] = {
        ...press,
        next: 192 + delta,
        third: 1560 / scale,
      };
  }
}
for (const held of [32, 56, 82, 110, 138, 164, 190]) {
  for (const name of [
    "draw280",
    "erase",
    "eraseSecond",
    "sample",
    "hiDraw",
    "hiFine",
    "deposit16",
    "paint",
    "second",
  ]) {
    const item = base[name];
    groups.held[name + "_" + held] = {
      ...item,
      control: item.points.length === 1,
      held,
    };
  }
}
const cases = Object.assign({}, ...Object.values(groups));
// Inspect the polling boundary in finer detail for eight trails. This
// changes only the wait before button down. Keep the first three runs
// separate so a later match never counts as an exact first-run result.
const boundary = new Set([
  "hiDraw_190",
  "hiFine_190",
  "paint_190",
  "path0c0ksweept34",
  "cross0c0ba2t26",
  "cross0c0abc2t19",
  "cross0c1cabt54",
  "path1c1ksweept34",
]);
function lags(p, key) {
  if (boundary.has(key))
    return [0, 3, 7, 1, 2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14];
  return p.right && (p.points.length > 1 || (p.next == null && p.held))
    ? [0, 3, 7]
    : [0];
}
async function main() {
  const [path, mode, part = "0", parts = "1"] = process.argv.slice(2);
  assert(path && ["export", "compare", "record"].includes(mode));
  assert(
    Number.isInteger(+parts) &&
      +parts > 0 &&
      Number.isInteger(+part) &&
      +part >= 0 &&
      +part < +parts,
  );
  assert(mode === "record" || +parts === 1);
  const root = resolve(path);
  const results = {},
    counts = {};
  let i = 0,
    errors = 0,
    captures = 0;
  for (const [group, items] of Object.entries(groups)) {
    const stats = (counts[group] = {
      total: 0,
      varied: 0,
      first: 0,
      three: 0,
      any: 0,
    });
    for (const [key, p] of Object.entries(items)) {
      const hashes = [];
      for (const lag of lags(p, key)) {
        if (i++ % Number(parts) !== Number(part)) continue;
        const name = lag ? key + "_lag" + lag : key;
        try {
          const bytes = await source(p);
          const ref = editorSession(
            root,
            name,
            bytes,
            actions({ ...p, lag }),
            mode === "record" && !existsSync(join(root, name + ".SON")),
          );
          hashes.push(digest(ref));
          if (++captures % 50 === 0 && mode === "record")
            console.error(captures, name);
        } catch (e) {
          errors++;
          console.error(name, e.message.slice(0, 120));
        }
      }
      results[key] = hashes;
      if (mode === "compare") {
        stats.total++;
        if (new Set(hashes).size > 1) stats.varied++;
        const match = hashes.indexOf(digest(await actual(p)));
        if (match === 0) stats.first++;
        if (match >= 0 && match < 3) stats.three++;
        if (match !== -1) stats.any++;
        else console.log("unmatched", key);
      }
    }
  }
  if (mode === "export" && !errors)
    console.log(JSON.stringify(results, null, 2));
  if (mode === "compare") console.log(counts);
  console.error(captures, "emulator saves,", errors, "capture errors");
  if (
    errors ||
    (mode === "compare" && Object.values(counts).some((s) => s.total !== s.any))
  )
    process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { groups, cases, lags };
