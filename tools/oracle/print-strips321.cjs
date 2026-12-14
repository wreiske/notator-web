const { suites } = require("./off-grid321.cjs");
const { cases, reference } = require("./staff321.cjs");
const { resolve, join } = require("node:path");
const { readFileSync } = require("node:fs");
const { printerTiles, IMG_PROFILES } = require("../../lib/score/img.ts");
const { render } = require("./staff-raster.cjs");
const { bitmap, distance, summarize } = require("./sheet-diff.cjs");
const assert = require("node:assert/strict");

// Vary last pitch across the automatic stem boundary on every driver
// and note length. Use a high first note as an independent control.
const probes = {};
for (const [name, p] of Object.entries(suites.coarse)) {
  if (p.fixed !== 3) continue;
  for (const end of [60, 65, 67, 69, 71, 76]) {
    for (const start of [65, 76]) {
      const events = p.events.map((note, i) => ({
        ...note,
        key: [start, 67, end][i],
      }));
      probes[name + "_" + start + "_" + end] = { ...p, events };
    }
  }
}
const stock = {};
for (const [key, p] of Object.entries(probes)) {
  if ([65, 71, 76].includes(p.events[2].key))
    stock["stock_" + key] = { ...p, ...IMG_PROFILES["img" + p.dpi] };
}
Object.assign(cases, probes, stock);

const {
  matchBracket,
  compareInk,
} = require("../../lib/score/print-compare.ts");
const {
  decodeGemImg,
  encodeGemImg,
} = require("../../lib/son-parser/wasm-adapter.ts");

function sampledInputs(dir, name, p) {
  const src = JSON.parse(readFileSync(join(dir, name, "stems.json"), "utf8"));
  const { columns } = printerTiles(p);
  const passes = stock[name] ? (p.dpi === 72 ? 2 : 3) : p.dpi === 300 ? 3 : 1;
  const tick = p.ticks;
  const actions = JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  const end = 2600 + actions.find(([frame]) => frame > 0)[0];
  const frame = 2600 + actions.filter(([, a]) => a === "keypress 25").at(-1)[0];
  // One preview refresh follows the horizontal passes.
  const rows = src.filter(([v]) => v >= frame && v < end);
  assert.equal(rows.length, passes * columns + 1, name);
  return rows.slice(0, -1).map(([, at, limit, word]) => {
    assert.equal(at, tick);
    assert.equal(limit, tick);
    return (word & 1) === 0 ? 0 : word & 0x8000 ? -1 : 1;
  });
}
async function evaluate(dir, name, record) {
  const p = probes[name] ?? stock[name];
  assert(p, name);
  const file = await reference(resolve(dir), name, record);
  const inputs = sampledInputs(dir, name, p);
  const referenceBytes = readFileSync(file);
  const img = await decodeGemImg(referenceBytes);
  assert.equal(img.width, p.width);
  assert.equal(img.height, p.height);
  const a = bitmap(file, p);
  assert.deepEqual(Buffer.from(img.pixels), a, name);
  assert.deepEqual(
    Buffer.from(
      await encodeGemImg(img.pixels, { ...p, pixelWord: img.pixelWidth }),
    ),
    referenceBytes,
  );
  const print = (legacyBracketStrips) =>
    render(p, { legacyEndBracket: true, legacyBracketStrips });
  const { rows, columns } = printerTiles(p);
  const up = await print(Array(rows * columns).fill(1));
  const down = await print(Array(rows * columns).fill(-1));
  const detected = matchBracket(p, img.pixels, up, down);
  const diff = async (dirs) => {
    const b = await print(dirs);
    const measures = {
      wanted: distance(a, b, p.width),
      drawn: distance(b, a, p.width),
    };
    for (const r of [0, 1, 4, 8]) {
      const score = compareInk(p, b, a, r);
      const sum = (bins) => bins.slice(r + 1).reduce((acc, n) => acc + n, 0);
      assert.equal(score.onlyPrint, sum(measures.drawn), name);
      assert.equal(score.onlyArchive, sum(measures.wanted), name);
    }
    return measures;
  };
  return {
    inputs: inputs.length,
    manual: inputs,
    detected,
    auto: await diff(),
    sampled: await diff(inputs),
    archive: await diff(detected),
  };
}
async function main() {
  const [dir, mode, suite = "large", ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  process.env.ORACLE_STEM_INPUT = "1";
  assert(["large", "stock"].includes(suite));
  const results = [];
  for (const name of names.length
    ? names
    : Object.keys(suite === "stock" ? stock : probes)) {
    const res = await evaluate(dir, name, mode === "record");
    results.push(res);
    const mx = summarize([res.archive]).distance5;
    const inputError = summarize([res.sampled]).distance5;
    if (mx || inputError) {
      console.log(
        name,
        mx,
        inputError,
        res.manual.join(","),
        res.detected.slice(0, res.manual.length).join(","),
      );
      process.exitCode = 1;
    }
  }
  console.log(
    "Inputs",
    results.reduce((s, p) => s + p.inputs, 0),
  );
  for (const mode of ["auto", "sampled", "archive"]) {
    const pages = results.map((x) => x[mode]);
    const matching = pages.filter((p) => !summarize([p]).distance5).length;
    console.log(mode, matching, summarize(pages));
  }
}
if (require.main === module) main();
module.exports = { probes, stock, evaluate };
