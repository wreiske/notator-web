// Drag the GEM divider, read its black rule on the monochrome display,
// then stamp an empty key below the new boundary and compare the save.
const { resolve, join } = require("node:path");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { editorSession } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const matrix = require("./matrix321.cjs");
const { inputEdit } = require("./matrix-input321.cjs");
const {
  resizeMatrix,
  matrixHeight,
} = require("../../lib/notator/matrix-mouse.ts");
const cases = {};
for (const hi of [false, true]) {
  for (const y of [
    88, 116, 138, 176, 192, 216, 220, 222, 224, 226, 228, 230, 232, 234, 236,
    238, 240, 242, 244, 254, 268, 280, 304, 318, 330, 342, 364, 382,
  ])
    cases[+hi + "_" + y] = { hi, y };
  for (let line = 0; line <= 16; line++) {
    const y = 116 + 16 * line;
    cases[+hi + "_step" + line] = { hi, y };
    if (line < 16) cases[+hi + "_lift" + line] = { hi, y, lift: true };
  }
}
function actions(p) {
  const lift = p.lift ? "300," + (p.y + 10) + " r @12 R @88 " : "";
  return Buffer.from(
    plan({
      actions:
        "28 @55 18 @130 37 @90 300,228 l @43 300," +
        p.y +
        " @42 L @88 c " +
        lift +
        "330," +
        (p.y === 356 ? 364 : 350) +
        " r @12 R @80 18 @90",
      capture: false,
    }),
  );
}
async function topRule(dir) {
  const screen = readdirSync(dir).find((s) => /^\d+\.png$/.test(s));
  const pixels = await sharp(join(dir, screen))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width } = pixels.info;
  assert.equal(width, 640);
  for (let y = 101; y < 372; y++)
    if (
      pixels.data
        .subarray(y * width + 336, y * width + 544)
        .every((v) => v < 128)
    )
      return y;
  assert(
    pixels.data
      .subarray(372 * width + 336, 372 * width + 544)
      .every((v) => v < 128),
  );
  return 370; // only the keyboard remains
}
async function actual(p, input) {
  const rows = resizeMatrix(matrixHeight.normal, p.y - 228);
  const trail = p.lift ? [[300, p.y + 10, 2]] : [];
  const y = p.y === 356 ? 364 : 350;
  if (y >= 372 - rows) trail.push([330, y, 2]);
  return [
    370 - rows,
    await inputEdit({ ...p, rows, right: true }, input ?? trail),
  ];
}
async function main() {
  const [folder, cmd, part = "0", parts = "1", ...list] = process.argv.slice(2);
  assert(folder && ["record", "compare", "progress", "export"].includes(cmd));
  const fixtures = {};
  const root = resolve(folder);
  process.env.ORACLE_NO_ENTRY_KEY = "1";
  process.env.ORACLE_MATRIX_INPUT = "1";
  let i = 0;
  for (const k of list.length ? list : Object.keys(cases)) {
    if (i++ % +parts !== +part) continue;
    const p = cases[k];
    try {
      const exists = existsSync(join(root, k, "result.SON"));
      if (cmd === "progress" && !exists) continue;
      const ref = editorSession(
        root,
        k,
        await matrix.source(p),
        actions(p),
        cmd === "record" && !exists,
        7,
      );
      const line = await topRule(join(root, k));
      const pointer = JSON.parse(readFileSync(join(root, k, "pointer.json")));
      const input = pointer
        .filter((r) => r[2] === "matrix")
        .map(([, , , buttons, , x, y]) => [x, y, buttons]);
      const [predicted, bytes] = await actual(p, input);
      const [, requested] = await actual(p);
      if (!requested.equals(ref)) console.error(k, "adjusted by GEM", input);
      fixtures[k] = [line, matrix.digest(ref), input];
      if (line !== predicted || !bytes.equals(ref)) {
        console.error(
          k,
          "diff",
          line,
          predicted,
          ref.toString("hex"),
          bytes.toString("hex"),
        );
        process.exitCode = 1;
      }
    } catch (e) {
      console.error(k, e.message.slice(0, 118));
      process.exitCode = 1;
    }
  }
  if (cmd === "export" && !process.exitCode)
    console.log(JSON.stringify(fixtures, null, 2));
  else console.log(Object.keys(fixtures).length, "divider tests");
}
if (require.main === module) void main();
module.exports = { cases, actions, topRule, actual };
