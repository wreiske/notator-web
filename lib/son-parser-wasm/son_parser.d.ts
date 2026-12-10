/* tslint:disable */
/* eslint-disable */

/**
 * An open `.SON` file that can be edited and saved.
 */
export class SonDocument {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Create a score symbol (P_USER subtype 56, 58-75, 80-85) at view tick `tick`.
     * `value` is the lead data2 (variant, chord root, size, curvature),
     * `kind` the line kind (0-7: 0=Crescendo, 1=Decrescendo, 2=Line,
     * 3=Repeat Ending, 4-7=Arrow) or Graphic Tempo variant.
     * Returns the event index, or -1 if it cannot be made.
     */
    addSymbol(pattern: number, track: number, subtype: number, tick: number, value: number, channel: number, text: string | null | undefined, length_ticks: number, kind: number): number;
    /**
     * Arr-to-Patt (`0xB6`, `C:0x324d0`): returns number of tracks flattened.
     */
    arrToPatt(opts: any): number;
    /**
     * Arrange Copy (`0xB5`).
     */
    arrangeCopy(opts: any): boolean;
    /**
     * The arrangement as stored: one object per entry, all chains mixed,
     * in file order.
     */
    arrangeEntries(): any;
    /**
     * Read 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
     */
    arrangeTransposeDisabledMask(port: number): number;
    /**
     * Pattern Copy (`0xB4`, `C:0x2dcd6`).
     */
    copyPattern(src_pattern: number, dst_pattern: number, tracks_32: boolean, abort_on_conflict: boolean): boolean;
    /**
     * Track Copy (`0xB1`): `on_occupied` = `0` Cancel, `1` Exchange, `2` Merge.
     */
    copyTrack321(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number, on_occupied: number): boolean;
    /**
     * Remember a track for `pasteTrack`. Returns false if there is none.
     */
    copyTrackToClipboard(pattern: number, track: number): boolean;
    /**
     * Copy a track to the first free track of a pattern (which may be its
     * own). Returns the new track index, or -1 if the pattern is full.
     */
    copyTrackToPattern(pattern: number, track: number, target_pattern: number): number;
    /**
     * Create an empty track. Returns false if the slot is taken.
     */
    createTrack(pattern: number, track: number): boolean;
    /**
     * Remove arrangement entry `index`.
     */
    deleteArrangeEntry(index: number): boolean;
    /**
     * Delete one event.
     */
    deleteEvent(pattern: number, track: number, index: number): boolean;
    /**
     * Delete a score symbol.
     */
    deleteSymbol(pattern: number, track: number, index: number): boolean;
    /**
     * Delete a track.
     */
    deleteTrack(pattern: number, track: number): boolean;
    /**
     * Delete a track with Notator 3.21 Undo (`trap #8 0x19` + `*Undo*  `).
     */
    deleteTrackWithUndo(pattern: number, track: number): boolean;
    /**
     * Read Slot 7 Drum Map (`+0x0B58..0x0E57`), or null if no Slot 7.
     */
    drumMap(): any;
    /**
     * Apply a user groove's DYNAMIC to the track's velocities. Returns the
     * number of notes changed, or -1 when `groove` is not 1-16.
     */
    dynamicTrack(pattern: number, track: number, groove: number): number;
    /**
     * Apply one of Notator 3.21's 5 Universal Map edits (`C:0x2b920`):
     * `0=Invert`, `1=Reverse`, `2=Initialize`, `3=Smooth`, `4=SmoothPreserveExtrema`.
     */
    editUniversalMap(map_index: number, op: number): boolean;
    /**
     * Every event of a track (notes, controllers, pseudo events) as an
     * array of EventInfo objects.
     */
    eventList(pattern: number, track: number): any;
    /**
     * Export the whole song as a Standard MIDI File. `programs`, `volumes`
     * and `pans` (16 entries each, may be empty) override the per-channel
     * defaults.
     */
    exportMidi(name: string, programs: Uint8Array, volumes: Uint8Array, pans: Uint8Array): Uint8Array;
    /**
     * Export one pattern to Standard MIDI File bytes matching Notator SL 3.21 (`C:0x3ea8c`).
     */
    exportPatternMidi321(pattern: number): Uint8Array;
    /**
     * Standard MIDI File of one track as it plays in its pattern. Empty
     * when the track plays nothing.
     */
    exportTrackMidi(pattern: number, track: number, name: string): Uint8Array;
    /**
     * `Lines -> Extract All Lines` (`0x44`): returns destination slots created.
     */
    extractAllLines(pattern: number, track: number, high_priority: boolean): Uint16Array;
    /**
     * `Lines -> Extract One Line` (`0x43`): returns destination slot, or -1 if none.
     */
    extractOneLine(pattern: number, track: number, high_priority: boolean): number;
    /**
     * Fittime Mode 1 (`C:0x2c83c`): recompute `endTick` from `startTick`, `smpteSubframes`, `tempo10000`.
     */
    fittimeComputeEndTick(state: any): any;
    /**
     * Fittime Mode 2 (`C:0x2c892`): recompute `tempo10000` into `[250000, 2500000]`.
     */
    fittimeComputeTempo(state: any, edited_smpte: boolean): any;
    /**
     * Fittime Commit `obj 0x0B` (`C:0x2c9f2`): insert `P_USER 1` tempo event and advance `[startTick, endTick]`.
     */
    fittimeInsertTempoEvent(state: any, pattern: number, track: number): any;
    /**
     * Fittime Commit `obj 0x0C` (`C:0x2caca`): write `tempo10000` to `hdr 0x3F0`.
     */
    fittimeSetSongTempo(state: any): void;
    /**
     * Read Global Score Parameters (`hdr 0x040, 0x05A..0x05F, 0x376, 0x3E4..0x3EB`).
     */
    globalScoreParams(): any;
    /**
     * Set a track's GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none.
     */
    grooveTrack(pattern: number, track: number, groove: number): boolean;
    /**
     * Humanize: move each note at random by up to `ticks` / 2 either way.
     */
    humanizeTrack(pattern: number, track: number, ticks: number, seed: number): boolean;
    /**
     * Import a Standard MIDI File (`.MID`, Format 0/1) into `pattern` matching 3.21 (`C:0x3f328`).
     */
    importMidi(pattern: number, smf: Uint8Array): any;
    /**
     * Read MIDI Input Handling (3 ports + SysEx Thru), or null if no Slot 7.
     */
    inputHandling(): any;
    /**
     * Add an arrangement entry (see `arrangeEntries` for the shape).
     * Returns its index in `arrangeEntries`.
     */
    insertArrangeEntry(entry: any): number;
    /**
     * Insert a plain event (status 7 or 10-14). Returns its index.
     */
    insertEvent(pattern: number, track: number, status: number, tick: number, data1: number, data2: number, channel: number): number;
    /**
     * Change note lengths. `op`: 0 quantize, 1 quantize with minimum,
     * 2 minimum, 3 maximum, 4 fixed, 5 add, 6 subtract; `ticks` at 192 per
     * quarter note.
     */
    lengthTrack(pattern: number, track: number, op: number, ticks: number): boolean;
    /**
     * `Lines -> Lines to Channels` (`0x45`).
     */
    linesToChannels(pattern: number, track: number, high_priority: boolean): boolean;
    /**
     * Load a `.ARR` file into Slot 3 (`C:0x18bb2`).
     */
    loadArr(data: Uint8Array, repair: boolean): boolean;
    /**
     * Load a `.PAT` file into `pattern` (`C:0x18ece`). Returns a `LoadPatReport`.
     */
    loadPat(pattern: number, data: Uint8Array, file_stem?: string | null): any;
    /**
     * Load a `.SEQ` file into a pattern track (`C:0x19400`).
     */
    loadSeq(pattern: number, track: number, data: Uint8Array): boolean;
    /**
     * Merge `src` track into `dst` track (`C:0x2ea8a`).
     */
    mergeTracks(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number): boolean;
    /**
     * Read Slot 7 MIDI Meaning table (`+0x2826..+0x283B`), or null if no Slot 7.
     */
    midiMeaning(): any;
    /**
     * Move a symbol to view tick `tick`. Returns its new index or -1.
     */
    moveSymbol(pattern: number, track: number, index: number, tick: number): number;
    /**
     * Move a track to the first free track of another pattern. Returns the
     * new track index, or -1 if the target pattern is full.
     */
    moveTrackToPattern(pattern: number, track: number, target_pattern: number): number;
    /**
     * Multi-Track Segment Copy (`0xB3`): returns number of tracks copied.
     */
    multiSegmentCopy(src_pattern: number, dst_pattern: number, exclude_mask: number, opts: any): number;
    /**
     * Parse `.SON` bytes.
     */
    constructor(data: Uint8Array);
    /**
     * Reset the Arrangement (`File -> New Arrange`, `C:0x14a40`).
     */
    newArrange(): boolean;
    /**
     * Clear one 16-track pattern half-page (`File -> New Pattern`, `C:0x15416`).
     */
    newPattern(pattern: number, upper_half: boolean): number;
    /**
     * Create a fresh Notator SL 3.21 song (`File -> New Song`, `C:0x13bb2`).
     */
    static newSong(): SonDocument;
    /**
     * `Functions -> Normalize` (`C:0x19f0e`), optionally against a second track's header.
     */
    normalizeTrack(pattern: number, track: number, against_pattern?: number | null, against_track?: number | null): boolean;
    /**
     * Read Slot 7 Notepad (`{ lines: string[16], autoOpen: boolean }`), or null if no Slot 7.
     */
    notepad(): any;
    /**
     * Put the remembered track into a slot, replacing what is there.
     */
    pasteTrack(pattern: number, track: number): boolean;
    /**
     * Tempo over time when pattern `pattern` plays on its own.
     */
    patternTempoMap(pattern: number): any;
    /**
     * What pattern `pattern` plays on its own: an array of PlayTrack objects.
     */
    patternTracks(pattern: number): any;
    /**
     * `Functions -> Process Data` (`C:0x1a0e4`).
     */
    processData(pattern: number, track: number, params: any): boolean;
    /**
     * `Functions -> Process Note Attributes` (`C:0x3b092`).
     */
    processNoteAttributes(pattern: number, track: number, params: any): boolean;
    /**
     * Set a track's QUANTIZE: 0-9 = 1/4, 1/6, 1/8, 1/12, 1/16, 1/24, 1/32,
     * 1/48, 1/64, 1/96; 10 = off (restores the original positions).
     * `mode`: 0 Musical Quantize I, 1 II (the program's default),
     * 2 Capture, 3 On & Off, 4 On, 5 All. 11-18 = the song's Adaptive
     * Groove sets 1-8 (false when the song has none).
     */
    quantizeTrack(pattern: number, track: number, index: number, mode: number): boolean;
    /**
     * Rename a pattern (8 characters). False if the song has no setup block.
     */
    renamePattern(pattern: number, name: string): boolean;
    /**
     * Rename a track (8 characters).
     */
    renameTrack(pattern: number, track: number, name: string): void;
    /**
     * What arrangement row `row` plays: an array of PlayTrack objects.
     */
    rowTracks(row: number): any;
    /**
     * Save the Arrangement (Slot 3) as raw `.ARR` bytes (`C:0x18be2`).
     */
    saveArr(): Uint8Array;
    /**
     * Save a 16-track pattern as packed `.PAT` bytes (`C:0x1902e`).
     */
    savePat(pattern: number): Uint8Array;
    /**
     * Save a single track as raw `.SEQ` bytes (`C:0x1921a`).
     */
    saveSeq(pattern: number, track: number): Uint8Array;
    /**
     * Segment Copy (`0xB2`, `C:0x2e4ca`).
     */
    segmentCopy(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number, opts: any): boolean;
    /**
     * Set `.SON` header `0x324` (`ARRANGE` switch: ON vs Pattern mode).
     */
    setArrangeMode(enabled: boolean): void;
    /**
     * Write 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
     */
    setArrangeTransposeDisabledMask(port: number, mask: number): void;
    /**
     * Name a MIDI channel (1-16) on a port (0 = A).
     */
    setChannelName(port: number, channel: number, name: string): void;
    /**
     * Write Slot 7 Drum Map (`outNote[128]`, `attr[127]`, `globalFlags`, `names[128]`).
     */
    setDrumMap(map: any): boolean;
    /**
     * Write Global Score Parameters.
     */
    setGlobalScoreParams(params: any): void;
    /**
     * Convert the entire song between `1/768` and `1/1536` resolution (`C:0x159ba`).
     * Returns false if enabling was aborted due to event position overflow (`>= 0x7FFFD`).
     */
    setHiRes1536(enable: boolean): boolean;
    /**
     * Write MIDI Input Handling (mirroring bit 0 from bit 1 per `C:0x13754`).
     */
    setInputHandling(ih: any): boolean;
    /**
     * Write Slot 7 MIDI Meaning table.
     */
    setMidiMeaning(mm: any): boolean;
    /**
     * Write up to 16 lines to Slot 7 Notepad (Atari ST encoding, zero-filled).
     */
    setNotepad(lines: any): boolean;
    /**
     * Write SMPTE frame rate code to Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     */
    setSmpteFps(code: number): boolean;
    /**
     * Write song-level Options/Flags (use `setHiRes1536` to scale song ticks).
     */
    setSongFlags(flags: any): void;
    /**
     * Replace a Text, Chord or Lyrics text (or a Repeat Ending label) with
     * the program's dialog rule; empty text deletes the symbol.
     */
    setSymbolText(pattern: number, track: number, index: number, text: string): boolean;
    /**
     * Change a symbol's value (variant, chord root 0-11, size ...).
     */
    setSymbolValue(pattern: number, track: number, index: number, value: number): boolean;
    /**
     * Set the song tempo in BPM.
     */
    setTempo(bpm: number): void;
    /**
     * Set the time signature (denominator 4, 8 or 16).
     */
    setTimeSignature(numerator: number, denominator: number): boolean;
    /**
     * Write Track Display/Score Parameters (enforcing `0x78->0x70` voice & `-96..=96` transpose clamps).
     */
    setTrackDisplayParams(pattern: number, track: number, params: any): boolean;
    /**
     * Set a track's loop length in quarter notes (0 = no loop).
     */
    setTrackLoop(pattern: number, track: number, beats: number): boolean;
    /**
     * Replace the notes of a track. `notes` is an array of
     * `{start, end, key, velocity}` in view ticks. Creates the track if the
     * slot is empty. Returns `[kept, changed, deleted, inserted]`.
     */
    setTrackNotes(pattern: number, track: number, notes: any): Uint32Array;
    /**
     * Set a track's playback parameters from a TrackParams object. The
     * loop length is set with `setTrackLoop`.
     */
    setTrackParams(pattern: number, track: number, params: any): void;
    /**
     * Set cycle, click, count-in and locators from a Transport object.
     */
    setTransport(transport: any): void;
    /**
     * Write 128-byte Universal Map `map_index` (`0..=4`).
     */
    setUniversalMap(map_index: number, values: Uint8Array): boolean;
    /**
     * Read SMPTE frame rate code from Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     */
    smpteFps(): number;
    /**
     * The current state as a SongData object.
     */
    songData(): any;
    /**
     * Read song-level Options/Flags (`hdr 0x325, 0x329..0x32F, 0x375` + `slot7 + 0x1282`).
     */
    songFlags(): any;
    /**
     * Exchange (swap) two tracks in place (`C:0x1a99e`).
     */
    swapTracks(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number): boolean;
    /**
     * Song tempo in BPM.
     */
    tempo(): number;
    /**
     * Serialise to `.SON` bytes.
     */
    toBytes(): Uint8Array;
    /**
     * Read Track Display/Score Parameters (`trk_hdr + 0x0B, +0x1F..=0x2B`).
     */
    trackDisplayParams(pattern: number, track: number): any;
    /**
     * Run a Functions-menu operation on a track (see [`crate::functions`]):
     * `double-speed`, `half-speed`, `delete-short-notes` (arg = minimum
     * length in ticks), `force-legato`, `overlap-correction` (arg 1 =
     * delete notes that start with the previous one). The old track goes to
     * the undo slot as in the program. Returns false when the track is empty.
     */
    trackFunction(pattern: number, track: number, name: string, arg: number): boolean;
    /**
     * Multi-Track Transform (`C:0x3284a`): apply stored transform set `set_index`
     * (`0..11`) across patterns matching `opts`. Returns number of tracks processed.
     */
    transformMulti(ref_pattern: number, ref_track: number, set_index: number, opts: any): number;
    /**
     * Notator 3.21 Track Undo (`0x8E`): swaps Undo slot 2 back into the track
     * recorded in header word `0x24`. Returns the restored slot, or -1 if none.
     */
    undoTrack(): number;
    /**
     * Read Universal Map `map_index` (`0..=4`; `4` is shared with Drum Map `out_note`).
     */
    universalMap(map_index: number): any;
    /**
     * Replace arrangement entry `index`. Returns its new index.
     */
    updateArrangeEntry(index: number, entry: any): number;
    /**
     * Change fields of one event: `change` is `{tick?, data1?, data2?,
     * channel?}`. Returns the event's new index.
     */
    updateEvent(pattern: number, track: number, index: number, change: any): number;
    /**
     * Bring the song to the form Notator SL 3.21 gives it on load (setup
     * block, header defaults, track header flags). Returns what changed.
     */
    upgradeTo321(): any;
}

