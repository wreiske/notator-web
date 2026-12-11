//! Copy menu (`0xB1`–`0xB6`) and Arr-to-Patt (`C:0x324d0`) from Notator SL 3.21.
//!
//! Covers every item in the Copy menu (`CREATOR.RSC` `C:0x1533c`):
//! * `0xB1` Track Copy / Exchange (Swap) / Merge (`C:0x2de98(0)` -> `C:0x2e256`, `C:0x1a99e`, `C:0x2ea8a`)
//! * `0xB2` Segment Copy (`C:0x2de98(1)` -> `C:0x2e4ca`)
//! * `0xB3` Multi-Track Segment Copy (`C:0x2de98(2)` -> loop `C:0x2e4ca`)
//! * `0xB4` Pattern Copy (`C:0x2dcd6`)
//! * `0xB5` Arrange Copy (`C:0x2de98(3)` -> `C:0x2e4ca(3, 3, ...)`)
//! * `0xB6` Arr-to-Patt (`C:0x324d0` -> `C:0x325a8`)
//!
//! Also provides Track Delete with Undo (`trap #8` `0x19` + `*Undo*  `) and
//! permanent Track Delete (`trap #8` `0x28`).

use super::channels::{merge_tracks_with_flags, occupied, sort_merged};
use super::{
    commit_track_unmarked, compact, mark_deleted, mark_name_occupied, place_loop_marker, resort,
};
use crate::image::*;

/// Offset of the 8-byte pattern names inside slot 7's body (`C:0x13176`:
/// `slot7_body + 0x100 + pat * 8`).
const PAT_NAMES_OFFSET: usize = 0x100;

/// Copy header bytes `0x00..0x16` and `0x1F..0x2C`, skipping the 9-byte
/// NUL-terminated track name (`C:0x313d6`).
pub(crate) fn copy_header_no_name(dst: &mut [u8; TRACK_HEADER_LEN], src: &[u8; TRACK_HEADER_LEN]) {
    dst[..0x16].copy_from_slice(&src[..0x16]);
    dst[0x1F..].copy_from_slice(&src[0x1F..]);
}

/// `C:0x4239e` `strcpy` of the track name at header offset `0x16`: copies
/// bytes up to and including the first NUL (or the end of the header).
pub(crate) fn strcpy_name(dst: &mut [u8; TRACK_HEADER_LEN], src: &[u8; TRACK_HEADER_LEN]) {
    let end = src[0x16..]
        .iter()
        .position(|&b| b == 0)
        .map_or(TRACK_HEADER_LEN, |i| 0x16 + i + 1);
    dst[0x16..end].copy_from_slice(&src[0x16..end]);
}

/// Slot 0 (empty template) header bytes.
pub(crate) fn slot0_header(img: &SonImage) -> [u8; TRACK_HEADER_LEN] {
    let mut hdr = [0u8; TRACK_HEADER_LEN];
    if let Some(i) = img.block_index(SLOT_EMPTY) {
        match &img.blocks[i].data {
            BlockData::Track(t) => hdr = t.header,
            BlockData::Raw(r) if r.len() >= TRACK_HEADER_LEN => {
                hdr.copy_from_slice(&r[..TRACK_HEADER_LEN]);
            }
            _ => {}
        }
    }
    hdr
}

/// Overwrite slot 0's header bytes `0x00..0x16` and `0x1F..0x2C` (`C:0x313d6(1, 0)`).
fn set_slot0_header_no_name(img: &mut SonImage, src: &[u8; TRACK_HEADER_LEN]) {
    if let Some(i) = img.block_index(SLOT_EMPTY) {
        match &mut img.blocks[i].data {
            BlockData::Track(t) => copy_header_no_name(&mut t.header, src),
            BlockData::Raw(r) if r.len() >= TRACK_HEADER_LEN => {
                r[..0x16].copy_from_slice(&src[..0x16]);
                r[0x1F..TRACK_HEADER_LEN].copy_from_slice(&src[0x1F..]);
            }
            _ => {}
        }
    }
}

/// Allocate an empty track block at `slot` at the end of the heap, matching
/// `trap #8` service `0x17` (`N:0x1659c`): inherits slot 0's header with
/// `header[2] = 0x2C` and `end_mark = 7F FF FF FF 00 00`.
pub(crate) fn alloc_empty_track(img: &mut SonImage, slot: u16) {
    let mut hdr = slot0_header(img);
    hdr[2] = TRACK_HEADER_LEN as u8;
    let mut t = TrackBlock::empty(hdr);
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    let si = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
    img.blocks.insert(
        si,
        Block {
            slot,
            data: BlockData::Track(t),
        },
    );
}

