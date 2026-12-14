// Use the three original K1 factory banks locally. File-backed Hatari only.
// Store no device data in git and never send test messages to a MIDI port.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { song } = require("./launch321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { k1Libraries } = require("../../lib/midi/kawai-k1.ts");
const { patches } = require("./k1-voices321.cjs");

async function source({ bank, packets }, n, scale) {
  const base = (n % 3) * 32;
  const width = base < 64 ? 88 : 76;
  const data = [
    64,
    0,
    33,
    0,
    3,
    0,
    base,
    ...packets.slice(base, base + 32).flatMap((p) => p.slice(8, -1)),
  ];
  assert.equal(data.length, 7 + 32 * width);
  const original =
    base < 64 ? bank.singles.slice(base, base + 32) : bank.multis;
  const d = await openSonDocument(await song(48, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    const stopTick = 768;
    assert(d.insertArrangeEntry({ ...end, tick: stopTick }) >= 0);
    d.createTrack(1, 0);
    // Split the identity and the checksum of patch 16 over a zero wait.
    const cuts = n < 3 ? [data.length] : [3, 7 + 16 * width - 1, data.length];
    let pos = 0;
    for (const [i, to] of cuts.entries()) {
      if (i)
        assert(
          d.addSysexHandshake(1, 0, 4 * i - 2, {
            kind: "waitBytesContinue",
            count: 0,
          }) >= 0,
        );
      assert(d.addSysexPacket(1, 0, 4 * i, data.slice(pos, to)) >= 0);
      pos = to;
    }
    d.insertEvent(1, 0, 12, 340, base, 0, 0);
    d.setTrackNotes(
      1,
      0,
      [48, 60, 67, 72].map((key, i) => ({
        key,
        velocity: 40 + i * 25,
        start: 384 + i * 80,
        end: 440 + i * 80,
      })),
    );
    return {
      bytes: Buffer.from(d.toBytes()),
      packets: [[240, ...data, 247]],
      stopTick,
      seconds: 8,
      profiles(s) {
        const [lib] = k1Libraries(s.kawaiK1);
        assert.deepEqual(base < 64 ? lib.singles : lib.multis, original);
        return [];
      },
    };
  } finally {
    d.close();
  }
}
const slots = [0, 1, 2, 3, 4, 5];
module.exports = { slots, source };
if (require.main === module)
  patches().then((bank) =>
    checkBank(slots, (n, scale) => source(bank, n, scale)),
  );
