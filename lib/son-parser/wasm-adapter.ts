/**
 * Access to the Rust/WASM .SON library.
 *
 * `openSonDocument` parses a file into a `SonDocument`, which owns the file's
 * contents. The UI reads it through `songData()`, edits it through the
 * methods below, and saves with `toBytes()`, which returns a complete .SON
 * file. An unedited document serialises to exactly the bytes it was opened
 * from.
 */

import type {
  ArrangeEntryEdit,
  ChannelConfig,
  EditedNote,
  EventChange,
  EventInfo,
  PlaySource,
  PlayTrack,
  SongData,
  TempoChange,
  TrackParams,
  Transport,
  UpgradeReport,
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

/** An open .SON file. Patterns are addressed by number (0-99), tracks 0-15. */
export interface SonDocument extends PlaySource {
  /** Current contents as app-facing song data. */
  songData(): SongData;
  /** Serialise to .SON file bytes. */
  toBytes(): Uint8Array;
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
  /** Every event of a track, notes and everything else, in file order. */
  eventList(pattern: number, track: number): EventInfo[];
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
   * Moves the notes and remembers how far, like the program.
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
  insertArrangeEntry(entry: ArrangeEntryEdit): number;
  updateArrangeEntry(index: number, entry: ArrangeEntryEdit): number;
  deleteArrangeEntry(index: number): boolean;
  setTimeSignature(numerator: number, denominator: number): boolean;
  setTransport(transport: Transport): void;
  /** Name a MIDI channel (1-16) on port A. */
  setChannelName(channel: number, name: string): void;
  /** Standard MIDI File of the whole song, with the app's channel map. */
  exportMidi(name: string, channels?: ChannelConfig): Uint8Array;
  /** One track as it plays in its pattern; empty when it plays nothing. */
  exportTrackMidi(pattern: number, track: number, name: string): Uint8Array;
  /** Returns the track's index in the target pattern, or -1 if it is full. */
  moveTrackToPattern(pattern: number, track: number, target: number): number;
  deleteTrack(pattern: number, track: number): boolean;
  setTempo(bpm: number): void;
  tempo(): number;
  /** Bring the song to the form Notator SL 3.21 gives it on load. */
  upgradeTo321(): UpgradeReport;
  /** Release the WASM memory held by this document. */
  close(): void;
}

/** Parse .SON bytes into an editable document. Throws on invalid files. */
export async function openSonDocument(
  buffer: ArrayBuffer,
): Promise<SonDocument> {
  const mod = await loadWasm();
  const doc = new mod.SonDocument(new Uint8Array(buffer));
  return {
    songData: () => doc.songData() as SongData,
    toBytes: () => doc.toBytes(),
    setTrackNotes: (pattern, track, notes) => {
      const [kept, changed, deleted, inserted] = doc.setTrackNotes(
        pattern,
        track,
        notes,
      );
      return { kept, changed, deleted, inserted };
    },
    rowTracks: (row) => doc.rowTracks(row) as PlayTrack[],
    patternTracks: (pattern) => doc.patternTracks(pattern) as PlayTrack[],
    patternTempoMap: (pattern) => doc.patternTempoMap(pattern) as TempoChange[],
    renamePattern: (pattern, name) => doc.renamePattern(pattern, name),
    eventList: (pattern, track) => doc.eventList(pattern, track) as EventInfo[],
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
    insertArrangeEntry: (entry) => doc.insertArrangeEntry(entry),
    updateArrangeEntry: (index, entry) => doc.updateArrangeEntry(index, entry),
    deleteArrangeEntry: (index) => doc.deleteArrangeEntry(index),
    setTimeSignature: (n, d) => doc.setTimeSignature(n, d),
    setTransport: (t) => doc.setTransport(t),
    setChannelName: (channel, name) => doc.setChannelName(0, channel, name),
    exportMidi: (name, channels) =>
      doc.exportMidi(
        name,
        new Uint8Array(channels?.programs ?? []),
        new Uint8Array(channels?.volumes ?? []),
        new Uint8Array(channels?.pans ?? []),
      ),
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
    close: () => doc.free(),
  };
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
