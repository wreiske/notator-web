/**
 * App-facing song data produced by the Rust/WASM library
 * (crates/son-parser, `view::build_song_data`).
 *
 * Ticks are relative to the start of bar 1 and always 192 per quarter note.
 * The file itself is held by a `SonDocument` (see wasm-adapter.ts); these
 * objects are a read-only view of it and are rebuilt after every edit.
 */

export interface TempoChange {
  /** Position in view ticks including half ticks at 384 PPQN. */
  tick: number;
  fileTick?: number;
  bpm: number;
}

export interface HeaderConfig {
  quantizeValue: number;
  loopEnabled: boolean;
  autoQuantize: boolean;
  flagsByte: number;
  clickTrack: boolean;
  metronomePrescale: number;
  precountBars: number;
  activeTrackMask: number;
  displayMode: number;
}

export interface TrackGroupMapping {
  groups: number[];
}

/**
 * Per-channel playback defaults. A .SON file has no such table: programs come
 * from the first Program event on each channel, the rest are GM defaults.
 */
export interface ChannelConfig {
  /** 96 source addresses (16 * port + channel). The output on that
   * port remains 0..15. Older players shared 16 sources across all ports. */
  channels: number[];
  programs: number[];
  volumes: number[];
  pans: number[];
}

export interface TrackConfig {
  filters: {
    channelFilter?: boolean;
    noteFilter: boolean;
    aftertouchFilter: boolean;
    ccFilter: boolean;
    programFilter: boolean;
    channelPressureFilter: boolean;
    pitchWheelFilter: boolean;
    sysexFilter: boolean;
  };
  /** 0 = events keep their own channel, 1-16 = forced channel */
  midiChannel: number;
  /** 0 = port A .. 5 = port F */
  midiPort: number;
  noteRangeLow: number;
  noteRangeHigh: number;
}

/** Playback parameters stored in a track header (not applied to `events`). */
export interface TrackParams {
  muted: boolean;
  channelFilter?: boolean;
  eventFilter: number;
  channel: number;
  port: number;
  quantize: number;
  transpose: number;
  velocity: number;
  compress: number;
  groove: number;
  lowestNote: number;
  highestNote: number;
  delay: number;
  loopLen: number;
  ghostOf: number;
  name: string;
}

export interface Track {
  /** Only the intact prefix could be decoded. Preserve the original slot. */
  recovered?: boolean;
  name: string;
  /** Effective MIDI channel, 0-15 */
  channel: number;
  /** Position within the pattern, 0-15 */
  trackIndex: number;
  /** Slot in the file's slot table */
  slot: number;
  trackConfig?: TrackConfig;
  /**
   * Length of the track's loop in ticks, 0 = plays once. Events at or after
   * this point never sound.
   */
  loopTicks: number;
  /** False when the song disables arrangement transpose for this channel */
  arrangeTranspose: boolean;
  /** Per-channel Arrange Transpose OFF bitmask (`hdr 0x042 + 4*port`) */
  arrangeTransposeOffMask?: number;
  /**
   * `events` as Notator plays them: the track's event filters, note range,
   * transpose, compress and velocity applied. Mute, delay and loop are applied
   * by the library's `rowTracks` / `patternTracks`.
   */
  played: TrackEvent[];
  /** Per-event output MIDI channel (`0..15`) aligned 1:1 with `played` */
  playedChannels?: number[];
  /**
   * Played events stored before bar 1 of the pattern; `tick` is the distance
   * before bar 1. They sound only when the pattern starts early (upbeat).
   */
  leadIn: TrackEvent[];
  /** Per-event output channels aligned with leadIn, including original-channel tracks. */
  leadInChannels?: number[];
  /** Playback view only. An applied map can mark percussion on any source channel. */
  isDrum?: boolean;
  params: TrackParams;
  /** Tempo events of the track, at pattern ticks */
  tempoEvents: TempoChange[];
  /** Score symbols (text, lyrics, chords, dynamics, slurs, lines) */
  symbols: NotationSymbol[];
  events: TrackEvent[];
}

export interface Pattern {
  /** Pattern number, 0-99 (0 is Notator's stop pattern) */
  index: number;
  name: string;
  tracks: Track[];
  totalTicks: number;
}

/** A pattern sounding in one chain during an arrangement row. */
export interface ChainPlay {
  /** 0 = chain a .. 3 = chain d */
  chain: number;
  /** Pattern number */
  pattern: number;
  /** Start of the physical entry even if another chain splits its playback row. */
  startTick?: number;
  startFileTick?: number;
  /**
   * Pattern tick that falls on the start of the row: 0 if the pattern starts
   * with this row, positive if the chain has been playing it since an earlier
   * row, negative while an upbeat is still running.
   */
  offsetTicks: number;
  offsetFileTicks?: number;
  /** Bit n set = track n+1 of the pattern is muted in this entry */
  muteMask: number;
  /** Tracks 17-32 mute mask in 32-track mode (`ext3[4..5]`) */
  muteMaskHi?: number;
  /** True when 32-track mode owns upper bank (`chain + 1`) for tracks 17-32 */
  upperActive?: boolean;
  /** Transpose of the entry in semitones */
  transpose: number;
}

export interface ArrangementEntry {
  /** Number of the pattern the player follows for this row */
  patternIndex: number;
  /** 1-based bar number */
  bar: number;
  /** Length in bars */
  length: number;
  tickPosition: number;
  lengthTicks: number;
  fileTickPosition?: number;
  fileLengthTicks?: number;
  name: string;
  /** Pattern numbers in chains a-d (0 = stopped) */
  columns: { a: number; b: number; c: number; d: number };
  /** Every chain sounding during this row, chain a first */
  chains: ChainPlay[];
}

export interface SongData {
  humanTouchSync?: boolean;
  hr16?: import("../midi/hr16").Hr16Setup;
  soundCanvas?: import("../midi/sound-canvas").GsSetup;
  rolandU20?: import("../midi/roland-u20").U20Setup;
  kawaiK1?: import("../midi/kawai-k1").K1Setup;
  korgM1?: import("../midi/korg-m1").M1Setup;
  /** Tracks of the active pattern */
  tracks: Track[];
  /** `patterns[n]` is pattern number n */
  patterns: Pattern[];
  activePatternIndex: number;
  arrangement: ArrangementEntry[];
  /** 3.21 START locates the bar containing the first Arrange entry. */
  startTick?: number;
  startFileTick?: number;
  /** Explicit P_PATT 0. Missing when the last chain has no saved stop. */
  stopTick?: number | null;
  /** 3.21 display-poll and interrupt stop thresholds in view ticks. */
  atariStop?: { pollAfter: number; lastTick: number };
  /** Chains replaced at the first P_PATT 0 in this song. */
  stopMask?: number;
  stopFileTick?: number | null;
  ticksPerBeat: number;
  ticksPerMeasure: number;
  totalTicks: number;
  /** Names of channels 1-16 on port A */
  instrumentNames: string[];
  /** Saved labels by port A–F, then channel 1–16. */
  portInstrumentNames?: string[][];
  tempo: number;
  channelConfig: ChannelConfig;
  headerConfig: HeaderConfig;
  trackGroups: TrackGroupMapping;
  tempoMap: TempoChange[];
  /** [numerator, denominator] */
  timeSignature: [number, number];
  /** File ticks per view tick (2 for 1/1536 songs); track delay is in file ticks */
  fileTickScale: number;
  /** Cycle, click, count-in and locators as stored in the song */
  transport: Transport;
  /** Time signatures in order; the first starts at tick 0 */
  signatures: SignatureChange[];
  /** `.SON` header `0x324`: true = ARRANGE ON, false = Pattern mode (`ARRANGE --`) */
  arrangeMode?: boolean;
  /** Target of the Slot 2 swap, including an empty prior track. Zero if none. */
  undoSlot?: number;
  hasSavedTake?: boolean;
  /** `.SON` header `0x32B bit 0`: 32 Tracks per Pattern mode */
  tracks32Mode?: boolean;
  /** `.SON` header `0x32B bit 5`: TRUE Program locate chase */
  trueProgram?: boolean;
  /** `.SON` header `0x32B bit 6`: TRUE Volume (CC7) locate chase */
  trueVolume?: boolean;
  /** Things in this file the library does not handle yet */
  warnings: string[];
}

