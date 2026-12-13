/**
 * Small, local Web Audio approximations of the Sound Canvas sends. The
 * dry signal is independent of the return. There is one shared pair of
 * returns per output and effects setup, never a delay network per note.
 */
import type { DrumTrigger } from "./device-profile";
import type { GsPlayer } from "./sound-canvas";

type Context = BaseAudioContext;
export type SendMix = {
  gain: number;
  pan: number;
  reverb: number;
  chorus: number;
  cutoff: number;
};
function level(ctx: Context, value: number) {
  const gain = ctx.createGain();
  gain.gain.value = value;
  return gain;
}
function pan(ctx: Context, value: number) {
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, value));
  return p;
}
function filter(ctx: Context, hz: number, q = 0) {
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = Math.min(hz, ctx.sampleRate * 0.47);
  f.Q.value = q;
  return f;
}

class Returns {
  readonly reverb: GainNode;
  readonly chorus: GainNode;
  private output: GainNode;
  private loops: GainNode[] = [];
  private lfo: OscillatorNode | undefined;
  users = 0;
  constructor(
    ctx: Context,
    destination: AudioNode,
    common: GsPlayer["effects"],
  ) {
    this.output = level(ctx, 1);
    this.output.connect(destination);
    this.reverb = level(ctx, 1);
    this.chorus = level(ctx, 1);
    const r = common?.reverb ?? [4, 4, 0, 64, 64, 0];
    const c = common?.chorus ?? [2, 0, 64, 8, 80, 3, 19, 0];
    const early = filter(ctx, 18000 * 0.73 ** Math.min(7, r[2]));
    this.reverb.connect(early);
    const reflection = level(ctx, r[3] / 127);
    reflection.connect(this.output);
    const isDelay = r[1] >= 6;
    const time = 0.26 + 2.95 * (r[4] / 127) ** 1.75;
    const taps = isDelay
      ? r[1] === 7
        ? [0.5, 1]
        : [1]
      : [0.0297, 0.0371, 0.0411, 0.0437];
    for (const [i, scale] of taps.entries()) {
      const seconds =
        scale *
        (isDelay
          ? 0.02 + (0.48 * r[4]) / 127
          : 0.76 + 0.09 * Math.min(5, r[1]));
      const delay = ctx.createDelay(0.6);
      delay.delayTime.value = seconds;
      const attenuation = isDelay
        ? (0.83 * r[5]) / 127
        : Math.min(0.88, 0.001 ** (seconds / time));
      const echo = level(ctx, attenuation);
      this.loops.push(echo);
      const damp = filter(ctx, isDelay ? 16000 : 5300 + 400 * (i % 2));
      early.connect(delay);
      delay.connect(damp);
      damp.connect(echo);
      echo.connect(delay);
      const spread = pan(
        ctx,
        taps.length === 1
          ? 0
          : (i % 2 ? -1 : 1) * (isDelay ? 0.78 : 0.4 + i / 10),
      );
      const tap = level(ctx, isDelay ? 0.46 : 0.12);
      damp.connect(tap);
      tap.connect(spread);
      spread.connect(reflection);
    }
    const mod = filter(ctx, 18000 * 0.73 ** Math.min(7, c[1]));
    this.chorus.connect(mod);
    const wet = level(ctx, (c[2] / 127) * 0.38);
    wet.connect(this.output);
    if (c[7]) {
      const extra = level(ctx, c[7] / 127);
      wet.connect(extra);
      extra.connect(early);
    }
    const base = 0.002 + (0.045 * c[4]) / 127;
    if (c[6] > 0) {
      this.lfo = ctx.createOscillator();
      this.lfo.frequency.value = 0.05 + 0.09 * c[5];
      this.lfo.start();
    }
    for (const side of [-1, 1]) {
      const delay = ctx.createDelay(0.07);
      delay.delayTime.value = base + side * 0.0007;
      if (this.lfo) {
        const depth = level(
          ctx,
          side * Math.min(base * 0.55, (0.009 * c[6]) / 127),
        );
        this.lfo.connect(depth);
        depth.connect(delay.delayTime);
      }
      const feedback = level(ctx, (0.74 * c[3]) / 127);
      this.loops.push(feedback);
      mod.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      const spread = pan(ctx, side * 0.75);
      delay.connect(spread);
      spread.connect(wet);
    }
  }
  close() {
    this.output.disconnect();
    this.lfo?.stop();
    for (const feedback of this.loops) feedback.disconnect();
    this.reverb.disconnect();
    this.chorus.disconnect();
  }
}

type Strip = {
  bus: Returns;
  busId: string;
  reverb: StereoPannerNode;
  chorus: StereoPannerNode;
  reverbLevel: GainNode;
  chorusLevel: GainNode;
  taps: Map<number, AudioNode>;
  cutoff?: ConstantSourceNode;
};
function automate(param: AudioParam, value: number, t: number, init = false) {
  if (init) param.value = value;
  else param.setTargetAtTime(value, t, 0.004);
}

