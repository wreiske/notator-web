// A tick is identified by the key and velocity of its saved attack. The
// Atari writes the output position and the five-bit memory we can invert.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { song } = require("./launch321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { block } = require("./buffer321.cjs");
const wrap = 1 << 20,
  origin = 7680,
  slot = 36;

function times(edge) {
  const ticks = (start, count) =>
    Array.from({ length: count }, (_, i) => start + i);
  // Last usable timestamp is FFFFE. "in" also includes a final zero-length
  // note there. Its release collides with the end marker in Notator.
  return [
    ...ticks(0, 384),
    ...ticks(origin - 192, 384),
    ...ticks(wrap - 384, edge ? 383 : 382),
  ];
}
async function make(scale, starts) {
  const d = await openSonDocument(await song(120, scale, 0));
  try {
    d.setTrackNotes(
      1,
      4,
      starts.map((x, i) => ({
        start: i * 2,
        end: i * 2 + 1,
        key: i % 128,
        velocity: 1 + (i >> 7),
      })),
    );
    const data = Buffer.from(d.toBytes());
    const t = block(data, slot);
    assert.equal(t.length, 44 + 12 * starts.length);
    for (const [i, x] of starts.entries()) {
      const pos = 44 + i * 12;
      assert.equal(t[pos], i % 128);
      assert.equal(t[pos + 4] >> 1, 1 + (i >> 7));
      t.writeUIntBE(0x900000 + x, pos + 1, 3);
      t.writeUIntBE(0x900000 + Math.min(x + 1, wrap - 2), pos + 7, 3);
    }
    return data;
  } finally {
    d.close();
  }
}
function attacks(t, starts) {
  const result = [];
  for (let i = 44; i < t.length; i += 6) {
    const key = t[i],
      velocity = t[i + 4] >> 1;
    if (t[i + 1] >> 4 !== 9 || !velocity) continue;
    const index = key + 128 * (velocity - 1);
    const tick = t.readUIntBE(i + 1, 3) & (wrap - 1);
    const memory = (t.readUInt16BE(i + 4) >> 4) & 31;
    result.push({ key, velocity, input: starts[index], tick, memory });
  }
  assert.equal(result.length, starts.length);
  return result;
}

async function verify(data, index, mode, original, edge) {
  const cmd = { kind: "quantize", index, mode, range: 8, strength: 100 };
  const d = await openSonDocument(data);
  const saved = original && block(original, slot);
  try {
    const view = d.timingEdit(1, 4, cmd);
    assert.equal(view.lastTick, true);
    d.timingEdit(1, 4, cmd, view.revision);
    const copy = Buffer.from(d.toBytes());
    const result = block(copy, slot);
    if (!saved) return copy;
    assert.equal(result.length, saved.length);
    if (!edge) {
      assert(result.equals(saved));
    } else {
      // Only one bit may differ. Never write the last release as an
      // end marker. Retaining that event also keeps the offsets of
      // every other release attached to the right key.
      assert.equal(saved.subarray(-6).toString("hex"), "7e9fffff0100");
      const safe = Buffer.from(saved);
      safe[safe.length - 3] = 0xfe;
      assert(result.equals(safe), "protected release " + index + "/" + mode);
    }
    return copy;
  } finally {
    d.close();
  }
}
async function checkInputs(original, mode, starts, counts) {
  const notes = attacks(block(original, slot), starts);
  const d = await openSonDocument(original);
  try {
    const view = d.timingEdit(1, 4, {
      kind: "quantize",
      index: 10,
      mode,
      range: 8,
      strength: 100,
    });
    const ticks = view.memory.attackTicks;
    assert.equal(ticks.length, notes.length);
    // Every original attack is tagged. For output positions surrounded by
    // at least half of the widest grid on either side we observed *all*
    // inputs. At either end combine the tagged positions across the wrap.
    const lookup = new Map();
    for (const { input, tick, memory } of notes) {
      const id = (tick << 5) | memory;
      if (!lookup.has(id)) lookup.set(id, []);
      lookup.get(id).push(input - origin);
    }
    // The save is in output order, with same-tick chords sorted by key.
    for (const inputs of lookup.values()) inputs.sort((a, b) => a - b);
    const after = new Map(
      view.after.map(([t, k, , v]) => [k + 128 * (v - 1), t]),
    );
    for (const [i, { key, velocity, input, tick, memory }] of notes.entries()) {
      const { off, candidates } = ticks[i];
      assert.deepEqual(view.before[i], [tick - origin, key, 0, velocity]);
      assert.equal(off, after.get(key + 128 * (velocity - 1)));
      assert(candidates.includes(input - origin));
      counts.restored++;
      if (off !== input - origin) counts.different++;
      if (tick >= 192 && tick < wrap - 192 && Math.abs(tick - origin) > 95)
        continue;
      assert.deepEqual(candidates, lookup.get((tick << 5) | memory));
      counts.complete++;
      if (candidates.length > 1) counts.ambiguous++;
      if (!candidates.includes(off)) counts.outside++;
    }
  } finally {
    d.close();
  }
}

async function run(dir, action) {
  const counts = {
    tracks: 0,
    normal: 0,
    collisions: 0,
    records: 0,
    attacks: 0,
    restored: 0,
    different: 0,
    complete: 0,
    ambiguous: 0,
    outside: 0,
  };
  const hash = createHash("sha256");
  for (const scale of [1, 2])
    for (const kind of ["normal", "in"]) {
      const edge = kind === "in",
        starts = times(edge),
        file = join(dir, scale + "." + kind + ".SON");
      const data = await make(scale, starts);
      if (action === "make") {
        writeFileSync(file, data, { flag: "wx" });
        continue;
      }
      if (action === "compare") assert(data.equals(readFileSync(file)), file);
      for (let index = 0; index < 10; ++index)
        for (const mode of [3, 4, 5]) {
          const src = join(dir, [kind, scale, index, mode].join("-") + ".SON");
          const saved = action === "compare" ? readFileSync(src) : undefined;
          const result = await verify(data, index, mode, saved, edge);
          if (edge) await checkInputs(saved ?? result, mode, starts, counts);
          const target = Buffer.from(block(saved ?? result, slot));
          if (!saved && edge) {
            // Normalize the single protected bit only in the hash input.
            // Both the original-save probe and the browser test insist
            // on the exact release before this adjustment.
            assert.equal(target.subarray(-6).toString("hex"), "7e9ffffe0100");
            target[target.length - 3] = 0xff;
          }
          hash.update(target);
          counts.tracks++;
          counts[edge ? "collisions" : "normal"]++;
          counts.records += (target.length - 44) / 6;
          counts.attacks += starts.length;
        }
    }
  return { ...counts, digest: hash.digest("hex") };
}
module.exports = { run };
if (require.main === module) {
  const [dir, action] = process.argv.slice(2);
  assert(dir && ["make", "compare"].includes(action));
  void run(dir, action).then((stats) => {
    if (action === "compare") console.log(stats);
  });
}
