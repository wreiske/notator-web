/**
 * WebAudioFont GM synth with a per-channel Web Audio mixer. All timestamps
 * are seconds on the AudioContext clock, including controller changes.
 */

import { neutral, response, Vibrato, type Response } from "./modulation";
import { CanvasEffects, type SendMix } from "./gs-effects";
import { atariClickSeconds, renderAtariClick } from "./atari-click";
import { gsTone, gsPad } from "./gs-tones";
import { gsController, gsPrograms, gsReceivesNotes, gsTuning,
  gsVelocity, gsWritesTone, type GsSetup } from "./sound-canvas";
import type { DrumTrigger, RoutedProfile, VoiceLayer } from "./device-profile";
import { k1Gain, k1Wave, shapeK1Gain } from "./k1-voice";
import { hrAllocation, hrCents } from "./hr16";
import { U20Mixer } from "./u20-mixer";
import { u20Gain, u20Velocity } from "./u20-voice";
import { m1Dynamics, m1Envelope, m1Filter, m1Pitch, m1Times } from "./m1-voice";
import { M1Generators, m1MovesFilter } from "./m1-motion";
import { yieldToBrowser } from "../playback/yield";

// The internal player has a separate set of sixteen channels per Notator port.
const PORTS = 6;
export const synthLane = (channel: number, port: number) =>
  ((port >= 0 && port < PORTS ? port : 0) << 4) | (channel & 15);
function lane(channel: number) {
  return channel >= 0 && channel < PORTS * 16 ? channel | 0 : channel & 15;
}

interface Preset {
  zones: { buffer?: AudioBuffer }[];
}

// The vendored WebAudioFont player pools GainNodes and attaches the current
// sample source and its scheduled lifetime to each one.
interface Envelope extends GainNode {
  target?: AudioNode;
  audioBufferSourceNode: AudioBufferSourceNode;
  when: number;
  duration: number;
}

interface WebAudioFontPlayer {
  envelopes?: Envelope[];
  queueWaveTable(
    audioContext: AudioContext,
    target: AudioNode,
    preset: Preset,
    when: number,
    pitch: number,
    duration: number,
    volume: number,
  ): Envelope | null;
  cancelQueue(audioContext: AudioContext): void;
  adjustPreset(
    context: Pick<BaseAudioContext, "createBuffer" | "decodeAudioData">,
    preset: Preset,
  ): void;
}

const FONT_CDN = "https://surikov.github.io/webaudiofontdata/sound/";
const DRUM_BANK = 128;

function drumKey(note: number): number {
  return DRUM_BANK + Math.max(35, Math.min(81, note));
}

function fontKey(id: number) {
  if (id >= DRUM_BANK) {
    const name = `${id - DRUM_BANK}_0_SBLive_sf2`;
    return { variable: `_drum_${name}`, url: `${FONT_CDN}128${name}.js` };
  }
  const name = `${String(id * 10).padStart(4, "0")}_FluidR3_GM_sf2_file`;
  return { variable: `_tone_${name}`, url: `${FONT_CDN}${name}.js` };
}

function defaultChannel() {
  return {
    when: 0,
    program: 0,
    // Bank select takes effect on the NEXT Program Change.
    pendingBank: 0,
    gsTone: 0,
    reverb: 0,
    chorus: 0,
    volume: 100,
    mixerLevel: 100,
    mixerPan: 64,
    partVolume: undefined as number | undefined,
    partPan: undefined as number | undefined,
    expression: 127,
    pan: 64,
    bend: 0,
    wheel: 0,
    bendSemitones: 2,
    bendCents: 0,
    rpnMsb: 127,
    rpnLsb: 127,
    pressure: 0,
    modulation: 0,
    cc1: 0,
    cc2: 0,
    motion: undefined as Response | undefined,
    m1Controls: false,
    sustain: false,
    sostenuto: false,
    sostenutoSince: -Infinity,
    soft: false,
    mono: undefined as boolean | undefined,
  };
}

type Channel = ReturnType<typeof defaultChannel>;

function channelGain(state: Channel): number {
  // A small dynamic lift gives pressure an audible effect on fixed GM
  // samples without replacing the instrument's own amplitude envelope.
  return (
    (state.volume / 127) * (state.expression / 127) * (state.motion?.level ?? (1 + state.pressure / 635))
  );
}

function channelPan(state: Channel): number {
  return Math.max(-1, Math.min(1, (state.pan - 64) / 63));
}

function sendMix(state: Channel): SendMix {
  return { gain: channelGain(state), pan: channelPan(state),
    reverb: state.reverb, chorus: state.chorus, cutoff: state.motion?.filter ?? 0 };
}

// A layered patch can assign different up/down bend ranges to voices
// that share a channel. Use the same range at attack and during a bend.
function pitchOffset(state: Channel, layer?: VoiceLayer) {
  const range = state.wheel < 0 ? layer?.bendDown : layer?.bendUp;
  const bend = range === undefined
    ? state.bend + (state.motion?.pitch ?? 0)
    : (Math.abs(state.wheel) / 8192) * range * 100;
  return bend + state.pressure / 127 * (layer?.m1?.modulation?.pressure[0] ?? 0) * 100;
}

interface Attack {
  ctx: AudioContext;
  ch: number;
  key: number;
  t: number;
  slot?: number;
  velocity: number;
  state: Channel;
}

interface HeldLayer {
  key: number;
  velocity: number;
  slot?: number;
  strike: number;
}

interface Voice {
  source: AudioBufferSourceNode | OscillatorNode;
  gain: AudioParam;
  envelope?: Envelope;
  output: GainNode;
  pressure?: GainNode;
  m1Filter?: ReturnType<typeof m1Filter>;
  m1Pitch?: ReturnType<typeof m1Pitch>;
  m1Motion?: ReturnType<M1Generators["connect"]>;
  m1Release?: number;
  k1Am?: GainNode;
  /** Original pitch for releases and aftertouch, sounding pitch for choke groups. */
  note: number;
  sounding?: number;
  hrPool?: Set<Voice>;
  nextCrash?: number;
  layer?: VoiceLayer;
  strike?: number;
  finishStrip?: () => void;
  tuning?: number;
  drum?: boolean;
  keyBend?: number;
  group?: number;
  gate?: boolean;
  sostenuto?: boolean;
  /** File slot, or undefined for live preview and keyboard input. */
  slot?: number;
  /** A delayed sound reserves its voice on key down. */
  pressed?: number;
  start: number;
  end: number;
  state: "held" | "sustained" | "released";
}

export class SynthFallback {
  private audioContext: AudioContext | null = null;
  private decodeContext: OfflineAudioContext | null = null;
  private masterGain: GainNode | null = null;
  private effects?: CanvasEffects;
  private roland = new U20Mixer();
  private retiring = new Set<() => void>();
  private vibrato = new Map<number,Vibrato>();
  private m1Generators = new M1Generators();
  private channelGains: GainNode[] = [];
  private portGains: GainNode[] = [];
  private portVolumes = Array.from({ length: PORTS }, () => [
    { when: 0, volume: 1 },
  ]);
  private profiles = new Map<number, RoutedProfile>();
  private serial = 0;
  // One release belongs to an entire key press, including every layer
  // it started. Silent presses in velocity gaps still consume a release.
  private strikes = Array.from({ length: 16 * PORTS }, () => new Map<number, number[]>());