export type TrackEvent =
  | NoteOnEvent
  | NoteOffEvent
  | AftertouchEvent
  | ControlChangeEvent
  | ProgramChangeEvent
  | ChannelPressureEvent
  | PitchWheelEvent
  | SysExEvent
  | HardwareEvent;

export type TouchWrite =
  | { op:"pulse" | "raise" | "lower"; mask:number }
  | { op:"strobe"; sequence:[number,number,number,number] }
  | { op:"sync"; enabled:boolean };

export interface HardwareEvent {
  type: "hardware";
  tick: number;
  message:
    | { kind: "mixer"; event: MidiMixerEvent }
    | { kind: "rmg"; bytes: number[] }
    | { kind: "songSelect"; song: number }
    | { kind: "midiByte"; value: number }
    | { kind: "clockSwitch"; enabled: boolean }
    | { kind: "touch"; write: TouchWrite }
    | { kind: "handshake"; handshake: SysExHandshake }
    | { kind: "patternSwitch"; column: number; pattern: number };
}

export interface NoteOnEvent {
  type: "note_on";
  tick: number;
  note: number;
  velocity: number;
}
export interface NoteOffEvent {
  type: "note_off";
  tick: number;
  note: number;
  velocity?: number;
  viaNoteOn?: boolean;
  /** Held-key scan at a loop, mute or pattern change, outside the normal channel writer. */
  forced?: boolean;
}
export interface AftertouchEvent {
  type: "aftertouch";
  tick: number;
  note: number;
  pressure: number;
}
export interface ControlChangeEvent {
  type: "control_change";
  tick: number;
  controller: number;
  value: number;
}
export interface ProgramChangeEvent {
  type: "program_change";
  tick: number;
  program: number;
  comment?: string;
}
export interface ChannelPressureEvent {
  type: "channel_pressure";
  tick: number;
  pressure: number;
}
export interface PitchWheelEvent {
  type: "pitch_wheel";
  tick: number;
  /** -8192..8191, 0 = centre */
  value: number;
}
export interface SysExEvent {
  type: "sysex";
  tick: number;
  /** Complete message, F0 .. F7 */
  data: number[] | Uint8Array;
  waits?: [number, number][];
}

/** One original attack, paired on the original MIDI channel, in file ticks. */
export interface RollNote {
  eventIndex?: number;
  copyFrom?: number;
  startFileTick: number;
  endFileTick?: number;
  key: number;
  velocity: number;
  channel: number;
  releaseVelocity: number;
  viaNoteOn: boolean;
}

export interface RollSnapshot {
  sourceSlot: number;
  revision: string;
  fileTickScale: number;
  loopFileTicks: number;
  defaultChannel: number;
  notes: RollNote[];
}

/** A note as the editor hands it back for saving (view ticks). */
export interface EditedNote {
  /** Zero-based Notator score voice requested for a new attack. */
  voice?: number;
  channel?: number;
  releaseVelocity?: number;
  viaNoteOn?: boolean;
  start: number;
  end: number;
  key: number;
  velocity: number;
}

export interface SongPosition {
  bar: number;
  beat: number;
  tick: number;
  totalTicks: number;
}

export function ticksToPosition(
  totalTicks: number,
  ticksPerMeasure: number = 768,
  ticksPerBeat: number = 192,
): SongPosition {
  const bar = Math.floor(totalTicks / ticksPerMeasure);
  const remaining = totalTicks % ticksPerMeasure;
  const beat = Math.floor(remaining / ticksPerBeat);
  const tick = remaining % ticksPerBeat;
  return { bar, beat, tick, totalTicks };
}

/** One track's part in an arrangement row or a pattern, ready to send. */
export interface PlayTrack {
  slot: number;
  port?: number;
  channel: number;
  name: string;
  /** Pattern number the track belongs to */
  pattern: number;
  /** Position of the track in its pattern's track list */
  indexInPattern: number;
  /** Arrangement chain (0 = a .. 3 = d), or -1 when a pattern plays alone */
  chain: number;
  /** Pattern tick that falls on tick 0 of `events` */
  offsetTicks: number;
  offsetFileTicks?: number;
  /** True when the next row carries this chain on with the same pattern */
  continues: boolean;
  events: TrackEvent[];
  /** Output MIDI channel (0-15) for each event in `events` (preserves original channels) */
  eventChannels?: number[];
  /** Original positions for 384 PPQN material. Absent at 192 PPQN. */
  fileTicks?: number[];
}

export type PlayAlgorithm = "oldTrackByTrack" | "newInterleaved";

export interface ScheduledEvent {
  tick: number;
  originalTick: number;
  trackIndex: number;
  slot: number;
  port: number;
  channel: number;
  event: TrackEvent;
}

export type UnitorLearnMode = "smpteTap" | "smpteMidi" | "smpteIntern";

export interface UnitorLearnAnchor {
  rawTick: number;
  smpteSubframes: number;
  bpm100: number;
  bpmFrac?: number;
}

export interface HyperTrackState {
  enabled: boolean;
  setIndex: number;
}

export interface ScoreVerticalSpacing {
  systemDistance: number;
  topMargin: number;
}

/** Physical inputs from one constant-tempo run, counting carries from Start. */
export interface AtariInterruptSchedule {
  busy: [ordinal: number, phase: 1 | 2 | 3 | 4][];
  polls: [ordinal: number, preemptions: number][];
}

/** Timer A limit for that run, in display ticks (including half ticks). */
export interface AtariInterruptEnding {
  startTick: number;
  liveTick: number;
  lastTick: number;
  displayStop: boolean;
}

/** Atari cycle interrupt timing, in view ticks (including half ticks). */
export interface CycleTiming {
  start: number;
  rewind: number;
  release: number | null;
  lead: number;
}

