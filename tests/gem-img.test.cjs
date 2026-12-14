const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
require("./register.cjs");
require("../lib/son-parser-wasm/son_parser.js").initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const {
  decodeGemImg,
  encodeGemImg,
  newSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  imageProfile,
  IMG_PROFILES,
  imgName,
  packMonochrome,
  previewRows,
  printerTiles,
} = require("../lib/score/img.ts");
const { imageArchive } = require("../lib/score/image-archive.ts");
const { matchBracket, compareInk } = require("../lib/score/print-compare.ts");
const { openArchive } = require("../components/score/PrintComparison.tsx");

test("a local print must decode and align with the selected sheet before comparison", async () => {
  const printer = { width: 11, height: 2, pixelWord: 0xff8d, dpi: 180 };
  const pixels = Uint8Array.of(255, 0x40, 255, 0x40);
  const page = await encodeGemImg(pixels, printer);
  const file = new File([page], "OLD.IMG");
  const saved = await openArchive(file, printer, 2);
  assert.deepEqual(saved, { index: 2, name: "OLD.IMG", pixels, differentHeader: false });
  assert.equal((await openArchive(file, { ...printer, pixelWord: 141 }, 0)).differentHeader, true);
  await assert.rejects(openArchive(file, { ...printer, width: 12 }, 2), /11 × 2.*12 × 2/);
  const offset = new Uint8Array(32 + page.length);
  offset.set(page, 21);
  assert.deepEqual((await decodeGemImg(offset.subarray(21))).pixels, pixels);
  await assert.rejects(decodeGemImg(page.slice(0, -1)), /Incomplete/);
  await assert.rejects(decodeGemImg(new Uint8Array(18)), /monochrome/);
  await assert.rejects(openArchive({ size: 17 * 1024 * 1024 }, printer, 0), /16 MiB/);
});

test("dot matching includes diagonals across bytes, ignores padding and never wraps a line", () => {
  const page = { width: 19, height: 11 };
  const left = new Uint8Array(33);
  const right = new Uint8Array(33);
  left[0] = 1;
  right[4] = 128;
  left[2] = 0x1f;
  right[3] = 0x80;
  left[32] = 0x20;
  right[30] = 0x80;
  const raw = compareInk(page, left, right, 0);
  assert.deepEqual([raw.onlyPrint, raw.onlyArchive], [2, 3]);
  const close = compareInk(page, left, right, 1);
  assert.deepEqual([close.onlyPrint, close.onlyArchive], [1, 2]);
  assert.equal(close.missing[3], 128);
  assert.equal(close.added[32], 32);
  assert.throws(() => compareInk(page, left, right.slice(1), 0));
  assert.throws(() => compareInk(page, left, right, -1));
  assert.throws(() => compareInk(page, left, right, 9));
  const block = new Uint8ClampedArray(4 * 19);
  previewRows(left, page, 19, 11, 10, block, close);
  assert.deepEqual([...block.slice(0, 4)], [192, 65, 0, 255]);
  assert.deepEqual([...block.slice(-4)], [0, 90, 210, 255]);
});

test("all eight dot neighborhoods agree with a per-pixel reference on narrow and padded sheets", () => {
  for (const width of [1, 7, 8, 9, 13, 16, 17, 31, 44, 80]) {
    const height = 21, stride = Math.ceil(width / 8);
    const bits = new Uint8Array(stride * height).fill(255);
    for (const seed of [0, 8, 79, 215, 404]) {
      const x = seed % width, y = seed % height;
      const target = new Uint8Array(bits.length);
      target[y * stride + (x >> 3)] = 128 >> (x & 7);
      for (let radius = 0; radius <= 8; radius++) {
        const result = compareInk({ width, height }, bits, target, radius);
        const span = (n, end) => Math.min(n + radius + 1, end) - Math.max(0, n - radius);
        assert.equal(result.onlyPrint, width * height - span(x, width) * span(y, height));
        assert.equal(result.onlyArchive, 0);
      }
    }
  }
});

test("a 300 dpi print can change bracket direction between horizontal and vertical bands", () => {
  const size = { width: 1544, height: 2100, dpi: 300 };
  const step = size.width / 8;
  const up = new Uint8Array(step * size.height), down = up.slice(), original = up.slice();
  assert.deepEqual(printerTiles(size), { advance: 160, band: 208, columns: 10, rows: 11 });
  const x = 100;
  up[126 * step + x] = up[126 * step + x + 20] = 255;
  down[416 * step + x] = down[416 * step + x + 20] = 255;
  original[125 * step + x] = original[417 * step + x] = 255;
  const dirs = matchBracket(size, original, up, down);
  assert.deepEqual([dirs[5], dirs[6], dirs[25], dirs[26]], [1, -1, -1, 1]);
  assert.equal(dirs.filter(Boolean).length, 4);
});

