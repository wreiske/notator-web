/**
 * GM SoundFont Synthesizer
 *
 * Uses WebAudioFont to provide General MIDI instrument samples for realistic
 * playback, backed by a per-channel Web Audio mixer bus supporting:
 * - All 128 GM programs (loaded from FluidR3_GM SoundFont)
 * - Full GM drum kit on drum channels (default: channel 10 / MIDI ch 9)
 * - Per-channel CC7 Volume, CC11 Expression, CC10 Pan
 * - CC64 Sustain (Damper) Pedal hold/release
 * - CC120 All Sound Off, CC121 Reset All Controllers, CC123 All Notes Off
 * - Pitch Wheel (±2 semitones live detune on active voices + new notes)
 * - Synthesized Atari ST / Notator metronome click (no CDN dependency)
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

declare class WebAudioFontPlayer {
  loader: any;
  queueWaveTable(
    audioContext: AudioContext,
    target: AudioNode,
    preset: any,
    when: number,
    pitch: number,
    duration: number,
    volume?: number,
    slides?: any[],
  ): any;
  cancelQueue(audioContext: AudioContext): void;
  adjustPreset(audioContext: AudioContext, preset: any): void;
}

/** CDN base URL for WebAudioFont instrument data */
const FONT_CDN = "https://surikov.github.io/webaudiofontdata/sound/";

function getInstrumentKey(program: number): {
  variable: string;
  url: string;
} {
  const p = String(program * 10).padStart(4, "0");
  return {
    variable: `_tone_${p}_FluidR3_GM_sf2_file`,
    url: `${FONT_CDN}${p}_FluidR3_GM_sf2_file.js`,
  };
}

function getDrumKey(noteNumber: number): {
  variable: string;
  url: string;
} {
  const nn = Math.max(35, Math.min(81, noteNumber));
  return {
    variable: `_drum_${nn}_0_SBLive_sf2`,
    url: `${FONT_CDN}128${nn}_0_SBLive_sf2.js`,
  };
}

interface ActiveEnvelope {
  envelope: any;
  channel: number;
  note: number;
}

interface PendingNote {
  channel: number;
  note: number;
  velocity: number;
  when: number;
}

export class SynthFallback {
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private channelGains: GainNode[] = [];
  private channelPanners: (StereoPannerNode | null)[] = [];
  private player: WebAudioFontPlayer | null = null;

  /** Loaded instrument presets by GM program number */
  private instruments: Map<number, any> = new Map();
  /** Loaded drum presets by MIDI note number */
  private drums: Map<number, any> = new Map();
  /** Currently active note envelopes (key = channel * 128 + note) */
  private activeNotes: Map<number, ActiveEnvelope> = new Map();
  /** Per-channel program assignment (default: 0 = Acoustic Grand Piano) */
  private channelPrograms: number[] = new Array(16).fill(0);
  /** Per-channel CC7 Volume (0..127, default 100) */
  private channelVolume: number[] = new Array(16).fill(100);
  /** Per-channel CC11 Expression (0..127, default 127) */
  private channelExpression: number[] = new Array(16).fill(127);
  /** Per-channel CC10 Pan (0..127, default 64 = center) */
  private channelPan: number[] = new Array(16).fill(64);
  /** Per-channel Pitch Bend in cents (±200 cents = ±2 semitones) */
  private channelPitchBendCents: number[] = new Array(16).fill(0);
  /** Per-channel CC64 Sustain pedal state */
  private sustainDown: boolean[] = new Array(16).fill(false);
  /** Notes waiting to release when CC64 sustain pedal lifts */
  private sustainedNotes: Set<number>[] = Array.from(
    { length: 16 },
    () => new Set<number>(),
  );

  /** Channels routed to drum patches (default: channel 9 / GM ch 10) */
  private drumChannels: Set<number> = new Set([9]);
  /** Set of instruments currently being loaded */
  private loading: Set<string> = new Set();
  /** Notes waiting for their instrument to load */
  private pendingNotes: Map<string, PendingNote[]> = new Map();