// ── Track Copy / Swap / Merge / Delete ──────────────────────────────────

/// Action to take in [`copy_track`] (`C:0x2e256`) when the destination track
/// already holds a block (alert `gh`, `C:0x46791`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum OccupiedAction {
    /// Button 1: abort without modifying the song.
    Cancel,
    /// Button 2: exchange `src` and `dst` in place ([`swap_tracks`]).
    Exchange,
    /// Button 3: merge `src` into `dst` ([`merge_tracks`]).
    Merge,
}

/// Track Copy (`C:0x2de98(0)` -> `C:0x2e256(src, dst)`).
///
/// Copies `src` to `dst` when `dst` is empty: the new block is appended at
/// the end of the heap with `src`'s exact header and name (no rename), and
/// undo slot 2 / header word `0x24` are untouched. When `dst` is occupied:
/// refuses ghost destinations (`dst.header[0x14..0x16] != [0, 0]`), and
/// otherwise dispatches `on_occupied` (`Cancel`, `Exchange`, or `Merge`).
/// Returns false if nothing was changed.
pub fn copy_track(img: &mut SonImage, src: u16, dst: u16, on_occupied: OccupiedAction) -> bool {
    if src == dst
        || img.track(src).is_none()
        || dst == SLOT_EMPTY
        || dst == SLOT_SENTINEL
        || dst as usize >= SLOT_COUNT
    {
        return false;
    }
    if occupied(img, dst) {
        let Some(d) = img.track(dst) else {
            return false;
        };
        if d.header[0x14] != 0 || d.header[0x15] != 0 {
            return false;
        }
        return match on_occupied {
            OccupiedAction::Cancel => false,
            OccupiedAction::Exchange => swap_tracks(img, src, dst),
            OccupiedAction::Merge => merge_tracks(img, src, dst),
        };
    }
    let Some(s) = img.track(src).cloned() else {
        return false;
    };
    if s.events.is_empty() && s.leading_ext.is_empty() {
        // 0-event occupied track: trap 0x0b returns 1, fallback to trap 0x17.
        alloc_empty_track(img, dst);
        if let Some(d) = img.track_mut(dst) {
            copy_header_no_name(&mut d.header, &s.header);
            strcpy_name(&mut d.header, &s.header);
        }
    } else {
        // Non-empty track: trap 0x24 + trap 0x0b into empty dst -> appended at
        // end of heap, undo slot 2 & header[0x24] untouched.
        let mut hdr = slot0_header(img);
        copy_header_no_name(&mut hdr, &s.header);
        strcpy_name(&mut hdr, &s.header);
        let mut t = TrackBlock::empty(hdr);
        t.leading_ext = s.leading_ext;
        t.events = s.events;
        t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
        let si = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
        img.blocks.insert(
            si,
            Block {
                slot: dst,
                data: BlockData::Track(t),
            },
        );
    }
    true
}

/// Exchange two tracks in place (`C:0x2e2d6..0x2e332`: `FUN_0001a99e(src, dst)`
/// plus `header[0x24]` undo-target remapping).
///
/// Zero heap movement: only slot-table ownership is swapped. If song header
/// word `0x24` points to `src` it is updated to `dst`, and vice versa.
pub fn swap_tracks(img: &mut SonImage, src: u16, dst: u16) -> bool {
    if src == dst
        || matches!(src, SLOT_EMPTY | SLOT_SENTINEL)
        || matches!(dst, SLOT_EMPTY | SLOT_SENTINEL)
        || src as usize >= SLOT_COUNT
        || dst as usize >= SLOT_COUNT
    {
        return false;
    }
    let a = img.block_index(src);
    let b = img.block_index(dst);
    match (a, b) {
        (Some(ai), Some(bi)) => {
            img.blocks[ai].slot = dst;
            img.blocks[bi].slot = src;
        }
        (Some(ai), None) => img.blocks[ai].slot = dst,
        (None, Some(bi)) => img.blocks[bi].slot = src,
        (None, None) => {}
    }
    let u = img.param_u16(0x24);
    if u == src {
        img.set_param_u16(0x24, dst);
    } else if u == dst {
        img.set_param_u16(0x24, src);
    }
    true
}

