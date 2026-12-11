/**
 * Notator SL 3.21 Playback & Recording Engine
 *
 * Sample-accurate lookahead scheduler supporting:
 * - Authentic Pattern Mode (`ARRANGE --`) vs Arrange Mode (`ARRANGE ON`)
 * - Zero-drift Arrange row transitions & pattern looping
 * - Live tempo scaling (`setTempo`) that rebases playback seamlessly
 * - Song-absolute Cycle locators (works across multiple Arrange rows!)
 * - Per-event MIDI channels for `channel == 0` (`*` original-channel) tracks
 * - Full MIDI expression dispatch (CC7/10/11/64, Pitch Wheel, Program, SysEx)
 * - Time-signature-aware metronome click (`CLICK`)
 * - Authentic Notator transport (`START`, `CONT`, two-stage `STOP`, `<<`/`>>`)
 * - Live MIDI recording (`RECORD`, `PUNCH`, `DROP`, `AUTODROP`)
 */

import type {
  ArrangementEntry,
  EditedNote,
  LocateChaseResult,
  Pattern,
  PlaySource,
  SignatureChange,
  SongData,
  TempoChange,
  TrackEvent,
} from "@/lib/son-parser/types";
import { SynthFallback } from "@/lib/midi/synth-fallback";
import {
  type MidiOutput,
  aftertouch as midiAftertouch,
  channelPressure as midiChannelPressure,
  controlChange as midiControlChange,
  noteOff as midiNoteOff,
  noteOn as midiNoteOn,
  panic as midiPanic,
  pitchWheel as midiPitchWheel,
  programChange as midiProgramChange,
  sendSysEx as midiSendSysEx,
} from "@/lib/midi/web-midi";

export type PlaybackState = "stopped" | "playing" | "paused";

export interface PlaybackCallbacks {
  onStateChange?: (state: PlaybackState) => void;
  /**
   * Fires during playback and seeks.
   * - `entryTick`: tick relative to current arrangement row or pattern
   * - `songTick`: song-absolute tick (equals `entryTick` in Pattern mode)
   * - `patternTick`: live tick inside the currently active lead pattern
   */
  onPositionChange?: (
    entryTick: number,
    songTick?: number,
    patternTick?: number,
  ) => void;
  onTrackEvent?: (trackIndex: number, event: TrackEvent) => void;
  /** Called when the active pattern changes */
  onPatternChange?: (patternIndex: number) => void;
  /** Called when the active arrangement entry changes */
  onArrangementChange?: (
    arrangementIndex: number,
    patternIndex: number,
  ) => void;
  /** Called when ARRANGE ON/-- mode changes */
  onArrangeModeChange?: (arrangeMode: boolean) => void;
  /** Called when live recording completes (on Drop or Stop) with captured notes */
  onRecordedTake?: (notes: EditedNote[], patternIndex: number) => void;
  /** Called when live recording active state changes (e.g. entering/leaving Autodrop window) */
  onRecordingStateChange?: (recording: boolean) => void;
  /** Called during pre-roll Count-In (beatsRemaining = 4..1, then 0 when done) */
  onCountInChange?: (beatsRemaining: number) => void;
  /** Called when external MIDI Clock slave updates live master BPM */
  onExternalTempoChange?: (bpm: number) => void;
}

export type SyncMode = "internal" | "midiClock";
export type RecordMode = "overdub" | "fresh" | "tempo";

/** Rust Slot-1 Real-Time Recording backend (`crates/son-parser/src/record.rs`). */
export interface RecordingBackend {
  start: (
    mode: "fresh" | "overdub" | "punch" | "tempo",
    patternIndex: number,
  ) => void;
  ingestMidi: (viewTick: number, bytes: number[]) => void;
  punchIn: (viewTick: number) => void;
  punchOut: (viewTick: number) => void;
  cycleWrap: () => void;
  commit: (patternIndex: number) => number;
  cancel: () => void;
}

export interface MidiClockTransport {
  sendRealtime: (statusByte: number, timestamp?: number) => void;
  sendSpp: (midiBeats16th: number, timestamp?: number) => void;
}

interface ScheduledTrack {
  /** Events to play, ticks relative to the start of the entry */
  events: TrackEvent[];
  /** Per-event MIDI output channel (0..15) aligned 1:1 with `events` */
  eventChannels?: number[];
  nextEventIndex: number;
  channel: number;
  /** Notator MIDI Port (0..5 = Ports A..F) */
  port: number;
  /** Index in the pattern shown in the UI (activity lights), or -1 */
  uiIndex: number;
  /** Track slot in the file; mute and solo belong to the track */
  slot: number;
  /** Identifies the track across arrangement rows: chain, pattern, track */
  key: string;
  /** Pattern tick at the start of the entry (to recognise a continuation) */
  offset: number;
  /** Active notes keyed by `(channel << 7) | note` -> refcount */
  active: Map<number, number>;
}

export class PlaybackEngine {
  private state: PlaybackState = "stopped";
  private song: SongData | null = null;
  private source: PlaySource | null = null;

  // Tempo
  private baseSongTempo: number = 120;
  private tempo: number = 120;

  // Output
  private synth: SynthFallback = new SynthFallback();
  private midiOutput: MidiOutput | null = null;
  private portOutputResolver: ((port: number) => MidiOutput | null) | null =
    null;
  private locateChaseProvider:
    | ((
        tick: number,
        arrangeMode: boolean,
        patternIndex: number,
      ) => LocateChaseResult | null)
    | null = null;

  // MIDI Clock & SPP TX (24 PPQN = every 8 view ticks) + External Clock Slave
  private midiClockEnabled: boolean = false;
  private midiClockTransport: MidiClockTransport | null = null;
  private lastScheduledClockTick: number = -1;
  private syncMode: SyncMode = "internal";
  private extClockTimestamps: number[] = [];

  // Rust Slot-1 Real-Time Recording backend + Count-In pre-roll
  private recordingBackend: RecordingBackend | null = null;
  private backendSessionOpen: boolean = false;
  private recordMode: RecordMode = "overdub";
  private countInTicks: number = 0;
  private countInTimer: ReturnType<typeof setTimeout> | null = null;

  // Scheduling
  private startTime: number = 0;
  private pausePosition: number = 0;
  private scheduledTracks: ScheduledTrack[] = [];
  private schedulerTimer: ReturnType<typeof setTimeout> | null = null;

  // Mode & sequencing
  private arrangeMode: boolean = false;
  private currentArrangementIndex: number = -1;
  private currentPatternIndex: number = 0;
  private currentEntryTickPosition: number = 0;
  private currentEntryTotalTicks: number = 0;
  private currentLeadPatternOffset: number = 0;
  /** User override for Pattern LENGTH in Pattern mode: null = auto, 0 = no limit, >0 = ticks */
  private patternLengthOverride: number | null = null;
  private loopEnabled: boolean = false;

  // Tempo map
  private songTempoMap: TempoChange[] = [];
  private tempoMap: TempoChange[] = [];

  // Cycle / Loop Region
  private cycleEnabled: boolean = false;
  private leftLocator: number = 0;
  private rightLocator: number = 0;
  /** Editor-specific override loop region (Piano Roll / Score); -1 when inactive */
  private editorLoopStart: number = -1;
  private editorLoopEnd: number = -1;

  // Metronome Click
  private clickEnabled: boolean = false;
  private lastScheduledClickTick: number = -1;

  // Live Recording (Record / Punch / Drop / Autodrop)
  private recordArmed: boolean = false;
  private punchActive: boolean = false;
  private autodropEnabled: boolean = false;
  private recordingNow: boolean = false;
  private openRecordedNotes: Map<number, { start: number; velocity: number }> =
    new Map();
  private recordedNotes: EditedNote[] = [];

  // Mute / Solo (by file slot)
  private mutedTracks: Set<number> = new Set();
  private soloedTracks: Set<number> = new Set();

  // Callbacks
  private callbacks: PlaybackCallbacks = {};

  // Scheduling constants
  private readonly SCHEDULE_AHEAD_SECS = 0.1;
  private readonly LOOKAHEAD_MS = 20;

  /** Get the synth for note preview */
  getSynth(): SynthFallback {
    return this.synth;
  }

  /** Ensure the synth is initialized */
  async initSynth(): Promise<void> {
    await this.synth.init();
  }

  /** Set the MIDI output device */
  setMidiOutput(output: MidiOutput | null): void {
    this.midiOutput = output;
  }

