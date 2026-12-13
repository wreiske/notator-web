// Operation-specific .SON comparisons against 3.21. Keep every real save
// private. Only the generated inputs and key gestures are reproducible here.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const { plan } = require("./gesture321.cjs");

const cases = [];
for (const config of ["normal", "high", "double"]) {
  const hi = config === "high",
    upper = config === "double";
  function add(kind, k, actions, extra = {}) {
    cases.push({
      name: config + "-" + kind + "-" + k,
      hi,
      upper,
      kind,
      k,
      actions,
      ...extra,
    });
  }
  for (let k = 3; k <= 10; k++) {
    add("store", k, `d42 ${58 + k} u42`);
    add("recall", k, String(58 + k));
  }
  const click = (...tracks) =>
    tracks
      .map(
        (t) =>
          `202,${100 + (t - 1) * (upper ? 8 : 16) + (upper ? 4 : 8)} l L @18`,
      )
      .join(" ");
  const set = upper ? [2, 14, 17, 32] : [1, 8, 16];
  for (let k = 1; k <= 10; k++) {
    add(
      "group",
      k,
      `${click(...set)} 30 @72 ${click(4, 8, upper ? 17 : 13)} d56 ${58 + k} u56 @43`,
      { set },
    );
  }
  // Flipping upper bits even on a 16-track song tests the dormant mask.
  for (const arrange of [true, false]) {
    const suffix = arrange ? "A" : "P";
    const recall = "d56 61 u56 @43";
    const clear = "d56 62 u56 @43";
    for (const [kind, keys, record, play] of [
      ["select", recall, false, false],
      ["play", "112 @214 " + recall, false, true],
      ["take", "108 @57 112 @54 57 @116 " + recall, true, true],
      ["stationary", `108 @57 57 @104 ${recall} c @120 ${clear}`, true, false],
    ]) {
      add(
        kind,
        suffix,
        keys + " c @102" + (record || play ? " 114 @86 c" : ""),
        { record, play, arrange, seed: true },
      );
    }
  }
}
for (const arrange of [true, false]) {
  const suffix = arrange ? "on" : "off";
  for (const launch of [1, 2])
    for (const select of [1, 2])
      for (const use of [0, 3, 4]) {
        const choice = select === 1 ? "" : "2 @94 ";
        const keys = use ? `d56 ${58 + use} u56 @43 ` : "";
        cases.push({
          name: `cursor-${suffix}-${launch}-${select}-${use}`,
          kind: "cursor",
          launch,
          select,
          arrange,
          use,
          seed: true,
          actions: choice + keys + "410,330 c 112 @183 c 114 @84 c",
        });
      }
  for (const [i, digits] of [
    "2 1",
    "2 @46 1",
    "2 @52 1",
    "2 1 5",
    "2 1 5 6",
    "1 0",
    "2 @76 3",
    "9 9",
  ].entries()) {
    cases.push({
      name: "digits-" + suffix + "-" + i,
      kind: "digits",
      digits,
      arrange,
      actions: digits + " @120 418,350 c",
    });
  }
}
function gesture(item) {
  return plan({
    actions: `28 @${item.seed ? 821 : 88} ${item.actions} @120 c @871 90,8 @48 90,42 @37 l L`,
    capture: false,
  });
}
async function src({ hi, upper, arrange = false, k, set, seed, launch, use }) {
  const d = await newSonDocument();
  try {
    if (hi) d.setHiRes1536(true);
    d.setArrangeMode(arrange);
    for (let t = 0; t < (upper || launch ? 32 : 16); t++) {
      const p = 1 + (t >> 4),
        slot = t % 16;
      d.createTrack(p, slot);
      d.renameTrack(p, slot, "row" + (t + 1));
      d.setTrackNotes(
        p,
        slot,
        Array.from({ length: 32 }, (_, i) => ({
          start: i * 96,
          end: i * 96 + 24,
          key: t + 34,
          velocity: 83,
        })),
      );
    }
    if (upper) d.setSongFlags({ ...d.songFlags(), tracks32PerPattern: true });
    d.setTransport({
      ...d.playerSong().transport,
      cycle: false,
      playClick: false,
      midiClick: false,
      countInTicks: 0,
      leftLocator: hi ? 77.5 : 76,
      rightLocator: hi ? 1111.5 : 1017,
    });
    if (set) {
      // Our EmuTOS keyboard folds Alt+Shift+Fn to Alt+Fn. Let SL's
      // own macro interpreter deliver the shifted BIOS code intact.
      const trigger = { modifiers: 0, scan: 30, ascii: 97 };
      d.recordKeys(d.keyMacros().revision, trigger, [
        { modifiers: 10, scan: 83 + k, ascii: 0 },
      ]);
    }
    const b = Buffer.from(d.toBytes());
    if (seed) {
      b.writeUInt16BE(0xc08b, 0x2c);
      b.writeUInt16BE(0x8003, 0x2e8);
    }
    if (launch) {
      const at = b.readUInt32BE(1036) + 44;
      b[at] = launch;
      if (use !== 3) {
        b[at + 6] = 0x83;
        b.writeUInt16BE(0xc08b, at + 10);
      }
    }
    return b;
  } finally {
    d.close();
  }
}
async function capture(folder, item) {
  const path = join(folder, item.name),
    operations = gesture(item);
  writeFileSync(path + ".SON", await src(item), { flag: "wx" });
  writeFileSync(path + ".json", operations, { flag: "wx" });
  writeFileSync(path + ".bin", Buffer.alloc(180, 254), { flag: "wx" });
  const seconds = Math.ceil(JSON.parse(operations).at(-1)[0] / 71) + 5;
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
  const queue = cases.filter((c) => !names.length || names.includes(c.name));
  assert(queue.length && (!names.length || queue.length === names.length));
  let passed = 0;
  async function work() {
    while (queue.length) {
      const item = queue.shift();
      if (mode === "record") await capture(dir, item);
      else await compare(dir, item);
      passed++;
      if (mode === "record") console.log(item.name);
    }
  }
  await Promise.all(Array.from({ length: 4 }, work));
  console.log({ mode, passed });
}
if (require.main === module) void main();
module.exports = { cases, src, gesture };

