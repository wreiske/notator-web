// Recreate synthetic 3.21 score sheets and verify the rendered React SVG
// against the ink in the returned GEM files. No copied songs or glyphs.
const assert = require("node:assert/strict");
const { cases, reference } = require("./staff321.cjs");
const { compare, summarize } = require("./sheet-diff.cjs");
const probes = {};
// Uniform lengths, all print sizes and four contours.
for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3])
    for (const count of [8, 16, 32, 64]) {
      for (const [name, seq] of Object.entries({
        plain: [65],
        down: [74],
        rise: [65, 67, 69, 71, 72, 74, 76, 77, 74, 72, 71, 69, 67, 65, 64, 62],
        jump: [65, 74, 60, 77, 55, 81, 67, 72],
      })) {
        const key = "beam" + dpi + "_" + size + "_" + count + name;
        probes[key] = {
          dpi,
          width: { 72: size === 2 ? 1344 : 672, 180: 1144, 300: 1544 }[dpi],
          height: { 72: size === 2 ? 1600 : 1024, 180: 1700, 300: 2100 }[dpi],
          rhythm: [count],
          flags: [size],
          gaps: [50],
          bars: count === 8 ? 2 : 1,
          seq,
          extraVbl: count === 64 ? 2350 : 0,
        };
      }
    }

// Slope factor, minimum and maximum.
for (const slope of [
  [3, 1, 5],
  [1, 1, 5],
  [2, 1, 5],
  [4, 1, 5],
  [6, 1, 5],
  [15, 1, 5],
  [3, 0, 5],
  [3, 2, 5],
  [3, 4, 5],
  [3, 8, 5],
  [3, 1, 0],
  [3, 1, 1],
  [3, 1, 3],
  [3, 1, 8],
  [3, 1, 15],
  [1, 0, 15],
  [1, 0, 0],
  [15, 15, 15],
]) {
  for (const [name, count] of [
    ["p", 8],
    ["q", 16],
  ]) {
    const key = "slp" + slope.join("_") + name;
    probes[key] = {
      dpi: 180,
      width: 1352,
      height: 1056,
      rhythm: [count],
      flags: [0],
      gaps: [72],
      bars: count === 8 ? 3 : 2,
      seq:
        count === 8
          ? [
              65, 65, 65, 67, 65, 69, 65, 71, 65, 72, 65, 74, 65, 76, 65, 77,
              60, 77, 69, 74, 77, 67, 79, 55,
            ]
          : [
              65, 67, 69, 71, 60, 62, 64, 65, 65, 60, 55, 65, 65, 67, 62, 65,
              65, 72, 74, 67, 65, 60, 57, 62, 74, 79, 74, 72, 60, 79, 55, 77,
            ],
      slope,
    };
  }
}

// Mixed lengths, hooks, chords and one-off overrides.
function passage(keys, beats) {
  let start = 0;
  return beats.flat().flatMap((ticks, i) => {
    const end = start + ticks,
      notes = [keys[i % keys.length]]
        .flat()
        .map((key) => ({ start, end, key, velocity: 80 }));
    start = end;
    return notes;
  });
}
const hooks = [
  [
    [144, 48],
    [48, 144],
    [96, 48, 48],
    [48, 48, 96],
  ],
  [
    [48, 96, 48],
    [72, 24, 96],
    [96, 72, 24],
    [24, 72, 48, 48],
  ],
  [
    [48, 24, 24, 96],
    [96, 24, 24, 48],
    [48, 48, 24, 24, 48],
    [48, 24, 24, 48, 48],
  ],
  [
    [96, 48, 24, 12, 12],
    [12, 12, 24, 48, 96],
    [48, 24, 12, 12, 48, 48],
    [48, 48, 12, 12, 24, 48],
  ],
];
for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    const p = {
      dpi,
      width: { 72: 960, 180: 1312, 300: 1696 }[dpi],
      height: { 72: 944, 180: 1728, 300: 2096 }[dpi],
      flags: [size],
      bars: 1,
      gaps: [54],
    };
    for (const [name, keys] of Object.entries({
      p: [65],
      q: [74],
      r: [65, 69, 72, 74, 77, 74, 72, 69, 60, 67, 64, 69, 74, 71, 76, 69],
    })) {
      for (let k = 0; k < hooks.length; k++)
        probes["hooks" + dpi + "_" + size + "_" + k + name] = {
          ...p,
          events: passage(keys, hooks[k]),
        };
    }
  }