  // Solo is per instrument section. A second note can temporarily
  // replace a still-held key on the same section, even on another track.
  private soloKeys = new Map<number, Map<VoiceLayer, HeldLayer[]>>();
  private pads = new Map<number, Map<number, DrumTrigger>>();
  private padPanners = new Map<number, StereoPannerNode>();
  private channelPanners: (StereoPannerNode | null)[] = [];
  private player: WebAudioFontPlayer | null = null;
  private playerScript: Promise<void> | null = null;
  private presets = new Map<number, Preset>();
  private loading = new Map<number, Promise<void>>();
  private retryAfter = new Map<number, number>();
  private drumChannels = new Set([9]);
  private portDrums = false;

  // Keep the playing state separate from changes queued ahead of the playhead.
  private channels = Array.from({ length: 16 * PORTS }, () => [
    defaultChannel(),
  ]);
  private voices = Array.from({ length: 16 * PORTS }, () => new Set<Voice>());
  private hrPools = new Map<number, Set<Voice>>();
  private clicks = new Set<AudioScheduledSourceNode>();
  private lastAtariClick?: { source: AudioBufferSourceNode; start: number; end: number };

  /** Initialize on a user gesture. Sample downloads never block transport. */
  async init(): Promise<void> {
    if (!this.audioContext) {
      const ctx = new AudioContext();
      this.audioContext = ctx;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = 0.55;
      this.masterGain.connect(ctx.destination);
      if ([ctx.createDelay, ctx.createStereoPanner, ctx.createBiquadFilter].every(fn => typeof fn === "function"))
        this.effects = new CanvasEffects(ctx);

      this.initPort(0);
      void this.loadPreset(0);
    }
    if (this.audioContext.state !== "running") {
      await this.audioContext.resume();
    }
  }

  private initPort(port: number) {
    const ctx = this.audioContext;
    if (!ctx || !this.masterGain || this.portGains[port]) return;
    const bus = ctx.createGain();
    bus.gain.value = this.portVolumes[port][0].volume;
    bus.connect(this.masterGain);
    this.portGains[port] = bus;
    for (let ch = port * 16; ch < (port + 1) * 16; ch++) {
      const state = this.channels[ch][0];
      const gain = ctx.createGain();
      gain.gain.value = channelGain(state);
      const panner = ctx.createStereoPanner?.() ?? null;
      if (panner) {
        panner.pan.value = channelPan(state);
        gain.connect(panner);
        panner.connect(bus);
      } else {
        gain.connect(bus);
      }
      this.channelGains[ch] = gain;
      this.channelPanners[ch] = panner;
    }
  }

  /** Gain after this port's channel mix and before the user's volume. */
  setPortVolume(port: number, value: number, when?: number) {
    const points = this.portVolumes[port];
    if (!points || !Number.isFinite(value)) return;
    this.initPort(port);
    const now = this.time(),
      t = this.time(when);
    const volume = Math.max(0, Math.min(1, value));
    while (points.length > 1 && points[1].when <= now) points.shift();
    let i = points.length - 1;
    while (i > 0 && points[i].when > t) i--;
    if (points[i].when === t || t <= now) points[i].volume = volume;
    else points.splice(i + 1, 0, { when: t, volume });
    this.portGains[port]?.gain.setTargetAtTime(volume, t, 0.003);
  }

  private cancelPortVolumes(reset: boolean) {
    const now = this.time();
    this.portVolumes.forEach((points, port) => {
      let i = points.length - 1;
      while (i > 0 && points[i].when > now) i--;
      const volume = reset ? 1 : points[i].volume;
      this.portVolumes[port] = [{ when: 0, volume }];
      const gain = this.portGains[port]?.gain;
      gain?.cancelScheduledValues(now);
      gain?.setValueAtTime(volume, now);
    });
  }

  private retireTargets(nodes?: AudioNode[]) {
    const pool = this.player?.envelopes;
    if (!pool || !nodes?.length) return;
    const retired = new Set(nodes);
    for (let i = pool.length - 1; i >= 0; i--) {
      const env = pool[i];
      if (!env.target || !retired.has(env.target)) continue;
      env.disconnect?.();
      pool.splice(i, 1);
    }
  }

  private prepareEffects(ch: number) {
    const gs = this.profiles.get(ch)?.gs;
    const port = this.portGains[ch >> 4];
    if (gs && port && this.effects && !this.effects.has(ch)) {
      // Initialize from the audible snapshot. A controller in lookahead
      // is scheduled afterward, not applied to earlier live strikes.
      this.effects.ensure(ch, gs, port, sendMix(this.channelAt(ch, this.time())));
    }
  }

  private letStripRing(ch: number) {
    const release = this.effects?.detach(ch) ?? this.roland.detach(ch);
    if (!release) return;
    const finish = () => {
      if (this.retiring.delete(finish)) this.retireTargets(release());
    };
    this.retiring.add(finish);
    let pending = 0;
    for (const voice of this.voices[ch]) {
      if (voice.finishStrip) continue;
      pending++;
      voice.finishStrip = () => { if (--pending === 0) finish(); };
    }
    if (!pending) finish();
  }

  setProfiles(profiles: readonly RoutedProfile[], keepScheduled = false): Set<number> {
    const changed = new Set<number>();
    const next = new Map(profiles.map(p => [synthLane(p.channel, p.port), p]));
    for (const ch of new Set([...this.profiles.keys(), ...next.keys()])) {
      const old = this.profiles.get(ch);
      const profile = next.get(ch);
      if (old === profile) continue;
      changed.add(ch);
      // Queued attacks belong to the sound in effect at scheduling
      // time. Their releases must still find them after a bank change.
      this.soloKeys.delete(ch);
      if (keepScheduled) {
        this.letStripRing(ch);
      } else {
        this.strikes[ch].clear();
        const now = this.time();
        for (const voice of this.voices[ch]) this.releaseVoice(voice, now, true);
        this.retireTargets(this.effects?.remove(ch));
        this.retireTargets(this.roland.detach(ch)?.());
      }
      if (old?.gs || profile?.gs) this.replaceChannel(ch, defaultChannel());
      this.pads.delete(ch);
      this.vibrato.get(ch)?.close();
      this.vibrato.delete(ch);
      // Shared panners are indexed by lane and pan, so new and old
      // voices can safely use the same node while the first note rings.
      if (!keepScheduled) for (const [index, panner] of this.padPanners) {
        if ((index >> 7) !== ch) continue;
        panner.disconnect?.();
        this.padPanners.delete(index);
        this.retireTargets([panner]);
      }
      if (!profile) continue;
      for (const layer of profile.layers ?? []) {
        if (layer.k1?.oscillator) continue;
        void this.loadPreset(layer.drumKey === undefined ? layer.gm : drumKey(layer.drumKey));
      }
      if (profile.hr16Kit !== undefined)
        for (const pad of profile.triggers ?? [])
          if (pad.gm !== undefined) void this.loadPreset(drumKey(pad.gm));
      if (profile.triggers)
        this.pads.set(
          ch,
          new Map(profile.triggers.map((pad) => [pad.note, pad])),
        );
    }
    this.profiles = next;
    for (const ch of changed) {
      const state = this.channelAt(ch, this.time(), true);
      const profile = this.profiles.get(ch);
      // Each oscillator can map the same aftertouch in a different
      // direction. Suppress the generic GM boost and CC1 vibrato.
      const m1 = !!(profile?.m1 || profile?.layers?.some(l => l.m1?.modulation));
      if (state.m1Controls !== m1) {
        for (const point of this.channels[ch]) {
          point.m1Controls = m1;
          point.motion = response(m1 ? { ...point, pressure: 0, modulation: 0 } : point);
          const when = Math.max(point.when, this.time());
          this.channelGains[ch]?.gain.setTargetAtTime(channelGain(point), when, 0.005);
        }
      }
      if (profile?.gs) {
        state.program = profile.gs.program;
        state.pendingBank = profile.gs.bank;
        state.gsTone = profile.gs.gm;
        state.reverb = profile.gs.mix?.reverb ?? 40;
        state.chorus = profile.gs.mix?.chorus ?? 0;
        state.motion = response(state,profile.gs);
        if (!profile.gs.rhythm) void this.loadPreset(state.gsTone);
      }
      if (profile?.m1) {
        state.program = profile.m1.initial;
        for (const sound of Object.values(profile.m1.voices)) {
          if (sound.layers) {
            for (const layer of sound.layers) void this.loadPreset(layer.gm);
          } else if (!sound.drum) void this.loadPreset(sound.gm);
        }
      }
      state.bendSemitones = profile?.mix?.bend ?? 2;
      state.bendCents = 0;
      this.pitchWheel(ch, state.wheel);
    }
    return changed;
  }