// The generated track has only notes plus the recorded P_USER commands.
function commands(b) {
  const out = [];
  for (
    let a = b.readUInt32BE(1024 + 37 * 4) + 44;
    a + 6 <= b.length && b.readUInt16BE(a) !== 0x7fff;
    a += 6
  ) {
    if (b[a + 1] >> 4 === 7) out.push(b.subarray(a, a + 6));
  }
  return out;
}
function lastChord(path) {
  const { wire } = require("./midi-reference.cjs");
  const { messages } = wire(join(path, "midi.txt"));
  const notes = messages.filter((m) => m.bytes[0] >> 4 === 9 && m.bytes[2]);
  const last = notes.at(-1).time;
  return notes.filter((m) => last - m.time < 100).map((m) => m.bytes[1] - 33);
}
const tick = (b) => b.readUInt32BE() & 0xfffff;
async function compare(dir, item) {
  const { name, kind, k, hi, set, upper, record, play } = item;
  const path = join(dir, name),
    bytes = await src(item);
  assert.equal(
    readFileSync(path + ".json", "utf8"),
    gesture(item),
    name + " · gesture",
  );
  assert(bytes.equals(readFileSync(path + ".SON")), name + " · input");
  const saved = readFileSync(join(path, "result.SON"));
  const d = await openSonDocument(bytes);
  try {
    const arm = (key, store) => {
      const row = d.arrangementSnapshot();
      d.muteGroup(key, store, 0, row.revision);
    };
    if (kind === "digits") {
      const { PatternDigits } = require("../../lib/notator/memory-keys.ts");
      const digits = new PatternDigits();
      let last;
      for (const [frame, action] of JSON.parse(gesture(item))) {
        if (!/^keypress [0-9]$/.test(action)) continue;
        last = digits.press(+action.slice(-1), (frame * 1000) / 71.2, d);
      }
      assert.equal(saved[0x326], last, name + " · selected");
      d.inspectPattern(last);
      assert.equal(d.playerSong().patterns[last].index, last);
      assert(bytes.equals(Buffer.from(d.toBytes())));
    } else if (kind === "cursor") {
      if (item.use) arm(item.use, false);
      const current = item.arrange ? item.launch : item.select;
      assert.equal(
        saved[0x326],
        item.arrange && item.select === 1 ? item.launch : item.select,
        name + " · selected pattern",
      );
      const tracks = item.arrange
        ? d.rowTracks(0)
        : d.patternTracks(item.select);
      const notes = tracks
        .filter((t) => t.events.some((e) => e.type === "note_on"))
        .map((t) => t.slot - 31);
      assert(
        notes.length > 0 && notes.every((k) => Math.ceil(k / 16) === current),
      );
      assert.deepEqual(lastChord(path), notes, name + " · final MIDI");
    } else if (kind === "store" || kind === "recall") {
      const r = d.locatorMemory(k, kind === "store");
      if (kind === "recall")
        assert.equal(
          saved.readUInt32BE(0x384),
          7680 + r.left * (hi ? 2 : 1),
          name + " · locate",
        );
      assert.equal(d.playerSong().transport.cycle, false);
    } else if (set) {
      const row = d.arrangementSnapshot();
      const bits = set.reduce((v, n) => v | (1 << (n - 1)), 0);
      d.applyArrangement(row.revision, [
        {
          index: 0,
          entry: {
            ...row.entries[0],
            muteMask: bits & 65535,
            muteMaskHi: bits >>> 16,
          },
        },
      ]);
      arm(k, true);
      arm(k === 1 ? 2 : 1, false);
      arm(k, false);
    } else {
      const expected = commands(saved);
      let monitor;
      if (record) {
        assert.equal(
          expected.length,
          play ? 5 : 10,
          name + " · saved commands",
        );
        d.recordStart("overdub", 1, 5);
        d.recordInPattern(false, 0, 0, 0);
        const at = (tick(expected[0]) - 7680) / (hi ? 2 : 1);
        const { revision } = d.arrangementSnapshot();
        assert.equal(d.recordGroupRecall(at, 3, 0, revision), 0x408b);
        if (!play) assert.equal(d.recordGroupRecall(0, 4, 0, revision), 0x408b);
        monitor = item.arrange ? d.rowTracks(0) : d.patternTracks(1);
        assert(bytes.equals(Buffer.from(d.toBytes())), name + " · uncommitted");
        const events = d.recordCommit();
        assert.equal(events.eventsWritten, expected.length);
        const played = commands(Buffer.from(d.toBytes()));
        assert.equal(played.length, expected.length);
        for (const [i, e] of expected.entries()) {
          // A physical group recall may span several running timer interrupts.
          // Compare every command at the time of the first, preserving its
          // complete status, channel, flags, order and quantize memory.
          const spread = tick(e) - tick(expected[0]);
          assert(
            spread >= 0 && spread <= (play ? (hi ? 12 : 6) : 0),
            name + " · spread " + spread,
          );
          const normalized = Buffer.from(e);
          normalized.writeUInt32BE(e.readUInt32BE() - spread);
          assert.deepEqual(played[i], normalized, name + " · P_USER " + i);
        }
      }
      if (!record) arm(3, false);
      if (play) {
        const mask = record ? 0x408b : 0x8003c08b;
        const target = Array.from(
          { length: upper ? 32 : 16 },
          (_, i) => i + 1,
        ).filter((n) => !(mask & (1 << (n - 1))));
        assert.deepEqual(lastChord(path), target, name + " · final MIDI");
        const tracks =
          monitor ?? (item.arrange ? d.rowTracks(0) : d.patternTracks(1));
        assert.deepEqual(
          tracks
            .filter((t) => t.events.some((e) => e.type === "note_on"))
            .map((t) => t.slot - 31),
          target,
          name + " · playback",
        );
      }
    }
    const out = Buffer.from(d.toBytes());
    for (const [a, b] of [
      [0x28, 0x3c],
      [0x2e4, 0x2f8],
      [0x388, 0x3d8],
    ]) {
      assert(
        out.subarray(a, b).equals(saved.subarray(a, b)),
        name + " · header " + a.toString(16),
      );
    }
    for (const [a, b] of [
      [6, 12],
      [22, 24],
    ]) {
      const part = (x) => {
        const s = x.readUInt32BE(1036) + 44;
        return x.subarray(s + a, s + b);
      };
      assert.deepEqual(part(out), part(saved), name + " · arrange mask");
    }
  } finally {
    d.close();
  }
}
module.exports.compare = compare;
