// M1 program parameters 19–37. The stored destinations, signs and
// oscillator selection are literal. Rate, gain and depth curves are
// approximations for browser oscillators and substitute samples.
import {
  m1DelayMs,
  type M1Generator,
  type M1Modulation,
  type M1Source,
} from "./m1-voice";

interface Input {
  pressure: number;
  modulation: number;
  cc2: number;
  wheel: number;
}

export const m1Waves = ["Triangle", "Saw up", "Saw down", "Square"];
const types: OscillatorType[] = ["triangle", "sawtooth", "sawtooth", "square"];

function enabled(generator: M1Generator, osc: number) {
  return !!(generator[0] & (osc === 1 ? 32 : 64));
}

export function m1MovesFilter(layer: M1Source) {
  const m = layer.modulation;
  return (
    !!m &&
    !!(
      m.pressure[2] ||
      m.joystick[0] ||
      (enabled(m.filter, layer.number) &&
        (m.filter[3] || m.pressure[3] || m.joystick[3]))
    )
  );
}

/** With Key Sync off, overlapping notes in a program on the same MIDI
 * lane hear the same phase. A separate depth node preserves each note's
 * delay. The final user releases the shared oscillator. */
export class M1Generators {
  private shared = new WeakMap<
    M1Generator,
    Map<number, { osc: OscillatorNode; users: number }>
  >();

  private attach(
    ctx: AudioContext,
    lane: number,
    number: number,
    m: M1Modulation,
    filter: boolean,
    target: AudioParam | undefined,
    start: number,
  ) {
    const generator = filter ? m.filter : m.pitch;
    const [bits, rate, delay, intensity] = generator;
    const index = filter ? 3 : 1;
    const pressure = m.pressure[index];
    const depth = m.joystick[index];
    if (
      !target ||
      !ctx.createOscillator ||
      !enabled(generator, number) ||
      !(intensity || depth || pressure)
    )
      return;
    const sync = !!(bits & 128);
    let pool = this.shared.get(generator);
    let wave = sync ? undefined : pool?.get(lane);
    if (!wave) {
      const osc = ctx.createOscillator();
      osc.type = types[bits & 3];
      const base = sync ? start : ctx.currentTime;
      osc.frequency.setValueAtTime(0.15 * 2 ** (rate / 14), base);
      osc.start(base);
      wave = { osc, users: 0 };
      if (!sync) {
        if (!pool) this.shared.set(generator, (pool = new Map()));
        pool.set(lane, wave);
      }
    }
    const bus = wave;
    bus.users++;
    const amount = ctx.createGain();
    const onset = start + m1DelayMs(delay) / 1000;
    amount.gain.setValueAtTime(0, ctx.currentTime);
    bus.osc.connect(amount);
    amount.connect(target);
    const sign = (bits & 3) === 2 ? -1 : 1;
    return {
      update(state: Input, t: number) {
        const control = (filter ? state.cc2 : state.modulation) / 127;
        const speed = control * Math.min(3, m.joystick[index + 1]);
        const hz = Math.min(24, 0.15 * 2 ** (rate / 14 + speed / 2));
        const value =
          intensity + control * depth + (state.pressure * pressure) / 127;
        const cents = Math.min(1, value / 99) * (filter ? 7200 : 600);
        bus.osc.frequency.setValueAtTime(hz, t);
        amount.gain.setValueAtTime(sign * cents, Math.max(t, onset));
      },
      close() {
        bus.osc.disconnect(amount);
        amount.disconnect();
        if (--bus.users === 0) {
          pool?.delete(lane);
          bus.osc.stop();
          bus.osc.disconnect();
        }
      },
    };
  }

  connect(
    ctx: AudioContext,
    lane: number,
    layer: M1Source,
    pitch: AudioParam | undefined,
    cutoff: AudioParam | undefined,
    start: number,
  ) {
    const m = layer.modulation;
    if (!m) return;
    const pitchWave = this.attach(
      ctx,
      lane,
      layer.number,
      m,
      false,
      pitch,
      start,
    );
    const filterWave = this.attach(
      ctx,
      lane,
      layer.number,
      m,
      true,
      cutoff,
      start,
    );
    const amplitude = m.pressure[4] ? ctx.createGain() : undefined;
    const sweep = cutoff && (m.pressure[2] || m.joystick[0]);
    if (!pitchWave && !filterWave && !amplitude && !sweep) return;
    return {
      amplitude,
      update(state: Input, when: number) {
        const at = Math.max(when, start);
        const touch = state.pressure / 127;
        if (amplitude) {
          const level = 1 + (touch * m.pressure[4]) / 99;
          if (at === start) amplitude.gain.setValueAtTime(level, at);
          else amplitude.gain.setTargetAtTime(level, at, 0.004);
        }
        if (sweep) {
          const steps =
            touch * m.pressure[2] + (state.wheel / 8192) * m.joystick[0];
          // An instantaneous multi-octave cutoff change can make the
          // biquad ring much louder than the source. Smooth live jumps.
          const cents = Math.max(-9600, Math.min(9600, (steps * 1200) / 11));
          if (at === start) cutoff.setValueAtTime(cents, at);
          else cutoff.setTargetAtTime(cents, at, 0.008);
        }
        pitchWave?.update(state, at);
        filterWave?.update(state, at);
      },
      close() {
        pitchWave?.close();
        filterWave?.close();
        amplitude?.disconnect();
      },
    };
  }
}
