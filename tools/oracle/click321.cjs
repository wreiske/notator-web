// The only audio output is Hatari's file-backed stereo WAV. No host MIDI.
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { wire } = require("./midi-reference.cjs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");

const cases = {};
for (const scale of [1, 2])
  for (const denom of [2, 4, 6, 8, 12, 16, 24, 32, 48])
    for (const tempo of [97.32, 120, 144, 144.01, 180, 250])
      for (const mode of [1, 3, 2, 0]) {
        const num = denom === 2 ? 3 : denom === 4 ? 4 : denom % 3 === 0 ? 7 : 5;
        const bar = (num * 768) / denom;
        const end = Math.ceil(960 / bar) * bar;
        const key = [scale, denom, tempo, mode].join("_");
        cases[key] = { key, scale, tempo, denom, num, end, mode };
      }

async function build({ scale, tempo, num, denom, end, mode }) {
  const d = await openSonDocument(await song(tempo, scale, 0));
  try {
    assert(d.setTimeSignature(num, denom));
    const stop = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    assert(d.insertArrangeEntry({ ...stop, tick: end }) >= 0);
    d.createTrack(1, 0);
    d.setTrackNotes(1, 0, [{ start: 109, end: 183, key: 66, velocity: 84 }]);
    const t = d.songData().transport;
    const midiTiming = {
      ...t.midiTiming,
      port: 0,
      channel: 0,
      note: 0,
      velocity: 0,
    };
    if (denom % 3 === 0)
      Object.assign(midiTiming, { note: 50, velocity: 95, channel: 3 });
    d.setTransport({
      ...t,
      playClick: !!(mode & 1),
      midiClick: !!(mode & 2),
      midiTiming,
    });
    const s = d.songData();
    assert.equal(s.stopTick, end);
    assert.equal(s.transport.playClick, !!(mode & 1));
    assert.equal(s.transport.midiClick, !!(mode & 2));
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

async function record(root, p) {
  const bytes = await build(p),
    file = join(root, p.key);
  fs.mkdirSync(root, { recursive: true });
  if (fs.existsSync(join(file, "click.json"))) {
    assert(bytes.equals(fs.readFileSync(file + ".SON")));
    return;
  }
  if (fs.existsSync(file + ".SON"))
    assert(bytes.equals(fs.readFileSync(file + ".SON")));
  else fs.writeFileSync(file + ".SON", bytes, { flag: "wx" });
  const seconds = String(
    Math.max(5, Math.ceil(1 + (60 * p.end) / 192 / p.tempo)),
  );
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      file + ".SON",
      "--work",
      file,
      "--seconds",
      seconds,
    ],
    { env: { ...process.env, ORACLE_PSG: "1" }, timeout: 50000, stdio: "pipe" },
  );
}
const { createHash } = require("node:crypto");
const digest = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const reset = Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]);

async function replay(bytes) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.songData(),
      sound = [],
      times = [];
    const run = await playback(d, s, 0, s.stopTick + 1, [], (e) => {
      e.setAtariClick(true);
      e.getSynth().playClick = (_, time, chip) => {
        assert(chip);
        times.push((time - 11) * 1000);
        const at = e.clock.tick(time - 11) * s.fileTickScale;
        assert(Math.abs(at - Math.round(at)) < 1e-5);
        sound.push(Math.round(at));
      };
    });
    assert(run.closed);
    // The player also clears sustain on Stop. Match the ST's
    // channel resets separately from those extra cleanup writes.
    assert.deepEqual(
      run.immediate.filter((m) => m[1] === 123).slice(-16),
      reset,
    );
    const packets = run.messages.map((m) => m.bytes);
    const midi = run.messages
      .filter((m) => m.bytes[0] >> 4 === 9 && m.bytes[1] !== 66 && m.bytes[2])
      .map((m) => m.tick * s.fileTickScale);
    return {
      times,
      data: {
        sound,
        midi,
        packets,
        clocks: run.clocks.length,
        transport: run.transport,
        spp: run.spp,
      },
    };
  } finally {
    d.close();
  }
}

