// Keypress comparisons for H / Shift-H / Alternate-H. The first event
// is a note and the inserted symbol is selected by pressing cursor down.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { source, body, editorSession } = require("./mark321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { nextSpelling } = require("../../lib/score/pitch.ts");
const { identifySymbol } = require("../../lib/score/symbols.ts");
const cases = {};
for (const subtype of [0, 58, 59]) {
  for (const seq of [
    "d",
    "u",
    "dd",
    "uu",
    "du",
    "ud",
    "da",
    "uua",
    "ddd",
    "uuu",
  ]) {
    cases[subtype + "-" + seq] = { subtype, seq };
  }
}
function actions({ subtype, seq }) {
  let t = -960;
  const keys = [];
  function add(s, dt = 22) {
    keys.push([t, s]);
    t += dt;
  }
  add("keypress 18", 168);
  if (subtype) add("keypress 80", 68);
  for (const key of seq) {
    const mod = key === "a" ? 56 : key === "u" ? 42 : null;
    if (mod) add("keydown " + mod);
    add("keypress 35");
    if (mod) add("keyup " + mod);
    t += 46;
  }
  add("keypress 80", 80);
  add("capture");
  return Buffer.from(JSON.stringify(keys));
}
async function verify(folder, command, name) {
  const variant = cases[name];
  const { subtype, seq } = variant;
  const d = await openSonDocument(await source({}));
  try {
    if (subtype)
      assert.ok(
        d.placeScoreSymbol(1, 0, {
          subtype,
          tick: 0,
          value: 1,
          yOffset: -9,
          text: " |maj7",
          ...(subtype === 58 ? { fingering: [2, 5, 4, 1, 3, 1] } : {}),
        }) >= 0,
      );
    const initial = Buffer.from(d.toBytes());
    const reference = editorSession(
      resolve(folder),
      name,
      initial,
      actions(variant),
      command === "record",
    );
    for (const key of seq) {
      const delta = key === "a" ? 0 : key === "u" ? 1 : -1;
      if (!subtype) {
        const note = d.trackScoreMetadata(1, 0).notes[0];
        const before = (note.attrs.enharmonicShift ?? 0) + 3;
        assert.ok(
          d.markNotes(1, 0, [note], {
            kind: "spelling",
            value: nextSpelling(before, delta),
          }),
        );
      } else {
        const s = d.songData().patterns.find((p) => p.index === 1).tracks[0]
          .symbols[0];
        const change = {
          ...identifySymbol(s),
          spelling: nextSpelling(s.parameters[5] & 7, delta),
        };
        assert.ok(d.editScoreSymbol(1, 0, change) >= 0);
      }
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
  console.log(n, "spelling captures,", fail, "failures");
  if (fail) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, actions, verify };
