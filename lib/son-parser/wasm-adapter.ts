/**
 * Access to the Rust/WASM .SON library.
 *
 * `openSonDocument` parses a file into a `SonDocument`, which owns the file's
 * contents. The UI reads it through `songData()`, edits it through the
 * methods below, and saves with `toBytes()`, which returns a complete .SON
 * file. An unedited document serialises to exactly the bytes it was opened
 * from.
 */

import type { CycleUpdate } from "../playback/cycle-timing";
import type {
  AdaptiveGrooveSet,
  ArrangeEntryEdit,
  ArrangementSnapshot,
  ArrangementWrite,
  ArrToPattOptions,
  AtariDumpStep,
  AtariInterruptEnding,
  AtariInterruptSchedule,
  BulkDumpStep,
  PacketRecoveryReport,
  ChannelConfig,
  DawMidiExportOptions,
  DawMidiExportReport,
  DrumMapData,
  EditedNote,
  EventChange,
  EventEdit,
  EventInfo,
  EventSnapshot,
  FittimeState,
  GlobalScoreParams,
  HyperSet,
  HyperSnapshot,
  HyperPreview,
  HyperEdit,
  HyperTrackState,
  InputHandling,
  LoadPatReport,
  LoadSetupFlags,
  LocateChaseResult,
  MidiImportReport,
  MidiMeaning,
  MidiMixerEvent,
  MultiTransformOptions,
  TransformBank,
  TransformEdit,
  TransformHistory,
  TransformPreview,
  NoteAttrParams,
  NewScoreSymbol,
  ScoreSymbolEdit,
  ScoreFormatEdit,
  StaffChange,
  NotepadData,
  HeldKey,
  PatternOverviewEntry,
  PlayAlgorithm,
  PlaySource,
  PlayTrack,
  PrinterAdaptation,
  PrintPageLayout,
  ProcessDataParams,
  RecordCommitResult,
  RefTrackData,
  RefTrackHeader,
  FaderMove,
  AtariKey,
  MacroBank,
  FaderTrack,
  FaderEdit,
  FaderResult,
  RmgConfig,
  RmgTemplate,
  RollNote,
  RollSnapshot,
  BatchEdit,
  BatchPreview,
  TimingEdit,
  TimingScope,
  TimingPreview,
  ScheduledEvent,
  ScoreFonts,
  ScoreFontStyles,
  ScoreVerticalSpacing,
  SegmentCopyOptions,
  SendMidiCommandName,
  NoteMark,
  NoteMarkTarget,
  SingleNoteAttributes,
  SoftLinkSettings,
  SongData,
  SignatureChange,
  SongFlags,
  StepInputState,
  SysExHandshake,
  SysExStream,
  SysExTiming,
  OpeningPacket,
  OpeningTiming,
  TapTempoResult,
  TempoChange,
  TempoInterpreterConfig,
  TimecodeReading,
  TimecodeWindow,
  LtcReading,
  TempoTransformOp,
  ThruOutput,
  ThruProcessResult,
  Track,
  TrackDisplayParams,
  TrackMidiMixerEvent,
  TrackParams,
  TrackScoreMetadata,
  TrackStaffStyle,
  Transport,
  CycleTiming,
  UnitorLearnAnchor,
  UnitorLearnMode,
  UpgradeReport,
  UserGrooveEntry,
  GrooveRisk,
  SavedTakeComparison,
} from "./types";

type WasmModule = typeof import("@/lib/son-parser-wasm/son_parser");

let wasmModule: Promise<WasmModule> | null = null;

function loadWasm(): Promise<WasmModule> {
  if (!wasmModule) {
    wasmModule = (async () => {
      const mod = await import("@/lib/son-parser-wasm/son_parser");
      await mod.default();
      return mod;
    })();
    // Allow a retry after a failed load.
    wasmModule.catch(() => {
      wasmModule = null;
    });
  }
  return wasmModule;
}

export interface LocatorRange { left: number; right: number }
export interface MuteGroup { low: number; high: number }
export interface PerformanceMemories {
  locators: (LocatorRange | undefined)[];
  groups: MuteGroup[];
}

