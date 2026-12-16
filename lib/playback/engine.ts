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
  AtariInterruptEnding,
  ChannelConfig,
  CycleTiming,
  EditedNote,
  LocateChaseResult,
  Pattern,
  PlayAlgorithm,
  PlaySource,
  PlayTrack,
  SignatureChange,
  SongData,
  TempoChange,
  ThruOutput,
  TrackEvent,
  TimecodeReading,
} from "@/lib/son-parser/types";
import { updateCycleCursor, type CycleUpdate } from "./cycle-timing";
import { PlaybackTiming } from "./timing-check";
import { applyLandings, checkOpening, jumpSteps, sameOpening, type JumpCheck, type SetupJump } from "./setup-jump";
import { MidiPerformance, templateMessage } from "@/lib/midi/performance";
import { MIDI_BYTE_MS, type DumpCommand } from "@/lib/midi/bulk-transfer";
import { drumDefaults, GM_KIT, sharedPatchWarning } from "@/lib/midi/channel-map";
import { MIDI_SOURCES, sourceIndex } from "@/lib/midi/source";
import { TempoClock, stDoubleStep } from "./tempo-clock";
import { MidiWire, ST_DUMP_BYTE_MS, stStartTiming, type AtariServiceCounter, type OutputFraming, type PendingAttack } from "./midi-wire";
import { scrubNotes } from "./scrub";
import {
  MidiPulseClock, PULSE_TICKS, type ClockState, type ExternalRun, type PulseWindow, type TimecodeRun,
} from "./midi-clock";
import { TouchOutputs, type TouchRoute } from "@/lib/midi/human-touch";
import { SynthFallback, synthLane } from "@/lib/midi/synth-fallback";
import { isLocalProfile, universalVolume, type RoutedProfile } from "@/lib/midi/device-profile";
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
} from "@/lib/midi/web-midi";

export type PlaybackState = "stopped" | "playing" | "paused";

export interface PlaybackCallbacks {
  onError?: (message: string) => void;
  onDeviceNotice?: (message: string) => void;
  onTouchRoute?: (route:TouchRoute | null)=>void;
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
  onRecordingLayers?: (value: number) => void;
  onRecordArmsChange?: (record: boolean, punch: boolean) => void;
  /** Called during pre-roll Count-In (beatsRemaining = 4..1, then 0 when done) */
  onCountInChange?: (beatsRemaining: number) => void;
  /** Discard the unarmed MIDI buffer at an audible discontinuity. */
  onBufferReset?: () => void;
  /** Called when external MIDI Clock slave updates live master BPM */
  onExternalTempoChange?: (bpm: number) => void;
  onClockStateChange?: (state: ClockState) => void;
}

/** A note edit identifies its physical source slot, including when made on a ghost. */
export type SongChange = "music" | "notation" | "mutes" | { notes: number | number[] };
export type PlaybackBuffer = "auto" | "live";
/** Manual stop is useful when using Notator as the clock master. */
export type EndingMode = "auto" | "untilStop" | "atari" | "finite";
const WINDOW_TICKS = 1536;
const windowStart = (tick: number) => Math.max(0, Math.floor(tick / WINDOW_TICKS)) * WINDOW_TICKS;

export type SyncMode = "internal" | "midiClock" | "tap" | "mtc";

export function songSyncMode(value?: number): SyncMode {
  return value === 255 ? "tap" : value === 1 ? "midiClock" : value === 2 ? "mtc" : "internal";
}
export type RecordMode = "overdub" | "fresh" | "tempo";

/** Rust Slot-1 Real-Time Recording backend (`crates/son-parser/src/record.rs`). */
export interface RecordingWindow {
  cycle: boolean;
  left: number;
  release: number;
  transpose: number;
  replace: boolean;
  onCycleCut?: () => void;
  audible: (slot: number) => boolean;
}

interface ActiveTake {
  pattern: number;
  offset: number;
  songStart: number;
  mode: RecordMode | "punch";
  slot?: number;
  auto: boolean;
  changed?: boolean;
}

export interface RecordingBackend {
  start: (
    mode: "fresh" | "overdub" | "punch" | "tempo",
    patternIndex: number,
    window: RecordingWindow,
  ) => boolean | void | { slot: number };
  trigger?: (viewTick:number)=>boolean;
  tempo?: (viewTick: number, bpm: number) => boolean;
  recallGroup?: (viewTick: number, key: number, index: number, revision: string) => number;
  mute?: (viewTick: number, slot: number, muted: boolean) => boolean;
  ingestMidi: (viewTick: number, bytes: number[], inputPort?: number) => ThruOutput[] | void;
  punchIn: (viewTick: number) => void;
  punchOut: (viewTick: number) => void;
  cycleWrap: () => void;
  observePosition?: (viewTick: number) => CycleUpdate | undefined;
  preview?: (from: number, through: number) => PlayTrack | null;
  targetSlot?: (pattern: number) => number | undefined;
  layerState?: () => number;
  deleteLayer?: (index?: number) => void;
  commit: (patternIndex: number) => number;
  cancel: () => void;
}

export interface MidiClockTransport {
  sendRealtime: (statusByte: number, timestamp?: number) => void;
  sendSpp: (midiBeats16th: number, timestamp?: number) => void;
}

interface ScheduledTrack {
  /** Temporary Slot 1. Never feed it back into the next preview. */
  layer?: boolean;
  /** Start of this Rust playback window relative to the row or pattern. */
  windowStart?: number;
  /** The P_PATT 0 chain is flushed before other chains' last pass. */
  stopFirst?: boolean;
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
  chain: number;
  /** A row mute removed this source. Only queued releases remain. */
  retiring?: boolean;
  /** Held counts to retain when the first unqueued tick is scheduled. */
  retain?: Map<number, number>;
  /** Identifies the track across arrangement rows: chain, pattern, track */
  key: string;
  /** Pattern tick at the start of the entry (to recognise a continuation) */
  offset: number;
  /** Active notes keyed by `(channel << 7) | note` -> refcount */
  active: Map<number, number>;
}

/** Per-song audio-clock actions that can still be recalled on unmute.
 * No device commands, MIDI clock, clicks or track-wide controller resets. */
type PendingNote = { track: ScheduledTrack; when: number } & (
  | { kind: "note"; row: number; channel: number; event: TrackEvent }
  | { kind: "end"; cycle: boolean }
  | { kind: "retain"; keys: Map<number, number> }
);

/** One uninterrupted part of a row, pattern or tempo change, on the audio clock. */
interface Span {
  /** Single-launch replay of a 3.21 setup relocation. Never inherited by a loop. */
  jumps?: Pick<SetupJump, "position" | "resume" | "through" | "chase">[];
  /** A skipped Arrange command did not get a chance to release these keys. */
  jumpTracks?: ScheduledTrack[];
  /** A timestamped MIDI callback may reach the wrap before the UI timer. */
  recordedWrap?: boolean;
  bufferReset?: boolean;
  pulse?: PulseWindow;
  /** A tempo-track mute can replace the timeline beyond a queued span. */
  priorClock?: TempoClock;
  row: number;
  base: number;
  tracks: ScheduledTrack[];
  transition: "start" | "row" | "loop" | "cycle" | "tempo" | "window";
  windowEnd?: number;
  /** Approach the new tap phase without re-sending the lookahead queue. */
  glide?: { target: number; until: number };
  time: number;
  origin: number;
  scale: number;
  nextTick: number;
}

export class PlaybackEngine {
  private state: PlaybackState = "stopped";
  private song: SongData | null = null;
  private source: PlaySource | null = null;

  // Tempo
  private baseSongTempo: number = 120;
  private tempo: number = 120;
  private tapAnchor?: {
    time: number; origin: number; scale: number; row: number;
    pending: boolean; until: number; early?: number;
  };

  // Output
  private synth: SynthFallback = new SynthFallback();
  private midiOutput: MidiOutput | null = null;
  private channelConfig: ChannelConfig | null = null;
  private programOverrides = new Set<number>();
  // Shared songs can contain device-memory writes. Parsing for display and
  // mapping is independent of whether the file may send SysEx to hardware.
  private allowSongSysEx = true;
  private touch?: TouchOutputs;
  private touchEnabled?:boolean;

  setTouchRoute(route:TouchRoute | null):boolean {
    const out=route && this.resolveOutput(route.port);
    if (route && (!this.allowSongSysEx || !out || out.id!==route.id ||
        !Number.isInteger(route.channel) || route.channel<0 || route.channel>15 ||
        !Number.isInteger(route.firstNote) || route.firstNote<0 || route.firstNote>125 ||
        !Number.isInteger(route.port) || route.port<0 || route.port>5)) return false;
    if(this.state==="playing") this.pause();
    this.touch?.stop();
    this.touch=route && out ? new TouchOutputs(route,out):undefined;
    this.touchEnabled=undefined;
    this.callbacks.onTouchRoute?.(route);
    return true;
  }
  private devices = new MidiPerformance((text) =>
    (this.callbacks.onDeviceNotice ?? this.callbacks.onError)?.(text)
  );

  receiveDeviceReply(bytes: number[], port: number, timestamp: number): boolean {
    return this.allowSongSysEx && this.devices.receive(bytes, port, timestamp);
  }

  sendDump(port: number, commands: DumpCommand[], status: (text: string, done: boolean) => void): () => void {
    const out = this.resolveOutput(port);
    if (!this.allowSongSysEx || !out || out.sysexEnabled === false) {
      status("Open a local song and select a hardware output with SysEx enabled.", true);
      return () => {};
    }
    if (this.state === "playing") this.pause();
    return this.devices.manualDump(out, commands, status);
  }

  /** MIDI Manager also clears each native port. Stop the player first
   * so the next timer cannot refill a port after Panic. */
  panic(): void {
    this.pause();
    this.cancelDeviceTransfers();
    this.synth.panic();
  }

  cancelDeviceTransfers(): void {
    this.devices.cancelTransfers();
    this.wire?.cancelDumps();
    for (const out of this.hardwareOutputs()) out.cancelDumps?.();
  }

  setAllowSongSysEx(allowed: boolean) {
    if (!allowed) this.cancelDeviceTransfers();
    if (!allowed && this.touch) this.setTouchRoute(null);
    this.allowSongSysEx = allowed;
  }

  private hardwareSetup = new Set<number>();
  /** Bit mask of the source channels used on each Notator port A–F. */
  private portChannels = new Uint16Array(6);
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
  private clockTx = false;
  private sppTx = true;
  private arrPattCouple = true;
  private startPlus96 = false;
  private continuePlus96 = false;
  private playAlgorithm: PlayAlgorithm = "oldTrackByTrack";
  // Sequence switches are time-stamped so an early Pause cannot inherit
  // a switch that was still in the lookahead queue.
  private clockSwitches: { time: number; enabled: boolean }[] = [];
  private clockAt(time: number) {
    if (this.syncMode === "midiClock") return false;
    for (let i = this.clockSwitches.length - 1; i >= 0; i--) {
      if (this.clockSwitches[i].time <= time) return this.clockSwitches[i].enabled;
    }
    return this.clockTx;
  }

  private get midiClockEnabled(): boolean {
    // An external master already supplies transport and clock. Echoing it
    // back to the selected output can create a feedback loop.
    return this.clockAt(this.now());
  }
  private midiClockTransport: MidiClockTransport | null = null;
  private syncMode: SyncMode = "internal";
  private tapRunning = false;
  private timecodeIssue?: TimecodeReading["issue"];
  private ignoredTimecode?: TimecodeRun;

  /** Manual Start temporarily uses internal sync until Stop. */
  acceptsMidiTaps(): boolean {
    return this.syncMode === "tap" && this.editorLength === null &&
      (this.state !== "playing" || this.tapRunning);
  }
  private readonly midiPulses = new MidiPulseClock();
  private external: ExternalRun | null = null;
  private externalResume = false;
  private displayedBpm = 0;
  private clockState: ClockState = "internal";

  // Rust Slot-1 Real-Time Recording backend + Count-In pre-roll
  private recordingBackend: RecordingBackend | null = null;
  private backendSessionOpen: boolean = false;
  private recordMode: RecordMode = "overdub";
  private countInTicks: number = 0;
  private countIn: {
    start: number;
    first: number;
    nextClick: number;
    beat: number;
    numerator: number;
    remaining: number;
  } | null = null;

  // Scheduling
  private spans: Span[] = [];
  private activity: {
    time: number;
    row: number;
    slot: number;
    index: number;
    event: TrackEvent;
  }[] = [];
  private localNotes: PendingNote[] = [];
  private performanceOffsetMs = 0;
  /** A fully external performance has no audio render clock to follow.
   * Keep its initial bridge to Web MIDI until we stop or change routes. */
  private hardwareOffsetMs?: number;
  // Web MIDI can clear a port, but cannot retract one track's queued note.
  private pendingAttacks: PendingAttack[] = [];
  private dinEnabled = false;
  private runningStatus = false;
  private dinCounter?: AtariServiceCounter;
  private wire?: MidiWire;
  private drainEnd?: number;
  private launchId = 0;
  // Right-button CUE has a temporary tempo for one transport launch.
  private cueTempo?: { launch: number; bpm: number };
  private scrubId = 0;
  private scrubRow?: { entry: ArrangementEntry; tracks: PlayTrack[] };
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
  private endingMode: EndingMode = "auto";
  private recordedLimit?: number;

  // Tempo map
  private clock = new TempoClock([], 120, 192);

  // Cycle / Loop Region
  private cycleEnabled: boolean = false;
  private classicCycle = false;
  private atariTiming = false;
  private cycleTiming: CycleTiming | null = null;
  private leftLocator: number = 0;
  private rightLocator: number = 0;
  /** Editor-specific override loop region (Piano Roll / Score); -1 when inactive */
  private editorLoopStart: number = -1;
  private editorLoopEnd: number = -1;
  private editorLength: number | null = null;
  private editorPreview = false;

  // Metronome Click
  private clickEnabled: boolean = false;
  private atariClick = false;

  // Live Recording (Record / Punch / Drop / Autodrop)
  private recordArmed: boolean = false;
  private punchActive: boolean = false;
  private dropActive = false;
  private autodropEnabled: boolean = false;
  private recordingNow: boolean = false;
  private take: ActiveTake | null = null;
  private cycleReplace = false;
  private punchCycleReplace = true;
  private recordingLayers = -1;
  private openRecordedNotes: Map<number, { start: number; velocity: number }[]> =
    new Map();
  private recordedNotes: EditedNote[] = [];

  // Mute / Solo (by file slot)
  private mutedTracks: Set<number> = new Set();
  private soloedTracks: Set<number> = new Set();

  // Callbacks
  private callbacks: PlaybackCallbacks = {};

  // Scheduling constants
  // Callers that do not own a page keep the original live queue.
  private buffer: PlaybackBuffer = "live";
  private background = false;
  private liveUntil = 0;
  private readonly LOOKAHEAD_MS = 20;
  private timingCheck = new PlaybackTiming();

  /** One physical output can serve the transport and multiple ports. */
  private hardwareOutputs(): MidiOutput[] {
    const outputs = new Map<string, MidiOutput>();
    if (this.midiOutput) outputs.set(this.midiOutput.id, this.midiOutput);
    for (let p = 0; p < 6; p++) {
      const out = this.resolveOutput(p);
      if (out && !outputs.has(out.id)) outputs.set(out.id, out);
    }
    return Array.from(outputs.values());
  }

  getPlaybackTiming() {
    return { ...this.timingCheck.read(), buffer: this.buffer, dinEnabled: this.dinEnabled,
      runningStatus: this.runningStatus,
      outputs: this.hardwareOutputs().flatMap(out =>
        out.readTiming ? [{ id: out.id, name: out.name, ...out.readTiming() }] : []),
    };
  }

  resetPlaybackTiming() {
    this.timingCheck.reset();
    for (const out of this.hardwareOutputs()) out.resetTiming?.();
  }

  setPlaybackBuffer(mode: PlaybackBuffer): void {
    if (mode === this.buffer) return;
    this.buffer = mode;
    if (mode === "auto") this.fillBuffer();
  }

  /** Queue audio immediately, before a hidden page's next timer can be
   * delayed. On return let the existing queue drain without restarting. */
  setBackgroundPlayback(hidden: boolean): void {
    if (this.background === hidden) return;
    this.background = hidden;
    if (hidden && this.buffer === "auto") this.fillBuffer();
  }

  private fillBuffer(): void {
    if (this.state !== "playing" || !this.spans.length || this.external ||
        this.schedulerTimer === null) return;
    clearTimeout(this.schedulerTimer);
    this.scheduleLoop();
  }

  private aheadSeconds(now: number): number {
    // Longer queues make a live tempo gesture slow to respond and can
    // commit changes to a hardware port before an incoming reply arrives.
    if (this.buffer === "live" || this.external || this.cueTempo?.launch === this.launchId ||
        this.syncMode !== "internal" ||
        this.recordingNow || this.getRecordArmed() || this.punchActive ||
        this.countIn || this.touch || this.tapAnchor) return 0.15;
    for (let p = 0; p < 6; p++) if (this.resolveOutput(p)) return 0.15;
    if (this.background) return 1.2;
    return now < this.liveUntil ? 0.15 : 0.38;
  }

  /** Get the synth for note preview */
  getSynth(): SynthFallback {
    return this.synth;
  }

  /** Ensure the synth is initialized */
  async initSynth(): Promise<boolean> {
    const id = this.launchId;
    try {
      await this.synth.init();
      return true;
    } catch {
      if (id === this.launchId) {
        this.callbacks.onError?.(
          "Couldn’t start browser audio. Check audio permissions and try Start again.",
        );
      }
      // Hardware can run against performance.now() without Web Audio.
      return Array.from({ length: 6 }, (_, p) => this.resolveOutput(p)).some(
        Boolean,
      );
    }
  }

  /** Snapshot all six routes together. The manager may have switched its
   * device by now, so keep the old handles until their queues are clear. */
  setMidiOutput(
    output: MidiOutput | null,
    resolve = this.portOutputResolver,
  ): void {
    const ports = Array.from({ length: 6 }, (_, p) =>
      resolve ? resolve(p) : output,
    );
    const changed =
      this.midiOutput?.id !== output?.id ||
      ports.some((next, p) => {
        const before = this.resolveOutput(p);
        return next?.id !== before?.id || next?.sysexEnabled !== before?.sysexEnabled;
      });
    if (changed) this.cancelDeviceTransfers();
    const reroute = changed && this.state === "playing";
    const tick = this.getCurrentTick();
    if (reroute) {
      this.stopScheduler();
      this.silenceAll();
    }
    if (this.touch && ports[this.touch.route.port]?.id !== this.touch.route.id) {
      this.touch.stop();
      this.touch=undefined;
      this.callbacks.onTouchRoute?.(null);
      this.callbacks.onDeviceNotice?.("Human Touch output disconnected.");
    }
    this.midiOutput = output;
    this.portOutputResolver = resolve ? (p) => ports[p] ?? null : null;
    if (reroute) {
      this.resetTrackStateFromTick(tick);
      const abs = this.currentEntryTickPosition + tick;
      this.applyLocateChase(abs);
      if (this.midiClockEnabled) {
        this.sendPosition(abs);
        this.midiClockTransport?.sendRealtime(0xfb);
      }
      this.beginScheduling(tick);
    }
  }

  setPortOutputResolver(
    resolver: ((port: number) => MidiOutput | null) | null,
  ): void {
    this.setMidiOutput(this.midiOutput, resolver);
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
    if (enabled !== this.clockTx) {
      this.clockSwitches = [];
      this.clearDinCounter();
    }
    this.clockTx = enabled;
  }

  /** Enable or disable Song Position Pointer (`0xF2`) messages (`CR3 0x72`). */
  setPositionPointerEnabled(enabled: boolean): void {
    this.sppTx = enabled;
  }

  /** Couple Arrange row transitions to displayed Pattern (`CR3 0x80`). */
  setArrPattCouple(enabled: boolean): void {
    this.arrPattCouple = enabled;
  }

  /** Offset external MIDI Start (`0xFA`) pre-credit by +1/96 bar (+1 pulse / 8 ticks, `CR3 0x6f`). */
  setStartPlus96(enabled: boolean): void {
    this.startPlus96 = enabled;
  }

  /** Offset external MIDI Continue (`0xFB`) pre-credit by +1/96 bar (+1 pulse / 8 ticks, `CR3 0x70`). */
  setContinuePlus96(enabled: boolean): void {
    this.continuePlus96 = enabled;
  }

  /** Switch Play Algorithm (`CR3 0x87`, `N:0x17c1c..0x17c50`: `"newInterleaved"` vs `"oldTrackByTrack"`). */
  setPlayAlgorithm(algo: PlayAlgorithm): void {
    this.playAlgorithm = algo;
  }

