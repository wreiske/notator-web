/** Per-source controls for the opt-in K1 browser rendering.
 * Envelope times are in seconds. All oscillator shapes are synthesized. */
export interface K1Voice {
  source: number;
  wave: number;
  /** Each Single in a Multi gets its own two AM pairs, even if repeated. */
  am?: { pair: number; modulator: number; carrier: number; depth: number };
  oscillator?: OscillatorType | "noise";
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  keyCurve: number;
  keyLevel: number;
  velocityLevel: number;
  velocityCurve: number;
}

/** Smooth listening estimate between the shortest de-click ramp and
 * the measured 164 s full decay on a K1m. See docs/device-setup.md.
 * Keep a finite release budget so dense parts cannot leave hundreds
 * of sample nodes decaying for minutes. This is a preview, not a ROM. */
export function k1EnvelopeTime(value: number) {
  const n = Math.max(0, Math.min(100, value));
  return 0.003 * (164 / 0.003) ** (n / 100);
}

export function k1Oscillator(wave: number): K1Voice["oscillator"] {
  if (wave === 40 || wave === 234 || wave === 239) return "noise";
  if (wave < 1 || wave > 40) return;
  if (wave <= 13) return "sine";
  if (wave >= 33 && wave <= 37) return "square";
  if (wave === 39) return "triangle";
  return "sawtooth";
}

// Estimates from the time and spectrum plots on pp. 2–3 of the K1/K1m
// Wave List. Each row sets the slope, roll-off scale and curvature of a
// smooth harmonic envelope. No device samples are required. Some saw
// variants have a second or third harmonic stronger than the fundamental.
const envelopes: readonly [number, number, number][] = [
  // Saw 1–19 (waves 14–32)
  [-1.25, 3.5, 1.5],
  [-0.7, 2.5, 1.5],
  [0.9, 1.5, 1.5],
  [-1, 5.5, 2],
  [0.85, 1.5, 1],
  [-0.45, 4, 0.8],
  [0.9, 2, 1],
  [-0.7, 8, 0.8],
  [-0.95, 17.5, 0.8],
  [-1.55, 190, 0.8],
  [1, 2, 0.8],
  [-0.9, 38, 0.8],
  [0.55, 3.5, 0.8],
  [0.4, 5, 0.8],
  [0.25, 8.5, 0.8],
  [-1, 96, 3],
  [-0.4, 80, 1.5],
  [-0.05, 84, 2],
  [-1, 1000, 0.8],
  // Square 1–5 (33–37), inverse saw and triangle
  [-0.6, 3.5, 1],
  [-0.5, 4.5, 0.8],
  [-0.75, 11.5, 0.8],
  [-0.85, 26, 0.8],
  [-1, Infinity, 1],
  [-1, 100, 1.5],
  [-1.55, 4, 2],
];

const banks = new WeakMap<BaseAudioContext, Map<number, PeriodicWave>>();

// Web Audio normalizes the wave and limits its bandwidth as pitch changes.
// Retain the primitive oscillator for contexts without custom wave support.
function applySpectrum(
  ctx: BaseAudioContext,
  node: OscillatorNode,
  wave: number,
) {
  const envelope = envelopes[wave - 14];
  if (!envelope || !ctx.createPeriodicWave || !node.setPeriodicWave) return false;
  let bank = banks.get(ctx);
  if (!bank) {
    bank = new Map();
    banks.set(ctx, bank);
  }
  let periodic = bank.get(wave);
  if (!periodic) {
    const [slope, scale, shape] = envelope;
    const stride = wave >= 33 && wave !== 38 ? 2 : 1;
    const imag = new Float32Array(129);
    for (let h = 1; h < imag.length; h += stride) {
      imag[h] = h ** slope * Math.exp(-(((h - 1) / scale) ** shape));
    }
    periodic = ctx.createPeriodicWave(new Float32Array(imag.length), imag);
    bank.set(wave, periodic);
  }
  node.setPeriodicWave(periodic);
  return true;
}

function response(x: number, amount: number) {
  // Zero sensitivity keeps full level even on quiet strikes. A negative
  // depth makes the soft end of the curve the loud end of the sound.
  return 1 - (Math.abs(amount) / 50) * (amount < 0 ? x : 1 - x);
}

function velocityShape(x: number, curve: number): number {
  // Approximate the response shapes in D-7. These functions don't try
  // to reproduce the original converter's discrete velocity steps.
  switch (curve) {
    case 2:
      return Math.sqrt(x);
    case 3:
      return x * x;
    case 4:
      return x * x * x;
    case 5:
      return Math.max(0, 2 * x - 1);
    case 6:
      return x * x * (3 - 2 * x);
    case 7:
      return Math.round(x * 4) / 4;
    case 8:
      return x >= 0.5 ? 1 : 0;
    default:
      return x;
  }
}

export function k1Gain(voice: K1Voice, key: number, velocity: number) {
  const x = Math.min(127, Math.max(0, velocity)) / 127;
  // C1..C6 in Kawai's C-2 = 0 system. Curve 4 narrows the range
  // and 5 changes side between F3 and F#3. Interpolate the other curves.
  const k =
    voice.keyCurve === 5
      ? +(key >= 66)
      : Math.min(
          1,
          Math.max(0, voice.keyCurve === 4 ? (key - 54) / 24 : (key - 36) / 60),
        );
  return (
    response(velocityShape(x, voice.velocityCurve), voice.velocityLevel) *
    response(k, voice.keyLevel)
  );
}

/** Own the existing per-strike gain, including the envelope-pool path.
 * setTargetAtTime leaves a partially risen attack intact on early key-up
 * in browsers without cancelAndHoldAtTime. */
export function shapeK1Gain(
  gain: AudioParam,
  voice: K1Voice,
  at: number,
  peak: number,
) {
  if (voice.wave === 38) peak = -peak;
  gain.cancelScheduledValues(at);
  gain.setValueAtTime(0, at);
  gain.setTargetAtTime(peak, at, voice.attack / 5);
  gain.setTargetAtTime(
    peak * voice.sustain,
    at + voice.attack,
    voice.decay / 5,
  );
}

// Generated locally. A source node is single-use, but all strikes on
// this audio context can share the same short white-noise buffer.
const noise = new WeakMap<BaseAudioContext, AudioBuffer>();

export function k1Wave(
  ctx: BaseAudioContext,
  voice: K1Voice,
  key: number,
  when: number,
): OscillatorNode | AudioBufferSourceNode {
  if (voice.oscillator === "noise") {
    let buffer = noise.get(ctx);
    if (!buffer) {
      buffer = ctx.createBuffer(
        1,
        Math.round(ctx.sampleRate / 2),
        ctx.sampleRate,
      );
      const samples = buffer.getChannelData(0);
      let state = 4321;
      for (let i = 0; i < samples.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        samples[i] = state / 2147483648 - 1;
      }
      noise.set(ctx, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = voice.wave !== 234;
    source.playbackRate.setValueAtTime(2 ** ((key - 60) / 12), when);
    return source;
  }
  const source = ctx.createOscillator();
  if (!applySpectrum(ctx, source, voice.wave))
    source.type = voice.oscillator ?? "sine";
  // Wave 13 is the 16th harmonic. The first twelve are consecutive.
  const harmonic = voice.wave === 13 ? 16 : voice.wave <= 12 ? voice.wave : 1;
  source.frequency.setValueAtTime(
    440 * harmonic * 2 ** ((key - 69) / 12),
    when,
  );
  return source;
}
