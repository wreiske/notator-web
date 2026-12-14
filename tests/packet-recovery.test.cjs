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

test("K1 programs and banks have independent sizes and checksums across a continuation", async () => {
  const { song } = require("../tools/oracle/launch321.cjs");
  const { verify } = require("../tools/oracle/packet-recovery321.cjs");
  const { choices: k1Choices } = require("../tools/oracle/k1-recovery321.cjs");
  const stats = { unique: 0, ambiguous: 0, unmatched: 0, backup: 0, blocks: 0 };
  for (const base of [0, 32, 64]) {
    for (const bank of [false, true]) {
      const d = await openSonDocument(await song(60, 1, 0));
      try {
        const width = base === 64 ? 76 : 88;
        const data = [64, 15, bank ? 33 : 32, 0, 3, 1, base];
        for (let n = 0; n < (bank ? 32 : 1); n++) {
          const patch = new Array(width - 1).fill(0);
          patch[0] = n + 32;
          patch[10] = n + 64;
          data.push(...patch, patch.reduce((a, b) => a + b, 165) % 128);
        }
        d.createTrack(1, 0);
        assert(d.addSysexPacket(1, 0, 0, data.slice(0, 3)) >= 0);
        assert(
          d.addSysexHandshake(1, 0, 2, {
            kind: "waitBytesContinue",
            count: 0,
          }) >= 0,
        );
        assert(d.addSysexPacket(1, 0, 4, data.slice(3)) >= 0);
        const bytes = Buffer.from(d.toBytes());
        const [frame] = frames(bytes),
          parts = frame.filter((item) => item.block);
        for (const bad of [
          parts.slice(0, 4),
          parts.slice(-4),
          [parts[0], parts[1], parts.at(-2), parts.at(-1)],
        ]) {
          const expected = k1Choices(frame, bad);
          assert(expected.every((c, i) => c.includes(bad[i].length)));
          await verify(bytes, bad, Number(bank), expected, stats);
        }
      } finally {
        d.close();
      }
    }
  }
  assert.equal(stats.backup, 18);
  assert.equal(stats.unmatched, 0);
  assert(stats.unique > 0);
});