  /** Set MIDI Clock / Real-Time transport sink */
  setMidiClockTransport(transport: MidiClockTransport | null): void {
    this.midiClockTransport = transport;
  }

  /** Selecting an input clock never starts an unattended transport. */
  setSyncMode(mode: SyncMode): void {
    if (this.syncMode === mode) return;
    this.clearRecordedTiming();
    if (this.external) this.pause();
    this.syncMode = mode;
    this.ignoredTimecode = undefined;
    this.timecodeIssue = undefined;
    this.tapRunning = false;
    this.externalResume = false;
    this.midiPulses.clear();
    this.reportClock();
    if (this.state === "playing") {
      // Clear real-time bytes already waiting on the previous output.
      this.seekSongTick(this.getSongTick());
    }
  }

  getSyncMode(): SyncMode {
    return this.syncMode;
  }

  getClockState(): ClockState {
    return this.clockState;
  }

  private reportClock() {
    const state: ClockState =
      this.syncMode !== "midiClock" && this.syncMode !== "mtc" ? "internal" :
      !this.external ? (this.state === "playing" ? "local" : "ready") :
      this.external.waiting ? "waiting" : "locked";
    if (this.clockState !== state) {
      this.clockState = state;
      this.callbacks.onClockStateChange?.(state);
    }
    if (state === "locked") {
      const bpm = this.external?.timecode?.window.bpm ?? this.midiPulses.bpm(this.tempo);
      if (Math.abs(bpm - this.displayedBpm) >= 0.25) {
        this.displayedBpm = bpm;
        this.callbacks.onExternalTempoChange?.(bpm);
      }
    } else if (this.displayedBpm) {
      this.displayedBpm = 0;
      this.callbacks.onExternalTempoChange?.(this.tempo);
    }
  }

  /** A local START in sync mode temporarily uses the internal clock.
   * A received Start/Continue instead primes only the first interrupt. */
  private async externalStart(rewind: boolean) {
    if (!this.song || this.editorLength !== null) return;
    if (!rewind && this.external) return;
    if (this.state === "playing") this.pause();
    const id = ++this.launchId;
    this.cancelCountIn();
    const run: ExternalRun = {
      ready: false,
      pending: (rewind ? this.startPlus96 : this.continuePlus96) ? 1 : 0,
      lastInputMs: performance.now(),
      waiting: false,
      resumeAfterTick: !rewind && this.externalResume,
    };
    this.externalResume = false;
    this.external = run;
    const initialized = await this.initSynth();
    if (id !== this.launchId || run !== this.external) return;
    if (!initialized || !this.song) {
      this.external = null;
      this.reportClock();
      return;
    }
    this.clockSwitches = [];
    const start = rewind
      ? (this.cycleEnabled && this.rightLocator > this.leftLocator ? this.leftLocator : 0)
      : this.getSongTick();
    if (rewind) this.seekSongTick(start);
    else {
      this.resetTrackStateFromTick(this.pausePosition);
      this.applyLocateChase(start);
    }
    // If the AudioContext took a long time to unlock, locate directly
    // instead of bursting stale notes and setup commands at the device.
    if (run.pending > 2) {
      const tick = this.getSongTick() + (run.pending - 1) * PULSE_TICKS;
      const len = this.rightLocator - this.leftLocator;
      this.seekSongTick(this.cycleEnabled && len > 0 && tick >= this.rightLocator
        ? this.leftLocator + ((tick - this.leftLocator) % len)
        : tick);
      run.pending = 1;
      run.resumeAfterTick = false;
    }
    run.ready = true;
    this.state = "playing";
    this.callbacks.onStateChange?.("playing");
    this.beginScheduling(this.pausePosition);
    while (run === this.external && run.pending > 0) {
      run.pending--;
      this.advancePulse(run);
    }
  }

  /** One pulse funds exactly eight view ticks. Rebase each interval on
   * the input, preserving the order of MIDI already handed to the driver. */
  private advancePulse(run: ExternalRun) {
    run.lastInputMs = performance.now();
    if (!run.ready) {
      run.pending++;
      return;
    }
    const tail = this.spans.at(-1);
    if (!tail?.pulse || this.state !== "playing") return;
    run.waiting = false;
    this.reportClock();
    const from = tail.pulse.through;
    if (from < this.boundary(tail).end) {
      const now = this.now();
      const anchor = Math.max(now, this.timeAt(tail, from));
      const predicted = now + this.midiPulses.periodMs(this.tempo) / 1000;
      const span = this.makeSpan(tail.row, from, anchor, tail.tracks, "tempo");
      span.nextTick = tail.nextTick;
      span.pulse = {
        from, through: from + PULSE_TICKS,
        secondsPerTick: Math.max(.000001, (predicted - anchor) / PULSE_TICKS),
      };
      this.spans.push(span);
    }
    if (this.schedulerTimer !== null) clearTimeout(this.schedulerTimer);
    this.scheduleLoop();
  }

  /** MIDI real-time input. Leave a locally started editor audition alone. */
  onExternalMidiRealtime(status: number, timestampMs = performance.now()): void {
    if (this.syncMode !== "midiClock" || !this.song || this.editorLength !== null) return;
    if (status === 0xf8) {
      this.midiPulses.observe(timestampMs);
      if (this.external) this.advancePulse(this.external);
    } else if (status === 0xfa || status === 0xfb) {
      void this.externalStart(status === 0xfa);
    } else if (status === 0xfc && this.external) {
      this.pause();
    }
  }

  onExternalMidiSpp(midiBeats16th: number): void {
    if (this.syncMode !== "midiClock" || this.editorLength !== null ||
        !Number.isInteger(midiBeats16th) || midiBeats16th < 0 || midiBeats16th > 16383) return;
    this.externalResume = false;
    this.seekSongTick(midiBeats16th * 48);
  }

  /** MIDI Time Code adapter for the Unitor-style reference. Quarter
   * frames supply absolute positions. Never treat them as MIDI Clock,
   * interpolate across a tape edit, or play a backwards locate. */
  async onTimecode(packet: TimecodeReading, timestamp = performance.now()): Promise<void> {
    if (this.syncMode !== "mtc" || !this.song || this.editorLength !== null ||
        !Number.isFinite(timestamp)) return;
    const active = this.external;
    if (!active && this.state === "playing") return; // local Start
    const { window, direction, fpsCode, frame, issue } = packet;
    if (issue && issue !== this.timecodeIssue) {
      const message = {
        reference: "Open or create a chronological .REF track to follow timecode.",
        rate: "Timecode and Sync Reference frame rates differ.",
        range: "Waiting for timecode within this song’s Sync Reference.",
      }[issue];
      this.callbacks.onDeviceNotice?.(message);
    }
    this.timecodeIssue = issue;
    if (!window || direction !== 1 || window.through <= window.tick ||
        window.tick < 0 || !Number.isFinite(window.tick + window.through + window.seconds) ||
        window.seconds <= 0) {
      this.ignoredTimecode = undefined;
      if (active) this.pause();
      if (window && window.tick >= 0 && Number.isFinite(window.tick)) this.seekSongTick(window.tick);
      return;
    }
    const point = {frame, fpsCode, window, timestamp, step:packet.step ?? 2};
    const adjacent = (p?: TimecodeRun) => p && fpsCode === p.fpsCode &&
      timestamp >= p.timestamp && timestamp - p.timestamp < 180 &&
      p.step === point.step && p.frame + p.step === frame && p.window.through === window.tick;
    // Stop holds until a new locate, interruption or discontinuity.
    if (adjacent(this.ignoredTimecode)) {
      this.ignoredTimecode = point;
      return;
    }
    this.ignoredTimecode = undefined;
    if (active?.timecode && active.timecode.frame === frame &&
        active.timecode.fpsCode === fpsCode && !active.waiting) return;
    if (active?.timecode && (!active.ready || (!active.waiting && adjacent(active.timecode)))) {
      active.timecode = point;
      active.lastInputMs = performance.now();
      if (active.ready) this.extendTimecode(point);
      return;
    }
    if (active) this.pause();
    const run: ExternalRun = {
      timecode: point, ready: false, pending: 0, waiting: false,
      lastInputMs: performance.now(), resumeAfterTick: false,
    };
    const id = ++this.launchId;
    this.external = run;
    this.externalResume = false;
    const ok = await this.initSynth();
    if (id !== this.launchId || run !== this.external) return;
    const latest = run.timecode!;
    if (!ok || performance.now() - run.lastInputMs >= 180) {
      this.external = null;
      this.reportClock();
      return;
    }
    this.seekSongTick(latest.window.tick);
    // A terminal Arrange stop can occur before the end of the reference.
    if (Math.abs(this.getSongTick() - latest.window.tick) > 1e-6) {
      this.ignoredTimecode = latest;
      this.external = null;
      this.reportClock();
      return;
    }
    run.ready = true;
    this.state = "playing";
    this.callbacks.onStateChange?.("playing");
    if (this.midiClockEnabled && this.midiClockTransport) {
      if (latest.window.tick) this.sendPosition(latest.window.tick);
      this.midiClockTransport.sendRealtime(latest.window.tick ? 0xfb : 0xfa);
    }
    this.beginScheduling(this.pausePosition);
    this.extendTimecode(latest);
  }

  private extendTimecode({window,timestamp}: TimecodeRun) {
    const tail = this.spans.at(-1);
    if (!tail?.pulse || this.state !== "playing") return;
    const through = window.through - tail.base;
    const from = tail.pulse.through;
    if (through <= from) return;
    const receipt = this.inputTime(timestamp);
    const anchor = Math.max(receipt + window.delay, this.timeAt(tail, from));
    // Respect the original input timestamp if a main-thread callback ran
    // late. Leave queued notes alone. Stop at the next packet boundary.
    const until = Math.max(anchor + 0.001, receipt + window.seconds - window.endPhase);
    const span = this.makeSpan(tail.row, from, anchor, tail.tracks, "tempo");
    span.nextTick = tail.nextTick;
    span.pulse = { from, through, secondsPerTick:(until - anchor)/(through - from) };
    this.spans.push(span);
    this.reportClock();
    if (this.schedulerTimer !== null) clearTimeout(this.schedulerTimer);
    this.scheduleLoop();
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
    this.countInTicks = Math.max(0, this.quantizeTick(ticks));
  }

  getCountInTicks(): number {
    return this.countInTicks;
  }

  private cancelCountIn(): void {
    if (!this.countIn) return;
    this.countIn = null;
    this.callbacks.onCountInChange?.(0);
  }

  /** Extend the first span backwards. Time zero, pickups, the first note,
   * and the last count click share a single clock even on a delayed frame. */
  private prepareCountIn(span: Span, from: number): void {
    const start = span.base + from;
    const first = Math.max(-7680 / (this.song?.fileTickScale || 1), start - this.countInTicks);
    if (first >= start) return;
    const sig = this.signatureAt(start);
    const numerator = Math.max(1, sig?.numerator ?? 4);
    const beat = Math.max(1, (sig?.barTicks || this.song?.ticksPerMeasure || 768) / numerator);
    const delay = (this.clock.seconds(start) - this.clock.seconds(first)) / span.scale;
    span.time += delay;
    span.origin += delay;
    // At 3.21's first input interrupt the starting position has already
    // advanced. The first click is the next strictly later grid beat.
    this.countIn = {
      start, first, nextClick: (Math.floor(first / beat) + 1) * beat,
      beat, numerator, remaining: -1,
    };
  }

  private scheduleCountIn(span: Span, now: number, horizon: number): void {
    const count = this.countIn;
    if (!count) return;
    if (now >= span.time - 1e-9) {
      this.cancelCountIn();
      return;
    }
    const tick = this.clock.tick((now - span.origin) * span.scale);
    const left = Math.max(1, Math.ceil((count.start - tick) / count.beat - 1e-7));
    if (count.remaining !== left) {
      count.remaining = left;
      this.callbacks.onCountInChange?.(left);
    }
    while (count.nextClick < count.start) {
      const when = this.timeAt(span, count.nextClick - span.base);
      if (when > horizon) break;
      if (when >= now - 0.025) this.playClick((count.nextClick / count.beat) % count.numerator === 0, when);
      count.nextClick += count.beat;
    }
  }

  private playClick(accent: boolean, when?: number): void {
    const transport = this.song?.transport;
    const midi = transport?.midiClick && transport.midiTiming;
    const out = midi && this.scheduledOutput(midi.port, undefined, "click");
    // N:15e3e triggers the sound chip before the optional N:17340
    // MIDI pair. The accented browser click stays a fallback.
    if (this.atariClick || !midi || !out) {
      // A click can be turned on mid-song. Translate only that sound
      // back to the audio timeline without moving the MIDI clock.
      const audio = this.hardwareOffsetMs !== undefined && this.synth.getAudioContext();
      const click = audio && when !== undefined
        ? audio.currentTime + (when - this.now()) : when;
      this.synth.playClick(accent, click, this.atariClick);
    }
    if (midi && out) {
      // Zero is the saved default for each field independently. The ST
      // follows the attack with an immediate velocity-zero release.
      const time = when === undefined ? undefined : this.midiTime(when);
      const key = midi.note || 84;
      midiNoteOn(out, midi.channel, key, midi.velocity || 64, time);
      midiNoteOn(out, midi.channel, key, 0, time);
    }
  }

  /** Resolve output device for a given Notator Port (0..5 = A..F) */
  private resolveOutput(port: number): MidiOutput | null {
    if (this.portOutputResolver) {
      return this.portOutputResolver(port);
    }
    return this.midiOutput;
  }

  /** Internal playback can pace complete Web MIDI packets on a shared
   * DIN link. Live Thru, external masters and recording bypass this. */
  setDinTiming(enabled: boolean, runningStatus = false, counter?: AtariServiceCounter): void {
    this.dinEnabled = enabled;
    this.runningStatus = enabled && runningStatus;
    if (!this.runningStatus) this.clearDinCounter();
    else if (counter) this.dinCounter = counter;
  }

  getDinCounter() { return this.dinCounter; }

  /** Apply only to the matching internal Start. A launch after a seek or
   * a SysEx relocation has a different counter history. */
  counterBlocker(): string | undefined {
    const song = this.song;
    if (!song || this.state !== "stopped" || !this.canPaceOutput() || !this.runningStatus)
      return "Stop playback and recording. Use internal sync and DIN running status.";
    if (!this.atariTiming || this.cycleEnabled || song.transport.cycle ||
        this.loopEnabled || (this.isUsingArrangement() && (song.startTick ?? 0) < 0) ||
        (!this.isUsingArrangement() && this.patternLengthOverride !== null))
      return "Use the Atari ST clock and saved Start without a pickup, Cycle or a loop override.";
    if (this.getTempo() !== song.tempo ||
        (song.arrangeMode != null && this.arrangeMode !== song.arrangeMode) ||
        (!this.isUsingArrangement() && this.currentPatternIndex !== song.activePatternIndex))
      return "Restore the saved tempo, Arrange switch and active pattern.";
    if (this.mutedTracks.size || this.soloedTracks.size || this.clickEnabled !== !!song.transport.playClick)
      return "Clear live mutes and solos and restore the saved Click setting.";
  }

  useDinCounter(counter?: AtariServiceCounter): void {
    if (!counter) return this.clearDinCounter();
    const reason = this.counterBlocker();
    if (reason) throw new Error(reason);
    this.dinCounter = counter;
  }

  private clearDinCounter() {
    this.dinCounter = undefined;
    this.wire?.forgetCounter();
  }

  private clearRecordedTiming() {
    this.recordedLimit = undefined;
    this.clearDinCounter();
  }

  private canPaceOutput() {
    return this.dinEnabled && !this.external && this.syncMode === "internal" &&
      !this.getRecordArmed() && !this.punchActive && !this.recordingNow && this.editorLength === null &&
      !this.touch && !this.tapRunning;
  }

  private launchTiming(counter?: AtariServiceCounter) {
    return stStartTiming(this.getTempo(), this.clock.bpm(0, 192) * this.getTempoScale(),
      this.song?.fileTickScale ?? 1, counter?.startup);
  }

  private openWire(start: boolean, relocate = false, at = performance.now()): void {
    if (!this.canPaceOutput() || !this.song) return;
    let connected = false;
    for (let i = 0; i < 6; i++) if (this.resolveOutput(i)) connected = true;
    if (!connected) return;
    const counter = start && this.atariTiming && !relocate ? this.dinCounter : undefined;
    const timing = start && this.atariTiming
      ? this.launchTiming(counter)
      : { hold: 0, offset: 0, dumpByteMs: this.atariTiming ? ST_DUMP_BYTE_MS : undefined };
    // After N:17588 the scan starts at the new position. Walking from
    // tick zero a second time delays the first post-dump events.
    this.wire = new MidiWire(at, {
      ...timing, ...(relocate && { scan: undefined }), runningStatus: this.runningStatus,
      counter,
      observe: (bytes, reserved, ms) => this.timingCheck.din(bytes, reserved, ms),
    },
      (attack) => this.pendingAttacks.push(attack));
  }

  private scheduledOutput(port: number, slot?: number, framing?: OutputFraming, service?: number): MidiOutput | null {
    const out = this.resolveOutput(port);
    return out && this.wire ? this.wire.output(out, slot, framing, service) : out;
  }

  // N:17544 skips an out-of-range SPP. Clamping to the last 14-bit
  // position would cue a different bar on the receiving sequencer.
  private sendPosition(tick: number) {
    if (!this.sppTx) return;
    const position = Math.floor(Math.max(0, tick) / 48);
    if (position <= 0x3fff) this.midiClockTransport?.sendSpp(position);
  }

  private scheduleClock(at: number, position?: number) {
    if (position !== undefined && (!this.sppTx || position > 0x3fff)) return;
    const clock = this.midiClockTransport;
    if (!clock) return;
    const send = (time: number) => position === undefined
      ? clock.sendRealtime(0xf8, time)
      : clock.sendSpp(position, time);
    const port = this.song?.transport?.midiTiming?.clockPort ?? 0;
    const out = this.wire && this.resolveOutput(port);
    if (out && this.wire) this.wire.transport(out.id, at, position === undefined ? 1 : 3, send);
    else send(at);
  }

  private flushWire(now: number) {
    const error = this.wire?.flush(now);
    if (!error) return true;
    this.stop();
    (this.callbacks.onDeviceNotice ?? this.callbacks.onError)?.(error);
    return false;
  }

  /** Dispatch Notator Locate Chase state (Program, Volume, CC, Pitch Bend) at targetTick */
  private applyLocateChase(
    targetTick: number,
    when?: number,
    pattern = this.currentPatternIndex,
  ): void {
    const song = this.song;
    if (!song) return;
    const arrangement = this.isUsingArrangement();
    const current = arrangement === (song.arrangeMode && song.arrangement.length > 0)
      && (arrangement || pattern === song.activePatternIndex);
    const fileTick = current ? targetTick * song.fileTickScale : 0;
    if (song.korgM1) this.synth.chaseBanks(song.korgM1, fileTick, when);
    if (!targetTick || !current) this.synth.chaseSoundCanvas(undefined, 0, when);
    this.dispatchLocateMessages(targetTick, when, pattern);
    // TRUE Program may include a PC preceding the last dump.
    // Reconcile the local bank last, using the exact stored write order.
    if (current && targetTick && song.soundCanvas) {
      this.synth.chaseSoundCanvas(song.soundCanvas, fileTick, when);
    }
  }

  private dispatchLocateMessages(targetTick: number, when: number | undefined, pattern: number) {
    if (!this.locateChaseProvider || !this.song) return;
    let res: LocateChaseResult | null = null;
    try {
      res = this.locateChaseProvider(
        this.isUsingArrangement() ? this.quantizeTick(targetTick) : Math.max(0, this.quantizeTick(targetTick)),
        this.isUsingArrangement(),
        pattern,
      );
    } catch {
      return;
    }
    if (!res || !res.messages || res.messages.length === 0) return;

    for (const msg of res.messages) {
      if (!msg.bytes || msg.bytes.length === 0) continue;
      if (msg.kind === "rmgSwitch") {
        if (this.allowSongSysEx) {
          this.devices.chaseMixer(msg.bytes, this.scheduledOutput(0, undefined, "explicit"),
            when === undefined ? undefined : this.midiTime(when));
        }
        continue;
      }
      const parsed = templateMessage(msg.bytes, 0);
      if (parsed) this.dispatchEvent(parsed.channel, parsed.event, when, msg.port, undefined, "explicit");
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
    this.clearRecordedTiming();
    this.callbacks.onBufferReset?.();
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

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
      this.state = "playing";
      this.beginScheduling();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
    }
  }