/// Merge track `src` into track `dst` as the Copy menu does
/// (`C:0x2ea8a(src, dst, 0x0081)`).
///
/// Both tracks must be occupied. Normalizes `src` against `dst` and `dst`
/// against `src`, strips `src`'s loop marker, concatenates `src` then `dst`,
/// commits into `dst` (moving old `dst` into undo slot 2 and setting
/// `header[0x24] = dst`, without `*Undo*  ` marking), sorts with `sort_merged`,
/// restores `dst`'s header/name, marks `*`-named tracks `*MERGED*`, and
/// permanently deletes `src` via `trap 0x28` (keeping old `dst` in undo slot 2).
pub fn merge_tracks(img: &mut SonImage, src: u16, dst: u16) -> bool {
    if src == dst
        || matches!(src, SLOT_EMPTY | SLOT_SENTINEL)
        || matches!(dst, SLOT_EMPTY | SLOT_SENTINEL | SLOT_UNDO)
        || img.track(src).is_none()
        || img.track(dst).is_none()
    {
        return false;
    }
    let mut stale = 0;
    merge_tracks_with_flags(img, src, dst, true, &mut stale);
    true
}

/// Delete a track with Undo (`C:0x1475e(slot)` -> `trap #8` `0x19(slot)`,
/// `N:0x1505c`, also called by `New Pattern` `C:0x15416`): moves `slot`'s
/// block into undo slot 2 in place, deletes the previous undo block, and
/// records `header[0x24] = slot` (without renaming slot 2). Returns false if
/// `slot` is empty or reserved.
pub fn delete_track(img: &mut SonImage, slot: u16) -> bool {
    if matches!(slot, SLOT_EMPTY | SLOT_SENTINEL | SLOT_UNDO) || !occupied(img, slot) {
        return false;
    }
    img.delete_block(SLOT_UNDO);
    let i = img.block_index(slot).expect("checked occupied");
    img.blocks[i].slot = SLOT_UNDO;
    img.set_param_u16(0x24, slot);
    true
}

/// Delete a track permanently without touching undo slot 2 or `header[0x24]`
/// (`trap #8` `0x28`, `N:0x150d2`).
pub fn delete_track_permanent(img: &mut SonImage, slot: u16) -> bool {
    if matches!(slot, SLOT_EMPTY | SLOT_SENTINEL) || !occupied(img, slot) {
        return false;
    }
    img.delete_block(slot)
}

// ── Segment Copy / Multi-Track Segment Copy / Arrange Copy ──────────────

/// Parameters for [`segment_copy`], [`multi_segment_copy`], and
/// [`arrange_copy`] (`C:0x4610c`).
///
/// Tick positions (`src_start`, `src_end`, `dst_start`) are relative to bar 1
/// (`pos - 0x1E00`), matching `TransformSet::position` and the 3.21 Copy
/// dialog (`C:0x46118..0x46120`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SegmentCopyOptions {
    /// Start of the source range (relative to bar 1, inclusive).
    pub src_start: i32,
    /// End of the source range (relative to bar 1, exclusive).
    pub src_end: i32,
    /// Destination start position (relative to bar 1).
    pub dst_start: i32,
    /// Number of consecutive copies (`1..=9999`).
    pub repeats: u16,
    /// `false` = Merge into destination; `true` = Replace (delete existing
    /// events in `[dst_start, dst_start + repeats * (src_end - src_start))`).
    pub replace: bool,
}

/// Re-pack an extension record as `FUN_0002e912` (`N:0x18eec` -> `trap 0x2b`
/// `N:0x18e4a` -> `N:0x18bfa`) does: `N:0x18f86` forces a 0 continuation count
/// (all 3 count bits in `r[1]`, `r[4]`, `r[5]` clear) to `1`, which `N:0x18bfa`
/// packs into `r[5] |= 0x80`.
pub(crate) fn repack_ext_record(mut r: Record) -> Record {
    if ((r[1] | r[4] | r[5]) & 0x80) == 0 {
        r[5] |= 0x80;
    }
    r
}

