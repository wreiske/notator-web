// Generate a score and capture a file-backed parallel stream or SLM
// frame. The original drivers, songs and printouts stay on this machine.
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { execFileSync } = require("node:child_process");
const { song } = require("./staff321.cjs");
const { plan } = require("./gesture321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const {
  decodePrinterPage,
  encodeGemImg,
  decodeGemImg,
} = require("../../lib/son-parser/wasm-adapter.ts");
const { applyPrinterDraft, imageProfile } = require("../../lib/score/img.ts");
const { compareInk } = require("../../lib/score/print-compare.ts");
const { sheetDimensions } = require("../../lib/score/print-pdf.ts");
const root = path.resolve("st/NOTATOR.321/PRINTER");
function drivers(dense = false) {
  const files = {};
  for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
    if (!name.endsWith(".PRT")) continue;
    const file = path.resolve(root, name);
    const prt = fs.readFileSync(file);
    const type = prt[46];
    if (type === 4) continue;
    const id = path.basename(name, ".PRT");
    assert(!files[id]);
    files[id] = {
      file,
      width: prt.readUInt16BE(44),
      height: prt.readUInt16BE(48),
      type,
      ...(dense && {
        bars: 12,
        rhythm: [8],
        seq: [64, 65, 67, 69, 71, 72, 74, 76, 72, 71, 67, 64, 60, 59, 62, 65],
      }),
    };
  }
  return files;
}
async function fixture(p) {
  const doc = await song(p);
  try {
    const prt = fs.readFileSync(p.file);
    doc.loadPrt(prt);
    if (p.whole) {
      // Save through the 3.21 conversion first to include legacy
      // adaptations. Keep the mechanism and dot pitch, shorten the
      // printable area to exercise page feeds on a six-bar example.
      const { dpi, bandRows, width } = doc.printPageLayout().pagePrinter;
      const driver = Buffer.from(doc.savePrt());
      driver.writeUInt16BE(Math.ceil((2.9 * dpi) / bandRows) * bandRows, 48);
      doc.loadPrt(driver);
      const passes = p.type === 2 || width >= 2700 ? 9 : 5;
      // Two A3 adaptations pause between sheets for manual loading.
      const feed = driver[55] & 1 ? "@1600 c @1600 c 28 " : "";
      // Edit → Printer → Print Single Pattern.
      const actions =
        "28 @55 18 @85 480,8 @44 480,75 @30 l L @85 337,345 l L " +
        "@70 c @85 c " + feed + "@1600 c ".repeat(passes - (feed ? 2 : 0)).trimEnd();
      return {
        son: Buffer.from(doc.toBytes()),
        keys: Buffer.from(plan({ actions, capture: false })),
        clock: Buffer.alloc(180, 254),
        seconds: Math.ceil((passes * 1622 + 350) / 69),
      };
    }
    const short =
      p.type === 2
        ? p.width >= 2200
          ? 5200
          : 2900
        : p.type === 5 || p.width >= 2700
          ? 3100
          : 1850;
    const count = p.bars ? (p.type === 2 || p.width >= 2700 ? 9 : 5) : 1;
    const wait = p.bars ? count * 1622 : short;
    const actions =
      "28 @55 18 @80 25 @95 25 " +
      (p.bars ? "@1600 c ".repeat(count) : "@" + wait + " c ") +
      "28 @80 18 @88";
    return {
      son: Buffer.from(doc.toBytes()),
      keys: Buffer.from(plan({ actions, capture: false })),
      clock: Buffer.alloc(180, 254),
      seconds: Math.ceil((wait + 300) / 69),
    };
  } finally {
    doc.close();
  }
}
async function capture(pathname, p, record) {
  const { son, keys, clock, seconds } = await fixture(p);
  const dest = path.join(pathname, p.type === 3 ? "slm.bin" : "parallel.bin");
  if (record && !fs.existsSync(dest)) {
    const dir = fs.mkdtempSync(pathname + "-");
    const base = path.join(dir, "capture");
    fs.writeFileSync(base + ".SON", son, { flag: "wx" });
    fs.writeFileSync(base + ".json", keys, { flag: "wx" });
    fs.writeFileSync(base + ".bin", clock, { flag: "wx" });
    execFileSync("python3", [
      "-B",
      path.join(__dirname, "midi321.py"),
      base + ".SON",
      "--work",
      base,
      "--input",
      base + ".bin",
      "--editor",
      base + ".json",
      "--seconds",
      String(seconds),
      p.type === 3 ? "--slm" : "--parallel",
    ]);
    for (const ext of [".SON", ".bin", ".json"])
      fs.renameSync(base + ext, pathname + ext);
    fs.renameSync(base, pathname);
    fs.rmdirSync(dir);
  }
  assert(son.equals(fs.readFileSync(pathname + ".SON")), "source has changed");
  assert(
    keys.equals(fs.readFileSync(pathname + ".json")) &&
      clock.equals(fs.readFileSync(pathname + ".bin")),
    "capture script has changed",
  );
  return fs.readFileSync(dest);
}

