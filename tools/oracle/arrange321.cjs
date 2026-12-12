// Offline tests of the 3.21 K (Graphic Arrange) window. The whole .ARR
// block is compared, including simultaneous launches and extension tags.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const {
  graphicMove,
  graphicInsert,
  paintMute,
  removeLaunch,
  resizeChain,
  changePickup,
} = require("../../lib/notator/arrangement.ts");
const first = "28 @60 37 @62 ";
const select = "46,166 l L @62 ";
const cases = {};
function add(name, actions, edit, mode = "normal", hold = 4) {
  cases[name] = { actions: first + actions, edit, mode, hold };
}
const set = (index, fields) => (e) => [
  { index, entry: { ...e[index], ...fields } },
];
const move = (i, to, chain) => (e) => [graphicMove(e, i, to, chain)];
const insert = (i, to, chain) => (e) => [graphicInsert(e, i, to, chain)];
add("move", "48,166 l @30 48,180 @20 L @55", move(3, 3840, 0));
add("up", "46,156 l @20 46,148 @20 L @50", move(0, -768, 0));
add("side", "88,136 l @26 166,156 @20 L @55", move(1, 1536, 3));
add("diagonal", "50,146 l @22 86,166 @20 L @42", move(0, 1536, 1));
add("length", "62,152 l @15 62,166 @22 L @40", (e) => resizeChain(e, 0, 3840));
add("length2", "44,166 l L @12 62,178 l @23 62,190 @21 L @55", (e) =>
  resizeChain(e, 3, 5376),
);
add("delete", "46,160 l L @20 83 @36", (e) => removeLaunch(e, 3, true));
add("insert", "168,144 r R @36", insert(0, 2304, 3));
add("copy", "d42 46,166 l @20 166,190 @20 L u42 @50", insert(3, 4608, 3));
add(
  "transpose",
  select + "162,346 l L @88",
  set(3, { transpose: 13 }),
  "normal",
  22,
);
add(
  "cut",
  select + "78,348 l @12 78,342 L @58",
  (e) => [{ index: 3, entry: changePickup(e[3], -132) }],
  "normal",
  22,
);
add(
  "pickup",
  select + "100,346 l L @90",
  (e) => [{ index: 3, entry: changePickup(e[3], 59) }],
  "normal",
  22,
);
add("locators", "14,130 d42 l L u42 @20 14,204 d42 r R u42 @55", () => []);
for (const [i, y] of [
  [0, 110],
  [1, 124],
  [7, 226],
  [15, 354],
])
  add("mute" + (i + 1), select + "202," + y + " l L @65", (e) => [
    { index: 3, entry: paintMute(e[3], i, true) },
  ]);
