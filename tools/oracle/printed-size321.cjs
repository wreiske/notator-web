// Reuse real file-backed printer captures. Inspect embedded streams and
// PDF matrices independently of the player's preview geometry.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { inflateSync } = require("node:zlib");
const { openSonDocument } = require("./midi-corpus.cjs");
const {
  decodePrinterPage,
  decodePrinterJob,
} = require("../../lib/son-parser/wasm-adapter.ts");
const { imageProfile } = require("../../lib/score/img.ts");
const { scorePdf } = require("../../lib/score/print-pdf.ts");

async function audit(dir, file, totals) {
  const root = join(dir, file.slice(0, -4));
  const doc = await openSonDocument(fs.readFileSync(root + ".SON"));
  try {
    const grid = doc.printPageLayout().pagePrinter;
    const driver = doc.savePrt();
    const profile = imageProfile(
      "device",
      "a4",
      180,
      undefined,
      grid,
      !!grid.draft,
    );
    const laser = fs.existsSync(join(root, "slm.bin"));
    const stream = fs.readFileSync(
      join(root, laser ? "slm.bin" : "parallel.bin"),
    );
    const pages = laser
      ? [await decodePrinterPage(driver, stream)]
      : await decodePrinterJob(driver, stream);
    assert(pages.length > 0);
    const [x, y] = grid.pitch ?? [grid.dpi, grid.dpi];
    const width = (grid.width * 25.4) / x,
      height = (grid.height * 25.4) / y;
    const landscape = width > height;
    for (const [across, down] of [
      [100, 100],
      [98, 102],
    ]) {
      const settings = {
        stock: "a2",
        landscape,
        across,
        down,
        margin: 2,
        right: 0.5,
        lower: -1,
      };
      if (file === "A2_180_P.SON" && across === 98) {
        const attempt = () =>
          scorePdf(profile, pages.length, async (i) => pages[i], undefined, {
            ...settings,
            right: 1,
          });
        await attempt().catch((err) => {
          assert.match(
            err.message,
            /^Page 1\. The right edge needs 0\.3 mm more space/,
          );
          totals.clippingWarnings++;
        });
      }
      const pdf = await scorePdf(
        profile,
        pages.length,
        async (i) => pages[i],
        undefined,
        settings,
      );
      const bytes = Buffer.from(await pdf.arrayBuffer());
      const source = bytes.toString("latin1");
      const [, w, h] = source
        .match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)
        .map(Number);
      const mm = (pt) => (pt * 25.4) / 72;
      const close = (a, b) => {
        assert(Math.abs(a - b) < 0.001, file + " " + a + " vs " + b);
        totals.maxMm = Math.max(totals.maxMm, Math.abs(a - b));
      };
      close(mm(w), landscape ? 594 : 420);
      close(mm(h), landscape ? 420 : 594);
      const boxes = source.matchAll(
        /q ([-.\d]+) 0 0 ([-.\d]+) ([-.\d]+) ([-.\d]+) cm \/Score Do Q/g,
      );
      let count = 0;
      for (const box of boxes) {
        const [, dw, dh, left, bottom] = box.map(Number);
        close((mm(dw) * across) / 100, width);
        close((mm(dh) * down) / 100, height);
        close((mm(left + dw / 2 - w / 2) * across) / 100, 0.5);
        close((mm(h / 2 - bottom - dh / 2) * down) / 100, -1);
        count++;
      }
      assert.equal(count, pages.length);
      let i = 0;
      for (const m of source.matchAll(
        /\/Subtype \/Image [^\n]*?\/Length (\d+) >>\nstream\n/g,
      )) {
        const start = m.index + m[0].length;
        const data = bytes.subarray(start, start + Number(m[1]));
        const decoded = m[0].includes("/FlateDecode")
          ? inflateSync(data)
          : data;
        assert(decoded.equals(pages[i++]), file);
        totals.checkedBytes += decoded.length;
      }
      assert.equal(i, pages.length);
      totals.placements += i;
    }
    totals.pages += pages.length;
    totals.files++;
    totals.laser += Number(laser);
  } finally {
    doc.close();
  }
}
async function main() {
  const totals = {
    files: 0,
    pages: 0,
    laser: 0,
    placements: 0,
    checkedBytes: 0,
    clippingWarnings: 0,
    maxMm: 0,
  };
  for (const path of process.argv.slice(2))
    for (const file of fs
      .readdirSync(path)
      .filter((f) => f.endsWith(".SON"))
      .sort())
      await audit(path, file, totals);
  assert(totals.files);
  console.log(totals);
}
if (require.main === module) void main();
