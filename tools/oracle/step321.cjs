// Drive the original Step Input with Shift-K, Tab and a file-backed MIDI
// keyboard. Gate changes set the selected partbox note length in file ticks.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { StepEntry } = require("../../lib/notator/step-input.ts");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { wire } = require("./midi-reference.cjs");
const on = (key, ch = 2) => [0x90 + ch, key, key + 32];
const off = (key, ch = 2) => [0x80 + ch, key, 61];
const mono = [
  on(60),
  off(60),
  on(62, 11),
  off(62, 11),
  on(55),
  off(55),
  on(69),
  off(69),
];
const chord = [
  on(67),
  on(60),
  on(64),
  off(60),
  on(62),
  off(67),
  [0x92, 62, 0],
  off(64),
  on(45, 5),
  off(45, 5),
];
const plans = {
  default: {},
  blank: { empty: true, notes: chord },
  rests: {
    notes: chord,
    commands: [
      [-150, "rest"],
      [-95, "rest"],
      [174, "rest"],
    ],
  },
  change: {
    commands: [
      [-110, 48],
      [132, 24],
      [177, "rest"],
      [318, 128],
    ],
  },
  original: { notes: chord, channel: 0, commands: [[-100, 32]] },
  collision: { notes: chord, occupied: true, commands: [[-100, 16]] },
  doubled: {
    notes: [on(60), on(60), off(60), on(60), off(60), on(64), off(60), on(67)],
  },
  control: {
    notes: [
      on(60),
      off(60),
      [0xb0, 1, 55],
      [0xd0, 83],
      [0xe0, 0, 88],
      [0xc1, 14],
      [0xa2, 60, 44],
      on(68),
      off(68),
    ],
  },
  released: {
    notes: [
      on(60),
      on(64),
      [0x99, 57, 0],
      on(71),
      off(64),
      off(71),
      on(69),
      off(69),
    ],
  },
};
for (const n of [384, 256, 192, 144, 96, 64, 48, 32, 24, 16, 12, 8])
  plans["n" + n] = { commands: [[-120, n]] };
