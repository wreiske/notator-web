// Original realtime Transform in Notator SL 3.21, with file-backed MIDI
// input and output. Compare recorded records independently of live Thru.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { factoryModel } = require("../../lib/notator/transform.ts");
const attack = [
  [0x92, 60, 100],
  [0x82, 60, 23],
];
const zero = [
  [0x94, 62, 90],
  [0x94, 62, 0],
];
const notes = [...attack, ...zero];
const cc = [
  [0xb3, 64, 48],
  [0xb3, 64, 0],
];
const bend = [
  [0xe5, 44, 72],
  [0xe5, 50, 26],
];
const other = [
  [0xc5, 53],
  [0xd4, 63],
  [0xa4, 54, 27],
];
const model = (extra) => ({
  ...factoryModel(),
  data1Cond: "inside",
  data1: [40, 96],
  ...extra,
});
const shift = (n, opt) => model({ process: 2, opAdd: true, add: n, ...opt });
const factor = (m) => model({ process: 2, opMul: true, mul: m });
const ctrl = (o) => model({ status: 0xb0, resultStatus: 0xb0, ...o });
const cases = {
  disabled: { events: [...notes, ...cc, ...other] },
  first: { sets: [shift(7)] },
  second: { sets: [null, shift(7)] },
  order: { sets: [shift(12), factor(5000)] },
  reverse: { sets: [factor(5000), shift(12)] },
  copy: { sets: [shift(7, { mode: 2 })], events: attack },
  copyZero: { sets: [shift(7, { mode: 2 })], events: zero },
  copyFixed: { sets: [shift(7, { mode: 2 })], events: attack, channel: 1 },
  copyTwice: {
    sets: [shift(7, { mode: 2 }), shift(4, { mode: 2 })],
    events: attack,
  },
  copyThenShift: { sets: [shift(7, { mode: 2 }), shift(4)], events: attack },
  copyDelete: {
    sets: [shift(7, { mode: 2 }), model({ mode: 1 })],
    events: attack,
  },
  copyShift: { sets: [shift(7, { mode: 2 }), shift(8)], events: zero },
  fromKey: {
    sets: [model({ status: 0x80, resultStatus: 0xb0, resultData2: 45 })],
    events: notes,
  },
  intoKey: {
    sets: [ctrl({ resultStatus: 0x90, resultData1: 21 })],
    events: cc,
  },
  toDrop: {
    sets: [model({ resultStatus: 0xb0, resultData1: 67 })],
    events: zero,
  },
  bypass: {
    sets: [
      model({
        statusCond: false,
        resultStatus: 0x90,
        process: 3,
        opAdd: true,
        add: 8,
      }),
    ],
    events: [...cc, ...other],
  },
  negMap: { sets: [shift(-90, { opMap: true, map: 1 })], events: attack },
  programZero: {
    sets: [model({ status: 0xc0, resultStatus: 0x90, resultData2: 0 })],
    events: other,
  },
  delete: { sets: [model({ mode: 1 })], events: [...notes, ...cc] },
  deleteSecond: {
    sets: [shift(8), model({ mode: 1, data1: [68, 69] })],
    events: [...notes, ...cc],
  },
  limited: {
    sets: [model({ resultData1: 71, channelCond: "equal", channel: [2, 3] })],
  },
  block: {
    sets: [ctrl({ resultStatus: 0x90 })],
    mask: 8,
    events: [...notes, ...cc],
  },
  outputNotFiltered: { sets: [model({ resultStatus: 0xb0 })], mask: 8 },
  latch: {
    sets: [model({ status: 0xc0, resultStatus: 0xb0, resultData2: -4 })],
    events: [
      [0xb3, 64, 47],
      [0xc5, 61],
      [0xd1, 57],
      [0xb3, 64, 0],
    ],
  },
  convert: { sets: [model({ resultStatus: 0xb0 })] },
  convertPress: {
    sets: [ctrl({ resultStatus: 0xa0, resultData1: 57, resultChannel: 1 })],
    events: cc,
  },
  control: { sets: [ctrl({ process: 3, opAdd: true, add: 5 })], events: cc },
  fromControl: { sets: [ctrl({ resultStatus: 0x90 })], events: cc },
  fromControlOff: {
    sets: [ctrl({ resultStatus: 0x90, autoNoteOff: false })],
    events: cc,
  },
  copyControl: { sets: [ctrl({ resultStatus: 0x90, mode: 2 })], events: cc },
  controlCommand: {
    sets: [ctrl({ resultStatus: 0x70, resultData1: 5 })],
    events: cc,
  },
  auto: { sets: [ctrl({ resultStatus: 0x90 }), shift(2)], events: cc },
  pressure: {
    sets: [model({ status: 0xa0, resultStatus: 0xd0, resultData1: -4 })],
    events: other,
  },
  program: {
    sets: [
      model({
        status: 0xc0,
        resultStatus: 0xc0,
        process: 2,
        opAdd: true,
        add: -15,
      }),
    ],
    events: other,
  },
  velocity: { sets: [shift(13, { process: 3 })] },
  quiet: { sets: [shift(-126, { process: 3 })] },
  louder: { sets: [shift(126, { process: 3 })] },
  keep: { sets: [shift(7, { resultData1: -1 })] },
  fractional: { sets: [factor(14567)], gap: 700 },
  negative: { sets: [factor(-9500)] },
  channel: { sets: [model({ process: 1, opAdd: true, add: 5 })] },
  swapWheel: {
    sets: [
      model({
        status: 0xe0,
        resultStatus: 0xe0,
        resultData1: -4,
        resultData2: -3,
      }),
    ],
    events: bend,
  },
  any: {
    sets: [shift(1, { statusCond: false })],
    events: [...notes, ...cc, ...other, ...bend],
  },
  ramp: { sets: [model({ process: 2, opRamp: true, start: -12, end: 12 })] },
  random: { sets: [model({ process: 2, opRandom: true, start: 10, end: 11 })] },
  position: {
    sets: [
      shift(5, {
        positionCond: "inside",
        position: [0, 1],
        lengthCond: "equal",
        length: [1, 1],
      }),
    ],
  },
  map: { sets: [model({ process: 2, opMap: true, map: 2 })], map: true },
  mapNegative: { sets: [shift(-90, { opMap: true, map: 2 })], map: true },
  lastSet: { sets: [shift(-5)], firstIndex: 10 },
};
for (const [name, p] of Object.entries(cases)) {
  if (
    ["first", "order", "map", "velocity", "fromControl", "copy"].includes(name)
  )
    cases[name + "Hi"] = { ...p, hi: true };
}

