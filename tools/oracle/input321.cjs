// MIDI In on the original event list. Hatari receives only synthetic ACIA
// input. Alt+arrows and Alt+Insert operate the Atari's GEM pointer.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { wire } = require("./midi-reference.cjs");
const { MidiEntry } = require("../../lib/notator/midi-entry.ts");
const note = [0x91, 49, 115],
  release = [0x81, 49, 61],
  second = [0x97, 56, 98];
const cases = {};
const control = [0xb5, 7, 87];
const types = {
  note: [9, note],
  poly: [10, [0xa5, 54, 81]],
  ctrl: [11, control],
  program: [12, [0xc1, 62]],
  pressure: [13, [0xd4, 42]],
  wheel: [14, [0xe6, 25, 107]],
};
for (const [name, [status, input]] of Object.entries(types)) {
  for (const [field, arrows] of Object.entries({
    both: 0,
    data1: 3,
    data2: 4,
  })) {
    cases[name + "-" + field] = { status, field, arrows, messages: [input] };
  }
}
Object.assign(cases, {
  repeated: { messages: [note, release, second, [0x87, 56, 35]] },
  same: { messages: [note, release, [0x91, 56, 98], [0x81, 56, 0]] },
  held: { messages: [note, second] },
  onlyoff: { messages: [release] },
  zero: { messages: [[0x91, 49, 0]] },
  ctrlThenNote: { messages: [control, note] },
  noteThenCtrl: { status: 11, messages: [note, control] },
  wrong: { messages: [control] },
  wrongController: { status: 11, messages: [note] },
  twoControls: { status: 11, messages: [control, [0xb5, 12, 19]] },
  wheelReturn: {
    status: 14,
    messages: [
      [0xe4, 40, 80],
      [0xe4, 21, 73],
      [0xe4, 0, 64],
    ],
  },
  channel: { arrows: 2, messages: [note] },
  status: { arrows: 1, messages: [note] },
  length: { arrows: 5, messages: [note] },
  twoRows: { messages: [note, release, second], down: true },
});
async function source(plan) {
  const d = await newSonDocument();
  d.setArrangeMode(false);
  d.setSongFlags({ ...d.songFlags(), midiRemoteControl: false });
  d.createTrack(1, 0);
  d.renameTrack(1, 0, "PROBE");
  const status = plan.status || 9;
  if (status === 9) {
    const r = d.pianoRoll(1, 0);
    d.applyPianoRoll(
      1,
      0,
      r,
      [60, 62, 64, 67].map((key, i) => ({
        key,
        startFileTick: i * 120,
        endFileTick: i * 120 + 55,
        channel: i + 2,
        velocity: 84 + i,
        viaNoteOn: false,
        releaseVelocity: 28,
      })),
    );
  } else
    for (let i = 0; i < 3; i++)
      d.insertEvent(1, 0, status, i * 120, 30 + i, 32 + i, i + 2);
  const src = Buffer.from(d.toBytes());
  d.close();
  return src;
}
function inputs(plan) {
  const actions = [
    "keypress 37",
    "keydown 56",
    ...Array(17).fill("keypress 77"),
    ...Array(3).fill("keypress 80"),
    "keydown 82",
    "keyup 82",
    "keyup 56",
    ...Array(plan.arrows || 0).fill("keypress 77"),
  ];
  const keys = [
    [-1050, "keypress 18"],
    ...actions.map((s, i) => [-940 + 14 * i, s]),
    [50, "capture"],
  ];
  if (plan.down) keys.push([96, "keypress 80"]);
  keys.push([335, "capture"]);
  const stream = Buffer.concat(
    plan.messages.flatMap((m) => [Buffer.from(m), Buffer.alloc(2920, 254)]),
  );
  return { json: Buffer.from(JSON.stringify(keys)), stream };
}
function track(bytes) {
  const at = bytes.readUInt32BE(1024 + 32 * 4);
  assert.ok(at > 0);
  let end = at + 44;
  while (end < bytes.length - 4 && bytes.readUInt32BE(end) !== 0x7fffffff)
    end += 6;
  assert.ok(end < bytes.length - 4);
  return bytes.subarray(at, end + 4);
}

async function applyInputs(d, plan, messages) {
  let snapshot = d.eventSnapshot(1, 0),
    row = 0;
  let entry = new MidiEntry(snapshot.events[row], plan.field || "both");
  for (const m of messages) {
    if (plan.down && row === 0 && (m.time * 8021247) / (224000 * 501) > 96) {
      row = 2;
      entry = new MidiEntry(snapshot.events[row], "both");
    }
    const change = entry.take(m.bytes);
    if (!change) continue;
    d.applyEventEdit(1, 0, snapshot, change);
    snapshot = d.eventSnapshot(1, 0);
  }
  return snapshot;
}
async function compare(dir, plan, src) {
  const reference = readFileSync(join(dir, "result.SON"));
  const d = await openSonDocument(src);
  try {
    const messages = wire(join(dir, "input.txt")).messages;
    assert.deepEqual(
      messages.map((m) => m.bytes),
      plan.messages,
    );
    const snapshot = await applyInputs(d, plan, messages);
    assert.deepEqual(track(Buffer.from(d.toBytes())), track(reference), dir);
    return snapshot.events.length;
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...names] = process.argv.slice(2);
  assert.ok(
    folder && ["record", "compare"].includes(cmd),
    "Use: node tools/oracle/input321.cjs DIR record|compare [name ...]",
  );
  let count = 0,
    events = 0;
  const root = resolve(folder);
  if (cmd === "record") mkdirSync(root, { recursive: true });
  for (const name of names.length ? names : Object.keys(cases)) {
    const plan = cases[name],
      dir = join(root, name),
      src = await source(plan),
      { json, stream } = inputs(plan);
    for (const [ext, content] of [
      [".SON", src],
      [".bin", stream],
      [".json", json],
    ]) {
      if (cmd === "record") writeFileSync(dir + ext, content, { flag: "wx" });
      else assert.deepEqual(readFileSync(dir + ext), content);
    }
    if (cmd === "record")
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          dir + ".SON",
          "--input",
          dir + ".bin",
          "--editor",
          dir + ".json",
          "--work",
          dir,
          "--seconds",
          "8",
          "--save-result",
        ],
        { stdio: "pipe" },
      );
    events += await compare(dir, plan, src);
    count++;
  }
  console.log(count, "matching MIDI In tracks,", events, "events");
}
if (require.main === module)
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
module.exports = { cases, source, inputs, compare, track, applyInputs };
