const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreSymbol } = require("../components/score/ScoreSymbol.tsx");
const {
  MarkPalette,
  defaultMark,
} = require("../components/score/ScoreSymbolControls.tsx");
const { markAnchor, markRect } = require("../lib/score/mark-layout.ts");
const { MARKINGS } = require("../lib/score/symbols.ts");
const frames = require("../lib/score/mark-metrics.json");

test("independent signs use the printed half spaces and head corners at every staff size", () => {
  const mark = { subtype: 62, value: 5, xOffset: -3, yOffset: 0 };
  assert.deepEqual(markAnchor(mark, 117.75), {
    x: 137,
    y: 0,
    step: 12,
    unit: 16,
    scale: 12 / 9,
  });
  assert.deepEqual(markRect(mark, 117.75), {
    x: 84.75,
    y: 3,
    width: 35.25,
    height: 24.75,
  });
  const grid = { step: 6, unit: 8, column: 16, dpi: 180 };
  assert.deepEqual(markAnchor({ ...mark, yOffset: 14 }, 235.5, grid), {
    x: 143,
    y: 42,
    step: 6,
    unit: 8,
    scale: 6 / 9,
  });
  let count = 0;
  for (const [key, boxes] of Object.entries(frames)) {
    const [step, subtype] = key.split("-").map(Number);
    for (const [value, rect] of boxes.entries()) {
      const sym = { subtype, value, xOffset: 0, yOffset: 0 };
      const printer = { ...grid, step };
      const xml = renderToStaticMarkup(
        createElement(ScoreSymbol, {
          sym,
          x: 190,
          y: 45,
          color: "#000",
          printer,
        }),
      );
      if (!rect) {
        assert.equal(xml, "");
        continue;
      }
      assert.match(xml, /role="img"/);
      assert.ok(xml.includes('aria-label="' + MARKINGS[subtype][value] + '"'));
      assert.doesNotMatch(xml, /NaN|undefined|Infinity/);
      assert.deepEqual(markRect(sym, 0, printer), {
        x: (rect[0] - 8) / (step / 9),
        y: rect[1] / (step / 9),
        width: rect[2] / (step / 9),
        height: rect[3] / (step / 9),
      });
      count++;
    }
  }
  assert.equal(count, 230);
});

test("the visual partbox has one keyboard entry, no duplicate zero choices and no empty signs", () => {
  for (const [subtype, n] of [
    [62, 12],
    [63, 6],
    [66, 8],
    [67, 17],
  ]) {
    const xml = renderToStaticMarkup(
      createElement(MarkPalette, { mark: defaultMark(subtype) }),
    );
    assert.equal([...xml.matchAll(/aria-pressed=/g)].length, n);
    assert.equal([...xml.matchAll(/aria-pressed="true"/g)].length, 1);
    assert.equal([...xml.matchAll(/tabindex="0"/gi)].length, 1);
  }
  for (const subtype of [62, 63, 66]) {
    const a = markRect({ subtype, value: 0 });
    assert.deepEqual(a, markRect({ subtype, value: 1 }));
    const xml = renderToStaticMarkup(
      createElement(MarkPalette, {
        mark: { ...defaultMark(subtype), value: 0 },
      }),
    );
    assert.match(xml, /\(0\)/);
  }
  assert.equal(markRect({ subtype: 67, value: 0 }), null);
});

test("grid and tempo use the device size while waves and grace notes follow the part", () => {
  const { compoundMark } = require("../lib/score/mark-layout.ts");
  for (const [dpi, pitch, k] of [
    [72, 6, 1],
    [180, 12, 2],
    [300, 20, 2],
  ]) {
    for (const [step, unit] of [
      [2, 2],
      [4, 6],
      [6, 8],
      [12, 16],
      [20, 25],
    ]) {
      const grid = { step, unit, dpi, column: 25 };
      const place = (subtype, extra) =>
        compoundMark(
          { subtype, value: 8, yOffset: 0, xOffset: -3, ...extra },
          90,
          grid,
        );
      assert.equal(place(58).bottom, 36 * k + 1);
      assert.equal(place(58).y, 0);
      assert.equal(place(74).pitch, pitch);
      assert.equal(
        place(73).bottom,
        8 * step + (step >= 12 ? 2 : step === 2 ? 0 : 1),
      );
      assert.equal(place(73, { value: 0 }).repeats, 1);
      const grace = place(75, { staffPos: -5 });
      assert.equal(grace.y, (13 * step) / 2);
      assert.deepEqual(grace.ledger, [-1.5 * step, -step / 2]);
      assert.equal(place(75, { staffPos: 10 }).y, -step);
      assert.equal(place(75, { staffPos: 10 }).ledger.length, 1);
    }
  }
});

test("lyric columns use signed side bearings measured in the 3.21 print pass", () => {
  const { printBar, PRINT_METRICS } = require("../lib/score/print-spacing.ts");
  const measure = {
    lengthTicks: 768,
    startTick: 0,
    signWidths: new Map(),
    staves: {
      treble: {
        items: [0, 192, 384, 576].map((tickInMeasure) => ({
          tickInMeasure,
          kind: "rest",
        })),
      },
    },
  };
  const display = (subtype, text, xOffset, unit = 16) => {
    const metrics = { ...PRINT_METRICS[180], unit };
    const bar = printBar(
      [
        {
          staffIds: ["treble"],
          measures: [
            {
              ...measure,
              symbols: [{ subtype, tick: 192, text, xOffset, value: 0 }],
            },
          ],
        },
      ],
      0,
      50,
      metrics,
      [metrics],
      180,
    );
    return bar.anchors.map((p) => p.x - unit / 2);
  };
  assert.deepEqual(display(61, "XXXXX", 0).slice(0, 4), [16, 81, 146, 211]);
  assert.deepEqual(display(61, "XXXXXXXX", 0).slice(0, 4), [16, 104, 192, 257]);
  assert.deepEqual(display(61, "My", -4, 6).slice(0, 4), [6, 42, 66, 90]);
  assert.deepEqual(display(61, "No", 3, 6).slice(0, 4), [6, 32, 66, 90]);
  assert.deepEqual(display(60, "XXXXXXXX", 0), display(59, "m|7", 0));
  assert.deepEqual(display(61, "X", 0), display(59, "m|7", 0));
});

test("condensed bars reserve their own first column before justification", () => {
  const { printBar, PRINT_METRICS } = require("../lib/score/print-spacing.ts");
  const { barSign } = require("../lib/score/mark-layout.ts");
  const metrics = { ...PRINT_METRICS[180], unit: 16 };
  for (const [subtype, left, width] of [
    [0, 16, 144],
    [68, 24, 152],
    [69, 32, 160],
  ]) {
    const m = {
      lengthTicks: 768,
      startTick: 0,
      signWidths: new Map(),
      staves: { treble: { items: [] } },
      symbols: subtype ? [{ subtype, tick: 0, value: 2 }] : [],
    };
    const bar = printBar(
      [{ staffIds: ["treble"], measures: [m] }],
      0,
      50,
      metrics,
      [metrics],
      180,
    );
    assert.equal(bar.anchors[0].x - 8, left);
    assert.equal(bar.width, width);
  }
  const grid = { step: 12, dpi: 180, unit: 16, column: 16 };
  const scale = 4 / 3;
  for (const edge of [894, 895]) {
    const rest = barSign((674 + 8) / scale, edge / scale, grid);
    assert.equal(rest.x * scale, 768);
    assert.deepEqual([rest.halfWidth, rest.weight, rest.title], [24, 7, -31]);
  }
  assert.equal(barSign(90).x, 90);
});