/**
 * Convert a track delay in file ticks to tenths of a millisecond (`0.1 ms`
 * units) exactly as Notator SL 3.21's `Delay in ms` UI displays it (`C:0x38a4a`).
 */
export function delayTicksToTenthsMs(ticks: number, bpm_100: number, hi_res_1536: boolean): number;

/**
 * Export a .SON file to Standard MIDI File bytes.
 */
export function export_midi_wasm(data: Uint8Array, song_name: string): Uint8Array;

/**
 * Parse a .SON file and return the SongData as a JS object.
 */
export function parse_son_wasm(data: Uint8Array): any;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_sondocument_free: (a: number, b: number) => void;
    readonly delayTicksToTenthsMs: (a: number, b: number, c: number) => number;
    readonly export_midi_wasm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly parse_son_wasm: (a: number, b: number) => [number, number, number];
    readonly sondocument_addSymbol: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number];
    readonly sondocument_arrToPatt: (a: number, b: any) => [number, number, number];
    readonly sondocument_arrangeCopy: (a: number, b: any) => [number, number, number];
    readonly sondocument_arrangeEntries: (a: number) => [number, number, number];
    readonly sondocument_arrangeTransposeDisabledMask: (a: number, b: number) => number;
    readonly sondocument_copyPattern: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly sondocument_copyTrack321: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_copyTrackToClipboard: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_copyTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_createTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_deleteArrangeEntry: (a: number, b: number) => number;
    readonly sondocument_deleteEvent: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteSymbol: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_deleteTrackWithUndo: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_drumMap: (a: number) => [number, number, number];
    readonly sondocument_dynamicTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_editUniversalMap: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_eventList: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_exportMidi: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly sondocument_exportPatternMidi321: (a: number, b: number) => [number, number, number, number];
    readonly sondocument_exportTrackMidi: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly sondocument_extractAllLines: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly sondocument_extractOneLine: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_fittimeComputeEndTick: (a: number, b: any) => [number, number, number];
    readonly sondocument_fittimeComputeTempo: (a: number, b: any, c: number) => [number, number, number];
    readonly sondocument_fittimeInsertTempoEvent: (a: number, b: any, c: number, d: number) => [number, number, number];
    readonly sondocument_fittimeSetSongTempo: (a: number, b: any) => [number, number];
    readonly sondocument_globalScoreParams: (a: number) => [number, number, number];
    readonly sondocument_grooveTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_humanizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_importMidi: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_inputHandling: (a: number) => [number, number, number];
    readonly sondocument_insertArrangeEntry: (a: number, b: any) => [number, number, number];
    readonly sondocument_insertEvent: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly sondocument_lengthTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_linesToChannels: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_loadArr: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_loadPat: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_loadSeq: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_mergeTracks: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_midiMeaning: (a: number) => [number, number, number];
    readonly sondocument_moveSymbol: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_moveTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_multiSegmentCopy: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_new: (a: number, b: number) => [number, number, number];
    readonly sondocument_newArrange: (a: number) => number;
    readonly sondocument_newPattern: (a: number, b: number, c: number) => number;
    readonly sondocument_newSong: () => number;
    readonly sondocument_normalizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_notepad: (a: number) => [number, number, number];
    readonly sondocument_pasteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_patternTempoMap: (a: number, b: number) => [number, number, number];
    readonly sondocument_patternTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_processData: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_processNoteAttributes: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_quantizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_renamePattern: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_renameTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly sondocument_rowTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_saveArr: (a: number) => [number, number, number, number];
    readonly sondocument_savePat: (a: number, b: number) => [number, number, number, number];
    readonly sondocument_saveSeq: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_segmentCopy: (a: number, b: number, c: number, d: number, e: number, f: any) => [number, number, number];
    readonly sondocument_setArrangeMode: (a: number, b: number) => void;
    readonly sondocument_setArrangeTransposeDisabledMask: (a: number, b: number, c: number) => void;
    readonly sondocument_setChannelName: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly sondocument_setDrumMap: (a: number, b: any) => [number, number, number];
    readonly sondocument_setGlobalScoreParams: (a: number, b: any) => [number, number];
    readonly sondocument_setHiRes1536: (a: number, b: number) => number;
    readonly sondocument_setInputHandling: (a: number, b: any) => [number, number, number];
    readonly sondocument_setMidiMeaning: (a: number, b: any) => [number, number, number];
    readonly sondocument_setNotepad: (a: number, b: any) => [number, number, number];
    readonly sondocument_setSmpteFps: (a: number, b: number) => [number, number, number];
    readonly sondocument_setSongFlags: (a: number, b: any) => [number, number];
    readonly sondocument_setSymbolText: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_setSymbolValue: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_setTempo: (a: number, b: number) => void;
    readonly sondocument_setTimeSignature: (a: number, b: number, c: number) => number;
    readonly sondocument_setTrackDisplayParams: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_setTrackLoop: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_setTrackNotes: (a: number, b: number, c: number, d: any) => [number, number, number, number];
    readonly sondocument_setTrackParams: (a: number, b: number, c: number, d: any) => [number, number];
    readonly sondocument_setTransport: (a: number, b: any) => [number, number];
    readonly sondocument_setUniversalMap: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_smpteFps: (a: number) => number;
    readonly sondocument_songData: (a: number) => [number, number, number];
    readonly sondocument_songFlags: (a: number) => [number, number, number];
    readonly sondocument_swapTracks: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_tempo: (a: number) => number;
    readonly sondocument_toBytes: (a: number) => [number, number];
    readonly sondocument_trackDisplayParams: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_trackFunction: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_transformMulti: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_undoTrack: (a: number) => number;
    readonly sondocument_universalMap: (a: number, b: number) => [number, number, number];
    readonly sondocument_updateArrangeEntry: (a: number, b: number, c: any) => [number, number, number];
    readonly sondocument_updateEvent: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_upgradeTo321: (a: number) => [number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
