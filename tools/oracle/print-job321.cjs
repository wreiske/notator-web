// Print Single Pattern over the file-backed parallel adapter. The
// original .PRT files and every generated job stay outside the tree.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { capture, drivers, dots } = require("./printers321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const {
  decodePrinterJob,
  decodePrinterPage,
  encodeGemImg,
  decodeGemImg,
} = require("../../lib/son-parser/wasm-adapter.ts");
const { imageProfile, applyPrinterDraft } = require("../../lib/score/img.ts");
const { compareInk } = require("../../lib/score/print-compare.ts");
const { sheets } = require("./format321.cjs");

async function compare(here, p, data) {
  const { render } = require("./staff-raster.cjs");
  const son = fs.readFileSync(here + ".SON");
  const doc = await openSonDocument(son);
  try {
    const grid = doc.printPageLayout().pagePrinter;
    const driver = doc.savePrt();
    assert.equal(!!grid.manualFeed, !!(driver[55] & 1));
    const profile = imageProfile(
      "device",
      "a4",
      180,
      undefined,
      grid,
      !!grid.draft,
    );
    const pages = await decodePrinterJob(driver, data);
    assert(pages.length > 1);
    await assert.rejects(decodePrinterPage(driver, data));
    assert.equal(
      pages.length,
      sheets(doc, { full: false }, profile.page).pages.length,
      "page count",
    );
    const stats = {
      jobs: 1,
      manual: Number(!!grid.manualFeed),
      pages: pages.length,
      bytes: data.length,
      reference: 0,
      player: 0,
      common: 0,
      missed: 0,
      extra: 0,
    };
    for (const [i, bits] of pages.entries()) {
      const player = applyPrinterDraft(
        await render({ ...p, ...profile.page, page: i + 1 }),
        profile,
      );
      const img = await decodeGemImg(
        await encodeGemImg(player, profile.printer),
      );
      assert(Buffer.from(player).equals(img.pixels));
      const diff = compareInk(grid, player, bits, 4);
      const exact = compareInk(grid, player, bits, 0);
      const reference = dots(bits);
      const current = dots(player);
      assert.equal(reference - exact.onlyArchive, current - exact.onlyPrint);
      stats.reference += reference;
      stats.player += current;
      stats.common += reference - exact.onlyArchive;
      stats.missed += diff.onlyArchive;
      stats.extra += diff.onlyPrint;
      if (diff.onlyArchive || diff.onlyPrint)
        console.warn(
          path.basename(here),
          i + 1,
          reference,
          current,
          diff.onlyArchive,
          diff.onlyPrint,
        );
    }
    assert(son.equals(doc.toBytes()));
    return stats;
  } finally {
    doc.close();
  }
}

async function main() {
  const [dir, mode, shard = 0, count = 1, ...names] = process.argv.slice(2);
  assert(dir && ["record", "progress", "compare"].includes(mode));
  const root = path.resolve(dir);
  const files = drivers(true);
  const totals = {};
  if (mode === "record") fs.mkdirSync(root, { recursive: true });
  let index = 0,
    failed = 0;
  for (const name of names.length ? names : Object.keys(files)) {
    const p = { ...files[name], bars: 6, fixed: 2, whole: true };
    if (p.type === 3 || index++ % Number(count) !== Number(shard)) continue;
    const here = path.join(root, name);
    if (mode === "progress" && !fs.existsSync(path.join(here, "parallel.bin")))
      continue;
    try {
      const job = await capture(here, p, mode === "record");
      if (mode === "record") console.log(name, p.type, job.length);
      else {
        const result = await compare(here, p, job);
        for (const [k, v] of Object.entries(result))
          totals[k] = (totals[k] || 0) + v;
      }
    } catch (e) {
      failed++;
      console.error(name, e.message.slice(0, 120));
    }
  }
  if (mode !== "record") console.log({ failed, ...totals });
  if (failed || totals.missed || totals.extra) process.exitCode = 1;
}
if (require.main === module) void main();