/** First four fields are chain (-1 in Pattern), physical slot, channel and note. */
export type HeldKey = [chain: number, slot: number, channel: number, note: number, voices: number, device: boolean];

/** Where the playback engine gets what a row or a pattern plays. */
export interface PlaySource {
  /** Read the ST transmit-queue estimate without opening a MIDI port. */
  setupTiming?(pattern: number, track: number): SysExTiming | undefined;
  /** Merge scheduled port A setup lengths in file-tick order. */
  openingTiming?(packets: OpeningPacket[], scanEvents: number): OpeningTiming | undefined;
  /** Key state just before a row-relative file tick. Pass source slot 0 to read all parts. */
  heldBefore?(row: number | undefined, pattern: number, fileTick: number, sourceSlot: number): HeldKey[];
  cycleTiming?(left: number, right: number): CycleTiming | null;
  mixerBytes?(event: MidiMixerEvent, muted: boolean, restoredLevel?: number): number[] | null;
  rowTracks(row: number): PlayTrack[];
  /** Bounded windows when no Pattern 0 ends the final row. */
  openRowTracks?(fromFileTick: number, fileCount: number): PlayTrack[];
  openPatternTracks?(pattern: number, fromFileTick: number, fileCount: number): PlayTrack[];
  openTempoMap?(pattern: number | undefined, fromFileTick: number, fileCount: number): TempoChange[];
  patternTracks(pattern: number): PlayTrack[];
  /** Tempo over time when a pattern plays on its own */
  patternTempoMap(pattern: number): TempoChange[];
}

/** Transport settings stored in the song (ticks are view ticks). */
export interface Transport {
  cycle: boolean;
  autodrop: boolean;
  playClick: boolean;
  midiClick: boolean;
  midiTiming?: {
    port: number;
    channel: number;
    note: number;
    velocity: number;
    clockPort: number;
  };
  countInTicks: number;
  leftLocator: number;
  /** Exclusive */
  rightLocator: number;
}

/** One event of a track as the event list shows it. */
export interface EventInfo {
  /** Index in the track's event list; valid until the next edit */
  index: number;
  tick: number;
  /** Source coordinates, including pickups and every 384 PPQN tick. */
  fileTick: number;
  partner?: number | null;
  commandValue?: number | null;
  movable: boolean;
  loopMarker?: boolean;
  /** Status nibble: 8/9 note, 10 poly pressure, 11 control, 12 program,
   *  13 channel pressure, 14 pitch wheel, 15 SysEx, 7 pseudo event, 4 loop */
  status: number;
  kind: string;
  data1: number;
  data2: number;
  channel: number;
  extRecords: number;
  text: string | null;
  comment?: string;
  editable: boolean;
  /** Note-on or note-off: only a note-on's velocity is editable here */
  note: boolean;
}

export interface EventSnapshot {
  /** Initial display FORMAT. Zero is a single unrounded file tick. */
  formatDivision: number;
  loopFileTicks: number;
  /** The P_FLAG interrupt and timing exceptions caused by the ST queue. */
  timing: { edge: number; shifts: [index: number, first: number, repeated: number][] };
  /** Per-attack pitch, velocity and lane after the pinned track parameters. */
  preview: [index: number, key: number, velocity: number, channel: number][];
  sourceSlot: number;
  fileTickScale: number;
  revision: string;
  events: EventInfo[];
  canUndo: boolean;
}

export type InsertRecord =
  | { kind: "note"; key: number; velocity: number; channel: number; length: number }
  | { kind: "midi"; status: number; data1: number; data2: number; channel: number }
  | { kind: "command"; subtype: number; value: number; channel: number }
  | { kind: "symbol"; symbol: NewScoreSymbol };

export type EventField =
  | "fileTick" | "channel" | "data1" | "data2" | "length" | "command"
  | "bend" | "viaNoteOn";

export type MidiColumn = "both" | "data1" | "data2";
export type FastAction = "next" | "all" | "delete" | "keep";
export type FastField = "channel" | "data1" | "data2" | "length";
export interface MatrixNote {
  index?: number;
  copyFrom?: number;
  fileTick: number;
  length?: number;
  key: number;
  velocity: number;
  channel: number;
}
export type EventEdit =
  | { kind: "comment"; index: number; text: string }
  | { kind: "ripple"; index: number; value: number }
  | { kind: "quantize"; index: number; division: number; restore: boolean }
  | { kind: "quickInsert"; index?: number; note: boolean }
  | { kind: "matrix"; notes: MatrixNote[]; erase: number[] }
  | { kind: "atariStamp"; cursor: number; notes: MatrixNote[]; erase: number[] }
  | { kind: "fast"; index: number; field: FastField; action: FastAction }
  | { kind: "midiInput"; index: number; column: MidiColumn; bytes: number[] }
  | { kind: "insert"; fileTick: number; record: InsertRecord }
  | { kind: "set"; index: number; field: EventField; value: number }
  | { kind: "handshake"; index: number; command: number; value: number }
  | { kind: "text"; index: number; text: string }
  | { kind: "delete"; indices: number[] }
  | { kind: "shift"; indices: number[]; delta: number; copy: boolean }
  | { kind: "undo" };

/** Fields of an event to change; omitted fields are left alone. */
export interface EventChange {
  tick?: number;
  data1?: number;
  data2?: number;
  channel?: number;
}

/** An arrangement entry as stored: one pattern on one chain. */
export interface ArrangeEntryEdit {
  /** Pattern number, 0 = stop */
  pattern: number;
  /** Start in view ticks */
  tick: number;
  /** 0 = a .. 3 = d */
  chain: number;
  transpose: number;
  /** Bit n set = track n+1 muted */
  muteMask: number;
  /** Tracks 17-32 mute mask in 32-track mode */
  muteMaskHi?: number;
  /** Positive for a pickup, negative for a cut. Supports half ticks at 384 PPQ. */
  upbeatTicks: number;
  name: string;
}

export interface ArrangementSnapshot {
  revision: string;
  entries: ArrangeEntryEdit[];
  fileTickScale: number;
  tracks32: boolean;
  canUndo: boolean;
}

/** An index always addresses the snapshot before the gesture started. */
export type ArrangementWrite =
  | { index: number; entry: ArrangeEntryEdit; copy?: false }
  | { index?: undefined; entry: ArrangeEntryEdit; before?: number; copy?: false }
  | { index: number; entry: ArrangeEntryEdit; copy: true }
  | { index: number; entry?: undefined; copy?: false };

/** A time signature and where it starts. */
export interface SignatureChange {
  tick: number;
  /** Bar it starts at, 0 = bar 1 */
  bar: number;
  numerator: number;
  denominator: number;
  /** Length of one bar in ticks */
  barTicks: number;
}

