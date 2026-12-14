// Attach real signs to the first note using the pop-up partbox, then
// compare all saved event bytes including extension counts and releases.
const { join, resolve } = require("node:path");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const coords = {
  accent: [
    [298, 384],
    [298, 370],
    [298, 358],
    [298, 346],
    [298, 334],
    [298, 322],
    [298, 310],
    [298, 298],
    [298, 286],
  ],
  gate: [
    [274, 346],
    [274, 334],
    [274, 322],
  ],
  fermata: [
    [274, 370],
    [274, 384],
  ],
  hand: [
    [274, 302],
    [274, 290],
  ],
};
const cases = {};
for (const [kind, p] of Object.entries(coords)) {
  for (const [i] of p.entries()) cases[kind + (i + 1)] = { kind, value: i + 1 };
}
for (const [name, variant] of Object.entries({
  visual: { flags: 0 },
  fixed: { flags: 3 },
  reapply: { again: true },
  remove: { remove: true },
  clearFixed: { flags: 3, remove: true },
  max: { velocity: 120 },
  maxClear: { velocity: 120, remove: true },
  min: { value: 9, velocity: 5 },
  fixedNegative: { flags: 3, value: 7 },
  high: { hi: true },
}))
  cases[name] = { ...cases.accent1, ...variant };
for (const [name, variant] of Object.entries({
  staccatoOff: { flags: 0 },
  staccatoAgain: { again: true },
  odd: { duration: 181 },
  shortest: { duration: 1 },
  restore: { remove: true },
  restoreOdd: { duration: 181, remove: true },
  longDivide: { shifts: [4, 0] },
  uncut: { shifts: [0, 1] },
  staccatoHi: { hi: true },
  quarterHi: { hi: true, value: 2 },
}))
  cases[name] = { ...cases.gate1, ...variant };

async function source(p) {
  const d = await newSonDocument();
  try {
    if (p.hi) d.setHiRes1536(true);
    d.setSongFlags({ ...d.songFlags(), midiRemoteControl: false });
    d.setArrangeMode(false);
    d.setTransport({
      ...d.songData().transport,
      cycle: false,
      countInTicks: 0,
      playClick: false,
      midiClick: false,
      leftLocator: 0,
      rightLocator: 3072,
    });
    d.createTrack(1, 0);
    d.renameTrack(1, 0, "ACCENT");
    d.setMidiMeaning({
      ...d.midiMeaning(),
      flags: p.flags ?? 1,
      initSentinel: 2,
      velocityOffsets: [30, 15, 10, 5, 1, -5, -10, -15, -30],
      gateValues: p.shifts ?? [1, 2],
    });
    d.setTrackNotes(
      1,
      0,
      Array.from({ length: 12 }, (_, i) => ({
        key: 65,
        start: 192 * i,
        end: 192 * i + (p.duration ?? 192),
        velocity: p.velocity ?? 65,
      })),
    );
    d.setTrackStaffStyle(1, 0, { ...d.trackStaffStyle(1, 0), upperClef: 1 });
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

function actions(p) {
  let x = 320,
    y = 200,
    t = -960;
  const keys = [];
  const add = (a, dt = 22) => {
    if (!t) t++;
    keys.push([t, a]);
    t += dt;
  };
  const move = (tx, ty) => {
    let n = 1 + Math.floor(Math.max(Math.abs(x - tx), Math.abs(y - ty)) / 96);
    while (n) {
      const dx = Math.round((tx - x) / 2 / n),
        dy = Math.round((ty - y) / 2 / n);
      add("relmouse " + dx + " " + dy, --n ? 11 : 22);
      x += dx * 2;
      y += dy * 2;
    }
  };
  add("keypress 18", 152); // E
  move(320, 402);
  t += 80;
  move(...coords[p.kind][p.value - 1]);
  add("capture");
  add("leftdown", 74);
  move(138, 282);
  add("capture");
  add("leftup", 97);
  add("capture");
  if (p.again) {
    add("rightdown");
    add("rightup", 90);
    add("capture");
  }
  if (p.remove) {
    if (p.kind === "accent") move(138, 250);
    else {
      // Approach from outside the staff. A tiny movement from the head
      // does not trigger GEM's pointer acceleration and hits the note.
      move(216, 198);
      move(136, 292);
    }
    add("leftdown");
    move(606, 206);
    add("capture");
    add("leftup", 90);
    add("capture");
  }
  return Buffer.from(JSON.stringify(keys));
}
function body(b) {
  const start = b.readUInt32BE(1024 + 32 * 4) + 44;
  assert.ok(start > 44);
  let i = start;
  while (
    i < b.length - 4 &&
    b.readUInt32BE(i) !== 0x7fffffff &&
    b.readUInt32BE(i) !== 0xfffff
  )
    i += 6;
  assert.ok(i < b.length - 4);
  return b.subarray(start, i);
}
async function reference(root, name, capture = false) {
  const p = cases[name],
    bytes = await source(p),
    plan = actions(p);
  return editorSession(root, name, bytes, plan, capture);
}
function editorSession(root, name, bytes, plan, capture, seconds = 6) {
  const file = join(root, name);
  if (capture) {
    mkdirSync(root, { recursive: true });
    writeFileSync(file + ".SON", bytes, { flag: "wx" });
    writeFileSync(file + ".bin", Buffer.alloc(180, 254), { flag: "wx" });
    writeFileSync(file + ".json", plan, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        file + ".SON",
        "--input",
        file + ".bin",
        "--editor",
        file + ".json",
        "--work",
        file,
        "--seconds",
        String(seconds),
        "--save-result",
      ],
      { stdio: "pipe" },
    );
  }
  assert.deepEqual(readFileSync(file + ".SON"), bytes);
  assert.deepEqual(readFileSync(file + ".json"), plan);
  const b = readFileSync(join(file, "result.SON"));
  return body(b);
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    for (const value of [
      p.value,
      ...(p.again ? [p.value] : p.remove ? [0] : []),
    ]) {
      const m = d.trackScoreMetadata(1, 0).notes[0];
      assert.ok(d.markNotes(1, 0, [m], { kind: p.kind, value }));
    }
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...list] = process.argv.slice(2);
  assert(folder && ["compare", "record"].includes(cmd));
  let n = 0,
    fail = 0;
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const bytes = await reference(resolve(folder), name, cmd === "record");
      if (cmd === "compare") assert.deepEqual(await actual(cases[name]), bytes);
      else console.log(name, bytes.subarray(0, 18).toString("hex"));
      n++;
    } catch (e) {
      console.error(name, e.message.slice(0, 230));
      fail++;
    }
  }
  console.log(n, "partbox captures,", fail, "failures");
  if (fail) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = {
  cases,
  source,
  actions,
  body,
  reference,
  actual,
  editorSession,
};