function dots(bits) {
  let n = 0;
  for (let byte of bits) for (; byte; byte &= byte - 1) n++;
  return n;
}

async function compare(pathname, p, job) {
  const { render } = require("./staff-raster.cjs");
  const bytes = fs.readFileSync(pathname + ".SON");
  const doc = await openSonDocument(bytes);
  try {
    const settings = doc.printPageLayout();
    const grid = settings.pagePrinter;
    assert(grid?.canCompare && !settings.imgPrinter);
    const { width, height, dpi, pitch } = grid;
    const profile = imageProfile("device", "a4", 180, undefined, grid, !!grid.draft);
    const { w, h } = sheetDimensions(profile);
    assert(
      Math.abs(w - (width * 72) / (pitch?.[0] ?? dpi)) < 0.001 &&
        Math.abs(h - (height * 72) / (pitch?.[1] ?? dpi)) < 0.001,
    );
    const atari = await decodePrinterPage(doc.savePrt(), job);
    const player = applyPrinterDraft(
      await render({ ...p, ...profile.page }),
      profile,
    );
    const encoded = await encodeGemImg(player, profile.printer);
    const decoded = await decodeGemImg(encoded);
    assert.equal(decoded.pixelWidth, profile.printer.pixelWord);
    assert.equal(decoded.pixelHeight, profile.printer.pixelHeight);
    assert(Buffer.from(player).equals(decoded.pixels));
    assert(bytes.equals(doc.toBytes()));
    const { onlyArchive, onlyPrint } = compareInk(grid, player, atari, 4);
    const exact = compareInk(grid, player, atari, 0);
    const from = dots(atari),
      to = dots(player),
      common = to - exact.onlyPrint;
    assert(common > 0 && common === from - exact.onlyArchive);
    return {
      bytes: job.length,
      atari: from,
      player: to,
      common,
      onlyArchive,
      onlyPrint,
      identified: +!!pitch,
    };
  } finally {
    doc.close();
  }
}
async function main() {
  const [d, mode, set = "simple", i = "0", n = "1", ...names] =
    process.argv.slice(2);
  assert(["simple", "dense"].includes(set));
  assert(d && ["record", "progress", "compare"].includes(mode));
  const dir = path.resolve(d);
  if (mode === "record") fs.mkdirSync(dir, { recursive: true });
  let j = 0,
    count = 0,
    failed = 0;
  const totals = {};
  const files = drivers(set === "dense");
  for (const name of names.length ? names : Object.keys(files)) {
    if (j++ % Number(n) !== Number(i)) continue;
    let here = path.join(dir, name);
    if (
      mode === "progress" &&
      !fs.existsSync(
        path.join(here, files[name].type === 3 ? "slm.bin" : "parallel.bin"),
      )
    )
      continue;
    try {
      let p = files[name],
        b = await capture(here, p, mode === "record");
      if (mode === "record") console.log(name, p.type, b.length);
      else {
        const result = await compare(here, p, b);
        for (const [k, v] of Object.entries(result))
          totals[k] = (totals[k] ?? 0) + v;
        if (result.onlyPrint || result.onlyArchive) {
          console.warn(
            name,
            "outside four dots",
            result.onlyArchive,
            result.onlyPrint,
          );
          failed++;
        }
      }
      count++;
    } catch (e) {
      console.warn(name, e.message.slice(0, 140));
      failed++;
    }
  }
  console.log({ count, failed, ...totals });
  if (failed) process.exitCode = 1;
}
module.exports = { capture, drivers, fixture, compare, dots };
if (require.main === module) void main();
