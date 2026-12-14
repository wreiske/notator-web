// Synthetic Start + SysEx comparisons. The Atari writes into a file and
// the browser scheduler uses the in-memory destinations of midi-corpus.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { song } = require("./launch321.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");

const setups = {
  tiny: { length: 8 },
  short: { length: 64 },
  half: { length: 512 },
  single: { length: 1024 },
  double: { length: 2048 },
  long: { length: 4096 },
  bank: { length: 8192 },
  later: { length: 1024, position: 64 },
  smallPackets: { length: 64, count: 16 },
  packets: { length: 256, count: 4 },
  clockless: { length: 1024, clock: false },
  dense: { length: 512, dense: true },
};
const cases = {};
for (const tempo of [60, 120, 180]) {
  for (const scale of [1, 2]) {
    for (const [name, setup] of Object.entries(setups)) {
      cases[name + "_" + tempo + "_" + scale] = { ...setup, tempo, scale };
    }
  }
}
// Raw packet lengths on both sides of the observed 0x600 boundary.
// Keep the samples fixed, independently of changes to the predictor.
const regular = Object.keys(cases);
const boundary = [];
for (const [tempo, scale, middle] of [
  [120, 1, 12958],
  [120, 2, 6721],
  [144, 2, 5683],
  [144.01, 2, 5682],
  [180, 1, 8801],
  [180, 2, 4642],
  [250, 2, 3480],
]) {
  for (const delta of [-96, -24, -8, 0, 8, 24, 96, 512]) {
    const length = middle + delta;
    const key = [tempo, scale, length].join("_");
    cases[key] = { tempo, scale, length, boundary: true };
    boundary.push(key);
  }
}
// Different tempi and note densities for checking the post-F7 drain.
const recovery = [];
for (const [tempo, scale, length] of [
  [95, 2, 8132],
  [130, 2, 5980],
  [170, 2, 4752],
  [215, 2, 3872],
  [238, 1, 6464],
  [250, 2, 3344],
]) {
  for (const [name, stride, clock] of [
    ["empty", 0, true],
    ["sparse", 53, true],
    ["dense", 9, true],
    ["silentClock", 32, false],
  ]) {
    const key = [name, tempo, scale, length].join("_");
    cases[key] = { tempo, scale, length, stride, clock };
    recovery.push(key);
  }
}
// Reserved after fitting the scan costs. Vary both clock rate and note
// spacing without changing any coefficients in the player.
const validation = [];
for (const [tempo, scale, length] of [
  [84, 2, 7936],
  [143, 2, 5056],
  [153, 2, 4375],
  [225, 1, 5350],
]) {
  for (const stride of [14, 23, 31, 65]) {
    const key = ["check", tempo, scale, stride].join("_");
    cases[key] = { tempo, scale, length, stride, clock: stride !== 23 };
    validation.push(key);
  }
}
const end = 1920;
function startsFor({ dense, stride, until = 1800 }) {
  if (stride !== undefined) {
    const starts = [];
    if (stride) for (let t = 4; t < until; t += stride) starts.push(t);
    return starts;
  }
  const starts = dense
    ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16, 24, 32, 44, 56, 72, 96, 128, 160]
    : [4, 24, 48, 80, 96, 144];
  return starts.concat(192, 240, 336, 384, 480, 576, 672, 768, 900, 1000);
}
async function input(spec) {
  const { length, position = 0, scale, tempo, count = 1, clock = true } = spec;
  const doc = await openSonDocument(await song(tempo, scale, 1));
  try {
    doc.setSongFlags({ ...doc.songFlags(), midiClockTxOff: !clock });
    doc.setTrackNotes(
      1,
      1,
      startsFor(spec).map((t, i) => ({
        start: t,
        end: t + 21,
        key: 40 + (i % 48),
        velocity: 77,
      })),
    );
    doc.setTrackNotes(1, 0, []);
    // The document API supplies F0 and F7. Vary each payload to catch
    // accidental reordering even when every packet has the same size.
    for (let i = 0; i < count; i++) {
      const data = [
        0x7d,
        ...Array.from({ length: length - 3 }, (_, j) => (j + i) & 127),
      ];
      assert(doc.addSysexPacket(1, 0, position + i, data) >= 0);
    }
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}

async function record(dir, key) {
  const p = cases[key];
  const dest = join(dir, key);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dest + ".SON", await input(p), { flag: "wx" });
  const seconds = p.boundary
    ? 7
    : Math.max(5, Math.ceil(((end / 192) * 60) / p.tempo) + 1);
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      dest + ".SON",
      "--work",
      dest,
      "--seconds",
      String(seconds),
    ],
    { timeout: 40000, env: { ...process.env, ORACLE_SETUP: "releases" } },
  );
}

