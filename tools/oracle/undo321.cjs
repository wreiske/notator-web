// Reuse the original Track Undo service and the checked web download on
// every available local alternate. Ignore save stamps and scratch slot 1.
const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");

function compare(data, reference) {
  const first = Buffer.from(data);
  const second = Buffer.from(reference);
  for (const bytes of [first, second]) {
    for (const [start, end] of [
      [2, 4],
      [0x326, 0x327],
      [0x384, 0x388],
      [0x3d8, 0x3e0],
    ])
      bytes.fill(0, start, end);
    const scratch = bytes.readUInt32BE(0x404);
    assert.ok(scratch >= 0x1d40 && scratch + 50 === bytes.length);
    bytes.fill(0, scratch);
  }
  assert.ok(first.equals(second), "Saved .SON differs outside volatile fields");
}

async function main(dir) {
  const counts = {
    files: 0,
    saved: 0,
    both: 0,
    deleted: 0,
    played: 0,
    same: 0,
    samePitchAndVelocity: 0,
  };
  const notes = (lane, skipTick) =>
    lane
      .map(([tick, key, channel, velocity]) =>
        [skipTick ? 0 : tick, key, channel, velocity].join("/"),
      )
      .sort()
      .join(" ");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".in.SON"))) {
    const input = readFileSync(join(dir, f));
    const capture = (command) =>
      readFileSync(join(dir, f.replace(".in.SON", "." + command + ".SON")));
    const doc = await openSonDocument(input);
    const slot = input.readUInt16BE(0x24);
    const undo = capture("undo");
    const prior = doc.savedTake();
    assert.equal(doc.songData().hasSavedTake, !!prior);
    counts.files++;
    if (prior) {
      counts.saved++;
      assert.equal(prior.slot, slot);
      if (prior.saved.attacks.length) {
        counts.played++;
        if (prior.current.attacks.length) {
          counts.both++;
          if (
            notes(prior.current.attacks, false) ===
            notes(prior.saved.attacks, false)
          )
            counts.same++;
          else if (
            notes(prior.current.attacks, true) ===
            notes(prior.saved.attacks, true)
          )
            counts.samePitchAndVelocity++;
        }
        if (input.readUInt32BE(1024 + slot * 4) === input.readUInt32BE(1024))
          counts.deleted++;
      }
      compare(doc.savedTakeCopy(prior.revision), undo);
      assert.deepEqual(Buffer.from(doc.toBytes()), input);
    }
    assert.equal(doc.undoTrack(), slot);
    compare(doc.toBytes(), undo);
    assert.equal(doc.undoTrack(), slot);
    compare(doc.toBytes(), capture("redo"));
    assert.deepEqual(Buffer.from(doc.toBytes()), input);
    doc.close();
  }
  assert.ok(counts.files && counts.saved);
  console.log(counts);
}

main(process.argv[2]).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
