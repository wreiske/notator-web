const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  sendMidiCommandBytes,
  yamahaChecksum,
} = require("../lib/son-parser/wasm-adapter.ts");
const { midiCommandPackets } = require("../lib/midi/midi-manager.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

const exampleBytes = readFileSync(join(__dirname, "../public/demos/EXAMPLE.SON"));
const autoloadBytes = readFileSync(
  join(__dirname, "../crates/son-parser/tests/fixtures/AUTOLOAD.SON"),
);

test("Milestone 1 WASM bindings: Soft Link, Pattern Overview, Drum Map, Sync Offset, Checksum, Permanent Delete", async () => {
  const doc = await openSonDocument(exampleBytes);
  try {
    // 1. Soft Link (0x05D..0x05E) + bit 1->0 mirror
    doc.setSoftLink({ sysexThru: true, eventFilter: 0x02 | 0x20 });
    assert.deepEqual(doc.softLink(), { sysexThru: true, eventFilter: 0x03 | 0x20 });

    // 2. Pattern Overview (1..99)
    const overview = doc.patternOverview();
    assert.equal(overview.length, 99);
    assert.equal(overview[0].pattern, 1);
    assert.equal(overview[98].pattern, 99);
    assert.equal(overview[1].pattern, 2);
    assert.equal(overview[1].nonEmpty, true);
    assert.ok(overview[1].trackCount > 0);
    assert.notEqual(overview[1].arrangeChains, 0);

    // 3. Per-track Output Filter bit 1->0 mirror on write
    const song = doc.songData();
    const p18 = song.patterns.find((p) => p.index === 18);
    assert.ok(p18);
    const t0 = p18.tracks[0];
    doc.setTrackParams(18, t0.trackIndex, { ...t0.params, eventFilter: 0x02 | 0x08 });
    const updated = doc
      .songData()
      .patterns.find((p) => p.index === 18)
      .tracks.find((t) => t.trackIndex === t0.trackIndex);
    assert.equal(updated.params.eventFilter, 0x03 | 0x08);

    // 4. Track Drum Map toggle
    const beforeDrum = doc.trackDrumMapEnabled(18, t0.trackIndex);
    assert.equal(doc.setTrackDrumMapEnabled(18, t0.trackIndex, !beforeDrum), true);
    assert.equal(doc.trackDrumMapEnabled(18, t0.trackIndex), !beforeDrum);

    // 5. Sync Offset read/write
    assert.equal(doc.setSyncOffset(1234), true);
    assert.equal(doc.syncOffset(), 1234);

    // 6. Yamaha checksum + SEND TO MIDI exact bytes match TS midiCommandPackets
    assert.equal(await yamahaChecksum([0x01, 0x02, 0x03]), 122);
    for (const cmd of ["resetControls", "omniOffPoly", "omniOnPoly", "maxVolume"]) {
      assert.deepEqual(await sendMidiCommandBytes(cmd), midiCommandPackets(cmd));
    }

    // 7. Multi-Segment Copy excludeMask skips excluded tracks
    const copiedAll = doc.multiSegmentCopy(18, 50, 0x0000, {
      srcStart: 0,
      srcEnd: 768,
      dstStart: 0,
      repeats: 1,
      replace: true,
    });
    const copiedMasked = doc.multiSegmentCopy(18, 51, 0xffff, {
      srcStart: 0,
      srcEnd: 768,
      dstStart: 0,
      repeats: 1,
      replace: true,
    });
    assert.ok(copiedAll > 0);
    assert.equal(copiedMasked, 0);

    // 8. Delete Track Permanent
    assert.equal(doc.deleteTrackPermanent(18, t0.trackIndex), true);

    // 9. Round-trip reparse preserves Soft Link & Sync Offset
    const roundtrip = await openSonDocument(doc.toBytes());
    try {
      assert.deepEqual(roundtrip.softLink(), { sysexThru: true, eventFilter: 0x03 | 0x20 });
      assert.equal(roundtrip.syncOffset(), 1234);
    } finally {
      roundtrip.close();
    }
  } finally {
    doc.close();
  }
});

test("Milestone 1 recording No Push near 1 & PlaybackEngine SPP / ArrPattCouple flags", async () => {
  const doc = await openSonDocument(autoloadBytes);
  try {
    doc.recordStart("fresh", 1, 0, false, 0, 1);
    doc.recordSetNoPushNear1(false);
    // -35 ticks at 192 PPQN is 0x1DDD (inside the 36-tick anticipation window before Bar 1).
    doc.recordIngestMidi(0, -35, [0x90, 60, 100]);
    doc.recordIngestMidi(0, 120, [0x80, 60, 0]);
    const res = doc.recordCommit();
    assert.equal(res.eventsWritten, 2);
    const snap = doc.eventSnapshot(1, 0);
    const noteOn = snap.events.find((e) => e.status === 9 && e.data2 > 0);
    assert.equal(noteOn.fileTick, -35);

    doc.bufferSetNoPushNear1(true);
  } finally {
    doc.close();
  }

  // PlaybackEngine setArrPattCouple(false) prevents Arrange jump from changing displayed pattern.
  const doc2 = await openSonDocument(exampleBytes);
  try {
    const song = doc2.songData();
    const patternChanges = [];
    const engine = new PlaybackEngine();
    engine.setCallbacks({
      onPatternChange: (p) => patternChanges.push(p),
    });
    engine.loadSong(song);
    engine.setArrangeMode(true);
    patternChanges.length = 0;
    engine.setArrPattCouple(false);
    engine.setPositionPointerEnabled(false);
    engine.jumpToArrangementEntry(1);
    assert.equal(patternChanges.length, 0);
    engine.setArrPattCouple(true);
    engine.jumpToArrangementEntry(2);
    assert.equal(patternChanges.length, 1);
    engine.destroy();
  } finally {
    doc2.close();
  }
});