/** A score symbol or other pseudo event carried by a track. */
export interface NotationSymbol {
  /** Guitar strings E A D G B e. 0 empty, 1 open, 2 muted, 3..7 frets 1..5. */
  fingering?: number[];
  /** Index of the event in its track's event list (for editing). */
  index: number;
  /** Original time in the file's native resolution, before delay or looping. */
  fileTick?: number;
  lengthFileTicks?: number;
  channel?: number;
  parameters?: number[] | null;
  /** P_USER subtype 56-75 or 80-85. */
  subtype: number;
  tick: number;
  kind: string;
  text: string | null;
  value: number;
  lengthTicks: number;
  /** Graphic X offset (`-64..+63`, centered on `0x40`) */
  xOffset?: number;
  /** Graphic Y offset (`-64..+63`, centered on `0x40`) */
  yOffset?: number;
  /** Zero-based Slot 7 Font Style for Text and Lyrics */
  fontStyle?: number;
  /** Text only. Note center, left margin, right margin, line center or note left. */
  textPosition?: number;
}

/** What `upgradeTo321` changed (steps as in docs/re/01-file-layout.md §5). */
export interface UpgradeReport {
  changed: boolean;
  /** Setup block size before, 0 if the song had none. */
  setupSizeBefore: number;
  setupVersionBefore: number;
  steps: string[];
}

export interface MultiTransformOptions {
  fromPattern: number;
  toPattern: number;
  allChannels: boolean;
  includeMuted: boolean;
}

/** Raw 3.21 conditions use exclusive upper bounds. Result words are
 * -1 for keep, -2 … -6 for processed fields, or non-negative constants. */
export type TransformCondition = "all" | "equal" | "inside" | "outside";
export interface TransformSet {
  statusCond: boolean;
  autoNoteOff: boolean;
  channelCond: TransformCondition;
  data1Cond: TransformCondition;
  data2Cond: TransformCondition;
  positionCond: TransformCondition;
  subpositionCond: TransformCondition;
  lengthCond: TransformCondition;
  position: [number, number];
  length: [number, number];
  subposition: [number, number];
  status: number;
  channel: [number, number];
  data1: [number, number];
  data2: [number, number];
  resultStatus: number;
  resultChannel: number;
  resultData1: number;
  resultData2: number;
  resultLength: number;
  process: number;
  opMul: boolean;
  opAdd: boolean;
  opRamp: boolean;
  opRandom: boolean;
  opMap: boolean;
  add: number;
  start: number;
  end: number;
  map: number;
  mul: number;
  mode: number;
}
export interface NamedTransform {
  name: string;
  model: TransformSet;
}
export interface TransformBank {
  sets: NamedTransform[];
  canStore: boolean;
  ppq: number;
  slot: number;
  name: string;
  channel: number;
  revision: string;
}
export interface TransformEdit {
  base: string;
  index: number;
  preset: NamedTransform;
  action: "store" | "apply" | "both";
  range?: MultiTransformOptions;
  seed: number;
}
export interface TransformSample {
  tick: number;
  kind: string;
  status: number;
  channel: number;
  data1: number;
  data2: number;
  length?: number;
}
export interface TransformTrack {
  slot: number;
  name: string;
  channel: number;
  matched: number;
  before: number;
  after: number;
  attacksBefore: number;
  attacksAfter: number;
  unpairedBefore: number;
  unpairedAfter: number;
  examples: {before: TransformSample; after?: TransformSample}[];
}
export interface TransformPreview {
  revision: string;
  stored: boolean;
  eligible: number;
  matched: number;
  tracks: TransformTrack[];
  commands: number;
  setup: number;
  wrapped: number;
  skippedLinks: number;
  skippedDamaged: number;
}
export interface TransformHistory {
  timing?: boolean;
  noteSlots?: number[];
  slot: number;
  tracks: number;
  stored: boolean;
  redo: boolean;
}

export interface SegmentCopyOptions {
  srcStart: number;
  srcEnd: number;
  dstStart: number;
  repeats: number;
  replace: boolean;
}

export interface ArrToPattOptions {
  startTick: number;
  endTick: number;
  chain: number;
  dstPat: number;
  startTrk: number;
  endTrk: number;
  replaceExisting: boolean;
  onChannelMismatch: "ignore" | "accept";
}

export interface LoadPatReport {
  loadedSlots: number[];
  skippedOccupied: number[];
}

export interface MidiImportReport {
  format: number;
  filePpqn: number;
  importedSlots: number[];
}

export interface DawMidiExportOptions {
  scope?: "auto" | "arrange" | "allPatterns";
  pattern?: number;
  layout?: "channel" | "slot" | "port";
  gmMapping?: "off" | "auto" | "preserveExplicit";
  openLoopRepeats?: number;
  sanitizeNotes?: boolean;
  includeMarkers?: boolean;
  includeTextAndLyrics?: boolean;
  includeKeySignature?: boolean;
  includeSysex?: boolean;
  includeSetupOnlyChannels?: boolean;
  chaseLeadInSetup?: boolean;
  emitChannelPrefix?: boolean;
  emitInstrumentNames?: boolean;
}

export interface DawMidiTrackSummary {
  name: string;
  instrument: string | null;
  port: number;
  channel: number | null;
  program: number | null;
  isDrum: boolean;
  notes: number;
  controllers: number;
  sysex: number;
}

export interface DawMidiExportReport {
  bytes: Uint8Array;
  ppqn: number;
  trackCount: number;
  noteCount: number;
  totalTicks: number;
  scopeUsed: string;
  markers: number;
  tempoChanges: number;
  hangingNotesFixed: number;
  orphanOffsDropped: number;
  overlapsResolved: number;
  tracks: DawMidiTrackSummary[];
}

export type QuantizeModeName =
  | "musicalI"
  | "musicalII"
  | "capture"
  | "onAndOff"
  | "on"
  | "all";

export interface ProcessDataParams {
  channel?: number;
  quantizeIdx?: number;
  transpose?: number;
  velocityOff?: number;
  compress?: number;
  keyLowest?: number;
  keyHighest?: number;
  delay?: number;
  rangeStart?: number;
  rangeEnd?: number;
  crescStart?: number;
  crescEnd?: number;
  enChannel?: boolean;
  enQuantize?: boolean;
  enTranspose?: boolean;
  enVelocity?: boolean;
  enCompress?: boolean;
  enKeyRange?: boolean;
  enDelay?: boolean;
  enRange?: boolean;
  enCrescendo?: boolean;
  enSubtickReset?: boolean;
  enGroove?: boolean;
  groove?: number;
  quantizeMode?: QuantizeModeName;
}

export type AttrFilterMode = "all" | "equal" | "inside" | "outside";

export interface NoteAttrParams {
  channelEqual?: number | null;
  pitchMode?: AttrFilterMode;
  pitchLo?: number;
  pitchHi?: number;
  pitchAnyOctave?: boolean;
  velocityMode?: AttrFilterMode;
  velocityLo?: number;
  velocityHi?: number;
  positionMode?: AttrFilterMode;
  positionStart?: number;
  positionEnd?: number;
  lengthMode?: AttrFilterMode;
  lengthLo?: number;
  lengthHi?: number;
  attr1Enharmonic?: number | null;
  attr2Flag?: number | null;
  attr3Mode?: number | null;
  attr4Offset?: number | null;
  attr5Flag?: number | null;
  attr6Dir?: number | null;
  attr7Stem?: number | null;
  attr8Glyph?: number | null;
  attr9Glyph?: number | null;
  attr10Glyph?: number | null;
}

