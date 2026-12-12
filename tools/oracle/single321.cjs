// Exercise the cursored event (not the entire track) via original E/K keys.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { source: base, body, editorSession } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const { afterTimingEdit } = require("../../lib/notator/event-list.ts");
const cases = {};
const steps = [192, 128, 96, 64, 48, 32, 24, 16, 12, 8];
for (const hi of [false, true]) {
  const tag = hi ? "high" : "low";
  for (const [format, grid] of steps.entries()) {
    const half = hi ? grid : grid / 2;
    for (const extra of [-1, 0, 1]) {
      cases[tag + format + "mid" + extra] = {
        format,
        hi,
        tick: 768 + half + extra,
      };
    }
  }
  for (const [name, props] of Object.entries({
    quantized: { prior: 6 },
    restored: { prior: 4, restore: true },
    unchanged: { restore: true },
    twice: { twice: true },
    back: { twice: true, restoreSecond: true },
    separateOff: { off: true },
    zero: { gate: 0 },
    one: { gate: 1 },
    order: { close: true },
    advanced: { tick: 412 },
    tie: { tick: 432 },
    touched: { gate: 120, off: true, prior: 5 },
    insert: { insert: "note" },
    control: { insert: "cc" },
    otherChannel: { insert: "note", channel: 9 },
    channelCc: { insert: "cc", channel: 9 },
    shortGrid: { insert: "note", format: 8 },
    coarse: { insert: "note", format: 0 },
    chosen: { insert: "note", choose: true },
    chosenCc: { insert: "cc", choose: true },
    cc: { status: 11 },
    program: { status: 12 },
    bend: { status: 14 },
    poly: { status: 10 },
    pressure: { status: 13 },
    next: { next: true },
    all: { next: true, close: true },
    nextCc: { next: true, status: 11 },
    ccBack: { twice: true, restoreSecond: true, status: 11 },
    last: { last: true },
    early: { tick: 20 },
    near: { tick: 384 },
    after: { tick: 410, close: true },
    beforeNext: { tick: 393, close: true, last: true, next: true },
    overNext: { tick: 365, close: true, next: true, extra: true },
    beforePrior: {
      tick: 393,
      close: true,
      last: true,
      next: true,
      extra: true,
    },
    forwardEnd: { tick: 365, close: true, next: true, extra: true, key: 68 },
    afterNextUp: { tick: 410, close: true, twice: true, restoreSecond: true },
    mixedNext: { tick: hi ? 751 : 1494, status: 12, last: true, next: true },
    endNext: { last: true, next: true },
    tieNext: { tick: hi ? 384 : 432, next: true },
    unquantNext: { restore: true, next: true },
    controllerSwap: { status: 11, tick: hi ? 744 : 1487, next: true },
    afterNext: { tick: 410, close: true, next: true },
    earlier: { tick: 365, close: true, next: true },
    chordInsert: { tick: 1503, insert: "note" },
    chordControl: { tick: 1503, insert: "cc" },
    chordEnd: { tick: 1503, insert: "cc", last: true },
    upper: { insert: "note", key: 79 },
    same: { insert: "note", key: 64 },
    embedded: { insert: "note", status: 11 },
    controller: { insert: "cc", status: 11 },
    delNote: { remove: 1 },
    delOff: { remove: 1, off: true },
    delCc: { remove: 1, status: 11 },
    delPair: { remove: 2, close: true },
    delChord: { remove: 1, tick: 1503, last: true },
    oneTick: { format: 10 },
    offGrid: { format: 11 },
    wide: { tick: 954, format: 0, twice: true, restoreSecond: true },
    displaced: { tick: 881, format: 1, twice: true, restoreSecond: true },
    gateTie: { gate: 13, tick: 397, off: true },
    unison: { tick: 396, close: true, key: 67 },
    backstep: { tick: 393, close: true, last: true },
    trailing: { tick: 1510, last: true },
    controllerTie: { tick: hi ? 748 : 1489, status: 11 },
    mixedNote: { tick: hi ? 751 : 1494, status: 12, last: true },
    mixedInsert: { tick: hi ? 752 : 1503, insert: "cc", status: 11 },
  })) {
    cases[tag + name] = { hi, ...props };
  }
}
async function source(p) {
  const d = await openSonDocument(await base(p));
  try {
    const r = d.pianoRoll(1, 0);
    const tick = p.tick ?? 397,
      gate = p.gate ?? 117;
    const rows = [
      [0, 65, 9, 55],
      ...(!p.status ? [[tick, p.key ?? 62, gate, 67]] : []),
      [p.close ? tick + 1 : 1503, 67, 100, 71],
      ...(p.extra ? [[1619, 70, 99, 72]] : []),
    ];
    d.applyPianoRoll(
      1,
      0,
      r,
      rows.map(([start, key, length, velocity]) => ({
        key,
        startFileTick: start,
        endFileTick: start + length,
        channel: p.channel ?? 0,
        velocity,
        viaNoteOn: !p.off,
        releaseVelocity: p.off ? 53 : 0,
      })),
    );
    if (p.status) d.insertEvent(1, 0, p.status, tick, 7, 35, 1);
    if (p.prior != null) d.quantizeTrack(1, 0, p.prior, 1);
    const b = Buffer.from(d.toBytes());
    b.writeUInt16BE(p.format ?? 4, 32);
    return b;
  } finally {
    d.close();
  }
}
function actions(p) {
  const single = (eq) => (eq ? "d42 16 u42" : "16");
  const ins = p.insert === "cc" ? "82" : "d42 82 u42";
  const list = ["28 @55 18 @128 37 @90"];
  if (p.choose) list.push("300,230 l @8 L @42");
  list.push("80 @30");
  if (p.last) list.push("80 @30");
  list.push(
    p.remove
      ? p.remove === 2
        ? "83 @34 83 @34 57"
        : "83 @34 57"
      : p.insert
        ? ins
        : single(p.restore),
  );
  if (p.twice) list.push("@50 72 @35", single(p.restoreSecond));
  if (p.next) list.push("@42 16");
  list.push("@65 c 18 @90");
  return Buffer.from(plan({ actions: list.join(" "), capture: false }));
}
async function reference(root, name, capture = false) {
  const p = cases[name];
  return editorSession(root, name, await source(p), actions(p), capture);
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
function gesture(p, s, phase = 0) {
  const visible = s.events.filter(
    (e) => !e.note || (e.status === 9 && e.data2 > 0),
  );
  const row = p.last ? 2 : 1;
  const index = visible[row].index;
  if (p.remove)
    return {
      kind: "delete",
      indices: visible.slice(row, row + p.remove).map((e) => e.index),
    };
  if (p.insert)
    return { kind: "quickInsert", index, note: p.insert === "note" };
  return {
    kind: "quantize",
    index,
    division: s.formatDivision,
    restore: !!(phase ? p.restoreSecond : p.restore),
  };
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const s = d.eventSnapshot(1, 0);
    const next = d.applyEventEdit(1, 0, s, gesture(p, s));
    if (p.twice || p.next) {
      const after = d.eventSnapshot(1, 0);
      const cmd = gesture(p, after, 1);
      const visible = after.events.filter(
        (e) => !e.note || (e.status === 9 && e.data2 > 0),
      );
      const advanced = afterTimingEdit(visible, next);
      cmd.index = p.next
        ? advanced
        : visible[
            Math.max(0, visible.findIndex((e) => e.index === advanced) - 1)
          ].index;
      d.applyEventEdit(1, 0, after, cmd);
    }
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...list] = process.argv.slice(2);
  assert(folder && ["compare", "record", "export"].includes(cmd));
  const hashes = {};
  let count = 0,
    errors = 0;
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const ref = await reference(resolve(folder), name, cmd === "record");
      if (cmd === "export") hashes[name] = digest(ref);
      else if (cmd === "compare")
        assert.deepEqual(await actual(cases[name]), ref);
      count++;
    } catch (e) {
      console.error(name, e.message.slice(0, 260));
      errors++;
    }
  }
  if (cmd === "export" && !errors) console.log(JSON.stringify(hashes, null, 2));
  else console.error(count, "single event edits,", errors, "failures");
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, source, actions, reference, digest, gesture, actual };
