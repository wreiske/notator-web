// Verify all modes, including the ones a timing preview rules out. The
// expected list comes only from the two sets of actual Atari saves.
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");

async function check(source, work) {
  const undo =
    readFileSync(join(source, ".notator-oracle"), "utf8") === "Undo offsets";
  const files = readdirSync(source)
    .filter((v) => v.endsWith(".in.SON"))
    .sort();
  assert(files.length);
  const stats = {
    tracks: 0,
    compared: 0,
    records: 0,
    noMatch: 0,
    one: 0,
    many: 0,
    knownCommands: 0,
    sameModeBack: 0,
    byMode: [0, 0, 0, 0, 0, 0],
  };
  for (const file of files) {
    const data = readFileSync(join(source, file));
    const slot = undo ? data.readUInt16BE(0x24) : 36;
    const pattern = (slot >> 4) - 1,
      lane = slot & 15;
    const original = block(data, slot);
    const index = original[4];
    const doc = await openSonDocument(data);
    try {
      const flags = doc.songFlags();
      const cmd = {
        kind: "quantize",
        index: 10,
        mode: 1,
        range: flags.captureRange,
        strength: Math.max(0, 100 - flags.captureWeak),
      };
      const replay = doc.timingEdit(pattern, lane, cmd).memory.gridReplay;
      if (index >= 10 || original[8]) {
        assert.equal(replay, undefined, file);
        continue;
      }
      stats.tracks++;
      const modes = [];
      for (let mode = 0; mode < 6; mode++) {
        const id = file.replace(".in.SON", "-mode" + mode);
        const off = readFileSync(join(source, id + ".SON"));
        const reference = block(readFileSync(join(work, id + ".SON")), slot);
        assert.equal(
          readFileSync(join(work, id + ".sha256"), "utf8"),
          createHash("sha256").update(data).update(off).digest("hex"),
          id,
        );
        const before = await openSonDocument(off);
        try {
          const grid = { ...cmd, index, mode };
          const trial = before.timingEdit(pattern, lane, grid);
          before.timingEdit(pattern, lane, grid, trial.revision);
          const result = block(Buffer.from(before.toBytes()), slot);
          assert(result.equals(reference), "reapplied track " + id);
        } finally {
          before.close();
        }
        if (reference.equals(original)) {
          modes.push(mode);
          stats.byMode[mode]++;
        }
        stats.records += (reference.length - 44) / 6;
        stats.compared++;
      }
      assert.deepEqual(replay, { index, matches: modes }, file);
      if (!modes.length) stats.noMatch++;
      else if (modes.length === 1) stats.one++;
      else stats.many++;
      const m = file.match(/-quantize-\d+-(\d+)\.in\.SON$/);
      if (m) {
        stats.knownCommands++;
        if (modes.includes(Number(m[1]))) stats.sameModeBack++;
      }
    } finally {
      doc.close();
    }
  }
  console.log(stats);
}
void check(...process.argv.slice(2));
