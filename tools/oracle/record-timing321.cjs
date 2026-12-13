// Time a new take with the Functions menu mode. Compare both the raw
// pass heard over MIDI and the edited bytes saved by 3.21 after Stop.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { generate, probes, f } = require("./remote321.cjs");
const { block } = require("./buffer321.cjs");
const { updateCycleCursor } = require("../../lib/playback/cycle-timing.ts");

const programs = [
  ...[0, 1, 2, 3, 4, 5].map((m) => [4, 0, m]),
  [10, 0, 1],
  [11, 0, 1],
  [14, 0, 1],
  [10, -3, 1],
  [10, -18, 1],
  [0, 0, 5],
  [10, 1, 1],
  [10, 2, 1],
  [3, 0, 2],
  [18, 0, 1],
];
const standard = ["original", "fixed", "merge"];
const extended = ["zero", "cycle", "wrap"];
const keyboard = ["replaceKey", "mergeKey"];
function* cases() {
  for (const scale of [1, 2])
    for (const group of [standard, extended, keyboard])
      for (const [q, g, mode] of [
        ...programs,
        group === standard ? [1, 0, 1] : [4, -3, 1],
      ])
        for (const name of group)
          yield {
            key: [name, scale, q, g, mode].join("_"),
            name,
            scale,
            q,
            g,
            mode,
          };
}
async function source({ name, scale, q, g }) {
  const base = scale === 2 ? 24 : 36,
    pedal = 65;
  const keys = keyboard.includes(name);
  const longer = extended.includes(name) || keys;
  let src = Buffer.from(
    await generate(scale === 2, longer ? "original" : name, base, pedal),
  );
  const data = probes(base, pedal);
  let parts = data[name];
  if (longer || g > 0) {
    const d = await openSonDocument(src);
    try {
      if (longer)
        d.setTransport({ ...d.songData().transport, rightLocator: 576 });
      if (g > 0) {
        // Compare an external template with a groove that refers to
        // the recording track itself.
        const pattern = g === 1 ? 2 : 1;
        d.setTrackNotes(
          pattern,
          0,
          [0, 74, 128, 203, 259, 341, 389, 473, 544].map((start, i) => ({
            start,
            end: start + 19,
            key: 67,
            velocity: i % 2 ? 110 : 66,
          })),
        );
        d.setUserGroove(g - 1, {
          pattern,
          track: 0,
          dynamic: 10,
          range: 88,
          strength: 85,
        });
      }
      src = Buffer.from(d.toBytes());
    } finally {
      d.close();
    }
  }
  if (longer) {
    const [start, a, b, stop] = data.original;
    const cc = [0xb8, 7, 20, f(330)];
    const short = [0x98, 65, 91, 0x88, 65, 50, f(140)];
    parts = keys
      ? [a, cc, b]
      : name === "zero"
        ? [start, short, short, short, short, cc, stop]
        : name === "cycle"
          ? [
              start,
              a,
              cc,
              b,
              f(3800),
              [0x92, 60, 60, f(700), 0x82, 60, 55, f(500)],
              stop,
            ]
          : [start, a, cc, b, f(7000), stop];
  }
  // Set only the saved track parameters. Don't quantize the old notes.
  const addr = src.readUInt32BE(1024 + 4 * 32);
  if (q === 3) {
    src[0x32d] = 23;
    src[0x32e] = 35;
  }
  src[addr + 4] = q;
  src[addr + 8] = g & 255;
  return [
    src,
    Buffer.concat([
      f(keys ? 1700 : 1000),
      ...parts.flat().map((x) => (typeof x === "number" ? Buffer.of(x) : x)),
      f(keys ? 220 : 670),
    ]),
    keys
      ? Buffer.from(
          JSON.stringify([
            [-470, "keypress 28"],
            [-365, "keypress 114"],
            [-280, "keypress 114"],
            [5, name === "mergeKey" ? "keypress 19" : "keypress 102"],
            [168, "capture"],
            [353, "keypress 114"],
          ]),
        )
      : null,
  ];
}