const summary = (values) => {
  const a = values.slice().sort((x, y) => x - y);
  const at = (q) => +a[Math.floor((a.length - 1) * q)].toFixed(3);
  return !a.length
    ? {}
    : { count: a.length, median: at(0.5), p99: at(0.99), max: at(1) };
};
async function compare(dir, keys) {
  const messages = [],
    pulses = [],
    lead = [],
    afterDump = [];
  const lagErrors = [],
    relocations = [],
    releaseResets = [];
  let dumps = 0,
    bytes = 0,
    matches = 0,
    near = 0,
    predictions = 0,
    extraPreambles = 0;
  for (const key of keys) {
    const p = cases[key];
    const path = join(dir, key);
    const b = await input(p);
    assert.deepEqual(
      fs.readFileSync(path + ".SON"),
      b,
      "Input changed for " + key,
    );
    const expected = wire(join(path, "midi.txt"));
    const trace = JSON.parse(fs.readFileSync(join(path, "setup.json"), "utf8"));
    const hits = (branch) => trace.filter((r) => r.branch === branch);
    const queued = hits("queued");
    const lag = hits("lag")[0];
    const releases = hits("release");
    if (hits("locate")[0]?.releaseSeek !== undefined) {
      // Distinguish a seek already pending on every note-off at Start
      // from the lag branch that can be triggered by the setup itself.
      const seek = hits("locate")[0].releaseSeek;
      for (const point of trace) assert.equal(point.releaseSeek, seek, key);
      assert.equal(releases.length, seek ? hits("off").length : 0, key);
    }
    assert.equal(hits("watchdog").length, 0, key);
    assert(queued.length && hits("locate").length, key);
    const doc = await openSonDocument(b);
    try {
      const data = doc.songData();
      const direct = await playback(doc, data, 0, end, []);
      const cable = await playback(doc, data, 0, end, [], null, direct);
      const timing = doc.sysexTiming(1, 0);
      assert.equal(timing.bytes, p.length * (p.count ?? 1), key);
      if (expected.messages[0]?.bytes[0] === 0xf2) {
        assert.deepEqual(expected.messages.shift().bytes, [242, 0, 0]);
        if (!direct.spp.length) {
          // A second timer carry before the opening locate can also
          // produce SPP 0 at ordinary step sizes (N:174d4).
          assert(
            hits("locate")[0].live >= 2 && expected.transport[0] === 0xfa,
            key,
          );
          extraPreambles++;
        } else assert.deepEqual(direct.spp, [0], key);
      } else assert.deepEqual(direct.spp, [], key);
      if (
        expected.transport.includes(0xfc) ||
        (p.clock === false && expected.messages.at(-1)?.bytes[0] === 0xbf)
      ) {
        // The fixed 7s boundary capture can include the STOP pattern
        // beyond our window. Verify the whole all-notes-off sequence.
        assert.deepEqual(
          expected.messages.splice(-16).map((m) => m.bytes),
          Array.from({ length: 16 }, (_, i) => [0xb0 + i, 123, 0]),
          key,
        );
      }
      assert.equal(expected.transport[0], direct.transport[0], key);
      assert.equal(
        direct.messages.length,
        startsFor(p).length * 2 + (p.count ?? 1),
        key,
      );
      assert.equal(cable.pulses.length, p.clock === false ? 0 : end / 8);
      if (p.boundary) {
        const observed = queued[0].live - queued[0].processed;
        const error = Math.abs(observed - timing.peakLag);
        lagErrors.push(error);
        assert(error <= 8, key + " enqueue error " + error);
      }
      if (timing.risk === "nearLimit") near++;
      if (Boolean(lag) === timing.peakLag >= timing.lagLimit) predictions++;
      else assert.equal(timing.risk, "nearLimit", key);
      if (lag) {
        // 3.21 discards the events between enqueue and the aligned
        // seek. The web player must retain all of them in both modes.
        assert.equal(lag.live - lag.processed, 1536, key);
        assert.equal(releases.length, 0, key);
        assert.equal(queued.length, 1, key);
        const resume = hits("locate").at(-1);
        const spp = Math.floor(resume.live / (48 * p.scale));
        const [packet, position, ...tail] = expected.messages;
        assert.deepEqual(position.bytes, [242, spp & 127, spp >> 7], key);
        assert.deepEqual(packet.bytes, direct.messages[0].bytes, key);
        if (timing.songPosition !== undefined)
          assert(Math.abs(timing.songPosition - spp) <= 1, key);
        const after = direct.messages.filter((m) => m.tick >= spp * 48);
        assert.deepEqual(
          tail.map((m) => m.bytes),
          after.map((m) => m.bytes),
          key,
        );
        relocations.push({
          key,
          spp,
          skipped: direct.messages.length - 1 - tail.length,
        });
        continue;
      }
      if (releases.length) {
        // A separate branch N:14bac..14bc2 sometimes requests a seek
        // on every note release. Verify the triggering prefix and log
        // these runs separately. Their repeated music has no timing pair.
        const first = expected.messages.findIndex((m) => m.bytes[0] === 242);
        assert(first > 0 && first <= direct.messages.length, key);
        assert.deepEqual(
          expected.messages.slice(0, first).map((m) => m.bytes),
          direct.messages.slice(0, first).map((m) => m.bytes),
          key,
        );
        assert.equal(
          expected.messages.filter((m) => m.bytes[0] === 242).length,
          releases.length,
          key,
        );
        for (const [i, m] of expected.messages.entries()) {
          if (m.bytes[0] !== 242) continue;
          const prev = expected.messages[i - 1].bytes;
          assert(prev[0] === 144 && prev[2] === 0, key);
        }
        releaseResets.push({ key, count: releases.length });
        continue;
      }
      assert.equal(queued.length, p.count ?? 1, key);
      assert.equal(expected.messages.length, direct.messages.length, key);
      assert(expected.clocks.length >= cable.pulses.length, key);
      matches++;
      const zero =
        (expected.clocks[0] ?? expected.messages[0].time) -
        (cable.pulses[0] ?? cable.packets[0]);
      const deltas = [];
      for (const [i, m] of direct.messages.entries()) {
        const ref = expected.messages[i];
        assert.deepEqual(m.bytes, ref.bytes, key + " event " + i);
        const delta = Math.abs(ref.time - zero - cable.packets[i]);
        messages.push(delta);
        deltas.push(delta);
        if (m.bytes[0] === 0xf0) {
          assert.equal(m.bytes.length, p.length);
          dumps++;
          bytes += m.bytes.length;
        }
        if (
          i &&
          direct.messages[i - 1].bytes[0] === 0xf0 &&
          m.bytes[0] !== 0xf0
        )
          afterDump.push(delta);
      }
      if (!p.position && cable.pulses.length) lead.push(deltas[0]);
      const clock = cable.pulses.map((time, i) =>
        Math.abs(expected.clocks[i] - zero - time),
      );
      pulses.push(...clock);
      if (process.env.SON_MIDI_DETAILS)
        console.log(key, summary(deltas), summary(clock));
    } finally {
      doc.close();
    }
  }
  return {
    starts: keys.length,
    matches,
    dumps,
    bytes,
    extraPreambles,
    predictions,
    near,
    lagErrorTicks: summary(lagErrors),
    jumps: relocations.length,
    skipped: relocations.reduce((n, r) => n + r.skipped, 0),
    releaseResets,
    firstDataMs: summary(lead),
    afterDumpMs: summary(afterDump),
    messagesMs: summary(messages),
    clockMs: summary(pulses),
  };
}

async function main() {
  const [folder, mode, ...names] = process.argv.slice(2);
  const suites = new Map(
    Object.entries({ regular, boundary, recovery, validation }),
  );
  const keys = names.length
    ? names.flatMap((k) => suites.get(k) ?? [k])
    : regular;
  assert(folder && ["record", "compare"].includes(mode));
  const dir = resolve(folder);
  for (const k of keys) assert(Object.hasOwn(cases, k), k);
  if (mode === "record") {
    for (const k of keys) await record(dir, k);
  } else console.log(JSON.stringify(await compare(dir, keys), null, 2));
}
if (require.main === module) void main();
module.exports = {
  input,
  cases,
  regular,
  boundary,
  recovery,
  validation,
  compare,
};
