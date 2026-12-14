// Reopen the actual clean copies in 3.21. All private songs and captures
// stay in a local scratch directory. Compare the target and the new grid.
const assert = require("node:assert/strict");
const {
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");

async function main([source, work, mode]) {
  if (!source || !work || !["record", "compare"].includes(mode))
    throw new Error(
      "Usage: template321.cjs resave-dir scratch-dir record|compare",
    );
  const dir = resolve(work);
  const runner =
    process.env.NOTATOR321_RUNNER ||
    join(__dirname, "../../st/hatari_work/run_321_fn.py");
  if (mode === "record") {
    mkdirSync(dir, { recursive: true });
    assert.equal(
      readdirSync(dir).length,
      0,
      "Use an empty directory for captures.",
    );
  }
  const counts = {
    songs: 0,
    tracks: 0,
    flagged: 0,
    atOrBeforeBarOne: 0,
    unavailable: 0,
    edits: 0,
    records: 0,
  };
  for (const file of readdirSync(source)
    .sort()
    .filter((name) => name.endsWith(".out.SON"))) {
    const doc = await openSonDocument(readFileSync(join(source, file)));
    const before = doc.toBytes().slice();
    counts.songs++;
    for (const p of doc.songData().patterns) {
      if (!p.index) continue;
      for (const t of p.tracks) {
        if (t.params.ghostOf || t.trackIndex >= 16) continue;
        counts.tracks++;
        const entry = {
          pattern: p.index,
          track: t.trackIndex,
          range: 96,
          dynamic: 11,
          strength: 82,
        };
        const risk = doc.grooveTemplateRisk(entry);
        if (!risk) continue;
        counts.flagged++;
        if (risk.firstTick <= 0) counts.atOrBeforeBarOne++;
        if (!risk.freePattern) {
          counts.unavailable++;
          continue;
        }
        const bytes = Buffer.from(doc.cleanGrooveCopy(0, entry));
        const slot = 16 + 16 * entry.pattern + entry.track;
        const template = 16 + 16 * risk.freePattern;
        assert.deepEqual(doc.toBytes(), before);
        assert.deepEqual(block(bytes, slot), block(Buffer.from(before), slot));
        // Dynamic reads GROOVE on entry, as if User 1 were selected.
        bytes[bytes.readUInt32BE(1024 + slot * 4) + 8] = 1;
        const prefix = join(dir, String(counts.flagged));
        const input = prefix + ".SON";
        if (mode === "record") writeFileSync(input, bytes, { flag: "wx" });
        else assert.deepEqual(readFileSync(input), bytes);
        for (const [command, call] of [
          [
            "grooveTrack",
            ["C:0x323ca", "--stack", "w:" + slot, "--stack", "w:1"],
          ],
          [
            "dynamicTrack",
            [
              "C:0x3231e",
              "--skip",
              "C:0x32322,C:0x32328," + slot,
              "--skip",
              "C:0x32382,C:0x32388," + slot,
            ],
          ],
        ]) {
          const output = prefix + "-" + command + ".SON";
          if (mode === "record")
            execFileSync(
              "python3",
              ["-B", runner, input, output, "--fn", ...call],
              { timeout: 200000 },
            );
          const next = await openSonDocument(bytes);
          assert.equal(
            next.grooveTemplateRisk(next.userGrooves()[0]),
            undefined,
          );
          assert.deepEqual(
            next.userGrooves().slice(1),
            doc.userGrooves().slice(1),
          );
          next.upgradeTo321();
          next[command](entry.pattern, entry.track, 1);
          const expected = readFileSync(output);
          const actual = Buffer.from(next.toBytes());
          for (const address of [template, slot])
            assert.deepEqual(
              block(actual, address),
              block(expected, address),
              counts.flagged + " " + command,
            );
          counts.records += (block(actual, slot).length - 44) / 6;
          counts.edits++;
          next.close();
        }
      }
    }
    doc.close();
  }
  assert.ok(counts.edits, "No qualifying templates found.");
  console.log(JSON.stringify(counts));
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
