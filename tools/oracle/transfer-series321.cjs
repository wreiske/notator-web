// Separated SysEx transfers and attacks on an opening packet tick.
// Test data use the 7D development ID. Use file-backed I/O only.
const { input } = require("./setup321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { read, compare } = require("./later321.cjs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"),
  assert = require("node:assert/strict");
const cases = {};
for (const [tempo, scale] of [
  [120, 2],
  [180, 1],
  [144, 2],
  [144.01, 2],
  [92.11, 1],
  [130, 1],
  [189.75, 2],
  [240, 1],
  [240, 2],
  [61.25, 2],
  [144, 1],
  [160, 2],
]) {
  for (const [kind, first, next] of [
    ["pair", 0, 1],
    ["later", 192, 1],
    ["third", 0, 2],
    ["lead", 0, 1],
    ["attack", 0, 0],
    ["early", 4, 0],
    ["repeat", 49, 2],
    ["before", 0, 2],
  ])
    for (let i = 0; i < 3; i++) {
      const transfers = [];
      let tick = first;
      const step = 48 * scale;
      for (let j = 0; j <= next; j++) {
        const small = j === 0 && (kind === "lead" || kind === "before");
        const lag =
          i === 0
            ? 1725 + j * 50
            : Math.ceil((tick * scale + 1650) / step) * step -
              tick * scale +
              (i === 1 ? -2 : 1);
        const length = small
          ? [16, 128, 640][i]
          : 511 + Math.round(lag / (((tempo * 192 * scale) / 60000) * 0.32064));
        transfers.push({ tick, length, small });
        tick += small ? 384 : Math.ceil(2400 / scale) + 32 * i;
      }
      const last = transfers.at(-1);
      const end = 768 * Math.ceil((last.tick + 2100 / scale + 192) / 768);
      const clock = i !== 2;
      const same = kind === "repeat" || i === 1;
      cases[[kind, tempo, scale, i].join("_")] = {
        tempo,
        scale,
        transfers,
        end,
        clock,
        same,
        hit: i !== 0 || kind === "attack",
      };
    }
  for (const [kind, tick] of [
    ["first", 1],
    ["offset", 7],
    ["across", 360],
    ["tail", 505],
  ]) {
    for (let i = 0; i < 3; i++) {
      const lag = [1666, 1731, 1852][i];
      const length =
        511 + Math.round(lag / (((tempo * 192 * scale) / 60000) * 0.32064));
      const end = 768 * Math.ceil((tick + 2120 / scale + 192) / 768);
      const sustain = kind === "across" || kind === "tail";
      cases[[kind, tempo, scale, i].join("_")] = {
        tempo,
        scale,
        transfers: [{ tick, length }],
        end,
        clock: i !== 2,
        hit: i !== 1,
        sustain,
        tail: kind === "tail",
      };
    }
  }
}
async function source(p) {
  const [first, ...rest] = p.transfers;
  const doc = await openSonDocument(
    await input({ ...p, position: first.tick, length: first.length }),
  );
  try {
    const entries = doc.arrangeEntries();
    assert.equal(entries[2].pattern, 0);
    doc.updateArrangeEntry(2, { ...entries[2], tick: p.end });
    assert.equal(doc.songData().stopTick, p.end);
    for (const [j, { tick, length }] of rest.entries()) {
      const slot = p.same ? 0 : 3 + j;
      if (slot) doc.createTrack(1, slot);
      const data = [
        0x7d,
        ...Array.from({ length: length - 3 }, (_, n) => (n + 69 + j) & 127),
      ];
      assert(doc.addSysexPacket(1, slot, tick, data) >= 0);
    }
    const notes = [],
      chords = [];
    for (let t = 4; t < p.end - 32; t += 31) {
      if (
        p.transfers.some((q) => Math.abs(t - q.tick) < 10 || t + 21 === q.tick)
      )
        continue;
      notes.push({
        start: t,
        end: t + 21,
        key: 40 + (notes.length % 31),
        velocity: 76,
      });
    }
    for (const [j, { tick, small }] of p.transfers.entries()) {
      const duration = p.sustain ? Math.floor(1990 / p.scale) : 44;
      if (p.hit)
        notes.push({
          start: tick,
          end: tick + duration,
          key: 74 + j,
          velocity: 84,
        });
      if (p.tail)
        notes.push({
          start: tick + 52,
          end: tick + duration + 17,
          key: 82,
          velocity: 86,
        });
      if (tick >= 32 && !small)
        for (let n = 0; n < 3; n++)
          chords.push({
            start: tick - 24 + n * 4,
            end: tick + (p.sustain ? duration - 8 + n : 150),
            key: 30 + n,
            velocity: 52,
          });
    }
    doc.setTrackNotes(1, 1, notes);
    if (chords.length) {
      doc.createTrack(1, 2);
      doc.setTrackNotes(1, 2, chords);
      const track = doc
        .songData()
        .patterns[1].tracks.find((t) => t.trackIndex === 2);
      doc.setTrackParams(1, 2, { ...track.params, channel: 3 });
    }
    p.configure?.(doc);
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}
async function observe(dir, key, p, record, generate = source) {
  const name = join(dir, key),
    file = name + ".SON",
    bytes = await generate(p);
  if (record && !fs.existsSync(join(name, "setup.json"))) {
    if (fs.existsSync(file)) assert.deepEqual(fs.readFileSync(file), bytes);
    else fs.writeFileSync(file, bytes, { flag: "wx" });
    const tmp = fs.mkdtempSync(join(dir, "tmp-"));
    const seconds = Math.ceil(((p.end / 192) * 60) / p.tempo) + 3;
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        file,
        "--work",
        join(tmp, key),
        "--seconds",
        String(seconds),
      ],
      { env: { ...process.env, ORACLE_SETUP: "timer" } },
    );
    fs.renameSync(join(tmp, key), name);
    fs.rmdirSync(tmp);
  }
  assert.deepEqual(fs.readFileSync(file), bytes);
  return { bytes, ref: read(name) };
}
async function main(items = cases, generate = source) {
  const [d, mode = "record", ix = "0", step = "1", ...names] =
    process.argv.slice(2);
  assert(d && ["record", "progress", "compare", "export"].includes(mode));
  const dir = resolve(d);
  if (mode === "record") fs.mkdirSync(dir, { recursive: true });
  let failed = 0,
    count = 0;
  const totals = {
    jumps: 0,
    alternate: 0,
    held: 0,
    changes: 0,
    restores: 0,
    attacks: 0,
    releases: 0,
    messages: 0,
    clocks: 0,
  };
  const work = names.length ? names : Object.keys(items),
    diffs = [],
    out = {};
  let peak = 0, synthOnly = 0, strikes = 0;
  for (const [i, key] of work.entries()) {
    if (i % Number(step) !== Number(ix)) continue;
    if (mode === "progress" && !fs.existsSync(join(dir, key, "setup.json")))
      continue;
    try {
      const p = items[key],
        { bytes, ref } = await observe(dir, key, p, mode === "record", generate);
      // A zero SPP during FA can also reach the align branch. Match that
      // byte separately and take each subsequent sample after a lag request.
      const samples = ref.reports
        .filter((x) => x.branch === "align" && x.live >= 1536)
        .map((q) => q.live);
      if (mode === "record") {
        console.log(
          key,
          ref.lag.length,
          samples.join(","),
          ref.midi.messages.length,
          ref.midi.clocks.length,
        );
      } else {
        const r = await compare(bytes, p, samples, ref);
        out[key] = [samples, r.actual];
        peak = Math.max(peak, r.timerError);
        for (const k in totals) totals[k] += r[k];
        if (r.synth !== undefined) {
          synthOnly++;
          strikes += r.synth;
        }
        diffs.push(...r.diffs);
      }
      count++;
    } catch (e) {
      failed++;
      console.error(key, e.message.slice(0, 123));
    }
  }
  diffs.sort((a, b) => a - b);
  if (mode === "export" && !failed) console.log(JSON.stringify(out));
  else
    console.log({
      count,
      failed,
      ...totals,
      synthOnly,
      strikes,
      peak,
      p99: diffs[Math.floor(0.99 * diffs.length)],
      max: diffs.at(-1),
    });
  if (failed) process.exitCode = 1;
}
module.exports = { cases, source, observe, main };
if (require.main === module) void main();