async function main() {
  const [root, action, ...filter] = process.argv.slice(2);
  if (action === "list") {
    for (const item of cases()) console.log(item.key);
    return;
  }
  assert.ok(
    root && ["record", "compare"].includes(action),
    "Use record-timing321.cjs DIR list|record|compare [names...]",
  );
  mkdirSync(root, { recursive: true });
  let total = 0,
    count = 0,
    heard = 0,
    worst = 0;
  for (const item of cases()) {
    if (filter.length && !filter.includes(item.key)) continue;
    const dir = resolve(root, item.key);
    const [song, stream, keys] = await source(item);
    for (const [suffix, bytes] of [
      [".SON", song],
      [".bin", stream],
      ...(keys ? [[".json", keys]] : []),
    ]) {
      if (action === "record")
        writeFileSync(dir + suffix, bytes, { flag: "wx" });
      else
        assert.deepEqual(readFileSync(dir + suffix), bytes, item.key + suffix);
    }
    if (action === "record") {
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          dir + ".SON",
          ...(keys ? ["--editor", dir + ".json"] : []),
          "--work",
          dir,
          "--input",
          dir + ".bin",
          "--seconds",
          "8",
          "--save-result",
          "--record-ticks",
          "--quantize-mode",
          String(item.mode),
        ],
        { stdio: "inherit" },
      );
    } else {
      try {
        const r = await compare(dir, item, song);
        count += r.events;
        heard += r.played;
        worst = Math.max(worst, r.error);
      } catch (e) {
        console.error(item.key);
        throw e;
      }
    }
    total++;
  }
  assert.ok(total);
  console.log({ action, total, count, heard, worst });
}
if (require.main === module) main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
module.exports = { refresh };

// Run the same pending-event logic as the browser, sampling the ST
// clock before and after CPU work. The emulator supplies no sort flags,
// MIDI output, edited time or note data to the recorder.
function refresh(pass, next, update, start, sorted, raw) {
  const cursor = (list) => {
    const first = list.findIndex((e) => e.tick >= sorted);
    return first < 0 ? list.length : first;
  };
  const before = cursor(pass.events);
  const after = update === "relocate" ? cursor(next.events) : before;
  const active = new Map();
  for (let j = 0; j < before; j++) {
    const e = pass.events[j],
      ch = pass.eventChannels[j];
    if (e.type === "note_on") active.set(ch * 128 + e.note, e);
    else if (e.type === "note_off") active.delete(ch * 128 + e.note);
  }
  // Adaptive first restores the original ticks. An attack played while
  // CREATOR is still calculating can latch the original release in the
  // interrupt. Browser edits run synchronously and cannot be interrupted.
  const attack = pass.events[before - 1];
  if (
    raw &&
    update === "relocate" &&
    attack?.type === "note_on" &&
    attack.tick >= start &&
    pass.events[before]?.type === "note_off"
  ) {
    pass.events[before].tick = raw[before].tick;
  }
  updateCycleCursor(
    { events: pass.events, nextEventIndex: before },
    { events: next.events, nextEventIndex: after },
    update,
  );
  pass.events.length = pass.eventChannels.length = before;
  if (update === "relocate")
    for (const key of active.keys()) {
      pass.events.push({
        type: "note_off",
        note: key & 127,
        viaNoteOn: true,
        velocity: 0,
        tick: sorted,
      });
      pass.eventChannels.push(key >> 7);
    }
  pass.events.push(...next.events.slice(after));
  pass.eventChannels.push(...next.eventChannels.slice(after));
}

