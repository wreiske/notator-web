/* @ts-self-types="./son_parser.d.ts" */

/**
 * An open `.SON` file that can be edited and saved.
 */
export class SonDocument {
    static __wrap(ptr) {
        ptr = ptr >>> 0;
        const obj = Object.create(SonDocument.prototype);
        obj.__wbg_ptr = ptr;
        SonDocumentFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        SonDocumentFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_sondocument_free(ptr, 0);
    }
    /**
     * Create a score symbol (P_USER subtype 56, 58-75, 80-85) at view tick `tick`.
     * `value` is the lead data2 (variant, chord root, size, curvature),
     * `kind` the line kind (0-7: 0=Crescendo, 1=Decrescendo, 2=Line,
     * 3=Repeat Ending, 4-7=Arrow) or Graphic Tempo variant.
     * Returns the event index, or -1 if it cannot be made.
     * @param {number} pattern
     * @param {number} track
     * @param {number} subtype
     * @param {number} tick
     * @param {number} value
     * @param {number} channel
     * @param {string | null | undefined} text
     * @param {number} length_ticks
     * @param {number} kind
     * @returns {number}
     */
    addSymbol(pattern, track, subtype, tick, value, channel, text, length_ticks, kind) {
        var ptr0 = isLikeNone(text) ? 0 : passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_addSymbol(this.__wbg_ptr, pattern, track, subtype, tick, value, channel, ptr0, len0, length_ticks, kind);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Arr-to-Patt (`0xB6`, `C:0x324d0`): returns number of tracks flattened.
     * @param {any} opts
     * @returns {number}
     */
    arrToPatt(opts) {
        const ret = wasm.sondocument_arrToPatt(this.__wbg_ptr, opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Arrange Copy (`0xB5`).
     * @param {any} opts
     * @returns {boolean}
     */
    arrangeCopy(opts) {
        const ret = wasm.sondocument_arrangeCopy(this.__wbg_ptr, opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * The arrangement as stored: one object per entry, all chains mixed,
     * in file order.
     * @returns {any}
     */
    arrangeEntries() {
        const ret = wasm.sondocument_arrangeEntries(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
     * @param {number} port
     * @returns {number}
     */
    arrangeTransposeDisabledMask(port) {
        const ret = wasm.sondocument_arrangeTransposeDisabledMask(this.__wbg_ptr, port);
        return ret;
    }
    /**
     * Pattern Copy (`0xB4`, `C:0x2dcd6`).
     * @param {number} src_pattern
     * @param {number} dst_pattern
     * @param {boolean} tracks_32
     * @param {boolean} abort_on_conflict
     * @returns {boolean}
     */
    copyPattern(src_pattern, dst_pattern, tracks_32, abort_on_conflict) {
        const ret = wasm.sondocument_copyPattern(this.__wbg_ptr, src_pattern, dst_pattern, tracks_32, abort_on_conflict);
        return ret !== 0;
    }
    /**
     * Track Copy (`0xB1`): `on_occupied` = `0` Cancel, `1` Exchange, `2` Merge.
     * @param {number} src_pattern
     * @param {number} src_track
     * @param {number} dst_pattern
     * @param {number} dst_track
     * @param {number} on_occupied
     * @returns {boolean}
     */
    copyTrack321(src_pattern, src_track, dst_pattern, dst_track, on_occupied) {
        const ret = wasm.sondocument_copyTrack321(this.__wbg_ptr, src_pattern, src_track, dst_pattern, dst_track, on_occupied);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Remember a track for `pasteTrack`. Returns false if there is none.
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    copyTrackToClipboard(pattern, track) {
        const ret = wasm.sondocument_copyTrackToClipboard(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Copy a track to the first free track of a pattern (which may be its
     * own). Returns the new track index, or -1 if the pattern is full.
     * @param {number} pattern
     * @param {number} track
     * @param {number} target_pattern
     * @returns {number}
     */
    copyTrackToPattern(pattern, track, target_pattern) {
        const ret = wasm.sondocument_copyTrackToPattern(this.__wbg_ptr, pattern, track, target_pattern);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Create an empty track. Returns false if the slot is taken.
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    createTrack(pattern, track) {
        const ret = wasm.sondocument_createTrack(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Remove arrangement entry `index`.
     * @param {number} index
     * @returns {boolean}
     */
    deleteArrangeEntry(index) {
        const ret = wasm.sondocument_deleteArrangeEntry(this.__wbg_ptr, index);
        return ret !== 0;
    }
    /**
     * Delete one event.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @returns {boolean}
     */
    deleteEvent(pattern, track, index) {
        const ret = wasm.sondocument_deleteEvent(this.__wbg_ptr, pattern, track, index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Delete a score symbol.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @returns {boolean}
     */
    deleteSymbol(pattern, track, index) {
        const ret = wasm.sondocument_deleteSymbol(this.__wbg_ptr, pattern, track, index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Delete a track.
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    deleteTrack(pattern, track) {
        const ret = wasm.sondocument_deleteTrack(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Delete a track with Notator 3.21 Undo (`trap #8 0x19` + `*Undo*  `).
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    deleteTrackWithUndo(pattern, track) {
        const ret = wasm.sondocument_deleteTrackWithUndo(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Read Slot 7 Drum Map (`+0x0B58..0x0E57`), or null if no Slot 7.
     * @returns {any}
     */
    drumMap() {
        const ret = wasm.sondocument_drumMap(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Apply a user groove's DYNAMIC to the track's velocities. Returns the
     * number of notes changed, or -1 when `groove` is not 1-16.
     * @param {number} pattern
     * @param {number} track
     * @param {number} groove
     * @returns {number}
     */
    dynamicTrack(pattern, track, groove) {
        const ret = wasm.sondocument_dynamicTrack(this.__wbg_ptr, pattern, track, groove);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Apply one of Notator 3.21's 5 Universal Map edits (`C:0x2b920`):
     * `0=Invert`, `1=Reverse`, `2=Initialize`, `3=Smooth`, `4=SmoothPreserveExtrema`.
     * @param {number} map_index
     * @param {number} op
     * @returns {boolean}
     */
    editUniversalMap(map_index, op) {
        const ret = wasm.sondocument_editUniversalMap(this.__wbg_ptr, map_index, op);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Every event of a track (notes, controllers, pseudo events) as an
     * array of EventInfo objects.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    eventList(pattern, track) {
        const ret = wasm.sondocument_eventList(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Export the whole song as a Standard MIDI File. `programs`, `volumes`
     * and `pans` (16 entries each, may be empty) override the per-channel
     * defaults.
     * @param {string} name
     * @param {Uint8Array} programs
     * @param {Uint8Array} volumes
     * @param {Uint8Array} pans
     * @returns {Uint8Array}
     */
    exportMidi(name, programs, volumes, pans) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(programs, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passArray8ToWasm0(volumes, wasm.__wbindgen_malloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passArray8ToWasm0(pans, wasm.__wbindgen_malloc);
        const len3 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportMidi(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3);
        var v5 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v5;
    }
    /**
     * Export one pattern to Standard MIDI File bytes matching Notator SL 3.21 (`C:0x3ea8c`).
     * @param {number} pattern
     * @returns {Uint8Array}
     */
    exportPatternMidi321(pattern) {
        const ret = wasm.sondocument_exportPatternMidi321(this.__wbg_ptr, pattern);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Standard MIDI File of one track as it plays in its pattern. Empty
     * when the track plays nothing.
     * @param {number} pattern
     * @param {number} track
     * @param {string} name
     * @returns {Uint8Array}
     */
    exportTrackMidi(pattern, track, name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportTrackMidi(this.__wbg_ptr, pattern, track, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
    }
    /**
     * `Lines -> Extract All Lines` (`0x44`): returns destination slots created.
     * @param {number} pattern
     * @param {number} track
     * @param {boolean} high_priority
     * @returns {Uint16Array}
     */
    extractAllLines(pattern, track, high_priority) {
        const ret = wasm.sondocument_extractAllLines(this.__wbg_ptr, pattern, track, high_priority);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU16FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 2, 2);
        return v1;
    }
    /**
     * `Lines -> Extract One Line` (`0x43`): returns destination slot, or -1 if none.
     * @param {number} pattern
     * @param {number} track
     * @param {boolean} high_priority
     * @returns {number}
     */
    extractOneLine(pattern, track, high_priority) {
        const ret = wasm.sondocument_extractOneLine(this.__wbg_ptr, pattern, track, high_priority);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Fittime Mode 1 (`C:0x2c83c`): recompute `endTick` from `startTick`, `smpteSubframes`, `tempo10000`.
     * @param {any} state
     * @returns {any}
     */
    fittimeComputeEndTick(state) {
        const ret = wasm.sondocument_fittimeComputeEndTick(this.__wbg_ptr, state);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Fittime Mode 2 (`C:0x2c892`): recompute `tempo10000` into `[250000, 2500000]`.
     * @param {any} state
     * @param {boolean} edited_smpte
     * @returns {any}
     */
    fittimeComputeTempo(state, edited_smpte) {
        const ret = wasm.sondocument_fittimeComputeTempo(this.__wbg_ptr, state, edited_smpte);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Fittime Commit `obj 0x0B` (`C:0x2c9f2`): insert `P_USER 1` tempo event and advance `[startTick, endTick]`.
     * @param {any} state
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    fittimeInsertTempoEvent(state, pattern, track) {
        const ret = wasm.sondocument_fittimeInsertTempoEvent(this.__wbg_ptr, state, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Fittime Commit `obj 0x0C` (`C:0x2caca`): write `tempo10000` to `hdr 0x3F0`.
     * @param {any} state
     */
    fittimeSetSongTempo(state) {
        const ret = wasm.sondocument_fittimeSetSongTempo(this.__wbg_ptr, state);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Read Global Score Parameters (`hdr 0x040, 0x05A..0x05F, 0x376, 0x3E4..0x3EB`).
     * @returns {any}
     */
    globalScoreParams() {
        const ret = wasm.sondocument_globalScoreParams(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Set a track's GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none.
     * @param {number} pattern
     * @param {number} track
     * @param {number} groove
     * @returns {boolean}
     */
    grooveTrack(pattern, track, groove) {
        const ret = wasm.sondocument_grooveTrack(this.__wbg_ptr, pattern, track, groove);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Humanize: move each note at random by up to `ticks` / 2 either way.
     * @param {number} pattern
     * @param {number} track
     * @param {number} ticks
     * @param {number} seed
     * @returns {boolean}
     */
    humanizeTrack(pattern, track, ticks, seed) {
        const ret = wasm.sondocument_humanizeTrack(this.__wbg_ptr, pattern, track, ticks, seed);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Import a Standard MIDI File (`.MID`, Format 0/1) into `pattern` matching 3.21 (`C:0x3f328`).
     * @param {number} pattern
     * @param {Uint8Array} smf
     * @returns {any}
     */
    importMidi(pattern, smf) {
        const ptr0 = passArray8ToWasm0(smf, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_importMidi(this.__wbg_ptr, pattern, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read MIDI Input Handling (3 ports + SysEx Thru), or null if no Slot 7.
     * @returns {any}
     */
    inputHandling() {
        const ret = wasm.sondocument_inputHandling(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Add an arrangement entry (see `arrangeEntries` for the shape).
     * Returns its index in `arrangeEntries`.
     * @param {any} entry
     * @returns {number}
     */
    insertArrangeEntry(entry) {
        const ret = wasm.sondocument_insertArrangeEntry(this.__wbg_ptr, entry);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Insert a plain event (status 7 or 10-14). Returns its index.
     * @param {number} pattern
     * @param {number} track
     * @param {number} status
     * @param {number} tick
     * @param {number} data1
     * @param {number} data2
     * @param {number} channel
     * @returns {number}
     */
    insertEvent(pattern, track, status, tick, data1, data2, channel) {
        const ret = wasm.sondocument_insertEvent(this.__wbg_ptr, pattern, track, status, tick, data1, data2, channel);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Change note lengths. `op`: 0 quantize, 1 quantize with minimum,
     * 2 minimum, 3 maximum, 4 fixed, 5 add, 6 subtract; `ticks` at 192 per
     * quarter note.
     * @param {number} pattern
     * @param {number} track
     * @param {number} op
     * @param {number} ticks
     * @returns {boolean}
     */
    lengthTrack(pattern, track, op, ticks) {
        const ret = wasm.sondocument_lengthTrack(this.__wbg_ptr, pattern, track, op, ticks);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * `Lines -> Lines to Channels` (`0x45`).
     * @param {number} pattern
     * @param {number} track
     * @param {boolean} high_priority
     * @returns {boolean}
     */
    linesToChannels(pattern, track, high_priority) {
        const ret = wasm.sondocument_linesToChannels(this.__wbg_ptr, pattern, track, high_priority);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Load a `.ARR` file into Slot 3 (`C:0x18bb2`).
     * @param {Uint8Array} data
     * @param {boolean} repair
     * @returns {boolean}
     */
    loadArr(data, repair) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadArr(this.__wbg_ptr, ptr0, len0, repair);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Load a `.PAT` file into `pattern` (`C:0x18ece`). Returns a `LoadPatReport`.
     * @param {number} pattern
     * @param {Uint8Array} data
     * @param {string | null} [file_stem]
     * @returns {any}
     */
    loadPat(pattern, data, file_stem) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        var ptr1 = isLikeNone(file_stem) ? 0 : passStringToWasm0(file_stem, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadPat(this.__wbg_ptr, pattern, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Load a `.SEQ` file into a pattern track (`C:0x19400`).
     * @param {number} pattern
     * @param {number} track
     * @param {Uint8Array} data
     * @returns {boolean}
     */
    loadSeq(pattern, track, data) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadSeq(this.__wbg_ptr, pattern, track, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Merge `src` track into `dst` track (`C:0x2ea8a`).
     * @param {number} src_pattern
     * @param {number} src_track
     * @param {number} dst_pattern
     * @param {number} dst_track
     * @returns {boolean}
     */
    mergeTracks(src_pattern, src_track, dst_pattern, dst_track) {
        const ret = wasm.sondocument_mergeTracks(this.__wbg_ptr, src_pattern, src_track, dst_pattern, dst_track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Read Slot 7 MIDI Meaning table (`+0x2826..+0x283B`), or null if no Slot 7.
     * @returns {any}
     */
    midiMeaning() {
        const ret = wasm.sondocument_midiMeaning(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Move a symbol to view tick `tick`. Returns its new index or -1.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} tick
     * @returns {number}
     */
    moveSymbol(pattern, track, index, tick) {
        const ret = wasm.sondocument_moveSymbol(this.__wbg_ptr, pattern, track, index, tick);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Move a track to the first free track of another pattern. Returns the
     * new track index, or -1 if the target pattern is full.
     * @param {number} pattern
     * @param {number} track
     * @param {number} target_pattern
     * @returns {number}
     */
    moveTrackToPattern(pattern, track, target_pattern) {
        const ret = wasm.sondocument_moveTrackToPattern(this.__wbg_ptr, pattern, track, target_pattern);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Multi-Track Segment Copy (`0xB3`): returns number of tracks copied.
     * @param {number} src_pattern
     * @param {number} dst_pattern
     * @param {number} exclude_mask
     * @param {any} opts
     * @returns {number}
     */
    multiSegmentCopy(src_pattern, dst_pattern, exclude_mask, opts) {
        const ret = wasm.sondocument_multiSegmentCopy(this.__wbg_ptr, src_pattern, dst_pattern, exclude_mask, opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Parse `.SON` bytes.
     * @param {Uint8Array} data
     */
    constructor(data) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_new(ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0] >>> 0;
        SonDocumentFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Reset the Arrangement (`File -> New Arrange`, `C:0x14a40`).
     * @returns {boolean}
     */
    newArrange() {
        const ret = wasm.sondocument_newArrange(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Clear one 16-track pattern half-page (`File -> New Pattern`, `C:0x15416`).
     * @param {number} pattern
     * @param {boolean} upper_half
     * @returns {number}
     */
    newPattern(pattern, upper_half) {
        const ret = wasm.sondocument_newPattern(this.__wbg_ptr, pattern, upper_half);
        return ret >>> 0;
    }
    /**
     * Create a fresh Notator SL 3.21 song (`File -> New Song`, `C:0x13bb2`).
     * @returns {SonDocument}
     */
    static newSong() {
        const ret = wasm.sondocument_newSong();
        return SonDocument.__wrap(ret);
    }
    /**
     * `Functions -> Normalize` (`C:0x19f0e`), optionally against a second track's header.
     * @param {number} pattern
     * @param {number} track
     * @param {number | null} [against_pattern]
     * @param {number | null} [against_track]
     * @returns {boolean}
     */
    normalizeTrack(pattern, track, against_pattern, against_track) {
        const ret = wasm.sondocument_normalizeTrack(this.__wbg_ptr, pattern, track, isLikeNone(against_pattern) ? 0xFFFFFF : against_pattern, isLikeNone(against_track) ? 0xFFFFFF : against_track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Read Slot 7 Notepad (`{ lines: string[16], autoOpen: boolean }`), or null if no Slot 7.
     * @returns {any}
     */
    notepad() {
        const ret = wasm.sondocument_notepad(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Put the remembered track into a slot, replacing what is there.
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    pasteTrack(pattern, track) {
        const ret = wasm.sondocument_pasteTrack(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Tempo over time when pattern `pattern` plays on its own.
     * @param {number} pattern
     * @returns {any}
     */
    patternTempoMap(pattern) {
        const ret = wasm.sondocument_patternTempoMap(this.__wbg_ptr, pattern);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * What pattern `pattern` plays on its own: an array of PlayTrack objects.
     * @param {number} pattern
     * @returns {any}
     */
    patternTracks(pattern) {
        const ret = wasm.sondocument_patternTracks(this.__wbg_ptr, pattern);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * `Functions -> Process Data` (`C:0x1a0e4`).
     * @param {number} pattern
     * @param {number} track
     * @param {any} params
     * @returns {boolean}
     */
    processData(pattern, track, params) {
        const ret = wasm.sondocument_processData(this.__wbg_ptr, pattern, track, params);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * `Functions -> Process Note Attributes` (`C:0x3b092`).
     * @param {number} pattern
     * @param {number} track
     * @param {any} params
     * @returns {boolean}
     */
    processNoteAttributes(pattern, track, params) {
        const ret = wasm.sondocument_processNoteAttributes(this.__wbg_ptr, pattern, track, params);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Set a track's QUANTIZE: 0-9 = 1/4, 1/6, 1/8, 1/12, 1/16, 1/24, 1/32,
     * 1/48, 1/64, 1/96; 10 = off (restores the original positions).
     * `mode`: 0 Musical Quantize I, 1 II (the program's default),
     * 2 Capture, 3 On & Off, 4 On, 5 All. 11-18 = the song's Adaptive
     * Groove sets 1-8 (false when the song has none).
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} mode
     * @returns {boolean}
     */
    quantizeTrack(pattern, track, index, mode) {
        const ret = wasm.sondocument_quantizeTrack(this.__wbg_ptr, pattern, track, index, mode);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Rename a pattern (8 characters). False if the song has no setup block.
     * @param {number} pattern
     * @param {string} name
     * @returns {boolean}
     */
    renamePattern(pattern, name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_renamePattern(this.__wbg_ptr, pattern, ptr0, len0);
        return ret !== 0;
    }
    /**
     * Rename a track (8 characters).
     * @param {number} pattern
     * @param {number} track
     * @param {string} name
     */
    renameTrack(pattern, track, name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_renameTrack(this.__wbg_ptr, pattern, track, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * What arrangement row `row` plays: an array of PlayTrack objects.
     * @param {number} row
     * @returns {any}
     */
    rowTracks(row) {
        const ret = wasm.sondocument_rowTracks(this.__wbg_ptr, row);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Save the Arrangement (Slot 3) as raw `.ARR` bytes (`C:0x18be2`).
     * @returns {Uint8Array}
     */
    saveArr() {
        const ret = wasm.sondocument_saveArr(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Save a 16-track pattern as packed `.PAT` bytes (`C:0x1902e`).
     * @param {number} pattern
     * @returns {Uint8Array}
     */
    savePat(pattern) {
        const ret = wasm.sondocument_savePat(this.__wbg_ptr, pattern);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Save a single track as raw `.SEQ` bytes (`C:0x1921a`).
     * @param {number} pattern
     * @param {number} track
     * @returns {Uint8Array}
     */
    saveSeq(pattern, track) {
        const ret = wasm.sondocument_saveSeq(this.__wbg_ptr, pattern, track);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Segment Copy (`0xB2`, `C:0x2e4ca`).
     * @param {number} src_pattern
     * @param {number} src_track
     * @param {number} dst_pattern
     * @param {number} dst_track
     * @param {any} opts
     * @returns {boolean}
     */
    segmentCopy(src_pattern, src_track, dst_pattern, dst_track, opts) {
        const ret = wasm.sondocument_segmentCopy(this.__wbg_ptr, src_pattern, src_track, dst_pattern, dst_track, opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Set `.SON` header `0x324` (`ARRANGE` switch: ON vs Pattern mode).
     * @param {boolean} enabled
     */
    setArrangeMode(enabled) {
        wasm.sondocument_setArrangeMode(this.__wbg_ptr, enabled);
    }
    /**
     * Write 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
     * @param {number} port
     * @param {number} mask
     */
    setArrangeTransposeDisabledMask(port, mask) {
        wasm.sondocument_setArrangeTransposeDisabledMask(this.__wbg_ptr, port, mask);
    }
    /**
     * Name a MIDI channel (1-16) on a port (0 = A).
     * @param {number} port
     * @param {number} channel
     * @param {string} name
     */
    setChannelName(port, channel, name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.sondocument_setChannelName(this.__wbg_ptr, port, channel, ptr0, len0);
    }
    /**
     * Write Slot 7 Drum Map (`outNote[128]`, `attr[127]`, `globalFlags`, `names[128]`).
     * @param {any} map
     * @returns {boolean}
     */
    setDrumMap(map) {
        const ret = wasm.sondocument_setDrumMap(this.__wbg_ptr, map);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write Global Score Parameters.
     * @param {any} params
     */
    setGlobalScoreParams(params) {
        const ret = wasm.sondocument_setGlobalScoreParams(this.__wbg_ptr, params);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Convert the entire song between `1/768` and `1/1536` resolution (`C:0x159ba`).
     * Returns false if enabling was aborted due to event position overflow (`>= 0x7FFFD`).
     * @param {boolean} enable
     * @returns {boolean}
     */
    setHiRes1536(enable) {
        const ret = wasm.sondocument_setHiRes1536(this.__wbg_ptr, enable);
        return ret !== 0;
    }
    /**
     * Write MIDI Input Handling (mirroring bit 0 from bit 1 per `C:0x13754`).
     * @param {any} ih
     * @returns {boolean}
     */
    setInputHandling(ih) {
        const ret = wasm.sondocument_setInputHandling(this.__wbg_ptr, ih);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write Slot 7 MIDI Meaning table.
     * @param {any} mm
     * @returns {boolean}
     */
    setMidiMeaning(mm) {
        const ret = wasm.sondocument_setMidiMeaning(this.__wbg_ptr, mm);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write up to 16 lines to Slot 7 Notepad (Atari ST encoding, zero-filled).
     * @param {any} lines
     * @returns {boolean}
     */
    setNotepad(lines) {
        const ret = wasm.sondocument_setNotepad(this.__wbg_ptr, lines);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write SMPTE frame rate code to Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     * @param {number} code
     * @returns {boolean}
     */
    setSmpteFps(code) {
        const ret = wasm.sondocument_setSmpteFps(this.__wbg_ptr, code);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write song-level Options/Flags (use `setHiRes1536` to scale song ticks).
     * @param {any} flags
     */
    setSongFlags(flags) {
        const ret = wasm.sondocument_setSongFlags(this.__wbg_ptr, flags);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Replace a Text, Chord or Lyrics text (or a Repeat Ending label) with
     * the program's dialog rule; empty text deletes the symbol.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {string} text
     * @returns {boolean}
     */
    setSymbolText(pattern, track, index, text) {
        const ptr0 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_setSymbolText(this.__wbg_ptr, pattern, track, index, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Change a symbol's value (variant, chord root 0-11, size ...).
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} value
     * @returns {boolean}
     */
    setSymbolValue(pattern, track, index, value) {
        const ret = wasm.sondocument_setSymbolValue(this.__wbg_ptr, pattern, track, index, value);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Set the song tempo in BPM.
     * @param {number} bpm
     */
    setTempo(bpm) {
        wasm.sondocument_setTempo(this.__wbg_ptr, bpm);
    }
    /**
     * Set the time signature (denominator 4, 8 or 16).
     * @param {number} numerator
     * @param {number} denominator
     * @returns {boolean}
     */
    setTimeSignature(numerator, denominator) {
        const ret = wasm.sondocument_setTimeSignature(this.__wbg_ptr, numerator, denominator);
        return ret !== 0;
    }
    /**
     * Write Track Display/Score Parameters (enforcing `0x78->0x70` voice & `-96..=96` transpose clamps).
     * @param {number} pattern
     * @param {number} track
     * @param {any} params
     * @returns {boolean}
     */
    setTrackDisplayParams(pattern, track, params) {
        const ret = wasm.sondocument_setTrackDisplayParams(this.__wbg_ptr, pattern, track, params);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Set a track's loop length in quarter notes (0 = no loop).
     * @param {number} pattern
     * @param {number} track
     * @param {number} beats
     * @returns {boolean}
     */
    setTrackLoop(pattern, track, beats) {
        const ret = wasm.sondocument_setTrackLoop(this.__wbg_ptr, pattern, track, beats);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Replace the notes of a track. `notes` is an array of
     * `{start, end, key, velocity}` in view ticks. Creates the track if the
     * slot is empty. Returns `[kept, changed, deleted, inserted]`.
     * @param {number} pattern
     * @param {number} track
     * @param {any} notes
     * @returns {Uint32Array}
     */
    setTrackNotes(pattern, track, notes) {
        const ret = wasm.sondocument_setTrackNotes(this.__wbg_ptr, pattern, track, notes);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Set a track's playback parameters from a TrackParams object. The
     * loop length is set with `setTrackLoop`.
     * @param {number} pattern
     * @param {number} track
     * @param {any} params
     */
    setTrackParams(pattern, track, params) {
        const ret = wasm.sondocument_setTrackParams(this.__wbg_ptr, pattern, track, params);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Set cycle, click, count-in and locators from a Transport object.
     * @param {any} transport
     */
    setTransport(transport) {
        const ret = wasm.sondocument_setTransport(this.__wbg_ptr, transport);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Write 128-byte Universal Map `map_index` (`0..=4`).
     * @param {number} map_index
     * @param {Uint8Array} values
     * @returns {boolean}
     */
    setUniversalMap(map_index, values) {
        const ptr0 = passArray8ToWasm0(values, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_setUniversalMap(this.__wbg_ptr, map_index, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Read SMPTE frame rate code from Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
     * @returns {number}
     */
    smpteFps() {
        const ret = wasm.sondocument_smpteFps(this.__wbg_ptr);
        return ret;
    }
    /**
     * The current state as a SongData object.
     * @returns {any}
     */
    songData() {
        const ret = wasm.sondocument_songData(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read song-level Options/Flags (`hdr 0x325, 0x329..0x32F, 0x375` + `slot7 + 0x1282`).
     * @returns {any}
     */
    songFlags() {
        const ret = wasm.sondocument_songFlags(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Exchange (swap) two tracks in place (`C:0x1a99e`).
     * @param {number} src_pattern
     * @param {number} src_track
     * @param {number} dst_pattern
     * @param {number} dst_track
     * @returns {boolean}
     */
    swapTracks(src_pattern, src_track, dst_pattern, dst_track) {
        const ret = wasm.sondocument_swapTracks(this.__wbg_ptr, src_pattern, src_track, dst_pattern, dst_track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Song tempo in BPM.
     * @returns {number}
     */
    tempo() {
        const ret = wasm.sondocument_tempo(this.__wbg_ptr);
        return ret;
    }
    /**
     * Serialise to `.SON` bytes.
     * @returns {Uint8Array}
     */
    toBytes() {
        const ret = wasm.sondocument_toBytes(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Read Track Display/Score Parameters (`trk_hdr + 0x0B, +0x1F..=0x2B`).
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    trackDisplayParams(pattern, track) {
        const ret = wasm.sondocument_trackDisplayParams(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Run a Functions-menu operation on a track (see [`crate::functions`]):
     * `double-speed`, `half-speed`, `delete-short-notes` (arg = minimum
     * length in ticks), `force-legato`, `overlap-correction` (arg 1 =
     * delete notes that start with the previous one). The old track goes to
     * the undo slot as in the program. Returns false when the track is empty.
     * @param {number} pattern
     * @param {number} track
     * @param {string} name
     * @param {number} arg
     * @returns {boolean}
     */
    trackFunction(pattern, track, name, arg) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_trackFunction(this.__wbg_ptr, pattern, track, ptr0, len0, arg);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Multi-Track Transform (`C:0x3284a`): apply stored transform set `set_index`
     * (`0..11`) across patterns matching `opts`. Returns number of tracks processed.
     * @param {number} ref_pattern
     * @param {number} ref_track
     * @param {number} set_index
     * @param {any} opts
     * @returns {number}
     */
    transformMulti(ref_pattern, ref_track, set_index, opts) {
        const ret = wasm.sondocument_transformMulti(this.__wbg_ptr, ref_pattern, ref_track, set_index, opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Notator 3.21 Track Undo (`0x8E`): swaps Undo slot 2 back into the track
     * recorded in header word `0x24`. Returns the restored slot, or -1 if none.
     * @returns {number}
     */
    undoTrack() {
        const ret = wasm.sondocument_undoTrack(this.__wbg_ptr);
        return ret;
    }
    /**
     * Read Universal Map `map_index` (`0..=4`; `4` is shared with Drum Map `out_note`).
     * @param {number} map_index
     * @returns {any}
     */
    universalMap(map_index) {
        const ret = wasm.sondocument_universalMap(this.__wbg_ptr, map_index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Replace arrangement entry `index`. Returns its new index.
     * @param {number} index
     * @param {any} entry
     * @returns {number}
     */
    updateArrangeEntry(index, entry) {
        const ret = wasm.sondocument_updateArrangeEntry(this.__wbg_ptr, index, entry);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Change fields of one event: `change` is `{tick?, data1?, data2?,
     * channel?}`. Returns the event's new index.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {any} change
     * @returns {number}
     */
    updateEvent(pattern, track, index, change) {
        const ret = wasm.sondocument_updateEvent(this.__wbg_ptr, pattern, track, index, change);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Bring the song to the form Notator SL 3.21 gives it on load (setup
     * block, header defaults, track header flags). Returns what changed.
     * @returns {any}
     */
    upgradeTo321() {
        const ret = wasm.sondocument_upgradeTo321(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
}
if (Symbol.dispose) SonDocument.prototype[Symbol.dispose] = SonDocument.prototype.free;

/**
 * Convert a track delay in file ticks to tenths of a millisecond (`0.1 ms`
 * units) exactly as Notator SL 3.21's `Delay in ms` UI displays it (`C:0x38a4a`).
 * @param {number} ticks
 * @param {number} bpm_100
 * @param {boolean} hi_res_1536
 * @returns {number}
 */
export function delayTicksToTenthsMs(ticks, bpm_100, hi_res_1536) {
    const ret = wasm.delayTicksToTenthsMs(ticks, bpm_100, hi_res_1536);
    return ret;
}

/**
 * Export a .SON file to Standard MIDI File bytes.
 * @param {Uint8Array} data
 * @param {string} song_name
 * @returns {Uint8Array}
 */
export function export_midi_wasm(data, song_name) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ptr1 = passStringToWasm0(song_name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len1 = WASM_VECTOR_LEN;
    const ret = wasm.export_midi_wasm(ptr0, len0, ptr1, len1);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v3;
}

/**
 * Parse a .SON file and return the SongData as a JS object.
 * @param {Uint8Array} data
 * @returns {any}
 */
export function parse_son_wasm(data) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parse_son_wasm(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_83742b46f01ce22d: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_Number_a5a435bd7bbec835: function(arg0) {
            const ret = Number(arg0);
            return ret;
        },
        __wbg_String_8564e559799eccda: function(arg0, arg1) {
            const ret = String(arg1);
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_boolean_get_c0f3f60bac5a78d1: function(arg0) {
            const v = arg0;
            const ret = typeof(v) === 'boolean' ? v : undefined;
            return isLikeNone(ret) ? 0xFFFFFF : ret ? 1 : 0;
        },
        __wbg___wbindgen_debug_string_5398f5bb970e0daa: function(arg0, arg1) {
            const ret = debugString(arg1);
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_in_41dbb8413020e076: function(arg0, arg1) {
            const ret = arg0 in arg1;
            return ret;
        },
        __wbg___wbindgen_is_function_3c846841762788c1: function(arg0) {
            const ret = typeof(arg0) === 'function';
            return ret;
        },
        __wbg___wbindgen_is_null_0b605fc6b167c56f: function(arg0) {
            const ret = arg0 === null;
            return ret;
        },
        __wbg___wbindgen_is_object_781bc9f159099513: function(arg0) {
            const val = arg0;
            const ret = typeof(val) === 'object' && val !== null;
            return ret;
        },
        __wbg___wbindgen_is_string_7ef6b97b02428fae: function(arg0) {
            const ret = typeof(arg0) === 'string';
            return ret;
        },
        __wbg___wbindgen_is_undefined_52709e72fb9f179c: function(arg0) {
            const ret = arg0 === undefined;
            return ret;
        },
        __wbg___wbindgen_jsval_loose_eq_5bcc3bed3c69e72b: function(arg0, arg1) {
            const ret = arg0 == arg1;
            return ret;
        },
        __wbg___wbindgen_number_get_34bb9d9dcfa21373: function(arg0, arg1) {
            const obj = arg1;
            const ret = typeof(obj) === 'number' ? obj : undefined;
            getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
        },
        __wbg___wbindgen_string_get_395e606bd0ee4427: function(arg0, arg1) {
            const obj = arg1;
            const ret = typeof(obj) === 'string' ? obj : undefined;
            var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_throw_6ddd609b62940d55: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_call_e133b57c9155d22c: function() { return handleError(function (arg0, arg1) {
            const ret = arg0.call(arg1);
            return ret;
        }, arguments); },
        __wbg_done_08ce71ee07e3bd17: function(arg0) {
            const ret = arg0.done;
            return ret;
        },
        __wbg_entries_e8a20ff8c9757101: function(arg0) {
            const ret = Object.entries(arg0);
            return ret;
        },
        __wbg_from_4bdf88943703fd48: function(arg0) {
            const ret = Array.from(arg0);
            return ret;
        },
        __wbg_getPrototypeOf_adf5ea1c7561d551: function(arg0) {
            const ret = Object.getPrototypeOf(arg0);
            return ret;
        },
        __wbg_get_326e41e095fb2575: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.get(arg0, arg1);
            return ret;
        }, arguments); },
        __wbg_get_a8ee5c45dabc1b3b: function(arg0, arg1) {
            const ret = arg0[arg1 >>> 0];
            return ret;
        },
        __wbg_get_unchecked_329cfe50afab7352: function(arg0, arg1) {
            const ret = arg0[arg1 >>> 0];
            return ret;
        },
        __wbg_get_with_ref_key_6412cf3094599694: function(arg0, arg1) {
            const ret = arg0[arg1];
            return ret;
        },
        __wbg_instanceof_ArrayBuffer_101e2bf31071a9f6: function(arg0) {
            let result;
            try {
                result = arg0 instanceof ArrayBuffer;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        },
        __wbg_instanceof_Uint8Array_740438561a5b956d: function(arg0) {
            let result;
            try {
                result = arg0 instanceof Uint8Array;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        },
        __wbg_isArray_33b91feb269ff46e: function(arg0) {
            const ret = Array.isArray(arg0);
            return ret;
        },
        __wbg_isSafeInteger_ecd6a7f9c3e053cd: function(arg0) {
            const ret = Number.isSafeInteger(arg0);
            return ret;
        },
        __wbg_is_a166b9958c2438ad: function(arg0, arg1) {
            const ret = Object.is(arg0, arg1);
            return ret;
        },
        __wbg_iterator_d8f549ec8fb061b1: function() {
            const ret = Symbol.iterator;
            return ret;
        },
        __wbg_length_b3416cf66a5452c8: function(arg0) {
            const ret = arg0.length;
            return ret;
        },
        __wbg_length_ea16607d7b61445b: function(arg0) {
            const ret = arg0.length;
            return ret;
        },
        __wbg_new_5f486cdf45a04d78: function(arg0) {
            const ret = new Uint8Array(arg0);
            return ret;
        },
        __wbg_new_a70fbab9066b301f: function() {
            const ret = new Array();
            return ret;
        },
        __wbg_new_ab79df5bd7c26067: function() {
            const ret = new Object();
            return ret;
        },
        __wbg_new_with_length_3259a525196bd8cc: function(arg0) {
            const ret = new Array(arg0 >>> 0);
            return ret;
        },
        __wbg_next_11b99ee6237339e3: function() { return handleError(function (arg0) {
            const ret = arg0.next();
            return ret;
        }, arguments); },
        __wbg_next_e01a967809d1aa68: function(arg0) {
            const ret = arg0.next;
            return ret;
        },
        __wbg_prototypesetcall_d62e5099504357e6: function(arg0, arg1, arg2) {
            Uint8Array.prototype.set.call(getArrayU8FromWasm0(arg0, arg1), arg2);
        },
        __wbg_set_282384002438957f: function(arg0, arg1, arg2) {
            arg0[arg1 >>> 0] = arg2;
        },
        __wbg_set_6be42768c690e380: function(arg0, arg1, arg2) {
            arg0[arg1] = arg2;
        },
        __wbg_set_7eaa4f96924fd6b3: function() { return handleError(function (arg0, arg1, arg2) {
            const ret = Reflect.set(arg0, arg1, arg2);
            return ret;
        }, arguments); },
        __wbg_value_21fc78aab0322612: function(arg0) {
            const ret = arg0.value;
            return ret;
        },
        __wbindgen_cast_0000000000000001: function(arg0) {
            // Cast intrinsic for `F64 -> Externref`.
            const ret = arg0;
            return ret;
        },
        __wbindgen_cast_0000000000000002: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_cast_0000000000000003: function(arg0) {
            // Cast intrinsic for `U64 -> Externref`.
            const ret = BigInt.asUintN(64, arg0);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            const offset = table.grow(4);
            table.set(0, undefined);
            table.set(offset + 0, undefined);
            table.set(offset + 1, null);
            table.set(offset + 2, true);
            table.set(offset + 3, false);
        },
    };
    return {
        __proto__: null,
        "./son_parser_bg.js": import0,
    };
}

const SonDocumentFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_sondocument_free(ptr >>> 0, 1));

function addToExternrefTable0(obj) {
    const idx = wasm.__externref_table_alloc();
    wasm.__wbindgen_externrefs.set(idx, obj);
    return idx;
}

function debugString(val) {
    // primitive types
    const type = typeof val;
    if (type == 'number' || type == 'boolean' || val == null) {
        return  `${val}`;
    }
    if (type == 'string') {
        return `"${val}"`;
    }
    if (type == 'symbol') {
        const description = val.description;
        if (description == null) {
            return 'Symbol';
        } else {
            return `Symbol(${description})`;
        }
    }
    if (type == 'function') {
        const name = val.name;
        if (typeof name == 'string' && name.length > 0) {
            return `Function(${name})`;
        } else {
            return 'Function';
        }
    }
    // objects
    if (Array.isArray(val)) {
        const length = val.length;
        let debug = '[';
        if (length > 0) {
            debug += debugString(val[0]);
        }
        for(let i = 1; i < length; i++) {
            debug += ', ' + debugString(val[i]);
        }
        debug += ']';
        return debug;
    }
    // Test for built-in
    const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
    let className;
    if (builtInMatches && builtInMatches.length > 1) {
        className = builtInMatches[1];
    } else {
        // Failed to match the standard '[object ClassName]'
        return toString.call(val);
    }
    if (className == 'Object') {
        // we're a user defined class or Object
        // JSON.stringify avoids problems with cycles, and is generally much
        // easier than looping through ownProperties of `val`.
        try {
            return 'Object(' + JSON.stringify(val) + ')';
        } catch (_) {
            return 'Object';
        }
    }
    // errors
    if (val instanceof Error) {
        return `${val.name}: ${val.message}\n${val.stack}`;
    }
    // TODO we could test for more things here, like `Set`s and `Map`s.
    return className;
}

function getArrayU16FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint16ArrayMemory0().subarray(ptr / 2, ptr / 2 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(ptr, len);
}

let cachedUint16ArrayMemory0 = null;
function getUint16ArrayMemory0() {
    if (cachedUint16ArrayMemory0 === null || cachedUint16ArrayMemory0.byteLength === 0) {
        cachedUint16ArrayMemory0 = new Uint16Array(wasm.memory.buffer);
    }
    return cachedUint16ArrayMemory0;
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function handleError(f, args) {
    try {
        return f.apply(this, args);
    } catch (e) {
        const idx = addToExternrefTable0(e);
        wasm.__wbindgen_exn_store(idx);
    }
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasm;
function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedUint16ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = module.ok && expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('son_parser_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