  /** Initialize the audio context, per-channel mixer, and WebAudioFont player */
  async init(): Promise<void> {
    if (this.audioContext && this.player) {
      if (this.audioContext.state === "suspended") {
        await this.audioContext.resume();
      }
      return;
    }

    if (!this.audioContext) {
      this.audioContext = new AudioContext();
      this.masterGain = this.audioContext.createGain();
      this.masterGain.gain.value = 0.55;
      this.masterGain.connect(this.audioContext.destination);

      this.channelGains = [];
      this.channelPanners = [];
      for (let ch = 0; ch < 16; ch++) {
        const gain = this.audioContext.createGain();
        gain.gain.value =
          (this.channelVolume[ch] / 127) * (this.channelExpression[ch] / 127);
        let panner: StereoPannerNode | null = null;
        if (typeof this.audioContext.createStereoPanner === "function") {
          panner = this.audioContext.createStereoPanner();
          panner.pan.value = Math.max(
            -1,
            Math.min(1, (this.channelPan[ch] - 64) / 63),
          );
          gain.connect(panner);
          panner.connect(this.masterGain);
        } else {
          gain.connect(this.masterGain);
        }
        this.channelGains.push(gain);
        this.channelPanners.push(panner);
      }
    }

    if (this.audioContext.state === "suspended") {
      await this.audioContext.resume();
    }

    if (!(window as any).WebAudioFontPlayer) {
      await this.loadScript("/webaudiofont/WebAudioFontPlayer.js");
    }

    if ((window as any).WebAudioFontPlayer && !this.player) {
      this.player = new (
        window as any
      ).WebAudioFontPlayer() as WebAudioFontPlayer;
      this.loadInstrument(0);
      this.preloadDrumKit();
    }
  }

  /** Set program (instrument) for a channel */
  programChange(channel: number, program: number): void {
    const ch = channel & 0x0f;
    if (this.drumChannels.has(ch)) return;
    this.channelPrograms[ch] = program & 0x7f;
    this.loadInstrument(program & 0x7f);
  }

  /** Configure which channels are routed to drum patches */
  setDrumChannels(channels: Set<number>): void {
    this.drumChannels = new Set(channels);
  }

  /** Get the current drum channel set */
  getDrumChannels(): Set<number> {
    return new Set(this.drumChannels);
  }

  /** Set initial channel volume (0-127) and pan (0-127) from Channel Map */
  setChannelMix(channel: number, volume: number, pan: number): void {
    const ch = channel & 0x0f;
    this.channelVolume[ch] = Math.max(0, Math.min(127, volume));
    this.channelPan[ch] = Math.max(0, Math.min(127, pan));
    const t = this.audioContext?.currentTime ?? 0;
    this.applyChannelGain(ch, t);
    this.applyChannelPan(ch, t);
  }

  /** Reset all 16 channel controllers (Volume, Expression, Pan, Pitch Bend, Sustain) */
  resetControllers(): void {
    const t = this.audioContext?.currentTime ?? 0;
    for (let ch = 0; ch < 16; ch++) {
      this.channelVolume[ch] = 100;
      this.channelExpression[ch] = 127;
      this.channelPan[ch] = 64;
      this.channelPitchBendCents[ch] = 0;
      this.sustainDown[ch] = false;
      this.sustainedNotes[ch].clear();
      this.applyChannelGain(ch, t);
      this.applyChannelPan(ch, t);
    }
  }