async function source(plan, scale) {
  const d = await newSonDocument();
  if (scale === 2) d.setHiRes1536(true);
  d.setArrangeMode(false);
  d.setSongFlags({ ...d.songFlags(), midiRemoteControl: false });
  if (!plan.empty) {
    if (plan.occupied)
      d.setTrackNotes(1, 0, [
        { start: 0, end: 16, key: 70, velocity: 91 },
        { start: 32, end: 55, key: 41, velocity: 72 },
      ]);
    else d.createTrack(1, 0);
    if (plan.channel != null)
      d.setTrackParams(1, 0, {
        ...d.songData().tracks[0].params,
        channel: plan.channel,
      });
    d.renameTrack(1, 0, "STEPS");
  }
  const bytes = Buffer.from(d.toBytes());
  d.close();
  return bytes;
}
function inputs(plan, scale) {
  const keys = [
    [-800, "keypress 18"],
    ...(plan.empty ? [[-665, "keypress 28"]] : []),
    [-510, "keydown 42"],
    [-480, "keypress 37"],
    [-450, "keyup 42"],
  ];
  for (const [at, command] of plan.commands || [])
    keys.push([
      at,
      command === "rest" ? "keypress 15" : "gate " + (command - 1) * scale,
    ]);
  const stream = Buffer.concat(
    (plan.notes || mono).flatMap((bytes) => [
      Buffer.from(bytes),
      Buffer.alloc(2920, 254),
    ]),
  );
  return { keys: JSON.stringify(keys), stream };
}
function track(bytes, n) {
  const at = bytes.readUInt32BE(1024 + 32 * 4);
  assert.ok(at);
  return bytes.subarray(at, at + 44 + n * 6);
}
async function compare(path, src, plan) {
  const d = await openSonDocument(src);
  const reference = readFileSync(join(path, "result.SON"));
  const expected = await openSonDocument(reference);
  try {
    const entry = new StepEntry(
      {
        doc: d,
        pattern: 1,
        track: 0,
        tick: 0,
        channel: 0,
        scale: d.eventSnapshot(1, 0).fileTickScale,
      },
      96,
      100,
    );
    const incoming = wire(join(path, "input.txt")).messages;
    const calls = incoming.map((m) => [
      (m.time * 8021247) / (224000 * 501),
      m.bytes,
    ]);
    assert.deepEqual(
      incoming.map((m) => m.bytes),
      plan.notes || mono,
    );
    for (const [, action] of calls
      .concat(plan.commands || [])
      .sort((a, b) => a[0] - b[0])) {
      if (action === "rest") entry.rest();
      else if (typeof action === "number") entry.configure(action, 100);
      else entry.midi(action[0], action[1], action[2] || 0);
    }
    const got = d.eventSnapshot(1, 0).events;
    // In this one fixture 3.21 saves the first four note records over
    // bytes 20..43 of the header. Verify that precise failure signature
    // separately. Never treat any other mismatched output as safe.
    if (plan.occupied) {
      const sc = entry.source.scale;
      const damaged = track(reference, 0).subarray(20).toString("hex");
      const signature =
        sc === 1
          ? "43901e00c70246901e00b70043901e0f010246901e100100"
          : "43901e00c70246901e00b70043901e1e010246901e200100";
      if (damaged === signature) {
        assert.deepEqual(track(Buffer.from(d.toBytes()), 0), track(src, 0));
        const original = await openSonDocument(src);
        try {
          const old = original.eventSnapshot(1, 0).events;
          assert.equal(got.length, old.length + 10);
          const row = (e) => [
            e.fileTick,
            e.status,
            e.data1,
            e.data2,
            e.channel,
          ];
          assert.deepEqual(
            got.filter((e) => e.channel === 0).map(row),
            old.map(row),
          );
          const notes = d.pianoRoll(1, 0).notes.filter((n) => n.channel !== 0);
          const step = sc === 1 ? 17 : 33;
          assert.deepEqual(
            notes.map((n) => [n.key, n.startFileTick, n.endFileTick]),
            [
              [60, 0],
              [64, 0],
              [67, 0],
              [62, step],
              [45, step * 2],
            ].map(([k, t]) => [k, t, t + 15 * sc]),
          );
        } finally {
          original.close();
        }
        return null;
      }
    }
    const want = expected.eventSnapshot(1, 0).events;
    const row = (e) => [e.fileTick, e.status, e.data1, e.data2, e.channel];
    assert.deepEqual(got.map(row), want.map(row));
    assert.deepEqual(
      track(Buffer.from(d.toBytes()), got.length),
      track(reference, want.length),
    );
    return got.length;
  } finally {
    expected.close();
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...names] = process.argv.slice(2);
  assert.ok(
    folder && ["record", "compare"].includes(cmd),
    "Use: node tools/oracle/step321.cjs DIR record|compare [name ...]",
  );
  const root = resolve(folder);
  if (cmd === "record") mkdirSync(root, { recursive: true });
  let preserved = 0;
  let count = 0,
    failed = 0,
    events = 0;
  for (const [name, plan] of Object.entries(plans))
    for (const scale of [1, 2]) {
      const id = name + "-" + scale;
      if (names.length && !names.includes(id) && !names.includes(name))
        continue;
      const dest = join(root, id),
        src = await source(plan, scale),
        { keys, stream } = inputs(plan, scale);
      const files = { ".SON": src, ".bin": stream, ".json": Buffer.from(keys) };
      if (cmd === "record") {
        for (const [suffix, b] of Object.entries(files))
          writeFileSync(dest + suffix, b, { flag: "wx" });
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            dest + ".SON",
            "--input",
            dest + ".bin",
            "--editor",
            dest + ".json",
            "--work",
            dest,
            "--seconds",
            "16",
            "--save-result",
          ],
          { stdio: ["ignore", "ignore", "inherit"] },
        );
      } else
        for (const [suffix, b] of Object.entries(files))
          assert.deepEqual(
            readFileSync(dest + suffix),
            b,
            id + " input changed",
          );
      try {
        const n = await compare(dest, src, plan);
        if (n === null) {
          console.log(
            id,
            "unsafe 3.21 header, verified original track preserved in web editor",
          );
          preserved++;
          continue;
        }
        count++;
        events += n;
        console.log(id, n + " matched");
      } catch (e) {
        failed++;
        console.error(id, "differs", e.message.slice(0, 380));
      }
    }
  console.log(
    count,
    "matches,",
    preserved,
    "preservation checks,",
    failed,
    "differences,",
    events,
    "saved events",
  );
  if (!(count + preserved) || failed) process.exitCode = 1;
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { plans, inputs, source, compare };
