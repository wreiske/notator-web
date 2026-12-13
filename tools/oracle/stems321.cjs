// The same rhythm and staff layout, printed by Notator SL and the player.
// Hold the emulator in Page Preview long enough to finish even the densest page.
const assert = require("node:assert/strict");
const { cases, reference } = require("./staff321.cjs");
const { compare, summarize } = require("./sheet-diff.cjs");
const probes = {};
for (const dpi of [180, 72, 300]) {
  for (let size = 0; size < 4; size++) {
    for (const count of [4, 8, 16, 32, 64]) {
      const key = `tails${dpi}_${size}_${count}`;
      probes[key] = {
        dpi,
        width: { 72: 512, 180: 1024, 300: 1536 }[dpi],
        height: { 72: 768, 180: 1504, 300: 2432 }[dpi],
        rhythm: [count],
        flags: [8 + size],
        bars: count === 4 ? 2 : 1,
        seq: [65, 74, 60, 77, 55, 81, 67, 72],
        extraVbl:
          count === 64 &&
          ((dpi === 180 && size === 3) || (dpi === 300 && size === 0))
            ? 2300
            : 0,
      };
    }
  }
}
for (const count of [4, 8, 16, 32]) {
  for (let size = 0; size < 4; size++) {
    probes[`ext180_${size}_${count}`] = {
      dpi: 180,
      width: 1488,
      height: 1600,
      rhythm: [count],
      flags: [8 + size],
      gaps: [122],
      bars: 32 / count,
      seq: [
        40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69,
        71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88, 89, 91, 93,
      ],
    };
  }
}

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, probes);
  const list = names.length ? names : Object.keys(probes);
  if (mode === "compare" && !names.length && process.env.SON_STAFF_CAPTURES)
    list.push(...Object.keys(cases).filter((key) => /^wrap(16|32)_/.test(key)));
  const pages = [],
    narrow = [];
  for (const key of list) {
    const p = cases[key];
    const path = await reference(
      /^wrap/.test(key) ? (process.env.SON_STAFF_CAPTURES ?? dir) : dir,
      key,
      mode === "record",
    );
    if (mode === "record") continue;
    const result = await compare(path, p);
    if (p.dpi === 72 && p.flags[0] === 10 && p.rhythm[0] >= 32) {
      // The original repeats the beginning of a beat too wide for this page.
      narrow.push(result);
    } else {
      pages.push(result);
      assert.equal(summarize([result]).distance9, 0, key);
    }
  }
  if (mode === "compare") {
    console.log("Stems and flags", summarize(pages));
    if (narrow.length)
      console.log("Repeated beat on narrow original", summarize(narrow));
  }
}
if (require.main === module) void main();
module.exports = { probes };
