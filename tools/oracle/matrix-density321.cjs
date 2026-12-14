// Use the Atari input log to separate placement from the redraw clock.
// Only generated tracks are run on 3.21. No ink, key identity or resulting
// note data enter the replay.
const { readFileSync, existsSync } = require("node:fs"),
  { resolve, join } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { source: base, editorSession, body } = require("./mark321.cjs");
const { actions, digest, gesture } = require("./matrix321.cjs");
const { inputEdit } = require("./matrix-input321.cjs");
const cases = {};
for (const count of [
  3, 7, 12, 21, 48, 96, 192, 1, 2, 4, 5, 6, 8, 10, 14, 16, 24, 32, 64, 128, 256,
  384,
])
  for (const hidden of [false, true])
    for (const hi of [false, true])
      for (const control of [false, true]) {
        const key = [count, +hidden, +hi, +control].join("_");
        cases[key] = {
          count,
          hidden,
          hi,
          control,
          index: null,
          right: true,
          points: [[330, 266]],
          held: 360,
        };
      }

// Independent diagonal and offscreen layouts with new hold lengths.
const mixed = {};
for (const count of [3, 9, 15, 18, 29, 37, 52, 75, 109, 146, 229, 320])
  for (const layout of [2, 3, 4])
    for (const hi of [false, true])
      for (const control of [false, true]) {
        const k = [count, layout, +hi, +control].join("_");
        const held = [119, 178, 237, 318, 401][
          (count + layout + Number(hi) + 2 * Number(control)) % 5
        ];
        mixed[k] = {
          count,
          layout,
          hi,
          control,
          index: null,
          right: true,
          z: layout === 4 ? 0 : layout - 3,
          points: [[330, 266]],
          held,
        };
      }
// Held out from redraw calibration. Change the pitches, spacing, gates,
// hit row and press duration together at three different zoom settings.
const varied = {};
for (const count of [2, 5, 11, 23, 49, 95, 135, 172, 231, 335])
  for (let grid = 1; grid <= 6; grid++)
    for (const hi of [false, true])
      for (const control of [false, true]) {
        const k = [count, grid, +hi, +control].join("_");
        varied[k] = {
          count,
          grid,
          hi,
          control,
          right: true,
          index: null,
          z: (grid % 3) - 1,
          points: [[354, 240 + 2 * ((count * grid) % 47)]],
          held: 81 + ((5 * count + 37 * grid + 43 * hi + 73 * control) % 293),
        };
      }
// Small relative IKBD deltas on the way back from a zoom click can
// land at a different row. Approach the same cells via a higher point
// to exercise the originally requested location independently.
const via = Object.fromEntries(
  Object.entries(varied)
    .filter(([, p]) => p.z && p.points[0][1] >= 328)
    .map(([k, p]) => [k, { ...p, via: [186, 236] }]),
);
// Move the zoom independently of the track density. Each track appears
// at all four magnifications with and without Ctrl, in both resolutions.
const zooms = {};
for (const count of [7, 22, 75, 114, 200, 308])
  for (const spacing of [2, 5])
    for (const z of [-2, -1, 0, 1])
      for (const hi of [false, true])
        for (const control of [false, true]) {
          const k = [count, spacing, z, +hi, +control].join("_");
          zooms[k] = {
            count,
            spacing,
            hi,
            control,
            right: true,
            index: null,
            z,
            points: [[354, 252 + 2 * ((count + 5 * spacing) % 27)]],
            held:
              144 +
              ((43 * count + 31 * spacing + 97 * hi + 17 * control) % 239),
          };
        }
async function source(p) {
  const d = await openSonDocument(await base(p));
  try {
    const points = Array.from({ length: p.count }, (_, i) => {
      if (p.spacing) {
        const start = p.spacing * i;
        return {
          key: i % 13 === 12 ? 29 : 36 + ((11 * i) % 32),
          start,
          end: start + 5 + ((13 * i) % 59),
          velocity: 72 + (i % 41),
        };
      }
      if (p.grid) {
        const start = Math.floor(i / p.grid) * (17 - p.grid);
        return {
          key: i && i % 9 === 0 ? 24 : 40 + ((i * 7) % 27),
          start,
          end: start + 9 + ((i + 6 * p.grid) % 48),
          velocity: 62 + (i % 52),
        };
      }
      if (p.layout) {
        const start = 3 * i,
          key =
            i === 0
              ? 42
              : p.layout === 4 && i % 3
                ? 12 + (i % 15)
                : 42 + (i % 20);
        return {
          key,
          start,
          end: start + (p.layout === 3 ? 6 : 30),
          velocity: 75,
        };
      }
      const start =
        i === 0 ? 0 : p.hidden ? 1200 + 12 * i : Math.floor(i / 20) * 24;
      return {
        key: 42 + (i % 20),
        start,
        end: start + 18,
        velocity: 65 + (i % 50),
      };
    });
    d.setTrackNotes(1, 0, points);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function simulate(p, bytes) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.eventSnapshot(1, 0);
    const op = gesture(p, s);
    const m = require("../../lib/notator/matrix-mouse.ts");
    if (op.notes.length || op.erase.length)
      d.applyEventEdit(1, 0, s, m.stampCommand(op, 0));
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, mode = "record", ...selection] = process.argv.slice(2);
  assert(folder && ["record", "compare", "progress", "export"].includes(mode));
  const groups = { mixed, varied, via, zooms };
  const tracks = groups[selection[0]] ? groups[selection.shift()] : cases;
  const root = resolve(folder);
  process.env.ORACLE_MATRIX_INPUT = "1";
  let count = 0,
    failed = 0,
    miss = 0,
    samples = 0;
  const out = {};
  for (const k of selection.length ? selection : Object.keys(tracks)) {
    const p = tracks[k];
    if (mode === "progress" && !existsSync(join(root, k, "pointer.json")))
      continue;
    try {
      const bytes = await source(p);
      const ref = editorSession(
        root,
        k,
        bytes,
        actions(p),
        mode === "record" && !existsSync(join(root, k, "pointer.json")),
      );
      const input = JSON.parse(readFileSync(join(root, k, "pointer.json")));
      const hand = input.filter((a) => a[2] === "matrix" && a[3] === 2);
      const pt = hand.map(([, , , b, , x, y]) => [x, y, b]);
      assert(pt.length > 0, "no press");
      const y = pt[0][1];
      const drift = y - p.points[0][1];
      if (tracks === varied && via[k]) assert(Math.abs(drift) <= 4);
      else assert.equal(drift, 0);
      for (const sample of pt) assert.deepEqual(sample, [p.points[0][0], y, 2]);
      const r = digest(ref);
      out[k] = drift ? [pt.length, r, y] : [pt.length, r];
      const hit = drift ? { ...p, points: [pt[0].slice(0, 2)] } : p;
      const predicted = digest(await simulate(hit, bytes));
      if (predicted !== r) miss++;
      const measured = await inputEdit(p, pt, bytes);
      assert.equal(digest(measured), r, "sample replay");
      samples += pt.length;
      count++;
      if (mode === "record" && count % 20 === 0)
        console.log({ k, count, miss, samples });
    } catch (e) {
      failed++;
      if (failed <= 15) console.error(k, e.message.slice(0, 131));
    }
  }
  if (mode === "export" && !failed) console.log(JSON.stringify(out));
  else console.log({ count, failed, samples, miss });
  if (failed) process.exitCode = 1;
}
module.exports = { source, cases, mixed, varied, via, zooms, simulate };
if (require.main === module) void main();
