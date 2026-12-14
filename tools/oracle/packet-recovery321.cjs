// Damage ONLY a disposable memory copy. Never send a broken count to the
// original program, the browser MIDI API or hardware.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");

// Independently read the byte layout, without using the WASM packet plan.
function frames(bytes) {
  const out = [];
  const t = block(bytes, 32);
  let frame,
    joinNext = false,
    packet,
    eventIndex = -1,
    part;
  for (let i = 44; i < t.length; i += 6) {
    const record = t.subarray(i, i + 6);
    if (record[0] & 128) {
      if (!packet) continue;
      const length =
        4 * (record[1] >> 7) + 2 * (record[4] >> 7) + (record[5] >> 7);
      assert(length >= 1 && length <= 6);
      const item = {
        offset: record.byteOffset - bytes.byteOffset,
        eventIndex,
        block: ++part,
        length,
        data: Array.from(record, (b) => b & 127),
      };
      frame.push(item);
    } else {
      eventIndex++;
      packet = record[1] >> 4 === 15;
      if (packet) {
        if (!joinNext) {
          frame = [];
          out.push(frame);
        }
        frame.push({ data: [record[0], record[4] >> 1], length: 2 });
        part = 0;
      }
      joinNext = record[1] >> 4 === 7 && record[0] === 126;
    }
  }
  return out;
}

function packet(frame, changes) {
  return frame.flatMap((item) =>
    item.data.slice(0, changes.get(item) ?? item.length),
  );
}

function choices(frame, damaged) {
  const valid = damaged.map(() => new Set());
  for (let n = 0; n < 6 ** damaged.length; n++) {
    const lengths = damaged.map((_, i) => 1 + (Math.floor(n / 6 ** i) % 6));
    const data = packet(
      frame,
      new Map(damaged.map((item, i) => [item, lengths[i]])),
    );
    if (
      data.length < 9 ||
      data.length > 136 ||
      data[0] !== 65 ||
      data[1] > 31 ||
      ![22, 43, 66].includes(data[2]) ||
      data[3] !== 18
    )
      continue;
    if (data.slice(4).reduce((a, b) => a + b, 0) % 128 === 0)
      lengths.forEach((v, i) => valid[i].add(v));
  }
  return valid.map((set) => Array.from(set).sort());
}

function damage(bytes, bad, start) {
  const copy = Buffer.from(bytes);
  for (const [i, item] of bad.entries()) {
    const bit = (start + i) % 2 ? 128 : 0;
    for (const k of [1, 4, 5])
      copy[item.offset + k] = (bytes[item.offset + k] & 127) | bit;
  }
  return copy;
}

async function verify(bytes, bad, start, expected, stats) {
  const broken = damage(bytes, bad, start),
    d = await openSonDocument(broken);
  try {
    const report = d.packetRecovery(1, 0);
    const ambiguous = expected.filter((s) => s.length > 1).length;
    const unmatched = expected.filter((s) => !s.length).length;
    assert.equal(report.source, "checksum");
    assert.equal(report.invalid, bad.length);
    assert.equal(report.ambiguous, ambiguous);
    assert.equal(report.unmatched, unmatched);
    assert.deepEqual(
      report.examples,
      bad.map(({ eventIndex, block }, i) => ({
        eventIndex,
        block,
        stored: (start + i) % 2 ? 7 : 0,
        choices: expected[i],
      })),
    );
    if (ambiguous + unmatched === 0) {
      assert(
        Buffer.from(d.packetRecoveryCopy(1, 0, report.revision)).equals(bytes),
      );
      stats.unique++;
    } else {
      assert.throws(
        () => d.packetRecoveryCopy(1, 0, report.revision),
        /exactly one/,
      );
      if (ambiguous) stats.ambiguous++;
      if (unmatched) stats.unmatched++;
    }
    const withBackup = d.packetRecovery(1, 0, bytes);
    assert.equal(withBackup.source, "backup");
    assert.deepEqual(
      withBackup.examples.map((e) => e.choices),
      bad.map((b) => [b.length]),
    );
    assert(
      Buffer.from(
        d.packetRecoveryCopy(1, 0, withBackup.revision, bytes),
      ).equals(bytes),
    );
    assert(Buffer.from(d.toBytes()).equals(broken));
    stats.backup++;
    stats.blocks += bad.length;
  } finally {
    d.close();
  }
}

async function matrix(root, quick = false, large = false) {
  const results = {};
  for (const key of large ? ["gs", "u20"] : ["gs", "u20", "layout"]) {
    const stats = (results[key] = {
      songs: 0,
      frames: 0,
      split: 0,
      unique: 0,
      ambiguous: 0,
      unmatched: 0,
      backup: 0,
      blocks: 0,
    });
    const layout = key === "layout";
    const { input, source, cases } = require(
      layout ? "./packet-layout321.cjs" : "./" + key + "-voices321.cjs",
    );
    const names = layout
      ? Object.keys(cases)
      : [1, 2].flatMap((s) =>
          Array.from({ length: 64 }, (_, n) => s + "-" + n),
        );
    for (const [ix, name] of names.entries()) {
      if (quick && ix % 23) continue;
      const [scale, n] = name.split("-").map(Number);
      const { bytes, packets } = layout
        ? { bytes: await source(cases[name]) }
        : await input(n, scale);
      if (root)
        assert(
          bytes.equals(
            readFileSync(
              join(root, layout ? "pack70" : key + "All", name + ".SON"),
            ),
          ),
          key + " " + name,
        );
      const groups = frames(bytes);
      if (packets)
        assert.deepEqual(
          groups.map((g) => [240, ...packet(g, new Map()), 247]),
          packets.map((p) => Array.from(p)),
        );
      stats.songs++;
      stats.frames += groups.length;
      stats.split += groups.filter(
        (g) => g.filter((b) => !b.block).length > 1,
      ).length;
      if (layout) {
        const bad = groups[0].filter((b) => b.block).slice(0, 2);
        for (const bit of [0, 1])
          await verify(bytes, bad, bit, [[], []], stats);
        continue;
      }
      for (const frame of groups) {
        const ext = frame.filter((b) => b.block);
        if (large) {
          if (ext.length < 4) continue;
          // Brute force in JS at both ends of the packet. The first
          // group covers the model/command, the last includes padding.
          for (const end of ext.length === 4 ? [false] : [false, true]) {
            const bad = end ? ext.slice(-4) : ext.slice(0, 4);
            const expected = choices(frame, bad);
            await verify(bytes, bad, (ix + Number(end)) % 2, expected, stats);
          }
          continue;
        }
        for (const item of ext) {
          const expected = choices(frame, [item]);
          assert(expected[0].includes(item.length));
          for (const bit of [0, 1])
            await verify(bytes, [item], bit, expected, stats);
        }
        for (const size of [2, 3]) {
          if (ext.length < size) continue;
          const bad = [
            ext[0],
            ...(size === 3 ? [ext[Math.floor(ext.length / 2)]] : []),
            ext.at(-1),
          ];
          const expected = choices(frame, bad);
          await verify(bytes, bad, ix % 2, expected, stats);
        }
      }
    }
    if (root) console.error(key, stats);
  }
  return results;
}
module.exports = { matrix, frames, packet, choices, damage, verify };
if (require.main === module)
  matrix(
    process.argv[2],
    process.argv[3] === "quick",
    process.argv[3] === "large",
  ).then((r) => console.log(JSON.stringify(r, null, 2)));
