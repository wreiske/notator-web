// Full 1..127 velocity sweeps. Each chord maps the input velocity to a key,
// so a saved output chord enumerates every possible input, including ties.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { block } = require("./buffer321.cjs");
const { createHash } = require("node:crypto");
const sweeps = 8,
  slot = 36;
async function make(scale, variant, amount, stretch = 1) {
  const doc = await openSonDocument(await song(120, scale, 0));
  try {
    const pattern = 1,
      track = 4,
      index = 1 + ((variant * 5 + amount * 3 + (scale - 1) * 8) % 16);
    const tone = (tick, key, velocity) => ({
      start: tick * stretch,
      end: (tick + 1) * stretch,
      key,
      velocity,
    });
    const times = [1, 9, 33, 65, 129, 172, 192, 356];
    const patternTicks = [9, 57, 129, 160];
    const attacks = [1, 32, 61, 63, 64, 65, 96, 127];
    const template = patternTicks.map((p, i) =>
      tone(p, 42 + i, attacks[(variant + i * 3) % 8]),
    );
    if (variant >= 4) template.unshift(tone(9, 48, attacks[(variant + 1) % 8]));
    doc.setTrackNotes(pattern, 0, template);
    if (variant % 2) doc.setTrackLoop(pattern, 0, 1);
    doc.setTrackNotes(
      pattern,
      track,
      times.flatMap((t) =>
        Array.from({ length: 127 }, (_, i) => tone(t, i + 1, i + 1)),
      ),
    );
    doc.setUserGroove(index - 1, {
      pattern,
      track: 0,
      dynamic: amount,
      range: [1, 9, 24, 25, 48, 49, 94, 127][variant],
      strength: 100,
    });
    const bytes = Buffer.from(doc.toBytes());
    block(bytes, slot)[8] = index;
    return bytes;
  } finally {
    doc.close();
  }
}
// Group the actual Atari attacks by tick and *output* velocity. The keys
// give the observed preimage. Probe even the outputs that never occurred.
function group(target) {
  const chords = new Map();
  for (let p = 44; p < target.length; p += 6) {
    const key = target[p],
      value = target[p + 4] >> 1;
    if (target[p + 1] >> 4 !== 9 || value === 0) continue;
    const tick = (target.readUIntBE(p + 1, 3) & 0xfffff) - 0x1e00;
    if (!chords.has(tick))
      chords.set(
        tick,
        Array.from({ length: 128 }, () => []),
      );
    chords.get(tick)[value].push(key);
  }
  assert.equal(chords.size, sweeps);
  return chords;
}
function checkInverse(preview, target) {
  const chords = group(target);
  const counts = { none: 0, one: 0, several: 0, distinct: 0 };
  assert.equal(preview.velocityInputs.length, sweeps * 127);
  const checked = new Set();
  preview.before.forEach(([tick, key, , v], i) => {
    assert.equal(key, v);
    checked.add(tick * 128 + key);
    const inputs = chords.get(tick)[v].sort((a, b) => a - b);
    const [lo, hi] = preview.velocityInputs[i];
    assert.equal(lo, inputs[0] ?? 0);
    assert.equal(hi, inputs.at(-1) ?? 0);
    for (let n = 0; n < inputs.length; n++) assert.equal(inputs[n], lo + n);
    if (!lo) counts.none++;
    else if (lo === hi) {
      counts.one++;
      if (lo !== v) counts.distinct++;
    } else counts.several++;
  });
  assert.equal(checked.size, sweeps * 127);
  return counts;
}
async function verify(input, saved, hash) {
  const d = await openSonDocument(input);
  try {
    const index = block(input, slot)[8],
      template = d.userGrooves()[index - 1];
    const preview = d.timingEdit(1, 4, { kind: "dynamic", index, template });
    const changes = d.dynamicTrack(1, 4, index);
    const result = block(Buffer.from(d.toBytes()), slot);
    const track = saved ? block(saved, slot) : result;
    assert.equal(result.length, 44 + 127 * sweeps * 12);
    assert.deepEqual(result, track);
    hash.update(track);
    return { changes, ...checkInverse(preview, track) };
  } finally {
    d.close();
  }
}
// Keep every uniquely encoded accent. A key still identifies the original
// input, so the entire candidate song can be checked without reusing Rust's
// velocity arithmetic or relying on an ordering within a chord.
async function candidate(file, output, scale, replay) {
  const target = block(output, slot);
  const chords = group(target),
    index = target[8];
  const notes = [];
  let different = 0;
  for (const [tick, values] of chords) {
    for (let v = 1; v < values.length; v++) {
      if (values[v].length !== 1) continue;
      const [key] = values[v];
      if (v !== key) different++;
      notes.push({
        start: tick / scale,
        end: tick / scale + 1,
        key,
        velocity: v,
      });
    }
  }
  if (!different) return {};
  const d = await openSonDocument(output);
  try {
    d.setTrackNotes(1, 4, notes);
    const observed = Buffer.from(d.toBytes()),
      expected = Buffer.from(observed);
    const current = block(expected, slot);
    assert.equal(current[8], index);
    let attacks = 0;
    for (let p = 44; p < current.length; p += 6)
      if (current[p + 1] >> 4 === 9 && current[p + 4] >> 1) {
        current[p + 4] = (current[p] << 1) | (current[p + 4] & 1);
        attacks++;
      }
    assert.equal(attacks, notes.length);
    const cmd = {
      kind: "dynamic",
      index,
      template: d.userGrooves()[index - 1],
    };
    const check = d.timingEdit(1, 4, cmd);
    const download = Buffer.from(d.dynamicInputCopy(1, 4, cmd, check.revision));
    assert.deepEqual(download, expected);
    assert.deepEqual(Buffer.from(d.toBytes()), observed);
    if (replay) {
      assert.deepEqual(readFileSync(file + ".copy.SON"), download);
      assert.deepEqual(
        block(readFileSync(file + ".replay.SON"), slot),
        block(observed, slot),
      );
    } else {
      writeFileSync(file + ".copy.SON", download);
      writeFileSync(file + ".observed.SON", observed);
    }
    return { copies: 1, attacks, different };
  } finally {
    d.close();
  }
}
async function series(root, mode) {
  let count = 0,
    counts = {};
  const hash = createHash("sha256");
  for (const [scale, stretch] of [
    [1, 1],
    [2, 2],
    [2, 1],
  ])
    for (let variant = 0; variant < 8; variant++)
      for (let amount = 0; amount < 16; amount++) {
        const key = [
          scale === stretch ? scale : "2x",
          variant,
          amount.toString().padStart(2, "0"),
        ].join("-");
        const before = join(root, key + ".in.SON"),
          after = join(root, key + ".out.SON");
        if (mode === "make")
          writeFileSync(before, await make(scale, variant, amount, stretch));
        else {
          const copies = ["copies", "replay"].includes(mode);
          const live = copies || mode === "compare";
          const values = copies
            ? await candidate(
                join(root, key),
                readFileSync(after),
                scale,
                mode === "replay",
              )
            : await verify(
                live
                  ? readFileSync(before)
                  : await make(scale, variant, amount, stretch),
                live ? readFileSync(after) : null,
                hash,
              );
          for (const [name, n] of Object.entries(values))
            counts[name] = (counts[name] ?? 0) + n;
        }
        count++;
      }
  return {
    count,
    chords: count * sweeps,
    probes: count * sweeps * 127,
    ...counts,
    ...(["compare", "test"].includes(mode) && { hash: hash.digest("hex") }),
  };
}
module.exports = { make, series };
if (require.main === module) {
  const [root, mode] = process.argv.slice(2);
  assert(
    ["make", "compare", "copies", "replay"].includes(mode),
    "dynamic-velocity321.cjs WORK make|compare|copies|replay",
  );
  series(root, mode)
    .then(console.log)
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
}
