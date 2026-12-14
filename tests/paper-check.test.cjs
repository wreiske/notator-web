const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync } = require("node:child_process");
require("./register.cjs");
const {
  paperStocks,
  paperSize,
  placeOnPaper,
  inkBounds,
  checkPlacement,
} = require("../lib/score/paper-check.ts");
const {
  printerTestSheet,
  sheetDimensions,
  scorePdf,
} = require("../lib/score/print-pdf.ts");
const base = {
  stock: "a4",
  landscape: false,
  across: 100,
  down: 100,
  right: 0,
  lower: 0,
  margin: 0,
};
const near = (v, t, epsilon = 0.0001) =>
  assert(Math.abs(v - t) < epsilon, v + " vs " + t);
function dot(bytes, width, x, y) {
  bytes[y * Math.ceil(width / 8) + (x >> 3)] |= 128 >> (x & 7);
}

test("every printed dot counts at the edges, row padding never does", () => {
  for (let width = 1; width <= 55; width++) {
    const size = { width, height: 5 },
      stride = Math.ceil(width / 8);
    for (let x = 0; x < width; x++) {
      const bits = new Uint8Array(stride * 5);
      for (let y = 0; y < 5; y++)
        for (let b = width; b < stride * 8; b++) dot(bits, width, b, y);
      assert.equal(inkBounds(bits, size), null);
      dot(bits, width, x, 1);
      dot(bits, width, width - 1 - x, 3);
      assert.deepEqual(inkBounds(bits, size), {
        left: Math.min(x, width - 1 - x) / width,
        top: 0.2,
        right: Math.max(x + 1, width - x) / width,
        bottom: 0.8,
      });
    }
  }
  assert.throws(
    () => inkBounds(new Uint8Array(1), { width: 9, height: 1 }),
    /Incomplete/,
  );
});

test("independent axis correction and offsets use measured millimetres on the selected paper", () => {
  const profile = {
    printer: { width: 1200, height: 1600, dpi: 300, pitch: [150, 150] },
  };
  const source = sheetDimensions(profile);
  const opts = {
    ...base,
    across: 98,
    down: 102,
    right: -2,
    lower: 1,
    margin: 3,
  };
  for (const stock of Object.keys(paperStocks))
    for (const landscape of [true, false]) {
      const z = placeOnPaper(source, { ...opts, stock, landscape });
      near(z.width * 0.98, 203.2);
      near(z.height * 1.02, (1600 * 25.4) / 150);
      near((z.x + z.width / 2 - z.paper.width / 2) * 0.98, -2);
      near((z.y + z.height / 2 - z.paper.height / 2) * 1.02, 1);
      assert.equal(z.paper.width > z.paper.height, landscape);
    }
  for (const bad of [
    { stock: "__proto__" },
    { landscape: 1 },
    { across: 0 },
    { across: Infinity },
    { down: NaN },
    { down: 500 },
    { right: "3" },
    { lower: -500 },
    { margin: 107 },
    { margin: -1 },
  ])
    assert.throws(() => placeOnPaper(source, { ...opts, ...bad }));
  assert.throws(
    () => printerTestSheet({ stock: "x) Tj ET", landscape: true }),
    /paper/,
  );
});

test("full-page export keeps blank overhang and blocks a clipped note on any later sheet", async () => {
  const p = { printer: { width: 2880, height: 144, dpi: 180 } };
  const opts = {
    ...base,
    stock: "a2",
    across: 98,
    down: 102,
    right: 1,
    lower: -1,
    margin: 2,
  };
  const short = new Uint8Array(360 * 144),
    wide = short.slice();
  dot(short, 2880, 100, 40);
  dot(wide, 2880, 2878, 40);
  const normal = await scorePdf(p, 2, async (i) => (i ? wide : short));
  const bytes = Buffer.from(await normal.arrayBuffer());
  await assert.rejects(
    scorePdf(p, 2, async (i) => (i ? wide : short), undefined, opts),
    /Page 2\. The right edge needs 0\.3 mm/,
  );
  assert.equal(
    (
      await scorePdf(p, 2, async (i) => (i ? wide : short), undefined, {
        ...opts,
        right: 0.5,
      })
    ).type,
    "application/pdf",
  );
  assert(
    bytes.equals(
      Buffer.from(
        await (
          await scorePdf(p, 2, async (i) => (i ? wide : short))
        ).arrayBuffer(),
      ),
    ),
  );
  const over = placeOnPaper(sheetDimensions(p), base);
  assert(over.width > over.paper.width);
  const centered = new Uint8Array(360 * 144);
  dot(centered, 2880, 1440, 72);
  assert(!checkPlacement(over, inkBounds(centered, p.printer)).warning);
  assert(
    (await scorePdf(p, 1, async () => centered, undefined, base)).size > 100,
  );
  for (const [side, shift] of Object.entries({
    top: { lower: -30 },
    bottom: { lower: 30 },
    left: { right: -30 },
    right: { right: 30 },
  })) {
    const a = placeOnPaper(
      { mmWidth: 210, mmHeight: 297 },
      { ...base, ...shift },
    );
    assert.match(
      checkPlacement(a, { top: 0, left: 0, right: 1, bottom: 1 }).warning,
      new RegExp(side),
    );
  }
});

