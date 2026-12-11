//! Polyphonic `Lines` functions matching Notator SL 3.21:
//! - Menu `0x43` — [`extract_one_line`] (`C:0x3cab0` -> `C:0x3cae4`)
//! - Menu `0x44` — [`extract_all_lines`] (`C:0x14d08`)
//! - Menu `0x45` — [`lines_to_channels`] (`C:0x14d5a`)

use crate::functions::copy::{
    alloc_empty_track, copy_header_no_name, delete_track_permanent, repack_ext_record,
    slot0_header, strcpy_name,
};
use crate::functions::{
    commit_track_unmarked, compact, mark_deleted, mark_name_occupied, place_loop_marker, resort,
    resort_with_pitch_order, snapshot_undo,
};
use crate::image::*;
use crate::quantize::note_off_of;

/// Note priority selected in the `Lines` alert (`2 = LOW`, `3 = HIGH`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum LinePriority {
    /// Lowest note at the same tick is extracted first (`*(N:0x1a11e) = 0`).
    Low = 2,
    /// Highest note at the same tick is extracted first (`*(N:0x1a11e) = 1`).
    High = 3,
}

/// Find the next free slot starting at `start` (`C:0x3ca44`); wraps back to
/// `start` if every slot up to `0x64F` is occupied.
fn next_free_slot(img: &SonImage, start: u16) -> u16 {
    let mut s = start;
    while (s as usize) < SLOT_COUNT && img.block_index(s).is_some() {
        s += 1;
    }
    if (s as usize) >= SLOT_COUNT {
        start
    } else {
        s
    }
}

/// Copy `src` verbatim to `dst` via `C:0x2e256` (`trap #8 0x24` raw 6-byte copy
/// without repacking 0-count extensions, falling back to `trap #8 0x17` for
/// 0-event tracks, and copying header + `strcpy` name from `src` onto `slot0`).
fn raw_copy_track_2e256(img: &mut SonImage, src: u16, dst: u16) -> bool {
    let Some(old) = img.track(src).cloned() else {
        return false;
    };
    if old.events.is_empty() && old.leading_ext.is_empty() {
        if dst != src && img.block_index(dst).is_none() {
            alloc_empty_track(img, dst);
            if let Some(d) = img.track_mut(dst) {
                copy_header_no_name(&mut d.header, &old.header);
                strcpy_name(&mut d.header, &old.header);
            }
        }
        return true;
    }
    let mut hdr = slot0_header(img);
    copy_header_no_name(&mut hdr, &old.header);
    strcpy_name(&mut hdr, &old.header);
    let mut copy = TrackBlock::empty(hdr);
    copy.leading_ext = old.leading_ext;
    copy.events = old.events;
    copy.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track_unmarked(img, dst, copy);
    true
}

