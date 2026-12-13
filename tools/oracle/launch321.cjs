const fs = require("node:fs"),
  { join } = require("node:path"),
  { execFileSync } = require("node:child_process");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const assert = require("node:assert/strict");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
async function song(tempo, scale, tracks) {
  const d = await newSonDocument();
  try {
    if (scale === 2) d.setHiRes1536(true);
    d.setTempo(tempo);
    d.setArrangeMode(true);
    d.insertArrangeEntry({
      tick: 0,
      pattern: 1,
      chain: 0,
      name: "Intro",
      transpose: 0,
      muteMask: 0,
      upbeatTicks: 0,
    });
    d.insertArrangeEntry({
      tick: 3072 * scale,
      pattern: 0,
      chain: 0,
      name: "",
      transpose: 0,
      muteMask: 0,
      upbeatTicks: 0,
    });
    d.setTransport({
      ...d.songData().transport,
      cycle: false,
      countInTicks: 0,
      midiClick: false,
      playClick: false,
      leftLocator: 0,
      rightLocator: 384,
    });
    d.setSongFlags({ ...d.songFlags(), midiClockTxOff: false });
    for (let i = 0; i < tracks; i++) {
      let times = i
        ? [0, 32, 96, 192]
        : [
            0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 96,
            192,
          ];
      d.setTrackNotes(
        1,
        i,
        times.map((start, n) => ({
          start,
          end: start + 23,
          key: 33 + n,
          velocity: 64 + i,
        })),
      );
      d.setTrackParams(1, i, {
        ...d.songData().patterns[1].tracks[i].params,
        channel: i + 1,
      });
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  if (mode === "record") fs.mkdirSync(dir);
  let n = 0,
    preambles = 0;
  const clockErrors = [],
    messageErrors = [],
    shortening = [];
  for (const tempo of [
    25, 38, 45, 60, 83, 100, 120, 143.99, 144, 144.01, 145, 160, 180, 211, 250,
  ])
    for (const scale of [1, 2])
      for (const tracks of [1, 4, 16]) {
        const key = tempo + "_" + scale + "_" + tracks,
          src = join(dir, key + ".SON"),
          dst = join(dir, key);
        if (names.length && !names.includes(key)) continue;
        const input = await song(tempo, scale, tracks);
        n++;
        if (mode === "record") {
          fs.writeFileSync(src, input, { flag: "wx" });
          execFileSync(
            "python3",
            [
              "-B",
              join(__dirname, "midi321.py"),
              src,
              "--work",
              dst,
              "--seconds",
              "5",
            ],
            { timeout: 30000 },
          );
          continue;
        }
        assert.deepEqual(
          fs.readFileSync(src),
          input,
          "Original input changed for " + key,
        );
        const doc = await openSonDocument(input);
        try {
          const expected = wire(join(dst, "midi.txt"));
          const run = await playback(doc, doc.songData(), 0, 192, []);
          const serial = await playback(
            doc,
            doc.songData(),
            0,
            192,
            [],
            null,
            run,
          );
          const { messages, clocks } = expected;
          if (messages[0]?.bytes[0] === 0xf2) {
            assert.deepEqual(messages.shift().bytes, [242, 0, 0], key);
            assert.deepEqual(run.spp, [0], key);
            preambles++;
          } else assert.deepEqual(run.spp, [], key);
          assert.equal(run.transport[0], 0xfa);
          assert.equal(expected.transport[0], 0xfa);
          assert.ok(clocks.length >= 24, key);
          assert.equal(serial.pulses.length, 24, key);
          const position = clocks[0] - serial.pulses[0];
          const errors = serial.pulses.map((p, i) =>
            Math.abs(clocks[i] - position - p),
          );
          clockErrors.push(...errors);
          const diffs = [];
          for (const [i, m] of run.messages.entries()) {
            assert.deepEqual(messages[i]?.bytes, m.bytes, key + " " + i);
            diffs.push(
              Math.abs(messages[i].time - position - serial.packets[i]),
            );
          }
          messageErrors.push(...diffs);
          shortening.push(run.clocks[23] - clocks[23] + clocks[0]);
          if (process.env.SON_MIDI_DETAILS)
            console.log(
              key,
              shortening.at(-1).toFixed(3),
              Math.max(...errors).toFixed(3),
              Math.max(...diffs).toFixed(3),
            );
        } finally {
          doc.close();
        }
      }
  assert.ok(n, "No matching tests");
  const report = (list) => {
    const sorted = list.sort((a, b) => a - b);
    const pct = (f) => +sorted[Math.floor(f * (list.length - 1))].toFixed(3);
    return {
      count: list.length,
      min: pct(0),
      median: pct(0.5),
      p99: pct(0.99),
      max: pct(1),
    };
  };
  if (mode === "compare")
    console.log({
      n,
      preambles,
      originalLeadMs: report(shortening),
      clockMs: report(clockErrors),
      messagesMs: report(messageErrors),
    });
}
if (require.main === module) void main();
module.exports = { song };
