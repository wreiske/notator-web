// Read only known-good local inputs from the K1 comparisons. Corrupt count
// bits in memory, independently enumerate patch sizes and recompute every
// checksum. No MIDI output or file writes.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { frames, packet, verify } = require("./packet-recovery321.cjs");
const { patches, input } = require("./k1-voices321.cjs");
const { slots, source } = require("./k1-banks321.cjs");

function valid(data) {
  const [id, channel, command, group, model, memory, base] = data;
  if (
    id !== 64 ||
    channel > 15 ||
    group !== 0 ||
    model !== 3 ||
    memory > 1 ||
    base > 95 ||
    ![32, 33].includes(command)
  )
    return false;
  const width = base < 64 ? 88 : 76;
  const count = command === 32 ? 1 : 32;
  if ((count === 32 && base % 32 !== 0) || data.length !== 7 + width * count)
    return false;
  for (let pos = 7; pos < data.length; pos += width) {
    const patch = data.slice(pos, pos + width);
    const checksum = patch.pop();
    if (patch.reduce((a, b) => a + b, 165) % 128 !== checksum) return false;
  }
  return true;
}

// All 6^n assignments for n <= 4. Reject impossible sizes before allocating
// each candidate. The command is the first byte of the first extension.
function choices(frame, damaged) {
  const command = frame[1].data[0];
  const count = command === 33 ? 32 : 1;
  const fixed = frame.reduce(
    (size, b) => size + (damaged.includes(b) ? 0 : b.length),
    0,
  );
  const masks = damaged.map(() => new Set());
  for (let j = 0; j < 6 ** damaged.length; j++) {
    const lengths = damaged.map((_, i) => 1 + (Math.floor(j / 6 ** i) % 6));
    const size = lengths.reduce((s, v) => s + v, fixed);
    if (size !== 7 + count * 88 && size !== 7 + count * 76) continue;
    const bytes = packet(
      frame,
      new Map(damaged.map((b, i) => [b, lengths[i]])),
    );
    if (valid(bytes)) lengths.forEach((v, i) => masks[i].add(v));
  }
  return masks.map((m) => Array.from(m).sort());
}

async function compare(programs, banks) {
  const bank = await patches();
  for (const full of [false, true]) {
    const stats = {
      songs: 0,
      frames: 0,
      split: 0,
      unique: 0,
      ambiguous: 0,
      unmatched: 0,
      backup: 0,
      blocks: 0,
    };
    for (const scale of [1, 2]) {
      for (const n of full ? slots : bank.packets.keys()) {
        const { bytes } = await (full ? source : input)(bank, n, scale);
        const file = join(full ? banks : programs, scale + "-" + n + ".SON");
        assert(bytes.equals(readFileSync(file)), file);
        stats.songs++;
        for (const f of frames(bytes)) {
          assert(valid(packet(f, new Map())));
          stats.frames++;
          const parts = f.filter((b) => b.block);
          if (f.length > parts.length + 1) stats.split++;
          for (const part of parts) {
            // One invalid count is constrained to its original width by
            // K1's exact sizes. Also verify both possible damage values.
            for (const bit of [0, 1])
              await verify(bytes, [part], bit, [[part.length]], stats);
          }
          for (const bad of [
            parts.slice(0, 4),
            parts.slice(-4),
            [parts[0], parts[1], parts.at(-2), parts.at(-1)],
          ]) {
            const expected = choices(f, bad);
            await verify(bytes, bad, scale % 2, expected, stats);
          }
        }
      }
    }
    console.log(full ? "Banks" : "Programs", stats);
  }
}
module.exports = { choices, valid };
if (require.main === module) void compare(...process.argv.slice(2));
