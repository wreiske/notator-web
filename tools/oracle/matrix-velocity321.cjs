// The 3.21 VELOC switch reuses the numeric velocity field while sampling
// the Matrix. Probe separate clicks, held buttons and moving between gates.
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const matrix = require("./matrix321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { resolve, join } = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const cases = {};
for (const hi of [false, true]) {
  const a = "300,238",
    b = hi ? "276,330" : "276,280",
    c = "330,278";
  const add = (name, script) => (cases[+hi + "_" + name] = { hi, script });
  for (const button of ["l", "r"]) {
    const up = button.toUpperCase();
    const other = button === "l" ? "r" : "l";
    for (const count of [1, 2, 3, 4])
      add(
        button + "click" + count,
        a + (" " + button + " @12 " + up + " @76").repeat(count),
      );
    for (const n of [8, 12, 15, 18, 20, 23, 27, 32, 40, 60, 75, 90, 124, 170])
      add(button + "hold" + n, a + " " + button + " @" + (n - 4) + " " + up);
    for (let mask = 1; mask < 8; mask++) {
      const mod = [42, 29, 56].filter((_, i) => mask & (1 << i));
      add(
        button + "mask" + mask,
        [
          a,
          ...mod.map((k) => "d" + k),
          button,
          "@40",
          up,
          ...mod.reverse().map((k) => "u" + k),
        ].join(" "),
      );
    }

    const release = other.toUpperCase();
    const start = `${a} ${button}`,
      second = `${b} ${button}`;
    for (const n of [14, 22, 32, 46, 60, 90]) {
      add(button + "to" + n, `${start} @${n - 4} ${b} @${n} ${up}`);
      add(button + "start" + n, `${second} @${n - 4} ${up}`);
      add(
        button + "both" + n,
        `${start} @32 ${other} @${n - 4} ${release} ${up}`,
      );
    }
    add(button + "pass", `${start} @28 ${c} @40 ${b} @28 ${up}`);
    add(button + "back", `${start} @30 ${b} @32 ${a} @30 ${up}`);
    add(button + "dwell", `${start} @126 ${b} @144 ${a} @132 ${up}`);
    add(button + "pre", `${a} l @12 L @70 ${second} @12 ${up}`);
    add(button + "pre2", `${a} l @12 L @70 ${second} @28 ${up}`);
    add(
      button + "last",
      `${b} l @12 L @60 ${second} @12 ${up} @66 ${second} @12 ${up}`,
    );
    add(
      button + "edge",
      `${a} l @12 L @80 ${button} @28 ${other} @32 ${up} @28 ${release}`,
    );
    for (const n of [12, 36, 60]) {
      add(button + "ctrl" + n, `${start} @${n} d29 @38 u29 @24 ${up}`);
      add(button + "ctrlto" + n, `${start} @${n} d29 ${b} @34 ${up} @16 u29`);
      add(
        button + "ctrl2" + n,
        `${start} @${n} d29 ${other} @14 ${release} @14 ${up} u29`,
      );
    }
    add(button + "push", `${a} l @12 L @65 d29 ${button} @12 ${up} u29`);
    add(button + "alone", `${b} d29 @34 u29 @64 ${button} @16 ${up}`);
    add(button + "space", `${c} ${button} @32 ${a} @32 ${up}`);
  }
}
function actions(p) {
  return Buffer.from(
    plan({
      actions:
        "28 @55 18 @130 37 @90 28,318 l @12 L @90 " +
        p.script +
        " @75 c 18 @90",
      capture: false,
    }),
  );
}
function samples(dir, key) {
  return JSON.parse(fs.readFileSync(join(dir, key, "pointer.json"))).filter(
    (r) => r[2] === "matrix",
  );
}
const { matrixGrab } = require("../../lib/notator/matrix-mouse.ts");
const {
  velocityCursor,
  sampleVelocity,
} = require("../../lib/notator/matrix-velocity.ts");
const {
  attack,
  matrixSource,
  stroke,
} = require("../../lib/notator/event-graphics.ts");
// At C:37796 Ctrl opens a second loop. A button pressed before Ctrl
// is released resets the field even if no further Matrix poll occurs.
function trail(rows, p) {
  const events = JSON.parse(actions(p));
  const result = [];
  for (const [frame, , , buttons, mod, x, y] of rows) {
    let reset = false;
    if (mod & 4) {
      reset = !!buttons;
      for (const [time, action] of events) {
        if (time < frame - 2600) continue;
        if (action === "keyup 29") break;
        if (action === "leftdown" || action === "rightdown") reset = true;
      }
    }
    const last = result.at(-1);
    if (
      last &&
      last[0] === x &&
      last[1] === y &&
      last[2] === buttons &&
      last[3] === +reset
    )
      last[4]++;
    else result.push([x, y, buttons, +reset, 1]);
  }
  return result;
}
async function actual(p, input, source) {
  const d = await openSonDocument(source ?? (await matrix.source(p)));
  try {
    const s = d.eventSnapshot(1, 0);
    const notes = s.events
      .filter(attack)
      .map((e) => matrixSource(s.events, e.index));
    const cursor = velocityCursor(notes[0].index),
      changes = new Map();
    for (const [x, y, buttons, reset, count] of input) {
      const target = matrixGrab(
        notes,
        36 + Math.floor((x - 65) / 8),
        (y - 228) * 8,
        0,
        8,
      )?.note;
      for (let i = 0; i < count; i++)
        sampleVelocity(cursor, changes, target, buttons, !!reset);
    }
    if (changes.size) d.applyEventEdit(1, 0, s, stroke(...changes.values()));
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [dir, op, i = "0", n = "1", ...list] = process.argv.slice(2);
  assert(dir && ["record", "compare", "progress", "export"].includes(op));
  process.env.ORACLE_NO_ENTRY_KEY = "1";
  process.env.ORACLE_MATRIX_INPUT = "1";
  process.env.ORACLE_MATRIX_HOVER = "1";
  let k = 0,
    total = 0,
    fail = 0;
  const hashes = {};
  for (const key of list.length ? list : Object.keys(cases)) {
    if (k++ % +n !== +i) continue;
    const root = resolve(dir),
      p = cases[key];
    try {
      const exists = fs.existsSync(join(root, key, "result.SON"));
      if (!exists && op === "progress") continue;
      const bytes = await matrix.source(p);
      const ref = editorSession(
        root,
        key,
        bytes,
        actions(p),
        op === "record" && !exists,
        8,
      );
      const rows = samples(root, key);
      const input = trail(rows, p);
      hashes[key] = [input, matrix.digest(ref)];
      total += rows.length;
      const found = await actual(p, input, bytes);
      if (!found.equals(ref)) {
        console.error(
          key,
          "diff",
          ref[4] >> 1,
          ref[16] >> 1,
          found[4] >> 1,
          found[16] >> 1,
          JSON.stringify(input),
        );
        fail++;
      }
    } catch (e) {
      console.error(key, "error", e.message.slice(0, 130));
      fail++;
    }
  }
  if (op === "export" && !fail) {
    const lines = Object.entries(hashes).map(
      ([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
    );
    console.log("{\n" + lines.join(",\n") + "\n}");
  } else
    console.log(
      Object.keys(hashes).length,
      "cases",
      total,
      "samples",
      fail,
      "differences",
    );
  if (fail) process.exitCode = 1;
}
if (require.main === module) void main();
module.exports = { cases, samples, actions, trail, actual };
