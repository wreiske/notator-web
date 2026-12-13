// Main screen timing shortcuts and modifier-clicks on the track panel.
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { readFileSync } = require("node:fs");
const { source: base, editorSession } = require("./mark321.cjs");
const { digest } = require("./single321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { plan } = require("./gesture321.cjs");
const cases = {};
for (const hi of [false, true]) {
  const tag = hi ? "high" : "low";
  for (const prior of [
    "none",
    "grid",
    "preset",
    "user",
    "all",
    "adaptive",
    "flags",
  ]) {
    for (const [name, key] of Object.entries({
      fix: "f",
      quant: "q",
      groove: "g",
      again: "gg",
      fixOff: "gf",
      fixGrid: "gfgq",
    })) {
      if (prior === "flags" && key !== "f") continue;
      cases[tag + prior + name] = { hi, prior, key };
    }
  }
  for (const amount of [0, 1, 2, 4, 7, 8, 12, 14, 15])
    for (const n of [1, 2, 4]) {
      cases[tag + "dynamic" + amount + "x" + n] = {
        hi,
        prior: "user",
        amount,
        key: "v".repeat(n),
      };
    }
  for (const scope of ["track", "pattern", "channel", "song"]) {
    for (const [name, click] of Object.entries({
      preset: -1,
      user: 1,
      grid: 9,
      adaptive: 11,
    })) {
      for (const variant of scope === "track"
        ? ["regular", "recall", "off"]
        : ["regular", "shared", "ghost", "same", "upper"]) {
        cases[tag + name + scope + variant] = { hi, scope, click, variant };
      }
    }
  }
}

function offset(b, slot) {
  return b.readUInt32BE(1024 + slot * 4);
}
async function source(p) {
  const d = await openSonDocument(await base(p));
  try {
    const voices = [
      [1, 0, 0, 0],
      [1, 1, 0, 0],
      [1, 2, 4, 0],
      [1, 3, 0, 2],
      [1, 5, 0, 0],
      [2, 0, 0, 0],
      [2, 4, 4, 0],
      [3, 5, 0, 0],
      [99, 0, 3, 3],
    ];
    const starts = [0, 42, 58, 92, 131, 175, 330, 425, 484, 556, 579, 701, 757];
    const original = d.songData().tracks[0].params;
    for (const [pattern, track, ch, port] of voices) {
      const ghost = p.variant === "ghost" && pattern === 1 && track === 1;
      if (track || pattern !== 1) d.createTrack(pattern, track);
      if (!ghost)
        d.setTrackNotes(
          pattern,
          track,
          starts.map((x, i) => ({
            key: 48 + i,
            start: x + (pattern === 99 ? 5 : 0),
            end: x + 31 + (pattern === 99 ? 5 : 0),
            velocity: pattern === 99 ? 50 + 5 * i : 99 - 3 * i,
          })),
        );
      d.setTrackParams(pattern, track, {
        ...original,
        name: "P" + pattern + "T" + track,
        channel: ch === 0 && p.variant === "shared" ? 1 : ch,
        port,
        muted: track === 5,
        ghostOf: ghost ? 34 : 0,
      });
    }
    d.setUserGroove(0, {
      pattern: 99,
      track: 0,
      range: 48,
      dynamic: p.amount ?? 8,
      strength: 88,
    });
    d.insertEvent(1, 0, 11, 91, 23, 34, 0);
    d.addSymbol(1, 0, 60, 314, 0, 0, "Word", 0, 0);
    if (p.prior === "grid" || p.prior === "all")
      d.quantizeTrack(1, 0, 4, p.prior === "all" ? 5 : 1);
    if (p.prior === "preset") d.grooveTrack(1, 0, -6);
    if (p.prior === "adaptive") d.quantizeTrack(1, 0, 11, 1);
    if (p.prior === "user") d.grooveTrack(1, 0, 1);
    const b = Buffer.from(d.toBytes());
    if (p.variant === "upper") b[0x32b] |= 1;
    if (p.variant === "same") {
      const h = offset(b, 33);
      if (p.click < 2) b.writeInt8(p.click, h + 8);
      else b[h + 4] = p.click;
    }
    if (p.prior === "flags") {
      // Include old displacement on events no ordinary note quantizer would move.
      let j = offset(b, 32) + 44;
      for (const status of [4, 7, 8, 9, 10, 11, 12, 13, 14]) {
        b[j] = status === 4 ? 0 : status === 7 ? 60 : 62;
        b[j + 1] = (b[j + 1] & 15) + (status << 4);
        b[j + 4] &= 254;
        b[j + 5] = 64;
        j += 6;
      }
    }
    return b;
  } finally {
    d.close();
  }
}
const keys = { q: 16, g: 34, v: 47, f: 33 };
function actions(p) {
  const script = ["28 @85"];
  if (p.key) for (const k of p.key) script.push(keys[k] + " @95");
  else {
    const groove = p.click < 2;
    const inc = p.click === 1 || p.click === 11;
    const shift = p.scope === "pattern" || p.scope === "song",
      alt = p.scope === "channel" || p.scope === "song";
    script.push(groove ? "494,140" : "490,124", "l L @70");
    if (shift) script.push("d42");
    if (alt) script.push("d56");
    script.push(inc ? "l L" : "r R", "@63");
    if (alt) script.push("u56");
    if (shift) script.push("u42");
    if (p.variant === "off") script.push(inc ? "r R" : "l L", "@84");
    if (p.variant === "recall" || p.variant === "off")
      script.push("80 @60", groove ? "34" : "16", "@100");
  }
  script.push("@75 c");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
function result(bytes) {
  const contents = [];
  // The shared empty header is independent from the sixteen physical
  // tracks and becomes the template for later recordings.
  for (const s of [
    0,
    1,
    2,
    ...Array.from({ length: 1600 }, (_, i) => i + 16),
  ]) {
    const start = offset(bytes, s);
    if (s >= 16 && start === offset(bytes, 0)) continue;
    if (s === 1) {
      // Scratch memory carries unrelated heap values in the name field.
      contents.push(Buffer.from([bytes[start + 4], bytes[start + 8]]));
      continue;
    }
    assert.ok(start > 0);
    let j = start + 44;
    while (
      j + 6 <= bytes.length &&
      ![0x7fffffff, 0xfffff].includes(bytes.readUInt32BE(j))
    )
      j += 6;
    assert.ok(j + 6 <= bytes.length);
    const slot = Buffer.alloc(2);
    slot.writeUInt16BE(s);
    contents.push(
      slot,
      bytes.subarray(start, start + 30),
      bytes.subarray(start + 44, j),
    );
  }
  return Buffer.concat(contents);
}
async function reference(root, name, capture = false) {
  const p = cases[name];
  editorSession(root, name, await source(p), actions(p), capture);
  return result(readFileSync(resolve(root, name, "result.SON")));
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const {
      recalledTiming,
      rememberTiming,
      initialTiming,
    } = require("../../lib/notator/timing.ts");
    const memory = initialTiming();
    const op = (track, cmd, scope = "track") => {
      const edit = (rev) =>
        cmd.kind === "fix" || cmd.kind === "dynamic"
          ? d.timingEdit(1, track, cmd, rev)
          : d.patternTiming(1, track, scope, cmd, rev);
      const preview = edit();
      edit(preview.revision);
      rememberTiming(memory, cmd);
    };
    const recall = (track, k) =>
      op(
        track,
        recalledTiming(
          d,
          memory,
          k,
          1,
          d.songData().tracks.find((t) => t.trackIndex === track).params,
        ),
      );
    if (p.key) for (const k of p.key) recall(0, k);
    else {
      const groove = p.click < 2;
      const apply = (index) =>
        op(
          0,
          groove
            ? {
                kind: "groove",
                index,
                template: index > 0 ? d.userGrooves()[index - 1] : undefined,
              }
            : index > 10
              ? {
                  kind: "adaptive",
                  index,
                  set: d.adaptiveGrooveSets()[index - 11],
                }
              : { kind: "quantize", index, mode: 1, range: 48, strength: 100 },
          p.scope,
        );
      apply(p.click);
      if (p.variant === "off") apply(groove ? 0 : 10);
      if (p.variant === "off" || p.variant === "recall")
        recall(1, groove ? "g" : "q");
    }
    return result(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...args] = process.argv.slice(2);
  assert(folder && ["record", "compare", "export"].includes(cmd));
  const hashes = {};
  let count = 0,
    errors = 0;
  for (const n of args.length ? args : Object.keys(cases)) {
    try {
      const ref = await reference(resolve(folder), n, cmd === "record");
      if (cmd === "export") hashes[n] = digest(ref);
      if (cmd === "compare") {
        const got = await actual(cases[n]);
        if (!got.equals(ref)) {
          const at = ref.findIndex((v, i) => v !== got[i]);
          throw Error(
            "byte " +
              at +
              " got " +
              got.subarray(at, at + 14).toString("hex") +
              " expected " +
              ref.subarray(at, at + 14).toString("hex"),
          );
        }
      }
      count++;
    } catch (e) {
      console.error(n, e.message.slice(0, 180));
      errors++;
    }
  }
  if (cmd === "export" && !errors) console.log(JSON.stringify(hashes, null, 2));
  else console.error(count, "track timing gestures,", errors, "failed");
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, actions, source, actual, reference, result };
