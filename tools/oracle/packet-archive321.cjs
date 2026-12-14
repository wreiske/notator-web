// Read-only check of local resave inputs. No device or network access.
// The original files and all edited copies stay out of the repository.
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");

async function check(bytes, stats) {
  const d = await openSonDocument(bytes);
  try {
    const before = Buffer.from(d.toBytes());
    assert(before.equals(bytes), "input did not round-trip before editing");
    const wanted = Buffer.from(before);
    const undo = [];
    for (let slot = 16; slot < 1616; slot++) {
      const at = before.readUInt32BE(1024 + 4 * slot);
      if (at === before.readUInt32BE(1024)) continue;
      const pat = Math.floor(slot / 16) - 1,
        track = slot % 16;
      const packets = d
        .extractBulkDump(pat, track)
        .filter((s) => s.step === "packet");
      if (!packets.length) continue;
      let ptr = at + 44,
        index = 0;
      for (const { message, eventIndex } of packets) {
        while (index < eventIndex && ptr < before.length) {
          ptr += 6;
          while (before[ptr] & 128) ptr += 6;
          index++;
        }
        assert.equal(before[ptr + 1] >>> 4, 15);
        const data = [before[ptr], before[ptr + 4] >>> 1];
        const offsets = [];
        for (let k = ptr + 6; before[k] & 128; k += 6) {
          const n =
            ((before[k + 1] >>> 7) << 2) |
            ((before[k + 4] >>> 7) << 1) |
            (before[k + 5] >>> 7);
          assert(n >= 1 && n <= 6);
          for (let j = 0; j < n; j++) {
            data.push(before[k + j] & 127);
            offsets.push(k + j);
          }
        }
        assert.deepEqual(message.data, data);
        assert(d.updateSysexPacket(pat, track, eventIndex, data));
        stats.packets++;
        stats.bytes += data.length;
        stats.short += Number(!offsets.length);
        stats.padding += Number(!!message.storage?.padding);
        stats.unmarked += Number(!message.hasEox);
        undo.push({ pat, track, eventIndex, data, ptr, offsets });
      }
    }
    assert(
      Buffer.from(d.toBytes()).equals(before),
      "an unchanged packet changed the file",
    );
    for (const { pat, track, eventIndex, data, ptr, offsets } of undo) {
      const change = data.slice();
      change[0] ^= 1;
      change[1] ^= 1;
      wanted[ptr] ^= 1;
      wanted[ptr + 4] ^= 2;
      for (const [i, k] of offsets.entries()) {
        change[2 + i] ^= 1;
        wanted[k] ^= 1;
      }
      assert(
        d.updateSysexPacket(pat, track, eventIndex, [240, ...change, 247]),
      );
    }
    assert(
      Buffer.from(d.toBytes()).equals(wanted),
      "an edit changed unrelated bytes",
    );
    for (const { pat, track, eventIndex, data } of undo)
      assert(d.updateSysexPacket(pat, track, eventIndex, data));
    assert(
      Buffer.from(d.toBytes()).equals(before),
      "restoring the payload changed the file",
    );
    stats.files++;
    if (undo.length) stats.withPackets++;
  } finally {
    d.close();
  }
}
async function main() {
  const dir = process.argv[2];
  const stats = {
    files: 0,
    withPackets: 0,
    packets: 0,
    bytes: 0,
    short: 0,
    padding: 0,
    unmarked: 0,
  };
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".in.SON"))
    .sort())
    await check(readFileSync(join(dir, file)), stats);
  assert(stats.files > 0 && stats.packets > 0);
  console.log(stats);
}
module.exports = { check };
if (require.main === module) void main();