test("imgFile printer body drives page size and resolution independently of its label", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const draft = doc.savePrt({
    ...doc.printPageLayout(),
    printerType: "imgFile",
    printerAdaptationName: "C:\\TEST.IMG",
  });
  for (const [i, profile] of Object.values(IMG_PROFILES).entries()) {
    const view = new DataView(draft.buffer, draft.byteOffset);
    view.setUint16(44, profile.width + 4);
    view.setUint16(48, profile.height);
    draft[55] = (i + 1) * 16 + 2;
    doc.loadPrt(draft);
    const before = doc.toBytes();
    const settings = doc.printPageLayout();
    assert.deepEqual(settings.imgPrinter, profile);
    const job = imageProfile("loaded", "letter", 72, settings.imgPrinter);
    assert.equal(job.printer.dpi, profile.dpi);
    assert.ok(
      Math.abs(
        job.page.width / job.page.height - profile.width / profile.height,
      ) < 1e-6,
    );
    const bytes = await encodeGemImg(
      new Uint8Array((profile.width / 8) * profile.height),
      job.printer,
    );
    assert.equal(Buffer.from(bytes).readUInt16BE(8), profile.pixelWord);
    assert.deepEqual(doc.toBytes(), before);
    assert.deepEqual(doc.savePrt(), draft);
    doc.setPrintPageLayout({
      ...settings,
      marginA: 12,
      imgPrinter: { ...profile, width: 999 },
    });
    assert.deepEqual(doc.printPageLayout().imgPrinter, profile);
    assert.deepEqual(doc.savePrt(), draft);
  }
});

test("fit-page sampling keeps thin lines and the final dot without touching IMG data", () => {
  const page = { width: 13, height: 9 };
  const bits = new Uint8Array(18);
  bits.set([0xff, 0xf8], 2); // One black row between white rows.
  bits[17] = 0x0f; // The last visible dot plus three padding bits.
  const before = bits.slice();
  const fit = new Uint8ClampedArray(4 * 3 * 2);
  previewRows(bits, page, 3, 2, 0, fit);
  assert.deepEqual(
    [...fit.filter((_, i) => i % 4 === 0)],
    [128, 128, 128, 255, 255, 204],
  );
  const actual = new Uint8ClampedArray(4 * 13);
  previewRows(bits, page, 13, 9, 8, actual);
  assert.ok(actual.slice(0, -4).every((channel) => channel === 255));
  assert.deepEqual([...actual.slice(-4)], [0, 0, 0, 255]);
  assert.deepEqual(bits, before);
});

test("Legacy IMG output clips one dot at the driver boundary", () => {
  // Referenced from monochrome Atari sheets with flush right margins.
  const edges = {
    72: {
      clipped: [192, 384, 576, 1248, 1344, 1536, 2080, 2240],
      complete: [128, 160, 544, 992, 1024, 1376, 1440],
    },
    180: {
      clipped: [128, 160, 192, 320, 384, 576, 768, 960, 1152, 1344, 1920],
      complete: [224, 256, 288, 480, 640, 896, 1088, 1280, 1600, 1792],
    },
    300: {
      clipped: [256, 320, 512, 576, 640, 864, 1152, 1280, 1600, 1920],
      complete: [352, 384, 448, 480, 544, 632, 648, 768, 800, 896, 1536, 1728],
    },
  };
  for (const [resolution, { clipped, complete }] of Object.entries(edges)) {
    const dpi = Number(resolution);
    for (const width of [...clipped, ...complete]) {
      const rgba = new Uint8ClampedArray(width * 4 * 3);
      for (let p = 3; p < rgba.length; p += 4) rgba[p] = 255;
      const full = packMonochrome(rgba, width, dpi);
      assert.ok(full.every((b) => b === 255));
      const expected = full.slice();
      if (clipped.includes(width)) {
        for (let r = 1; r <= 3; r++) expected[r * (width / 8) - 1] = 254;
      }
      assert.deepEqual(packMonochrome(rgba, width, dpi, true), expected);
    }
  }
});