  /** Set Pattern LENGTH override in Pattern mode (null = auto from pattern, 0 = no limit, >0 = ticks) */
  setPatternLengthTicks(ticks: number | null): void {
    if (ticks === this.patternLengthOverride) return;
    this.clearRecordedTiming();
    this.patternLengthOverride = ticks;
    if (!this.song || this.isUsingArrangement()) return;
    const pattern = this.song.patterns.find(
      (p) => p.index === this.currentPatternIndex,
    );
    if (pattern) {
      this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
      this.refreshEnding();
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

  /** Detach before closing the underlying Rust document. */
  unloadSong(): void {
    this.callbacks.onBufferReset?.();
    this.ignoredTimecode = undefined;
    this.timecodeIssue = undefined;
    this.tapRunning = false;
    this.launchId++;
    this.external = null;
    this.externalResume = false;
    this.midiPulses.clear();
    this.cancelCountIn();
    if (this.backendSessionOpen) this.recordingBackend?.cancel();
    this.backendSessionOpen = false;
    // Tear down prior song cleanly without emitting stale arrangement/pattern callbacks for the old song
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();
    if(this.touch) this.callbacks.onTouchRoute?.(null);
    this.touch=undefined;
    this.touchEnabled=undefined;
    if (wasPlaying && this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    this.state = "stopped";
    this.pausePosition = 0;
    this.recordArmed = false;
    this.punchActive = false;
    this.dropActive = false;
    this.recordingNow = false;
    this.take = null;
    this.publishLayers();
    this.openRecordedNotes.clear();
    this.recordedNotes = [];
    this.scheduledTracks = [];
    this.song = null;
    this.scrubRow = undefined;
    this.source = null;
    this.currentArrangementIndex = -1;
    this.currentEntryTickPosition = 0;
    this.currentLeadPatternOffset = 0;
    this.currentEntryTotalTicks = 0;
    this.arrangeMode = false;

    this.mutedTracks.clear();
    this.soloedTracks.clear();
    this.channelConfig = null;
    this.programOverrides.clear();
    this.clockSwitches = [];
    this.hardwareSetup.clear();
    this.portChannels.fill(0);
    this.synth.setDrumChannels(new Set([GM_KIT]));
    this.synth.resetControllers();
    this.patternLengthOverride = null;
    this.endingMode = "auto";
    this.clearRecordedTiming();
    this.loopEnabled = false;
    this.editorLoopStart = -1;
    this.editorLoopEnd = -1;
    this.editorLength = null;
    this.editorPreview = false;
    this.reportClock();
    this.callbacks.onStateChange?.("stopped");
    this.emitPosition(0);
  }

  /** Load a song for playback */
  loadSong(song: SongData, source: PlaySource): void {
    if (this.song) this.unloadSong();
    this.resetPlaybackTiming();
    this.dinCounter = undefined;
    this.song = song;
    this.source = source;
    this.baseSongTempo = song.tempo || 120;
    this.tempo = this.baseSongTempo;

    if (song.channelConfig) {
      this.applyChannelConfig(song.channelConfig, drumDefaults(song.channelConfig));
    }

    this.classicCycle = !!song.transport?.cycle;
    this.cycleTiming = null;
    // Transport flags stored in the .SON header
    if (song.transport) {
      this.cycleEnabled = song.transport.cycle;
      this.autodropEnabled = song.transport.autodrop;
      this.clickEnabled = song.transport.playClick;
      this.leftLocator = song.transport.leftLocator;
      this.rightLocator = song.transport.rightLocator;
      this.countInTicks = song.transport.countInTicks ?? 0;
      this.updateCycleTiming();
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
      this.pausePosition = this.rowStart(0);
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

    this.emitPosition(this.pausePosition);
    this.callbacks.onStateChange?.("stopped");
    this.preloadSongInstruments();
  }

  /** Re-read an edited document without losing the user's transport, mix or
   * recording session. Rebuild at the audible tick, never at the queue tail. */
  refreshSong(song: SongData, change: SongChange = "music"): void {
    if (!this.song || !this.source) return;
    // The score can redraw in the middle of a held chord. Page formatting,
    // text fonts and staff switches leave sounding events and timing intact.
    // Keep the live tempo, queue, device replies and sustained voices.
    if (change === "notation") {
      this.song = song;
      return;
    }
    this.clearRecordedTiming();
    this.scrubRow = undefined;
    if ((change === "mutes" && this.refreshNotes(song)) ||
        (typeof change === "object" && this.refreshNotes(song, change.notes))) {
      this.preloadSongInstruments();
      return;
    }
    // Do not seek through a live punch, a count-in or a waiting MIDI clock.
    // The next build from the document will pick up the new masks.
    if (change === "mutes" && (this.take || this.recordingNow || this.recordArmed || this.external)) {
      this.song = song;
      return;
    }
    const tick = this.getSongTick();
    this.song = song;
    this.updateCycleTiming();
    this.baseSongTempo = song.tempo || 120;
    if (change === "music") this.setTempo(this.baseSongTempo);
    if (this.isUsingArrangement()) {
      this.seekSongTick(tick);
    } else {
      const pattern =
        song.patterns.find((p) => p.index === song.activePatternIndex) ??
        song.patterns[0];
      if (!pattern) return;
      this.currentArrangementIndex = -1;
      this.currentPatternIndex = pattern.index;
      this.currentEntryTickPosition = 0;
      this.currentLeadPatternOffset = 0;
      this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
      this.scheduledTracks = this.patternTracks(pattern);
      this.callbacks.onPatternChange?.(pattern.index);
      this.seekTo(tick);
    }
    this.preloadSongInstruments();
  }

  /** Keep the audible head and every timestamp already sent. Only the last
   * span can still schedule events. Re-read that row from the edited Rust
   * document, including any simultaneous linked or transposed instances. */
  private refreshNotes(song: SongData, sourceSlot?: number | number[]): boolean {
    const mutes = sourceSlot === undefined;
    const sources = new Set(typeof sourceSlot === "number" ? [sourceSlot] : sourceSlot);
    if (!mutes && !sources.size) {
      this.song = song;
      return true;
    }
    const tail = this.spans.at(-1);
    const previous = this.song;
    const source = this.source;
    if (!previous || !source?.heldBefore || sources.has(0) || !tail ||
        this.state !== "playing" || this.editorLength !== null ||
        (!mutes && (this.recordingNow || this.take || this.countIn || this.recordArmed || this.punchActive)) ||
        previous.fileTickScale !== song.fileTickScale ||
        previous.tracks32Mode !== song.tracks32Mode ||
        previous.stopTick !== song.stopTick || previous.startTick !== song.startTick) return false;

    const pattern = song.patterns.find(p => p.index === this.currentPatternIndex);
    const { row, nextTick } = tail;
    const entry = song.arrangement[row];
    if (row < 0 ? !pattern : !entry || entry.tickPosition !== tail.base ||
        entry.patternIndex !== previous.arrangement[row]?.patternIndex) return false;

    const from = tail.windowEnd === undefined ? nextTick : tail.windowEnd - WINDOW_TICKS;
    const oldLength = this.currentEntryTotalTicks;
    let committed = false;
    try {
      this.song = song;
      this.currentEntryTotalTicks = row < 0
        ? this.resolvePatternLength(pattern!)
        : this.rowLength(this.currentArrangementIndex);
      if (this.windowed(row) !== (tail.windowEnd !== undefined)) return false;
      const fresh = row < 0
        ? this.patternTracks(pattern!, undefined, from, true)
        : this.entryTracks(entry, undefined, from);
      const sounding = mutes ? tail.tracks : tail.tracks.filter(t => !t.retiring);
      if (!mutes && (fresh.length !== sounding.length || fresh.some((track, i) => {
        const old = sounding[i];
        return old.key !== track.key || old.port !== track.port || old.offset !== track.offset;
      }))) return false;
      this.resetTrackStateFromTick(nextTick, fresh);

      // A deleted attack, a shortened duration or a moved release must
      // never strand a key. Do not synthesize missed historical attacks.
      const slots = new Set(sources);
      for (const p of song.patterns) for (const t of p.tracks) {
        if (sources.has(t.params?.ghostOf)) slots.add(t.slot);
      }
      // Zero projects every active source in one pass. Reconcile only
      // the edited slots and their links, preserving unrelated voices.
      const only = sources.size === 1 ? sources.values().next().value! : 0;
      const projected = source.heldBefore(row < 0 ? undefined : row, this.currentPatternIndex,
        Math.max(0, Math.round(nextTick * (song.fileTickScale || 1))), only);
      for (const track of fresh) {
        if (!mutes && !slots.has(track.slot)) continue;
        const device = !!this.resolveOutput(track.port);
        track.retain = new Map();
        for (const [chain, slot, ch, note, voices, bit] of projected) {
          if (slot === track.slot && chain === track.chain)
            track.retain.set((ch << 7) | note, device ? Number(bit) : voices);
        }
      }
      // Pending local notes and row continuations share the active map.
      // Preserve those references for subsequent mute and solo changes.
      const update = (old: ScheduledTrack, track: ScheduledTrack) =>
        Object.assign(old, track, { retiring: false, active: old.active, retain: track.retain ?? old.retain });
      if (mutes) {
        // Muted P_PATT sources can disappear from Rust's projection.
        // Reconcile by chain + physical slot, never by their new ordinal.
        const prior = new Map(tail.tracks.filter(t => !t.layer).map(t => [t.key, t]));
        const next = fresh.map(t => {
          const old = prior.get(t.key);
          prior.delete(t.key);
          return old ? update(old, t) : t;
        });
        for (const old of prior.values()) {
          // One final empty projection releases its keys at the edge of
          // the queue. Keep that reference for pending synth events.
          old.retiring = true;
          old.events = [];
          old.nextEventIndex = 0;
          old.retain = new Map();
          next.push(old);
        }
        next.push(...tail.tracks.filter(t => t.layer));
        tail.tracks.splice(0, tail.tracks.length, ...next);

        // A mute can remove future tempo commands. Only replace that
        // clock after the last scheduled tick, even across row changes.
        const hasTempo = (p?: Pattern) => p?.tracks.some(t => t.tempoEvents?.length);
        const remap = row < 0 ? hasTempo(pattern) ||
          (song.tracks32Mode && hasTempo(song.patterns[this.currentPatternIndex + 1]))
          : song.tempoMap?.length || previous.tempoMap?.length;
        if (remap && !tail.pulse && !this.countIn) {
          const at = this.timeAt(tail, nextTick);
          const clock = this.playbackClock(row < 0
            ? source.patternTempoMap(this.currentPatternIndex) : song.tempoMap ?? [],
            row < 0 ? pattern : undefined);
          for (const span of this.spans) span.priorClock ??= this.clock;
          this.clock = clock;
          const part = this.makeSpan(row, nextTick, at, tail.tracks, "tempo");
          part.windowEnd = tail.windowEnd;
          this.spans.push(part);
        }
      } else {
        fresh.forEach((track, i) => update(sounding[i], track));
      }
      this.liveUntil = this.now() + 2;
      committed = true;
      return true;
    } finally {
      if (!committed) {
        this.song = previous;
        this.currentEntryTotalTicks = oldLength;
      }
    }
  }

  /** Set playback tempo (live-safe during playback — zero jump!) */
  setTempo(bpm: number): void {
    if (!Number.isFinite(bpm)) return;
    if (this.tempo !== bpm) this.clearRecordedTiming();
    if (this.state === "playing" && bpm !== this.tempo) this.liveUntil = this.now() + 2;
    this.tempo = Math.max(25, Math.min(250, bpm));
  }

  /** Get current base tempo setting */
  getTempo(): number {
    return this.cueTempo?.launch === this.launchId ? this.cueTempo.bpm : this.tempo;
  }

  /** Get instantaneous effective BPM at current tick (accounting for tempo map + live scale) */
  getEffectiveBpm(tick?: number): number {
    if (this.external) return this.external.timecode?.window.bpm ?? this.midiPulses.bpm(this.tempo);
    const position =
      this.currentEntryTickPosition + (tick ?? this.getCurrentTick());
    return (
      (this.spans[0]?.priorClock ?? this.clock).bpm(position, this.song?.ticksPerBeat || 192) *
      (this.baseSongTempo > 0 ? this.getTempo() / this.baseSongTempo : 1)
    );
  }

  /** Set pattern/song loop mode */
  setLoop(enabled: boolean): void {
    if (this.loopEnabled === enabled) return;
    this.clearRecordedTiming();
    this.loopEnabled = enabled;
    this.refreshEnding();
  }

  getRecordedLimit(): number | undefined {
    return this.recordedLimit;
  }

  /** A measured run has its own last event tick. Without a recording,
   * Atari limit uses the fixed timer threshold supplied by the file reader. */
  setEndingMode(mode: EndingMode, recording?: AtariInterruptEnding): void {
    const limit = mode === "atari" ? recording?.lastTick : undefined;
    if (limit != null && (!Number.isSafeInteger(limit * (this.song?.fileTickScale || 1)) || limit < 0))
      throw new RangeError("Invalid Atari playback limit.");
    if (this.endingMode === mode && this.recordedLimit === limit) return;
    this.endingMode = mode;
    this.recordedLimit = limit;
    this.refreshEnding();
  }

  private refreshEnding(): void {
    if (!this.song || this.editorLength !== null) return;
    // A loop, its release, or the beginning of another window can already
    // be in the output queue. Rebuild from the audible position.
    if (this.state === "playing") this.seekSongTick(this.getSongTick());
    else if (this.getSongTick() > this.timerLimit())
      this.seekSongTick(this.timerLimit(), false);
    else {
      this.resetTrackState();
      this.pausePosition = Math.min(this.pausePosition, this.playUntil(this.currentArrangementIndex));
      this.resetTrackStateFromTick(this.pausePosition);
    }
  }

  getLoop(): boolean {
    return this.loopEnabled;
  }

  private updateCycleTiming() {
    this.cycleTiming = this.classicCycle && this.rightLocator > this.leftLocator
      ? this.source?.cycleTiming?.(this.leftLocator, this.rightLocator) ?? null
      : null;
  }

  /** An external clock supplies its own elapsed ticks. Editor loops always
   * use the selected region. Neither inherits the Atari internal pre-roll. */
  private get classicTiming() {
    return this.cycleEnabled && this.editorLength === null && !this.external
      ? this.cycleTiming : null;
  }

  private get cycleEnd(): number | null {
    if (this.external?.timecode || !this.cycleEnabled || this.rightLocator <= this.leftLocator) return null;
    const timing = this.classicTiming;
    return timing ? timing.release : this.rightLocator;
  }

  /** Match the ST timer's mean rate or use mathematically exact BPM.
   * Keep the playhead fixed and the setting local to this player. */
  setAtariTiming(enabled: boolean): void {
    if (this.atariTiming === enabled) return;
    this.clearRecordedTiming();
    this.atariTiming = enabled;
    if (!this.song) return;
    const pos = this.getSongTick();
    const pattern = !this.isUsingArrangement()
      ? this.song.patterns.find(p => p.index === this.currentPatternIndex)
      : undefined;
    this.clock = pattern
      ? this.playbackClock(this.source?.patternTempoMap(pattern.index) ?? [], pattern)
      : this.playbackClock(this.song.tempoMap ?? []);
    if (this.state === "playing" && !this.external) this.seekSongTick(pos);
  }

  setClassicCycle(enabled: boolean): void {
    if (this.classicCycle === enabled) return;
    this.classicCycle = enabled;
    this.updateCycleTiming();
    if (this.cycleEnabled) this.checkCyclePosition();
  }

  /** Set Cycle mode (loops between Left and Right Locators) */
  setCycle(enabled: boolean): void {
    if (this.cycleEnabled === enabled) return;
    this.clearRecordedTiming();
    this.cycleEnabled = enabled;
    this.checkCyclePosition();
  }

  private checkCyclePosition(): void {
    if (this.editorLength !== null || this.state !== "playing") return;
    const end = this.cycleEnd;
    const tail = this.spans[this.spans.length - 1];
    const queued = this.spans.slice(1).some((s) => s.transition === "cycle");
    if (end !== null && this.getSongTick() >= end) {
      this.seekSongTick(this.classicTiming?.rewind ?? this.leftLocator);
    } else if (queued || (tail && end !== null && tail.base + tail.nextTick > end)) {
      // Discard a wrap in the lookahead window if Cycle or the locators changed.
      this.seekSongTick(this.getSongTick());
    }
  }

  getCycle(): boolean {
    return this.cycleEnabled;
  }

  private quantizeTick(tick: number): number {
    const scale = this.song?.fileTickScale || 1;
    return Number.isFinite(tick) ? Math.round(tick * scale) / scale : 0;
  }

  /** Set Left & Right Locators (song-absolute ticks in Arrange mode, pattern ticks in Pattern mode) */
  setLocators(leftTick: number, rightTick: number, locate = false): void {
    if (leftTick !== this.leftLocator || rightTick !== this.rightLocator)
      this.clearRecordedTiming();
    this.leftLocator = Math.max(0, this.quantizeTick(leftTick));
    this.rightLocator = Math.max(0, this.quantizeTick(rightTick));
    this.updateCycleTiming();
    if (locate) this.seekSongTick(this.leftLocator);
    else this.checkCyclePosition();
  }

  getLocators(): { left: number; right: number } {
    return { left: this.leftLocator, right: this.rightLocator };
  }

  /** Audition only the open entry. Keep the song's loop and locators intact. */
  beginEditor(length: number): void {
    // An outstanding Start or count-in could otherwise rewind to the locators.
    this.launchId++;
    this.cancelCountIn();
    if (this.external) this.pause();
    this.editorLength = Math.max(1, length);
    this.editorPreview = false;
    if (this.scheduledTracks[0]?.windowStart !== undefined) this.resetTrackState();
    this.setLoopRegion(-1, -1);
  }

  /** Rust can render a draft into an independent set of playback events.
   * Never retain the temporary document or write its data to the song. */
  prepareEditorPlayback(tracks?: PlayTrack[]): void {
    if (this.editorLength === null || this.state === "playing") return;
    this.resetTrackState(tracks);
  }

  stopEditor(): void {
    if (this.editorLength === null) return;
    this.pause();
    this.seekTo(Math.max(0, this.editorLoopStart));
  }

  endEditor(): void {
    if (this.editorLength === null) return;
    const wasPlaying = this.state === "playing";
    const hadPreview = this.editorPreview;
    const hadLoop = this.editorLoopStart >= 0;
    const tick = wasPlaying ? this.getCurrentTick() : this.pausePosition;
    this.editorLength = null;
    this.editorPreview = false;
    this.editorLoopStart = -1;
    this.editorLoopEnd = -1;
    if (!wasPlaying) {
      this.resetTrackState();
      return;
    }
    const tail = this.spans.at(-1);
    const songTick = this.isUsingArrangement()
      ? this.currentEntryTickPosition + tick
      : tick;
    const cycleEnd = this.cycleEnd;
    const needsRebuild =
      hadPreview ||
      hadLoop ||
      this.spans.length > 1 ||
      !tail ||
      this.drainEnd !== undefined ||
      this.windowed(this.currentArrangementIndex) ||
      tail.nextTick >= this.playUntil(tail.row) ||
      (cycleEnd !== null &&
        (songTick >= cycleEnd || tail.base + tail.nextTick > cycleEnd)) ||
      (this.canPaceOutput() && !this.wire);
    if (needsRebuild) {
      this.resetTrackState();
      if (cycleEnd !== null && songTick >= cycleEnd) {
        this.seekSongTick(this.classicTiming?.rewind ?? this.leftLocator);
      } else {
        this.seekTo(tick);
      }
    }
  }

  /** Entry-relative ticks, independent of a track's stored P_FLAG. */
  setLoopRegion(startTick: number, endTick: number): void {
    this.editorLoopStart = startTick;
    this.editorLoopEnd = endTick;
    if (this.editorLength !== null && this.state === "playing") {
      // Invalidate any lookahead already queued across the new boundary.
      const tail = this.spans.at(-1);
      const end = endTick > startTick ? endTick : this.editorLength;
      if (this.spans.length > 1 || (tail && tail.nextTick >= end)) {
        const tick = this.getCurrentTick();
        this.seekTo(tick >= end ? Math.max(0, startTick) : tick);
      }
    }
  }

  getLoopRegion(): { start: number; end: number } {
    return { start: this.editorLoopStart, end: this.editorLoopEnd };
  }

  /** Select a local click voice without modifying either saved click flag. */
  setAtariClick(enabled: boolean): void {
    this.atariClick = enabled;
  }

  setClickEnabled(enabled: boolean): void {
    if (this.clickEnabled !== enabled) this.clearDinCounter();
    this.clickEnabled = enabled;
    if (!enabled) this.synth.cancelClicks();
  }

  getClickEnabled(): boolean {
    return this.clickEnabled;
  }

  // ─── Live Recording (RECORD / PUNCH / DROP / AUTODROP) ──────────────

  /** N:1663e chooses an independent Flags setting for an armed Punch. */
  setCycleReplace(replace: boolean, mode: "record" | "punch" = "record") {
    if (this.take) return;
    if (mode === "punch") this.punchCycleReplace = replace;
    else this.cycleReplace = replace;
  }

  /** The low nibble is the layer index. The remaining bits are occupied
   * layers. Publish only a transition, even under dense controller input. */
  private publishLayers() {
    const state = this.take && this.backendSessionOpen
      ? this.recordingBackend?.layerState?.() ?? -1 : -1;
    if (state !== this.recordingLayers) {
      this.recordingLayers = state;
      this.callbacks.onRecordingLayers?.(state);
    }
  }

  deleteRecordingLayer(index?: number): boolean {
    if (!this.take || this.recordingLayers < 0 || !this.recordingBackend?.deleteLayer) return false;
    if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= 16 ||
        !(this.recordingLayers & (1 << (index + 4))))) return false;
    this.recordingBackend.deleteLayer(index);
    this.take.changed = true;
    this.publishLayers();
    // A future pass can already be waiting in the lookahead queue.
    // Rebuild as much of it as any MIDI output can still accept.
    for (const next of this.spans.slice(1)) {
      if (next.transition === "cycle") this.refreshLayer(next);
    }
    return true;
  }

  private publishArms() {
    if (this.getRecordArmed() || this.punchActive) this.callbacks.onBufferReset?.();
    this.callbacks.onRecordArmsChange?.(this.getRecordArmed(), this.punchActive);
  }

  setRecordArmed(armed: boolean): void {
    if (!armed && this.countIn) return this.stop(true);
    this.recordArmed = armed;
    this.punchActive = false;
    this.dropActive = false;
    this.publishArms();
    this.syncRecordingState();
  }

  getRecordArmed(): boolean {
    return this.recordArmed || this.dropActive;
  }

  /** On occupied tracks Punch protects against accidental erasure.
   * It arms a replace operation. Drop or AutoDrop opens the gate. */
  setPunchActive(active: boolean, empty = false): void {
    if (this.countIn) this.stop(true);
    this.recordArmed = false;
    this.punchActive = active;
    this.dropActive = active && empty && !this.autodropEnabled;
    this.publishArms();
    this.syncRecordingState();
  }

  getPunchActive(): boolean {
    return this.punchActive;
  }

  setAutodropEnabled(enabled: boolean): void {
    this.autodropEnabled = enabled;
    this.syncRecordingState();
  }

  getAutodropEnabled(): boolean {
    return this.autodropEnabled;
  }

  /** Drop alone merges, including at the current stopped position.
   * With Punch armed, Drop replaces only the open interval. */
  toggleDrop(timestampMs?: number): boolean {
    if (!this.song || this.editorLength !== null) return false;
    if (this.countIn) { this.stop(true); return false; }
    if (this.recordingNow || this.recordArmed || this.dropActive) {
      this.recordArmed = false;
      this.dropActive = false;
      if (this.autodropEnabled) this.punchActive = false;
    } else {
      this.dropActive = true;
    }
    this.publishArms();
    this.syncRecordingState(timestampMs);
    return this.recordingNow;
  }

  isRecordingActive(): boolean {
    if (!this.song || this.editorLength !== null) return false;
    if (this.dropActive) return true;
    if (this.state !== "playing") return false;
    if (this.recordArmed) return true;
    if (this.punchActive && this.autodropEnabled && this.rightLocator > this.leftLocator) {
      const pos = this.isUsingArrangement() ? this.getSongTick() : this.getCurrentTick();
      return pos >= this.leftLocator && pos < this.rightLocator;
    }
    return false;
  }

  /** Anchor the take once, including an Arrange continuation or upbeat.
   * A later display row must never move already-recorded events. */
  getArrangeTranspose(): number {
    if (!this.isUsingArrangement()) return 0;
    const entry = this.song?.arrangement[this.currentArrangementIndex];
    return entry?.chains.find(c => c.pattern === entry.patternIndex)?.transpose ?? 0;
  }

  /** Sample the input point from the event clock, including delayed callbacks. */
  private inputTime(timestampMs?: number) {
    const lag = timestampMs != null && Number.isFinite(timestampMs)
      ? Math.max(0, performance.now() - timestampMs) / 1000 : 0;
    return this.now() - lag;
  }

  /** The incoming note and command use the ST clock immediately. Output
   * already sent to Web MIDI or Web Audio cannot be cancelled per note. */
  adjustTap(timestampMs: number, bpm: number, snappedTick?: number | null) {
    if (this.external || this.editorLength != null || !this.song) return;
    const tick = this.inputSongTick(timestampMs);
    const time = this.inputTime(timestampMs);
    this.setTempo(bpm);
    if (this.state !== "playing" || this.countIn || !this.spans.length) return;
    const scale = this.getTempoScale();
    const position = snappedTick ?? tick;
    const row = this.spans[0].row;
    this.tapAnchor = {
      time, origin: time - this.clock.seconds(position) / scale,
      scale, row, pending: true, until: Infinity, early: position > tick ? tick : undefined,
    };
  }

  inputSongTick(timestampMs?: number): number {
    let songTick = this.getSongTick();
    const spans = this.spans;
    if (this.state === "playing" && spans.length) {
      // MIDIEvent.timeStamp and performance.now() share a clock. Use
      // event receipt time even if the main thread was busy rendering.
      const time = this.inputTime(timestampMs);
      let span = spans[0];
      for (let i = 1; i < spans.length && spans[i].time <= time + 1e-9; i++) {
        span = spans[i];
        this.advanceRecording(span);
      }
      const scale = this.song?.fileTickScale || 1;
      const anchor = this.tapAnchor;
      if (anchor && time >= anchor.time && time < anchor.until && span.row === anchor.row) {
        songTick = anchor.early != null && time - anchor.time < 1e-5
          ? anchor.early : Math.floor(this.clock.tick((time - anchor.origin) * anchor.scale) * scale + 1e-7) / scale;
      } else if (span.pulse || span.glide) {
        songTick = span.base + this.tickAt(span, time);
      } else {
        songTick = Math.floor((span.priorClock ?? this.clock).tick((time - span.origin) * span.scale) * scale + 1e-7) / scale;
      }
    }
    return songTick;
  }

  /** Only ordinary playback can feed or recover Shift+Return. The
   * timestamp path also consumes a wrap ahead of the next display frame. */
  bufferPosition(timestampMs?: number): { pattern: number; tick: number } | undefined {
    if (!this.song || this.state !== "playing" || this.editorLength !== null ||
        this.getRecordArmed() || this.punchActive || this.recordingNow || this.countIn)
      return;
    const tick = this.inputSongTick(timestampMs);
    const row = this.isUsingArrangement() ? this.song.arrangement[this.rowAt(tick)] : null;
    return { pattern: row?.patternIndex ?? this.currentPatternIndex, tick };
  }

  private takeTick(timestampMs?: number): number {
    const tick = this.inputSongTick(timestampMs);
    const take = this.take;
    if (!take) return this.getPatternTick();
    return Math.max(take.songStart, take.auto ? Math.min(this.rightLocator, tick) : tick) + take.offset;
  }

  recordTrigger(timestampMs:number):boolean {
    if (!this.recordingNow && this.isRecordingActive()) this.syncRecordingState();
    const take=this.take;
    if (!take || !this.backendSessionOpen || !this.recordingNow || take.mode==="tempo" ||
        !this.recordingBackend?.trigger || this.editorLength!==null) return false;
    const tick=this.takeTick(timestampMs);
    if (take.auto && tick-take.offset>=this.rightLocator) return false;
    if (!this.recordingBackend.trigger(tick)) return false;
    take.changed=true;
    this.publishLayers();
    return true;
  }

  recordTempo(bpm: number, songTick = this.inputSongTick()): boolean {
    const take = this.take;
    if (!take || !this.backendSessionOpen || !this.recordingBackend?.tempo ||
        (take.auto && songTick >= this.rightLocator)) return false;
    const tick = Math.max(take.songStart, songTick) + take.offset;
    return this.recordingBackend.tempo(tick, bpm);
  }

  /** Returns true when the recorder also took ownership of monitoring. */
  recordIncomingMidi(bytes: number[], inputPort = 0, timestampMs?: number, monitor = false): boolean {
    if (bytes.length === 0 || !this.song || this.editorLength !== null) return false;
    if (!this.recordingNow && this.isRecordingActive()) this.syncRecordingState();
    if (!this.recordingNow || !this.take || this.take.mode === "tempo") return false;
    const tick = this.takeTick(timestampMs);
    if (this.take.auto && tick - this.take.offset >= this.rightLocator) return false;
    if (this.recordingBackend && this.backendSessionOpen) {
      this.take.changed = true;
      const outputs = this.recordingBackend.ingestMidi(tick, bytes, inputPort);
      this.publishLayers();
      if (monitor && outputs) {
        for (const out of outputs) this.liveMessage(out.bytes, out.port);
      }
      return true;
    }
    const status = bytes[0];
    const kind = status & 0xf0;
    if (kind === 0x90 && bytes.length >= 3) {
      if (bytes[2] > 0) this.recordIncomingNoteOn(bytes[1], bytes[2], status & 15);
      else this.recordIncomingNoteOff(bytes[1], status & 15, 0, true);
    } else if (kind === 0x80 && bytes.length >= 3) {
      this.recordIncomingNoteOff(bytes[1], status & 15, bytes[2]);
    }
    return false;
  }

  /** Feed an incoming MIDI Note On (from Web MIDI or computer keyboard) */
  recordIncomingNoteOn(
    note: number,
    velocity: number,
    channel: number = 0,
  ): void {
    if (!this.isRecordingActive() || this.take?.mode === "tempo") return;
    const tick = this.takeTick();
    const key = note & 0x7f;
    const vel = Math.max(1, Math.min(127, velocity));
    if (this.recordingBackend && this.backendSessionOpen) {
      if (this.take) this.take.changed = true;
      this.recordingBackend.ingestMidi(tick, [
        0x90 | (channel & 0x0f),
        key,
        vel,
      ]);
      this.publishLayers();
      return;
    }
    // Fallback for standalone hosts without the Slot 1 recorder.
    const id = ((channel & 15) << 7) | key;
    const pending = this.openRecordedNotes.get(id) ?? [];
    pending.push({start: tick, velocity: vel});
    this.openRecordedNotes.set(id, pending);
  }

  /** Feed an incoming MIDI Note Off, including zero-velocity Note On. */
  recordIncomingNoteOff(note: number, channel = 0, release = 0, viaNoteOn = false): void {
    if (this.take?.mode === "tempo") return;
    const key = note & 0x7f;
    const velocity = viaNoteOn ? 0 : release & 127;
    const tick = this.takeTick();
    if (this.recordingBackend && this.backendSessionOpen) {
      if (this.take) this.take.changed = true;
      this.recordingBackend.ingestMidi(tick, [
        (viaNoteOn ? 0x90 : 0x80) | (channel & 15), key, velocity,
      ]);
      this.publishLayers();
      return;
    }
    const id = ((channel & 15) << 7) | key;
    const pending = this.openRecordedNotes.get(id);
    const existing = pending?.pop();
    if (!pending?.length) this.openRecordedNotes.delete(id);
    if (!existing) return;
    this.recordedNotes.push({
      ...existing, end: Math.max(existing.start + 1, tick), key,
      channel: channel & 15, releaseVelocity: velocity, viaNoteOn,
    });
  }

  private beginRecordingSession(timestampMs?: number): void {
    if (this.backendSessionOpen) return;
    const mode = this.punchActive ? "punch" : this.dropActive ? "overdub" : this.recordMode;
    const auto = mode === "punch" && this.autodropEnabled && !this.dropActive;
    // The Drop key/pedal and subsequent notes can reach JS in the same
    // delayed batch. Start the gate on their shared MIDI clock. Manual
    // controls and Autodrop retain the transport's normal boundaries.
    const songStart = auto ? this.leftLocator : this.countIn?.first ??
      (timestampMs == null ? this.getSongTick() : this.inputSongTick(timestampMs));
    const entry = timestampMs != null && this.state === "playing" && this.isUsingArrangement()
      ? this.song?.arrangement[this.rowAt(songStart)] : undefined;
    const lead = entry?.chains?.find(c => c.pattern === entry.patternIndex);
    const offset = entry ? (lead?.offsetTicks ?? 0) - entry.tickPosition
      : this.currentLeadPatternOffset - this.currentEntryTickPosition;
    const take: ActiveTake = { pattern: entry?.patternIndex ?? this.currentPatternIndex, offset, songStart, mode, auto };
    this.take = take;
    if (!this.recordingBackend) return;
    const target = this.recordingBackend.start(mode, take.pattern, {
      cycle: this.cycleEnd !== null,
      left: this.leftLocator + offset,
      release: (this.cycleEnd ?? this.rightLocator) + offset,
      transpose: entry ? lead?.transpose ?? 0 : this.getArrangeTranspose(),
      replace: mode === "punch" ? this.punchCycleReplace : this.cycleReplace,
      onCycleCut: () => {
        if (this.take === take) this.cutRecordingPass();
      },
      audible: slot => this.isTrackAudible(slot),
    });
    if (target === false) {
      this.take = null;
      this.recordingNow = this.recordArmed = this.punchActive = this.dropActive = false;
      this.publishArms();
      return;
    }
    if (typeof target === "object") take.slot = target.slot;
    if (take.slot != null && (mode === "fresh" || mode === "punch")) {
      this.silenceMutedTracks(take.slot);
    }
    this.recordingBackend.punchIn(songStart + offset);
    this.backendSessionOpen = true;
    this.publishLayers();
  }

  private flushRecordedTake(endTick = this.takeTick()): void {
    const take = this.take;
    this.take = null;
    this.publishLayers();
    if (take?.auto) endTick = Math.min(endTick, this.rightLocator + take.offset);
    const pattern = take?.pattern ?? this.currentPatternIndex;
    if (this.recordingBackend && this.backendSessionOpen) {
      this.backendSessionOpen = false;
      this.recordingBackend.punchOut(endTick);
      this.recordingBackend.commit(pattern);
      return;
    }
    for (const [id, stack] of this.openRecordedNotes) {
      for (const open of stack) {
        this.recordedNotes.push({
          ...open, end: Math.max(open.start + 1, endTick),
          key: id & 127, channel: id >> 7, releaseVelocity: 0, viaNoteOn: true,
        });
      }
    }
    this.openRecordedNotes.clear();
    if (this.recordedNotes.length > 0) {
      const take = [...this.recordedNotes].sort((a, b) => a.start - b.start);
      this.recordedNotes = [];
      this.callbacks.onRecordedTake?.(take, pattern);
    }
  }

  private syncRecordingState(timestampMs?: number): void {
    const wasActive = this.recordingNow;
    const nowActive = this.isRecordingActive();
    // Committing a take can synchronously refresh the document and pump the
    // scheduler. Publish the transition before entering that callback.
    const changed = this.recordingNow !== nowActive;
    const gatedEnd = wasActive && !nowActive && timestampMs != null
      ? this.takeTick(timestampMs) : undefined;
    this.recordingNow = nowActive;
    if (!wasActive && nowActive) {
      this.beginRecordingSession(timestampMs);
    } else if (wasActive && !nowActive) {
      this.flushRecordedTake(gatedEnd);
    }
    if (changed) this.callbacks.onRecordingStateChange?.(this.recordingNow);
  }

  // ─── Seeking & Navigation ───────────────────────────────────────────

  /** Upper playback boundary, including the last open-ended chain. */
  eventDuration(row: number): number {
    return this.playUntil(row);
  }

  /** Start the song at an editor event. An unready AudioContext must not
   * restart a released cue. A late pointer-up must not stop a newer launch. */
  cueEvent(tick: number, held = false) {
    if (!this.song || !Number.isFinite(tick) || this.external || this.recordingNow ||
        this.getRecordArmed() || this.punchActive || this.editorLength !== null) return;
    if (this.state === "playing") this.pause();
    // play() chases exactly once, after audio is ready.
    this.seekSongTick(tick, false);
    const pending = this.play();
    const launch = this.launchId;
    const base = this.tempo;
    if (held) this.cueTempo = { launch, bpm: base };
    return {
      ready: pending.then(() => launch === this.launchId && this.state === "playing"),
      slide: (dy: number) => {
        if (held && launch === this.launchId && Number.isFinite(dy)) {
          this.cueTempo = { launch, bpm: Math.min(240, Math.max(30, base - Math.round(dy))) };
        }
        return this.getTempo();
      },
      release: () => {
        if (!held || launch !== this.launchId) return false;
        this.pause();
        return true;
      },
    };
  }

  /** Scrubbing previews a single attack locally, even if the main track
   * selection has changed. Its release cannot cut off a held keyboard note. */
  async previewEvent(slot: number, port: number, channel: number, note: number, velocity: number) {
    if (this.state === "playing" || !this.song) return;
    const id = ++this.scrubId, launch = this.launchId;
    if (!await this.initSynth() || id !== this.scrubId || launch !== this.launchId) return;
    const ctx = this.synth.getAudioContext();
    if (!ctx) return;
    const when = ctx.currentTime;
    const owner = -2 - slot;
    const lane = synthLane(channel, port);
    this.synth.noteOn(lane, note, velocity, when, owner);
    this.synth.noteOff(lane, note, when + 0.11, owner);
  }

  /** Seek to a pattern-relative tick inside the currently active pattern (accounts for Arrange continuation offset) */
  seekPatternTick(patternTick: number): void {
    const target = this.isUsingArrangement()
      ? Math.max(0, this.quantizeTick(patternTick) - this.currentLeadPatternOffset)
      : Math.max(0, this.quantizeTick(patternTick));
    this.seekTo(target);
  }

  /** Seek to an entry-relative tick inside the current arrangement row or pattern */
  seekTo(tick: number, chase = true): void {
    if (!this.song) return;
    this.callbacks.onBufferReset?.();
    this.externalResume = false;
    const maxTick = this.editorLength ?? this.playUntil(this.currentArrangementIndex);
    const clampedTick = Math.max(0, Math.min(tick, maxTick));

    if (this.state === "playing") {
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
        this.sendPosition(absTick);
      }
      this.emitPosition(clampedTick);
      this.beginScheduling(clampedTick);
    } else {
      this.pausePosition = clampedTick;
      this.resetTrackStateFromTick(clampedTick);
      if (chase) this.applyLocateChase(
        this.isUsingArrangement()
          ? this.currentEntryTickPosition + clampedTick
          : clampedTick,
      );
      this.emitPosition(clampedTick);
    }
  }

  /** Seek to a song-absolute tick (switches Arrange row automatically when in Arrange mode) */
  seekSongTick(songTick: number, chase = true): void {
    if (!this.song) return;
    this.externalResume = false;
    const first = this.isUsingArrangement() ? Math.min(0, this.song.startTick ?? 0) : 0;
    const clamped = Math.min(this.timerLimit(), Math.max(first, this.quantizeTick(songTick)));

    if (!this.isUsingArrangement()) {
      this.seekTo(clamped, chase);
      return;
    }

    const targetIdx = this.rowAt(clamped);
    this.callbacks.onBufferReset?.();
    const row = this.song.arrangement[targetIdx];
    // The first row can start part way into a bar. Keep its clock lead-in
    // even when the first launch falls inside a pickup before bar 1.
    const rel = Math.max(this.rowStart(targetIdx), clamped - row.tickPosition);
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    if (wasPlaying) this.silenceAll();

    this.loadArrangementEntry(targetIdx);
    const relClamped = Math.min(rel, this.editorLength ?? this.playUntil(targetIdx));
    this.resetTrackStateFromTick(relClamped);
    // A stopped ruler audition is local. Starting or continuing later
    // performs the normal chase for the final target.
    if (chase || wasPlaying)
      this.applyLocateChase(this.currentEntryTickPosition + relClamped);

    if (wasPlaying) {
      this.state = "playing";
      if (this.midiClockEnabled && this.midiClockTransport) {
        this.sendPosition(this.currentEntryTickPosition + relClamped);
      }
      this.emitPosition(relClamped);
      this.beginScheduling(relClamped);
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
    const target = Math.max(0, this.quantizeTick(cur + deltaBeats * beatTicks));
    this.seekSongTick(target);
  }

  /** Record group changes at the live take's cursor. Preserve the
   * selected track, existing solo/mute overrides and the punch gate. */
  recordGroupRecall(key: number, index: number, revision: string): number {
    const tick = this.takeTick();
    const take = this.take;
    if (!take || take.mode === "tempo" || !this.backendSessionOpen ||
        !this.recordingBackend?.recallGroup || (take.auto && tick - take.offset >= this.rightLocator))
      throw Error("Recall a mute group during a MIDI take or after recording.");
    const changed = this.recordingBackend.recallGroup(tick, key, index, revision);
    if (changed) take.changed = true;
    return changed;
  }

  /** Toggle mute for the track in file slot `slot` */
  toggleMute(slot: number): void {
    this.clearDinCounter();
    if (this.mutedTracks.has(slot)) {
      this.mutedTracks.delete(slot);
      this.restoreUpcoming(new Set([slot]));
    } else {
      this.mutedTracks.add(slot);
      // Immediately silence any sounding notes on the newly muted track
      this.silenceMutedTracks();
    }
    if (this.take && this.take.mode !== "tempo" && this.backendSessionOpen) {
      const tick = this.takeTick();
      if (!this.take.auto || tick - this.take.offset < this.rightLocator)
        this.recordingBackend?.mute?.(tick, slot, this.mutedTracks.has(slot));
    }
  }

  /** Toggle solo for the track in file slot `slot` */
  toggleSolo(slot: number): void {
    this.clearDinCounter();
    const silent = new Set<number>();
    for (const p of this.localNotes) {
      if (!this.isTrackAudible(p.track.slot)) silent.add(p.track.slot);
    }
    if (this.soloedTracks.has(slot)) {
      this.soloedTracks.delete(slot);
    } else {
      this.soloedTracks.add(slot);
    }
    this.silenceMutedTracks();
    this.restoreUpcoming(silent);
  }

  private restoreUpcoming(slots: Set<number>): void {
    if (!slots.size || this.state !== "playing" || this.recordingNow) return;
    const now = this.now();
    for (const p of this.localNotes) {
      const { track, when } = p;
      if (when <= now || !slots.has(track.slot) || !this.isTrackAudible(track.slot) ||
          this.resolveOutput(track.port)) continue;
      if (p.kind === "end") this.releaseTrack(track, when, p.cycle);
      else if (p.kind === "retain") this.retainKeys(track, p.keys, when, now);
      else this.emitScheduled(track, p.event, p.channel, p.row, when, now);
    }
    // The other slots are already in the activity queue at their true times.
    this.activity.sort((a,b) => a.time - b.time);
  }

  private silenceMutedTracks(replacing?: number): void {
    const audible = (slot: number) => slot !== replacing && this.isTrackAudible(slot);
    const slots = new Set<number>();
    for (const span of this.spans) {
      for (const track of span.jumpTracks ? span.tracks.concat(span.jumpTracks) : span.tracks) {
        if (audible(track.slot)) continue;
        slots.add(track.slot);
        this.releaseTrack(track);
      }
    }
    this.devices.cancelMuted(slot => audible(slot));
    this.wire?.mute(audible);
    for (const slot of slots) this.synth.silenceTrack(slot);
    // Send in insertion order at the exact attack time. Clearing the whole
    // port here would drop notes and clock pulses from other tracks.
    this.pendingAttacks = this.pendingAttacks.filter((p) => {
      if (audible(p.slot)) return true;
      midiNoteOff(p.out, p.channel, p.note, p.timestamp);
      return false;
    });
    this.activity = this.activity.filter((p) => !slots.has(p.slot));
  }

  private isTrackAudible(slot: number): boolean {
    if (this.mutedTracks.has(slot)) return false;
    if (this.soloedTracks.size > 0 && !this.soloedTracks.has(slot))
      return false;
    return true;
  }

  /** Short local previews for the Graphic Arrange ruler. Scrubbing must
   * neither change the active MIDI routes nor leave the transport running. */
  async scrubArrangement(from: number, to: number): Promise<void> {
    const song = this.song, source = this.source;
    const id = ++this.scrubId, launch = this.launchId;
    if (!song || !source || this.state === "playing" || this.recordArmed || this.external) return;
    if (!await this.initSynth() || id !== this.scrubId || song !== this.song ||
        launch !== this.launchId || this.getState() === "playing") return;
    const ctx = this.synth.getAudioContext();
    if (!ctx) return;
    const notes = scrubNotes(song.arrangement, row => {
      const entry = song.arrangement[row];
      if (this.scrubRow?.entry !== entry)
        this.scrubRow = { entry, tracks: source.rowTracks(row) };
      return this.scrubRow.tracks;
    }, from, to, slot => this.isTrackAudible(slot));
    const time = ctx.currentTime;
    for (const hit of notes) {
      const ch = synthLane(hit.channel, hit.port);
      const when = time + Math.abs(hit.tick - notes[0].tick) / 1200;
      // A separate owner keeps a preview release off the live keyboard.
      const owner = -2 - hit.slot;
      this.synth.noteOn(ch, hit.note, hit.velocity, when, owner);
      this.synth.noteOff(ch, hit.note, when + 0.11, owner);
    }
  }

  // ─── Authentic Notator Transport: START / CONT / STOP ───────────────

  /**
   * Notator `START` (Numpad `0`):
   * Always starts playback from Left Locator (when Cycle is ON) or Bar 1 / tick 0.
   */
  async start(fromTap = false, replay?: SetupJump, signal?: AbortSignal): Promise<void> {
    if (!this.song) return;
    if (replay && (fromTap || this.state === "playing" || this.external))
      throw new Error("Stop playback and use the internal Atari clock for this comparison.");
    if (this.external || this.state === "playing") this.pause();
    this.externalResume = false;
    const id = ++this.launchId;
    this.cancelCountIn();
    if (!(await this.initSynth()) || id !== this.launchId || signal?.aborted) return;
    if (replay) {
      const fresh = this.inspectSetupJump(replay.pattern, replay.track);
      if ("reason" in fresh) throw new Error(fresh.reason);
      const current = applyLandings(fresh, replay);
      if (!sameOpening(replay, current))
        throw new Error("The setup, song or MIDI output changed. Check the jump again.");
      replay = current;
    }
    this.stopScheduler();
    if (this.state === "playing") this.silenceAll();

    this.state = "stopped";
    this.clockSwitches = [];
    this.touchEnabled=undefined;
    const startTarget =
      this.cycleEnabled && this.rightLocator > this.leftLocator
        ? this.classicTiming?.start ?? this.leftLocator
        : this.isUsingArrangement() ? Math.min(0, this.song.startTick ?? 0) : 0;

    if (this.isUsingArrangement()) {
      this.state = "stopped";
      this.seekSongTick(startTarget, false);
    } else {
      const clamped = Math.min(this.timerLimit(), Math.max(0, startTarget));
      this.pausePosition = clamped;
      this.resetTrackState();
      if (clamped > 0) this.resetTrackStateFromTick(clamped);
    }

    this.tapRunning = fromTap;
    const start = this.getSongTick();
    if (start <= 0) this.applyLocateChase(start);
    this.state = "playing";
    if (start <= 0 && this.midiClockEnabled && this.midiClockTransport) {
      // N:174d4 masks bit zero. Two single-step timer advances can
      // take the same preamble path as one double step at bar one.
      const captured = this.atariTiming && this.canPaceOutput() && !replay
        ? this.dinCounter?.launchTick : undefined;
      const position = start === 0 && !fromTap && !this.recordArmed &&
        (captured === undefined ? stDoubleStep(this.getTempo(), this.song.fileTickScale) : captured >= 2);
      if ((position || (this.classicTiming && this.leftLocator > 0)) && this.sppTx)
        this.midiClockTransport.sendSpp(0);
      const paced = position && this.atariTiming && this.canPaceOutput() &&
        this.resolveOutput(this.song.transport?.midiTiming?.clockPort ?? 0);
      const at = paced ? performance.now() + this.launchTiming(replay ? undefined : this.dinCounter).hold - MIDI_BYTE_MS : undefined;
      this.midiClockTransport.sendRealtime(0xfa, at); // MIDI Start
    }
    this.callbacks.onStateChange?.("playing");
    this.beginScheduling(this.pausePosition, !fromTap && this.recordArmed && this.countInTicks > 0,
      startTarget === 0 && !fromTap, start, replay);
  }

  /** Read the same Rust tracks as Start, without chasing or sending data. */
  inspectSetupJump(pattern: number, track: number): JumpCheck {
    const song = this.song;
    const lane = song?.patterns.find(p => p.index === pattern)?.tracks.find(t => t.trackIndex === track);
    if (!song || !lane || !this.source || !this.allowSongSysEx)
      return { reason: "Open a local song and select its setup track." };
    if (this.state === "playing" || this.editorLength !== null || this.getRecordArmed() ||
        this.punchActive || this.recordingNow || this.external || this.touch || this.syncMode !== "internal")
      return { reason: "Stop the player, turn off external sync and leave recording disarmed." };
    if (!this.atariTiming || this.cycleEnabled || this.clickEnabled ||
        this.getTempo() !== song.tempo || (song.transport.midiTiming?.clockPort && this.midiClockEnabled))
      return { reason: "Choose Atari ST timing and the saved tempo. Turn off Cycle and Click and use port A for MIDI Clock." };
    const out = this.resolveOutput(0);
    if (out && (!this.dinEnabled || out.sysexEnabled === false))
      return { reason: "For a MIDI device, choose DIN cable timing and allow SysEx. You can also use the built-in synth." };
    const row = this.isUsingArrangement() ? 0 : -1;
    const first = song.arrangement[0];
    if (row === 0 && (first.tickPosition !== 0 || song.startTick !== 0))
      return { reason: "The comparison needs an arrangement that starts at bar one without a pickup." };
    const selectedRow = row === 0 ? song.arrangement.findIndex(entry =>
      entry.patternIndex === pattern || entry.chains?.some(c => c.pattern === pattern)) : -1;
    if (row === 0 && selectedRow === -1)
      return { reason: "Choose a setup track in a pattern that plays in Arrange." };
    const source = song.patterns.find(p => p.index === this.currentPatternIndex);
    if (row === -1 && !source) return { reason: "Select the opening pattern." };
    const audible: ScheduledTrack[] = [];
    const extra: TrackEvent[][] = [];
    // Muted lanes still take time to scan on the Atari. The Rust play
    // view already excludes saved mutes. Count their source events too,
    // without redispatching them or including their packets in the queue.
    const collect = (entry?: ArrangementEntry, from = 0) => {
      const parts = entry
        ? this.entryTracks(entry, undefined, from)
        : this.patternTracks(source!, undefined, from, true);
      const playing = entry
        ? (entry.chains?.length ? entry.chains.map(c => c.pattern) : [entry.patternIndex])
        : [source!.index];
      const base = entry?.tickPosition ?? 0;
      const absolute = (events: TrackEvent[]) =>
        base ? events.map(e => ({ ...e, tick: base + e.tick })) : events;
      // A saved, fully muted lane supplies its entire unexpanded scan
      // list once. Later windows contain only new scheduled events.
      for (const index of from === 0 ? playing : []) {
        for (const t of song.patterns.find(p => p.index === index)?.tracks ?? []) {
          if (!parts.some(p => p.slot === t.slot)) extra.push(absolute(t.events));
        }
      }
      for (const part of parts) {
        if (this.isTrackAudible(part.slot)) audible.push({ ...part, events: absolute(part.events) });
        else extra.push(absolute(part.events));
      }
    };
    const rowEnd = (r: number, from = 0) => (song.arrangement[r]?.tickPosition ?? 0) +
      Math.min(this.playUntil(r), this.windowed(r) ? from + WINDOW_TICKS : Infinity);
    const timing = this.source.setupTiming?.(pattern, track);
    const estimate = this.source.openingTiming;
    const inspect = (end: number, probeEnd = false) => checkOpening(timing, lane.slot, audible, end, pattern, track,
      estimate, extra, this.midiClockEnabled, this.channelConfig?.channels, probeEnd);
    // Include the intro when checking a later pattern. An earlier
    // transfer can itself jump over the selected track.
    let end = 0;
    let nextRow = row;
    const appendRow = () => {
      const entry = song.arrangement[nextRow];
      if (!entry || entry.tickPosition !== end || (!entry.patternIndex && !entry.chains?.length))
        return false;
      collect(entry);
      end = rowEnd(nextRow++);
      return true;
    };
    if (row < 0) {
      collect();
      end = rowEnd(-1);
    } else {
      while (nextRow <= selectedRow) {
        if (!appendRow()) return { reason: "This setup follows a stop or a gap in Arrange." };
      }
    }
    // A window edge is not a musical boundary. Read the same disjoint
    // slices as playback, including repeated lanes in an open last row.
    const extend = (target: number) => {
      while (end <= target) {
        const current = row < 0 ? -1 : nextRow - 1;
        if (!this.windowed(current)) {
          if (current < 0 || !appendRow()) break;
          continue;
        }
        const entry = song.arrangement[current];
        const from = end - (entry?.tickPosition ?? 0);
        if (from >= this.playUntil(current)) break;
        collect(entry, from);
        end = rowEnd(current, from);
      }
    };
    if (this.windowed(selectedRow)) {
      const entry = song.arrangement[selectedRow];
      const base = entry?.chains?.find(c => c.pattern === pattern)?.startTick ?? entry?.tickPosition ?? 0;
      const first = lane.events.find(e => e.type === "sysex");
      // Read through the end of the possible 96-tick transfer group.
      // The Atari cannot locate beyond the MIDI position field.
      if (first && first.tick + base < 0x4000 * 48) extend(first.tick + base + 96);
    }
    let check = inspect(end, true);
    if ("reason" in check && check.needed !== undefined) {
      // Expand only as far as the proposed landing. Scan again with
      // all intervening events, including packets a jump could omit.
      const target = check.needed;
      extend(target);
      check = inspect(Math.min(end, target + 1 / (song.fileTickScale || 1)));
    }
    if ("reason" in check) return check;
    if (out && check.skipped)
      return { reason: `The Atari could skip ${check.skipped} of ${check.packets.length} setup packets. Choose the built-in synth to compare without sending an incomplete setup.` };
    const map = row === 0 ? song.tempoMap : this.source.patternTempoMap(this.currentPatternIndex);
    const changed = map.find(p => p.bpm !== check.bpm)?.tick ?? Infinity;
    for (const step of jumpSteps(check)) {
      if (check.bpm !== song.tempo || changed < step.resume)
        return { reason: "The tempo changes before this jump." };
      if (step.alternate && changed < step.alternate.resume) step.alternate = undefined;
      // N:175ce calls the ordinary locate reader, after releasing held
      // keys. Check both possible targets before offering either choice.
      for (const landing of [step, step.alternate]) {
        if (!landing) continue;
        const dest = row === 0 ? this.rowAt(landing.resume) : 0;
        if (dest) landing.destination = { row: dest + 1, pattern: song.arrangement[dest].patternIndex };
        if (!song.trueProgram && !song.trueVolume) continue;
        const chase = this.locateChaseProvider?.(landing.resume, row === 0, this.currentPatternIndex);
        if (!chase || chase.stoppedByPat0)
          return { reason: "The saved program and volume at the restart could not be checked." };
        for (const { bytes, port } of chase.messages) {
          const status = bytes[0] & 0xf0;
          const pc = song.trueProgram && status === 0xc0 && bytes.length === 2;
          const vol = song.trueVolume && status === 0xb0 && bytes.length === 3 && bytes[1] === 7;
          if (port !== 0 || !(pc || vol) ||
              bytes.some((v, i) => !Number.isInteger(v) || v < 0 || v > (i ? 127 : 255)))
            return { reason: "This restart needs other MIDI ports or a device-specific locate message." };
          if (pc && this.programOverrides.has(this.midiSource(bytes[0] & 15, 0))) continue;
          landing.chase.push(Array.from(bytes));
        }
      }
    }
    if (out) check.output = { id: out.id, name: out.name || "MIDI port A" };
    return check;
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
    if (!this.song || this.state === "playing") return;
    this.external = null;
    this.externalResume = false;
    const id = ++this.launchId;
    this.cancelCountIn();
    if (!(await this.initSynth()) || id !== this.launchId) return;
    // Panic cancelled every queued voice, including events ahead of pause.
    this.resetTrackStateFromTick(this.pausePosition);

    const chaseTick = this.isUsingArrangement()
      ? this.currentEntryTickPosition + this.pausePosition
      : this.pausePosition;
    if (chaseTick <= 0) this.applyLocateChase(chaseTick);

    this.state = "playing";
    if (chaseTick <= 0 && this.midiClockEnabled && this.midiClockTransport)
      this.midiClockTransport.sendRealtime(0xfa);
    this.callbacks.onStateChange?.("playing");
    this.beginScheduling(this.pausePosition, false, false, chaseTick);
  }

  /** Send position, then remembered device settings, then Continue.
   * A full 64-fader restore can occupy a single DIN link for over 120 ms.
   * Enqueue it on the same link as the first notes and F8. */
  private continueFrom(tick: number) {
    const clock = this.midiClockEnabled ? this.midiClockTransport : null;
    const port = this.song?.transport?.midiTiming?.clockPort ?? 0;
    const out = this.wire && this.resolveOutput(port);
    const when = this.now();
    this.performanceOffsetMs = performance.now() - when * 1000;
    const at = this.midiTime(when);
    const position = Math.floor(tick / 48);
    if (clock) {
      if (this.wire && out) this.scheduleClock(at, position);
      else this.sendPosition(tick);
    }
    this.applyLocateChase(tick, this.wire ? when : undefined);
    if (clock) {
      if (this.wire && out)
        this.wire.transport(out.id, at, 1, time => clock.sendRealtime(0xfb, time));
      else clock.sendRealtime(0xfb);
    }
  }

  /** Pause playback in place */
  pause(): void {
    this.callbacks.onBufferReset?.();
    const endTake = this.recordingNow ? this.takeTick() : undefined;
    this.launchId++;
    this.cancelCountIn();
    const external = this.external;
    this.external = null;
    if (this.state !== "playing") {
      this.reportClock();
      return;
    }
    this.externalResume = !!external;
    const wasRecording = this.recordingNow;
    this.pausePosition = this.getCurrentTick();
    this.state = "paused";
    this.reportClock();
    this.stopScheduler();
    this.silenceAll();
    if (this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    if (wasRecording) {
      this.dropActive = false;
      this.publishArms();
      this.recordingNow = false;
      this.flushRecordedTake(endTake);
      this.callbacks.onRecordingStateChange?.(false);
    }
    this.emitPosition(this.pausePosition);
    this.callbacks.onStateChange?.("paused");
  }

  /**
   * Notator `STOP` (Enter):
   * - If `forceRewind === false` and currently playing: stops and holds position
   *   (pressing Stop a second time rewinds to Left Locator / Bar 1!).
   * - If `forceRewind === true` or already stopped/paused: rewinds to Left Locator
   *   (if Cycle is active) or tick 0.
   */
  stop(forceRewind: boolean = false, reason?: "natural"): void {
    this.callbacks.onBufferReset?.();
    const endTake = this.recordingNow ? this.takeTick() : undefined;
    this.launchId++;
    this.ignoredTimecode = this.external?.timecode;
    this.external = null;
    this.externalResume = false;
    this.tapRunning = false;
    const wasPlaying = this.state === "playing";
    const wasRecording = this.recordingNow;
    const heldTick = wasPlaying ? this.getCurrentTick() : this.pausePosition;
    this.pausePosition = heldTick;
    this.state = "stopped";
    this.reportClock();

    this.cancelCountIn();
    this.stopScheduler();
    // On an automatic Stop the PSG can still sound on the terminal
    // beat. Manual Stop and Panic always cancel the entire queue.
    this.silenceAll(reason === "natural" && this.atariClick);
    if (wasPlaying && this.midiClockEnabled && this.midiClockTransport) {
      this.midiClockTransport.sendRealtime(0xfc); // MIDI Stop
    }
    this.punchActive = false;
    this.dropActive = false;
    this.recordArmed = false;
    this.publishArms();

    if (wasRecording) {
      this.recordingNow = false;
      this.flushRecordedTake(endTake);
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
    } else if (this.isUsingArrangement()) {
      this.pausePosition = 0;
      if (this.song && this.song.arrangement.length > 0) {
        this.loadArrangementEntry(0);
        this.pausePosition = this.rowStart(0);
      } else {
        this.resetTrackState();
      }
      this.emitPosition(this.pausePosition);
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
    if (this.song.arrangement[arrangementIndex].tickPosition > this.timerLimit()) {
      this.seekSongTick(this.timerLimit());
      return;
    }

    this.callbacks.onBufferReset?.();
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

    this.loadArrangementEntry(arrangementIndex);
    this.applyLocateChase(this.currentEntryTickPosition);
    this.pausePosition = 0;

    if (wasPlaying) {
      this.state = "playing";
      this.beginScheduling();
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
    if (this.arrangeMode || this.currentPatternIndex !== patternIndex)
      this.clearRecordedTiming();

    this.callbacks.onBufferReset?.();
    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

    if (this.arrangeMode) {
      this.arrangeMode = false;
      this.callbacks.onArrangeModeChange?.(false);
    }
    this.currentArrangementIndex = -1;
    this.currentPatternIndex = patternIndex;
    this.currentEntryTickPosition = 0;
    this.currentLeadPatternOffset = 0;
    this.currentEntryTotalTicks = this.resolvePatternLength(pattern);
    this.scheduledTracks = this.patternTracks(pattern);

    this.pausePosition = 0;
    this.callbacks.onPatternChange?.(patternIndex);
    this.emitPosition(0);

    if (wasPlaying) {
      this.state = "playing";
      this.beginScheduling();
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
    if (this.drainEnd !== undefined) return this.drainEnd;
    const live = this.spans[0];
    return live ? this.tickAt(live, this.now()) : this.pausePosition;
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

  // ─── Audio-clock scheduler ─────────────────────────────────────────

  private now(): number {
    if (this.hardwareOffsetMs !== undefined)
      return (performance.now() - this.hardwareOffsetMs) / 1000;
    return (
      this.synth.getAudioContext()?.currentTime ?? performance.now() / 1000
    );
  }

  private getTempoScale(): number {
    const tempo = this.getTempo();
    return this.baseSongTempo > 0 && this.baseSongTempo !== tempo
      ? this.clock.rate(tempo) / this.clock.rate(this.baseSongTempo)
      : 1;
  }

  /** Only mixed or audio playback needs a fresh audio clock pair per pump. */
  private midiTime(when: number): number {
    return (this.hardwareOffsetMs ?? this.performanceOffsetMs) + when * 1000;
  }

  private timeAt(span: Span, tick: number): number {
    if (span.pulse) return span.time + (tick - span.pulse.from) * span.pulse.secondsPerTick;
    const time = span.origin + (span.priorClock ?? this.clock).seconds(span.base + tick) / span.scale;
    if (span.glide && time < span.glide.until) {
      const { target, until } = span.glide;
      return span.time + (time - target) * (until - span.time) / (until - target);
    }
    return span.transition === "cycle" ? Math.max(span.time, time) : time;
  }

  private cycleGap(timing: CycleTiming): number {
    const { rewind, lead } = timing;
    return lead >= 0
      ? this.clock.seconds(rewind + lead) - this.clock.seconds(rewind)
      : this.clock.seconds(rewind) - this.clock.seconds(rewind - lead);
  }

  private tickAt(span: Span, time: number): number {
    const scale = this.song?.fileTickScale || 1;
    if (span.pulse) {
      const { from, through, secondsPerTick } = span.pulse;
      const position = from + Math.max(0, time - span.time) / secondsPerTick;
      return Math.min(through, Math.floor(position * scale + 1e-7) / scale);
    }
    if (this.countIn && span === this.spans[0] && time < span.time) return this.countIn.start - span.base;
    if (span.glide && time < span.glide.until) {
      const { target, until } = span.glide;
      time = target + (time - span.time) * (until - target) / (until - span.time);
    }
    const ticks = (span.priorClock ?? this.clock).tick((time - span.origin) * span.scale);
    return Math.max(this.rowStart(span.row), Math.floor((ticks - span.base) * scale + 1e-7) / scale);
  }

  private makeSpan(
    row: number,
    from: number,
    time: number,
    tracks: ScheduledTrack[],
    transition: Span["transition"],
  ): Span {
    const entry = this.song?.arrangement[row];
    const base = entry?.tickPosition ?? 0;
    const scale = this.getTempoScale();
    return {
      row,
      base,
      tracks,
      transition,
      time,
      scale,
      nextTick: from,
      windowEnd: this.windowed(row) ? windowStart(from) + WINDOW_TICKS : undefined,
      origin: time - this.clock.seconds(base + from) / scale,
    };
  }

  private beginScheduling(from = 0, withCountIn = false, start = false, continueAt = 0, replay?: SetupJump): void {
    this.devices.cancelTransfers();
    this.stopScheduler();
    this.prepareHardware();
    // A newly resumed AudioContext can stay at zero for several pumps
    // and advance in render blocks thereafter. Neither belongs in the
    // note or F8 timestamps if all six routes go to Web MIDI.
    if (!this.external && this.syncMode === "internal" && !withCountIn &&
        !this.getRecordArmed() && !this.punchActive && !this.recordingNow &&
        !this.tapRunning && !this.touch &&
        [0, 1, 2, 3, 4, 5].every(port => this.resolveOutput(port))) {
      this.hardwareOffsetMs = performance.now() - this.now() * 1000;
    }
    // The first packet and the wire have one origin. Even 0.1 ms of
    // JavaScript work between reads could otherwise put a tick-zero
    // event on the far side of a nested Atari scan at that same tick.
    const starting = start && !withCountIn;
    const firstMs = starting && this.canPaceOutput() ? performance.now() : undefined;
    this.openWire(starting, !!replay, firstMs);
    if (continueAt > 0) this.continueFrom(continueAt);
    this.reportClock();
    if (this.editorLength===null)
      this.touch?.start(this.touchEnabled ?? !!this.song?.humanTouchSync, performance.now());
    const span = this.makeSpan(
      this.isUsingArrangement() ? this.currentArrangementIndex : -1,
      from, firstMs !== undefined && this.hardwareOffsetMs !== undefined
        ? (firstMs - this.hardwareOffsetMs) / 1000
        : this.now(), this.scheduledTracks, "start",
    );
    if (replay) span.jumps = jumpSteps(replay).map(({ position, resume, through, chase }) =>
      ({ position, resume, through, chase }));
    if (withCountIn && !this.external) this.prepareCountIn(span, from);
    if (this.external?.ready) {
      const tape = this.external.timecode;
      if (tape && tape.window.delay>0)
        span.time = Math.max(span.time, this.inputTime(tape.timestamp) + tape.window.delay);
      span.pulse = {
        from,
        through: from,
        secondsPerTick: this.midiPulses.periodMs(this.tempo) / (1000 * PULSE_TICKS),
      };
      if (this.external.resumeAfterTick) {
        span.nextTick += 1 / (this.song?.fileTickScale || 1);
        // Skip every event already heard, including a whole chord. Stay
        // inside this window until nextSpan can switch at the boundary.
        for (const track of span.tracks) {
          while (track.events[track.nextEventIndex]?.tick === from) track.nextEventIndex++;
        }
        this.external.resumeAfterTick = false;
      }
    }
    this.spans.push(span);
    // Open the target before queuing even the first lookahead window.
    if (this.recordArmed && !this.recordingNow) {
      this.syncRecordingState();
      if (withCountIn && !this.recordingNow) { this.stop(true); return; }
    }
    this.scheduleLoop(firstMs === undefined || !this.wire
      ? undefined : { now: span.time, nowMs: firstMs });
  }

  private rowStart(row: number): number {
    if (row !== 0 || this.editorLength !== null || this.song?.startTick == null) return 0;
    // A saved lead-in can precede the first Arrange bar. Keep that
    // silence so a rewind before the first row makes forward progress.
    const first = this.cycleEnabled
      ? Math.min(this.song.startTick, this.classicTiming?.rewind ?? this.leftLocator)
      : this.song.startTick;
    return first - (this.song.arrangement[0]?.tickPosition ?? 0);
  }

  private rowLength(row: number): number {
    const entry = this.song?.arrangement[row];
    return entry
      ? entry.lengthTicks || entry.length * (this.song?.ticksPerMeasure || 768)
      : this.currentEntryTotalTicks;
  }

  /** Whole-song repeat, editor preview and explicit stops always win.
   * The legacy UI's calculated length is a useful estimate, not a P_PATT 0. */
  private openEnd(row: number): boolean {
    const song = this.song;
    if (!song || this.editorLength !== null) return false;
    if (row < 0) {
      if (!this.source?.openPatternTracks || !this.currentPatternIndex) return false;
      if (this.patternLengthOverride !== null) return this.patternLengthOverride === 0;
    } else if (!this.source?.openRowTracks || row !== song.arrangement.length - 1 || song.stopTick != null) {
      return false;
    }
    if (this.external?.timecode) return true;
    if (this.loopEnabled || this.endingMode === "finite") return false;
    if (this.endingMode === "untilStop" || this.endingMode === "atari" ||
        this.recordArmed || this.recordingNow) return true;
    // A cycle can intentionally contain silence past the last note.
    const base = song.arrangement[row]?.tickPosition ?? 0;
    if (this.cycleEnd !== null && this.cycleEnd > base + this.rowLength(row)) return true;
    const loops = (index: number, mask = 0) =>
      (song.patterns[index]?.index === index ? song.patterns[index] : song.patterns.find(p => p.index === index))
        ?.tracks.some(t => t.loopTicks > 0 && !t.params?.muted &&
        (mask & (1 << t.trackIndex)) === 0);
    if (row < 0) return !!(loops(this.currentPatternIndex) ||
      (song.tracks32Mode && loops(this.currentPatternIndex + 1)));
    return !!song.arrangement[row]?.chains?.some(c =>
      loops(c.pattern, c.muteMask) ||
      (song.tracks32Mode && c.upperActive && loops(c.pattern + 1, c.muteMaskHi)));
  }

  /** N:16410 tests the global position even before the last row or
   * a later Stop marker. A shorter arrangement still ends normally. */
  private timerLimit(): number {
    if (this.endingMode !== "atari" || this.external?.timecode ||
        this.loopEnabled || this.editorLength !== null) return Infinity;
    return this.recordedLimit ?? this.song?.atariStop?.lastTick ?? Infinity;
  }

  private playUntil(row: number): number {
    const length = this.openEnd(row) ? Infinity : this.rowLength(row) || Infinity;
    const base = this.song?.arrangement[row]?.tickPosition ?? 0;
    return Math.min(length, Math.max(0, this.timerLimit() - base));
  }

  private windowed(row: number): boolean {
    // A user-defined pattern can be longer than the last stored note.
    return this.openEnd(row) ||
      (row < 0 && this.editorLength === null && !!this.currentPatternIndex &&
        !!this.source?.openPatternTracks && !!this.patternLengthOverride);
  }

  private window(row: number, tick: number): PlayTrack[] {
    const first = windowStart(tick);
    const scale = this.song?.fileTickScale || 1;
    const start = first * scale;
    if (start < 0 || start > 0x7fdfffff || !Number.isFinite(start)) return [];
    const length = WINDOW_TICKS * scale;
    const tracks = row < 0
      ? this.source?.openPatternTracks?.(this.currentPatternIndex, start, length)
      : this.source?.openRowTracks?.(start, length);
    if (!first) return tracks ?? [];
    // The scheduler and visible playhead stay relative to the entire entry.
    return (tracks ?? []).map(track => ({
      ...track,
      offsetTicks: track.offsetTicks - first,
      events: track.events.map(event => ({ ...event, tick: event.tick + first })),
    }));
  }

  private rowAt(tick: number): number {
    const rows = this.song?.arrangement ?? [];
    let index = 0;
    while (index + 1 < rows.length && rows[index + 1].tickPosition <= tick)
      index++;
    return index;
  }

  /** End is exclusive except for releases. Determine the next musical position
   * without changing what the user sees or where incoming notes are recorded. */
  private boundary(span: Span) {
    const length = Math.min(this.playUntil(span.row), span.windowEnd ?? Infinity);
    if (this.editorLength !== null) {
      const start = this.editorLoopStart;
      const end = Math.min(this.editorLoopEnd, this.editorLength);
      return start >= 0 && start < end
        ? { end, loopTo: start, cycle: false }
        : { end: this.editorLength, loopTo: null, cycle: false };
    }
    const editorLoop =
      !this.external?.timecode && this.loopEnabled &&
      this.editorLoopStart >= 0 &&
      this.editorLoopEnd > this.editorLoopStart;
    if (editorLoop && this.editorLoopEnd <= length) {
      return {
        end: this.editorLoopEnd,
        loopTo: this.editorLoopStart,
        cycle: false,
      };
    }
    const cycleEnd = this.cycleEnd;
    if (!editorLoop && cycleEnd !== null && cycleEnd - span.base <= length) {
      return {
        end: cycleEnd - span.base,
        loopTo: this.classicTiming?.rewind ?? this.leftLocator,
        cycle: true,
      };
    }
    return { end: length, loopTo: null, cycle: false };
  }

  /** Borrow an immutable projection during lookahead. The actual pass and
   * held-key state advance only when the boundary reaches the audio clock. */
  private takeLayer(row: number, from: number): ScheduledTrack | null {
    const take = this.take;
    const end = this.cycleEnd;
    if (!take || end == null || take.mode === "tempo" || !this.recordingBackend?.preview)
      return null;
    const base = this.song?.arrangement[row]?.tickPosition ?? 0;
    const track = this.recordingBackend.preview(base + from + take.offset, end + take.offset);
    take.changed = false;
    if (!track || !track.events.length) return null;
    return {
      layer: true, chain: -1, slot: track.slot, key: "take:" + track.slot,
      channel: track.channel, port: track.port ?? 0, active: new Map(),
      nextEventIndex: 0, uiIndex: this.scheduledTracks.find(t => t.slot === track.slot)?.uiIndex ?? -1,
      offset: base + take.offset, eventChannels: track.eventChannels,
      events: track.events.map(e => ({...e, tick:e.tick + from})),
    };
  }

  private advanceRecording(span: Span) {
    if (!span.bufferReset && (span.transition === "cycle" || span.transition === "loop")) {
      span.bufferReset = true;
      this.callbacks.onBufferReset?.();
    }
    if (span.transition !== "cycle" || span.recordedWrap || !this.recordingNow ||
        !this.backendSessionOpen || !this.take) return;
    span.recordedWrap = true;
    this.recordingBackend?.cycleWrap();
    this.publishLayers();
    this.take.songStart = this.classicTiming?.rewind ?? this.leftLocator;
    // An input near the right edge can arrive after queuing the next
    // downbeat. Only replace events still ahead of the queue.
    if (this.take.changed && this.spans.at(-1) === span) this.refreshLayer(span);
  }

  /** N:18330 rewinds the take's playback pointer as soon as the first
   * replacement input arrives. Silence only the prior take, never the
   * destination track or the new live input. */
  private cutRecordingPass() {
    // A timestamped input can advance a wrap before the scheduler shifts
    // the span. Leave any already finished lap alone.
    let first = 0;
    for (let i = 1; i < this.spans.length; i++) {
      if (this.spans[i].recordedWrap) first = i;
    }
    let future = false;
    for (const span of this.spans.slice(first)) {
      if (span.transition === "cycle" && !span.recordedWrap) future = true;
      if (future) {
        if (span.transition === "cycle") this.refreshLayer(span);
        continue;
      }
      const i = span.tracks.findIndex(t => t.layer);
      if (i < 0) continue;
      const [layer] = span.tracks.splice(i, 1);
      // A driver may already own the next attack. Its release must
      // follow it even if the physical input arrived a few ms earlier.
      const last = layer.events[layer.nextEventIndex - 1];
      const now = this.now();
      this.releaseTrack(layer, last ? Math.max(now, this.timeAt(span, last.tick)) : now, true);
    }
  }

  private refreshLayer(span: Span, timing?: CycleUpdate) {
    const i = span.tracks.findIndex(t => t.layer);
    // An event newly played on this lap belongs to the next one. Do
    // not re-read it into the audible projection and echo it twice.
    if (timing && (i < 0 || (span === this.spans[0] && this.take?.changed))) return;
    const start = (this.classicTiming?.rewind ?? this.leftLocator) - span.base;
    const layer = this.takeLayer(span.row, start);
    if (layer) {
      this.resetTrackStateFromTick(span.nextTick, [layer]);
      if (timing && i >= 0) {
        const previous = span.tracks[i];
        if (timing === "relocate" && previous.active.size) {
          this.releaseTrack(previous, Math.max(this.now(), this.timeAt(span, span.nextTick)), true);
        }
        updateCycleCursor(previous, layer, timing);
      }
      if (i < 0) span.tracks.push(layer);
      else {
        layer.active = span.tracks[i].active;
        span.tracks[i] = layer;
      }
    } else if (i >= 0) {
      this.releaseTrack(span.tracks[i]);
      span.tracks.splice(i, 1);
    }
  }

  private nextSpan(
    span: Span,
    end: number,
    loopTo: number | null,
    cycle: boolean,
  ): Span | null {
    if (!this.song) return null;
    // A seek past the right locator should wrap immediately, never start
    // scheduling in the past or replay the skipped region.
    const time = Math.max(span.time, this.timeAt(span, end));
    const timing = cycle ? this.classicTiming : null;
    if (timing && this.syncMode !== "midiClock" && this.clockAt(time)) {
      // N:174fe. The two pulses in the pre-roll go out before SPP.
      const ts = this.midiTime(time);
      this.scheduleClock(ts);
      this.scheduleClock(ts);
      this.scheduleClock(ts, timing.rewind / 48);
    }
    const rows = this.song.arrangement;
    let row = span.row;
    let from = 0;
    let transition: Span["transition"] = "loop";
    if (loopTo !== null) {
      if (cycle && row >= 0) {
        row = this.rowAt(loopTo);
        from = Math.max(this.rowStart(row), loopTo - rows[row].tickPosition);
      } else from = loopTo;
      if (cycle) transition = "cycle";
    } else if (this.editorLength !== null) {
      return null;
    } else if (span.windowEnd === end && end < this.playUntil(row)) {
      transition = "window";
      from = end;
    } else if (row >= 0 && row + 1 < rows.length) {
      row++;
      // A row beginning on the interrupt still has its first tick.
      if (rows[row].tickPosition > this.timerLimit()) return null;
      if (rows[row].patternIndex === 0 && !rows[row].chains?.length)
        return null;
      transition = "row";
    } else if (this.loopEnabled && !this.external?.timecode) {
      if (row >= 0) {
        row = 0;
        from = this.rowStart(0);
      }
    } else return null;

    // Reuse immutable Rust event arrays for repeated patterns/short cycles.
    const tracks = row === span.row &&
      (span.windowEnd === undefined || span.windowEnd === windowStart(from) + WINDOW_TICKS)
      ? span.tracks.filter(t => !t.layer).map(t => ({ ...t, nextEventIndex: 0, active: new Map<number, number>() }))
      : row < 0
        ? this.patternTracks(this.song.patterns[this.currentPatternIndex], undefined, from)
        : this.entryTracks(rows[row], undefined, from);
    if (transition === "cycle") {
      const layer = this.takeLayer(row, from);
      if (layer) tracks.push(layer);
    } else if (this.take && (transition === "window" || transition === "row")) {
      const layer = span.tracks.find(t => t.layer);
      if (layer) {
        const delta = transition === "row" ? end : 0;
        tracks.push({...layer, offset: layer.offset + delta,
          events: delta ? layer.events.map(e => ({...e, tick:e.tick - delta})) : layer.events,
          active: new Map(), nextEventIndex: 0 });
      }
    }
    if (from > 0 || tracks.some(t => t.layer)) this.resetTrackStateFromTick(from, tracks);
    const forward = transition === "row" || transition === "window";
    const boundary = span.base + end;
    const skipping = forward && span.jumps?.some(j => j.through < boundary && boundary < j.resume);
    // An ST relocate walks the new rows without playing them. Keep
    // the original held keys until SPP, including across empty rows.
    for (const old of skipping ? [] : (span.jumpTracks ?? span.tracks)) {
      // A currently muted part can become audible within this span.
      // Carry the key counts across its boundary even when still empty.
      const carry =
        (transition === "row" || transition === "window") &&
        tracks.find(t => t.key === old.key &&
          (transition === "window" || t.offset === old.offset + end));
      if (carry) carry.active = old.active;
      else {
        if (!old.layer && !this.resolveOutput(old.port))
          this.localNotes.push({ kind: "end", track: old, when: time, cycle: !!timing });
        if (old.active.size) this.releaseTrack(old, time, !!timing);
      }
    }
    // N:16a82 starts the new pattern with a fresh status even if no
    // MIDI clock is on this cable. A streaming window is not a P_PATT.
    if (!skipping && transition === "row" && this.wire) this.wire.resetStatus(this.midiTime(time));
    // 3.21 chases on Start and on a manual locate. The Cycle interrupt
    // rewinds silently (N:115ba, 19254, 19280). Keep the last pass's levels,
    // mutes and programs, including the level restored by the next unmute.
    if (transition === "cycle" && !timing) {
      this.applyLocateChase(this.leftLocator, time, rows[row]?.patternIndex);
      if (this.midiClockEnabled) {
        this.scheduleClock(this.midiTime(time), Math.floor(this.leftLocator / 48));
      }
    }
    const next = this.makeSpan(row, from, time, tracks, transition);
    if (forward && span.jumps?.some(j => boundary < j.resume)) next.jumps = span.jumps;
    if (skipping) next.jumpTracks = span.jumpTracks ?? span.tracks;
    if (timing?.lead) {
      // The stored right locator fires early. Positioning at the previous
      // sixteenth can put the first few messages in the catch-up interval.
      const gap = this.cycleGap(timing) / next.scale;
      next.time += Math.max(0, gap);
      next.origin += gap;
    }
    if (span.pulse) {
      next.pulse = {
        from,
        through: from + Math.max(0, span.pulse.through - end),
        secondsPerTick: span.pulse.secondsPerTick,
      };
    }
    return next;
  }

  /** After timer suspension, locate directly on the running audio clock.
   * Never send minutes of stale controllers, clicks or loop transitions. */
  private recoverAfterStall(tail: Span, now: number): void {
    if (!this.song) return;
    const rows = this.song.arrangement;
    const last = rows.length - 1;
    const songEnd = Math.min(this.timerLimit(), tail.row >= 0
      ? rows[last].tickPosition + this.playUntil(last)
      : this.playUntil(-1));
    const boundary = this.boundary(tail);
    let end = songEnd;
    let repeat = this.loopEnabled
      ? tail.row >= 0
        ? rows[0].tickPosition + this.rowStart(0)
        : 0
      : null;
    if (boundary.loopTo !== null && !boundary.cycle) {
      end = tail.base + boundary.end;
      repeat = tail.base + boundary.loopTo;
    } else if (this.editorLength !== null) {
      end = tail.base + boundary.end;
      repeat = null;
    } else if (
      this.cycleEnd !== null && this.cycleEnd <= songEnd
    ) {
      end = this.cycleEnd;
      repeat = this.classicTiming?.rewind ?? this.leftLocator;
    }

    let seconds = (now - tail.origin) * tail.scale;
    const finish = this.clock.seconds(end);
    let earliest = 0;
    if (seconds >= finish) {
      if (repeat === null || repeat >= end) {
        if (this.editorLength !== null) this.stopEditor();
        else this.stop(true);
        return;
      }
      const start = this.clock.seconds(repeat);
      earliest = start;
      const gap = this.classicTiming && end === this.cycleEnd ? this.cycleGap(this.classicTiming) : 0;
      const period = finish - start + gap;
      if (period <= 0) { this.stop(true); return; }
      // A stall can finish in the silent pre-roll before the next pass.
      seconds = start + ((seconds - finish) % period) - gap;
      this.callbacks.onBufferReset?.();
      if (this.backendSessionOpen) this.recordingBackend?.cycleWrap();
    }

    const exact = this.clock.tick(Math.max(seconds, earliest));
    const scale = this.song.fileTickScale || 1;
    const position = Math.floor(exact * scale + 1e-7) / scale;
    const next = Math.ceil(exact * scale - 1e-7) / scale;
    this.stopScheduler(true);
    this.silenceAll();
    this.openWire(false);
    if (tail.row >= 0) {
      const row = this.rowAt(position);
      if (row !== this.currentArrangementIndex) this.loadArrangementEntry(row);
    }
    const from = next - this.currentEntryTickPosition;
    this.resetTrackStateFromTick(from);
    this.applyLocateChase(position);
    if (this.midiClockEnabled)
      this.sendPosition(position);
    const time =
      now + (this.clock.seconds(next) - seconds) / this.getTempoScale();
    this.spans.push(
      this.makeSpan(
        this.currentArrangementIndex,
        from,
        time,
        this.scheduledTracks,
        "start",
      ),
    );
  }

  private scheduleLoop = (opening?: { now: number; nowMs: number }): void => {
    if (this.state !== "playing" || !this.song || !this.spans.length) return;
    const now = opening?.now ?? this.now();
    const nowMs = opening?.nowMs ?? performance.now();
    this.performanceOffsetMs = nowMs - now * 1000;
    if (this.pendingAttacks.length)
      this.pendingAttacks = this.pendingAttacks.filter(
        (p) => p.timestamp > nowMs,
      );
    // A long setup dump can last beyond a finite row. Natural Stop
    // waits for its last scheduled byte. Manual Stop and Panic never do.
    if (this.drainEnd !== undefined) {
      if (!this.flushWire(nowMs)) return;
      if (!this.wire || (!this.wire.busy(nowMs) && !this.devices.waiting)) this.stop(true, "natural");
      else this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return;
    }
    let due = 0;
    while (due < this.localNotes.length && this.localNotes[due].when <= now) due++;
    if (due) this.localNotes.splice(0, due);
    const ahead = this.aheadSeconds(now);
    const horizon = now + ahead;
    this.timingCheck.pump(nowMs, ahead);
    this.scheduleCountIn(this.spans[0], now, horizon);
    const scheduled = this.spans[this.spans.length - 1];
    // Preserve sounding notes through shorter hiccups. A half-second
    // backlog beyond the lookahead warrants a full position chase.
    if (!scheduled.pulse && now - this.timeAt(scheduled, scheduled.nextTick) > 0.5) {
      this.timingCheck.recover();
      this.recoverAfterStall(scheduled, now);
      if (!this.spans.length) return;
    }

    // The tail is the scheduling cursor. The head is the audible cursor.
    // Cross as many boundaries as fit, including very short editor loops.
    // Bound the work if a malformed song contains zero-duration rows.
    for (let i = 0; i < 256; i++) {
      let tail = this.spans[this.spans.length - 1];
      if (this.countIn && tail.time > horizon) break;
      const { end, loopTo, cycle } = this.boundary(tail);
      const tap = this.tapAnchor;
      if (!tail.pulse && (tail.scale !== this.getTempoScale() || tap?.pending) && tail.nextTick < end) {
        // Already queued events cannot be retimed. Apply live changes at the
        // first unscheduled tick, preserving phase without dropping voices.
        const { jumps, jumpTracks } = tail;
        tail = this.makeSpan(
          tail.row,
          tail.nextTick,
          this.timeAt(tail, tail.nextTick),
          tail.tracks,
          "tempo",
        );
        tail.jumps = jumps;
        tail.jumpTracks = jumpTracks;
        if (tap?.pending) {
          tap.pending = false;
          const target = tap.origin + this.clock.seconds(tail.base + tail.nextTick) / tail.scale;
          const delta = target - tail.time;
          // Never drag phase through a wrap, locate or another pattern.
          if (tap.row === tail.row && Math.abs(delta) < 0.45) {
            tail.origin = tap.origin;
            tap.until = Math.max(tail.time, target) + Math.max(0.06, Math.abs(delta));
            tail.glide = { target, until: tap.until };
          } else this.tapAnchor = undefined;
        }
        this.spans.push(tail);
      }
      const until = Math.min(end, tail.pulse?.through ?? this.tickAt(tail, horizon));
      if (until >= tail.nextTick) {
        this.scheduleEvents(tail, until, end, now, loopTo === null);
        tail.nextTick = until + 1 / (this.song.fileTickScale || 1);
      }
      if (until < end) break;
      const next = this.nextSpan(tail, end, loopTo, cycle);
      if (!next) {
        if (this.timeAt(tail, end) <= now) {
          if (!this.flushWire(nowMs)) return;
          if (this.wire && (this.wire.busy(nowMs) || this.devices.waiting)) {
            this.drainEnd = end;
            break;
          }
          if (this.editorLength !== null) this.stopEditor();
          else this.stop(true, "natural");
          return;
        }
        break;
      }
      this.spans.push(next);
    }

    if (!this.flushWire(nowMs)) return;
    while (this.spans.length > 1 && this.spans[1].time <= now + 1e-9) {
      this.spans.shift();
      const live = this.spans[0];
      this.scheduledTracks = live.tracks;
      this.advanceRecording(live);
      if (live.row !== this.currentArrangementIndex && live.row >= 0) {
        this.activateRow(live.row);
      }
    }
    while (this.activity.length && this.activity[0].time <= now + 1e-9) {
      const pulse = this.activity.shift()!;
      if (
        pulse.row === this.currentArrangementIndex &&
        now - pulse.time < 0.1
      ) {
        this.callbacks.onTrackEvent?.(pulse.index, pulse.event);
      }
    }
    const queue = this.spans;
    this.syncRecordingState();
    if (this.state !== "playing" || queue !== this.spans || !this.spans.length)
      return;
    this.emitPosition(this.drainEnd ?? this.tickAt(this.spans[0], now));
    if (this.external?.ready && nowMs - this.external.lastInputMs >= (this.external.timecode ? 180 : 500)) {
      // An unplugged clock must not leave a held chord sounding. Keep
      // the musical cursor intact so new pulses can resume it in place.
      if (!this.external.waiting) {
        this.external.waiting = true;
        this.silenceAll();
        this.reportClock();
      }
      this.schedulerTimer = null;
      return;
    }
    this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
  };

  private scheduleEvents(
    span: Span,
    until: number,
    end: number,
    now: number,
    linear: boolean,
  ): void {
    // The click and F8 arrive before the Arrange interrupt releases
    // held keys. Include a contiguous boundary in the earlier row, once.
    const step = 1 / (this.song?.fileTickScale || 1);
    const changed = span.transition === "row" && span.nextTick === 0;
    const absStart = span.base + (changed ? step : span.nextTick);
    const absEnd = span.base + Math.min(until, end - step);
    const nextRow = linear && this.editorLength === null && span.row >= 0 &&
      until >= end && this.song?.arrangement[span.row + 1]?.tickPosition === span.base + end;
    const terminal = this.editorLength === null && !this.loopEnabled && linear && until >= end &&
      ((span.row >= 0 && this.song?.stopTick === span.base + end) ||
       (!nextRow && this.timerLimit() === span.base + end));
    const cut = !linear && until >= end && this.classicTiming?.release === span.base + end;
    const lastPulse = terminal || nextRow || cut ? span.base + end : absEnd;
    // START may sound a pickup before bar one. F8 begins at zero.
    let pulse = Math.max(0, Math.ceil(absStart / 8) * 8);
    // The ST sends a due F8 before processing events at that tick,
    // including the pulse at an explicit terminal P_PATT 0.
    const clocksThrough = (limit: number) => {
      if (!span.jumps && !this.touch && (!this.midiClockTransport || this.syncMode === "midiClock")) return;
      for (; pulse <= Math.min(limit, lastPulse); pulse += 8) {
        const landing = span.jumps?.find(step => pulse > step.through && pulse <= step.resume);
        if (landing && pulse < landing.resume) continue;
        const when = this.timeAt(span, pulse - span.base);
        if (!landing && when < now - 0.01) continue;
        if (this.editorLength===null) this.touch?.clock(this.midiTime(when));
        const clock = this.clockAt(when);
        if (landing) {
          const at = Math.max(when, now);
          if (clock) this.scheduleClock(this.midiTime(at), landing.position);
          // N:17560 sends SPP. N:175a0 then releases held keys before
          // scanning the next sixteenth, even when Clock Tx is off.
          this.releaseAtariKeys(span, at);
          for (const bytes of landing.chase) {
            const restored = templateMessage(bytes, 0);
            if (restored) this.dispatchEvent(restored.channel, restored.event, at, 0, undefined, "explicit");
          }
        }
        if (clock) this.scheduleClock(this.midiTime(landing ? Math.max(when, now) : when));
      }
    };
    while (this.clockSwitches.length > 1 && this.clockSwitches[1].time <= now)
      this.clockSwitches.shift();
    if (this.clickEnabled || (this.recordingNow && this.song?.transport)) {
      // Click phase follows the absolute beat grid. A meter change
      // takes effect after the click due at its own interrupt.
      let tick = Math.ceil(absStart);
      while (tick <= lastPulse) {
        const sig = this.signatureAt(Math.max(0, tick - 1));
        const start = sig?.tick ?? 0;
        const count = Math.max(1, sig?.numerator ?? 4);
        const beat = Math.max(
          1,
          (sig?.barTicks || this.song?.ticksPerMeasure || 768) / count,
        );
        const click = Math.round(Math.ceil(tick / beat) * beat);
        const index = Math.floor((click - start) / beat);
        const change = this.song?.signatures?.find(
          (s) => s.tick > 0 && s.tick >= tick && s.tick < click,
        );
        if (change) {
          tick = change.tick + 1;
          continue;
        }
        if (click > lastPulse) break;
        const when = this.timeAt(span, click - span.base);
        if (when >= now - 0.025) {
          this.playClick(index % count === 0, when);
        }
        tick = click + 1;
      }
    }

    // Merge tracks before dispatch. Program, pedal and pitch changes on
    // another track may affect a voice on the same output channel.
    const events: {
      track: ScheduledTrack;
      event: TrackEvent;
      channel: number;
      framing?: OutputFraming;
      pass: number;
    }[] = [];
    const armed = this.punchActive && this.autodropEnabled && !this.take &&
      this.leftLocator < this.rightLocator && absEnd >= this.leftLocator && absStart < this.rightLocator;
    const autoSlot = armed ? this.recordingBackend?.targetSlot?.(
      this.song?.arrangement[span.row]?.patternIndex ?? this.currentPatternIndex,
    ) : undefined;
    for (const track of span.tracks) {
      let lastTrackTick = -1;
      let pass = 0;
      if (track.retain) {
        const keys = track.retain;
        track.retain = undefined;
        clocksThrough(span.base + span.nextTick);
        const when = this.timeAt(span, span.nextTick);
        if (when > now && !this.resolveOutput(track.port))
          this.localNotes.push({ kind: "retain", track, when, keys });
        if (this.isTrackAudible(track.slot)) this.retainKeys(track, keys, when, now);
      }
      const replace = !track.layer && track.slot === this.take?.slot &&
        (this.take.mode === "fresh" || this.take.mode === "punch");
      const inRange = !track.layer && (track.slot === autoSlot || (replace && this.take?.auto));
      while (track.nextEventIndex < track.events.length) {
        const idx = track.nextEventIndex;
        const event = track.events[idx];
        if (event.tick > until) break;
        track.nextEventIndex++;
        if (span.jumps?.some(step => span.base + event.tick > step.through && span.base + event.tick < step.resume)) continue;
        if (!terminal && event.tick >= end && (cut || event.type !== "note_off"))
          continue;
        if (inRange) {
          const pos = event.tick + span.base;
          if (pos >= this.leftLocator && pos < this.rightLocator) continue;
        } else if (replace) continue;

        let resolved: { event: TrackEvent; channel: number; framing?: OutputFraming };
        if (event.type === "hardware" && event.message.kind === "rmg") {
          const parsed = templateMessage(event.message.bytes, event.tick);
          if (!parsed) continue;
          resolved = { ...parsed, framing: "explicit" };
        } else {
          resolved = { event, channel: track.eventChannels?.[idx] ?? track.channel };
        }
        if (resolved.event.tick !== lastTrackTick) {
          lastTrackTick = resolved.event.tick;
          pass = 0;
        } else if (this.playAlgorithm === "newInterleaved") {
          const staysImmediate =
            resolved.event.type === "hardware" ||
            (resolved.event.type === "note_on" && resolved.event.velocity > 0);
          if (!staysImmediate) pass++;
        }
        events.push({ track, ...resolved, pass });
      }
    }
    // Preserve Rust's ordering for equally timed attacks and releases, even
    // when converting 1/1536 file ticks has collapsed them to one view tick.
    events.sort(
      (a, b) =>
        a.event.tick - b.event.tick ||
        a.pass - b.pass ||
        (terminal && a.event.tick === end
          ? Number(!!b.track.stopFirst) - Number(!!a.track.stopFirst)
          : 0),
    );
    for (const { track, event, channel, framing } of events) {
      if (pulse <= span.base + event.tick) clocksThrough(span.base + event.tick);
      const when = this.timeAt(span, event.tick);
      // A long tab suspension must not replay a burst of stale attacks.
      const audible = this.isTrackAudible(track.slot);
      if (event.type === "note_on" && event.velocity > 0) {
        const skipped = when < now - 0.05;
        if (audible) this.timingCheck.attack(when, now, skipped);
        if (skipped) continue;
      }
      if (when > now && !track.layer && !this.resolveOutput(track.port) &&
          (event.type === "note_on" || event.type === "note_off")) {
        this.localNotes.push({ kind: "note", when, track, row: span.row, event, channel });
      }
      if (audible) {
        const service = this.wire && this.runningStatus && this.atariTiming && span.scale === 1
          ? (span.priorClock ?? this.clock).services(span.base + event.tick)
          : undefined;
        this.emitScheduled(track, event, channel, span.row, when, now, framing, service);
      }
    }
    clocksThrough(lastPulse);
    // The last scan may attack a new note. Both the timer cutoff and
    // the display Stop release every held key before the CC123 sweep.
    if (terminal && span.base + end === this.timerLimit())
      this.releaseAtariKeys(span, Math.max(now, this.timeAt(span, end)));
    this.touch?.flush();
  }

  /** N:14bd2 walks the tracks backwards on Stop and locate. */
  private releaseAtariKeys(span: Span, when: number): void {
    const tracks = span.jumpTracks ?? span.tracks;
    span.jumpTracks = undefined;
    for (let i = tracks.length - 1; i >= 0; i--) {
      const track = tracks[i];
      if (!track.layer && !this.resolveOutput(track.port))
        this.localNotes.push({ kind: "end", track, when, cycle: true });
      if (track.active.size) this.releaseTrack(track, when, true);
    }
  }

  private retainKeys(track: ScheduledTrack, keys: Map<number, number>, when: number, now: number) {
    for (const [key, count] of track.active) {
      for (let i = keys.get(key) ?? 0; i < count; i++) {
        this.emitScheduled(track, { type: "note_off", tick: 0, note: key & 127 },
          key >> 7, -1, when, now);
      }
    }
  }

  private emitScheduled(
    track: ScheduledTrack,
    event: TrackEvent,
    channel: number,
    row: number,
    when: number,
    now: number,
    framing?: OutputFraming,
    service?: number,
  ): void {
    if (event.type === "note_on" || event.type === "note_off") {
      const key = (channel << 7) | (event.note & 0x7f);
      const count = track.active.get(key) ?? 0;
      // External MIDI follows the ST's one held bit per key. The
      // internal synth can stack independent voices and releases one
      // voice at a time, so keep its reference count through row changes.
      if (event.type === "note_on" && event.velocity > 0)
        track.active.set(key, this.resolveOutput(track.port) ? 1 : count + 1);
      else if (count <= 1) track.active.delete(key);
      else track.active.set(key, count - 1);
    }
    this.dispatchEvent(
      channel,
      event,
      Math.max(now, when),
      track.port,
      track.slot,
      framing,
      service,
    );
    if (
      track.uiIndex >= 0 &&
      event.type === "note_on" &&
      event.velocity > 0
    ) {
      this.activity.push({
        time: when,
        row,
        slot: track.slot,
        index: track.uiIndex,
        event,
      });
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

  private playbackClock(map: TempoChange[], pattern?: Pattern) {
    const song = this.song!;
    const last = song.arrangement.at(-1);
    const scale = song.fileTickScale || 1;
    const base = pattern ? 0 : (last?.tickPosition ?? 0);
    const find = (index: number) => song.patterns[index]?.index === index
      ? song.patterns[index] : song.patterns.find(p => p.index === index);
    const upper = pattern && song.tracks32Mode && pattern.index <= 98
      ? find(pattern.index + 1) : undefined;
    const length = pattern
      ? Math.max(pattern.totalTicks, upper?.totalTicks ?? 0)
      : last?.lengthTicks ?? 0;
    const repeats = (p?: Pattern) => p?.tracks.some(t =>
      t.loopTicks > 0 && t.tempoEvents?.length && !t.params?.muted);
    const looping = pattern ? repeats(pattern) || repeats(upper) :
      song.stopTick == null && last?.chains?.some(c =>
        repeats(find(c.pattern)) || (song.tracks32Mode && c.upperActive && repeats(find(c.pattern + 1))));
    const read = this.source?.openTempoMap;
    const tail = read && looping && length > 0 ? {
      start: base + length,
      length: WINDOW_TICKS,
      read: (tick: number, count: number) => {
        const from = (tick - base) * scale;
        if (from < 0 || from > 0x7fdfffff) return [];
        return read(pattern?.index, from, count * scale);
      },
    } : undefined;
    return new TempoClock(map, this.baseSongTempo, song.ticksPerBeat, tail, this.atariTiming ? scale : 0);
  }

  private loadArrangementEntry(index: number): void {
    const entry = this.song?.arrangement[index];
    if (!entry || !this.song) return;
    this.clock = this.playbackClock(this.song.tempoMap ?? []);
    this.editorPreview = false;
    this.scheduledTracks = this.entryTracks(entry);
    this.activateRow(index);
  }

  private activateRow(index: number): void {
    const entry = this.song?.arrangement[index];
    if (!entry) return;
    this.currentArrangementIndex = index;
    this.currentPatternIndex = entry.patternIndex;
    this.currentEntryTickPosition = entry.tickPosition;
    this.currentLeadPatternOffset =
      entry.chains?.find((c) => c.pattern === entry.patternIndex)
        ?.offsetTicks ?? 0;
    this.currentEntryTotalTicks = this.rowLength(index);
    if (this.arrPattCouple) {
      this.callbacks.onPatternChange?.(entry.patternIndex);
    }
    this.callbacks.onArrangementChange?.(index, entry.patternIndex);
  }

  private resolvePatternLength(pattern: Pattern): number {
    if (this.patternLengthOverride !== null) {
      return this.patternLengthOverride; // 0 = no limit, >0 = explicit ticks
    }
    const upper = this.song?.tracks32Mode
      ? (this.song.patterns.find((p) => p.index === pattern.index + 1)
          ?.totalTicks ?? 0)
      : 0;
    if (pattern.totalTicks || upper) return Math.max(pattern.totalTicks, upper);
    return 4 * (this.song?.ticksPerMeasure || 768);
  }

  private emitPosition(entryTick: number): void {
    const songTick = this.isUsingArrangement()
      ? this.currentEntryTickPosition + entryTick
      : entryTick;
    const patternTick = this.isUsingArrangement()
      ? Math.max(0, this.currentLeadPatternOffset + entryTick)
      : entryTick;
    // C:1a666 samples visible playback, never a future lookahead span.
    // Keep dispatched messages in place. A backwards screen update
    // changes the pending events and all later projections of the take.
    const take = this.take;
    if (take && this.backendSessionOpen && this.recordingNow && this.cycleEnd !== null) {
      const update = this.recordingBackend?.observePosition?.(songTick + take.offset);
      if (update) {
        for (const span of this.spans) {
          if (span.transition === "cycle") this.refreshLayer(span, update);
        }
      }
    }
    this.callbacks.onPositionChange?.(entryTick, songTick, patternTick);
  }

  /** Live keyboard Thru and RMG preview use the same routes as playback. */
  liveMessage(bytes: number[], port = 0): boolean {
    const parsed = templateMessage(bytes, 0);
    if (!parsed) return false;
    const out = this.resolveOutput(port);
    if (parsed.event.type === "sysex" && (!this.allowSongSysEx || !out || out.sysexEnabled === false)) return false;
    if (!out && parsed.event.type === "note_on" && !this.synth.getAudioContext()) void this.initSynth();
    this.dispatchEvent(parsed.channel, parsed.event, undefined, port);
    return true;
  }

  /** Dispatch a single event to Web MIDI (routed by Notator Port A..F) or the internal GM synth */
  private dispatchEvent(
    channel: number,
    event: TrackEvent,
    whenSecs?: number,
    port: number = 0,
    slot?: number,
    framing?: OutputFraming,
    service?: number,
  ): void {
    const source = this.midiSource(channel, port);
    if (this.programOverrides.has(source) && (event.type === "program_change" ||
        (event.type === "control_change" && (event.controller === 0 || event.controller === 32))))
      return;
    if (event.type === "hardware") {
      const message = event.message;
      if (message.kind === "patternSwitch") {
        if (message.pattern === 0) {
          queueMicrotask(() => {
            if (this.state === "playing") this.pause();
          });
        } else if (this.song?.patterns.some((p) => p.index === message.pattern)) {
          queueMicrotask(() => {
            if (this.state === "playing") this.setCurrentPattern(message.pattern);
          });
        }
        return;
      }
      if (!this.allowSongSysEx) return;
      const time = whenSecs === undefined ? undefined : this.midiTime(whenSecs);
      if (message.kind === "touch") {
        if (this.editorLength===null) this.touch?.write(message.write,time ?? performance.now());
      } else if (message.kind === "clockSwitch") {
        if (this.syncMode !== "midiClock")
          this.clockSwitches.push({ time: whenSecs ?? this.now(), enabled: message.enabled });
      } else if (message.kind === "midiByte") {
        // Only complete real-time messages. Do not issue arbitrary
        // status/data fragments or device resets via Web MIDI.
        if (this.syncMode !== "midiClock" && [0xf8, 0xfa, 0xfb, 0xfc].includes(message.value))
          this.scheduledOutput(port, slot)?.send([message.value], time);
      } else if (message.kind === "mixer") {
        this.devices.mixer(message.event, this.source, this.scheduledOutput(0, slot, "explicit"), time);
      } else {
        const out = this.scheduledOutput(port, slot);
        if (!out) return;
        if (message.kind === "songSelect") out.send([0xf3, message.song & 127], time);
        if (message.kind === "handshake") this.devices.queue(out, message.handshake, time, slot);
      }
      return;
    }
    const out = this.scheduledOutput(port, slot,
      event.type === "note_off" && event.forced ? "release" : framing, service);
    if (out) {
      // Track state remains keyed by the source, including synthetic note-offs.
      channel = this.channelConfig?.channels[source] ?? channel;
      const timestamp =
        whenSecs === undefined ? undefined : this.midiTime(whenSecs);

      switch (event.type) {
        case "note_on":
          midiNoteOn(out, channel, event.note, event.velocity, timestamp);
          if (
            !this.wire &&
            timestamp !== undefined &&
            slot !== undefined &&
            event.velocity > 0
          ) {
            this.pendingAttacks.push({
              out,
              timestamp,
              channel,
              note: event.note,
              slot,
            });
          }
          break;
        case "note_off":
          if (event.viaNoteOn) midiNoteOn(out, channel, event.note, 0, timestamp);
          else midiNoteOff(out, channel, event.note, timestamp, event.velocity);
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
          if (this.allowSongSysEx) this.devices.queue(out, {
            kind:"packet", bytes:Array.from(event.data), waits:event.waits,
          }, timestamp, slot);
          break;
      }
    } else {
      channel = synthLane(channel, port);
      switch (event.type) {
        case "sysex": {
          const volume = universalVolume(event.data);
          if (volume !== undefined) this.synth.setPortVolume(port, volume, whenSecs);
          else if (this.song?.soundCanvas) this.synth.soundCanvasPacket(event.data, port, slot, whenSecs);
          break;
        }
        case "note_on":
          this.synth.noteOn(
            channel,
            event.note,
            event.velocity,
            whenSecs,
            slot,
          );
          break;
        case "note_off":
          this.synth.noteOff(channel, event.note, whenSecs, slot);
          break;
        case "program_change":
          this.synth.programChange(channel, event.program, whenSecs);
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
        case "aftertouch":
          this.synth.polyPressure(channel, event.note, event.pressure, whenSecs);
          break;
        case "channel_pressure":
          this.synth.channelPressure(channel, event.pressure, whenSecs);
          break;
      }
    }
  }

  /** Silence all active notes across internal synth and all mapped hardware ports */
  private silenceAll(finishBeat = false): void {
    this.closeWire();
    this.devices.reset();
    this.pendingAttacks = [];
    this.localNotes = [];
    this.synth.panic(finishBeat);
    for (const out of this.hardwareOutputs()) midiPanic(out);
    if (this.touch) {
      this.touchEnabled=this.touch.enabledAt(performance.now(),this.touchEnabled ?? !!this.song?.humanTouchSync);
      this.touch.stop();
    }
    for (const track of this.scheduledTracks) {
      track.active.clear();
    }
  }

  private closeWire(): void {
    this.wire?.cancel();
    this.wire = undefined;
    this.drainEnd = undefined;
  }

  private stopScheduler(keepTimebase = false): void {
    this.timingCheck.breakRun();
    this.closeWire();
    this.liveUntil = 0;
    this.tapAnchor = undefined;
    this.cancelCountIn();
    if (this.clockSwitches.length) {
      const now = this.now();
      this.clockSwitches = this.clockSwitches.filter(s => s.time <= now).slice(-1);
      // This switch already happened, even if a new route resumes the
      // song on an audio clock that was behind the hardware timeline.
      if (this.clockSwitches.length) this.clockSwitches[0].time = -Infinity;
    }
    if (!keepTimebase) this.hardwareOffsetMs = undefined;
    this.spans = [];
    this.activity = [];
    this.localNotes = [];
    if (this.schedulerTimer) {
      clearTimeout(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private resetTrackState(preview?: PlayTrack[]): void {
    this.editorPreview = !!preview;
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
      this.scheduledTracks = this.entryTracks(entry, preview);
    } else if (pattern) {
      this.scheduledTracks = this.patternTracks(pattern, preview);
    } else {
      this.scheduledTracks = [];
    }
  }

  private lookupTrackPort(patternIndex: number, slot: number): number {
    const pat = this.song?.patterns.find((p) => p.index === patternIndex);
    const tr = pat?.tracks.find((t) => t.slot === slot);
    return tr?.params?.port ?? tr?.trackConfig?.midiPort ?? 0;
  }

  // Rust numbers the upper bank from 16. The UI omits empty slots from
  // its array, so only occupied tracks in the lower bank count here.
  private uiIndex(lead: number, index: number): number {
    if (index < 16 || !this.song?.tracks32Mode) return index;
    const lower = this.song.patterns.find((p) => p.index === lead);
    return (lower?.tracks.length ?? 0) + index - 16;
  }

  private patternTracks(pattern: Pattern, preview?: PlayTrack[], from = 0, keepClock = false): ScheduledTrack[] {
    const streaming = !preview && this.windowed(-1);
    const played = preview ?? (streaming
      ? this.window(-1, from)
      : this.source?.patternTracks(pattern.index) ?? []);
    // Entering the next window keeps the accumulated tempo anchors.
    if (!keepClock && (!streaming || !from)) {
      this.clock = this.playbackClock(this.source?.patternTempoMap(pattern.index) ?? [], pattern);
    }
    return played.map((t) => {
      return {
        windowStart: streaming ? windowStart(from) : undefined,
        events: t.events,
        eventChannels: t.eventChannels,
        nextEventIndex: 0,
        channel: t.channel,
        port: t.port ?? this.lookupTrackPort(t.pattern, t.slot),
        uiIndex: this.uiIndex(pattern.index, t.indexInPattern),
        slot: t.slot,
        chain: -1,
        key: `p:${t.pattern}:${t.slot}`,
        offset: 0,
        active: new Map(),
      };
    });
  }

  private entryTracks(entry: ArrangementEntry, preview?: PlayTrack[], from = 0): ScheduledTrack[] {
    if (!this.song || !this.source) return [];
    const index = this.song.arrangement.indexOf(entry);
    if (index < 0) return [];
    const streaming = !preview && this.windowed(index);
    const rows = preview ?? (streaming ? this.window(index, from) : this.source.rowTracks(index));
    const shown =
      entry.chains?.find((c) => c.pattern === entry.patternIndex)?.chain ??
      rows.find((r) => r.pattern === entry.patternIndex)?.chain;
    return rows.map((r) => {
      const uiIndex =
        r.chain === shown
          ? this.uiIndex(entry.patternIndex, r.indexInPattern)
          : -1;
      return {
        windowStart: streaming ? windowStart(from) : undefined,
        stopFirst: !!((this.song?.stopMask ?? 0) & (1 << r.chain)),
        events: r.events,
        eventChannels: r.eventChannels,
        nextEventIndex: 0,
        channel: r.channel,
        port: r.port ?? this.lookupTrackPort(r.pattern, r.slot),
        uiIndex,
        slot: r.slot,
        chain: r.chain,
        key: `${r.chain}:${r.pattern}:${r.slot}`,
        offset: r.offsetTicks,
        active: new Map(),
      };
    });
  }

  /** Send note-offs for whatever a track still has sounding (exact per-event channel!) */
  private releaseTrack(track: ScheduledTrack, when?: number, atCycle = false): void {
    // N:14db8 walks one rotated bitset per track, high bit first. Keep
    // distinct keys even when two channels would alias in that bitset.
    const bit = (key: number) => ((key >> 7) * 16 + key) & 127;
    const active = atCycle
      ? [...track.active].sort(([a], [b]) => bit(b) - bit(a))
      : track.active;
    for (const [packed, count] of active) {
      const ch = packed >> 7;
      const note = packed & 0x7f;
      for (let i = 0; i < count; i++) {
        this.dispatchEvent(
          ch,
          { type: "note_off", tick: 0, note, viaNoteOn: atCycle, forced: atCycle },
          when,
          track.port,
          track.slot,
        );
      }
    }
    track.active.clear();
  }

  private resetTrackStateFromTick(
    tick: number,
    tracks = this.scheduledTracks,
  ): void {
    const row = this.currentArrangementIndex;
    if (tracks === this.scheduledTracks && this.song && this.windowed(row) &&
        tracks[0]?.windowStart !== windowStart(tick)) {
      tracks = row < 0
        ? this.patternTracks(this.song.patterns[this.currentPatternIndex], undefined, tick)
        : this.entryTracks(this.song.arrangement[row], undefined, tick);
      this.scheduledTracks = tracks;
    }
    for (const track of tracks) {
      track.active.clear();
      track.retain = undefined;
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

  /** Route channel messages only. System common, realtime and SysEx have
   * no channel nibble and must stay byte-identical. */
  routeMidiBytes(bytes: number[], port = 0): number[] {
    const status = bytes[0];
    if (status < 0x80 || status >= 0xf0 || !this.channelConfig) return bytes;
    const ch = status & 0xf;
    const destination = this.channelConfig.channels[this.midiSource(ch, port)] ?? ch;
    return destination === ch
      ? bytes
      : [(status & 0xf0) | destination, ...bytes.slice(1)];
  }

  private midiSource(channel: number, port: number) {
    return sourceIndex(channel, port, this.channelConfig?.programs.length ?? 16);
  }

  /** Distinct outputs keep independent assignments. A shared physical
   * output only has 16 channels and must be initialized once per channel. */
  private mappedOutputs() {
    const devices = new Map<string, { out: MidiOutput; sources: Set<number> }>();
    for (const [port, mask] of this.portChannels.entries()) {
      if (!mask) continue;
      const out = this.resolveOutput(port);
      if (!out) continue;
      let device = devices.get(out.id);
      if (!device) {
        device = { out, sources: new Set() };
        devices.set(out.id, device);
      }
      for (let ch = 0; ch < 16; ch++)
        if (mask & (1 << ch)) device.sources.add(this.midiSource(ch, port));
    }
    return devices.values();
  }

  /** Initialize mapped voices once per device before notes are queued. */
  private prepareHardware(): void {
    const config = this.channelConfig;
    if (!config || !this.hardwareSetup.size) return;
    const drums = this.synth.getDrumChannels();
    for (const { out, sources } of this.mappedOutputs()) {
      const warning = sharedPatchWarning(config, sources);
      if (warning) this.callbacks.onDeviceNotice?.(warning);
      const sent = new Set<number>();
      for (const source of sources) {
        if (!this.hardwareSetup.has(source)) continue;
        const ch = config.channels[source] ?? source;
        if (sent.has(ch)) continue;
        sent.add(ch);
        if (!drums.has(source) && this.programOverrides.has(source)) {
          midiProgramChange(out, ch, config.programs[source]);
        }
        if (
          config.volumes[source] !== this.song?.channelConfig?.volumes[source]
        )
          midiControlChange(out, ch, 7, config.volumes[source]);
        if (config.pans[source] !== this.song?.channelConfig?.pans[source])
          midiControlChange(out, ch, 10, config.pans[source]);
      }
    }
  }

  /** Keep the file's channel identities for the internal mixer. A GM device
   * and MIDI export use the same source-to-destination mapping. */
  applyChannelConfig(
    config: ChannelConfig,
    drumChannels: ReadonlySet<number>,
    overrides: ReadonlySet<number> = new Set(),
    profiles: readonly RoutedProfile[] = [],
  ): void {
    const playing = this.state === "playing";
    const previous = this.channelConfig;
    const previousOverrides = this.programOverrides;
    // A local bank switch needs no transport seek. In particular, never
    // clear a real port's queued notes or repeat the player's MIDI chase.
    const same = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) =>
      a.size === b.size && [...a].every(x => b.has(x));
    const localOnly = !!previous &&
      same(previousOverrides, overrides) &&
      same(this.synth.getDrumChannels(), drumChannels) &&
      (["channels","programs","volumes","pans"] as const).every(k =>
        config[k].length===previous[k].length && config[k].every((value,i)=>value===previous[k][i]));
    const restart = playing && !localOnly;
    const tick = restart ? this.getCurrentTick() : 0;
    if (restart) {
      this.stopScheduler();
      this.silenceAll();
    }

    this.channelConfig = config;
    this.programOverrides = new Set(overrides);
    this.hardwareSetup = new Set(overrides);
    this.synth.setDrumChannels(new Set(drumChannels), config.programs.length === MIDI_SOURCES);
    const changed = this.synth.setProfiles(profiles, playing && localOnly);

    const original = this.song?.channelConfig;
    for (let port = 0; port < 6; port++) {
      for (let ch = 0; ch < 16; ch++) {
        const lane = synthLane(ch, port);
        const src = this.midiSource(ch, port);
        const vol = config.volumes[src] ?? 100;
        const pan = config.pans[src] ?? 64;
        const profile = profiles.find(p => p.channel === ch && p.port === port);
        if (!drumChannels.has(src) && !isLocalProfile(profile) &&
            (!previous || (!localOnly && (overrides.has(src) || previousOverrides.has(src))) || changed.has(lane))) {
          this.synth.programChange(lane, config.programs[src] ?? 0);
        }
        if (!previous || previous.volumes[src] !== vol || previous.pans[src] !== pan || changed.has(lane)) {
          const mix = profile?.mix;
          this.synth.setChannelMix(lane,
            mix && vol === original?.volumes[src] ? mix.level : vol,
            mix?.pan && pan === original?.pans[src] ? mix.pan : pan,
          );
        }
        if (vol !== original?.volumes[src] || pan !== original?.pans[src])
          this.hardwareSetup.add(src);
      }
    }
    if (previous) {
      this.preloadSongInstruments();
      if (localOnly) return;
      // Reset explicitly released assignments on devices that remember
      // their last patch even after receiving All Notes Off.
      for (const { out, sources } of this.mappedOutputs()) {
        for (const src of sources) {
          const dest = config.channels[src];
          if (
            previousOverrides.has(src) &&
            !overrides.has(src) &&
            !drumChannels.has(src)
          )
            midiProgramChange(out, dest, config.programs[src]);
          if (
            previous.volumes[src] !== config.volumes[src] &&
            config.volumes[src] === this.song?.channelConfig?.volumes[src]
          )
            midiControlChange(out, dest, 7, config.volumes[src]);
          if (
            previous.pans[src] !== config.pans[src] &&
            config.pans[src] === this.song?.channelConfig?.pans[src]
          )
            midiControlChange(out, dest, 10, config.pans[src]);
        }
      }
    }
    if (restart) {
      this.resetTrackStateFromTick(tick);
      this.applyLocateChase(this.currentEntryTickPosition + tick);
      this.beginScheduling(tick);
    }
  }

  /** Clean up all resources */
  destroy(): void {
    if (this.song) this.unloadSong();
    this.synth.destroy();
  }

  private preloadSongInstruments(): void {
    if (!this.song) return;

    const programs = new Set<number>([0]);
    const drums = new Set<number>();
    const channels = this.synth.getDrumChannels();
    this.portChannels.fill(0);
    this.channelConfig?.programs.forEach((program, ch) => {
      if (!channels.has(ch)) programs.add(program);
    });
    for (const pattern of this.song.patterns) {
      for (const track of pattern.tracks) {
        const port = track.params?.port ?? track.trackConfig?.midiPort ?? 0;
        for (const events of [
          track.leadIn ?? [],
          track.played ?? track.events,
        ]) {
          for (const [idx, event] of events.entries()) {
            const channel =
              (events === track.leadIn
                ? track.leadInChannels?.[idx]
                : track.playedChannels?.[idx]) ?? track.channel;
            if (event.type === "hardware") {
              if (event.message.kind === "rmg") {
                const status = event.message.bytes[0];
                if (status >= 0x80 && status < 0xf0) this.portChannels[port] |= 1 << (status & 15);
              }
            } else if (event.type !== "sysex") {
              this.portChannels[port] |= 1 << channel;
            }
            if (
              event.type === "program_change" &&
              !this.synth.isDrumLane(synthLane(channel, port)) &&
              !this.programOverrides.has(this.midiSource(channel, port))
            )
              programs.add(event.program & 0x7f);
            if (event.type === "note_on" && this.synth.isDrumLane(synthLane(channel, port))) {
              const lane = synthLane(channel, port);
              const effect = this.synth.drumProgram(lane, event.note);
              if (effect === undefined) drums.add(this.synth.drumSample(lane, event.note));
              else programs.add(effect);
            }
          }
        }
      }
    }
    void this.synth.preloadForSong([...programs], [...drums]);
  }
}
