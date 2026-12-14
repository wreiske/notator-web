// The three count bits and byte 3's high marker are independent.
// Use only in-record lengths. All traffic stays on Hatari's file port.
const assert = require("node:assert/strict");
const chain = require("./packet-chain321.cjs");
const cases = {};
for (const scale of [1, 2])
  for (const first of [1, 2, 3, 4, 5, 6])
    for (const last of [1, 2, 3, 4, 5, 6])
      for (let flags = 0; flags < 4; flags++)
        cases[[scale, first, last, flags].join("_")] = {
          scale,
          first,
          last,
          flags,
          kinds: ["cc", "cr", "rc", "rr"][(first + last + flags + scale) % 4],
        };

async function source({ scale, first, last, flags, kinds }) {
  const bytes = await chain.source({
    scale,
    sizes: [14, 5, 6],
    kinds,
    waits: [3, 2],
  });
  const lead = bytes.indexOf(Buffer.from([125, 240, 30, 6 * scale, 3, 0]));
  assert(lead >= 0);
  for (const [n, len] of [first, last].entries()) {
    const start = lead + 6 * (1 + n);
    assert.equal(bytes[start], 128 + 2 + 6 * n);
    // Keep nonzero padding so reading too far changes the MIDI.
    for (const [i, bit] of [
      [1, 4],
      [4, 2],
      [5, 1],
      [3, 8],
    ]) {
      const high = bit === 8 ? flags & (1 << n) : len & bit;
      bytes[start + i] = (bytes[start + i] & 127) | (high ? 128 : 0);
    }
    bytes[start + 2] |= 128;
  }
  return bytes;
}

module.exports = { cases, source };
if (require.main === module) void chain.main(cases, source);
