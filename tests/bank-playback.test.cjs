// File-only playback. Recreate the synthetic songs, including their bank
// messages, and compare the per-resolution stream with the Atari digest.
const test = require("node:test");
const assert = require("node:assert/strict");
const { replayBank } = require("../tools/oracle/bank-playback321.cjs");
const banks = require("./fixtures/bank-playback321.json");
for (const [model, hash] of Object.entries(banks)) {
  test(model + " local profiles preserve the original 3.21 setup and performance at both resolutions", async () => {
    const { input } = require("../tools/oracle/" + model + "-voices321.cjs");
    const slots = Array.from({ length: 64 }, (_, i) => i);
    for (const scale of [1, 2])
      assert.equal(await replayBank(input, scale, slots), hash, String(scale));
  });
}
