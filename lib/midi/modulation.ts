import type { GsPlayer, GsRoute } from "./sound-canvas";

export type Expression = {
  modulation: number;
  pressure: number;
  wheel: number;
  cc1: number;
  cc2: number;
};
export function neutral(route: GsRoute) {
  return (
    !route.pitch &&
    !route.amplitude &&
    !route.cutoff &&
    route.lfo.every((l) => !l.rate && !l.pitch && !l.amplitude && !l.filter)
  );
}
const bounded = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

// The MIDI input amounts, raw GS depths and playback pitch wheel have
// different units. Keep the AudioParam targets in cents, Hz and gain.
export function response(state: Expression, gs?: GsPlayer) {
  const routes = gs?.controls;
  const tone = gs?.mix?.tone;
  let level = routes ? 1 : 1 + state.pressure / 635;
  let pitch = 0,
    filter = 0;
  const waves = [
    {
      rate: 5.4 * 2 ** ((tone?.[0] ?? 0) / 50),
      depth: Math.max(0, tone?.[1] ?? 0),
    },
    { rate: 6.1, depth: 0 },
  ];
  if (routes) {
    const apply = (route: GsRoute, v: number, bend = false) => {
      if (!v) return;
      if (!bend) pitch += 100 * v * route.pitch;
      level += (v * route.amplitude) / 64;
      filter += v * route.cutoff * 150;
      for (let i = 0; i < 2; i++) {
        const w = route.lfo[i];
        waves[i].rate += v * w.rate * (10 / 64);
        waves[i].depth += Math.abs(v) * w.pitch * (600 / 127);
      }
    };
    apply(routes.wheel, state.modulation / 127);
    // Bend pitch already respects RPN tuning in the channel state.
    apply(routes.bend, state.wheel / 8192, true);
    apply(routes.pressure, state.pressure / 127);
    apply(routes.cc1, state.cc1 / 127);
    apply(routes.cc2, state.cc2 / 127);
  } else waves[0].depth += (50 * state.modulation) / 127;
  for (const wave of waves) {
    wave.rate = bounded(wave.rate, 0.05, 18);
    wave.depth = bounded(wave.depth, 0, 600);
  }
  return {
    level: bounded(level, 0, 2),
    pitch: bounded(pitch, -2400, 2400),
    filter: bounded(filter, -9600, 9600),
    waves,
  };
}
export type Response = ReturnType<typeof response>;

/** Allocate a modulator only for a channel that needs it. One pitch
 * signal feeds the currently sounding sources, including held notes.
 * AudioParam summing leaves scheduled pitch bends and tuning intact. */
export class Vibrato {
  private sum: GainNode;
  private oscillators: { source: OscillatorNode; out: GainNode }[] = [];
  private connections = new Map<AudioParam, GainNode>();
  constructor(private ctx: BaseAudioContext) {
    this.sum = ctx.createGain();
  }
  set(motion: Response, t: number) {
    motion.waves.forEach(({ rate, depth }, i) => {
      let shape = this.oscillators[i];
      if (!shape) {
        if (!depth) return;
        const source = this.ctx.createOscillator(),
          out = this.ctx.createGain();
        source.frequency.value = rate;
        out.gain.value = 0;
        source.connect(out);
        out.connect(this.sum);
        source.start(this.ctx.currentTime);
        shape = this.oscillators[i] = { source, out };
      }
      shape.source.frequency.setTargetAtTime(rate, t, 0.01);
      shape.out.gain.setTargetAtTime(depth, t, 0.006);
    });
  }
  connect(param: AudioParam, start: number, delay: number) {
    if (this.connections.has(param)) return;
    let output = this.sum;
    if (delay > 0) {
      output = this.ctx.createGain();
      output.gain.value = 0;
      output.gain.setTargetAtTime(
        1,
        Math.max(this.ctx.currentTime, start + delay),
        0.035,
      );
      this.sum.connect(output);
    }
    output.connect(param);
    this.connections.set(param, output);
  }
  disconnect(param: AudioParam) {
    const output = this.connections.get(param);
    if (!output) return;
    output.disconnect(param);
    if (output !== this.sum) this.sum.disconnect(output);
    this.connections.delete(param);
  }
  close() {
    for (const wave of this.oscillators)
      if (wave) {
        wave.source.stop();
        wave.out.disconnect();
      }
    this.sum.disconnect();
    this.connections.clear();
  }
}