  /** Handle MIDI Control Change messages (CC7, CC10, CC11, CC64, CC120/121/123) */
  controlChange(
    channel: number,
    controller: number,
    value: number,
    when?: number,
  ): void {
    const ch = channel & 0x0f;
    const val = value & 0x7f;
    const t = Math.max(
      this.audioContext?.currentTime ?? 0,
      when ?? this.audioContext?.currentTime ?? 0,
    );

    switch (controller & 0x7f) {
      case 7: // Channel Volume
        this.channelVolume[ch] = val;
        this.applyChannelGain(ch, t);
        break;
      case 11: // Expression
        this.channelExpression[ch] = val;
        this.applyChannelGain(ch, t);
        break;
      case 10: // Pan
        this.channelPan[ch] = val;
        this.applyChannelPan(ch, t);
        break;
      case 64: // Sustain / Damper Pedal
        if (val >= 64) {
          this.sustainDown[ch] = true;
        } else {
          this.sustainDown[ch] = false;
          if (this.sustainedNotes[ch].size > 0) {
            for (const note of this.sustainedNotes[ch]) {
              this.releaseVoice(ch, note, t);
            }
            this.sustainedNotes[ch].clear();
          }
        }
        break;
      case 120: // All Sound Off
      case 123: // All Notes Off
        this.sustainDown[ch] = false;
        this.sustainedNotes[ch].clear();
        this.releaseChannelVoices(ch, t);
        break;
      case 121: // Reset All Controllers
        this.channelExpression[ch] = 127;
        this.channelPitchBendCents[ch] = 0;
        this.sustainDown[ch] = false;
        for (const note of this.sustainedNotes[ch]) {
          this.releaseVoice(ch, note, t);
        }
        this.sustainedNotes[ch].clear();
        this.applyChannelGain(ch, t);
        this.applyChannelDetune(ch, 0, t);
        break;
    }
  }

  /** Handle MIDI Pitch Wheel (-8192..8191, 0 = center, ±2 semitones) */
  pitchWheel(channel: number, value: number, when?: number): void {
    const ch = channel & 0x0f;
    const cents = (Math.max(-8192, Math.min(8191, value)) / 8192) * 200;
    this.channelPitchBendCents[ch] = cents;
    const t = Math.max(
      this.audioContext?.currentTime ?? 0,
      when ?? this.audioContext?.currentTime ?? 0,
    );
    this.applyChannelDetune(ch, cents, t);
  }

  /** Start a note with SoundFont samples. */
  noteOn(channel: number, note: number, velocity: number, when?: number): void {
    const ch = channel & 0x0f;
    const nn = note & 0x7f;
    if (velocity <= 0) {
      this.noteOff(ch, nn, when);
      return;
    }
    if (!this.audioContext || !this.masterGain || !this.player) return;

    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    // Re-striking a note releases any previous voice (even if sustained)
    this.sustainedNotes[ch].delete(nn);
    this.releaseVoice(ch, nn, when);

    const key = ch * 128 + nn;
    const volume = (Math.min(127, velocity) / 127) * 0.8;
    const scheduledTime = Math.max(
      this.audioContext.currentTime,
      when ?? this.audioContext.currentTime,
    );
    const target = this.channelGains[ch] ?? this.masterGain;

    if (this.drumChannels.has(ch)) {
      const preset = this.drums.get(nn);
      if (!preset) {
        const drumKey = getDrumKey(nn).variable;
        this.queuePendingNote(drumKey, {
          channel: ch,
          note: nn,
          velocity,
          when: scheduledTime,
        });
        this.loadDrum(nn);
        return;
      }

      const envelope = this.player.queueWaveTable(
        this.audioContext,
        target,
        preset,
        scheduledTime,
        nn,
        1.5,
        volume,
      );

      this.activeNotes.set(key, { envelope, channel: ch, note: nn });
    } else {
      const program = this.channelPrograms[ch] || 0;
      const preset = this.instruments.get(program);

      if (!preset) {
        const instrKey = getInstrumentKey(program).variable;
        this.queuePendingNote(instrKey, {
          channel: ch,
          note: nn,
          velocity,
          when: scheduledTime,
        });
        this.loadInstrument(program);
        return;
      }

      const envelope = this.player.queueWaveTable(
        this.audioContext,
        target,
        preset,
        scheduledTime,
        nn,
        10,
        volume,
      );

      const cents = this.channelPitchBendCents[ch];
      if (cents !== 0) {
        try {
          envelope?.audioBufferSourceNode?.detune?.setValueAtTime(
            cents,
            scheduledTime,
          );
        } catch {
          // Ignore if detune unsupported
        }
      }

      this.activeNotes.set(key, { envelope, channel: ch, note: nn });
    }
  }