  /** Locate within a loaded bank even if TRUE Program is off for MIDI
   * outputs. A new Start must not inherit the last voice from a prior pass. */
  chaseBanks(setup: import("./korg-m1").M1Setup, fileTick: number, when?: number) {
    for (const [lane, { m1, port, channel }] of this.profiles) {
      if (!m1) continue;
      let number = m1.initial;
      if (m1.changes) {
        for (const m of setup.timeline) {
          if (m.fileTick >= fileTick) break;
          const c = m.change;
          if (m.port === port && c.kind === "program" && c.channel === channel &&
              m1.voices[c.program]) number = c.program;
        }
      }
      this.channelAt(lane, this.time(when), true).program = number;
    }
  }

  chaseSoundCanvas(setup: GsSetup | undefined, fileTick: number, when?: number) {
    for (const [ch, { gs, port, channel }] of this.profiles) {
      if (!gs) continue;
      const state = this.channelAt(ch, this.time(when), true);
      state.program = gs.program;
      state.pendingBank = gs.bank;
      state.gsTone = gs.gm;
      if (setup && gsPrograms(gs)) {
        const start = gs.load && gs.load.fileTick < fileTick ? gs.load.before : 0;
        for (let i = start; i < setup.programs.length; i++) {
          const m = setup.programs[i];
          if (m.fileTick >= fileTick) break;
          if (m.port !== port || m.change.channel !== channel) continue;
          if (m.change.kind === "bank") {
            if (gsController(gs, 0)) state.pendingBank = m.change.bank;
          } else {
            this.selectGsProgram(state, m.change.program, !!gs.rhythm);
          }
        }
      }
      if (!gs.rhythm) void this.loadPreset(state.gsTone);
    }
  }

  private selectGsProgram(state: Channel, program: number, drum: boolean) {
    if (!drum) {
      const tone = gsTone(state.pendingBank, program);
      if (!tone) return;
      state.gsTone = tone.gm;
    }
    state.program = program;
  }

  soundCanvasPacket(bytes: ArrayLike<number>, port: number, slot?: number, when?: number) {
    if (bytes[1] !== 65 || bytes[3] !== 66) return;
    for (const [ch, part] of this.profiles) {
      if (part.port === port && part.gs && gsWritesTone(part.gs, slot, bytes)) {
        const state = this.channelAt(ch, this.time(when), true);
        state.program = part.gs.program;
        state.pendingBank = part.gs.bank;
        state.gsTone = part.gs.gm;
      }
    }
  }

  isDrumLane(ch: number): boolean {
    const profile = this.profiles.get(ch);
    if (profile?.hr16Kit !== undefined) return true;
    if (profile?.gs) return !!profile.gs.rhythm;
    if (profile?.layers) return false;
    const bank = profile?.m1;
    return bank?.voices[bank.initial]?.drum ?? this.drumChannels.has(this.portDrums ? ch : ch & 15);
  }

  private defaultGsPad(program: number, note: number): DrumTrigger | undefined {
    const sound = gsPad(program, note);
    return sound && { note, ...sound };
  }

  /** Pitched one-shots (effects and timpani) are not GM drum keys. */
  drumProgram(ch: number, note: number) {
    return this.pads.get(ch)?.get(note)?.sampleProgram;
  }

  drumSample(ch: number, note: number) {
    return this.pads.get(ch)?.get(note)?.gm ?? note;
  }

  private time(when?: number): number {
    const now = this.audioContext?.currentTime ?? 0;
    return Math.max(now, when ?? now);
  }

  /** Select the last controller snapshot at this note's time, even for a
   * live keyboard note arriving in the middle of the scheduler's lookahead. */
  private channelAt(ch: number, when: number, edit = false): Channel {
    const timeline = this.channels[ch];
    const now = this.audioContext?.currentTime ?? 0;
    while (timeline.length > 1 && timeline[1].when <= now) timeline.shift();
    let index = timeline.length - 1;
    while (index > 0 && timeline[index].when > when) index--;
    const state = timeline[index];
    if (!edit || state.when === when || when <= now) return state;
    const next = { ...state, when };
    timeline.splice(index + 1, 0, next);
    return next;
  }

  programChange(channel: number, program: number, when?: number): void {
    const ch = lane(channel);
    const profile = this.profiles.get(ch);
    if (profile?.gs) {
      if (!gsPrograms(profile.gs)) return;
      const state = this.channelAt(ch, this.time(when), true);
      this.selectGsProgram(state, program & 127, !!profile.gs.rhythm);
      if (!profile.gs.rhythm) void this.loadPreset(state.gsTone);
      return;
    }
    if (this.isDrumLane(ch) || profile?.layers) return;
    const bank = profile?.m1;
    const number = program & 0x7f;
    if (bank && (!bank.changes || !bank.voices[number])) return;
    this.channelAt(ch, this.time(when), true).program = number;
    const sound = bank?.voices[number];
    if (sound?.layers) {
      for (const layer of sound.layers) void this.loadPreset(layer.gm);
    } else void this.loadPreset(sound?.gm ?? number);
  }

  setDrumChannels(channels: Set<number>, perPort = false): void {
    this.portDrums = perPort;
    this.drumChannels = new Set(channels);
  }

  getDrumChannels(): Set<number> {
    return new Set(this.drumChannels);
  }

  setChannelMix(channel: number, volume: number, pan: number): void {
    const ch = lane(channel);
    const t = this.time();
    const state = this.channelAt(ch, t, true);
    state.volume = Math.max(0, Math.min(127, volume));
    state.pan = Math.max(0, Math.min(127, pan));
    // A mixer edit is independent of each U-series part's CC7/10
    // switches. Preserve it through already scheduled controller points.
    for (const point of this.channels[ch]) {
      point.mixerLevel = state.volume;
      point.mixerPan = state.pan;
      this.roland.mix(ch, point, Math.max(point.when, t));
    }
    this.channelGains[ch]?.gain.setTargetAtTime(channelGain(state), t, 0.005);
    this.channelPanners[ch]?.pan.setTargetAtTime(channelPan(state), t, 0.005);
    this.effects?.mix(ch, sendMix(state), t);
  }

  resetControllers(): void {
    this.setProfiles([]);
    this.cancelPortVolumes(true);
    for (let ch = 0; ch < this.channels.length; ch++) {
      this.replaceChannel(ch, defaultChannel());
    }
  }

  private replaceChannel(ch: number, state: Channel): void {
    const now = this.time();
    this.channels[ch] = [{ ...state, when: 0, sustain: false, sostenuto: false }];
    const gain = this.channelGains[ch]?.gain;
    const pan = this.channelPanners[ch]?.pan;
    gain?.cancelScheduledValues(now);
    pan?.cancelScheduledValues(now);
    gain?.setValueAtTime(channelGain(state), now);
    pan?.setValueAtTime(channelPan(state), now);
    this.roland.mix(ch, state, now, true);
  }

