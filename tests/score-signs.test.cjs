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
