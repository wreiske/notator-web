// Decode the private file emitted by midi321.py. No player or parser code
// participates in creating a reference. An event's time is its first byte.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");

const samples = {
  "ALEXA'S": "alexa",
  DEADNITE: "dead",
  SAVING02: "saving",
  SAVINGRC: "savingrc",
  DRUMMAP: "drum",
};

function wire(path, onStatus) {
  const input = readFileSync(path, "utf8");
  const transport = [];
  const messages = [],
    clocks = [];
  let status = 0,
    data = [],
    start,
    size = 0;
  for (const line of input.trim().split(/\r?\n/)) {
    const [scanline, hex] = line.split(" ");
    const byte = parseInt(hex, 16);
    const time = (+scanline * 224000) / 8021247;
    if (byte >= 0xf0) onStatus?.(byte);
    if (byte === 0xf8) clocks.push(time);
    if ([0xfa, 0xfb, 0xfc].includes(byte)) transport.push(byte);
    if (byte >= 0xf8) continue; // Interleaved real-time, including Clock and Active Sensing.
    if (byte >= 0x80) {
      if (byte === 0xf7 && status === 0xf0) {
        messages.push({ time: start, bytes: [status, ...data, byte] });
        data = [];
        status = 0;
        start = undefined;
        continue;
      }
      assert.ok(!data.length && (!size || start === undefined), "truncated MIDI message");
      status = byte;
      size =
        status < 0xf0
          ? [12, 13].includes(status >> 4)
            ? 1
            : 2
          : ({ 240: Infinity, 241: 1, 242: 2, 243: 1 }[status] ?? 0);
      start = time;
      continue;
    }
    assert.ok(status && size, "unexpected data byte");
    if (!data.length && status < 0xf0) onStatus?.(status, size + 1, start !== undefined);
    start ??= time;
    data.push(byte);
    if (data.length === size) {
      messages.push({ time: start, bytes: [status, ...data] });
      data = [];
      start = undefined;
      if (status >= 0xf0) status = 0;
    }
  }
  assert.notEqual(status, 0xf0, "Capture ended during a dump");
  // A final status byte already begins a packet even with no data bytes.
  // Conversely, a complete message can leave running status set.
  assert.ok(!data.length && (!size || start === undefined), "Capture ended during a MIDI message");
  return { messages, clocks, transport };
}

function capture(folder, name) {
  const { messages, clocks } = wire(join(folder, name === "probe" ? "probe" : samples[name], "midi.txt"));
  if (name === "DRUMMAP") {
    // This tutorial has MIDI Click on and no stop marker. The ST keeps
    // ticking even after the last musical event. Separate only that click.
    const clicks = messages.filter(
      ({ bytes: [s, n] }) => s === 0x90 && n === 55,
    );
    assert.ok(clicks.length > 40);
    clicks.forEach(({ bytes }, i) =>
      assert.deepEqual(bytes, [0x90, 55, i % 2 ? 0 : 81]),
    );
    return {
      clocks,
      messages: messages.filter(({ bytes: [s, n] }) => s !== 0x90 || n !== 55),
    };
  }
  const stop = messages.splice(-16);
  assert.deepEqual(
    stop.map((m) => m.bytes),
    Array.from({ length: 16 }, (_, i) => [0xb0 + i, 123, 0]),
  );
  return { clocks, messages };
}

const key = (bytes) => Buffer.from(bytes).toString("hex");

function fingerprint(messages) {
  // Ignore order here, including the order of simultaneous chord voices.
  // Keep multiplicity, status (both release encodings), channel and every data byte.
  const bytes = messages
    .map((m) => key(m.bytes))
    .sort()
    .join("\n");
  // Retain the sequence of velocities, attacks and both release forms
  // on every key. Simultaneous voices may leave the Atari in a different
  // serial order, while retrigger order on one key must always match.
  const notes = messages
    .filter(({ bytes: [s] }) => (s & 0xe0) === 0x80)
    .map(({ bytes }) => ({
      key: (bytes[0] & 15) * 128 + bytes[1],
      data: key(bytes),
    }))
    .sort((a, b) => a.key - b.key)
    .map((n) => n.data)
    .join("\n");
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  return {
    messages: messages.length,
    sha256: hash(bytes),
    perKey: hash(notes),
    sequence: hash(messages.map((m) => key(m.bytes)).join("\n")),
  };
}

function timing(actual, { messages: reference, clocks }) {
  // Pair every occurrence with the next unused occurrence of the exact
  // same MIDI message. Align only the origin, without any time stretching.
  const byKey = new Map();
  for (const { time, bytes } of reference) {
    const id = key(bytes);
    if (!byKey.has(id)) byKey.set(id, { times: [], index: 0 });
    byKey.get(id).times.push(time);
  }
  const start = reference[0].time - actual[0].time;
  let maxVsMidiClock = 0;
  const errors = actual.map(({ time, bytes, tick }) => {
    const pool = byKey.get(key(bytes));
    assert.ok(
      pool && pool.index < pool.times.length,
      `Extra message ${key(bytes)} at ${time}`,
    );
    const received = pool.times[pool.index++];
    if (clocks.length) {
      // The ST emits F8 every 8 view ticks. Compare the actual wire
      // time to its position within that pulse independently of drift.
      const i = Math.floor(tick / 8);
      const fraction = (tick % 8) / 8;
      const pulse =
        clocks[i] + (fraction ? (clocks[i + 1] - clocks[i]) * fraction : 0);
      assert.ok(Number.isFinite(pulse), `No clock near tick ${tick}`);
      maxVsMidiClock = Math.max(maxVsMidiClock, Math.abs(received - pulse));
    }
    return Math.abs(received - start - time);
  });
  assert.equal(actual.length, reference.length);
  errors.sort((a, b) => a - b);
  const ms = (fraction) =>
    Number(errors[Math.floor((errors.length - 1) * fraction)].toFixed(3));
  return {
    median: ms(0.5),
    p99: ms(0.99),
    max: ms(1),
    maxVsMidiClock: clocks.length ? Number(maxVsMidiClock.toFixed(3)) : null,
  };
}

if (require.main === module) {
  const folder = process.argv[2];
  const result = Object.fromEntries(
    Object.keys(samples).map((name) => [
      name,
      fingerprint(capture(folder, name).messages),
    ]),
  );
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
module.exports = { capture, fingerprint, timing, wire };
