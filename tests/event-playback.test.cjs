const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, on, off, track, near } = require("./playback-fixture.cjs");
const {
  eventTimeline,
  eventChain,
  eventQueues,
  followEvent,
  eventCueTick,
  eventSourceTick,
  catchRow,
  catchPositions,
} = require("../lib/notator/event-playback.ts");

test("E / L holds the previous event until the next attack, including a paused counter", () => {
  const positions = catchPositions(
    [0, 389, 389, 780, 820, 1024].map((fileTick) => ({ fileTick })),
    820,
  );
  assert.equal(catchRow(positions, null), -1);
  assert.equal(catchRow(positions, -10), 0);
  assert.equal(catchRow(positions, 388), 0);
  assert.equal(catchRow(positions, 389), 1);
  assert.equal(catchRow(positions, 779), 1);
  assert.equal(catchRow(positions, 780), 3);
  assert.equal(catchRow(positions, 818), 3);
  assert.equal(catchRow([], 23), -1);
  assert.equal(
    catchRow(catchPositions([{ fileTick: 90 }, { fileTick: 32 }], 0), 65),
    1,
  );
});

const pattern = { activePatternIndex: 12, arrangement: [] };
const drummer = { trackIndex: 1, params: { delay: 3 } };
const snapshot = { fileTickScale: 2, loopFileTicks: 387 };
test("the source line and Cue round trip every half tick through repeated and clipped passes", () => {
  const t = eventTimeline(pattern, drummer, snapshot, false, 0, () => 802);
  assert.equal(eventSourceTick(t, 0), -3);
  assert.equal(eventSourceTick(t, 195), 0);
  assert.equal(eventSourceTick(t, 196.5), 3);
  assert.equal(eventSourceTick(t, 802), null);
  for (let file = 0; file < 1604; file++) {
    const tick = file / 2;
    near(eventCueTick(t, tick, eventSourceTick(t, tick)), tick);
  }
  assert.equal(eventCueTick(t, 800, 380), (3 + 3 * 387 + 380) / 2);
  assert.equal(eventCueTick(t, 800, 387), null);
  assert.equal(eventCueTick(t, 800, -2), 0.5);
  const open = eventTimeline(
    pattern,
    drummer,
    snapshot,
    false,
    0,
    () => Infinity,
  );
  assert.equal(eventCueTick(open, 3870, 8), (19 * 387 + 11) / 2);
});

test("continued upper tracks follow the original chain through an upbeat, gaps and repeated entries", () => {
  const chain = (offsetFileTicks, upperActive = true) => ({
    chain: 1,
    pattern: 12,
    upperActive,
    offsetFileTicks,
  });
  const row = (fileTickPosition, ...chains) => ({ fileTickPosition, chains });
  const song = {
    ...pattern,
    arrangement: [
      row(-31, chain(-31)),
      row(0, chain(0)),
      row(257, { pattern: 15 }, chain(257)),
      row(650, chain(650, false)),
      row(864, chain(0)),
    ],
  };
  const t = eventTimeline(
    song,
    { ...drummer, trackIndex: 17 },
    snapshot,
    true,
    221,
    (i) => [31, 257, 393, 214, 390][i] / 2,
  );
  assert.deepEqual(t.windows, [
    { start: -31, end: 650, chain: 1, zero: 3 },
    { start: 864, end: 1254, chain: 1, zero: 867 },
  ]);
  assert.equal(eventSourceTick(t, -12), -27);
  assert.equal(eventSourceTick(t, 221), 52);
  assert.equal(eventSourceTick(t, 325), null);
  assert.equal(eventCueTick(t, 221, 30), 210);
  assert.equal(eventCueTick(t, 405, 30), 210);
  assert.equal(eventCueTick(t, 437, 30), 448.5);
  assert.equal(eventCueTick(t, 221, -14), -5.5);
  assert.equal(eventCueTick(t, 437, -14), null);
});

function cueFixture(t) {
  return setup(
    t,
    [
      [
        track([
          on(0, 65),
          off(9, 65),
          on(389, 62),
          off(485, 62),
          on(780, 67),
          off(899, 67),
        ]),
      ],
    ],
    1536,
  );
}
test("Cue sends SPP and Continue, chases once and plays from the cursor", async (t) => {
  const { engine, output, pump } = cueFixture(t);
  const status = [];
  engine.setMidiClockTransport({
    sendSpp: (n) => status.push("SPP " + n),
    sendRealtime: (b) => {
      if (b !== 248) status.push(b);
    },
  });
  engine.setMidiClockEnabled(true);
  const chase = t.mock.method(engine, "applyLocateChase");
  const cue = engine.cueEvent(389, true);
  assert.equal(await cue.ready, true);
  assert.equal(chase.mock.callCount(), 1);
  assert.deepEqual(status, ["SPP 8", 251]);
  assert.equal(output[0][1], 62);
  assert.equal(engine.getTempo(), 120);
  assert.equal(engine.aheadSeconds(10), 0.15);
  for (const [dy, bpm] of [
    [-62, 182],
    [38, 82],
    [-134, 240],
    [240, 30],
    [0, 120],
  ])
    assert.equal(cue.slide(dy), bpm);
  pump(0.08);
  assert.equal(cue.release(), true);
  assert.equal(status.at(-1), 252);
  assert.equal(engine.getState(), "paused");
  assert(engine.getSongTick() > 389);
  assert.equal(engine.getTempo(), 120);
  assert.equal(cue.release(), false);
});