  controlChange(
    channel: number,
    controller: number,
    value: number,
    when?: number,
  ): void {
    const ch = lane(channel);
    const gs = this.profiles.get(ch)?.gs;
    if (gs && !gsController(gs, controller & 127)) return;
    this.initPort(ch >> 4);
    if (gs) this.prepareEffects(ch);
    const val = value & 0x7f;
    const t = this.time(when);
    const state = this.channelAt(ch, t, true);

    const [cc1,cc2] = gs?.controls?.cc ?? [];
    if (controller === 1 || controller === cc1 || controller === cc2 ||
        (controller === 2 && state.m1Controls)) {
      if (controller === 1) state.modulation = val;
      if (controller === cc1) state.cc1 = val;
      if (controller === cc2 || (controller === 2 && state.m1Controls)) state.cc2 = val;
      this.updateExpression(ch, state, t);
    }
    switch (controller & 0x7f) {
      case 0:
        if (gs) state.pendingBank = val;
        break;
      case 7: // Volume
      case 11: // Expression
        if (controller === 7) state.partVolume = state.volume = val;
        else state.expression = val;
        this.channelGains[ch]?.gain.setTargetAtTime(
          channelGain(state),
          t,
          0.005,
        );
        break;
      case 10: // Pan
        state.partPan = state.pan = val;
        this.channelPanners[ch]?.pan.setTargetAtTime(
          channelPan(state),
          t,
          0.005,
        );
        break;
      case 91:
        state.reverb = val;
        break;
      case 93:
        state.chorus = val;
        break;
      case 64: // Sustain / damper
        state.sustain = val >= 64;
        if (!state.sustain) this.releaseSustained(ch, t);
        break;
      case 66: // Sostenuto captures only keys already down at the edge.
        if (state.sostenuto === (val >= 64)) break;
        state.sostenuto = val >= 64;
        if (state.sostenuto) state.sostenutoSince = t;
        for (const voice of this.voices[ch]) {
          voice.sostenuto = state.sostenuto && (voice.pressed ?? voice.start) <= t &&
            voice.end > t && voice.state === "held";
        }
        if (!state.sostenuto && !state.sustain) this.releaseSustained(ch, t);
        break;
      case 67: // Soft pedal affects new attacks.
        state.soft = val >= 64;
        break;
      case 101:
        state.rpnMsb = val;
        break;
      case 100:
        state.rpnLsb = val;
        break;
      case 98:
      case 99: // NRPN selection cancels the active RPN.
        state.rpnMsb = state.rpnLsb = 127;
        break;
      case 6:
      case 38:
        if (!state.rpnMsb && !state.rpnLsb) {
          if (controller === 6) state.bendSemitones = val;
          else state.bendCents = Math.min(99, val);
          this.pitchWheel(ch, state.wheel, t);
        }
        break;
      case 126:
      case 127:
        state.mono = controller === 126;
        // fall through
      case 120: // All sound off
      case 123: // All notes off
        this.strikes[ch].clear();
        this.soloKeys.delete(ch);
        state.sostenuto = false;
        state.sustain = false;
        for (const voice of this.voices[ch]) {
          this.releaseVoice(voice, t, controller === 120);
        }
        break;
      case 121: // Reset all controllers
        state.expression = 127;
        state.sustain = state.sostenuto = state.soft = false;
        state.rpnMsb = state.rpnLsb = 127;
        state.pressure = state.modulation = state.cc1 = state.cc2 = 0;
        for (const voice of this.voices[ch]) {
          voice.keyBend = 0;
          voice.sostenuto = false;
          voice.pressure?.gain.setTargetAtTime(1, t, 0.005);
        }
        this.releaseSustained(ch, t);
        this.channelGains[ch]?.gain.setTargetAtTime(
          channelGain(state),
          t,
          0.005,
        );
        state.wheel = state.bend = 0;
        this.updateExpression(ch, state, t, true);
        break;
    }
    if (gs && [7, 10, 11, 91, 93, 121].includes(controller)) this.effects?.mix(ch, sendMix(state), t);
    if (controller === 7 || controller === 10 || controller === 11 || controller === 121)
      this.roland.mix(ch, state, t);
  }

  channelPressure(channel: number, value: number, when?: number): void {
    const ch = lane(channel);
    const gs = this.profiles.get(ch)?.gs;
    if (gs && !(gs.receive & 64)) return;
    if (gs?.controls && neutral(gs.controls.pressure)) return;
    const t = this.time(when);
    const state = this.channelAt(ch, t, true);
    this.initPort(ch >> 4);
    if (gs) this.prepareEffects(ch);
    state.pressure = value & 127;
    this.roland.mix(ch, state, t);
    this.updateExpression(ch, state, t);
  }

  polyPressure(
    channel: number,
    key: number,
    value: number,
    when?: number,
  ): void {
    const gs = this.profiles.get(lane(channel))?.gs;
    if (gs && !(gs.receive & 8)) return;
    const route = gs?.controls?.key;
    if (route && neutral(route)) return;
    const t = this.time(when);
    const ctx = this.audioContext;
    if (!ctx) return;
    for (const voice of this.voices[lane(channel)]) {
      if (
        voice.note !== key ||
        voice.layer?.m1?.modulation ||
        (voice.pressed ?? voice.start) > t ||
        voice.end <= t ||
        voice.state === "released"
      )
        continue;
      if (!voice.pressure) {
        // Allocate only for keys actually receiving pressure. The pooled
        // WebAudioFont envelope remains the destination of this voice.
        voice.pressure = ctx.createGain();
        voice.source.disconnect();
        voice.source.connect(voice.pressure);
        voice.pressure.connect(voice.m1Filter?.filter ?? voice.output);
      }
      const amount = (value & 127) / 127;
      voice.pressure.gain.setTargetAtTime(1 + amount * (route ? route.amplitude / 64 : 0.2), t, 0.005);
      if (route?.pitch && !voice.drum) {
        voice.keyBend = route.pitch * amount * 100;
        this.retune(voice,this.channelAt(lane(channel),t),t);
      }
    }
  }

  /** MIDI pitch bend (-8192..8191, default ±2 semitones, RPN 0). */
  pitchWheel(channel: number, value: number, when?: number): void {
    const ch = lane(channel);
    const gs = this.profiles.get(ch)?.gs;
    if (gs && !(gs.receive & 128)) return;
    const t = this.time(when);
    const state = this.channelAt(ch, t, true);
    state.wheel = Math.max(-8192, Math.min(8191, value));
    const cents =
      (state.wheel / 8192) * (state.bendSemitones * 100 + state.bendCents);
    state.bend = cents;
    if (gs?.controls || state.m1Controls) this.updateExpression(ch,state,t,true);
    else for (const voice of this.voices[ch]) this.retune(voice,state,t);
  }

  private retune(voice:Voice, state:Channel, t:number) {
    if (voice.state !== "released") {
      voice.source.detune?.setValueAtTime(pitchOffset(state,voice.layer) +
        (voice.tuning ?? 0) + (voice.keyBend ?? 0),Math.max(t,voice.start));
    }
  }

