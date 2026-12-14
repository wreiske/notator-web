const test = require("node:test");
const assert = require("node:assert/strict");
const { inflateSync } = require("node:zlib");
const { execFileSync } = require("node:child_process");
require("./register.cjs");
const { scorePdf, sheetDimensions } = require("../lib/score/print-pdf.ts");
const { imageProfile } = require("../lib/score/img.ts");

async function inspect(file, profile, pages) {
  assert.equal(file.type, "application/pdf");
  const bytes = Buffer.from(await file.arrayBuffer());
  const source = bytes.toString("latin1");
  assert.ok(source.startsWith("%PDF-1.7"));
  const xref = Number(source.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  const lines = source.slice(xref).split("\n");
  assert.equal(lines[0], "xref");
  assert.equal(lines[1], "0 " + (3 + 3 * pages.length));
  const index = lines
    .slice(3, 5 + 3 * pages.length)
    .map((l) => Number(l.slice(0, 10)));
  index.push(xref);
  const object = (n) => {
    const obj = source.slice(index[n - 1], index[n]);
    assert.ok(obj.startsWith(n + " 0 obj\n") && obj.endsWith("endobj\n"));
    return obj;
  };
  assert.match(object(1), /\/PrintScaling \/None/);
  assert.ok(object(2).includes("/Count " + pages.length));
  const { w, h } = sheetDimensions(profile);
  assert.ok(object(2).includes("/MediaBox [0 0 " + w + " " + h + "]"));
  for (const [i, page] of pages.entries()) {
    const no = 3 + 3 * i;
    assert.ok(object(no).includes("/Score " + (no + 2) + " 0 R"));
    assert.match(object(no + 1), /cm \/Score Do Q/);
    const image = object(no + 2);
    const data = image.indexOf("stream\n") + 7;
    const head = image.slice(0, data);
    const size = Number(head.match(/\/Length (\d+)/)[1]);
    assert.match(
      head,
      /\/BitsPerComponent 1 \/Decode \[1 0\] \/Interpolate false/,
    );
    const raw = Buffer.from(image.slice(data, data + size), "latin1");
    const actual = head.includes("/FlateDecode") ? inflateSync(raw) : raw;
    assert.deepEqual(actual, Buffer.from(page));
  }
  return bytes;
}

test("the PDF media box follows the paper or device resolution, even with a legacy sign-extended pixel word", async () => {
  for (const dpi of [72, 180, 300]) {
    for (const mode of ["paper", "img" + dpi]) {
      const p = imageProfile(mode, "a4", dpi);
      const { width, height } = p.printer;
      const { w, h, label } = sheetDimensions(p);
      if (mode === "paper") {
        assert.equal(label, "210 × 297 mm");
        assert.ok(
          Math.abs(w - 595.27559) < 0.00001 &&
            Math.abs(h - 841.88976) < 0.00001,
        );
        assert.equal(
          sheetDimensions(imageProfile("paper", "letter", dpi)).label,
          "215.9 × 279.4 mm",
        );
      } else {
        assert.equal(Math.ceil((Math.fround(w) * dpi) / 72), width);
        assert.equal(Math.ceil((Math.fround(h) * dpi) / 72), height);
        assert.ok(Math.abs(w - (width * 72) / dpi) < 0.0001);
        if (dpi === 180) assert.equal(label, "150.1 × 100.2 mm");
      }
      const n = Math.ceil(width / 8) * height;
      const pages = [new Uint8Array(n), new Uint8Array(n).fill(0x77)];
      pages[0][n - 1] = 128;
      const read = [];
      const file = await scorePdf(p, pages.length, async (i) => {
        read.push(i);
        return pages[i];
      });
      assert.deepEqual(read, [0, 1]);
      await inspect(file, p, pages);
    }
  }
});

test("PDF packing handles uncompressed partial bytes, cancellation and invalid pages", async () => {
  const profile = { printer: { width: 11, height: 2, dpi: 72 } };
  const one = Uint8Array.of(128, 0, 0, 32);
  const raw = await inspect(
    await scorePdf(profile, 1, async () => one),
    profile,
    [one],
  );
  assert.ok(!raw.includes("/FlateDecode"));
  await assert.rejects(
    scorePdf(profile, 1, async () => one.slice(0, 3)),
    /Incomplete/,
  );
  for (const n of [0, 1.5, Infinity, 65535])
    await assert.rejects(
      scorePdf(profile, n, async () => one),
      /count/,
    );
  assert.throws(
    () => sheetDimensions({ printer: { ...profile.printer, dpi: 0 } }),
    /page size/,
  );
  const c = new AbortController();
  let reads = 0;
  await assert.rejects(
    scorePdf(
      profile,
      2,
      async () => {
        reads++;
        c.abort();
        return one;
      },
      c.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(reads, 1);
});

test(
  "Poppler renders original 72, 180 and 300 dpi PDF pages dot for dot",
  { skip: !process.env.SON_PDF_PRINT },
  async () => {
    const { render } = require("../tools/oracle/staff-raster.cjs");
    for (const dpi of [72, 180, 300]) {
      const profile = imageProfile("img" + dpi, "a4", dpi);
      const { width, height } = profile.printer;
      const pages = await Promise.all(
        [
          [64, 67, 71, 74, 76, 74, 72, 71],
          [76, 74, 72, 71, 69, 67, 65, 64],
        ].map((seq) =>
          render({
            width,
            height,
            dpi,
            bars: 2,
            fixed: 2,
            gaps: [80],
            seq,
            marks: [
              {
                tick: 192,
                value: 0,
                text: "Sing",
                fontStyle: 0,
                yOffset: 18,
                subtype: 61,
              },
              { tick: 960, value: 0, text: "9|7", yOffset: -11, subtype: 59 },
            ],
          }),
        ),
      );
      const pdf = await inspect(
        await scorePdf(profile, pages.length, async (i) => pages[i]),
        profile,
        pages,
      );
      for (const [index, want] of pages.entries()) {
        const ppm = execFileSync(
          "pdftoppm",
          [
            "-r",
            String(dpi),
            "-f",
            String(index + 1),
            "-singlefile",
            "-gray",
            "-",
          ],
          { input: pdf, maxBuffer: 4e6 },
        );
        const header = Buffer.from(`P5\n${width} ${height}\n255\n`);
        assert.deepEqual(ppm.subarray(0, header.length), header);
        const pixels = ppm.subarray(header.length);
        assert.equal(pixels.length, width * height);
        let different = 0;
        for (let j = 0; j < pixels.length; j++)
          if (pixels[j] < 128 !== !!(want[j >> 3] & (128 >> (j & 7))))
            different++;
        assert.equal(different, 0, dpi + " dpi page " + (index + 1));
      }
    }
  },
);

for (const [width, height, dpi, x, y] of [
  [960, 800, 72, 120, 72],
  [1200, 1600, 300, 150, 150],
  [5760, 4000, 300, 360, 360],
  [1920, 2100, 180, 240, 216],
  [2338, 3400, 300, 300, 300],
])
  test(
    "score pitch and printed dots are independent at " + x + " × " + y + " dpi",
    async () => {
      const p = imageProfile("device", "a4", 72, undefined, {
        width,
        height,
        dpi,
        pitch: [x, y],
        canCompare: true,
      });
      const { w, h } = sheetDimensions(p);
      assert.equal(Math.ceil((Math.fround(w) * x) / 72), width);
      assert.equal(Math.ceil((Math.fround(h) * y) / 72), height);
      assert(
        Math.abs(w - (width * 72) / x) < 0.0001 &&
          Math.abs(h - (height * 72) / y) < 0.0001,
      );
      assert.equal(p.page.dpi, dpi);
      const stride = Math.ceil(width / 8);
      const bits = new Uint8Array(stride * height);
      for (let r = 0; r < height; r++) {
        for (const c of [0, width - 1, r % width, Math.floor(width / 2)])
          bits[r * stride + (c >> 3)] |= 128 >> (c & 7);
      }
      const pdf = await inspect(await scorePdf(p, 1, async () => bits), p, [
        bits,
      ]);
      if (process.env.SON_PDF_PRINT) {
        const data = execFileSync(
          "pdftoppm",
          ["-rx", String(x), "-ry", String(y), "-singlefile", "-mono", "-"],
          { input: pdf, maxBuffer: bits.length + 256 },
        );
        const header = Buffer.from("P4\n" + width + " " + height + "\n");
        assert.deepEqual(data.subarray(0, header.length), header);
        assert.equal(data.length - header.length, bits.length);
        assert(
          data.subarray(header.length).equals(Buffer.from(bits)),
          "PDF readback lost or moved a dot",
        );
      }
    },
  );
