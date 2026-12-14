// Compare the exact .SON inputs with return values captured by reference321.py.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");

const origin = 7680;
const tempos = [
  250000, 940000, 1200000, 1499999, 1500000, 1500199, 1812399, 2500000, 901321,
  1813321,
];
function queries(events, variable) {
  const first = events[0],
    last = events.at(-1);
  const ticks = new Set(),
    times = new Set();
  for (const e of variable ? events : [first, events[1], events[4], last]) {
    for (const n of [-1, 0, 1, 2, 17, 59, 95, 137, 191]) ticks.add(e.tick + n);
    for (const n of [-1, 0, 1, 18, 20, 59, 60, 61, 79, 80, 107, 293])
      times.add(e.smpteSubframes + n);
  }
  for (const n of [767, 768, 769]) ticks.add(last.tick + n);
  for (const n of [-160, -80, -40, -18]) times.add(first.smpteSubframes + n);
  return [
    ...Array.from(ticks, (t) => ["tick", t]),
    ...Array.from(times, (t) => ["time", t]),
    ...Array.from(times, (t) => ["snap", t]),
  ];
}
function lookup(doc, scale, calls) {
  return calls.map(([kind, v]) => {
    if (kind === "tick") {
      const t = doc.tickToSmpte((v - origin) / scale);
      return t < 0 ? null : t;
    }
    const t = doc.referenceTick(v, kind === "snap");
    return t === undefined ? null : origin + t * scale;
  });
}
async function cases(callback, localSource) {
  if (localSource) {
    const bytes = readFileSync(localSource),
      doc = await openSonDocument(bytes);
    try {
      const scale = doc.songData().fileTickScale || 1,
        events = doc.refTrack().events;
      assert.equal(events.length, 801);
      const calls = events.flatMap(({ tick, smpteSubframes: sf }) => [
        ["tick", tick],
        ["tick", tick + 57],
        ["time", sf],
        ["time", sf + 139],
        ["snap", sf + 139],
      ]);
      return await callback({
        key: "local",
        calls,
        bytes,
        result: lookup(doc, scale, calls),
        events,
      });
    } finally {
      doc.close();
    }
  }
  for (const scale of [1, 2])
    for (const fps of [0, 1, 2, 3])
      for (const [i, bpm] of tempos.entries()) {
        const doc = await openSonDocument(await song(120, scale, 0));
        try {
          const start = i % 2 === 0 ? 160 : 0,
            offset = 7200000 + [0, 13, 59, 60][i % 4];
          if (i < 8)
            assert.equal(
              doc.createFixedRef(start, start + 1536, bpm, offset, fps),
              9,
            );
          else {
            for (const [k, offset] of [
              11, 211, 375, 390, 800, 1455,
            ].entries()) {
              const t = start + offset + (k % 2) / scale;
              assert(
                doc.fittimeInsertTempoEvent(
                  {
                    startTick: t,
                    endTick: t + 192,
                    smpteSubframes: 0,
                    tempo10000: tempos[(k * 3 + i) % 8],
                  },
                  1,
                  0,
                ),
              );
            }
            assert(
              doc.copyTrackTempoToRef(
                1,
                0,
                start,
                start + 1536,
                bpm,
                offset,
                fps,
              ) > 8,
            );
          }
          const events = doc.refTrack().events;
          const calls = queries(events, i >= 8);
          const result = lookup(doc, scale, calls);
          await callback({
            key: [scale, fps, i].join("-"),
            calls,
            bytes: Buffer.from(doc.toBytes()),
            result,
            events,
          });
        } finally {
          doc.close();
        }
      }
}
async function replay(mode = "test", dir, source) {
  if (mode !== "test") {
    assert(dir && ["prepare", "compare"].includes(mode));
    mkdirSync(dir, { recursive: true });
  }
  const hash = createHash("sha256");
  const counts = {
    songs: 0,
    tick: 0,
    time: 0,
    snap: 0,
    negative: 0,
    missing: 0,
  };
  let count = 0;
  const errors = [];
  await cases(({ key, bytes, calls, result, events }) => {
    counts.songs++;
    hash.update(JSON.stringify([key, calls, result]));
    for (const [i, [kind]] of calls.entries()) {
      counts[kind]++;
      if (result[i] == null) counts.missing++;
      else if (kind !== "tick" && result[i] < origin) counts.negative++;
    }
    if (mode === "test") return;
    const prefix = join(dir, key);
    if (mode === "prepare") {
      writeFileSync(prefix + ".SON", bytes, { flag: "wx" });
      writeFileSync(prefix + ".calls", JSON.stringify(calls), { flag: "wx" });
      return;
    }
    assert(readFileSync(prefix + ".SON").equals(bytes));
    assert.deepEqual(JSON.parse(readFileSync(prefix + ".calls")), calls);
    const want = JSON.parse(readFileSync(prefix + ".result"));
    assert.equal(want.length, result.length);
    result.forEach((value, j) => {
      count++;
      if (want[j] !== value) {
        const [kind, v] = calls[j],
          col = kind === "tick" ? "tick" : "smpteSubframes";
        errors.push({
          key,
          kind,
          v,
          first: v - events[0][col],
          last: v - events.at(-1)[col],
          want: want[j],
          value,
        });
      }
    });
  }, source);
  if (mode === "compare") {
    console.log(count, errors.length);
    if (errors.length) {
      writeFileSync(join(dir, "errors.json"), JSON.stringify(errors));
      console.log(errors.slice(0, 4));
      process.exitCode = 1;
    }
  }
  return { ...counts, sha256: hash.digest("hex") };
}
module.exports = { replay };
if (require.main === module)
  replay(process.argv[3], process.argv[2], process.env.SON_321_PAL_REF).then(
    console.log,
  );