export type BatchEdit =
  | { kind: "data"; params: ProcessDataParams }
  | { kind: "attrs"; params: NoteAttrParams }
  | { kind: "normalize" };

export type BatchEvent = [fileTick: number, data1: number, channel: number, data2: number, quant: number];

export interface BatchPreview {
  revision: string;
  sourceSlot: number;
  name: string;
  ppq: number;
  header: Required<ProcessDataParams>;
  channelActive: boolean;
  changed: boolean;
  headerChanged: boolean;
  reordered: boolean;
  events: number;
  notes: number;
  removed: number;
  removedNotes: number;
  systemExclusive: number;
  unpairedBefore: number;
  unpairedAfter: number;
  examples: Array<{
    index: number;
    kind: string;
    before: BatchEvent;
    after?: BatchEvent | null;
    notation: boolean;
  }>;
}

export interface NotepadData {
  lines: string[];
  autoOpen: boolean;
}

export interface DrumMapData {
  outNote: number[];
  attr: number[];
  globalFlags: number;
  names: string[];
}

export interface MidiMeaning {
  velocityOffsets: number[];
  gateValues: number[];
  flags: number;
  initSentinel: number;
}

export interface InputPortConfig {
  filterMask: number;
  param2: number;
  param3: number;
}

export interface InputHandling {
  ports: [InputPortConfig, InputPortConfig, InputPortConfig];
  sysexThru: boolean;
  /** Raw `.SON` header `0x329`: `0` = Off, `1..=16` = Auto-Off Ch 1..16, `0xFF` = All On */
  thruModeByte?: number;
}

export interface SongFlags {
  tracks32PerPattern: boolean;
  lengthTimeDisplay: boolean;
  delayInMsDisplay: boolean;
  flag32bBit3Inv: boolean;
  flag32bBit4: boolean;
  flag32bBit5: boolean;
  flag32bBit6: boolean;
  midiRemoteControl: boolean;
  remoteBasicNote?: number;
  dropControlCc?: number;
  hiRes1536: boolean;
  midiClockTxOff: boolean;
  midiResetOnStop: boolean;
  swapMouseButtons: boolean;
  suppressActiveSensing: boolean;
  displaySyncMode: number;
  sysexThru: boolean;
  flag32a: number;
  captureFlag32c: number;
  captureRange: number;
  captureWeak: number;
  slot7Flags1282: number;
}

export interface GlobalScoreParams {
  scale: number;
  nibbleA: number;
  nibbleB: number;
  nibbleC: number;
  nibbleD: number;
  layoutWords: [number, number];
  flag0: boolean;
  flag1: boolean;
  flag4: boolean;
  globalLong1: number;
  globalLong2: number;
}

export interface TrackDisplayParams {
  flag0bBit5: boolean;
  drumMapNames: boolean;
  raw1f: number;
  staffMode: number;
  flag20Bit6: boolean;
  upperVoice: number;
  flag23Bit7: boolean;
  lowerVoice: number;
  flag24Bit7: boolean;
  raw25: number;
  displayQuantize: number;
  flags26Hi: number;
  raw27: number;
  upperTranspose: number;
  lowerTranspose: number;
  raw2a: number;
  raw2b: number;
}

export interface FittimeState {
  startTick: number;
  endTick: number;
  smpteSubframes: number;
  tempo10000: number;
}

// ── Loop 7: Locate Chase, Live Thru, Real-Time Recording & Step Input ──

export interface ChasedMessage {
  kind?: "rmgControl" | "rmgSwitch" | "programChange" | "volumeCc7";
  port: number;
  bytes: number[];
}

export interface LocateChaseResult {
  chainMutes?: number[];
  stoppedByPat0?: boolean;
  tempoBpm?: number | null;
  messages: ChasedMessage[];
  programs: Record<string, number>;
  volumes: Record<string, number>;
}

export interface ThruOutput {
  port: number;
  bytes: number[];
}

export interface ThruProcessResult {
  recordable: boolean;
  /** The recorder cut the remaining events of its current Cycle pass. */
  cycleCut?: boolean;
  /** Number of held attacks closed by this cut. */
  cycleReleases?: number;
  /** Input after realtime Transform, before track overrides. */
  transformed?: number[][];
  thru: ThruOutput[];
  control: "keyRemote" | "keyRelease" | "dropControl" | null;
  controlValue?: number;
}

export interface RecordCommitResult {
  groupsSaved?: boolean;
  thinnedEvents?: number;
  committedSlot: number;
  undoSaved: boolean;
  eventsWritten: number;
}

export interface StepInputState {
  active: boolean;
  cursorTick: number;
  cursorFileTick: number;
  stepFileTicks: number;
  gateFileTicks: number;
  stepTicks: number;
  gateTicks: number;
  pendingRestTicks: number;
  heldChordCount: number;
  suppressNextAdvance: boolean;
}

// ── Loop 8: Sync Reference (Slot 5 / .REF), Tempo Transform & Tap Tempo ──

/** Timecode positions are absolute. Each complete forward packet
 * grants a two-frame window of playback, in 192-PPQN view ticks. */
export interface TimecodeWindow {
  delay: number;
  endPhase: number;
  tick: number;
  through: number;
  seconds: number;
  bpm: number;
}

export interface TimecodeReading {
  step?: 1 | 2;
  edge?: number;
  speed?: number;
  fpsCode: number;
  frame: number;
  direction: -1 | 0 | 1;
  window?: TimecodeWindow | null;
  issue?: "reference" | "rate" | "range" | null;
}

export interface LtcReading extends TimecodeReading {
  step: 1;
  edge: number;
  speed: number;
}

export interface RefTrackHeader {
  fpsCode: number;
  name: string;
}

export interface TempoEvent {
  tick: number;
  tempo10000: number;
  smpteSubframes?: number | null;
  legacy6byte: boolean;
  quant: number;
}

export interface RefTrackData {
  header: RefTrackHeader;
  events: TempoEvent[];
}

export type TempoTransformOp =
  | { op: "scalePercent"; factor10000: number }
  | { op: "offset"; delta10000: number }
  | {
      op: "linearRampByTick";
      startTick: number;
      endTick: number;
      start10000: number;
      end10000: number;
    }
  | { op: "linearRampByEvent"; start10000: number; step10000: number }
  | { op: "setConstant"; tempo10000: number };

export interface TempoInterpreterConfig {
  active: boolean;
  windowDisabled: boolean;
  windowTicks: number;
  tapStepTicks: number;
  tapStepIndex: number;
  responseShift: number;
  maxStepBpm100: number;
  tapClickSound: boolean;
  adjustClickSound: boolean;
  ctrlFlag: boolean;
  audioTriggerAlways: boolean;
  humanTouchSync: boolean;
  preTapCount: number;
  debounceTicks: number;
  recordTempo: boolean;
  smoothNoSnap: boolean;
  midiTriggerChannel: number;
  midiInputLastChannel: number;
  midiNote: number;
  midiVelocity: number;
}

