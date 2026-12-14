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
  cutoff: number;
  filterCenter: number;
  filterTrack: number;
  intensity: number;
  filterVelocity: number;
  filter: [number, number, number, number, number, number, number, number];
}

export interface M1Source {
  settings: M1Oscillator;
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
export function m1Times(o: M1Oscillator, key: number, velocity: number) {
  const distance = (clip((key - o.center) / 60, -1, 1) * o.timeKey) / 99;
  const strike = (((velocity - 64) / 63) * o.timeVelocity) / 99;
  return [0, 1, 2, 3].map((i) => {
    const rate =
      polarity(o.keyMask, i) * distance + polarity(o.velocityMask, i) * strike;
    return clip(time(o.amp[2 * i]) * 2 ** (-2 * rate), 0.002, 8);
  });
}

export function m1Source(
  settings: M1Oscillator,
  number: number,
  hold: boolean,
): M1Source {
  return { settings, number, hold, attack: time(settings.amp[0]) };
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

/** One filter on the individual source, before the pooled sample gain.
 * Keep the destination stable so subsequent notes reuse the sample player. */
export function m1Filter(
  ctx: AudioContext,
  o: M1Oscillator,
  key: number,
  velocity: number,
  at: number,
) {
  if (
    !ctx.createBiquadFilter ||
    (o.cutoff === 99 && !o.intensity && !o.filterTrack)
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
  const frequency = (eg: number) =>
    Math.min(
      ctx.sampleRate * 0.45,
      42 * 2 ** (clip(base + (eg * depth) / 99, 0, 99) / 11),
    );
  filter.frequency.setValueAtTime(frequency(0), at);
  let end = at;
  for (let j = 0; j < 3; j++) {
    end += time(o.filter[2 * j]);
    filter.frequency.exponentialRampToValueAtTime(
      frequency(o.filter[2 * j + 1]),
      end,
    );
  }
  return { filter, release: time(o.filter[6]), target: frequency(o.filter[7]) };
}