export class CanvasEffects {
  private buses = new Map<string, Returns>();
  private strips = new Map<number, Strip>();
  constructor(private ctx: Context) {}

  has(ch: number) {
    return this.strips.has(ch);
  }

  ensure(ch: number, part: GsPlayer, port: AudioNode, mix: SendMix) {
    if (this.strips.has(ch)) return;
    const ctx = this.ctx;
    const busId = [
      ch >> 4,
      part.effects?.reverb.join("."),
      part.effects?.chorus.join("."),
    ].join("/");
    let bus = this.buses.get(busId);
    if (!bus) {
      bus = new Returns(ctx, port, part.effects);
      this.buses.set(busId, bus);
    }
    bus.users++;
    const reverb = pan(ctx, mix.pan),
      chorus = pan(ctx, mix.pan);
    const reverbLevel = level(ctx, 0),
      chorusLevel = level(ctx, 0);
    reverb.connect(reverbLevel);
    reverbLevel.connect(bus.reverb);
    chorus.connect(chorusLevel);
    chorusLevel.connect(bus.chorus);
    const c = part.controls;
    const cutoff =
      c && [c.wheel, c.bend, c.pressure, c.cc1, c.cc2].some((r) => r.cutoff)
        ? ctx.createConstantSource()
        : undefined;
    if (cutoff) cutoff.start();
    const strip = {
      cutoff,
      bus,
      busId,
      reverb,
      chorus,
      reverbLevel,
      chorusLevel,
      taps: new Map<number, AudioNode>(),
    };
    this.strips.set(ch, strip);
    this.mix(ch, mix, 0, true);
  }

  mix(ch: number, mix: SendMix, t: number, init = false) {
    const strip = this.strips.get(ch);
    if (!strip) return;
    if (strip.cutoff) automate(strip.cutoff.offset, mix.cutoff, t, init);
    for (const name of ["reverb", "chorus"] as const) {
      automate(strip[name].pan, mix.pan, t, init);
      const node = name === "reverb" ? strip.reverbLevel : strip.chorusLevel;
      automate(node.gain, (mix.gain * mix[name]) / 127, t, init);
    }
  }

  target(
    ch: number,
    dry: AudioNode,
    part: GsPlayer,
    pad?: DrumTrigger,
  ): AudioNode {
    const strip = this.strips.get(ch);
    if (!strip) return dry;
    // The map can change via PC. Share taps by their actual controls, not
    // just the pitch, so two kits on the same key never share a stale send.
    const p = pad?.pan || 64;
    const r = pad?.reverb ?? 127;
    const c = pad?.chorus ?? 127;
    const id = (p << 14) | (r << 7) | c;
    const prior = strip.taps.get(id);
    if (prior) return prior;
    const ctx = this.ctx;
    const input = p === 64 ? level(ctx, 1) : pan(ctx, (p - 64) / 63);
    let feed: AudioNode = input;
    const tone = part.mix?.tone;
    if (strip.cutoff || (tone && (tone[2] || tone[3]))) {
      const f = filter(
        ctx,
        6400 * 2 ** ((tone?.[2] ?? 0) / 22),
        Math.max(-6, Math.min(12, (tone?.[3] ?? 0) / 4)),
      );
      strip.cutoff?.connect(f.detune);
      input.connect(f);
      feed = f;
    }
    feed.connect(dry);
    for (const [amount, destination] of [
      [r, strip.reverb],
      [c, strip.chorus],
    ] as const) {
      if (!amount) continue;
      if (amount === 127) feed.connect(destination);
      else {
        const perKey = level(ctx, amount / 127);
        feed.connect(perKey);
        perKey.connect(destination);
      }
    }
    strip.taps.set(id, input);
    return input;
  }

  /** Return retired targets so the soundfont envelope pool can release
   * them. Stop delay feedback and modulation even after a seek or panic. */
  remove(ch: number): AudioNode[] {
    const strip = this.strips.get(ch);
    if (!strip) return [];
    this.strips.delete(ch);
    return this.disconnect(strip);
  }

  /** A switch during playback lets the previous strip finish its
   * already scheduled sounds. A new strip can occupy the same lane. */
  detach(ch: number) {
    const strip = this.strips.get(ch);
    if (!strip) return;
    this.strips.delete(ch);
    return () => this.disconnect(strip);
  }

  private disconnect(strip: Strip) {
    const nodes = Array.from(strip.taps.values());
    for (const node of nodes) node.disconnect();
    strip.cutoff?.stop();
    strip.reverbLevel.disconnect();
    strip.chorusLevel.disconnect();
    if (--strip.bus.users === 0) {
      strip.bus.close();
      this.buses.delete(strip.busId);
    }
    return nodes;
  }
  clear() {
    const nodes: AudioNode[] = [];
    for (const ch of this.strips.keys()) nodes.push(...this.remove(ch));
    return nodes;
  }
}
