// File-backed MIDI only. Check every N:18b72 call, even when it
// falls outside the gate. A fresh status per reply can miss a release.
const { record, generate, input, keys, serial } = require("./bulk321.cjs");
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const {
  stReplyByte,
  AtariReplyState,
} = require("../../lib/midi/bulk-transfer.ts");
const {
  parseReplies,
  transferCheck,
} = require("../../lib/midi/transfer-check.ts");
const open = [240, 125],
  sx = [...open, 1, 2, 247],
  note = [144, 48, 67];
const eox = (reply) => ({ eox: 128, reply });
const two = (reply, second, other = { eox: 128 }) => ({
  ...other,
  reply,
  secondEox: 128,
  after: 2000,
  second,
});
const specs = {
  posOpen: eox([...open, 242, ...note]),
  posOne: eox([...open, 242, 0, ...note]),
  posTwo: eox([...open, 242, 1, 2, ...note]),
  high: eox([...open, 241, 2, ...note]),
  escape: eox([...open, 246, 241, 2, 243, ...note]),
  newPos: eox([...open, 242, 240, 1, 2, ...note]),
  endPos: eox([...open, 242, 247, ...note]),
  posEmpty: eox([242, 1, 2, ...note]),
  comp: eox([...open, 242, 1, 2, 242, 4, 5, ...note]),
  posDelay: { ...eox([...open, 242, 4]), after: 420, second: [1, ...note] },
  reset: eox([...open, 255, ...note]),
  multiF0: eox([240, 240, 240, 247]),
  longStatus: { restart: 4, reply: [...Array(192).fill(246), ...sx] },
  longOpen: eox([...Array(215).fill(1), ...open, ...note]),
  longMid: eox([...open, ...Array(200).fill(1), ...note]),
  singleEOX: two([247], note),
  priorEOX: two(sx, note),
  again: two(sx, sx),
  afterInterrupted: two([...open, ...note], note),
  afterNested: two([...open, ...open], note),
  afterOpen: two(open, note, { restart: 2 }),
  closed: two(sx, note, { restart: 4 }),
  moved: two([...open, 242, 2, 3], note, { restart: 4 }),
  viaData: two(open, [1, 2, ...note], { restart: 2 }),
};
const first = new Set(Object.keys(specs));
for (const ignore of [1, 2, 3, 4, 5, 6, 7, 8]) {
  specs["discard" + ignore] = { ...eox([...open, 242, 1, 2, ...note]), ignore };
}
Object.assign(specs, {
  countThenStatus: two([...open, 242, 3], [4, ...note], { restart: 3 }),
  pointerThenEnd: two([...open, 242, 247], note),
  endThenPointer: two(sx, [242, 2, 3, ...note]),
  twoPositions: eox([...open, 242, 242, 1, 2, ...note]),
  twoThenAgain: eox([...open, 242, 1, 242, 1, 2, ...note]),
  always: eox([247, 247]),
  channelClock: eox([...open, 248, 254, 248, ...note]),
  positionClock: eox([...open, 242, 248, 4, 254, 248, 5, ...note]),
  filtered: two([...open, 242, 3], [1, 2, ...note], { restart: 3, ignore: 3 }),
  cleared: two([...open, 242, 3], [4, ...note], { restart: 3, ignore: 3 }),
  clockAfterEox: two([247], [247]),
  sample: eox([...open, 251, 252, 250, 255, 249, 253, ...note]),
});
const samples = {};
for (const scale of [1, 2])
  for (const [key, s] of Object.entries(specs))
    samples[key + "_" + scale] = { scale, ...s };
async function compare(path, s) {
  const file = await generate(s);
  assert.deepEqual(fs.readFileSync(path + ".SON"), file);
  assert.deepEqual(fs.readFileSync(path + ".bin"), input(s));
  assert.equal(fs.readFileSync(path + ".json", "utf8"), keys);
  const trace = JSON.parse(fs.readFileSync(join(path, "setup.json")));
  const data = [...s.reply, ...(s.second || [])];
  assert.deepEqual(
    serial(join(path, "input.txt")).map((v) => v.byte),
    data.filter((v) => v !== 254),
  );
  const counted = trace
    .filter((r) => r.branch === "status" || r.branch === "data")
    .map((r) => r.input);
  assert.deepEqual(counted, data.filter(stReplyByte), "counted bytes");
  const ends = trace.filter((r) => r.branch === "end");
  const state = new AtariReplyState();
  let discard = s.ignore ?? 0;
  const result = [];
  for (const b of data) {
    if (state.push(b, discard > 0)) result.push(b);
    if (discard && stReplyByte(b)) discard--;
  }
  assert.deepEqual(
    result,
    ends.map((r) => r.input),
    "N:18b72",
  );
  const d = await openSonDocument(file);
  try {
    const plan = d.atariDumpPlan(1, 0);
    const steps = d.extractBulkDump(1, 0),
      streams = d.reassembleSysexStreams(1, 0);
    const hex = (row) => Buffer.from(row).toString("hex");
    const text =
      s.secondEox === undefined
        ? hex(data)
        : hex(s.reply) + "\n" + hex(s.second);
    const check = (carry) => {
      const reply = parseReplies(text, carry, plan);
      assert(!reply.error);
      const tx = transferCheck(steps, streams, plan, reply.rows);
      assert(!tx.error, tx.error);
      return tx.original;
    };
    const run = check(true),
      isolated = check(false);
    const observed = trace.filter((e) => e.branch.endsWith("Timeout")).length;
    assert.equal(run.timeouts, observed, "timeouts");
    assert.equal(
      run.waits,
      trace.filter((e) => e.branch.endsWith("Done")).length,
    );
    const expected = wire(join(path, "midi.txt"))
      .messages.filter((m) => m.bytes[0] === 240)
      .flatMap((m) => m.bytes);
    assert.deepEqual(
      streams.flatMap((m) => m.bytes),
      expected,
    );
    assert.equal(run.bytes, expected.length);
    assert.deepEqual(Buffer.from(d.toBytes()), file);
    return {
      runs: 1,
      inputs: data.length,
      counted: counted.length,
      discarded: Math.min(counted.length, s.ignore ?? 0),
      waits: run.waits,
      ends: ends.length,
      interrupted: ends.filter((e) => e.waiting && e.input !== 247).length,
      timeouts: observed,
      isolated: isolated.timeouts,
      changed: Number(observed !== isolated.timeouts),
      output: expected.length,
    };
  } finally {
    d.close();
  }
}

if (require.main === module)
  void (async () => {
    const [dir, mode, ...list] = process.argv.slice(2);
    const ids =
      list[0] === "first" || list[0] === "more"
        ? Object.keys(samples).filter(
            (k) => first.has(k.split("_")[0]) === (list[0] === "first"),
          )
        : list.length
          ? list
          : Object.keys(samples);
    if (mode === "list") return console.log(ids.join(" "));
    assert(dir && ["record", "compare"].includes(mode));
    fs.mkdirSync(dir, { recursive: true });
    const totals = {};
    for (const key of ids) {
      assert(Object.hasOwn(samples, key));
      const s = samples[key],
        p = join(dir, key);
      if (mode === "record") {
        await record(p, s, "replies");
        console.log(key);
        continue;
      }
      try {
        const result = await compare(p, s);
        for (const [k, n] of Object.entries(result))
          totals[k] = (totals[k] || 0) + n;
      } catch (e) {
        console.error(key, e.message.slice(0, 180));
        process.exitCode = 1;
      }
    }
    if (mode === "compare") console.log(totals);
  })();
module.exports = { samples };