/// Emit one lead event from `src_events[idx]` at `new_tick` into `out`,
/// following `FUN_0002e818` (`C:0x2e818..0x2e910`) + `FUN_0002e912`
/// (`C:0x2e912..0x2e968`) byte-for-byte.
fn emit_segment_event(
    src_events: &[Event],
    idx: usize,
    new_tick: i64,
    shift: i64,
    max_dur: i64,
    out: &mut Vec<Event>,
) {
    let ev = &src_events[idx];
    let st = ev.status() << 4;
    let d1 = ev.data1();
    let d2 = ev.data2();
    // Skip Note-Offs (0x80, or 0x90 vel=0).
    if st == 0x80 || (st == 0x90 && d2 == 0) {
        return;
    }
    // Skip Loop Markers (status 0x40, data1 == 0, data2 == 0).
    if st == 0x40 && d1 == 0 && d2 == 0 {
        return;
    }
    if st == 0x90 {
        // Note-On (with any attached continuations via C:0x2e912).
        let mut on = Event {
            lead: ev.lead,
            ext: ev.ext.iter().copied().map(repack_ext_record).collect(),
        };
        on.set_position((new_tick & 0xF_FFFF) as u32);
        out.push(on);

        // Paired Note-Off via trap 0x1d (C:0x2e876); 6-byte lead ONLY.
        let (mut off, mut off_tick) = match crate::quantize::note_off_of(src_events, idx) {
            Some(j) => (
                Event {
                    lead: src_events[j].lead,
                    ext: Vec::new(),
                },
                src_events[j].position() as i64 + shift,
            ),
            None => {
                let mut synth = Event {
                    lead: ev.lead,
                    ext: Vec::new(),
                };
                synth.set_data2(0);
                (synth, new_tick + 0x60)
            }
        };
        if off_tick - new_tick > max_dur {
            off_tick = new_tick + max_dur;
        }
        if off_tick >= 0xF_FFFF {
            off_tick = 0xF_FFF0;
        } else if off_tick < 0 {
            off_tick = 0;
        }
        off.set_position((off_tick & 0xF_FFFF) as u32);
        out.push(off);
    } else {
        // All other events (CC, PC, PB, SysEx, Arrange rows, etc.) with continuations.
        let mut copy = Event {
            lead: ev.lead,
            ext: ev.ext.iter().copied().map(repack_ext_record).collect(),
        };
        copy.set_position((new_tick & 0xF_FFFF) as u32);
        out.push(copy);
    }
}

