const test = require("node:test");
const assert = require("node:assert/strict");
const { song } = require("../tools/oracle/staff321.cjs");
const {
  parseGdosFont,
  openSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  printerGlyphs,
  printerExtent,
} = require("../lib/score/printer-font.ts");
const {
  captionFont,
  layoutCaptions,
  printerTier,
} = require("../lib/score/typography.ts");
const { PrintedText } = require("../components/score/ScoreText.tsx");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");

// A tiny, original test face whose rows and columns carry independent
// binary counters. This makes missing and repeated samples unambiguous.
function stripeFont(width = 24, top = 20, below = 4) {
  const height = top + below + 1,
    first = 32,
    last = 126,
    count = last - first + 1;
  const bitmap = 88 + 2 * (count + 1),
    stride = Math.ceil((width * count) / 16) * 2;
  const f = Buffer.alloc(bitmap + stride * height);
  f.writeUInt16LE(2, 0);
  f.writeUInt16LE(10, 2);
  f.write("Sample", 4);
  [
    first,
    last,
    top,
    top,
    Math.floor(top * 0.65),
    below,
    below,
    width - 2,
    width,
    Math.floor(below / 2),
    Math.floor(top / 2),
    2,
    2,
    0x5555,
    0x5555,
    0,
  ].forEach((n, i) => f.writeUInt16LE(n, 36 + 2 * i));
  f.writeUInt32LE(88, 68);
  f.writeUInt32LE(88, 72);
  f.writeUInt32LE(bitmap, 76);
  f.writeUInt16LE(stride, 80);
  f.writeUInt16LE(height, 82);
  for (let i = 0; i <= count; i++) f.writeUInt16LE(width * i, 88 + i * 2);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const set = (c) => {
        const bit = (c.charCodeAt(0) - first) * width + x;
        f[bitmap + y * stride + (bit >> 3)] |= 128 >> (bit & 7);
      };
      if ((x + 1) & (1 << Math.floor((6 * y) / height))) set("X");
      if ((y + 1) & (1 << Math.floor((6 * x) / width))) set("Y");
      if (x === y || x === 0 || y === 0 || x === width - 1 || y === height - 1)
        set("Z");
      if ((((x + y * width) * 668265263) >>> 27) & 1) set("R");
      set("M");
    }
  return f;
}

test("the five printer scales and the original downsampling of counters, diagonals and stripes", async () => {
  const font = await parseGdosFont(stripeFont());
  const generic = await parseGdosFont(stripeFont(), false);
  assert.notDeepEqual(font.pixels, generic.pixels);
  for (const bits of [0, 4, 8, 12]) {
    const b = stripeFont();
    b[66] = bits;
    assert.deepEqual((await parseGdosFont(b)).pixels, font.pixels);
    b.subarray(b.readUInt32LE(76)).swap16();
    assert.deepEqual((await parseGdosFont(b)).pixels, generic.pixels);
  }
  const count = (char, ratio, legacy = true) => {
    const path = printerGlyphs(font, char, ratio, 0, 2, 0, legacy);
    return [...path.matchAll(/h(\d+)v1h/g)].reduce(
      (s, m) => s + Number(m[1]),
      0,
    );
  };
  // Single glyphs on a 180 dpi 3.21 IMG page with text position 4.
  for (const [ratio, dots] of [
    [1, [228, 228, 116, 299]],
    [0.5, [32, 30, 6, 48]],
    [2 / 3, [64, 94, 31, 96]],
    [1.5, [468, 474, 232, 659]],
    [2, [912, 912, 464, 1196]],
  ]) {
    assert.deepEqual(
      [..."XYZR"].map((c) => count(c, ratio)),
      dots,
    );
  }
  assert.notEqual(count("Z", 0.5, false), 6);
  assert.equal(printerExtent(font, 1, 24, 1, 1), 26);
  assert.equal(printerExtent(font, 1, 24, 1, 4), 36);
  assert.equal(printerExtent(font, 1, 24, 1, 16), 26);
  assert.equal(printerExtent(font, 1, 24, 1, 64), 24);
  assert.equal(
    printerGlyphs(font, "M".repeat(6400), 1, 0, 1, 0, false),
    undefined,
  );
});
test("a high style, a missing face and both global chord selectors work on the re-opened document", async (t) => {
  const d = await song({
    dpi: 180,
    width: 896,
    fonts: {
      directory: "C:\\FONTS2\\",
      names: ["LOW.FNT", "MED.FNT", "HIGH.FNT"],
      styleIndex: 12,
      chordStyles: [12, 1],
    },
  });
  t.after(() => d.close());
  const copy = await openSonDocument(d.toBytes());
  t.after(() => copy.close());
  const typography = {
    styles: copy.scoreFontStyles(),
    fonts: copy.scoreFonts(),
    local: { "MED.FNT": await parseGdosFont(stripeFont()) },
  };
  const faces = [72, 180, 300].map((dpi) =>
    captionFont("X", 12, 60, typography, printerTier("imgFile", dpi)),
  );
  assert.deepEqual(
    faces.map((f) => [f.slot, f.missing, f.native.width]),
    [
      [4, "LOW.FNT", 6],
      [5, undefined, 24],
      [6, "HIGH.FNT", 6],
    ],
  );
  const chord = {
    instance: 0,
    text: "7|9",
    value: 0,
    subtype: 59,
    xInMeasure: 12,
  };
  const { chordFonts } = layoutCaptions(
    { totalWidth: 360, measures: [{ x: 0, symbols: [chord] }] },
    typography,
    1,
  ).labels.get(0);
  assert.equal(chordFonts.root.slot, 5);
  assert.equal(chordFonts.above.slot, 1);
  assert.equal(chordFonts.below.slot, 1);
});
test("the five print anchors respect column, line and pen coordinates independently of horizontal offset", () => {
  const grid = { dpi: 180, step: 12, column: 16, unit: 16, lineWidth: 894 };
  const face = captionFont("XYZ", 0, 60, undefined, 1);
  const label = { ...face, text: "XYZ", scaleX: 1 };
  for (const [position, left] of [80, 0, 842, 423, 96].entries()) {
    const xml = renderToStaticMarkup(
      createElement(PrintedText, {
        grid,
        caption: label,
        sym: { subtype: 60, value: 0, xOffset: 2, textPosition: position },
        x: 72,
        top: 30,
        color: "black",
      }),
    );
    assert.equal(Number(xml.match(/translate\(([-.\d]+) /)[1]), (left * 3) / 4);
  }
});