  /** Stop a note (respects CC64 sustain pedal on melodic channels). */
  noteOff(channel: number, note: number, when?: number): void {
    if (!this.audioContext) return;
    const ch = channel & 0x0f;
    const nn = note & 0x7f;

    if (!this.drumChannels.has(ch) && this.sustainDown[ch]) {
      if (this.activeNotes.has(ch * 128 + nn)) {
        this.sustainedNotes[ch].add(nn);
      }
      return;
    }

    this.releaseVoice(ch, nn, when);
  }

  /** Synthesized crisp Notator / Atari ST metronome click */
  playClick(accent: boolean, when?: number): void {
    if (!this.audioContext || !this.masterGain) return;
    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    const t = Math.max(
      this.audioContext.currentTime,
      when ?? this.audioContext.currentTime,
    );

    const osc = this.audioContext.createOscillator();
    const gain = this.audioContext.createGain();
    osc.type = accent ? "triangle" : "sine";
    osc.frequency.setValueAtTime(accent ? 1560 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 880 : 580, t + 0.028);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(accent ? 0.5 : 0.28, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.036);
  }

  /** Stop all notes and clear sustain state */
  panic(): void {
    if (!this.audioContext) return;

    for (let ch = 0; ch < 16; ch++) {
      this.sustainDown[ch] = false;
      this.sustainedNotes[ch].clear();
    }
    this.pendingNotes.clear();

    for (const [key, active] of this.activeNotes) {
      try {
        if (active.envelope?.audioBufferSourceNode) {
          active.envelope.audioBufferSourceNode.stop(0);
        }
      } catch {
        // Already stopped
      }
      this.activeNotes.delete(key);
    }

    try {
      this.player?.cancelQueue(this.audioContext);
    } catch {
      // Ignore
    }
  }

  /** Set master volume (0-1) */
  setVolume(volume: number): void {
    if (this.masterGain) {
      this.masterGain.gain.value = Math.max(0, Math.min(1, volume));
    }
  }

