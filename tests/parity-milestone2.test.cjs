const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  mtcFullFrame,
  mtcQuarterFrames,
  applyUniversalMap,
  graphicTempoBpm,
} = require("../lib/son-parser/wasm-adapter.ts");
const { MidiManager } = require("../lib/midi/midi-manager.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const { computeBarCycleLocators } = require("../lib/notator/bar-cycle.ts");
const { setup, on, off, track } = require("./playback-fixture.cjs");
const {
  normalizeMouseButton,
  normalizeMouseButtonsMask,
  applyDynamicMouseDelta,
  formatTicksAsMs,
} = require("../lib/notator/mouse-ux.ts");

const exampleBytes = readFileSync(join(__dirname, "../public/demos/EXAMPLE.SON"));
const autoloadBytes = readFileSync(
  join(__dirname, "../crates/son-parser/tests/fixtures/AUTOLOAD.SON"),
);

test("Milestone 2/3 WASM exports: MTC, Universal Map, Graphic Tempo, SyncDelay, Slot 6 Printer, HyperState, PlayAlgo, Timecode, Unitor Learn, FTN Lyrics, Round-trip", async () => {
  // 0. Byte-identical unedited .SON round-trip check
  for (const raw of [exampleBytes, autoloadBytes]) {
    const plain = await openSonDocument(raw);
    try {
      const saved = plain.toBytes();
      assert.equal(Buffer.compare(raw, saved), 0);
    } finally {
      plain.close();
    }
  }

  // 1. Standalone WASM exports
  const full = await mtcFullFrame(1, 3600, 0x7f);
  assert.equal(full.length, 10);
  assert.deepEqual(Array.from(full.slice(0, 5)), [0xf0, 0x7f, 0x7f, 0x01, 0x01]);
  assert.equal(full[9], 0xf7);

  const qf = await mtcQuarterFrames(1, 3600);
  assert.equal(qf.length, 8);
  assert.equal(qf[0][0], 0xf1);

  const map = new Uint8Array(128);
  for (let i = 0; i < 128; i++) map[i] = 127 - i;
  assert.equal(await applyUniversalMap(map, 20), 107);

  // Graphic Tempo F:0x2ab3b: [0,4,6,8,12,2,3] -> unit 0 returns 0, 1->120, 2->80, 3->60
  assert.equal(await graphicTempoBpm(0, 12000), 0);
  assert.equal(await graphicTempoBpm(1, 12000), 120);
  assert.equal(await graphicTempoBpm(2, 12000), 80);
  assert.equal(await graphicTempoBpm(3, 12000), 60);

  // 2. Stateful SonDocument Milestone 2/3 bindings
  const doc = await openSonDocument(exampleBytes);
  try {
    // syncDelay
    doc.setSyncDelay(42);
    assert.equal(doc.syncDelay(), 42);

    // scoreVerticalSpacing
    doc.setScoreVerticalSpacing(14, 6);
    assert.deepEqual(doc.scoreVerticalSpacing(), {
      systemDistance: 14,
      topMargin: 6,
    });

    // printerAdaptation (Slot 6)
    const adapt = doc.printerAdaptation();
    const updatedAdapt = {
      ...adapt,
      name: "M2TEST",
      printerType: "pin24",
      speeder: !adapt.speeder,
      singlePaper: !adapt.singlePaper,
      fixedFont: (adapt.fixedFont + 1) & 0xff,
      startPrint: [0x1b, 0x40, ...adapt.startPrint.slice(2)],
    };
    doc.setPrinterAdaptation(updatedAdapt);
    const readAdapt = doc.printerAdaptation();
    assert.equal(readAdapt.name, "M2TEST");
    assert.equal(readAdapt.printerType, "pin24");
    assert.equal(readAdapt.speeder, updatedAdapt.speeder);
    assert.equal(readAdapt.singlePaper, updatedAdapt.singlePaper);
    assert.equal(readAdapt.fixedFont, updatedAdapt.fixedFont);
    assert.equal(readAdapt.startPrint[0], 0x1b);
    assert.equal(readAdapt.startPrint[1], 0x40);

    // trackHyperState (trk_hdr +0x0C)
    const okHyper = doc.setTrackHyperState(2, 0, { enabled: true, setIndex: 3 });
    assert.equal(okHyper, true);
    assert.deepEqual(doc.trackHyperState(2, 0), { enabled: true, setIndex: 3 });

    // mergePatternTracks: oldTrackByTrack vs newInterleaved
    const oldMerged = doc.mergePatternTracks(2, "oldTrackByTrack");
    const newMerged = doc.mergePatternTracks(2, "newInterleaved");
    assert.ok(oldMerged.length > 0);
    assert.equal(oldMerged.length, newMerged.length);
    for (let i = 1; i < newMerged.length; i++) {
      assert.ok(newMerged[i].tick >= newMerged[i - 1].tick);
    }

    // commitUnitorLearn (smpteTap -> Slot 5) + timecodeLocate
    const written = doc.commitUnitorLearn("smpteTap", 1, [
      { rawTick: 7680, smpteSubframes: 7_200_000, bpm100: 12000 },
      { rawTick: 7872, smpteSubframes: 7_201_000, bpm100: 12000 },
      { rawTick: 8064, smpteSubframes: 7_202_000, bpm100: 12000 },
    ]);
    assert.ok(written >= 2);
    const loc = doc.timecodeLocate(1, 90_002, 1);
    assert.ok(loc && Number.isFinite(loc.tick));

    const internWritten = doc.commitUnitorLearn("smpteIntern", 1, [
      { rawTick: 7680, smpteSubframes: 7_200_000, bpm100: 12000, bpmFrac: 37 },
      { rawTick: 7872, smpteSubframes: 7_200_800, bpm100: 12500, bpmFrac: 42 },
    ]);
    assert.equal(internWritten, 2);

    // insertLyricFtn (99-char FTN native packing)
    const longLyric = "L".repeat(99);
    const lyrIdx = doc.insertLyricFtn(2, 0, 192, 4, 1, longLyric);
    assert.ok(lyrIdx >= 0);

    // Round-trip reparse
    const rt = await openSonDocument(doc.toBytes());
    try {
      assert.equal(rt.syncDelay(), 42);
      assert.deepEqual(rt.scoreVerticalSpacing(), {
        systemDistance: 14,
        topMargin: 6,
      });
      assert.equal(rt.printerAdaptation().name, "M2TEST");
      assert.deepEqual(rt.trackHyperState(2, 0), { enabled: true, setIndex: 3 });
    } finally {
      rt.close();
    }
  } finally {
    doc.close();
  }
});

test("Milestone 2 runtime: MidiManager Active-Sense NoBreak & PlaybackEngine +1/96 and PlayAlgorithm", async () => {
  // 1. MidiManager mock ports A & B
  const mgr = new MidiManager();
  const callsA = [];
  const callsB = [];
  const makeOut = (id, log) => ({
    id,
    name: id,
    state: "connected",
    send(data) {
      log.push(Array.from(data));
    },
  });
  mgr.access = {
    outputs: new Map([
      ["out-a", makeOut("out-a", callsA)],
      ["out-b", makeOut("out-b", callsB)],
    ]),
    inputs: new Map(),
  };
  mgr.selectPortOutput(0, "out-a");
  mgr.selectPortOutput(1, "out-b");

  // Active-Sense Stop when NoBreak = false: Port A receives 0xFE x3, Port B receives 0xFE x1
  const sentPorts = mgr.sendActiveSenseStop(false);
  assert.equal(sentPorts, 2);
  assert.deepEqual(callsA, [[0xfe], [0xfe], [0xfe]]);
  assert.deepEqual(callsB, [[0xfe]]);

  // Active-Sense Stop when NoBreak = true: 0 bytes sent
  callsA.length = 0;
  callsB.length = 0;
  assert.equal(mgr.sendActiveSenseStop(true), 0);
  assert.equal(callsA.length, 0);
  assert.equal(callsB.length, 0);

  // resetControls with vs without suppressActiveSensing
  mgr.sendMidiCommand("resetControls", { suppressActiveSensing: false });
  assert.deepEqual(callsA.at(-1), [0xfe]);
  callsA.length = 0;
  mgr.sendMidiCommand("resetControls", { suppressActiveSensing: true });
  assert.notDeepEqual(callsA.at(-1), [0xfe]);

  // 2. PlaybackEngine setStartPlus96 / setContinuePlus96 / setPlayAlgorithm
  const doc = await openSonDocument(exampleBytes);
  try {
    const engine = new PlaybackEngine();
    engine.loadSong(doc.songData());
    engine.setStartPlus96(true);
    engine.setContinuePlus96(true);
    engine.setPlayAlgorithm("oldTrackByTrack");
    engine.setPlayAlgorithm("newInterleaved");
    assert.equal(engine.getState(), "stopped");
    engine.destroy();
  } finally {
    doc.close();
  }
});

test("Milestone 2 PlayAlgorithm schedules oldTrackByTrack vs newInterleaved across multiple tracks", async (t) => {
  const rows = [
    [
      track([on(0, 60), off(0, 60), on(0, 64)], 0),
      track([on(0, 67)], 1),
    ],
  ];

  const oldRun = setup(t, rows);
  oldRun.engine.setPlayAlgorithm("oldTrackByTrack");
  await oldRun.engine.start();
  assert.deepEqual(
    oldRun.output.map((e) => `${e[0]}:${e[1]}`),
    ["on:60", "off:60", "on:64", "on:67"],
  );
  oldRun.engine.destroy();

  const interleavedRun = setup(t, rows);
  interleavedRun.engine.setPlayAlgorithm("newInterleaved");
  await interleavedRun.engine.start();
  assert.deepEqual(
    interleavedRun.output.map((e) => `${e[0]}:${e[1]}`),
    ["on:60", "on:67", "off:60", "on:64"],
  );
  interleavedRun.engine.destroy();
});

test("Milestone 2/3 UI helpers: Bar Cycle locators and Mouse UX normalization/acceleration/time format", () => {
  // Bar Cycle with 4/4 -> 3/4 Slot 15 signature change
  const sigs = [
    { tick: 0, numerator: 4, denominator: 4, barTicks: 768 },
    { tick: 768, numerator: 3, denominator: 4, barTicks: 576 },
  ];
  assert.deepEqual(computeBarCycleLocators(100, 1, sigs), {
    left: 0,
    right: 767,
    barStart: 0,
    barLength: 768,
  });
  assert.deepEqual(computeBarCycleLocators(820, 1, sigs), {
    left: 768,
    right: 1343,
    barStart: 768,
    barLength: 576,
  });
  // Scale=2 (1/1536) divides fileTick by 2 before matching bar 2
  assert.deepEqual(computeBarCycleLocators(1640, 2, sigs), {
    left: 768,
    right: 1343,
    barStart: 768,
    barLength: 576,
  });
  // Playhead past barEnd extends right locator past playhead's bar
  const extended = computeBarCycleLocators(100, 1, sigs, 1000);
  assert.equal(extended.left, 0);
  assert.equal(extended.right, 1343);

  // Swap Mouse Buttons & Dynamic Mouse & Length Time Display
  assert.equal(normalizeMouseButton(0, false), 0);
  assert.equal(normalizeMouseButton(0, true), 2);
  assert.equal(normalizeMouseButton(2, true), 0);
  assert.equal(normalizeMouseButtonsMask(0b01, true), 0b10);
  assert.equal(normalizeMouseButtonsMask(0b10, true), 0b01);
  assert.equal(applyDynamicMouseDelta(1, true), 1);
  assert.equal(applyDynamicMouseDelta(-3, true), -6);
  assert.equal(applyDynamicMouseDelta(-3, false), -3);
  assert.equal(formatTicksAsMs(192, 120, false, true), "00:00.500");
  assert.equal(formatTicksAsMs(384, 120, true, true), "00:00.500");
});
