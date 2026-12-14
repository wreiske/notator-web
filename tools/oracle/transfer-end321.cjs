// Two-byte packets and legal variations of the six-byte track terminator.
// Play synthetic, locally generated songs into Hatari's file-only MIDI port.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { source } = require("./transfer321.cjs");
const { keys } = require("./bulk321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { transferCheck } = require("../../lib/midi/transfer-check.ts");
const {
  transferBytes,
  readTransferCapture,
} = require("../../lib/midi/transfer-bytes.ts");
const cases = {};
for (const scale of [1, 2])
  for (const shape of ["cd", "rd"]) {
    for (const [n, [a, b, type]] of [
      [0, 0, 15],
      [1, 64, 15],
      [83, 16, 15],
      [125, 75, 15],
      [127, 127, 15],
      [17, 55, 0],
      [67, 39, 7],
      [0, 0, 8],
      [127, 0, 9],
    ].entries())
      cases[[shape, scale, n].join("_")] = { scale, shape, a, b, type };
  }
async function generate({ shape, scale, a, b, type }) {
  const bytes = await source(shape, scale);
  const first = bytes.indexOf(
    Buffer.from([0x7d, 0xf0, 0x1e, 6 * scale, 0x51, 0]),
  );
  assert(first >= 0);
  const end = first + 18;
  assert.equal(bytes.subarray(end, end + 6).toString("hex"), "7fffffff0000");
  // Marker bits stay fixed. No extensions are appended.
  bytes[end] = a;
  bytes[end + 1] = (type << 4) | 15;
  bytes[end + 4] = 2 * b;
  return bytes;
}
const rx = Buffer.concat([
  Buffer.alloc(1600, 254),
  Buffer.from([144, 48, 67]),
  Buffer.alloc(450, 254),
]);
async function main() {
  const [d, mode, ...names] = process.argv.slice(2);
  assert(d && ["record", "compare", "export"].includes(mode));
  const root = resolve(d);
  if (mode === "record") fs.mkdirSync(root, { recursive: true });
  const out = {};
  let count = 0,
    failed = 0,
    n = 0;
  for (const name of names.length ? names : Object.keys(cases)) {
    const p = cases[name],
      folder = join(root, name),
      file = folder + ".SON";
    try {
      const song = await generate(p);
      if (mode === "record" && !fs.existsSync(join(folder, "midi.txt"))) {
        const base = join(fs.mkdtempSync(join(root, "job-")), name);
        for (const [ext, d] of [
          [".SON", song],
          [".bin", rx],
          [".json", keys],
        ])
          fs.writeFileSync(base + ext, d, { flag: "wx" });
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
          { env: { ...process.env, ORACLE_BULK: "1" } },
        );
        for (const ext of [".SON", ".bin", ".json"])
          fs.renameSync(base + ext, folder + ext);
        fs.renameSync(base, folder);
        fs.rmdirSync(join(base, ".."));
      }
      assert.deepEqual(fs.readFileSync(file), song);
      const sent = readTransferCapture(
        fs.readFileSync(join(folder, "midi.txt")),
        true,
      );
      const doc = await openSonDocument(song);
      try {
        const steps = doc.extractBulkDump(1, 0),
          streams = doc.reassembleSysexStreams(1, 0),
          plan = doc.atariDumpPlan(1, 0);
        const result = transferCheck(steps, streams, plan, "all");
        const trace = transferBytes(steps, streams, plan, result);
        assert.deepEqual(trace.original, sent);
        assert.deepEqual(
          trace.browser,
          p.shape === "rd"
            ? Uint8Array.of(240, 125, 40, 6, 7, 8, 247)
            : undefined,
        );
        assert.deepEqual(Buffer.from(doc.toBytes()), song);
        out[name] = Buffer.from(sent).toString("hex");
        n += sent.length;
      } finally {
        doc.close();
      }
      count++;
    } catch (e) {
      console.error(name, e.message.slice(0, 100));
      failed++;
    }
  }
  if (mode === "export" && !failed) console.log(JSON.stringify(out, null, 2));
  else console.log({ count, failed, bytes: n });
  if (failed) process.exitCode = 1;
}
module.exports = { generate, cases };
if (require.main === module) void main();