/** An open .SON file. Patterns are addressed by number (0-99), tracks 0-15. */
export interface SonDocument extends PlaySource {
  heldBefore(row: number | undefined, pattern: number, fileTick: number, sourceSlot: number): HeldKey[];
  nonNoteRevision(pattern: number, track: number): [number, string] | undefined;
  cycleTiming(left: number, right: number): CycleTiming;
  interruptEnding(input: AtariInterruptSchedule): AtariInterruptEnding;
  openRowTracks(fromFileTick: number, fileCount: number): PlayTrack[];
  openPatternTracks(pattern: number, fromFileTick: number, fileCount: number): PlayTrack[];
  mergePatternTracks(pattern: number, algo: PlayAlgorithm): ScheduledEvent[];
  openTempoMap(pattern: number | undefined, fromFileTick: number, fileCount: number): TempoChange[];
  /** Current contents as app-facing song data. */
  songData(): SongData;
  /** Player view. Treat tracks as immutable. Unchanged tracks share references across reads. */
  playerSong(): SongData;
  /** Serialise to .SON file bytes. */
  toBytes(): Uint8Array;
  /** Build a separate file from a damaged slot's readable channel events. */
  repairedTrackCopy(pattern:number, track:number): Uint8Array;
  /**
   * Replace the notes of a track. Unchanged notes keep their original bytes,
   * edited notes keep everything but the edited fields, and non-note events
   * are left alone. Creates the track if it does not exist.
   */
  setTrackNotes(
    pattern: number,
    track: number,
    notes: EditedNote[],
  ): { kept: number; changed: number; deleted: number; inserted: number };
  pianoRoll(pattern: number, track: number): RollSnapshot;
  applyPianoRoll(
    pattern: number,
    track: number,
    origin: Pick<RollSnapshot, "sourceSlot" | "revision">,
    notes: RollNote[],
  ): { kept: number; changed: number; deleted: number; inserted: number };
  /** Every event of a track, notes and everything else, in file order. */
  eventList(pattern: number, track: number): EventInfo[];
  eventSnapshot(pattern: number, track: number): EventSnapshot;
  applyEventEdit(pattern: number, track: number, snapshot: EventSnapshot, edit: EventEdit): number;
  /** Returns the event's new index. Throws if it cannot be edited. */
  updateEvent(
    pattern: number,
    track: number,
    index: number,
    change: EventChange,
  ): number;
  /** Insert a plain event (status 7-14). Returns its index. */
  insertEvent(
    pattern: number,
    track: number,
    status: number,
    tick: number,
    data1: number,
    data2: number,
    channel: number,
  ): number;
  deleteEvent(pattern: number, track: number, index: number): boolean;
  /** False if the song has no setup block to hold pattern names. */
  renamePattern(pattern: number, name: string): boolean;
  createTrack(pattern: number, track: number): boolean;
  renameTrack(pattern: number, track: number, name: string): void;
  /** All parameters except the loop length, which is `setTrackLoop`. */
  setTrackParams(pattern: number, track: number, params: TrackParams): void;
  /**
   * QUANTIZE: 0-9 = 1/4 .. 1/96, 10 = off (original positions come back),
   * 11-18 = the song's Adaptive Groove sets.
   * Moves notes and writes the program's limited displacement memory.
   */
  quantizeTrack(
    pattern: number,
    track: number,
    index: number,
    /** 0 Musical I, 1 Musical II (default), 2 Capture, 3 On & Off, 4 On, 5 All */
    mode?: number,
  ): boolean;
  /**
   * Note lengths. op: 0 quantize, 1 quantize with minimum, 2 minimum,
   * 3 maximum, 4 fixed, 5 add, 6 subtract; ticks at 192 per quarter note.
   */
  lengthTrack(
    pattern: number,
    track: number,
    op: number,
    ticks: number,
  ): boolean;
  /** Move each note at random by up to ticks / 2 either way. */
  humanizeTrack(pattern: number, track: number, ticks: number): boolean;
  /** Run a Functions-menu operation; false when the track is empty. */
  trackFunction(
    pattern: number,
    track: number,
    name: string,
    arg?: number,
  ): boolean;
  /** Apply a user groove's DYNAMIC to velocities; notes changed, -1 if not a user groove. */
  dynamicTrack(pattern: number, track: number, groove: number): number;
  /** GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none. */
  grooveTrack(pattern: number, track: number, groove: number): boolean;
  changeMeter(tick: number, numerator: number, denominator: number): boolean;
  placeScoreSymbol(pattern: number, track: number, symbol: NewScoreSymbol, written?: boolean): number;
  editScoreSymbol(pattern: number, track: number, symbol: ScoreSymbolEdit): number;
  applyStaffChanges(changes: StaffChange[]): boolean;
  applyScoreFormat(pattern: number, track: number, revision: string, edit: ScoreFormatEdit): boolean;
  /** Create a score symbol (P_USER 58-75); returns its event index or -1. */
  addSymbol(
    pattern: number,
    track: number,
    subtype: number,
    tick: number,
    value: number,
    channel: number,
    text: string | null,
    lengthTicks: number,
    kind: number,
  ): number;
  /** Replace a symbol's text; empty text deletes Text, Chord and Lyrics. */
  setSymbolText(
    pattern: number,
    track: number,
    index: number,
    text: string,
  ): boolean;
  setSymbolValue(
    pattern: number,
    track: number,
    index: number,
    value: number,
  ): boolean;
  /** Returns the symbol's new index, or -1. */
  moveSymbol(
    pattern: number,
    track: number,
    index: number,
    tick: number,
  ): number;
  deleteSymbol(pattern: number, track: number, index: number): boolean;
  /** Loop length in quarter notes, 0 = no loop. */
  setTrackLoop(pattern: number, track: number, beats: number): boolean;
  /** Returns the copy's index in the target pattern, or -1 if it is full. */
  copyTrackToPattern(pattern: number, track: number, target: number): number;
  copyTrackToClipboard(pattern: number, track: number): boolean;
  /** Replace a track with the clipboard's. */
  pasteTrack(pattern: number, track: number): boolean;
  /** The arrangement as stored: all chains mixed, in file order. */
  arrangeEntries(): ArrangeEntryEdit[];
  arrangementSnapshot(): ArrangementSnapshot;
  applyArrangement(revision: string, writes: ArrangementWrite[]): (number | undefined)[];
  undoArrangement(revision: string): void;
  insertArrangeEntry(entry: ArrangeEntryEdit): number;
  updateArrangeEntry(index: number, entry: ArrangeEntryEdit): number;
  deleteArrangeEntry(index: number): boolean;
  previewTimeSignature(numerator: number, denominator: number): SignatureChange[] | null;
  setTimeSignature(numerator: number, denominator: number): boolean;
  setTransport(transport: Transport): void;
  inspectPattern(pattern: number): boolean;
  patternMuteSource(row: number, chain?: number): void;
  performanceMemories(): PerformanceMemories;
  locatorMemory(key: number, store: boolean): LocatorRange;
  muteGroup(key: number, store: boolean, index: number, revision: string): boolean;
  /** Set `.SON` header `0x324` (`ARRANGE ON` vs Pattern mode). */
  setArrangeMode(enabled: boolean): void;
  /** Channel labels on ports A–F. A missing field is unavailable on this file version. */
  channelNames(port?: number): (string | undefined)[];
  setChannelName(channel: number, name: string, port?: number): boolean;
  /** Export with optional GM routes and pinned programs indexed by source channel. */
  exportMidi(
    name: string,
    channels?: ChannelConfig,
    programOverrides?: number[],
  ): Uint8Array;
  /** DAW/Reason-ready Standard MIDI File export with smart GM mapping, arrangement/loop expansion, markers and clean note pairing. */
  exportDawMidi(
    name: string,
    channels?: ChannelConfig,
    programOverrides?: number[],
    options?: DawMidiExportOptions,
  ): Uint8Array;
  /** Same as `exportDawMidi`, returning diagnostics and per-track summaries alongside the `.mid` bytes. */
  exportDawMidiReport(
    name: string,
    channels?: ChannelConfig,
    programOverrides?: number[],
    options?: DawMidiExportOptions,
  ): DawMidiExportReport;
  /** Original MIDI per port. Zero selects the arrangement, 1–99 a pattern. */
  exportPortsMidi(name: string, pattern: number): Uint8Array;
  exportHr16Midi(index: number, slot: number, song: boolean, number: number): Uint8Array;
  /** One track as it plays in its pattern; empty when it plays nothing. */
  exportTrackMidi(pattern: number, track: number, name: string): Uint8Array;
  /** Returns the track's index in the target pattern, or -1 if it is full. */
  moveTrackToPattern(pattern: number, track: number, target: number): number;
  deleteTrack(pattern: number, track: number): boolean;
  setTempo(bpm: number): void;
  tempo(): number;
  /** Bring the song to the form Notator SL 3.21 gives it on load. */
  upgradeTo321(): UpgradeReport;
  upgradeResetsChannelNames(): boolean;
  /** Notator 3.21 Track Undo: swaps Undo slot 2 back; returns restored slot or -1. */
  undoTrack(): number;
  savedTake(): SavedTakeComparison | undefined;
  savedTakeCopy(revision: string): Uint8Array;
  savedTimingCopy(revision: string): Uint8Array;
  savedDynamicsCopy(revision: string): Uint8Array;
  compareBackup(pattern: number, track: number, data: Uint8Array): SavedTakeComparison;
  backupTimingCopy(pattern: number, track: number, data: Uint8Array, revision: string): Uint8Array;
  backupDynamicsCopy(pattern: number, track: number, data: Uint8Array, revision: string): Uint8Array;
  liveTransformNames(): string[];
  transformBank(pattern: number, track: number): TransformBank;
  /** Without a revision this only previews the change. */
  transformEdit(pattern: number, track: number, edit: TransformEdit, revision?: string): TransformPreview;
  transformHistory(): TransformHistory | undefined;
  undoTransform(): boolean;
  /** Multi-Track Transform across patterns; returns number of tracks processed. */
  transformMulti(
    refPattern: number,
    refTrack: number,
    setIndex: number,
    opts: MultiTransformOptions,
  ): number;
  /** Track Copy (0xB1): onOccupied 0=Cancel, 1=Exchange, 2=Merge. */
  copyTrack321(
    srcPattern: number,
    srcTrack: number,
    dstPattern: number,
    dstTrack: number,
    onOccupied?: number,
  ): boolean;
  swapTracks(
    srcPattern: number,
    srcTrack: number,
    dstPattern: number,
    dstTrack: number,
  ): boolean;
  mergeTracks(
    srcPattern: number,
    srcTrack: number,
    dstPattern: number,
    dstTrack: number,
  ): boolean;
  deleteTrackWithUndo(pattern: number, track: number): boolean;
  deleteTrackPermanent(pattern: number, track: number): boolean;
  segmentCopy(
    srcPattern: number,
    srcTrack: number,
    dstPattern: number,
    dstTrack: number,
    opts: SegmentCopyOptions,
  ): boolean;
  multiSegmentCopy(
    srcPattern: number,
    dstPattern: number,
    excludeMask: number,
    opts: SegmentCopyOptions,
  ): number;
  arrangeCopy(opts: SegmentCopyOptions): boolean;
  copyPattern(
    srcPattern: number,
    dstPattern: number,
    tracks32?: boolean,
    abortOnConflict?: boolean,
  ): boolean;
  arrToPatt(opts: ArrToPattOptions): number;
  newPattern(pattern: number, upperHalf?: boolean): number;
  newArrange(): boolean;
  saveArr(): Uint8Array;
  loadArr(data: Uint8Array, repair?: boolean): boolean;
  saveSeq(pattern: number, track: number): Uint8Array;
  loadSeq(pattern: number, track: number, data: Uint8Array): boolean;
  savePat(pattern: number): Uint8Array;
  loadPat(
    pattern: number,
    data: Uint8Array,
    fileStem?: string,
  ): LoadPatReport;
  importMidi(pattern: number, smf: Uint8Array): MidiImportReport;
  exportPatternMidi321(pattern: number): Uint8Array;
  processData(
    pattern: number,
    track: number,
    params: ProcessDataParams,
  ): boolean;
  normalizeTrack(
    pattern: number,
    track: number,
    againstPattern?: number,
    againstTrack?: number,
  ): boolean;
  processNoteAttributes(
    pattern: number,
    track: number,
    params: NoteAttrParams,
  ): boolean;
  extractOneLine(
    pattern: number,
    track: number,
    highPriority?: boolean,
  ): number;
  extractAllLines(
    pattern: number,
    track: number,
    highPriority?: boolean,
  ): Uint16Array;
  linesToChannels(
    pattern: number,
    track: number,
    highPriority?: boolean,
  ): boolean;
  notepad(): NotepadData | null;
  setNotepad(lines: string[]): boolean;
  universalMap(mapIndex: number): number[] | null;
  setUniversalMap(mapIndex: number, values: Uint8Array | number[]): boolean;
  /** 0=Invert, 1=Reverse, 2=Initialize, 3=Smooth, 4=SmoothPreserveExtrema */
  previewUniversalMap(values: number[], op: number): number[];
  editUniversalMap(mapIndex: number, op: number): boolean;
  drumMap(): DrumMapData | null;
  setDrumMap(map: DrumMapData): boolean;
  midiMeaning(): MidiMeaning | null;
  setMidiMeaning(mm: MidiMeaning): boolean;
  inputHandling(): InputHandling | null;
  setInputHandling(ih: InputHandling): boolean;
  softLink(): SoftLinkSettings;
  setSoftLink(settings: SoftLinkSettings): void;
  patternOverview(): PatternOverviewEntry[];
  syncOffset(): number | null;
  setSyncOffset(subframes: number): boolean;
  trackDrumMapEnabled(pattern: number, track: number): boolean;
  setTrackDrumMapEnabled(pattern: number, track: number, enabled: boolean): boolean;
  songFlags(): SongFlags;
  setSongFlags(flags: SongFlags): void;
  globalScoreParams(): GlobalScoreParams;
  setGlobalScoreParams(params: GlobalScoreParams): void;
  trackDisplayParams(pattern: number, track: number): TrackDisplayParams | null;
  setTrackDisplayParams(
    pattern: number,
    track: number,
    params: TrackDisplayParams,
  ): boolean;
  arrangeTransposeDisabledMask(port: number): number;
  setArrangeTransposeDisabledMask(port: number, mask: number): void;
  setHiRes1536(enable: boolean): boolean;
  smpteFps(): number;
  setSmpteFps(code: number): boolean;
  fittimeComputeEndTick(state: FittimeState, code?: number): FittimeState;
  fittimeComputeTempo(state: FittimeState, editedSmpte: boolean, code?: number): FittimeState;
  fittimeInsertTempoEvent(
    state: FittimeState,
    pattern: number,
    track: number,
  ): FittimeState | null;
  fittimeSetSongTempo(state: FittimeState): void;

