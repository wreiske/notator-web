// Compare each complete Atari MIDI log before breaking any counts. All
// damage and recovery occurs on isolated memory copies, with no ports.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { frames, packet, damage } = require("./packet-recovery321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { readTransferCapture } = require("../../lib/midi/transfer-bytes.ts");

function wire(groups) {
  return Buffer.from(
    groups.flatMap((g) => [240, ...packet(g, new Map()), 247]),
  );
}

function counts() {
  return {
    tracks: 0,
    bytes: 0,
    frames: 0,
    joined: 0,
    skipped: 0,
    blocks: 0,
    restored: 0,
    ambiguous: 0,
    backup: 0,
    rejected: 0,
    allBlocks: 0,
  };
}

async function check(bytes, capture, sums) {
  const groups = frames(bytes);
  const expected = wire(groups);
  const ext = groups.flat().filter((x) => x.block);
  assert(ext.length);
  const full = capture.equals(expected);
  sums.tracks++;
  sums.bytes += capture.length;
  if (!full) sums.skipped++;
  else {
    sums.frames += groups.length;
    sums.joined += groups.filter(
      (g) => g.filter((b) => !b.block).length > 1,
    ).length;
  }
  // Repair every block, alternating blocks, and a block on each end.
  for (const [n, bad] of [
    ext,
    ext.filter((_, i) => i % 2 === 0),
    ext.filter((_, i) => i === 0 || i === ext.length - 1),
  ].entries()) {
    const copy = damage(bytes, bad, n);
    const d = await openSonDocument(copy);
    try {
      const inspect = (data) => d.packetRecovery(1, 0, data, "capture");
      if (!full) {
        assert.throws(() => inspect(capture), /capture must contain/);
        sums.rejected++;
        continue;
      }
      const r = inspect(capture);
      assert.equal(r.source, "capture");
      assert.equal(r.invalid, bad.length);
      assert.equal(r.unmatched, 0);
      r.examples.forEach((e, i) => {
        assert.equal(e.eventIndex, bad[i].eventIndex);
        assert.equal(e.block, bad[i].block);
        assert(e.choices.includes(bad[i].length));
      });
      sums.blocks += bad.length;
      const save = () =>
        d.packetRecoveryCopy(1, 0, r.revision, capture, "capture");
      if (r.ambiguous) {
        assert.throws(save, /exactly one length/);
        sums.ambiguous++;
        const alt = d.packetRecovery(1, 0, bytes);
        assert(
          Buffer.from(d.packetRecoveryCopy(1, 0, alt.revision, bytes)).equals(
            bytes,
          ),
        );
        sums.backup++;
      } else {
        assert(Buffer.from(save()).equals(bytes));
        if (n === 0) sums.allBlocks++;
        sums.restored++;
      }
      // These alterations affect framing or the first lead, all fixed.
      const changed = Buffer.from(capture);
      changed[1] ^= 1;
      assert.throws(() => inspect(changed), /capture must contain/);
      assert.throws(
        () => inspect(capture.subarray(0, -1)),
        /capture must contain/,
      );
      assert.throws(
        () => inspect(Buffer.concat([capture, Buffer.from([247])])),
        /capture must contain/,
      );
      sums.rejected += 3;
      assert(Buffer.from(d.toBytes()).equals(copy));
    } finally {
      d.close();
    }
  }
  return full;
}

// Delimit by probe ID and length so the evidence also checks which song
// produced each message, including the two missing mode changes.
function hashTrack(hash, file, capture) {
  hash.update(`${file} ${capture.length}\n`).update(capture);
}

async function compare(dirs) {
  const total = counts();
  for (const dir of dirs) {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".SON"))
      .sort();
    assert(files.length);
    const sums = counts();
    const hash = createHash("sha256");
    for (const file of files) {
      const song = readFileSync(join(dir, file));
      const log = readFileSync(join(dir, file.slice(0, -4), "midi.txt"));
      const capture = Buffer.from(readTransferCapture(log, true, true));
      hashTrack(hash, file, capture);
      const full = await check(song, capture, sums);
      // Both high-resolution M1 whole-bank overloads drop messages.
      if (!full) {
        assert(file === "2-66.SON" || file === "2-67.SON", file);
        const packets = frames(song);
        assert.equal(wire(packets.splice(-1)).length, 8);
        assert(capture.equals(wire(packets)));
      }
    }
    for (const key in total) total[key] += sums[key];
    console.log(JSON.stringify({ ...sums, sha256: hash.digest("hex") }));
  }
  console.log(JSON.stringify(total));
}
module.exports = { counts, wire, check, hashTrack };
if (require.main === module) void compare(process.argv.slice(2));
