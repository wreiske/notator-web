// File -> Save SONG passes through C:13d76 first. Saving via the usual
// injected handler would silently skip the copy from N:135a2 into Slot 7.
const assert = require("node:assert/strict");
const {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const {
  atariKey,
  nameSequence,
  reviewMacro,
} = require("../../lib/notator/atari-keys.ts");
const { plan } = require("./gesture321.cjs");

const marker = "d56 57 u56 @38";
const right = (code) => atariKey("Key" + code, 1);
const A = right("A"),
  B = right("B"),
  UP = atariKey("ArrowUp"),
  DOWN = atariKey("ArrowDown");
const nav = [DOWN, DOWN, UP],
  several = [
    [A, nav],
    [B, [UP, DOWN, DOWN, UP, DOWN]],
  ];
const jump = [atariKey("KeyE"), atariKey("KeyM")];
const kick = nameSequence("KICK");
const cases = [
  ["track", [[A, kick]]],
  ["pattern", [[B, nameSequence("kick", true)]]],
  ["fresh", [[A, [DOWN, ...kick]]]],
  ["lower", [[B, nameSequence("clav")]]],
  ["punctuation", [[right("Z"), nameSequence(";'`\\,./[")]]],
  ["shifted", [[right("E"), nameSequence(':"~|<>?{')]]],
  ["shiftNumber", [[right("G"), nameSequence("!@#$%^&*")]]],
  ["number", [[right("R"), nameSequence("01356789")]]],
  [
    "keypad",
    [
      [
        A,
        [..."123456789"]
          .map((n) => atariKey("Numpad" + n))
          .concat([..."0123456"].map((n) => atariKey("Numpad" + n, 2))),
      ],
    ],
  ],
  ["arrow", [[right("H"), nav]]],
  ["cycle", [[right("C"), [atariKey("KeyC"), atariKey("KeyC")]]]],
  ["solo", [[right("X"), [atariKey("KeyO"), atariKey("KeyO")]]]],
  ["eventToRmg", [[A, jump]], [], { events: true }],
  ["several", several],
  ["eraseFirst", [[A, []]], several],
  ["eraseLast", [[B, []]], several],
  ["replaceFirst", [[A, [UP, DOWN]]], several],
  ["replaceLast", [[B, [DOWN]]], several],
  ["replaceLonger", [[B, kick]], several],
  ["three", [[right("Q"), nav]], several],
  ["left", [[atariKey("KeyA", 2), nav]]],
  ["functionL", [[atariKey("F1", 2), nav]]],
  ["functionR", [[atariKey("F10", 1), nav]]],
  ["first", [[atariKey("F1"), nav]]],
  ["control", [[atariKey("KeyA", 4), nav]]],
  ["alt", [[atariKey("KeyA", 8), nav]]],
  ["pointer", [], [], { mouse: true }],
  ["readNames", [], [[B, kick]], { press: B, name: "KICK" }],
  ["readEvent", [], [[A, jump]], { press: A, events: true, quick: true }],
  ["readHeld", [], [[A, jump]], { press: A, events: true }],
  ["main", []],
  [
    "readSelection",
    [],
    [[A, [DOWN, DOWN, ...kick]]],
    { press: A, name: "KICK", slot: 2 },
  ],
];
function press(key) {
  const { scan, modifiers } = key;
  const mods = [54, 42, 29, 56].filter((_, b) => modifiers & (1 << b));
  // The Hatari socket treats single digits as typed characters.
  const sc = scan >= 84 && scan <= 93 && modifiers & 3 ? scan - 25 : scan;
  const v = sc === 8 || sc === 9 ? String(sc - 1) : String(sc).padStart(2, "0");
  return [
    ...mods.map((m) => "d" + m),
    v,
    ...mods.reverse().map((m) => "u" + m),
  ].join(" ");
}
function gesture([, edits, , opts = {}]) {
  const actions = ["28 @80"];
  if (opts.events) actions.push("18 @120");
  if (opts.mouse)
    actions.push(marker, press(A), "@35 80 @53 302,138 l L @39 80 @37", marker);
  for (const [trigger, keys] of edits) {
    actions.push(marker, press(trigger), "@28");
    for (const key of keys)
      actions.push(press(key), key.scan === 18 ? "@93" : "@12");
    actions.push("@24", marker);
  }
  if (opts.press) {
    // Holding the trigger's Shift through the second simulated key changes
    // the command on this ST. Compare both the tap and the long hold.
    const down = press(opts.press);
    actions.push(opts.quick ? down.replace(" u54", " @-16 u54") : down, "@279");
  }
  if (opts.events) actions.push("@80 c 462,372 l L @94");
  // Trigger the real Save SONG menu as the last click, after VBL 2600.
  actions.push("@90 c @895 90,8 @49 90,42 @49 l L");
  return plan({ actions: actions.join(" "), capture: false });
}
function area(buffer) {
  const at = buffer.readUInt32BE(1024 + 7 * 4) + 44 + 0x2a1c;
  return buffer.subarray(at, at + 1000);
}
function apply(d, edits) {
  let bank = d.keyMacros();
  for (const [key, body] of edits)
    bank = d.recordKeys(bank.revision, key, body);
  return bank;
}
async function src(preset = []) {
  const d = await newSonDocument();
  try {
    d.setArrangeMode(false);
    assert(d.createTrack(1, 0));
    d.setTrackNotes(1, 0, [{ start: 0, end: 48, key: 65, velocity: 66 }]);
    d.renameTrack(1, 0, "ACCENT");
    apply(d, preset);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function compare(dir, item) {
  const [name, edits, preset, opts = {}] = item;
  const path = join(dir, name),
    bytes = await src(preset);
  assert(bytes.equals(readFileSync(path + ".SON")), name + " · input");
  assert.equal(
    gesture(item),
    readFileSync(path + ".json", "utf8"),
    name + " · gesture",
  );
  const saved = readFileSync(join(path, "result.SON"));
  const d = await openSonDocument(bytes),
    atari = await openSonDocument(saved);
  try {
    const bank = atari.keyMacros();
    if (opts.mouse) {
      const a = bank.entries[0].actions;
      assert.deepEqual(
        a.map((m) => m.type),
        ["key", "pointer", "wait", "pointer", "wait", "key"],
      );
      assert.equal(a[1].buttons, 2);
      assert.equal(a[3].buttons, 0);
      assert.equal(a[1].x, a[3].x);
      assert.equal(a[1].y, a[3].y);
      assert(!reviewMacro(bank.entries[0], { slot: 0, tracks: 16 }).plan);
      const before = area(saved);
      const fresh = apply(atari, [[B, nav]]);
      assert.deepEqual(fresh.entries[0], bank.entries[0]);
      assert(
        area(Buffer.from(atari.toBytes()))
          .subarray(0, bank.used * 4)
          .equals(before.subarray(0, bank.used * 4)),
      );
    } else {
      const want = apply(d, edits);
      const raw = area(Buffer.from(d.toBytes())),
        reference = area(saved);
      assert(
        raw.equals(reference),
        name +
          " · " +
          reference.subarray(0, 84).toString("hex") +
          " vs " +
          raw.subarray(0, 84).toString("hex"),
      );
      assert.deepEqual(bank, want);
      const naming = bank.entries.at(-1);
      const preview = naming && reviewMacro(naming, { slot: 0, tracks: 16 });
      if (
        preview?.plan?.changes.length &&
        (opts.name ||
          [
            "track",
            "pattern",
            "fresh",
            "lower",
            "number",
            "shifted",
            "punctuation",
            "shiftNumber",
            "replaceLonger",
          ].includes(name))
      ) {
        const edits = preview.plan.changes.map(({ slot, pattern, name }) => ({
          pattern: 1,
          track: pattern ? undefined : slot,
          name,
        }));
        d.nameParts(edits);
        const test = Buffer.from(d.toBytes());
        for (const part of edits) {
          const fields = (buf) => {
            if (part.track == null) {
              const at =
                buf.readUInt32BE(1024 + 4 * 7) + 44 + 0x100 + 8 * part.pattern;
              return buf.subarray(at, at + 8).toString("hex");
            }
            const start = buf.readUInt32BE(1024 + 4 * (32 + part.track));
            return buf.subarray(start, start + 44).toString("hex");
          };
          assert.deepEqual(
            fields(test),
            fields(saved),
            name + " · named field",
          );
        }
      }
      if (opts.name) {
        const location =
          saved.readUInt32BE(1024 + 4 * (32 + (opts.slot ?? 0))) + 22;
        assert.equal(
          saved
            .subarray(location, location + 8)
            .toString()
            .trimEnd(),
          opts.name,
          name,
        );
      }
      if (opts.events) {
        const img = readdirSync(path)
          .filter((f) => /^\d+\.png$/.test(f))
          .sort()[0];
        // Use a separately captured direct M as the reference for the RMG title.
        const title = async (p) =>
          require("sharp")(p)
            .extract({ left: 210, top: 100, width: 168, height: 25 })
            .greyscale()
            .raw()
            .toBuffer();
        const ref = join(dir, name === "readHeld" ? "main" : "direct");
        const png = readdirSync(ref).find((f) => /^\d+\.png$/.test(f));
        const pixels = await title(join(ref, png));
        assert(pixels.includes(0) && pixels.includes(255));
        assert(
          pixels.equals(await title(join(path, img))),
          name + " · destination",
        );
      }
    }
    return bank.entries.reduce((s, m) => s + m.actions.length, 0);
  } finally {
    d.close();
    atari.close();
  }
}
async function record(dir, item) {
  const [name, , preset] = item,
    path = join(dir, name);
  const gestures =
    name === "direct"
      ? plan({
          actions:
            "28 @80 50 @140 c 462,372 l L @99 @942 90,8 @49 90,42 @49 l L",
          capture: false,
        })
      : gesture(item);
  writeFileSync(path + ".SON", await src(preset), { flag: "wx" });
  writeFileSync(path + ".json", gestures, { flag: "wx" });
  writeFileSync(path + ".bin", Buffer.alloc(180, 254), { flag: "wx" });
  const seconds = Math.ceil(JSON.parse(gestures).at(-1)[0] / 71) + 5;
  await exec("python3", [
    "-B",
    join(__dirname, "midi321.py"),
    path + ".SON",
    "--work",
    path,
    "--editor",
    path + ".json",
    "--input",
    path + ".bin",
    "--seconds",
    String(seconds),
    "--save-result",
  ]);
}
async function main() {
  const [folder, mode, ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare"].includes(mode));
  const dir = resolve(folder);
  mkdirSync(dir, { recursive: true });
  const queue = cases.filter(([name]) => !names.length || names.includes(name));
  if (mode === "record" && (!names.length || names.includes("direct")))
    queue.unshift(["direct"]);
  let passed = 0,
    actions = 0;
  async function work() {
    for (let next; (next = queue.shift());) {
      try {
        if (mode === "record") await record(dir, next);
        else actions += await compare(dir, next);
        passed++;
      } catch (e) {
        console.error(next[0], e.message.slice(-650));
        process.exitCode = 1;
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, work));
  console.log({ mode, passed, actions });
}
if (require.main === module) void main();
module.exports = { cases, area, apply, src };
