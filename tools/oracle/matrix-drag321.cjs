// C:3e47e and C:3d702. Probe hits with no pre-labelled note, axis,
// handle, or direction. Use only pointer positions and held buttons.
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { plan } = require("./gesture321.cjs");
const { editorSession } = require("./mark321.cjs");
const matrix = require("./matrix321.cjs");
const cases = {};
for (const hi of [false, true]) {
  const scale = hi ? 2 : 1;
  const prefix = hi ? "hi" : "lo";
  // The second note starts between two rows. Sweep both ends of
  // its gate. Shift the original attack to test odd row boundaries
  // even though the IKBD adapter moves two pixels per mouse count.
  for (const off of [5, hi ? 9 : 13]) {
    const start = Math.floor(((384 + off) * scale) / 8);
    const length = Math.floor((100 * scale) / 8);
    const rows = new Set();
    for (const center of [
      start,
      start + length,
      start + length - Math.floor((length + 4) / 4),
    ]) {
      for (let i = -4; i <= 4; i++) rows.add((center + i) & ~1);
    }
    for (const row of rows)
      for (const right of [false, true]) {
        const y = 228 + row;
        const trail = right
          ? [[276, y, 2]]
          : [
              [276, y, 1],
              [276, y + (hi ? -16 : 16), 1],
            ];
        cases[prefix + "y" + off + "r" + row + (right ? "R" : "L")] = {
          hi,
          off,
          trail,
        };
      }
  }
  const y = hi ? 330 : 280;
  for (let dx = -10; dx <= 10; dx += 2)
    for (const right of [false, true]) {
      const x = 276 + dx;
      const trail = right
        ? [[x, y, 2]]
        : [
            [x, y, 1],
            [x + 26, y, 1],
          ];
      cases[prefix + "x" + dx + (right ? "R" : "L")] = { hi, trail };
    }
  // Initial diagonal, then a held left drag on each side of the
  // time/pitch lock. Pitch follows the column under the mouse.
  for (const x of [298, 300, 304])
    for (const d of [-14, -8, -6, -4, -2, 0, 2, 4, 6, 8, 14]) {
      cases[prefix + "x" + x + "d" + d] = {
        hi,
        trail: [
          [x, 238, 1],
          [x + d, 258, 1],
        ],
      };
    }
  for (const dy of [-4, -2, 2, 4, 6, 8, 14, 16]) {
    cases[prefix + "dy" + dy] = {
      hi,
      trail: [
        [276, y, 1],
        [276, y + dy, 1],
        [316, y + dy, 1],
      ],
    };
  }
  for (const [axis, first, last] of [
    ["pitch", [324, 238], [324, 272]],
    ["time", [300, 256], [330, 256]],
    ["turn", [308, 238], [324, 258]],
    ["corner", [300, 258], [316, 272]],
  ])
    for (const second of [false, true]) {
      const trail = [
        [300, 238, 1],
        [...first, 1],
      ];
      if (second) trail.push([...first, 3]);
      trail.push([...last, second ? 3 : 1]);
      cases[prefix + axis + (second ? "Both" : "Left")] = { hi, trail };
    }
}
function actions({ trail }) {
  const script = ["28 @55 18 @130 37 @90"];
  let buttons = 0;
  for (const [x, y, next] of trail) {
    if (next !== buttons && buttons) script.push("r @36");
    script.push(x + "," + y);
    if (!buttons) script.push(next === 1 ? "l" : "r");
    script.push(next === 2 ? "@12" : "@40");
    buttons = next;
  }
  if (buttons & 2) script.push("R");
  if (buttons & 1) script.push("L");
  script.push("@70 c 18 @90");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
async function actual(p) {
  const { inputEdit } = require("./matrix-input321.cjs");
  return inputEdit(p, p.trail);
}
async function main() {
  const [path, mode, part = "0", parts = "1", ...names] = process.argv.slice(2);
  assert(path && ["record", "compare", "export"].includes(mode));
  assert(+part >= 0 && +part < +parts);
  const hashes = {};
  let errors = 0,
    i = 0;
  for (const key of names.length ? names : Object.keys(cases)) {
    if (i++ % Number(parts) !== Number(part)) continue;
    const p = cases[key];
    try {
      const ref = editorSession(
        resolve(path),
        key,
        await matrix.source(p),
        actions(p),
        mode === "record",
      );
      hashes[key] = matrix.digest(ref);
      if (mode === "compare") assert.deepEqual(await actual(p), ref);
      if (mode === "record" && Object.keys(hashes).length % 25 === 0)
        console.error(key);
    } catch (e) {
      console.error(key, e.message.slice(0, 210));
      errors++;
    }
  }
  if (mode === "export" && !errors)
    console.log(JSON.stringify(hashes, null, 2));
  else
    console.error(
      Object.keys(hashes).length,
      "Matrix drags,",
      errors,
      "failures",
    );
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, actions, actual };
