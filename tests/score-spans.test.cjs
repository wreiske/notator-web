const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { spanStrokes, spanInk } = require("../lib/score/spans.ts");
const { printerStrip } = require("../lib/score/img.ts");
const { defaultMark } = require("../components/score/ScoreSymbolControls.tsx");
const { ScoreSpan } = require("../components/score/ScoreSymbol.tsx");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const grid = {
  left: 149,
  right: 420,
  leading: 61,
  start: 0,
  end: 1536,
  step: 12,
  unit: 16,
  weight: 3,
  heavy: true,
};
const symbol = {
  subtype: 64,
  kind: "Slur",
  tick: 0,
  endTick: 576,
  xOffset: 0,
  yOffset: 15,
  value: 60,
  parameters: [64, 79, 2, 64, 64, 64],
};
const pen = { origin: 0, ...printerStrip(896, 180) };
const box = { left: 0, right: 960, top: -68, bottom: 147 };
const run = (s, g) => spanStrokes({ ...symbol, ...s }, { ...grid, ...g });
const pixels = (shape) =>
  Array.from(spanInk(shape, box, pen).matchAll(/h(\d+)v1/g)).reduce(
    (n, m) => n + Number(m[1]),
    0,
  );

test("slur endpoints, weight and taper match the 180 dpi IMG dots", () => {
  const a = run();
  assert.deepEqual(
    a.paths.map((p) => p.length),
    [34, 30, 26, 22, 18, 14],
  );
  assert.deepEqual(a.paths[0][0], [149, 90]);
  assert.deepEqual(a.paths[0][16], [280, 113]);
  assert.deepEqual(a.paths[0].at(-1), [420, 90]);
  assert.deepEqual(a.paths.at(-1)[0], [230, 105]);
  assert.equal(pixels(a), 1094);
  assert.equal(pixels(run({}, { weight: 0 })), 272);
  assert.equal(pixels(run({}, { weight: 1 })), 502);
  assert.equal(pixels(run({}, { weight: 2 })), 864);
  assert.equal(pixels(run({}, { weight: 15 })), 1193);
  assert.equal(run({ value: 63 }).paths.length, 3);
  assert.equal(run({ value: 68 }).paths[0][16][1], 67);
  assert.equal(defaultMark(64).y2Offset, 0);
});

test("zero offsets stay on the first staff line, end rise is relative, X uses head quarters", () => {
  const a = run({
    yOffset: 0,
    xOffset: 3,
    parameters: [67, 64, 2, 64, 59, 66],
  });
  assert.deepEqual(a.paths[0][0], [161, 0]);
  assert.deepEqual(a.paths[0].at(-1), [400, -12]);
  const b = run(
    { xOffset: -2, parameters: [62, 79, 2, 64, 62, 64] },
    { unit: 25, step: 20 },
  );
  assert.deepEqual(b.paths[0][0], [136, 150]);
  assert.deepEqual(b.paths[0].at(-1), [408, 150]);
});

test("hairpins, endings, arrows and high line kinds use separate pen rules", () => {
  const make = (k, v) =>
    run({ subtype: 65, value: v, parameters: [64, 79, 2, 64, 64, k] });
  assert.equal(pixels(make(0, 8)), 1076);
  assert.deepEqual(make(1, 8).paths[0], [
    [420, 90],
    [149, 66],
  ]);
  assert.deepEqual(make(2, 68).paths[0], [
    [149, 90],
    [420, 78],
  ]);
  assert.deepEqual(make(3, 60).paths[0], [
    [149, 102],
    [149, 90],
    [420, 90],
  ]);
  assert.equal(make(4, 56).paths.length, 4);
  assert.equal(make(5, 56).solid.length, 3);
  for (const k of [6, 7]) {
    assert.equal(make(k, 68).paths.length, 2);
    assert.equal(make(k, 68).solid, undefined);
  }
  assert.deepEqual(printerStrip(1400, 300), { advance: 128, strip: 144 });
});

