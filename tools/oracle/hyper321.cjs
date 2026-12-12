// Replay Hyper Edit pointer gestures in a fresh 3.21 session. Only the
// synthetic track body hashes are committed. See tools/oracle/321.md.
const { join, resolve } = require("node:path");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { source: base, body } = require("./mark321.cjs");

// Positions are ST screen coordinates. A note tuple is [time, key, gate].
// The controller's centre is x=212. Each pixel advances four file ticks.
const one = [96],
  alt = 56,
  shift = 42,
  control = 29;
const tempo = { statusChannel: 0x70, data1: 1 };
const chord = [96, 97, 99, 100, 106];
const cases = {};
function add(
  name,
  opts = {},
  x = 236,
  y = 210,
  modifier = 0,
  erase = false,
  move = [],
) {
  cases[name] = { ...opts, points: [[x, y], ...move], modifier, erase };
}
add("erase", { notes: one }, 236, 210, 0, true);
add("shift", { notes: one }, 236, 210, shift);
add("alt", { notes: one }, 236, 210, alt);
add("control", { notes: one }, 236, 210, control);
add("altErase", { notes: one }, 236, 210, alt, true);
add("shiftErase", { notes: one }, 236, 210, shift, true);
add("controlErase", { notes: one }, 236, 210, control, true);
add("existing", { notes: one });
add("fixed", { fixed: true });
add("fixedExisting", { fixed: true, notes: one });
add("force", { manual: true }, 236, 216, shift);
add("altInsert", { manual: true }, 236, 216, alt);
add("manual", { manual: true });
add("hi", { hi: true });
add("delay", { lane: { delay: 5, length: 15 } });
add("delayHi", { lane: { delay: 5, length: 15 }, hi: true });
add("pointer", { notes: [78, 106] }, 232, 204);
add("grid", { notes: [86, 106] });
add("lowerEdge", { notes: [72] });
add("upperEdge", { notes: [120] });
add("program", { lane: { statusChannel: 0xc5, data1: 77 } });
add("pressure", { lane: { statusChannel: 0xd2 } });
add("bend", { lane: { statusChannel: 0xe7, data1: 99 } });
add("wheel", { lane: { statusChannel: 0xb6, data1: 1 } });
add("poly", { lane: { statusChannel: 0xa3 } });
add("tempo", { lane: tempo });
add("channel", { lane: { statusChannel: 0x91 }, notes: one, oneChannel: true });
add("all", { lane: { statusChannel: 0x99 }, notes: one });
add("eraseTwo", { notes: [100, 108] }, 236, 208, 0, true);
add("shiftNear", { notes: [76, 114] }, 236, 208, shift);
add("edge", { notes: [70, 78, 85, 93, 116, 122] }, 244, 202);
add("eraseSides", { notes: [79, 114] }, 236, 208, 0, true);
add("q8", { q: 8 }, 216, 206);
add("q8Short", { q: 8 }, 214, 206);
add("q8First", { q: 8 }, 212, 216);
add("q8Hi", { q: 8, hi: true }, 216, 206);
add("short", { lane: { length: 0 } });
add("long", { lane: { length: 999 }, hi: true });
add("any", { lane: { statusChannel: 0x9a, data1: 0 } });
add("release", { lane: { statusChannel: 0x8a, data1: 36 } });
add("altNear", { notes: [90, 104] }, 236, 204, alt);
add("altMiss", { notes: [90, 104] }, 236, 204, alt, true);
add("shiftTie", { notes: [88, 104] }, 236, 204, shift);
add("shiftClear", { notes: [88, 104] }, 236, 204, shift, true);
add("hat", { hat: true, notes: [[96, 37, 24]] });
add("hatExisting", { hat: true, notes: [[96, 37, 24], 96] });
add("hatBounds", {
  hat: true,
  notes: [
    [72, 37],
    [119, 37],
    [120, 37],
  ],
});
add("hatBoth", {
  hat: true,
  notes: [
    [90, 37],
    [116, 37],
  ],
});
add("sameColumn", { notes: [96, 99] }, 236, 204);
add("before", { notes: [95, 96, 97, 99, 100] }, 236, 204);
add("stack", { notes: [96, 96, 99, 100] }, 236, 204);
add("nearest", { notes: [88, 104] }, 234, 204);
add("uneven", { notes: [75, 99, 117] }, 236, 204);
add("q9", { q: 9, notes: [92, 94, 99, 100] });
add("q9Hi", { q: 9, hi: true }, 214, 216);
add("q9High", { q: 9, hi: true }, 220, 216);
add("offsetUp", { notes: [96, 144, 192, 240] }, 236, 204, control, false, [
  [236, 196],
]);
add("offsetDown", { notes: [96, 144, 192, 240] }, 236, 204, control, false, [
  [236, 218],
]);
add("altHold", { notes: [96, 144, 192, 240] }, 236, 204, alt, false, [
  [236, 218],
]);
add("shiftHold", { notes: [96, 144, 192, 240] }, 236, 204, shift, false, [
  [236, 218],
]);
add("tempoLow", { lane: tempo }, 236, 218);
add("tempoLowest", { lane: tempo }, 236, 226);
add("tempoUpdate", { lane: tempo, event: [7, 96, 1, 41, 9] });
add("relative", { lane: { statusChannel: 0x70, data1: 2 } });
add("wildcard", {
  lane: { statusChannel: 0x90, data1: 0 },
  notes: [
    [96, 38],
    [96, 39],
  ],
});
add("tie", { notes: [87, 105] });
add("cross", { lane: { statusChannel: 0x99 }, notes: [[0, 37, 96], 96] });
add("retrigger", { notes: [[0, 36, 96]] });
add("retriggerChord", {
  notes: [
    [0, 36, 96],
    [96, 37, 18],
  ],
});
add("chord", {
  notes: [
    [0, 50, 96],
    [96, 37, 18],
  ],
});
add("between", {
  notes: [
    [96, 37, 112],
    [112, 38],
  ],
});
add("betweenOff", {
  notes: [
    [0, 50, 112],
    [112, 38],
  ],
});
add("q9Early", { q: 9, notes: one }, 232, 214);
add("early", { lane: { delay: -10 }, notes: one }, 212, 212);
add("cc0", { lane: { statusChannel: 0xb0, data1: 0 } });
add("bendFine", {
  lane: { statusChannel: 0xe0, data1: 0 },
  event: [14, 96, 123, 99],
});
add("precise", { notes: chord }, 236, 204, alt, true);
add("wide", { notes: chord }, 236, 204, 0, true);
add("hold", { notes: chord }, 236, 204, alt);
add("wildcardCC", {
  lane: { statusChannel: 0xb0, data1: 0 },
  event: [11, 96, 7, 127],
});
// An out-of-channel tempo event in 3.21 can create a growing series
// of duplicate events. The editor deliberately avoids that feedback loop.
add("altManual", { notes: [94, 101], manual: true }, 236, 204, alt);
add("shiftMatch", { notes: [94, 101] }, 236, 204, shift);
add("fixedDrag", { notes: [192, 288], fixed: true }, 236, 222, 0, false, [
  [260, 204],
  [284, 210],
]);
add("skip", {}, 236, 216, 0, false, [[272, 204]]);
add("ramp", {}, 236, 218, 0, false, [
  [248, 210],
  [260, 204],
  [272, 218],
]);
add("altLater", { notes: [101] }, 236, 204, alt);
add("altNoExact", { notes: [96, 100, 103, 106] }, 238, 204, alt, true);
add("altExactHold", { notes: [96, 100, 103, 106] }, 238, 204, alt);
add("altEmpty", { notes: [96, 100] }, 238, 218, alt, false, [[248, 204]]);
add("reverse", {}, 236, 216, 0, false, [[210, 204]]);
add("skipHalf", {}, 236, 216, 0, false, [[266, 204]]);
add("next", {}, 236, 216, 0, false, [[244, 204]]);
add("sameCell", {}, 236, 216, 0, false, [[234, 204]]);
add("groupDrag", { notes: [96, 99, 100] }, 236, 216, 0, false, [[272, 204]]);
add(
  "hatDrag",
  {
    hat: true,
    notes: [
      [96, 37, 22],
      [144, 37, 22],
      [192, 37, 22],
    ],
  },
  236,
  216,
  0,
  false,
  [[272, 204]],
);
add("unnamed", { lane: { statusChannel: 0x90, data1: 0 } });
add(
  "offsetTempo",
  { lane: tempo, event: [7, 96, 1, 41, 9] },
  236,
  204,
  control,
  false,
  [[236, 200]],
);
add(
  "offsetBend",
  { lane: { statusChannel: 0xe0, data1: 99 }, event: [14, 96, 51, 15, 4] },
  236,
  204,
  control,
  false,
  [[236, 200]],
);