  private updateExpression(ch:number,state:Channel,t:number,bend=false) {
    const gs=this.profiles.get(ch)?.gs;
    const previous=state.motion;
    const current=response(state.m1Controls ? { ...state, pressure: 0, modulation: 0 } : state,gs);
    state.motion=current;
    if (current.level !== previous?.level || current.filter !== previous?.filter || bend) {
      this.channelGains[ch]?.gain.setTargetAtTime(channelGain(state), t, 0.005);
      if (gs) this.effects?.mix(ch,sendMix(state),t);
    }
    if (bend || state.m1Controls || current.pitch !== (previous?.pitch ?? 0)) {
      for (const voice of this.voices[ch]) {
        this.retune(voice, state, t);
        if (voice.state !== "released") voice.m1Motion?.update(state, t);
      }
    }
    if (this.vibrato.has(ch) || current.waves.some(w=>w.depth>0)) {
      this.vibratoBus(ch,current,t);
    }
  }

  private vibratoBus(ch:number,motion:Response,t:number) {
    const ctx=this.audioContext;
    if (!ctx || this.isDrumLane(ch)) return;
    let bus=this.vibrato.get(ch);
    if (!bus) {
      if(!motion.waves.some(w=>w.depth>0))return;
      bus=new Vibrato(ctx);
      this.vibrato.set(ch,bus);
      for (const v of this.voices[ch]) this.attachVibrato(ch,bus,v);
    }
    bus.set(motion,t);
  }

  private attachVibrato(ch:number,bus:Vibrato,voice:Voice) {
    if(voice.drum || voice.layer?.m1?.modulation || !voice.source.detune)return;
    const delay=this.profiles.get(ch)?.gs?.mix?.tone?.[7]??0;
    bus.connect(voice.source.detune,voice.start,Math.max(0,delay)*0.008);
  }

  noteOn(
    channel: number,
    note: number,
    velocity: number,
    when?: number,
    slot?: number,
  ): void {
    const ch = lane(channel);
    const key = note & 0x7f;
    if (velocity <= 0) {
      this.noteOff(ch, key, when, slot);
      return;
    }
    const ctx = this.audioContext;
    if (!ctx) return;
    this.initPort(ch >> 4);
    const t = this.time(when);
    const channelState = this.channelAt(ch, t);
    const profile = this.profiles.get(ch);
    const gs = profile?.gs;
    if (gs && !gsReceivesNotes(gs)) return;
    if (gs) velocity = gsVelocity(gs, velocity);
    if (channelState.soft) velocity = Math.max(1, Math.round(velocity * 0.7));
    const attack: Attack = { ctx, ch, key, velocity, t, slot, state: channelState };
    // Every strike gets an identity, including a pitch crossing from
    // an ordinary GM voice to a split, one-shot or muted key.
    const strike = ++this.serial;
    const owner = (slot ?? -1) * 128 + key;
    const queue = this.strikes[ch].get(owner) ?? [];
    if (queue.length >= 512) queue.shift();
    queue.push(strike);
    this.strikes[ch].set(owner, queue);
    const bank = profile?.m1;
    const sound = bank?.voices[channelState.program] ?? (bank && bank.voices[bank.initial]);
    const layers = profile?.layers ?? sound?.layers;
    if (layers) {
      for (const layer of layers) {
        if (key < layer.low || key > layer.high || velocity < layer.minVelocity ||
            velocity > layer.maxVelocity || layer.level <= 0) continue;
        this.startLayer(attack, layer, strike);
      }
      return;
    }
    const drum = this.isDrumLane(ch);
    const mix = profile?.mix;
    if (mix && (key < mix.low || key > mix.high)) return;
    if (bank && (velocity < bank.minVelocity || velocity > bank.maxVelocity)) return;
    const pad: DrumTrigger | undefined = drum && gs && gs.program !== channelState.program
      ? this.defaultGsPad(channelState.program, key)
      : drum ? this.pads.get(ch)?.get(key) : undefined;
    if (pad?.receive === false || pad?.level === 0 || ((bank || gs) && drum && !pad)) return;
    const nn = drum ? (pad?.sampleKey ?? pad?.gm ?? key)
      : key + (mix?.shift ?? 0) + (sound?.shift ?? 0);
    if (nn < 0 || nn > 127) return;
    const id = drum ? (pad?.sampleProgram ?? drumKey(nn))
      : gs ? channelState.gsTone : (sound?.gm ?? channelState.program);
    const mono = channelState.mono ?? (gs && !gs.poly);
    if (mono || gs?.assign === 0) {
      for (const voice of this.voices[ch]) {
        if ((mono || voice.note === key) && voice.start <= t && voice.end > t)
          this.releaseVoice(voice, t, true);
      }
    }
    const tuning = gs ? gsTuning(gs, nn, pad)
      : bank ? bank.cents + Math.round(100 * (pad?.pitch ?? 0))
      : pad?.hrTune !== undefined ? hrCents(pad.hrTune) : 0;
    this.startVoice(attack, nn, drum, id, tuning, pad, undefined, strike);
  }

  private startLayer(attack: Attack, layer: VoiceLayer, strike: number, returning = false) {
    const { ch, t, key, velocity, slot } = attack;
    const pitch = layer.fixed ?? (key + layer.shift);
    const nn = layer.drumKey ?? (layer.k1 ? Math.min(127, Math.max(0, pitch)) : pitch);
    if (nn < 0 || nn > 127) return;
    const solo = layer.assignment === "solo";
    if (solo && !returning) {
      const stacks = this.soloKeys.get(ch) ?? new Map<VoiceLayer, HeldLayer[]>();
      const down = stacks.get(layer) ?? [];
      if (down.length >= 512) down.shift();
      down.push({ key, velocity, slot, strike });
      stacks.set(layer, down);
      this.soloKeys.set(ch, stacks);
    }
    if (layer.poly || solo || layer.assignment === "poly1") {
      let first: Voice | undefined;
      let active = 0;
      for (const v of this.voices[ch]) {
        if (v.layer !== layer || (v.pressed ?? v.start) > t || v.end <= t) continue;
        if (solo || (layer.assignment === "poly1" && v.note === key)) {
          this.releaseVoice(v, t, true);
        } else if (v.state !== "released") {
          first ??= v;
          active++;
        }
      }
      if (first && layer.poly && active >= layer.poly) this.releaseVoice(first, t);
    }
    const drum = layer.drumKey !== undefined;
    // Keep the chosen drum sample even when the K1 source is pitched.
    // Out-of-range fixed notes use detune on the nearest real sample.
    const extra = layer.k1 ? 100 * (pitch - (drum ? 60 : nn)) : 0;
    this.startVoice(attack, nn, drum, drum ? drumKey(nn) : layer.gm,
      layer.cents + extra, undefined, layer, strike);
  }

  private liftSoloKey(ch: number, strike: number, t: number) {
    const stacks = this.soloKeys.get(ch);
    const ctx = this.audioContext;
    if (!stacks || !ctx) return;
    for (const [layer, down] of stacks) {
      const i = down.findIndex(v => v.strike === strike);
      if (i < 0) continue;
      down.splice(i, 1);
      const previous = down.at(-1);
      if (!previous) stacks.delete(layer);
      else if (i === down.length) {
        this.startLayer({ ...previous, ctx, ch, t, state:this.channelAt(ch, t) },
          layer, previous.strike, true);
      }
    }
    if (!stacks.size) this.soloKeys.delete(ch);
  }