  // ── Loop 7: Locate Chasing, Real-Time Recording, Live Thru & Step Input ──
  locateChase(
    targetViewTick: number,
    arrangeMode: boolean,
    activePattern: number,
    silent?: boolean,
  ): LocateChaseResult;
  cycleWrapsAt(currentViewTick: number): number;
  recordStartTick(
    useCountIn: boolean,
    arrangeMode: boolean,
    currentViewTick: number,
  ): number;
  recordStart(
    mode: "fresh" | "overdub" | "punch" | "tempo",
    pattern: number,
    track: number,
    channelize?: boolean,
    arrangeTranspose?: number,
    quantizeMode?: number,
  ): void;
  recordQuantizeMode(mode: number): void;
  recordThinEvents(enabled: boolean): void;
  recordSetNoPushNear1(enabled: boolean): void;
  bufferSetNoPushNear1(enabled: boolean): void;
  /** Already in the recording track's coordinates. Make every take undoable. */
  recordInPattern(cycle: boolean, left: number, release: number, transpose: number): void;
  recordTrigger(viewTick:number): boolean;
  recordTempo(viewTick: number, bpm: number): boolean;
  recordGroupRecall(viewTick: number, key: number, index: number, revision: string): number;
  recordMuteGroup(viewTick: number, before: number, after: number): number;
  recordMute(viewTick: number, slot: number, muted: boolean): boolean;
  recordIngestMidi(
    inputPort: number,
    viewTick: number,
    bytes: Uint8Array | number[],
  ): ThruProcessResult;
  recordNotePlayback(isOn: boolean, pitch: number, ch: number): void;
  recordPunchIn(viewTick: number): ThruOutput[];
  recordPunchOut(viewTick: number): ThruOutput[];
  recordCycleReplace(replace: boolean): void;
  /** Replay one 3.21 clock interval offline. Never used during live recording. */
  recordAtariBoundaryClock(ticks: number[], beforePoll: boolean): void;
  recordObservePosition(viewTick: number): CycleUpdate | undefined;
  recordLayerState(): number;
  recordDeleteLayer(index?: number): ThruOutput[];
  recordPreview(from: number, through: number): PlayTrack | null;
  recordCycleWrap(): { rewindViewTick: number; noteOffs: ThruOutput[] };
  recordCommit(): RecordCommitResult;
  recordCancel(): void;
  bufferSize(): number;
  bufferTruncated(): boolean;
  bufferIncludeSysEx(enabled: boolean): void;
  bufferPacketCount(): number;
  bufferClear(): void;
  bufferRecover(pattern: number, track: number, release: number, upper?: boolean, thin?: boolean): RecordCommitResult;
  thruProcessMidi(
    pattern: number,
    track: number,
    inputPort: number,
    bytes: Uint8Array | number[],
    arrangeTranspose?: number,
    /** Supplying a playback tick opts this performance into Shift+Return. */
    bufferTick?: number,
  ): ThruProcessResult;
  stepInputArm(pattern: number, track: number, fileTick: number, revision?: string): StepInputState;
  stepInputProject(status: number, velocity: number): [number, number] | undefined;
  stepInputConfigure(
    active: boolean,
    nominalViewTicks: number,
    gatePercent: number,
    cursorViewTick?: number,
  ): StepInputState;
  stepInputInsertRest(): number;
  stepInputMidi(
    pattern: number,
    track: number,
    status: number,
    data1: number,
    data2: number,
  ): number;
  stepInputState(): StepInputState;

  // ── Loop 8: Sync Reference (Slot 5 / .REF), Tempo Transform & Tap Tempo ──
  refTrack(): RefTrackData | null;
  saveRef(): Uint8Array;
  loadRef(bytes: Uint8Array): RefTrackHeader;
  createFixedRef(
    startViewTick: number,
    endViewTick: number,
    tempo10000: number,
    startSmpte: number,
    fpsCode: number,
  ): number;
  copyTrackTempoToRef(
    pattern: number,
    track: number,
    startViewTick: number,
    endViewTick: number,
    initialTempo10000: number,
    startSmpte: number,
    fpsCode: number,
  ): number;
  shiftRefSmpte(deltaSubframes: number): boolean;
  shiftRefTicks(deltaViewTicks: number): boolean;
  deleteRefTrack(): boolean;
  smoothAndRebuildRef(): number;
  hasTimecode(): boolean;
  timecodeLocate(fpsCode: number, frame: number, direction: number): TimecodeWindow | null;
  commitUnitorLearn(mode: UnitorLearnMode, fpsCode: number, anchors: UnitorLearnAnchor[]): number;
  syncDelay(): number;
  setSyncDelay(ticks: number): void;
  clearLtc(): void;
  readLtcEdges(edges: Uint32Array, rate: number): LtcReading[];
  ltcSamples(code: number, frames: number, rate: number): number;
  ltcPcm(code: number, first: number, rate: number, offset: number, count: number): Int16Array<ArrayBuffer>;
  clearMtc(): void;
  readMtc(bytes: number[] | Uint8Array, timestampMs: number): TimecodeReading | null;
  formatTimecode(code: number, sf: number, precise?: boolean): string;
  parseTimecode(code: number, label: string): number;
  tickToSmpte(viewTick: number): number;
  smpteToTick(smpteSubframes: number, snapToFrame?: boolean): number;
  referenceTick(smpteSubframes: number, snapToFrame?: boolean): number | undefined;
  transformTempoEvents(
    pattern: number,
    track: number,
    startViewTick: number,
    endViewTick: number,
    op: TempoTransformOp,
  ): number;
  audioTrigger(ms:number): number;
  resetAudioTrigger(): void;
  tapStepConfig(index: number): TempoInterpreterConfig;
  acceptsTempoTap(port: number, status: number, key: number, velocity: number): boolean;
  tempoInterpreter(): TempoInterpreterConfig | null;
  setTempoInterpreter(cfg: TempoInterpreterConfig): boolean;
  tapTempo(
    timestampMs: number,
    curViewTick: number,
    playing: boolean,
  ): TapTempoResult;
  tapTempoReset(): void;

  // ── Loop 9: Score Print/Page Layout, Fonts, Staff Styles & Note Attrs ──
  scoreFonts(): ScoreFonts | null;
  setScoreFonts(fonts: ScoreFonts): boolean;
  scoreFontStyles(): ScoreFontStyles | null;
  setScoreFontStyles(styles: ScoreFontStyles): boolean;
  savePrt(layout?: PrintPageLayout): Uint8Array;
  loadPrt(data: Uint8Array): void;
  printPageLayout(): PrintPageLayout;
  setPrintPageLayout(layout: PrintPageLayout): void;
  printerAdaptation(): PrinterAdaptation;
  setPrinterAdaptation(adaptation: PrinterAdaptation): void;
  scoreVerticalSpacing(): ScoreVerticalSpacing;
  setScoreVerticalSpacing(systemDistance: number, topMargin: number): void;
  trackHyperState(pattern: number, track: number): HyperTrackState | null;
  setTrackHyperState(pattern: number, track: number, state: HyperTrackState): boolean;
  insertLyricFtn(
    pattern: number,
    track: number,
    fileTick: number,
    yOffset: number,
    fontStyle: number,
    text: string,
  ): number;
  trackStaffStyle(pattern: number, track: number): TrackStaffStyle | null;
  setTrackStaffStyle(
    pattern: number,
    track: number,
    style: TrackStaffStyle,
  ): boolean;
  noteAttributes(
    pattern: number,
    track: number,
    eventIndex: number,
  ): SingleNoteAttributes | null;
  setNoteAttributes(
    pattern: number,
    track: number,
    eventIndex: number,
    attrs: SingleNoteAttributes,
  ): boolean;
  setSymbolOffset(
    pattern: number,
    track: number,
    index: number,
    xOffset: number,
    yOffset: number,
  ): boolean;
  setSymbolFontStyle(
    pattern: number,
    track: number,
    index: number,
    fontStyle: number,
  ): boolean;

  // ── Loop 10: RMG, Hyper Edit, Load Setup & SysEx Editor ──
  nameParts(changes: {pattern: number; track?: number; name: string}[]): void;
  keyMacros(): MacroBank;
  recordKeys(revision: string, trigger: AtariKey, keys: AtariKey[]): MacroBank;
  faderTrack(pattern: number, track: number): FaderTrack;
  faderMessage(move: FaderMove): number[] | null;
  recordFaders(pattern: number, track: number, edit: FaderEdit): FaderResult;
  rmgConfig(): RmgConfig | null;
  setRmgConfig(cfg: RmgConfig): boolean;
  rmgEvaluate(bank: number, channel: number, value: number): number[] | null;
  rmgMidiLearn(
    pass1: Uint8Array | number[],
    pass2: Uint8Array | number[],
  ): RmgTemplate | null;
  hyperSets(): HyperSet[] | null;
  setHyperSets(sets: HyperSet[]): boolean;
  hyperSnapshot(pattern: number, track: number, set: number): HyperSnapshot | null;
  previewHyperEdit(
    pattern: number,
    track: number,
    set: number,
    revision: string,
    edit: HyperEdit,
  ): HyperPreview;
  applyHyperEdit(
    pattern: number,
    track: number,
    set: number,
    revision: string,
    edit: HyperEdit,
  ): boolean;
  hyperDrawEvent(
    pattern: number,
    track: number,
    setIndex: number,
    laneIndex: number,
    viewTick: number,
    value: number,
  ): boolean;
  hyperOffsetLane(
    pattern: number,
    track: number,
    setIndex: number,
    laneIndex: number,
    delta: number,
  ): number;
  loadSetupFromBytes(srcSon: Uint8Array, flags: LoadSetupFlags): boolean;
  extractBulkDump(pattern: number, track: number): BulkDumpStep[];
  packetRecovery(
    pattern: number,
    track: number,
    reference?: Uint8Array,
    kind?: "backup" | "capture",
  ): PacketRecoveryReport;
  packetRecoveryCopy(
    pattern: number,
    track: number,
    expected: string,
    reference?: Uint8Array,
    kind?: "backup" | "capture",
  ): Uint8Array;
  atariDumpPlan(pattern: number, track: number): AtariDumpStep[];
  addSysexPacket(
    pattern: number,
    track: number,
    viewTick: number,
    bytes: Uint8Array | number[],
  ): number;
  updateSysexPacket(
    pattern: number,
    track: number,
    eventIndex: number,
    bytes: Uint8Array | number[],
  ): boolean;
  addSysexHandshake(
    pattern: number,
    track: number,
    viewTick: number,
    handshake: SysExHandshake,
  ): number;
  reassembleSysexStreams(pattern: number, track: number): SysExStream[];
  sysexTiming(pattern: number, track: number): SysExTiming | undefined;
  openingTiming(packets: OpeningPacket[], scanEvents: number): OpeningTiming | undefined;

  // ── Loop 12: Batch Score Metadata, Groove Design & MIDI Mixer ──
  trackScoreMetadata(pattern: number, track: number): TrackScoreMetadata;
  markNotes(pattern: number, track: number, targets: NoteMarkTarget[], mark: NoteMark): boolean;
  deleteScoreNote(pattern: number, track: number, eventIndex: number, tick: number, key: number): boolean;
  insertScoreNote(pattern: number, track: number, note: EditedNote, transpose: number, written?: boolean): boolean;
  batchEdit(pattern: number, track: number, command: BatchEdit, revision?: string): BatchPreview;
  timingEdit(pattern: number, track: number, command: TimingEdit, revision?: string): TimingPreview;
  dynamicInputCopy(pattern: number, track: number, command: TimingEdit, revision: string): Uint8Array;
  patternTiming(pattern: number, track: number, scope: TimingScope, command: TimingEdit, revision?: string): TimingPreview;
  userGrooves(): UserGrooveEntry[];
  setUserGroove(index: number, entry: UserGrooveEntry): boolean;
  grooveTemplateRisk(entry: UserGrooveEntry): GrooveRisk | undefined;
  cleanGrooveCopy(index: number, entry: UserGrooveEntry): Uint8Array;
  adaptiveGrooveSets(): AdaptiveGrooveSet[] | null;
  setAdaptiveGrooveSet(setIndex: number, set: AdaptiveGrooveSet): boolean;
  midiMixerEvents(pattern: number, track: number): TrackMidiMixerEvent[];
  addMidiMixerEvent(
    pattern: number,
    track: number,
    viewTick: number,
    event: MidiMixerEvent,
  ): number;

