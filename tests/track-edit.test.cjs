const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, near } = require("./playback-fixture.cjs");
require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  livePlaybackSource,
} = require("../lib/son-parser/wasm-adapter.ts");
const { watchTrackEdit } = require("../lib/playback/track-edit.ts");

const note = (key, start, end) => ({ key, start, end, velocity: 99 });
async function bench(t, tracks, options = {}) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  if (options.high) doc.setHiRes1536(true);
  for (const [i, notes] of tracks.entries()) {
    doc.createTrack(1, i);
    doc.setTrackNotes(1, i, notes);
  }
  options.prepare?.(doc);
  const read = () => ({ ...doc.songData(), arrangeMode: !!options.arrange });
  const song = read();
  const f = setup(
    t,
    [song.tracks],
    song.totalTicks,
    song,
    livePlaybackSource(() => doc),
  );
  const { engine } = f;
  engine.setPlaybackBuffer("auto");
  engine.setMidiClockEnabled(true);
  function edit(track, fn) {
    const check = watchTrackEdit(doc, 1, track);
    fn();
    const change = check();
    assert.deepEqual(change, { notes: 32 + track });
    engine.refreshSong(read(), change);
  }
  return { ...f, doc, read, edit };
}
function messages(output) {
  return output.map((e) => e.slice(0, 2));
}
function stable(clocks, tempo = 120) {
  assert.ok(clocks.length > 20);
  for (let i = 1; i < clocks.length; i++)
    near(clocks[i] - clocks[i - 1], 60 / (tempo * 24));
}
for (const arrange of [true, false])
  for (const high of [true, false]) {
    test(`${arrange ? "Arrange" : "Pattern"} at ${high ? 384 : 192} PPQN keeps a held chord, live tempo, and uninterrupted clock across E edits and Undo`, async (t) => {
      const { engine, synth, pump, clocks, doc, edit, output } = await bench(
        t,
        [[note(62, 0, 384), note(65, 480, 576)], [note(42, 0, 360)]],
        { arrange, high },
      );
      engine.setTempo(100);
      await engine.start();
      const count = synth.panic.mock.callCount();
      const queue = engine.spans[0];
      for (let i = 1; i <= 98; i++) {
        pump(i / 50);
        if ([12, 13, 15].includes(i)) {
          const cursor = engine.getSongTick();
          edit(0, () =>
            doc.applyEventEdit(
              1,
              0,
              doc.eventSnapshot(1, 0),
              i === 12
                ? { kind: "set", field: "data1", index: 2, value: 71 }
                : { kind: "undo" },
            ),
          );
          assert.equal(engine.spans[0], queue);
          assert.equal(engine.getSongTick(), cursor);
          assert.equal(engine.getTempo(), 100);
          assert.equal(synth.panic.mock.callCount(), count);
        }
      }
      assert.deepEqual(messages(output), [
        ["on", 62],
        ["on", 42],
        ["off", 42],
        ["off", 62],
        ["on", 71],
        ["off", 71],
      ]);
      [0, 0, 1.125, 1.2, 1.5, 1.8].forEach((s, i) => near(output[i][2], s));
      stable(clocks, 100);
    });
  }

test("two edits in one timer interval shorten only the affected voices and leave queued attacks in place", async (t) => {
  const { engine, synth, doc, pump, clocks, edit, output } = await bench(t, [
    [note(60, 0, 384), note(72, 96, 432), note(53, 480, 560)],
    [note(40, 0, 580)],
    [note(43, 0, 372)],
  ]);
  await engine.start();
  const count = synth.panic.mock.callCount();
  pump(0.1);
  const tick = engine.spans.at(-1).nextTick;
  edit(0, () => doc.setTrackNotes(1, 0, [note(60, 0, 48), note(54, 480, 560)]));
  edit(1, () => doc.setTrackNotes(1, 1, []));
  for (let i = 6; i < 90; i++) pump(i / 50);
  assert.equal(synth.panic.mock.callCount(), count);
  assert.deepEqual(messages(output), [
    ["on", 60],
    ["on", 40],
    ["on", 43],
    ["on", 72],
    ["off", 60],
    ["off", 72],
    ["off", 40],
    ["off", 43],
    ["on", 54],
    ["off", 54],
  ]);
  for (let i = 4; i < 7; i++) near(output[i][2], tick / 384);
  near(output[7][2], 372 / 384);
  stable(clocks);
});

