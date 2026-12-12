// Staff, note and bar positions in synthetic Notator 3.21 Page Preview
// images. Only geometric measurements are stored in the test fixture.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { printer, sheets, digest } = require("./format321.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { plan } = require("./gesture321.cjs");

const cases = {},
  narrow = {};
for (const dpi of [72, 180, 300]) {
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      cases[`pair${dpi}_${i}${j}`] = { dpi, flags: [i, j] };
  for (const [key, params] of Object.entries({
    wider: { gaps: [48, 18] },
    closer: { gaps: [18, 50] },
    max: { gaps: [127, 127] },
    zero: { gaps: [0, 0] },
    brace: { flags: [0, 16] },
    bracket: { flags: [0, 4] },
    both: { flags: [0, 20] },
    joined: { flags: [0, 128] },
    mini: { flags: [0, 149] },
    hidden: { flags: [32, 0] },
    blank: { flags: [0, 64] },
    grand: { lower: 32 },
    raised: { lower: 48, flags: [1] },
  }))
    cases[key + dpi] = { dpi, ...params, fixed: 2, bars: 6 };
}
for (const pair of ["01", "10", "02", "12", "23"])
  for (const [key, rhythm] of Object.entries({
    duple: [4, 2],
    bottom: [2, 4],
    top: [4, 1],
    bass: [1, 4],
    late: [3, 4],
    rest: [4, 3],
    fast: [8, 2],
    slow: [1, 1],
  }))
    cases[pair + key] = { dpi: 180, flags: Array.from(pair, Number), rhythm };
function dense(n, width, start = 0) {
  // Sheets that fail to fit even one beat can reprint the same notes
  // indefinitely. Keep those as forward progress tests, separately.
  const bucket =
    width < { 4: 192, 8: 216, 16: 288, 32: 448 }[n] ? narrow : cases;
  bucket[`wrap${n}_${width}${start ? "s" : ""}`] = {
    dpi: 180,
    width,
    start,
    rhythm: [n],
    flags: [8],
  };
}
for (const width of [
  128, 152, 176, 192, 200, 208, 216, 224, 240, 248, 264, 272, 288, 304, 320,
  328, 336, 352, 368, 384, 392, 400, 408, 416, 424, 432, 448, 464, 472, 480,
  496, 512,
])
  dense(4, width);
for (const n of [8, 16, 32])
  for (const width of [160, 216, 288, 352, 448, 496, 528, 672]) dense(n, width);
