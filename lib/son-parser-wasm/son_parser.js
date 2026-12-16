/* @ts-self-types="./son_parser.d.ts" */

/**
 * Read-only FAT12 catalog. Directory-less material requires explicit opt-in.
 */
export class AtariDisk {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        AtariDiskFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_ataridisk_free(ptr, 0);
    }
    /**
     * @returns {any}
     */
    entries() {
        const ret = wasm.ataridisk_entries(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {Uint8Array} data
     * @param {boolean} recover
     */
    constructor(data, recover) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ataridisk_new(ptr0, len0, recover);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0] >>> 0;
        AtariDiskFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} index
     * @returns {Uint8Array}
     */
    songBytes(index) {
        const ret = wasm.ataridisk_songBytes(this.__wbg_ptr, index);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
}
if (Symbol.dispose) AtariDisk.prototype[Symbol.dispose] = AtariDisk.prototype.free;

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
     * The hardware input filter precedes the interrupt-level tap detector.
     * MIDI remote commands are interpreted later, in the main loop.
     * @param {number} input_port
     * @param {number} status
     * @param {number} key
     * @param {number} velocity
     * @returns {boolean}
     */
    acceptsTempoTap(input_port, status, key, velocity) {
        const ret = wasm.sondocument_acceptsTempoTap(this.__wbg_ptr, input_port, status, key, velocity);
        return ret !== 0;
    }
    /**
     * Read all 8 Adaptive Groove sets (`Slot 7 +0x2868`), or `null` if Slot 7 is absent.
     * @returns {any}
     */
    adaptiveGrooveSets() {
        const ret = wasm.sondocument_adaptiveGrooveSets(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Insert a MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation event at `viewTick` (saves Undo).
     * @param {number} pattern
     * @param {number} track
     * @param {number} view_tick
     * @param {any} event
     * @returns {number}
     */
    addMidiMixerEvent(pattern, track, view_tick, event) {
        const ret = wasm.sondocument_addMidiMixerEvent(this.__wbg_ptr, pattern, track, view_tick, event);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Create a score symbol (P_USER subtype 56, 58-75, 80-85) at view tick `tick`.
     * `value` is the lead data2 (variant, chord root, size, curvature),
     * `kind` the line kind (0-7: 0=Crescendo, 1=Decrescendo, 2=Line,
     * 3=Repeat Ending, 4/5=Open/Solid Arrow, 6/7=Line) or Graphic Tempo variant.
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
     * Insert a `P_USER 120/125/126/127` SysEx bulk-dump handshake event at `viewTick`.
     * @param {number} pattern
     * @param {number} track
     * @param {number} view_tick
     * @param {any} handshake
     * @returns {number}
     */
    addSysexHandshake(pattern, track, view_tick, handshake) {
        const ret = wasm.sondocument_addSysexHandshake(this.__wbg_ptr, pattern, track, view_tick, handshake);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Insert a SysEx packet (`0xF0..0xF7` or unframed payload, >= 2 data bytes) at `viewTick`.
     * @param {number} pattern
     * @param {number} track
     * @param {number} view_tick
     * @param {Uint8Array} bytes
     * @returns {number}
     */
    addSysexPacket(pattern, track, view_tick, bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_addSysexPacket(this.__wbg_ptr, pattern, track, view_tick, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Apply one gesture against the original entry indices before sorting.
     * @param {string} revision
     * @param {any} writes
     * @returns {any}
     */
    applyArrangement(revision, writes) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_applyArrangement(this.__wbg_ptr, ptr0, len0, writes);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} source_slot
     * @param {string} revision
     * @param {any} edit
     * @returns {number}
     */
    applyEventEdit(pattern, track, source_slot, revision, edit) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_applyEventEdit(this.__wbg_ptr, pattern, track, source_slot, ptr0, len0, edit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} set
     * @param {string} revision
     * @param {any} edit
     * @returns {boolean}
     */
    applyHyperEdit(pattern, track, set, revision, edit) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_applyHyperEdit(this.__wbg_ptr, pattern, track, set, ptr0, len0, edit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} source
     * @param {string} revision
     * @param {any} notes
     * @returns {Uint32Array}
     */
    applyPianoRoll(pattern, track, source, revision, notes) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_applyPianoRoll(this.__wbg_ptr, pattern, track, source, ptr0, len0, notes);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v2;
    }
    /**
     * Update a page's independent part or full-score line lengths (P_USER 84/85).
     * @param {number} pattern
     * @param {number} track
     * @param {string} revision
     * @param {any} edit
     * @returns {boolean}
     */
    applyScoreFormat(pattern, track, revision, edit) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_applyScoreFormat(this.__wbg_ptr, pattern, track, ptr0, len0, edit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Apply a single gesture, including Shift-M and two-part spacing.
     * @param {any} changes
     * @returns {boolean}
     */
    applyStaffChanges(changes) {
        const ret = wasm.sondocument_applyStaffChanges(this.__wbg_ptr, changes);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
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
     * Physical arrangement entries, edit revision and Undo ownership.
     * @returns {any}
     */
    arrangementSnapshot() {
        const ret = wasm.sondocument_arrangementSnapshot(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read-only framing and wait metadata in the 3.21 dispatch order.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    atariDumpPlan(pattern, track) {
        const ret = wasm.sondocument_atariDumpPlan(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} ms
     * @returns {number}
     */
    audioTrigger(ms) {
        const ret = wasm.sondocument_audioTrigger(this.__wbg_ptr, ms);
        return ret;
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {Uint8Array} data
     * @param {string} expected
     * @returns {Uint8Array}
     */
    backupDynamicsCopy(pattern, track, data, expected) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_backupDynamicsCopy(this.__wbg_ptr, pattern, track, ptr0, len0, ptr1, len1);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    /**
     * Recheck both versions before producing a separate file.
     * @param {number} pattern
     * @param {number} track
     * @param {Uint8Array} data
     * @param {string} expected
     * @returns {Uint8Array}
     */
    backupTimingCopy(pattern, track, data, expected) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_backupTimingCopy(this.__wbg_ptr, pattern, track, ptr0, len0, ptr1, len1);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    /**
     * Review changes to the physical track, then apply with the matching revision.
     * @param {number} pattern
     * @param {number} track
     * @param {any} command
     * @param {string | null} [revision]
     * @returns {any}
     */
    batchEdit(pattern, track, command, revision) {
        var ptr0 = isLikeNone(revision) ? 0 : passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_batchEdit(this.__wbg_ptr, pattern, track, command, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    bufferClear() {
        wasm.sondocument_bufferClear(this.__wbg_ptr);
    }
    /**
     * @param {boolean} enabled
     */
    bufferIncludeSysEx(enabled) {
        wasm.sondocument_bufferIncludeSysEx(this.__wbg_ptr, enabled);
    }
    /**
     * @returns {number}
     */
    bufferPacketCount() {
        const ret = wasm.sondocument_bufferPacketCount(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} release
     * @param {boolean} upper
     * @param {boolean | null} [thin]
     * @returns {any}
     */
    bufferRecover(pattern, track, release, upper, thin) {
        const ret = wasm.sondocument_bufferRecover(this.__wbg_ptr, pattern, track, release, upper, isLikeNone(thin) ? 0xFFFFFF : thin ? 1 : 0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Enable/disable `Flags -> No Push near 1` on buffer recovery (`Shift+Return`).
     * @param {boolean} enabled
     */
    bufferSetNoPushNear1(enabled) {
        wasm.sondocument_bufferSetNoPushNear1(this.__wbg_ptr, enabled);
    }
    /**
     * @returns {number}
     */
    bufferSize() {
        const ret = wasm.sondocument_bufferSize(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {boolean}
     */
    bufferTruncated() {
        const ret = wasm.sondocument_bufferTruncated(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Change the meter at a later bar line, or remove it with numerator 0.
     * @param {number} tick
     * @param {number} numerator
     * @param {number} denominator
     * @returns {boolean}
     */
    changeMeter(tick, numerator, denominator) {
        const ret = wasm.sondocument_changeMeter(this.__wbg_ptr, tick, numerator, denominator);
        return ret !== 0;
    }
    /**
     * Channel labels in wire order. Missing rows cannot be named.
     * @param {number} port
     * @returns {any}
     */
    channelNames(port) {
        const ret = wasm.sondocument_channelNames(this.__wbg_ptr, port);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Return a separate .SON. No editor state or undo slot changes.
     * @param {number} index
     * @param {any} entry
     * @returns {Uint8Array}
     */
    cleanGrooveCopy(index, entry) {
        const ret = wasm.sondocument_cleanGrooveCopy(this.__wbg_ptr, index, entry);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    clearLtc() {
        wasm.sondocument_clearLtc(this.__wbg_ptr);
    }
    clearMtc() {
        wasm.sondocument_clearMtc(this.__wbg_ptr);
    }
    /**
     * Commit captured Unitor Learn Mode (`"smpteTap" | "smpteMidi" | "smpteIntern"`)
     * anchors into Slot 5 (`N:0x18510`, `C:0x2d672 -> C:0x3d0a6`).
     * @param {any} mode
     * @param {number} fps_code
     * @param {any} anchors
     * @returns {number}
     */
    commitUnitorLearn(mode, fps_code, anchors) {
        const ret = wasm.sondocument_commitUnitorLearn(this.__wbg_ptr, mode, fps_code, anchors);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Compare one physical slot across two songs, without loading the other song.
     * @param {number} pattern
     * @param {number} track
     * @param {Uint8Array} data
     * @returns {any}
     */
    compareBackup(pattern, track, data) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_compareBackup(this.__wbg_ptr, pattern, track, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Copy `P_USER 1` tempo events from `(pattern, track)` into Slot 5 (`C:0x3ce14(copy!=0)`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} start_view_tick
     * @param {number} end_view_tick
     * @param {number} initial_tempo_10000
     * @param {number} start_smpte
     * @param {number} fps_code
     * @returns {number}
     */
    copyTrackTempoToRef(pattern, track, start_view_tick, end_view_tick, initial_tempo_10000, start_smpte, fps_code) {
        const ret = wasm.sondocument_copyTrackTempoToRef(this.__wbg_ptr, pattern, track, start_view_tick, end_view_tick, initial_tempo_10000, start_smpte, fps_code);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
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
     * Create Fixed-Tempo Reference Track in Slot 5 (`C:0x3ce14(copy=0)`).
     * @param {number} start_view_tick
     * @param {number} end_view_tick
     * @param {number} tempo_10000
     * @param {number} start_smpte
     * @param {number} fps_code
     * @returns {number}
     */
    createFixedRef(start_view_tick, end_view_tick, tempo_10000, start_smpte, fps_code) {
        const ret = wasm.sondocument_createFixedRef(this.__wbg_ptr, start_view_tick, end_view_tick, tempo_10000, start_smpte, fps_code);
        return ret >>> 0;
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
     * Atari interrupt timing for a pair of displayed locators in file ticks.
     * @param {number} left
     * @param {number} right
     * @returns {any}
     */
    cycleTiming(left, right) {
        const ret = wasm.sondocument_cycleTiming(this.__wbg_ptr, left, right);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Probe the displayed right locator. Its stored value is earlier by
     * the pre-roll and one file tick. Return the displayed left or -1.
     * @param {number} current_view_tick
     * @returns {number}
     */
    cycleWrapsAt(current_view_tick) {
        const ret = wasm.sondocument_cycleWrapsAt(this.__wbg_ptr, current_view_tick);
        return ret;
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
     * Delete Slot 5 to `SLOT_UNDO` (`N:0x1505c`).
     * @returns {boolean}
     */
    deleteRefTrack() {
        const ret = wasm.sondocument_deleteRefTrack(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} tick
     * @param {number} key
     * @returns {boolean}
     */
    deleteScoreNote(pattern, track, index, tick, key) {
        const ret = wasm.sondocument_deleteScoreNote(this.__wbg_ptr, pattern, track, index, tick, key);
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
     * Delete a track permanently without touching Undo (`trap #8 0x28`).
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    deleteTrackPermanent(pattern, track) {
        const ret = wasm.sondocument_deleteTrackPermanent(this.__wbg_ptr, pattern, track);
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
     * @param {number} pattern
     * @param {number} track
     * @param {any} command
     * @param {string} revision
     * @returns {Uint8Array}
     */
    dynamicInputCopy(pattern, track, command, revision) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_dynamicInputCopy(this.__wbg_ptr, pattern, track, command, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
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
     * Edit or erase a pinned symbol in one undoable transaction.
     * @param {number} pattern
     * @param {number} track
     * @param {any} change
     * @returns {number}
     */
    editScoreSymbol(pattern, track, change) {
        const ret = wasm.sondocument_editScoreSymbol(this.__wbg_ptr, pattern, track, change);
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
     * Source event indices and signed file ticks tied to a single track revision.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    eventSnapshot(pattern, track) {
        const ret = wasm.sondocument_eventSnapshot(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Export a DAW/Reason-ready Standard MIDI File with full arrangement/loop
     * expansion, markers, key/time signatures, note sanitization, and smart GM mapping.
     * @param {string} name
     * @param {any} config
     * @param {Uint8Array} program_overrides
     * @param {any} options
     * @returns {Uint8Array}
     */
    exportDawMidi(name, config, program_overrides, options) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(program_overrides, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportDawMidi(this.__wbg_ptr, ptr0, len0, config, ptr1, len1, options);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    /**
     * Export a DAW/Reason-ready Standard MIDI File and return diagnostics + byte array.
     * @param {string} name
     * @param {any} config
     * @param {Uint8Array} program_overrides
     * @param {any} options
     * @returns {any}
     */
    exportDawMidiReport(name, config, program_overrides, options) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(program_overrides, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportDawMidiReport(this.__wbg_ptr, ptr0, len0, config, ptr1, len1, options);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * One HR-16 pattern or song, using the original trigger assignments.
     * @param {number} index
     * @param {number} slot
     * @param {boolean} song
     * @param {number} number
     * @returns {Uint8Array}
     */
    exportHr16Midi(index, slot, song, number) {
        const ret = wasm.sondocument_exportHr16Midi(this.__wbg_ptr, index, slot, song, number);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Export with General MIDI routing, mixer defaults and pinned source
     * programs. This leaves both the source file and cached song unchanged.
     * @param {string} name
     * @param {any} config
     * @param {Uint8Array} program_overrides
     * @returns {Uint8Array}
     */
    exportMappedMidi(name, config, program_overrides) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(program_overrides, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportMappedMidi(this.__wbg_ptr, ptr0, len0, config, ptr1, len1);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    /**
     * Export the whole song as a Standard MIDI File. `programs`, `volumes`
     * and `pans` override the per-source defaults. Accept 96 entries,
     * legacy 16-entry maps shared across all ports or empty slices.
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
     * One ordered Standard MIDI File track per device port. Pattern zero
     * selects the arrangement. An empty song has no exportable data.
     * @param {string} name
     * @param {number} pattern
     * @returns {Uint8Array}
     */
    exportPortsMidi(name, pattern) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_exportPortsMidi(this.__wbg_ptr, ptr0, len0, pattern);
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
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
     * Extract all SysEx packets and `P_USER 120/125/126/127` bulk-dump handshakes from a track
     * (with 0-based `viewTick`, consistent with `addSysexPacket` and `reassembleSysexStreams`).
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    extractBulkDump(pattern, track) {
        const ret = wasm.sondocument_extractBulkDump(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * @param {any} movement
     * @returns {any}
     */
    faderMessage(movement) {
        const ret = wasm.sondocument_faderMessage(this.__wbg_ptr, movement);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    faderTrack(pattern, track) {
        const ret = wasm.sondocument_faderTrack(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Fittime Mode 1 (`C:0x2c83c`): recompute `endTick` from `startTick`, `smpteSubframes`, `tempo10000`.
     * @param {any} state
     * @param {number | null} [code]
     * @returns {any}
     */
    fittimeComputeEndTick(state, code) {
        const ret = wasm.sondocument_fittimeComputeEndTick(this.__wbg_ptr, state, isLikeNone(code) ? 0xFFFFFF : code);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Fittime Mode 2 (`C:0x2c892`): recompute `tempo10000` into `[250000, 2500000]`.
     * @param {any} state
     * @param {boolean} edited_smpte
     * @param {number | null} [code]
     * @returns {any}
     */
    fittimeComputeTempo(state, edited_smpte, code) {
        const ret = wasm.sondocument_fittimeComputeTempo(this.__wbg_ptr, state, edited_smpte, isLikeNone(code) ? 0xFFFFFF : code);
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
     * Inspect a draft template before applying it or taking it to an ST.
     * @param {any} entry
     * @returns {any}
     */
    grooveTemplateRisk(entry) {
        const ret = wasm.sondocument_grooveTemplateRisk(this.__wbg_ptr, entry);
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
     * @returns {boolean}
     */
    hasTimecode() {
        const ret = wasm.sondocument_hasTimecode(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * State just before the first unqueued tick after a live note edit.
     * @param {number | null | undefined} row
     * @param {number} pattern
     * @param {number} file_tick
     * @param {number} source_slot
     * @returns {any}
     */
    heldBefore(row, pattern, file_tick, source_slot) {
        const ret = wasm.sondocument_heldBefore(this.__wbg_ptr, isLikeNone(row) ? 0x100000001 : (row) >>> 0, pattern, file_tick, source_slot);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Draw or update a Hyper Edit event in `(pattern, track)` using Slot 7 `setIndex` (`0..7`)
     * and `laneIndex` (`0..15`) at `viewTick` (`C:0x2476c`, `C:0x24af6`, `C:0x24f92`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} set_index
     * @param {number} lane_index
     * @param {number} view_tick
     * @param {number} value
     * @returns {boolean}
     */
    hyperDrawEvent(pattern, track, set_index, lane_index, view_tick, value) {
        const ret = wasm.sondocument_hyperDrawEvent(this.__wbg_ptr, pattern, track, set_index, lane_index, view_tick, value);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Vertically offset all events matching Hyper Edit `(setIndex, laneIndex)` (`C:0x24a52`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} set_index
     * @param {number} lane_index
     * @param {number} delta
     * @returns {number}
     */
    hyperOffsetLane(pattern, track, set_index, lane_index, delta) {
        const ret = wasm.sondocument_hyperOffsetLane(this.__wbg_ptr, pattern, track, set_index, lane_index, delta);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Read all 8 Hyper Edit Sets from Slot 7 (`+0x1E10..+0x264F`), or `null`.
     * @returns {any}
     */
    hyperSets() {
        const ret = wasm.sondocument_hyperSets(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} set
     * @returns {any}
     */
    hyperSnapshot(pattern, track, set) {
        const ret = wasm.sondocument_hyperSnapshot(this.__wbg_ptr, pattern, track, set);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Insert a Score Lyric using NOTATOR.FTN's native 99-char packing (`F:0x4346..0x4688`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} file_tick
     * @param {number} y_offset
     * @param {number} font_style
     * @param {string} text
     * @returns {number}
     */
    insertLyricFtn(pattern, track, file_tick, y_offset, font_style, text) {
        const ptr0 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_insertLyricFtn(this.__wbg_ptr, pattern, track, file_tick, y_offset, font_style, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {any} note
     * @param {number} transpose
     * @param {boolean | null} [written]
     * @returns {boolean}
     */
    insertScoreNote(pattern, track, note, transpose, written) {
        const ret = wasm.sondocument_insertScoreNote(this.__wbg_ptr, pattern, track, note, transpose, isLikeNone(written) ? 0xFFFFFF : written ? 1 : 0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Make an unused pattern addressable without writing to the file.
     * @param {number} pattern
     * @returns {boolean}
     */
    inspectPattern(pattern) {
        const ret = wasm.sondocument_inspectPattern(this.__wbg_ptr, pattern);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Last event and live clock at the timer limit for recorded interrupt inputs.
     * @param {any} schedule
     * @returns {any}
     */
    interruptEnding(schedule) {
        const ret = wasm.sondocument_interruptEnding(this.__wbg_ptr, schedule);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read keyboard and pointer commands without executing them.
     * @returns {any}
     */
    keyMacros() {
        const ret = wasm.sondocument_keyMacros(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Input Handling is also available on an empty song.
     * @returns {any}
     */
    liveTransformNames() {
        const ret = wasm.sondocument_liveTransformNames(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * @param {Uint8Array} data
     */
    loadPrt(data) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadPrt(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Load raw `.REF` bytes into Slot 5 (`C:0x18c86`, saves old Slot 5 to Undo).
     * @param {Uint8Array} bytes
     * @returns {any}
     */
    loadRef(bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadRef(this.__wbg_ptr, ptr0, len0);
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
     * `File -> Load Setup` (`C:0x17cfc`): selectively copy setup sections from another `.SON` file.
     * @param {Uint8Array} src_son
     * @param {any} flags
     * @returns {boolean}
     */
    loadSetupFromBytes(src_son, flags) {
        const ptr0 = passArray8ToWasm0(src_son, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_loadSetupFromBytes(this.__wbg_ptr, ptr0, len0, flags);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Exact Notator SL 3.21 Locate Chasing (`N:0x16e7c`, `N:0x16c64`, `N:0x19214`).
     * @param {number} target_view_tick
     * @param {boolean} arrange_mode
     * @param {number} active_pattern
     * @param {boolean} silent
     * @returns {any}
     */
    locateChase(target_view_tick, arrange_mode, active_pattern, silent) {
        const ret = wasm.sondocument_locateChase(this.__wbg_ptr, target_view_tick, arrange_mode, active_pattern, silent);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} key
     * @param {boolean} store
     * @returns {any}
     */
    locatorMemory(key, store) {
        const ret = wasm.sondocument_locatorMemory(this.__wbg_ptr, key, store);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Attach or remove one sign on the selected source notes in a single undo.
     * @param {number} pattern
     * @param {number} track
     * @param {any} targets
     * @param {any} mark
     * @returns {boolean}
     */
    markNotes(pattern, track, targets, mark) {
        const ret = wasm.sondocument_markNotes(this.__wbg_ptr, pattern, track, targets, mark);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Merge all tracks of `pattern` into one timeline using Notator's `PlayAlgorithm`
     * (`"newInterleaved"` or `"oldTrackByTrack"`, `N:0x17c1c..0x17c50`).
     * @param {number} pattern
     * @param {any} algo
     * @returns {any}
     */
    mergePatternTracks(pattern, algo) {
        const ret = wasm.sondocument_mergePatternTracks(this.__wbg_ptr, pattern, algo);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * List all MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation events in `(pattern, track)`.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    midiMixerEvents(pattern, track) {
        const ret = wasm.sondocument_midiMixerEvents(this.__wbg_ptr, pattern, track);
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
     * @param {number} key
     * @param {boolean} store
     * @param {number} index
     * @param {string} revision
     * @returns {boolean}
     */
    muteGroup(key, store, index, revision) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_muteGroup(this.__wbg_ptr, key, store, index, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @param {any} changes
     */
    nameParts(changes) {
        const ret = wasm.sondocument_nameParts(this.__wbg_ptr, changes);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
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
     * Identify changes to everything except the notes of one track.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    nonNoteRevision(pattern, track) {
        const ret = wasm.sondocument_nonNoteRevision(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Read Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
     * @param {number} pattern
     * @param {number} track
     * @param {number} event_index
     * @returns {any}
     */
    noteAttributes(pattern, track, event_index) {
        const ret = wasm.sondocument_noteAttributes(this.__wbg_ptr, pattern, track, event_index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * A bounded clip of a running pattern, in file ticks.
     * @param {number} pattern
     * @param {number} from
     * @param {number} length
     * @returns {any}
     */
    openPatternTracks(pattern, from, length) {
        const ret = wasm.sondocument_openPatternTracks(this.__wbg_ptr, pattern, from, length);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * A bounded continuation of the final Arrange entry, in file ticks.
     * @param {number} from
     * @param {number} length
     * @returns {any}
     */
    openRowTracks(from, length) {
        const ret = wasm.sondocument_openRowTracks(this.__wbg_ptr, from, length);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Tempo changes from the same bounded banks as openRowTracks and openPatternTracks.
     * @param {number | null | undefined} pattern
     * @param {number} from
     * @param {number} length
     * @returns {any}
     */
    openTempoMap(pattern, from, length) {
        const ret = wasm.sondocument_openTempoMap(this.__wbg_ptr, isLikeNone(pattern) ? 0x100000001 : (pattern) >>> 0, from, length);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {any} entries
     * @param {number} scan_events
     * @returns {any}
     */
    openingTiming(entries, scan_events) {
        const ret = wasm.sondocument_openingTiming(this.__wbg_ptr, entries, scan_events);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Check stored counts against Undo, a song backup or the complete SysEx
     * bytes of this track. The reference stays outside the open document.
     * @param {number} pattern
     * @param {number} track
     * @param {Uint8Array} data
     * @param {boolean} capture
     * @returns {any}
     */
    packetRecovery(pattern, track, data, capture) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_packetRecovery(this.__wbg_ptr, pattern, track, ptr0, len0, capture);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {string} expected
     * @param {Uint8Array} data
     * @param {boolean} capture
     * @returns {Uint8Array}
     */
    packetRecoveryCopy(pattern, track, expected, data, capture) {
        const ptr0 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_packetRecoveryCopy(this.__wbg_ptr, pattern, track, ptr0, len0, ptr1, len1, capture);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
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
     * Like the Arrange cursor, this does not alter serialised song data.
     * @param {number} row
     * @param {number | null} [chain]
     */
    patternMuteSource(row, chain) {
        wasm.sondocument_patternMuteSource(this.__wbg_ptr, row, isLikeNone(chain) ? 0xFFFFFF : chain);
    }
    /**
     * 99-pattern occupancy & Arrange chain grid (`Options -> Pattern Overview`, `C:0x3acf6`).
     * @returns {any}
     */
    patternOverview() {
        const ret = wasm.sondocument_patternOverview(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Preview or atomically apply a track-panel timing gesture.
     * @param {number} pattern
     * @param {number} track
     * @param {any} scope
     * @param {any} command
     * @param {string | null} [revision]
     * @returns {any}
     */
    patternTiming(pattern, track, scope, command, revision) {
        var ptr0 = isLikeNone(revision) ? 0 : passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_patternTiming(this.__wbg_ptr, pattern, track, scope, command, ptr0, len0);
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
     * @returns {any}
     */
    performanceMemories() {
        const ret = wasm.sondocument_performanceMemories(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Editable pairs in exact file ticks, resolving a linked track to its owner.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    pianoRoll(pattern, track) {
        const ret = wasm.sondocument_pianoRoll(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Place a symbol at the displayed position of a score, including loops.
     * @param {number} pattern
     * @param {number} track
     * @param {any} symbol
     * @param {boolean | null} [written]
     * @returns {number}
     */
    placeScoreSymbol(pattern, track, symbol, written) {
        const ret = wasm.sondocument_placeScoreSymbol(this.__wbg_ptr, pattern, track, symbol, isLikeNone(written) ? 0xFFFFFF : written ? 1 : 0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Send all global state, the occupied slots in order and only the
     * tracks that differ from the last successful player update. Compare
     * the complete projected track, including ghosts and global effects.
     * songData remains an independent full read for every other consumer.
     * @param {boolean} reset
     * @returns {any}
     */
    playerUpdate(reset) {
        const ret = wasm.sondocument_playerUpdate(this.__wbg_ptr, reset);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {number} set
     * @param {string} revision
     * @param {any} edit
     * @returns {any}
     */
    previewHyperEdit(pattern, track, set, revision, edit) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_previewHyperEdit(this.__wbg_ptr, pattern, track, set, ptr0, len0, edit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Preview the resnapped meter changes while the song settings are open.
     * @param {number} numerator
     * @param {number} denominator
     * @returns {any}
     */
    previewTimeSignature(numerator, denominator) {
        const ret = wasm.sondocument_previewTimeSignature(this.__wbg_ptr, numerator, denominator);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Calculate a preview with the same 3.21 routine, without writing
     * to the shared Universal Map / Drum Map storage.
     * @param {Uint8Array} values
     * @param {number} op
     * @returns {Uint8Array}
     */
    previewUniversalMap(values, op) {
        const ptr0 = passArray8ToWasm0(values, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_previewUniversalMap(this.__wbg_ptr, ptr0, len0, op);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
    }
    /**
     * Read Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
     * @returns {any}
     */
    printPageLayout() {
        const ret = wasm.sondocument_printPageLayout(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read full Slot 6 Printer Adaptation (`CR3 Tree 3`, pin geometry & ESC/P byte sequences).
     * @returns {any}
     */
    printerAdaptation() {
        const ret = wasm.sondocument_printerAdaptation(this.__wbg_ptr);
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
     * 1/48, 1/64, 1/96; 10 = off (reads the saved offsets in this mode).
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
     * @param {Uint32Array} edges
     * @param {number} rate
     * @returns {any}
     */
    readLtcEdges(edges, rate) {
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_readLtcEdges(this.__wbg_ptr, ptr0, len0, rate);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Complete frames received from the selected sync interface.
     * Only issue a playback window if the reference is monotone and
     * matches the incoming standard. Full Frame and reverse are locates.
     * @param {Uint8Array} bytes
     * @param {number} timestamp_ms
     * @returns {any}
     */
    readMtc(bytes, timestamp_ms) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_readMtc(this.__wbg_ptr, ptr0, len0, timestamp_ms);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Reassemble logical SysEx streams across `P_USER 126` (`WaitBytesContinue`) splits.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    reassembleSysexStreams(pattern, track) {
        const ret = wasm.sondocument_reassembleSysexStreams(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * For a single offline comparison boundary. The player never sets this clock.
     * @param {Float64Array} ticks
     * @param {boolean} before_poll
     */
    recordAtariBoundaryClock(ticks, before_poll) {
        const ptr0 = passArrayF64ToWasm0(ticks, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_recordAtariBoundaryClock(this.__wbg_ptr, ptr0, len0, before_poll);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Cancel an active recording session without mutating the song.
     */
    recordCancel() {
        wasm.sondocument_recordCancel(this.__wbg_ptr);
    }
    /**
     * Commit active recording session into the `.SON` image (`C:0x2d672` + `C:0x3062e`).
     * @returns {any}
     */
    recordCommit() {
        const ret = wasm.sondocument_recordCommit(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {boolean} replace
     */
    recordCycleReplace(replace) {
        wasm.sondocument_recordCycleReplace(this.__wbg_ptr, replace);
    }
    /**
     * Handle Cycle wrap during recording (`N:0x15ee2`).
     * Returns `{ rewindViewTick, noteOffs }`.
     * @returns {any}
     */
    recordCycleWrap() {
        const ret = wasm.sondocument_recordCycleWrap(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number | null} [layer]
     * @returns {any}
     */
    recordDeleteLayer(layer) {
        const ret = wasm.sondocument_recordDeleteLayer(this.__wbg_ptr, isLikeNone(layer) ? 0xFFFFFF : layer);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {any} edit
     * @returns {any}
     */
    recordFaders(pattern, track, edit) {
        const ret = wasm.sondocument_recordFaders(this.__wbg_ptr, pattern, track, edit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} view_tick
     * @param {number} key
     * @param {number} index
     * @param {string} revision
     * @returns {number}
     */
    recordGroupRecall(view_tick, key, index, revision) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_recordGroupRecall(this.__wbg_ptr, view_tick, key, index, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Pinned web editor. Its timeline is already relative to the target
     * track, even when recording on a continuation row or an upbeat.
     * @param {boolean} cycle
     * @param {number} left
     * @param {number} release
     * @param {number} transpose
     */
    recordInPattern(cycle, left, release, transpose) {
        const ret = wasm.sondocument_recordInPattern(this.__wbg_ptr, cycle, left, release, transpose);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Ingest a live MIDI message during recording (timestamp in signed view ticks relative to Bar 1,
     * allowing negative Count-In / Bar-1 anticipation ticks!).
     * @param {number} input_port
     * @param {number} view_tick
     * @param {Uint8Array} bytes
     * @returns {any}
     */
    recordIngestMidi(input_port, view_tick, bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_recordIngestMidi(this.__wbg_ptr, input_port, view_tick, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {string} revision
     * @param {any} trigger
     * @param {any} keys
     * @returns {any}
     */
    recordKeys(revision, trigger, keys) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_recordKeys(this.__wbg_ptr, ptr0, len0, trigger, keys);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Low nibble is zero-based layer, upper sixteen bits are the mask.
     * This query runs on input and must not allocate a new object per byte.
     * @returns {number}
     */
    recordLayerState() {
        const ret = wasm.sondocument_recordLayerState(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} view_tick
     * @param {number} target_slot
     * @param {boolean} muted
     * @returns {boolean}
     */
    recordMute(view_tick, target_slot, muted) {
        const ret = wasm.sondocument_recordMute(this.__wbg_ptr, view_tick, target_slot, muted);
        return ret !== 0;
    }
    /**
     * @param {number} view_tick
     * @param {number} before
     * @param {number} after
     * @returns {number}
     */
    recordMuteGroup(view_tick, before, after) {
        const ret = wasm.sondocument_recordMuteGroup(this.__wbg_ptr, view_tick, before, after);
        return ret;
    }
    /**
     * Notify active recording session of target-track playback notes (`N:0x19ffc`) for punch-in clipping.
     * @param {boolean} is_on
     * @param {number} pitch
     * @param {number} ch
     */
    recordNotePlayback(is_on, pitch, ch) {
        wasm.sondocument_recordNotePlayback(this.__wbg_ptr, is_on, pitch, ch);
    }
    /**
     * Sample the visible position independently from the scheduling window.
     * @param {number} view_tick
     * @returns {number}
     */
    recordObservePosition(view_tick) {
        const ret = wasm.sondocument_recordObservePosition(this.__wbg_ptr, view_tick);
        return ret;
    }
    /**
     * Audition the temporary take only. Positions are local to the
     * selected track, and output times are relative to the requested start.
     * @param {number} from
     * @param {number} through
     * @returns {any}
     */
    recordPreview(from, through) {
        const ret = wasm.sondocument_recordPreview(this.__wbg_ptr, from, through);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Trigger manual or Autodrop Punch-In (`N:0x145ca(1)`). Returns MIDI NoteOffs to send.
     * @param {number} view_tick
     * @returns {any}
     */
    recordPunchIn(view_tick) {
        const ret = wasm.sondocument_recordPunchIn(this.__wbg_ptr, view_tick);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Trigger manual or Autodrop Punch-Out (`N:0x145ca(0)`). Returns MIDI NoteOffs to send.
     * @param {number} view_tick
     * @returns {any}
     */
    recordPunchOut(view_tick) {
        const ret = wasm.sondocument_recordPunchOut(this.__wbg_ptr, view_tick);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * The operator may change the Functions setting during a live take.
     * @param {number} mode
     */
    recordQuantizeMode(mode) {
        const ret = wasm.sondocument_recordQuantizeMode(this.__wbg_ptr, mode);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Enable/disable `Flags -> No Push near 1` (`0x1DDD..=0x1DFF -> 0x1E00`) on the active take.
     * @param {boolean} enabled
     */
    recordSetNoPushNear1(enabled) {
        wasm.sondocument_recordSetNoPushNear1(this.__wbg_ptr, enabled);
    }
    /**
     * Start a real-time recording session (`mode`: `"fresh"` | `"overdub"` | `"punch"` | `"tempo"`).
     * @param {string} mode
     * @param {number} pattern
     * @param {number} track
     * @param {boolean} channelize
     * @param {number} arrange_transpose
     * @param {number | null} [quantize_mode]
     */
    recordStart(mode, pattern, track, channelize, arrange_transpose, quantize_mode) {
        const ptr0 = passStringToWasm0(mode, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_recordStart(this.__wbg_ptr, ptr0, len0, pattern, track, channelize, arrange_transpose, isLikeNone(quantize_mode) ? 0xFFFFFF : quantize_mode);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Transport start tick in view ticks with optional Count-In (`C:0x17ad4`).
     * @param {boolean} use_count_in
     * @param {boolean} arrange_mode
     * @param {number} current_view_tick
     * @returns {number}
     */
    recordStartTick(use_count_in, arrange_mode, current_view_tick) {
        const ret = wasm.sondocument_recordStartTick(this.__wbg_ptr, use_count_in, arrange_mode, current_view_tick);
        return ret;
    }
    /**
     * @param {number} view_tick
     * @param {number} bpm
     * @returns {boolean}
     */
    recordTempo(view_tick, bpm) {
        const ret = wasm.sondocument_recordTempo(this.__wbg_ptr, view_tick, bpm);
        return ret !== 0;
    }
    /**
     * @param {boolean} enabled
     */
    recordThinEvents(enabled) {
        wasm.sondocument_recordThinEvents(this.__wbg_ptr, enabled);
    }
    /**
     * @param {number} view_tick
     * @returns {boolean}
     */
    recordTrigger(view_tick) {
        const ret = wasm.sondocument_recordTrigger(this.__wbg_ptr, view_tick);
        return ret !== 0;
    }
    /**
     * Read Slot 5 Reference Track (`{ header, events }`), or `null` if unallocated.
     * @returns {any}
     */
    refTrack() {
        const ret = wasm.sondocument_refTrack(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Distinguish a valid pickup at tick -1 from a missing lookup.
     * @param {number} smpte_subframes
     * @param {boolean} snap_to_frame
     * @returns {number | undefined}
     */
    referenceTick(smpte_subframes, snap_to_frame) {
        const ret = wasm.sondocument_referenceTick(this.__wbg_ptr, smpte_subframes, snap_to_frame);
        return ret[0] === 0 ? undefined : ret[1];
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
     * Independent local copy containing only a damaged track's readable MIDI prefix.
     * @param {number} pattern
     * @param {number} track
     * @returns {Uint8Array}
     */
    repairedTrackCopy(pattern, track) {
        const ret = wasm.sondocument_repairedTrackCopy(this.__wbg_ptr, pattern, track);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    resetAudioTrigger() {
        wasm.sondocument_resetAudioTrigger(this.__wbg_ptr);
    }
    /**
     * Read RMG configuration (8 banks × 16 templates + 16 snapshots) from Slot 7, or `null`.
     * @returns {any}
     */
    rmgConfig() {
        const ret = wasm.sondocument_rmgConfig(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Evaluate RMG template at `(bank 0..7, channel 0..15)` with `value` (`0..127`),
     * returning emitted MIDI/SysEx bytes or `null` if disabled (`N:0x1418a`).
     * @param {number} bank
     * @param {number} channel
     * @param {number} value
     * @returns {any}
     */
    rmgEvaluate(bank, channel, value) {
        const ret = wasm.sondocument_rmgEvaluate(this.__wbg_ptr, bank, channel, value);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Two-pass RMG MIDI Learn (`C:0x1cb9a`): derives an `RmgTemplate` from two captured messages.
     * @param {Uint8Array} pass1
     * @param {Uint8Array} pass2
     * @returns {any}
     */
    rmgMidiLearn(pass1, pass2) {
        const ptr0 = passArray8ToWasm0(pass1, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArray8ToWasm0(pass2, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_rmgMidiLearn(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Read the current adaptation or preview a draft without changing Undo.
     * @param {any} layout
     * @returns {Uint8Array}
     */
    savePrt(layout) {
        const ret = wasm.sondocument_savePrt(this.__wbg_ptr, layout);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * Save Slot 5 Reference Track to raw `.REF` bytes (`C:0x18ca2`).
     * @returns {Uint8Array}
     */
    saveRef() {
        const ret = wasm.sondocument_saveRef(this.__wbg_ptr);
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
     * @param {string} expected
     * @returns {Uint8Array}
     */
    savedDynamicsCopy(expected) {
        const ptr0 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_savedDynamicsCopy(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
    }
    /**
     * Inspect both physical tracks without disturbing any Undo history.
     * @returns {any}
     */
    savedTake() {
        const ret = wasm.sondocument_savedTake(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Swap only in a verified, independent download.
     * @param {string} expected
     * @returns {Uint8Array}
     */
    savedTakeCopy(expected) {
        const ptr0 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_savedTakeCopy(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
    }
    /**
     * Copy exact event timing from the Undo slot, keeping the current routing and other settings.
     * @param {string} expected
     * @returns {Uint8Array}
     */
    savedTimingCopy(expected) {
        const ptr0 = passStringToWasm0(expected, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_savedTimingCopy(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v2;
    }
    /**
     * Read Slot 7 Score Font Styles (`+0x27B0..+0x2825`), or `null` if no Slot 7.
     * @returns {any}
     */
    scoreFontStyles() {
        const ret = wasm.sondocument_scoreFontStyles(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read Slot 7 Score Fonts (`+0x2650..+0x27AF`), or `null` if no Slot 7.
     * @returns {any}
     */
    scoreFonts() {
        const ret = wasm.sondocument_scoreFonts(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read/write `.SON` header `0x03C` (Score inter-system spacing) & `0x03E` (top margin).
     * @returns {any}
     */
    scoreVerticalSpacing() {
        const ret = wasm.sondocument_scoreVerticalSpacing(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Write one Adaptive Groove set (`setIndex` in `0..8`) into `Slot 7 +0x2868`.
     * @param {number} set_index
     * @param {any} set
     * @returns {boolean}
     */
    setAdaptiveGrooveSet(set_index, set) {
        const ret = wasm.sondocument_setAdaptiveGrooveSet(this.__wbg_ptr, set_index, set);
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
     * Name a MIDI channel (1-16) on a port (A-F).
     * @param {number} port
     * @param {number} channel
     * @param {string} name
     * @returns {boolean}
     */
    setChannelName(port, channel, name) {
        const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_setChannelName(this.__wbg_ptr, port, channel, ptr0, len0);
        return ret !== 0;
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
     * Write up to 8 Hyper Edit Sets to Slot 7 (preserving untouched header pad bytes).
     * @param {any} sets
     * @returns {boolean}
     */
    setHyperSets(sets) {
        const ret = wasm.sondocument_setHyperSets(this.__wbg_ptr, sets);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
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
     * Write Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
     * @param {number} pattern
     * @param {number} track
     * @param {number} event_index
     * @param {any} attrs
     * @returns {boolean}
     */
    setNoteAttributes(pattern, track, event_index, attrs) {
        const ret = wasm.sondocument_setNoteAttributes(this.__wbg_ptr, pattern, track, event_index, attrs);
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
     * Write Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
     * @param {any} layout
     */
    setPrintPageLayout(layout) {
        const ret = wasm.sondocument_setPrintPageLayout(this.__wbg_ptr, layout);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Write full Slot 6 Printer Adaptation (`CR3 Tree 3`).
     * @param {any} adaptation
     */
    setPrinterAdaptation(adaptation) {
        const ret = wasm.sondocument_setPrinterAdaptation(this.__wbg_ptr, adaptation);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Write RMG configuration to Slot 7 (preserving untouched raw metadata bytes).
     * @param {any} cfg
     * @returns {boolean}
     */
    setRmgConfig(cfg) {
        const ret = wasm.sondocument_setRmgConfig(this.__wbg_ptr, cfg);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write Slot 7 Score Font Styles (`+0x27B0..+0x2825`).
     * @param {any} styles
     * @returns {boolean}
     */
    setScoreFontStyles(styles) {
        const ret = wasm.sondocument_setScoreFontStyles(this.__wbg_ptr, styles);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write Slot 7 Score Fonts (`+0x2650..+0x27AF`).
     * @param {any} fonts
     * @returns {boolean}
     */
    setScoreFonts(fonts) {
        const ret = wasm.sondocument_setScoreFonts(this.__wbg_ptr, fonts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @param {number} system_distance
     * @param {number} top_margin
     */
    setScoreVerticalSpacing(system_distance, top_margin) {
        wasm.sondocument_setScoreVerticalSpacing(this.__wbg_ptr, system_distance, top_margin);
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
     * Write Soft Link event filter & SysEx Thru (`hdr 0x05D bit 0`, `0x05E`).
     * @param {any} settings
     */
    setSoftLink(settings) {
        const ret = wasm.sondocument_setSoftLink(this.__wbg_ptr, settings);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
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
     * Set the Slot 7 style for Text or Lyrics (`0..=15`). Chords use global styles.
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} font_style
     * @returns {boolean}
     */
    setSymbolFontStyle(pattern, track, index, font_style) {
        const ret = wasm.sondocument_setSymbolFontStyle(this.__wbg_ptr, pattern, track, index, font_style);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Update a score symbol's graphic `(xOffset, yOffset)` (`-64..=+63`, centered on `0x40`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} index
     * @param {number} x_offset
     * @param {number} y_offset
     * @returns {boolean}
     */
    setSymbolOffset(pattern, track, index, x_offset, y_offset) {
        const ret = wasm.sondocument_setSymbolOffset(this.__wbg_ptr, pattern, track, index, x_offset, y_offset);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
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
     * @param {number} ticks
     */
    setSyncDelay(ticks) {
        wasm.sondocument_setSyncDelay(this.__wbg_ptr, ticks);
    }
    /**
     * Write Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
     * @param {number} subframes
     * @returns {boolean}
     */
    setSyncOffset(subframes) {
        const ret = wasm.sondocument_setSyncOffset(this.__wbg_ptr, subframes);
        return ret !== 0;
    }
    /**
     * Set the song tempo in BPM.
     * @param {number} bpm
     */
    setTempo(bpm) {
        wasm.sondocument_setTempo(this.__wbg_ptr, bpm);
    }
    /**
     * Write 32-byte Tempo Interpreter config to Slot 7 (`+0x1258`).
     * @param {any} cfg
     * @returns {boolean}
     */
    setTempoInterpreter(cfg) {
        const ret = wasm.sondocument_setTempoInterpreter(this.__wbg_ptr, cfg);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Set the time signature using the original beat table.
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
     * Toggle `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
     * @param {number} pattern
     * @param {number} track
     * @param {boolean} enabled
     * @returns {boolean}
     */
    setTrackDrumMapEnabled(pattern, track, enabled) {
        const ret = wasm.sondocument_setTrackDrumMapEnabled(this.__wbg_ptr, pattern, track, enabled);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Write per-track Hyper Edit view state (`trk_hdr +0x0C`, `enabled` + `setIndex`).
     * @param {number} pattern
     * @param {number} track
     * @param {any} state
     * @returns {boolean}
     */
    setTrackHyperState(pattern, track, state) {
        const ret = wasm.sondocument_setTrackHyperState(this.__wbg_ptr, pattern, track, state);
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
     * Write decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
     * @param {number} pattern
     * @param {number} track
     * @param {any} style
     * @returns {boolean}
     */
    setTrackStaffStyle(pattern, track, style) {
        const ret = wasm.sondocument_setTrackStaffStyle(this.__wbg_ptr, pattern, track, style);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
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
     * Write one User Groove (`index` in `0..16`).
     * @param {number} index
     * @param {any} entry
     * @returns {boolean}
     */
    setUserGroove(index, entry) {
        const ret = wasm.sondocument_setUserGroove(this.__wbg_ptr, index, entry);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * Shift Slot 5 SMPTE anchors in-place by signed `deltaSubframes` (`C:0x2c382`).
     * @param {number} delta_subframes
     * @returns {boolean}
     */
    shiftRefSmpte(delta_subframes) {
        const ret = wasm.sondocument_shiftRefSmpte(this.__wbg_ptr, delta_subframes);
        return ret !== 0;
    }
    /**
     * Shift Slot 5 event ticks in-place by signed `deltaViewTicks` (`N:0x1582c`).
     * @param {number} delta_view_ticks
     * @returns {boolean}
     */
    shiftRefTicks(delta_view_ticks) {
        const ret = wasm.sondocument_shiftRefTicks(this.__wbg_ptr, delta_view_ticks);
        return ret !== 0;
    }
    /**
     * Smooth, thin jitter, recalculate BPM100, and resample Slot 5 (`C:0x3d0a6`).
     * @returns {number}
     */
    smoothAndRebuildRef() {
        const ret = wasm.sondocument_smoothAndRebuildRef(this.__wbg_ptr);
        return ret;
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
     * Convert SMPTE subframes -> view tick via Slot 5, retaining half ticks.
     * @param {number} smpte_subframes
     * @param {boolean} snap_to_frame
     * @returns {number}
     */
    smpteToTick(smpte_subframes, snap_to_frame) {
        const ret = wasm.sondocument_smpteToTick(this.__wbg_ptr, smpte_subframes, snap_to_frame);
        return ret;
    }
    /**
     * Read Soft Link event filter & SysEx Thru (`hdr 0x05C..0x05F`, `C:0x3c8a2`).
     * @returns {any}
     */
    softLink() {
        const ret = wasm.sondocument_softLink(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Pin a step session to a reviewed source without changing the document.
     * @param {number} pattern
     * @param {number} track
     * @param {number} file_tick
     * @param {string} revision
     * @returns {any}
     */
    stepInputArm(pattern, track, file_tick, revision) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_stepInputArm(this.__wbg_ptr, pattern, track, file_tick, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Initialize / configure Step-Time Input (`C:0x1d256`).
     * @param {boolean} active
     * @param {number} nominal_view_ticks
     * @param {number} gate_percent
     * @param {number} cursor_view_tick
     * @returns {any}
     */
    stepInputConfigure(active, nominal_view_ticks, gate_percent, cursor_view_tick) {
        const ret = wasm.sondocument_stepInputConfigure(this.__wbg_ptr, active, nominal_view_ticks, gate_percent, cursor_view_tick);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Step-Time Input `TAB` rest (`C:0x207fe`): returns the cursor in view ticks.
     * @returns {number}
     */
    stepInputInsertRest() {
        const ret = wasm.sondocument_stepInputInsertRest(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Feed a MIDI NoteOn / NoteOff to Step-Time Input (`C:0x1d32c`, `C:0x1fc0e`).
     * Returns the cursor in view ticks, advancing on NoteOff.
     * @param {number} pattern
     * @param {number} track
     * @param {number} status
     * @param {number} data1
     * @param {number} data2
     * @returns {number}
     */
    stepInputMidi(pattern, track, status, data1, data2) {
        const ret = wasm.sondocument_stepInputMidi(this.__wbg_ptr, pattern, track, status, data1, data2);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Project into an unsaved editor draft. No document mutation.
     * @param {number} status
     * @param {number} velocity
     * @returns {any}
     */
    stepInputProject(status, velocity) {
        const ret = wasm.sondocument_stepInputProject(this.__wbg_ptr, status, velocity);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Current Step-Time Input state snapshot.
     * @returns {any}
     */
    stepInputState() {
        const ret = wasm.sondocument_stepInputState(this.__wbg_ptr);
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
     * Read/write `.SON` header `0x008` (`SyncDELAY` in ticks, `-999..=9999`).
     * @returns {number}
     */
    syncDelay() {
        const ret = wasm.sondocument_syncDelay(this.__wbg_ptr);
        return ret;
    }
    /**
     * Read Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
     * @returns {number | undefined}
     */
    syncOffset() {
        const ret = wasm.sondocument_syncOffset(this.__wbg_ptr);
        return ret === 0x100000001 ? undefined : ret;
    }
    /**
     * Local 3.21 transmission estimate. Does not open a port or change the song.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    sysexTiming(pattern, track) {
        const ret = wasm.sondocument_sysexTiming(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Compute the Atari dialog's three dependent parameters together.
     * The finest step is one file tick, even in 1536 mode.
     * @param {number} index
     * @returns {any}
     */
    tapStepConfig(index) {
        const ret = wasm.sondocument_tapStepConfig(this.__wbg_ptr, index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Process one live Tap Tempo tap (`N:0x10d4a..0x10fa4`). `timestampMs` is monotonic ms.
     * @param {number} timestamp_ms
     * @param {number} cur_view_tick
     * @param {boolean} playing
     * @returns {any}
     */
    tapTempo(timestamp_ms, cur_view_tick, playing) {
        const ret = wasm.sondocument_tapTempo(this.__wbg_ptr, timestamp_ms, cur_view_tick, playing);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Reset Tap Tempo runtime state.
     */
    tapTempoReset() {
        wasm.sondocument_tapTempoReset(this.__wbg_ptr);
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
     * Read 32-byte Tempo Interpreter config from Slot 7 (`+0x1258`).
     * @returns {any}
     */
    tempoInterpreter() {
        const ret = wasm.sondocument_tempoInterpreter(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Process live MIDI input through Notator's Input Filter & MIDI Thru (`N:0x149dc`)
     * for monitoring while stopped or playing.
     * @param {number} pattern
     * @param {number} track
     * @param {number} input_port
     * @param {Uint8Array} bytes
     * @param {number} arrange_transpose
     * @param {number | null} [buffer_tick]
     * @returns {any}
     */
    thruProcessMidi(pattern, track, input_port, bytes, arrange_transpose, buffer_tick) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_thruProcessMidi(this.__wbg_ptr, pattern, track, input_port, ptr0, len0, arrange_transpose, !isLikeNone(buffer_tick), isLikeNone(buffer_tick) ? 0 : buffer_tick);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Convert view tick -> SMPTE subframes via Slot 5 (`C:0x39b48`), or `-1` if unavailable.
     * @param {number} view_tick
     * @returns {number}
     */
    tickToSmpte(view_tick) {
        const ret = wasm.sondocument_tickToSmpte(this.__wbg_ptr, view_tick);
        return ret;
    }
    /**
     * Locate within Slot 5 Reference track at `(fpsCode, frame, direction)` (`timecode::Reference::locate`).
     * @param {number} fps_code
     * @param {number} frame
     * @param {number} direction
     * @returns {any}
     */
    timecodeLocate(fps_code, frame, direction) {
        const ret = wasm.sondocument_timecodeLocate(this.__wbg_ptr, fps_code, frame, direction);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Preview on a scratch image, or apply only the reviewed result.
     * @param {number} pattern
     * @param {number} track
     * @param {any} command
     * @param {string | null} [revision]
     * @returns {any}
     */
    timingEdit(pattern, track, command, revision) {
        var ptr0 = isLikeNone(revision) ? 0 : passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_timingEdit(this.__wbg_ptr, pattern, track, command, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Read `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
     * @param {number} pattern
     * @param {number} track
     * @returns {boolean}
     */
    trackDrumMapEnabled(pattern, track) {
        const ret = wasm.sondocument_trackDrumMapEnabled(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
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
     * Read per-track Hyper Edit view state (`trk_hdr +0x0C`).
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    trackHyperState(pattern, track) {
        const ret = wasm.sondocument_trackHyperState(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Batch read a track's Staff Style (`CR3.RSC` tree 9) + every NoteOn's channel and
     * `SingleNoteAttributes` (`SUP16.RSC` tree 30), automatically following Ghost Tracks.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    trackScoreMetadata(pattern, track) {
        const ret = wasm.sondocument_trackScoreMetadata(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    trackStaffStyle(pattern, track) {
        const ret = wasm.sondocument_trackStaffStyle(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Read the 11 sets without opening the original destructive mode selector.
     * @param {number} pattern
     * @param {number} track
     * @returns {any}
     */
    transformBank(pattern, track) {
        const ret = wasm.sondocument_transformBank(this.__wbg_ptr, pattern, track);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} pattern
     * @param {number} track
     * @param {any} change
     * @param {string | null} [revision]
     * @returns {any}
     */
    transformEdit(pattern, track, change, revision) {
        var ptr0 = isLikeNone(revision) ? 0 : passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_transformEdit(this.__wbg_ptr, pattern, track, change, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @returns {any}
     */
    transformHistory() {
        const ret = wasm.sondocument_transformHistory(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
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
     * Transform `P_USER 1` tempo events on a track (or `pattern == 0xFFFF` for Slot 5) (`C:0x33040`).
     * @param {number} pattern
     * @param {number} track
     * @param {number} start_view_tick
     * @param {number} end_view_tick
     * @param {any} op
     * @returns {number}
     */
    transformTempoEvents(pattern, track, start_view_tick, end_view_tick, op) {
        const ret = wasm.sondocument_transformTempoEvents(this.__wbg_ptr, pattern, track, start_view_tick, end_view_tick, op);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * @param {string} revision
     */
    undoArrangement(revision) {
        const ptr0 = passStringToWasm0(revision, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_undoArrangement(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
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
     * @returns {boolean}
     */
    undoTransform() {
        const ret = wasm.sondocument_undoTransform(this.__wbg_ptr);
        return ret !== 0;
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
     * Replace an existing `0xF0` SysEx event at `eventIndex` with new payload bytes.
     * @param {number} pattern
     * @param {number} track
     * @param {number} event_index
     * @param {Uint8Array} bytes
     * @returns {boolean}
     */
    updateSysexPacket(pattern, track, event_index, bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.sondocument_updateSysexPacket(this.__wbg_ptr, pattern, track, event_index, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @returns {boolean}
     */
    upgradeResetsChannelNames() {
        const ret = wasm.sondocument_upgradeResetsChannelNames(this.__wbg_ptr);
        return ret !== 0;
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
    /**
     * Read all 16 User Grooves (`0x330..0x36F`).
     * @returns {any}
     */
    userGrooves() {
        const ret = wasm.sondocument_userGrooves(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
}
if (Symbol.dispose) SonDocument.prototype[Symbol.dispose] = SonDocument.prototype.free;

/**
 * Lookup one value in a 128-byte Universal Map (`options::apply_universal_map`).
 * @param {Uint8Array} values
 * @param {number} val
 * @returns {number}
 */
export function applyUniversalMap(values, val) {
    const ptr0 = passArray8ToWasm0(values, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.applyUniversalMap(ptr0, len0, val);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ret[0];
}

/**
 * Return packed pixels after checking the header and each run in the page.
 * @param {Uint8Array} data
 * @returns {Uint8Array}
 */
export function decodeGemImg(data) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.decodeGemImg(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

/**
 * Transfer individual bitmaps without converting dots to JS numbers.
 * @param {Uint8Array} driver
 * @param {Uint8Array} data
 * @returns {Array<any>}
 */
export function decodePrinterJob(driver, data) {
    const ptr0 = passArray8ToWasm0(driver, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ptr1 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len1 = WASM_VECTOR_LEN;
    const ret = wasm.decodePrinterJob(ptr0, len0, ptr1, len1);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Compare a single captured Atari print job using its local .PRT file.
 * @param {Uint8Array} driver
 * @param {Uint8Array} data
 * @returns {Uint8Array}
 */
export function decodePrinterPage(driver, data) {
    const ptr0 = passArray8ToWasm0(driver, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ptr1 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len1 = WASM_VECTOR_LEN;
    const ret = wasm.decodePrinterPage(ptr0, len0, ptr1, len1);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v3;
}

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
 * Encode a monochrome page, packed MSB first with byte-aligned rows.
 * @param {Uint8Array} pixels
 * @param {number} width
 * @param {number} height
 * @param {number} pixel_word
 * @returns {Uint8Array}
 */
export function encodeGemImg(pixels, width, height, pixel_word) {
    const ptr0 = passArray8ToWasm0(pixels, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.encodeGemImg(ptr0, len0, width, height, pixel_word);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

/**
 * Export a .SON file to a DAW/Reason-ready Standard MIDI File.
 * @param {Uint8Array} data
 * @param {string} song_name
 * @returns {Uint8Array}
 */
export function export_daw_midi_wasm(data, song_name) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ptr1 = passStringToWasm0(song_name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len1 = WASM_VECTOR_LEN;
    const ret = wasm.export_daw_midi_wasm(ptr0, len0, ptr1, len1);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v3;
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
 * @param {number} code
 * @param {number} sf
 * @param {boolean} precise
 * @returns {string}
 */
export function formatTimecode(code, sf, precise) {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.formatTimecode(code, sf, precise);
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * Exact `NOTATOR.FTN` `F:0x2ab3b` / `F:0x00df84` Graphic Tempo (`P_USER 74`) BPM calculation.
 * @param {number} variant
 * @param {number} song_bpm_100
 * @returns {number}
 */
export function graphicTempoBpm(variant, song_bpm_100) {
    const ret = wasm.graphicTempoBpm(variant, song_bpm_100);
    return ret;
}

/**
 * @param {number} code
 * @param {number} first
 * @param {number} rate
 * @param {number} offset
 * @param {number} count
 * @returns {Int16Array}
 */
export function ltcPcm(code, first, rate, offset, count) {
    const ret = wasm.ltcPcm(code, first, rate, offset, count);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v1 = getArrayI16FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 2, 2);
    return v1;
}

/**
 * @param {number} code
 * @param {number} frames
 * @param {number} rate
 * @returns {number}
 */
export function ltcSamples(code, frames, rate) {
    const ret = wasm.ltcSamples(code, frames, rate);
    return ret;
}

/**
 * Convert a Notator `MidiMixerEvent` (`P_FLAG`/`P_LEVEL`) into exact 3-byte hardware Pitch Bend (`N:0x115f0`).
 * @param {any} event
 * @param {boolean} muted
 * @param {number | null} [restored_level]
 * @returns {any}
 */
export function midiMixerToPitchBend(event, muted, restored_level) {
    const ret = wasm.midiMixerToPitchBend(event, muted, isLikeNone(restored_level) ? 0xFFFFFF : restored_level);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * MTC Full Frame SysEx packet (`F0 7F <dev> 01 01 hh mm ss ff F7`, `timecode::full_frame`).
 * @param {number} fps_code
 * @param {number} frame
 * @param {number} device
 * @returns {Uint8Array}
 */
export function mtcFullFrame(fps_code, frame, device) {
    const ret = wasm.mtcFullFrame(fps_code, frame, device);
    var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v1;
}

/**
 * MTC 8-nibble Quarter Frame sequence (`[[0xF1, nn]; 8]`, `timecode::quarter_frames`).
 * @param {number} fps_code
 * @param {number} frame
 * @returns {any}
 */
export function mtcQuarterFrames(fps_code, frame) {
    const ret = wasm.mtcQuarterFrames(fps_code, frame);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Decode a browser-selected GDOS font. Font data is kept separate from the song.
 * @param {Uint8Array} data
 * @param {boolean | null} [notator_order]
 * @returns {any}
 */
export function parseGdosFont(data, notator_order) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parseGdosFont(ptr0, len0, isLikeNone(notator_order) ? 0xFFFFFF : notator_order ? 1 : 0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * @param {number} code
 * @param {string} label
 * @returns {number}
 */
export function parseTimecode(code, label) {
    const ptr0 = passStringToWasm0(label, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parseTimecode(code, ptr0, len0);
    return ret;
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

/**
 * Standard 7-bit 2's-complement Roland / Yamaha SysEx checksum.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function rolandChecksum(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.rolandChecksum(ptr0, len0);
    return ret;
}

/**
 * Exact 16-channel MIDI packet list for `MIDI -> SEND TO MIDI` (`N:0x18d64..0x18d82`).
 * @param {string} command
 * @returns {any}
 */
export function sendMidiCommandBytes(command) {
    const ptr0 = passStringToWasm0(command, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.sendMidiCommandBytes(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Exact Notator SL 3.21 MIDI Manufacturer ID lookup (`C:0x2a022`).
 * @param {number} id
 * @returns {string | undefined}
 */
export function sysexManufacturerName(id) {
    const ret = wasm.sysexManufacturerName(id);
    let v1;
    if (ret[0] !== 0) {
        v1 = getStringFromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    }
    return v1;
}

/**
 * Standard 7-bit XOR SysEx checksum.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function xorChecksum(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.xorChecksum(ptr0, len0);
    return ret;
}

/**
 * Yamaha 7-bit 2's-complement SysEx checksum.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function yamahaChecksum(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.yamahaChecksum(ptr0, len0);
    return ret;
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
        __wbg___wbindgen_bigint_get_as_i64_447a76b5c6ef7bda: function(arg0, arg1) {
            const v = arg1;
            const ret = typeof(v) === 'bigint' ? v : undefined;
            getDataViewMemory0().setBigInt64(arg0 + 8 * 1, isLikeNone(ret) ? BigInt(0) : ret, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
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
        __wbg___wbindgen_is_bigint_e2141d4f045b7eda: function(arg0) {
            const ret = typeof(arg0) === 'bigint';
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
        __wbg___wbindgen_jsval_eq_ee31bfad3e536463: function(arg0, arg1) {
            const ret = arg0 === arg1;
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
        __wbg_has_926ef2ff40b308cf: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.has(arg0, arg1);
            return ret;
        }, arguments); },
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
        __wbg_instanceof_Map_f194b366846aca0c: function(arg0) {
            let result;
            try {
                result = arg0 instanceof Map;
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
        __wbg_new_from_slice_22da9388ac046e50: function(arg0, arg1) {
            const ret = new Uint8Array(getArrayU8FromWasm0(arg0, arg1));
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
        __wbg_push_e87b0e732085a946: function(arg0, arg1) {
            const ret = arg0.push(arg1);
            return ret;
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
        __wbindgen_cast_0000000000000002: function(arg0) {
            // Cast intrinsic for `I64 -> Externref`.
            const ret = arg0;
            return ret;
        },
        __wbindgen_cast_0000000000000003: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_cast_0000000000000004: function(arg0) {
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

const AtariDiskFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_ataridisk_free(ptr >>> 0, 1));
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

function getArrayI16FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getInt16ArrayMemory0().subarray(ptr / 2, ptr / 2 + len);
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

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

let cachedInt16ArrayMemory0 = null;
function getInt16ArrayMemory0() {
    if (cachedInt16ArrayMemory0 === null || cachedInt16ArrayMemory0.byteLength === 0) {
        cachedInt16ArrayMemory0 = new Int16Array(wasm.memory.buffer);
    }
    return cachedInt16ArrayMemory0;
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

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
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
    cachedFloat64ArrayMemory0 = null;
    cachedInt16ArrayMemory0 = null;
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