  /** Set per-port (0..5 = Ports A..F) MIDI output resolver */
  setPortOutputResolver(
    resolver: ((port: number) => MidiOutput | null) | null,
  ): void {
    this.portOutputResolver = resolver;
  }

  /** Set Notator Locate Chase provider (`N:0x16e7c`, TRUE Program / TRUE Volume / CC / PB) */
  setLocateChaseProvider(
    provider:
      | ((
          tick: number,
          arrangeMode: boolean,
          patternIndex: number,
        ) => LocateChaseResult | null)
      | null,
  ): void {
    this.locateChaseProvider = provider;
  }

  /** Enable or disable 24 PPQN MIDI Clock + Start/Cont/Stop/SPP TX */
  setMidiClockEnabled(enabled: boolean): void {
    this.midiClockEnabled = enabled;
    this.lastScheduledClockTick = -1;
  }

  /** Set MIDI Clock / Real-Time transport sink */
  setMidiClockTransport(transport: MidiClockTransport | null): void {
    this.midiClockTransport = transport;
  }

  /** Set Sync Mode (`internal` vs `midiClock` external 24 PPQN slave) */
  setSyncMode(mode: SyncMode): void {
    this.syncMode = mode;
    this.extClockTimestamps = [];
  }

  getSyncMode(): SyncMode {
    return this.syncMode;
  }

  /** Feed an incoming MIDI Real-Time byte (0xF8 Clock, 0xFA Start, 0xFB Cont, 0xFC Stop) */
  onExternalMidiRealtime(statusByte: number, timestampMs?: number): void {
    if (this.syncMode !== "midiClock") return;
    if (statusByte === 0xfa) {
      this.extClockTimestamps = [];
      void this.start();
    } else if (statusByte === 0xfb) {
      this.extClockTimestamps = [];
      void this.play();
    } else if (statusByte === 0xfc) {
      this.extClockTimestamps = [];
      this.pause();
    } else if (statusByte === 0xf8) {
      const now = timestampMs ?? performance.now();
      this.extClockTimestamps.push(now);
      if (this.extClockTimestamps.length > 7) {
        this.extClockTimestamps.shift();
      }
      if (this.extClockTimestamps.length >= 4) {
        const span =
          this.extClockTimestamps[this.extClockTimestamps.length - 1] -
          this.extClockTimestamps[0];
        const intervals = this.extClockTimestamps.length - 1;
        const avgClockMs = span / intervals;
        if (avgClockMs > 5 && avgClockMs < 200) {
          const masterBpm = Math.max(
            25,
            Math.min(250, 60000 / (avgClockMs * 24)),
          );
          if (Math.abs(masterBpm - this.tempo) >= 0.25) {
            this.setTempo(masterBpm);
            this.callbacks.onExternalTempoChange?.(masterBpm);
          }
        }
      }
    }
  }

  /** Feed an incoming Song Position Pointer (16th-note MIDI beats) in external sync mode */
  onExternalMidiSpp(midiBeats16th: number): void {
    if (this.syncMode !== "midiClock") return;
    this.seekSongTick(Math.max(0, midiBeats16th * 48));
  }

  /** Attach Rust Slot-1 Real-Time Recording backend */
  setRecordingBackend(backend: RecordingBackend | null): void {
    this.recordingBackend = backend;
  }

  setRecordMode(mode: RecordMode): void {
    this.recordMode = mode;
  }

  getRecordMode(): RecordMode {
    return this.recordMode;
  }

  setCountInTicks(ticks: number): void {
    this.countInTicks = Math.max(0, Math.round(ticks));
  }

  getCountInTicks(): number {
    return this.countInTicks;
  }

  private cancelCountIn(): void {
    if (this.countInTimer) {
      clearTimeout(this.countInTimer);
      this.countInTimer = null;
      this.callbacks.onCountInChange?.(0);
    }
  }

  private runCountIn(thenStart: () => void): void {
    this.cancelCountIn();
    const sig = this.signatureAt(0);
    const beatTicks = sig
      ? sig.barTicks / Math.max(1, sig.numerator)
      : this.song?.ticksPerBeat || 192;
    const totalBeats = Math.max(1, Math.round(this.countInTicks / beatTicks));
    const numerator = Math.max(1, sig?.numerator ?? 4);
    const beatMs = Math.max(150, (60000 / Math.max(25, this.getEffectiveBpm())) * (beatTicks / 192));

    let step = 0;
    const tickBeat = () => {
      const remaining = totalBeats - step;
      if (remaining <= 0) {
        this.countInTimer = null;
        this.callbacks.onCountInChange?.(0);
        thenStart();
        return;
      }
      this.callbacks.onCountInChange?.(remaining);
      this.synth.playClick(step % numerator === 0);
      step++;
      this.countInTimer = setTimeout(tickBeat, beatMs);
    };
    tickBeat();
  }

  /** Resolve output device for a given Notator Port (0..5 = A..F) */
  private resolveOutput(port: number): MidiOutput | null {
    if (this.portOutputResolver) {
      return this.portOutputResolver(port);
    }
    return this.midiOutput;
  }

  /** Dispatch Notator Locate Chase state (Program, Volume, CC, Pitch Bend) at targetTick */
  private applyLocateChase(targetTick: number): void {
    if (!this.locateChaseProvider || !this.song) return;
    let res: LocateChaseResult | null = null;
    try {
      res = this.locateChaseProvider(
        Math.max(0, Math.round(targetTick)),
        this.isUsingArrangement(),
        this.currentPatternIndex,
      );
    } catch {
      return;
    }
    if (!res || !res.messages || res.messages.length === 0) return;

    for (const msg of res.messages) {
      if (!msg.bytes || msg.bytes.length === 0) continue;
      const out = this.resolveOutput(msg.port ?? 0);
      if (out) {
        out.send(msg.bytes);
      } else {
        const status = msg.bytes[0];
        const kind = status & 0xf0;
        const ch = status & 0x0f;
        if (kind === 0xc0 && msg.bytes.length >= 2) {
          this.synth.programChange(ch, msg.bytes[1]);
        } else if (kind === 0xb0 && msg.bytes.length >= 3) {
          this.synth.controlChange(ch, msg.bytes[1], msg.bytes[2]);
        } else if (kind === 0xe0 && msg.bytes.length >= 3) {
          const val = ((msg.bytes[2] << 7) | msg.bytes[1]) - 8192;
          this.synth.pitchWheel(ch, val);
        }
      }
    }
  }

  /** Set callback functions */
  setCallbacks(callbacks: PlaybackCallbacks): void {
    this.callbacks = callbacks;
  }

  /** True when actively playing via the Arrangement list */
  isUsingArrangement(): boolean {
    return this.arrangeMode && (this.song?.arrangement.length ?? 0) > 0;
  }

  /** Current ARRANGE switch state (independent of whether arrangement is empty) */
  getArrangeMode(): boolean {
    return this.arrangeMode;
  }

  /** Toggle ARRANGE ON (Arrange mode) vs ARRANGE -- (Pattern mode) */
  setArrangeMode(enabled: boolean): void {
    if (this.arrangeMode === enabled) return;
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();
    this.lastScheduledClickTick = -1;

    this.arrangeMode = enabled;
    this.callbacks.onArrangeModeChange?.(enabled);

    if (!this.song) return;

    if (this.isUsingArrangement()) {
      const idx =
        this.currentArrangementIndex >= 0 &&
        this.currentArrangementIndex < this.song.arrangement.length
          ? this.currentArrangementIndex
          : 0;
      this.loadArrangementEntry(idx);
    } else {
      this.currentArrangementIndex = -1;
      this.currentEntryTickPosition = 0;
      this.currentLeadPatternOffset = 0;
      const pattern =
        this.song.patterns.find((p) => p.index === this.currentPatternIndex) ??
        this.song.patterns[0];
      if (pattern) {
        this.currentPatternIndex = pattern.index;
        this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
        this.scheduledTracks = this.patternTracks(pattern);
        this.callbacks.onPatternChange?.(pattern.index);
      }
    }

    this.pausePosition = 0;
    this.emitPosition(0);

    if (wasPlaying) {
      this.startTime = performance.now() / 1000;
      this.state = "playing";
      this.scheduleLoop();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
    }
  }