export interface TapTempoResult {
  bpm100?: number | null;
  snappedTick?: number | null;
  commandTick?: number | null;
  startPlayback: boolean;
  preTapsRemaining: number;
}

// ── Loop 9: Score Print/Page Layout, Fonts, Staff Styles & Single-Note Attrs ──

export interface ScoreFontSlot {
  filename: string;
  padByte: number;
  /** A named slot with the original skip bit clear. */
  active: boolean;
}

export interface ScoreFonts {
  directory: string;
  slots: ScoreFontSlot[];
}

export type FontScale =
  | "scale1To1"
  | "scale3To2"
  | "scale2To1"
  | "scale2To3"
  | "scale1To2";

export interface ScoreFontStyleEntry {
  fontSlots: [number, number, number];
  scales: [FontScale, FontScale, FontScale];
}

export interface ScoreFontStyles {
  styles: ScoreFontStyleEntry[];
  textStyleA: [number, number, number, number, number];
  globalFlag: boolean;
  textStyleB: [number, number, number, number];
  reserved?: number[];
}

export type ScoreRepeatScope =
  | "none"
  | "firstPage"
  | "firstStave"
  | "allStaves";

export type PageNumberAlign = "center" | "leftRight" | "left" | "right";

export type PrinterType =
  | "pin8Or9"
  | "pin24"
  | "single"
  | "laser"
  | "imgFile"
  | "pin48";

export interface ImgPrinter {
  width: number;
  height: number;
  dpi: 72 | 180 | 300;
  pixelWord: number;
  /** Only a parallel printer can use different horizontal and vertical pitches. */
  pixelHeight?: number;
  pitch?: readonly [number, number];
}

export interface PagePrinter {
  width: number;
  height: number;
  /** Score spacing tier, independent of the output pitch. */
  dpi: ImgPrinter["dpi"];
  pitch?: readonly [number, number] | null;
  bandRows: number;
  draft?: { passes: number; trim: boolean };
  feedRows?: number;
  /** 3.21 pauses for the next sheet after a form feed. */
  manualFeed?: boolean;
  canCompare: boolean;
}

export interface PrintPageLayout {
  rangeStart: number;
  rangeEnd: number;
  flag3e8: boolean;
  flag3e9: boolean;
  pageNumbersOn: boolean;
  printKey: ScoreRepeatScope;
  migratedV3: boolean;
  pageNumAlign: PageNumberAlign;
  barNumberStep: number;
  barNumberOffset: number;
  marginA: number;
  flag3efBit0On: boolean;
  flag3efBit1: boolean;
  barsOrSize3ef: number;
  flag3efBit6: boolean;
  marginB: number;
  pageNumberOffset: number;
  barNumbersOn: boolean;
  printSignature: ScoreRepeatScope;
  printClef: ScoreRepeatScope;
  printerAdaptationName: string;
  printerType: PrinterType | null;
  readonly imgPrinter?: ImgPrinter;
  readonly pagePrinter?: PagePrinter;
}

export interface PrinterAdaptation {
  name: string;
  width: number;
  length: number;
  printerType: PrinterType;
  widthLowHighByte: boolean;
  horRepeat: number;
  skipTwoSteps: boolean;
  reverseDots: boolean;
  version: number;
  microFeeds: number;
  singlePaper: boolean;
  speeder: boolean;
  fixedFont: number;
  startPrint: number[];
  startPage: number[];
  startLine: number[];
  endLine: number[];
  endPage: number[];
  exitPrint: number[];
  slmCopy: number;
  slmDev: number;
  slmFmt: number;
}

export type StemDirection = "auto" | "up" | "down" | "hide";

export interface PolyVoiceConfig {
  channel: number;
  stemDir: StemDirection;
  showRests: boolean;
  enabled: boolean;
}

export interface TrackStaffStyle {
  drumStaff: boolean;
  /** One horizontal line on each staff. */
  flag0bBit5: boolean;
  splitPointMidi: number;
  splitEnabled: boolean;
  upperGap?: number;
  lowerGap?: number;
  upperClef: number;
  lowerClef: number;
  upperKey: number;
  upperMinor: boolean;
  lowerKey: number;
  lowerMinor: boolean;
  displayQuantize: number;
  interpretation: boolean;
  /** Staff REST correction. Per-voice showRests controls visibility. */
  showRests: boolean;
  noOverlap: boolean;
  upperTranspose: number;
  lowerTranspose: number;
  voices: [PolyVoiceConfig, PolyVoiceConfig, PolyVoiceConfig, PolyVoiceConfig];
  raw25: number;
}

export type BeamMode = "auto" | "beamOn" | "breakBeam";

export interface SingleNoteAttributes {
  enharmonicShift: number | null;
  courtesyFlag: boolean;
  ntupletDir: StemDirection;
  independentNote: boolean;
  notehead: number;
  miniatureSize: boolean;
  tieDir: number;
  velArticulation: number;
  gateArticulation: number;
  beamMode: BeamMode;
  stemDir: StemDirection;
  syncopation: boolean;
  disableInterpretation: boolean;
  xOffset: number | null;
  accidentalDistance: number;
  ntupletEnabled: boolean;
  ntupletCount: number;
  ntupletBaseDur: number;
  e2Hi?: number;
  e3Hi?: number;
}

// ── Loop 10: RMG, Hyper Edit, Load Setup & SysEx Editor ──

export interface Fader {
  /** MIDI status nibble. 7 selects P_USER 5–12. */
  status: 7 | 10 | 11 | 12 | 13 | 14;
  channel: number;
  number: number;
}

export interface FaderMove {
  fader: Fader;
  fileTick: number;
  value: number;
}

/** BIOS keyboard identity, including which Shift key was held. */
export interface AtariKey {
  modifiers: number;
  scan: number;
  ascii: number;
}

export type MacroAction =
  | { type: "key"; key: AtariKey }
  | { type: "pointer"; x: number; y: number; buttons: number; modifiers: number }
  | { type: "wait"; count: number };

export interface KeyboardMacro {
  trigger: AtariKey;
  actions: MacroAction[];
}

export interface MacroBank {
  revision: string;
  entries: KeyboardMacro[];
  used: number;
  capacity: number;
}

export interface FaderTrack {
  revision: string;
  fileTickScale: number;
  loopFileTicks: number;
  port: number;
  forcedChannel: number;
  occupied: boolean;
  moves: FaderMove[];
}

export interface FaderEdit {
  revision: string;
  quantizeMode?: number;
  previewed?: boolean;
  port: number;
  moves: FaderMove[];
  erase: Fader[];
}

export interface FaderResult {
  recorded: number;
  removed: number;
}

export interface RmgTemplate {
  status: number;
  body: number[];
  switchMode: boolean;
  minOrOff: number;
  maxOrOn: number;
}

export interface RmgBank {
  templates: RmgTemplate[];
  title: string;
  groupLinkMask: number;
}

export interface RmgSnapshot {
  values: (number | null)[];
}

export interface RmgConfig {
  banks: RmgBank[];
  snapshots: RmgSnapshot[];
}

