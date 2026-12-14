// Compare the two-way suggestions with independently saved Notator output.
// The source filenames below are synthetic case numbers or archive indexes.
const fs = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");

function commandKey(cmd) {
  switch (cmd.kind) {
    case "quantize":
      return "q" + cmd.index + "m" + cmd.mode;
    case "adaptive":
      return "q" + cmd.index + "m1";
    case "groove":
      return "g" + cmd.index;
    default:
      return cmd.kind;
  }
}
function same(a, b) {
  return (
    a[4] === b[4] && a[8] === b[8] && a.subarray(44).equals(b.subarray(44))
  );
}
async function run(bytes, slot, op, reference) {
  const doc = await openSonDocument(bytes);
  try {
    const p = Math.floor(slot / 16) - 1,
      t = slot % 16;
    const q = op.match(/^q(\d+)m(\d)$/);
    if (q) doc.quantizeTrack(p, t, +q[1], +q[2]);
    else if (op[0] === "g") doc.grooveTrack(p, t, +op.slice(1));
    else if (op === "dynamic")
      doc.dynamicTrack(
        p,
        t,
        block(bytes, slot).readInt8(8) || block(reference, slot).readInt8(8),
      );
    else {
      assert.equal(op, "fix");
      const fix = { kind: "fix" };
      const prev = doc.timingEdit(p, t, fix);
      doc.timingEdit(p, t, fix, prev.revision);
    }
    return block(Buffer.from(doc.toBytes()), slot);
  } finally {
    doc.close();
  }
}
function entries(root) {
  const files = new Map();
  for (const row of fs
    .readFileSync(join(root, "cases.txt"), "utf8")
    .trim()
    .split("\n")) {
    const [name, slot, side, op, file, hash] = row.split(" ");
    if (!files.has(name))
      files.set(name, {
        slot: Number(slot),
        data: [null, null],
        checks: [[], []],
      });
    const pair = files.get(name);
    if (!pair.data[side]) {
      const src = fs.readFileSync(join(root, file + ".SON"));
      assert.equal(createHash("sha256").update(src).digest("hex"), file);
      pair.data[side] = src;
    }
    pair.checks[side].push([op, hash]);
  }
  return files;
}
function total(map, key) {
  map[key] = (map[key] || 0) + 1;
}
async function compare(root, kind, mode = "compare") {
  const files = entries(root);
  const distinct = new Set(),
    totals = {},
    directions = {},
    live = {},
    known = {};
  let pairs = 0,
    trials = 0,
    edits = 0,
    matches = 0,
    records = 0,
    different = 0;
  for (const [name, { slot, data, checks }] of files) {
    const [backup, input] = data;
    const doc = await openSonDocument(input);
    const path = (hash) => join(root, hash + ".out.SON");
    try {
      const report =
        kind === "undo" ? doc.savedTake() : doc.compareBackup(1, 4, backup);
      assert.equal(report.slot, slot);
      if (kind === "undo")
        assert(Buffer.from(doc.savedTakeCopy(report.revision)).equals(backup));
      const replay = report.replay;
      if (
        mode === "progress" &&
        checks.flat().some(([, k]) => !fs.existsSync(path(k)))
      )
        continue;
      const predicted = [replay?.toCurrent, replay?.toSaved].map(
        (t) => t?.matches.map(commandKey) ?? [],
      );
      const dir = predicted.map((a) => (a.length > 0 ? 1 : 0)).join("");
      total(directions, !replay ? "noCheck" : dir);
      if (replay) {
        const type = kind === "undo" ? report.timing : name.split("-")[2];
        total(live, type + "_" + dir);
        if (kind === "backup") {
          const [, index, mode] = name.match(
            /^\d+-\d+-\w+-(-?\d+)-(\d+)\.in\.SON$/,
          );
          const command =
            type === "quantize"
              ? "q" + index + "m" + mode
              : type === "adaptive" || type === "custom"
                ? "q" + index + "m1"
                : type === "groove"
                  ? "g" + index
                  : type;
          const answers = predicted[0];
          if (type === "humanize")
            total(known, "random_" + (answers.join("_") || "none"));
          else {
            assert(
              answers.includes(command),
              name + " missing recorded command",
            );
            total(known, answers.length === 1 ? "sole" : "several");
          }
        }
      }
      pairs++;
      if (mode !== "preview")
        for (const [side, ops] of checks.entries()) {
          const actual = [];
          for (const [op, k] of ops) {
            const originally = block(fs.readFileSync(path(k)), slot);
            if (!distinct.has(k)) {
              const bytes = await run(data[side], slot, op, data[1 - side]);
              assert(
                bytes.equals(originally),
                name + " " + side + " " + op + " changed track data",
              );
              total(
                totals,
                op === "fix" || op === "dynamic"
                  ? op
                  : op.startsWith("g")
                    ? "groove"
                    : +op.slice(1, -2) > 10
                      ? "adaptive"
                      : "quantize",
              );
              distinct.add(k);
              records += (originally.length - 44) / 6;
            }
            if (same(originally, block(data[1 - side], slot))) actual.push(op);
            edits++;
          }
          if (replay) {
            assert.deepEqual(predicted[side], actual, name + " " + side);
            matches += actual.length;
            trials += ops.length;
            assert.equal(
              (side ? replay.toSaved : replay.toCurrent).tried,
              ops.length,
            );
          } else if (
            actual.length &&
            !same(block(data[0], slot), block(data[1], slot))
          ) {
            different++;
            console.error(name, side, "skipped", actual);
          }
        }
      assert(Buffer.from(doc.toBytes()).equals(input));
    } finally {
      doc.close();
    }
  }
  console.log({
    pairs,
    edits,
    distinct: distinct.size,
    records,
    trials,
    matches,
    different,
    directions,
    known,
    totals,
    live,
  });
  assert.equal(different, 0);
}
if (require.main === module) {
  const [root, kind, mode = "compare"] = process.argv.slice(2);
  assert(
    ["backup", "undo"].includes(kind) &&
      ["compare", "progress", "preview"].includes(mode),
  );
  void compare(root, kind, mode);
}
module.exports = { commandKey, run, compare };
