// Compare exposed ink for seven types of composite marks on real 3.21
// pages. Isolate each mark by subtraction against an otherwise identical
// blank. If a lyric has moved an attack, its stem also enters this test.
const { cases, reference } = require("./staff321.cjs");
const { resolve } = require("path");
const marks = {};
for (let dpi of [72, 180, 300]) {
  for (let k of [0, 1, 2, 3]) {
    const tall = dpi === 72 && k === 2;
    const base = {
      ...(tall ? { height: 1000 } : {}),
      dpi,
      width: { 72: 448, 180: 896, 300: 1400 }[dpi],
      bars: 4,
      fixed: 2,
      flags: [k],
      gaps: [96],
    };
    function add(id, subtype, values = [], f = () => ({})) {
      const name = "sign" + dpi + "v" + k + (tall ? "T" : "") + id;
      marks[name] = {
        ...base,
        marks: values.map((value, i) => ({
          tick: i * 768 + 192,
          channel: 0,
          subtype,
          value,
          yOffset: -5,
          xOffset: [-4, 0, 3, 1][i],
          ...f(i),
        })),
      };
      cases[name] = marks[name];
    }
    add("blank", 0);
    add("arp", 73, [1, 2, 4, 6], () => ({ yOffset: -4 }));
    add("tempo", 74, [4, 59, 106, 244], (i) => ({ kind: [1, 2, 4, 5][i] }));
    add("guitar", 58, [0, 4, 7, 9], (i) => ({
      fingering: [
        [0, 0, 0, 0, 0, 0],
        [1, 4, 4, 3, 1, 1],
        [5, 4, 1, 1, 1, 5],
        [2, 1, 4, 5, 3, 7],
      ][i],
      text: ["", "m", "|7", "maj|9"][i],
    }));
    add("note", 75, [60, 66, 70, 81]);
    add("text", 60, [0, 1, 2, 3], (i) => ({
      text: ["Top", "Hi", "Wave", "Yo"][i],
    }));
    add("chord", 59, [0, 4, 9, 7], (i) => ({
      text: ["maj", "m", "7|sus", "|min"][i],
    }));
    add("lyric", 61, [0, 0, 0, 0], (i) => ({
      text: ["My", "last", "No", "ta"][i],
    }));
  }
}

for (const dpi of [180, 72, 300]) {
  const base = {
    dpi,
    width: { 72: 448, 180: 896, 300: 1400 }[dpi],
    bars: 4,
    fixed: 2,
    gaps: [96],
  };
  function add(id, subtype, values = [], f = () => ({}), opts = {}) {
    const name = "txt" + dpi + id;
    cases[name] = marks[name] = {
      ...base,
      ...opts,
      marks: values.map((value, i) => ({
        tick: i * 768 + 192,
        channel: 0,
        subtype,
        value,
        yOffset: -6,
        ...f(i),
      })),
    };
  }
  add("blank", 0);
  for (const n of [0, 1, 2, 3])
    add(
      "style" + n,
      60,
      [
        [0, 1, 2, 3],
        [4, 8, 16, 32],
        [64, 128, 255, 0],
        [5, 9, 17, 33],
      ][n],
      () => ({ text: "Tip" }),
    );
  add("beam", 73, [3, 5, 6, 7], () => ({ yOffset: -8 }));
  add("long", 73, [8, 9, 10, 24], () => ({ yOffset: -8 }));
  add("treb", 75, [64, 65, 77, 79]);
  add("sharp", 59, [1, 3, 6, 8], (i) => ({
    text: ["sus", "m", "7", "7|9"][i],
  }));
  add("xtra", 58, [1, 3, 6, 8], (i) => ({
    text: ["sus", "m", "7", "7|9"][i],
    fingering: [1, 2, 3, 4, 5, 6],
  }));
  for (let n = 0; n < 5; n++) {
    add("l" + n, 61, [0, 0, 0, 0], (i) => ({
      text: "X".repeat(n * 4 + i + 1),
    }));
    add("c" + n, 60, [0, 0, 0, 0], (i) => ({
      text: "X".repeat(n * 4 + i + 1),
    }));
  }
}

const { bitmap, measure } = require("./marks-img321.cjs");
const assert = require("node:assert/strict");
async function main() {
  const [dir, mode, ...filter] = process.argv.slice(2);
  assert(dir && (mode === "compare" || mode === "record"));
  const render = mode === "compare" && require("./staff-raster.cjs").render;
  const totals = {};
  let control,
    webControl,
    pages = 0;
  for (const [name, p] of Object.entries(marks)) {
    const kind = name
      .replace(/^(sign[0-9]+v[0-3]T?|txt[0-9]+)/, "")
      .replace(/[0-9]+$/, "");
    if (filter.length && !filter.some((s) => name.startsWith(s))) continue;
    const path = await reference(resolve(dir), name, mode === "record");
    pages++;
    if (!render) {
      console.log(name);
      continue;
    }
    const data = bitmap(path, p),
      web = await render(p);
    if (!p.marks.length) {
      control = data;
      webControl = web;
      continue;
    }
    const expected = await measure(p, data, control),
      actual = await measure(p, web, webControl);
    const row = (totals[kind] ??= { marks: 0, exact: 0, near: 0, worst: 0 });
    for (let j = 0; j < expected.length; j++) {
      const { rect: a, key } = expected[j],
        b = actual[j].rect;
      row.marks++;
      if (!a || !b) {
        if (a === b) continue;
        console.log(name, j, key, a, b, "lost");
        row.worst = Infinity;
        continue;
      }
      const delta = [0, 1].flatMap((i) => [
        b[i] - a[i],
        b[i] + b[i + 2] - a[i] - a[i + 2],
      ]);
      const err = Math.max(...delta.map(Math.abs));
      if (!err) row.exact++;
      if (err <= 2) row.near++;
      row.worst = Math.max(row.worst, err);
      if (err > 2)
        console.log(
          name,
          j,
          key,
          a.join(","),
          b.join(","),
          delta.join(","),
          err,
        );
    }
  }
  console.log(pages, totals);
  assert(pages > 0, "No matching probe");
  for (const [kind, row] of Object.entries(totals)) {
    assert.equal(
      row.near,
      row.marks,
      kind + ": all four edges within two printer dots",
    );
  }
}
if (require.main === module) void main();
