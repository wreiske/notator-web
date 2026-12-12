// Drive the original Fast Transform and Fast Delete/Keep shortcuts.
const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { track } = require("./input321.cjs");
const cases = {};
for (const [name, status] of Object.entries({
  note: 9,
  pressure: 10,
  cc: 11,
  program: 12,
  channel: 13,
  wheel: 14,
})) {
  const fields =
    status === 9
      ? ["channel", "data1", "data2", "length"]
      : ["channel", "data1", "data2"];
  for (const column of fields)
    for (const action of ["next", "all", "increment"]) {
      cases[name + "-" + column + "-" + action] = { status, column, action };
    }
  for (const action of ["delete", "keep"])
    cases[name + "-" + action] = { status, column: "channel", action };
}
for (const action of ["delete", "keep"]) {
  cases["puser-" + action] = { status: 7, column: "channel", action };
}
for (const [key, value] of Object.entries(cases)) {
  if (
    (value.status === 9 || value.status === 11) &&
    value.action !== "increment"
  ) {
    cases[key + "-hi"] = { ...value, hi: true };
  }
}
async function source(plan) {
  const d = await newSonDocument();
  if (plan.hi) d.setHiRes1536(true);
  d.setArrangeMode(false);
  d.setSongFlags({ ...d.songFlags(), midiRemoteControl: false });
  d.createTrack(1, 0);
  d.renameTrack(1, 0, "FAST");
  const { status } = plan;
  const r = d.pianoRoll(1, 0);
  const attacks = [60, 62, 60, 69, 45];
  d.applyPianoRoll(
    1,
    0,
    r,
    attacks.map((key, i) => ({
      key,
      startFileTick: (status === 9 ? 0 : 35) + i * 120,
      endFileTick: (status === 9 ? 0 : 35) + i * 120 + [55, 31, 36, 120, 47][i],
      channel: [2, 1, 4, 7, 5][i],
      velocity: [84, 113, 72, 60, 100][i],
      viaNoteOn: i % 2 === 1,
      releaseVelocity: i % 2 ? 0 : 28 + i,
    })),
  );
  const other = status === 9 ? 11 : status;
  const values = status === 7 ? [7, 8, 7, 5, 9] : [7, 33, 7, 64, 38];
  values.forEach((v, i) =>
    d.insertEvent(
      1,
      0,
      other,
      (status === 9 ? 11 : 0) + i * 120,
      v,
      51 + i,
      2 + i,
    ),
  );
  if (status !== 9) d.insertEvent(1, 0, other === 11 ? 13 : 11, 84, 70, 81, 4);
  const bytes = Buffer.from(d.toBytes());
  d.close();
  return bytes;
}
function keys(plan) {
  const { action, column } = plan;
  const right = { channel: 2, data1: 3, data2: 4, length: 5 }[column];
  const shift = action !== "next",
    alt = action === "keep" || action === "increment";
  const steps = ["keypress 37", ...Array(right).fill("keypress 77")];
  if (shift) steps.push("keydown 42");
  if (alt) steps.push("keydown 56");
  steps.push(
    "capture",
    "keypress " + (["delete", "keep"].includes(action) ? 83 : 20),
  );
  if (alt) steps.push("keyup 56");
  if (shift) steps.push("keyup 42");
  return Buffer.from(
    JSON.stringify([
      [-1080, "keypress 18"],
      ...steps.map((s, i) => [-960 + 38 * i, s]),
      [45, "capture"],
    ]),
  );
}
async function apply(plan) {
  const d = await openSonDocument(await source(plan));
  try {
    const snapshot = d.eventSnapshot(1, 0);
    const index = d.applyEventEdit(1, 0, snapshot, {
      kind: "fast",
      index: 0,
      field: plan.column,
      action: plan.action === "increment" ? "all" : plan.action,
    });
    const bytes = track(Buffer.from(d.toBytes()));
    return { bytes, index, events: d.eventSnapshot(1, 0).events.length };
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...names] = process.argv.slice(2);
  assert.ok(folder && ["record", "compare"].includes(cmd));
  const root = resolve(folder);
  if (cmd === "record") mkdirSync(root, { recursive: true });
  let events = 0,
    fail = 0,
    tracks = 0;
  for (const name of names.length ? names : Object.keys(cases)) {
    const plan = cases[name],
      dir = join(root, name);
    for (const [ext, bytes] of [
      [".SON", await source(plan)],
      [".bin", Buffer.alloc(300, 254)],
      [".json", keys(plan)],
    ]) {
      if (cmd === "record") writeFileSync(dir + ext, bytes, { flag: "wx" });
      else assert.deepEqual(readFileSync(dir + ext), bytes);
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
          "6",
          "--save-result",
        ],
        { stdio: "pipe" },
      );
    const expected = track(readFileSync(join(dir, "result.SON")));
    const result = await apply(plan);
    tracks++;
    events += result.events;
    if (!expected.equals(result.bytes)) {
      const at = expected.findIndex((v, i) => v !== result.bytes[i]);
      console.error(
        name,
        at,
        expected.length,
        result.bytes.length,
        expected.subarray(at, at + 9).toString("hex"),
        result.bytes.subarray(at, at + 9).toString("hex"),
      );
      fail++;
    }
  }
  console.log(
    tracks,
    "Fast Transform/Keep/Delete tracks,",
    events,
    "events,",
    fail,
    "differences",
  );
  if (fail) process.exitCode = 1;
}
if (require.main === module)
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
module.exports = { cases, source, keys, track, apply };