export interface HyperLane {
  statusChannel: number;
  data1: number;
  quantizeIdx: number;
  hhatChoke: boolean;
  delay: number;
  length: number;
  name: string;
  pad4: number;
}

export interface HyperSet {
  topLane: number;
  zoomIdx: number;
  laneHeight: number;
  penWidth: number;
  gridLines: boolean;
  barFill: boolean;
  autoInsert: boolean;
  fixedVelocity: boolean;
  allChannels: boolean;
  lockScore: boolean;
  lanes: HyperLane[];
}

export interface HyperHit {
  eventIndex: number;
  fileTick: number;
  value: number;
  key: number;
  channel: number;
}

export interface HyperSnapshot {
  sourceSlot: number;
  setIndex: number;
  set: HyperSet;
  fileTickScale: number;
  zoom: number[];
  grids: number[];
  revision: string;
  lanes: HyperHit[][];
  canUndo: boolean;
}

export interface HyperPointer {
  fileTick: number;
  value: number;
}

export type HyperEdit =
  | {
      kind: "stroke";
      lane: number;
      points: HyperPointer[];
      erase: boolean;
      force: boolean;
      alt: boolean;
      start: number;
      fixed: number;
    }
  | { kind: "offset"; lane: number; delta: number }
  | { kind: "groove"; lane: number; groove: number }
  | { kind: "clean"; lane: number }
  | { kind: "copy"; lane: number; to: number }
  | { kind: "convert"; lane: number; statusChannel: number; data1: number }
  | { kind: "convertSet"; target: number };

export interface HyperPreview {
  snapshot: HyperSnapshot;
  trackChanged: boolean;
  setChanged: boolean;
  eventsBefore: number;
  eventsAfter: number;
  openNotes: number;
  unmatchedReleases: number;
}

export interface LoadSetupFlags {
  instrumentNames: boolean;
  transformPresets: boolean;
  rmgTemplates: boolean;
  universalMaps: boolean;
  drumMap: boolean;
  notepad: boolean;
  rmgSnapshots: boolean;
  hyperEditSets: boolean;
  scoreFontsAndStyles: boolean;
  adaptiveGrooves: boolean;
  extendedSetup: boolean;
}

export interface SysExMessage {
  tick: number;
  data: number[];
  /** Final record marker, also true for a lone lead. See AtariDumpStep
   * for the actual on-wire F7 and continuation rules. */
  hasEox: boolean;
  /** Unusual six-byte extension packing. Counts exclude the lead. */
  storage?: {
    records: number;
    earlyMarkers: number;
    shortBlocks: number;
    masked: number;
    padding: number;
    invalid?: [record: number, count: number] | null;
  };
  manufacturer: string | null;
}

export type SysExHandshake =
  | { kind: "ignoreBytes"; count: number }
  | { kind: "waitEox"; timeoutUnits: number }
  | { kind: "waitBytesContinue"; count: number }
  | { kind: "waitBytesRestart"; count: number };

export interface PacketRecoveryReport {
  source: "backup" | "undo" | "checksum" | "capture";
  revision: string;
  invalid: number;
  ambiguous: number;
  unmatched: number;
  examples: {
    eventIndex: number;
    block: number;
    stored: number;
    choices: number[];
  }[];
}

export type BulkDumpStep =
  | { step: "packet"; eventIndex: number; message: SysExMessage }
  | {
      step: "handshake";
      eventIndex: number;
      tick: number;
      handshake: SysExHandshake;
      /** P_USER 126 or 127 with the eighth bit set in the event list. */
      storedValue?: number;
    };

/** Metadata for the offline 3.21 transfer check. Never a send command. */
export type AtariDumpStep = {
  eventIndex: number;
  tick: number;
  /** When the original treated the end marker as data. Offline only. */
  endData?: [number, number];
  action:
    | { kind: "payload"; start: boolean; end: boolean; short: boolean }
    | { kind: "bytes"; count: number; restart: boolean; trailingEox: boolean; readsEnd: boolean }
    | { kind: "eox"; budget: number }
    | { kind: "ignore"; count: number }
    | { kind: "skipped" };
};

export interface SysExStream {
  eventIndex: number;
  lastEventIndex: number;
  waits: [number, number][];
  tick: number;
  bytes: number[];
}

/** One track, header tempo and the ST's built-in port. DIN time is the
 * minimum wire time. Lag uses raw file ticks, not the 192 PPQN view. */
export interface SysExTiming {
  bytes: number;
  dinMs: number;
  bpm: number;
  ppqn: number;
  lagLimit: number;
  peakLag?: number;
  risk: "low" | "nearLimit" | "likely" | "waitForReply";
  songPosition?: number;
  watchdog?: "possible" | "likely";
}

/** Values use raw file ticks relative to bar one. */
export interface OpeningPacket {
  tick: number;
  bytes: number;
  /** Bytes on the same cable since the preceding packet ended. */
  between?: number;
}
export interface OpeningTiming {
  packets: number;
  bytes: number;
  liveTick: number;
  peakLag: number;
  risk: SysExTiming["risk"];
  songPosition?: number;
  alternatePosition?: number;
  watchdog?: SysExTiming["watchdog"];
}

// ── Loop 12: Batch Score Metadata, Groove Design & MIDI Mixer ──

export type NoteMarkKind = "accent" | "gate" | "fermata" | "hand" | "spelling";
export interface NoteMark {
  kind: NoteMarkKind;
  /** One-based variant in the selected family. Zero removes a sign. */
  value: number;
}
export type NoteMarkTarget = Pick<ScoreNoteMeta, "eventIndex" | "fileTick" | "pitch" | "channel" | "velocity">;
export interface ScoreNoteMeta {
  /** Written duration before display quantization when MIDI Meaning shortens a note. */
  writtenEndFileTick?: number;
  fileTick: number;
  endFileTick?: number;
  /** Transposed pitch, processed velocity and output channel. Omitted when filtered. */
  played?: [number, number, number];
  eventIndex: number;
  tick: number;
  pitch: number;
  velocity: number;
  channel: number;
  attrs: SingleNoteAttributes;
}

/** A new palette mark at a score position in 192-PPQN view ticks. */
export interface NewScoreSymbol {
  /** Chord and grid enharmonic code. 0 automatic, 1..5 for −2..+2. */
  spelling?: number;
  /** Guitar strings E A D G B e. 0 empty, 1 open, 2 muted, 3..7 frets 1..5. */
  fingering?: number[];
  subtype: number;
  tick: number;
  value: number;
  channel?: number;
  text?: string | null;
  lengthTicks?: number;
  kind?: number;
  xOffset?: number;
  yOffset?: number;
  x2Offset?: number;
  y2Offset?: number;
  fontStyle?: number;
  textPosition?: number;
}