dense(4, 224, 192);
dense(4, 352, 192);
dense(4, 208, -192);
function surface(p) {
  const [width, height] = {
    72: [448, 712],
    180: [896, 1432],
    300: [1488, 2384],
  }[p.dpi];
  return { width: p.width ?? width, height, dpi: p.dpi };
}
async function song(p, native = false) {
  const d = await newSonDocument();
  try {
    if (native) printer(d, surface(p));
    const bars = p.bars ?? 2;
    d.setPrintPageLayout({
      ...d.printPageLayout(),
      rangeStart: p.start ?? 0,
      rangeEnd: bars * 768,
      flag3e8: true,
      flag3e9: false,
      barNumbersOn: false,
      pageNumbersOn: false,
      barsOrSize3ef: p.fixed ?? 0,
    });
    for (let i = 0; i < (p.width || p.lower ? 1 : 2); i++) {
      const count = p.rhythm?.[i] ?? 4,
        delta = count === 3 ? 192 : 768 / count;
      d.setTrackNotes(
        1,
        i,
        Array.from({ length: bars * count }, (_, n) => {
          const start =
            Math.floor(n / count) * 768 +
            (n % count) * delta +
            (count === 3 ? 192 : 0);
          return { start, end: start + delta, key: 65 + 2 * i, velocity: 80 };
        }),
      );
      const s = d.trackStaffStyle(1, i);
      d.setTrackStaffStyle(1, i, {
        ...s,
        displayQuantize: p.width ? 13 : s.displayQuantize,
        upperGap: p.gaps?.[i] ?? 34,
        lowerGap: p.lower ?? s.lowerGap,
        splitEnabled: !!p.lower,
        raw25: p.flags?.[i] ?? 0,
      });
    }
    return d;
  } catch (e) {
    d.close();
    throw e;
  }
}
async function reference(dir, name, record) {
  const p = cases[name],
    path = join(dir, name),
    d = await song(p, true);
  const actions =
    "28 @55 18 @80 " +
    (p.width ? "" : "22 @65 ") +
    "25 @95 25 @" +
    (p.dpi === 300 ? "2350" : "1350") +
    " c 28 @80 18 @88";
  const files = [
    [".SON", Buffer.from(d.toBytes())],
    [".json", Buffer.from(plan({ actions, capture: false }))],
    [".bin", Buffer.alloc(180, 254)],
  ];
  d.close();
  if (record) {
    mkdirSync(dir, { recursive: true });
    for (const [ext, data] of files)
      writeFileSync(path + ext, data, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        path + ".SON",
        "--input",
        path + ".bin",
        "--editor",
        path + ".json",
        "--work",
        path,
        "--seconds",
        p.dpi === 300 ? "32" : "18",
        "--print-img",
        "--save-result",
      ],
      { stdio: "pipe" },
    );
  }
  for (const [ext, data] of files)
    assert(
      readFileSync(path + ext).equals(data),
      "Changed probe " + name + ext,
    );
  return join(path, "PROBE.IMG");
}
// These probes use F4 and G4 on treble staves. Three steps of
// continuous ink identify a stem, four a bar. At the smallest size, or
// when a zero gap puts one staff directly on another, they can merge.
async function layout(p) {
  const d = await song(p);
  try {
    const { geometry: g, pages } = sheets(d, { full: !p.width }, surface(p));
    return pages[0].systems.flatMap((s) =>
      s.scores.flatMap((t, i) => {
        const part = g.parts[i];
        return t.staffIds.map((id, j) => {
          const y = Math.round(s.y + (j ? part.lower : part.top) * s.scale);
          const bars = t.measures
            .filter((m) => !m.openEnd)
            .map((m) => Math.round(s.x + (m.x + m.width) * s.scale));
          const stems =
            t.staffStyle?.raw25 & 64
              ? []
              : t.measures.flatMap((m) =>
                  m.staves[id].items
                    .filter(
                      (it) =>
                        it.kind === "chord" && it.durationType !== "whole",
                    )
                    .map((it) => {
                      const left =
                        s.x + (m.x + it.x) * s.scale - g.metrics.unit / 2;
                      return Math.round(left) + (part.unit & ~1);
                    }),
                );
          return {
            y,
            step: part.step,
            x: s.x,
            right: Math.round(s.x + t.totalWidth * s.scale),
            bars,
            stems,
          };
        });
      }),
    );
  } finally {
    d.close();
  }
}
function check(path, p, rows) {
  const { width: w, height: h } = surface(p);
  const data = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    path,
    "-c:v",
    "pbm",
    "-f",
    "image2pipe",
    "-",
  ]);
  const header = "P4\n" + w + " " + h + "\n";
  assert.equal(data.subarray(0, header.length).toString(), header);
  assert.equal(data.length, header.length + (w >> 3) * h);
  const ink = (x, y) =>
    data[header.length + (w >> 3) * y + (x >> 3)] & (128 >> (x & 7));
  const columns = (x, y, n) => {
    const hits = [];
    let prev = false;
    for (let a = x; a < w; a++) {
      let b = 0;
      while (b <= n && ink(a, y + b)) b++;
      if (b > n && !prev) hits.push(a);
      prev = b > n;
    }
    return hits;
  };
  const lines = new Set();
  // A tall clef can extend onto the neighboring staff and erase a few
  // dots there. Read the rules and verticals after the clef, including
  // for a miniature part sharing the same horizontal space.
  const safe = Math.max(...rows.map((r) => r.step)) * 3;
  for (const { y, step, x, right, bars, stems } of rows) {
    for (let j = 0; j <= 4; j++) {
      const r = y + j * step;
      lines.add(r);
      for (
        let a = Math.max(x + safe, Math.floor((right + x) / 2));
        a < right;
        a++
      )
        if (!ink(a, r)) throw Error("Missing staff line at " + [a, r]);
    }
    const all = columns(x, y, 3 * step).filter((a) => a === x || a > x + safe);
    const expected = [x, ...bars, ...stems].sort((a, b) => a - b);
    assert.deepEqual(all, expected);
    if (step > 2 && p.gaps?.[0] !== 0)
      assert.deepEqual(
        columns(x, y, 4 * step).filter((a) => a === x || a > x + safe),
        [x, ...bars],
      );
  }
  for (let y = 0; y < h; y++) {
    if (lines.has(y) || lines.has(y - 1)) continue;
    let len = 0;
    for (let a = 0; a < w; a++) {
      len = ink(a, y) ? len + 1 : 0;
      if (len > Math.max(58, w * 0.38)) throw Error("Unexpected staff at " + y);
    }
  }
}
async function main() {
  const [dir, cmd, ...list] = process.argv.slice(2);
  assert(dir && ["compare", "export", "record"].includes(cmd));
  const result = {};
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const path = await reference(dir, name, cmd === "record");
      const rows = await layout(cases[name]);
      check(path, cases[name], rows);
      result[name] = digest(JSON.stringify(rows));
    } catch (e) {
      process.exitCode = 1;
      console.error(name, e.message.slice(0, 260));
    }
  }
  if (cmd === "export" && !process.exitCode)
    console.log(JSON.stringify(result, null, 2));
  else console.log(Object.keys(result).length, "printed staff checks", cmd);
}
if (require.main === module) void main();
module.exports = { cases, narrow, song, surface, reference, layout, check };
