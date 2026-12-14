// Synthetic 3.21 bulk-dump waits. MIDI is a pair of ordinary files in
// Hatari. Browser replay uses only an in-memory sink, never an adapter.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const { song } = require("./launch321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { BulkTransfer } = require("../../lib/midi/bulk-transfer.ts");

const sx = [0xf0, 0x7d, 10, 11, 0xf7],
  on = [0x90, 37, 71];
const probes = {
  ordinary: {},
  ignore: { ignore: 5, reply: sx },
  ignoreHigh: { ignore: 133, reply: sx },
  ignoreWithWait: { ignore: 5, restart: 3, reply: sx },
  ignorePartial: { ignore: 1, restart: 3, reply: on },
  single: { size: 2 },
  singleRestart: { size: 2, restart: 3, reply: sx },
  zeroRestart: { restart: 0 },
  zeroContinue: { continue: 0 },
  continue: { continue: 3, reply: sx },
  restart: { restart: 3, reply: sx },
  continueNote: { continue: 3, reply: on },
  restartNote: { restart: 3, reply: on },
  restartSlow: { restart: 3, reply: on, at: 3060 },
  restartPart: { restart: 3, reply: [0xc0, 21] },
  restartGap: {
    restart: 5,
    reply: on,
    at: 2670,
    second: [0xc0, 21],
    after: 1980,
  },
  restartClock: { restart: 3, reply: [0xf8, 0xf8, 0xf8] },
  restartTimeout: { restart: 3 },
  continueTimeout: { continue: 3 },
  restartBusy: { restart: 3, busy: true },
  restartEarly: { restart: 3, reply: on, at: 380 },
  eoxZero: { eox: 0 },
  eoxLow: { eox: 10, reply: sx },
  eoxBoundary: { eox: 127, reply: sx },
  eoxHigh: { eox: 128, reply: sx },
  eoxLatest: { eox: 255, reply: sx, at: 3060 },
  eoxTimeout: { eox: 128 },
  eoxMax: { eox: 255 },
  eoxBusy: { eox: 150, busy: true },
  eoxNote: { eox: 128, reply: on },
  eoxTruncated: { eox: 128, reply: sx.slice(0, -1) },
};
const cases = {};
for (const scale of [1, 2])
  for (const [name, spec] of Object.entries(probes))
    cases[name + "_" + scale] = { ...spec, scale, name };
const keys = JSON.stringify([[10, "keypress 112"]]);
const pad = (n) => Buffer.alloc(n, 0xfe);
function input(s) {
  if (!s.reply) return pad(s.busy ? 6000 : 150);
  const bytes = [pad(s.at ?? 1620), Buffer.from(s.reply)];
  if (s.second) bytes.push(pad(s.after), Buffer.from(s.second));
  return Buffer.concat(bytes);
}
async function generate(s) {
  const doc = await openSonDocument(await song(120, s.scale, 2));
  try {
    doc.setInputHandling({
      ...doc.inputHandling(),
      sysexThru: false,
      thruModeByte: 0,
    });
    doc.setSongFlags({ ...doc.songFlags(), midiClockTxOff: true });
    doc.setTrackNotes(1, 0, []);
    doc.setTrackNotes(
      1,
      1,
      [4, 48, 96, 156, 200, 250, 375].map((start, i) => ({
        start,
        end: start + 15,
        key: 50 + i,
        velocity: 67,
      })),
    );
    const cmd = (tick, kind, count) =>
      assert(
        doc.addSysexHandshake(
          1,
          0,
          tick,
          kind === "waitEox" ? { kind, timeoutUnits: count } : { kind, count },
        ) >= 0,
      );
    if (s.ignore !== undefined) cmd(1, "ignoreBytes", s.ignore);
    // An ST lead record holds exactly two data bytes. Three or more
    // exercise the extension reader and its two look-ahead branches.
    assert(
      doc.addSysexPacket(
        1,
        0,
        6,
        [0x7d, 55, 56, 57, 58].slice(0, s.size ?? 5),
      ) >= 0,
    );
    if (s.eox !== undefined) cmd(13, "waitEox", s.eox);
    if (s.continue !== undefined) cmd(13, "waitBytesContinue", s.continue);
    if (s.restart !== undefined) cmd(13, "waitBytesRestart", s.restart);
    assert(doc.addSysexPacket(1, 0, 192, [0x7d, 66, 67, 68, 69]) >= 0);
    if (s.secondEox !== undefined) cmd(193, "waitEox", s.secondEox);
    assert(doc.addSysexPacket(1, 0, 302, [0x7d, 77, 78]) >= 0);
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}
async function record(dir, s, trace = "1") {
  for (const [suffix, data] of [
    ["SON", await generate(s)],
    ["bin", input(s)],
    ["json", keys],
  ])
    fs.writeFileSync(dir + "." + suffix, data, { flag: "wx" });
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      dir + ".SON",
      "--work",
      dir,
      "--input",
      dir + ".bin",
      "--editor",
      dir + ".json",
      "--seconds",
      "5",
    ],
    {
      timeout: 45000,
      env: { ...process.env, ORACLE_BULK: trace },
      stdio: "pipe",
    },
  );
}
function serial(file) {
  const raw = fs.readFileSync(file, "utf8").trim();
  if (!raw) return [];
  return raw.split("\n").map((line) => {
    const [scanline, h] = line.split(" ");
    return {
      time: (Number(scanline) * 224000) / 8021247,
      byte: parseInt(h, 16),
    };
  });
}

