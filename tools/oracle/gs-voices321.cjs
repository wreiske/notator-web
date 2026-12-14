// File-backed MIDI only. Direct SC-55 parts, a nibble-packed drum map,
// zero-count continuations and complete restarts. Do not send to devices.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { packet, voice, drum } = require("../../tests/gs-fixture.cjs");
const { gsProfiles } = require("../../lib/midi/sound-canvas.ts");

async function input(n, scale) {
  assert(Number.isInteger(n) && n >= 0 && n < 64);
  const kit = n % 8 === 0,
    ch = [0, 1, ...(kit ? [9] : [])];
  const parts = ch.map((c, i) => {
    const raw = Array.from(
      voice(i < 2 ? i + 1 : 0, i < 2 ? n + 64 * i : 0, c).slice(8, -2),
    );
    raw[21] = i === 2 ? 2 : 0;
    // Rotate switches but keep note receive on.
    for (let j = 0; j < 16; j++)
      if (j !== 5 && j % 8 === n % 8) raw[3 + j] = (i + (n >> 3)) % 2;
    return packet(64, 128 * (16 + (i < 2 ? i + 1 : 0)), raw);
  });
  const packets = [...parts, ...(kit ? drum() : [])].map((b) => Array.from(b));
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...end, tick: 1344 }) >= 0);
    d.createTrack(1, 0);
    let at = 0;
    for (const [i, p] of packets.entries()) {
      const data = p.slice(1, -1);
      const cuts = [0];
      if (n % 4 !== 0 && data.length >= 9) {
        cuts.push(3 + ((n + 3 * i) % (data.length - 8)));
        if (n % 4 === 3 && data.length - cuts[1] >= 6)
          cuts.push(data.length - 3);
      }
      cuts.push(data.length);
      for (const [j, k] of cuts.slice(1).entries()) {
        assert(d.addSysexPacket(1, 0, at, data.slice(cuts[j], k)) >= 0);
        at += 2;
        if (k < data.length || (n % 2 === 0 && i + 1 < packets.length)) {
          assert(
            d.addSysexHandshake(1, 0, at, {
              kind: k < data.length ? "waitBytesContinue" : "waitBytesRestart",
              count: 0,
            }) >= 0,
          );
          at += 2;
        }
      }
    }
    for (const [i, c] of ch.entries()) {
      const slot = i + 1;
      d.createTrack(1, slot);
      for (const [k, t, b, v] of [
        [11, 696, 7, 90],
        [11, 718, 10, 18 + 30 * i],
        [11, 770, 64, 127],
        [13, 804, 80, 0],
        [14, 864, 0, 80],
        [11, 896, 64, 0],
        [11, 946, 0, 0],
        [12, 964, i === 2 ? 0 : (n + 32 * i) % 128, 0],
        [11, 1028, 91, 94],
        [11, 1112, 93, 35],
        [14, 1228, 0, 64],
      ])
        d.insertEvent(1, slot, k, t + 2 * i, b, v, 0);
      d.setTrackNotes(
        1,
        slot,
        [1, 32, 64, 99, 126, 127].map((velocity, j) => ({
          key: i === 2 ? 38 : 41 + 12 * i + 3 * j,
          velocity,
          start: 732 + 96 * j + 4 * i,
          end: 798 + 96 * j + 4 * i,
        })),
      );
      const track = d
        .songData()
        .patterns[1].tracks.find((t) => t.trackIndex === slot);
      d.setTrackParams(1, slot, { ...track.params, channel: c + 1 });
    }
    return {
      bytes: Buffer.from(d.toBytes()),
      packets,
      profiles(s) {
        const [lib] = s.soundCanvas.libraries;
        assert(lib, s.soundCanvas.warnings.join("\n"));
        assert(lib.completePlayback);
        const profiles = gsProfiles(lib, 0, s.soundCanvas).sort(
          (a, b) => a.channel - b.channel,
        );
        assert.deepEqual(
          profiles.map((p) => p.channel),
          ch,
        );
        for (const [i, p] of profiles.entries()) {
          assert.equal(p.gs.program, i === 2 ? 0 : n + 64 * i);
          assert(p.gs.load);
          if (i === 2)
            assert.equal(p.triggers.find((t) => t.note === 38).pitch, 55);
        }
        return profiles;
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