for (const [name, keys] of Object.entries({
  p: [65],
  q: [74],
  r: [65, 69, 72, 74, 77, 74, 72, 69, 60, 67, 64, 69, 74, 71, 76, 69],
  t: [
    [62, 65],
    [65, 69],
    [69, 72],
    [71, 76],
    [64, 79],
    [69, 76],
    [71, 74],
    [69, 72],
  ],
})) {
  for (const [i, attributes] of [
    {},
    {
      0: { stemDir: "up" },
      4: { stemDir: "down" },
      10: { stemDir: "up" },
      14: { stemDir: "down" },
    },
    {
      2: { beamMode: "breakBeam" },
      4: { beamMode: "beamOn" },
      5: { beamMode: "breakBeam" },
      8: { beamMode: "beamOn" },
      12: { beamMode: "beamOn" },
    },
    {
      0: { stemDir: "hide" },
      5: { stemDir: "hide" },
      10: { stemDir: "hide" },
      15: { stemDir: "hide" },
    },
  ].entries()) {
    const key = "forced180_" + i + name;
    probes[key] = {
      dpi: 180,
      width: 1376,
      height: 1056,
      bars: 1,
      gaps: [78],
      flags: [0],
      events: passage(keys, Array(16).fill(48)),
      attributes,
    };
  }
}

// Up to five augmentation dots.
const bars = [
  [288, 96, 192, 192],
  [336, 48, 288, 96],
  [168, 24, 180, 12, 84, 12, 96, 96, 48, 48],
  [576, 192],
  [672, 96],
  [744, 24],
  [756, 12],
  [36, 12, 48, 48, 48, 48, 48, 48, 48, 96, 96, 96, 96],
];
for (const [i, dpi] of [180, 180, 180, 180, 72].entries()) {
  for (const [b, lengths] of bars.entries()) {
    if (lengths.reduce((a, n) => a + n, 0) !== 768)
      throw new Error("length " + b);
    const key = "dots" + i + "_" + b;
    probes[key] = {
      dpi,
      width: 1336,
      height: 1176,
      bars: 1,
      gaps: [56],
      flags: [i < 4 ? i : 3],
      events: passage([65, 74, 64, 77, 72, 71, 65, 64], lengths),
    };
  }
}

// The link belongs to the preceding chord. Include conflicts within a stack.
const up = { stemDir: "up" },
  down = { stemDir: "down" },
  hide = { stemDir: "hide" },
  on = { beamMode: "beamOn" },
  off = { beamMode: "breakBeam" };
for (const [name, keys, length] of [
  ["e", [65], 8],
  ["s", [74], 16],
  ["t", [[65, 69]], 16],
  ["p", [65, 72, 79, 71, 55, 64, 67, 71], 16],
  [
    "c",
    [
      [65, 69],
      [72, 76],
      [76, 79],
      [69, 71],
      [55, 67],
      [64, 67],
      [67, 72],
      [71, 79],
    ],
    16,
  ],
]) {
  for (const [i, attributes] of [
    { 1: on, 3: on, 6: on, 7: on, 9: on, 11: on, 13: on, 14: on },
    { 1: off, 3: off, 6: off, 7: off, 9: off, 11: off, 13: off, 14: off },
    {
      0: up,
      1: down,
      2: down,
      3: up,
      4: hide,
      5: down,
      6: up,
      7: hide,
      10: down,
      11: hide,
      12: hide,
      15: up,
    },
    {
      0: down,
      1: up,
      3: down,
      5: up,
      7: down,
      8: up,
      9: down,
      10: up,
      11: down,
      13: up,
      15: up,
    },
    { 1: down, 3: down, 5: down, 7: down, 9: up, 11: up, 13: up, 15: up },
    {
      0: off,
      1: on,
      2: off,
      3: on,
      4: off,
      5: on,
      6: off,
      7: on,
      8: off,
      9: on,
      10: off,
      11: on,
      12: off,
      13: on,
      14: off,
      15: on,
    },
  ].entries()) {
    const key = "beamf" + name + i,
      events = passage(keys, Array(length).fill(768 / length));
    probes[key] = {
      dpi: 180,
      width: 1376,
      height: 1056,
      bars: 1,
      gaps: [78],
      flags: [0],
      events,
      attributes: Object.fromEntries(
        Object.entries(attributes).filter(([idx]) => idx < events.length),
      ),
    };
  }
}

