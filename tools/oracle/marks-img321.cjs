// Measure the visible bounds of each independent music sign, in printer
// dots. Store only distances from the anchor. No font or artwork is copied.
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { cases, reference, song, surface } = require("./staff321.cjs");
const { sheets } = require("./format321.cjs");
const pages = {};
for (const [dpi, k, alternate] of [
  [72, 3],
  [180, 2],
  [72, 0],
  [180, 0],
  [300, 0],
  [72, 1, true],
  [72, 2, true],
  [180, 1, true],
  [180, 3, true],
  [300, 1, true],
  [300, 2, true],
  [300, 3, true],
]) {
  const base = {
    dpi,
    width: { 72: 448, 180: 896, 300: 1400 }[dpi],
    bars: 4,
    fixed: 2,
    ...(k ? { flags: [k] } : {}),
  };
  const prefix = "mark" + dpi + (k ? "z" + k : "");
  function add(name, marks, trial = false) {
    const id = prefix + name;
    pages[id] = { ...base, marks, trial };
    cases[id] = pages[id];
  }
  add("blank", [], alternate);
  // Offset and staff-size checks are independent of the four isolated
  // variants per sheet used to measure the reference rectangles.
  for (const [subtype, value] of [
    [62, 5],
    [63, 0],
    [66, 5],
    [67, 1],
  ]) {
    add(
      "s" + subtype,
      Array.from({ length: 4 }, (_, i) => ({
        subtype,
        tick: i * 768 + 192,
        channel: 0,
        value,
        xOffset: (k ? [0, 2, -3, 5] : [0, 4, -3, 1])[i],
        yOffset: k ? 14 : [15, 14, -4, 0][i],
      })),
      true,
    );
  }
  if (alternate) continue;
  for (const [type, number] of [
    [62, 13],
    [63, 7],
    [66, 9],
    [67, 25],
  ]) {
    const ids = Array.from({ length: number }, (_, i) => i).filter(
      (i) => type !== 67 || i < 10 || i >= 17,
    );
    while (ids.length) {
      const row = ids.splice(0, 4);
      add(
        "v" + type + "n" + row[0],
        Array.from({ length: 4 }, (_, i) => ({
          subtype: type,
          tick: i * 768 + 192,
          channel: 0,
          yOffset: 15,
          value: row[i] ?? row[0],
        })),
      );
    }
  }
}

function bitmap(path, p) {
  const b = execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-i", path, "-c:v", "pbm", "-f", "image2pipe", "-"],
    { maxBuffer: 4e6 },
  );
  const data = b.subarray(b.indexOf(10, 3) + 1);
  assert.equal(data.length, (p.width * surface(p).height) / 8);
  return data;
}

async function measure(p, ink, base) {
  const doc = await song(p);
  let geometry, page;
  try {
    ({
      geometry,
      pages: [page],
    } = sheets(doc, { full: false }, surface(p)));
  } finally {
    doc.close();
  }
  const part = geometry.parts[0];
  const found = [];
  for (const s of page.systems) {
    const top = Math.round(s.y - geometry.offset * s.scale);
    const bottom = top + geometry.dots;
    for (const m of s.scores[0].measures) {
      const sym = m.symbols[0];
      if (!sym) continue;
      const anchor =
        Math.floor(
          (m.x + sym.xInMeasure) * s.scale - geometry.metrics.unit / 2 + 1e-6,
        ) + Math.floor(((sym.xOffset ?? 0) * part.unit) / 4);
      const baseline =
        Math.round(s.y + s.scale * part.top) + (sym.yOffset * part.step) / 2;
      const lo = Math.round(m.x * s.scale),
        hi = Math.round((m.x + m.width) * s.scale);
      let x0 = Infinity,
        x1 = -Infinity,
        y0 = Infinity,
        y1 = -Infinity;
      for (let y = top; y < bottom; y++)
        for (let x = lo; x < hi; x++) {
          const byte = (y * p.width + x) >> 3;
          if ((ink[byte] & ~base[byte] & (128 >> (x & 7))) === 0) continue;
          x0 = Math.min(x, x0);
          x1 = Math.max(x, x1);
          y0 = Math.min(y, y0);
          y1 = Math.max(y, y1);
        }
      found.push({
        key: part.step + "-" + sym.subtype,
        v: sym.value,
        rect:
          x0 === Infinity
            ? null
            : [x0 - anchor, y0 - baseline, x1 - x0 + 1, y1 - y0 + 1],
      });
    }
  }
  assert.equal(found.length, 4);
  return found;
}

async function main() {
  const [dir, mode, ...filter] = process.argv.slice(2);
  assert.ok(dir && ["record", "export", "compare"].includes(mode));
  let control, webControl;
  const frames = {},
    stats = { pages: 0, signs: 0, exact: 0, unprinted: 0, worstEdge: 0 };
  const render = mode === "compare" && require("./staff-raster.cjs").render;
  for (const [id, p] of Object.entries(pages)) {
    if (filter.length && !filter.some((n) => id.startsWith(n))) continue;
    if (mode === "export" && p.trial) continue;
    const path = await reference(resolve(dir), id, mode === "record");
    stats.pages++;
    if (mode === "record") {
      console.log(id);
      continue;
    }
    const data = bitmap(path, p);
    if (!p.marks.length) {
      control = data;
      if (render) webControl = await render(p);
      continue;
    }
    const found = await measure(p, data, control);
    if (!p.trial)
      for (const { key, v, rect } of found) {
        const list = (frames[key] ??= []);
        if (v in list) assert.deepEqual(list[v], rect, key + "." + v);
        list[v] = rect;
      }
    if (render) {
      const web = await measure(p, await render(p), webControl);
      for (let j = 0; j < 4; j++) {
        const { rect: r, key, v } = found[j],
          q = web[j].rect;
        if (!r) {
          assert.equal(q, null, id);
          stats.unprinted++;
          continue;
        }
        assert.ok(q, id + "." + v);
        const delta = Math.max(
          ...[0, 1].flatMap((i) => [
            Math.abs(q[i] - r[i]),
            Math.abs(q[i] + q[i + 2] - r[i] - r[i + 2]),
          ]),
        );
        stats.worstEdge = Math.max(stats.worstEdge, delta);
        stats.signs++;
        if (!delta) stats.exact++;
        if (delta > 2) console.error(id, key, v, r, q, delta);
      }
    }
  }
  const json =
    "{\n" +
    Object.entries(frames)
      .map(([k, a]) => "  " + JSON.stringify(k) + ": " + JSON.stringify(a))
      .join(",\n") +
    "\n}\n";
  if (mode === "export") process.stdout.write(json);
  else {
    console.log(stats);
    if (render) {
      assert(stats.worstEdge <= 2);
      if (!filter.length)
        assert.deepEqual(
          JSON.parse(json),
          require("../../lib/score/mark-metrics.json"),
        );
    }
  }
}
module.exports = { pages, bitmap, measure };
if (require.main === module) void main();
