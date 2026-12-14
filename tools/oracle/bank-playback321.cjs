const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");

const { createHash } = require("node:crypto");
function digest(messages, transport, positions, clocks) {
  return createHash("sha256")
    .update(JSON.stringify([messages, transport, positions, clocks]))
    .digest("hex");
}
const cleanup = Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]);
async function playBank(expected) {
  const d = await openSonDocument(expected.bytes);
  try {
    const s = d.songData(),
      profiles = expected.profiles(s);
    const act = await playback(d, s, 0, s.stopTick + 10, [], (e) =>
      e.applyChannelConfig(s.channelConfig, new Set(), new Set(), profiles),
    );
    assert(act.closed);
    assert.equal(s.stopTick, expected.stopTick ?? 1344);
    assert.deepEqual(
      act.immediate.filter((m) => m[1] === 123).slice(-16),
      cleanup,
    );
    assert.deepEqual(Buffer.from(d.toBytes()), expected.bytes);
    const messages = act.messages.map((m) => m.bytes);
    assert.deepEqual(
      messages.filter((m) => m[0] === 240),
      expected.packets,
    );
    return {
      messages,
      transport: act.transport,
      positions: act.spp,
      clocks: act.clocks.length,
    };
  } finally {
    d.close();
  }
}
// Store one digest per resolution. Detailed mismatches can be localized
// to an individual song by running compare with the original captures.
function bankDigest(list) {
  return createHash("sha256").update(list.join("\n")).digest("hex");
}
async function replayBank(fixture, scale, slots) {
  const results = [];
  for (const n of slots) {
    const r = await playBank(await fixture(n, scale));
    results.push(digest(r.messages, r.transport, r.positions, r.clocks));
  }
  return bankDigest(results);
}

// Compare local kit overrides against file-backed Hatari MIDI. Fixtures
// contain real device commands. Never forward them to a physical output.
async function checkBank(slots, fixture) {
  const [root, mode, fileScale, ...names] = process.argv.slice(2);
  const scale = Number(fileScale);
  assert(
    root &&
      ["record", "compare", "export"].includes(mode) &&
      [1, 2].includes(scale),
    process.argv[1] + " DIR record|compare|export 1|2 [slots...]",
  );
  mkdirSync(root, { recursive: true });
  const results = [];
  const totals = { songs: 0, messages: 0, clocks: 0, packets: 0, bytes: 0 };
  for (const n of names.length ? names.map(Number) : slots) {
    const expected = await fixture(n, scale);
    const { bytes, packets } = expected;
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
          String(expected.seconds ?? 6),
        ],
        { timeout: 60000 },
      );
      console.log(n);
      continue;
    }
    assert.deepEqual(readFileSync(src), bytes);
    const ref = wire(join(folder, "midi.txt"));
    const act = await playBank(expected);
    const original = ref.messages.map((m) => m.bytes);
    assert.deepEqual(original.splice(-16), cleanup);
    const raw = original.filter((m) => m[0] !== 242);
    const positions = original
      .filter((m) => m[0] === 242)
      .map((m) => m[1] + 128 * m[2]);
    assert.deepEqual(
      raw.filter((m) => m[0] === 240),
      packets,
    );
    assert.deepEqual(act.messages, raw, "MIDI mismatch for slot " + n);
    assert.deepEqual(act.transport, ref.transport);
    assert.deepEqual(act.positions, positions);
    assert.equal(act.clocks, ref.clocks.length);
    results.push(digest(raw, ref.transport, positions, ref.clocks.length));
    totals.songs++;
    totals.packets += packets.length;
    totals.bytes += packets.reduce((a, packet) => a + packet.length, 0);
    totals.messages += raw.length;
    totals.clocks += ref.clocks.length;
  }
  if (mode === "export") console.log(bankDigest(results));
  if (mode === "compare") console.log(totals);
}
module.exports = { checkBank, replayBank };