  private assignHrVoice(ch: number, pad: number, voice: Voice) {
    const { group, voices } = hrAllocation(pad);
    // Kit changes in a preview may cross virtual lanes. Normal playback
    // keeps the six ports and their MIDI channels completely separate.
    const index = (this.profiles.get(ch)?.hrPreview ? -1 : ch) * 16 + group;
    const pool = this.hrPools.get(index) ?? new Set<Voice>();
    this.hrPools.set(index, pool);
    // A live hit can arrive between two attacks already queued ahead of
    // the playhead. Compare in audio time, breaking ties by strike.
    for (const hit of pool) {
      const older = hit.start <= voice.start ? hit : voice;
      const newer = older === hit ? voice : hit;
      let time = newer.start;
      if (older.end <= time || newer.end <= time) continue;
      if (voices === 2) {
        // Remember the next strike even if that sample finishes early.
        // The second following strike takes this voice back.
        const next = older.nextCrash;
        older.nextCrash = Math.min(next ?? time, time);
        if (next === undefined) continue;
        time = Math.max(time, next);
      }
      if (older.end > time) this.releaseVoice(older, time, true);
    }
    pool.add(voice);
    voice.hrPool = pool;
  }

  /** Connect only this key-down's two K1 sources. Route before the
   * pooled sample gain so it remains reusable on a later strike. */
  private pairK1(ctx: AudioContext, voices: Set<Voice>, voice: Voice, velocity: number) {
    const k1 = voice.layer?.k1;
    const am = k1?.am;
    if (!am || voice.strike === undefined) return;
    for (const other of voices) {
      if (other.strike !== voice.strike || other.state !== "held" || other.k1Am) continue;
      const sibling = other.layer?.k1;
      if (sibling?.am?.pair !== am.pair || sibling.source === k1.source) continue;
      const [base, mod] = k1.source === am.carrier ? [voice, other] : [other, voice];
      const control = mod.layer!.k1!;
      // Estimate base × (1 + depth × modulator). When the modulator
      // decays the dry carrier keeps its own pitch, gate and envelope.
      const mix = base.k1Am = ctx.createGain();
      const depth = mod.k1Am = ctx.createGain();
      mix.gain.value = 1;
      depth.gain.value = 0;
      mod.gain = depth.gain;
      shapeK1Gain(mod.gain, control, mod.start, am.depth * k1Gain(control, mod.note, velocity));
      base.source.disconnect();
      base.source.connect(mix);
      mix.connect(base.output);
      mod.source.disconnect();
      mod.source.connect(depth);
      depth.connect(mix.gain);
      return;
    }
  }

  private startVoice(
    { ctx, ch, key, velocity, t: pressed, slot, state }: Attack,
    nn: number, drum: boolean, id: number, tuning: number,
    pad?: DrumTrigger, layer?: VoiceLayer, strike?: number,
  ) {
    // Schedule directly on the audio clock so delayed hits retain their
    // spacing under UI load and remain cancellable by mute, stop or release.
    const t = pressed + (layer?.delayMs ?? 0) / 1000;
    const pan = layer?.pan ?? pad?.pan;
    const u20 = layer?.u20;
    const m1 = layer?.m1?.settings;
    const level = u20?.level ?? layer?.level ?? pad?.level ?? 127;
    const group = pad?.group ?? layer?.group;
    // A U-series instrument can mute one other source key without
    // requiring the target to mute it back. Shared GM samples are common.
    if (layer?.muteKey !== undefined) {
      for (const voice of this.voices[ch]) {
        if (voice.start <= t && voice.layer?.rhythm && voice.note === layer.muteKey)
          this.releaseVoice(voice, t);
      }
    }
    const closeHat = drum && !layer?.rhythm && group === undefined &&
      pad?.hrPad === undefined && (nn === 42 || nn === 44);
    if (group || closeHat) {
      for (const voice of this.voices[ch]) {
        if (
          voice.start <= t &&
          (group ? voice.group === group : !voice.hrPool && voice.sounding === 46)
        )
          this.releaseVoice(voice, t);
      }
    }
    const k1 = layer?.k1;
    const preset = k1?.oscillator ? undefined : this.presets.get(id);
    let target: AudioNode = this.channelGains[ch];
    const gs = this.profiles.get(ch)?.gs;
    if (this.effects && gs) {
      this.prepareEffects(ch);
      target = this.effects.target(ch, target, gs, pad);
    } else if (u20) {
      target = this.roland.target(ch, u20.mix, ctx, this.portGains[ch >> 4], this.channels[ch]);
    } else if (pan && pan !== 64 && ctx.createStereoPanner) {
      const index = (ch << 7) | pan;
      let panner = this.padPanners.get(index);
      if (!panner) {
        panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, (pan - 64) / 63);
        panner.connect(target);
        this.padPanners.set(index, panner);
      }
      target = panner;
    }
    let dynamics = k1 ? k1Gain(k1, key, velocity)
      : m1 ? m1Dynamics(m1, key, velocity)
      : u20 ? u20Velocity(u20.velocity, velocity) : Math.min(127, velocity) / 127;
    if (u20?.crossfade) {
      const mix = (velocity - 1) / 126;
      dynamics *= u20.crossfade === "soft" ? 1 - mix : mix;
    }
    if ((k1 || u20 || m1) && (!dynamics || !level)) return;
    const volume = dynamics * 0.8 * (level / 127);
    const percussive = drum || (layer?.rhythm && !layer.gate);
    const envelope = preset
      ? this.player?.queueWaveTable(
          ctx,
          target,
          preset,
          t,
          nn,
          percussive ? 1.5 : 120,
          volume,
        )
      : null;

    if (!preset && !k1?.oscillator) void this.loadPreset(id);
    const voice: Voice = envelope
      ? {
          source: envelope.audioBufferSourceNode,
          gain: envelope.gain,
          output: envelope,
          envelope,
          note: nn,
          start: envelope.when,
          end: envelope.when + envelope.duration,
          state: "held",
        }
      : this.localVoice(ctx, target, nn, volume, !!percussive, t, k1);
    if (u20?.envelope && !drum) {
      u20Gain(voice.gain, u20.envelope, voice.start, volume * (envelope ? 1 : 0.2));
    }
    if (m1 && layer?.m1 && !drum) {
      const times = m1Times(m1, key, velocity);
      const end = m1Envelope(voice.gain, m1, times, voice.start, volume * (envelope ? 1 : 0.2));
      voice.m1Release = times[3];
      voice.m1Pitch = m1Pitch(ctx, voice.source.detune, m1, velocity, voice.start);
      voice.m1Filter = m1Filter(ctx, m1, key, velocity, voice.start, m1MovesFilter(layer.m1));
      const filter = voice.m1Filter?.filter;
      voice.m1Motion = this.m1Generators.connect(
        ctx, ch, layer.m1, voice.source.detune, voice.m1Filter?.control, voice.start,
      );
      voice.m1Motion?.update(state, voice.start);
      const touch = voice.m1Motion?.amplitude;
      if (filter || touch) {
        voice.source.disconnect();
        voice.source.connect(touch ?? filter!);
        touch?.connect(filter ?? voice.output);
        filter?.connect(voice.output);
      }
      if (!m1.amp[5] && end < voice.end) {
        voice.end = end;
        voice.source.stop(end);
        if (envelope) envelope.duration = end - envelope.when;
      }
    }
    if (k1) {
      // Reuse the sample's per-strike GainNode. Allocating a new target
      // on every attack would defeat WebAudioFont's envelope pool.
      shapeK1Gain(voice.gain, k1, voice.start, volume * (envelope ? 1 : 0.2));
      const end = voice.start + k1.attack + k1.decay;
      if (!k1.sustain && end < voice.end) {
        voice.end = end;
        voice.source.stop(end);
        if (envelope) envelope.duration = end - envelope.when;
      }
    }
    // A tuned hardware pad can receive a channel bend before or after
    // the strike. Its sample key remains independent of that pitch.
    const bend = pitchOffset(state, layer);
    if (layer?.delayMs) voice.pressed = pressed;
    voice.layer = layer;
    voice.strike = strike;
    voice.drum = drum;
    voice.tuning = tuning;
    if (tuning || bend) voice.source.detune?.setValueAtTime(tuning + bend, t);
    // A live or restored strike can arrive inside an already scheduled
    // bend. Ordinary playback appends in order and never scans the queue.
    const states = this.channels[ch];
    if (states[states.length - 1].when > pressed) {
      let previous = bend;
      for (const next of states) {
        if (next.when <= pressed || next.when >= voice.end) continue;
        voice.m1Motion?.update(next, next.when);
        const cents = pitchOffset(next, layer);
        if (cents !== previous)
          voice.source.detune?.setValueAtTime(tuning + cents, Math.max(t, next.when));
        previous = cents;
      }
    }

