const { cases, reference, song, surface } = require("./staff321.cjs"),
  { resolve } = require("path");
const marks = {};
for (const dpi of [180, 72, 300])
  for (const k of [0, 1, 2, 3]) {
    const base = {
      dpi,
      width: { 72: 448, 180: 896, 300: 1400 }[dpi],
      bars: 4,
      fixed: 2,
      flags: [k],
    };
    function add(id, subtype, tick = 768, value = 2, opts = {}) {
      const name = "bar" + dpi + "v" + k + id;
      cases[name] = marks[name] = {
        ...base,
        ...opts,
        marks: subtype ? [{ tick, subtype, value, channel: 0 }] : [],
      };
    }
    add("single", 68, 768, 1);
    add("double", 68);
    add("rest", 69);
    add("start", 69, 0, 4);
    add("end", 69, 768, 123);
    add("first", 68, 0, 2);
    add("mid", 69, 0, 1);
    if (k === 0) {
      add("none", 0);
      add("ten", 69, 768, 10);
      add("hi", 69, 768, 255);
      add("nine", 69, 768, 9, { bars: 11 });
      add("more", 69, 768, 67, { bars: 70 });
      add("small", 69, 768, 2, { width: { 72: 240, 180: 488, 300: 768 }[dpi] });
    }
  }

const { sheets } = require("./format321.cjs");
const { bitmap } = require("./marks-img321.cjs");
const { render } = require("./staff-raster.cjs");
const assert = require("node:assert/strict");

// Compare the slashes and horizontal rest independently from their
// number. Every bar which closes on the page must have a full rule on
// the projected column, even for bars preceding a condensed passage.
function inspect(name, p, g, page, data) {
  const part = g.parts[0],
    step = part.step;
  const ink = (x, y) =>
    Boolean(data[(y * p.width + x) >> 3] & (128 >> (x & 7)));
  const boxes = [];
  let bars = 0;
  for (const s of page.systems) {
    const y = Math.round(s.y + part.top * s.scale),
      t = s.scores[0];
    const rule = (x) => {
      for (let row = y; row <= y + 4 * step; row++)
        if (!ink(x, row)) return false;
      return true;
    };
    for (const m of t.measures) {
      const lo = Math.round(m.x * s.scale),
        hi = Math.round((m.x + m.width) * s.scale);
      assert(rule(hi) && !rule(hi - 1), name + " barline " + hi);
      bars++;
      const mark = m.symbols.find((s) => s.subtype === 68 || s.subtype === 69);
      if (!mark) continue;
      // Skip the clef and time signature in the opening bar. The scan
      // starts before the first note position and stops before the rule.
      const low = lo
        ? lo + g.metrics.pen
        : Math.max(
            g.metrics.clef + step * 2 + 1,
            Math.round(m.contentStartX * s.scale * 0.8),
          );
      const top = Math.max(0, Math.round(s.y - g.offset * s.scale));
      const body = [],
        label = [];
      for (let j = top; j <= y + 4 * step; j++) {
        const row = [];
        for (let i = low; i < hi; i++) if (ink(i, j)) row.push([i, j - y]);
        if (row.length < hi - low - 1) (j < y ? label : body).push(...row);
      }
      function bounds(dots) {
        if (!dots.length) return null;
        const xs = dots.map((a) => a[0]),
          ys = dots.map((a) => a[1]);
        return [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...ys),
          Math.max(...ys),
        ];
      }
      assert(body.length, name + " missing mark");
      assert.equal(!!label.length, mark.subtype === 69, name + " count");
      boxes.push({ body: bounds(body), label: bounds(label) });
    }
  }
  assert.equal(boxes.length, p.marks.length, name);
  return { bars, boxes };
}

async function main() {
  const [dir, mode, ...prefix] = process.argv.slice(2);
  assert(dir && ["compare", "record"].includes(mode));
  const stats = { pages: 0, bars: 0, marks: 0, labels: 0 };
  for (const [id, p] of Object.entries(marks)) {
    if (prefix.length && !prefix.some((q) => id.startsWith(q))) continue;
    const path = await reference(resolve(dir), id, mode === "record");
    stats.pages++;
    if (mode === "record") {
      console.log(id);
      continue;
    }
    const d = await song(p);
    try {
      const { geometry: g, pages } = sheets(d, { full: false }, surface(p));
      const read = (data) => inspect(id, p, g, pages[0], data);
      const original = read(bitmap(path, p));
      const current = read(await render(p));
      assert.deepEqual(current, original, id);
      stats.bars += original.bars;
      stats.marks += original.boxes.length;
      stats.labels += original.boxes.filter((b) => b.label).length;
    } finally {
      d.close();
    }
  }
  assert(stats.pages);
  console.log(stats);
}
if (require.main === module) void main();
