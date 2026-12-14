// Audit the editor's DT1 result against the individual messages 3.21 sent.
// Run after u20-voices321 or gs-voices321. Only reads local files.
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { packetChecksum } = require("../../lib/midi/packet-checksum.ts");

async function main(root) {
  const totals = { songs: 0, messages: 0, packets: 0, split: 0, changed: 0 };
  for (const file of readdirSync(root).filter((f) =>
    /^\d+-\d+\.SON$/.test(f),
  )) {
    const bytes = readFileSync(join(root, file));
    const ref = wire(join(root, file.slice(0, -4), "midi.txt"))
      .messages.map((m) => m.bytes)
      .filter((b) => b[0] === 240);
    const d = await openSonDocument(bytes);
    try {
      const steps = d.extractBulkDump(1, 0),
        plan = d.atariDumpPlan(1, 0);
      let i = -1,
        data = [];
      for (const [k, { action: a, eventIndex }] of plan.entries()) {
        if (a.kind !== "payload") continue;
        if (a.start) {
          i++;
          data = [240];
        } else totals.split++;
        const { message: m } = steps[k];
        const text = (p) => p.map((b) => b.toString(16)).join(" ");
        const calc = (p) =>
          packetChecksum("dt1", d, 1, 0, eventIndex, m.tick, text(p));
        const check = await calc(m.data);
        assert.equal(check.kind, "match", file + " " + check.text);
        data.push(...m.data);
        if (a.end) {
          data.push(247);
          assert.deepEqual(data, ref[i]);
          const edited = m.data.slice();
          edited[edited.length - 1] ^= 1;
          const error = await calc(edited);
          assert.equal(error.kind, "mismatch");
          assert.equal(error.replacement, ref[i].at(-2));
          totals.changed++;
        }
        totals.packets++;
      }
      assert(i >= 0);
      assert.equal(i + 1, ref.length);
      totals.songs++;
      totals.messages += ref.length;
      assert.deepEqual(Buffer.from(d.toBytes()), bytes);
    } finally {
      d.close();
    }
  }
  assert(totals.songs);
  console.log(totals);
}
void main(process.argv[2]);
