// Replay the original event editor gestures. Inspect the two captured
// screens for the held tempo and cursor, then compare outgoing MIDI.
const { readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");
const { source } = require("./matrix321.cjs");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");

const cases = {
  cue: "43 @75 c @12 43",
  cont: "113 @75 c @12 113",
  held: "608,134 r @94 c @4 R",
  faster: "608,134 r @14 608,72 @80 c @4 R",
  slower: "608,134 r @14 608,190 @80 c @4 R",
  scrub: "608,134 l @14 608,155 @32 c L",
  catchBefore: "43 @40 113 @22 38 @42 c",
  catchAfter: "43 @63 113 @14 38 @32 c",
};
async function main() {
  const [folder, cmd, ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare"].includes(cmd));
  const input = await source({});
  for (const name of names.length ? names : Object.keys(cases)) {
    assert(cases[name]);
    const actions =
      "28 @55 18 @130 37 @90 80 @625 " + cases[name] + " @60 c 18 @90";
    const script = Buffer.from(plan({ actions, capture: false }));
    const bytes = editorSession(
      resolve(folder),
      name,
      input,
      script,
      cmd === "record",
    );
    assert.deepEqual(bytes, body(input));
    const midi = readFileSync(join(folder, name, "midi.txt"), "utf8")
      .trim()
      .split("\n")
      .map((s) => s.split(" "))
      .map(([time, b]) => ({ time: Number(time), b: parseInt(b, 16) }));
    const clocks = midi.filter((e) => e.b === 248).map((e) => e.time);
    const b = midi.map((e) => e.b).filter((v) => v !== 248 && v !== 254);
    if (name === "scrub") {
      assert.equal(clocks.length, 0);
      assert(b.some((v, i) => v === 144 && b[i + 1] === 67 && b[i + 2] > 0));
    } else {
      const expected =
        name === "cont" ? [250, 144, 65, 55] : [242, 8, 0, 251, 144, 62, 60];
      assert.deepEqual(b.slice(0, expected.length), expected, name);
      assert(b.includes(252));
      assert(clocks.length > 6);
    }
    const intervals = clocks
      .slice(1)
      .map((v, i) => v - clocks[i])
      .sort((a, b) => a - b);
    console.log(
      name,
      clocks.length,
      "clocks, median period in trace units",
      intervals[Math.floor(intervals.length / 2)] ?? "-",
    );
  }
}
if (require.main === module) main();
