// Cross every saved Format, Matrix zoom, modifier chord and gesture at
// both file resolutions. Each pass covers every triple independently.
const { editorSession } = require("./mark321.cjs"),
  { plan } = require("./gesture321.cjs");
const matrix = require("./matrix321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { inputEdit } = require("./matrix-input321.cjs");
const {
  matrixStep,
  matrixZoom,
} = require("../../lib/notator/event-graphics.ts");
const { resolve, join } = require("node:path"),
  { createHash } = require("node:crypto"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const cases = {};
const modes = [
  "place",
  "lift",
  "pitch",
  "time",
  "length",
  "both",
  "earlier",
  "sample",
];
const mods = [42, 29, 56];
for (let pass = 0; pass < modes.length; pass++)
  for (const hi of [false, true])
    for (let zoom = 0; zoom < 10; zoom++)
      for (let format = 0; format < 12; format++)
        for (let mask = 0; mask < 8; mask++) {
          const mode = modes[(format + zoom + mask + pass) % modes.length];
          const key = [+hi, zoom, format, mask, mode].join("_");
          cases[key] = {
            pass,
            hi,
            z: zoom - 4,
            format,
            mask,
            mode,
            right: ["sample", "lift", "place"].includes(mode),
          };
        }
async function source(p) {
  const d = await openSonDocument(await matrix.source(p));
  try {
    const step = matrixStep(matrixZoom[4 + p.z]);
    const len = (36 * step) / (p.hi ? 2 : 1);
    // Keep the note and its length handle equally accessible at every zoom.
    d.setTrackNotes(1, 0, [
      { start: 0, end: len, key: 65, velocity: 55 },
      { start: 389, end: 489, key: 62, velocity: 60 },
      { start: 780, end: 900, key: 67, velocity: 65 },
    ]);
    const bytes = Buffer.from(d.toBytes());
    bytes.writeUInt16BE(p.format, 0x20);
    return bytes;
  } finally {
    d.close();
  }
}
function trail(p) {
  const note = [300, 238, 1],
    blank = [330, 296, 2],
    hit = [300, 238, 2];
  const taps = (b) => [b, ...(p.mask & 2 ? [b] : [])];
  switch (p.mode) {
    case "place":
      return taps(blank);
    case "sample":
      return [note, ...taps(blank)];
    case "lift":
      return taps(hit);
    case "pitch":
      return [note, [324, 238, 1]];
    case "time":
      return [note, [300, 268, 1]];
    case "earlier":
      return [note, [300, 216, 1]];
    case "length":
      return [
        [300, 262, 1],
        [300, 278, 1],
      ];
    case "both":
      return [note, [324, 238, 1], [324, 238, 3], [324, 270, 3]];
  }
}
function actions(p) {
  const a = ["28 @55 18 @130 37 @90"];
  if (p.z > 0) a.push("d42");
  for (let i = 0; i < Math.abs(p.z); i++) a.push("96 @48");
  if (p.z > 0) a.push("u42 @36");
  const points = trail(p);
  if (p.mode === "sample") {
    a.push("300,238 l @22 L @75");
    points.shift();
  }
  const keys = mods.filter((_, i) => p.mask & (1 << i));
  const [x, y, b] = points.shift();
  a.push(x + "," + y, ...keys.map((k) => "d" + k));
  if (b === 2) a.push("r @12 R");
  else {
    a.push("l @40");
    let buttons = 1;
    for (const [cx, cy, next] of points) {
      if (next !== buttons) a.push("r @36");
      a.push(cx + "," + cy, "@40");
      buttons = next;
    }
    if (buttons === 3) a.push("R");
    a.push("L");
  }
  a.push(...keys.reverse().map((k) => "u" + k), "@64 c 18 @90");
  return Buffer.from(plan({ actions: a.join(" "), capture: false }));
}
async function actual(p, bytes) {
  return inputEdit(p, trail(p), bytes ?? (await source(p)));
}

// One digest per resolution, magnification and FORMAT, preserving the
// individual key and complete saved event hash for all 64 actions.
function summaries(hashes) {
  assert.equal(Object.keys(hashes).length, 15360);
  const groups = new Map();
  for (const key of Object.keys(hashes).sort()) {
    const { hi, z, format } = cases[key];
    const group = [+hi, z + 4, format].join("_");
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(key + " " + hashes[key] + "\n");
  }
  return Object.fromEntries(
    [...groups].map(([name, entries]) => {
      assert.equal(entries.length, 64, name);
      return [
        name,
        createHash("sha256").update(entries.join("")).digest("hex"),
      ];
    }),
  );
}
async function main() {
  const [folder, op, part = "0", parts = "1", ...ids] = process.argv.slice(2);
  assert(folder && ["record", "compare", "progress", "export"].includes(op));
  if (op === "record") {
    process.env.ORACLE_MATRIX_INPUT = "1";
    process.env.ORACLE_NO_ENTRY_KEY = "1";
  }
  const root = resolve(folder),
    hashes = {};
  const inputs = new Map();
  let i = 0,
    fail = 0;
  for (const key of ids.length ? ids : Object.keys(cases)) {
    if (i++ % Number(parts) !== Number(part)) continue;
    const p = cases[key];
    if (op === "record" && p.pass < Number(process.env.ORACLE_FIRST_PASS ?? 0))
      continue;
    try {
      const have = fs.existsSync(join(root, key, "result.SON"));
      if (!have && op === "progress") continue;
      const group = [+p.hi, p.z, p.format].join("_");
      if (!inputs.has(group)) inputs.set(group, await source(p));
      const bytes = inputs.get(group);
      const target = editorSession(
        root,
        key,
        bytes,
        actions(p),
        op === "record" && !have,
        8,
      );
      hashes[key] = matrix.digest(target);
      if (op === "export") continue;
      const found = await actual(p, bytes);
      if (!target.equals(found)) {
        console.error(
          key,
          "diff",
          target.toString("hex"),
          found.toString("hex"),
        );
        fail++;
      }
      if (op === "record" && Object.keys(hashes).length % 25 === 0)
        console.log("captured", Object.keys(hashes).length, key);
    } catch (e) {
      console.error(key, "error", e.message.slice(0, 150));
      fail++;
    }
  }
  if (op === "export" && !fail)
    console.log(JSON.stringify(summaries(hashes), null, 2));
  else console.log(Object.keys(hashes).length, "cases", fail, "differences");
  if (fail) process.exitCode = 1;
}
if (require.main === module) void main();
module.exports = { cases, source, trail, actions, actual, summaries };
