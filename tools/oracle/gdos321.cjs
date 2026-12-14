// Synthetic text and lyric pages. Use the same local FONTS2 directory in
// the emulated C: drive and in this comparison. No fonts are distributed.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { cases, reference, surface } = require("./staff321.cjs");
const { bitmap, distance, summarize } = require("./sheet-diff.cjs");
const { render } = require("./staff-raster.cjs");
const { parseGdosFont } = require("../../lib/son-parser/wasm-adapter.ts");
function fontPages() {
  const out = {};
  for (const dpi of [72, 180, 300]) {
    const base = {
      dpi,
      width: { 72: 448, 180: 896, 300: 1400 }[dpi],
      bars: 4,
      fixed: 2,
      gaps: [96],
    };
    const add = (prefix, fonts, change = () => ({}), extra = {}) => {
      const marks = ["Tip", "WI", "go", "To"].map((text, i) => ({
        tick: i * 768 + 192,
        subtype: 60,
        fontStyle: 2,
        value: 0,
        text,
        yOffset: -6,
        ...change(i),
      }));
      out[prefix + dpi] = {
        ...base,
        marks,
        fonts: fonts && {
          directory: "C:\\FONTS2\\",
          names: ["ATSS10.FNT", "ATSS10SP.FNT", "ATSS10LS.FNT"],
          ...fonts,
        },
        ...extra,
      };
    };
    out["clear" + dpi] = { ...base, marks: [] };
    add("font", {});
    add("skip", { skip: true });
    add("global", { globalFlag: false });
    add("fx", {}, (i) => ({ value: [1, 2, 4, 8][i] }));
    add("big", { styleIndex: 10 }, () => ({ fontStyle: 10 }));
    add("verse", {}, () => ({ subtype: 61 }));
    add("ivory", { names: ["ATTR12.FNT", "ATTR12SP.FNT", "ATTR12LS.FNT"] });
    add("brass", { names: ["ATTR10.FNT", "ATTR10SP.FNT", "ATTR10LS.FNT"] });
    for (const n of [1, 2, 3]) {
      const extra = {
        flags: [n],
        height: dpi === 72 && n === 2 ? 1080 : undefined,
        control: "grid" + n + "_" + dpi,
      };
      add("staff" + n + "_", {}, () => ({}), extra);
      out[extra.control] = { ...base, ...extra, marks: [] };
    }
    for (let i = 0; i < 5; i++)
      for (const name of ["system", "face", "tiny"])
        add(
          name + i + "_",
          name === "system" ? null : { skip: name === "tiny" },
          (j) => ({
            fontStyle: name === "system" ? 0 : 2,
            textPosition: i,
            xOffset: j - 2,
            yOffset: j % 2 ? -12 : -6,
          }),
        );

    for (const [face, names] of Object.entries({
      sans: undefined,
      serif: ["ATTR12.FNT", "ATTR12SP.FNT", "ATTR12LS.FNT"],
    })) {
      const table = names ? { names } : {};
      for (const scale of [
        "scale1To1",
        "scale2To1",
        "scale3To2",
        "scale2To3",
        "scale1To2",
      ]) {
        add(face + scale + "_", { ...table, scale }, (i) => ({
          text: ["W", "Apa", "wk", "S7"][i],
          textPosition: 4,
          yOffset: -12,
        }));
      }
      for (const [i, values] of [
        [0, [1, 2, 4, 8]],
        [1, [16, 32, 64, 127]],
        [2, [5, 9, 12, 17]],
        [3, [65, 66, 68, 72]],
      ]) {
        add(face + "ink" + i + "_", table, (j) => ({
          text: "Spa",
          textPosition: 4,
          value: values[j],
          yOffset: -12,
        }));
      }
    }
    for (const n of [1, 2, 3])
      add("builtin" + n + "_", { names: [], slots: [n, n, n] }, () => ({
        textPosition: 4,
      }));
    add("morefx", {}, (i) => ({ value: [16, 32, 64, 127][i] }));
    for (const [stem, chordStyles] of Object.entries({
      root: [2, 1],
      suffix: [0, 2],
      names: [2, 2],
      factory: [0, 1],
    })) {
      const chord = (i) => ({
        subtype: 59,
        fontStyle: 0,
        value: [0, 5, 7, 9][i],
      });
      add(stem + "_", { chordStyles }, (i) => ({
        ...chord(i),
        text: ["6", "7", "m", "9|7"][i],
      }));
      add(stem + "s_", { chordStyles }, (i) => ({
        ...chord(i),
        value: [1, 3, 6, 8][i],
        text: "m7",
      }));
    }
    for (const [i, text] of [
      "work",
      "Consider",
      "Beautiful day",
      "Wanderlust",
      "Beautiful-",
      "Consider-",
    ].entries())
      add("fit" + i + "_", {}, () => ({ subtype: 61, text }));
    for (const scale of ["scale2To1", "scale1To2", "scale3To2", "scale2To3"])
      add(scale + "_", { scale });
  }
  return out;
}
const probes = fontPages();
Object.assign(cases, probes);
async function readFonts() {
  const root = process.env.NOTATOR321_PROGRAM_DIR;
  assert(
    root,
    "Point NOTATOR321_PROGRAM_DIR to the emulated C: drive containing FONTS2",
  );
  const localFonts = {};
  for (const p of Object.values(probes))
    for (const name of p.fonts?.names ?? [])
      localFonts[name] ??= await parseGdosFont(
        new Uint8Array(readFileSync(join(root, "FONTS2", name))),
      );
  return localFonts;
}
async function compare(dir, names = Object.keys(probes)) {
  const localFonts = await readFonts(),
    cache = new Map(),
    results = [];
  async function pair(k) {
    if (cache.has(k)) return cache.get(k);
    const p = probes[k];
    const pair = [
      bitmap(await reference(dir, k, false), surface(p)),
      await render(p, { localFonts, legacyFontReduction: true }),
    ];
    if (!p.marks.length) cache.set(k, pair);
    return pair;
  }
  for (const key of names) {
    const p = probes[key];
    if (!p.marks.length) continue;
    const blank = await pair(p.control ?? "clear" + p.dpi);
    const [a, b] = (await pair(key)).map((image, i) =>
      image.map((n, j) => n & ~blank[i][j]),
    );
    const result = {
      wanted: distance(a, b, p.width),
      drawn: distance(b, a, p.width),
    };
    if (process.env.SON_PRINT_DETAILS)
      console.log(key, ...Object.values(summarize([result])).slice(1));
    results.push(result);
  }
  return {
    ...summarize(results),
    exact: results.filter(
      (r) =>
        !r.wanted.slice(1).some(Boolean) && !r.drawn.slice(1).some(Boolean),
    ).length,
    withinOne: results.filter(
      (r) =>
        !r.wanted.slice(2).some(Boolean) && !r.drawn.slice(2).some(Boolean),
    ).length,
  };
}
module.exports = { probes, compare, readFonts };
async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(
    dir && ["compare", "record"].includes(mode),
    "Supply a capture directory and record or compare",
  );
  if (mode === "record") {
    await readFonts();
    for (const k of names.length ? names : Object.keys(probes))
      await reference(dir, k, true);
  } else {
    const stats = await compare(dir, names.length ? names : undefined);
    console.log(stats);
    assert(
      stats.pages && stats.original && stats.rendered,
      "No lettering on the selected pages",
    );
    assert.equal(
      stats.distance5,
      0,
      "Lettering differs by more than four dots",
    );
  }
}
if (require.main === module) void main();