// C:25230 and C:25b68. A short click holds the button for four frames.
// Holding for 22 frames exercises the GEM increment repeat.
const between = [74, 110, 142, 202, [106, 37]];
const pair = [96, [144, 37]];
const clean = { kind: "clean", lane: 0 };
const groove = { kind: "groove", lane: 0, groove: -1 };
const convert = { kind: "convert", lane: 0, statusChannel: 0x90, data1: 37 };
const bank = { kind: "convertSet", target: 1 };
function instrument(name, command, opts) {
  cases[name] = { command, ...opts };
}
instrument("removeHats", clean, {
  hat: true,
  notes: [[96, 37, 24], 96, [176, 37], 191],
  exit: true,
});
instrument(
  "repeatPitch",
  { ...convert, data1: 45 },
  { notes: one, repeat: true, exit: true },
);
instrument("convertPitch", convert, { notes: [96, 144, [180, 37]] });
instrument("grooveInstrument", groove, { notes: between });
instrument(
  "groove8C",
  { ...groove, groove: -9 },
  { notes: between, repeat: true },
);
instrument("bank", bank, { notes: pair });
instrument(
  "convertPressure",
  { ...convert, statusChannel: 0xa0, data1: 36 },
  { notes: pair },
);
instrument(
  "retainChannel",
  { ...convert, statusChannel: 0x91, data1: 36 },
  { notes: pair },
);
instrument(
  "changeChannel",
  { ...convert, statusChannel: 0x91, data1: 36 },
  { notes: pair, oneChannel: true },
);
instrument("copy", { kind: "copy", lane: 0, to: 1 }, { notes: pair });
instrument("grooveControllers", groove, {
  lane: { statusChannel: 0xb0, data1: 7 },
  cc: true,
});
instrument("grooveHi", groove, { notes: between, hi: true });
instrument("grooveUser", { ...groove, groove: 1 }, { notes: between });
instrument(
  "regroove",
  { ...groove, groove: -9 },
  { notes: between, previous: -8 },
);
instrument("hatEdges", clean, {
  hat: true,
  notes: [[72, 37], [96, 37], [105, 37], [119, 37], [120, 37], 96],
});
instrument("hatDoubles", clean, {
  hat: true,
  notes: [[88, 37, 22], [100, 37, 22], [108, 37, 22], 96, 96],
});
instrument("hatKeep", clean, { hat: true, notes: [96, 96, 98, 100] });
instrument("hatShorterGrid", clean, {
  hat: true,
  otherGrid: 9,
  notes: [96, [89, 37], [92, 37], [96, 37], [99, 37], [100, 37]],
});
instrument("chain", bank, { notes: pair, targets: [37, 38] });
instrument("return", bank, { notes: pair, targets: [37, 36] });
instrument("convertChord", convert, {
  notes: [
    [96, 36, 18],
    [96, 37, 12],
    [96, 38, 16],
  ],
});
instrument("convertDoubles", convert, {
  notes: [
    [96, 36, 10],
    [96, 36, 12],
    [96, 38, 16],
  ],
});