async function source(plan) {
  const d = await newSonDocument();
  try {
    if (plan.hi) d.setHiRes1536(true);
    d.setArrangeMode(false);
    d.setSongFlags({
      ...d.songFlags(),
      midiRemoteControl: true,
      remoteBasicNote: 12,
      dropControlCc: 67,
    });
    d.setTransport({
      ...d.songData().transport,
      cycle: false,
      countInTicks: 0,
      playClick: false,
      midiClick: false,
      leftLocator: 0,
      rightLocator: 384,
    });
    d.createTrack(1, 0);
    d.renameTrack(1, 0, "TR LIVE");
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: plan.channel ?? 0,
    });
    const input = d.inputHandling();
    const sets = plan.sets ?? [];
    const first = plan.firstIndex ?? 1;
    Object.assign(input.ports[0], {
      filterMask: plan.mask ?? 0,
      param3: plan.special ?? (sets[0] ? 4 * first : 0),
      param2: sets[1] ? 8 : 0,
    });
    d.setInputHandling({ ...input, thruModeByte: 255, sysexThru: true });
    if (plan.map)
      d.setUniversalMap(
        2,
        Array.from({ length: 128 }, (_, i) => 127 - i),
      );
    for (const [offset, set] of sets.entries()) {
      if (!set) continue;
      const b = d.transformBank(1, 0);
      const cmd = {
        base: b.revision,
        preset: { name: "Realtime", model: set },
        index: offset ? 2 : first,
        seed: 1,
        action: "store",
      };
      d.transformEdit(1, 0, cmd, d.transformEdit(1, 0, cmd).revision);
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
const input = (plan) => plan.events ?? notes;
function stream(plan) {
  const messages = [
    [0x90, 13, 100],
    [0x80, 13, 33],
    ...input(plan),
    [0x90, 14, 110],
    [0x80, 14, 22],
  ];
  const silent = (n) => Buffer.alloc(n, 254);
  return Buffer.concat([
    silent(1000),
    ...messages.flatMap((v) => [Buffer.from(v), silent(plan.gap ?? 490)]),
  ]);
}
function rows(d) {
  return d
    .eventSnapshot(1, 0)
    .events.map((e) => [e.status * 16 + e.channel, e.data1, e.data2]);
}
async function capture(root, name) {
  const key = join(root, name),
    plan = cases[name],
    bytes = await source(plan);
  mkdirSync(root, { recursive: true });
  writeFileSync(key + ".SON", bytes, { flag: "wx" });
  writeFileSync(key + ".bin", stream(plan), { flag: "wx" });
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      key + ".SON",
      "--input",
      key + ".bin",
      "--work",
      key,
      "--seconds",
      "8",
      "--save-result",
    ],
    { stdio: "pipe" },
  );
}
async function reference(root, name) {
  const key = join(root, name),
    plan = cases[name];
  assert.deepEqual(readFileSync(key + ".SON"), await source(plan));
  assert.deepEqual(readFileSync(key + ".bin"), stream(plan));
  const d = await openSonDocument(readFileSync(join(key, "result.SON")));
  try {
    const cmd = wire(join(key, "midi.txt")).messages.filter(
      (m) =>
        m.bytes[0] < 240 && !(m.bytes[0] >> 4 === 11 && m.bytes[1] === 123),
    );
    return { thru: cmd.map((m) => m.bytes), saved: rows(d) };
  } finally {
    d.close();
  }
}
async function actual(plan) {
  const d = await openSonDocument(await source(plan));
  try {
    const thru = [];
    d.recordStart("fresh", 1, 0);
    d.recordPunchIn(0);
    // Last remote message before each take. It primes the port's data latch.
    d.thruProcessMidi(1, 0, 0, [0x80, 13, 33]);
    d.recordIngestMidi(0, 0, [0x80, 13, 33]);
    for (const [i, event] of input(plan).entries()) {
      const monitored = d.thruProcessMidi(1, 0, 0, event);
      const r = d.recordIngestMidi(0, 50 + i * 50, event);
      assert.deepEqual(r.thru, monitored.thru);
      thru.push(...r.thru.map((m) => m.bytes));
    }
    thru.push(...d.recordPunchOut(1300).map((m) => m.bytes));
    d.recordCommit();
    return { thru, saved: rows(d) };
  } finally {
    d.close();
  }
}
async function main() {
  const [path, mode, ...list] = process.argv.slice(2);
  assert.ok(path && ["record", "compare"].includes(mode));
  const root = resolve(path);
  let n = 0,
    fail = 0,
    count = 0,
    saved = 0;
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      if (mode === "record") await capture(root, name);
      const expected = await reference(root, name);
      count += expected.thru.length;
      saved += expected.saved.length;
      n++;
      if (mode === "compare") {
        const result = await actual(cases[name]);
        assert.deepEqual(result, expected);
      }
    } catch (e) {
      console.error(name, e.message.slice(0, 400));
      fail++;
    }
  }
  console.log(
    n,
    "realtime captures,",
    count,
    "monitored,",
    saved,
    "recorded,",
    fail,
    "failures",
  );
  if (fail) process.exitCode = 1;
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { cases, source, stream, capture, reference, actual };
