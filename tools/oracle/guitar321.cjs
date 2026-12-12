// Click guitar grids with a real IKBD mouse in 3.21. Check the *entire*
// saved event stream, including geometry, extension headers and releases.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { source, body, editorSession } = require("./mark321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { setFret } = require("../../lib/score/guitar.ts");
const { identifySymbol } = require("../../lib/score/symbols.ts");

const cases = {
  first: [[0, 1]],
  last: [[5, 5]],
  open: [[0, 0]],
  mute: [
    [0, 0],
    [0, 0],
  ],
  clear: [
    [0, 0],
    [0, 0],
    [0, 0],
  ],
  cancel: [
    [0, 1],
    [0, 1],
  ],
  move: [
    [0, 1],
    [0, 3],
  ],
  above: [
    [0, 2],
    [0, 0],
  ],
  replace: [
    [0, 0],
    [0, 2],
  ],
  strings: Array.from({ length: 6 }, (_, i) => [i, 5]),
  chord: [
    [0, 0],
    [0, 0],
    [1, 4],
    [2, 3],
    [3, 0],
    [4, 1],
    [5, 0],
  ],
  label: [
    [4, 4],
    [2, 2],
  ],
};
function actions(list) {
  let x = 320,
    y = 200,
    t = -960;
  const keys = [];
  function add(cmd, dt = 22) {
    keys.push([t, cmd]);
    t += dt;
  }
  function move(a, b) {
    if (x === a && y === b) return;
    let count = 1 + Math.floor(Math.max(Math.abs(a - x), Math.abs(b - y)) / 96);
    while (count) {
      const dx = Math.round((a - x) / 2 / count),
        dy = Math.round((b - y) / 2 / count);
      add("relmouse " + dx + " " + dy, --count ? 11 : 22);
      x += 2 * dx;
      y += 2 * dy;
    }
  }
  add("keypress 18", 168); // E
  for (const [i, fret] of list) {
    move(132 + 6 * i, fret ? 232 + 6 * fret : 230);
    add("leftdown", 4);
    add("leftup", 62);
  }
  t += 69;
  move(80, 274);
  add("capture");
  return Buffer.from(JSON.stringify(keys));
}
async function verify(folder, command, name) {
  const list = cases[name];
  const d = await openSonDocument(await source({}));
  try {
    const labeled = name === "label";
    assert.ok(
      d.placeScoreSymbol(1, 0, {
        subtype: 58,
        tick: 0,
        value: labeled ? 19 : 0,
        yOffset: -9,
        text: labeled ? "7|add9" : null,
      }) >= 0,
    );
    const initial = Buffer.from(d.toBytes());
    const reference = editorSession(
      resolve(folder),
      name,
      initial,
      actions(list),
      command === "record",
    );
    for (const [i, fret] of list) {
      const s = d
        .songData()
        .patterns.find((p) => p.index === 1)
        .tracks[0].symbols.find((s) => s.subtype === 58);
      const change = {
        ...identifySymbol(s),
        fingering: setFret(s.fingering, i, fret),
      };
      assert.ok(d.editScoreSymbol(1, 0, change) >= 0);
    }
    assert.deepEqual(body(Buffer.from(d.toBytes())), reference);
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, command, ...names] = process.argv.slice(2);
  assert(folder && ["compare", "record"].includes(command));
  let n = 0,
    fail = 0;
  for (const name of names.length ? names : Object.keys(cases)) {
    try {
      await verify(folder, command, name);
      n++;
    } catch (e) {
      console.error(name, e.message.slice(0, 320));
      fail++;
    }
  }
  console.log(n, "guitar captures,", fail, "failures");
  if (fail) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, actions, verify };