/// Segment Copy (`C:0x2de98(1)` -> `C:0x2e4ca`).
///
/// Copies `[src_start, src_end)` from `src` into `dst` starting at `dst_start`,
/// repeated `repeats` times, merging or replacing existing events in `dst`.
/// Works for `src == dst` (including Arrange Copy `src = dst = 3`).
///
/// Matches 3.21 byte-for-byte:
/// * creates an empty `dst` inheriting `src`'s header/name if `dst` is unoccupied;
/// * in Replace mode (`C:0x2e96a` -> `C:0x2f7e6`), deletes non-note-off events
///   in `[dst_start, del_end)` (and paired note-offs of deleted note-ons even
///   past `del_end`), leaving note-offs of earlier notes intact;
/// * clamps each copied note's duration to `src_end - src_start` and synthesizes
///   a `+0x60`-tick note-off for unpaired note-ons;
/// * commits via `trap 0x0b` (skipping commit if buffer is empty), copies
///   header/name from undo slot 2, marks `dst` `*SEGCOPY` and slot 2 `*Undo*  `,
///   sorts with `sort_merged` (`trap 0x2c`), and rebuilds `dst`'s loop marker
///   (`C:0x2fb70`).
pub fn segment_copy(img: &mut SonImage, src: u16, dst: u16, opts: SegmentCopyOptions) -> bool {
    if !occupied(img, src)
        || matches!(dst, SLOT_EMPTY | SLOT_SENTINEL)
        || dst as usize >= SLOT_COUNT
    {
        return false;
    }
    let src_start = opts.src_start as i64 + TICK_ORIGIN as i64;
    let src_end = opts.src_end as i64 + TICK_ORIGIN as i64;
    let dst_start = opts.dst_start as i64 + TICK_ORIGIN as i64;
    let span = src_end - src_start;

    let Some(src_track) = img.track(src).cloned() else {
        return false;
    };
    if !occupied(img, dst) {
        alloc_empty_track(img, dst);
        if let Some(d) = img.track_mut(dst) {
            copy_header_no_name(&mut d.header, &src_track.header);
            strcpy_name(&mut d.header, &src_track.header);
        }
    }
    // C:0x2e580 -> C:0x31608(1, 0, src): exits immediately if `src` has no
    // records (after allocating empty `dst` above, before modifying `dst` or undo).
    if src_track.events.is_empty() && src_track.leading_ext.is_empty() {
        return true;
    }
    let Some(dst_track) = img.track(dst).cloned() else {
        return false;
    };

    // Seed scratch slot 1 with existing dst (trap 0x24(dst)).
    let mut buf = TrackBlock::empty(slot0_header(img));
    buf.leading_ext = dst_track.leading_ext;
    buf.events = dst_track.events;

    // Replace deletion (`C:0x2e5c6..0x2e634` -> `C:0x2e96a` -> `C:0x2f7e6`).
    if opts.replace {
        let mut del_end = dst_start + (opts.repeats as i64) * span;
        if del_end > 0xF_FFFF {
            del_end = 0xF_FFFE;
        }
        if dst_start >= 0 && del_end >= 0 && del_end >= dst_start {
            for i in 0..buf.events.len() {
                let pos = buf.events[i].position() as i64;
                if pos < dst_start {
                    continue;
                }
                if pos >= del_end {
                    break;
                }
                let st = buf.events[i].status() << 4;
                let d2 = buf.events[i].data2();
                // FUN_0002f7e6 skips standalone Note-Offs (0x80, or 0x90 vel=0).
                if st == 0x80 || (st == 0x90 && d2 == 0) {
                    continue;
                }
                if st == 0x90 {
                    if let Some(j) = crate::quantize::note_off_of(&buf.events, i) {
                        mark_deleted(&mut buf.events[j]);
                    }
                }
                mark_deleted(&mut buf.events[i]);
            }
        }
        // C:0x2e61e: trap 0x22(1) compacts unconditionally in Replace mode.
        compact(&mut buf);
    }

    // Repeat copy loop (`C:0x2e636..0x2e6d4`).
    'repeats: for rep in 0..opts.repeats {
        let shift = (dst_start - src_start) + (rep as i64) * span;
        for i in 0..src_track.events.len() {
            let pos = src_track.events[i].position() as i64;
            if pos >= src_end {
                break;
            }
            if pos < src_start {
                continue;
            }
            let new_tick = pos + shift;
            if !(0..0xF_FFFF).contains(&new_tick) {
                break 'repeats;
            }
            emit_segment_event(&src_track.events, i, new_tick, shift, span, &mut buf.events);
        }
    }

    // Commit (`C:0x2e714..0x2e7be`): trap 0x0b refuses an empty buffer.
    if !buf.events.is_empty() || !buf.leading_ext.is_empty() {
        commit_track_unmarked(img, dst, buf);
        let undo_hdr = img
            .track(SLOT_UNDO)
            .map(|t| t.header)
            .unwrap_or_else(|| slot0_header(img));
        if let Some(d) = img.track_mut(dst) {
            strcpy_name(&mut d.header, &undo_hdr);
            copy_header_no_name(&mut d.header, &undo_hdr);
        }
        mark_name_occupied(img, dst, b"*SEGCOPY");
        mark_name_occupied(img, SLOT_UNDO, b"*Undo*  ");
        if let Some(d) = img.track_mut(dst) {
            sort_merged(d);
        }
    }

    // Rebuild loop marker (`C:0x2fb70(dst)`).
    place_loop_marker(img, dst);
    true
}

/// Multi-Track Segment Copy (`C:0x2de98(2)`): runs [`segment_copy`] across
/// tracks `0..16` of `src_pat` into `dst_pat`, skipping track `i` when bit `i`
/// of `exclude_mask` (`1 << i`, `C:0x447d8`) is set or when the source track
/// is unoccupied. Returns the number of tracks copied.
pub fn multi_segment_copy(
    img: &mut SonImage,
    src_pat: u8,
    dst_pat: u8,
    exclude_mask: u16,
    opts: SegmentCopyOptions,
) -> usize {
    if src_pat == 0 || dst_pat == 0 || src_pat > 99 || dst_pat > 99 {
        return 0;
    }
    let mut count = 0usize;
    for trk in 0..TRACKS_PER_PATTERN {
        if (exclude_mask & (1u16 << trk)) != 0 {
            continue;
        }
        let src = track_slot(src_pat as u16, trk);
        let dst = track_slot(dst_pat as u16, trk);
        if !occupied(img, src) {
            continue;
        }
        if segment_copy(img, src, dst, opts) {
            count += 1;
        }
    }
    count
}

/// Arrange Copy (`C:0x2de98(3)`): Segment Copy with `src = dst = SLOT_ARRANGE` (3).
pub fn arrange_copy(img: &mut SonImage, opts: SegmentCopyOptions) -> bool {
    segment_copy(img, SLOT_ARRANGE, SLOT_ARRANGE, opts)
}

// ── Pattern Copy (`C:0x2dcd6`) ──────────────────────────────────────────