// Feed the real transfer queue the decoded pattern events and the original
// arrival time of each input byte. Run its sole timer synchronously.
function replay(events, arrivals) {
  const writes = [],
    errors = [];
  let now = 0,
    timer;
  const saved = {
    now: performance.now,
    set: global.setTimeout,
    clear: global.clearTimeout,
  };
  const transfer = new BulkTransfer({
    raw: true,
    send: (bytes) => {
      writes.push({ time: now, bytes });
    },
    error: (reason) => errors.push(reason),
  });
  try {
    performance.now = () => now;
    global.setTimeout = (fire, ms) => (timer = { fire, due: now + ms });
    global.clearTimeout = (id) => {
      if (id === timer) timer = undefined;
    };
    const timeline = events
      .map((event) => ({ time: (event.tick * 1000) / 384, event }))
      .concat(arrivals);
    timeline.sort((a, b) => a.time - b.time);
    function advance(time) {
      if (timer && timer.due < time) {
        const { fire, due } = timer;
        now = due;
        timer = undefined;
        fire();
      }
      now = time;
    }
    for (const { time, event, byte } of timeline) {
      advance(time);
      if (!event) transfer.receive([byte], 0, time);
      else if (event.type === "sysex")
        transfer.enqueue(
          [
            {
              kind: "packet",
              bytes: Array.from(event.data),
              waits: event.waits,
            },
          ],
          time,
          32,
        );
      else transfer.enqueue([event.message.handshake], time, 32);
    }
    advance(10000);
    assert(!transfer.waiting);
    for (const e of errors) assert.match(e, /did not reply/);
    return { writes, timeout: errors.length === 1 };
  } finally {
    transfer.cancel();
    global.setTimeout = saved.set;
    global.clearTimeout = saved.clear;
    performance.now = saved.now;
  }
}

