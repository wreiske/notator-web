// Re-create the ST's incoming tap stream with no hardware or network I/O.
// Retain the input trace, transmitted bytes and the original's saved take.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
const f = (n) => Buffer.alloc(n, 254);
const cases = {
  fast: { record: true, key: 86 },
  slow: { record: true, delay: 1734 },
  instant: { record: true, last: 0, pre: 0 },
  smooth: { record: true, last: 0, smooth: true },
  notes: { record: true, last: 0, tempo: false },
  near: { pre: 2, channel: 7, last: 7 },
  far: { channel: 8, last: 7 },
  zero: { velocity: 0 },
  disabled: { active: false },
  internal: { sync: 0 },
  manual: { start: true, channel: 11 },
};
async function probe(scale, opt) {
  const doc = await newSonDocument();
  try {
    if (scale === 2) doc.setHiRes1536(true);
    doc.setArrangeMode(false);
    doc.setSongFlags({
      ...doc.songFlags(),
      displaySyncMode: opt.sync ?? 255,
      midiRemoteControl: true,
      remoteBasicNote: 36,
      dropControlCc: 65,
    });
    doc.setTransport({
      ...doc.songData().transport,
      cycle: false,
      countInTicks: 0,
      playClick: false,
      midiClick: false,
      leftLocator: 0,
      rightLocator: 1536,
    });
    doc.setInputHandling({
      ...doc.inputHandling(),
      thruModeByte: 255,
      sysexThru: true,
    });
    doc.setTrackNotes(
      1,
      0,
      Array.from({ length: 4 }, (_, i) => ({
        start: i * 192,
        end: i * 192 + 96,
        key: 81 + i,
        velocity: 99,
      })),
    );
    assert.ok(
      doc.setTempoInterpreter({
        ...doc.tapStepConfig(0),
        midiInputLastChannel: opt.last ?? 15,
        active: opt.active ?? true,
        preTapCount: opt.pre ?? 4,
        recordTempo: opt.tempo ?? true,
        smoothNoSnap: opt.smooth ?? false,
      }),
    );
    const c = opt.channel ?? 0,
      k = opt.key ?? 61;
    const remote = (n) => [0x9e, 36 + n, 95, f(700), 0x8e, 36 + n, 33, f(1000)];
    const parts = [
      f(1000),
      ...(opt.record ? remote(1) : opt.start ? remote(0) : []),
      ...Array.from({ length: 9 }, () => [
        0x90 + c,
        k,
        opt.velocity ?? 100,
        f(350),
        0x80 + c,
        k,
        50,
        f((opt.delay ?? 1540) - 356),
      ]).flat(),
      ...remote(2),
      f(670),
    ];
    return [
      doc.toBytes(),
      Buffer.concat(
        parts.map((x) => (typeof x === "number" ? Buffer.of(x) : x)),
      ),
    ];
  } finally {
    doc.close();
  }
}
async function main() {
  const [dir, mode] = process.argv.slice(2);
  assert.ok(
    dir && ["record", "compare"].includes(mode),
    "Use: node tools/oracle/tap321.cjs DIR record|compare",
  );
  const root = resolve(dir);
  if (mode === "record") mkdirSync(root, { recursive: true });
  for (const scale of [1, 2])
    for (const [id, opt] of Object.entries(cases)) {
      const [src, stream] = await probe(scale, opt);
      const base = join(root, id + scale),
        file = base + ".SON",
        midi = base + ".bin";
      if (mode === "record") {
        writeFileSync(file, src, { flag: "wx" });
        writeFileSync(midi, stream, { flag: "wx" });
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            file,
            "--input",
            midi,
            "--work",
            base,
            "--seconds",
            "8",
            "--taps",
            "--save-result",
          ],
          { stdio: "inherit" },
        );
      } else {
        assert.ok(readFileSync(file).equals(src));
        assert.ok(readFileSync(midi).equals(stream));
      }
    }
  if (mode === "compare")
    execFileSync(
      process.execPath,
      ["--test", join(__dirname, "../../tests/tap-reference.test.cjs")],
      {
        env: { ...process.env, SON_321_TAP: root },
        stdio: "inherit",
      },
    );
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { cases, probe };
