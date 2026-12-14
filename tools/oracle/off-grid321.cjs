// Additional section prints. The display grid may carry over a barline
// when a triplet denominator puts the rule between two columns.
const assert = require("node:assert/strict");
const { cases, partProbes, reference, surface } = require("./staff321.cjs");
const { bitmap, distance, summarize } = require("./sheet-diff.cjs");
const { render } = require("./staff-raster.cjs");
const { entries, note, add } = partProbes();

for (const displayQuantize of [13, 10, 7, 0, 12, 9, 14, 11]) {
  for (const [n, d] of [
    [1, 6],
    [2, 6],
    [4, 6],
    [1, 12],
    [2, 12],
    [1, 24],
    [1, 48],
  ]) {
    const t = (n * 768) / d;
    const setup = {
      meter: [n, d],
      ticks: t,
      staff: { showRests: false, interpretation: false, displayQuantize },
    };
    const id = "q" + displayQuantize + "_" + n + "d" + d;
    add(id, [note(0, t)], setup);
  }
  for (const fixed of [2, 3]) {
    for (const d of [6, 12, 24]) {
      const t = 768 / d;
      const setup = {
        meter: [1, d],
        ticks: t * fixed,
        bars: fixed,
        fixed,
        staff: { showRests: false, interpretation: false, displayQuantize },
      };
      const id = "m" + fixed + "q" + displayQuantize + "d" + d;
      add(
        id,
        Array.from({ length: fixed }, (_, i) => note(i * t, (i + 1) * t)),
        setup,
      );
    }
  }
}
for (const dpi of [72, 180, 300]) {
  for (const fixed of [2, 3]) {
    add(
      "line" + fixed + "_" + dpi,
      [note(0, 24), note(128, 224), ...(fixed === 2 ? [] : [note(256, 320)])],
      { meter: [1, 6], ticks: 128 * fixed, bars: fixed, fixed, dpi },
    );
  }
}
function attacksCases() {
  const { entries, add, note } = partProbes();
  for (const g of [9, 12, 10, 13]) {
    const t = g === 9 || g === 10 ? 128 : 64,
      d = 768 / t;
    const o = {
      meter: [1, d],
      ticks: t,
      staff: { showRests: false, interpretation: false, displayQuantize: g },
    };
    for (const [name, e] of Object.entries({
      late: [note(t * 0.75, t)],
      mid: [note(t * 0.25, t)],
      half: [note(t * 0.5, t)],
      pair: [note(0, t * 0.75), note(t * 0.75, t)],
      early: [note(0, t * 0.75)],
      high: [note(0, t, 75)],
    }))
      add("x" + g + name, e, o);
  }
  for (const d of [6, 12, 24]) {
    const t = 768 / d;
    add("silence" + d, [note(0, t)], {
      meter: [1, d],
      ticks: t * 2,
      bars: 2,
      fixed: 2,
    });
  }
  return entries;
}
function coarseCases() {
  const { entries, add, note } = partProbes();
  for (const [g, d] of [
    [10, 48],
    [7, 24],
    [4, 12],
  ])
    for (const fixed of [2, 3])
      for (const dpi of [72, 180, 300]) {
        const t = 768 / d;
        const o = {
          dpi,
          meter: [1, d],
          ticks: fixed * t,
          bars: fixed,
          fixed,
          staff: {
            showRests: false,
            interpretation: false,
            displayQuantize: g,
          },
        };
        add(
          "coarse" + d + "_" + fixed + "_" + dpi,
          Array.from({ length: fixed }, (_, i) =>
            note(i * t, (i + 1) * t, 65 + i * 2),
          ),
          o,
        );
      }
  return entries;
}
function pitchesCases() {
  const { entries, add, note } = partProbes();
  for (const pitch of [60, 65, 67, 69, 71, 76]) {
    const t = 32,
      fixed = 3;
    const o = {
      dpi: 180,
      meter: [1, 24],
      ticks: t * fixed,
      bars: fixed,
      fixed,
      staff: { showRests: false, interpretation: false, displayQuantize: 7 },
    };
    add("end" + pitch, [note(0, 32), note(32, 64, 67), note(64, 96, pitch)], o);
  }
  return entries;
}
const suites = {
  grid: entries,
  attacks: attacksCases(),
  coarse: coarseCases(),
  pitches: pitchesCases(),
};

async function main() {
  const [dir, mode, suite = "grid", ...names] = process.argv.slice(2);
  assert(
    dir && ["record", "compare"].includes(mode) && Object.hasOwn(suites, suite),
  );
  const probes = suites[suite];
  Object.assign(cases, probes);
  const results = [],
    controls = [];
  for (const k of names.length ? names : Object.keys(probes)) {
    const p = probes[k];
    assert(p, "Unknown page " + k);
    const ref = await reference(dir, k, mode === "record");
    if (mode === "record") continue;
    const s = surface(p),
      a = bitmap(ref, s);
    const compare = (b) => ({
      wanted: distance(a, b, s.width),
      drawn: distance(b, a, s.width),
    });
    const data = compare(await render(p, { legacyEndBracket: true }));
    results.push(data);
    if (suite === "grid" || suite === "attacks")
      controls.push(compare(await render(p)));
    const r = summarize([data]);
    if (r.distance5 || process.env.SON_PRINT_DETAILS)
      console.log(k, r.distance2, r.distance5, r.distance9);
    // Stress cases also cover unstable strip rendering with a hidden third head.
    if (suite === "grid" || suite === "attacks" || p.bars === 2)
      assert.equal(r.distance5, 0, k);
  }
  if (results.length) console.log(suite, summarize(results));
  if (controls.length) console.log("Ordinary output", summarize(controls));
}
module.exports = { entries, suites };
if (require.main === module) void main();