test("GEM sheets use monochrome pixels in reading order, aligned per row and composited on white", async () => {
  const data = new Uint8ClampedArray([
    0, 0, 0, 255, 0, 0, 0, 0, 120, 120, 120, 240, 255, 255, 255, 255, 156, 156,
    156, 255, 0, 0, 0, 255,
  ]);
  const packed = packMonochrome(data, 3, 300);
  assert.deepEqual([...packed], [160, 32]);
  const bytes = await encodeGemImg(packed, {
    width: 3,
    height: 2,
    pixelWord: 85,
  });
  assert.deepEqual(
    [...bytes],
    [0, 1, 0, 8, 0, 1, 0, 2, 0, 85, 0, 85, 0, 3, 0, 2, 128, 1, 160, 128, 1, 32],
  );
  await assert.rejects(
    encodeGemImg(packed, { width: 65539, height: 2, pixelWord: 85 }),
  );
  await assert.rejects(
    encodeGemImg(packed, { width: 3, height: 3, pixelWord: 85 }),
  );
  assert.deepEqual(imageProfile("paper", "a4", 300).printer, {
    width: 2480,
    height: 3508,
    dpi: 300,
    pixelWord: 85,
  });
  assert.deepEqual(imageProfile("paper", "letter", 72).printer, {
    width: 612,
    height: 792,
    dpi: 72,
    pixelWord: 353,
  });
  const narrow = { width: 64, height: 712, dpi: 72, pixelWord: 97 };
  assert.equal(imageProfile("loaded", "a4", 72, narrow).page.width, 64);
  assert.throws(() => imageProfile("loaded", "a4", 72, { ...narrow, width: 56 }));
  assert.throws(() =>
    imageProfile("loaded", "letter", 180, {
      width: 8192,
      height: 8192,
      dpi: 72,
      pixelWord: 97,
    }),
  );
});

test("multi-page Atari names and ZIP index address the original encoded bytes", () => {
  assert.equal(imgName("Dëadnite1", 0, 1), "DEADNITE.IMG");
  assert.equal(imgName("../../", 2, 5), "SCORE03.IMG");
  assert.equal(imgName("AUX", 0, 1), "_AUX.IMG");
  const payloads = [Buffer.from("123456789"), Buffer.from("foo")];
  const zip = Buffer.from(imageArchive("Dëadnite1", payloads));
  assert.equal(zip.readUInt32LE(14), 0xcbf43926);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  let dir = zip.readUInt32LE(zip.length - 6);
  for (const [i, bytes] of payloads.entries()) {
    const start = zip.readUInt32LE(dir + 42);
    const name = imgName("Dëadnite1", i, 2);
    assert.equal(zip.readUInt32LE(start), 0x04034b50);
    assert.equal(zip.toString("ascii", dir + 46, dir + 46 + name.length), name);
    assert.equal(
      zip.toString("ascii", start + 30, start + 30 + name.length),
      name,
    );
    const body = start + 30 + name.length;
    assert.deepEqual(zip.subarray(body, body + bytes.length), bytes);
    dir += 46 + name.length;
  }
  assert.equal(dir, zip.length - 22);
});

const root = process.env.SON_GEM_PRINT;
if (root)
  test("FFmpeg PBM from original 3.21 prints re-encodes byte for byte", (t) => {
    const files = readdirSync(root, { recursive: true }).filter((file) =>
      file.endsWith(".IMG"),
    );
    assert.ok(files.length);
    return Promise.all(
      files.map(async (file) => {
        const path = join(root, file);
        const page = readFileSync(path);
        const [pixelWord, width, height] = [8, 12, 14].map((off) =>
          page.readUInt16BE(off),
        );
        const pbm = execFileSync(
          "ffmpeg",
          ["-v", "error", "-i", path, "-c:v", "pbm", "-f", "image2pipe", "-"],
          { maxBuffer: 16777344 },
        );
        const header = "P4\n" + width + " " + height + "\n";
        assert.equal(pbm.toString("ascii", 0, header.length), header);
        const packed = pbm.subarray(header.length);
        const saved = await decodeGemImg(page);
        assert.deepEqual(Buffer.from(saved.pixels), packed, file);
        assert.deepEqual([saved.width, saved.height, saved.pixelWidth, saved.pixelHeight],
          [width, height, pixelWord, pixelWord]);
        const actual = await encodeGemImg(packed, { pixelWord, width, height });
        assert.deepEqual(Buffer.from(actual), page, file);
        t.diagnostic(
          file + " " + width + "x" + height + " " + page.length + " bytes",
        );
      }),
    );
  });
