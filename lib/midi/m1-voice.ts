// M1 owner's manual, program table 1. Numeric parameter values are saved
// data. The conversion curves to seconds, gain and Hz are approximations.
export interface M1Oscillator {
  interval: number;
  detune: number;
  delay: number;
  level: number;
  velocity: number;
  center: number;
  keyTrack: number;
  timeKey: number;
  timeVelocity: number;
  keyMask: number;
  velocityMask: number;
  amp: [number, number, number, number, number, number, number];
  pitch?:
    [number, number, number, number, number, number, number, number] | null;
  cutoff: number;
  filterCenter: number;
  filterTrack: number;
  intensity: number;
  filterVelocity: number;
  filterTimeKey?: number;
  filterTimeVelocity?: number;
  filterKeyMask?: number;
  filterVelocityMask?: number;
  filter: [number, number, number, number, number, number, number, number];
}

export type M1Generator = [number, number, number, number];
export interface M1Modulation {
  pitch: M1Generator;
  filter: M1Generator;
  pressure: [number, number, number, number, number];
  joystick: [number, number, number, number, number];
}

export interface M1Source {
  settings: M1Oscillator;
  modulation?: M1Modulation;
  number: number;
  hold: boolean;
  attack: number;
}

const clip = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const time = (n: number) => 0.002 * 2 ** (n / 9);

export const m1DelayMs = (n: number) => Math.round(1000 * (time(n) - time(0)));

function polarity(mask: number, stage: number) {
  if (!(mask & (1 << stage))) return 0;
  return mask & (16 << stage) ? -1 : 1;
}
function duration(n: number, rate: number) {
  return clip(time(n) * 2 ** (-2 * rate), 0.002, 8);
}
export function m1Times(
  o: M1Oscillator,
  key: number,
  velocity: number,
  filter = false,
) {
  const center = filter ? o.filterCenter : o.center;
  const keyAmount = filter ? (o.filterTimeKey ?? 0) : o.timeKey;
  const velocityAmount = filter ? (o.filterTimeVelocity ?? 0) : o.timeVelocity;
  const keyMask = filter ? (o.filterKeyMask ?? 0) : o.keyMask;
  const velocityMask = filter ? (o.filterVelocityMask ?? 0) : o.velocityMask;
  const eg = filter ? o.filter : o.amp;
  const distance = (clip((key - center) / 60, -1, 1) * keyAmount) / 99;
  const strike = (((velocity - 64) / 63) * velocityAmount) / 99;
  return [0, 1, 2, 3].map((i) => {
    const rate =
      polarity(keyMask, i) * distance + polarity(velocityMask, i) * strike;
    return duration(eg[2 * i], rate);
  });
}

export function m1Source(
  settings: M1Oscillator,
  number: number,
  hold: boolean,
  modulation?: M1Modulation | null,
): M1Source {
  return {
    settings,
    number,
    hold,
    attack: time(settings.amp[0]),
    modulation: modulation ?? undefined,
  };
}

/** Add a separate pitch signal so MIDI bend, tuning and aftertouch can
 * change during an envelope without replacing its ramps. */
export function m1Pitch(
  ctx: AudioContext,
  detune: AudioParam | undefined,
  o: M1Oscillator,
  velocity: number,
  at: number,
) {
  const eg = o.pitch;
  if (!eg || !(eg[0] || eg[2] || eg[5]) || !detune || !ctx.createConstantSource)
    return;
  const v = (velocity - 64) / 63;
  const rate = (v * eg[6]) / 99;
  const cents = (n: number) =>
    1200 * clip((n * (1 + (v * eg[7]) / 99)) / 99, -1, 1);
  const start = cents(eg[0]),
    peak = cents(eg[2]);
  const attack = duration(eg[1], rate);
  const decay = duration(eg[3], rate);
  const source = ctx.createConstantSource();
  const offset = source.offset;
  offset.setValueAtTime(start, at);
  offset.linearRampToValueAtTime(peak, at + attack);
  offset.linearRampToValueAtTime(0, at + attack + decay);
  source.connect(detune);
  source.start(at);
  return {
    release(when: number) {
      // Ramps are defined by their end points. Preserve the part before
      // an early key-up on engines without cancelAndHoldAtTime as well.
      const t = Math.max(0, when - at);
      const current =
        t < attack
          ? start + ((peak - start) * t) / attack
          : peak * Math.max(0, 1 - (t - attack) / decay);
      offset.cancelScheduledValues(when);
      offset.linearRampToValueAtTime(current, when);
      offset.linearRampToValueAtTime(
        cents(eg[5]),
        when + duration(eg[4], rate),
      );
    },
    close() {
      source.stop();
      source.disconnect();
    },
  };
}