  /** Preload all instruments that a song uses (by GM program numbers). */
  async preloadForSong(programs: number[]): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const program of programs) {
      if (!this.instruments.has(program)) {
        promises.push(this.loadInstrument(program));
      }
    }
    if (promises.length > 0) {
      await Promise.all(promises);
    }
  }

  /** Clean up resources */
  destroy(): void {
    this.panic();
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    this.channelGains = [];
    this.channelPanners = [];
    this.instruments.clear();
    this.drums.clear();
    this.pendingNotes.clear();
  }

  /** Get the AudioContext (for computing scheduled times externally) */
  getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  // ─── Internal Helpers ───────────────────────────────────────────────

  private applyChannelGain(ch: number, when: number): void {
    const node = this.channelGains[ch];
    if (!node || !this.audioContext) return;
    const value =
      (this.channelVolume[ch] / 127) * (this.channelExpression[ch] / 127);
    try {
      node.gain.setTargetAtTime(value, when, 0.005);
    } catch {
      node.gain.value = value;
    }
  }

  private applyChannelPan(ch: number, when: number): void {
    const node = this.channelPanners[ch];
    if (!node || !this.audioContext) return;
    const pan = Math.max(-1, Math.min(1, (this.channelPan[ch] - 64) / 63));
    try {
      node.pan.setTargetAtTime(pan, when, 0.005);
    } catch {
      node.pan.value = pan;
    }
  }

  private applyChannelDetune(ch: number, cents: number, when: number): void {
    for (const active of this.activeNotes.values()) {
      if (active.channel !== ch) continue;
      try {
        active.envelope?.audioBufferSourceNode?.detune?.setValueAtTime(
          cents,
          when,
        );
      } catch {
        // Ignore
      }
    }
  }

  private releaseVoice(ch: number, note: number, when?: number): void {
    if (!this.audioContext) return;
    const key = ch * 128 + note;
    const active = this.activeNotes.get(key);
    if (!active || !active.envelope) return;

    const now = this.audioContext.currentTime;
    const t = Math.max(now, when ?? now);
    try {
      if (active.envelope.gain?.setTargetAtTime) {
        active.envelope.gain.setTargetAtTime(0.0001, t, 0.014);
      }
      if (active.envelope.audioBufferSourceNode) {
        active.envelope.audioBufferSourceNode.stop(t + 0.065);
      }
    } catch {
      // Already stopped
    }

    this.activeNotes.delete(key);
  }

  private releaseChannelVoices(ch: number, when?: number): void {
    const notes: number[] = [];
    for (const active of this.activeNotes.values()) {
      if (active.channel === ch) notes.push(active.note);
    }
    for (const note of notes) {
      this.releaseVoice(ch, note, when);
    }
  }

  // ─── Internal Loading ───────────────────────────────────────────────

  private async loadInstrument(program: number): Promise<void> {
    if (this.instruments.has(program)) return;

    const { variable, url } = getInstrumentKey(program);
    if (this.loading.has(variable)) return;
    this.loading.add(variable);

    try {
      if ((window as any)[variable]) {
        const preset = (window as any)[variable];
        if (this.audioContext && this.player) {
          this.player.adjustPreset(this.audioContext, preset);
        }
        this.instruments.set(program, preset);
        this.replayPendingNotes(variable);
        return;
      }

      await this.loadScript(url);

      const preset = (window as any)[variable];
      if (preset && this.audioContext && this.player) {
        this.player.adjustPreset(this.audioContext, preset);
        this.instruments.set(program, preset);
        this.replayPendingNotes(variable);
      }
    } catch (err) {
      console.warn(`[GM] Failed to load program ${program}:`, err);
    } finally {
      this.loading.delete(variable);
    }
  }

  private async loadDrum(noteNumber: number): Promise<void> {
    if (this.drums.has(noteNumber)) return;

    const { variable, url } = getDrumKey(noteNumber);
    if (this.loading.has(variable)) return;
    this.loading.add(variable);

    try {
      if ((window as any)[variable]) {
        const preset = (window as any)[variable];
        if (this.audioContext && this.player) {
          this.player.adjustPreset(this.audioContext, preset);
        }
        this.drums.set(noteNumber, preset);
        this.replayPendingNotes(variable);
        return;
      }

      await this.loadScript(url);

      const preset = (window as any)[variable];
      if (preset && this.audioContext && this.player) {
        this.player.adjustPreset(this.audioContext, preset);
        this.drums.set(noteNumber, preset);
        this.replayPendingNotes(variable);
      }
    } catch (err) {
      console.warn(`[GM] Failed to load drum ${noteNumber}:`, err);
    } finally {
      this.loading.delete(variable);
    }
  }

  private preloadDrumKit(): void {
    const commonDrums = [
      35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52,
      53, 54, 55, 56, 57,
    ];
    for (const note of commonDrums) {
      this.loadDrum(note);
    }
  }

  private queuePendingNote(variableKey: string, pending: PendingNote): void {
    const list = this.pendingNotes.get(variableKey) || [];
    list.push(pending);
    this.pendingNotes.set(variableKey, list);
  }

  private replayPendingNotes(variableKey: string): void {
    const pending = this.pendingNotes.get(variableKey);
    if (!pending || pending.length === 0) return;
    this.pendingNotes.delete(variableKey);

    if (!this.audioContext) return;

    const now = this.audioContext.currentTime;
    for (const p of pending) {
      if (p.when >= now - 0.1) {
        const when = Math.max(now, p.when);
        this.noteOn(p.channel, p.note, p.velocity, when);
      }
    }
  }

  private loadScript(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "text/javascript";
      script.src = url;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load font: ${url}`));
      document.head.appendChild(script);
    });
  }
}
