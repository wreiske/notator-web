// At 384 PPQN the largest two M1 songs cross the Atari's lag threshold.
// Check the complete, ordinary player separately from a synth-only replay
// with the original jump. Never send the truncated setup to a device.
const { read, compare } = require("./later321.cjs");
const { input } = require("./korg-voices321.cjs");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
async function overload(n, live, root) {
  assert([66, 67].includes(n));
  const { bytes } = await input(n, 2);
  const folder = root && join(root, "2-" + n);
  const ref = folder && read(folder);
  if (ref) {
    assert.deepEqual(readFileSync(folder + ".SON"), bytes);
    live = ref.align.live;
  }
  const result = await compare(
    bytes,
    {
      scale: 2,
      clock: true,
      transfers: [{ tick: n === 66 ? 0 : 4 }, { skipped: true }],
    },
    live,
    ref,
  );
  assert.equal(result.alternate, 0);
  assert(result.timerError <= 1);
  return { live, ...result };
}
module.exports = { overload };
if (require.main === module)
  void (async () => {
    const root = process.argv[2];
    assert(root, "Pass a directory recorded with ORACLE_SETUP=timer");
    for (const n of [66, 67]) console.log(n, await overload(n, null, root));
  })();
