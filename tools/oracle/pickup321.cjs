// Generate synthetic arrangements for the standard MIDI corpus harness.
// Keep the original Atari runs separate. This file never opens an output.
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");

async function fixture(scale, tick, mode) {
  const d = await newSonDocument();
  try {
    d.setSongFlags({ ...d.songFlags(), hiRes1536: scale === 2 });
    d.setArrangeMode(true);
    if (mode === "waltz") d.setTimeSignature(3, 4);
    if (mode === "six") d.setTimeSignature(6, 8);
    const entry = d.arrangeEntries()[0];
    const busy = mode.includes(":");
    const [cut, delay] = busy ? mode.split(":").map(Number) : [0, 0];
    const pickup = mode === "pickup" ? -tick / scale : cut / scale;
    d.updateArrangeEntry(0, {
      ...entry,
      tick: tick / scale,
      upbeatTicks: pickup,
    });
    d.insertArrangeEntry({ ...entry, chain: 1, pattern: 2, tick: 0 });
    d.insertArrangeEntry({ ...entry, pattern: 0, tick: 1536 });
    for (const p of [1, 2]) {
      const notes = [
        0, 24, 48, 96, 192, 288, 384, 528, 576, 672, 768, 864, 960, 1152, 1344,
        1536, 1728, 1920,
      ].map((start, i) => ({
        start,
        end: start + 16,
        key: 34 + p * 14 + i,
        velocity: 81,
      }));
      d.setTrackNotes(p, 0, notes);
    }
    const put = (fileTick, record) =>
      d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), {
        kind: "insert",
        fileTick,
        record,
      });
    if (mode === "controls" || busy) {
      const prefix = busy ? [0, 0, 0, 0, 1, 2, 6] : [0, 1];
      for (const start of [...prefix, 96, 192, 384, 768]) {
        put(start * scale, {
          kind: "midi",
          status: 12,
          channel: 0,
          data1: 4 + (start % 127),
          data2: 0,
        });
        put(start * scale, {
          kind: "midi",
          status: 11,
          channel: 0,
          data1: 7,
          data2: 72 + (start % 35),
        });
      }
      d.addSysexPacket(1, 0, 0, [240, 125, 29, 18, 247]);
      d.addSysexPacket(1, 0, 36, [240, 125, 29, 36, 247]);
    }
    if (mode === "tempo") {
      for (const [t, bpm] of [
        [0, 132],
        [16, 108],
        [144, 151],
        [512, 72],
        [920, 115],
      ])
        put(t * scale, {
          kind: "command",
          subtype: 1,
          value: bpm * 10000,
          channel: 0,
        });
    }
    if (mode === "pickup") {
      for (const t of [-384, -95, -6, -1])
        put(t * scale, {
          kind: "note",
          channel: 0,
          key: 66 + (t % 12),
          velocity: 83,
          length: 6 * scale,
        });
    }
    if (busy) {
      const tr = d.songData().patterns[1].tracks[0];
      d.setTrackParams(1, 0, { ...tr.params, delay });
    }
    return d.toBytes();
  } finally {
    d.close();
  }
}
function* cases(busy) {
  // Busy cases are [signed pickup in file ticks]:[track delay].
  const modes = busy
    ? ["0:0", "-1:0", "-2:0", "-6:0", "0:-2", "0:2", "2:0", "1:-1"]
    : ["notes", "pickup", "controls", "tempo", "waltz", "six"];
  for (const scale of [1, 2])
    for (const mode of modes)
      for (const tick of busy
        ? [-768 * scale, -192 * scale, 0]
        : [
            -768 * scale - 1,
            -768 * scale,
            -768 * scale + 1,
            -576 * scale,
            -95 * scale,
            -1,
            0,
          ]) {
        yield { scale, tick, mode };
      }
}
async function prepare(root, busy) {
  mkdirSync(root);
  const manifest = {},
    list = [];
  for (const { scale, tick, mode } of cases(busy)) {
    const bytes = await fixture(scale, tick, mode);
    const id = String(list.length).padStart(3, "0");
    list.push({ id, scale, tick, mode });
    manifest[id] = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(root, id + ".in.SON"), bytes);
  }
  writeFileSync(join(root, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(root, "cases.json"), JSON.stringify(list));
}
module.exports = { fixture, cases };
if (require.main === module) {
  if (!process.argv[2]) throw Error("Expected new input folder");
  void prepare(process.argv[2], process.argv[3] === "busy");
}