  /** Release the WASM memory held by this document. */
  close(): void;
}

// The Rust MIDI processor returns an ordered output queue and an externally
// tagged control action. The player iterates a list for both live and record.
function thruResult(result: {
  recordable: boolean;
  cycleCut?: boolean;
  cycleReleases?: number;
  thru?: ThruOutput;
  extraThru?: ThruOutput[];
  transformed?: number[][];
  control?: { dropControl: { value: number } } | { keyRemote: { note: number } } | { keyRelease: { note: number } };
}): ThruProcessResult {
  const { recordable, control } = result;
  const thru = result.thru ? [result.thru] : [];
  if (result.extraThru) thru.push(...result.extraThru);
  const messages = {
    recordable, thru,
    ...(result.transformed && { transformed: result.transformed }),
    ...(result.cycleCut && { cycleCut: true }),
    ...(result.cycleReleases && { cycleReleases: result.cycleReleases }),
  };
  if (!control) return { ...messages, control: null };
  if ("dropControl" in control)
    return { ...messages, control: "dropControl", controlValue: control.dropControl.value };
  if ("keyRelease" in control)
    return { ...messages, control: "keyRelease", controlValue: control.keyRelease.note };
  return { ...messages, control: "keyRemote", controlValue: control.keyRemote.note };
}

// Adapt a freshly deserialized playback list once, outside the audio pump.
// Keep the exact attack and release positions through 384 PPQN row changes.
function tempoChanges(map: TempoChange[], scale: number): TempoChange[] {
  for (const point of map) {
    if (point.fileTick != null) point.tick = point.fileTick / scale;
  }
  return map;
}

function playTracks(tracks: PlayTrack[], scale: number): PlayTrack[] {
  for (const track of tracks) {
    if (track.offsetFileTicks !== undefined) track.offsetTicks = track.offsetFileTicks / scale;
    const ticks = track.fileTicks;
    if (!ticks?.length) continue;
    track.events.forEach((event, i) => { event.tick = ticks[i] / 2; });
  }
  return tracks;
}

/** Resolve the live document at call time. A collaborator can publish a
 * replacement while a previous row is playing. Never retain a freed handle. */
export function livePlaybackSource(current: () => SonDocument | null): Required<PlaySource> {
  return {
    setupTiming: (pattern, track) => current()?.sysexTiming(pattern, track),
    openingTiming: (packets, count) => current()?.openingTiming(packets, count),
    cycleTiming: (left, right) => current()?.cycleTiming(left, right) ?? null,
    mixerBytes: (event, muted, level) => current()?.mixerBytes?.(event, muted, level) ?? null,
    heldBefore: (row, pattern, tick, slot) => current()?.heldBefore(row, pattern, tick, slot) ?? [],
    rowTracks: row => current()?.rowTracks(row) ?? [],
    openRowTracks: (from, count) => current()?.openRowTracks(from, count) ?? [],
    openPatternTracks: (pattern, from, count) => current()?.openPatternTracks(pattern, from, count) ?? [],
    openTempoMap: (pattern, from, count) => current()?.openTempoMap(pattern, from, count) ?? [],
    patternTracks: pattern => current()?.patternTracks(pattern) ?? [],
    patternTempoMap: pattern => current()?.patternTempoMap(pattern) ?? [],
  };
}

function recordingMode(mode: number): number {
  if (!Number.isInteger(mode) || mode < 0 || mode > 5)
    throw new RangeError("Unknown recording quantize mode.");
  return mode;
}

