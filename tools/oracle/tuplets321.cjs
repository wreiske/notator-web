// Grouping, timing and glyphs on synthetic 3.21 IMG pages.
const assert = require("node:assert/strict");
const { cases, reference, partProbes } = require("./staff321.cjs");
const { compare, summarize } = require("./sheet-diff.cjs");
const { entries, add, note } = partProbes();

// The final stress set enters the attacks in 24 ticks. The original
// note dialog caps the ordinary (non-independent) base duration at 48,
// leaving the rest of the group empty after saving and reopening.

for (const dur of [1, 2, 3, 4, 5]) {
  const q = 768 >> dur;
  const source = (k, key = 65, base = 0) =>
    Array.from({ length: k }, (_, i) =>
      note(
        base + Math.round((i * q) / k),
        base + Math.round(((i + 1) * q) / k),
        key,
      ),
    );
  for (const displayQuantize of [dur * 3 - 1, dur * 3]) {
    const staff = { displayQuantize, showRests: false, interpretation: false };
    const last = source(3, 65, q);
    for (const [kind, events] of Object.entries({
      up: source(3),
      down: source(3, 74),
      slope: source(3).map((n, i) => ({ ...n, key: 61 + i * 4 })),
      mid: last,
      whole: [note(0, q)],
      both: [...source(3), ...last],
      missing: [note(0, q / 3), note((2 * q) / 3, q)],
      hole: [note(q / 3, (2 * q) / 3)],
      held: [note(0, (2 * q) / 3), note((2 * q) / 3, q)],
      interrupted: [note(0, q / 3), note(q / 3, (2 * q) / 3), note(q, 2 * q)],
    })) {
      add("trip" + displayQuantize + "_" + kind, events, { staff });
    }
  }
  for (let k = 2; k <= 15; k++) {
    for (const ntupletDir of ["auto", "up", "down"]) {
      if (dur > 3 && ntupletDir !== "auto") continue;
      const attributes = {
        0: {
          ntupletEnabled: true,
          ntupletBaseDur: dur,
          ntupletCount: k,
          ntupletDir,
        },
      };
      add("tup" + dur + "_" + k + "_" + ntupletDir, source(k), { attributes });
    }
  }
}

for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [id, base, count, key, dir, skip] of [
      ["above", 1, 3, 65, "auto"],
      ["below", 1, 3, 74, "auto"],
      ["slope", 1, 3, 65, "auto"],
      ["fast", 2, 3, 65, "auto"],
      ["fastdown", 2, 3, 74, "auto"],
      ["rise", 2, 3, 65, "auto"],
      ["up", 2, 5, 74, "up"],
      ["down", 2, 5, 65, "down"],
      ["hidden", 2, 5, 65, "hide"],
      ["high", 1, 3, 84, "auto"],
      ["low", 1, 3, 52, "auto"],
      ["ten", 2, 10, 65, "auto"],
      ["rest", 2, 5, 65, "auto", 2],
      ["most", 2, 5, 65, "auto", 1],
      ["last", 2, 5, 65, "auto", 4],
      ["cross", 1, 5, 65, "auto"],
      ["vocal", 2, 5, 65, "auto"],
      ["fifteen", 2, 15, 65, "down"],
    ]) {
      const keyName = "group" + dpi + "_" + size + "_" + id,
        q = 768 >> base;
      const attributes = {
        0: {
          ntupletEnabled: true,
          ntupletCount: count,
          ntupletBaseDur: base,
          ntupletDir: dir,
        },
      };
      const events = Array.from({ length: count }, (_, i) =>
        note(
          Math.round((i * q) / count),
          Math.round(((i + 1) * q) / count),
          ["slope", "rise"].includes(id) ? 61 + i * 4 : key,
        ),
      ).filter((_, i) => i !== skip);
      add(keyName, events, {
        dpi,
        size,
        attributes,
        flags: [size + (id === "vocal" ? 8 : 0)],
      });
    }
  }

for (const dpi of [180, 72, 300])
  for (const size of [0, 1, 2, 3]) {
    for (const [id, key, adjust] of [
      ["sharp", 66, 0],
      ["flat", 68, 0],
      ["natural", 67, 0],
      ["dsharp", 67, 1],
      ["dflat", 69, -1],
    ]) {
      const attributes = {
        0: {
          courtesyFlag: true,
          enharmonicShift: adjust || null,
          accidentalDistance: 2,
        },
      };
      add("alter" + dpi + "_" + size + "_" + id, [note(0, 768, key)], {
        dpi,
        size,
        attributes,
      });
    }
    for (const fifths of [-7, -3, -1, 1, 3, 7])
      add("alter" + dpi + "_" + size + "k" + (7 + fifths), [note(0, 768, 65)], {
        dpi,
        size,
        fifths,
      });
  }

async function main() {
  const [dir, mode, ...names] = process.argv.slice(2);
  assert(dir && ["record", "compare"].includes(mode));
  Object.assign(cases, entries);
  const results = {
    explicit: [],
    automatic: [],
    positions: [],
    accidentals: [],
  };
  for (const key of names.length ? names : Object.keys(entries)) {
    assert(entries[key], "Unknown print test " + key);
    const path = await reference(dir, key, mode === "record");
    if (mode === "record") continue;
    const category = key.startsWith("tup")
      ? "explicit"
      : key.startsWith("trip")
        ? "automatic"
        : key.startsWith("alter")
          ? "accidentals"
          : "positions";
    const page = await compare(path, entries[key]);
    const stats = summarize([page]);
    if (process.env.SON_PRINT_DETAILS) console.log(key, stats);
    assert.equal(stats.distance9, 0, key);
    results[category].push(page);
  }
  for (const [name, pages] of Object.entries(results))
    if (pages.length) console.log(name, summarize(pages));
}
if (require.main === module) void main();
module.exports = { entries };
