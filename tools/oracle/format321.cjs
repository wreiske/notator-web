// Page Preview and staff gestures checked against 3.21. Only the hashes of
// the synthetic tracks are published. No printer adaptation is needed in CI.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const {
  engraveTrack,
  alignEngravedTracks,
} = require("../../lib/score/engraver.ts");
const { paginateScore, scoreRange } = require("../../lib/score/pages.ts");
const { formatEdit } = require("../../lib/score/line-format.ts");
const { staffLayout, scoreParts } = require("../../lib/score/staff-layout.ts");
const { changeStaff } = require("../../lib/score/staff-edit.ts");
const { plan } = require("./gesture321.cjs");

const cases = {};
const existing = [
  [0, 2],
  [2, 3],
  [5, 1],
  [6, 4],
  [10, 5],
];
const oneBar = Array.from({ length: 7 }, (_, i) => [i, 1]);
const full = { full: true, parts: 2 };
const marks = { lines: existing };
function page(name, config = {}, ops = "fix", gesture = "33") {
  cases[name] = {
    ...config,
    ops: ops.split(" "),
    actions:
      "28 @55 18 @80 " +
      (config.full ? "22 @60 " : "") +
      "25 @85 " +
      gesture +
      " @68 c 28 @60 18 @80",
  };
}
page("automatic");
page("singleOfTwo", { parts: 2 });
page("partFixed", { fixed: 3 });
page("noLabels", { names: false });
page("wholeScore", full);
page("oneInFull", { full: true });
page("independent", { full: true, ...marks });
page("secondIgnored", {
  ...full,
  slot: 1,
  scoreLines: [
    [0, 4],
    [4, 4],
  ],
});
page("partAndScore", { ...marks, scoreLines: existing });
page("localOff", { ...marks, local: false }, "fix", "38 @50 33");
page("shiftFix", {}, "fix", "d42 33 u42");
for (const [name, lines] of Object.entries({
  firstOnly: [[0, 4]],
  inside: [[1, 4]],
  start: [[2, 1]],
  offGrid: [[1.75, 1]],
  offGridPair: [
    [0.5, 1],
    [2.5, 1],
  ],
  skip: [
    [0, 4],
    [2, 3],
    [5, 1],
  ],
  crowded: [
    [0, 7],
    [7, 6],
  ],
  fifteen: [
    [0, 15],
    [15, 1],
  ],
  cutEnd: [
    [0, 13],
    [13, 4],
  ],
  same: [
    [0, 2],
    [2, 3],
  ],
  duplicate: [
    [0, 1],
    [0, 4],
    [1, 5],
  ],
  every: oneBar,
  last: [[14, 2]],
  later: [
    [0, 3],
    [3, 4],
    [7, 1],
  ],
}))
  page(name, { lines });
page("fixedMixed", {
  fixed: 2,
  lines: [
    [0, 1],
    [1, 4],
    [5, 1],
  ],
});
for (const [name, config] of Object.entries({
  delay: { delay: 24 },
  negativeDelay: { delay: -48 },
  loop: { loop: 4 },
  cut: { start: 1536, end: 9216 },
  partial: { start: 192, end: 7968 },
  pickup: { start: -768, end: 6144 },
  partialPickup: { start: -387, end: 6144 },
  meter: { meter: true },
  high: { hi: true },
  oddDelay: { hi: true, delay: 1 },
  highHalf: { hi: true, end: 6144 },
  marksInLoop: { ...marks, loop: 12 },
  delayedOverride: { delay: 1, lines: [[0, 4]] },
}))
  page(name, config);
for (const mode of ["chord", "quiet", "lead", "rest", "extra"])
  page(mode, { fixed: 3, mode });

const plus = "200,66 l L",
  minus = "200,66 r R";
