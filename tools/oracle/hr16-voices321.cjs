// Synthetic HR-16 memory images. Use only with file-backed Hatari.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { packet } = require("../../tests/hr16-fixture.cjs");
const { hrLibraries, hrProfile } = require("../../lib/midi/hr16.ts");
async function input(n, scale) {
  assert(Number.isInteger(n) && n >= 0 && n < 64);
  const version = n < 32 ? " 2.00" : "B2.00",
    number = (37 * n) % 100;
  const triggers = Array.from({ length: 16 }, (_, i) => 35 + ((i + n) % 16));
  const tune = (i) => (i + n) % 32;
  const packets = [
    packet((b) => {
      b.write(version, 0xe7);
      b.set(triggers, 0xcc);
      b.writeUInt16BE(0, 0x210);
      b.writeUInt16BE(0x8600, 0x200 + number * 2);
      for (let i = 0; i < 16; i++)
        b.set(
          [
            (n + 4 * i) % 49,
            (i % 2) * 128 + 99 - i,
            32 * ((i + n) % 7) + tune(i),
          ],
          0x404 + i * 3,
        );
    }),
  ];
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...end, tick: 1344 }) >= 0);
    d.createTrack(1, 0);
    d.addSysexPacket(1, 0, 0, packets[0]);
    if (n % 2) d.insertEvent(1, 0, 12, 512, number, 0, 8);
    else {
      packets.push([240, 0, 0, 14, 1, 1, 0, number, 247]);
      d.addSysexPacket(1, 0, 512, packets[1]);
    }
    const pads = [
      ...triggers.keys(),
      4,
      2,
      3,
      4,
      13,
      13,
      13,
      0,
      0,
      11,
      11,
      1,
      5,
      6,
      7,
      12,
    ];
    d.setTrackNotes(
      1,
      0,
      pads.map((pad, i) => ({
        start: 540 + i * 24,
        end: 558 + i * 24,
        key: triggers[pad],
        velocity: 127 - i * 3,
      })),
    );
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: 9,
    });
    return {
      bytes: Buffer.from(d.toBytes()),
      packets,
      profiles(s) {
        const [lib] = hrLibraries(s.hr16);
        assert.equal(lib.selected, number, lib.reason);
        assert.equal(lib.inferred, Boolean(n % 2));
        assert.equal(lib.memory.version, version.trim());
        assert.deepEqual(
          lib.kit.map((t) => t.note),
          triggers,
        );
        for (const [i, t] of lib.kit.entries()) {
          assert.equal(t.hrPad, i);
          assert.equal(t.hrTune, tune(i) - 16);
        }
        const profile = hrProfile(lib.memory, lib.memory.patterns[0], 0, 8);
        assert.equal(profile.hr16Kit, number);
        return [profile];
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