/// Action to take in [`copy_pattern`] (`C:0x2dcd6`) when both source and
/// destination track slots are occupied (alert `gd`, `C:0x4675e`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum PatternConflict {
    /// Button 1 (CONTINUE): skip the occupied destination track and keep going.
    Skip,
    /// Button 2 (ABORT): stop copying immediately (pattern name and earlier
    /// tracks already copied remain).
    Abort,
}

/// Pattern Copy (`C:0x2dcd6`): copies the 8-byte pattern name (slot 7 body
/// `+0x100 + pat * 8`) unconditionally before the track loop, then copies each
/// occupied track (`0..16`, or `0..32` when `tracks_32` is true, stopping at
/// slot `0x650`) from `src_pat` to `dst_pat`.
///
/// Matches 3.21 including ghost remapping (`C:0x2ddfe..0x2de26`: remaps
/// `header[0x14..0x16]` when in `src_base..src_base + 16`, hardcoded `+16`
/// even in 32-track mode). Undo slot 2 and `header[0x24]` are untouched.
pub fn copy_pattern(
    img: &mut SonImage,
    src_pat: u8,
    dst_pat: u8,
    tracks_32: bool,
    on_conflict: PatternConflict,
) -> bool {
    if src_pat == dst_pat || src_pat == 0 || dst_pat == 0 || src_pat > 99 || dst_pat > 99 {
        return false;
    }
    // Copy 8-byte pattern name in slot 7 unconditionally before the track loop.
    if let Some(i) = img.block_index(SLOT_SETUP) {
        if let BlockData::Raw(r) = &mut img.blocks[i].data {
            let src_off = TRACK_HEADER_LEN + PAT_NAMES_OFFSET + (src_pat as usize) * 8;
            let dst_off = TRACK_HEADER_LEN + PAT_NAMES_OFFSET + (dst_pat as usize) * 8;
            if src_off + 8 <= r.len() && dst_off + 8 <= r.len() {
                let mut name = [0u8; 8];
                name.copy_from_slice(&r[src_off..src_off + 8]);
                r[dst_off..dst_off + 8].copy_from_slice(&name);
            }
        }
    }

    let src_base = track_slot(src_pat as u16, 0);
    let dst_base = track_slot(dst_pat as u16, 0);
    let max_trk = if tracks_32 { 32u16 } else { TRACKS_PER_PATTERN };
    for trk in 0..max_trk {
        let src = src_base + trk;
        let dst = dst_base + trk;
        if src as usize >= SLOT_COUNT || dst as usize >= SLOT_COUNT {
            break;
        }
        if !occupied(img, src) {
            continue;
        }
        if occupied(img, dst) {
            match on_conflict {
                PatternConflict::Skip => continue,
                PatternConflict::Abort => return true,
            }
        }
        copy_track(img, src, dst, OccupiedAction::Cancel);
        // Ghost track remapping (`C:0x2ddfe..0x2de26`, hardcoded +16 window).
        if let Some(d) = img.track_mut(dst) {
            let ghost = u16::from_be_bytes([d.header[0x14], d.header[0x15]]);
            if ghost != 0 && ghost >= src_base && ghost < src_base + TRACKS_PER_PATTERN {
                let mapped = ghost - src_base + dst_base;
                d.header[0x14..0x16].copy_from_slice(&mapped.to_be_bytes());
            }
        }
    }
    true
}

// ── Arr-to-Patt (`C:0x324d0` + `C:0x325a8`) ─────────────────────────────

/// How [`arr_to_patt_track`] / [`arr_to_patt`] handles Arrange rows whose
/// source track has a different MIDI port/channel byte (`header[3]`) than the
/// first included row or existing destination track (alert `G1`, `C:0x46884`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum ChannelMismatch {
    /// Button 1 (IGNORED): skip rows with mismatched `header[3]`.
    Ignore,
    /// Button 2 (ACCEPTED): include their events without changing destination `header[3]`.
    Accept,
}

/// Parameters of the Arr-to-Patt dialog (`C:0x324d0`, block `C:0x4bd74`).
///
/// `start_tick` and `end_tick` are relative to bar 1 (`pos - 0x1E00`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ArrToPattOptions {
    pub start_tick: i32,
    pub end_tick: i32,
    /// Arrange chain `0..=3` (A..D).
    pub chain: u8,
    /// Destination pattern `1..=99`.
    pub dst_pat: u8,
    /// First 0-based track index (`0..=15`).
    pub start_trk: u8,
    /// Last 0-based track index (`0..=15`, inclusive).
    pub end_trk: u8,
    /// Answer to alert `gz` (`C:0x46881`) when a destination track already has
    /// events: `true` = Replace, `false` = Cancel that track.
    pub replace_existing: bool,
    /// Answer to alert `G1` (`C:0x46884`) on MIDI port/channel mismatch.
    pub on_channel_mismatch: ChannelMismatch,
}

