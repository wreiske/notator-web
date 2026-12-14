// Long runs and short probes near the Atari transport limits. File-backed
// Hatari output only. Compare the real-time interrupt and the screen poll
// separately, since the latter can terminate a run before the former.
const { song } = require("./launch321.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const fs = require("node:fs"),
  { join } = require("node:path"),
  assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const full = {
  arr: [250, 2, true, 665],
  pattern: [250, 2, false, 665],
  standard: [250, 1, true, 1335],
  normal: [140, 2, false, 1180],
};
const boundary = {};
for (const bpm of [25, 46, 60, 120, 144, 145, 250])
  for (const scale of [1, 2])
    boundary[bpm + "-" + scale] = [bpm, scale, true, 6];
const positions = { last: [120, 1, true, 6], beyond: [120, 1, true, 6] };
const rows = {};
for (const bpm of [120, 145])
  for (const scale of [1, 2])
    for (const placement of [
      "marker",
      "split",
      "splitmarker",
      "onmarker",
      "same",
      "near",
      "before",
    ])
      rows[placement + "_" + bpm + "_" + scale] = [
        bpm,
        scale,
        true,
        5,
        placement,
      ];
const cases = { ...full, ...boundary, ...positions, ...rows };

async function input(name) {
  const [tempo, scale, arrange, , placement] = cases[name];
  if (placement) {
    // Keep the first boundary song unchanged up to the new commands.
    const d = await openSonDocument(await input("120-" + scale));
    try {
      const edge = 1038848 / scale;
      d.setTempo(tempo);
      const first = d.arrangeEntries()[0];
      function insert(tick, pattern) {
        const entry = { ...first, tick, pattern };
        if (!pattern) entry.name = "";
        assert(d.insertArrangeEntry(entry) >= 0);
      }
      if (placement.startsWith("split")) insert(edge + 64, 2);
      if (placement === "onmarker") insert(edge, 2);
      if (placement === "before") insert(edge - 24, 2);
      if (placement.endsWith("marker") || placement === "before")
        insert(edge + 128, 0);
      if (placement === "same") insert(edge, 0);
      if (placement === "near") insert(edge - 16, 0);
      if (
        placement.startsWith("split") ||
        placement === "onmarker" ||
        placement === "before"
      ) {
        d.createTrack(2, 0);
        const offset = placement === "before" ? 20 : 0;
        for (let i = 0; i < 10; i++)
          assert(d.insertEvent(2, 0, 11, i + offset, 5, i + 64, 0) >= 0);
      }
      return Buffer.from(d.toBytes());
    } finally {
      d.close();
    }
  }
  const doc = await openSonDocument(await song(tempo, scale, 0));
  try {
    while (doc.arrangeEntries().length > 1) doc.deleteArrangeEntry(1);
    doc.setArrangeMode(arrange);
    if (name in full) {
      for (const [i, n] of [3, 7].entries()) {
        doc.setTrackNotes(1, i, [
          { start: 0, end: 62, key: 60 + i, velocity: 87 },
          { start: 97, end: 125, key: 57 + i, velocity: 77 },
        ]);
        assert(doc.setTrackLoop(1, i, n));
      }
      doc.setTrackNotes(1, 2, [
        { start: 35, end: 159, key: 70, velocity: 100 },
      ]);
    } else {
      const pointer = name in positions;
      const edge = (0xff800 - 7680) / scale;
      const left = pointer
        ? (name === "last" ? 0x3fff : 0x4000) * 48
        : edge - 192;
      doc.setTransport({
        ...doc.songData().transport,
        cycle: true,
        leftLocator: left,
        rightLocator: left + 384,
      });
      doc.createTrack(1, 0);
      if (pointer) doc.insertEvent(1, 0, 11, left + 4, 3, 1, 0);
      else
        for (let i = 0; i < 68; i++)
          assert(doc.insertEvent(1, 0, 11, edge + i - 4, 3, i, 0) >= 0);
    }
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}

async function compare(doc, folder, name) {
  const s = doc.songData(),
    scale = s.fileTickScale;
  const ref = wire(join(folder, "midi.txt")),
    pointer = name in positions,
    long = name in full;
  const entries = JSON.parse(fs.readFileSync(join(folder, "setup.json")));
  const { pollAfter, lastTick } = s.atariStop;
  assert.equal(lastTick * scale, 1038848);
  assert.equal(pollAfter * scale, 1037824);
  const placement = rows[name]?.[4];
  if (!placement || placement === "split") assert(s.stopTick == null);
  else
    assert.equal(
      s.stopTick,
      lastTick + (placement === "near" ? -16 : placement === "same" ? 0 : 128),
    );
  const end = long ? lastTick + 64 : 3456;
  const timeline = [];
  const configure = (e) => e.setEndingMode("atari");
  const b = await playback(doc, s, 0, end, timeline, configure);
  assert.equal(b.late, 0);
  const raw = ref.messages.map((m) => m.bytes);
  const pointers = raw
    .filter((m) => m[0] === 242)
    .map((m) => m[1] + 128 * m[2]);
  if (pointer) {
    if (name === "last")
      assert(pointers.length >= 2 && pointers.every((n) => n === 0x3fff));
    else assert.equal(pointers.length, 0);
    const actual = timeline.filter((m) => m.bytes[0] < 248).map((m) => m.bytes);
    assert.deepEqual(actual.slice(0, raw.length), raw);
    assert.equal(b.closed, false);
    console.log(name, raw.length, "events", pointers.length, "SPP");
    return;
  }
  assert.equal(b.closed, true);
  assert.deepEqual(b.transport, ref.transport);
  assert.deepEqual(b.spp, pointers);
  const sweep = Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]);
  assert.deepEqual(raw.splice(-16), sweep);
  assert.deepEqual(b.immediate.filter((m) => m[1] === 123).slice(-16), sweep);
  const stop = entries.find((e) => e.branch === "limit" || e.branch === "stop");
  const expected = raw.filter((m) => m[0] !== 242);
  const actual = b.messages.map((m) => m.bytes);
  if (placement) {
    assert.equal(ref.clocks.length, b.clocks.length);
    // The incoming row owns the last tick. P_PATT 0 there precedes a
    // controller on the outgoing row. An earlier Stop wins outright.
    const values =
      placement === "near"
        ? []
        : placement === "same"
          ? [0, 1, 2, 3]
          : placement === "before"
            ? [64, 65, 66, 67, 68]
            : placement === "onmarker"
              ? [0, 1, 2, 3, 64]
              : [0, 1, 2, 3, 4];
    assert.deepEqual(
      actual.map((m) => m[2]),
      values,
    );
    assert.deepEqual(actual, expected.slice(0, actual.length));
    if (placement === "near") assert(!stop);
    else assert.equal(stop?.branch, "limit");
    const extra = expected.slice(actual.length);
    if (extra.length) {
      assert(
        stop.live > lastTick * scale &&
          ["onmarker", "before"].includes(placement),
      );
      extra.forEach((m, i) =>
        assert.deepEqual(m, [
          ...actual.at(-1).slice(0, 2),
          values.at(-1) + i + 1,
        ]),
      );
    }
    console.log(
      name,
      "matched",
      actual.length,
      "clocks",
      b.clocks.length,
      "extra ST",
      extra.length,
      "timer",
      stop?.live,
    );
    return;
  }
  assert(stop, name + " STOP trace");
  if (stop.branch === "stop") {
    const poll = entries.find((e) => e.branch === "poll");
    assert(poll && poll.live > pollAfter * scale && poll.live <= stop.live);
  } else assert(stop.live >= lastTick * scale);
  const n = Math.min(actual.length, expected.length);
  assert.deepEqual(actual.slice(0, n), expected.slice(0, n));
  if (stop.live === lastTick * scale) {
    assert.equal(expected.length, actual.length);
    assert.equal(ref.clocks.length, b.clocks.length);
  }
  const start = long
    ? 0
    : doc.cycleTiming(s.transport.leftLocator, s.transport.rightLocator).start;
  // Any extra player messages must be in the uncertain interval. Never
  // truncate either stream to hide an earlier discrepancy.
  if (actual.length > n)
    assert((b.messages[n].tick + start) * scale > pollAfter * scale);
  if (expected.length > n) assert(stop.live > lastTick * scale);
  assert.equal(b.clocks.length, 1 + Math.floor((lastTick - start) / 8));
  console.log(
    name,
    stop.branch,
    stop.live,
    "matched",
    n,
    "extra player messages",
    actual.length - expected.length,
    "extra F8",
    b.clocks.length - ref.clocks.length,
  );
}

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  if (names[0] === "rows") names.splice(0, 1, ...Object.keys(rows));
  if (mode === "record") fs.mkdirSync(dir, { recursive: true });
  for (const name of names.length ? names : Object.keys(cases)) {
    assert(Object.hasOwn(cases, name));
    const file = join(dir, name + ".SON"),
      folder = join(dir, name),
      bytes = await input(name);
    if (mode === "record") {
      fs.writeFileSync(file, bytes, { flag: "wx" });
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          file,
          "--work",
          folder,
          "--seconds",
          String(cases[name][3]),
        ],
        { env: { ...process.env, ORACLE_LIMIT: "1" } },
      );
      continue;
    }
    assert.deepEqual(fs.readFileSync(file), bytes, name + " input");
    const doc = await openSonDocument(bytes);
    try {
      await compare(doc, folder, name);
    } finally {
      doc.close();
    }
  }
}
if (require.main === module) void main();
module.exports = { input, cases };
