/* tslint:disable */
/* eslint-disable */

/**
 * Read-only FAT12 catalog. Directory-less material requires explicit opt-in.
 */
export class AtariDisk {
    free(): void;
    [Symbol.dispose](): void;
    entries(): any;
    constructor(data: Uint8Array, recover: boolean);
    songBytes(index: number): Uint8Array;
}

/**
 * An open `.SON` file that can be edited and saved.
 */
export class SonDocument {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The hardware input filter precedes the interrupt-level tap detector.
     * MIDI remote commands are interpreted later, in the main loop.
     */
    acceptsTempoTap(input_port: number, status: number, key: number, velocity: number): boolean;
    /**
     * Read all 8 Adaptive Groove sets (`Slot 7 +0x2868`), or `null` if Slot 7 is absent.
     */
    adaptiveGrooveSets(): any;
    /**
     * Insert a MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation event at `viewTick` (saves Undo).
     */
    addMidiMixerEvent(pattern: number, track: number, view_tick: number, event: any): number;
    /**
     * Create a score symbol (P_USER subtype 56, 58-75, 80-85) at view tick `tick`.
     * `value` is the lead data2 (variant, chord root, size, curvature),
     * `kind` the line kind (0-7: 0=Crescendo, 1=Decrescendo, 2=Line,
     * 3=Repeat Ending, 4/5=Open/Solid Arrow, 6/7=Line) or Graphic Tempo variant.
     * Returns the event index, or -1 if it cannot be made.
     */
    addSymbol(pattern: number, track: number, subtype: number, tick: number, value: number, channel: number, text: string | null | undefined, length_ticks: number, kind: number): number;
    /**
     * Insert a `P_USER 120/125/126/127` SysEx bulk-dump handshake event at `viewTick`.
     */
    addSysexHandshake(pattern: number, track: number, view_tick: number, handshake: any): number;
    /**
     * Insert a SysEx packet (`0xF0..0xF7` or unframed payload, >= 2 data bytes) at `viewTick`.
     */
    addSysexPacket(pattern: number, track: number, view_tick: number, bytes: Uint8Array): number;
    /**
     * Apply one gesture against the original entry indices before sorting.
     */
    applyArrangement(revision: string, writes: any): any;
    applyEventEdit(pattern: number, track: number, source_slot: number, revision: string, edit: any): number;
    applyHyperEdit(pattern: number, track: number, set: number, revision: string, edit: any): boolean;
    applyPianoRoll(pattern: number, track: number, source: number, revision: string, notes: any): Uint32Array;
    /**
     * Update a page's independent part or full-score line lengths (P_USER 84/85).
     */
    applyScoreFormat(pattern: number, track: number, revision: string, edit: any): boolean;
    /**
     * Apply a single gesture, including Shift-M and two-part spacing.
     */
    applyStaffChanges(changes: any): boolean;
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
     * Physical arrangement entries, edit revision and Undo ownership.
     */
    arrangementSnapshot(): any;
    /**
     * Read-only framing and wait metadata in the 3.21 dispatch order.
     */
    atariDumpPlan(pattern: number, track: number): any;
    audioTrigger(ms: number): number;
    backupDynamicsCopy(pattern: number, track: number, data: Uint8Array, expected: string): Uint8Array;
    /**
     * Recheck both versions before producing a separate file.
     */
    backupTimingCopy(pattern: number, track: number, data: Uint8Array, expected: string): Uint8Array;
    /**
     * Review changes to the physical track, then apply with the matching revision.
     */
    batchEdit(pattern: number, track: number, command: any, revision?: string | null): any;
    bufferClear(): void;
    bufferIncludeSysEx(enabled: boolean): void;
    bufferPacketCount(): number;
    bufferRecover(pattern: number, track: number, release: number, upper: boolean, thin?: boolean | null): any;
    /**
     * Enable/disable `Flags -> No Push near 1` on buffer recovery (`Shift+Return`).
     */
    bufferSetNoPushNear1(enabled: boolean): void;
    bufferSize(): number;
    bufferTruncated(): boolean;
    /**
     * Change the meter at a later bar line, or remove it with numerator 0.
     */
    changeMeter(tick: number, numerator: number, denominator: number): boolean;
    /**
     * Channel labels in wire order. Missing rows cannot be named.
     */
    channelNames(port: number): any;
    /**
     * Return a separate .SON. No editor state or undo slot changes.
     */
    cleanGrooveCopy(index: number, entry: any): Uint8Array;
    clearLtc(): void;
    clearMtc(): void;
    /**
     * Commit captured Unitor Learn Mode (`"smpteTap" | "smpteMidi" | "smpteIntern"`)
     * anchors into Slot 5 (`N:0x18510`, `C:0x2d672 -> C:0x3d0a6`).
     */
    commitUnitorLearn(mode: any, fps_code: number, anchors: any): number;
    /**
     * Compare one physical slot across two songs, without loading the other song.
     */
    compareBackup(pattern: number, track: number, data: Uint8Array): any;
    /**
     * Pattern Copy (`0xB4`, `C:0x2dcd6`).
     */
    copyPattern(src_pattern: number, dst_pattern: number, tracks_32: boolean, abort_on_conflict: boolean): boolean;
    /**
     * Track Copy (`0xB1`): `on_occupied` = `0` Cancel, `1` Exchange, `2` Merge.
     */
    copyTrack321(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number, on_occupied: number): boolean;
    /**
     * Copy `P_USER 1` tempo events from `(pattern, track)` into Slot 5 (`C:0x3ce14(copy!=0)`).
     */
    copyTrackTempoToRef(pattern: number, track: number, start_view_tick: number, end_view_tick: number, initial_tempo_10000: number, start_smpte: number, fps_code: number): number;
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
     * Create Fixed-Tempo Reference Track in Slot 5 (`C:0x3ce14(copy=0)`).
     */
    createFixedRef(start_view_tick: number, end_view_tick: number, tempo_10000: number, start_smpte: number, fps_code: number): number;
    /**
     * Create an empty track. Returns false if the slot is taken.
     */
    createTrack(pattern: number, track: number): boolean;
    /**
     * Atari interrupt timing for a pair of displayed locators in file ticks.
     */
    cycleTiming(left: number, right: number): any;
    /**
     * Probe the displayed right locator. Its stored value is earlier by
     * the pre-roll and one file tick. Return the displayed left or -1.
     */
    cycleWrapsAt(current_view_tick: number): number;
    /**
     * Remove arrangement entry `index`.
     */
    deleteArrangeEntry(index: number): boolean;
    /**
     * Delete one event.
     */
    deleteEvent(pattern: number, track: number, index: number): boolean;
    /**
     * Delete Slot 5 to `SLOT_UNDO` (`N:0x1505c`).
     */
    deleteRefTrack(): boolean;
    deleteScoreNote(pattern: number, track: number, index: number, tick: number, key: number): boolean;
    /**
     * Delete a score symbol.
     */
    deleteSymbol(pattern: number, track: number, index: number): boolean;
    /**
     * Delete a track.
     */
    deleteTrack(pattern: number, track: number): boolean;
    /**
     * Delete a track permanently without touching Undo (`trap #8 0x28`).
     */
    deleteTrackPermanent(pattern: number, track: number): boolean;
    /**
     * Delete a track with Notator 3.21 Undo (`trap #8 0x19` + `*Undo*  `).
     */
    deleteTrackWithUndo(pattern: number, track: number): boolean;
    /**
     * Read Slot 7 Drum Map (`+0x0B58..0x0E57`), or null if no Slot 7.
     */
    drumMap(): any;
    dynamicInputCopy(pattern: number, track: number, command: any, revision: string): Uint8Array;
    /**
     * Apply a user groove's DYNAMIC to the track's velocities. Returns the
     * number of notes changed, or -1 when `groove` is not 1-16.
     */
    dynamicTrack(pattern: number, track: number, groove: number): number;
    /**
     * Edit or erase a pinned symbol in one undoable transaction.
     */
    editScoreSymbol(pattern: number, track: number, change: any): number;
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
     * Source event indices and signed file ticks tied to a single track revision.
     */
    eventSnapshot(pattern: number, track: number): any;
    /**
     * Export a DAW/Reason-ready Standard MIDI File with full arrangement/loop
     * expansion, markers, key/time signatures, note sanitization, and smart GM mapping.
     */
    exportDawMidi(name: string, config: any, program_overrides: Uint8Array, options: any): Uint8Array;
    /**
     * Export a DAW/Reason-ready Standard MIDI File and return diagnostics + byte array.
     */
    exportDawMidiReport(name: string, config: any, program_overrides: Uint8Array, options: any): any;
    /**
     * One HR-16 pattern or song, using the original trigger assignments.
     */
    exportHr16Midi(index: number, slot: number, song: boolean, number: number): Uint8Array;
    /**
     * Export with General MIDI routing, mixer defaults and pinned source
     * programs. This leaves both the source file and cached song unchanged.
     */
    exportMappedMidi(name: string, config: any, program_overrides: Uint8Array): Uint8Array;
    /**
     * Export the whole song as a Standard MIDI File. `programs`, `volumes`
     * and `pans` override the per-source defaults. Accept 96 entries,
     * legacy 16-entry maps shared across all ports or empty slices.
     */
    exportMidi(name: string, programs: Uint8Array, volumes: Uint8Array, pans: Uint8Array): Uint8Array;
    /**
     * Export one pattern to Standard MIDI File bytes matching Notator SL 3.21 (`C:0x3ea8c`).
     */
    exportPatternMidi321(pattern: number): Uint8Array;
    /**
     * One ordered Standard MIDI File track per device port. Pattern zero
     * selects the arrangement. An empty song has no exportable data.
     */
    exportPortsMidi(name: string, pattern: number): Uint8Array;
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
     * Extract all SysEx packets and `P_USER 120/125/126/127` bulk-dump handshakes from a track
     * (with 0-based `viewTick`, consistent with `addSysexPacket` and `reassembleSysexStreams`).
     */
    extractBulkDump(pattern: number, track: number): any;
    /**
     * `Lines -> Extract One Line` (`0x43`): returns destination slot, or -1 if none.
     */
    extractOneLine(pattern: number, track: number, high_priority: boolean): number;
    faderMessage(movement: any): any;
    faderTrack(pattern: number, track: number): any;
    /**
     * Fittime Mode 1 (`C:0x2c83c`): recompute `endTick` from `startTick`, `smpteSubframes`, `tempo10000`.
     */
    fittimeComputeEndTick(state: any, code?: number | null): any;
    /**
     * Fittime Mode 2 (`C:0x2c892`): recompute `tempo10000` into `[250000, 2500000]`.
     */
    fittimeComputeTempo(state: any, edited_smpte: boolean, code?: number | null): any;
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
     * Inspect a draft template before applying it or taking it to an ST.
     */
    grooveTemplateRisk(entry: any): any;
    /**
     * Set a track's GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none.
     */
    grooveTrack(pattern: number, track: number, groove: number): boolean;
    hasTimecode(): boolean;
    /**
     * State just before the first unqueued tick after a live note edit.
     */
    heldBefore(row: number | null | undefined, pattern: number, file_tick: number, source_slot: number): any;
    /**
     * Humanize: move each note at random by up to `ticks` / 2 either way.
     */
    humanizeTrack(pattern: number, track: number, ticks: number, seed: number): boolean;
    /**
     * Draw or update a Hyper Edit event in `(pattern, track)` using Slot 7 `setIndex` (`0..7`)
     * and `laneIndex` (`0..15`) at `viewTick` (`C:0x2476c`, `C:0x24af6`, `C:0x24f92`).
     */
    hyperDrawEvent(pattern: number, track: number, set_index: number, lane_index: number, view_tick: number, value: number): boolean;
    /**
     * Vertically offset all events matching Hyper Edit `(setIndex, laneIndex)` (`C:0x24a52`).
     */
    hyperOffsetLane(pattern: number, track: number, set_index: number, lane_index: number, delta: number): number;
    /**
     * Read all 8 Hyper Edit Sets from Slot 7 (`+0x1E10..+0x264F`), or `null`.
     */
    hyperSets(): any;
    hyperSnapshot(pattern: number, track: number, set: number): any;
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
     * Insert a Score Lyric using NOTATOR.FTN's native 99-char packing (`F:0x4346..0x4688`).
     */
    insertLyricFtn(pattern: number, track: number, file_tick: number, y_offset: number, font_style: number, text: string): number;
    insertScoreNote(pattern: number, track: number, note: any, transpose: number, written?: boolean | null): boolean;
    /**
     * Make an unused pattern addressable without writing to the file.
     */
    inspectPattern(pattern: number): boolean;
    /**
     * Last event and live clock at the timer limit for recorded interrupt inputs.
     */
    interruptEnding(schedule: any): any;
    /**
     * Read keyboard and pointer commands without executing them.
     */
    keyMacros(): any;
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
     * Input Handling is also available on an empty song.
     */
    liveTransformNames(): any;
    /**
     * Load a `.ARR` file into Slot 3 (`C:0x18bb2`).
     */
    loadArr(data: Uint8Array, repair: boolean): boolean;
    /**
     * Load a `.PAT` file into `pattern` (`C:0x18ece`). Returns a `LoadPatReport`.
     */
    loadPat(pattern: number, data: Uint8Array, file_stem?: string | null): any;
    loadPrt(data: Uint8Array): void;
    /**
     * Load raw `.REF` bytes into Slot 5 (`C:0x18c86`, saves old Slot 5 to Undo).
     */
    loadRef(bytes: Uint8Array): any;
    /**
     * Load a `.SEQ` file into a pattern track (`C:0x19400`).
     */
    loadSeq(pattern: number, track: number, data: Uint8Array): boolean;
    /**
     * `File -> Load Setup` (`C:0x17cfc`): selectively copy setup sections from another `.SON` file.
     */
    loadSetupFromBytes(src_son: Uint8Array, flags: any): boolean;
    /**
     * Exact Notator SL 3.21 Locate Chasing (`N:0x16e7c`, `N:0x16c64`, `N:0x19214`).
     */
    locateChase(target_view_tick: number, arrange_mode: boolean, active_pattern: number, silent: boolean): any;
    locatorMemory(key: number, store: boolean): any;
    /**
     * Attach or remove one sign on the selected source notes in a single undo.
     */
    markNotes(pattern: number, track: number, targets: any, mark: any): boolean;
    /**
     * Merge all tracks of `pattern` into one timeline using Notator's `PlayAlgorithm`
     * (`"newInterleaved"` or `"oldTrackByTrack"`, `N:0x17c1c..0x17c50`).
     */
    mergePatternTracks(pattern: number, algo: any): any;
    /**
     * Merge `src` track into `dst` track (`C:0x2ea8a`).
     */
    mergeTracks(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number): boolean;
    /**
     * Read Slot 7 MIDI Meaning table (`+0x2826..+0x283B`), or null if no Slot 7.
     */
    midiMeaning(): any;
    /**
     * List all MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation events in `(pattern, track)`.
     */
    midiMixerEvents(pattern: number, track: number): any;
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
    muteGroup(key: number, store: boolean, index: number, revision: string): boolean;
    nameParts(changes: any): void;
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
     * Identify changes to everything except the notes of one track.
     */
    nonNoteRevision(pattern: number, track: number): any;
    /**
     * `Functions -> Normalize` (`C:0x19f0e`), optionally against a second track's header.
     */
    normalizeTrack(pattern: number, track: number, against_pattern?: number | null, against_track?: number | null): boolean;
    /**
     * Read Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
     */
    noteAttributes(pattern: number, track: number, event_index: number): any;
    /**
     * Read Slot 7 Notepad (`{ lines: string[16], autoOpen: boolean }`), or null if no Slot 7.
     */
    notepad(): any;
    /**
     * A bounded clip of a running pattern, in file ticks.
     */
    openPatternTracks(pattern: number, from: number, length: number): any;
    /**
     * A bounded continuation of the final Arrange entry, in file ticks.
     */
    openRowTracks(from: number, length: number): any;
    /**
     * Tempo changes from the same bounded banks as openRowTracks and openPatternTracks.
     */
    openTempoMap(pattern: number | null | undefined, from: number, length: number): any;
    openingTiming(entries: any, scan_events: number): any;
    /**
     * Check stored counts against Undo, a song backup or the complete SysEx
     * bytes of this track. The reference stays outside the open document.
     */
    packetRecovery(pattern: number, track: number, data: Uint8Array, capture: boolean): any;
    packetRecoveryCopy(pattern: number, track: number, expected: string, data: Uint8Array, capture: boolean): Uint8Array;
    /**
     * Put the remembered track into a slot, replacing what is there.
     */
    pasteTrack(pattern: number, track: number): boolean;
    /**
     * Like the Arrange cursor, this does not alter serialised song data.
     */
    patternMuteSource(row: number, chain?: number | null): void;
    /**
     * 99-pattern occupancy & Arrange chain grid (`Options -> Pattern Overview`, `C:0x3acf6`).
     */
    patternOverview(): any;
    /**
     * Tempo over time when pattern `pattern` plays on its own.
     */
    patternTempoMap(pattern: number): any;
    /**
     * Preview or atomically apply a track-panel timing gesture.
     */
    patternTiming(pattern: number, track: number, scope: any, command: any, revision?: string | null): any;
    /**
     * What pattern `pattern` plays on its own: an array of PlayTrack objects.
     */
    patternTracks(pattern: number): any;
    performanceMemories(): any;
    /**
     * Editable pairs in exact file ticks, resolving a linked track to its owner.
     */
    pianoRoll(pattern: number, track: number): any;
    /**
     * Place a symbol at the displayed position of a score, including loops.
     */
    placeScoreSymbol(pattern: number, track: number, symbol: any, written?: boolean | null): number;
    /**
     * Send all global state, the occupied slots in order and only the
     * tracks that differ from the last successful player update. Compare
     * the complete projected track, including ghosts and global effects.
     * songData remains an independent full read for every other consumer.
     */
    playerUpdate(reset: boolean): any;
    previewHyperEdit(pattern: number, track: number, set: number, revision: string, edit: any): any;
    /**
     * Preview the resnapped meter changes while the song settings are open.
     */
    previewTimeSignature(numerator: number, denominator: number): any;
    /**
     * Calculate a preview with the same 3.21 routine, without writing
     * to the shared Universal Map / Drum Map storage.
     */
    previewUniversalMap(values: Uint8Array, op: number): Uint8Array;
    /**
     * Read Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
     */
    printPageLayout(): any;
    /**
     * Read full Slot 6 Printer Adaptation (`CR3 Tree 3`, pin geometry & ESC/P byte sequences).
     */
    printerAdaptation(): any;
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
     * 1/48, 1/64, 1/96; 10 = off (reads the saved offsets in this mode).
     * `mode`: 0 Musical Quantize I, 1 II (the program's default),
     * 2 Capture, 3 On & Off, 4 On, 5 All. 11-18 = the song's Adaptive
     * Groove sets 1-8 (false when the song has none).
     */
    quantizeTrack(pattern: number, track: number, index: number, mode: number): boolean;
    readLtcEdges(edges: Uint32Array, rate: number): any;
    /**
     * Complete frames received from the selected sync interface.
     * Only issue a playback window if the reference is monotone and
     * matches the incoming standard. Full Frame and reverse are locates.
     */
    readMtc(bytes: Uint8Array, timestamp_ms: number): any;
    /**
     * Reassemble logical SysEx streams across `P_USER 126` (`WaitBytesContinue`) splits.
     */
    reassembleSysexStreams(pattern: number, track: number): any;
    /**
     * For a single offline comparison boundary. The player never sets this clock.
     */
    recordAtariBoundaryClock(ticks: Float64Array, before_poll: boolean): void;
    /**
     * Cancel an active recording session without mutating the song.
     */
    recordCancel(): void;
    /**
     * Commit active recording session into the `.SON` image (`C:0x2d672` + `C:0x3062e`).
     */
    recordCommit(): any;
    recordCycleReplace(replace: boolean): void;
    /**
     * Handle Cycle wrap during recording (`N:0x15ee2`).
     * Returns `{ rewindViewTick, noteOffs }`.
     */
    recordCycleWrap(): any;
    recordDeleteLayer(layer?: number | null): any;
    recordFaders(pattern: number, track: number, edit: any): any;
    recordGroupRecall(view_tick: number, key: number, index: number, revision: string): number;
    /**
     * Pinned web editor. Its timeline is already relative to the target
     * track, even when recording on a continuation row or an upbeat.
     */
    recordInPattern(cycle: boolean, left: number, release: number, transpose: number): void;
    /**
     * Ingest a live MIDI message during recording (timestamp in signed view ticks relative to Bar 1,
     * allowing negative Count-In / Bar-1 anticipation ticks!).
     */
    recordIngestMidi(input_port: number, view_tick: number, bytes: Uint8Array): any;
    recordKeys(revision: string, trigger: any, keys: any): any;
    /**
     * Low nibble is zero-based layer, upper sixteen bits are the mask.
     * This query runs on input and must not allocate a new object per byte.
     */
    recordLayerState(): number;
    recordMute(view_tick: number, target_slot: number, muted: boolean): boolean;
    recordMuteGroup(view_tick: number, before: number, after: number): number;
    /**
     * Notify active recording session of target-track playback notes (`N:0x19ffc`) for punch-in clipping.
     */
    recordNotePlayback(is_on: boolean, pitch: number, ch: number): void;
    /**
     * Sample the visible position independently from the scheduling window.
     */
    recordObservePosition(view_tick: number): number;
    /**
     * Audition the temporary take only. Positions are local to the
     * selected track, and output times are relative to the requested start.
     */
    recordPreview(from: number, through: number): any;
    /**
     * Trigger manual or Autodrop Punch-In (`N:0x145ca(1)`). Returns MIDI NoteOffs to send.
     */
    recordPunchIn(view_tick: number): any;
    /**
     * Trigger manual or Autodrop Punch-Out (`N:0x145ca(0)`). Returns MIDI NoteOffs to send.
     */
    recordPunchOut(view_tick: number): any;
    /**
     * The operator may change the Functions setting during a live take.
     */
    recordQuantizeMode(mode: number): void;
    /**
     * Enable/disable `Flags -> No Push near 1` (`0x1DDD..=0x1DFF -> 0x1E00`) on the active take.
     */
    recordSetNoPushNear1(enabled: boolean): void;
    /**
     * Start a real-time recording session (`mode`: `"fresh"` | `"overdub"` | `"punch"` | `"tempo"`).
     */
    recordStart(mode: string, pattern: number, track: number, channelize: boolean, arrange_transpose: number, quantize_mode?: number | null): void;
    /**
     * Transport start tick in view ticks with optional Count-In (`C:0x17ad4`).
     */
    recordStartTick(use_count_in: boolean, arrange_mode: boolean, current_view_tick: number): number;
    recordTempo(view_tick: number, bpm: number): boolean;
    recordThinEvents(enabled: boolean): void;
    recordTrigger(view_tick: number): boolean;
    /**
     * Read Slot 5 Reference Track (`{ header, events }`), or `null` if unallocated.
     */
    refTrack(): any;
    /**
     * Distinguish a valid pickup at tick -1 from a missing lookup.
     */
    referenceTick(smpte_subframes: number, snap_to_frame: boolean): number | undefined;
    /**
     * Rename a pattern (8 characters). False if the song has no setup block.
     */
    renamePattern(pattern: number, name: string): boolean;
    /**
     * Rename a track (8 characters).
     */
    renameTrack(pattern: number, track: number, name: string): void;
    /**
     * Independent local copy containing only a damaged track's readable MIDI prefix.
     */
    repairedTrackCopy(pattern: number, track: number): Uint8Array;
    resetAudioTrigger(): void;
    /**
     * Read RMG configuration (8 banks × 16 templates + 16 snapshots) from Slot 7, or `null`.
     */
    rmgConfig(): any;
    /**
     * Evaluate RMG template at `(bank 0..7, channel 0..15)` with `value` (`0..127`),
     * returning emitted MIDI/SysEx bytes or `null` if disabled (`N:0x1418a`).
     */
    rmgEvaluate(bank: number, channel: number, value: number): any;
    /**
     * Two-pass RMG MIDI Learn (`C:0x1cb9a`): derives an `RmgTemplate` from two captured messages.
     */
    rmgMidiLearn(pass1: Uint8Array, pass2: Uint8Array): any;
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
     * Read the current adaptation or preview a draft without changing Undo.
     */
    savePrt(layout: any): Uint8Array;
    /**
     * Save Slot 5 Reference Track to raw `.REF` bytes (`C:0x18ca2`).
     */
    saveRef(): Uint8Array;
    /**
     * Save a single track as raw `.SEQ` bytes (`C:0x1921a`).
     */
    saveSeq(pattern: number, track: number): Uint8Array;
    savedDynamicsCopy(expected: string): Uint8Array;
    /**
     * Inspect both physical tracks without disturbing any Undo history.
     */
    savedTake(): any;
    /**
     * Swap only in a verified, independent download.
     */
    savedTakeCopy(expected: string): Uint8Array;
    /**
     * Copy exact event timing from the Undo slot, keeping the current routing and other settings.
     */
    savedTimingCopy(expected: string): Uint8Array;
    /**
     * Read Slot 7 Score Font Styles (`+0x27B0..+0x2825`), or `null` if no Slot 7.
     */
    scoreFontStyles(): any;
    /**
     * Read Slot 7 Score Fonts (`+0x2650..+0x27AF`), or `null` if no Slot 7.
     */
    scoreFonts(): any;
    /**
     * Read/write `.SON` header `0x03C` (Score inter-system spacing) & `0x03E` (top margin).
     */
    scoreVerticalSpacing(): any;
    /**
     * Segment Copy (`0xB2`, `C:0x2e4ca`).
     */
    segmentCopy(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number, opts: any): boolean;
    /**
     * Write one Adaptive Groove set (`setIndex` in `0..8`) into `Slot 7 +0x2868`.
     */
    setAdaptiveGrooveSet(set_index: number, set: any): boolean;
    /**
     * Set `.SON` header `0x324` (`ARRANGE` switch: ON vs Pattern mode).
     */
    setArrangeMode(enabled: boolean): void;
    /**
     * Write 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
     */
    setArrangeTransposeDisabledMask(port: number, mask: number): void;
    /**
     * Name a MIDI channel (1-16) on a port (A-F).
     */
    setChannelName(port: number, channel: number, name: string): boolean;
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
     * Write up to 8 Hyper Edit Sets to Slot 7 (preserving untouched header pad bytes).
     */
    setHyperSets(sets: any): boolean;
    /**
     * Write MIDI Input Handling (mirroring bit 0 from bit 1 per `C:0x13754`).
     */
    setInputHandling(ih: any): boolean;
    /**
     * Write Slot 7 MIDI Meaning table.
     */
    setMidiMeaning(mm: any): boolean;
    /**
     * Write Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
     */
    setNoteAttributes(pattern: number, track: number, event_index: number, attrs: any): boolean;
    /**
     * Write up to 16 lines to Slot 7 Notepad (Atari ST encoding, zero-filled).
     */
    setNotepad(lines: any): boolean;
    /**
     * Write Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
     */
    setPrintPageLayout(layout: any): void;
    /**
     * Write full Slot 6 Printer Adaptation (`CR3 Tree 3`).
     */
    setPrinterAdaptation(adaptation: any): void;
    /**
     * Write RMG configuration to Slot 7 (preserving untouched raw metadata bytes).
     */
    setRmgConfig(cfg: any): boolean;
    /**
     * Write Slot 7 Score Font Styles (`+0x27B0..+0x2825`).
     */
    setScoreFontStyles(styles: any): boolean;
    /**
     * Write Slot 7 Score Fonts (`+0x2650..+0x27AF`).
     */
    setScoreFonts(fonts: any): boolean;
    setScoreVerticalSpacing(system_distance: number, top_margin: number): void;
    /**
     * Write SMPTE frame rate code to Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     */
    setSmpteFps(code: number): boolean;
    /**
     * Write Soft Link event filter & SysEx Thru (`hdr 0x05D bit 0`, `0x05E`).
     */
    setSoftLink(settings: any): void;
    /**
     * Write song-level Options/Flags (use `setHiRes1536` to scale song ticks).
     */
    setSongFlags(flags: any): void;
    /**
     * Set the Slot 7 style for Text or Lyrics (`0..=15`). Chords use global styles.
     */
    setSymbolFontStyle(pattern: number, track: number, index: number, font_style: number): boolean;
    /**
     * Update a score symbol's graphic `(xOffset, yOffset)` (`-64..=+63`, centered on `0x40`).
     */
    setSymbolOffset(pattern: number, track: number, index: number, x_offset: number, y_offset: number): boolean;
    /**
     * Replace a Text, Chord or Lyrics text (or a Repeat Ending label) with
     * the program's dialog rule; empty text deletes the symbol.
     */
    setSymbolText(pattern: number, track: number, index: number, text: string): boolean;
    /**
     * Change a symbol's value (variant, chord root 0-11, size ...).
     */
    setSymbolValue(pattern: number, track: number, index: number, value: number): boolean;
    setSyncDelay(ticks: number): void;
    /**
     * Write Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
     */
    setSyncOffset(subframes: number): boolean;
    /**
     * Set the song tempo in BPM.
     */
    setTempo(bpm: number): void;
    /**
     * Write 32-byte Tempo Interpreter config to Slot 7 (`+0x1258`).
     */
    setTempoInterpreter(cfg: any): boolean;
    /**
     * Set the time signature using the original beat table.
     */
    setTimeSignature(numerator: number, denominator: number): boolean;
    /**
     * Write Track Display/Score Parameters (enforcing `0x78->0x70` voice & `-96..=96` transpose clamps).
     */
    setTrackDisplayParams(pattern: number, track: number, params: any): boolean;
    /**
     * Toggle `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
     */
    setTrackDrumMapEnabled(pattern: number, track: number, enabled: boolean): boolean;
    /**
     * Write per-track Hyper Edit view state (`trk_hdr +0x0C`, `enabled` + `setIndex`).
     */
    setTrackHyperState(pattern: number, track: number, state: any): boolean;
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
     * Write decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
     */
    setTrackStaffStyle(pattern: number, track: number, style: any): boolean;
    /**
     * Set cycle, click, count-in and locators from a Transport object.
     */
    setTransport(transport: any): void;
    /**
     * Write 128-byte Universal Map `map_index` (`0..=4`).
     */
    setUniversalMap(map_index: number, values: Uint8Array): boolean;
    /**
     * Write one User Groove (`index` in `0..16`).
     */
    setUserGroove(index: number, entry: any): boolean;
    /**
     * Shift Slot 5 SMPTE anchors in-place by signed `deltaSubframes` (`C:0x2c382`).
     */
    shiftRefSmpte(delta_subframes: number): boolean;
    /**
     * Shift Slot 5 event ticks in-place by signed `deltaViewTicks` (`N:0x1582c`).
     */
    shiftRefTicks(delta_view_ticks: number): boolean;
    /**
     * Smooth, thin jitter, recalculate BPM100, and resample Slot 5 (`C:0x3d0a6`).
     */
    smoothAndRebuildRef(): number;
    /**
     * Read SMPTE frame rate code from Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     */
    smpteFps(): number;
    /**
     * Convert SMPTE subframes -> view tick via Slot 5, retaining half ticks.
     */
    smpteToTick(smpte_subframes: number, snap_to_frame: boolean): number;
    /**
     * Read Soft Link event filter & SysEx Thru (`hdr 0x05C..0x05F`, `C:0x3c8a2`).
     */
    softLink(): any;
    /**
     * The current state as a SongData object.
     */
    songData(): any;
    /**
     * Read song-level Options/Flags (`hdr 0x325, 0x329..0x32F, 0x375` + `slot7 + 0x1282`).
     */
    songFlags(): any;
    /**
     * Pin a step session to a reviewed source without changing the document.
     */
    stepInputArm(pattern: number, track: number, file_tick: number, revision: string): any;
    /**
     * Initialize / configure Step-Time Input (`C:0x1d256`).
     */
    stepInputConfigure(active: boolean, nominal_view_ticks: number, gate_percent: number, cursor_view_tick: number): any;
    /**
     * Step-Time Input `TAB` rest (`C:0x207fe`): returns the cursor in view ticks.
     */
    stepInputInsertRest(): number;
    /**
     * Feed a MIDI NoteOn / NoteOff to Step-Time Input (`C:0x1d32c`, `C:0x1fc0e`).
     * Returns the cursor in view ticks, advancing on NoteOff.
     */
    stepInputMidi(pattern: number, track: number, status: number, data1: number, data2: number): number;
    /**
     * Project into an unsaved editor draft. No document mutation.
     */
    stepInputProject(status: number, velocity: number): any;
    /**
     * Current Step-Time Input state snapshot.
     */
    stepInputState(): any;
    /**
     * Exchange (swap) two tracks in place (`C:0x1a99e`).
     */
    swapTracks(src_pattern: number, src_track: number, dst_pattern: number, dst_track: number): boolean;
    /**
     * Read/write `.SON` header `0x008` (`SyncDELAY` in ticks, `-999..=9999`).
     */
    syncDelay(): number;
    /**
     * Read Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
     */
    syncOffset(): number | undefined;
    /**
     * Local 3.21 transmission estimate. Does not open a port or change the song.
     */
    sysexTiming(pattern: number, track: number): any;
    /**
     * Compute the Atari dialog's three dependent parameters together.
     * The finest step is one file tick, even in 1536 mode.
     */
    tapStepConfig(index: number): any;
    /**
     * Process one live Tap Tempo tap (`N:0x10d4a..0x10fa4`). `timestampMs` is monotonic ms.
     */
    tapTempo(timestamp_ms: number, cur_view_tick: number, playing: boolean): any;
    /**
     * Reset Tap Tempo runtime state.
     */
    tapTempoReset(): void;
    /**
     * Song tempo in BPM.
     */
    tempo(): number;
    /**
     * Read 32-byte Tempo Interpreter config from Slot 7 (`+0x1258`).
     */
    tempoInterpreter(): any;
    /**
     * Process live MIDI input through Notator's Input Filter & MIDI Thru (`N:0x149dc`)
     * for monitoring while stopped or playing.
     */
    thruProcessMidi(pattern: number, track: number, input_port: number, bytes: Uint8Array, arrange_transpose: number, buffer_tick?: number | null): any;
    /**
     * Convert view tick -> SMPTE subframes via Slot 5 (`C:0x39b48`), or `-1` if unavailable.
     */
    tickToSmpte(view_tick: number): number;
    /**
     * Locate within Slot 5 Reference track at `(fpsCode, frame, direction)` (`timecode::Reference::locate`).
     */
    timecodeLocate(fps_code: number, frame: number, direction: number): any;
    /**
     * Preview on a scratch image, or apply only the reviewed result.
     */
    timingEdit(pattern: number, track: number, command: any, revision?: string | null): any;
    /**
     * Serialise to `.SON` bytes.
     */
    toBytes(): Uint8Array;
    /**
     * Read Track Display/Score Parameters (`trk_hdr + 0x0B, +0x1F..=0x2B`).
     */
    trackDisplayParams(pattern: number, track: number): any;
    /**
     * Read `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
     */
    trackDrumMapEnabled(pattern: number, track: number): boolean;
    /**
     * Run a Functions-menu operation on a track (see [`crate::functions`]):
     * `double-speed`, `half-speed`, `delete-short-notes` (arg = minimum
     * length in ticks), `force-legato`, `overlap-correction` (arg 1 =
     * delete notes that start with the previous one). The old track goes to
     * the undo slot as in the program. Returns false when the track is empty.
     */
    trackFunction(pattern: number, track: number, name: string, arg: number): boolean;
    /**
     * Read per-track Hyper Edit view state (`trk_hdr +0x0C`).
     */
    trackHyperState(pattern: number, track: number): any;
    /**
     * Batch read a track's Staff Style (`CR3.RSC` tree 9) + every NoteOn's channel and
     * `SingleNoteAttributes` (`SUP16.RSC` tree 30), automatically following Ghost Tracks.
     */
    trackScoreMetadata(pattern: number, track: number): any;
    /**
     * Read decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
     */
    trackStaffStyle(pattern: number, track: number): any;
    /**
     * Read the 11 sets without opening the original destructive mode selector.
     */
    transformBank(pattern: number, track: number): any;
    transformEdit(pattern: number, track: number, change: any, revision?: string | null): any;
    transformHistory(): any;
    /**
     * Multi-Track Transform (`C:0x3284a`): apply stored transform set `set_index`
     * (`0..11`) across patterns matching `opts`. Returns number of tracks processed.
     */
    transformMulti(ref_pattern: number, ref_track: number, set_index: number, opts: any): number;
    /**
     * Transform `P_USER 1` tempo events on a track (or `pattern == 0xFFFF` for Slot 5) (`C:0x33040`).
     */
    transformTempoEvents(pattern: number, track: number, start_view_tick: number, end_view_tick: number, op: any): number;
    undoArrangement(revision: string): void;
    /**
     * Notator 3.21 Track Undo (`0x8E`): swaps Undo slot 2 back into the track
     * recorded in header word `0x24`. Returns the restored slot, or -1 if none.
     */
    undoTrack(): number;
    undoTransform(): boolean;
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
     * Replace an existing `0xF0` SysEx event at `eventIndex` with new payload bytes.
     */
    updateSysexPacket(pattern: number, track: number, event_index: number, bytes: Uint8Array): boolean;
    upgradeResetsChannelNames(): boolean;
    /**
     * Bring the song to the form Notator SL 3.21 gives it on load (setup
     * block, header defaults, track header flags). Returns what changed.
     */
    upgradeTo321(): any;
    /**
     * Read all 16 User Grooves (`0x330..0x36F`).
     */
    userGrooves(): any;
}

/**
 * Lookup one value in a 128-byte Universal Map (`options::apply_universal_map`).
 */
export function applyUniversalMap(values: Uint8Array, val: number): number;

/**
 * Return packed pixels after checking the header and each run in the page.
 */
export function decodeGemImg(data: Uint8Array): Uint8Array;

/**
 * Transfer individual bitmaps without converting dots to JS numbers.
 */
export function decodePrinterJob(driver: Uint8Array, data: Uint8Array): Array<any>;

/**
 * Compare a single captured Atari print job using its local .PRT file.
 */
export function decodePrinterPage(driver: Uint8Array, data: Uint8Array): Uint8Array;

/**
 * Convert a track delay in file ticks to tenths of a millisecond (`0.1 ms`
 * units) exactly as Notator SL 3.21's `Delay in ms` UI displays it (`C:0x38a4a`).
 */
export function delayTicksToTenthsMs(ticks: number, bpm_100: number, hi_res_1536: boolean): number;

/**
 * Encode a monochrome page, packed MSB first with byte-aligned rows.
 */
export function encodeGemImg(pixels: Uint8Array, width: number, height: number, pixel_word: number): Uint8Array;

/**
 * Export a .SON file to a DAW/Reason-ready Standard MIDI File.
 */
export function export_daw_midi_wasm(data: Uint8Array, song_name: string): Uint8Array;

/**
 * Export a .SON file to Standard MIDI File bytes.
 */
export function export_midi_wasm(data: Uint8Array, song_name: string): Uint8Array;

export function formatTimecode(code: number, sf: number, precise: boolean): string;

/**
 * Exact `NOTATOR.FTN` `F:0x2ab3b` / `F:0x00df84` Graphic Tempo (`P_USER 74`) BPM calculation.
 */
export function graphicTempoBpm(variant: number, song_bpm_100: number): number;

export function ltcPcm(code: number, first: number, rate: number, offset: number, count: number): Int16Array;

export function ltcSamples(code: number, frames: number, rate: number): number;

/**
 * Convert a Notator `MidiMixerEvent` (`P_FLAG`/`P_LEVEL`) into exact 3-byte hardware Pitch Bend (`N:0x115f0`).
 */
export function midiMixerToPitchBend(event: any, muted: boolean, restored_level?: number | null): any;

/**
 * MTC Full Frame SysEx packet (`F0 7F <dev> 01 01 hh mm ss ff F7`, `timecode::full_frame`).
 */
export function mtcFullFrame(fps_code: number, frame: number, device: number): Uint8Array;

/**
 * MTC 8-nibble Quarter Frame sequence (`[[0xF1, nn]; 8]`, `timecode::quarter_frames`).
 */
export function mtcQuarterFrames(fps_code: number, frame: number): any;

/**
 * Decode a browser-selected GDOS font. Font data is kept separate from the song.
 */
export function parseGdosFont(data: Uint8Array, notator_order?: boolean | null): any;

export function parseTimecode(code: number, label: string): number;

/**
 * Parse a .SON file and return the SongData as a JS object.
 */
export function parse_son_wasm(data: Uint8Array): any;

/**
 * Standard 7-bit 2's-complement Roland / Yamaha SysEx checksum.
 */
export function rolandChecksum(bytes: Uint8Array): number;

/**
 * Exact 16-channel MIDI packet list for `MIDI -> SEND TO MIDI` (`N:0x18d64..0x18d82`).
 */
export function sendMidiCommandBytes(command: string): any;

/**
 * Exact Notator SL 3.21 MIDI Manufacturer ID lookup (`C:0x2a022`).
 */
export function sysexManufacturerName(id: number): string | undefined;

/**
 * Standard 7-bit XOR SysEx checksum.
 */
export function xorChecksum(bytes: Uint8Array): number;

/**
 * Yamaha 7-bit 2's-complement SysEx checksum.
 */
export function yamahaChecksum(bytes: Uint8Array): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_ataridisk_free: (a: number, b: number) => void;
    readonly __wbg_sondocument_free: (a: number, b: number) => void;
    readonly applyUniversalMap: (a: number, b: number, c: number) => [number, number, number];
    readonly ataridisk_entries: (a: number) => [number, number, number];
    readonly ataridisk_new: (a: number, b: number, c: number) => [number, number, number];
    readonly ataridisk_songBytes: (a: number, b: number) => [number, number, number, number];
    readonly decodeGemImg: (a: number, b: number) => [number, number, number, number];
    readonly decodePrinterJob: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly decodePrinterPage: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly delayTicksToTenthsMs: (a: number, b: number, c: number) => number;
    readonly encodeGemImg: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly export_daw_midi_wasm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly export_midi_wasm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly formatTimecode: (a: number, b: number, c: number) => [number, number];
    readonly graphicTempoBpm: (a: number, b: number) => number;
    readonly ltcPcm: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly ltcSamples: (a: number, b: number, c: number) => number;
    readonly midiMixerToPitchBend: (a: any, b: number, c: number) => [number, number, number];
    readonly mtcFullFrame: (a: number, b: number, c: number) => [number, number];
    readonly mtcQuarterFrames: (a: number, b: number) => [number, number, number];
    readonly parseGdosFont: (a: number, b: number, c: number) => [number, number, number];
    readonly parseTimecode: (a: number, b: number, c: number) => number;
    readonly parse_son_wasm: (a: number, b: number) => [number, number, number];
    readonly rolandChecksum: (a: number, b: number) => number;
    readonly sendMidiCommandBytes: (a: number, b: number) => [number, number, number];
    readonly sondocument_acceptsTempoTap: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly sondocument_adaptiveGrooveSets: (a: number) => [number, number, number];
    readonly sondocument_addMidiMixerEvent: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_addSymbol: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number];
    readonly sondocument_addSysexHandshake: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_addSysexPacket: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_applyArrangement: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_applyEventEdit: (a: number, b: number, c: number, d: number, e: number, f: number, g: any) => [number, number, number];
    readonly sondocument_applyHyperEdit: (a: number, b: number, c: number, d: number, e: number, f: number, g: any) => [number, number, number];
    readonly sondocument_applyPianoRoll: (a: number, b: number, c: number, d: number, e: number, f: number, g: any) => [number, number, number, number];
    readonly sondocument_applyScoreFormat: (a: number, b: number, c: number, d: number, e: number, f: any) => [number, number, number];
    readonly sondocument_applyStaffChanges: (a: number, b: any) => [number, number, number];
    readonly sondocument_arrToPatt: (a: number, b: any) => [number, number, number];
    readonly sondocument_arrangeCopy: (a: number, b: any) => [number, number, number];
    readonly sondocument_arrangeEntries: (a: number) => [number, number, number];
    readonly sondocument_arrangeTransposeDisabledMask: (a: number, b: number) => number;
    readonly sondocument_arrangementSnapshot: (a: number) => [number, number, number];
    readonly sondocument_atariDumpPlan: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_audioTrigger: (a: number, b: number) => number;
    readonly sondocument_backupDynamicsCopy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly sondocument_backupTimingCopy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly sondocument_batchEdit: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number];
    readonly sondocument_bufferClear: (a: number) => void;
    readonly sondocument_bufferIncludeSysEx: (a: number, b: number) => void;
    readonly sondocument_bufferPacketCount: (a: number) => number;
    readonly sondocument_bufferRecover: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_bufferSetNoPushNear1: (a: number, b: number) => void;
    readonly sondocument_bufferSize: (a: number) => number;
    readonly sondocument_bufferTruncated: (a: number) => number;
    readonly sondocument_changeMeter: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_channelNames: (a: number, b: number) => [number, number, number];
    readonly sondocument_cleanGrooveCopy: (a: number, b: number, c: any) => [number, number, number, number];
    readonly sondocument_clearLtc: (a: number) => void;
    readonly sondocument_clearMtc: (a: number) => void;
    readonly sondocument_commitUnitorLearn: (a: number, b: any, c: number, d: any) => [number, number, number];
    readonly sondocument_compareBackup: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_copyPattern: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly sondocument_copyTrack321: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_copyTrackTempoToRef: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly sondocument_copyTrackToClipboard: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_copyTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_createFixedRef: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly sondocument_createTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_cycleTiming: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_cycleWrapsAt: (a: number, b: number) => number;
    readonly sondocument_deleteArrangeEntry: (a: number, b: number) => number;
    readonly sondocument_deleteEvent: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteRefTrack: (a: number) => number;
    readonly sondocument_deleteScoreNote: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_deleteSymbol: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_deleteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_deleteTrackPermanent: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_deleteTrackWithUndo: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_drumMap: (a: number) => [number, number, number];
    readonly sondocument_dynamicInputCopy: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number, number];
    readonly sondocument_dynamicTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_editScoreSymbol: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_editUniversalMap: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_eventList: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_eventSnapshot: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_exportDawMidi: (a: number, b: number, c: number, d: any, e: number, f: number, g: any) => [number, number, number, number];
    readonly sondocument_exportDawMidiReport: (a: number, b: number, c: number, d: any, e: number, f: number, g: any) => [number, number, number];
    readonly sondocument_exportHr16Midi: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly sondocument_exportMappedMidi: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number, number];
    readonly sondocument_exportMidi: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly sondocument_exportPatternMidi321: (a: number, b: number) => [number, number, number, number];
    readonly sondocument_exportPortsMidi: (a: number, b: number, c: number, d: number) => [number, number];
    readonly sondocument_exportTrackMidi: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly sondocument_extractAllLines: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly sondocument_extractBulkDump: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_extractOneLine: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_faderMessage: (a: number, b: any) => [number, number, number];
    readonly sondocument_faderTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_fittimeComputeEndTick: (a: number, b: any, c: number) => [number, number, number];
    readonly sondocument_fittimeComputeTempo: (a: number, b: any, c: number, d: number) => [number, number, number];
    readonly sondocument_fittimeInsertTempoEvent: (a: number, b: any, c: number, d: number) => [number, number, number];
    readonly sondocument_fittimeSetSongTempo: (a: number, b: any) => [number, number];
    readonly sondocument_globalScoreParams: (a: number) => [number, number, number];
    readonly sondocument_grooveTemplateRisk: (a: number, b: any) => [number, number, number];
    readonly sondocument_grooveTrack: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_hasTimecode: (a: number) => number;
    readonly sondocument_heldBefore: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_humanizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_hyperDrawEvent: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly sondocument_hyperOffsetLane: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_hyperSets: (a: number) => [number, number, number];
    readonly sondocument_hyperSnapshot: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_importMidi: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_inputHandling: (a: number) => [number, number, number];
    readonly sondocument_insertArrangeEntry: (a: number, b: any) => [number, number, number];
    readonly sondocument_insertEvent: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly sondocument_insertLyricFtn: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly sondocument_insertScoreNote: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number];
    readonly sondocument_inspectPattern: (a: number, b: number) => [number, number, number];
    readonly sondocument_interruptEnding: (a: number, b: any) => [number, number, number];
    readonly sondocument_keyMacros: (a: number) => [number, number, number];
    readonly sondocument_lengthTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_linesToChannels: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_liveTransformNames: (a: number) => [number, number, number];
    readonly sondocument_loadArr: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_loadPat: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_loadPrt: (a: number, b: number, c: number) => [number, number];
    readonly sondocument_loadRef: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_loadSeq: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_loadSetupFromBytes: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_locateChase: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_locatorMemory: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_markNotes: (a: number, b: number, c: number, d: any, e: any) => [number, number, number];
    readonly sondocument_mergePatternTracks: (a: number, b: number, c: any) => [number, number, number];
    readonly sondocument_mergeTracks: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_midiMeaning: (a: number) => [number, number, number];
    readonly sondocument_midiMixerEvents: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_moveSymbol: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_moveTrackToPattern: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_multiSegmentCopy: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_muteGroup: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_nameParts: (a: number, b: any) => [number, number];
    readonly sondocument_new: (a: number, b: number) => [number, number, number];
    readonly sondocument_newArrange: (a: number) => number;
    readonly sondocument_newPattern: (a: number, b: number, c: number) => number;
    readonly sondocument_newSong: () => number;
    readonly sondocument_nonNoteRevision: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_normalizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_noteAttributes: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_notepad: (a: number) => [number, number, number];
    readonly sondocument_openPatternTracks: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_openRowTracks: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_openTempoMap: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_openingTiming: (a: number, b: any, c: number) => [number, number, number];
    readonly sondocument_packetRecovery: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_packetRecoveryCopy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly sondocument_pasteTrack: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_patternMuteSource: (a: number, b: number, c: number) => void;
    readonly sondocument_patternOverview: (a: number) => [number, number, number];
    readonly sondocument_patternTempoMap: (a: number, b: number) => [number, number, number];
    readonly sondocument_patternTiming: (a: number, b: number, c: number, d: any, e: any, f: number, g: number) => [number, number, number];
    readonly sondocument_patternTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_performanceMemories: (a: number) => [number, number, number];
    readonly sondocument_pianoRoll: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_placeScoreSymbol: (a: number, b: number, c: number, d: any, e: number) => [number, number, number];
    readonly sondocument_playerUpdate: (a: number, b: number) => [number, number, number];
    readonly sondocument_previewHyperEdit: (a: number, b: number, c: number, d: number, e: number, f: number, g: any) => [number, number, number];
    readonly sondocument_previewTimeSignature: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_previewUniversalMap: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly sondocument_printPageLayout: (a: number) => [number, number, number];
    readonly sondocument_printerAdaptation: (a: number) => [number, number, number];
    readonly sondocument_processData: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_processNoteAttributes: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_quantizeTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_readLtcEdges: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_readMtc: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_reassembleSysexStreams: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_recordAtariBoundaryClock: (a: number, b: number, c: number, d: number) => [number, number];
    readonly sondocument_recordCancel: (a: number) => void;
    readonly sondocument_recordCommit: (a: number) => [number, number, number];
    readonly sondocument_recordCycleReplace: (a: number, b: number) => void;
    readonly sondocument_recordCycleWrap: (a: number) => [number, number, number];
    readonly sondocument_recordDeleteLayer: (a: number, b: number) => [number, number, number];
    readonly sondocument_recordFaders: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_recordGroupRecall: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_recordInPattern: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly sondocument_recordIngestMidi: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_recordKeys: (a: number, b: number, c: number, d: any, e: any) => [number, number, number];
    readonly sondocument_recordLayerState: (a: number) => number;
    readonly sondocument_recordMute: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_recordMuteGroup: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_recordNotePlayback: (a: number, b: number, c: number, d: number) => void;
    readonly sondocument_recordObservePosition: (a: number, b: number) => number;
    readonly sondocument_recordPreview: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_recordPunchIn: (a: number, b: number) => [number, number, number];
    readonly sondocument_recordPunchOut: (a: number, b: number) => [number, number, number];
    readonly sondocument_recordQuantizeMode: (a: number, b: number) => [number, number];
    readonly sondocument_recordSetNoPushNear1: (a: number, b: number) => void;
    readonly sondocument_recordStart: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly sondocument_recordStartTick: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_recordTempo: (a: number, b: number, c: number) => number;
    readonly sondocument_recordThinEvents: (a: number, b: number) => void;
    readonly sondocument_recordTrigger: (a: number, b: number) => number;
    readonly sondocument_refTrack: (a: number) => [number, number, number];
    readonly sondocument_referenceTick: (a: number, b: number, c: number) => [number, number];
    readonly sondocument_renamePattern: (a: number, b: number, c: number, d: number) => number;
    readonly sondocument_renameTrack: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly sondocument_repairedTrackCopy: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_resetAudioTrigger: (a: number) => void;
    readonly sondocument_rmgConfig: (a: number) => [number, number, number];
    readonly sondocument_rmgEvaluate: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_rmgMidiLearn: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_rowTracks: (a: number, b: number) => [number, number, number];
    readonly sondocument_saveArr: (a: number) => [number, number, number, number];
    readonly sondocument_savePat: (a: number, b: number) => [number, number, number, number];
    readonly sondocument_savePrt: (a: number, b: any) => [number, number, number, number];
    readonly sondocument_saveRef: (a: number) => [number, number, number, number];
    readonly sondocument_saveSeq: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_savedDynamicsCopy: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_savedTake: (a: number) => [number, number, number];
    readonly sondocument_savedTakeCopy: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_savedTimingCopy: (a: number, b: number, c: number) => [number, number, number, number];
    readonly sondocument_scoreFontStyles: (a: number) => [number, number, number];
    readonly sondocument_scoreFonts: (a: number) => [number, number, number];
    readonly sondocument_scoreVerticalSpacing: (a: number) => [number, number, number];
    readonly sondocument_segmentCopy: (a: number, b: number, c: number, d: number, e: number, f: any) => [number, number, number];
    readonly sondocument_setAdaptiveGrooveSet: (a: number, b: number, c: any) => [number, number, number];
    readonly sondocument_setArrangeMode: (a: number, b: number) => void;
    readonly sondocument_setArrangeTransposeDisabledMask: (a: number, b: number, c: number) => void;
    readonly sondocument_setChannelName: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly sondocument_setDrumMap: (a: number, b: any) => [number, number, number];
    readonly sondocument_setGlobalScoreParams: (a: number, b: any) => [number, number];
    readonly sondocument_setHiRes1536: (a: number, b: number) => number;
    readonly sondocument_setHyperSets: (a: number, b: any) => [number, number, number];
    readonly sondocument_setInputHandling: (a: number, b: any) => [number, number, number];
    readonly sondocument_setMidiMeaning: (a: number, b: any) => [number, number, number];
    readonly sondocument_setNoteAttributes: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_setNotepad: (a: number, b: any) => [number, number, number];
    readonly sondocument_setPrintPageLayout: (a: number, b: any) => [number, number];
    readonly sondocument_setPrinterAdaptation: (a: number, b: any) => [number, number];
    readonly sondocument_setRmgConfig: (a: number, b: any) => [number, number, number];
    readonly sondocument_setScoreFontStyles: (a: number, b: any) => [number, number, number];
    readonly sondocument_setScoreFonts: (a: number, b: any) => [number, number, number];
    readonly sondocument_setScoreVerticalSpacing: (a: number, b: number, c: number) => void;
    readonly sondocument_setSmpteFps: (a: number, b: number) => [number, number, number];
    readonly sondocument_setSoftLink: (a: number, b: any) => [number, number];
    readonly sondocument_setSongFlags: (a: number, b: any) => [number, number];
    readonly sondocument_setSymbolFontStyle: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_setSymbolOffset: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_setSymbolText: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_setSymbolValue: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_setSyncDelay: (a: number, b: number) => void;
    readonly sondocument_setSyncOffset: (a: number, b: number) => number;
    readonly sondocument_setTempo: (a: number, b: number) => void;
    readonly sondocument_setTempoInterpreter: (a: number, b: any) => [number, number, number];
    readonly sondocument_setTimeSignature: (a: number, b: number, c: number) => number;
    readonly sondocument_setTrackDisplayParams: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_setTrackDrumMapEnabled: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_setTrackHyperState: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_setTrackLoop: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_setTrackNotes: (a: number, b: number, c: number, d: any) => [number, number, number, number];
    readonly sondocument_setTrackParams: (a: number, b: number, c: number, d: any) => [number, number];
    readonly sondocument_setTrackStaffStyle: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly sondocument_setTransport: (a: number, b: any) => [number, number];
    readonly sondocument_setUniversalMap: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_setUserGroove: (a: number, b: number, c: any) => [number, number, number];
    readonly sondocument_shiftRefSmpte: (a: number, b: number) => number;
    readonly sondocument_shiftRefTicks: (a: number, b: number) => number;
    readonly sondocument_smoothAndRebuildRef: (a: number) => number;
    readonly sondocument_smpteFps: (a: number) => number;
    readonly sondocument_smpteToTick: (a: number, b: number, c: number) => number;
    readonly sondocument_softLink: (a: number) => [number, number, number];
    readonly sondocument_songData: (a: number) => [number, number, number];
    readonly sondocument_songFlags: (a: number) => [number, number, number];
    readonly sondocument_stepInputArm: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_stepInputConfigure: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_stepInputInsertRest: (a: number) => number;
    readonly sondocument_stepInputMidi: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_stepInputProject: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_stepInputState: (a: number) => [number, number, number];
    readonly sondocument_swapTracks: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly sondocument_syncDelay: (a: number) => number;
    readonly sondocument_syncOffset: (a: number) => number;
    readonly sondocument_sysexTiming: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_tapStepConfig: (a: number, b: number) => [number, number, number];
    readonly sondocument_tapTempo: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_tapTempoReset: (a: number) => void;
    readonly sondocument_tempo: (a: number) => number;
    readonly sondocument_tempoInterpreter: (a: number) => [number, number, number];
    readonly sondocument_thruProcessMidi: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number];
    readonly sondocument_tickToSmpte: (a: number, b: number) => number;
    readonly sondocument_timecodeLocate: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly sondocument_timingEdit: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number];
    readonly sondocument_toBytes: (a: number) => [number, number];
    readonly sondocument_trackDisplayParams: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_trackDrumMapEnabled: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_trackFunction: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_trackHyperState: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_trackScoreMetadata: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_trackStaffStyle: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_transformBank: (a: number, b: number, c: number) => [number, number, number];
    readonly sondocument_transformEdit: (a: number, b: number, c: number, d: any, e: number, f: number) => [number, number, number];
    readonly sondocument_transformHistory: (a: number) => [number, number, number];
    readonly sondocument_transformMulti: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_transformTempoEvents: (a: number, b: number, c: number, d: number, e: number, f: any) => [number, number, number];
    readonly sondocument_undoArrangement: (a: number, b: number, c: number) => [number, number];
    readonly sondocument_undoTrack: (a: number) => number;
    readonly sondocument_undoTransform: (a: number) => number;
    readonly sondocument_universalMap: (a: number, b: number) => [number, number, number];
    readonly sondocument_updateArrangeEntry: (a: number, b: number, c: any) => [number, number, number];
    readonly sondocument_updateEvent: (a: number, b: number, c: number, d: number, e: any) => [number, number, number];
    readonly sondocument_updateSysexPacket: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly sondocument_upgradeResetsChannelNames: (a: number) => number;
    readonly sondocument_upgradeTo321: (a: number) => [number, number, number];
    readonly sondocument_userGrooves: (a: number) => [number, number, number];
    readonly sysexManufacturerName: (a: number) => [number, number];
    readonly xorChecksum: (a: number, b: number) => number;
    readonly yamahaChecksum: (a: number, b: number) => number;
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
