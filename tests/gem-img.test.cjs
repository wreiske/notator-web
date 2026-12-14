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
  applyPrinterDraft,
  applyPrinterFeed,
  imageProfile,
  IMG_PROFILES,
  imgName,
  packMonochrome,
  previewRows,
  printerTiles,
} = require("../lib/score/img.ts");
const { imageArchive } = require("../lib/score/image-archive.ts");
const { matchBracket, compareInk } = require("../lib/score/print-compare.ts");
const { openArchive, archivePage } = require("../components/score/PrintComparison.tsx");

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

test("SMM804 feed overlaps one row per pass without resampling", () => {
  const grid = {
    width: 460,
    height: 800,
    dpi: 72,
    bandRows: 8,
    feedRows: 7,
    pitch: [60, 72],
  };
  const regular = imageProfile("device", "a4", 180, undefined, grid);
  const packed = imageProfile("device", "a4", 180, undefined, grid, true);
  assert.equal(packed.page.height, 800);
  assert.equal(packed.grid.height, 800);
  assert.equal(regular.printer.height, 800);
  assert.equal(packed.printer.height, 701);
  const bits = new Uint8Array(58 * 800);
  bits[58 * 7] = 0x80;
  bits[58 * 8] = 0x11;
  bits[58 * 9] = 0x08;
  bits[58 * 799 + 57] = 0x10;
  assert.equal(applyPrinterFeed(bits, regular.feed), bits);
  const page = applyPrinterFeed(bits, packed.feed);
  assert.equal(page.length, 58 * 701);
  assert.equal(page[58 * 7], 0x91);
  assert.equal(page[58 * 8], 0x08);
  assert.equal(page.at(-1), 0x10);
  assert.equal(bits[58 * 7], 0x80);
  assert.throws(() => applyPrinterFeed(page, packed.feed), /page size/);
});

test("3.21 draft trimming is optional and works separately for each pin pass", () => {
  const grid = {
    width: 128,
    height: 128,
    dpi: 180,
    bandRows: 24,
    draft: { passes: 3, trim: true },
  };
  const make = (enabled, mode = "device") =>
    imageProfile(mode, "a4", 180, undefined, grid, enabled);
  const mask = new Uint8Array(16 * 128);
  mask[0] = 0x42;
  mask[16 + 7] = 0x01;
  mask[16 * 21 + 15] = 1;
  mask[16 * 22 + 15] = 1;
  mask[16 * 23 + 15] = 1;
  mask[16 * 25 + 15] = 1;
  mask[16 * 127] = 2;
  for (const job of [make(false), make(true, "paper"), make(true, "img180")]) {
    assert.deepEqual(applyPrinterDraft(mask.slice(), job), mask);
  }
  const result = applyPrinterDraft(mask.slice(), make(true));
  assert.equal(result[0], 0xc3);
  assert.equal(result[16 + 7], 3);
  assert.equal(result[16 * 21 + 15], 0);
  assert.equal(result[16 * 22 + 15], 3);
  assert.equal(result[16 * 23 + 15], 0);
  assert.equal(result[16 * 25 + 15], 0);
  assert.equal(result[16 * 127], 3);
  grid.draft.trim = false;
  assert.equal(applyPrinterDraft(mask.slice(), make(true))[16 * 25 + 15], 3);
  assert.throws(() => applyPrinterDraft(mask.slice(1), make(true)), /band/);
});

test("Actual pixels can scroll across A3 without allocating a full-size canvas", () => {
  const { previewWindow } = require("../components/score/score-raster.ts");
  for (const [size, visible] of [
    [5760, 320],
    [4000, 385],
    [2336, 939],
    [424, 1440],
  ]) {
    for (let s = -40; s < size + 41; s += 7) {
      const { start, span } = previewWindow(size, visible, s + 0.25);
      assert(start >= 0 && start <= Math.max(0, s));
      assert(span <= visible + 512);
      assert(
        start + span <= size && start + span >= Math.min(size, s + visible),
      );
    }
  }
  const p = { width: 129, height: 23 };
  const mask = Uint8Array.from({ length: 17 * 23 }, (_, i) => (i * 71) & 255);
  const diff = compareInk(p, mask, mask.slice().reverse(), 0);
  for (const [w, h] of [
    [129, 23],
    [80, 17],
  ]) {
    const whole = new Uint8ClampedArray(4 * w * h);
    const part = new Uint8ClampedArray(4 * 19 * 3);
    previewRows(mask, p, w, h, 0, whole, diff);
    previewRows(mask, p, w, h, h - 3, part, diff, w - 19, 19);
    for (let r = 0; r < 3; r++) {
      const pos = 4 * ((h + r - 2) * w - 19);
      assert.deepEqual(
        part.slice(76 * r, 76 * (r + 1)),
        whole.slice(pos, pos + 76),
      );
    }
  }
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
        assert.deepEqual(
          [saved.width, saved.height, saved.pixelWidth, saved.pixelHeight],
          [width, height, pixelWord, pixelWord],
        );
        const actual = await encodeGemImg(packed, { pixelWord, width, height });
        assert.deepEqual(Buffer.from(actual), page, file);
        t.diagnostic(
          file + " " + width + "x" + height + " " + page.length + " bytes",
        );
      }),
    );
  });

