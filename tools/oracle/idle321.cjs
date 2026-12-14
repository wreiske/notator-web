// File-backed Hatari MIDI only. With Clock Tx disabled, an otherwise
// idle track isolates status expiry from N:17d1e and repeated attacks.
const { checkStatus } = require("./status321.cjs");
const fs = require("node:fs"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process");
const { song } = require("./launch321.cjs");
const { playback, openSonDocument, sequence } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const assert = require("node:assert/strict");
const plans = {};
const quiet = {
  idle: [260, 261, 266, 270, 278, 297, 341, 444, 508],
  near: [245, 248, 250, 251, 252, 253, 254, 255, 256, 257, 258],
  range: [
    5, 160, 224, 48, 112, 64, 192, 80, 32, 240, 144, 208, 16, 96, 176, 128, 126,
    127, 129,
  ],
};
// Exercise short intervals and clustered attacks independently from
// the original quiet-cable set. Each attack and release shares channel 3.
const intervals = process.env.ORACLE_COUNTER_BURSTS
  ? {
      rolling: Array.from({ length: 48 }, (_, i) => 12 + ((37 * i) % 97)),
      clusters: Array.from(
        { length: 48 },
        (_, i) => [2, 2, 4, 2, 8, 232][i % 6],
      ),
      pairs: Array.from({ length: 44 }, (_, i) => [5, 120, 121, 6][i % 4]),
    }
  : quiet;
for (const tempo of [120, 144, 144.01, 250, 60, 97.32, 180, 211]) {
  for (const scale of [1, 2]) {
    for (const family of Object.keys(intervals)) {
      plans[family + "_" + tempo + "_" + scale] = { tempo, scale, family };
    }
  }
}
const factor = ({ scale, tempo }) => (tempo > 144 ? 1 : scale);
async function build(plan) {
  const { tempo, scale, family } = plan;
  const d = await openSonDocument(await song(tempo, scale, 0));
  try {
    const gaps = intervals[family];
    const mul = factor(plan);
    d.setSongFlags({ ...d.songFlags(), midiClockTxOff: true });
    let tick = 16;
    const notes = [];
    for (const [i, gap] of gaps.entries()) {
      const start = tick / mul;
      tick += Math.ceil(gap / mul) * mul;
      const end = tick / mul;
      notes.push({ start, end, key: 55 + i, velocity: 75 + i });
    }
    d.setTrackNotes(1, 0, notes);
    d.setTrackParams(1, 0, {
      ...d.songData().patterns[1].tracks[0].params,
      channel: 3,
    });
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function main() {
  const [root, op, ...list] = process.argv.slice(2);
  assert(
    root && ["record", "compare"].includes(op),
    "Use idle321.cjs DIR record|compare [names...]",
  );
  if (op === "compare") {
    assert.equal(process.env.NOTATOR_DIN, "running");
    assert.notEqual(process.env.NOTATOR_CLOCK, "exact");
  }
  fs.mkdirSync(root, { recursive: true });
  const totals = {
    songs: 0,
    first: 0,
    full: 0,
    instant: 0,
    short: 0,
    shortReset: 0,
    over: 0,
    under: 0,
  };
  for (const k of list.length ? list : Object.keys(plans)) {
    const plan = plans[k];
    assert(plan, k);
    const data = await build(plan),
      file = join(root, k),
      src = file + ".SON";
    if (op === "record") {
      fs.writeFileSync(src, data, { flag: "wx" });
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          src,
          "--work",
          file,
          "--seconds",
          String(Math.ceil((3072 * plan.scale * 60) / (192 * plan.tempo)) + 4),
        ],
        {
          timeout: 70000,
          env: {
            ...process.env,
            ORACLE_STATUS: process.env.ORACLE_STATUS || "detail",
          },
        },
      );
      console.log(k);
      continue;
    }
    assert.deepEqual(fs.readFileSync(src), data);
    const d = await openSonDocument(data);
    try {
      const s = d.songData(),
        { start, stop } = sequence(s, d),
        direct = await playback(d, s, start, stop, []),
        paced = await playback(d, s, start, stop, [], null, direct);
      const observed = [];
      const cap = wire(join(file, "midi.txt"), (status, size, sent) => {
        if (status < 240)
          observed.push([size, sent, status, status === observed.at(-1)?.[2]]);
      });
      assert.deepEqual(cap.clocks, []);
      assert.deepEqual(
        cap.messages.splice(-16).map((m) => m.bytes),
        Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
      );
      assert.deepEqual(
        direct.messages.map((e) => e.bytes),
        cap.messages.map((e) => e.bytes),
        k,
      );
      assert.equal(direct.messages.length, intervals[plan.family].length * 2);
      assert.equal(paced.reserved.length, direct.messages.length);
      const audit = checkStatus(file, observed, paced.reserved);
      let shortReset = 0,
        under = 0,
        over = 0;
      for (const [i, m] of direct.messages.entries()) {
        const gap =
          i === 0
            ? null
            : (m.tick - direct.messages[i - 1].tick) * factor(plan);
        const reserved = paced.reserved[i],
          sent = observed[i][1];
        assert.equal(m.bytes[0], 0x92);
        if (gap === null || gap >= 254) {
          assert(sent, k + " full status after " + gap);
          assert.equal(reserved, 3, k);
          if (gap === null) totals.first++;
          else totals.full++;
        } else {
          assert.equal(reserved, gap >= 127 ? 3 : 2, k);
          if (gap === 0) {
            assert(!sent, k + " same tick");
            totals.instant++;
          } else {
            totals.short++;
            if (sent) shortReset++;
            if (sent && reserved === 2) under++;
            if (!sent && reserved === 3) over++;
          }
        }
      }
      // An underestimate must have an independent counter wrap in
      // the CPU trace. An overestimate must have no reset at all.
      assert.deepEqual(audit.missed, {
        ...(under && { wrap: under }),
        ...(over && { unknown: over }),
      });
      totals.under += under;
      totals.over += over;
      totals.shortReset += shortReset;
      totals.songs++;
    } finally {
      d.close();
    }
  }
  if (op === "compare") console.log(totals);
}
if (require.main === module) void main();
module.exports = { plans, build, factor, intervals };