test("a late held Cue cannot stop or retime a new launch", async (t) => {
  const { engine } = cueFixture(t);
  engine.setTempo(128);
  const old = engine.cueEvent(389, true);
  assert(await old.ready);
  old.slide(30);
  assert.equal(engine.getTempo(), 98);
  engine.pause();
  assert.equal(engine.getTempo(), 128);
  await engine.cont();
  assert.equal(old.release(), false);
  assert.equal(old.slide(-80), 128);
  assert.equal(engine.getState(), "playing");
});
test("pointer release before audio initialization prevents delayed playback", async (t) => {
  const { engine, output } = cueFixture(t);
  let resume;
  t.mock.method(
    engine,
    "initSynth",
    () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
  );
  const cue = engine.cueEvent(389, true);
  cue.slide(32);
  cue.release();
  resume(true);
  assert.equal(await cue.ready, false);
  assert.equal(engine.getState(), "stopped");
  assert.equal(engine.getTempo(), 120);
  assert.deepEqual(output, []);
});
test("a cue is unavailable while armed and never starts from a non-finite location", (t) => {
  const { engine } = cueFixture(t);
  assert.equal(engine.cueEvent(NaN), undefined);
  engine.setRecordArmed(true);
  assert.equal(engine.cueEvent(5), undefined);
  assert.equal(engine.getState(), "stopped");
});

test("a second occurrence has an independent position and gets its final turn at Stop", () => {
  const song = {
    ...pattern,
    stopFileTick: 600,
    stopMask: 1,
    arrangement: [
      {
        fileTickPosition: 0,
        chains: [{ chain: 0, pattern: 12, offsetFileTicks: 0 }],
      },
      {
        fileTickPosition: 300,
        chains: [
          { chain: 0, pattern: 12, offsetFileTicks: 300 },
          { chain: 2, pattern: 12, offsetFileTicks: 0 },
        ],
      },
    ],
  };
  const lead = eventTimeline(song, drummer, snapshot, true, 210, () => 150);
  const second = eventChain(lead, 2);
  assert.equal(eventSourceTick(lead, 230), 70);
  assert.equal(eventSourceTick(second, 230), 157);
  assert.equal(eventSourceTick(second, 300), 297);
  assert.equal(eventSourceTick(lead, 300), null);
  assert.equal(eventCueTick(second, 230, 297), 300);
  assert.equal(eventSourceTick(eventChain(second, -1), 230), 70);
});

test("the editor uses the Rust interrupt queue and the played voice for a delayed attack", async (t) => {
  const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
  const { source } = require("../tools/oracle/single321.cjs");
  const d = await openSonDocument(await source({}));
  t.after(() => d.close());
  const tr = d.songData().patterns[1].tracks[0];
  d.setTrackParams(1, 0, {
    ...tr.params,
    channel: 5,
    transpose: 12,
    velocity: -5,
  });
  // Insert three controllers at the second note.
  for (let i = 0; i < 3; i++) {
    const s = d.eventSnapshot(1, 0);
    d.applyEventEdit(1, 0, s, {
      kind: "quickInsert",
      note: false,
      index: s.events.find((e) => e.data1 === 62).index,
    });
  }
  const s = d.eventSnapshot(1, 0),
    attacks = s.events.filter((e) => e.status === 9 && e.data2);
  const queues = eventQueues(attacks, s);
  assert.deepEqual(s.preview[1], [attacks[1].index, 74, 62, 4]);
  assert.equal(attacks[1].fileTick, 397);
  assert.equal(queues.initial[1].tick, 399);
  const pt = d.patternTracks(1)[0];
  assert.equal(
    pt.events.find((e) => e.type === "note_on" && e.note === 74).tick,
    399,
  );
  assert.equal(pt.channel, 4);
});

test("the first P_FLAG pass can outlast its nominal tick", () => {
  const song = { ...pattern };
  const snap = {
    ...snapshot,
    timing: {
      edge: 389,
      shifts: [
        [1, 0, 2],
        [3, 388, 388],
      ],
    },
  };
  const rows = [
    { fileTick: 0, index: 1 },
    { fileTick: 386, index: 3 },
  ];
  const t = eventTimeline(
    song,
    { ...drummer, params: { delay: 0 } },
    snap,
    false,
    0,
    () => Infinity,
  );
  const q = eventQueues(rows, snap);
  assert.equal(eventSourceTick(t, 194), 388);
  assert.equal(followEvent(t, 194, q), 1);
  assert.equal(eventSourceTick(t, 194.5), 2);
  assert.equal(followEvent(t, 194.5, q), 0);
});

test("preview releases are isolated from the live keyboard and canceled at launch", async (t) => {
  const { engine, synth } = cueFixture(t);
  await engine.previewEvent(33, 0, 4, 61, 92);
  assert.deepEqual(
    synth.noteOn.mock.calls.at(-1).arguments,
    [4, 61, 92, 10, -35],
  );
  assert.deepEqual(
    synth.noteOff.mock.calls.at(-1).arguments,
    [4, 61, 10.11, -35],
  );
  const pending = engine.previewEvent(33, 0, 4, 74, 80);
  engine.pause();
  await pending;
  assert.equal(synth.noteOn.mock.calls.length, 1);
});
