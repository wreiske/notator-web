const test = require("node:test");
const assert = require("node:assert/strict");
const { distance, summarize } = require("../tools/oracle/sheet-diff.cjs");
const { unbeamedStem, ledgerWidth } = require("../lib/score/stems.ts");

test("Printed stems follow the 3.21 note and flag sizes at all five staff spacings", () => {
  // Inclusive vertical runs in the original image of the first F,
  // from the center of the head to the tip, quarter through 64th.
  for (const [step, ledger, dots] of [
    [2, 5, [8, 8, 9, 11, 13]],
    [4, 9, [15, 15, 17, 21, 25]],
    [6, 13, [22, 22, 27, 33, 39]],
    [12, 25, [43, 43, 55, 67, 79]],
    [20, 38, [71, 71, 85, 105, 125]],
  ]) {
    assert.equal(ledgerWidth(step), ledger);
    for (const [flags, n] of dots.entries()) {
      const up = unbeamedStem(1, 1, flags, step),
        down = unbeamedStem(6, -1, flags, step);
      assert.equal(Math.round(up.height * step) + 1, n);
      assert.equal(
        Math.round(down.height * step) + 1,
        n - (step === 20 && flags > 1 ? 1 : 0),
      );
      if (flags) {
        const start = up.height - up.flagOffset - (flags - 1);
        const eighth = unbeamedStem(1, 1, 1, step);
        assert.ok(Math.abs(start - (eighth.height - eighth.flagOffset)) < 1e-6);
      }
    }
  }
});

test("Outer stems reach the middle line before adding an extra flag", () => {
  for (const [pos, dir, quarter] of [
    [-14, 1, 109],
    [-5, 1, 55],
    [-3, 1, 43],
    [11, -1, 43],
    [13, -1, 55],
    [17, -1, 79],
  ]) {
    for (let flags = 0; flags < 4; flags++) {
      const stem = unbeamedStem(pos, dir, flags, 12);
      assert.equal(stem.height * 12 + 1, quarter + 12 * Math.max(0, flags - 1));
    }
  }
});

test("Sheet comparison counts stray ink in either direction without wrapping at page edges", () => {
  const ref = Uint8Array.of(128, 0, 0, 1, 0, 0),
    out = Uint8Array.of(128, 0, 0, 0, 128, 0);
  const wanted = distance(ref, out, 16),
    drawn = distance(out, ref, 16);
  assert.equal(wanted[9], 1);
  assert.equal(drawn[2], 1);
  assert.deepEqual(summarize([{ wanted, drawn }]), {
    pages: 1,
    original: 2,
    rendered: 2,
    common: 1,
    distance2: 2,
    distance5: 1,
    distance9: 1,
  });
});