    // Preserve repeated key presses independently. An old note-off must never
    // cut off a newer strike, including under the sustain pedal.
    const voices = this.voices[ch];
    voice.note = key;
    voice.sounding = nn;
    voice.group = group;
    voice.gate = layer?.gate ?? pad?.gate;
    voice.slot = slot;
    if (!drum && state.motion && !this.vibrato.has(ch))
      this.vibratoBus(ch,state.motion,t);
    const bus=this.vibrato.get(ch);
    if (bus) this.attachVibrato(ch,bus,voice);
    if (k1?.am) this.pairK1(ctx, voices, voice, velocity);
    voices.add(voice);
    if (pad?.hrPad !== undefined) this.assignHrVoice(ch, pad.hrPad, voice);
    voice.source.onended = () => {
      voices.delete(voice);
      voice.hrPool?.delete(voice);
      voice.m1Pitch?.close();
      voice.m1Motion?.close();
      voice.m1Filter?.close();
      voice.k1Am?.disconnect();
      voice.finishStrip?.();
      if (voice.source.detune) this.vibrato.get(ch)?.disconnect(voice.source.detune);
    };
  }

  /** Play immediately while a sample is downloading/decoding or unavailable.
   * Replaying these notes after a download would bunch attacks and lose offs. */
  private localVoice(
    ctx: AudioContext,
    target: AudioNode,
    note: number,
    volume: number,
    drum: boolean,
    t: number,
    k1?: VoiceLayer["k1"],
  ): Voice {
    const node = ctx.createGain();
    const gain = node.gain;
    const end = t + (drum ? 0.18 : 120);
    if (k1?.oscillator) {
      const source = k1Wave(ctx, k1, note, t);
      source.connect(node);
      node.connect(target);
      source.start(t);
      source.stop(end);
      return { source, gain, output: node, note, start: t, end, state: "held" };
    }
    const source = ctx.createOscillator();
    source.type = drum ? "sine" : "triangle";
    if (drum) {
      const pitch = note <= 36 ? 120 : 200 + (note - 36) * 65;
      source.frequency.setValueAtTime(pitch, t);
      source.frequency.exponentialRampToValueAtTime(pitch / 3, t + 0.08);
    } else {
      source.frequency.setValueAtTime(440 * 2 ** ((note - 69) / 12), t);
    }
    gain.setValueAtTime(0, t);
    gain.linearRampToValueAtTime(volume * (drum ? 0.4 : 0.2), t + 0.003);
    if (!drum) gain.exponentialRampToValueAtTime(volume * 0.09, t + 0.2);
    gain.exponentialRampToValueAtTime(0.0001, end);
    source.connect(node);
    node.connect(target);
    source.start(t);
    source.stop(end);
    return { source, gain, output: node, note, start: t, end, state: "held" };
  }

  noteOff(channel: number, note: number, when?: number, slot?: number): void {
    const ch = lane(channel);
    // Drum machines often send a release just one tick after the strike.
    // Use the voice's original behavior even after a live patch swap.
    // Stop, mute and panic still cut a one-shot's tail.
    const t = this.time(when);
    const owner = (slot ?? -1) * 128 + (note & 0x7f);
    const queue = this.strikes[ch].get(owner);
    const strike = queue?.shift();
    if (queue && !queue.length) this.strikes[ch].delete(owner);
    for (const voice of this.voices[ch]) {
      if (
        voice.strike !== strike ||
        voice.layer?.m1?.hold ||
        ((voice.layer?.drumKey !== undefined || voice.layer?.rhythm) && !voice.gate) ||
        (voice.drum && !voice.gate) ||
        voice.slot !== slot ||
        voice.note !== (note & 0x7f) ||
        voice.state !== "held"
      )
        continue;
      this.liftVoice(ch, voice, t);
      if (strike === undefined) break;
    }
    if (strike !== undefined) this.liftSoloKey(ch, strike, t);
  }

  /** Mute includes notes already queued ahead of the playhead, even if
   * their corresponding note-off is also queued. Keep other slots audible. */
  silenceTrack(slot: number): void {
    const now = this.time();
    for (const [ch, stacks] of this.soloKeys) {
      for (const [layer, down] of stacks) {
        const other = down.filter(v => v.slot !== slot);
        if (other.length) stacks.set(layer, other);
        else stacks.delete(layer);
      }
      if (!stacks.size) this.soloKeys.delete(ch);
    }
    for (const queue of this.strikes) {
      for (const owner of queue.keys()) if (Math.floor(owner / 128) === slot) queue.delete(owner);
    }
    for (const voices of this.voices) {
      for (const voice of voices) {
        if (voice.slot === slot) this.releaseVoice(voice, now, true);
      }
    }
  }

  /** The pedal-up callback may already have run for a future audio
   * deadline before this note was inserted. Follow those transitions
   * once, then leave any remaining hold to incoming controller events. */
  private liftVoice(ch: number, voice: Voice, when: number): void {
    const state = this.channelAt(ch, when);
    const down = voice.pressed ?? voice.start;
    voice.sostenuto = state.sostenuto && (state.sostenutoSince > down ||
      (state.sostenutoSince === down && !!voice.sostenuto));
    const damper = voice.layer?.receiveHold !== false;
    if (!voice.sostenuto && !(damper && state.sustain)) {
      this.releaseVoice(voice, when);
      return;
    }
    voice.state = "sustained";
    const states = this.channels[ch];
    if (states[states.length - 1].when <= when) return;
    for (const next of states) {
      if (next.when <= when) continue;
      // A later press cannot recapture a key that is already up.
      voice.sostenuto &&= next.sostenuto;
      if (!voice.sostenuto && !(damper && next.sustain)) {
        this.releaseVoice(voice, next.when);
        return;
      }
    }
  }

  private releaseSustained(ch: number, when: number): void {
    for (const voice of this.voices[ch]) {
      if (voice.state === "sustained" && !voice.sostenuto) this.releaseVoice(voice, when);
    }
  }

  private releaseVoice(voice: Voice, when: number, silence = false): void {
    if (voice.state === "released" && !silence) return;
    voice.state = "released";
    const { envelope, gain, source, end } = voice;
    if (when >= end) return;
    if (envelope && envelope.audioBufferSourceNode !== source) return;

    // Cancel WebAudioFont's later envelope ramps before fading. Shorten its
    // pool reservation too, so dense passages reuse finished GainNodes.
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(when);
    else gain.cancelScheduledValues(when);
    const release = voice.m1Release ?? voice.layer?.k1?.release ?? (!voice.drum ? voice.layer?.u20?.envelope?.release : undefined);
    if (!silence && when > voice.start) voice.m1Pitch?.release(when);
    if (voice.m1Filter && !silence && when > voice.start) {
      const { envelope: cutoff, target, release: seconds } = voice.m1Filter;
      if (cutoff.cancelAndHoldAtTime) cutoff.cancelAndHoldAtTime(when);
      else cutoff.cancelScheduledValues(when);
      cutoff.setTargetAtTime(target, when, seconds / 5);
    }
    gain.setTargetAtTime(release ? 0 : 0.0001, when, silence ? 0.002 : release ? release / 6 : 0.012);
    // Key up during the delay must cancel the source before it starts.
    // A release ramp here could make a short, unintended hit audible.
    const tail = voice.pressed !== undefined && when <= voice.start
      ? 0 : silence ? (when <= voice.start ? 0 : 0.012) : release ?? 0.065;
    voice.end = Math.min(end, when + tail);
    source.stop(voice.end);
    if (envelope) envelope.duration = Math.max(0, voice.end - envelope.when);
  }

  playClick(accent: boolean, when?: number, atari = false): void {
    if (!this.audioContext || !this.masterGain) return;
    const t = this.time(when);
    if (atari) {
      const ctx = this.audioContext;
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * atariClickSeconds), ctx.sampleRate);
      renderAtariClick(buffer.getChannelData(0), ctx.sampleRate, t);
      // The Atari has one tone A. A rapid subdivision retriggers that
      // channel instead of layering a second oscillator on top of it.
      if (this.lastAtariClick && this.lastAtariClick.end > t)
        this.lastAtariClick.source.stop(t);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      this.clicks.add(source);
      source.onended = () => {
        this.clicks.delete(source);
        if (this.lastAtariClick?.source === source) this.lastAtariClick = undefined;
      };
      source.connect(this.masterGain);
      source.start(t);
      this.lastAtariClick = { source, start: t, end: t + buffer.duration };
      return;
    }
    const osc = this.audioContext.createOscillator();
    const gain = this.audioContext.createGain();
    osc.type = accent ? "triangle" : "sine";
    osc.frequency.setValueAtTime(accent ? 1560 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 880 : 580, t + 0.028);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(accent ? 0.5 : 0.28, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

    this.clicks.add(osc);
    osc.onended = () => this.clicks.delete(osc);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.036);
  }

  cancelClicks(finishBeat = false): void {
    const now = this.time();
    const keep = finishBeat && this.lastAtariClick && this.lastAtariClick.start <= now
      ? this.lastAtariClick.source : undefined;
    for (const click of this.clicks) {
      if (click === keep) continue;
      click.stop(now);
      this.clicks.delete(click);
    }
    if (!keep) this.lastAtariClick = undefined;
  }

  /** Cancel scheduled as well as sounding voices, clicks and mixer changes. */
  panic(finishBeat = false): void {
    this.cancelClicks(finishBeat);
    this.hrPools.clear();
    this.cancelPortVolumes(false);
    this.soloKeys.clear();
    for (const queue of this.strikes) queue.clear();
    const now = this.time();
    for (let ch = 0; ch < this.channels.length; ch++) {
      this.replaceChannel(ch, this.channelAt(ch, now));
      for (const voice of this.voices[ch]) {
        voice.source.stop(now);
        if (voice.envelope) voice.envelope.duration = 0;
      }
      this.voices[ch].clear();
    }
    if (this.audioContext) this.player?.cancelQueue(this.audioContext);
    for (const finish of this.retiring) finish();
    this.retireTargets(this.effects?.clear());
    this.retireTargets(this.roland.clear());
    for(const bus of this.vibrato.values()) bus.close();
    this.vibrato.clear();
  }

  setVolume(volume: number): void {
    if (this.masterGain) {
      this.masterGain.gain.value = Math.max(0, Math.min(1, volume));
    }
  }

  async preloadForSong(
    programs: number[],
    drumNotes: number[] = [],
  ): Promise<void> {
    const ids = new Set([...programs, ...drumNotes.map(drumKey)]);
    await Promise.all([...ids].map((id) => this.loadPreset(id)));
  }

  destroy(): void {
    this.panic();
    void this.audioContext?.close();
    this.audioContext = null;
    this.decodeContext = null;
    this.masterGain = null;
    this.effects = undefined;
    this.player = null;
    this.portGains = [];
    this.padPanners.clear();
    this.channelGains = [];
    this.channelPanners = [];
    this.presets.clear();
    this.loading.clear();
    this.retryAfter.clear();
  }

  getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  // ─── Instrument loading ────────────────────────────────────────────

  private loadPreset(id: number): Promise<void> | undefined {
    if (typeof window === "undefined" || this.presets.has(id)) return;
    const inFlight = this.loading.get(id);
    if (inFlight) return inFlight;
    if ((this.retryAfter.get(id) ?? 0) > Date.now()) return;

    const request = this.preparePreset(id)
      .catch((error) => {
        // Avoid starting another failed network request on every note.
        this.retryAfter.set(id, Date.now() + 30_000);
        console.warn(
          `[GM] Using local sound for ${fontKey(id).variable}`,
          error,
        );
      })
      .finally(() => this.loading.delete(id));
    this.loading.set(id, request);
    return request;
  }

  private async preparePreset(id: number): Promise<void> {
    const { variable, url } = fontKey(id);
    const globals = window as unknown as {
      WebAudioFontPlayer?: new () => WebAudioFontPlayer;
      [key: string]: unknown;
    };
    if (!globals.WebAudioFontPlayer && !this.playerScript) {
      this.playerScript = this.loadScript(
        "/webaudiofont/WebAudioFontPlayer.js",
      ).finally(() => {
        this.playerScript = null;
      });
    }
    await Promise.all([
      this.playerScript,
      globals[variable] || this.loadScript(url),
    ]);
    if (!this.loading.has(id)) return; // destroyed during download
    const preset = globals[variable] as Preset;
    if (!globals.WebAudioFontPlayer || !preset?.zones?.length) {
      throw new Error("Missing SoundFont player or preset");
    }
    this.player ??= new globals.WebAudioFontPlayer();
    // Loading the file normally precedes a playback gesture. Decode with a
    // silent context in that case, keeping the live context gesture-bound.
    const ctx =
      this.audioContext ??
      (this.decodeContext ??= new OfflineAudioContext(1, 1, 44100));
    // The vendored player unpacks each zone synchronously before starting
    // its async decode. Keep those decodes parallel, but publish the preset
    // only once every zone is ready. Handle failures even while yielding.
    const decodes: Promise<unknown>[] = [];
    const decoder: Pick<BaseAudioContext, "createBuffer" | "decodeAudioData"> = {
      createBuffer: ctx.createBuffer.bind(ctx),
      decodeAudioData: (data, success) => {
        const decoded = ctx.decodeAudioData(data).then((buffer) => {
          success?.(buffer);
          return buffer;
        });
        // The completeness check below also covers failed decodes.
        decodes.push(decoded.catch(() => undefined));
        return decoded;
      },
    };
    let sliceStart = performance.now();
    for (let i = 0; i < preset.zones.length; i++) {
      if (i > 0 && performance.now() - sliceStart >= 5) {
        await yieldToBrowser();
        if (!this.loading.has(id) || !this.player) return;
        sliceStart = performance.now();
      }
      this.player.adjustPreset(decoder, { zones: [preset.zones[i]] });
    }
    await Promise.all(decodes);
    if (preset.zones.some((zone) => !zone.buffer)) {
      throw new Error("Incomplete SoundFont preset");
    }
    if (this.loading.has(id)) this.presets.set(id, preset);
  }

  private loadScript(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load font: ${url}`));
      document.head.appendChild(script);
    });
  }
}