page("grow", {}, "+1", "198,32 l L");
page("shrink", {}, "-1", "200,30 r R");
page("shrinkMarked", marks, "-1", "200,30 r R");
page("growMarked", marks, "+1", "200,30 l L");
page("growSecond", {}, "+2", plus);
page("shrinkSecond", {}, "-2", minus);
page("shrinkFull", full, "-1", "210,32 r R");
page("shiftGrow", {}, "+2", "d42 " + plus + " u42");
page("secondTwice", {}, "-2 -2", minus + " @52 " + minus);
page("growAndFix", {}, "+2 fix", plus + " @50 33");
page("lastLine", {}, "-6", "198,210 r R");
page("reflow", { local: false }, "+2", "38 @56 " + plus);
page("reflowMarked", { ...marks, local: false }, "+2", "38 @50 " + plus);
page("oneBarGrow", marks, "+3", "200,94 l L");
page("switchAfter", {}, "+2", plus + " @50 38");
page(
  "clearFuture",
  { ...marks, scoreLines: existing, local: false },
  "+2",
  "38 @48 " + plus,
);
page("shrinkFuture", { ...marks, local: false }, "-2", "38 @42 " + minus);
page("growFuture", { ...marks, local: false }, "+3", "38 @54 210,96 l L");
page("reflowAll", { lines: oneBar, local: false }, "+1", "38 @56 212,34 l L");
page("fixLast", {}, "-6 fix", "200,206 r R @54 33");
page("restoreLength", {}, "+2 -2", plus + " @42 " + minus);
page("twoBars", {}, "+2 +2", plus + " @64 " + plus);
page("moveLocked", { lines: [[0, 4]] }, "+2", "208,60 l L");
page("landOnMark", { lines: [[1, 4]] }, "+1", "200,30 l L");
page("growFixed", { fixed: 3 }, "+2", plus);
page("fourth", marks, "-4", "200,132 r R");
page("growBoth", { ...marks, scoreLines: existing }, "+1", "200,30 l L");
page("adjacent", {}, "-1 +2", "200,28 r R @56 210,62 l L");
page("shiftShrink", {}, "-2", "d42 200,64 r R u42");
page("fixThenMove", full, "fix +2", "33 @45 204,88 l L");
for (const h of [
  449, 468, 491, 510, 530, 540, 548, 564, 580, 596, 620, 647, 648, 650, 660,
  680, 704, 720, 743, 785, 825, 850, 865, 890,
])
  page("part" + h, { height: h });
for (const h of [
  590, 640, 663, 664, 666, 940, 995, 996, 1000, 1260, 1327, 1328, 1329, 1630,
  1660,
])
  page("score" + h, { ...full, height: h });

const toggle = (control, all = false, index = 0) => ({
  index,
  kind: "toggle",
  control,
  all,
});
function staff(name, gesture, changes, grand = false) {
  cases[name] = {
    full: true,
    parts: grand ? 1 : 2,
    grand,
    changes,
    hold: 22,
    actions: "28 @52 18 @72 22 @70 " + gesture + " @45 c 18 @67",
  };
}
for (const [control, key] of Object.entries({
  mini: 50,
  vocal: 47,
  rest: 19,
  interpret: 23,
})) {
  staff(control, String(key), [toggle(control)]);
  staff(control + "Back", key + " @44 " + key, [
    toggle(control),
    toggle(control),
  ]);
}
staff("allSmall", "d42 50 u42", [toggle("mini", true)]);
staff("allRegular", "50 @46 d42 50 u42", [
  toggle("mini"),
  toggle("mini", true),
]);
staff("oneSmall", "d42 50 u42 @48 50", [toggle("mini", true), toggle("mini")]);
staff(
  "combined",
  "50 @52 47 @40 23 @40 19",
  ["mini", "vocal", "interpret", "rest"].map((c) => toggle(c)),
);
for (const [control, gesture] of [
  ["brace", "66,332 l L"],
  ["bracket", "66,332 r R"],
  ["join", "396,320 l L"],
]) {
  staff(control, gesture, [toggle(control, false, 1)]);
  staff(control + "All", "d42 " + gesture + " u42", [toggle(control, true, 1)]);
}
staff("bothGroups", "66,328 l L @40 66,328 r R", [
  toggle("brace", false, 1),
  toggle("bracket", false, 1),
]);
for (const [name, grand, index, from, to, independent] of [
  ["firstGap", false, 0, 272, 306, false],
  ["secondGap", false, 1, 330, 360, false],
  ["rightGap", false, 1, 330, 358, true],
  ["transfer", false, 0, 272, 306, true],
  ["giveBack", false, 0, 270, 232, true],
  ["minimum", false, 0, 270, 232, false],
  ["lowerGap", true, 1, 324, 348, true],
  ["minimumLower", true, 1, 330, 264, false],
  ["splitTop", true, 0, 270, 332, false],
  ["splitGive", true, 0, 274, 262, true],
  ["splitClamp", true, 0, 270, 332, true],
]) {
  const key = independent ? "r" : "l";
  staff(
    name,
    "86," + from + " " + key + " @16 86," + to + " " + key.toUpperCase(),
    [
      {
        kind: "move",
        index: grand ? 0 : index,
        lower: grand && !!index,
        delta: to - from,
        independent,
      },
    ],
    grand,
  );
}