async function render(pdf) {
  const pgm = execFileSync(
    "pdftoppm",
    ["-r", "127", "-gray", "-singlefile", "-"],
    {
      input: Buffer.from(await pdf.arrayBuffer()),
      maxBuffer: 10_000_000,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const h = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(
    pgm.subarray(0, 42).toString("ascii"),
  );
  assert(h);
  return {
    width: Number(h[1]),
    height: Number(h[2]),
    pixels: pgm.subarray(h[0].length),
  };
}

test("every paper and orientation carries a vector 100 mm square, with four margin ladders", async () => {
  for (const stock of Object.keys(paperStocks))
    for (const landscape of [true, false]) {
      const opts = { stock, landscape },
        sheet = paperSize(opts);
      const file = printerTestSheet(opts);
      assert.equal(file.type, "application/pdf");
      const text = Buffer.from(await file.arrayBuffer()).toString("latin1");
      assert.match(text, /\/PrintScaling \/None/);
      assert.match(text, /Check the printed size/);
      const [, w, h] = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
      near((+w * 25.4) / 72, sheet.width);
      near((+h * 25.4) / 72, sheet.height);
      const corners = [
        ...text.matchAll(/([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) l S/g),
      ]
        .map((m) => m.slice(1).map((v) => (+v * 25.4) / 72))
        .filter(
          ([a, b, c, d]) =>
            Math.hypot(c - a, d - b) > 105.99 &&
            Math.hypot(c - a, d - b) < 106.01,
        );
      const horizontal = corners.filter(([a, , c]) => a !== c),
        vertical = corners.filter(([, b, , d]) => b !== d);
      assert.equal(horizontal.length, 2);
      assert.equal(vertical.length, 2);
      near(Math.abs(horizontal[0][1] - horizontal[1][1]), 100);
      near(Math.abs(vertical[0][0] - vertical[1][0]), 100);
      if (!process.env.SON_PDF_PRINT) continue;
      const { width, height, pixels } = await render(file);
      const ink = (x, y) => {
        const u = Math.round(x * 5),
          v = Math.round(y * 5);
        for (let i = v - 1; i <= v + 1; i++)
          for (let j = u - 1; j <= u + 1; j++)
            if (pixels[i * width + j] < 128) return true;
        return false;
      };
      assert.equal(pixels.length, width * height);
      const x = sheet.width / 2,
        y = sheet.height / 2;
      for (const u of [-50, 50])
        for (const v of [-50, 50]) assert(ink(x + u, y + v));
      for (let i = 1; i <= 20; i++)
        assert(
          ink(x, i) &&
            ink(x, sheet.height - i) &&
            ink(i, y) &&
            ink(sheet.width - i, y),
        );
    }
});

test(
  "an independent PDF renderer places the four outer dot edges within one device pixel",
  { skip: !process.env.SON_PDF_PRINT },
  async () => {
    const p = { printer: { width: 720, height: 360, dpi: 180 } };
    const data = new Uint8Array(90 * 360);
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 10; x++) {
        dot(data, 720, x, y);
        dot(data, 720, 719 - x, 359 - y);
      }
    const opts = { ...base, across: 98, down: 102, right: 2.4, lower: -1.9 };
    const pdf = await scorePdf(p, 1, async () => data, undefined, opts);
    const { pixels, width, height } = await render(pdf);
    let x0 = width,
      y0 = height,
      x1 = 0,
      y1 = 0;
    for (let i = 0; i < pixels.length; i++)
      if (pixels[i] < 128) {
        const x = i % width,
          y = Math.floor(i / width);
        x0 = Math.min(x, x0);
        x1 = Math.max(x + 1, x1);
        y0 = Math.min(y, y0);
        y1 = Math.max(y + 1, y1);
      }
    near(x0, 5 * (105 + (2.4 - 50.8) / 0.98), 1.01);
    near(x1, 5 * (105 + (2.4 + 50.8) / 0.98), 1.01);
    near(y0, 5 * (148.5 + (-1.9 - 25.4) / 1.02), 1.01);
    near(y1, 5 * (148.5 + (-1.9 + 25.4) / 1.02), 1.01);
  },
);