async function compare(dir, { name, scale, mode, q }, song) {
  const d = await openSonDocument(song);
  try {
    const actions = JSON.parse(readFileSync(join(dir, "record.json")));
    const input = wire(join(dir, "input.txt")).messages;
    const keys = keyboard.includes(name);
    const over = name === "merge" || name === "mergeKey";
    const start = name === "merge" ? 2 : 0;
    const stop = keys ? input.length : name === "merge" ? 6 : input.length - 2;
    let i = 0,
      observations = 0;
    const repeats = [];
    d.recordStart(over ? "overdub" : "fresh", 1, 0, false, 0, mode);
    if (keys) d.recordPunchIn(0);
    let raw;
    for (const [idx, [kind, at]] of actions.entries()) {
      if (kind === "display") {
        observations++;
        const update = d.recordObservePosition(at / scale);
        const pass = repeats.at(-1);
        if (update && pass) {
          const [phase, position] = actions[idx + 1] ?? [];
          assert.equal(phase, "sorted", "capture needs the sort clock");
          refresh(
            pass,
            d.recordPreview(0, 576),
            update,
            at / scale,
            position / scale,
            q > 10 ? raw : null,
          );
        }
      } else if (kind === "ready") {
        d.recordObservePosition(at / scale);
      } else if (kind === "close") {
        if (keys && at !== 560 * scale - 1) {
          d.recordPunchOut(at / scale);
          break;
        }
        if (i <= stop) {
          const pass = d.recordPreview(0, 576);
          if (!raw) raw = structuredClone(pass.events);
          repeats.push(pass);
          d.recordCycleWrap();
        }
      } else if (kind === "midi") {
        if (!keys && i === start) d.recordPunchIn(at / scale);
        if (i === stop) {
          d.recordPunchOut(at / scale);
          break;
        }
        if (keys || i >= start + 2)
          d.recordIngestMidi(0, at / scale, input[i].bytes);
        i++;
      }
    }
    assert.equal(i, stop);
    if (keys) assert.ok(observations > 0 && repeats.length >= 2);
    d.recordCommit();
    const expected = block(readFileSync(join(dir, "result.SON")), 32);
    assert.ok(expected.length > 44);
    assert.deepEqual(block(Buffer.from(d.toBytes()), 32), expected);
    const events = (expected.length - 44) / 6;
    if (!keys && name !== "cycle" && name !== "wrap")
      return { events, played: 0, error: 0 };
    const { clocks, messages } = wire(join(dir, "midi.txt"));
    const restarts = messages.filter(
      (m) => m.bytes[0] === 0xf2 && m.time > clocks[0],
    );
    let error = 0,
      count = 0;
    for (const [lap, pass] of repeats.slice(0, keys ? 2 : 1).entries()) {
      const played = messages.filter(
        (m) =>
          m.time > restarts[lap].time &&
          m.time < (restarts[lap + 1]?.time ?? Infinity) &&
          [0x98, 0x88, 0xb8, 0x9b, 0x8b].includes(m.bytes[0]) &&
          m.bytes[1] !== 123,
      );
      assert.ok(played.length >= 5);
      assert.equal(pass.events.length, played.length);
      // A 576 tick cycle has 72 MIDI clock pulses. Use one origin
      // and rate for the pass, with no per-event fitting.
      const origin = 72 * (lap + 1);
      const period = (clocks[origin + 64] - clocks[origin]) / 512;
      assert.ok(period > 0);
      for (const [n, { time, bytes }] of played.entries()) {
        const e = pass.events[n],
          ch = pass.eventChannels[n];
        assert.deepEqual(
          bytes,
          e.type === "control_change"
            ? [0xb0 + ch, e.controller, e.value]
            : [
                (e.type === "note_on" || e.viaNoteOn ? 0x90 : 0x80) + ch,
                e.note,
                e.velocity,
              ],
        );
        const t = (time - clocks[origin]) / period;
        error = Math.max(error, Math.abs(t - e.tick) * scale);
        assert.ok(
          Math.abs(t - e.tick) * scale <= 4,
          `lap ${lap} event ${n}: ${t * scale} vs ${e.tick * scale}`,
        );
        count++;
      }
    }
    return { events, played: count, error };
  } finally {
    d.close();
  }
}