function surface(p) {
  return { width: 896, height: p.height ?? 1432, dpi: 180 };
}
function printer(d, sheet) {
  const prt = readFileSync(
    join(
      "st",
      "NOTATOR.321",
      "PRINTER",
      "IMAGE",
      "IMG" + String(sheet.dpi).padEnd(3, "_") + "_0.PRT",
    ),
  );
  assert.equal(prt.length, 464);
  prt.writeUInt16BE(sheet.width, 44);
  prt.writeUInt16BE(sheet.height, 48);
  prt.fill(32, 244, 274);
  prt.write("C:\\PROBE.IMG", 244, "ascii");
  d.loadPrt(prt);
}
async function source(p, native = false) {
  const d = await newSonDocument();
  try {
    if (native) printer(d, surface(p));
    if (p.hi) d.setHiRes1536(true);
    d.setPrintPageLayout({
      ...d.printPageLayout(),
      rangeStart: p.start ?? 0,
      rangeEnd: (p.end ?? 12288) * (p.hi ? 2 : 1),
      flag3e8: true,
      flag3e9: false,
      barNumbersOn: true,
      pageNumbersOn: false,
      barsOrSize3ef: p.fixed ?? 0,
      flag3efBit0On: p.names ?? true,
    });
    for (let t = 0; t < (p.parts ?? 1); t++) {
      const offset = ["quiet", "rest"].includes(p.mode) ? 48 : 0;
      d.setTrackNotes(
        1,
        t,
        Array.from({ length: 64 }, (_, n) =>
          (p.mode === "chord" ? [60, 64, 67] : [65 + 2 * t]).map((key) => ({
            start: n * 192 + offset,
            end: (n + 1) * 192,
            key,
            velocity: 80,
          })),
        ).flat(),
      );
    }
    if (p.grand)
      d.setTrackStaffStyle(1, 0, {
        ...d.trackStaffStyle(1, 0),
        splitEnabled: true,
      });
    for (const [subtype, list] of [
      [84, p.lines],
      [85, p.scoreLines],
    ])
      for (const [bar, value] of list ?? [])
        assert(
          d.placeScoreSymbol(1, p.slot ?? 0, {
            subtype,
            tick: bar * 768,
            value,
          }) >= 0,
        );
    if (p.mode && p.mode !== "rest")
      for (let i = 0; i < 16; i++) {
        for (const s of [
          { subtype: 60, text: "ABCD", value: 0 },
          { subtype: 62, value: 4 },
        ])
          d.placeScoreSymbol(1, 0, { ...s, tick: i * 768 });
        if (p.mode === "extra")
          d.placeScoreSymbol(1, 0, { subtype: 85, tick: i * 768, value: 3 });
      }
    if (p.delay)
      d.setTrackParams(1, 0, {
        ...d.songData().tracks[0].params,
        delay: p.delay,
      });
    if (p.loop) d.setTrackLoop(1, 0, p.loop);
    if (p.meter) d.changeMeter(1536, 3, 4);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

function sheets(d, p, output = surface(p)) {
  const s = d.songData(),
    l = d.printPageLayout(),
    scale = s.fileTickScale;
  const all = s.patterns.find((t) => t.index === 1).tracks;
  const meta = Object.fromEntries(
    all.map((t) => [t.trackIndex, d.trackScoreMetadata(1, t.trackIndex)]),
  );
  const parts = p.full ? scoreParts(all, meta) : all.slice(0, 1);
  const o = {
    written: true,
    staffMode: "auto",
    displayQuantize: 0,
    keyFifths: null,
    fileTickScale: scale,
    separateBars: !!p.full,
    fullScore: !!p.full,
    range: scoreRange(l, scale),
  };
  const tracks = alignEngravedTracks(
    parts.map((t) =>
      engraveTrack(t, s.signatures, s.totalTicks, 768, o, meta[t.trackIndex]),
    ),
  );
  const geometry = staffLayout(tracks, output.dpi);
  const pages = paginateScore(
    tracks,
    geometry.height,
    output,
    l,
    d.globalScoreParams()?.scale,
  );
  return { parts, meta, pages, geometry, scale };
}
function body(bytes, p) {
  const blocks = [];
  for (let i = 0; i < (p.parts ?? 1); i++) {
    const start = bytes.readUInt32BE(1024 + 4 * (32 + i));
    let end = start + 44;
    while (end <= bytes.length - 6 && bytes.readUInt32BE(end) !== 0x7fffffff)
      end += 6;
    assert.ok(start && end <= bytes.length - 6);
    blocks.push(bytes.subarray(start, end));
  }
  return Buffer.concat(blocks);
}
async function actual(p, src) {
  const d = await openSonDocument(src ?? (await source(p)));
  try {
    if (p.changes) {
      for (const gesture of p.changes) {
        const { parts, meta } = sheets(d, p);
        d.applyStaffChanges(changeStaff(parts, meta, gesture.index, gesture));
      }
    } else
      for (const op of p.ops) {
        const { meta, pages, scale } = sheets(d, p);
        const action = op === "fix" ? "fix" : op[0] === "+" ? "grow" : "shrink";
        const edit = formatEdit(
          pages[0],
          action === "fix" ? 0 : Number(op.slice(1)) - 1,
          action,
          p.local ?? true,
          !!p.full,
          scale,
        );
        d.applyScoreFormat(1, 0, meta[0].revision, edit);
      }
    return body(Buffer.from(d.toBytes()), p);
  } finally {
    d.close();
  }
}
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function reference(dir, name, record = false) {
  const p = cases[name],
    src = await source(p, true),
    path = join(dir, name);
  const inputs = [
    [".SON", src],
    [".json", Buffer.from(plan({ ...p, capture: false }))],
    [".bin", Buffer.alloc(180, 254)],
  ];
  if (record) {
    mkdirSync(dir, { recursive: true });
    for (const [ext, b] of inputs) writeFileSync(path + ext, b, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        path + ".SON",
        "--input",
        path + ".bin",
        "--editor",
        path + ".json",
        "--work",
        path,
        "--seconds",
        "6",
        "--save-result",
      ],
      { stdio: "pipe" },
    );
  }
  for (const [ext, b] of inputs)
    assert(readFileSync(path + ext).equals(b), "Input differs from recording");
  return body(readFileSync(join(path, "result.SON")), p);
}
async function main() {
  const [dir, cmd, ...list] = process.argv.slice(2);
  assert(dir && ["compare", "export", "record"].includes(cmd));
  const saved = {};
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const b = await reference(dir, name, cmd === "record");
      if (cmd !== "export") {
        const a = await actual(cases[name]);
        const i = a.findIndex((v, i) => v !== b[i]);
        assert(
          a.equals(b),
          "Byte " +
            i +
            " differs, reference " +
            b[i] +
            " web " +
            a[i] +
            " (lengths " +
            b.length +
            "/" +
            a.length +
            ")",
        );
      }
      saved[name] = digest(b);
    } catch (e) {
      process.exitCode = 1;
      console.error(name, e.message.slice(0, 192));
    }
  }
  if (cmd === "export" && !process.exitCode)
    console.log(JSON.stringify(saved, null, 2));
  else console.log(Object.keys(saved).length, "score format captures", cmd);
}
if (require.main === module) void main();
module.exports = { cases, printer, sheets, source, actual, reference, digest };
