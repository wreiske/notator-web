// Separate button presses in the Matrix. End each stroke, then place
// two more notes. Compare the channel, attack, length and off encoding
// in the complete saved track including the untouched notes.
const { resolve, join } = require("node:path");
const { existsSync } = require("node:fs");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const matrix = require("./matrix321.cjs");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const g = require("../../lib/notator/event-graphics.ts");
const m = require("../../lib/notator/matrix-mouse.ts");
const cases = {};
for (const hi of [false, true]) {
  const b = hi ? "276,330" : "276,280";
  const a = "300,238";
  for (const [name, start] of Object.entries({
    a: a + " r @10 R",
    b: b + " r @10 R",
    al: a + " l @16 L",
    bl: b + " l @16 L",
    ab: a + " l @16 L @76 " + b + " r @10 R",
    move: a + " l @35 308,238 @38 L",
    ctrlA: a + " d29 r @10 R u29",
    ctrlB: b + " d29 r @10 R u29",
    holdA: a + " r @10 334,266 @23 R",
    holdB: b + " r @10 334,266 @23 R",
    gate: a + " l @35 300,258 @38 L",
    length:
      (hi ? "300,272" : "300,248") +
      " l @35 " +
      (hi ? "300,282" : "300,258") +
      " @38 L",
  })) {
    const script =
      "28 @55 18 @130 37 @90 " +
      start +
      " @80 346,280 r @10 R @80 370,310 r @10 R @80 c 18 @90";
    for (const type of ["", "ch", "off", "vel"])
      cases[+hi + name + type] = {
        hi,
        name,
        type,
        plan: Buffer.from(plan({ actions: script, capture: false })),
      };
  }
}
async function source(p) {
  const base = await matrix.source(p);
  if (!p.type) return base;
  const d = await openSonDocument(base);
  try {
    function set(index, field, value) {
      d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), {
        kind: "set",
        index,
        field,
        value,
      });
    }
    for (let i of [0, 2]) {
      set(i, "channel", i ? 15 : 7);
      if (p.type !== "ch") set(i + 1, "viaNoteOn", 0);
      if (p.type === "vel") set(i + 1, "data2", 45 + i);
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const snapshot = () => d.eventSnapshot(1, 0);
    const scale = p.hi ? 2 : 1;
    let top = 0,
      focus = 0,
      stamp;
    const grab = (index) => g.matrixSource(snapshot().events, index);
    function press(x, y, control = false, hold = false) {
      const s = snapshot();
      const point = g.matrixPoint(
        36,
        top,
        x - 65,
        y - 228,
        96,
        48 * scale,
        true,
      );
      const tick = top + (y - 228) * 8;
      const notes = s.events
        .filter(g.attack)
        .map((e) => g.matrixSource(s.events, e.index));
      const view = { top, step: 8, scale, signatures: [], notes };
      const lift = m.matrixGrab(notes, point.key, tick, top, 8)?.note;
      let brush = m.pressRightButton(
        { point, top, tick },
        stamp ?? g.stampDefaults(scale, 0),
        lift,
        control,
        view,
      );
      if (hold)
        brush = m.sampleRightButton(brush, {
          point: g.matrixPoint(
            36,
            top,
            334 - 65,
            266 - 228,
            96,
            48 * scale,
            true,
          ),
          top,
          tick: top + (266 - 228) * 8,
        });
      focus = d.applyEventEdit(
        1,
        0,
        s,
        m.stampCommand(brush.edit, stamp?.index ?? focus),
      );
      stamp = m.nextStamp(brush.stamp);
      top = brush.view.top;
    }
    if (p.name === "al" || p.name === "ab") stamp = grab(0);
    if (p.name === "bl") stamp = grab(2);
    if (p.name === "a") press(300, 238);
    if (p.name === "b" || p.name === "ab") press(276, p.hi ? 330 : 280);
    if (p.name.endsWith("A"))
      press(300, 238, p.name === "ctrlA", p.name === "holdA");
    if (p.name.endsWith("B"))
      press(276, p.hi ? 330 : 280, p.name === "ctrlB", p.name === "holdB");
    if (["gate", "move", "length"].includes(p.name)) {
      const initial = grab(0),
        axis =
          p.name === "gate" ? "time" : p.name === "move" ? "pitch" : "length";
      const note = g.matrixDrag(
        initial,
        axis,
        axis === "pitch" ? 8 : axis === "time" ? 20 : 10,
        8,
        48 * scale,
      );
      focus = d.applyEventEdit(1, 0, snapshot(), g.stroke(note));
      stamp = m.nextStamp(note);
    }
    press(346, 280);
    press(370, 310);
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [path, mode, ...names] = process.argv.slice(2);
  assert(path && ["compare", "export", "record"].includes(mode));
  const root = resolve(path),
    hashes = {};
  let errors = 0;
  for (const key of names.length ? names : Object.keys(cases)) {
    const p = cases[key];
    try {
      const ref = editorSession(
        root,
        key,
        await source(p),
        p.plan,
        mode === "record" && !existsSync(join(root, key + ".SON")),
      );
      hashes[key] = matrix.digest(ref);
      if (mode === "compare") assert.deepEqual(await actual(p), ref);
      if (mode === "record" && Object.keys(hashes).length % 16 === 0)
        console.error(key);
    } catch (e) {
      console.error(key, e.message.slice(0, 195));
      errors++;
    }
  }
  if (mode === "export" && !errors)
    console.log(JSON.stringify(hashes, null, 2));
  else
    console.error(
      Object.keys(hashes).length,
      "stamp comparisons,",
      errors,
      "errors",
    );
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, source, actual };
