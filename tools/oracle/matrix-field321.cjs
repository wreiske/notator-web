// Click the numeric controls, then stamp a note at a constant pixel.
// Only the signed button inputs are logged, never the resulting fields.
const { resolve, join } = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { editorSession } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const matrix = require("./matrix321.cjs");
const cases = {};
for (const hi of [false, true])
  for (const cmd of [
    "L",
    "R",
    "l",
    "r",
    "Ll",
    "Rr",
    "rR",
    "lL",
    "LR",
    "RL",
    "lr",
    "rl",
    "LL",
    "RR",
    "ll",
    "rr",
    "llrrLLRR",
    "RRLLrrll",
  ]) {
    for (const hold of [4, 9, 12, 29, 55]) {
      // Keep IDs distinct on case-insensitive filesystems.
      const name = [+hi, cmd.replace(/[lr]/g, (b) => "z" + b), hold].join("_");
      cases[name] = { hi, cmd, hold };
    }
  }
function actions(p) {
  const script = ["28 @55 18 @130 37 @90"];
  for (const c of p.cmd) {
    const b = c.toLowerCase();
    script.push(
      "28," + (b === c ? 334 : 364),
      b,
      "@" + p.hold,
      b.toUpperCase(),
      "@58",
    );
  }
  script.push("@42 c 330,280 r @12 R @80 18 @90");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
async function actual(p, fields) {
  const navigation = fields.map((f) => [
    f.toLowerCase() === f ? "KeyZ" : "Lowest",
    f.toLowerCase() === "l",
  ]);
  return matrix.actual({ ...matrix.cases.draw280, hi: p.hi, navigation });
}
async function main() {
  const [folder, mode, i = "0", n = "1", ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare", "export", "progress"].includes(mode));
  const root = resolve(folder);
  const fixtures = {};
  process.env.ORACLE_NO_ENTRY_KEY = "1";
  process.env.ORACLE_MATRIX_INPUT = "fields";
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
        await matrix.source(p),
        actions(p),
        mode === "record" && !fs.existsSync(path),
        13,
      );
      const input = JSON.parse(
        fs.readFileSync(join(root, name, "pointer.json")),
      );
      const fields = input
        .filter((a) => ["lowest", "zoom"].includes(a[2]))
        .map(([, , f, d]) => {
          const button = d > 0 ? "l" : "r";
          return f === "lowest" ? button.toUpperCase() : button;
        });
      fixtures[name] = [fields.join(""), matrix.digest(ref)];
      const bytes = await actual(p, fields);
      if (mode === "record") console.log(name, fields.length, "presses");
      if (!bytes.equals(ref)) {
        console.error(
          name,
          "diff",
          fields.join(""),
          ref.toString("hex"),
          bytes.toString("hex"),
        );
        process.exitCode = 1;
      }
    } catch (e) {
      console.error(name, "error", e.message.slice(0, 100));
      process.exitCode = 1;
    }
  }
  if (mode === "export" && !process.exitCode)
    console.log(JSON.stringify(fixtures, null, 2));
  else console.log(Object.keys(fixtures).length, "button tests");
}
if (require.main === module) void main();
module.exports = { cases, actual };
