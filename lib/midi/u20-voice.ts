import type { Timbre, U20Part } from "./roland-u20";
import type { VoiceLayer } from "./device-profile";

/** The part controls can differ even on two layers receiving one MIDI key. */
export interface U20Mix {
  level: number;
  pan: number;
  receiveVolume: boolean;
  receivePan: boolean;
  pressure?: number | null;
}
export interface U20Voice {
  mix: U20Mix;
  level: number;
  velocity?: number | null;
  crossfade?: "soft" | "hard";
  envelope?: {
    attack: number;
    decay: number;
    sustain: number;
    release: number;
  };
}

// Roland U-20 preset tone list, pp. 166–168. A Detune Depth on a
// Single has no effect. The speed/level curves below are estimates.
const detuned = new Set([
  6, 8, 10, 13, 15, 17, 19, 22, 25, 32, 34, 36, 38, 42, 44, 48, 50, 52, 71, 73,
  75, 77, 82, 89, 94,
]);
const octave = new Set([27, 64, 65, 68, 69, 90]);
const switched = new Set([28, 29, 39, 40, 45, 46]);
const mixed = new Set([1, 2, 3, 4, 11, 20, 53, 54, 61]);

export function u20Structure({ media, tone }: Timbre) {
  if (media) return "Card";
  if (detuned.has(tone)) return "Detune";
  if (switched.has(tone)) return "Velocity switch";
  if (octave.has(tone)) return "Octave";
  if (mixed.has(tone)) return "Velocity mix";
  return "Tone";
}

/** Timbre offsets encode ±7 with 8 at the center and 0 reserved. */
export function u20Offset(value: number) {
  return value >= 1 && value <= 15 ? value - 8 : 0;
}
export function u20Velocity(
  sensitivity: number | null | undefined,
  velocity: number,
) {
  const x = Math.min(1, velocity / 127);
  if (sensitivity == null) return x;
  const amount = Math.abs(sensitivity) / 7;
  return (
    0.75 * (1 - amount) + amount * (sensitivity >= 0 ? x : 1 - x + 1 / 127)
  );
}
function envelope(t: Timbre, slow = false) {
  const [a, d, s, r] = [0, 1, 2, 3].map((i) => u20Offset(t.adsr?.[i]));
  if (!slow && !a && !d && !s && !r) return;
  const pad =
    !t.media &&
    ((t.tone >= 62 && t.tone <= 69) || (t.tone >= 95 && t.tone <= 100));
  return {
    attack: (slow ? 0.12 : pad ? 0.04 : 0.008) * 2 ** (-a / 2),
    decay: (pad ? 0.36 : 0.18) * 2 ** (-d / 2),
    sustain: Math.max(0.05, Math.min(1, 0.74 + s * 0.07)),
    release: (pad ? 0.18 : 0.065) * 2 ** (-r / 2),
  };
}
export function u20Gain(
  gain: AudioParam,
  shape: NonNullable<U20Voice["envelope"]>,
  at: number,
  peak: number,
) {
  gain.cancelScheduledValues(at);
  gain.setValueAtTime(0, at);
  gain.setTargetAtTime(peak, at, shape.attack / 5);
  gain.setTargetAtTime(
    peak * shape.sustain,
    at + shape.attack,
    shape.decay / 5,
  );
}

export function timbreVoice(t: Timbre, pan: number, part?: U20Part): U20Voice {
  return {
    mix: {
      level: part?.level ?? 127,
      pan,
      receiveVolume: part?.receiveVolume ?? true,
      receivePan: part?.receivePan ?? true,
      pressure: t.pressureSensitivity,
    },
    level: t.level,
    velocity: t.velocitySensitivity,
    envelope: envelope(t),
  };
}

/** Keep both layers under one source strike. Gate, hold, bend and later
 * controller changes continue to address the original key and part. */
export function u20Layers(
  t: Timbre,
  layer: VoiceLayer,
  gm: number,
): VoiceLayer[] {
  const voice = layer.u20!;
  const plain = { ...layer, gm };
  if (t.media) return [plain];
  const pair = (other: Partial<VoiceLayer>) => [
    { ...plain, u20: { ...voice, level: voice.level * 0.62 } },
    { ...plain, ...other, u20: { ...voice, level: voice.level * 0.38 } },
  ];
  if (detuned.has(t.tone) && t.detune > 0)
    return pair({ cents: layer.cents + t.detune * 2 });
  if (octave.has(t.tone)) return pair({ shift: layer.shift - 12 });
  if (t.tone === 96) return pair({ gm: 10 });
  if (t.tone === 107) return pair({ gm: 48 });
  if (mixed.has(t.tone)) {
    // Approximate the harder waveform with a brighter GM neighbour.
    const hard: Record<number, number> = {
      1: 1,
      2: 1,
      3: 2,
      4: 3,
      11: 5,
      20: 12,
      53: 33,
      54: 39,
      61: 39,
    };
    return [
      { ...plain, u20: { ...voice, crossfade: "soft" } },
      { ...plain, gm: hard[t.tone], u20: { ...voice, crossfade: "hard" } },
    ];
  }
  if (switched.has(t.tone)) {
    const slow = t.tone === 28 || t.tone === 40 || t.tone === 46;
    const soft = {
      ...plain,
      gm: t.tone === 29 ? 28 : gm,
      u20: slow ? { ...voice, envelope: envelope(t, true) } : voice,
      maxVelocity: Math.min(99, layer.maxVelocity),
    };
    const hard = {
      ...plain,
      gm: t.tone === 39 || t.tone === 45 ? 37 : gm,
      minVelocity: Math.max(100, layer.minVelocity),
    };
    return [soft, hard].filter((l) => l.minVelocity <= l.maxVelocity);
  }
  return [plain];
}
