// Verify framing, including repeated status bytes which disappear in a
// normal MIDI decoder. All sources are synthetic. No attached devices.
const fs = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { song } = require("./launch321.cjs");
const { playback, openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");

async function input(scale, clock, kind) {
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    d.setSongFlags({ ...d.songFlags(), midiClockTxOff: !clock });
    const values = Array.from({ length: 256 }, (_, i) => (13 * i + 11) & 127);
    if (kind === "level") {
      for (const [i, v] of values.entries())
        d.addMidiMixerEvent(1, 0, i * 8 + 4, {
          kind: "level",
          level: v * 2,
          index: 1,
        });
    } else {
      const cfg = d.rmgConfig();
      Object.assign(cfg.banks[0].templates[2], {
        status: kind === "program" ? 0xc6 : 0xb6,
        body:
          kind === "program"
            ? [1, ...Array(12).fill(0)]
            : [12, 1, ...Array(11).fill(0)],
        switchMode: false,
      });
      assert(d.setRmgConfig(cfg));
      const moves = values.map((value, i) => ({
        fileTick: (i * 8 + 4) * scale,
        value,
        fader: { status: 7, channel: 2, number: 5 },
      }));
      const result = d.recordFaders(1, 1, {
        revision: d.faderTrack(1, 1).revision,
        port: 0,
        moves,
        erase: [],
      });
      assert.equal(result.recorded, values.length);
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
async function main() {
  const [root, action, ...kinds] = process.argv.slice(2);
  assert(root && ["record", "compare"].includes(action));
  if (action === "compare") assert.equal(process.env.NOTATOR_DIN, "running");
  fs.mkdirSync(root, { recursive: true });
  const totals = { runs: 0, messages: 0, statusBytes: 0, reserved: 0 };
  for (const scale of [1, 2])
    for (const clock of [false, true])
      for (const kind of kinds.length
        ? kinds
        : ["level", "program", "controller"]) {
        const key = kind + "-" + scale + "-" + Number(clock),
          dst = join(root, key),
          src = dst + ".SON";
        const bytes = await input(scale, clock, kind);
        if (action === "record") {
          fs.writeFileSync(src, bytes, { flag: "wx" });
          execFileSync(
            "python3",
            [
              "-B",
              join(__dirname, "midi321.py"),
              src,
              "--work",
              dst,
              "--seconds",
              "18",
            ],
            { timeout: 60000 },
          );
          console.log(key, "recorded");
          continue;
        }
        assert.deepEqual(fs.readFileSync(src), bytes);
        const d = await openSonDocument(bytes);
        try {
          const s = d.songData(),
            statuses = [];
          const cap = wire(join(dst, "midi.txt"), (status, size, sent) => {
            if (status < 0xf0) statuses.push(sent ? size : size - 1);
          });
          const stop = cap.messages.splice(-16);
          assert.deepEqual(
            stop.map((m) => m.bytes),
            Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
          );
          statuses.splice(-16);
          if (cap.messages[0].bytes[0] === 242) cap.messages.shift();
          const direct = await playback(d, s, 0, s.stopTick, []);
          const paced = await playback(d, s, 0, s.stopTick, [], null, direct);
          assert.deepEqual(
            direct.messages.map((m) => m.bytes),
            cap.messages.map((m) => m.bytes),
            key,
          );
          assert.equal(direct.clocks.length, cap.clocks.length);
          assert.equal(cap.messages.length, 256);
          const sent = statuses.filter(
            (size, i) => size === cap.messages[i].bytes.length,
          ).length;
          totals.runs++;
          totals.messages += statuses.length;
          totals.reserved += paced.reserved.filter(
            (size, i) => size === cap.messages[i].bytes.length,
          ).length;
          totals.statusBytes += sent;
          console.log(key, sent, totals.reserved);
          assert.equal(sent, 256);
          assert.deepEqual(paced.reserved, statuses, key + " status");
        } finally {
          d.close();
        }
      }
  if (action === "compare") console.log(totals);
}
void main();