test("a hardware edit keeps the queue, setup and clocks, releasing just the deleted key", async (t) => {
  const { engine, pump, doc, clocks, edit } = await bench(
    t,
    [[note(61, 0, 600), note(65, 384, 580)], [note(45, 0, 500)]],
    {
      arrange: true,
      prepare(doc) {
        doc.setTrackParams(1, 1, {
          ...doc.songData().tracks[1].params,
          channel: 2,
        });
      },
    },
  );
  let clears = 0;
  const packets = [];
  engine.setMidiOutput({
    id: "test",
    send(bytes, time) {
      packets.push([Array.from(bytes), time]);
    },
    clear() {
      clears++;
    },
  });
  await engine.start();
  pump(0.08);
  const sent = packets.length,
    initial = clears;
  const tick = engine.spans[0].nextTick;
  edit(0, () =>
    doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
      kind: "delete",
      indices: [0],
    }),
  );
  for (let i = 5; i < 88; i++) pump(i / 50);
  assert.equal(clears, initial);
  const after = packets.slice(sent);
  assert.deepEqual(
    after.map(([[status, n, v]]) => [status & 15, n, status >> 4 === 9 && !!v]),
    [
      [0, 61, false],
      [0, 65, true],
      [1, 45, false],
      [0, 65, false],
    ],
  );
  near(after[0][1], (1000 * tick) / 384);
  stable(clocks);
});

test("the track classifier detects routing, loop, controller, Undo and empty-slot changes", async (t) => {
  const { doc } = await bench(t, [[note(60, 0, 500)]]);
  function check(fn, want = "music") {
    const after = watchTrackEdit(doc, 1, 0);
    fn();
    assert.deepEqual(after(), want);
  }
  check(() => doc.setTrackLoop(1, 0, 4));
  check(() =>
    doc.setTrackParams(1, 0, { ...doc.songData().tracks[0].params, delay: 27 }),
  );
  check(() =>
    doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
      kind: "insert",
      fileTick: 0,
      record: { kind: "midi", channel: 0, status: 11, data1: 10, data2: 86 },
    }),
  );
  check(() => doc.undoTrack());
  check(() => doc.renameTrack(1, 0, "TEST"), { notes: 32 });
  const created = watchTrackEdit(doc, 1, 9);
  doc.createTrack(1, 9);
  assert.equal(created(), "music");
});

test("a release follows its delayed ghost across a queued Arrange split", async (t) => {
  const { engine, pump, doc, output, edit, synth, clocks } = await bench(
    t,
    [[note(60, 10, 660), note(65, 430, 630)], []],
    {
      arrange: true,
      prepare(d) {
        d.setTrackParams(1, 1, {
          ...d.songData().tracks[1].params,
          channel: 2,
          transpose: 5,
          delay: 13,
          ghostOf: 32,
        });
        const a = d.arrangementSnapshot(),
          b = a.entries[0];
        d.applyArrangement(a.revision, [
          { entry: { ...b, pattern: 2, chain: 1, tick: 192 } },
          { entry: { ...b, pattern: 0, tick: 768 } },
        ]);
      },
    },
  );
  await engine.start();
  const panics = synth.panic.mock.callCount();
  for (let i = 1; i <= 11; i++) pump(i / 50);
  assert.deepEqual(
    engine.spans.map((s) => s.row),
    [0, 1],
  );
  const at = engine.spans.at(-1).nextTick + 192;
  assert.deepEqual(doc.heldBefore(1, 0, at - 192, 32), [
    [0, 32, 0, 60, 1, true],
    [0, 33, 1, 65, 1, true],
  ]);
  edit(0, () =>
    doc.applyEventEdit(1, 1, doc.eventSnapshot(1, 1), {
      kind: "delete",
      indices: [0],
    }),
  );
  for (let i = 12; i < 94; i++) pump(i / 50);
  assert.equal(synth.panic.mock.callCount(), panics);
  assert.deepEqual(messages(output), [
    ["on", 60],
    ["on", 65],
    ["off", 60],
    ["off", 65],
    ["on", 65],
    ["on", 70],
    ["off", 65],
    ["off", 70],
  ]);
  [10, 23, at, at, 430, 443, 630, 643].forEach((tick, i) =>
    near(output[i][2], tick / 384),
  );
  stable(clocks);
});

test("a live kit edit reaches the next loop and every later window, including after mute and solo", async (t) => {
  const { engine, pump, doc, output, edit, synth, clocks } = await bench(
    t,
    [[note(36, 0, 50)], [note(72, 12, 120)]],
    {
      prepare(d) {
        d.setTrackLoop(1, 0, 1);
      },
    },
  );
  await engine.start();
  const panics = synth.panic.mock.callCount();
  for (let i = 1; i < 495; i++) {
    pump(i / 50);
    if (i === 198) {
      assert.equal(engine.spans.at(-1).windowEnd, 3072);
      edit(0, () =>
        doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
          kind: "set",
          field: "data1",
          index: 0,
          value: 37,
        }),
      );
    }
    if (i === 254) {
      engine.toggleMute(32);
      engine.toggleMute(32);
    }
    if (i === 318) {
      engine.toggleSolo(32);
      engine.toggleSolo(32);
    }
  }
  assert.equal(synth.panic.mock.callCount(), panics);
  const hits = output.filter((e) => e[0] === "on" && e[1] !== 72);
  // The mock records every dispatch, including recalled attacks.
  const unique = new Map(hits.map((e) => [Math.round(e[2] * 2), e[1]]));
  assert.equal(output.filter((e) => e[0] === "on" && e[1] === 72).length, 1);
  for (let i = 0; i < 20; i++)
    assert.equal(unique.get(i), i <= 8 ? 36 : 37, "beat " + i);
  stable(clocks);
});

