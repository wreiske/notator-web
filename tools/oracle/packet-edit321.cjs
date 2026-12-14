// Edit the two SysEx columns from 3.21's ordinary event list. No MIDI
// device is needed. The Hatari output file receives any event preview.
const { resolve, join } = require("node:path");
const { existsSync } = require("node:fs");
const assert = require("node:assert/strict");
const layout = require("./packet-layout321.cjs");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const cases = {};
for (const n of [1, 2, 3, 4, 5, 6])
  for (const flags of [0, 1, 2, 3])
    for (const scale of [1, 2])
      for (const field of ["data1", "data2"])
        for (const direction of [1, -1]) {
          const p = layout.cases[[scale, n, 7 - n, flags].join("_")];
          cases[[scale, n, flags, field, direction].join("_")] = {
            ...p,
            field,
            direction,
          };
        }

async function source(p) {
  const bytes = await layout.source(p);
  const at = bytes.indexOf(Buffer.from([125, 240, 30, 6 * p.scale, 3, 0]));
  assert(at >= 0);
  // A click can audition the selected event. Replace both waits
  // with normal controllers so the audition never awaits a reply.
  for (const i of [at + 18, at + 36]) {
    bytes[i] = i === at + 18 ? 67 : 66;
    bytes[i + 1] = 0xb0;
  }
  return bytes;
}
function actions(p) {
  const x = p.field === "data1" ? 405 : 440;
  const click = p.direction > 0 ? "l @9 L" : "r @9 R";
  return Buffer.from(
    plan({
      actions: "28 @55 18 @132 c " + x + ",106 @40 " + click + " @90 c 18 @100",
      capture: false,
    }),
  );
}

async function actual(bytes, p) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.eventSnapshot(1, 0);
    d.applyEventEdit(1, 0, s, {
      kind: "set",
      index: 0,
      field: p.field,
      value: s.events[0][p.field] + p.direction,
    });
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, mode, ...names] = process.argv.slice(2);
  assert(folder && ["record", "compare", "export"].includes(mode));
  const root = resolve(folder);
  if (mode === "record") process.env.ORACLE_NO_ENTRY_KEY = "1";
  let fail = 0,
    count = 0;
  const fixture = {};
  for (const key of names.length ? names : Object.keys(cases)) {
    const p = cases[key];
    const b = await source(p);
    try {
      const expected = editorSession(
        root,
        key,
        b,
        actions(p),
        mode === "record" && !existsSync(join(root, key, "result.SON")),
        8,
      );
      fixture[key] = expected.toString("hex");
      if (mode === "record") {
        const v = Buffer.from(body(b));
        const offset = p.field === "data1" ? 0 : 4;
        v[offset] += p.direction * (offset === 4 ? 2 : 1);
        if (!expected.equals(v))
          console.warn("delta", key, expected[0], expected[4] >>> 1);
      } else assert.deepEqual(await actual(b, p), expected);
      if (++count % 16 === 0 && mode === "record") console.log("saved", count);
    } catch (e) {
      if (++fail < 10) console.error(key, e.message.slice(0, 150));
    }
  }
  if (!fail && mode === "export") console.log(JSON.stringify(fixture));
  else console.log({ count, fail });
  if (fail) process.exitCode = 1;
}
module.exports = { cases, source, actions, actual };
if (require.main === module) void main();