function wrapDoc(doc: InstanceType<WasmModule["SonDocument"]>, mod: WasmModule): SonDocument {
  // A consumer can open an editor or export a pattern without first
  // building the entire SongData view.
  let scale = doc.songFlags().hiRes1536 ? 2 : 1;
  // Fittime works in file ticks relative to bar 1. A ramp uses
  // absolute file positions, including the 0x1e00 pickup reserve.
  const fitFile = (s:FittimeState) => ({ ...s,
    startTick:Math.round(s.startTick*scale), endTick:Math.round(s.endTick*scale),
  });
  const fitView = (s:FittimeState) => ({ ...s,
    startTick:s.startTick/scale, endTick:s.endTick/scale,
  });
  let displayed: Map<number, Track> | undefined;
  function view(song: SongData) {
    scale = song.fileTickScale || 1;
    tempoChanges(song.tempoMap, scale);
    for (const p of song.patterns) {
      for (const t of p.tracks) tempoChanges(t.tempoEvents, scale);
    }
    for (const t of song.tracks) tempoChanges(t.tempoEvents, scale);
    if (scale === 2) {
      const t = song.transport as Transport & {
        leftHalfTick?: boolean; rightHalfTick?: boolean; countInHalfTick?: boolean;
      };
      if (t.leftHalfTick) t.leftLocator += 0.5;
      if (t.rightHalfTick) t.rightLocator += 0.5;
      if (t.countInHalfTick) t.countInTicks += 0.5;
    }
    if (song.startFileTick != null) song.startTick = song.startFileTick / scale;
    if (song.stopFileTick != null) song.stopTick = song.stopFileTick / scale;
    for (const row of song.arrangement) {
      if (row.fileTickPosition !== undefined) row.tickPosition = row.fileTickPosition / scale;
      if (row.fileLengthTicks !== undefined) row.lengthTicks = row.fileLengthTicks / scale;
      for (const c of row.chains) {
        if (c.offsetFileTicks !== undefined) c.offsetTicks = c.offsetFileTicks / scale;
        if (c.startFileTick !== undefined) c.startTick = c.startFileTick / scale;
      }
    }
    return song;
  }
  return {
    mixerBytes: (event, muted, level) => mod.midiMixerToPitchBend(event, muted, level) ?? null,
    songData: () => view(doc.songData() as SongData),
    playerSong: () => {
      // Only new tracks are converted to view ticks. Reusing a converted
      // track must never scale it twice or mutate an earlier React render.
      const previous = displayed;
      displayed = undefined;
      const [patch, slots] = doc.playerUpdate(!previous) as [SongData, number[][]];
      const song = view(patch);
      const current = new Map<number, Track>();
      for (const p of song.patterns) {
        for (const t of p.tracks) current.set(t.slot, t);
        p.tracks = slots[p.index].map(slot => {
          const track = current.get(slot) ?? previous?.get(slot);
          if (!track) throw Error("Missing track in player update.");
          current.set(slot, track);
          return track;
        });
      }
      song.tracks = song.patterns[song.activePatternIndex]?.tracks ?? [];
      displayed = current;
      return song;
    },
    toBytes: () => doc.toBytes(),
    repairedTrackCopy: (pattern, track) => doc.repairedTrackCopy(pattern, track),
    setTrackNotes: (pattern, track, notes) => {
      const [kept, changed, deleted, inserted] = doc.setTrackNotes(
        pattern,
        track,
        notes,
      );
      return { kept, changed, deleted, inserted };
    },
    pianoRoll: (pattern, track) => doc.pianoRoll(pattern, track) as RollSnapshot,
    applyPianoRoll: (pattern, track, origin, notes) => {
      const [kept, changed, deleted, inserted] = doc.applyPianoRoll(
        pattern, track, origin.sourceSlot, origin.revision, notes,
      );
      return { kept, changed, deleted, inserted };
    },
    heldBefore: (row, pattern, tick, slot) => doc.heldBefore(row, pattern, tick, slot) as HeldKey[],
    nonNoteRevision: (pattern, track) => doc.nonNoteRevision(pattern, track),
    rowTracks: (row) => playTracks(doc.rowTracks(row) as PlayTrack[], scale),
    openRowTracks: (from, count) => playTracks(doc.openRowTracks(from, count) as PlayTrack[], scale),
    openPatternTracks: (pattern, from, count) => playTracks(doc.openPatternTracks(pattern, from, count) as PlayTrack[], scale),
    mergePatternTracks: (pattern, algo) => doc.mergePatternTracks(pattern, algo) as ScheduledEvent[],
    openTempoMap: (pattern, from, count) => tempoChanges(doc.openTempoMap(pattern, from, count) as TempoChange[], scale),
    patternTracks: (pattern) => playTracks(doc.patternTracks(pattern) as PlayTrack[], scale),
    patternTempoMap: (pattern) => tempoChanges(doc.patternTempoMap(pattern) as TempoChange[], scale),
    renamePattern: (pattern, name) => doc.renamePattern(pattern, name),
    eventList: (pattern, track) => doc.eventList(pattern, track) as EventInfo[],
    eventSnapshot: (pattern, track) => doc.eventSnapshot(pattern, track) as EventSnapshot,
    applyEventEdit: (pattern, track, snapshot, edit) =>
      doc.applyEventEdit(pattern, track, snapshot.sourceSlot, snapshot.revision, edit),
    updateEvent: (pattern, track, index, change) =>
      doc.updateEvent(pattern, track, index, change),
    insertEvent: (pattern, track, status, tick, data1, data2, channel) =>
      doc.insertEvent(pattern, track, status, tick, data1, data2, channel),
    deleteEvent: (pattern, track, index) =>
      doc.deleteEvent(pattern, track, index),
    createTrack: (pattern, track) => doc.createTrack(pattern, track),
    quantizeTrack: (pattern, track, index, mode = 1) =>
      doc.quantizeTrack(pattern, track, index, mode),
    lengthTrack: (pattern, track, op, ticks) =>
      doc.lengthTrack(pattern, track, op, ticks),
    trackFunction: (pattern, track, name, arg = 0) =>
      doc.trackFunction(pattern, track, name, arg),
    humanizeTrack: (pattern, track, ticks) =>
      doc.humanizeTrack(
        pattern,
        track,
        ticks,
        Math.floor(Math.random() * 0xffffffff),
      ),
    dynamicTrack: (pattern, track, groove) =>
      doc.dynamicTrack(pattern, track, groove),
    grooveTrack: (pattern, track, groove) =>
      doc.grooveTrack(pattern, track, groove),
    changeMeter: (tick, numerator, denominator) => doc.changeMeter(tick, numerator, denominator),
    placeScoreSymbol: (pattern, track, symbol, written) =>
      doc.placeScoreSymbol(pattern, track, symbol, written),
    applyStaffChanges: changes => doc.applyStaffChanges(changes),
    applyScoreFormat: (pattern, track, revision, edit) =>
      doc.applyScoreFormat(pattern, track, revision, edit),
    editScoreSymbol: (pattern, track, change) =>
      doc.editScoreSymbol(pattern, track, change),
    addSymbol: (
      pattern,
      track,
      subtype,
      tick,
      value,
      channel,
      text,
      lengthTicks,
      kind,
    ) =>
      doc.addSymbol(
        pattern,
        track,
        subtype,
        tick,
        value,
        channel,
        text ?? undefined,
        lengthTicks,
        kind,
      ),
    setSymbolText: (pattern, track, index, text) =>
      doc.setSymbolText(pattern, track, index, text),
    setSymbolValue: (pattern, track, index, value) =>
      doc.setSymbolValue(pattern, track, index, value),
    moveSymbol: (pattern, track, index, tick) =>
      doc.moveSymbol(pattern, track, index, tick),
    deleteSymbol: (pattern, track, index) =>
      doc.deleteSymbol(pattern, track, index),
    setTrackLoop: (pattern, track, beats) =>
      doc.setTrackLoop(pattern, track, beats),
    copyTrackToPattern: (pattern, track, target) =>
      doc.copyTrackToPattern(pattern, track, target),
    copyTrackToClipboard: (pattern, track) =>
      doc.copyTrackToClipboard(pattern, track),
    pasteTrack: (pattern, track) => doc.pasteTrack(pattern, track),
    arrangeEntries: () => doc.arrangeEntries() as ArrangeEntryEdit[],
    arrangementSnapshot: () => doc.arrangementSnapshot() as ArrangementSnapshot,
    applyArrangement: (revision, writes) => doc.applyArrangement(revision, writes),
    undoArrangement: (revision) => doc.undoArrangement(revision),
    insertArrangeEntry: (entry) => doc.insertArrangeEntry(entry),
    updateArrangeEntry: (index, entry) => doc.updateArrangeEntry(index, entry),
    deleteArrangeEntry: (index) => doc.deleteArrangeEntry(index),
    previewTimeSignature: (n, d) => doc.previewTimeSignature(n, d) ?? null,
    setTimeSignature: (n, d) => doc.setTimeSignature(n, d),
    inspectPattern: pattern => {
      if (!Number.isInteger(pattern) || pattern < 0 || pattern > 99) throw Error("Choose a pattern from 0 to 99.");
      return doc.inspectPattern(pattern);
    },
    patternMuteSource: (row, chain) => doc.patternMuteSource(row, chain),
    performanceMemories: () => doc.performanceMemories() as PerformanceMemories,
    locatorMemory: (key, store) => {
      if (!Number.isInteger(key) || key < 3 || key > 10) throw Error("Choose F3 through F10.");
      return doc.locatorMemory(key, store) as LocatorRange;
    },
    muteGroup: (key, store, index, revision) => {
      if (!Number.isInteger(key) || key < 1 || key > 10) throw Error("Choose F1 through F10.");
      if (!Number.isInteger(index) || index < 0 || index > 0xffff) throw Error("Select an Arrange entry.");
      return doc.muteGroup(key, store, index, revision);
    },
    setTransport: (t) => {
      const left = Math.round(t.leftLocator * scale);
      const right = Math.round(t.rightLocator * scale);
      const count = Math.round(t.countInTicks * scale);
      doc.setTransport({
        ...t,
        leftLocator: Math.floor(left / scale),
        rightLocator: Math.floor(right / scale),
        countInTicks: Math.floor(count / scale),
        leftHalfTick: left % scale !== 0,
        rightHalfTick: right % scale !== 0,
        countInHalfTick: count % scale !== 0,
      });
    },
    setArrangeMode: (enabled) => doc.setArrangeMode(enabled),
    channelNames: (port = 0) => Number.isInteger(port) && port >= 0 && port < 6
      ? doc.channelNames(port) as (string | undefined)[] : [],
    setChannelName: (channel, name, port = 0) =>
      Number.isInteger(port) && port >= 0 && port < 6 &&
      Number.isInteger(channel) && channel >= 1 && channel <= 16 &&
      doc.setChannelName(port, channel, name),
    exportMidi: (name, channels, programOverrides = []) => {
      // Rust compares the map against the source mix, including volume and pan.
      if (channels) {
        return doc.exportMappedMidi(name, channels, new Uint8Array(programOverrides));
      }
      const empty = new Uint8Array();
      return doc.exportMidi(name, empty, empty, empty);
    },
    exportDawMidi: (name, channels, programOverrides = [], options) =>
      doc.exportDawMidi(
        name,
        channels ?? null,
        new Uint8Array(programOverrides),
        options ?? null,
      ),
    exportDawMidiReport: (name, channels, programOverrides = [], options) =>
      doc.exportDawMidiReport(
        name,
        channels ?? null,
        new Uint8Array(programOverrides),
        options ?? null,
      ) as DawMidiExportReport,
    exportPortsMidi: (name, pattern) => doc.exportPortsMidi(name, pattern),
    exportHr16Midi: (index, slot, song, number) => doc.exportHr16Midi(index, slot, song, number),
    exportTrackMidi: (pattern, track, name) =>
      doc.exportTrackMidi(pattern, track, name),
    renameTrack: (pattern, track, name) =>
      doc.renameTrack(pattern, track, name),
    setTrackParams: (pattern, track, params) =>
      doc.setTrackParams(pattern, track, params),
    moveTrackToPattern: (pattern, track, target) =>
      doc.moveTrackToPattern(pattern, track, target),
    deleteTrack: (pattern, track) => doc.deleteTrack(pattern, track),
    setTempo: (bpm) => doc.setTempo(bpm),
    tempo: () => doc.tempo(),
    upgradeTo321: () => doc.upgradeTo321() as UpgradeReport,
    upgradeResetsChannelNames: () => doc.upgradeResetsChannelNames(),
    undoTrack: () => doc.undoTrack(),
    savedTake: () => doc.savedTake() as SavedTakeComparison | undefined,
    savedTakeCopy: (revision) => doc.savedTakeCopy(revision),
    savedTimingCopy: (revision) => doc.savedTimingCopy(revision),
    savedDynamicsCopy: (revision) => doc.savedDynamicsCopy(revision),
    compareBackup: (pattern, track, data) => doc.compareBackup(pattern, track, data) as SavedTakeComparison,
    backupTimingCopy: (pattern, track, data, revision) => doc.backupTimingCopy(pattern, track, data, revision),
    backupDynamicsCopy: (pattern, track, data, revision) => doc.backupDynamicsCopy(pattern, track, data, revision),
    liveTransformNames: () => doc.liveTransformNames() as string[],
    transformBank: (p, t) => doc.transformBank(p, t) as TransformBank,
    transformEdit: (p, t, edit, revision) => doc.transformEdit(p, t, edit, revision) as TransformPreview,
    transformHistory: () => doc.transformHistory() as TransformHistory | undefined,
    undoTransform: () => doc.undoTransform(),
    transformMulti: (refPattern, refTrack, setIndex, opts) =>
      doc.transformMulti(refPattern, refTrack, setIndex, opts),
    copyTrack321: (srcPattern, srcTrack, dstPattern, dstTrack, onOccupied = 0) =>
      doc.copyTrack321(srcPattern, srcTrack, dstPattern, dstTrack, onOccupied),
    swapTracks: (srcPattern, srcTrack, dstPattern, dstTrack) =>
      doc.swapTracks(srcPattern, srcTrack, dstPattern, dstTrack),
    mergeTracks: (srcPattern, srcTrack, dstPattern, dstTrack) =>
      doc.mergeTracks(srcPattern, srcTrack, dstPattern, dstTrack),
    deleteTrackWithUndo: (pattern, track) =>
      doc.deleteTrackWithUndo(pattern, track),
    deleteTrackPermanent: (pattern, track) =>
      doc.deleteTrackPermanent(pattern, track),
    segmentCopy: (srcPattern, srcTrack, dstPattern, dstTrack, opts) =>
      doc.segmentCopy(srcPattern, srcTrack, dstPattern, dstTrack, opts),
    multiSegmentCopy: (srcPattern, dstPattern, excludeMask, opts) =>
      doc.multiSegmentCopy(srcPattern, dstPattern, excludeMask, opts),
    arrangeCopy: (opts) => doc.arrangeCopy(opts),
    copyPattern: (
      srcPattern,
      dstPattern,
      tracks32 = false,
      abortOnConflict = false,
    ) => doc.copyPattern(srcPattern, dstPattern, tracks32, abortOnConflict),
    arrToPatt: (opts) => doc.arrToPatt(opts),
    newPattern: (pattern, upperHalf = false) =>
      doc.newPattern(pattern, upperHalf),
    newArrange: () => doc.newArrange(),
    saveArr: () => doc.saveArr(),
    loadArr: (data, repair = false) => doc.loadArr(data, repair),
    saveSeq: (pattern, track) => doc.saveSeq(pattern, track),
    loadSeq: (pattern, track, data) => doc.loadSeq(pattern, track, data),
    savePat: (pattern) => doc.savePat(pattern),
    loadPat: (pattern, data, fileStem) =>
      doc.loadPat(pattern, data, fileStem) as LoadPatReport,
    importMidi: (pattern, smf) =>
      doc.importMidi(pattern, smf) as MidiImportReport,
    exportPatternMidi321: (pattern) => doc.exportPatternMidi321(pattern),
    processData: (pattern, track, params) =>
      doc.processData(pattern, track, params),
    normalizeTrack: (pattern, track, againstPattern, againstTrack) =>
      doc.normalizeTrack(pattern, track, againstPattern, againstTrack),
    processNoteAttributes: (pattern, track, params) =>
      doc.processNoteAttributes(pattern, track, params),
    extractOneLine: (pattern, track, highPriority = false) =>
      doc.extractOneLine(pattern, track, highPriority),
    extractAllLines: (pattern, track, highPriority = false) =>
      doc.extractAllLines(pattern, track, highPriority),
    linesToChannels: (pattern, track, highPriority = false) =>
      doc.linesToChannels(pattern, track, highPriority),
    notepad: () => doc.notepad() as NotepadData | null,
    setNotepad: (lines) => doc.setNotepad(lines),
    universalMap: (mapIndex) => doc.universalMap(mapIndex) as number[] | null,
    setUniversalMap: (mapIndex, values) =>
      doc.setUniversalMap(
        mapIndex,
        values instanceof Uint8Array ? values : new Uint8Array(values),
      ),
    previewUniversalMap: (values, op) => Array.from(doc.previewUniversalMap(Uint8Array.from(values),op)),
    editUniversalMap: (mapIndex, op) => doc.editUniversalMap(mapIndex, op),
    drumMap: () => doc.drumMap() as DrumMapData | null,
    setDrumMap: (map) => doc.setDrumMap(map),
    midiMeaning: () => doc.midiMeaning() as MidiMeaning | null,
    setMidiMeaning: (mm) => doc.setMidiMeaning(mm),
    inputHandling: () => doc.inputHandling() as InputHandling | null,
    setInputHandling: (ih) => doc.setInputHandling(ih),
    softLink: () => doc.softLink() as SoftLinkSettings,
    setSoftLink: (settings) => doc.setSoftLink(settings),
    patternOverview: () => doc.patternOverview() as PatternOverviewEntry[],
    syncOffset: () => doc.syncOffset() ?? null,
    setSyncOffset: (subframes) => doc.setSyncOffset(subframes),
    trackDrumMapEnabled: (pattern, track) => doc.trackDrumMapEnabled(pattern, track),
    setTrackDrumMapEnabled: (pattern, track, enabled) =>
      doc.setTrackDrumMapEnabled(pattern, track, enabled),
    songFlags: () => doc.songFlags() as SongFlags,
    setSongFlags: (flags) => {
      doc.setSongFlags(flags);
      scale = flags.hiRes1536 ? 2 : 1;
    },
    globalScoreParams: () => doc.globalScoreParams() as GlobalScoreParams,
    setGlobalScoreParams: (params) => doc.setGlobalScoreParams(params),
    trackDisplayParams: (pattern, track) =>
      doc.trackDisplayParams(pattern, track) as TrackDisplayParams | null,
    setTrackDisplayParams: (pattern, track, params) =>
      doc.setTrackDisplayParams(pattern, track, params),
    arrangeTransposeDisabledMask: (port) =>
      doc.arrangeTransposeDisabledMask(port),
    setArrangeTransposeDisabledMask: (port, mask) =>
      doc.setArrangeTransposeDisabledMask(port, mask),
    setHiRes1536: (enable) => {
      const changed = doc.setHiRes1536(enable);
      if (changed) scale = enable ? 2 : 1;
      return changed;
    },
    smpteFps: () => doc.smpteFps(),
    setSmpteFps: (code) => doc.setSmpteFps(code),
    fittimeComputeEndTick: (state, code) =>
      fitView(doc.fittimeComputeEndTick(fitFile(state), code)),
    fittimeComputeTempo: (state, editedSmpte, code) =>
      fitView(doc.fittimeComputeTempo(fitFile(state), editedSmpte, code)),
    fittimeInsertTempoEvent: (state, pattern, track) => {
      const result = doc.fittimeInsertTempoEvent(fitFile(state), pattern, track);
      return result ? fitView(result) : null;
    },
    fittimeSetSongTempo: (state) => doc.fittimeSetSongTempo(fitFile(state)),

    // Loop 7
    locateChase: (targetViewTick, arrangeMode, activePattern, silent = false) => {
      const { events, chainMutes, stoppedByPat0, tempoBpm } = doc.locateChase(
        targetViewTick,
        arrangeMode,
        activePattern,
        silent,
      ) as {
        events: (LocateChaseResult["messages"][number] & { channel: number })[];
        chainMutes: number[];
        stoppedByPat0: boolean;
        tempoBpm?: number | null;
      };
      // Preserve Notator's flush order, including RMG messages. Program and
      // volume snapshots are indexed by the 0..95 port/channel address.
      const programs: Record<string, number> = {};
      const volumes: Record<string, number> = {};
      for (const { port, channel, kind, bytes } of events) {
        const address = port * 16 + channel;
        if (kind === "programChange") programs[address] = bytes[1];
        if (kind === "volumeCc7") volumes[address] = bytes[2];
      }
      return { messages: events, programs, volumes, chainMutes, stoppedByPat0, tempoBpm };
    },
    interruptEnding: (input) => {
      const end = doc.interruptEnding(input) as AtariInterruptEnding;
      return {
        startTick: end.startTick / scale,
        liveTick: end.liveTick / scale,
        lastTick: end.lastTick / scale,
        displayStop: end.displayStop,
      };
    },
    cycleTiming: (left, right) => {
      const plan = doc.cycleTiming(Math.round(left * scale), Math.round(right * scale)) as CycleTiming;
      return {
        start: plan.start / scale, rewind: plan.rewind / scale, lead: plan.lead / scale,
        release: plan.release == null ? null : plan.release / scale,
      };
    },
    cycleWrapsAt: (currentViewTick) => doc.cycleWrapsAt(currentViewTick),
    recordStartTick: (useCountIn, arrangeMode, currentViewTick) =>
      doc.recordStartTick(useCountIn, arrangeMode, currentViewTick),
    recordStart: (
      mode,
      pattern,
      track,
      channelize = false,
      arrangeTranspose = 0,
      quantizeMode = 1,
    ) =>
      doc.recordStart(
        mode,
        pattern,
        track,
        channelize,
        arrangeTranspose,
        recordingMode(quantizeMode),
      ),
    recordQuantizeMode: mode => doc.recordQuantizeMode(recordingMode(mode)),
    recordThinEvents: enabled => doc.recordThinEvents(enabled),
    recordSetNoPushNear1: enabled => doc.recordSetNoPushNear1(enabled),
    bufferSetNoPushNear1: enabled => doc.bufferSetNoPushNear1(enabled),
    recordInPattern: (cycle, left, release, transpose) =>
      doc.recordInPattern(cycle, left, release, transpose),
    recordTrigger: tick=>doc.recordTrigger(tick),
    recordTempo: (tick, bpm) => doc.recordTempo(tick, bpm),
    recordGroupRecall: (tick, key, index, revision) => {
      if (!Number.isFinite(tick) || !Number.isInteger(key) || key < 1 || key > 10 ||
          !Number.isInteger(index) || index < 0 || index > 0xffff) throw Error("Check the mute group and Arrange entry.");
      return doc.recordGroupRecall(tick, key, index, revision);
    },
    recordMuteGroup: (tick, before, after) => doc.recordMuteGroup(tick, before, after),
    recordMute: (tick, slot, muted) => doc.recordMute(tick, slot, muted),
    recordIngestMidi: (inputPort, viewTick, bytes) =>
      thruResult(
        doc.recordIngestMidi(
          inputPort,
          viewTick,
          bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
        ),
      ),
    recordNotePlayback: (isOn, pitch, ch) =>
      doc.recordNotePlayback(isOn, pitch, ch),
    recordPunchIn: (viewTick) => doc.recordPunchIn(viewTick) as ThruOutput[],
    recordPunchOut: (viewTick) => doc.recordPunchOut(viewTick) as ThruOutput[],
    recordObservePosition: tick => {
      const update = doc.recordObservePosition(tick);
      return update === 2 ? "relocate" : update === 1 ? "retime" : undefined;
    },
    recordCycleReplace: replace => doc.recordCycleReplace(replace),
    recordAtariBoundaryClock: (ticks, beforePoll) =>
      doc.recordAtariBoundaryClock(new Float64Array(ticks), beforePoll),
    recordLayerState: () => doc.recordLayerState(),
    recordDeleteLayer: index => {
      if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= 16))
        throw new RangeError("Invalid recording layer.");
      return doc.recordDeleteLayer(index) as ThruOutput[];
    },
    recordPreview: (from, through) => {
      const take = doc.recordPreview(from, through) as PlayTrack | null;
      return take ? playTracks([take], scale)[0] : null;
    },
    recordCycleWrap: () =>
      doc.recordCycleWrap() as {
        rewindViewTick: number;
        noteOffs: ThruOutput[];
      },
    recordCommit: () => {
      const { targetSlot, recordedEvents, thinnedEvents, undoSaved, groupsSaved } = doc.recordCommit();
      return { committedSlot: targetSlot, eventsWritten: recordedEvents, undoSaved,
        ...(thinnedEvents ? { thinnedEvents } : {}),
        ...(groupsSaved === undefined ? {} : { groupsSaved }) };
    },
    recordCancel: () => doc.recordCancel(),
    bufferSize: () => doc.bufferSize(),
    bufferTruncated: () => doc.bufferTruncated(),
    bufferIncludeSysEx: enabled => doc.bufferIncludeSysEx(enabled),
    bufferPacketCount: () => doc.bufferPacketCount(),
    bufferClear: () => doc.bufferClear(),
    bufferRecover: (pattern, track, release, upper = false, thin = false) => {
      const { targetSlot, recordedEvents, undoSaved, thinnedEvents } = doc.bufferRecover(pattern, track, release, upper, thin);
      return { committedSlot: targetSlot, eventsWritten: recordedEvents, undoSaved,
        ...(thinnedEvents ? { thinnedEvents } : {}) };
    },
    thruProcessMidi: (
      pattern,
      track,
      inputPort,
      bytes,
      arrangeTranspose = 0,
      bufferTick,
    ) =>
      thruResult(
        doc.thruProcessMidi(
          pattern,
          track,
          inputPort,
          bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
          arrangeTranspose,
          bufferTick,
        ),
      ),
    stepInputArm: (pattern, track, tick, revision = "") =>
      doc.stepInputArm(pattern, track, tick, revision) as StepInputState,
    stepInputProject: (status, velocity) => doc.stepInputProject(status, velocity),
    stepInputConfigure: (
      active,
      nominalViewTicks,
      gatePercent,
      cursorViewTick = -1,
    ) =>
      doc.stepInputConfigure(
        active,
        nominalViewTicks,
        gatePercent,
        cursorViewTick,
      ) as StepInputState,
    stepInputInsertRest: () => doc.stepInputInsertRest(),
    stepInputMidi: (pattern, track, status, data1, data2) =>
      doc.stepInputMidi(pattern, track, status, data1, data2),
    stepInputState: () => doc.stepInputState() as StepInputState,

    // Loop 8
    refTrack: () => doc.refTrack() as RefTrackData | null,
    saveRef: () => doc.saveRef(),
    loadRef: (bytes) => doc.loadRef(bytes) as RefTrackHeader,
    createFixedRef: (
      startViewTick,
      endViewTick,
      tempo10000,
      startSmpte,
      fpsCode,
    ) =>
      doc.createFixedRef(
        startViewTick,
        endViewTick,
        tempo10000,
        startSmpte,
        fpsCode,
      ),
    copyTrackTempoToRef: (
      pattern,
      track,
      startViewTick,
      endViewTick,
      initialTempo10000,
      startSmpte,
      fpsCode,
    ) =>
      doc.copyTrackTempoToRef(
        pattern,
        track,
        startViewTick,
        endViewTick,
        initialTempo10000,
        startSmpte,
        fpsCode,
      ),
    shiftRefSmpte: (deltaSubframes) => doc.shiftRefSmpte(deltaSubframes),
    shiftRefTicks: (deltaViewTicks) => doc.shiftRefTicks(deltaViewTicks),
    deleteRefTrack: () => doc.deleteRefTrack(),
    smoothAndRebuildRef: () => doc.smoothAndRebuildRef(),
    hasTimecode: () => doc.hasTimecode(),
    timecodeLocate: (fpsCode, frame, direction) =>
      (doc.timecodeLocate(fpsCode, frame, direction) as TimecodeWindow | null) ?? null,
    commitUnitorLearn: (mode, fpsCode, anchors) => doc.commitUnitorLearn(mode, fpsCode, anchors),
    syncDelay: () => doc.syncDelay(),
    setSyncDelay: (ticks) => doc.setSyncDelay(ticks),
    clearLtc: () => doc.clearLtc(),
    readLtcEdges: (edges, rate) => doc.readLtcEdges(edges, rate) as LtcReading[],
    ltcSamples: (code, frames, rate) => mod.ltcSamples(code, frames, rate),
    ltcPcm: (code, first, rate, offset, count) =>
      mod.ltcPcm(code, first, rate, offset, count) as Int16Array<ArrayBuffer>,
    clearMtc: () => doc.clearMtc(),
    readMtc: (bytes, timestampMs) =>
      doc.readMtc(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), timestampMs) as TimecodeReading | null,
    parseTimecode: (code, label) => mod.parseTimecode(code, label),
    formatTimecode: (code, sf, precise = false) =>
      mod.formatTimecode(code, Math.max(0,Math.floor(sf)), precise),
    tickToSmpte: (viewTick) => doc.tickToSmpte(viewTick),
    smpteToTick: (smpteSubframes, snapToFrame = false) =>
      doc.smpteToTick(smpteSubframes, snapToFrame),
    referenceTick: (smpteSubframes, snapToFrame = false) =>
      doc.referenceTick(smpteSubframes, snapToFrame),
    transformTempoEvents: (pattern, track, startViewTick, endViewTick, op) =>
      doc.transformTempoEvents(pattern, track, startViewTick, endViewTick, op.op==="linearRampByTick" ? {
        ...op, startTick:7680+Math.round(op.startTick*scale),
        endTick:7680+Math.round(op.endTick*scale),
      } : op),
    audioTrigger: ms=>doc.audioTrigger(ms),
    resetAudioTrigger: ()=>doc.resetAudioTrigger(),
    tapStepConfig: index => doc.tapStepConfig(index) as TempoInterpreterConfig,
    acceptsTempoTap: (port,status,key,velocity) => doc.acceptsTempoTap(port,status,key,velocity),
    tempoInterpreter: () =>
      doc.tempoInterpreter() as TempoInterpreterConfig | null,
    setTempoInterpreter: (cfg) => doc.setTempoInterpreter(cfg),
    tapTempo: (timestampMs, curViewTick, playing) => {
      const result = doc.tapTempo(timestampMs, curViewTick, playing) as TapTempoResult;
      if (result.snappedTick != null) result.snappedTick = (result.snappedTick - 7680) / scale;
      if (result.commandTick != null) result.commandTick = (result.commandTick - 7680) / scale;
      return result;
    },
    tapTempoReset: () => doc.tapTempoReset(),

    // Loop 9
    scoreFonts: () => doc.scoreFonts() as ScoreFonts | null,
    setScoreFonts: (fonts) => doc.setScoreFonts(fonts),
    scoreFontStyles: () => doc.scoreFontStyles() as ScoreFontStyles | null,
    setScoreFontStyles: (styles) => doc.setScoreFontStyles(styles),
    savePrt: (layout) => doc.savePrt(layout),
    loadPrt: (data) => doc.loadPrt(data),
    printPageLayout: () => {
      const layout = doc.printPageLayout() as PrintPageLayout;
      return { ...layout, printerType: layout.printerType ?? null };
    },
    setPrintPageLayout: (layout) => doc.setPrintPageLayout(layout),
    printerAdaptation: () => doc.printerAdaptation() as PrinterAdaptation,
    setPrinterAdaptation: (adaptation) => doc.setPrinterAdaptation(adaptation),
    scoreVerticalSpacing: () => doc.scoreVerticalSpacing() as ScoreVerticalSpacing,
    setScoreVerticalSpacing: (systemDistance, topMargin) =>
      doc.setScoreVerticalSpacing(systemDistance, topMargin),
    trackHyperState: (pattern, track) =>
      (doc.trackHyperState(pattern, track) as HyperTrackState | null) ?? null,
    setTrackHyperState: (pattern, track, state) =>
      doc.setTrackHyperState(pattern, track, state),
    insertLyricFtn: (pattern, track, fileTick, yOffset, fontStyle, text) =>
      doc.insertLyricFtn(pattern, track, fileTick, yOffset, fontStyle, text),
    trackStaffStyle: (pattern, track) =>
      doc.trackStaffStyle(pattern, track) as TrackStaffStyle | null,
    setTrackStaffStyle: (pattern, track, style) =>
      doc.setTrackStaffStyle(pattern, track, style),
    noteAttributes: (pattern, track, eventIndex) =>
      doc.noteAttributes(
        pattern,
        track,
        eventIndex,
      ) as SingleNoteAttributes | null,
    setNoteAttributes: (pattern, track, eventIndex, attrs) =>
      doc.setNoteAttributes(pattern, track, eventIndex, attrs),
    setSymbolOffset: (pattern, track, index, xOffset, yOffset) =>
      doc.setSymbolOffset(pattern, track, index, xOffset, yOffset),
    setSymbolFontStyle: (pattern, track, index, fontStyle) =>
      doc.setSymbolFontStyle(pattern, track, index, fontStyle),

    // Loop 10
    nameParts: (changes) => doc.nameParts(changes),
    keyMacros: () => doc.keyMacros() as MacroBank,
    recordKeys: (revision, trigger, keys) =>
      doc.recordKeys(revision, trigger, keys) as MacroBank,
    faderTrack: (pattern, track) => doc.faderTrack(pattern, track) as FaderTrack,
    faderMessage: (move) => doc.faderMessage(move) as number[] | null,
    recordFaders: (pattern, track, edit) => doc.recordFaders(pattern, track, edit) as FaderResult,
    rmgConfig: () => {
      const cfg = doc.rmgConfig() as RmgConfig | null;
      // serde-wasm-bindgen uses undefined for an excluded fader. Keep
      // the public snapshot representation stable across JSON and WASM.
      for (const slot of cfg?.snapshots ?? [])
        slot.values = slot.values.map((value) => value ?? null);
      return cfg;
    },
    setRmgConfig: (cfg) => doc.setRmgConfig(cfg),
    rmgEvaluate: (bank, channel, value) =>
      doc.rmgEvaluate(bank, channel, value) as number[] | null,
    rmgMidiLearn: (pass1, pass2) =>
      doc.rmgMidiLearn(
        pass1 instanceof Uint8Array ? pass1 : new Uint8Array(pass1),
        pass2 instanceof Uint8Array ? pass2 : new Uint8Array(pass2),
      ) as RmgTemplate | null,
    hyperSets: () => doc.hyperSets() as HyperSet[] | null,
    setHyperSets: (sets) => doc.setHyperSets(sets),
    hyperSnapshot: (pattern, track, setIndex) =>
      doc.hyperSnapshot(pattern, track, setIndex) as HyperSnapshot | null,
    previewHyperEdit: (pattern, track, setIndex, revision, edit) =>
      doc.previewHyperEdit(pattern, track, setIndex, revision, edit) as HyperPreview,
    applyHyperEdit: (pattern, track, setIndex, revision, edit) =>
      doc.applyHyperEdit(pattern, track, setIndex, revision, edit),
    hyperDrawEvent: (pattern, track, setIndex, laneIndex, viewTick, value) =>
      doc.hyperDrawEvent(
        pattern,
        track,
        setIndex,
        laneIndex,
        viewTick,
        value,
      ),
    hyperOffsetLane: (pattern, track, setIndex, laneIndex, delta) =>
      doc.hyperOffsetLane(pattern, track, setIndex, laneIndex, delta),
    loadSetupFromBytes: (srcSon, flags) =>
      doc.loadSetupFromBytes(srcSon, flags),
    extractBulkDump: (pattern, track) =>
      doc.extractBulkDump(pattern, track) as BulkDumpStep[],
    packetRecovery: (pattern, track, reference = new Uint8Array(), kind) =>
      doc.packetRecovery(pattern, track, reference, kind === "capture") as PacketRecoveryReport,
    packetRecoveryCopy: (pattern, track, expected, reference = new Uint8Array(), kind) =>
      doc.packetRecoveryCopy(pattern, track, expected, reference, kind === "capture"),
    atariDumpPlan: (pattern, track) =>
      doc.atariDumpPlan(pattern, track) as AtariDumpStep[],
    addSysexPacket: (pattern, track, viewTick, bytes) =>
      doc.addSysexPacket(
        pattern,
        track,
        viewTick,
        bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      ),
    updateSysexPacket: (pattern, track, eventIndex, bytes) =>
      doc.updateSysexPacket(
        pattern,
        track,
        eventIndex,
        bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      ),
    addSysexHandshake: (pattern, track, viewTick, handshake) =>
      doc.addSysexHandshake(pattern, track, viewTick, handshake),
    reassembleSysexStreams: (pattern, track) =>
      doc.reassembleSysexStreams(pattern, track) as SysExStream[],
    sysexTiming: (pattern, track) =>
      doc.sysexTiming(pattern, track) as SysExTiming | undefined,
    openingTiming: (packets, count) => doc.openingTiming(packets, count) as OpeningTiming | undefined,

    // Loop 12
    markNotes: (pattern, track, targets, mark) => doc.markNotes(pattern, track, targets, mark),
    deleteScoreNote: (pattern, track, eventIndex, tick, key) =>
      doc.deleteScoreNote(pattern, track, eventIndex, tick, key),
    insertScoreNote: (pattern, track, note, transpose, written) =>
      doc.insertScoreNote(pattern, track, note, transpose, written),
    trackScoreMetadata: (pattern, track) =>
      doc.trackScoreMetadata(pattern, track) as TrackScoreMetadata,
    batchEdit: (pattern, track, command, revision) =>
      doc.batchEdit(pattern, track, command, revision) as BatchPreview,
    timingEdit: (pattern, track, command, revision) =>
      doc.timingEdit(pattern, track, command, revision) as TimingPreview,
    dynamicInputCopy: (pattern, track, command, revision) =>
      doc.dynamicInputCopy(pattern, track, command, revision),
    patternTiming: (pattern, track, scope, command, revision) =>
      doc.patternTiming(pattern, track, scope, command, revision) as TimingPreview,
    userGrooves: () => doc.userGrooves() as UserGrooveEntry[],
    setUserGroove: (index, entry) => doc.setUserGroove(index, entry),
    grooveTemplateRisk: (entry) => doc.grooveTemplateRisk(entry) as GrooveRisk | undefined,
    cleanGrooveCopy: (index, entry) => doc.cleanGrooveCopy(index, entry),
    adaptiveGrooveSets: () =>
      (doc.adaptiveGrooveSets() as AdaptiveGrooveSet[] | null) ?? null,
    setAdaptiveGrooveSet: (setIndex, set) =>
      doc.setAdaptiveGrooveSet(setIndex, set),
    midiMixerEvents: (pattern, track) =>
      doc.midiMixerEvents(pattern, track) as TrackMidiMixerEvent[],
    addMidiMixerEvent: (pattern, track, viewTick, event) =>
      doc.addMidiMixerEvent(pattern, track, viewTick, event),

    close: () => { displayed = undefined; doc.free(); },
  };
}

