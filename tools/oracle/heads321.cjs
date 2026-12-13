// Compare full and miniature heads under both stem directions in 3.21.
const assert = require("node:assert/strict");
const { cases, reference, partProbes } = require("./staff321.cjs");
const { compare, summarize } = require("./sheet-diff.cjs");
const { entries, add, note } = partProbes();

for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [id, key] of [
      ["low", 65],
      ["high", 74],
    ]) {
      for (const ticks of [192, 384, 768]) {
        add(
          "oval" + dpi + "_" + size + "_" + id + ticks,
          [note(0, ticks, key)],
          { dpi, size },
        );
      }
      for (const miniatureSize of [false, true]) {
        const events = Array.from({ length: 14 }, (_, i) =>
          note(i * 48, (i + 1) * 48, key),
        );
        const attributes = Object.fromEntries(
          events.map((e, i) => [i, { notehead: i, miniatureSize }]),
        );
        add(
          "varhead" + dpi + "_" + size + "_" + id + Number(miniatureSize),
          events,
          { dpi, size, attributes },
        );
      }
    }
  }

for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [code, key] of [
      ["up", 65],
      ["down", 74],
    ]) {
      for (const [id, ticks, notehead, miniatureSize] of [
        ["solid", 192, 0, true],
        ["open", 384, 0, true],
        ["ring", 768, 0, true],
        ["flag", 96, 0, true],
        ["none", 384, 13, false],
        ["blank", 768, 13, false],
      ]) {
        const attributes = { 0: { notehead, miniatureSize } };
        add(
          "mini" + dpi + "_" + size + "_" + code + id,
          [note(0, ticks, key)],
          { dpi, size, attributes },
        );
      }
    }
  }
async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, entries);
  const results = { ordinary: [], styles: [], miniature: [] };
  for (const key of names.length ? names : Object.keys(entries)) {
    assert(entries[key], "Unknown print test " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const category = key.startsWith("oval")
      ? "ordinary"
      : key.startsWith("mini")
        ? "miniature"
        : "styles";
    const page = await compare(path, entries[key]);
    const stats = summarize([page]);
    if (process.env.SON_PRINT_DETAILS) console.log(key, stats);
    assert.equal(stats.distance9, 0, key);
    results[category].push(page);
  }
  for (const [name, pages] of Object.entries(results))
    if (pages.length) console.log(name, summarize(pages));
}
if (require.main === module) void main();
module.exports = { entries };