export function m1Dynamics(o: M1Oscillator, key: number, velocity: number) {
  const delta = o.velocity >= 0 ? (127 - velocity) / 126 : (velocity - 1) / 126;
  const velocityGain = 1 - (clip(delta, 0, 1) * Math.abs(o.velocity)) / 99;
  const tracking =
    2 ** ((o.keyTrack / 99) * clip((key - o.center) / 36, -2, 2));
  return clip(velocityGain * tracking, 0, 1);
}

export function m1Envelope(
  gain: AudioParam,
  o: M1Oscillator,
  times: number[],
  at: number,
  peak: number,
) {
  gain.cancelScheduledValues(at);
  gain.setValueAtTime(0, at);
  let end = at;
  for (let j = 0; j < 3; j++) {
    end += times[j];
    gain.linearRampToValueAtTime((peak * o.amp[2 * j + 1]) / 99, end);
  }
  return end;
}

/** A square MG, sweep and aftertouch can move the cutoff several
 * octaves on the same sample. Bound the sum in the pitch domain and
 * smooth the control signal before the audio filter. Clamping each input
 * alone still allows the biquad to ring near DC or above Nyquist. */
function cutoffControl(
  ctx: AudioContext,
  filter: BiquadFilterNode,
  at: number,
) {
  if (!ctx.createConstantSource || !ctx.createWaveShaper) return;
  const span = Math.min(5400, 600 * Math.log2((ctx.sampleRate * 0.45) / 42));
  filter.frequency.setValueAtTime(42 * 2 ** (span / 1200), at);
  const control = ctx.createConstantSource();
  control.offset.value = 0;
  const eg = ctx.createConstantSource();
  const normalize = ctx.createGain();
  normalize.gain.value = 1 / span;
  const bound = ctx.createWaveShaper();
  bound.curve = new Float32Array([-1, 0, 1]);
  const smooth = ctx.createBiquadFilter();
  smooth.type = "lowpass";
  smooth.frequency.value = 42;
  smooth.Q.value = -6;
  const cents = ctx.createGain();
  cents.gain.value = span;
  control.connect(normalize);
  normalize.connect(eg.offset);
  eg.connect(bound);
  bound.connect(smooth);
  smooth.connect(cents);
  cents.connect(filter.detune);
  control.start(at);
  eg.start(at);
  return {
    envelope: eg.offset,
    control: control.offset,
    value: (n: number) => (n * 1200) / (11 * span) - 1,
    close() {
      control.stop();
      eg.stop();
      for (const node of [control, normalize, eg, bound, smooth, cents])
        node.disconnect();
    },
  };
}

/** One filter on the individual source, before the pooled sample gain.
 * Keep the destination stable so subsequent notes reuse the sample player. */
export function m1Filter(
  ctx: AudioContext,
  o: M1Oscillator,
  key: number,
  velocity: number,
  at: number,
  moving = false,
) {
  if (
    !ctx.createBiquadFilter ||
    (!moving &&
      o.cutoff === 99 &&
      !o.intensity &&
      !o.filterTrack &&
      !o.filterVelocity)
  )
    return;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.setValueAtTime(0, at);
  const base = o.cutoff + ((key - o.filterCenter) * o.filterTrack) / 99;
  const depth = clip(
    o.intensity + (o.filterVelocity * (velocity - 64)) / 63,
    0,
    99,
  );
  const movingCutoff = moving ? cutoffControl(ctx, filter, at) : undefined;
  const envelope = movingCutoff?.envelope ?? filter.frequency;
  const value = (eg: number) => {
    const n = clip(base + (eg * depth) / 99, 0, 99);
    return movingCutoff
      ? movingCutoff.value(n)
      : Math.min(ctx.sampleRate * 0.45, 42 * 2 ** (n / 11));
  };
  envelope.setValueAtTime(value(0), at);
  const times = m1Times(o, key, velocity, true);
  let end = at;
  for (let j = 0; j < 3; j++) {
    end += times[j];
    const next = value(o.filter[2 * j + 1]);
    if (movingCutoff) envelope.linearRampToValueAtTime(next, end);
    else envelope.exponentialRampToValueAtTime(next, end);
  }
  return {
    filter,
    envelope,
    release: times[3],
    target: value(o.filter[7]),
    control: movingCutoff?.control ?? filter.detune,
    close() {
      movingCutoff?.close();
      filter.disconnect();
    },
  };
}
