// Exercise actual monitoring, filtering and Transform after consecutive
// SysEx packets. The original and the player both use file-backed input.
const { cases: live, source, stream } = require("./live321.cjs");
const { block } = require("./buffer321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process");
const sx = (n, seed) => [
  240,
  ...Array.from({ length: n }, (_, i) => (i ? (seed + i * 13) % 127 : 125)),
  247,
];
const runs = {};
function packetSeries(lengths, channel = 5) {
  return lengths.flatMap((n, k) => [
    sx(n, 53 + k * 7),
    [192 + channel, 31 + k],
    [213, 72 + k],
  ]);
}
for (const scale of [1, 2]) {
  const variants = {
    map: {
      ...live.latch,
      events: packetSeries([2, 3, 4, 8, 9, 11, 14, 15]).map((p) =>
        p[0] === 197 ? [197, p[1] + 23] : p,
      ),
    },
    mapLarge: {
      ...live.latch,
      events: packetSeries([19, 125, 769, 851, 1279]).map((p) =>
        p[0] === 197 ? [197, p[1] + 23] : p,
      ),
    },
    mapFiltered: {
      ...live.latch,
      mask: 128,
      events: packetSeries([2, 3, 4, 9, 10]).map((p) =>
        p[0] === 197 ? [197, p[1] + 23] : p,
      ),
    },
    mapOff: {
      ...live.latch,
      thru: 0,
      events: packetSeries([2, 4, 9, 27, 251]).map((p) =>
        p[0] === 197 ? [197, p[1] + 23] : p,
      ),
    },
    mapPressure: {
      sets: [{ ...live.latch.sets[0], status: 208 }],
      events: packetSeries([2, 3, 5, 7, 9, 33, 104]),
    },
    singleByte: {
      ...live.latch,
      events: [sx(3, 4), [193, 77], sx(1, 13), [194, 78], sx(0, 17), [195, 79]],
    },
    filteredSecond: {
      ...live.latch,
      mask: 8,
      events: [
        sx(11, 41),
        [176, 7, 3],
        [196, 76],
        sx(3, 30),
        [177, 7, 88],
        [195, 78],
      ],
    },
    edgeDelay: {
      ...live.latch,
      events: [
        sx(2, 80),
        [193, 59],
        sx(3, 77),
        [197, 68],
        sx(5, 61),
        [200, 71],
        sx(7, 37),
        [199, 72],
      ],
      gap: 12,
    },
    latch: { ...live.latch, events: packetSeries([2, 3, 4, 5, 6, 7, 8, 9]) },
    more: {
      ...live.latch,
      events: packetSeries([10, 11, 12, 13, 14, 15, 16, 17]),
    },
    large: { ...live.latch, events: packetSeries([68, 193, 574, 1024, 2209]) },
    direct: { events: packetSeries([0, 1, 2, 3, 6, 10, 127, 128]) },
    mute: { ...live.latch, events: packetSeries([3, 7, 11, 21, 129]), thru: 0 },
    filter: {
      ...live.latch,
      events: packetSeries([2, 3, 5, 8, 15, 23]),
      mask: 128,
    },
    auto: {
      ...live.latch,
      events: packetSeries([5, 15, 22, 36, 66, 812]),
      thru: 6,
    },
    port: {
      ...live.latch,
      events: packetSeries([8, 2, 3, 25, 67], 4),
      channel: 7,
    },
    noPc: {
      events: [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 20, 27, 33, 56, 61, 63,
      ].map((n, i) => sx(n, i * 3 + 10)),
    },
    pcOnly: {
      events: packetSeries([2, 3, 4, 5, 6, 7, 8, 9]).filter(
        (p) => p[0] !== 213,
      ),
    },
    data: {
      ...live.latch,
      events: [
        [178, 9, 75],
        ...packetSeries([0, 1, 7]),
        [177, 9, 42],
        ...packetSeries([2, 3, 4]),
      ],
    },
    sparse: {
      ...live.latch,
      events: packetSeries([257, 518, 1025, 2550]).map((v) =>
        v[0] !== 240
          ? v
          : [...v.slice(0, 3), ...new Array(860).fill(254), ...v.slice(3)],
      ),
    },
  };
  for (const gap of [0, 12, 38, 150]) {
    const events = packetSeries([2, 3, 5, 7, 9, 16, 23, 67, 108, 223, 241]).map(
      (p) => (p[0] === 197 ? [197, p[1] + 23] : p),
    );
    const hold = { ...live.latch, armed: true, events, gap };
    variants["burst" + gap] = hold;
    variants["drop" + gap] = { ...hold, mask: 128 };
  }
  variants.channelMode = {
    ...live.latch,
    armed: true,
    events: [
      sx(10, 16),
      [176, 122, 93],
      [196, 76],
      sx(12, 27),
      [177, 127, 88],
      [195, 78],
    ],
  };
  variants.biased = {
    ...live.latch,
    armed: true,
    events: [
      [176, 11, 6],
      sx(1, 65),
      [195, 62],
      sx(0, 101),
      [196, 66],
      sx(2, 23),
      sx(0, 18),
      sx(1, 22),
      [194, 73],
    ],
  };
  variants.grand = {
    ...live.latch,
    armed: true,
    gap: 99,
    events: [sx(4029, 5), [196, 73], [213, 42], sx(6001, 95), [197, 88]],
  };
  // Sweep the boundaries used in C:30652..30662, at both resolutions.
  for (const [name, status, width] of [
    ["bend", 224, 7],
    ["controller", 176, 15],
    ["poly", 160, 23],
    ["pressure", 208, 23],
    ["program", 192, 95],
  ]) {
    const triples = [4, 4, 4, 5, 4, 2, 4, 4, 4, 5, 5, 5];
    const events = triples.map((ch, i) => {
      if (status === 192 || status === 208) return [status + ch, 43 + i];
      return [
        status + ch,
        status === 224 ? i + 13 : i === 7 ? 25 : 24,
        51 + i * 6,
      ];
    });
    for (const v of [-3, -1, 0, 1, 3]) {
      const gap = Math.round(((width + v) * 8.09) / scale - events[0].length);
      variants["thin" + name + (v + 3)] = {
        events,
        gap,
        armed: true,
        channel: 0,
      };
    }
  }
  variants.thinCross = {
    armed: true,
    gap: 11,
    events: [
      [146, 62, 86],
      [176, 24, 28],
      [176, 24, 112],
      [130, 62, 23],
      [194, 54],
      [208, 55],
      [194, 60],
      [208, 66],
      [176, 24, 17],
      [226, 39, 43],
      [226, 78, 58],
    ],
  };
  for (const [key, plan] of Object.entries(variants))
    runs[key + "_" + scale] = {
      ...plan,
      hi: scale === 2,
      gap: plan.gap ?? 260,
    };
}
async function song(plan) {
  const src = await source(plan);
  if (plan.thru === undefined) return src;
  const doc = await openSonDocument(src);
  try {
    doc.setInputHandling({
      ...doc.inputHandling(),
      sysexThru: plan.thru !== 0,
      thruModeByte: plan.thru,
    });
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}
function incoming(plan) {
  if (!plan.armed) return stream(plan);
  const f = (n) => Buffer.alloc(n, 254);
  return Buffer.concat([
    f(1000),
    Buffer.from([144, 13, 100]),
    f(600),
    Buffer.from([128, 13, 33]),
    f(700),
    ...plan.events.flatMap((m) => [Buffer.from(m), f(plan.gap)]),
    f(500),
    Buffer.from([144, 14, 110]),
    f(600),
    Buffer.from([128, 14, 22]),
    f(700),
  ]);
}
async function capture(path, plan) {
  fs.writeFileSync(path + ".SON", await song(plan), { flag: "wx" });
  fs.writeFileSync(path + ".bin", incoming(plan), { flag: "wx" });
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      path + ".SON",
      "--work",
      path,
      "--input",
      path + ".bin",
      "--seconds",
      "8",
      "--save-result",
      "--record-ticks",
    ],
    { timeout: 75000 },
  );
}

