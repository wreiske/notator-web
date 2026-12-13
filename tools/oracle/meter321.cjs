// Exercise the main signature box and compare the resulting 3.21 saves.
// File order matters, including when a later event snaps backwards.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { song } = require("./staff321.cjs");
const { plan } = require("./gesture321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");

const jobs = {};
const meters = [4, 6, 8, 12, 16, 24, 32, 48, 2];
for (const idx of meters.keys()) {
  jobs["orig" + idx] = { idx, steps: [], actions: "" };
  for (const [mode, key] of [
    ["add", "l L"],
    ["sub", "r R"],
    ["sh", "d42 l L u42"],
  ]) {
    const to = (
      mode === "sub" ? [8, 0, 0, 2, 2, 4, 4, 6, 6] : [2, 2, 4, 4, 6, 6, 8, 8, 0]
    )[idx];
    jobs[mode + idx] = {
      idx,
      steps: [meters[to]],
      actions: "l L @36 " + key + " @38 320,135",
    };
  }
}
for (const high of [false, true]) {
  const suffix = high ? "h" : "s";
  for (let k = 0; k <= 6; k++)
    for (const changes of [false, true]) {
      jobs["jump" + k + suffix + (changes ? "ch" : "")] = {
        high,
        changes,
        steps: [8, 16, 32, 2, 4, 8].slice(0, k),
        actions: "l L @36 " + "l L @32 ".repeat(k) + "320,135",
      };
    }
  for (const n of [8, 9, 10, 16, 17, 19, 20, 21, 30])
    for (const [op, den] of [
      ["dec", 2],
      ["inc", 8],
    ]) {
      jobs[(n === 16 ? "pair" : "wide") + n + suffix + op] = {
        high,
        changes: true,
        wide: n,
        steps: [den],
        actions: "l L @35 " + (op === "dec" ? "r R" : "l L") + " @45 320,134",
      };
    }
  for (const count of [0, 1, 96, 384, 768, 769, 1536, 3072, 32767])
    for (const op of ["less", "more", "same"]) {
      const key = op === "same" ? "" : op === "more" ? "r R @45 " : "l L @45 ";
      jobs["count" + count + suffix + op] = {
        high,
        count,
        steps: !key ? [] : [op === "more" ? 2 : 8],
        actions: "l L @35 " + key + "320,134",
      };
    }
  for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25])
    for (const group of ["short", "full", "even"]) {
      // Let the duplicate meter in the high resolution opening finish loading.
      const slow = n === 3 && high && group === "even";
      const name = (slow ? "sredo" : "") + "hit" + n + suffix + group;
      jobs[name] = {
        high,
        n,
        group,
        slow,
        steps: [2],
        actions: slow ? "l L @138 r R @65 320,134" : "l L @35 r R @45 320,134",
      };
    }
}

async function input({ high, count, idx = 0, n = 4, group, changes, wide }) {
  const d = await song({
    dpi: 180,
    width: 1144,
    height: 1304,
    bars: 4,
    gaps: [65],
    flags: [0],
    seq: [65],
  });
  try {
    if (high) d.setHiRes1536(true);
    if (changes) {
      assert(d.changeMeter(1536, 3, 4));
      assert(d.changeMeter(3264, 6, 8));
      if (wide) assert(d.setTimeSignature(wide, 4));
    }
    if (group) {
      assert(d.setTimeSignature(n, 4));
      const first = n * 192 * (group === "even" ? 2 : 1);
      const edits = [
        [first, 3, 4],
        [first + 576, 6, 8],
      ];
      if (group !== "short")
        edits.push(
          [first + 1152, 5, 8],
          [first + 1632, 7, 16],
          [first + 1968, 3, 8],
        );
      for (const op of edits) assert(d.changeMeter(...op));
    }
    if (count != null)
      d.setTransport({
        ...d.songData().transport,
        cycle: true,
        leftLocator: high ? 53.5 : 53,
        rightLocator: high ? 3027.5 : 3027,
      });
    const b = Buffer.from(d.toBytes());
    // Some input headers disagree with the active meter at bar one.
    if (wide) b.writeUInt16BE(wide, 28);
    b.writeUInt16BE(idx, 30);
    b.writeUInt16BE(count ?? (high ? 1536 : 768), 34);
    return b;
  } finally {
    d.close();
  }
}

function records(b) {
  const offset = b.readUInt32BE(1024 + 4 * 15);
  if (offset === b.readUInt32BE(1024)) return Buffer.alloc(0);
  const start = offset + 44;
  let end = start;
  while (end + 6 <= b.length && b.readUInt32BE(end) !== 0x7fffffff) end += 6;
  assert.equal(b.readUInt32BE(end), 0x7fffffff);
  return b.subarray(start, end);
}
async function check(dir, key, capture) {
  const p = jobs[key],
    path = join(dir, key);
  assert(p, key);
  const actions = (
    "28 @" +
    (p.slow ? 380 : 110) +
    " 374,59 @30 c @55 " +
    p.actions +
    " @130 c @871 90,8 @48 90,42 @37 l L"
  ).replaceAll(/ +/g, " ");
  const src = await input(p);
  const files = {
    SON: src,
    bin: Buffer.alloc(180, 254),
    json: Buffer.from(plan({ actions, capture: false })),
  };
  for (const [ext, bytes] of Object.entries(files)) {
    const filename = path + "." + ext;
    if (capture) writeFileSync(filename, bytes, { flag: "wx" });
    else
      assert(
        readFileSync(filename).equals(bytes),
        "Changed meter input " + filename,
      );
  }
  if (capture) {
    await exec("python3", [
      "-B",
      join(__dirname, "midi321.py"),
      path + ".SON",
      "--work",
      path,
      "--editor",
      path + ".json",
      "--input",
      path + ".bin",
      "--seconds",
      p.slow ? "24" : "14",
      "--save-result",
    ]);
  }
  const ref = readFileSync(join(path, "result.SON"));
  const d = await openSonDocument(src);
  try {
    assert.equal(d.songData().timeSignature[1], meters[p.idx ?? 0], key);
    const n = d.songData().timeSignature[0];
    for (const den of p.steps) assert(d.setTimeSignature(n, den));
    const b = Buffer.from(d.toBytes());
    for (const [start, end] of [
      [28, 32],
      [34, 36],
      [0x388, 0x38c],
      [0x3b0, 0x3b4],
    ])
      assert.deepEqual(
        b.subarray(start, end),
        ref.subarray(start, end),
        key + " offset " + start,
      );
    assert.deepEqual(records(b), records(ref), key);
    return records(b).length / 12;
  } finally {
    d.close();
  }
}

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  if (mode === "record") mkdirSync(dir, { recursive: true });
  const keys = names.length ? names : Object.keys(jobs);
  let total = 0;
  for (const key of keys) total += await check(dir, key, mode === "record");
  console.log({ saves: keys.length, records: total });
}
if (require.main === module) void main();
module.exports = { jobs, check };
