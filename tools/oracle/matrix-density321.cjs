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
// Keep the same pitches while varying the non-note records in the
// release search, between gestures and completely beyond the viewport.
const controls = {};
for (const count of [1, 3, 7, 16, 24, 56])
  for (const traffic of [4, 32, 96, 224])
    for (const region of ["gate", "page", "later"])
      for (const hi of [false, true])
        for (const control of [false, true]) {
          const k = [count, traffic, region, +hi, +control].join("_");
          controls[k] = {
            count,
            traffic,
            region,
            hi,
            control,
            layout: 2,
            right: true,
            index: null,
            points: [[354, 276]],
            held:
              148 +
              ((17 * count + 13 * traffic + 57 * hi + 41 * control) % 213),
          };
        }
// An independent test with a controller at the snapped start and lane
// data on both sides of the insertion cursor. Use new counts, hold
// lengths and target rows to exercise repeat timing and event order.
const scramble = {};
for (const count of [2, 5, 11, 28, 43, 62])
  for (const traffic of [6, 19, 52, 110])
    for (const region of ["stream", "split"])
      for (const hi of [false, true])
        for (const control of [false, true]) {
          const k = [count, traffic, region, +hi, +control].join("_");
          const target = (region === "stream" ? 480 : 288) / (hi ? 2 : 1);
          scramble[k] = {
            count,
            traffic,
            region,
            target,
            hi,
            control,
            layout: 2,
            right: true,
            index: null,
            points: [[354, 228 + ((hi ? 2 : 1) * target) / 8]],
            held:
              94 + ((53 * count + 31 * traffic + 71 * hi + 29 * control) % 283),
          };
        }
// Compare equal-size lists made up of very different note/controller
// counts. Keep the velocities, gate shape and press position constant.
const lists = {};
for (const count of [1, 11, 30, 52])
  for (const records of [
    108, 120, 124, 126, 127, 128, 129, 130, 132, 136, 140, 144, 156, 172,
  ])
    for (const hi of [false, true])
      for (const control of [false, true]) {
        const k = [count, records, +hi, +control].join("_");
        lists[k] = {
          count,
          traffic: records - 2 * count,
          region: "page",
          hi,
          control,
          layout: 2,
          right: true,
          index: null,
          points: [[354, 276]],
          held: 329,
        };
      }
// Independent of the cost estimate. Mix chords with different controller
// densities and cross the GEM thumb-size boundary in both directions.
const scroll = {};
for (const records of [
  87, 103, 117, 122, 125, 133, 137, 143, 149, 163, 183, 209, 243, 291, 354, 436,
  438, 466,
])
  for (const divisor of [3, 4, 7, 13])
    for (const hi of [false, true])
      for (const control of [false, true]) {
        const k = [records, divisor, +hi, +control].join("_");
        const count = Math.floor(records / divisor);
        const y = 242 + 2 * ((records * 11 + divisor * 19) % 32);
        const z = ((records + divisor) % 3) - 1;
        scroll[k] = {
          count,
          traffic: records - 2 * count,
          region: divisor < 6 ? "stream" : "split",
          target: 6 * (y - 228),
          grid: 2 + (records % 5),
          z,
          hi,
          control,
          right: true,
          index: null,
          points: [[354, y]],
          held:
            119 +
            ((records * 67 + divisor * 17 + hi * 37 + control * 71) % 273),
        };
      }
// Keep the list size fixed while moving controller rows through the new
// gate and through each of the visible list lines on either side.
const cursor = {};
for (const count of [2, 14, 50])
  for (const after of [0, 1, 2, 3, 4, 6, 8, 20, 44, 79])
    for (const offset of [16, 104])
      for (const hi of [false, true])
        for (const control of [false, true]) {
          const k = [count, after, offset, +hi, +control].join("_");
          cursor[k] = {
            count,
            traffic: 80,
            after,
            offset,
            hi,
            control,
            layout: 2,
            right: true,
            index: null,
            points: [[354, 276]],
            held:
              155 +
              ((after * 33 + count * 19 + offset + hi * 53 + control * 61) %
                244),
          };
        }
// Leave these layouts out of calibration. Vary the chord, controller
// traffic, cursor and release independently, including below the fold.
const repeat = {};
for (let i = 0; i < 80; i++)
  for (const hi of [false, true])
    for (const control of [false, true]) {
      const key = [i, +hi, +control].join("_");
      const y = 246 + 2 * ((i * 31) % 54);
      const z = ((i * 7) % 3) - 1;
      repeat[key] = {
        count: 5 + ((i * 53 + 11) % 157),
        traffic: (i * 73) % 167,
        grid: 1 + ((i * 19) % 8),
        region: ["stream", "split", "later", "page", "gate"][i % 5],
        target: i % 5 < 2 ? 5 * (y - 228) : undefined,
        z,
        hi,
        control,
        right: true,
        index: null,
        points: [[354, y]],
        via: y >= 328 && z ? [186, 236] : undefined,
        held: 85 + ((i * 29 + hi * 19 + control * 41) % 315),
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
    for (let i = 0; i < p.traffic; i++) {
      const start = p.offset
        ? 384 / (p.hi ? 2 : 1) + (i < p.after ? p.offset + i : i - p.traffic)
        : p.target
          ? i === 0
            ? p.target
            : p.region === "split" && i % 3 === 0
              ? 1600 + i
              : (19 * i) % (p.target + 85)
          : p.region === "later"
            ? 1600 + i
            : p.region === "page"
              ? 240 + i
              : 1 + Math.floor((i * 3 * p.count) / p.traffic);
      const status = [11, 10, 13, 14][i % 4];
      assert(
        d.insertEvent(
          1,
          0,
          status,
          start,
          status === 11 ? 1 : 42 + (i % 19),
          20 + (i % 100),
          0,
        ) >= 0,
      );
    }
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
  const groups = {
    cases,
    mixed,
    varied,
    via,
    zooms,
    controls,
    scramble,
    lists,
    scroll,
    cursor,
    repeat,
  };
  const tracks = groups[selection[0]] ? groups[selection.shift()] : cases;
  const root = resolve(folder);
  const redraw = process.env.ORACLE_MATRIX_INPUT === "redraw";
  process.env.ORACLE_MATRIX_INPUT = redraw ? "redraw" : "1";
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
      if ((tracks === varied && via[k]) || tracks === repeat) assert(Math.abs(drift) <= 4);
      else assert.equal(drift, 0);
      for (const sample of pt) assert.deepEqual(sample, [p.points[0][0], y, 2]);
      const r = digest(ref);
      out[k] = drift ? [pt.length, r, y] : [pt.length, r];
      if (redraw) {
        const work = JSON.parse(readFileSync(join(root, k, "redraw.json")));
        assert.equal(work.length, pt.length);
        out[k] = work;
      }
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
module.exports = {
  source,
  cases,
  mixed,
  varied,
  via,
  zooms,
  controls,
  scramble,
  lists,
  scroll,
  cursor,
  repeat,
  simulate,
};
if (require.main === module) void main();
