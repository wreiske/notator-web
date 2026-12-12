const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { fixture, cases } = require("../tools/oracle/pickup321.cjs");
const {
  openSonDocument,
  playback,
  sequence,
} = require("../tools/oracle/midi-corpus.cjs");
const { verify } = require("../tools/oracle/ports.cjs");
const { TempoClock } = require("../lib/playback/tempo-clock.ts");

// Digests from the original ST wire files. Each item is [FA ... FC,
// number of F8 bytes, [[MIDI bytes],...]], after removing the terminal
// 16 all-notes-off messages (compared separately by midi-corpus.cjs).
for (const [busy, expected] of [
  [false, "53c9e92d545343641147d5a2ad37824aa4168944bbdb6022184885d316ae7a92"],
  [true, "7db2e0e064fa7643c35390b791e3ec1f40d0b89fd7e47c97d83a99f512325a92"],
]) {
  test(
    busy
      ? "3.21 starts 48 busy tracks at their stored cuts and delays"
      : "3.21 plays 84 pickups, silent launch bars, controller packets and tempo changes",
    async () => {
      const actual = [];
      for (const { mode, scale, tick } of cases(busy)) {
        const bytes = await fixture(scale, tick, mode);
        const d = await openSonDocument(bytes);
        try {
          const song = d.songData();
          const { start, end } = sequence(song, d);
          const bar = mode === "waltz" || mode === "six" ? 576 : 768;
          assert.equal(start, Math.floor(tick / scale / bar) * bar);
          assert.equal(song.fileTickScale, scale);
          assert.equal(song.arrangement[0].tickPosition, tick / scale);
          assert.equal(song.arrangement[0].chains[0].startTick, tick / scale);
          const result = await playback(d, song, start, end);
          assert.equal(result.late, 0);
          assert.deepEqual(result.spp, []);
          assert.deepEqual(result.transport, [250, 252]);
          assert.equal(result.clocks.length, end / 8 + 1);
          if (start < 0) assert.ok(result.clocks[0] > 0);
          actual.push([
            result.transport,
            result.clocks.length,
            result.messages.map((e) => e.bytes),
          ]);
          if (mode === "controls" && tick === -768 * scale) {
            assert.deepEqual(
              result.messages.slice(0, 3).map((e) => e.bytes),
              [
                [192, 5],
                [176, 7, 73],
                [144, 48, 0],
              ],
            );
          }
          const exported = await verify(d);
          assert.equal(exported.messages, result.messages.length);
          assert.deepEqual(d.toBytes(), bytes);
        } finally {
          d.close();
        }
      }
      assert.equal(actual.length, busy ? 48 : 84);
      assert.equal(
        createHash("sha256").update(JSON.stringify(actual)).digest("hex"),
        expected,
      );
    },
  );
}

test("tempo interpolation keeps the bar-one origin while integrating a changing lead-in", () => {
  const tempo = new TempoClock(
    [
      { tick: -768, bpm: 120 },
      { tick: -192, bpm: 60 },
      { tick: 192, bpm: 240 },
    ],
    90,
    192,
  );
  for (const [tick, seconds] of [
    [-768, -2.5],
    [-192, -1],
    [-0.5, -1 / 384],
    [0, 0],
    [192, 1],
    [384, 1.25],
  ]) {
    assert.ok(Math.abs(tempo.seconds(tick) - seconds) < 1e-10);
    assert.ok(Math.abs(tempo.tick(seconds) - tick) < 1e-10);
  }
});