test("cross-system marks retain the original projection and the 96 file tick cutoff", () => {
  const m = { tick: 960, endTick: 1920, yOffset: 14, value: 61 };
  const g = { left: 623, right: 910 };
  const next = { start: 1536, end: 3072, right: 281 };
  assert.deepEqual(run(m, g).paths[0].at(-1), [1101, 84]);
  assert.deepEqual(run(m, next).paths[0][0], [-452, 84]);
  assert.equal(run({ ...m, endTick: 1632 }, next), null);
  assert.equal(run({ ...m, endTick: 1584 }, { ...next, tickScale: 2 }), null);
  assert.ok(run({ ...m, endTick: 1584.5 }, { ...next, tickScale: 2 }));
  const line = { ...m, subtype: 65, value: 8 };
  const kind = (k) =>
    run({ ...line, parameters: [64, 78, 3, 192, 64, k] }, next);
  assert.deepEqual(kind(0).paths[0], [
    [61, 76],
    [281, 60],
  ]);
  assert.deepEqual(kind(1).paths[0], [
    [281, 84],
    [61, 60],
  ]);
  for (const k of [2, 3, 4, 5, 6, 7]) assert.equal(kind(k), null);
  const extreme = run({ ...m, endTick: 1633 }, { ...next, right: 142 });
  const d = spanInk(extreme, { ...box, left: 61 }, pen);
  assert.ok(d.length < 2000);
  assert.ok(!d.includes("NaN"));
  for (const [, x] of d.matchAll(/M(\d+) /g)) assert.ok(+x >= 61 && +x <= 142);
  assert.equal(extreme.wraps, true);
  const short = { ...m, endTick: 1633, parameters: [64, 78, 2, 161, 66, 65] };
  const sheet = { ...next, right: 134 };
  const old = run(short, { ...sheet, legacySlurs: true });
  assert.equal(old.wraps, true);
  assert.deepEqual(run(short, sheet).paths[0][0], [-54371, 84]);
  assert.deepEqual(old.paths[0][0], [11165, 84]);
  assert.deepEqual(old.paths[0].at(-1), [142, 78]);
  assert.equal(pixels(old) > 800, true);
  const safe = { ...short, endTick: 1634 };
  assert.equal(run(safe, sheet).wraps, false);
  assert.deepEqual(
    run(safe, sheet),
    run(safe, { ...sheet, legacySlurs: true }),
  );
  assert.deepEqual(run(short, g), run(short, { ...g, legacySlurs: true }));
});

test("score view keeps a continuous hit target and prints on the dot grid", () => {
  const props = {
    sym: symbol,
    left: 117.75,
    right: 321,
    edge: 670.5,
    leading: 46,
    start: 0,
    end: 1536,
    color: "#000",
    weight: 3,
    tickScale: 1,
    top: 46,
  };
  const smooth = renderToStaticMarkup(createElement(ScoreSpan, props));
  assert.match(smooth, /data-mark="64"/);
  assert.match(smooth, /stroke="transparent"/);
  assert.match(smooth, /M149 90L/);
  const printer = {
    step: 12,
    unit: 16,
    column: 16,
    dpi: 180,
    width: 896,
    origin: 0,
    leading: 61,
    height: 216,
    staff: 68,
  };
  const sheet = renderToStaticMarkup(
    createElement(ScoreSpan, { ...props, printer }),
  );
  assert.match(sheet, /shape-rendering="crispEdges"/);
  assert.doesNotMatch(sheet, /data-legacy-slur/);
  const carry = {
    ...props,
    printer,
    sym: { ...symbol, tick: 960, endTick: 1633 },
    start: 1536,
    end: 3072,
    right: 112.5,
  };
  const normal = renderToStaticMarkup(createElement(ScoreSpan, carry));
  assert.match(normal, /data-legacy-slur="available"/);
  const historical = renderToStaticMarkup(
    createElement(ScoreSpan, {
      ...carry,
      printer: { ...printer, legacySlurs: true },
    }),
  );
  assert.match(historical, /data-legacy-slur="available"/);
  assert.notEqual(historical, normal);
  assert.equal(
    Array.from(sheet.matchAll(/h(\d+)v1/g)).reduce(
      (n, m) => n + Number(m[1]),
      0,
    ),
    1094,
  );
});