// Alternating noteheads, hidden and restored stems.
const data = {
  p: [65, [65, 67], 65, 65, [65, 67], 65, [65, 67], [65, 67]],
  q: [74, [74, 76], 74, 74, [74, 76], 74, [74, 76], [74, 76]],
  s: [
    [64, 65, 67],
    [64, 65, 67, 69],
    [62, 64, 65, 67, 69],
    [60, 62, 64, 65, 67, 69, 71],
  ],
  t: [
    [74, 76, 77],
    [74, 76, 77, 79],
    [72, 74, 76, 77, 79],
    [71, 72, 74, 76, 77, 79, 81],
  ],
};
for (const [name, keys] of Object.entries(data)) {
  for (const [i, dpi] of [180, 180, 180, 180, 72].entries())
    for (const count of [4, 8, 16]) {
      const key = "seconds" + i + "_" + count + name;
      probes[key] = {
        dpi,
        width: 1536,
        height: 1176,
        bars: 1,
        gaps: [64],
        flags: [i === 4 ? 3 : i],
        events: passage(keys, Array(count).fill(768 / count)),
      };
    }
}
for (const [name, keys] of [
  ["p", [65]],
  ["q", [74]],
  ["r", [65, 67, 72, 74, 64, 74, 76, 77]],
]) {
  for (const [i, attributes] of [
    { 0: hide, 1: down, 4: down, 5: hide, 8: hide, 10: up, 12: up, 14: hide },
    {
      1: down,
      2: hide,
      4: hide,
      5: up,
      6: hide,
      8: down,
      9: hide,
      10: up,
      12: hide,
      13: hide,
      15: down,
    },
    {
      0: down,
      1: up,
      2: down,
      3: hide,
      4: hide,
      5: down,
      6: hide,
      7: up,
      8: hide,
      9: up,
      10: down,
      11: hide,
      12: down,
      13: hide,
      14: up,
      15: hide,
    },
    { 0: up, 3: hide, 4: down, 7: hide, 9: up, 11: hide, 13: down, 15: hide },
  ].entries()) {
    const key = "hid" + name + i;
    probes[key] = {
      dpi: 180,
      width: 1376,
      height: 1056,
      bars: 1,
      gaps: [78],
      flags: [0],
      events: passage(keys, Array(16).fill(48)),
      attributes,
    };
  }
}

// Ledger lines of chords outside the staff.
const sets = {
  t: [
    [79, 81],
    [81, 83],
    [81, 83, 84],
    [81, 83, 84, 86],
    [79, 81, 83, 84, 86],
    [77, 79, 81, 83, 84, 86, 88],
    [81, 83, 84, 88],
    [83, 84, 88, 89],
  ],
  s: [
    [59, 60],
    [60, 62],
    [57, 59, 60],
    [55, 57, 59, 60],
    [55, 57, 59, 60, 62],
    [53, 55, 57, 59, 60, 62, 64],
    [52, 57, 59, 60],
    [50, 52, 57, 59],
  ],
};
for (const [name, keys] of Object.entries(sets))
  for (const dir of ["auto", "up", "down"])
    for (let i = 0; i < 4; i++) {
      const key = "ledger" + i + name + dir,
        events = passage(keys, Array(8).fill(96));
      probes[key] = {
        dpi: 180,
        width: 1544,
        height: 1248,
        bars: 1,
        gaps: [100],
        flags: [i],
        events,
        attributes:
          dir === "auto"
            ? {}
            : Object.fromEntries(events.map((e, n) => [n, { stemDir: dir }])),
      };
    }

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, probes);
  const pages = [];
  for (const key of names.length ? names : Object.keys(probes)) {
    assert(probes[key], "No beam test " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const result = await compare(path, probes[key]);
    pages.push(result);
    const stats = summarize([result]);
    if (process.env.SON_PRINT_DETAILS) console.log(key, stats);
    assert.equal(stats.distance9, 0, key);
  }
  if (mode === "compare")
    console.log("Beams, seconds and dots", summarize(pages));
}
if (require.main === module) void main();
module.exports = { probes };
