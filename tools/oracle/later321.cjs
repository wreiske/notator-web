// Long SysEx messages after playback has begun. Generate synthetic
// notes, channel changes and 7D data. All destinations are local files.
const { input } = require("./setup321.cjs");
const { openSonDocument, playback } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const {
  chooseLanding,
  jumpSteps,
} = require("../../lib/playback/setup-jump.ts");
const { join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"),
  assert = require("node:assert/strict");

const cases = {};
for (const [tempo, scale] of [
  [92.11, 1],
  [116, 1],
  [143.99, 1],
  [181.2, 1],
  [242, 1],
  [61.25, 2],
  [115.56, 2],
  [144, 2],
  [144.01, 2],
  [152, 2],
  [180, 2],
  [249.99, 2],
])
  for (const chord of [false, true]) {
    for (const [i, position] of [
      24,
      49,
      192,
      384,
      516,
      777,
      scale === 1 ? 842 : 1599,
      scale === 1 ? 881 : 2045,
    ].entries()) {
      const lag = [1556, 1660, 1893, 2050, 1720, 1602, 1852, 1640][i];
      const length =
        511 + Math.round(lag / (((tempo * 192 * scale) / 60000) * 0.32064));
      const clock = i % 4 !== (chord ? 2 : 1);
      cases[[tempo, scale, position, +chord].join("_")] = {
        tempo,
        scale,
        position,
        length,
        clock,
        chord,
      };
    }
  }

// Move the seek across a sixteenth. A second track shares the sending
// tick, and some keys start exactly as that tick is being processed.
for (const [tempo, scale] of [
  [90, 1],
  [150, 1],
  [248, 1],
  [110, 2],
  [144, 2],
  [144.01, 2],
  [169, 2],
  [239.5, 2],
]) {
  for (const [i, position] of [64, 241, 384, 509, 721, 860].entries()) {
    for (const kind of ["on", "split", "both"]) {
      const step = 48 * scale;
      const lag =
        Math.ceil((position * scale + 1740) / step) * step -
        position * scale +
        [-5, -2, -1, 0, 1, 3][i];
      const length =
        511 + Math.round(lag / (((tempo * 192 * scale) / 60000) * 0.32064));
      cases[[kind, tempo, scale, position].join("_")] = {
        tempo,
        scale,
        position,
        length,
        clock: i !== 2,
        chord: true,
        hit: kind !== "split",
        split: kind !== "on",
      };
    }
  }
}

async function source(p) {
  const { position } = p;
  const extra = p.split ? Math.floor(p.length * 0.32) : 0;
  const doc = await openSonDocument(
    await input({ ...p, length: p.length - extra, stride: 0 }),
  );
  try {
    const notes = [];
    if (extra) {
      doc.createTrack(1, 3);
      const data = [
        0x7d,
        ...Array.from({ length: extra - 3 }, (_, i) => (i + 71) & 127),
      ];
      assert(doc.addSysexPacket(1, 3, position, data) >= 0);
    }
    for (let t = 4; t < 3020; t += 31) {
      if (t === position || t + 21 === position || Math.abs(t - position) < 10)
        continue;
      notes.push({
        start: t,
        end: t + 21,
        key: 40 + (notes.length % 36),
        velocity: 77,
      });
    }
    if (p.chord) {
      for (const key of [37, 52, 93])
        notes.push({
          start: position - 8,
          end: position + 32,
          key,
          velocity: 65,
        });
      doc.setTrackNotes(
        1,
        2,
        [28, 47, 83].map((key) => ({
          start: position - 7,
          end: position + 30,
          key,
          velocity: 68,
        })),
      );
      const track = doc
        .songData()
        .patterns[1].tracks.find((t) => t.trackIndex === 2);
      doc.setTrackParams(1, 2, { ...track.params, channel: 3 });
    }
    if (p.hit)
      notes.push({
        start: position,
        end: position + 44,
        key: 79,
        velocity: 84,
      });
    doc.setTrackNotes(1, 1, notes);
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}

function read(path) {
  const reports = JSON.parse(fs.readFileSync(join(path, "setup.json")));
  const midi = wire(join(path, "midi.txt"));
  const lag = reports.filter((r) => r.branch === "lag"),
    align = reports.filter((r) => r.branch === "align").at(-1);
  return { lag, align, midi, reports };
}

const hash = (messages, clocks, transport) =>
  require("node:crypto")
    .createHash("sha256")
    .update(JSON.stringify([messages, clocks, transport]))
    .digest("hex");

async function compare(bytes, p, live, ref) {
  const doc = await openSonDocument(bytes);
  try {
    const s = doc.songData(),
      end = p.open ? p.end : s.stopTick;
    let initial;
    const direct = await playback(doc, s, 0, end, [], (engine) => {
      engine.setDinTiming(true);
      initial = engine.inspectSetupJump(p.pattern ?? 1, 0);
      engine.setDinTiming(false);
    });
    const missed = p.transfers?.filter((t) => t.skipped).length ?? 0;
    if (missed) {
      assert.match(initial.reason ?? "", /incomplete setup/);
      initial = require("./burst321.cjs").inspect(doc, s, false, p.pattern);
    }
    assert(!initial.reason, initial.reason);
    assert.equal(initial.skipped, missed);
    assert.equal(direct.closed, !p.open);
    assert.equal(direct.late, 0);
    const landings = Array.isArray(live) ? live : [live];
    assert.equal(jumpSteps(initial).length, landings.length, "restart count");
    let plan = initial,
      timerError = 0,
      alternate = 0,
      held = 0,
      attacks = 0,
      changes = 0,
      restores = 0,
      releases = 0;
    let rest = direct.messages;
    const messages = [];
    for (const [j, at] of landings.entries()) {
      const measured = Math.floor(at / (48 * p.scale));
      plan = chooseLanding(plan, measured, j);
      const step = jumpSteps(plan)[j];
      assert.equal(
        step.position,
        measured,
        "landing #" + j + " at " + step.position + " vs " + measured,
      );
      alternate += +(step.primary !== measured);
      const hit = p.transfers?.filter((t) => !t.small)[j]?.tick ?? p.position;
      assert.equal(step.through, hit);
      timerError = Math.max(timerError, Math.abs(step.liveTick - at));
      const before = rest.filter((m) => m.tick <= step.through);
      const loss = rest.filter(
        (m) => m.tick > step.through && m.tick < step.resume,
      );
      rest = rest.filter((m) => m.tick >= step.resume);
      const notes = loss.filter((m) => m.bytes[0] >> 4 === 9);
      assert.equal(loss.filter((m) => m.bytes[0] < 240).length - notes.length, step.changes);
      changes += step.changes;
      const chase = p.flags ? doc.locateChase(step.resume, true, 1, false).messages : [];
      assert.deepEqual(step.chase, chase.map((m) => m.bytes));
      restores += chase.length;
      assert.equal(notes.filter((m) => m.bytes[2]).length, step.attacks);
      assert.equal(notes.filter((m) => !m.bytes[2]).length, step.releases);
      attacks += step.attacks;
      releases += step.releases;
      const keys = new Map();
      for (const m of before) {
        const [status, key, vel] = m.bytes;
        if (status >> 4 !== 9) continue;
        if (vel) keys.set((status << 7) + key, { bytes: [status, key, 0] });
        else keys.delete((status << 7) + key);
      }
      const down = p.heldAt ? p.heldAt(doc, step.through) : Array.from(keys.values()).sort((a, b) => {
        const index = ({ bytes: [status, key] }) =>
          status * 128 + ((key + 16 * status) & 127);
        return index(b) - index(a);
      });
      held += down.length;
      messages.push(...before, ...down, ...chase);
    }
    messages.push(...rest);
    const steps = jumpSteps(plan);
    const clocks = p.clock
      ? direct.clocks.filter((_, i) =>
          steps.every((s) => 8 * i <= s.through || 8 * i >= s.resume),
        )
      : [];
    const spp = p.clock ? direct.spp.concat(steps.map((s) => s.position)) : [];
    const trace = [];
    if (missed) {
      // No device can receive an incomplete setup. Check the synth
      // strikes, clock and transport, and separately compare the kept
      // messages (including the held-key sweep) with the capture.
      const strikes = [];
      const local = await playback(
        doc,
        s,
        0,
        end,
        trace,
        (engine) => {
          engine.setMidiOutput(null, () => null);
          const synth = engine.getSynth();
          synth.noteOn = (channel, key, vel) =>
            strikes.push([144 + channel, key, vel]);
          synth.noteOff = () => {};
        },
        undefined,
        false,
        plan,
      );
      assert(local.closed);
      assert.deepEqual(local.spp, spp);
      assert.equal(local.clocks.length, clocks.length);
      const kept = messages.map((m) => m.bytes);
      assert.deepEqual(
        strikes,
        kept.filter((b) => b[0] >> 4 === 9 && b[2] > 0),
        "synth attacks",
      );
      const actual = hash(
        [kept, local.spp],
        local.clocks.length,
        local.transport,
      );
      if (ref) {
        assert.equal(ref.lag.length, steps.length);
        const original = ref.midi.messages.map((m) => m.bytes);
        assert.deepEqual(
          original.splice(-16),
          Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
        );
        const positions = original
          .filter((b) => b[0] === 242)
          .map((b) => b[1] + 128 * b[2]);
        if (positions[0] === 0 && positions.length === local.spp.length + 1)
          positions.shift();
        assert.deepEqual(positions, local.spp);
        assert.deepEqual(
          original.filter((b) => b[0] !== 242),
          kept,
          "kept stream",
        );
        assert.equal(
          local.clocks.length,
          ref.midi.clocks.length,
          "synth pulses",
        );
        assert.deepEqual(local.transport, ref.midi.transport);
      }
      return {
        actual,
        jumps: landings.length,
        timerError,
        alternate,
        held,
        changes,
        restores,
        attacks,
        releases,
        messages: kept.length,
        clocks: local.clocks.length,
        diffs: [],
        synth: strikes.length,
      };
    }
    const pace = await playback(
      doc,
      s,
      0,
      end,
      trace,
      null,
      { ...direct, messages, clocks, spp },
      false,
      plan,
    );
    const packets = trace.filter((m) => m.bytes[0] < 248);
    // Lookahead may queue the start of the next bar on an open track.
    if (p.open) packets.splice(messages.length + spp.length);
    const ordered = packets.map((m) => m.bytes);
    const actual = hash(ordered, pace.pulses.length, direct.transport);
    const diffs = [];
    if (ref) {
      const { midi, lag } = ref;
      assert.equal(lag.length, steps.length);
      const stopped = p.open ? [] : midi.messages.splice(-16);
      assert.deepEqual(
        stopped.map((m) => m.bytes),
        Array.from({ length: p.open ? 0 : 16 }, (_, i) => [176 + i, 123, 0]),
      );
      if (!direct.spp.length && midi.messages[0].bytes[0] === 242) {
        assert.deepEqual(midi.messages.shift().bytes, [242, 0, 0]);
      }
      if (p.open) {
        // The file recorder runs past the cut. Compare the entire
        // prefix up to the first F8 of the next bar, excluding that F8.
        assert(midi.clocks.length > clocks.length);
        const boundary = midi.clocks[clocks.length];
        midi.clocks.splice(clocks.length);
        midi.messages = midi.messages.filter(m => m.time < boundary);
      }
      const expected = hash(
        midi.messages.map((m) => m.bytes),
        midi.clocks.length,
        midi.transport,
      );
      assert.equal(ordered.length, midi.messages.length, "packet count");
      assert.equal(pace.pulses.length, midi.clocks.length, "pulse count");
      assert.equal(actual, expected, "wire order");
      const first =
        (midi.clocks[0] ?? midi.messages[0].time) -
        (pace.pulses[0] ?? pace.packets[0]);
      // The initial pointer precedes FA. Check its content and order,
      // then time the musical stream relative to F8 or the first attack.
      for (const [i, m] of midi.messages.entries())
        if (i >= direct.spp.length)
          diffs.push(Math.abs(m.time - packets[i].time - first));
      for (const [i, t] of midi.clocks.entries())
        diffs.push(Math.abs(t - pace.pulses[i] - first));
    }
    assert.deepEqual(doc.toBytes(), new Uint8Array(bytes));
    return {
      actual,
      jumps: landings.length,
      timerError,
      alternate,
      held,
      changes,
      restores,
      attacks,
      releases,
      messages: ordered.length,
      clocks: pace.pulses.length,
      max: Math.max(0, ...diffs),
      diffs,
    };
  } finally {
    doc.close();
  }
}

async function main() {
  const [root, mode, i = "0", n = "1", ...names] = process.argv.slice(2);
  assert(root && ["record", "progress", "compare", "export"].includes(mode));
  const dir = resolve(root);
  if (mode === "record") fs.mkdirSync(dir, { recursive: true });
  let j = 0,
    count = 0,
    failed = 0;
  const stats = {
    alternate: 0,
    held: 0,
    attacks: 0,
    releases: 0,
    messages: 0,
    clocks: 0,
  };
  const out = {},
    diffs = [];
  let peak = 0;
  for (const name of names.length ? names : Object.keys(cases)) {
    if (j++ % +n !== +i) continue;
    const p = cases[name],
      path = join(dir, name);
    try {
      const have = fs.existsSync(join(path, "midi.txt"));
      if (mode === "progress" && !have) continue;
      const bytes = await source(p);
      const file = path + ".SON";
      if (!have && mode === "record") {
        if (fs.existsSync(file)) assert.deepEqual(fs.readFileSync(file), bytes);
        else fs.writeFileSync(file, bytes, { flag: "wx" });
        const temp = fs.mkdtempSync(join(dir, "capture-"));
        execFileSync(
          "python3",
          [
            "-B",
            join(__dirname, "midi321.py"),
            file,
            "--work",
            join(temp, name),
            "--seconds",
            String(Math.ceil((16 * 60 * p.scale) / p.tempo) + 3),
          ],
          { env: { ...process.env, ORACLE_SETUP: "timer" } },
        );
        fs.renameSync(join(temp, name), path);
        fs.rmdirSync(temp);
      }
      assert.deepEqual(fs.readFileSync(file), bytes);
      const ref = read(path);
      if (mode === "record") {
        const ix = ref.midi.messages.findIndex((m) => m.bytes[0] === 240);
        console.log(
          name,
          ref.lag.length,
          ref.align?.live,
          ref.midi.clocks.length,
          JSON.stringify(
            ref.midi.messages
              .slice(ix + 1, ix + 9)
              .map((m) => m.bytes.slice(0, 3)),
          ),
        );
      } else {
        const live = ref.align.live;
        const result = await compare(bytes, p, live, ref);
        out[name] = [live, result.actual];
        for (const k of Object.keys(stats)) stats[k] += result[k];
        peak = Math.max(peak, result.timerError);
        diffs.push(...result.diffs);
        assert(result.timerError <= 8, "outside predicted timer interval");
        if (result.max > 8) console.error(name, result.max.toFixed(3));
      }
      count++;
    } catch (e) {
      console.error(name, "error", e.message.slice(0, 190));
      failed++;
    }
  }
  diffs.sort((a, b) => a - b);
  if (mode === "export" && !failed) console.log(JSON.stringify(out));
  else
    console.log({
      count,
      failed,
      ...stats,
      peak,
      p99: diffs[Math.floor(0.99 * diffs.length)],
      max: diffs.at(-1),
    });
  if (failed) process.exitCode = 1;
}
module.exports = { cases, source, read, compare };
if (require.main === module) void main();