  /** Set Pattern LENGTH override in Pattern mode (null = auto from pattern, 0 = no limit, >0 = ticks) */
  setPatternLengthTicks(ticks: number | null): void {
    this.patternLengthOverride = ticks;
    if (!this.song || this.isUsingArrangement()) return;
    const pattern = this.song.patterns.find(
      (p) => p.index === this.currentPatternIndex,
    );
    if (pattern) {
      this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
    }
  }

  getPatternLengthOverride(): number | null {
    return this.patternLengthOverride;
  }

  getCurrentEntryTotalTicks(): number {
    return this.currentEntryTotalTicks;
  }

  getCurrentEntryTickPosition(): number {
    return this.currentEntryTickPosition;
  }

  /** Load a song for playback */
  loadSong(song: SongData, source: PlaySource): void {
    // Tear down prior song cleanly without emitting stale arrangement/pattern callbacks for the old song
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();
    if (wasPlaying && this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    this.state = "stopped";
    this.pausePosition = 0;
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;
    this.recordArmed = false;
    this.punchActive = false;
    this.recordingNow = false;
    this.openRecordedNotes.clear();
    this.recordedNotes = [];
    this.scheduledTracks = [];

    this.mutedTracks.clear();
    this.soloedTracks.clear();
    this.synth.resetControllers();
    this.patternLengthOverride = null;
    this.editorLoopStart = -1;
    this.editorLoopEnd = -1;

    this.song = song;
    this.source = source;
    this.baseSongTempo = song.tempo || 120;
    this.tempo = this.baseSongTempo;

    this.songTempoMap =
      song.tempoMap && song.tempoMap.length > 0
        ? [...song.tempoMap]
        : [{ tick: 0, bpm: this.baseSongTempo }];
    this.tempoMap = this.songTempoMap;

    // Transport flags stored in the .SON header
    if (song.transport) {
      this.cycleEnabled = song.transport.cycle;
      this.autodropEnabled = song.transport.autodrop;
      this.clickEnabled = song.transport.playClick;
      this.leftLocator = song.transport.leftLocator;
      this.rightLocator = song.transport.rightLocator;
      this.countInTicks = song.transport.countInTicks ?? 0;
    }

    // Respect .SON header 0x324 (ARRANGE ON/--) when present
    this.arrangeMode =
      song.arrangeMode !== undefined
        ? song.arrangeMode
        : song.arrangement.length > 0;
    this.callbacks.onArrangeModeChange?.(this.arrangeMode);

    if (this.isUsingArrangement()) {
      this.currentArrangementIndex = 0;
      this.loadArrangementEntry(0);
    } else {
      this.currentArrangementIndex = -1;
      this.currentEntryTickPosition = 0;
      this.currentLeadPatternOffset = 0;
      const pattern =
        song.patterns.find((p) => p.index === (song.activePatternIndex || 0)) ??
        song.patterns[0];
      this.currentPatternIndex = pattern?.index ?? 0;
      this.currentEntryTotalTicks = pattern
        ? this.resolvePatternLength(pattern)
        : song.totalTicks || 4 * (song.ticksPerMeasure || 768);
      this.resetTrackState();
      this.callbacks.onPatternChange?.(this.currentPatternIndex);
    }

    this.emitPosition(0);
    this.callbacks.onStateChange?.("stopped");
    this.preloadSongInstruments();
  }

  /** Set playback tempo (live-safe during playback — zero jump!) */
  setTempo(bpm: number): void {
    if (!Number.isFinite(bpm)) return;
    const clamped = Math.max(25, Math.min(250, bpm));
    if (this.state === "playing") {
      const curTick = this.getCurrentTick();
      this.tempo = clamped;
      this.startTime = performance.now() / 1000 - this.ticksToSeconds(curTick);
    } else {
      this.tempo = clamped;
    }
  }

  /** Get current base tempo setting */
  getTempo(): number {
    return this.tempo;
  }

  /** Get instantaneous effective BPM at current tick (accounting for tempo map + live scale) */
  getEffectiveBpm(tick?: number): number {
    const t = tick ?? this.getCurrentTick();
    const scale = this.getTempoScale();
    let bpm = this.tempoMap[0]?.bpm ?? this.baseSongTempo;
    for (const change of this.tempoMap) {
      if (change.tick <= t) bpm = change.bpm;
      else break;
    }
    return bpm * scale;
  }

  /** Set pattern/song loop mode */
  setLoop(enabled: boolean): void {
    this.loopEnabled = enabled;
  }

  getLoop(): boolean {
    return this.loopEnabled;
  }

  /** Set Cycle mode (loops between Left and Right Locators) */
  setCycle(enabled: boolean): void {
    this.cycleEnabled = enabled;
  }

  getCycle(): boolean {
    return this.cycleEnabled;
  }

  /** Set Left & Right Locators (song-absolute ticks in Arrange mode, pattern ticks in Pattern mode) */
  setLocators(leftTick: number, rightTick: number): void {
    this.leftLocator = Math.max(0, Math.round(leftTick));
    this.rightLocator = Math.max(0, Math.round(rightTick));
  }

  getLocators(): { left: number; right: number } {
    return { left: this.leftLocator, right: this.rightLocator };
  }

  /** Set editor loop region (Piano Roll / Score override). Pass -1 to clear. */
  setLoopRegion(startTick: number, endTick: number): void {
    this.editorLoopStart = startTick;
    this.editorLoopEnd = endTick;
  }

  getLoopRegion(): { start: number; end: number } {
    return { start: this.editorLoopStart, end: this.editorLoopEnd };
  }

  /** Toggle metronome click */
  setClickEnabled(enabled: boolean): void {
    this.clickEnabled = enabled;
    this.lastScheduledClickTick = -1;
  }

  getClickEnabled(): boolean {
    return this.clickEnabled;
  }

  // ─── Live Recording (RECORD / PUNCH / DROP / AUTODROP) ──────────────

  setRecordArmed(armed: boolean): void {
    const wasActive = this.isRecordingActive();
    this.recordArmed = armed;
    if (!armed && this.punchActive) this.punchActive = false;
    this.syncRecordingState(wasActive);
  }

  getRecordArmed(): boolean {
    return this.recordArmed;
  }

  setPunchActive(active: boolean): void {
    const wasActive = this.isRecordingActive();
    this.punchActive = active;
    this.syncRecordingState(wasActive);
  }

  getPunchActive(): boolean {
    return this.punchActive;
  }

  setAutodropEnabled(enabled: boolean): void {
    const wasActive = this.isRecordingActive();
    this.autodropEnabled = enabled;
    this.syncRecordingState(wasActive);
  }

  getAutodropEnabled(): boolean {
    return this.autodropEnabled;
  }

  /** Toggle DROP (live punch-in / punch-out while playing) */
  toggleDrop(): boolean {
    const wasActive = this.isRecordingActive();
    if (this.punchActive || this.recordArmed) {
      this.punchActive = false;
      this.recordArmed = false;
    } else {
      this.punchActive = true;
    }
    this.syncRecordingState(wasActive);
    return this.punchActive;
  }

  /** Whether incoming MIDI notes are currently being captured */
  isRecordingActive(): boolean {
    if (this.state !== "playing") return false;
    if (!this.recordArmed && !this.punchActive) return false;
    if (this.autodropEnabled && this.rightLocator > this.leftLocator) {
      const pos = this.isUsingArrangement()
        ? this.getSongTick()
        : this.getCurrentTick();
      return pos >= this.leftLocator && pos < this.rightLocator;
    }
    return true;
  }

  /** Feed any raw incoming MIDI bytes (Notes, CC, PB, PC, AT, SysEx) into Rust Slot-1 recorder */
  recordIncomingMidi(bytes: number[]): void {
    if (!this.isRecordingActive() || bytes.length === 0) return;
    const tick = Math.max(0, this.getPatternTick());
    if (this.recordingBackend && this.backendSessionOpen) {
      this.recordingBackend.ingestMidi(tick, bytes);
      return;
    }
    const status = bytes[0];
    const kind = status & 0xf0;
    if (kind === 0x90 && bytes.length >= 3) {
      if (bytes[2] > 0) this.recordIncomingNoteOn(bytes[1], bytes[2]);
      else this.recordIncomingNoteOff(bytes[1]);
    } else if (kind === 0x80 && bytes.length >= 2) {
      this.recordIncomingNoteOff(bytes[1]);
    }
  }

  /** Feed an incoming MIDI Note On (from Web MIDI or computer keyboard) */
  recordIncomingNoteOn(note: number, velocity: number, channel: number = 0): void {
    if (!this.isRecordingActive()) return;
    const tick = Math.max(0, this.getPatternTick());
    const key = note & 0x7f;
    const vel = Math.max(1, Math.min(127, velocity));
    if (this.recordingBackend && this.backendSessionOpen) {
      this.recordingBackend.ingestMidi(tick, [0x90 | (channel & 0x0f), key, vel]);
      return;
    }
    // Close any already-open note of same pitch
    const existing = this.openRecordedNotes.get(key);
    if (existing) {
      this.recordedNotes.push({
        start: existing.start,
        end: Math.max(existing.start + 12, tick),
        key,
        velocity: existing.velocity,
      });
    }
    this.openRecordedNotes.set(key, {
      start: tick,
      velocity: vel,
    });
  }

  /** Feed an incoming MIDI Note Off */
  recordIncomingNoteOff(note: number, channel: number = 0): void {
    const key = note & 0x7f;
    if (this.recordingBackend && this.backendSessionOpen) {
      const tick = Math.max(0, this.getPatternTick());
      this.recordingBackend.ingestMidi(tick, [0x80 | (channel & 0x0f), key, 0]);
      return;
    }
    const existing = this.openRecordedNotes.get(key);
    if (!existing) return;
    this.openRecordedNotes.delete(key);
    const tick = Math.max(existing.start + 12, this.getPatternTick());
    this.recordedNotes.push({
      start: existing.start,
      end: tick,
      key,
      velocity: existing.velocity,
    });
  }

  private beginRecordingSession(): void {
    if (!this.recordingBackend || this.backendSessionOpen) return;
    const mode = this.punchActive ? "punch" : this.recordMode;
    this.recordingBackend.start(mode, this.currentPatternIndex);
    this.recordingBackend.punchIn(Math.max(0, this.getPatternTick()));
    this.backendSessionOpen = true;
  }

  private flushRecordedTake(): void {
    const endTick = Math.max(0, this.getPatternTick());
    if (this.recordingBackend && this.backendSessionOpen) {
      this.backendSessionOpen = false;
      this.recordingBackend.punchOut(endTick);
      this.recordingBackend.commit(this.currentPatternIndex);
      return;
    }
    for (const [key, open] of this.openRecordedNotes) {
      this.recordedNotes.push({
        start: open.start,
        end: Math.max(open.start + 24, endTick),
        key,
        velocity: open.velocity,
      });
    }
    this.openRecordedNotes.clear();
    if (this.recordedNotes.length > 0) {
      const take = [...this.recordedNotes].sort((a, b) => a.start - b.start);
      this.recordedNotes = [];
      this.callbacks.onRecordedTake?.(take, this.currentPatternIndex);
    }
  }

  private syncRecordingState(wasActive: boolean): void {
    const nowActive = this.isRecordingActive();
    if (!wasActive && nowActive) {
      this.beginRecordingSession();
    } else if (wasActive && !nowActive) {
      this.flushRecordedTake();
    }
    if (this.recordingNow !== nowActive) {
      this.recordingNow = nowActive;
      this.callbacks.onRecordingStateChange?.(nowActive);
    }
  }

  // ─── Seeking & Navigation ───────────────────────────────────────────

  /** Seek to a pattern-relative tick inside the currently active pattern (accounts for Arrange continuation offset) */
  seekPatternTick(patternTick: number): void {
    const target = this.isUsingArrangement()
      ? Math.max(0, Math.round(patternTick) - this.currentLeadPatternOffset)
      : Math.max(0, Math.round(patternTick));
    this.seekTo(target);
  }

  /** Seek to an entry-relative tick inside the current arrangement row or pattern */
  seekTo(tick: number): void {
    if (!this.song) return;
    const maxTick =
      this.currentEntryTotalTicks > 0
        ? this.currentEntryTotalTicks
        : Math.max(tick, 0);
    const clampedTick = Math.max(0, Math.min(tick, maxTick));
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;

    if (this.state === "playing") {
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(clampedTick);
      this.resetTrackStateFromTick(clampedTick);
      this.silenceAll();
      this.applyLocateChase(
        this.isUsingArrangement()
          ? this.currentEntryTickPosition + clampedTick
          : clampedTick,
      );
      if (this.midiClockEnabled && this.midiClockTransport) {
        const absTick = this.isUsingArrangement()
          ? this.currentEntryTickPosition + clampedTick
          : clampedTick;
        this.midiClockTransport.sendSpp(Math.floor(absTick / 48));
      }
      this.emitPosition(clampedTick);
    } else {
      this.pausePosition = clampedTick;
      this.resetTrackStateFromTick(clampedTick);
      this.applyLocateChase(
        this.isUsingArrangement()
          ? this.currentEntryTickPosition + clampedTick
          : clampedTick,
      );
      this.emitPosition(clampedTick);
    }
  }

  /** Seek to a song-absolute tick (switches Arrange row automatically when in Arrange mode) */
  seekSongTick(songTick: number): void {
    if (!this.song) return;
    const clamped = Math.max(0, Math.round(songTick));
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;

    if (!this.isUsingArrangement()) {
      this.seekTo(clamped);
      return;
    }

    const arr = this.song.arrangement;
    let targetIdx = 0;
    for (let i = 0; i < arr.length; i++) {
      const start = arr[i].tickPosition;
      const len =
        arr[i].lengthTicks > 0
          ? arr[i].lengthTicks
          : arr[i].length * (this.song.ticksPerMeasure || 768);
      if (clamped >= start && clamped < start + len) {
        targetIdx = i;
        break;
      }
      if (clamped >= start) targetIdx = i;
    }

    const row = arr[targetIdx];
    const rel = Math.max(0, clamped - row.tickPosition);
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

    this.loadArrangementEntry(targetIdx);
    const relClamped = Math.min(rel, this.currentEntryTotalTicks);
    this.resetTrackStateFromTick(relClamped);
    this.applyLocateChase(this.currentEntryTickPosition + relClamped);

    if (wasPlaying) {
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(relClamped);
      this.state = "playing";
      if (this.midiClockEnabled && this.midiClockTransport) {
        this.midiClockTransport.sendSpp(
          Math.floor((this.currentEntryTickPosition + relClamped) / 48),
        );
      }
      this.emitPosition(relClamped);
      this.scheduleLoop();
    } else {
      this.pausePosition = relClamped;
      this.emitPosition(relClamped);
    }
  }

  /** Step playback position forward/backward by `deltaBars` bars (Notator `<<<`/`>>>`) */
  stepBars(deltaBars: number): void {
    if (!this.song) return;
    const cur = this.isUsingArrangement()
      ? this.getSongTick()
      : this.getCurrentTick();
    const sig = this.signatureAt(cur);
    const barTicks = sig?.barTicks || this.song.ticksPerMeasure || 768;
    const aligned = Math.floor(cur / barTicks) * barTicks;
    const target = Math.max(0, aligned + deltaBars * barTicks);
    this.seekSongTick(target);
  }

  /** Step playback position forward/backward by `deltaBeats` beats (Notator `<<`/`>>`) */
  stepBeats(deltaBeats: number): void {
    if (!this.song) return;
    const cur = this.isUsingArrangement()
      ? this.getSongTick()
      : this.getCurrentTick();
    const sig = this.signatureAt(cur);
    const beatTicks = sig
      ? sig.barTicks / Math.max(1, sig.numerator)
      : this.song.ticksPerBeat || 192;
    const target = Math.max(0, Math.round(cur + deltaBeats * beatTicks));
    this.seekSongTick(target);
  }

  /** Toggle mute for the track in file slot `slot` */
  toggleMute(slot: number): void {
    if (this.mutedTracks.has(slot)) {
      this.mutedTracks.delete(slot);
    } else {
      this.mutedTracks.add(slot);
      // Immediately silence any sounding notes on the newly muted track
      for (const t of this.scheduledTracks) {
        if (t.slot === slot) this.releaseTrack(t);
      }
    }
  }

  /** Toggle solo for the track in file slot `slot` */
  toggleSolo(slot: number): void {
    if (this.soloedTracks.has(slot)) {
      this.soloedTracks.delete(slot);
    } else {
      this.soloedTracks.add(slot);
    }
    // Silence tracks that are no longer audible
    for (const t of this.scheduledTracks) {
      if (!this.isTrackAudible(t.slot)) this.releaseTrack(t);
    }
  }

  private isTrackAudible(slot: number): boolean {
    if (this.mutedTracks.has(slot)) return false;
    if (this.soloedTracks.size > 0 && !this.soloedTracks.has(slot))
      return false;
    return true;
  }

  // ─── Authentic Notator Transport: START / CONT / STOP ───────────────

  /**
   * Notator `START` (Numpad `0`):
   * Always starts playback from Left Locator (when Cycle is ON) or Bar 1 / tick 0.
   */
  async start(): Promise<void> {
    if (!this.song) return;
    await this.synth.init();
    this.cancelCountIn();
    this.stopScheduler();
    this.silenceAll();
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;

    const launch = () => {
      if (!this.song) return;
      const startTarget =
        this.cycleEnabled && this.rightLocator > this.leftLocator
          ? this.leftLocator
          : 0;

      if (this.isUsingArrangement()) {
        this.state = "stopped";
        this.seekSongTick(startTarget);
        this.startTime =
          performance.now() / 1000 - this.ticksToSeconds(this.pausePosition);
      } else {
        const clamped = Math.max(0, startTarget);
        this.pausePosition = clamped;
        this.resetTrackState();
        if (clamped > 0) this.resetTrackStateFromTick(clamped);
        this.applyLocateChase(clamped);
        this.startTime =
          performance.now() / 1000 - this.ticksToSeconds(clamped);
      }

      this.state = "playing";
      if (this.midiClockEnabled && this.midiClockTransport) {
        if (startTarget === 0) {
          this.midiClockTransport.sendRealtime(0xfa); // MIDI Start
        } else {
          this.midiClockTransport.sendSpp(Math.floor(startTarget / 48));
          this.midiClockTransport.sendRealtime(0xfb); // MIDI Continue
        }
      }
      this.callbacks.onStateChange?.("playing");
      this.syncRecordingState(false);
      this.scheduleLoop();
    };

    if (this.recordArmed && this.countInTicks > 0) {
      this.runCountIn(launch);
      return;
    }
    launch();
  }

  /**
   * Notator `CONT` (Numpad `.`):
   * Continues playback from the current position without rewinding; pauses if playing.
   */
  async cont(): Promise<void> {
    if (this.state === "playing") {
      this.pause();
    } else {
      await this.play();
    }
  }

  /** Start or resume playback from current position */
  async play(): Promise<void> {
    if (!this.song) return;
    await this.synth.init();
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;

    if (this.state === "paused") {
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(this.pausePosition);
    } else if (this.pausePosition > 0) {
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(this.pausePosition);
      this.resetTrackStateFromTick(this.pausePosition);
    } else {
      this.resetTrackState();
      this.startTime = performance.now() / 1000;
    }

    const chaseTick = this.isUsingArrangement()
      ? this.currentEntryTickPosition + this.pausePosition
      : this.pausePosition;
    this.applyLocateChase(chaseTick);

    this.state = "playing";
    if (this.midiClockEnabled && this.midiClockTransport) {
      if (chaseTick === 0) {
        this.midiClockTransport.sendRealtime(0xfa); // MIDI Start
      } else {
        this.midiClockTransport.sendSpp(Math.floor(chaseTick / 48));
        this.midiClockTransport.sendRealtime(0xfb); // MIDI Continue
      }
    }
    this.callbacks.onStateChange?.("playing");
    this.syncRecordingState(false);
    this.scheduleLoop();
  }

  /** Pause playback in place */
  pause(): void {
    if (this.state !== "playing") return;
    const wasRecording = this.recordingNow;
    this.pausePosition = this.getCurrentTick();
    this.state = "paused";
    this.stopScheduler();
    this.silenceAll();
    if (this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    if (wasRecording) {
      this.flushRecordedTake();
      this.recordingNow = false;
      this.callbacks.onRecordingStateChange?.(false);
    }
    this.callbacks.onStateChange?.("paused");
  }

  /**
   * Notator `STOP` (Enter):
   * - If `forceRewind === false` and currently playing: stops and holds position
   *   (pressing Stop a second time rewinds to Left Locator / Bar 1!).
   * - If `forceRewind === true` or already stopped/paused: rewinds to Left Locator
   *   (if Cycle is active) or tick 0.
   */
  stop(forceRewind: boolean = false): void {
    const wasPlaying = this.state === "playing";
    const wasRecording = this.recordingNow;
    const heldTick = wasPlaying ? this.getCurrentTick() : this.pausePosition;

    this.cancelCountIn();
    this.stopScheduler();
    this.silenceAll();
    if (wasPlaying && this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;
    this.punchActive = false;

    if (wasRecording) {
      this.flushRecordedTake();
      this.recordingNow = false;
      this.callbacks.onRecordingStateChange?.(false);
    }

    if (wasPlaying && !forceRewind) {
      this.state = "stopped";
      this.pausePosition = heldTick;
      this.resetTrackStateFromTick(heldTick);
      this.callbacks.onStateChange?.("stopped");
      this.emitPosition(heldTick);
      return;
    }

    this.state = "stopped";
    const rewindTick =
      !forceRewind && this.cycleEnabled && this.rightLocator > this.leftLocator
        ? this.leftLocator
        : 0;

    if (this.isUsingArrangement() && rewindTick > 0) {
      this.seekSongTick(rewindTick);
    } else if (this.isUsingArrangement() && (forceRewind || heldTick === 0)) {
      this.pausePosition = 0;
      if (this.song && this.song.arrangement.length > 0) {
        this.loadArrangementEntry(0);
      } else {
        this.resetTrackState();
      }
      this.emitPosition(0);
    } else {
      this.pausePosition = rewindTick;
      this.resetTrackState();
      if (rewindTick > 0) this.resetTrackStateFromTick(rewindTick);
      this.emitPosition(rewindTick);
    }

    this.callbacks.onStateChange?.("stopped");
  }

  /** Jump to a specific arrangement entry (for UI clicks) */
  jumpToArrangementEntry(arrangementIndex: number): void {
    if (!this.song || !this.isUsingArrangement()) return;
    if (
      arrangementIndex < 0 ||
      arrangementIndex >= this.song.arrangement.length
    )
      return;

    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();
    this.lastScheduledClickTick = -1;
    this.lastScheduledClockTick = -1;

    this.loadArrangementEntry(arrangementIndex);
    this.applyLocateChase(this.currentEntryTickPosition);
    this.startTime = performance.now() / 1000;
    this.pausePosition = 0;

    if (wasPlaying) {
      this.state = "playing";
      this.scheduleLoop();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
      this.emitPosition(0);
    }
  }

  /** Switch active pattern (in Pattern mode, or inspecting a pattern) */
  setCurrentPattern(patternIndex: number): void {
    if (!this.song) return;
    const pattern = this.song.patterns.find((p) => p.index === patternIndex);
    if (!pattern) return;

    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();
    this.lastScheduledClickTick = -1;

    this.currentPatternIndex = patternIndex;
    this.currentEntryTickPosition = 0;
    this.currentLeadPatternOffset = 0;
    this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
    this.scheduledTracks = this.patternTracks(pattern);

    this.pausePosition = 0;
    this.callbacks.onPatternChange?.(patternIndex);
    this.emitPosition(0);

    if (wasPlaying) {
      this.startTime = performance.now() / 1000;
      this.state = "playing";
      this.scheduleLoop();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
    }
  }

  /** Get current playback state */
  getState(): PlaybackState {
    return this.state;
  }

  /** Get current entry-relative playback position in ticks */
  getCurrentTick(): number {
    if (this.state !== "playing") return this.pausePosition;
    const elapsed = Math.max(0, performance.now() / 1000 - this.startTime);
    return this.secondsToTicks(elapsed);
  }

  /** Get song-absolute tick (equals `getCurrentTick()` in Pattern mode) */
  getSongTick(): number {
    const entryTick = this.getCurrentTick();
    return this.isUsingArrangement()
      ? this.currentEntryTickPosition + entryTick
      : entryTick;
  }

  /** Get current tick within the active lead pattern */
  getPatternTick(): number {
    const entryTick = this.getCurrentTick();
    return this.isUsingArrangement()
      ? Math.max(0, this.currentLeadPatternOffset + entryTick)
      : entryTick;
  }

  // ─── Tempo Conversion ───────────────────────────────────────────────

  private getTempoScale(): number {
    return this.baseSongTempo > 0 ? this.tempo / this.baseSongTempo : 1;
  }

  private ticksToSeconds(ticks: number): number {
    if (ticks <= 0) return 0;
    const tpb = this.song?.ticksPerBeat ?? 192;
    const scale = this.getTempoScale();

    if (this.tempoMap.length <= 1) {
      const bpm = (this.tempoMap[0]?.bpm || this.baseSongTempo) * scale;
      const ticksPerSecond = (bpm * tpb) / 60;
      return ticks / ticksPerSecond;
    }

    let totalSeconds = 0;
    let remainingTicks = ticks;
    let currentBpm = this.tempoMap[0].bpm * scale;
    let currentTick = this.tempoMap[0].tick;

    for (let i = 1; i < this.tempoMap.length && remainingTicks > 0; i++) {
      const nextChangeTick = this.tempoMap[i].tick;
      const segmentTicks = Math.min(
        remainingTicks,
        Math.max(0, nextChangeTick - currentTick),
      );
      if (segmentTicks > 0) {
        const ticksPerSecond = (currentBpm * tpb) / 60;
        totalSeconds += segmentTicks / ticksPerSecond;
        remainingTicks -= segmentTicks;
      }
      currentBpm = this.tempoMap[i].bpm * scale;
      currentTick = nextChangeTick;
    }

    if (remainingTicks > 0) {
      const ticksPerSecond = (currentBpm * tpb) / 60;
      totalSeconds += remainingTicks / ticksPerSecond;
    }

    return totalSeconds;
  }

  private secondsToTicks(seconds: number): number {
    if (seconds <= 0) return 0;
    const tpb = this.song?.ticksPerBeat ?? 192;
    const scale = this.getTempoScale();

    if (this.tempoMap.length <= 1) {
      const bpm = (this.tempoMap[0]?.bpm || this.baseSongTempo) * scale;
      const ticksPerSecond = (bpm * tpb) / 60;
      return Math.floor(seconds * ticksPerSecond);
    }

    let remainingSeconds = seconds;
    let totalTicks = 0;
    let currentBpm = this.tempoMap[0].bpm * scale;
    let currentTick = this.tempoMap[0].tick;

    for (let i = 1; i < this.tempoMap.length && remainingSeconds > 0; i++) {
      const nextChangeTick = this.tempoMap[i].tick;
      const segmentTicks = Math.max(0, nextChangeTick - currentTick);
      const ticksPerSecond = (currentBpm * tpb) / 60;
      const segmentSeconds = segmentTicks / ticksPerSecond;

      if (remainingSeconds <= segmentSeconds) {
        totalTicks += Math.floor(remainingSeconds * ticksPerSecond);
        remainingSeconds = 0;
        break;
      }

      totalTicks += segmentTicks;
      remainingSeconds -= segmentSeconds;
      currentBpm = this.tempoMap[i].bpm * scale;
      currentTick = nextChangeTick;
    }

    if (remainingSeconds > 0) {
      const ticksPerSecond = (currentBpm * tpb) / 60;
      totalTicks += Math.floor(remainingSeconds * ticksPerSecond);
    }

    return totalTicks;
  }

  // ─── Scheduler Loop ─────────────────────────────────────────────────

  private scheduleLoop = (): void => {
    if (this.state !== "playing" || !this.song) return;

    const engineNow = performance.now() / 1000;
    const elapsedSecs = Math.max(0, engineNow - this.startTime);
    const currentTick = this.secondsToTicks(elapsedSecs);
    const scheduleUntilTick = this.secondsToTicks(
      elapsedSecs + this.SCHEDULE_AHEAD_SECS,
    );

    // Sync Autodrop recording window state
    const activeRec = this.isRecordingActive();
    if (activeRec !== this.recordingNow) {
      if (!this.recordingNow && activeRec) {
        this.beginRecordingSession();
      } else if (this.recordingNow && !activeRec) {
        this.flushRecordedTake();
      }
      this.recordingNow = activeRec;
      this.callbacks.onRecordingStateChange?.(activeRec);
    }

    this.emitPosition(currentTick);

    // 1. Editor-specific loop region (Piano Roll / Score override)
    if (
      this.loopEnabled &&
      this.editorLoopStart >= 0 &&
      this.editorLoopEnd > this.editorLoopStart &&
      currentTick >= this.editorLoopEnd
    ) {
      this.silenceAll();
      const spanSecs =
        this.ticksToSeconds(this.editorLoopEnd) -
        this.ticksToSeconds(this.editorLoopStart);
      this.startTime += spanSecs;
      if (engineNow - this.startTime > 0.5) {
        this.startTime =
          engineNow - this.ticksToSeconds(this.editorLoopStart);
      }
      this.lastScheduledClickTick = -1;
      this.resetTrackStateFromTick(this.editorLoopStart);
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return;
    }

    // 2. Notator CYCLE loop between Left & Right Locators
    if (
      this.cycleEnabled &&
      this.rightLocator > this.leftLocator &&
      this.editorLoopStart < 0
    ) {
      const cyclePos = this.isUsingArrangement()
        ? this.currentEntryTickPosition + currentTick
        : currentTick;
      if (cyclePos >= this.rightLocator) {
        if (this.recordingNow && this.recordingBackend && this.backendSessionOpen) {
          this.recordingBackend.cycleWrap();
        }
        if (this.isUsingArrangement()) {
          this.seekSongTick(this.leftLocator);
          return;
        } else {
          this.silenceAll();
          const spanSecs =
            this.ticksToSeconds(this.rightLocator) -
            this.ticksToSeconds(this.leftLocator);
          this.startTime += spanSecs;
          if (engineNow - this.startTime > 0.5) {
            this.startTime =
              engineNow - this.ticksToSeconds(this.leftLocator);
          }
          this.lastScheduledClickTick = -1;
          this.resetTrackStateFromTick(this.leftLocator);
          this.schedulerTimer = setTimeout(
            this.scheduleLoop,
            this.LOOKAHEAD_MS,
          );
          return;
        }
      }
    }

    // 3. Check end of current entry/pattern (skip when Pattern LENGTH is `no limit` = 0)
    if (
      this.currentEntryTotalTicks > 0 &&
      currentTick >= this.currentEntryTotalTicks
    ) {
      if (this.advanceToNextEntry()) {
        return;
      }
      this.stop(true);
      return;
    }

    const audioCtx = this.synth.getAudioContext();
    const audioNow = audioCtx?.currentTime ?? 0;

    // 4. Schedule metronome clicks if CLICK is enabled
    if (this.clickEnabled) {
      this.scheduleClicks(
        currentTick,
        scheduleUntilTick,
        elapsedSecs,
        audioNow,
      );
    }

    // 4b. Schedule 24 PPQN MIDI Clock (0xF8 every 8 view ticks = 192 / 24)
    if (this.midiClockEnabled && this.midiClockTransport) {
      this.scheduleMidiClock(currentTick, scheduleUntilTick, elapsedSecs);
    }

    // 5. Schedule MIDI track events
    for (let i = 0; i < this.scheduledTracks.length; i++) {
      const track = this.scheduledTracks[i];

      while (track.nextEventIndex < track.events.length) {
        const idx = track.nextEventIndex;
        const event = track.events[idx];
        const tick = event.tick;
        if (tick > scheduleUntilTick) break;

        if (
          this.currentEntryTotalTicks > 0 &&
          (tick > this.currentEntryTotalTicks ||
            (tick === this.currentEntryTotalTicks && event.type !== "note_off"))
        ) {
          break;
        }

        if (this.isTrackAudible(track.slot)) {
          const eventSecs = this.ticksToSeconds(tick);
          const deltaFromNow = eventSecs - elapsedSecs;
          const whenSecs = audioNow + Math.max(0, deltaFromNow);
          const ch = track.eventChannels?.[idx] ?? track.channel;

          if (event.type === "note_on") {
            const key = (ch << 7) | (event.note & 0x7f);
            track.active.set(key, (track.active.get(key) ?? 0) + 1);
          } else if (event.type === "note_off") {
            const key = (ch << 7) | (event.note & 0x7f);
            const n = track.active.get(key) ?? 0;
            if (n <= 1) track.active.delete(key);
            else track.active.set(key, n - 1);
          }

          this.dispatchEvent(ch, event, whenSecs, track.port);
          if (track.uiIndex >= 0) {
            this.callbacks.onTrackEvent?.(track.uiIndex, event);
          }
        }

        track.nextEventIndex++;
      }
    }

    this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
  };

  /** Schedule 24 PPQN MIDI Clock (0xF8 every 8 view ticks = 192 / 24) */
  private scheduleMidiClock(
    entryFromTick: number,
    entryUntilTick: number,
    elapsedSecs: number,
  ): void {
    if (!this.midiClockTransport) return;
    const baseOffset = this.isUsingArrangement()
      ? this.currentEntryTickPosition
      : 0;
    const absFrom = baseOffset + entryFromTick;
    const absUntil = baseOffset + entryUntilTick;
    const minTick = Math.max(absFrom, this.lastScheduledClockTick + 1);
    if (minTick > absUntil) return;

    const firstClockIdx = Math.ceil(minTick / 8);
    const perfNow = performance.now();
    for (let c = firstClockIdx; ; c++) {
      const clockAbs = c * 8;
      if (clockAbs > absUntil) break;
      const entryTick = clockAbs - baseOffset;
      if (
        this.currentEntryTotalTicks > 0 &&
        entryTick >= this.currentEntryTotalTicks
      ) {
        break;
      }
      const eventSecs = this.ticksToSeconds(entryTick);
      const deltaMs = Math.max(0, (eventSecs - elapsedSecs) * 1000);
      this.midiClockTransport.sendRealtime(0xf8, perfNow + deltaMs);
      this.lastScheduledClockTick = clockAbs;
    }
  }

  /** Schedule metronome beat clicks aligned to song time signatures */
  private scheduleClicks(
    entryFromTick: number,
    entryUntilTick: number,
    elapsedSecs: number,
    audioNow: number,
  ): void {
    if (!this.song) return;
    const baseOffset = this.isUsingArrangement()
      ? this.currentEntryTickPosition
      : 0;
    const absFrom = baseOffset + entryFromTick;
    const absUntil = baseOffset + entryUntilTick;
    const minTick = Math.max(absFrom, this.lastScheduledClickTick + 1);
    if (minTick > absUntil) return;

    const sig = this.signatureAt(minTick);
    const sigStart = sig?.tick ?? 0;
    const barTicks = sig?.barTicks || this.song.ticksPerMeasure || 768;
    const numerator = Math.max(1, sig?.numerator ?? 4);
    const beatTicks = barTicks / numerator;

    const relStart = Math.max(0, minTick - sigStart);
    const firstBeatIdx = Math.ceil(relStart / beatTicks - 1e-6);

    for (let b = firstBeatIdx; ; b++) {
      const clickAbs = Math.round(sigStart + b * beatTicks);
      if (clickAbs > absUntil) break;
      const entryTick = clickAbs - baseOffset;
      if (
        this.currentEntryTotalTicks > 0 &&
        entryTick >= this.currentEntryTotalTicks
      ) {
        break;
      }
      const eventSecs = this.ticksToSeconds(entryTick);
      const whenSecs = audioNow + Math.max(0, eventSecs - elapsedSecs);
      const isBarStart = b % numerator === 0;
      this.synth.playClick(isBarStart, whenSecs);
      this.lastScheduledClickTick = clickAbs;
    }
  }

  private signatureAt(absTick: number): SignatureChange | undefined {
    const sigs = this.song?.signatures;
    if (!sigs || sigs.length === 0) return undefined;
    let sig = sigs[0];
    for (const s of sigs) {
      if (s.tick <= absTick) sig = s;
      else break;
    }
    return sig;
  }

  /** Load an arrangement entry's pattern data for playback */
  private loadArrangementEntry(
    arrangementIndex: number,
    carryFrom?: number,
  ): void {
    if (!this.song) return;

    const arrangement = this.song.arrangement;
    if (arrangementIndex < 0 || arrangementIndex >= arrangement.length) return;

    const entry: ArrangementEntry = arrangement[arrangementIndex];
    const pattern = this.song.patterns.find(
      (p) => p.index === entry.patternIndex,
    );

    this.currentArrangementIndex = arrangementIndex;
    this.currentPatternIndex = entry.patternIndex;
    this.currentEntryTickPosition = entry.tickPosition;

    const leadChain = entry.chains?.find(
      (c) => c.pattern === entry.patternIndex,
    );
    this.currentLeadPatternOffset = leadChain?.offsetTicks ?? 0;

    const entryDurationTicks =
      entry.lengthTicks && entry.lengthTicks > 0
        ? entry.lengthTicks
        : entry.length * (this.song.ticksPerMeasure || 768);
    this.currentEntryTotalTicks = entryDurationTicks;

    if (!pattern) {
      this.scheduledTracks = [];
      this.tempoMap = this.rowTempoMap(entry.tickPosition);
      this.callbacks.onPatternChange?.(entry.patternIndex);
      this.callbacks.onArrangementChange?.(
        arrangementIndex,
        entry.patternIndex,
      );
      return;
    }

    const previous = this.scheduledTracks;
    const continues =
      carryFrom !== undefined &&
      entry.chains?.some((c) => c.offsetTicks > 0) === true;
    this.scheduledTracks = this.entryTracks(entry);
    for (const old of previous) {
      const next = continues
        ? this.scheduledTracks.find(
            (t) =>
              t.key === old.key && t.offset === old.offset + (carryFrom ?? 0),
          )
        : undefined;
      if (next) next.active = old.active;
      else this.releaseTrack(old);
    }

    this.callbacks.onPatternChange?.(entry.patternIndex);
    this.callbacks.onArrangementChange?.(arrangementIndex, entry.patternIndex);
  }

  /**
   * Advance to the next arrangement entry (Arrange mode) or loop the active
   * pattern (Pattern mode) with ZERO cumulative drift.
   */
  private advanceToNextEntry(): boolean {
    if (!this.song) return false;
    const engineNow = performance.now() / 1000;
    const prevDurationSecs = this.ticksToSeconds(this.currentEntryTotalTicks);

    if (this.isUsingArrangement()) {
      let nextIndex = this.currentArrangementIndex + 1;

      if (nextIndex >= this.song.arrangement.length) {
        if (this.loopEnabled) {
          nextIndex = 0;
        } else {
          return false;
        }
      }

      const nextEntry = this.song.arrangement[nextIndex];
      // Notator Pattern 0 STOP sentinel in Arrange mode: halt playback cleanly
      if (
        nextEntry &&
        nextEntry.patternIndex === 0 &&
        (!nextEntry.chains || nextEntry.chains.length === 0)
      ) {
        return false;
      }

      const follows = nextIndex === this.currentArrangementIndex + 1;
      if (!follows) this.silenceAll();
      this.loadArrangementEntry(
        nextIndex,
        follows ? this.currentEntryTotalTicks : undefined,
      );

      // Zero-drift rebase: advance startTime by exact prior entry duration
      this.startTime += prevDurationSecs;
      if (engineNow - this.startTime > 0.5) {
        this.startTime = engineNow;
      }
      this.pausePosition = 0;
      if (!follows) {
        this.lastScheduledClickTick = -1;
        this.lastScheduledClockTick = -1;
      }

      this.emitPosition(0);
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return true;
    } else {
      // Pattern mode: Notator repeats the active pattern cleanly
      if (!this.loopEnabled) {
        return false;
      }

      this.silenceAll();
      const pattern = this.song.patterns.find(
        (p) => p.index === this.currentPatternIndex,
      );
      if (pattern) {
        this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
        this.scheduledTracks = this.patternTracks(pattern);
      }

      this.startTime += prevDurationSecs;
      if (engineNow - this.startTime > 0.5) {
        this.startTime = engineNow;
      }
      this.pausePosition = 0;
      this.lastScheduledClickTick = -1;

      this.emitPosition(0);
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return true;
    }
  }

  private resolvePatternLength(pattern: Pattern): number {
    if (this.patternLengthOverride !== null) {
      return this.patternLengthOverride; // 0 = no limit, >0 = explicit ticks
    }
    if (pattern.totalTicks > 0) return pattern.totalTicks;
    return 4 * (this.song?.ticksPerMeasure || 768);
  }

  private emitPosition(entryTick: number): void {
    const songTick = this.isUsingArrangement()
      ? this.currentEntryTickPosition + entryTick
      : entryTick;
    const patternTick = this.isUsingArrangement()
      ? Math.max(0, this.currentLeadPatternOffset + entryTick)
      : entryTick;
    this.callbacks.onPositionChange?.(entryTick, songTick, patternTick);
  }

  /** Dispatch a single event to Web MIDI (routed by Notator Port A..F) or the internal GM synth */
  private dispatchEvent(
    channel: number,
    event: TrackEvent,
    whenSecs?: number,
    port: number = 0,
  ): void {
    const out = this.resolveOutput(port);
    if (out) {
      const timestamp =
        whenSecs !== undefined
          ? performance.now() +
            (whenSecs - (this.synth.getAudioContext()?.currentTime ?? 0)) * 1000
          : undefined;

      switch (event.type) {
        case "note_on":
          midiNoteOn(out, channel, event.note, event.velocity, timestamp);
          break;
        case "note_off":
          midiNoteOff(out, channel, event.note, timestamp);
          break;
        case "pitch_wheel":
          midiPitchWheel(out, channel, event.value, timestamp);
          break;
        case "program_change":
          midiProgramChange(out, channel, event.program, timestamp);
          break;
        case "control_change":
          midiControlChange(
            out,
            channel,
            event.controller,
            event.value,
            timestamp,
          );
          break;
        case "aftertouch":
          midiAftertouch(out, channel, event.note, event.pressure, timestamp);
          break;
        case "channel_pressure":
          midiChannelPressure(out, channel, event.pressure, timestamp);
          break;
        case "sysex":
          midiSendSysEx(out, event.data, timestamp);
          break;
      }
    } else {
      switch (event.type) {
        case "note_on":
          this.synth.noteOn(channel, event.note, event.velocity, whenSecs);
          break;
        case "note_off":
          this.synth.noteOff(channel, event.note, whenSecs);
          break;
        case "program_change":
          this.synth.programChange(channel, event.program);
          break;
        case "control_change":
          this.synth.controlChange(
            channel,
            event.controller,
            event.value,
            whenSecs,
          );
          break;
        case "pitch_wheel":
          this.synth.pitchWheel(channel, event.value, whenSecs);
          break;
      }
    }
  }

  /** Silence all active notes across internal synth and all mapped hardware ports */
  private silenceAll(): void {
    this.synth.panic();
    const paniced = new Set<string>();
    if (this.midiOutput) {
      midiPanic(this.midiOutput);
      paniced.add(this.midiOutput.id);
    }
    if (this.portOutputResolver) {
      for (let p = 0; p < 6; p++) {
        const out = this.portOutputResolver(p);
        if (out && !paniced.has(out.id)) {
          midiPanic(out);
          paniced.add(out.id);
        }
      }
    }
    for (const track of this.scheduledTracks) {
      track.active.clear();
    }
  }

  private stopScheduler(): void {
    if (this.schedulerTimer) {
      clearTimeout(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private resetTrackState(): void {
    if (!this.song) {
      this.scheduledTracks = [];
      return;
    }

    const pattern = this.song.patterns.find(
      (p) => p.index === this.currentPatternIndex,
    );
    const entry = this.isUsingArrangement()
      ? this.song.arrangement[this.currentArrangementIndex]
      : undefined;
    if (entry && entry.patternIndex === this.currentPatternIndex) {
      this.scheduledTracks = this.entryTracks(entry);
    } else if (pattern) {
      this.scheduledTracks = this.patternTracks(pattern);
    } else {
      this.scheduledTracks = [];
    }
  }

  private lookupTrackPort(patternIndex: number, slot: number): number {
    const pat = this.song?.patterns.find((p) => p.index === patternIndex);
    const tr = pat?.tracks.find((t) => t.slot === slot);
    return tr?.params?.port ?? tr?.trackConfig?.midiPort ?? 0;
  }

  private patternTracks(pattern: Pattern): ScheduledTrack[] {
    const played = this.source?.patternTracks(pattern.index) ?? [];
    const pMap = this.source?.patternTempoMap(pattern.index);
    this.tempoMap =
      pMap && pMap.length > 0 ? pMap : [{ tick: 0, bpm: this.baseSongTempo }];
    return played.map((t) => {
      const uiIndex =
        this.song?.tracks.findIndex((st) => st.slot === t.slot) ??
        t.indexInPattern;
      return {
        events: t.events,
        eventChannels: t.eventChannels,
        nextEventIndex: 0,
        channel: t.channel,
        port: this.lookupTrackPort(t.pattern, t.slot),
        uiIndex: uiIndex >= 0 ? uiIndex : t.indexInPattern,
        slot: t.slot,
        key: `p:${t.pattern}:${t.slot}`,
        offset: 0,
        active: new Map(),
      };
    });
  }

  private entryTracks(entry: ArrangementEntry): ScheduledTrack[] {
    if (!this.song || !this.source) return [];
    const index = this.song.arrangement.indexOf(entry);
    if (index < 0) return [];
    const rows = this.source.rowTracks(index);
    this.tempoMap = this.rowTempoMap(entry.tickPosition);
    const shown = rows.find((r) => r.pattern === entry.patternIndex)?.chain;
    return rows.map((r) => {
      let uiIndex = -1;
      if (r.chain === shown) {
        const found = this.song?.tracks.findIndex((st) => st.slot === r.slot);
        uiIndex = found !== undefined && found >= 0 ? found : r.indexInPattern;
      }
      return {
        events: r.events,
        eventChannels: r.eventChannels,
        nextEventIndex: 0,
        channel: r.channel,
        port: this.lookupTrackPort(r.pattern, r.slot),
        uiIndex,
        slot: r.slot,
        key: `${r.chain}:${r.pattern}:${r.slot}`,
        offset: r.offsetTicks,
        active: new Map(),
      };
    });
  }

  private rowTempoMap(rowTick: number): TempoChange[] {
    const map = this.songTempoMap;
    let current = map[0]?.bpm ?? this.baseSongTempo;
    const out: TempoChange[] = [];
    for (const change of map) {
      if (change.tick <= rowTick) current = change.bpm;
      else out.push({ tick: change.tick - rowTick, bpm: change.bpm });
    }
    return [{ tick: 0, bpm: current }, ...out];
  }

  /** Send note-offs for whatever a track still has sounding (exact per-event channel!) */
  private releaseTrack(track: ScheduledTrack): void {
    for (const [packed, count] of track.active) {
      const ch = packed >> 7;
      const note = packed & 0x7f;
      for (let i = 0; i < count; i++) {
        this.dispatchEvent(
          ch,
          { type: "note_off", tick: 0, note },
          undefined,
          track.port,
        );
      }
    }
    track.active.clear();
  }

  private resetTrackStateFromTick(tick: number): void {
    for (const track of this.scheduledTracks) {
      track.active.clear();
      let lo = 0;
      let hi = track.events.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (track.events[mid].tick < tick) lo = mid + 1;
        else hi = mid;
      }
      track.nextEventIndex = lo;
    }
  }

  /** Apply channel configuration changes from the Channel Map Editor */
  applyChannelConfig(
    config: { programs: number[]; volumes: number[]; pans: number[] },
    drumChannels: Set<number>,
  ): void {
    this.synth.setDrumChannels(drumChannels);

    for (let ch = 0; ch < 16; ch++) {
      if (!drumChannels.has(ch)) {
        const program = config.programs[ch] ?? 0;
        this.synth.programChange(ch, program);
      }
      const vol = config.volumes[ch] ?? 100;
      const pan = config.pans[ch] ?? 64;
      this.synth.setChannelMix(ch, vol, pan);
    }

    const programs = config.programs
      .filter((_, i) => !drumChannels.has(i))
      .filter((p) => p !== undefined);
    if (programs.length > 0) {
      this.synth.preloadForSong(programs);
    }
  }

  /** Clean up all resources */
  destroy(): void {
    this.stop(true);
    this.synth.destroy();
  }

  private preloadSongInstruments(): void {
    if (!this.song) return;

    const programs = new Set<number>();
    programs.add(0);

    for (const pattern of this.song.patterns) {
      for (const track of pattern.tracks) {
        for (const event of [...(track.leadIn ?? []), ...track.events]) {
          if (event.type === "program_change") {
            programs.add(event.program & 0x7f);
          }
        }
      }
    }

    for (const track of this.song.tracks) {
      for (const event of [...(track.leadIn ?? []), ...track.events]) {
        if (event.type === "program_change") {
          programs.add(event.program & 0x7f);
        }
      }
    }

    if (programs.size > 0) {
      this.synth.preloadForSong([...programs]);
    }
  }
}