add("paint", "46,166 l L @40 202,114 l @34 202,190 @30 L @45", (e) => [
  {
    index: 3,
    entry: [0, 1, 2, 3, 4, 5].reduce((a, i) => paintMute(a, i, true), e[3]),
  },
]);
for (const mode of ["masks", "paired"]) {
  const bank = mode === "paired" ? 2 : 3;
  const x = bank === 2 ? 126 : 166;
  add(
    mode + "Copy",
    "d42 46,166 l @20 " + x + ",190 @20 L u42 @50",
    insert(bank, 4608, bank),
    mode,
  );
  add(
    mode + "Insert",
    "46,166 r @22 " + x + ",190 @22 R @50",
    insert(0, 4608, bank),
    mode,
  );
}
async function source(mode) {
  const d = await newSonDocument();
  try {
    while (d.arrangeEntries().length) d.deleteArrangeEntry(0);
    d.setArrangeMode(true);
    for (let p = 1; p <= 4; p++)
      d.setTrackNotes(
        p,
        0,
        Array.from({ length: 16 }, (_, i) => ({
          key: 55 + p * 3,
          velocity: 88,
          start: i * 192,
          end: i * 192 + 105,
        })),
      );
    for (const [i, [tick, chain, pattern]] of [
      [0, 0, 1],
      [0, 1, 2],
      [1536, 2, 3],
      [3072, 0, 4],
      [3072, 1, 2],
      [4608, 0, 1],
      [6144, 0, 0],
    ].entries())
      d.insertArrangeEntry({
        tick,
        chain,
        pattern,
        name: "Verse " + (i + 1),
        muteMask: 2 << i,
        transpose: i,
        upbeatTicks: i === 3 ? 60 : 0,
      });
    if (mode !== "normal") {
      for (const [i, e] of d.arrangeEntries().entries())
        d.updateArrangeEntry(i, {
          ...e,
          muteMaskHi: 0x240 + i,
          muteMask: 0x8102 + i * 2,
        });
      if (mode === "paired") for (const i of [4, 1]) d.deleteArrangeEntry(i);
    }
    const b = d.toBytes();
    if (mode === "paired") b[0x32b] |= 1;
    return b;
  } finally {
    d.close();
  }
}
function plan({ actions, hold }) {
  const list = [];
  let x = 320,
    y = 200,
    t = -960;
  function add(s, d = 22) {
    list.push([t, s]);
    t += d;
  }
  for (const a of actions.split(" ")) {
    if (a.startsWith("@")) {
      t += +a.slice(1);
      continue;
    }
    if (a.includes(",")) {
      const [tx, ty] = a.split(",").map(Number);
      for (
        let n =
          1 + Math.floor(Math.max(Math.abs(tx - x), Math.abs(ty - y)) / 96);
        n;
        n--
      ) {
        const dx = Math.round((tx - x) / (2 * n)),
          dy = Math.round((ty - y) / (2 * n));
        add("relmouse " + dx + " " + dy, n === 1 ? 22 : 11);
        x += dx * 2;
        y += dy * 2;
      }
    } else if (/^[du]/.test(a))
      add((a[0] === "d" ? "keydown " : "keyup ") + a.slice(1));
    else if (/^\d+$/.test(a)) add("keypress " + a);
    else
      add(
        { l: "leftdown", L: "leftup", r: "rightdown", R: "rightup" }[a],
        hold,
      );
  }
  add("capture");
  return JSON.stringify(list);
}
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function actual(name) {
  const p = cases[name],
    d = await openSonDocument(await source(p.mode));
  try {
    const state = d.arrangementSnapshot(),
      original = d.saveArr(),
      writes = p.edit(state.entries);
    d.applyArrangement(state.revision, writes);
    if (name === "locators")
      d.setTransport({
        ...d.songData().transport,
        leftLocator: 1536,
        rightLocator: 6144,
      });
    const result = await body(d.toBytes());
    if (writes.length) {
      d.undoArrangement(d.arrangementSnapshot().revision);
      assert.deepEqual(d.saveArr(), original);
    }
    return result;
  } finally {
    d.close();
  }
}
async function body(bytes) {
  const d = await openSonDocument(bytes);
  try {
    const t = d.songData().transport;
    return Buffer.concat([
      Buffer.from(d.saveArr()),
      Buffer.from(JSON.stringify([t.leftLocator, t.rightLocator])),
    ]);
  } finally {
    d.close();
  }
}
async function reference(dir, name, record = false) {
  const p = cases[name],
    src = await source(p.mode),
    path = join(dir, name);
  const inputs = [
    [".SON", src],
    [".json", Buffer.from(plan(p))],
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
    assert.ok(
      readFileSync(path + ext).equals(b),
      "Input differs from recording",
    );
  return body(readFileSync(join(path, "result.SON")));
}
async function main() {
  const [dir, cmd, ...list] = process.argv.slice(2);
  assert(dir && ["compare", "record", "export"].includes(cmd));
  const saved = {};
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const b = await reference(dir, name, cmd === "record");
      if (cmd === "compare") {
        const a = await actual(name);
        const i = a.findIndex((v, i) => v !== b[i]);
        assert.ok(
          a.equals(b),
          "Byte " + i + " differs, reference " + b[i] + " web " + a[i],
        );
      }
      saved[name] = digest(b);
    } catch (e) {
      process.exitCode = 1;
      console.error(name, e.message.slice(0, 128));
    }
  }
  if (cmd === "export" && !process.exitCode)
    console.log(JSON.stringify(saved, null, 2));
  else console.log(Object.keys(saved).length, "Graphic Arrange captures", cmd);
}
if (require.main === module) void main();
module.exports = { cases, source, actual, reference, digest };
