// Place a Matrix note with either end exactly on a stored MIDI event.
// Choose one of two original attacks before clicking, so the insertion
// cursor starts on opposite sides of the shared tick.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const matrix = require("./matrix321.cjs");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const g = require("../../lib/notator/event-graphics.ts");
const m = require("../../lib/notator/matrix-mouse.ts");
const cases = {};
for (const hi of [false, true])
  for (const after of [false, true])
    for (const key of [58, 71])
      for (const tie of [
        "off",
        "zero",
        "attack",
        "ccLow",
        "ccHigh",
        "ccMix",
        "endOff",
        "endZero",
        "endAttack",
        "endCC",
      ]) {
        const x = 68 + (key - 36) * 8;
        const y = 228 + (hi ? 48 : 24);
        const start = after ? (hi ? "276,330" : "276,280") : "300,238";
        const script =
          "28 @55 18 @130 37 @90 " +
          start +
          " l @14 L @76 " +
          x +
          "," +
          y +
          " r @10 R @72 c 18 @90";
        cases[+hi + "c" + +after + "k" + key + tie] = {
          hi,
          after,
          key,
          tie,
          plan: Buffer.from(plan({ actions: script, capture: false })),
        };
      }
async function source(p) {
  const { hi, after, tie } = p;
  const d = await openSonDocument(await matrix.source(p));
  try {
    const scale = hi ? 2 : 1;
    const tick = 192 + (tie.startsWith("end") ? (after ? 100 : 192) : 0);
    const notes = [
      [0, 65, 192],
      [389, 62, 100],
      [780, 67, 120],
    ];
    if (tie === "endOff" || tie === "endZero")
      notes.push([148, 63, tick - 148]);
    if (tie === "attack" || tie === "endAttack") notes.push([tick, 63, 39]);
    d.setTrackNotes(
      1,
      0,
      notes.map(([start, key, length], i) => ({
        start,
        key,
        end: start + length,
        velocity: 55 + i * 5,
      })),
    );
    function edit(c) {
      d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), c);
    }
    if (tie === "off" || tie === "endOff" || tie === "ccMix") {
      const index = d
        .eventSnapshot(1, 0)
        .events.find(
          (e) => e.note && !g.attack(e) && e.fileTick === tick * scale,
        ).index;
      edit({ kind: "set", index, field: "viaNoteOn", value: 0 });
      edit({ kind: "set", index, field: "data2", value: 45 });
    }
    if (tie.startsWith("cc") || tie === "endCC") {
      for (const cc of tie === "ccMix" ? [90, 1] : [tie === "ccHigh" ? 94 : 7])
        edit({
          kind: "insert",
          fileTick: tick * scale,
          record: {
            kind: "midi",
            status: 11,
            data1: cc,
            data2: 41,
            channel: 0,
          },
        });
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const s = d.eventSnapshot(1, 0),
      scale = s.fileTickScale;
    const notes = s.events
      .filter(g.attack)
      .map((e) => g.matrixSource(s.events, e.index));
    const stamp = notes.find((n) => n.key === (p.after ? 62 : 65));
    const view = { top: 0, step: 8, scale, signatures: [], notes };
    const point = { fileTick: 192 * scale, key: p.key };
    const cmd = m.pressRightButton(
      { point, top: 0, tick: point.fileTick },
      stamp,
      undefined,
      false,
      view,
    ).edit;
    d.applyEventEdit(1, 0, s, m.stampCommand(cmd, stamp.index));
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [path, mode, part = "0", parts = "1", ...names] = process.argv.slice(2);
  assert(path && ["compare", "record", "export"].includes(mode));
  let i = 0,
    errors = 0;
  const hashes = {};
  for (const key of names.length ? names : Object.keys(cases)) {
    if (i++ % Number(parts) !== Number(part)) continue;
    const p = cases[key];
    try {
      const ref = editorSession(
        resolve(path),
        key,
        await source(p),
        p.plan,
        mode === "record",
      );
      hashes[key] = matrix.digest(ref);
      if (mode === "compare") assert.deepEqual(await actual(p), ref);
      if (mode === "record" && Object.keys(hashes).length % 16 === 0)
        console.error(key);
    } catch (e) {
      console.error(key, e.message.slice(0, 190));
      errors++;
    }
  }
  if (mode === "export" && !errors)
    console.log(JSON.stringify(hashes, null, 2));
  else
    console.error(
      Object.keys(hashes).length,
      "shared tick tests,",
      errors,
      "errors",
    );
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, source, actual };