/// Single pass of the core `Lines` worker `C:0x3cae4(slot, priority, chan_mode)`:
/// - `chan_mode == 0`: extracts one non-overlapping overlapping-note line to
///   `next_free_slot(slot)`, copies header/name, renames `*`-prefixed track to
///   `"*Ex Line"`, compacts source, rebuilds loop marker (`C:0x2fb70`). Returns
///   `Some(dest_slot)` when at least one note was extracted, else `None`.
/// - `chan_mode in 1..=16`: rewrites overlapping MIDI Ch 1 (`0x90`) notes to
///   0-based channel `chan_mode - 1`. Returns `Some(slot)` if at least one note
///   matched, else `None`.
pub(crate) fn lines_pass(
    img: &mut SonImage,
    slot: u16,
    priority: LinePriority,
    chan_mode: u8,
) -> Option<u16> {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return None;
    }
    let dest = next_free_slot(img, slot);
    let slot0_hdr = slot0_header(img);

    let t = img.track_mut(slot)?;
    resort_with_pitch_order(t, priority == LinePriority::High);

    let mut extracted: Vec<Event> = Vec::new();
    let mut moved_any = false;
    let mut guard_tick: i64 = -1;

    for i in 0..t.events.len() {
        if t.events[i].lead[0] == 0x7F && t.events[i].lead[1] & 0xF0 == 0 {
            continue;
        }
        if !t.events[i].is_note_on() {
            continue;
        }
        let note_tick = t.events[i].position() as i64;
        if guard_tick > note_tick {
            continue;
        }
        guard_tick = note_tick;

        // Channel mode processes ONLY MIDI Ch 1 (status byte == 0x90).
        if chan_mode != 0 && t.events[i].channel() != 0 {
            continue;
        }

        let Some(off_idx) = note_off_of(&t.events, i) else {
            continue;
        };
        let off_tick = t.events[off_idx].position() as i64;

        // C:0x3c8dc strict overlap check: find a later main note-on with
        // `note_tick <= next_tick < off_tick` (in channel mode, also ch == 0).
        let has_overlap = t.events[i + 1..].iter().any(|cand| {
            if !cand.is_note_on() {
                return false;
            }
            let next_tick = cand.position() as i64;
            if next_tick < note_tick || next_tick >= off_tick {
                return false;
            }
            chan_mode == 0 || cand.channel() == 0
        });

        if !has_overlap {
            continue;
        }

        if chan_mode != 0 {
            let new_ch = (chan_mode - 1) & 0x0F;
            t.events[i].set_channel(new_ch);
            t.events[off_idx].set_channel(new_ch);
            guard_tick = off_tick;
            moved_any = true;
        } else {
            let mut on_ev = t.events[i].clone();
            for r in &mut on_ev.ext {
                *r = repack_ext_record(*r);
            }
            // C:0x2e818 emits only the 6-byte note-off lead via trap 0x2b
            // (never calls C:0x2e912 for extensions attached to note-offs).
            let off_ev = Event {
                lead: t.events[off_idx].lead,
                ext: Vec::new(),
            };
            extracted.push(on_ev);
            extracted.push(off_ev);
            // C:0x3cc38 calls C:0x2e818, which calls trap 0x1d (unpacking the
            // note-off into 0x4b10e/0x4b116) and then restores *(0x4b2c0) to
            // the note-on WITHOUT re-unpacking it. When C:0x3cc42 next calls
            // C:0x2f78c (delete), C:0x2f78c sees the unpacked note-off instead
            // of a note-on, skips its nested trap 0x1d + trap 0x23 deletion of
            // the note-off, and marks ONLY the note-on (and its extensions)
            // deleted — leaving the matching note-off behind in the source!
            mark_deleted(&mut t.events[i]);
            guard_tick = off_tick;
            moved_any = true;
        }
    }

    // Restore default ascending pitch sort (C:0x3cc5a..0x3cc72).
    resort(t);

    if chan_mode != 0 {
        return moved_any.then_some(slot);
    }

    // Extract mode: commit extracted line (if non-empty) and compact source.
    let mut created = None;
    if !extracted.is_empty() {
        // C:0x3cc88..0x3ccd6: trap 0x0b(dest) creates dest with slot0_header,
        // then C:0x313d6 + C:0x4239e copy header/name from `slot` to `dest`.
        // On wrap-around (`dest == slot`), `slot` is already the new slot0_header
        // block before the copy, so it retains slot0_header verbatim.
        let mut dst_blk = TrackBlock::empty(slot0_hdr);
        dst_blk.events = extracted;
        commit_track_unmarked(img, dest, dst_blk);
        if dest != slot {
            if let Some(src_hdr) = img.track(slot).map(|s| s.header) {
                if let Some(d) = img.track_mut(dest) {
                    copy_header_no_name(&mut d.header, &src_hdr);
                    strcpy_name(&mut d.header, &src_hdr);
                }
            }
        }
        mark_name_occupied(img, dest, b"*Ex Line");
        created = Some(dest);
    }
    if let Some(src_t) = img.track_mut(slot) {
        compact(src_t);
    }
    if let Some(d) = created {
        place_loop_marker(img, d);
    }
    created
}

/// `Functions -> Extract One Line` (Menu `0x43`, `C:0x3cab0`):
/// snapshots `slot` to Undo and extracts one monophonic line of overlapping
/// notes into the next free slot. Returns `Some(dest_slot)` if a line was
/// extracted.
pub fn extract_one_line(img: &mut SonImage, slot: u16, priority: LinePriority) -> Option<u16> {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return None;
    }
    snapshot_undo(img, slot);
    lines_pass(img, slot, priority, 0)
}

/// `Functions -> Extract All Lines` (Menu `0x44`, `C:0x14d08`):
/// snapshots `slot` to Undo, extracts up to 16 overlapping lines to consecutive
/// free slots, copies the final remaining monophonic line + non-note events to
/// the next free slot (without `"*Ex Line"` rename), and hard-deletes `slot`
/// (`trap #8 0x28`, keeping the original track in `SLOT_UNDO`).
///
/// Returns the destination slots created in extraction order.
pub fn extract_all_lines(img: &mut SonImage, slot: u16, priority: LinePriority) -> Vec<u16> {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return Vec::new();
    }
    snapshot_undo(img, slot);
    let mut created = Vec::new();
    for _ in 0..16 {
        match lines_pass(img, slot, priority, 0) {
            Some(dest) => created.push(dest),
            None => break,
        }
    }
    let final_dest = next_free_slot(img, slot);
    if raw_copy_track_2e256(img, slot, final_dest) && final_dest != slot {
        created.push(final_dest);
    }
    let _ = delete_track_permanent(img, slot);
    created
}

/// `Functions -> Lines to Channels` (Menu `0x45`, `C:0x14d5a`):
/// snapshots `slot` to Undo and splits overlapping MIDI Channel 1 (`0x90`)
/// notes across channels `2..=16` (preserving Notator SL 3.21's exact pass-1
/// Ch 1 -> Ch 1 no-op quirk so lines 1..15 land on Ch 2..16 and the final
/// remaining monophonic line stays on Ch 1; notes already on Ch 2..16 are
/// untouched).
pub fn lines_to_channels(img: &mut SonImage, slot: u16, priority: LinePriority) -> bool {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return false;
    }
    snapshot_undo(img, slot);
    let mut any = false;
    for ch in 1..=16u8 {
        if lines_pass(img, slot, priority, ch).is_some() {
            any = true;
        } else {
            break;
        }
    }
    any
}
