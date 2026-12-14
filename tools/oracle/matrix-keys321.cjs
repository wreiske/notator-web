// Press physical ST keys in the Matrix, then ask the program to stamp
// an empty cell. Its pitch and file position identify the resulting view.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const matrix = require("./matrix321.cjs");
const { plan } = require("./gesture321.cjs");
const { editorSession } = require("./mark321.cjs");
const codes = {
  30: "KeyA",
  96: "IntlBackslash",
  99: "NumpadParenLeft",
  100: "NumpadParenRight",
};
const combos = {
  up: [-30, -30],
  up3: [-30, -30, -30],
  down: [-30, 30],
  minus: [-30, 30, 30],
  all: [-30, -30, 30, 30, 30],
  p1: [100, 100],
  p2: [99, 99],
  back: [100, 99],
  shiftBack: [100, -99],
  shiftForward: [99, -100],
  shift2: [-100, -100],
  shift3: [-99, -99, -99],
  plus: [-100, 100],
  minusBar: [-99, 99],
  reset: [-99, 100],
  plusBack: [-100, 99],
  rank: [-99, -100],
};
for (const key of [96, -96])
  for (let n = 1; n <= 6; n++)
    for (const act of [-99, -100, 0]) {
      combos["z" + key + "x" + n + "k" + act] = [
        ...Array(n).fill(key),
        ...(act ? [act] : []),
      ];
    }
const cases = {};
for (const hi of [false, true]) {
  for (const key of [30, 96, 99, 100])
    for (const shift of [false, true]) {
      cases["key" + +hi + "k" + key + "s" + +shift] = {
        ...matrix.cases.draw280,
        hi,
        keys: [shift ? -key : key],
      };
    }
  for (const [name, keys] of Object.entries(combos)) {
    cases["combo" + +hi + name] = {
      ...matrix.cases.draw280,
      hi,
      keys,
      combo: true,
    };
  }
}
function moves(p) {
  const script = ["28 @55 18 @130 37 @90"];
  for (const key of p.keys) {
    if (key < 0) script.push("d42");
    script.push(String(Math.abs(key)));
    if (key < 0) script.push("u42");
    if (p.combo) script.push("@48");
  }
  script.push(p.combo ? "@60" : "@70", "c 330,280 r @12 R @60 c 18 @90");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
async function actual(p) {
  return matrix.actual({
    ...p,
    navigation: p.keys.map((key) => [codes[Math.abs(key)], key < 0]),
  });
}
async function main() {
  const [folder, cmd, ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare", "export"].includes(cmd));
  const hashes = {};
  let errors = 0;
  for (const key of names.length ? names : Object.keys(cases)) {
    const p = cases[key];
    try {
      const ref = editorSession(
        resolve(folder),
        key,
        await matrix.source(p),
        moves(p),
        cmd === "record",
        7,
      );
      hashes[key] = matrix.digest(ref);
      if (cmd === "compare") assert.deepEqual(await actual(p), ref);
    } catch (e) {
      errors++;
      console.error(key, e.message.slice(0, 110));
    }
  }
  if (!errors && cmd === "export") console.log(JSON.stringify(hashes, null, 2));
  else
    console.error(
      Object.keys(hashes).length,
      "keyboard saves,",
      errors,
      "failures",
    );
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, actual, moves };
