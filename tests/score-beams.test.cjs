const test = require("node:test");
const assert = require("node:assert/strict");
const { probes } = require("../tools/oracle/beams321.cjs");
const { song, surface } = require("../tools/oracle/staff321.cjs");
const { sheets } = require("../tools/oracle/format321.cjs");
const { beamDirection, beamLine } = require("../lib/score/beams.ts");
const { ledgerColumns, augmentationDot } = require("../lib/score/stems.ts");
const { applyPrinterDraft } = require("../lib/score/img.ts");

const normal = { factor: 3, minimum: 1, maximum: 5 };
function run(...positions) {
  return positions.map((staffPos, i) => ({ x: 24 * i, notes: [{ staffPos }] }));
}

async function staff(key) {
  const p = probes[key],
    d = await song(p);
  try {
    const sys = sheets(d, {}, surface(p)).pages[0].systems[0];
    const { items, beams } = sys.scores[0].measures[0].staves.treble;
    return {
      items,
      beams,
      at: items.map((item) => Math.round((item.x - items[0].x) * sys.scale)),
    };
  } finally {
    d.close();
  }
}

test("the P6 draft pass ends at column 1279 after a sloping beam on either page", async () => {
  const { render } = require("../tools/oracle/staff-raster.cjs");
  const printer = { dpi: 180, width: 1440, height: 528 };
  for (const [page, y] of [[1, 340], [2, 124]]) {
    const pixels = await render({
      ...printer, bandRows: 24, page, bars: 6, fixed: 2, rhythm: [8],
      seq: [64, 65, 67, 69, 71, 72, 74, 76, 72, 71, 67, 64, 60, 59, 62, 65],
    });
    const offset = y * printer.width / 8;
    assert(pixels[offset + 160], "normal output retains the note");
    applyPrinterDraft(pixels, { printer, draft: { passes: 1, trim: true, bandRows: 24 } });
    assert(pixels[offset + 159] & 1, "last dot in the original captured row");
    assert(!pixels.subarray(offset + 160, offset + 180).some(Boolean));
  }
});

test("SL 3.21 chooses beam side from extreme pitches and applies a slope cutoff", () => {
  assert.equal(beamDirection(run(0, 0, 0, 8)), -1);
  assert.equal(beamDirection(run(0, 7, 7, 7)), 1);
  const notes = run(1, 2, 2, 3);
  assert.deepEqual(beamLine(notes, 1, 2, normal), {
    top: -12,
    end: -12,
    weight: 6,
    spacing: 8,
  });
  assert.deepEqual(beamLine(run(1, 2, 3, 4), 1, 2, normal), {
    top: -14,
    end: -27,
    weight: 6,
    spacing: 10,
  });
  assert.deepEqual(beamLine(run(5, 6, 7, 8), -1, 2, normal), {
    top: 57,
    end: 44,
    weight: 6,
    spacing: -10,
  });
  const jump = beamLine(run(1, 8), 1, 1, normal);
  assert.equal(jump.end - jump.top, -7);
  const disabled = beamLine(run(1, 8), 1, 1, { ...normal, maximum: 0 });
  assert.equal(disabled.top, disabled.end);
});

test("Single note attributes apply to the next link and the last explicit direction wins", async () => {
  for (const [name, expected] of [
    ["forced180_2p", [3, 2, 2, 4, 4]],
    ["beamfe0", [6, 2]],
    ["beamfe1", [2, 2, 2]],
    ["forced180_1q", [4, -4, 4, -4]],
    ["forced180_1p", [4, -4, 4, -4]],
    ["forced180_1t", [-4, -4, 4, -4]],
    ["forced180_3p", []],
  ]) {
    const { beams } = await staff(name);
    assert.deepEqual(
      beams.map((b) => b.stemDir * b.itemIndices.length),
      expected,
      name,
    );
  }
  const { items } = await staff("beamft2");
  assert.equal(
    items.map((c) => (c.hideStem ? "_" : c.stemDir < 0 ? "d" : "u")).join(""),
    "_uu_u__uuuuuuuuu",
  );
});
test("Mixed lengths preserve the attack columns and augmentation dot pitch", async () => {
  assert.deepEqual(
    (await staff("hooks180_0_0p")).at,
    [0, 71, 103, 135, 206, 248, 280, 312, 344, 376],
  );
  assert.deepEqual(
    (await staff("hooks180_0_1p")).at,
    [0, 32, 74, 106, 157, 189, 231, 273, 324, 356, 388, 439, 471],
  );
  assert.deepEqual(
    [2, 4, 6, 12, 20].map((step) => augmentationDot(step).pitch),
    [1, 3, 4, 8, 12],
  );
});
test("Seconds reserve the extra column only when needed and extend ledger lines", async () => {
  const { items, at } = await staff("seconds0_16q");
  assert.deepEqual(at.slice(0, 5), [0, 32, 80, 112, 144]);
  assert.deepEqual((await staff("seconds0_4q")).at, [0, 65, 130, 195]);
  assert.deepEqual(
    items[1].notes.map((n) => n.chordOffset),
    [0, 1],
  );
  const down = (await staff("ledger0tdown")).items[2],
    up = (await staff("ledger0tup")).items[2];
  assert.deepEqual(
    down.notes.map((n) => n.chordOffset),
    [1, 0, 1],
  );
  assert.deepEqual(ledgerColumns(down, 10), [0, 1]);
  assert.deepEqual(ledgerColumns(down, 12), [1, 1]);
  assert.deepEqual(ledgerColumns(up, 12), [0, 0]);
});
