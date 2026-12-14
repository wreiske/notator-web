const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const probe = require("../tools/oracle/interrupt321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  endingSchedule,
  validateEnding,
  endingBlocker,
} = require("../lib/playback/recorded-ending.ts");

test("Studio check accepts timing input for this file only, never a supplied answer", async (t) => {
  const bytes = await probe.source(probe.cases.two_200_2);
  const input = {
    busy: [
      [208, 1],
      [209, 2],
      [210, 2],
    ],
    polls: [],
  };
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  const song = doc.songData();
  const payload = {
    format: "notator-3.21-interrupts-v1",
    songSha256: createHash("sha256").update(bytes).digest("hex"),
    ...input,
    liveTick: 55,
    lastTick: 10,
  };
  const parse = (edits) =>
    endingSchedule(JSON.stringify({ ...payload, ...edits }), bytes);
  const verified = await parse();
  assert.deepEqual(verified, input);
  const end = doc.interruptEnding(verified);
  assert.equal(end.liveTick, song.atariStop.lastTick + 2);
  assert.equal(end.lastTick, song.atariStop.lastTick);
  validateEnding(song, end);
  assert.throws(() =>
    validateEnding(song, { ...end, lastTick: end.liveTick + 1 }),
  );
  assert.throws(() => validateEnding(song, { ...end, liveTick: 530000 }));
  for (const bad of ["", "[]", "null", "{", "x".repeat(2 * 1024 * 1024 + 1)])
    await assert.rejects(endingSchedule(bad, bytes));
  await assert.rejects(parse({ songSha256: "0000" }), /different song/);
  for (const bad of [
    { format: 0 },
    { polls: null },
    { busy: [{}] },
    { polls: [["1", 5]] },
    { busy: [[1, 2, 3]] },
    { busy: [[5, 8]] },
    { busy: [[-1, 2]] },
    { busy: [[1.5, 1]] },
  ])
    await assert.rejects(parse(bad));
  assert.throws(
    () =>
      doc.interruptEnding({
        busy: [
          [6, 1],
          [5, 1],
        ],
        polls: [],
      }),
    /ordered/,
  );
  const engine = {
    getTempo: () => song.tempo,
    getArrangeMode: () => song.arrangeMode,
    getCycle: () => true,
    getLocators: () => ({
      left: song.transport.leftLocator,
      right: song.transport.rightLocator,
    }),
    getSyncMode: () => "internal",
  };
  assert.equal(endingBlocker(song, engine, true), undefined);
  assert.match(endingBlocker(song, engine, false), /loop/);
  assert.match(
    endingBlocker({ ...song, tempoMap: [{ tick: 1, bpm: 125 }] }, engine, true),
    /constant/,
  );
  assert.match(
    endingBlocker(song, { ...engine, getSyncMode: () => "mtc" }, true),
    /internal/,
  );
  assert.match(
    endingBlocker(song, { ...engine, getCycle: () => false }, true),
    /Cycle/,
  );
  assert.match(
    endingBlocker(
      song,
      { ...engine, getLocators: () => ({ left: 1, right: 3 }) },
      true,
    ),
    /locators/,
  );
});

test("recorded interrupts reproduce 3.21 clock counts and all messages around the playback limit", async () => {
  const saves = require("./fixtures/interrupt321.json");
  assert.deepEqual(Object.keys(saves), Object.keys(probe.cases));
  assert.equal(Object.keys(saves).length, 458);
  let measured = 0,
    polled = 0,
    clocks = 0,
    messages = 0;
  for (const [name, p] of Object.entries(probe.cases)) {
    const [input, stop, expected] = saves[name];
    const result = await probe.replay(await probe.source(p), input);
    if (stop) {
      measured++;
      if (stop[0]) polled++;
      assert.deepEqual(result.stop, stop, name);
    }
    assert.equal(probe.signature(result), expected, name);
    clocks += result.clocks;
    messages += result.data.length;
  }
  assert.equal(measured, 454);
  assert.equal(polled, 87);
  assert.equal(clocks, 336526);
  assert.equal(messages, 29979);
});

test("two 3.21 starts of the same song can finish on opposite sides of a row change", async () => {
  const bytes = await probe.source(probe.cases.two_200_2);
  const [first] = require("./fixtures/interrupt321.json").two_200_2;
  // The second capture reached the limit while the queue was draining.
  const second = {
    busy: [
      [7, 2],
      [8, 2],
      [208, 2],
    ],
    polls: [],
  };
  const a = await probe.replay(bytes, first);
  const b = await probe.replay(bytes, second);
  assert.deepEqual(a.stop, [false, 1038908, 1038906]);
  assert.deepEqual(b.stop, [false, 1038848, 1038846]);
  assert.deepEqual([a.clocks, b.clocks], [30, 26]);
  assert.deepEqual([a.data.length, b.data.length], [52, 4]);
  assert.deepEqual(b.data, a.data.slice(0, 4));
});
