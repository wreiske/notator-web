const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cases,
  actual,
  digest,
  source,
} = require("../tools/oracle/arrange321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { setup, track, on, off, near } = require("./playback-fixture.cjs");
const { scrubNotes } = require("../lib/playback/scrub.ts");
const {
  arrangementGrid,
  addAfter,
  chainEnds,
  changePickup,
  copyParameters,
  duplicateLaunch,
  followLaunch,
  insertRow,
  launchIndex,
  removeRow,
  swapRows,
  paintMute,
} = require("../lib/notator/arrangement.ts");
const refs = require("./arrange321.json");

test("Graphic Arrange • saved 3.21 records and transport after all measured gestures", async () => {
  assert.deepEqual(Object.keys(refs), Object.keys(cases));
  for (const name of Object.keys(cases))
    assert.equal(digest(await actual(name)), refs[name], name);
});

test("Graphic Arrange • grid respects meter changes, signed bars, dotted positions and half ticks", () => {
  const changes = [
    { tick: 0, bar: 0, numerator: 4, denominator: 4, barTicks: 768 },
    { tick: 1536, bar: 2, numerator: 7, denominator: 8, barTicks: 672 },
  ];
  const grid = arrangementGrid(changes, 2);
  for (let i = -7680; i <= 9056; i++) {
    const tick = i / 2;
    assert.equal(grid.parse(grid.format(tick)), tick);
    assert.equal(grid.time(grid.bar(tick)), tick);
  }
  assert.equal(grid.format(-0.5), "0.4.4.96");
  assert.equal(grid.snap(-23.5, "beat"), 0);
  assert.equal(grid.snap(1536 + 51, "beat"), 1632);
  assert.equal(grid.snap(1536 + 51, "sixteenth"), 1584);
  assert.equal(grid.snap(1536 + 340, "bar"), 2208);
  assert.equal(grid.snap(1536.45, "tick"), 1536.5);
  for (const v of [
    "0.4.4.97",
    "-3.5.1.1",
    "1.1.1.0",
    "3.1.3.1",
    "3.8",
    "00.bar",
    "",
  ])
    assert.equal(grid.parse(v), null);
});

async function open(t, mode = "normal") {
  const doc = await openSonDocument(await source(mode));
  t.after(() => doc.close());
  return doc;
}

test("Graphic Arrange • a row is a group of new launches and continuing chains retain identity", async (t) => {
  const d = await open(t),
    { revision, entries: e } = d.arrangementSnapshot();
  const [a, b, c] = d.songData().arrangement;
  assert.equal(launchIndex(e, b), 2);
  assert.equal(launchIndex(e, b, 1), 1);
  assert.equal(launchIndex(e, c, 2), 2);
  assert.equal(launchIndex(e, c, 1), 4);
  assert.equal(launchIndex(e, c), 3);
  assert.equal(launchIndex(e, undefined), -1);
  d.applyArrangement(revision, swapRows(e, a.tickPosition, c.tickPosition));
  const swapped = d.arrangeEntries();
  assert.deepEqual(
    swapped.map((r) => r.name),
    [4, 5, 3, 1, 2, 6, 7].map((i) => "Verse " + i),
  );
  assert.equal(swapped[1].pattern, swapped[4].pattern);
  assert.throws(() => d.applyArrangement(revision, [{ index: 2 }]), /changed/);
  d.undoArrangement(d.arrangementSnapshot().revision);
  const copy = insertRow(e, b.tickPosition, b.lengthTicks, a.tickPosition);
  const ids = d.applyArrangement(revision, copy);
  assert.deepEqual(ids.slice(0, 2), [2, 3]);
  assert.equal(d.arrangeEntries().at(-1).tick, 6144 + b.lengthTicks);
  const s = d.arrangementSnapshot();
  d.applyArrangement(
    s.revision,
    removeRow(s.entries, d.songData().arrangement[1]),
  );
  assert.deepEqual(d.arrangeEntries(), e);
});

test("Graphic Arrange • insert before a stop and duplicate affect only the selected chain", async (t) => {
  const d = await open(t),
    { revision: r, entries: e } = d.arrangementSnapshot();
  const grid = arrangementGrid([], 1);
  assert.deepEqual(chainEnds(e), [
    3072,
    3072,
    undefined,
    4608,
    undefined,
    6144,
    undefined,
  ]);
  const w = duplicateLaunch(e, 3, 0);
  const ids = d.applyArrangement(r, w);
  const moved = d.arrangeEntries();
  assert.deepEqual(moved[ids[0]], { ...e[3], tick: 4608 });
  assert.deepEqual(moved[4], e[4]);
  assert.equal(moved.at(-1).tick, 7680);
  assert.equal(followLaunch(4, w, ids), 4);
  d.undoArrangement(d.arrangementSnapshot().revision);
  const n = d.applyArrangement(r, addAfter(e, 6, grid))[0];
  const next = d.arrangeEntries();
  assert.equal(next[n].tick, 6144);
  assert.equal(next[n].pattern, 1);
  assert.equal(next.at(-1).tick, 6912);
  assert.equal(next.at(-1).pattern, 0);
  assert.deepEqual(next.slice(0, 6), e.slice(0, 6));
  assert.equal(addAfter([], 0, grid)[0].entry.tick, 0);
});

test("Graphic Arrange • copy mutes, pickup and transpose as one reversible gesture", async (t) => {
  for (const mode of ["masks", "paired"]) {
    const d = await open(t, mode);
    const { entries: e, revision, tracks32 } = d.arrangementSnapshot();
    assert.equal(tracks32, mode === "paired");
    const source = e.findIndex((v) => v.pattern === 4),
      dest = e.findIndex((v) => v.pattern === 3);
    const w = copyParameters(
      e,
      source,
      [dest, source, dest, 0, e.length - 1],
      "all",
      tracks32,
    );
    assert.equal(w.length, 2);
    const ids = d.applyArrangement(revision, w);
    const changed = d.arrangeEntries();
    assert.deepEqual(changed[followLaunch(source, w, ids)], e[source]);
    for (const [i, j] of [dest, 0].entries()) {
      const v = changed[ids[i]];
      assert.equal(v.tick, e[j].tick - 60);
      assert.equal(v.transpose, e[source].transpose);
      assert.equal(v.muteMaskHi, e[tracks32 ? source : j].muteMaskHi);
      assert.equal(v.muteMask, e[source].muteMask);
      assert.deepEqual(changePickup(v, -1), {
        ...v,
        tick: e[j].tick + 1,
        upbeatTicks: -1,
      });
    }
    d.undoArrangement(d.arrangementSnapshot().revision);
    assert.deepEqual(d.arrangeEntries(), e);
    const m = paintMute(e[0], 31, true);
    assert.equal(m.muteMask, e[0].muteMask);
    assert.equal(m.muteMaskHi & 0x8000, 0x8000);
  }
});

test("Graphic Arrange • scrub crosses each attack once in either direction at a row boundary", () => {
  const rows = [
    { tickPosition: -96, lengthTicks: 96 },
    { tickPosition: 0, lengthTicks: 96 },
  ];
  const tracks = [
    [track([on(1, 44), on(70, 48), off(88, 48), on(95.5, 54)], 1)],
    [
      {
        ...track(
          [
            { type: "program_change", tick: 0 },
            on(0, 60),
            { type: "sysex", tick: 1 },
            on(17, 64),
            { ...on(18), velocity: 0 },
          ],
          3,
        ),
        port: 4,
        eventChannels: [1, 6, 1, 8, 0],
      },
      track([on(0, 46)], 5),
    ],
  ];
  const hits = (a, b) =>
    scrubNotes(
      rows,
      (i) => tracks[i],
      a,
      b,
      (slot) => slot !== 5,
    );
  assert.deepEqual(
    hits(-99, 19).map((h) => h.note),
    [48, 54, 60, 64],
  );
  assert.deepEqual(
    hits(19, -27).map((h) => h.note),
    [64, 60, 54, 48],
  );
  assert.deepEqual(
    hits(-26, 0).map((h) => h.note),
    [54, 60],
  );
  assert.deepEqual(
    hits(0, 18).map((h) => h.note),
    [64],
  );
  assert.deepEqual(hits(-0.5, 0), [
    { tick: 0, note: 60, velocity: 96, port: 4, slot: 3, channel: 6 },
  ]);
});

test("Graphic Arrange • stopped preview is local, short, honors mute/solo and defers chasing", async (t) => {
  const { engine, output } = setup(
    t,
    [[track([on(0, 55)], 0), track([on(0, 62)], 1), track([on(0, 70)], 2)]],
    192,
    { arrangeMode: true },
  );
  let chased = 0;
  engine.setLocateChaseProvider(() => {
    chased++;
    return null;
  });
  engine.toggleSolo(1);
  engine.toggleSolo(2);
  engine.toggleMute(2);
  await engine.scrubArrangement(-1, 0);
  engine.seekSongTick(32, false);
  assert.equal(chased, 0);
  assert.equal(engine.getSongTick(), 32);
  assert.deepEqual(
    output.map(([kind, n]) => [kind, n]),
    [
      ["on", 62],
      ["off", 62],
    ],
  );
  near(output[1][2] - output[0][2], 0.11);
  await engine.cont();
  assert.equal(chased, 1);
  const n = output.length;
  await engine.scrubArrangement(-1, 0);
  assert.equal(output.length, n);
});

test("Graphic Arrange • a collision or partial invalid drag leaves both the song and Undo alone", async (t) => {
  const d = await open(t);
  const { entries, revision } = d.arrangementSnapshot();
  d.applyArrangement(revision, [
    { index: 0, entry: { ...entries[0], name: "First" } },
  ]);
  const { entries: e, revision: r } = d.arrangementSnapshot();
  const saved = d.toBytes();
  assert.throws(
    () =>
      d.applyArrangement(r, [
        { index: 2, entry: { ...e[2], tick: 100 } },
        { index: 0, entry: { ...e[0], chain: 1 } },
      ]),
    /already has/,
  );
  assert.deepEqual(d.toBytes(), saved);
  d.undoArrangement(r);
  assert.deepEqual(d.arrangeEntries(), entries);
});
