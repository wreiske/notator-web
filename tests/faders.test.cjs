const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { block } = require("../tools/oracle/faders321.cjs");

function move(value, channel = 2, fileTick = 0, status = 11, number = 7) {
  return { fileTick, value, fader: { status, channel, number } };
}
function stage(d, moves = [], args = {}) {
  return {
    revision: d.faderTrack(1, 1).revision,
    port: 0,
    moves,
    erase: [],
    ...args,
  };
}
const leads = (d) =>
  block(Buffer.from(d.toBytes())).subarray(44).toString("hex");

test("RMG • stopped controls keep the final movement in fader order and new takes undo to an empty slot", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  const take = stage(d, [
    move(86),
    move(52),
    move(52),
    move(70, 4),
    move(37, 1),
  ]);
  assert.deepEqual(d.recordFaders(1, 1, take), { recorded: 3, removed: 0 });
  assert.equal(leads(d), "07b01e00680207b01e008c0407b01e004a01");
  assert.throws(() => d.recordFaders(1, 1, take), /changed/);
  const next = stage(d, [move(61)], { erase: [move(0).fader] });
  assert.deepEqual(d.recordFaders(1, 1, next), { recorded: 1, removed: 1 });
  assert.equal(leads(d), "07b01e007a0207b01e008c0407b01e004a01");
  assert.equal(d.undoTrack(), 33);
  assert.equal(leads(d), "07b01e00680207b01e008c0407b01e004a01");
  const e = await newSonDocument();
  t.after(() => e.close());
  e.recordFaders(1, 1, stage(e, [move(84)]));
  assert.equal(e.playerSong().undoSlot, 33);
  assert.equal(e.undoTrack(), 33);
  assert.equal(e.playerSong().undoSlot, 33);
  assert.equal(block(Buffer.from(e.toBytes())).length, 0);
});

test("RMG • programs, key pressure, channel pressure and pitch wheel on separate channels have exact 3.21 bytes", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  const events = [
    move(52, 2, 0, 12, 0),
    move(70, 4, 0, 10, 7),
    move(37, 1, 0, 13, 0),
    move(52, 3, 0, 14, 0),
  ];
  assert.deepEqual(
    events.map((e) => d.faderMessage(e)),
    [
      [194, 52],
      [164, 7, 70],
      [209, 37],
      [227, 0, 52],
    ],
  );
  d.recordFaders(1, 1, stage(d, events, { port: 4 }));
  assert.equal(leads(d), "34c01e00680207a01e008c0425d01e004a0100e01e006803");
  const track = d.faderTrack(1, 1);
  assert.equal(track.port, 4);
  assert.deepEqual(track.moves, events);
  assert.throws(() => d.recordFaders(1, 1, stage(d, [move(8)])), /port/);
  assert.throws(
    () => d.recordFaders(1, 1, stage(d, [move(8, 3, 0, 11, 123)], { port: 4 })),
    /Invalid/,
  );
  const song = d.songData().patterns.find((p) => p.index === 1).tracks[0];
  assert.equal(song.params.channel, 0);
  assert.equal(song.params.port, 4);
  assert.deepEqual(song.playedChannels, [2, 4, 1, 3]);
});
test("RMG • 1536 movement ticks and initial memory survive save and reopen", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setHiRes1536(true);
  const take = [move(86, 2, 1), move(52, 2, 3), move(52, 2, 5)];
  d.recordFaders(1, 1, stage(d, take));
  assert.equal(leads(d), "07b01e01ac0207b01e03690207b01e056902");
  const reopened = await openSonDocument(d.toBytes());
  t.after(() => reopened.close());
  assert.deepEqual(reopened.faderTrack(1, 1).moves, take);
  assert.equal(reopened.faderTrack(1, 1).fileTickScale, 2);
  d.undoTrack();
  d.recordFaders(1, 1, stage(d, [move(126, 0)], { previewed: true }));
  assert.equal(leads(d), "07b01e00fd00");
});

test("RMG • P_USER stores the template index and knob instead of broadcasting data into the file", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  const cfg = d.rmgConfig();
  const fader = move(56, 2, 0, 7, 5);
  const stale = stage(d, [fader]);
  const tpl = cfg.banks[0].templates[2];
  Object.assign(tpl, {
    status: 0xb6,
    body: [12, 1, ...Array(11).fill(0)],
    switchMode: false,
  });
  assert(d.setRmgConfig(cfg));
  assert.throws(() => d.recordFaders(1, 1, stale), /changed/);
  assert.deepEqual(d.faderMessage(fader), [182, 10, 56]);
  const knob = move(35, 2, 0, 7, 12);
  const e = stage(d, [fader, fader, knob, knob]);
  assert.deepEqual(d.recordFaders(1, 1, e), { recorded: 3, removed: 0 });
  assert.equal(leads(d), "05701e0070020c701e0046020c701e004602");
  const track = d.songData().patterns.find((p) => p.index === 1).tracks[0];
  assert.deepEqual(track.played[0].message, {
    kind: "rmg",
    bytes: [182, 10, 56],
  });
});