function instrumentActions(p) {
  const a = [
    [-960, "keypress 18"],
    [-838, "keypress 36"],
  ];
  let t = -731;
  function fire(event, wait = 22) {
    a.push([t, event]);
    t += wait;
  }
  function drag(...moves) {
    moves.forEach(([dx, dy], i) =>
      fire("relmouse " + dx + " " + dy, i === moves.length - 1 ? 22 : 11),
    );
  }
  function press(side = "left", duration = 22, after = 52) {
    fire(side + "down", duration);
    fire(side + "up", after);
  }
  const { kind, groove, statusChannel } = p.command;
  if (kind === "copy") {
    drag([-45, 2], [-46, 2], [-45, 1]);
    fire("leftdown", 42);
    fire("relmouse 21 19", 42);
    fire("capture");
    fire("leftup", 76);
    fire("capture", 46);
  } else {
    drag([-46, 2], [-46, 2], [-45, 2]);
    press("right");
    if (kind === "clean") drag([32, -10], [32, -10], [33, -11]);
    else if (kind === "groove") {
      drag([39, -4], [39, -4], [40, -4], [39, -4]);
      press(groove === 1 ? "left" : "right", p.repeat ? 22 : 4, 40);
      fire("capture");
      drag([-32, 0], [-31, 0]);
    } else if (kind === "convertSet") {
      drag([39, 0], [39, 0], [39, 0], [39, 0]);
      press("left", 4, 40);
      fire("capture");
      drag([-36, 0], [-36, -1]);
    } else if (statusChannel === 0xa0) {
      drag([32, 12], [32, 13]);
      press("left", 4, 40);
      fire("capture");
      drag([20, -10]);
    } else if (statusChannel === 0x91) {
      drag([36, 8], [36, 8], [37, 9]);
      press("left", 4, 40);
      fire("capture");
      drag([-25, -10]);
    } else {
      drag([39, 6], [39, 6], [40, 6], [39, 6]);
      press("left", p.repeat ? 22 : 4, p.repeat ? 22 : 40);
      drag([-38, -4], [-37, -5]);
    }
    press();
    fire("capture", p.exit ? 22 : 76);
    if (p.exit) {
      if (kind === "clean") drag([7, 40], [7, 39]);
      else drag([29, 33]);
      press("left", 22, 76);
    }
  }
  fire("capture");
  return Buffer.from(JSON.stringify(a));
}

