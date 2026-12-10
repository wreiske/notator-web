/**
 * App-facing song data produced by the Rust/WASM library
 * (crates/son-parser, `view::build_song_data`).
 *
 * Ticks are relative to the start of bar 1 and always 192 per quarter note.
 * The file itself is held by a `SonDocument` (see wasm-adapter.ts); these
 * objects are a read-only view of it and are rebuilt after every edit.
 */

export interface TempoChange {
  /** Absolute song position in ticks */
  tick: number;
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
  /**
   * `events` as Notator plays them: the track's event filters, note range,
   * transpose, compress and velocity applied. Mute, delay and loop are applied
   * by the library's `rowTracks` / `patternTracks`.
   */
  played: TrackEvent[];
  /**
   * Played events stored before bar 1 of the pattern; `tick` is the distance
   * before bar 1. They sound only when the pattern starts early (upbeat).
   */
  leadIn: TrackEvent[];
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
  /**
   * Pattern tick that falls on the start of the row: 0 if the pattern starts
   * with this row, positive if the chain has been playing it since an earlier
   * row, negative while an upbeat is still running.
   */
  offsetTicks: number;
  /** Bit n set = track n+1 of the pattern is muted in this entry */
  muteMask: number;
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
  name: string;
  /** Pattern numbers in chains a-d (0 = stopped) */
  columns: { a: number; b: number; c: number; d: number };
  /** Every chain sounding during this row, chain a first */
  chains: ChainPlay[];
}

export interface SongData {
  /** Tracks of the active pattern */
  tracks: Track[];
  /** `patterns[n]` is pattern number n */
  patterns: Pattern[];
  activePatternIndex: number;
  arrangement: ArrangementEntry[];
  ticksPerBeat: number;
  ticksPerMeasure: number;
  totalTicks: number;
  /** Names of channels 1-16 on port A */
  instrumentNames: string[];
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
  /** File slot currently saved in Notator's Undo slot (slot 2), 0 if none */
  undoSlot?: number;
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
  | SysExEvent;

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
}

/** A note as the editor hands it back for saving (view ticks). */
export interface EditedNote {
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
  /** True when the next row carries this chain on with the same pattern */
  continues: boolean;
  events: TrackEvent[];
  /** Output MIDI channel (0-15) for each event in `events` (preserves original channels) */
  eventChannels?: number[];
}

/** Where the playback engine gets what a row or a pattern plays. */
export interface PlaySource {
  rowTracks(row: number): PlayTrack[];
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
  /** Status nibble: 8/9 note, 10 poly pressure, 11 control, 12 program,
   *  13 channel pressure, 14 pitch wheel, 15 SysEx, 7 pseudo event, 4 loop */
  status: number;
  kind: string;
  data1: number;
  data2: number;
  channel: number;
  extRecords: number;
  text: string | null;
  editable: boolean;
  /** Note-on or note-off: only a note-on's velocity is editable here */
  note: boolean;
}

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
  /** Ticks of the pattern played before its bar 1 */
  upbeatTicks: number;
  name: string;
}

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
  /** Index of the event in its track's event list (for editing). */
  index: number;
  /** P_USER subtype 56-75. */
  subtype: number;
  tick: number;
  kind: string;
  text: string | null;
  value: number;
  lengthTicks: number;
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
