// The bank and captures stay outside git. Run with file-backed Hatari and
// in-memory player outputs only. This writes real K1 program data to the
// test files. Do not route the fixtures to a hardware instrument.
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { song } = require("./launch321.cjs");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { readSetupFile } = require("../../lib/midi/setup-file.ts");
const { k1Parts, k1Libraries } = require("../../lib/midi/kawai-k1.ts");

// Extract unmodified checksummed Singles/Multis from the three factory
// blocks. Send only the Single(s) named by the selected Multi and itself.
async function patches() {
  const data = readFileSync(process.env.SON_K1_FACTORY);
  const {
    k1: [bank],
  } = await readSetupFile(data);
  assert.equal(bank?.singles.length, 64);
  assert.equal(bank.multis.length, 32);
  const packets = [];
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== 0xf0) continue;
    let j = i + 1;
    while (data[j++] & 128) {}
    assert.deepEqual([...data.subarray(j, j + 6)], [64, 0, 33, 0, 3, 0]);
    const base = data[j + 6],
      width = base < 64 ? 88 : 76;
    assert.equal(base, packets.length);
    let pos = j + 7;
    for (let k = 0; k < 32; k++, pos += width) {
      const payload = data.subarray(pos, pos + width);
      packets.push([240, 64, 0, 32, 0, 3, 0, base + k, ...payload, 247]);
    }
    assert.equal(data[pos], 247);
    i = pos;
  }
  assert.equal(packets.length, 96);
  return { bank, packets };
}
async function input({ bank, packets }, n, scale) {
  const patch = n < 64 ? bank.singles[n] : bank.multis[n - 64];
  const ids =
    n < 64 ? [n] : [...new Set(patch.sections.map((s) => s.single)), n];
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...end, tick: 1344 }) >= 0);
    d.createTrack(1, 0);
    for (const [i, id] of ids.entries()) d.addSysexPacket(1, 0, i, packets[id]);
    d.insertEvent(1, 0, 12, 480, n >= 64 ? n + 32 : n, 0, 0);
    d.insertEvent(1, 0, 11, 522, 64, 127, 0);
    d.insertEvent(1, 0, 11, 966, 64, 0, 0);
    const parts = k1Parts(bank, patch).parts;
    assert(parts.length > 0);
    for (const { channel: ch } of parts) {
      if (ch) d.createTrack(1, ch);
      d.setTrackNotes(
        1,
        ch,
        [48, 60, 65, 66, 72, 84].map((key, i) => ({
          start: 540 + i * 100,
          end: 620 + i * 100,
          key,
          velocity: [16, 48, 63, 64, 96, 127][i],
        })),
      );
      d.setTrackParams(1, ch, {
        ...d.songData().patterns[1].tracks.find((t) => t.trackIndex === ch)
          .params,
        channel: ch + 1,
      });
    }
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: 1,
    });
    return { bytes: Buffer.from(d.toBytes()), ids, patch };
  } finally {
    d.close();
  }
}
async function main() {
  const [root, mode, fileScale, ...names] = process.argv.slice(2);
  const scale = Number(fileScale);
  assert(
    root &&
      ["record", "compare"].includes(mode) &&
      [1, 2].includes(scale) &&
      process.env.SON_K1_FACTORY,
    "SON_K1_FACTORY=... node tools/oracle/k1-voices321.cjs DIR record|compare 1|2 [slots...]",
  );
  mkdirSync(root, { recursive: true });
  const bank = await patches();
  const totals = { songs: 0, messages: 0, clocks: 0, packets: 0, bytes: 0 };
  for (const n of names.length ? names.map(Number) : bank.packets.keys()) {
    const { bytes, ids, patch } = await input(bank, n, scale);
    const folder = join(root, scale + "-" + n),
      src = folder + ".SON";
    if (mode === "record") {
      writeFileSync(src, bytes, { flag: "wx" });
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          src,
          "--work",
          folder,
          "--seconds",
          "6",
        ],
        { timeout: 60000 },
      );
      console.log(n);
      continue;
    }
    assert.deepEqual(readFileSync(src), bytes);
    const ref = wire(join(folder, "midi.txt"));
    const d = await openSonDocument(bytes);
    try {
      const s = d.songData(),
        [lib] = k1Libraries(s.kawaiK1);
      assert.equal(lib.selected, n);
      const loaded = [...lib.singles, ...lib.multis].find(
        (x) => x.number === n,
      );
      assert.deepEqual(loaded, patch);
      const profiles = k1Parts(lib, loaded, 0, "sources").parts.map(
        ({ profile, channel }) => ({ ...profile, channel, port: 0 }),
      );
      assert(
        profiles.length && profiles.every((p) => p.layers.every((l) => l.k1)),
      );
      const act = await playback(d, s, 0, s.stopTick + 10, [], (e) =>
        e.applyChannelConfig(s.channelConfig, new Set(), new Set(), profiles),
      );
      assert(act.closed);
      assert.equal(s.stopTick, 1344);
      const original = ref.messages.map((m) => m.bytes);
      assert.deepEqual(
        original.splice(-16),
        Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
      );
      const raw = original.filter((m) => m[0] !== 242);
      assert.deepEqual(
        raw.filter((m) => m[0] === 240),
        ids.map((i) => bank.packets[i]),
      );
      assert.deepEqual(
        act.messages.map((m) => m.bytes),
        raw,
        "MIDI mismatch for slot " + n,
      );
      assert.deepEqual(act.transport, ref.transport);
      assert.deepEqual(
        act.spp,
        original.filter((m) => m[0] === 242).map((m) => m[1] + 128 * m[2]),
      );
      assert.deepEqual(
        act.immediate.filter((m) => m[1] === 123).slice(-16),
        Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
      );
      assert.equal(act.clocks.length, ref.clocks.length);
      assert.deepEqual(Buffer.from(d.toBytes()), bytes);
      totals.songs++;
      totals.packets += ids.length;
      totals.bytes += ids.reduce((a, id) => a + bank.packets[id].length, 0);
      totals.messages += raw.length;
      totals.clocks += ref.clocks.length;
    } finally {
      d.close();
    }
  }
  if (mode === "compare") console.log(totals);
}
if (require.main === module) void main();
