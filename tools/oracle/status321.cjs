// Compare the optional ORACLE_STATUS=detail trace from 3.21 with
// the independent raw MIDI decoder. Never use the ST's lengths to pace
// the player. The trace is opened only after both replays have finished.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

function checkStatus(folder, observed, reserved) {
  const totals = {
    wraps: 0,
    channel: 0,
    click: 0,
    release: 0,
    sweep: 0,
    template: 0,
    program: 0,
    volume: 0,
  };
  const inferred = {},
    missed = {};
  function increment(counts, key) {
    counts[key] = (counts[key] || 0) + 1;
  }
  let i = 0,
    reset = null,
    previous;
  function consume(kind, status, sent) {
    const packet = observed[i];
    assert(
      packet,
      "ST dispatch after the last complete channel message, record a longer tail",
    );
    const [size, full, byte, repeated] = packet;
    assert.equal(byte, status, kind + " status at " + i);
    assert.equal(full, sent, kind + " framing at " + i);
    totals[kind]++;
    const reason =
      kind === "channel"
        ? (reset ?? (previous === "release" ? "afterRelease" : null))
        : kind;
    if (full && repeated) increment(inferred, reason ?? "unknown");
    if (i < reserved.length && (reserved[i] === size) !== full)
      increment(missed, reason ?? "unknown");
    previous = kind;
    i++;
  }
  for (const line of readFileSync(join(folder, "status.txt"), "utf8").split(
    /\r?\n/,
  )) {
    if (!line) continue;
    if (["wrap", "port", "select", "arrange"].includes(line)) {
      if (line === "wrap") totals.wraps++;
      reset ??= line;
      continue;
    }
    if (line === "click") {
      const byte = observed[i]?.[2];
      assert.equal(byte >> 4, 9);
      consume("click", byte, true);
      consume("click", byte, false);
      reset = "click";
      continue;
    }
    if (["release", "sweep", "template", "program", "volume"].includes(line)) {
      const byte = observed[i]?.[2];
      assert(byte, "Missing " + line + " packet");
      if (line === "release") assert.equal(byte >> 4, 9);
      if (line === "sweep" || line === "volume") assert.equal(byte >> 4, 11);
      if (line === "program") assert.equal(byte >> 4, 12);
      consume(line, byte, true);
      // The key scan leaves the comparison byte intact. N:1418a, N:19218
      // and N:189e0 clear it for their explicit writes.
      if (line !== "release") reset = line;
      continue;
    }
    assert.match(line, /^[a-f0-9]{2} [a-f0-9]{2}$/i);
    const [byte, before] = line.split(" ").map((s) => parseInt(s, 16));
    if (reset) assert.equal(before, 0, "Status survived " + reset + " at " + i);
    consume("channel", byte, byte !== before);
    reset = null;
  }
  assert.equal(i, observed.length, "Unaccounted output packets");
  return { totals, inferred, missed };
}
module.exports = { checkStatus };
