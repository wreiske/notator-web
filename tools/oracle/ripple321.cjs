// Test Insert mode, Pickup Clock and attached comments through real E gestures.
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { source: base, body, editorSession } = require("./mark321.cjs");
const { digest } = require("./single321.cjs");
const { plan } = require("./gesture321.cjs");

const cases = {};
for (const hi of [false, true]) {
  const tag = hi ? "high" : "low";
  for (const [variant, opts] of Object.entries({
    regular: {},
    barline: { flag: 56 },
    signature: { flag: 55 },
    tempo: { flag: 1 },
    end: { flag: 57 },
    flag: { single: true, loop: true, row: 2 },
    flagStart: { single: true, loop: true, row: 1, beats: 1 },
    through: { flag: 1, row: 2 },
    pickupMark: { pick: true, loop: true, row: 2 },
    pickupFlag: { pick: true, single: true, loop: true, row: 2 },
    pickupZero: { pick: true, prior: 4, row: 0 },
    pickupPrior: { pick: true, prior: 4 },
    pickupLate: { pick: true, prior: 4, single: true },
    pickupLetter: { pick: true, symbol: true, row: 2 },
    marked: { attr: true },
    without: { single: true, prior: 4 },
    singleTie: { single: true, tick: 193 },
    cycle: { loop: true, row: 2 },
    short: { loop: true, row: 0, beats: 1 },
    first: { row: 0 },
    last: { row: 2 },
    chord: { chord: true },
    middle: { chord: true, row: 2 },
    narrow: { tick: 1 },
    collide: { tick: 192 },
    loop: { loop: true },
    overlap: { overlap: true },
    releases: { off: true },
    quantized: { prior: 4 },
    control: { status: 11 },
    pressure: { status: 13 },
    program: { status: 12 },
    transfer: { mixed: true },
    text: { symbol: true },
    quantizedTail: { prior: 4, row: 0 },
    pickup: { pick: true },
    pickupOne: { pick: true, single: true },
    pickupChord: { pick: true, chord: true, row: 2 },
    pickupMixed: { pick: true, mixed: true },
  })) {
    for (const [field, mult] of opts.pick
      ? [["time", 0]]
      : [
          ["tick", 1],
          ["back", -1],
          ["beat", -192],
          ["bar", 768],
        ]) {
      cases[tag + variant + field] = { hi, ...opts, mult };
    }
  }
  for (const delta of [10, 16, 24]) {
    cases[tag + "graphic" + delta] = { hi, beam: delta, row: 0 };
  }
  for (const [name, opts] of Object.entries({
    short: { text: "a" },
    full: { text: "abcdef" },
    long: { text: "abcdefg" },
    words: { text: "funk bass 3" },
    first: { row: 0 },
    last: { row: 2 },
    chord: { chord: true },
    off: { off: true },
    poly: { status: 10 },
    control: { status: 11 },
    program: { status: 12 },
    pressure: { status: 13 },
    bend: { status: 14 },
    attr: { attr: true },
    attrErase: { attr: true, erase: true },
    replace: { replace: true },
    erase: { erase: true },
    replaceCc: { replace: true, status: 11 },
    eraseCc: { erase: true, status: 11 },
  })) {
    cases[tag + "comment" + name] = { hi, comment: true, text: "abc", ...opts };
  }
}
function visible(events) {
  return events.filter((e) => !e.note || (e.status === 9 && e.data2 > 0));
}
async function source(p) {
  const d = await openSonDocument(await base(p));
  try {
    const scale = p.hi ? 2 : 1;
    const tick = p.tick != null ? p.tick * scale : 389 * scale + Number(!!p.hi);
    const notes = [
      [0, 65, p.overlap ? 580 * scale : Math.min(tick, 192 * scale)],
      ...(!p.status ? [[tick, 62, 100 * scale]] : []),
      ...(p.chord
        ? [
            [tick, 64, 72 * scale],
            [tick, 69, 218 * scale],
          ]
        : []),
      [780 * scale, 67, 120 * scale],
    ];
    const old = d.pianoRoll(1, 0);
    d.applyPianoRoll(
      1,
      0,
      old,
      notes.map(([start, key, length], i) => ({
        key,
        channel: 0,
        startFileTick: start,
        endFileTick: start + length,
        velocity: 55 + 5 * i,
        viaNoteOn: !p.off,
        releaseVelocity: p.off ? 47 : 0,
      })),
    );
    if (p.status) d.insertEvent(1, 0, p.status, 389, 7, 35, 1);
    if (p.mixed) {
      d.insertEvent(1, 0, 11, 540, 7, 35, 2);
      d.insertEvent(1, 0, 12, 672, 10, 0, 1);
      d.addSymbol(1, 0, 60, 701, 0, 0, "Words", 0, 0);
    }
    if (p.symbol) d.addSymbol(1, 0, 60, 495, 0, 0, "Words", 0, 0);
    if (p.flag) d.insertEvent(1, 0, 7, 612, p.flag, p.flag === 1 ? 114 : 4, 0);
    if (p.loop) d.setTrackLoop(1, 0, p.beats ?? 4);
    if (p.prior) d.quantizeTrack(1, 0, p.prior, 1);
    if (p.attr) {
      const index = visible(d.eventSnapshot(1, 0).events)[1].index;
      d.setNoteAttributes(1, 0, index, {
        ...d.noteAttributes(1, 0, index),
        notehead: 3,
        xOffset: 4,
      });
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
function type(text) {
  const map = { " ": 57, 3: "04" };
  for (const [word, start] of [
    ["qwertyuiop", 16],
    ["asdfghjkl", 30],
    ["zxcvbnm", 44],
  ])
    [...word].forEach((letter, i) => (map[letter] = i + start));
  return [...text].map((c) => map[c]).join(" ");
}
function actions(p) {
  const list = ["28 @55 18 @130 37 @90", ...Array(p.row ?? 1).fill("80 @28")];
  if (p.comment) {
    list.push("d42 01 u42 @60", type(p.text), "28 @75");
    if (p.replace || p.erase) {
      list.push("d42 01 u42 @60 01 @25");
      if (p.replace) list.push(type("abcdefg"));
      list.push("28 @75");
    }
    list.push("d42 46 u42");
  } else {
    if (!p.single) list.push("d42 23 u42 @45");
    if (p.beam) list.push(`72,152 l @36 ${72 + p.beam},152 @36 L`);
    else if (p.pick) list.push("101");
    else {
      const x = Math.abs(p.mult) === 1 ? 290 : p.mult < 0 ? 242 : 218;
      list.push(`${x},154 ${p.mult < 0 ? "r R" : "l L"}`);
    }
  }
  list.push("@65 c 18 @90");
  return Buffer.from(plan({ actions: list.join(" "), capture: false }));
}
async function reference(root, name, capture = false) {
  const p = cases[name];
  editorSession(root, name, await source(p), actions(p), capture);
  return result(readFileSync(resolve(root, name, "result.SON")));
}
function result(bytes) {
  // Include the beat count in the track header as well as P_FLAG itself.
  const offset = bytes.readUInt32BE(1024 + 32 * 4) + 0x12;
  return Buffer.concat([bytes.subarray(offset, offset + 2), body(bytes)]);
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const snap = () => d.eventSnapshot(1, 0);
    const s = snap(),
      e = visible(s.events)[p.row ?? 1];
    if (p.comment) {
      d.applyEventEdit(1, 0, s, {
        kind: "comment",
        index: e.index,
        text: p.text,
      });
      if (p.erase || p.replace)
        d.applyEventEdit(1, 0, snap(), {
          kind: "comment",
          index: e.index,
          text: p.erase ? "" : "abcdefg",
        });
    } else {
      const beam =
        p.beam &&
        require("../../lib/notator/event-graphics.ts").beamMove(
          e,
          p.beam,
          s.fileTickScale,
          48 * s.fileTickScale,
        );
      const delta = p.mult * (Math.abs(p.mult) > 1 ? s.fileTickScale : 1);
      d.applyEventEdit(1, 0, s, {
        kind: p.single ? "set" : "ripple",
        index: e.index,
        ...(p.single ? { field: "fileTick" } : {}),
        value: beam ? beam.value : p.pick ? 0 : e.fileTick + delta,
      });
    }
    return result(Buffer.from(d.toBytes()));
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
  else
    console.error(count, "event time and comment edits,", errors, "failures");
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, source, actions, reference, actual };
