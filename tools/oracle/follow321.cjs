// File-only external clock comparison. Feed the same ACIA read times to
// the real browser scheduler, including pauses and the master's jitter.
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { wire } = require("./midi-reference.cjs");
require("../../tests/register.cjs");
const { PlaybackEngine } = require("../../lib/playback/engine.ts");
const {
  openSonDocument,
  livePlaybackSource,
} = require("../../lib/son-parser/wasm-adapter.ts");
require("../../lib/son-parser-wasm/son_parser.js").initSync({
  module: readFileSync(
    join(__dirname, "../../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});

const filler = (n) => Buffer.alloc(n, 0xfe);
const clocks = (length, count) =>
  Array.from({ length: count }, () => [0xf8, filler(length - 1)]).flat();
const probes = {
  gap: [
    0xfa,
    filler(3600),
    ...clocks(65, 8),
    filler(3200),
    ...clocks(65, 8),
    filler(450),
    0xfc,
  ],
  resume: [
    0xfa,
    filler(10),
    ...clocks(90, 10),
    0xfc,
    filler(1000),
    ...clocks(80, 7),
    0xfb,
    filler(4),
    ...clocks(80, 10),
    filler(450),
    0xfc,
  ],
  tempo: [
    ...clocks(32, 12),
    0xfa,
    filler(12),
    ...clocks(33, 18),
    ...clocks(120, 18),
    ...clocks(48, 18),
    filler(3200),
    ...clocks(65, 6),
    filler(450),
    0xfc,
  ],
  locate: [
    0xf2,
    11,
    0,
    filler(650),
    0xfb,
    filler(150),
    ...clocks(120, 6),
    filler(1200),
    0xfc,
  ],
};

function record(work, variant) {
  mkdirSync(work, { recursive: true });
  const file = join(work, variant + ".SON");
  execFileSync("cargo", [
    "run",
    "--manifest-path",
    "crates/son-parser/Cargo.toml",
    "--quiet",
    "--locked",
    "--example",
    "performance_probe",
    "--",
    file,
    variant,
  ]);
  for (const [name, seq] of Object.entries(probes)) {
    const dest = join(work, variant + "-" + name);
    const stream = Buffer.concat([
      filler(256),
      ...seq.map((n) => (typeof n === "number" ? Buffer.of(n) : n)),
      filler(230),
    ]);
    const input = dest + ".bin";
    writeFileSync(input, stream, { flag: "wx" });
    execFileSync(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        file,
        "--input",
        input,
        "--seconds",
        "8",
        "--work",
        dest,
      ],
      { stdio: "inherit" },
    );
  }
}

async function compare(file, folder) {
  const expected = wire(join(folder, "midi.txt"))
    .messages.map((m) => m.bytes)
    .filter(([s, , v]) => s >> 4 === 9 && v);
  assert.ok(expected.length);
  const input = readFileSync(join(folder, "input.txt"), "utf8")
    .trim()
    .split("\n")
    .map((line) => {
      const [scanline, hex] = line.split(" ");
      return { ms: (+scanline * 224000) / 8021247, byte: parseInt(hex, 16) };
    });
  const doc = await openSonDocument(readFileSync(file));
  let time = 0;
  const engine = new PlaybackEngine();
  const synth = engine.getSynth();
  const old = performance.now;
  const heard = [];
  const queued = [];
  function pump(ms) {
    time = ms;
    while (queued.length && queued[0].when <= time)
      heard.push(queued.shift().bytes);
    clearTimeout(engine.schedulerTimer);
    engine.scheduleLoop();
  }
  try {
    performance.now = () => time;
    for (const key of [
      "init",
      "panic",
      "playClick",
      "resetControllers",
      "preloadForSong",
    ])
      synth[key] = () => {};
    synth.getAudioContext = () => ({ currentTime: 10 + time / 1000 });
    engine.loadSong(
      doc.songData(),
      livePlaybackSource(() => doc),
    );
    engine.setMidiOutput({
      id: "A",
      clear() {
        queued.length = 0;
      },
      send(bytes, when) {
        if (bytes[0] >> 4 === 9 && bytes[2] > 0)
          queued.push({ bytes: Array.from(bytes), when });
      },
    });
    assert.equal(doc.songFlags().displaySyncMode, 1);
    engine.setSyncMode("midiClock");
    for (let i = 0; i < input.length; i++) {
      const { ms, byte } = input[i];
      while (time + 20 < ms) pump(time + 20);
      pump(ms);
      if (byte === 0xf2) {
        const low = input[++i].byte;
        engine.onExternalMidiSpp(low + (input[++i].byte << 7));
      } else engine.onExternalMidiRealtime(byte, ms);
      await new Promise((resolve) => setImmediate(resolve));
    }
    pump(time + 600);
    assert.equal(engine.getState(), "paused");
    assert.deepEqual(heard, expected);
    return expected.length;
  } finally {
    engine.stop(true);
    doc.close();
    performance.now = old;
  }
}
async function main() {
  const [dir, action] = process.argv.slice(2);
  assert.ok(
    dir && ["record", "compare"].includes(action),
    "follow321.cjs WORK record|compare",
  );
  const work = resolve(dir);
  for (const variant of ["follow", "follow-384"]) {
    if (action === "record") record(work, variant);
    for (const name of Object.keys(probes)) {
      const count = await compare(
        join(work, variant + ".SON"),
        join(work, variant + "-" + name),
      );
      console.log(variant, name, count, "identical attacks");
    }
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
