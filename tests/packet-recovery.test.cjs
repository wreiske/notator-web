const test = require("node:test");
const assert = require("node:assert/strict");
const {
  matrix,
  frames,
  choices,
  damage,
} = require("../tools/oracle/packet-recovery321.cjs");
const { input } = require("../tools/oracle/gs-voices321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");

test("Check all 31,760 damaged copies of the Atari GS, U-20 and packing inputs, with and without backups", async () => {
  assert.deepEqual(await matrix(), {
    gs: {
      songs: 128,
      frames: 528,
      split: 192,
      unique: 2560,
      ambiguous: 13104,
      unmatched: 0,
      backup: 15664,
      blocks: 17216,
    },
    u20: {
      songs: 128,
      frames: 596,
      split: 0,
      unique: 5436,
      ambiguous: 10084,
      unmatched: 0,
      backup: 15520,
      blocks: 17308,
    },
    layout: {
      songs: 288,
      frames: 576,
      split: 216,
      unique: 0,
      ambiguous: 0,
      unmatched: 576,
      backup: 576,
      blocks: 1152,
    },
  });
});

test("Check four bad counts in each frame together, block ambiguous answers and recheck the selection", async () => {
  const { bytes } = await input(0, 1);
  const groups = frames(bytes);
  const bad = groups
    .slice(0, 2)
    .flatMap((g) => g.filter((b) => b.block).slice(0, 4));
  const broken = damage(bytes, bad, 1);
  const d = await openSonDocument(broken);
  try {
    const r = d.packetRecovery(1, 0);
    const expected = groups
      .slice(0, 2)
      .flatMap((frame) =>
        choices(frame, frame.filter((b) => b.block).slice(0, 4)),
      );
    assert.equal(r.invalid, 8);
    assert.equal(r.ambiguous, 2);
    assert.equal(r.unmatched, 0);
    assert.deepEqual(
      r.examples.map((e) => e.choices),
      expected,
    );
    assert.throws(() => d.packetRecoveryCopy(1, 0, r.revision), /exactly one/);
    assert.equal(d.reassembleSysexStreams(1, 0).length, 0);
    const other = await input(0, 2);
    assert.throws(() => d.packetRecovery(1, 0, other.bytes), /resolution/);
    assert.throws(() => d.packetRecovery(1, 0, bytes.subarray(0, 10)));
    assert.throws(() => d.packetRecovery(1, 0, broken), /same events/);
    const b = d.packetRecovery(1, 0, bytes);
    assert(
      Buffer.from(d.packetRecoveryCopy(1, 0, b.revision, bytes)).equals(bytes),
    );
    assert.throws(() => d.packetRecoveryCopy(1, 0, b.revision), /changed/);
    assert(d.addSysexPacket(1, 0, 1000, [125, 17, 4, 3]) >= 0);
    assert.throws(
      () => d.packetRecoveryCopy(1, 0, b.revision, bytes),
      /same events/,
    );
    assert.equal(d.reassembleSysexStreams(1, 0).length, 0);
  } finally {
    d.close();
  }
});
