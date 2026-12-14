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
    system = [],
    backing = [],
    voices = [],
    attacks = [];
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
    if (header === 9 && raw >>> 9) {
      const voice = [
        track[i],
        raw & 15,
        track.subarray(i + 6, end).toString("hex"),
      ].join("/");
      voices.push(voice);
      attacks.push(words);
    } else if (header === 8 || header === 9) {
      voices.push("off/" + words);
    } else backing.push(words);
    i = end;
  }
  if (sorted && parts.length)
    return {
      parts: parts.sort().join(),
      order: JSON.stringify(order),
      system: system.join(),
      backing: backing.join(),
      voices: voices.sort().join(),
      attacks,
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

// Count unmatched attacks separately from the Rust sorted merge. The
// original may have changed the order of a chord without changing time.
function velocities(now, saved) {
  const a = inspect(now),
    b = inspect(saved);
  if (!a || !b || a.backing !== b.backing || a.voices !== b.voices) return 0;
  const left = new Map();
  for (const k of a.attacks) left.set(k, (left.get(k) ?? 0) + 1);
  let changed = 0;
  for (const k of b.attacks) {
    if (left.get(k)) left.set(k, left.get(k) - 1);
    else changed++;
  }
  return changed;
}

async function compare(input, backup, output, dynamics = false) {
  const d = await openSonDocument(input);
  try {
    const slot = backup ? 36 : input.readUInt16BE(0x24);
    const now = block(input, slot),
      saved = block(backup || input, backup ? slot : 2);
    const view = backup ? d.compareBackup(1, 4, backup) : d.savedTake();
    assert.equal(view.slot, slot);
    const result = expected(now, saved);
    assert.equal(view.timing, result);
    const changed = velocities(now, saved);
    assert.equal(view.velocityChanges ?? 0, changed);
    const download = () =>
      dynamics
        ? backup
          ? d.backupDynamicsCopy(1, 4, backup, view.revision)
          : d.savedDynamicsCopy(view.revision)
        : backup
          ? d.backupTimingCopy(1, 4, backup, view.revision)
          : d.savedTimingCopy(view.revision);
    let hash;
    if (
      dynamics ? changed : result === "available" || result === "offsetsOnly"
    ) {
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
        assert(!done.velocityChanges);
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
    return { result, changed, hash, records: (now.length - 44) / 6 };
  } finally {
    d.close();
  }
}

// check321.py verifies the conversion of each file. Separately compare
// the actual target and Undo track *before* and *after* Notator saves it.
function resaves(folder, backupDir, undoDir) {
  const manifest = JSON.parse(fs.readFileSync(join(folder, "manifest.json")));
  let backup = 0,
    undo = 0,
    records = 0,
    withUndo = 0;
  for (const [id, hash] of Object.entries(manifest)) {
    assert(/^\d{3}$/.test(id) && /^[0-9a-f]{64}$/.test(hash));
    const input = fs.readFileSync(join(folder, id + ".in.SON"));
    const output = fs.readFileSync(join(folder, id + ".out.SON"));
    assert.equal(createHash("sha256").update(input).digest("hex"), hash);
    const fromBackup = fs.existsSync(join(backupDir, hash + ".SON"));
    const fromUndo = fs.existsSync(join(undoDir, hash + ".SON"));
    assert(fromBackup || fromUndo, "Unknown timing copy");
    for (const slot of new Set([
      ...(fromBackup ? [36] : []),
      ...(fromUndo ? [input.readUInt16BE(0x24)] : []),
    ])) {
      const target = block(input, slot);
      assert(
        target.length > 44 && target.equals(block(output, slot)),
        "Changed target in " + id,
      );
      records += (target.length - 44) / 6;
    }
    const saved = block(input, 2);
    assert(saved.equals(block(output, 2)), "Changed Undo slot in " + id);
    if (saved.length > 44) withUndo++;
    if (fromBackup) backup++;
    if (fromUndo) undo++;
  }
  assert(backup + undo > 0);
  return {
    files: Object.keys(manifest).length,
    backup,
    undo,
    records,
    withUndo,
  };
}

async function main() {
  const dynamics = process.argv.includes("--dynamics");
  const [folder, kind, work, undo] = process.argv
    .slice(2)
    .filter((s) => s !== "--dynamics");
  if (kind === "resaves") {
    console.log(resaves(folder, work, undo));
    return;
  }
  assert(folder && ["undo", "backup"].includes(kind));
  let output;
  if (work) {
    output = resolve(work);
    fs.mkdirSync(output, { mode: 0o700 });
  }
  const summary = {},
    unique = new Set();
  let count = 0,
    eligible = 0,
    changes = 0,
    records = 0;
  for (const name of fs.readdirSync(folder).sort()) {
    if (!name.endsWith(".in.SON") || name.includes("-restore.")) continue;
    const orig = fs.readFileSync(join(folder, name));
    const [input, backup] =
      kind === "backup"
        ? [fs.readFileSync(join(folder, name.replace(".in.", ".out."))), orig]
        : [orig];
    const got = await compare(input, backup, output, dynamics);
    summary[got.result] = (summary[got.result] || 0) + 1;
    if (got.hash) {
      eligible++;
      changes += got.changed;
      unique.add(got.hash);
      records += got.records;
    }
    count++;
  }
  assert(count);
  console.log({
    kind,
    dynamics,
    count,
    summary,
    eligible,
    changes,
    records,
    distinct: unique.size,
  });
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { compare, expected, velocities };