async function compare(dir, s, counts) {
  const data = await generate(s);
  assert.deepEqual(fs.readFileSync(dir + ".SON"), data);
  assert.deepEqual(fs.readFileSync(dir + ".bin"), input(s));
  assert.equal(fs.readFileSync(dir + ".json", "utf8"), keys);
  const doc = await openSonDocument(data);
  try {
    const track = doc.patternTracks(1)[0];
    const steps = doc.extractBulkDump(1, 0);
    assert.deepEqual(
      steps.filter((p) => p.step === "packet").map((p) => p.message.tick),
      [6, 192, 302],
    );
    const log = JSON.parse(fs.readFileSync(join(dir, "setup.json"), "utf8"));
    const get = (name) => log.filter((r) => r.branch === name);
    const sent = serial(join(dir, "midi.txt"));
    const first = sent.find((r) => r.byte === 0xf0).time;
    const arrivals = serial(join(dir, "input.txt")).map((r) => ({
      ...r,
      time: r.time - first + 6000 / 384,
    }));
    const { writes, timeout } = replay(track.events, arrivals);
    const expected = track.events
      .filter((e) => e.type === "sysex")
      .flatMap((e) => Array.from(e.data));
    const actual = writes.flatMap((w) => w.bytes);
    assert.deepEqual(
      get("ignore").map((e) => e.value),
      s.ignore === undefined ? [] : [s.ignore],
    );
    const continued = s.continue !== undefined;
    const linked = s.size !== 2 && (s.restart !== undefined || continued);
    const packets = track.events.filter((e) => e.type === "sysex");
    assert.deepEqual(
      packets.map((e) => e.tick),
      continued ? [6, 302] : [6, linked ? 6 : 192, 302],
    );
    const byteTimeout = get("byteTimeout").length === 1;
    const eoxTimeout = get("eoxTimeout").length === 1;
    const bytes = get("bytes");
    if (linked) {
      counts.linked++;
      const count = s.restart ?? s.continue;
      assert.equal(bytes[0].processed, 6 * s.scale);
      assert.equal(bytes[0].value, count);
      assert.equal(get("byteDone").length, 1);
      assert.equal(get("byteDone")[0].processed, 6 * s.scale);
      const replies = arrivals.filter(
        (r) => r.time > 6000 / 384 && r.byte <= 0xf0,
      );
      assert.equal(byteTimeout, replies.length < count);
      assert.deepEqual(
        bytes.map((p) => p.value),
        Array.from(
          { length: Math.max(1, Math.min(count, replies.length + 1)) },
          (_, i) => count - i,
        ),
      );
      if (byteTimeout) {
        const lag = get("byteTimeout")[0].live - bytes.at(-1).live;
        counts.byteMs.push(Math.round((lag * 1000) / (384 * s.scale)));
      } else {
        const second =
          sent.find((r) => r.byte === 66).time - first + 6000 / 384;
        const unlocked = count ? replies[count - 1].time : 6000 / 384;
        const drift = Math.abs(second - unlocked);
        counts.maxResumeMs = Math.max(counts.maxResumeMs, +drift.toFixed(3));
        assert(drift < 10);
        if (count) assert(Math.abs(writes[1].time - unlocked) < 0.001);
      }
    } else assert.equal(bytes.length, 0);
    if (s.eox !== undefined) {
      assert.deepEqual(
        get("eox").map((e) => [e.processed, e.value]),
        [[13 * s.scale, s.eox & 128]],
      );
      assert.equal(get("eoxDone").length, 1);
      assert.equal(eoxTimeout, s.eox < 128 || !s.reply?.includes(0xf7));
      if (eoxTimeout) {
        const lag = get("eoxDone")[0].live - get("eox")[0].live;
        if (s.eox >= 128)
          counts.eoxMs.push(Math.round((lag * 1000) / (384 * s.scale)));
        else assert(lag <= 1);
      }
    } else assert.equal(get("eox").length, 0);
    if (s.size === 2) {
      // The no-extension return at 14868 omits F7. The app always
      // produces a valid packet, also required by Web MIDI.
      const start = sent.findIndex((e) => e.byte === 0xf0);
      assert.deepEqual(
        sent.slice(start, start + 4).map((e) => e.byte),
        [0xf0, 0x7d, 55, 0x91],
      );
      assert.deepEqual(actual, expected);
      assert.equal(actual[3], 0xf7);
      counts.short++;
    } else {
      const captured = wire(join(dir, "midi.txt")).messages;
      const dumps = captured.filter((m) => m.bytes[0] === 0xf0);
      assert.deepEqual(
        dumps.flatMap((p) => p.bytes),
        expected,
      );
      assert.deepEqual(
        captured
          .filter((m) => m.bytes[0] >> 4 === 9 && m.bytes[2])
          .map((m) => m.bytes[1]),
        [50, 51, 52, 53, 54, 55, 56],
      );
      counts.packets += dumps.length;
      if (timeout) {
        assert(byteTimeout || eoxTimeout);
        assert.deepEqual(actual, expected.slice(0, continued ? 6 : 7));
        counts.stopped++;
      } else {
        assert.deepEqual(actual, expected);
        if (eoxTimeout) {
          assert.equal(s.name, "eoxBoundary");
          counts.shortWait++;
        } else {
          assert(!byteTimeout);
          counts.complete++;
        }
      }
    }
    counts.runs++;
  } finally {
    doc.close();
  }
}

async function main() {
  const [root, action, ...which] = process.argv.slice(2);
  const names = which.length ? which : Object.keys(cases);
  if (action === "list") {
    console.log(names.join("\n"));
    return;
  }
  assert(root && ["record", "compare"].includes(action));
  fs.mkdirSync(root, { recursive: true });
  const counts = {
    runs: 0,
    packets: 0,
    linked: 0,
    complete: 0,
    short: 0,
    stopped: 0,
    shortWait: 0,
    byteMs: [],
    eoxMs: [],
    maxResumeMs: 0,
  };
  for (const name of names) {
    assert(Object.hasOwn(cases, name), name);
    const dir = join(resolve(root), name);
    try {
      if (action === "record") await record(dir, cases[name]);
      else await compare(dir, cases[name], counts);
    } catch (error) {
      console.error(name);
      throw error;
    }
  }
  if (action === "compare") console.log(counts);
}
if (require.main === module) void main();
module.exports = { cases, generate, keys, input, record, serial, replay };