function readPort(path, file) {
  return fs
    .readFileSync(join(path, file + ".txt"), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => parseInt(line.split(" ")[1], 16));
}
// Only discard the unused seven bits of padding after a short final
// extension. The ST leaves old receive data in those bytes. The player
// writes zero there when making a new recording.
function clean(bytes) {
  const b = Buffer.from(bytes);
  for (let i = 44; i < b.length; i += 6) {
    if (!(b[i] & 128)) continue;
    const n = ((b[i + 1] >> 7) << 2) | ((b[i + 4] >> 7) << 1) | (b[i + 5] >> 7);
    assert(n > 0 && n <= 6);
    for (let j = n; j < 6; j++) b[i + j] &= 128;
  }
  return b;
}
function add(c, key, n = 1) {
  c[key] = (c[key] || 0) + n;
}
async function compare(path, plan, c) {
  const src = await song(plan);
  const rx = incoming(plan);
  assert.deepEqual(fs.readFileSync(path + ".SON"), src);
  assert.deepEqual(fs.readFileSync(path + ".bin"), rx);
  assert.deepEqual(
    readPort(path, "input"),
    Array.from(rx).filter((b) => b !== 254),
  );
  const saved = fs.readFileSync(join(path, "result.SON"));
  const stamps = JSON.parse(fs.readFileSync(join(path, "record.json")));
  const times = stamps.filter((e) => e[0] === "midi").map((e) => e[1]);
  const output = readPort(path, "midi");
  const d = await openSonDocument(src),
    ref = await openSonDocument(saved);
  try {
    if (!plan.armed && plan.gap === 12) {
      assert(times.every((t) => t === 0));
      assert(!output.includes(250));
      assert.deepEqual(ref.eventSnapshot(1, 0).events, []);
      add(c, "beforeStart");
      return;
    }
    const scale = plan.hi ? 2 : 1;
    d.recordStart("fresh", 1, 0);
    d.recordThinEvents(true);
    d.recordPunchIn(0);
    d.thruProcessMidi(1, 0, 0, [128, 13, 33]);
    d.recordIngestMidi(0, 0, [128, 13, 33]);
    let i = 2;
    const played = [];
    for (const msg of plan.events) {
      const v = msg.filter((x) => x !== 254);
      const skip =
        (v[0] === 240 && v.length < 4) || (plan.mask >> ((v[0] >> 4) & 7)) & 1;
      const m = d.thruProcessMidi(1, 0, 0, v);
      const r = d.recordIngestMidi(0, times[i] / scale, v);
      if (!skip && !(v[0] >> 4 === 11 && v[1] >= 122)) i++;
      assert.deepEqual(r.thru, m.thru);
      for (const { bytes } of r.thru) {
        if (bytes[0] === 240 && bytes.length === 4) {
          assert.equal(bytes.at(-1), 247);
          add(c, "extraEox");
          played.push(...bytes.slice(0, -1));
        } else played.push(...bytes);
      }
    }
    assert(
      [i + 1, i + 2].includes(times.length),
      "ticks " + i + " actual " + times.length,
    );
    assert.deepEqual(d.recordPunchOut(times[i] / scale), []);
    const commit = d.recordCommit();
    const got = block(Buffer.from(d.toBytes()), 32);
    let expected = block(saved, 32);
    const reference = ref.eventSnapshot(1, 0).events;
    // The Key Remote release can arrive after N:145ce but before
    // N:15162 seals the track. Check that exact unprocessed command
    // independently. No browser transport key is part of a take.
    if (expected.length === got.length + 6) {
      const last = times.at(-1);
      assert.equal(times.length, i + 2);
      assert.deepEqual(stamps.slice(-2), [
        ["close", last],
        ["midi", last],
      ]);
      const raw = Buffer.from([14, 128, 0, 0, 45, 16]);
      raw.writeUInt32BE(0x0e800000 + 7680 + last);
      assert.deepEqual(expected.subarray(-6), raw);
      expected = expected.subarray(0, -6);
      reference.pop();
      add(c, "remoteRelease");
    }
    assert.equal(got.length, expected.length);
    assert.deepEqual(
      got,
      clean(got),
      "new unused payload bits should stay zero",
    );
    const a = clean(got),
      b = clean(expected);
    // N:18bb8 can set EOX in byte 41 of the track header when
    // no event preceded F0 F7. Leave the lower staff transpose intact.
    if (
      plan.events[0].length === 2 &&
      plan.events[0][0] === 240 &&
      b[41] !== a[41]
    ) {
      assert.equal(b[41], 128);
      assert.equal(a[41], 0);
      b[41] = 0;
      add(c, "header");
    }
    if (!a.equals(b)) {
      const idx = a.findIndex((v, j) => b[j] !== v),
        lo = idx < 44 ? 0 : 44 + 6 * Math.floor((idx - 44) / 6);
      throw Error(
        "block at " +
          idx +
          " got " +
          a.subarray(lo, lo + 12).toString("hex") +
          " expected " +
          b.subarray(lo, lo + 12).toString("hex"),
      );
    }
    const events = d.eventSnapshot(1, 0).events;
    assert.equal(commit.eventsWritten, events.length);
    assert.deepEqual(events, reference);
    assert.deepEqual(d.extractBulkDump(1, 0), ref.extractBulkDump(1, 0));
    const off = Array.from({ length: 16 }, (_, ch) => [
      176 + ch,
      123,
      0,
    ]).flat();
    const wire = plan.events.some((p) => p[0] === 240)
      ? output.filter((b) => b < 248)
      : require("./midi-reference.cjs")
          .wire(join(path, "midi.txt"))
          .messages.flatMap((m) => m.bytes);
    assert.deepEqual(wire.slice(-off.length), off);
    assert.deepEqual(wire.slice(0, -off.length), played);
    add(
      c,
      "padding",
      got.filter((v, j) => j >= 44 && v !== expected[j]).length,
    );
    add(c, "thinned", commit.thinnedEvents || 0);
    add(c, "takes");
    add(c, "events", events.length);
    add(
      c,
      "packets",
      d.extractBulkDump(1, 0).filter((s) => s.step === "packet").length,
    );
    add(c, "records", (got.length - 44) / 6);
    add(c, "thru", played.length);
  } finally {
    d.close();
    ref.close();
  }
}
async function main() {
  const [dir, op, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(op));
  const counts = {};
  fs.mkdirSync(dir, { recursive: true });
  for (const key of names.length ? names : Object.keys(runs)) {
    try {
      const path = join(dir, key),
        plan = runs[key];
      assert(plan, key);
      if (op === "record") {
        await capture(path, plan);
        console.log(key);
      } else await compare(path, plan, counts);
    } catch (e) {
      console.error(key, e.message.slice(0, 420));
      process.exitCode = 1;
    }
  }
  if (op === "compare") console.log(counts);
}
module.exports = { song, runs };
if (require.main === module) void main();
