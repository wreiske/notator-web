// A fresh Arrange row on the final interrupt can take several Timer A
// carries to open. Record *when* the CPU is busy, independently of what
// the event scan writes. Never supplies a processed position to playback.
const { input, cases: placements } = require("./end321.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const fs = require("node:fs"),
  { resolve, join } = require("node:path"),
  assert = require("node:assert/strict"),
  { execFileSync } = require("node:child_process");
const kinds = ["one", "two", "skip", "late", "steady"];
const bpms = [
  120, 145, 144, 140, 250, 155, 96, 60, 90, 100, 110, 114, 118, 119, 121, 124,
  127, 130, 132, 136, 138, 141, 143, 146, 150, 160, 170, 180, 192, 200, 210,
  220, 230, 240,
];
const cases = {};
for (const [name, [tempo, scale, , , kind]] of Object.entries(placements))
  if (kind) cases[name] = { tempo, scale, kind, placement: name };
for (const tempo of bpms)
  for (const kind of kinds)
    for (const scale of [1, 2])
      cases[[kind, tempo, scale].join("_")] = { tempo, kind, scale };
for (const [name, [tempo, scale, , seconds, kind]] of Object.entries(
  placements,
)) {
  if (!kind && !["last", "beyond"].includes(name))
    cases[name] = { tempo, scale, placement: name, seconds };
}
for (const tempo of [80, 120, 144, 145, 192, 250])
  for (const scale of [1, 2])
    for (const kind of ["hold", "fresh", "change"])
      for (const chord of [false, true])
        cases[[kind, tempo, scale, +chord].join("_")] = {
          tempo,
          scale,
          kind,
          chord,
        };

async function source({ kind, tempo, scale, placement, chord }) {
  if (placement) return input(placement);
  const d = await openSonDocument(await input("120-" + scale));
  try {
    const edge = 1038848 / scale;
    d.setTempo(tempo);
    const first = d.arrangeEntries()[0];
    if (chord != null) {
      // Long keys can still be held when playback clears. Check the
      // final scan both in the current row and across a row boundary.
      const next = kind === "change";
      const pat = next ? 2 : 1;
      if (next)
        assert(d.insertArrangeEntry({ ...first, pattern: 2, tick: edge }) >= 0);
      const start = next ? 0 : kind === "fresh" ? edge : edge - 48;
      for (const slot of chord ? [1, 3, 5] : [1]) {
        d.createTrack(pat, slot);
        const keys = chord ? [35 + slot, 71, 116 - slot] : [64];
        d.setTrackNotes(
          pat,
          slot,
          keys.map((key) => ({
            start,
            end: start + 126,
            key,
            velocity: 64 + slot,
          })),
        );
        const track = d
          .songData()
          .patterns[pat].tracks.find((t) => t.trackIndex === slot);
        d.setTrackParams(pat, slot, { ...track.params, channel: slot + 1 });
      }
      return Buffer.from(d.toBytes());
    }
    if (kind !== "steady") {
      assert(d.insertArrangeEntry({ ...first, pattern: 2, tick: edge }) >= 0);
      for (let track = 0; track < (kind === "two" ? 2 : 1); track++) {
        d.createTrack(2, track);
        for (let j = 0; j < 24; j++) {
          const at = (kind === "skip" ? 2 : 1) * j + +(kind === "late");
          assert(d.insertEvent(2, track, 11, at, 5 + track, j + 64, 0) >= 0);
        }
      }
    }
    assert(
      d.insertArrangeEntry({
        ...first,
        tick: edge + 128,
        pattern: 0,
        name: "",
      }) >= 0,
    );
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
function reference(folder) {
  const read = (file) =>
    JSON.parse(fs.readFileSync(join(folder, file + ".json")));
  const { messages, clocks, transport } = wire(join(folder, "midi.txt"));
  const all = messages.map((m) => m.bytes);
  const spp = all.filter((m) => m[0] === 242).map((m) => m[1] + 128 * m[2]);
  const data = all.filter((m) => m[0] !== 242);
  const sweep = Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]);
  assert.deepEqual(data.splice(-16), sweep);
  return {
    inputs: read("interrupts"),
    reports: read("setup"),
    data,
    clocks: clocks.length,
    transport,
    spp,
  };
}
function signature({ data, clocks, transport, spp }) {
  return require("node:crypto")
    .createHash("sha256")
    .update(JSON.stringify([data, clocks, transport, spp]))
    .digest("hex");
}
function stopShape(ref) {
  const report = ref.reports.at(-1);
  if (report) assert(["limit", "stop"].includes(report.branch));
  return report
    ? [report.branch === "stop", report.live, report.processed - 1]
    : null;
}
async function replay(bytes, inputs, plain = false) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.songData(),
      scale = s.fileTickScale;
    const ending = plain ? undefined : d.interruptEnding(inputs);
    const horizon = s.transport.cycle ? 3456 : s.atariStop.lastTick + 256;
    const b = await playback(d, s, 0, horizon, [], (engine) =>
      engine.setEndingMode("atari", ending),
    );
    assert.equal(b.late, 0);
    assert.equal(b.closed, true);
    assert.deepEqual(
      b.immediate.filter((m) => m[1] === 123).slice(-16),
      Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
    );
    const { transport, spp } = b;
    const data = b.messages.map((m) => m.bytes);
    const stop = ending
      ? [ending.displayStop, scale * ending.liveTick, scale * ending.lastTick]
      : null;
    return { stop, data, clocks: b.clocks.length, transport, spp };
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, mode, i = "0", n = "1", ...choose] = process.argv.slice(2);
  assert(folder && ["record", "compare", "progress", "export"].includes(mode));
  const root = resolve(folder);
  if (mode === "record") fs.mkdirSync(root, { recursive: true });
  const fixtures = {};
  let data = 0,
    clocks = 0,
    scans = 0,
    polled = 0,
    exact = 0,
    fixed = 0;
  let j = 0,
    done = 0;
  for (const name of choose.length ? choose : Object.keys(cases)) {
    if (j++ % +n !== +i) continue;
    const p = cases[name],
      f = join(root, name),
      file = f + ".SON";
    try {
      const have =
        fs.existsSync(join(f, "interrupts.json")) &&
        fs.existsSync(join(f, "midi.txt"));
      if (!have && mode === "progress") continue;
      const bytes = await source(p);
      if (!have && mode === "record") {
        if (fs.existsSync(file)) assert.deepEqual(fs.readFileSync(file), bytes);
        else fs.writeFileSync(file, bytes, { flag: "wx" });
        const scratch = fs.mkdtempSync(join(root, "capture-"));
        const seconds = p.seconds ?? 5;
        const env = { ...process.env, ORACLE_LIMIT: "inputs" };
        delete env.ORACLE_TRACE_FROM_VBL;
        if (seconds > 600) {
          // Allow a wide margin before either STOP check. Count every
          // carry, including the one between N:175c6 and N:175ce.
          env.ORACLE_TRACE_FROM_VBL = String(2600 + seconds * 68);
        }
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            file,
            "--work",
            join(scratch, name),
            "--seconds",
            String(seconds),
          ],
          { env, stdio: "pipe" },
        );
        fs.renameSync(join(scratch, name), f);
        fs.rmdirSync(scratch);
      }
      assert.deepEqual(fs.readFileSync(file), bytes);
      const ref = reference(f);
      if (mode === "record")
        console.log(
          name,
          ref.reports[0]?.branch,
          ref.data.length,
          ref.clocks,
          ref.inputs.busy.length,
          ref.inputs.polls.length,
        );
      if (mode !== "record") {
        const want = stopShape(ref);
        if (want && fs.existsSync(join(f, "ending.json"))) {
          const {
            endingSchedule,
          } = require("../../lib/playback/recorded-ending.ts");
          const recording = fs.readFileSync(join(f, "ending.json"), "utf8");
          assert.deepEqual(await endingSchedule(recording, bytes), ref.inputs);
        }
        const a = await replay(bytes, ref.inputs);
        const b = await replay(bytes, ref.inputs, true);
        if (want) {
          scans++;
          if (want[0]) polled++;
          if (JSON.stringify(a.stop) !== JSON.stringify(want)) {
            console.error(name, "stop", want, a.stop);
            process.exitCode = 1;
          }
        }
        if (signature(a) === signature(ref)) exact++;
        else {
          console.error(
            name,
            "output",
            ref.data.length,
            a.data.length,
            ref.clocks,
            a.clocks,
          );
          process.exitCode = 1;
        }
        if (signature(b) === signature(ref)) fixed++;
        data += ref.data.length;
        clocks += ref.clocks;
        fixtures[name] = [ref.inputs, want, signature(ref)];
      }
      done++;
    } catch (e) {
      console.error(name, "error", e.message.slice(0, 162));
      process.exitCode = 1;
    }
  }
  if (mode === "export" && !process.exitCode)
    console.log(JSON.stringify(fixtures, null, 0));
  else console.log({ done, scans, polled, exact, fixed, data, clocks });
}
if (require.main === module) void main();
module.exports = { source, cases, reference, replay, signature };
