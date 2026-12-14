// Offline, speaker-free test of the actual synth, vendored envelope pool
// and Web Audio graph. See tools/oracle/321.md for the optional runtime.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../../tests/register.cjs");
const { SynthFallback } = require("../../lib/midi/synth-fallback.ts");
const { gsProfile } = require("../../lib/midi/sound-canvas.ts");
const { OfflineAudioContext } = require("node-web-audio-api");
const vm = require("node:vm"),
  fs = require("node:fs");
const env = { atob };
vm.runInNewContext(
  fs.readFileSync(
    require.resolve("../../public/webaudiofont/WebAudioFontPlayer.js"),
    "utf8",
  ),
  env,
);
async function signal(opts = {}) {
  const sr = 44100;
  const ctx = new OfflineAudioContext(
    2,
    Math.ceil(sr * (opts.seconds ?? 2)),
    sr,
  );
  Object.defineProperty(ctx, "state", { get: () => "running" });
  const saved = global.AudioContext;
  const synth = new SynthFallback();
  try {
    global.AudioContext = class {
      constructor() {
        return ctx;
      }
    };
    await synth.init();
  } finally {
    if (!saved) delete global.AudioContext;
    else global.AudioContext = saved;
  }
  synth.player = new env.WebAudioFontPlayer();
  const buffer = ctx.createBuffer(1, sr * (opts.steady ? 2 : 0.08), sr);
  const mono = buffer.getChannelData(0);
  for (let i = 0; i < mono.length; i++)
    mono[i] =
      Math.sin((Math.PI * 2 * 221 * i) / sr) *
      Math.min(i / 22, 1) *
      (opts.steady ? 1 : Math.exp(-i / 770));
  const preset = {
    zones: [
      {
        keyRangeLow: 0,
        keyRangeHigh: 127,
        originalPitch: opts.originalPitch ?? 6000,
        coarseTune: 0,
        fineTune: 0,
        loopStart: opts.loop ? 1 : 0,
        loopEnd: opts.loop ? mono.length : 0,
        sampleRate: sr,
        buffer,
      },
    ],
  };
  for (let id = 0; id < 210; id++) synth.presets.set(id, preset);
  if (opts.sequence) {
    opts.sequence(synth);
    const rendered = await ctx.startRendering();
    return [0, 1].map((i) => rendered.getChannelData(i));
  }
  const part = {
    number: 1,
    channel: 0,
    bank: 0,
    program: 0,
    rhythm: opts.pad ? 1 : 0,
    poly: true,
    assign: 2,
    controls: opts.controls,
    receive: 255,
    pedals: 255,
    mix: {
      shift: 0,
      pan: 64,
      low: 0,
      high: 127,
      level: 100,
      reverb: 127,
      chorus: 0,
      depth: 64,
      offset: 64,
      bend: 2,
      fine: 0,
      scale: Array(12).fill(0),
      tone: Array(8).fill(0),
      ...opts.mix,
    },
  };
  const kits = opts.pad
    ? [
        {
          number: 1,
          name: "POWER",
          keys: [
            {
              note: 38,
              pan: 64,
              receive: true,
              level: 127,
              gate: false,
              pitch: 60,
              ...opts.pad,
            },
          ],
        },
      ]
    : [];
  const profile = gsProfile(
    { slot: 32, unit: 16, port: 0, common: opts.common ?? null, kits },
    part,
  );
  synth.setProfiles([profile, ...(opts.more?.(profile) ?? [])]);
  const key = opts.pad ? 38 : 60;
  if (opts.before) opts.before(synth);
  synth.noteOn(0, key, 94, 0.1, 1);
  synth.noteOff(0, key, 0.21, 1);
  if (opts.after) opts.after(synth);
  const rendered = await ctx.startRendering();
  return [0, 1].map((i) => rendered.getChannelData(i));
}
function power(out, from, to) {
  let e = 0,
    peak = 0;
  for (const samples of out) {
    const sub = samples.slice(44100 * from, 44100 * to);
    for (let v of sub) {
      e += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
  }
  return [Math.sqrt(e / (2 * 44100 * (to - from))), peak];
}

const rms = (out, start = 0.48, end = 0.92) => power(out, start, end)[0];
function difference(a, b) {
  return a.map((samples, i) => samples.map((value, n) => value - b[i][n]));
}
test("equal dry attack, wet decay, silent send, no residual audio after panic", async () => {
  const dry = await signal({ mix: { reverb: 0 } }),
    wet = await signal();
  assert.ok(rms(wet, 0.1, 0.12) > 0.02);
  assert.ok(rms(difference(wet, dry), 0.08, 0.12) < 1e-8);
  assert.equal(rms(dry), 0);
  assert.ok(rms(wet) > 0.0001);
  assert.ok(rms(wet, 1.5, 1.99) < rms(wet) * 0.01);
  const cut = await signal({ before: (s) => s.controlChange(0, 91, 0, 0.025) });
  assert.ok(rms(cut) < 1e-8);
  const silent = await signal({
    after: (s) => {
      s.panic();
      assert.equal(s.effects.buses.size, 0);
      assert.equal(s.effects.strips.size, 0);
      assert.equal(s.player.envelopes.length, 0);
    },
  });
  assert.equal(rms(silent, 0, 2), 0);
});
test("drum sends multiply part sends without changing the source note or truncating the dry sample", async () => {
  const pad = (reverb) => signal({ pad: { reverb } });
  const dry = await pad(0),
    half = await pad(64),
    full = await pad(127);
  assert.ok(rms(dry, 0.105, 0.15) > 0.02);
  assert.ok(rms(dry) < 1e-7);
  const middle = rms(difference(half, dry)),
    top = rms(difference(full, dry));
  assert.ok(top > 0.0001);
  assert.ok(Math.abs(middle / top - 64 / 127) < 0.00001);
});
test("shared returns stay isolated by port and follow expression, pressure and channel faders", async () => {
  const wet = await signal();
  const muted = await signal({
    more: (p) => [
      { ...p, channel: 2 },
      { ...p, port: 1 },
    ],
    before: (s) => {
      // Allow the 5 ms fader ramp to settle before measuring bleed.
      s.noteOn(2, 60, 100, 0.08, 2);
      s.noteOn(16, 60, 100, 0.08, 3);
      assert.equal(s.effects.buses.size, 2);
      s.setPortVolume(1, 0, 0);
      s.controlChange(2, 7, 0, 0);
      s.controlChange(0, 11, 0, 0);
    },
    after: (s) => {
      assert.equal(s.effects.buses.size, 2);
      assert.equal(s.effects.strips.size, 3);
    },
  });
  assert.ok(rms(muted) < 1e-9);
  const reduced = await signal({ before: (s) => s.setChannelMix(0, 50, 64) });
  assert.ok(Math.abs(rms(reduced) / rms(wet) - 0.5) < 0.00001);
  const boosted = await signal({ before: (s) => s.channelPressure(0, 127, 0) });
  assert.ok(Math.abs(rms(boosted) / rms(wet) - 1.2) < 0.00001);
});
test("CC93 opens a stereo chorus path, and lookahead never colors earlier notes", async () => {
  const basic = { mix: { chorus: 0, reverb: 0 } };
  const dry = await signal(basic);
  const early = await signal({
    ...basic,
    before: (s) => s.controlChange(0, 93, 127, 0.02),
  });
  const late = await signal({
    ...basic,
    before: (s) => s.controlChange(0, 93, 127, 0.4),
  });
  assert.ok(rms(difference(early, dry), 0.12, 0.21) > 0.001);
  assert.ok(rms(difference(early, [early[1], early[0]]), 0.12, 0.21) > 0.001);
  assert.equal(rms(difference(late, dry), 0, 0.35), 0);
});
test("repeated starts, pending controller changes and patch swaps retire stale soundfont nodes", async () => {
  const out = await signal({
    before: (s) => {
      const profile = s.profiles.get(0);
      for (let i = 0; i < 100; i++) {
        s.setProfiles([profile]);
        s.controlChange(0, 91, 0, 0.015);
        s.noteOn(0, 60, 95, 0.02, 42);
        assert.equal(s.effects.buses.size, 1);
        assert.equal(s.player.envelopes.length, 1);
        if (i % 2) s.panic();
        else s.setProfiles([]);
        assert.equal(s.effects.buses.size, 0);
        assert.equal(s.player.envelopes.length, 0);
      }
      s.setProfiles([profile]);
    },
  });
  assert.ok(rms(out) > 0.0001);
});

test("a local patch switch preserves an already queued Sound Canvas attack through its original bus", async () => {
  const original = await signal();
  const switched = await signal({
    after(s) {
      s.setProfiles(
        [
          {
            port: 0,
            channel: 0,
            hr16Kit: 8,
            name: "Drums",
            triggers: [{ note: 60, gm: 36 }],
          },
        ],
        true,
      );
      assert.equal(s.retiring.size, 1);
      assert.equal(s.effects.has(0), false);
      s.noteOn(0, 60, 94, 0.4, 1);
      s.noteOff(0, 60, 0.41, 1);
    },
  });
  assert.ok(rms(difference(original, switched), 0.08, 0.17) < 1e-7);
  assert.ok(rms(difference(original, switched), 0.4, 0.5) > 0.001);
  await signal({
    after(s) {
      s.setProfiles([], true);
      assert.equal(s.retiring.size, 1);
      s.panic();
      assert.equal(s.retiring.size, 0);
      assert.equal(s.effects.buses.size, 0);
    },
  });
});

if (
  process.env.SON_GS_PAIRS ||
  process.env.SON_K1_FACTORY ||
  process.env.SON_M1_BACKUP
)
  require("../../lib/son-parser-wasm/son_parser.js").initSync({
    module: fs.readFileSync(
      require.resolve("../../lib/son-parser-wasm/son_parser_bg.wasm"),
    ),
  });

test("M1 • play each internal multisound separately, measure shifts, delay and key-up", async (t) => {
  const { input } = require("./korg-voices321.cjs");
  const { openSonDocument } = require("./midi-corpus.cjs");
  const seen = new Set();
  let peakError = 0,
    delayed = 0;
  for (let n = 0; n < 50; n++) {
    const probe = await input(n, 1);
    const d = await openSonDocument(probe.bytes);
    try {
      const [p] = probe.profiles(d.songData());
      for (const layer of p.layers) {
        const play = (velocity, duration, extra) =>
          signal({
            loop: true,
            steady: true,
            sequence: (s) => {
              s.setProfiles([{ ...p, layers: [layer] }]);
              s.noteOn(0, 60, velocity, 0.05, 1);
              extra?.(s);
              s.noteOff(0, 60, 0.05 + duration, 1);
            },
          });
        const second = layer.m1.number === 2;
        seen.add(n + (second ? 50 : 0));
        const cents = second
          ? 100 * (12 * (1 - (n % 3)) + (n % 25) - 12) + ((7 * n) % 101) - 50
          : 1200 * ((n % 3) - 1);
        const expected = 221 * 2 ** (cents / 1200);
        const out = await play(64, 1.1);
        const delay = layer.delayMs / 1000;
        if (delay > 0.002) {
          delayed++;
          assert.equal(rms(out, 0, 0.05 + delay - 0.001), 0);
          const short = await play(64, delay / 2);
          assert.equal(rms(short, 0, 2), 0);
        }
        assert(rms(out, 0.12, 0.25) > 1e-5);
        const error = Math.abs(frequency(out, 20) - expected);
        peakError = Math.max(peakError, error);
        assert(error < 0.12, [n, second, error].join("/"));
        assert.equal(rms(out, 1.6, 1.99), 0);
      }
    } finally {
      d.close();
    }
  }
  assert.equal(seen.size, 100);
  t.diagnostic(JSON.stringify({ delayed, peakError }));
});

require("./m1-motion-audio.cjs")(signal, rms);
require("./k1-am-audio.cjs")(signal, rms);

if (process.env.SON_M1_BACKUP)
  test("M1 • render all playable selections in a local SON backup", async (t) => {
    const { readSetupFile } = require("../../lib/midi/setup-file.ts");
    const { m1Audition } = require("../../lib/midi/korg-m1.ts");
    const { auditionLayers } = require("../../lib/midi/device-profile.ts");
    const { m1 } = await readSetupFile(
      fs.readFileSync(process.env.SON_M1_BACKUP),
      true,
    );
    const totals = {
      banks: m1.length,
      selections: 0,
      parts: 0,
      checks: 0,
      partial: 0,
    };
    for (const lib of m1) {
      for (const [kind, items] of [
        ["program", lib.programs],
        ["combination", lib.combinations],
        ["kit", lib.global?.kits ?? []],
      ]) {
        for (let i = 0; i < items.length; i++) {
          const { parts, warnings } = m1Audition(lib, kind, i);
          if (warnings.length) totals.partial++;
          if (!parts.length) continue;
          totals.selections++;
          for (const profile of parts) {
            totals.parts++;
            const presses = auditionLayers(profile.layers);
            const last = presses.at(-1);
            assert(last);
            const out = await signal({
              seconds: 0.2 + last.offset + last.duration,
              loop: true,
              steady: true,
              sequence: (s) => {
                s.setProfiles([{ ...profile, port: 0, channel: 0 }]);
                for (const p of presses) {
                  const at = 0.05 + p.offset;
                  s.noteOn(0, p.note, p.velocity, at, 1);
                  s.noteOff(0, p.note, at + p.duration, 1);
                }
              },
            });
            for (const [n, p] of presses.entries()) {
              const at = 0.05 + p.offset;
              assert.ok(
                rms(out, at, at + p.duration) > 0.0000001,
                [kind, i, n].join("/"),
              );
              totals.checks++;
            }
          }
        }
      }
    }
    t.diagnostic(JSON.stringify(totals));
    assert.ok(totals.checks);
  });

if (process.env.SON_K1_FACTORY)
  for (const mode of ["patch", "sources"])
    test(`K1 • ${mode} • play every factory part, check the four attacks and cancel pending layers`, async (t) => {
      const { readSetupFile } = require("../../lib/midi/setup-file.ts");
      const { k1Parts } = require("../../lib/midi/kawai-k1.ts");
      const { auditionLayers } = require("../../lib/midi/device-profile.ts");
      const {
        k1: [lib],
      } = await readSetupFile(fs.readFileSync(process.env.SON_K1_FACTORY));
      const parts = [...lib.singles, ...lib.multis].flatMap((p) => {
        const { parts, missing } = k1Parts(lib, p, lib.channel, mode);
        assert.ok(parts.length);
        assert.deepEqual(missing, []);
        return parts.map((v) => ({ ...v.profile, port: 0, channel: 0 }));
      });
      let peak = 0;
      for (const part of parts) {
        const out = await signal({
          loop: mode === "sources",
          sequence: (s) => {
            s.setProfiles([part]);
            for (const { note, velocity, offset, duration } of auditionLayers(
              part.layers,
            )) {
              s.noteOn(0, note, velocity, 0.03 + offset, 11);
              s.noteOff(0, note, 0.03 + offset + duration, 11);
            }
          },
        });
        const [energy, max] = power(out, 0, 2);
        assert.ok(Number.isFinite(energy) && max > 0, part.name);
        peak = Math.max(peak, max);
      }
      const part = parts[7];
      const times = [0.1, 0.326, 0.58, 0.803];
      for (const [gate, n] of [
        [1, 4],
        [0.69, 3],
        [0.44, 2],
        [0.12, 1],
        [0, 0],
      ]) {
        const out = await signal({
          // Keep the 80 ms test burst at or above its recorded speed.
          // Playing it two octaves down would mask the next attack.
          originalPitch: 3600,
          sequence: (s) => {
            s.setProfiles([part]);
            s.noteOn(0, 65, 96, 0.1, 7);
            if (gate) s.noteOff(0, 65, 0.1 + gate, 7);
            else s.silenceTrack(7);
          },
        });
        for (const [i, at] of times.entries()) {
          assert.ok(
            rms(out, at - 0.009, at - 0.001) < 1e-7,
            "early hit at " + at,
          );
          assert.equal(
            rms(out, at, at + 0.012) > 0.001,
            i < n,
            "gate " + gate + " at " + at,
          );
        }
        assert.ok(rms(out, 0.99, 1.9) < 1e-7);
      }
      t.diagnostic(JSON.stringify({ parts: parts.length, peak }));
    });

function frequency([data], minCrossings = 50) {
  const crossings = [];
  for (let i = 22050; i < 44100; i++)
    if (data[i - 1] <= 0 && data[i] > 0) crossings.push(i);
  assert(crossings.length > minCrossings);
  return (44100 * (crossings.length - 1)) / (crossings.at(-1) - crossings[0]);
}

test("HR-16 • all 32 estimated Tune positions and physical pad retriggers", async () => {
  const { hrCents } = require("../../lib/midi/hr16.ts");
  const play = (hrTune, events = [0]) =>
    signal({
      steady: true,
      originalPitch: 3600,
      sequence(s) {
        const triggers = Array.from({ length: 16 }, (_, i) => ({
          note: 48 + i,
          gm: 36,
          hrPad: i,
          hrTune,
        }));
        s.setProfiles([{ port: 0, channel: 0, hr16Kit: 0, triggers }]);
        for (const [i, pad] of events.entries()) {
          const time = 0.1 + i * 0.15;
          s.noteOn(0, 48 + pad, i ? 1 : 127, time);
          s.noteOff(0, 48 + pad, time + 0.01);
        }
      },
    });
  for (let n = -16; n <= 15; n++) {
    const hz = frequency(await play(n));
    assert(
      Math.abs(hz - 221 * 2 ** (hrCents(n) / 1200)) < 0.1,
      "Tune " + n + " rendered " + hz + " Hz",
    );
  }
  const base = rms(await play(0));
  assert(base > 0.01);
  for (const pads of [
    [2, 4],
    [4, 3],
    [3, 2],
    [0, 0],
    [12, 12],
    [13, 13, 13],
  ])
    assert(rms(await play(0, pads)) < base * 0.02, "retrigger " + pads);
  for (const pads of [
    [0, 1],
    [4, 1],
    [13, 13],
    [13, 2, 13],
    [15, 3],
  ])
    assert(rms(await play(0, pads)) > base * 0.95, "independent " + pads);
});

test("K1 • measured source pitch, delay, sustain and release with no live output", async () => {
  const { k1Parts } = require("../../lib/midi/kawai-k1.ts");
  const source = {
    wave: 1,
    level: 100,
    keyTrack: true,
    fine: 50,
    coarse: 0,
    velocityLevel: 0,
    keyLevel: 0,
    velocityCurve: 1,
    delay: 39,
    attack: 25,
    decay: 25,
    sustain: 40,
    release: 40,
  };
  const play = (props = {}, gate = 1.1, damper = false) =>
    signal({
      sequence(s) {
        const {
          parts: [{ profile }],
        } = k1Parts(
          { channel: 0 },
          {
            number: 0,
            name: "probe",
            level: 100,
            poly: 1,
            keyCurve: 1,
            bend: 2,
            sources: [{ ...source, ...props }],
          },
          0,
          "sources",
        );
        s.setProfiles([{ ...profile, channel: 0, port: 0 }]);
        s.noteOn(0, 69, 90, 0.1, 7);
        if (damper) s.controlChange(0, 64, 127, 0.15);
        s.noteOff(0, 69, gate, 7);
        if (damper) s.controlChange(0, 64, 0, 1.1);
      },
    });
  const main = await play(),
    fixed = await play({ keyTrack: false, fixed: 81, fine: 0 });
  assert(Math.abs(frequency(main) - 440 * 2 ** (1 / 12)) < 0.1);
  assert(Math.abs(frequency(fixed) - 220) < 0.1);
  for (let wave = 1; wave <= 13; wave++) {
    const harmonic = await play({ wave, coarse: -12, fine: 0 });
    const hz = 220 * (wave === 13 ? 16 : wave);
    assert(
      Math.abs(frequency(harmonic) - hz) < 0.25,
      "harmonic of wave " + wave,
    );
  }
  assert.equal(rms(main, 0, 0.325), 0);
  assert(rms(main, 0.328, 0.334) < rms(main, 0.357, 0.365));
  const steady = rms(main, 0.5, 0.99);
  assert(steady > 0.001 && rms(main, 0.357, 0.365) > steady * 1.75);
  assert(rms(main, 1.12, 1.15) > steady * 0.2);
  assert.equal(rms(main, 1.45, 1.95), 0);
  assert.equal(rms(await play({}, 0.21), 0, 2), 0);
  assert(rms(await play({}, 0.21, true), 0.5, 0.99) > 0.001);
  for (const wave of [40, 234, 239]) {
    const noise = await play({ wave, fine: 0, coarse: -9 });
    assert(rms(noise, 0.4, 0.56) > 0.001);
    assert.equal(rms(noise, 0.85, 1.04) > 0.001, wave !== 234);
  }
});

if (process.env.SON_GS_PAIRS)
  test("archived part mixes and every enabled drum key render finite output", async (t) => {
    const { join, delimiter } = require("node:path");
    const { gsKitPart } = require("../../lib/midi/sound-canvas.ts");
    const { openSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
    let banks = 0,
      parts = 0,
      keys = 0,
      peak = 0;
    for (const folder of process.env.SON_GS_PAIRS.split(delimiter)) {
      for (const name of fs
        .readdirSync(folder)
        .filter((n) => n.endsWith(".in.SON"))) {
        const bytes = fs.readFileSync(join(folder, name));
        if (!bytes.includes(65)) continue;
        const doc = await openSonDocument(bytes);
        let setup;
        try {
          setup = doc.songData().soundCanvas;
        } finally {
          doc.close();
        }
        for (const library of setup?.libraries ?? []) {
          const available = library.parts.filter((p) => gsProfile(library, p));
          if (!available.length && !library.kits.length) continue;
          banks++;
          const out = await signal({
            sequence: (s) => {
              // Assign separate test lanes even to stacked parts; the file's
              // actual collisions are checked independently by the mapping tests.
              const choices = [
                ...available,
                ...library.kits.map((k) => gsKitPart(k, 9)),
              ];
              const profiles = choices.map((p, i) => ({
                ...gsProfile(library, p),
                port: i >> 4,
                channel: i & 15,
              }));
              s.setProfiles(profiles);
              profiles.forEach((p, i) => {
                const mix = p.gs.mix;
                s.setChannelMix(i, mix?.level ?? 100, mix?.pan || 64);
                if (i < available.length) {
                  parts++;
                  const key = p.gs.rhythm
                    ? p.triggers.find((t) => t.receive)?.note
                    : Math.max(mix?.low ?? 0, Math.min(mix?.high ?? 127, 60));
                  if (key == null) return;
                  const time = 0.04 + i * 0.022;
                  s.noteOn(i, key, 66, time, i);
                  s.noteOff(i, key, time + 0.07, i);
                } else {
                  const pads = p.triggers.filter(
                    (k) => k.receive !== false && k.level !== 0,
                  );
                  pads.forEach((pad, index) => {
                    keys++;
                    const time =
                      0.48 + (i - available.length) * 0.005 + 0.014 * index;
                    s.noteOn(i, pad.note, 60, time, i);
                    s.noteOff(i, pad.note, time + 0.012, i);
                  });
                }
              });
            },
          });
          const [rms, max] = power(out, 0, 2);
          assert.ok(Number.isFinite(rms) && Number.isFinite(max));
          peak = Math.max(peak, max);
        }
      }
    }
    assert.ok(banks && parts && keys && peak > 0);
    t.diagnostic(JSON.stringify({ banks, parts, keys, peak }));
  });

function routes() {
  const wave = { rate: 0, pitch: 0, filter: 0, amplitude: 0 };
  const off = { pitch: 0, cutoff: 0, amplitude: 0, lfo: [wave, wave] };
  return {
    cc: [16, 17],
    wheel: { ...off, lfo: [{ ...wave, pitch: 10 }, wave] },
    bend: { ...off, pitch: 2 },
    pressure: off,
    key: off,
    cc1: { ...off, pitch: 12 },
    cc2: { ...off, amplitude: -64 },
  };
}
test("modulation on held notes changes pitch at the right time, respecting filters and neutral pressure", async () => {
  const opts = { mix: { reverb: 0, chorus: 0 }, controls: routes() };
  const base = await signal(opts);
  const pressure = await signal({
    ...opts,
    before: (s) => s.channelPressure(0, 127, 0.02),
  });
  assert.equal(rms(difference(base, pressure), 0, 0.2), 0);
  const live = await signal({
    ...opts,
    before: (s) => {
      s.noteOn(0, 60, 94, 0.1, 4);
      s.controlChange(0, 1, 127, 0.117);
    },
    after: (s) => {
      assert.equal(s.vibrato.size, 1);
    },
  });
  const pair = await signal({
    ...opts,
    before: (s) => s.noteOn(0, 60, 94, 0.1, 4),
  });
  const d = difference(live, pair);
  assert.equal(rms(d, 0, 0.115), 0);
  assert.ok(rms(d, 0.126, 0.158) > 0.00005);
  const filtered = await signal({
    ...opts,
    before: (s) => {
      s.profiles.get(0).gs.pedals &= 127;
      s.controlChange(0, 1, 127, 0.04);
    },
  });
  assert.equal(rms(difference(base, filtered), 0, 0.2), 0);
  const cc1 = await signal({
    ...opts,
    before: (s) => s.controlChange(0, 16, 127, 0.02),
  });
  assert.ok(rms(difference(base, cc1), 0.1, 0.14) > 0.01);
  const cc2 = await signal({
    ...opts,
    before: (s) => s.controlChange(0, 17, 127, 0.02),
  });
  assert.ok(rms(cc2, 0.1, 0.14) < 1e-7);
});

test("U-20 • internal timbres, switched attacks and independent MIDI receivers", async (t) => {
  const { timbreLayers } = require("../../lib/midi/roland-u20.ts");
  const base = {
    number: 0,
    media: 0,
    tone: 5,
    level: 127,
    name: "Probe",
    coarse: 0,
    fine: 0,
    velocitySensitivity: 0,
    pressureSensitivity: 0,
    adsr: [8, 8, 8, 8],
  };
  const part = {
    low: 0,
    high: 127,
    minVelocity: 1,
    maxVelocity: 127,
    receivePan: true,
    receiveVolume: true,
    receiveHold: true,
    pan: 7,
    level: 127,
  };
  const set = (s, layers, keep = false) =>
    s.setProfiles([{ channel: 0, port: 0, layers }], keep);
  const play = (tone = {}, options = {}, velocity = 104, run) =>
    signal({
      steady: true,
      sequence(s) {
        const layers = timbreLayers(
          { ...base, ...tone },
          { ...part, ...options },
        );
        set(s, layers);
        if (run) run(s, layers);
        else s.noteOn(0, 60, velocity, 0.1, 3);
      },
    });
  const middle = rms(await play());
  const blend = await play({ tone: 1 });
  assert(Math.abs(rms(blend) - middle) < 1e-5);
  assert(rms(await play({ velocitySensitivity: 7 }, {}, 20)) < middle * 0.3);
  assert(rms(await play({ velocitySensitivity: -7 }, {}, 20)) > middle);
  assert.equal(rms(await play({}, {}, 1)), rms(await play({}, {}, 127)));
  const fade = (s) => {
    s.noteOn(0, 60, 104, 0.1, 3);
    s.channelPressure(0, 127, 0.3);
  };
  assert(
    rms(await play({ pressureSensitivity: -7 }, {}, 104, fade)) < middle * 0.52,
  );
  assert(
    rms(await play({ pressureSensitivity: 7 }, {}, 104, fade)) > middle * 1.48,
  );
  const cc = (s) => {
    s.controlChange(0, 7, 0, 0.5);
    s.controlChange(0, 10, 127, 0.6);
    s.controlChange(0, 7, 127, 0.7);
    s.noteOn(0, 60, 108, 0.1, 4);
  };
  const follow = await play({}, {}, 104, cc);
  const keep = await play(
    {},
    { receiveVolume: false, receivePan: false },
    104,
    cc,
  );
  assert(rms(follow, 0.15, 0.4) > middle * 0.98);
  assert(rms(follow, 0.56, 0.66) < 1e-5);
  assert(rms([follow[1]], 0.8, 1) > middle * 0.96);
  assert(rms([follow[0]], 0.8, 1) < 1e-6);
  assert(rms(keep, 0.56, 0.66) > middle * 0.98);
  assert(rms([keep[0]], 0.8, 1) > middle * 0.69);
  const stack = await play({}, {}, 104, (s, layers) => {
    const locked = timbreLayers(base, {
      ...part,
      pan: 0,
      receiveVolume: false,
      receivePan: false,
    });
    set(s, [...layers, ...locked]);
    s.noteOn(0, 60, 108, 0.1, 3);
    s.controlChange(0, 10, 127, 0.3);
    s.controlChange(0, 7, 0, 0.5);
  });
  assert(rms([stack[0]], 0.6, 0.8) > middle * 0.96);
  assert(rms([stack[1]], 0.35, 0.45) > middle * 0.96);
  assert(rms([stack[1]], 0.6, 0.8) < 1e-5);
  const hold = (s) => {
    s.noteOn(0, 60, 100, 0.1);
    s.controlChange(0, 64, 127, 0.22);
    s.noteOff(0, 60, 0.3);
  };
  assert(rms(await play({}, {}, 100, hold)) > middle * 0.96);
  assert.equal(rms(await play({}, { receiveHold: false }, 100, hold)), 0);
  const off = (s) => {
    s.noteOn(0, 60, 104, 0.1);
    s.noteOff(0, 60, 0.4);
  };
  const lon = await play({ adsr: [1, 8, 12, 1] }, {}, 104, off);
  const cut = await play({ adsr: [15, 8, 12, 15] }, {}, 104, off);
  assert(rms(lon, 0.1, 0.108) < rms(cut, 0.1, 0.108) * 0.5);
  assert.equal(rms(cut, 0.42, 0.75), 0);
  assert(rms(lon, 0.42, 0.6) > middle * 0.15);
  const slow = await play({ tone: 28 }, {}, 99),
    fast = await play({ tone: 28 }, {}, 100);
  assert(rms(slow, 0.1, 0.109) < rms(fast, 0.1, 0.109) * 0.4);
  assert(
    Math.abs(frequency(await play({ fine: 50 })) - 221 * 2 ** (50 / 1200)) <
      0.1,
  );
  let attacks = 0,
    layers = 0;
  // The rhythm waveform deliberately leaves MIDI key 60 empty.
  assert.equal(rms(await play({ tone: 128 })), 0);
  for (let tone = 1; tone <= 128; tone++) {
    const data = await play({ tone, detune: 10 }, {}, 100, (s) => {
      const key = tone === 128 ? 36 : 60;
      s.noteOn(0, key, 76, 0.1);
      s.noteOn(0, key, 112, 0.7);
      attacks += 2;
      layers += s.voices[0].size;
    });
    assert(
      rms(data, 0.115, 0.16) > 0.0001 && rms(data, 0.805, 0.86) > 0.0001,
      "tone " + tone,
    );
  }
  t.diagnostic(JSON.stringify({ attacks, layers }));
});
// Keep pitch fixed at 55 Hz. The 200 ms window contains 11 full cycles.
// Only measurements of the locally synthesized signal are used here.
test("K1 • 26 distinct basic wave shapes at three sample rates", async (t) => {
  const { k1Wave, k1Oscillator } = require("../../lib/midi/k1-voice.ts");
  const profiles = [];
  const tones = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 15, 17, 23, 29, 39, 53, 77, 99, 121,
  ];
  let peak = 0;
  for (const rate of [44100, 48000, 96000]) {
    const size = rate / 5;
    const seen = new Set();
    for (let wave = 14; wave <= 39; wave++) {
      const ctx = new OfflineAudioContext(1, size, rate);
      const node = k1Wave(ctx, { wave, oscillator: k1Oscillator(wave) }, 33, 0);
      node.connect(ctx.destination);
      node.start(0);
      const x = (await ctx.startRendering()).getChannelData(0);
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      const harmonics = tones.map((h) => {
        let real = 0,
          imag = 0;
        for (let j = 0; j < size; j++) {
          const phi = (j * 2 * Math.PI * 11 * h) / size;
          real += Math.cos(phi) * x[j];
          imag += Math.sin(phi) * x[j];
        }
        return (Math.hypot(real, imag) * 2) / size;
      });
      const [one, two, three] = harmonics;
      assert(one > 0.01 && three > 0, String(wave));
      if (wave >= 33 && wave !== 38)
        assert(two < 0.0001 && harmonics[3] < 0.0001);
      if ([16, 20, 24].includes(wave)) assert(two > one);
      if (wave === 14) assert(two < 0.4 * one);
      if (wave === 31) assert(harmonics.at(-1) > 0.05 * one);
      const ratios = harmonics.map((n) => n / one);
      if (rate === 44100) profiles.push(ratios);
      else
        ratios.forEach((v, i) =>
          assert(Math.abs(v - profiles[wave - 14][i]) < 0.006),
        );
      seen.add(ratios.map((v) => v.toFixed(2)).join(","));
      // Optional comparison against the printed K1/K1m Wave List.
      if (rate === 48000 && process.env.SON_K1_PLOTS) {
        const { join } = require("node:path");
        fs.writeFileSync(
          join(process.env.SON_K1_PLOTS, "v" + wave + ".raw"),
          Buffer.from(x.buffer, x.byteOffset, x.byteLength),
          { flag: "wx" },
        );
      }
    }
    assert.equal(seen.size, 26);
  }
  assert(peak <= 1.01);
  t.diagnostic(JSON.stringify({ peak, shapes: profiles.length }));
});
