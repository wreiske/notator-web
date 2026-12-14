// Separate audio test from the Atari MIDI digests. A pair of sines has
// measurable components at both the sum and difference of their pitches.
const test = require("node:test");
const assert = require("node:assert/strict");
const { k1Parts } = require("../../lib/midi/kawai-k1.ts");

function amplitude([left], hz, start = 0.5, span = 0.5) {
  let real = 0,
    imaginary = 0;
  const first = Math.round(start * 44100);
  const length = Math.round(span * 44100);
  for (let i = 0; i < length; i++) {
    const angle = (2 * Math.PI * i * hz) / 44100;
    real += left[first + i] * Math.cos(angle);
    imaginary += left[first + i] * Math.sin(angle);
  }
  return (2 * Math.hypot(real, imaginary)) / length;
}

module.exports = (signal, rms) => {
  const source = {
    level: 100,
    keyTrack: true,
    fine: 0,
    coarse: 0,
    velocityLevel: 0,
    keyLevel: 0,
    velocityCurve: 1,
    delay: 0,
    attack: 0,
    decay: 0,
    sustain: 100,
    release: 22,
  };
  const play = ({
    mode = 1,
    pair = 0,
    a,
    b,
    isolate,
    events,
    ...options
  } = {}) =>
    signal({
      steady: true,
      ...options,
      sequence(s) {
        const single = {
          level: 100,
          number: 0,
          name: "Pair",
          keyCurve: 1,
          poly: 1,
          bend: 2,
          modulation: pair ? [0, mode] : [mode, 0],
          sources: [
            ...(pair ? [{ muted: true }, { muted: true }] : []),
            { ...source, wave: 1, ...a },
            { ...source, wave: 4, ...b },
          ],
        };
        const { profile } = k1Parts({ channel: 0 }, single, 0, "sources")
          .parts[0];
        if (isolate !== undefined) profile.layers = [profile.layers[isolate]];
        s.setProfiles([{ ...profile, channel: 0, port: 0 }]);
        if (events) return events(s);
        s.noteOn(0, 57, 100, 0.1, 3);
        s.noteOff(0, 57, 1.1, 3);
      },
    });
  test("K1 • independent AM direction, level and solo for both source pairs", async () => {
    for (const pair of [0, 1]) {
      for (const mode of [0, 1, 2]) {
        const out = await play({ mode, pair });
        const tones = [220, 880, 660, 1100].map((hz) => amplitude(out, hz));
        const [carrier, mod] = mode === 2 ? [tones[1], tones[0]] : tones;
        assert(carrier > 0.005);
        if (!mode) {
          assert(mod > 0.005 && tones[2] + tones[3] < 1e-5);
        } else {
          assert(mod < 1e-5);
          for (const f of tones.slice(2))
            assert(Math.abs(f / carrier - 0.5) < 0.002);
        }
        assert.equal(rms(out, 1.2, 1.99), 0);
      }
      for (const isolate of [0, 1]) {
        const out = await play({ pair, isolate });
        assert(amplitude(out, isolate ? 880 : 220) > 0.005);
        assert(amplitude(out, isolate ? 220 : 880) < 1e-5);
        assert(amplitude(out, 660) + amplitude(out, 1100) < 1e-5);
      }
    }
    const quiet = await play({ b: { level: 20, delay: 39 } });
    assert(amplitude(quiet, 660, 0.17, 0.1) < 1e-5);
    assert(
      Math.abs(amplitude(quiet, 660) / amplitude(quiet, 220) - 0.1) < 0.001,
    );
    const short = await play({ b: { sustain: 0, decay: 30 } });
    assert(amplitude(short, 220) > 0.005 && amplitude(short, 660) < 1e-5);
  });

  test("K1 • no cross-key sidebands, gated delays or stuck sample envelopes", async () => {
    const chord = await play({
      events(s) {
        s.noteOn(0, 57, 100, 0.1, 3);
        s.noteOn(0, 69, 100, 0.2, 3);
        s.noteOff(0, 57, 1.1, 3);
        s.noteOff(0, 69, 1.6, 3);
      },
    });
    // Mixing modulator buses across strikes would produce 1540 and 1980 Hz.
    for (const hz of [220, 440, 660, 1100, 1320, 2200])
      assert(amplitude(chord, hz) > 0.002);
    for (const hz of [880, 1540, 1760, 1980])
      assert(amplitude(chord, hz) < 1e-5);
    assert(amplitude(chord, 1100, 1.3, 0.2) < 1e-5);
    assert(amplitude(chord, 2200, 1.3, 0.2) > 0.002);
    const early = await play({
      a: { delay: 55 },
      events(s) {
        s.noteOn(0, 57, 100, 0.1, 3);
        s.noteOff(0, 57, 0.2, 3);
      },
    });
    assert.equal(rms(early, 0, 1.99), 0);
    for (const mode of [1, 2]) {
      const out = await play({
        mode,
        a: { wave: 97 },
        originalPitch: 5700,
        events(s) {
          s.noteOn(0, 57, 100, 0.1, 3);
          s.controlChange(0, 64, 127, 0.15);
          s.noteOff(0, 57, 0.3, 3);
          s.controlChange(0, 64, 0, 1.1);
        },
      });
      assert(amplitude(out, mode === 1 ? 221 : 880) > 0.005);
      assert(amplitude(out, 1101) > 0.002);
      assert.equal(rms(out, 1.2, 1.99), 0);
    }
  });
};
