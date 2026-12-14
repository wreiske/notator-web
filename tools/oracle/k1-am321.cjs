// Nine AM combinations and all sixteen mute masks. File-only Atari
// output proves the original MIDI, not the transfer curve of a K1.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { k1Libraries, k1Parts } = require("../../lib/midi/kawai-k1.ts");

const slots = Array.from({ length: 144 }, (_, i) => i);
async function input(n, scale) {
  assert(slots.includes(n));
  const mode = [n % 3, Math.floor(n / 3) % 3],
    mute = Math.floor(n / 9),
    number = n % 64;
  const patch = Buffer.alloc(87);
  patch.write("AM " + String(n).padStart(3, "0") + "    ");
  patch.set([100, 5 + 8 * mode[0] + 32 * mode[1]], 10);
  patch[15] = 2;
  patch[22] = mute;
  patch.fill(50, 23, 27);
  patch.fill(84, 27, 31);
  patch.set([0, 3, 6, 11], 31);
  patch.fill(2, 35, 39);
  patch.set([100, 80, 70, 60], 39);
  patch.fill(100, 55, 59);
  patch.fill(50, 63);
  const packet = [
    240,
    64,
    0,
    32,
    0,
    3,
    0,
    number,
    ...patch,
    patch.reduce((a, b) => a + b, 165) & 127,
    247,
  ];
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...end, tick: 1344 }) >= 0);
    d.createTrack(1, 0);
    d.addSysexPacket(1, 0, 0, packet);
    d.insertEvent(1, 0, 12, 260, number, 0, 0);
    d.insertEvent(1, 0, 11, 300, 64, 127, 0);
    d.insertEvent(1, 0, 11, 800, 64, 0, 0);
    d.setTrackNotes(
      1,
      0,
      [57, 69, 64, 57].map((key, i) => ({
        start: 340 + i * 150,
        end: 656 + i * 150,
        key,
        velocity: 64 + i * 21,
      })),
    );
    return {
      bytes: Buffer.from(d.toBytes()),
      packets: [packet],
      profiles(s) {
        const [lib] = k1Libraries(s.kawaiK1),
          p = lib.singles[0];
        assert.equal(lib.selected, number);
        assert.deepEqual(p.modulation, mode);
        assert.deepEqual(
          p.sources.map((v) => v.muted),
          [1, 2, 4, 8].map((bit) => !!(mute & bit)),
        );
        const { parts } = k1Parts(lib, p, 0, "sources");
        assert.equal(parts.length, mute === 15 ? 0 : 1);
        const layers = parts[0]?.profile.layers ?? [];
        for (const i of [0, 1, 2, 3]) {
          const source = layers.find((l) => l.k1.source === i + 1);
          if (mute & (1 << i)) {
            assert.equal(source, undefined);
            continue;
          }
          const pair = i >> 1;
          const roles = [
            undefined,
            pair ? [4, 3, 0.6] : [2, 1, 0.8],
            pair ? [3, 4, 0.7] : [1, 2, 1],
          ][mode[pair]];
          const am = source.k1.am;
          if (!roles || mute & (1 << (i ^ 1))) assert.equal(am, undefined);
          else assert.deepEqual([am.modulator, am.carrier, am.depth], roles);
        }
        return parts.map(({ profile, channel }) => ({
          ...profile,
          channel,
          port: 0,
        }));
      },
    };
  } finally {
    d.close();
  }
}
module.exports = { input, slots };
if (require.main === module) void checkBank(slots, input);
