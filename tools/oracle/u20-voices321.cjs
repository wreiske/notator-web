// Only use the file-backed ST. These synthetic DT1 packets contain
// writes to the temporary area and to internal and card timbre slots.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { packets: setup } = require("../../tests/roland-u20-fixture.cjs");
const { u20Libraries, u20Parts } = require("../../lib/midi/roland-u20.ts");
async function input(n, scale) {
  assert(Number.isInteger(n) && n >= 0 && n < 64);
  const temp = n % 3 === 0,
    card = n % 3 === 1;
  const velocity = (i) => 1 + ((n + 7 * i) % 15),
    pressure = (i) => 1 + ((n * 3 + 4 * i) % 15);
  const env = (i, j) => 1 + ((n + 5 * j + 7 * i) % 15);
  const packets = setup({
    temp,
    card,
    control: !temp,
    edit: (patch, timbres) => {
      for (let i = 0; i < 2; i++) {
        const a = 30 + i * 8;
        if ((n + i) % 2) patch[a] |= 128;
        if ((n + i) % 4 >= 2) patch[a + 5] |= 128;
        patch[a + 3] = 15 + 16 * ((n + 7 * i) % 16);
        const b = 32 * i + 12;
        timbres.set(
          [
            n + i * 64,
            ((n + 5 * i) % 16) * 16,
            velocity(i) + 16 * pressure(i),
            127 - 24 * i,
            env(i, 0) + 16 * env(i, 1),
            env(i, 2) + 16 * env(i, 3),
            60 + 9 * i,
            32,
            78,
          ],
          b,
        );
      }
    },
  }).map((p) => [...p]);
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...end, tick: 1344 }) >= 0);
    d.createTrack(1, 0);
    packets.forEach((p, i) => d.addSysexPacket(1, 0, i, p));
    if (!temp) d.insertEvent(1, 0, 12, 352, card ? 66 : 2, 0, 0);
    for (const [k, tick, data, val] of [
      [11, 416, 10, 96],
      [11, 440, 7, 100],
      [13, 483, 80, 0],
      [11, 554, 64, 127],
      [11, 635, 7, 55],
      [11, 682, 10, 32],
      [11, 700, 64, 0],
      [13, 810, 0, 0],
      [11, 842, 7, 127],
      [11, 1020, 10, 64],
    ]) {
      d.insertEvent(1, 0, k, tick, data, val, 0);
    }
    d.setTrackNotes(
      1,
      0,
      [16, 32, 63, 64, 99, 100, 101, 111, 127].flatMap((velocity, i) =>
        [48, 65].map((key, j) => ({
          key,
          velocity,
          start: 460 + i * 96 + j * 6,
          end: 536 + i * 96 + j * 6,
        })),
      ),
    );
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: 1,
    });
    return {
      bytes: Buffer.from(d.toBytes()),
      packets,
      profiles(s) {
        const [lib] = u20Libraries(s.rolandU20);
        assert.equal(lib.selected, temp ? 128 : card ? 66 : 2, lib.reason);
        const patch = lib.patches[0];
        for (const [i, t] of lib.timbres.entries()) {
          assert.equal(t.tone, n + 64 * i + 1);
          assert.equal(t.velocitySensitivity, velocity(i) - 8);
          assert.equal(t.pressureSensitivity, pressure(i) - 8);
          assert.deepEqual(
            t.adsr,
            [0, 1, 2, 3].map((j) => env(i, j)),
          );
        }
        assert.equal(lib.timbres.length, 2);
        const { parts } = u20Parts(lib, patch);
        assert.equal(parts.length, 1);
        assert(parts[0].profile.layers.every((v) => v.u20));
        assert.equal(parts[0].channel, 0);
        return parts.map(({ profile, channel }) => ({
          ...profile,
          port: 0,
          channel,
        }));
      },
    };
  } finally {
    d.close();
  }
}
module.exports = { input };
if (require.main === module)
  void checkBank(
    Array.from({ length: 64 }, (_, i) => i),
    input,
  );
