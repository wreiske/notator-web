/* tslint:disable */
/* eslint-disable */

/**
 * An open `.SON` file that can be edited and saved.
 */
export class SonDocument {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Create a score symbol (P_USER subtype 58-75) at view tick `tick`.
     * `value` is the lead data2 (variant, chord root, size, curvature),
     * `kind` the line kind (0-3, 3 = Repeat Ending) or Graphic Tempo
     * variant. Returns the event index, or -1 if it cannot be made.
     */
    addSymbol(pattern: number, track: number, subtype: number, tick: number, value: number, channel: number, text: string | null | undefined, length_ticks: number, kind: number): number;
    /**
     * The arrangement as stored: one object per entry, all chains mixed,
     * in file order.
     */
    arrangeEntries(): any;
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
     * Apply a user groove's DYNAMIC to the track's velocities. Returns the
     * number of notes changed, or -1 when `groove` is not 1-16.
     */
    dynamicTrack(pattern: number, track: number, groove: number): number;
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
     * Standard MIDI File of one track as it plays in its pattern. Empty
     * when the track plays nothing.
     */
    exportTrackMidi(pattern: number, track: number, name: string): Uint8Array;
    /**
     * Set a track's GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none.
     */
    grooveTrack(pattern: number, track: number, groove: number): boolean;
    /**
     * Humanize: move each note at random by up to `ticks` / 2 either way.
     */
    humanizeTrack(pattern: number, track: number, ticks: number, seed: number): boolean;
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
     * Move a symbol to view tick `tick`. Returns its new index or -1.
     */
    moveSymbol(pattern: number, track: number, index: number, tick: number): number;
    /**
     * Move a track to the first free track of another pattern. Returns the
     * new track index, or -1 if the target pattern is full.
     */
    moveTrackToPattern(pattern: number, track: number, target_pattern: number): number;
    /**
     * Parse `.SON` bytes.
     */
    constructor(data: Uint8Array);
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
     * Name a MIDI channel (1-16) on a port (0 = A).
     */
    setChannelName(port: number, channel: number, name: string): void;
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
     * The current state as a SongData object.
     */
    songData(): any;
    /**
     * Song tempo in BPM.
     */
    tempo(): number;
    /**
     * Serialise to `.SON` bytes.
     */
    toBytes(): Uint8Array;
    /**
     * Run a Functions-menu operation on a track (see [`crate::functions`]):
     * `double-speed`, `half-speed`, `delete-short-notes` (arg = minimum
     * length in ticks), `force-legato`, `overlap-correction` (arg 1 =
     * delete notes that start with the previous one). The old track goes to
     * the undo slot as in the program. Returns false when the track is empty.
     */
    trackFunction(pattern: number, track: number, name: string, arg: number): boolean;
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
    readonly export_midi_wasm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly parse_son_wasm: (a: number, b: number) => [number, number, number];
    readonly sondocument_addSymbol: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number];
    readonly sondocument_arrangeEntries: (a: number) => [number, number, number];
    readonly sondocument_copyTrackToClipboard: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_copyTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_createTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_deleteArrangeEntry: (a: number, b: number) => number;
    readonly sondocument_deleteEvent: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteSymbol: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_dynamicTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_eventList: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_exportMidi: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly sondocument_exportTrackMidi: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly sondocument_grooveTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_humanizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_insertArrangeEntry: (a: number, b: any) => [number, number, number];
    readonly sondocument_insertEvent: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly sondocument_lengthTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_moveSymbol: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_moveTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_new: (a: number, b: number) => [number, number, number];
    readonly sondocument_pasteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_patternTempoMap: (a: number, b: number) => [number, number, number];
    readonly sondocument_patternTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_quantizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_renamePattern: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_renameTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly sondocument_rowTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_setChannelName: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly sondocument_setSymbolText: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_setSymbolValue: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_setTempo: (a: number, b: number) => void;
    readonly sondocument_setTimeSignature: (a: number, b: number, c: number) => number;
    readonly sondocument_setTrackLoop: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_setTrackNotes: (a: number, b: number, c: number, d: any) => [number, number, number, number];
    readonly sondocument_setTrackParams: (a: number, b: number, c: number, d: any) => [number, number];
    readonly sondocument_setTransport: (a: number, b: any) => [number, number];
    readonly sondocument_songData: (a: number) => [number, number, number];
    readonly sondocument_tempo: (a: number) => number;
    readonly sondocument_toBytes: (a: number) => [number, number];
    readonly sondocument_trackFunction: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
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
