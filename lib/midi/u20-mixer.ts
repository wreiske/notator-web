import type { U20Mix } from "./u20-voice";

type State = {
  when: number;
  mixerLevel: number;
  mixerPan: number;
  partVolume?: number;
  partPan?: number;
  expression: number;
  pressure: number;
};
type Bus = { input: GainNode; pan?: StereoPannerNode };

/** Each U-series part has a private volume/pan receive mask. CC7
 * replaces Part Level when enabled and leaves the user's mixer alone.
 * CC10 replaces the saved part pan. Expression still affects both. */
function apply(bus: Bus, part: U20Mix, state: State, t: number, reset = false) {
  const level = part.receiveVolume
    ? (state.partVolume ?? part.level)
    : part.level;
  const pan = part.receivePan ? (state.partPan ?? part.pan) : part.pan;
  const lift =
    part.pressure == null
      ? 1 + state.pressure / 635
      : 1 + (part.pressure * state.pressure) / (7 * 127 * 2);
  const gain =
    (level / 127) * (state.mixerLevel / 127) * (state.expression / 127) * lift;
  const position = Math.max(-1, Math.min(1, (state.mixerPan + pan - 128) / 63));
  function update(p: AudioParam, v: number) {
    if (reset) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(v, t);
    } else p.setTargetAtTime(v, t, 0.005);
  }
  update(bus.input.gain, gain);
  if (bus.pan) update(bus.pan.pan, position);
}

export class U20Mixer {
  private channels = new Map<number, Map<U20Mix, Bus>>();
  target(
    ch: number,
    part: U20Mix,
    ctx: AudioContext,
    port: GainNode,
    states: readonly State[],
  ) {
    const strips = this.channels.get(ch) ?? new Map<U20Mix, Bus>();
    const found = strips.get(part);
    if (found) return found.input;
    const input = ctx.createGain(),
      pan = ctx.createStereoPanner?.();
    input.connect(pan ?? port);
    pan?.connect(port);
    const bus = { input, pan };
    // Initialize before the first strike, including controller points in
    // lookahead. A keyboard strike can still precede that scheduled note.
    for (const state of states)
      apply(
        bus,
        part,
        state,
        Math.max(ctx.currentTime, state.when),
        state.when <= ctx.currentTime,
      );
    strips.set(part, bus);
    this.channels.set(ch, strips);
    return input;
  }
  mix(ch: number, state: State, t: number, reset = false) {
    this.channels
      .get(ch)
      ?.forEach((bus, part) => apply(bus, part, state, t, reset));
  }
  // Existing queued strikes can ring on detached buses until their ends.
  detach(ch: number) {
    const strips = this.channels.get(ch);
    if (!strips) return;
    this.channels.delete(ch);
    return () => {
      const targets: AudioNode[] = [];
      for (const { input, pan } of strips.values()) {
        input.disconnect?.();
        pan?.disconnect?.();
        targets.push(input);
      }
      return targets;
    };
  }
  clear() {
    const targets: AudioNode[] = [];
    for (const ch of this.channels.keys()) targets.push(...this.detach(ch)!());
    return targets;
  }
}