/** Create a fresh Notator SL 3.21 empty song (`File -> New Song`). */
export async function newSonDocument(): Promise<SonDocument> {
  const mod = await loadWasm();
  return wrapDoc(mod.SonDocument.newSong(), mod);
}

/** Parse .SON bytes into an editable document. Throws on invalid files. */
export async function openSonDocument(
  buffer: ArrayBuffer,
): Promise<SonDocument> {
  const mod = await loadWasm();
  return wrapDoc(new mod.SonDocument(new Uint8Array(buffer)), mod);
}

/** Convert a track delay in file ticks to 0.1 ms units (`C:0x38a4a`). */
export async function delayTicksToTenthsMs(
  ticks: number,
  bpm100: number,
  hiRes1536: boolean,
): Promise<number> {
  const mod = await loadWasm();
  return mod.delayTicksToTenthsMs(ticks, bpm100, hiRes1536);
}

/** Parse a .SON file for playback only. */
export async function parseSongData(buffer: ArrayBuffer): Promise<SongData> {
  const mod = await loadWasm();
  return mod.parse_son_wasm(new Uint8Array(buffer)) as SongData;
}

/** Export a .SON file to Standard MIDI File bytes using the Rust exporter. */
export async function exportMidiWasm(
  buffer: ArrayBuffer,
  songName: string,
): Promise<Uint8Array> {
  const mod = await loadWasm();
  return mod.export_midi_wasm(new Uint8Array(buffer), songName);
}

