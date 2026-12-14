// Plain A goes through the event-list ASCII table before the physical
// Matrix keys. A note comparison alone cannot see the Arrange switch.
const { resolve, join } = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const matrix = require("./matrix321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const cases = {};
const strokes = {
  once: "30",
  twice: "30 @80 30",
  shift: "d42 30 u42",
  alternating: "d42 30 u42 @80 30",
  caps: "58 @52 30 @52 58",
  caps2: "58 @52 30 @52 30 @52 58",
};
for (const hi of [false, true])
  for (const enable of [false, true])
    for (const view of ["matrix", "list", "main"]) {
      for (const key of Object.keys(strokes)) {
        cases[[view, +hi, +enable, key].join("_")] = { hi, enable, view, key };
      }
    }
async function source(p) {
  const doc = await openSonDocument(await matrix.source(p));
  try {
    doc.setArrangeMode(p.enable);
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}
function actions(p) {
  const { view, key } = p;
  const script = ["28 @55"];
  if (view !== "main") script.push("18 @130");
  if (view === "matrix") script.push("37 @90");
  script.push(strokes[key], "@95 c");
  if (view === "matrix") script.push("330,280 r @12 R @80");
  if (view !== "main") script.push("18 @90");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
function keys(p) {
  return strokes[p.key]
    .match(/(d42 )?30\b/g)
    .map((k) => ({
      code: "KeyA",
      shiftKey: k.startsWith("d"),
      caps: p.key.startsWith("caps"),
    }));
}
async function track(p) {
  if (p.view !== "matrix") return body(await source(p));
  const navigation = keys(p).map(({ code, shiftKey }) => [code, shiftKey]);
  return matrix.actual({ ...matrix.cases.draw280, hi: p.hi, navigation });
}
async function main() {
  const [folder, mode, i = "0", n = "1", ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare", "progress", "export"].includes(mode));
  const root = resolve(folder);
  process.env.ORACLE_NO_ENTRY_KEY = "1";
  const fixtures = {};
  let j = 0;
  for (const name of names.length ? names : Object.keys(cases)) {
    if (j++ % +n !== +i) continue;
    const p = cases[name],
      path = join(root, name, "result.SON");
    try {
      if (mode === "progress" && !fs.existsSync(path)) continue;
      const ref = editorSession(
        root,
        name,
        await source(p),
        actions(p),
        mode === "record" && !fs.existsSync(path),
        8,
      );
      const modeByte = fs.readFileSync(path)[0x324];
      assert.equal(
        modeByte,
        keys(p).reduce(
          (state, key) => state ^ Number(!key.shiftKey),
          Number(p.enable),
        ),
      );
      assert.deepEqual(await track(p), ref);
      fixtures[name] = [modeByte, matrix.digest(ref)];
    } catch (e) {
      console.error(name, "error", e.message.slice(0, 120));
      process.exitCode = 1;
    }
  }
  if (mode === "export" && !process.exitCode)
    console.log(JSON.stringify(fixtures, null, 2));
  else console.log(Object.keys(fixtures).length, "Arrange key tests");
}
if (require.main === module) void main();
module.exports = { cases, source, actions, keys, track };