async function source(p) {
  const d = await openSonDocument(await base({}));
  try {
    const sets = d.hyperSets(),
      set = sets[0],
      lane = set.lanes[0];
    if (p.hi) d.setHiRes1536(true);
    if (p.manual) set.autoInsert = false;
    if (p.fixed) set.fixedVelocity = true;
    if (p.oneChannel) set.allChannels = false;
    if (p.q != null) lane.quantizeIdx = p.q;
    if (p.hat) lane.hhatChoke = set.lanes[1].hhatChoke = true;
    Object.assign(lane, p.lane);
    if (p.notes)
      d.setTrackNotes(1, 0, [
        { key: 65, start: 0, end: 200, velocity: 40 },
        ...p.notes.map((n, i) => {
          const [start, key = 36, gate = 8] = Array.isArray(n) ? n : [n];
          return { start, end: start + gate, key, velocity: 71 + i };
        }),
      ]);
    if (p.event) d.insertEvent(1, 0, ...p.event.slice(0, 4), p.event[4] ?? 0);
    if (p.otherGrid) set.lanes[1].quantizeIdx = p.otherGrid;
    if (p.targets)
      p.targets.forEach((data1, i) =>
        Object.assign(sets[1].lanes[i], { statusChannel: 0x90, data1 }),
      );
    if (p.cc)
      for (const at of [74, 110, 142, 202])
        d.insertEvent(1, 0, 11, at, 7, 55, 0);
    if (p.previous) d.grooveTrack(1, 0, p.previous);
    d.setHyperSets(sets);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

function actions(p) {
  if (p.command) return instrumentActions(p);
  const a = [
    [-960, "keypress 18"],
    [-838, "keypress 36"],
  ];
  let t = -731,
    x = 320,
    y = 200;
  function add(str, dt = 22) {
    a.push([t, str]);
    t += dt;
  }
  function move([tx, ty]) {
    let n = 1 + Math.floor(Math.max(Math.abs(x - tx), Math.abs(y - ty)) / 96);
    while (n) {
      const dx = Math.round((tx - x) / 2 / n),
        dy = Math.round((ty - y) / 2 / n);
      add("relmouse " + dx + " " + dy, --n ? 11 : 22);
      x += dx * 2;
      y += dy * 2;
    }
  }
  move(p.points[0]);
  if (p.modifier) add("keydown " + p.modifier);
  add(p.erase ? "rightdown" : "leftdown");
  p.points.slice(1).forEach(move);
  add(p.erase ? "rightup" : "leftup", p.modifier ? 22 : 46);
  if (p.modifier) add("keyup " + p.modifier, 46);
  add("capture");
  return Buffer.from(JSON.stringify(a));
}

function edit(p) {
  if (p.command) return p.command;
  if (p.modifier === control)
    return {
      kind: "offset",
      lane: 0,
      delta: p.points[0][1] - p.points.at(-1)[1],
    };
  // GEM doubles a relative movement of two counts or more per axis.
  const pixels = (n) => (Math.abs(n) < 2 ? n : n * 2);
  const points = [];
  let x = 320,
    y = 200,
    held = false;
  for (const [, action] of JSON.parse(actions(p))) {
    if (action.startsWith("relmouse ")) {
      const [, dx, dy] = action.split(" ");
      x += pixels(+dx);
      y += pixels(+dy);
    } else if (action.endsWith("down") && !action.startsWith("key"))
      held = true;
    else continue;
    if (held)
      points.push({
        fileTick: Math.max(0, (x - 212) * 4),
        value: Math.min(127, (230 - y) * 4),
      });
  }
  return {
    kind: "stroke",
    lane: 0,
    start: 0,
    fixed: 64,
    points,
    erase: p.erase,
    force: p.modifier === shift,
    alt: p.modifier === alt,
  };
}
function apply(d, p) {
  const snapshot = d.hyperSnapshot(1, 0, 0);
  return d.applyHyperEdit(1, 0, 0, snapshot.revision, edit(p));
}
function digest(b) {
  return createHash("sha256").update(b).digest("hex");
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    apply(d, p);
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function reference(root, name, capture = false) {
  const p = cases[name],
    file = join(root, name),
    bytes = await source(p),
    plan = actions(p);
  if (capture) {
    mkdirSync(root, { recursive: true });
    writeFileSync(file + ".SON", bytes, { flag: "wx" });
    writeFileSync(file + ".bin", Buffer.alloc(180, 254), { flag: "wx" });
    writeFileSync(file + ".json", plan, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        file + ".SON",
        "--input",
        file + ".bin",
        "--editor",
        file + ".json",
        "--work",
        file,
        "--seconds",
        "6",
        "--save-result",
      ],
      { stdio: "pipe" },
    );
  }
  assert.deepEqual(readFileSync(file + ".SON"), bytes);
  assert.deepEqual(readFileSync(file + ".json"), plan);
  const b = readFileSync(join(file, "result.SON"));
  return body(b);
}
async function main() {
  const [folder, cmd, ...list] = process.argv.slice(2);
  assert(folder && ["compare", "record", "export"].includes(cmd));
  const saved = {};
  let n = 0,
    fail = 0;
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const bytes = await reference(resolve(folder), name, cmd === "record");
      if (cmd === "compare") assert.deepEqual(await actual(cases[name]), bytes);
      else if (cmd === "export") saved[name] = digest(bytes);
      else console.log(name, bytes.subarray(0, 18).toString("hex"));
      n++;
    } catch (e) {
      console.error(name, e.message.slice(0, 230));
      fail++;
    }
  }
  if (cmd === "export" && !fail) console.log(JSON.stringify(saved, null, 2));
  else console.error(n, "Hyper Edit captures,", fail, "failures");
  if (fail) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = {
  cases,
  source,
  actions,
  body,
  reference,
  actual,
  apply,
  edit,
  digest,
};
