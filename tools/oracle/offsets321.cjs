// All six Quantize Off paths on identical Atari saves, including the
// interpretation cards shown in the player's timing memory inspector.
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");
const {
  compareAttacks,
  timingPreviewCopy,
} = require("../../lib/notator/timing.ts");
const { block } = require("./buffer321.cjs");

function fields(track) {
  const attacks = [];
  let stored = 0;
  for (let i = 44; i < track.length; i += 6) {
    if (track[i] & 128) continue;
    if (((track.readUInt16BE(i + 4) >> 4) & 31) !== 16) stored++;
    if (track[i + 1] >> 4 === 9 && track[i + 4] >> 1)
      attacks.push([
        (track.readUInt32BE(i) & 0xfffff) - 7680,
        track[i],
        track[i + 5] & 15,
        track[i + 4] >> 1,
      ]);
  }
  return { attacks, stored };
}

async function main(dir) {
  const undo =
    readFileSync(join(dir, ".notator-oracle"), "utf8") === "Undo offsets";
  const counts = {
    cases: 0,
    compared: 0,
    records: 0,
    variants: [0, 0, 0, 0],
    distinctAttacks: 0,
    matchedUndo: 0,
    closer: 0,
    reachedUndo: 0,
  };
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".in.SON"))
    .sort()) {
    const data = readFileSync(join(dir, file));
    const slot = undo ? data.readUInt16BE(0x24) : 36;
    const pattern = (slot >> 4) - 1,
      track = slot & 15;
    const doc = await openSonDocument(data);
    doc.upgradeTo321();
    const before = Buffer.from(doc.toBytes());
    const versions = [],
      attacks = new Set(),
      scores = [];
    const cmd = {
      kind: "quantize",
      index: 10,
      mode: 1,
      range: doc.songFlags().captureRange,
      strength: Math.max(0, 100 - doc.songFlags().captureWeak),
    };
    const preview = doc.timingEdit(pattern, track, cmd);
    const { choices, stored, matchingNow, undoAttacks } = preview.memory;
    const now = fields(block(before, slot));
    assert.equal(stored.attacks + stored.releases + stored.other, now.stored);
    const other = undo ? fields(block(before, 2)).attacks : null;
    if (undo) {
      assert.equal(undoAttacks, other.length);
      assert.equal(matchingNow, compareAttacks(now.attacks, other).matches);
    }
    for (let mode = 0; mode < 6; mode++) {
      const reference = readFileSync(
        join(dir, file.replace(".in.SON", "-mode" + mode + ".SON")),
      );
      const expected = block(reference, slot);
      const call = { ...cmd, mode };
      const selected =
        mode === 1 ? preview : doc.timingEdit(pattern, track, call);
      const trial = choices.find((c) => c.mode === (mode < 3 ? 1 : mode));
      const saved = await timingPreviewCopy(
        doc,
        pattern,
        track,
        call,
        selected.revision,
      );
      assert.ok(
        expected.equals(block(Buffer.from(saved), slot)),
        file + " mode " + mode + " differs from 3.21",
      );
      const result = fields(expected);
      assert.deepEqual(selected.after, result.attacks);
      assert.equal(trial.remaining, result.stored);
      assert.deepEqual(selected.memory.choices, choices);
      const moved = { attacks: 0, releases: 0, other: 0 };
      let max = 0;
      for (const [, s, , , from, to, v] of selected.changes) {
        if (from === to) continue;
        max = Math.max(max, Math.abs(from - to));
        if (s === 9 && v) moved.attacks++;
        else if (s === 8 || s === 9) moved.releases++;
        else moved.other++;
      }
      assert.deepEqual(trial.changed, moved);
      assert.equal(
        trial.largest ? Math.abs(trial.largest[1] - trial.largest[2]) : 0,
        max,
      );
      if (undo) {
        const score = compareAttacks(result.attacks, other).matches;
        assert.equal(trial.matching, score);
        scores.push(score);
      }
      versions.push(expected);
      attacks.add(JSON.stringify(result.attacks));
      counts.compared++;
      counts.records += (expected.length - 44) / 6;
    }
    assert.ok(
      versions[0].equals(versions[1]) && versions[1].equals(versions[2]),
    );
    const distinct = versions.filter(
      (v, i) => versions.findIndex((w) => w.equals(v)) === i,
    ).length;
    counts.variants[distinct - 1]++;
    if (attacks.size > 1) counts.distinctAttacks++;
    if (undo) {
      const full = Math.max(now.attacks.length, other.length),
        best = Math.max(...scores);
      if (matchingNow === full) counts.matchedUndo++;
      else if (best > matchingNow) {
        counts.closer++;
        if (best === full) counts.reachedUndo++;
      }
    }
    assert.ok(before.equals(Buffer.from(doc.toBytes())));
    doc.close();
    counts.cases++;
  }
  assert.ok(counts.cases);
  console.log(JSON.stringify(counts));
}

main(process.argv[2]).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