export interface ScoreSymbolEdit {
  originalSpelling?: number;
  spelling?: number;
  originalFingering?: number[];
  /** Guitar strings E A D G B e. 0 empty, 1 open, 2 muted, 3..7 frets 1..5. */
  fingering?: number[];
  index: number;
  subtype: number;
  originalFileTick: number;
  originalValue: number;
  global?: boolean;
  delete?: boolean;
  fileTick?: number;
  lengthFileTicks?: number;
  channel?: number;
  value?: number;
  text?: string;
  fontStyle?: number;
  originalFontStyle?: number;
  textPosition?: number;
  originalTextPosition?: number;
  offset?: [number, number];
  endOffset?: [number, number];
  kind?: number;
}

export interface ScoreLine {
  fileTick: number;
  bars: number;
}

export type ScoreFormatEdit =
  | { kind: "set"; fullScore: boolean; lines: ScoreLine[]; remove?: number[]; reflowFrom?: number }
  | { kind: "undo" };

export interface StaffChange {
  slot: number;
  revision: string;
  upperGap?: number;
  lowerGap?: number;
  flags?: number;
  interpretation?: boolean;
  restCorrection?: boolean;
}

export interface TrackScoreMetadata {
  /** The layout belongs to this physical slot even on a ghost track. */
  styleRevision?: string;
  revision?: string;
  canUndo?: boolean;
  repeats?: NotationSymbol[];
  drumMap?: DrumMapData | null;
  loopFileTicks: number;
  displayGrids: number[];
  activeVoices: number[];
  staffStyle?: TrackStaffStyle | null;
  notes: ScoreNoteMeta[];
}

export interface UserGrooveEntry {
  pattern: number;
  track: number;
  dynamic: number;
  range: number;
  strength: number;
}

export interface GrooveRisk {
  firstTick: number;
  extensions: number;
  mayStall: boolean;
  loopTicks?: number;
  notes: number;
  freePattern?: number;
}

export interface AdaptiveGrooveSet {
  cand: number[];
  len: number[];
  weight: number[];
  minHits: number[];
  range: number[];
  outQuant: number[];
  bonus: number;
  flag: number;
  name: string;
  tailByte: number;
}

export type TimingScope = "track" | "pattern" | "channel" | "song";
export type TimingEdit =
  | {kind:"fix"}
  | {kind: "quantize"; index: number; mode: number; range: number; strength: number}
  | {kind: "adaptive"; index: number; set: AdaptiveGrooveSet}
  | {kind: "groove"; index: number; template?: UserGrooveEntry}
  | {kind: "dynamic"; index: number; template: UserGrooveEntry}
  | {kind: "humanize"; amount: number; seed: number};

export type TimingAttack = [fileTick: number, key: number, channel: number, velocity: number];
export interface SavedTake {
  name: string;
  muted: boolean;
  events: number;
  offsets: number;
  attacks: TimingAttack[];
}
export type TakeCommand =
  | { kind: "quantize"; index: number; mode: number }
  | { kind: "adaptive"; index: number; interrupted: boolean }
  | { kind: "groove" | "dynamic"; index: number }
  | { kind: "fix" };
export interface TakeTrials {
  tried: number;
  matches: TakeCommand[];
}
export interface SavedTakeComparison {
  slot: number;
  revision: string;
  ppq: number;
  current: SavedTake;
  saved: SavedTake;
  replay?: { toCurrent: TakeTrials; toSaved: TakeTrials };
  timing: "available" | "offsetsOnly" | "same" | "differentEvents" | "unavailable";
  /** Minimum number of Note On velocities that differ between matching parts. */
  velocityChanges?: number;
}
export type TimingChange = [
  sourceIndex: number, status: number, key: number, channel: number,
  oldTick: number, newTick: number, oldValue: number, newValue: number,
];
export interface EventCounts {
  attacks: number;
  releases: number;
  other: number;
}
export interface OffsetTrial {
  mode: number;
  changed: EventCounts;
  largest?: [sourceIndex: number, currentTick: number, resultTick: number];
  remaining: number;
  matching?: number;
}
export interface TimingMemory {
  stored: EventCounts;
  back?: OffsetTrial;
  choices: OffsetTrial[];
  /** Modes that recreate the complete track from their own Off preview. */
  gridReplay?: { index: number; matches: number[] };
  /** Signed file ticks for each attack in before, under one independent grid pass. */
  attackTicks?: { off: number; candidates: number[] }[];
  undoAttacks?: number;
  matchingNow?: number;
}
export interface TimingPreview {
  memory?: TimingMemory;
  lastTick?: boolean;
  /** Per attack in before. [0,0] means no input under the selected Dynamic command. */
  velocityInputs?: [number, number][];
  fixed?: number;
  group?: {
    targets: {slot:number; name:string; linked:boolean; muted:boolean; changes:number}[];
    emptyDefault:boolean;
    noteSlots?: number[];
    damaged:number;
  };
  changes: TimingChange[];
  revision: string;
  ppq: number;
  before: TimingAttack[];
  after: TimingAttack[];
  adaptive?: {chosen: number[]; irregularFileTick?: number};
}

export type MidiMixerEvent =
  | { kind: "trackLoop" }
  | { kind: "level"; index: number; level: number }
  | { kind: "flag"; index: number; flagType: number; on: boolean };

export interface TrackMidiMixerEvent {
  eventIndex: number;
  tick: number;
  event: MidiMixerEvent;
}

/** Bar, beat and tick of a song position through the signature changes. */
export function songPosition(
  signatures: SignatureChange[] | undefined,
  tick: number,
): SongPosition {
  let sig = signatures?.[0];
  for (const s of signatures ?? []) if (s.tick <= tick) sig = s;
  if (!sig) return ticksToPosition(tick);
  const rel = Math.max(0, tick - sig.tick);
  const beatTicks = sig.barTicks / sig.numerator;
  const inBar = rel % sig.barTicks;
  return {
    bar: sig.bar + Math.floor(rel / sig.barTicks),
    beat: Math.floor(inBar / beatTicks),
    tick: Math.floor(inBar % beatTicks),
    totalTicks: tick,
  };
}

/** Browser-local GDOS font. The .SON stores its slot name, never these bytes. */
export interface GdosFont {
  name: string;
  points: number;
  baseline: number;
  bottom: number;
  leftOffset: number;
  rightOffset: number;
  thicken: number;
  underline: number;
  lighten: number;
  skew: number;
  monospaced: boolean;
  height: number;
  stride: number;
  first: number;
  characters: string;
  offsets: number[];
  advances: number[];
  pixels: Uint8Array;
}

/** Soft Link filter & SysEx Thru (`CR3 0x8c`, `hdr 0x05D bit 0` & `0x05E`). */
export interface SoftLinkSettings {
  sysexThru: boolean;
  eventFilter: number;
}

/** 99-pattern occupancy & Arrange chain summary (`Options -> Pattern Overview`, `C:0x3acf6`). */
export interface PatternOverviewEntry {
  pattern: number;
  name: string;
  nonEmpty: boolean;
  trackCount: number;
  /** Bitmask: `0x01=A, 0x02=B, 0x04=C, 0x08=D`. */
  arrangeChains: number;
}

export type SendMidiCommandName =
  | "resetControls"
  | "omniOffPoly"
  | "omniOnPoly"
  | "maxVolume";
