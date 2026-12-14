// Three packets. Test a short payload at every position and all four
// pairs of continue/restart waits. File-backed Hatari MIDI only.
const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { keys } = require("./bulk321.cjs");
const { compare, gateTrace, receive } = require("./transfer321.cjs");
const { song } = require("./launch321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { readTransferCapture } = require("../../lib/midi/transfer-bytes.ts");

const cases = {};
for (const scale of [1, 2])
  for (const kinds of ["cc", "cr", "rc", "rr"])
    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 3; b++)
        for (let c = 0; c < 3; c++) {
          const n = 9 * a + 3 * b + c;
          const sizes = [a, b, c].map((v, j) =>
            v === 0 ? 2 : v === 1 ? 3 + ((n + j) % 6) : 9 + ((n + j) % 6),
          );
          const waits = [a === c ? 0 : 3, b === c ? 0 : 2];
          cases[[scale, kinds, n].join("_")] = { scale, kinds, sizes, waits };
        }
async function source({ scale, sizes, kinds, waits }) {
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    d.setInputHandling({
      ...d.inputHandling(),
      sysexThru: false,
      thruModeByte: 0,
    });
    d.setSongFlags({ ...d.songFlags(), midiClockTxOff: true });
    d.createTrack(1, 0);
    for (const [i, size] of sizes.entries()) {
      const tick = [6, 176, 300][i];
      const data = Array.from({ length: size }, (_, j) =>
        j ? 35 * i + j : 125,
      );
      assert(d.addSysexPacket(1, 0, tick, data) >= 0);
      if (i < 2)
        assert(
          d.addSysexHandshake(1, 0, tick + 17, {
            kind: kinds[i] === "c" ? "waitBytesContinue" : "waitBytesRestart",
            count: waits[i],
          }) >= 0,
        );
    }
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}

async function main(family = cases, make = source) {
  const [path, mode, ...selection] = process.argv.slice(2);
  assert(path && ["record", "compare", "export", "progress"].includes(mode));
  const root = resolve(path);
  if (mode === "record") fs.mkdirSync(root, { recursive: true });
  let failed = 0;
  const out = {},
    counts = {
      runs: 0,
      bytes: 0,
      gates: 0,
      short: 0,
      orphan: 0,
      timeouts: 0,
      duplex: 0,
      replies: 0,
      splits: 0,
    };
  for (const name of selection.length ? selection : Object.keys(family)) {
    const folder = join(root, name);
    const captured = fs.existsSync(join(folder, "setup.json"));
    if (mode === "progress" && !captured) continue;
    const bytes = await make(family[name]);
    try {
      if (!captured && mode === "record") {
        const dir = fs.mkdtempSync(join(root, "tmp-"));
        const base = join(dir, name);
        for (const [ext, data] of [
          [".SON", bytes],
          [".bin", receive],
          [".json", keys],
        ])
          fs.writeFileSync(base + ext, data, { flag: "wx" });
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            base + ".SON",
            "--work",
            base,
            "--input",
            base + ".bin",
            "--editor",
            base + ".json",
            "--seconds",
            "5",
          ],
          { env: { ...process.env, ORACLE_BULK: "1" }, stdio: "pipe" },
        );
        for (const ext of [".SON", ".bin", ".json", ""])
          fs.renameSync(base + ext, folder + ext);
        fs.rmdirSync(dir);
      }
      assert.deepEqual(fs.readFileSync(folder + ".bin"), receive);
      assert.equal(fs.readFileSync(folder + ".json", "utf8"), keys);
      await compare(folder, bytes, counts);
      const wire = readTransferCapture(
        fs.readFileSync(join(folder, "midi.txt")),
        true,
      );
      const log = JSON.parse(fs.readFileSync(join(folder, "setup.json")));
      out[name] = [Buffer.from(wire).toString("hex"), gateTrace(log)];
      if (mode === "record" && !(counts.runs % 12))
        console.log(counts.runs, name);
    } catch (e) {
      if (++failed < 12) console.error(name, e.message.slice(0, 155));
    }
  }
  if (mode === "export" && !failed) console.log(JSON.stringify(out));
  else console.log({ ...counts, failed });
  if (failed) process.exitCode = 1;
}
module.exports = { cases, source, main };
if (require.main === module) void main();