test("a saved matrix printer keeps its 3.21 grid and physical pitch when exporting or reading a job", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const driver = new Uint8Array(464).fill(255);
  driver.set([0, 0, 255], 0);
  driver.set([3, 192, 0, 1, 3, 32, 0, 0, 0, 1, 0, 0], 44);
  const command = (at, values) =>
    values.forEach((n, i) => driver.set([0, n], 44 + at + i * 2));
  command(32, [27, 65, 8]);
  command(64, [27, 42, 1]);
  command(96, [13, 10]);
  command(128, [12]);
  command(160, [27, 64]);
  const manual = driver.slice();
  manual[55] = 1;
  doc.loadPrt(manual);
  assert.equal(doc.printPageLayout().pagePrinter.manualFeed, true);
  doc.loadPrt(driver);
  const bytes = doc.toBytes();
  const layout = doc.printPageLayout();
  assert(!layout.imgPrinter);
  const grid = layout.pagePrinter;
  assert.deepEqual(grid, {
    width: 960,
    height: 800,
    dpi: 72,
    pitch: [120, 72],
    bandRows: 8,
    canCompare: true,
  });
  const { printer, page } = imageProfile(
    "device",
    "letter",
    300,
    undefined,
    grid,
  );
  assert.deepEqual(page, { width: 960, height: 800, dpi: 72, bandRows: 8 });
  assert.equal(printer.pixelWord, 212);
  assert.equal(printer.pixelHeight, 353);
  const captured = Uint8Array.of(
    27,
    65,
    8,
    27,
    42,
    1,
    2,
    0,
    128,
    1,
    13,
    10,
    27,
    64,
  );
  const file = new File([captured], "PAGE.PRN");
  const saved = await openArchive(file, printer, 1, doc.savePrt());
  assert(saved.device && !saved.differentHeader);
  assert.equal(saved.pixels[0], 128);
  assert.equal(saved.pixels[7 * 120], 64);
  assert.equal(archivePage(saved, 0), undefined);
  const two = new File([
    captured.slice(0, -2),
    Uint8Array.of(12, 27, 42, 1, 3, 0, 12, 0, 128, 13, 10, 27, 64),
  ], "JOB.PRN");
  const all = await openArchive(two, printer, 1, doc.savePrt());
  assert.equal(all.job.pages.length, 2);
  assert.equal(all.job.selected, 1);
  assert.equal(all.pixels[0], 32);
  assert.equal(all.pixels[4 * 120], 128);
  assert.deepEqual(archivePage(all, 0).pixels, saved.pixels);
  assert.equal(archivePage(all, 2).job.selected, 1);
  const pair = archivePage(all, 1, 0);
  assert.equal(pair.index, 1);
  assert.equal(archivePage(pair, 1).job.selected, 0);
  assert.equal(archivePage(all, 1, 2), undefined);
  assert.deepEqual(pair.pixels, saved.pixels);
  const img = await encodeGemImg(saved.pixels, printer);
  const round = await openArchive(
    new File([img], "ROUND.IMG"),
    printer,
    1,
    driver,
  );
  assert.deepEqual(round.pixels, saved.pixels);
  assert(!round.differentHeader);
  assert(
    (
      await openArchive(
        new File([img], "EDIT.img"),
        { ...printer, pixelHeight: 212 },
        1,
        driver,
      )
    ).differentHeader,
  );
  await assert.rejects(openArchive(file, printer, 1));
  await assert.rejects(
    openArchive(file, { ...printer, width: 680 }, 1, driver),
    /song printer/,
  );
  await assert.rejects(
    openArchive(
      new File([captured.slice(0, -1)], "CUT.bin"),
      printer,
      1,
      driver,
    ),
  );
  await assert.rejects(openArchive(file, printer, 1, driver.slice(0, -1)));
  assert.deepEqual(doc.toBytes(), bytes);
  doc.setPrintPageLayout({
    ...layout,
    pagePrinter: { ...grid, pitch: [500, 500] },
  });
  assert.deepEqual(doc.printPageLayout().pagePrinter, grid);
  assert.deepEqual(doc.savePrt(), driver);
});
