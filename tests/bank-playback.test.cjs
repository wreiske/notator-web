// File-only playback. Recreate the synthetic songs, including their bank
// messages, and compare the per-resolution stream with the Atari digest.
const test = require("node:test");
const assert = require("node:assert/strict");
const { replayBank } = require("../tools/oracle/bank-playback321.cjs");
const banks = require("./fixtures/bank-playback321.json");
for (const [model, hash] of Object.entries(banks)) {
  test(
    model +
      " local profiles preserve the original 3.21 setup and performance at both resolutions",
    async () => {
      const { input } = require("../tools/oracle/" + model + "-voices321.cjs");
      const slots = Array.from({ length: 64 }, (_, i) => i);
      for (const scale of [1, 2])
        assert.equal(
          await replayBank(input, scale, slots),
          hash,
          String(scale),
        );
    },
  );
}

test("K1 AM and mutes preserve all 288 original setup and pedal streams", async () => {
  const { input, slots } = require("../tools/oracle/k1-am321.cjs");
  for (const scale of [1, 2])
    assert.equal(
      await replayBank(input, scale, slots),
      "e9fbde4d140f9ff8e9b450a0e2fe4c0113098d5e11e87e964ab8bff6353a2643",
    );
});

test("M1 full and separate banks preserve three MULTI channels and both overload endings", async () => {
  const { input } = require("../tools/oracle/korg-voices321.cjs");
  const { overload } = require("../tools/oracle/korg-overload321.cjs");
  for (const scale of [1, 2]) {
    assert.equal(
      await replayBank(input, scale, [64, 65]),
      "5fe3732a6647fa08956b59280d02efe8937b80cf663c5b44b05bf2d22e559ab5",
    );
    // Normal playback keeps the complete setup at both resolutions.
    assert.equal(
      await replayBank(input, scale, [66, 67]),
      "6d0bcb3a839a006db3f55ddda53f741b4525b2830f5a2a7bed3074c162b45def",
    );
  }
  // The 384 PPQN Atari captures instead dropped the mode change.
  for (const [n, live, hash, synth] of [
    [
      66,
      1681,
      "b0412a524d564096e7dba4a5e253b5635f1dcafe59c589bd62be7406d2f97c6a",
      12,
    ],
    [
      67,
      1592,
      "bc04ae083ad366bfbf40faf64a399abe643b1b0668378902d7b26e6ac34f4272",
      15,
    ],
  ]) {
    const result = await overload(n, live);
    assert.equal(result.actual, hash);
    assert.equal(result.synth, synth);
  }
});