test("a muted future attack can be recalled and is still released after its note is deleted", async (t) => {
  const { engine, pump, doc, output, edit } = await bench(t, [
    [note(60, 120, 560)],
    [note(50, 0, 650)],
  ]);
  engine.toggleMute(32);
  await engine.start();
  pump(0.1);
  const tick = engine.spans.at(-1).nextTick;
  edit(0, () => doc.setTrackNotes(1, 0, []));
  for (let i = 6; i < 17; i++) {
    pump(i / 50);
    if (i === 14) engine.toggleMute(32);
  }
  for (let i = 17; i <= 92; i++) pump(i / 50);
  assert.deepEqual(messages(output), [
    ["on", 50],
    ["on", 60],
    ["off", 60],
    ["off", 50],
  ]);
  near(output[1][2], 120 / 384);
  near(output[2][2], tick / 384);
});

test("a saved groove followed by a written score note sounds exactly the updated future attacks", async (t) => {
  const { engine, pump, clocks, doc, edit, synth, output } = await bench(
    t,
    [
      [note(63, 0, 310), note(61, 430, 485), note(62, 542, 589)],
      [note(45, 0, 642)],
    ],
    { arrange: true, high: true },
  );
  await engine.start();
  const panics = synth.panic.mock.callCount();
  pump(0.06);
  const cmd = { kind: "groove", index: -18 };
  const preview = doc.timingEdit(1, 0, cmd);
  assert.ok(preview.changes.length);
  edit(0, () => doc.timingEdit(1, 0, cmd, preview.revision));
  pump(0.16);
  edit(0, () =>
    assert.equal(doc.insertScoreNote(1, 0, note(75, 670, 714), 0), true),
  );
  const attacks = doc
    .rowTracks(0)
    .flatMap((t) => t.events)
    .filter((e) => e.type === "note_on" && e.velocity)
    .sort((a, b) => a.tick - b.tick);
  for (let i = 9; i <= 97; i++) pump(i / 50);
  const hits = output.filter((e) => e[0] === "on");
  assert.equal(hits.length, attacks.length);
  attacks.forEach((e, i) => {
    assert.equal(hits[i][1], e.note);
    near(hits[i][2], e.tick / 384);
  });
  assert.equal(synth.panic.mock.callCount(), panics);
  assert.equal(hits.at(-1)[1], 75);
  stable(clocks);
});

for (const arrange of [true, false])
  for (const high of [true, false])
    test(`${arrange ? "Arrange" : "Pattern"} at ${high ? 384 : 192} PPQN carries held voices through group timing, Undo and redo`, async (t) => {
      const { engine, doc, read, pump, clocks, synth, output } = await bench(
        t,
        [
          [note(52, 0, 386), note(63, 439, 490)],
          [note(55, 0, 397), note(72, 546, 580)],
          [note(48, 0, 680)],
        ],
        { arrange, high },
      );
      engine.setTempo(100);
      await engine.start();
      const queue = engine.spans[0],
        panics = synth.panic.mock.callCount();
      for (let i = 1; i < 120; i++) {
        pump(i / 50);
        if (i === 7 || i === 10 || i === 14) {
          const tick = engine.getSongTick();
          const cmd = {
            kind: "quantize",
            index: 4,
            mode: 1,
            range: 48,
            strength: 100,
          };
          let slots;
          if (i === 7) {
            const op = (rev) => doc.patternTiming(1, 0, "pattern", cmd, rev);
            const preview = op();
            slots = op(preview.revision).group.noteSlots;
          } else {
            slots = doc.transformHistory().noteSlots;
            assert.ok(doc.undoTransform());
          }
          assert.deepEqual(slots, [32, 33, 34]);
          engine.refreshSong(read(), { notes: slots });
          near(engine.getSongTick(), tick);
          assert.equal(engine.spans[0], queue);
          assert.equal(engine.getTempo(), 100);
        }
      }
      const on = output.filter(([kind]) => kind === "on");
      const off = output.filter(([kind]) => kind === "off");
      assert.equal(on.length, 5);
      for (const key of [52, 55, 63, 72, 48]) {
        assert.equal(on.filter((o) => o[1] === key).length, 1);
        assert.equal(off.filter((o) => o[1] === key).length, 1);
      }
      near(on.find((o) => o[1] === 63)[2], 432 / 320);
      near(on.find((o) => o[1] === 72)[2], 528 / 320);
      stable(clocks, 100);
      assert.equal(synth.panic.mock.callCount(), panics);
    });
