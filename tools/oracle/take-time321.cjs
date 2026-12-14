// Check timing recovery against raw Atari tracks. A complete file comparison
// keeps all unrelated bytes, including the source of the file's own Undo slot.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");

function inspect(track) {
  const parts = [],
    order = [],
    system = [];
  let sorted = true,
    last = -1;
  for (let i = 44; i < track.length;) {
    if (track[i] & 128) return;
    let end = i + 6;
    while (end < track.length && track[end] & 128) end += 6;
    const tick = track.readUInt32BE(i) & 0xfffff;
    sorted &&= tick >= last;
    last = tick;
    const header = track[i + 1] >> 4;
    const raw = track.readUInt16BE(i + 4);
    const words = [
      track[i],
      header,
      header >= 8 && header < 15 ? raw & 0xfe0f : raw,
      track.subarray(i + 6, end).toString("hex"),
    ].join("/");
    parts.push(words);
    order.push([tick, words]);
    if (header === 15) system.push(words);
    i = end;
  }
  if (sorted && parts.length)
    return {
      parts: parts.sort().join(),
      order: JSON.stringify(order),
      system: system.join(),
    };
}

function expected(now, saved) {
  const a = inspect(now),
    b = inspect(saved);
  if (!a || !b) return "unavailable";
  if (now.subarray(44).equals(saved.subarray(44))) return "same";
  if (a.parts !== b.parts || a.system !== b.system) return "differentEvents";
  return a.order === b.order ? "offsetsOnly" : "available";
}

async function compare(input, backup, output) {
  const d = await openSonDocument(input);
  try {
    const slot = backup ? 36 : input.readUInt16BE(0x24);
    const now = block(input, slot),
      saved = block(backup || input, backup ? slot : 2);
    const view = backup ? d.compareBackup(1, 4, backup) : d.savedTake();
    assert.equal(view.slot, slot);
    const result = expected(now, saved);
    assert.equal(view.timing, result);
    const download = () =>
      backup
        ? d.backupTimingCopy(1, 4, backup, view.revision)
        : d.savedTimingCopy(view.revision);
    let hash;
    if (result === "available" || result === "offsetsOnly") {
      const wanted = Buffer.from(input);
      const dst = block(wanted, slot);
      dst[4] = saved[4];
      dst[8] = saved[8];
      assert.equal(dst.length, saved.length);
      saved.copy(dst, 44, 44);
      const got = Buffer.from(download());
      assert(got.equals(wanted), "download changed other data");
      const copy = await openSonDocument(got);
      try {
        const done = backup
          ? copy.compareBackup(1, 4, backup)
          : copy.savedTake();
        assert.equal(done.timing, "same");
      } finally {
        copy.close();
      }
      hash = createHash("sha256").update(got).digest("hex");
      if (output) {
        const file = join(output, hash + ".SON");
        if (fs.existsSync(file)) assert(fs.readFileSync(file).equals(got));
        else fs.writeFileSync(file, got, { flag: "wx", mode: 0o600 });
      }
    } else {
      assert.throws(download, /matching events/);
    }
    assert(Buffer.from(d.toBytes()).equals(input), "open file changed");
    return { result, hash, records: (now.length - 44) / 6 };
  } finally {
    d.close();
  }
}

async function main() {
  const [folder, kind, work] = process.argv.slice(2);
  assert(folder && ["undo", "backup"].includes(kind));
  let output;
  if (work) {
    output = resolve(work);
    fs.mkdirSync(output, { mode: 0o700 });
  }
  const summary = {},
    unique = new Set();
  let count = 0,
    records = 0;
  for (const name of fs.readdirSync(folder).sort()) {
    if (!name.endsWith(".in.SON") || name.includes("-restore.")) continue;
    const orig = fs.readFileSync(join(folder, name));
    const [input, backup] =
      kind === "backup"
        ? [fs.readFileSync(join(folder, name.replace(".in.", ".out."))), orig]
        : [orig];
    const got = await compare(input, backup, output);
    summary[got.result] = (summary[got.result] || 0) + 1;
    if (got.hash) {
      unique.add(got.hash);
      records += got.records;
    }
    count++;
  }
  assert(count);
  console.log({ kind, count, summary, records, distinct: unique.size });
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { compare, expected };