async function compare(root, p) {
  const bytes = await build(p),
    file = join(root, p.key);
  assert(bytes.equals(fs.readFileSync(file + ".SON")));
  const {
    regs,
    writes,
    pulses,
    midi: pairs,
  } = JSON.parse(fs.readFileSync(join(file, "click.json")));
  const init = [
    [0, 59],
    [0, 59],
    [1, 0],
    [7, 254],
    [8, 16],
    [13, 3],
    [11, 128],
    [12, 1],
  ];
  assert(regs.length > 0);
  for (let i = 0; i < regs.length; i += 8)
    assert.deepEqual(regs.slice(i, i + 8), init);
  assert.deepEqual(
    writes,
    pulses.flatMap(() => [
      [0, 59],
      [13, 0],
    ]),
  );
  const ref = wire(join(file, "midi.txt"));
  const sound = pulses.map((x) => x[0]),
    midi = pairs.map((x) => x[0]);
  const packets = ref.messages.map((m) => m.bytes).filter((b) => b[0] !== 242);
  const spp = ref.messages
    .filter((m) => m.bytes[0] === 242)
    .map((m) => m.bytes[1] + 128 * m.bytes[2]);
  // Record the variable position preamble separately. On a single-step
  // launch the timer can advance before N:174d4 tests the low bit.
  const extra =
    spp.length === 1 && !spp[0] && !(p.scale === 2 && p.tempo > 144);
  if (extra) {
    assert.match(
      fs.readFileSync(join(file, "midi.txt"), "utf8"),
      /^(?:\d+ fe\n)*\d+ f2\n\d+ 00\n\d+ 00\n\d+ fa\n/,
    );
    spp.shift();
  }
  assert.deepEqual(packets.splice(-16), reset);
  const expected = {
    sound,
    midi,
    packets,
    clocks: ref.clocks.length,
    transport: ref.transport,
    spp,
  };
  const { data, times } = await replay(bytes);
  assert.deepEqual(data, expected, p.key);
  const offsets = pulses
    .slice(1)
    .map(([, cyc], i) =>
      Math.abs(
        (1000 * (cyc - pulses[1][1])) / 8021247 - (times[i + 1] - times[1]),
      ),
    );
  const lag = pairs.map(([, cyc], i) => cyc - pulses[i][1]);
  return { expected, offsets, lag, extra };
}

function groups(results) {
  const out = {};
  for (const denom of [2, 4, 6, 8, 12, 16, 24, 32, 48]) {
    const keys = Object.keys(cases).filter((k) => cases[k].denom === denom);
    assert.equal(keys.length, 48);
    out[denom] = digest(
      keys.map((k) => {
        assert(results[k], k);
        return [k, results[k]];
      }),
    );
  }
  return out;
}

async function main() {
  const [out, op, ...ids] = process.argv.slice(2);
  const root = resolve(out);
  const keys = ids.length ? ids : Object.keys(cases);
  const results = {},
    statistics = {
      compared: 0,
      beats: 0,
      midi: 0,
      clocks: 0,
      messages: 0,
      extra: [],
    },
    error = [],
    lag = [];
  let n = 0,
    fail = 0;
  for (const key of keys) {
    const p = cases[key];
    assert(p);
    if (op === "record") await record(root, p);
    else if (["compare", "export", "progress"].includes(op)) {
      if (op === "progress" && !fs.existsSync(join(root, key, "click.json")))
        continue;
      try {
        const r = await compare(root, p);
        if (r.extra) statistics.extra.push(key);
        results[key] = r.expected;
        statistics.compared++;
        statistics.beats += r.expected.sound.length;
        statistics.midi += r.expected.midi.length;
        statistics.clocks += r.expected.clocks;
        statistics.messages += r.expected.packets.length;
        error.push(...r.offsets);
        lag.push(...r.lag);
      } catch (e) {
        fail++;
        console.error(
          "difference",
          key,
          e.message.slice(0, 123),
          e.stack.split("\n").find((s) => s.includes("click321.cjs:")),
        );
        if (fail <= 3)
          console.error(JSON.stringify([e.actual, e.expected]).slice(0, 745));
      }
    } else throw Error("bad op");
    n++;
    if (n % 25 === 0 && op === "record") console.log(n, key);
  }
  if (op === "record") console.log("recorded", n);
  else {
    error.sort((a, b) => a - b);
    console.error(statistics, {
      max: error.at(-1),
      p99: error[Math.floor(error.length * 0.99)],
      lag: [Math.min(...lag), Math.max(...lag)],
      samples: error.length,
      fail,
    });
    if (op === "export" && !fail)
      console.log(JSON.stringify(groups(results), null, 2));
    if (fail) process.exitCode = 1;
  }
}
module.exports = { cases, build, record, replay, groups };
if (require.main === module) void main();