test("RMG • all six port name tables have separate bytes and labels", async (t) => {
  const { label, prepare } = require("../tools/oracle/channel-names321.cjs");
  const { src, expected } = await prepare();
  const d = await openSonDocument(src);
  t.after(() => d.close());
  for (let p = 5; p >= 0; p--)
    for (let c = 16; c >= 1; c--) assert(d.setChannelName(c, label(p, c), p));
  assert.deepEqual(Buffer.from(d.toBytes()), expected);
  const after = await openSonDocument(expected);
  t.after(() => after.close());
  const s = after.playerSong();
  for (let p = 0; p < 6; p++) {
    const names = after.channelNames(p);
    assert.deepEqual(names, s.portInstrumentNames[p]);
    for (let i = 0; i < 16; i++) assert.equal(names[i], label(p, i + 1));
  }
  assert.deepEqual(s.instrumentNames, s.portInstrumentNames[0]);
  for (const [p, ch] of [
    [-1, 1],
    [6, 1],
    [256, 1],
    [0, 0],
    [0, 17],
    [0, 257],
  ]) {
    assert.equal(after.setChannelName(ch, "NO", p), false);
  }
  assert.deepEqual(Buffer.from(after.toBytes()), expected);
  assert(after.setChannelName(16, "Köstlich", 4));
  assert.equal(after.channelNames(4)[15], "Köstlich");
  assert.equal(after.channelNames(5)[0], label(5, 1));
  assert.equal(after.channelNames(3)[15], label(3, 16));
});

test("RMG • linked drags keep the original delta, sparse recall leaves peers alone and chase keeps the latest value", () => {
  const {
    linkedPositions,
    snapshotValues,
    recallValues,
    controlHistory,
    lastMove,
  } = require("../lib/notator/faders.ts");
  const start = Array(16).fill(127);
  start[2] = 52;
  start[4] = 10;
  assert.deepEqual(linkedPositions(start, 2, 119, 21), [
    [2, 119],
    [0, 127],
    [4, 77],
  ]);
  assert.deepEqual(linkedPositions(start, 2, 46, 21), [
    [2, 46],
    [0, 121],
    [4, 4],
  ]);
  assert.deepEqual(recallValues(snapshotValues(start, 21)), [
    [0, 127],
    [2, 52],
    [4, 10],
  ]);
  const lanes = controlHistory(
    {
      moves: [
        move(97, 2, 9),
        move(48, 1, 9),
        move(11, 2, -1),
        move(24, 2, 9),
        move(5, 2, 4, 11, 1),
      ],
    },
    move(0).fader,
  );
  assert.equal(lastMove(lanes[2], -2), undefined);
  assert.equal(lastMove(lanes[2], 5).value, 11);
  assert.equal(lastMove(lanes[2], 9).value, 24);
  assert.equal(lastMove(lanes[1], 9).value, 48);
});

test("RMG • Quantize All snaps the incoming faders once when saving", async (t) => {
  const initial = await newSonDocument();
  t.after(() => initial.close());
  initial.setTrackNotes(1, 1, [
    { start: 112, end: 136, key: 71, velocity: 75 },
  ]);
  const bytes = Buffer.from(initial.toBytes());
  block(bytes)[4] = 4;
  for (const mode of [undefined, 1, 5]) {
    const d = await openSonDocument(bytes);
    t.after(() => d.close());
    const edit = stage(d, [move(0, 2, 1155), move(0, 2, 1533)], {
      quantizeMode: mode,
    });
    assert.throws(
      () => d.recordFaders(1, 1, { ...edit, quantizeMode: 6 }),
      /quantize mode/,
    );
    d.recordFaders(1, 1, edit);
    assert.deepEqual(
      d.eventSnapshot(1, 1).events.map((e) => e.fileTick),
      // 3.21 writes zero displacement bits on 768 faders. All Events
      // restores +128 file ticks before rounding to the 1/16 grid.
      mode === 5 ? [112, 136, 1296, 1680] : [112, 136, 1155, 1533],
    );
    assert.equal(d.undoTrack(), 33);
    assert.deepEqual(block(Buffer.from(d.toBytes())), block(bytes));
  }
});