/** Export a .SON file to a DAW/Reason-ready Standard MIDI File using the Rust exporter. */
export async function exportDawMidiWasm(
  buffer: ArrayBuffer,
  songName: string,
): Promise<Uint8Array> {
  const mod = await loadWasm();
  return mod.export_daw_midi_wasm(new Uint8Array(buffer), songName);
}

/** Exact Notator SL 3.21 MIDI Manufacturer ID lookup (`C:0x2a022`). */
export async function sysexManufacturerName(
  id: number,
): Promise<string | null> {
  const mod = await loadWasm();
  return mod.sysexManufacturerName(id) ?? null;
}

/** Standard 7-bit 2's-complement Roland / Yamaha SysEx checksum. */
export async function rolandChecksum(
  bytes: Uint8Array | number[],
): Promise<number> {
  const mod = await loadWasm();
  return mod.rolandChecksum(
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
  );
}

/** Standard 7-bit XOR SysEx checksum. */
export async function xorChecksum(
  bytes: Uint8Array | number[],
): Promise<number> {
  const mod = await loadWasm();
  return mod.xorChecksum(
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
  );
}

/** Yamaha 7-bit 2's-complement SysEx checksum. */
export async function yamahaChecksum(
  bytes: Uint8Array | number[],
): Promise<number> {
  const mod = await loadWasm();
  return mod.yamahaChecksum(
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
  );
}

