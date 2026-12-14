// Run via gs-audio.cjs. Measure the synth independently of the MIDI
// capture, using its repeatable 221 Hz test sample instead of M1 PCM.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { input, program } = require("./korg-voices321.cjs");
const motion = require("./korg-motion-voices321.cjs");

async function instrument(edit) {
  const sample = await input(52, 1, () => {
    const d = program(1);
    d[10] = 0;
    d[32] = 4;
    d.set([99, 60, 0, 0, 0, 0, 0], 71);
    d.set([99, 60, 0, 0, 0, 0, 0, 99, 0, 99, 0, 99, 75], 86);
    edit(d);
    return d;
  });
  const doc = await openSonDocument(sample.bytes);
  try {
    return sample.profiles(doc.songData())[0];
  } finally {
    doc.close();
  }
}
function hz([data], start, end) {
  const a = [];
  for (let i = Math.floor(44100 * start); i < 44100 * end; i++)
    if (data[i - 1] <= 0 && data[i] > 0) a.push(i);
  assert(a.length > 9, "silent or too few cycles");
  return (44100 * (a.length - 1)) / (a.at(-1) - a[0]);
}

module.exports = (signal, rms) => {
  const play = (profile, extra, velocity = 64) =>
    signal({
      steady: true,
      loop: true,
      seconds: 1.6,
      sequence(synth) {
        synth.setProfiles([profile]);
        synth.noteOn(0, 60, velocity, 0.05);
        extra?.(synth);
        synth.noteOff(0, 60, 1.15);
      },
    });
  test("M1 motion • pitch envelope, aftertouch and wheel add independently until key up", async (t) => {
    const p = await instrument((d) => {
      d.set([99, 99, 99, 0, 0, -99, 0, 0], 63);
      d[27] = -12;
    });
    const out = await play(p, (s) => {
      s.channelPressure(0, 127, 0.35);
      s.pitchWheel(0, 4096, 0.6);
      s.controlChange(0, 121, 0, 0.85);
    });
    const expected = [442, 221, 221 * 2 ** (2 / 12), 442, 110.5];
    const heard = [0.11, 0.38, 0.63, 0.91, 1.2].map((t) =>
      hz(out, t, t + 0.18),
    );
    t.diagnostic(JSON.stringify({ expected, heard }));
    for (const [i, x] of expected.entries())
      assert(Math.abs(heard[i] - x) < 0.12);
  });

  test("M1 motion • two layers receive opposite pressure, no default lift and no effect on earlier notes", async (t) => {
    const layers = [];
    for (const [i, a] of [-99, 99].entries()) {
      const p = await instrument((d) => {
        d[31] = a;
      });
      layers.push({ ...p.layers[0], pan: i ? 127 : 1 });
    }
    const out = await play(
      { channel: 0, port: 0, name: "Opposite", layers },
      (s) => {
        s.channelPressure(0, 127, 0.44);
        s.channelPressure(0, 0, 0.82);
      },
    );
    const ratios = out.map((x) => {
      const y = [x, x];
      const before = rms(y, 0.1, 0.4);
      assert(before > 1e-4);
      assert(Math.abs(rms(y, 0.84, 1.14) / before - 1) < 0.02);
      return rms(y, 0.48, 0.78) / before;
    });
    t.diagnostic(JSON.stringify({ ratios }));
    assert(ratios[0] < 0.03 && Math.abs(2 - ratios[1]) < 0.03);
  });

  test("M1 motion • filter pressure and joystick sweep attenuate a held note then restore it", async () => {
    for (const [index, change] of [
      [29, (s) => s.channelPressure(0, 127, 0.44)],
      [33, (s) => s.pitchWheel(0, 8191, 0.44)],
    ]) {
      const out = await play(
        await instrument((d) => {
          d[32] = 0;
          d[71] = 64;
          d[index] = -99;
        }),
        (s) => {
          change(s);
          s.controlChange(0, 121, 0, 0.82);
        },
      );
      const before = rms(out, 0.1, 0.4);
      const held = rms(out, 0.64, 0.78);
      // 0 dB Q, 221 Hz probe. Check the predicted attenuation at the
      // 42 Hz floor and the transient on both edges of the sweep.
      const response = (cutoff) => {
        const r =
          Math.tan((Math.PI * 221) / 44100) /
          Math.tan((Math.PI * cutoff) / 44100);
        return 1 / Math.hypot(1 - r * r, r);
      };
      const ratio = response(42) / response(42 * 2 ** (64 / 11));
      assert(
        before > 1e-4 && Math.abs(held / before - ratio) < 0.001,
        [index, before, held, ratio].join("/"),
      );
      assert(out.every((ch) => ch.every((v) => Math.abs(v) < before * 2.2)));
      assert(Math.abs(rms(out, 0.9, 1.13) / before - 1) < 0.02);
    }
  });

  test("M1 motion • overlapping keys, pitch and filter generators on all four waves, both key sync settings", async (t) => {
    let peak = 0,
      worst = -1,
      strikes = 0,
      sources = 0;
    for (let n = 0; n < 64; n++) {
      const sample = await motion.input(n, 1);
      const doc = await openSonDocument(sample.bytes);
      try {
        const [profile] = sample.profiles(doc.songData());
        const out = await play(profile, (s) => {
          s.controlChange(0, 1, 127, 0.14);
          s.controlChange(0, 2, 127, 0.17);
          s.channelPressure(0, 62, 0.19);
          s.noteOn(0, 66, 100, 0.22);
          s.pitchWheel(0, -4096, 0.3);
          sources += s.voices[0].size;
          s.noteOff(0, 66, 0.41);
          s.controlChange(0, 121, 0, 0.5);
          strikes += 2;
        });
        assert(
          out.every((ch) => ch.every(Number.isFinite)),
          String(n),
        );
        for (const ch of out)
          for (const value of ch)
            if (Math.abs(value) > peak) {
              peak = Math.abs(value);
              worst = n;
            }
        assert(rms(out, 0.06, 0.42) > 0, String(n));
      } finally {
        doc.close();
      }
    }
    t.diagnostic(JSON.stringify({ strikes, sources, peak, worst }));
    assert.equal(sources, 228);
    assert(peak < 1);
  });
};