/// Flatten one track across an Arrange chain into `dst_pat` (`C:0x325a8`).
///
/// Follows `C:0x325a8..0x32848` byte-for-byte:
/// * walks slot 3 (`SLOT_ARRANGE`) for events with `status == 3`, `channel == chain`,
///   and `data1 <= 99`;
/// * computes `pat_offset` from Rec 1 (`FUN_000215f0`), `shift = arr_tick - pat_offset - 0x1E00`,
///   and `row_len` from the next row in the same chain (`0xFFFFF` if last);
/// * clips `[pat_offset + 0x1E00, pat_offset + 0x1E00 + row_len)` to
///   `[start_tick + 0x1E00, end_tick + 0x1E00)` while preserving absolute Arrange ticks;
/// * does NOT apply Arrange mutes, Arrange transpose, track normalization, or
///   track loop unrolling (loop markers are dropped and `dst.header[0x12..0x14]`
///   is cleared to `0`);
/// * on the first non-empty source row, initializes slot 1's header from `dst`
///   (if occupied) or `src` (if empty) and replicates the `C:0x32704` side
///   effect `FUN_000313d6(1, 0)` onto slot 0;
/// * commits via `trap 0x0b` (if >= 1 event emitted), sets `name_src[0x1E] = 0`,
///   copies the name, marks `*ArrCopy`, sorts with `resort` (`trap 0x1e`), and
///   clears `dst.header[0x12..0x14] = 0`.
#[allow(clippy::too_many_arguments)]
pub fn arr_to_patt_track(
    img: &mut SonImage,
    chain: u8,
    trk0: u8,
    dst_pat: u8,
    start_tick: i32,
    end_tick: i32,
    replace_existing: bool,
    on_channel_mismatch: ChannelMismatch,
) -> bool {
    if chain > 3 || dst_pat == 0 || dst_pat > 99 {
        return false;
    }
    let dst_slot = (dst_pat as u16) * TRACKS_PER_PATTERN + (trk0 as u16) + SLOT_FIRST_TRACK;
    if dst_slot as usize >= SLOT_COUNT {
        return false;
    }
    // C:0x325be: FUN_000307e8(dst_slot) checks if dst has >= 1 event before 0xFFFFF.
    let dst_has_events = img.track(dst_slot).is_some_and(|t| !t.events.is_empty());
    if dst_has_events && !replace_existing {
        return false;
    }
    let Some(arr_events) = img.track(SLOT_ARRANGE).map(|t| t.events.clone()) else {
        return false;
    };
    if arr_events.is_empty() {
        return false;
    }

    let req_start = start_tick as i64 + TICK_ORIGIN as i64;
    let req_end = end_tick as i64 + TICK_ORIGIN as i64;

    let mut first_flag = true;
    let mut slot1_hdr = slot0_header(img);
    let mut name_src_slot: u16 = 0;
    let mut out_events: Vec<Event> = Vec::new();

    for (idx, ev) in arr_events.iter().enumerate() {
        if ev.status() != 3 || ev.channel() != chain {
            continue;
        }
        let pat = ev.data1() as u16;
        if pat > 99 {
            continue;
        }
        let arr_tick = ev.position() as i64;
        // FUN_000215f0 (`C:0x21630`): low 20 bits of Rec 1 minus 0x1E00.
        let pat_offset = ev.ext.first().map_or(0, |r| {
            (u32::from_be_bytes([r[0], r[1], r[2], r[3]]) & 0xF_FFFF) as i64 - TICK_ORIGIN as i64
        });
        let shift = arr_tick - pat_offset - TICK_ORIGIN as i64;
        // FUN_00022026 -> FUN_000307b6: tick delta to next lead event with same chain nibble.
        let row_len = arr_events[idx + 1..]
            .iter()
            .find(|next| next.channel() == chain)
            .map_or(0xF_FFFFi64, |next| next.position() as i64 - arr_tick);

        let mut local_start = pat_offset + TICK_ORIGIN as i64;
        let mut local_end = local_start + row_len;
        if local_start + shift < req_start {
            local_start = req_start - shift;
        }
        if local_end + shift > req_end {
            local_end = req_end - shift;
        }

        let src_slot = pat * TRACKS_PER_PATTERN + (trk0 as u16) + SLOT_FIRST_TRACK;
        if src_slot as usize >= SLOT_COUNT || !occupied(img, src_slot) {
            continue;
        }
        let Some(src_track) = img.track(src_slot) else {
            continue;
        };
        if src_track.events.is_empty() && src_track.leading_ext.is_empty() {
            continue;
        }

        if first_flag {
            first_flag = false;
            if let Some(d) = img.track(dst_slot) {
                name_src_slot = SLOT_UNDO;
                copy_header_no_name(&mut slot1_hdr, &d.header);
            } else {
                name_src_slot = src_slot;
                copy_header_no_name(&mut slot1_hdr, &src_track.header);
            }
            // C:0x32704: FUN_000313d6(1, 0) overwrites slot 0's 35 non-name bytes.
            set_slot0_header_no_name(img, &slot1_hdr);
        }

        // Re-borrow src_track after potential slot 0 write.
        let Some(src_track) = img.track(src_slot) else {
            continue;
        };
        if src_track.header[3] != slot1_hdr[3] && on_channel_mismatch == ChannelMismatch::Ignore {
            continue;
        }

        for i in 0..src_track.events.len() {
            let pos = src_track.events[i].position() as i64;
            if pos >= local_end {
                break;
            }
            if pos < local_start {
                continue;
            }
            let new_tick = pos + shift;
            if !(0..0xF_FFFF).contains(&new_tick) {
                break;
            }
            emit_segment_event(
                &src_track.events,
                i,
                new_tick,
                shift,
                0xF_FFF0,
                &mut out_events,
            );
        }
    }

    // Commit (`C:0x327a8..0x32820`): trap 0x0b(dst_slot) refuses empty buffer.
    if !out_events.is_empty() {
        let mut t = TrackBlock::empty(slot1_hdr);
        t.events = out_events;
        commit_track_unmarked(img, dst_slot, t);

        // C:0x327d0: clr.b (8, A4) writes NUL at byte 0x1E of name_src_slot in place!
        if let Some(ns) = img.track_mut(name_src_slot) {
            ns.header[0x1E] = 0;
        }
        let name_src_hdr = img
            .track(name_src_slot)
            .map(|t| t.header)
            .unwrap_or_else(|| slot0_header(img));
        if let Some(d) = img.track_mut(dst_slot) {
            strcpy_name(&mut d.header, &name_src_hdr);
        }
        mark_name_occupied(img, dst_slot, b"*ArrCopy");
        if let Some(d) = img.track_mut(dst_slot) {
            resort(d);
        }
    }

    // C:0x32822: unconditionally clear LOOP (header[0x12..0x14] = 0) on dst_slot
    // (or on slot 0 when dst_slot is empty, matching FUN_0001ab52).
    if let Some(d) = img.track_mut(dst_slot) {
        d.header[0x12] = 0;
        d.header[0x13] = 0;
    } else if let Some(i) = img.block_index(SLOT_EMPTY) {
        match &mut img.blocks[i].data {
            BlockData::Track(t) => {
                t.header[0x12] = 0;
                t.header[0x13] = 0;
            }
            BlockData::Raw(r) if r.len() >= TRACK_HEADER_LEN => {
                r[0x12] = 0;
                r[0x13] = 0;
            }
            _ => {}
        }
    }
    true
}

/// Arr-to-Patt (`C:0x324d0`): flattens Arrange chain `opts.chain` over
/// `[opts.start_tick, opts.end_tick)` into tracks `opts.start_trk..=opts.end_trk`
/// (capped at track 15, matching the 3.21 dialog) of pattern `opts.dst_pat`.
/// Returns the number of tracks processed.
pub fn arr_to_patt(img: &mut SonImage, opts: ArrToPattOptions) -> usize {
    if opts.chain > 3 || opts.dst_pat == 0 || opts.dst_pat > 99 || opts.start_trk > opts.end_trk {
        return 0;
    }
    let end = opts.end_trk.min(15);
    let mut count = 0usize;
    for trk0 in opts.start_trk..=end {
        if arr_to_patt_track(
            img,
            opts.chain,
            trk0,
            opts.dst_pat,
            opts.start_tick,
            opts.end_tick,
            opts.replace_existing,
            opts.on_channel_mismatch,
        ) {
            count += 1;
        }
    }
    count
}
