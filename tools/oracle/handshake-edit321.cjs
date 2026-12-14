// Exercise the value and command columns of the original E list. The
// four commands share an eight-bit field, even when sending reads seven.
const { resolve, join } = require("node:path");
const { existsSync } = require("node:fs");
const assert = require("node:assert/strict");
const { editorSession, body } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const layout = require("./packet-layout321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const cases = {},
  wire = {};
for (const scale of [1, 2]) {
  for (const cmd of [120, 125, 126, 127]) {
    for (const raw of [0, 1, 126, 127, 128, 129, 254, 255]) {
      const p = { scale, cmd, raw };
      const key = [scale, cmd, raw].join("_");
      if (cmd >= 126) wire[key] = p;
      for (const step of [1, -1]) {
        cases[key + "_v" + step] = { ...p, field: "data2", step };
        if (
          cmd + step >= 125 &&
          cmd + step <= 127 &&
          [0, 127, 128, 255].includes(raw)
        ) {
          cases[key + "_c" + step] = { ...p, field: "data1", step };
        }
      }
    }
  }
}
// Selecting P_USER 125 previews the wait. Repeat the same input with
// the button down long enough for the Atari to leave N:14492.
for (const [name, p] of Object.entries(cases)) {
  if (p.cmd === 125 && p.raw >= 128)
    cases[name + "_long"] = { ...p, long: true };
  if (p.field === "data1" && p.step < 0)
    cases[name + "_held"] = { ...p, held: true };
}
async function source({ scale, cmd, raw }) {
  const b = await layout.source(layout.cases[scale + "_3_5_1"]);
  const at = b.indexOf(Buffer.from([125, 240, 30, 6 * scale, 3, 0]));
  assert(at >= 0);
  const i = at + 18;
  assert.equal(b[i + 1], 0x70);
  b[i] = cmd;
  b[i + 4] = (raw & 127) * 2 + 1;
  b[i + 5] = raw >= 128 ? 8 : 0;
  return b;
}
function actions({ field, step, long, held }) {
  const x = field === "data2" ? 440 : 400;
  const click = long
    ? step > 0
      ? "l @86 L"
      : "r @86 R"
    : step > 0
      ? "l @9 L"
      : field === "data2" || held
        ? "r @19 R"
        : "r @9 R";
  return Buffer.from(
    plan({
      actions: "28 @55 18 @132 c " + x + ",122 @40 " + click + " @90 c 18 @100",
      capture: false,
    }),
  );
}
function requested(p) {
  const from = p.field === "data1" ? p.cmd : p.raw;
  return Math.max(0, Math.min(255, from + p.step));
}
async function actual(bytes, p) {
  const d = await openSonDocument(bytes);
  try {
    const s = d.eventSnapshot(1, 0);
    d.applyEventEdit(1, 0, s, {
      kind: "set",
      index: 1,
      field: p.field,
      value: requested(p),
    });
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
function stored(b, field) {
  return field === "data1" ? b[18] : (b[22] >>> 1) | ((b[23] & 8) << 4);
}

// Do not turn a missed Atari press into a successful field comparison.
// Its whole input must be preserved and we need a second, longer trial.
function repeatKey(key) {
  return [key + "_held", key + "_long"].find((k) => cases[k]);
}
async function main() {
  const [folder, mode, ...names] = process.argv.slice(2);
  if (mode === "wire") {
    process.argv.splice(3, 1);
    return require("./packet-chain321.cjs").main(wire, source);
  }
  assert(folder && ["record", "compare", "export"].includes(mode));
  const root = resolve(folder);
  if (mode === "record") process.env.ORACLE_NO_ENTRY_KEY = "1";
  const fixture = {};
  let count = 0,
    changed = 0,
    commands = 0,
    delayed = 0,
    fail = 0;
  for (const key of names.length ? names : Object.keys(cases)) {
    const p = cases[key],
      b = await source(p);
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
      const from = stored(body(b), p.field),
        to = stored(expected, p.field);
      if (to !== requested(p)) {
        assert(repeatKey(key));
        assert.deepEqual(expected, body(b));
        delayed++;
      } else if (mode !== "record") assert.deepEqual(await actual(b, p), expected);
      if (to !== from) {
        changed++;
        if (p.field === "data1") commands++;
      }
      if (++count % 16 === 0 && mode === "record") console.log("saved", count);
    } catch (e) {
      if (++fail < 10) console.error(key, e.message.slice(0, 157));
    }
  }
  if (!fail && mode === "export") console.log(JSON.stringify(fixture));
  else console.log({ count, changed, commands, delayed, fail });
  if (fail) process.exitCode = 1;
}
module.exports = { cases, wire, source, actions, actual, stored, requested, repeatKey };
if (require.main === module) void main();
