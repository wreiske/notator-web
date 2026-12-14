// Rebuild the original file-only probes. Check the SysEx bytes against
// the 3.21 log digests, including the two deliberately incomplete runs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const {
  counts,
  hashTrack,
  wire,
  check,
} = require("../tools/oracle/packet-capture321.cjs");
const { frames, damage } = require("../tools/oracle/packet-recovery321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { readTransferCapture } = require("../lib/midi/transfer-bytes.ts");
const evidence = require("./fixtures/packet-capture321.json");

const ids = (n) => Array.from({ length: n }, (_, i) => i);
async function probes(model) {
  const layout = require("../tools/oracle/packet-layout321.cjs");
  if (model === "layout")
    return Object.entries(layout.cases).map(([id, c]) => [
      id + ".SON",
      () => layout.source(c),
    ]);
  let input,
    slots = ids(64);
  if (model === "k1" || model === "k1-bank") {
    const factory = require("../tools/oracle/k1-voices321.cjs");
    const bank = await factory.patches();
    const load =
      model === "k1"
        ? factory.input
        : require("../tools/oracle/k1-banks321.cjs").source;
    slots = ids(model === "k1" ? 96 : 6);
    input = load.bind(null, bank);
  } else if (model === "k1-am") {
    ({ input, slots } = require("../tools/oracle/k1-am321.cjs"));
  } else {
    if (model === "korg-full") slots = [64, 65, 66, 67];
    ({ input } = require(
      "../tools/oracle/" + model.replace("-full", "") + "-voices321.cjs",
    ));
  }
  return [1, 2].flatMap((scale) =>
    slots.map((n) => [
      scale + "-" + n + ".SON",
      async () => (await input(n, scale)).bytes,
    ]),
  );
}

for (const [model, ref] of Object.entries(evidence)) {
  if ((model === "k1" || model === "k1-bank") && !process.env.SON_K1_FACTORY)
    continue;
  test(
    "Fit damaged counts to 3.21 " +
      model +
      " recordings, including every split and restart",
    async () => {
      const sums = counts(),
        hash = createHash("sha256");
      const cases = await probes(model);
      for (const [file, make] of cases.sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        const bytes = await make();
        const groups = frames(bytes);
        const skipped = model === "korg-full" && /^2-6[67]/.test(file);
        if (skipped) assert.equal(wire(groups.splice(-1)).length, 8);
        const capture = wire(groups);
        hashTrack(hash, file, capture);
        assert.equal(await check(bytes, capture, sums), !skipped);
      }
      assert.deepEqual({ ...sums, sha256: hash.digest("hex") }, ref);
    },
  );
}

test("The capture must still match the exact reviewed track at download", async () => {
  const { bytes } = await require("../tools/oracle/gs-voices321.cjs").input(
    0,
    1,
  );
  const groups = frames(bytes),
    capture = wire(groups);
  const bad = groups
    .flat()
    .filter((b) => b.block)
    .slice(0, 2);
  const broken = damage(bytes, bad, 0);
  const d = await openSonDocument(broken);
  try {
    const r = d.packetRecovery(1, 0, capture, "capture");
    const save = (c) => d.packetRecoveryCopy(1, 0, r.revision, c, "capture");
    assert(Buffer.from(save(capture)).equals(bytes));
    const altered = Buffer.from(capture);
    altered[altered.length - 2] ^= 1;
    for (const c of [
      altered,
      wire(groups.slice().reverse()),
      Buffer.concat([capture, capture]),
      Buffer.alloc(0),
    ])
      assert.throws(() => save(c), /capture must contain/);
    assert.throws(() => save(Buffer.alloc(4194305)), /4 MiB/);
    assert.throws(
      () => d.packetRecoveryCopy(1, 0, r.revision, bytes),
      /changed/,
    );
    assert(d.addSysexPacket(1, 0, 1000, [125, 17, 4, 3]) >= 0);
    assert.throws(() => save(capture), /capture must contain/);
    assert.throws(
      () =>
        save(Buffer.concat([capture, Buffer.from([240, 125, 17, 4, 3, 247])])),
      /changed/,
    );
  } finally {
    d.close();
  }
});

test("Do not infer lengths across short records with special Atari framing", async () => {
  const chain = require("../tools/oracle/packet-chain321.cjs");
  for (const sizes of [
    [2, 7, 4],
    [7, 2, 4],
    [7, 4, 2],
  ]) {
    const bytes = await chain.source({
      scale: 1,
      sizes,
      kinds: "cc",
      waits: [0, 0],
    });
    const groups = frames(bytes);
    const d = await openSonDocument(
      damage(
        bytes,
        groups.flat().filter((b) => b.block),
        0,
      ),
    );
    try {
      assert.throws(
        () => d.packetRecovery(1, 0, wire(groups), "capture"),
        /incomplete SysEx framing/,
      );
    } finally {
      d.close();
    }
  }
});

test("Clock bytes are transparent but interrupted logs cannot establish recovery lengths", () => {
  const log = (text) =>
    Buffer.from(
      text
        .split(" ")
        .map((b, i) => i + " " + b + "\n")
        .join(""),
    );
  const read = (text) => readTransferCapture(log(text), true, true);
  const expected = [240, 1, 2, 247];
  assert.deepEqual([...read("90 22 48 f0 01 f8 02 f7 fa 80 22 40")], expected);
  assert.throws(() => read("f0 01 02 90 22 48 f7"), /interrupts/);
  assert.throws(() => read("f0 01 f0 02 f7"), /interrupts/);
});