/** Exact 16-channel MIDI packets for `MIDI -> SEND TO MIDI` (`N:0x18d64..0x18d82`). */
export async function sendMidiCommandBytes(
  command: SendMidiCommandName,
): Promise<number[][]> {
  const mod = await loadWasm();
  return mod.sendMidiCommandBytes(command) as number[][];
}

/** Convert a Notator MidiMixerEvent to exact 3-byte hardware Pitch Bend (`N:0x115f0`). */
export async function midiMixerToPitchBend(
  event: MidiMixerEvent,
  muted: boolean,
  restoredLevel?: number,
): Promise<number[] | null> {
  const mod = await loadWasm();
  return (
    (mod.midiMixerToPitchBend(event, muted, restoredLevel) as number[] | null) ??
    null
  );
}

export async function encodeGemImg(
  pixels: Uint8Array,
  { width, height, pixelWord, pixelHeight = pixelWord }: Pick<import("./types").ImgPrinter, "width" | "height" | "pixelWord" | "pixelHeight">,
): Promise<Uint8Array> {
  if (![width, height, pixelWord, pixelHeight].every((n) => Number.isInteger(n) && n > 0 && n <= 0xffff)) {
    throw new Error("Invalid GEM image header.");
  }
  const img = (await loadWasm()).encodeGemImg(pixels, width, height, pixelWord);
  if (pixelHeight !== pixelWord) {
    new DataView(img.buffer, img.byteOffset, 16).setUint16(10, pixelHeight);
  }
  return img;
}

export async function decodePrinterPage(driver: Uint8Array, data: Uint8Array) {
  return (await loadWasm()).decodePrinterPage(driver, data);
}

export async function decodePrinterJob(driver: Uint8Array, data: Uint8Array): Promise<Uint8Array[]> {
  return (await loadWasm()).decodePrinterJob(driver, data);
}

export async function decodeGemImg(data: Uint8Array) {
  const pixels = (await loadWasm()).decodeGemImg(data);
  const header = new DataView(data.buffer, data.byteOffset, 16);
  return {
    pixels, width: header.getUint16(12), height: header.getUint16(14),
    pixelWidth: header.getUint16(8), pixelHeight: header.getUint16(10),
  };
}

export async function parseGdosFont(data: Uint8Array, notatorOrder = true): Promise<import("./types").GdosFont> {
  const mod = await loadWasm();
  const font = mod.parseGdosFont(data, notatorOrder);
  return { ...font, pixels: Uint8Array.from(font.pixels) };
}

export type DiskSong = {
  name: string;
  folder: string;
  cluster: number;
  origin: "song" | "backup" | "lostChain" | "contiguous" | "notesOnly";
  modified?: string | null;
  tracks: number;
  notes: number;
  size: number;
  sysex: boolean;
  damagedTracks: number;
  bytes: Uint8Array<ArrayBuffer>;
};

export interface DiskCatalog {
  unreadable: number;
  tablesDiffer: boolean;
  songs: DiskSong[];
}

export async function scanAtariDisk(buffer: ArrayBuffer, recover = false): Promise<DiskCatalog> {
  const mod = await loadWasm();
  const disk = new mod.AtariDisk(new Uint8Array(buffer), recover);
  try {
    const index = disk.entries() as Omit<DiskCatalog, "songs"> & { songs: Omit<DiskSong, "bytes">[] };
    const songs = index.songs.map((entry, i) => ({ ...entry, bytes: disk.songBytes(i).slice() }));
    return { ...index, songs };
  } finally {
    disk.free();
  }
}

export async function mtcFullFrame(fpsCode: number, frame: number, device = 0x7f): Promise<Uint8Array> {
  return (await loadWasm()).mtcFullFrame(fpsCode, frame, device);
}

export async function mtcQuarterFrames(fpsCode: number, frame: number): Promise<[number, number][]> {
  return (await loadWasm()).mtcQuarterFrames(fpsCode, frame) as [number, number][];
}

export async function applyUniversalMap(values: Uint8Array | number[], val: number): Promise<number> {
  const bytes = values instanceof Uint8Array ? values : new Uint8Array(values);
  return (await loadWasm()).applyUniversalMap(bytes, val);
}

export async function graphicTempoBpm(variant: number, songBpm100: number): Promise<number> {
  return (await loadWasm()).graphicTempoBpm(variant, songBpm100);
}
