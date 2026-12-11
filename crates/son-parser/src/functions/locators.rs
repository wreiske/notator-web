//! The locator functions of the Functions menu: Cut Inside / Cut Outside /
//! Reverse Inside Locators (handler `C:0x2f476`, one track) and Cut & Move /
//! Insert & Move Pattern (handler `C:0x2f3ba`, every track of the pattern).
//! Both handlers call the worker `C:0x2f598` ([`edit_between`]).
//!
//! The range comes straight from the header locators, with fixed offsets
//! that do not depend on the song's resolution ([`locator_range`]).

use super::{commit_track, compact, mark_deleted, place_loop_marker, resort};
use crate::image::*;

/// The rename after the worker ran (`C:0x17bae`): as [`super::mark_name`],
/// but a track the function emptied is renamed too, since the program only
/// asks whether the block exists (`C:0x1a8ee`).
fn rename(img: &mut SonImage, slot: u16, mark: &[u8; 8]) {
    if let Some(t) = img.track_mut(slot) {
        if t.header[0x16] == b'*' {
            t.header[0x16..0x1E].copy_from_slice(mark);
        }
    }
}

/// What the worker `C:0x2f598` does between `left` and `right` (its mode
/// argument, in brackets).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocatorEdit {
    /// (0) Delete what starts in `left..right`; cut notes that sound into it.
    CutInside,
    /// (1) Delete what starts outside `left..right`; cut notes at `right`.
    CutOutside,
    /// (2) As `CutInside`, then move everything from `right` on back by
    /// `right - left`.
    CutAndMove,
    /// (3) Move everything from `left` on forward by `right - left`.
    InsertAndMove,
    /// (4) Mirror what starts in `left..=right`.
    Reverse,
}

/// The range the locator functions use (`C:0x2f4f4`, `C:0x2f3e8`): the
/// stored left locator (header long 0x388) + 0x10 and the stored right one
/// (0x3B0) + 0x11, i.e. the displayed locators with the right one exclusive.
/// The offsets are fixed: in 1/1536 songs, whose locators are stored 0x20
/// ticks early, the range starts 16 ticks before the displayed positions.
pub fn locator_range(img: &SonImage) -> (i64, i64) {
    (
        img.param_u32(0x388) as i64 + 0x10,
        img.param_u32(0x3B0) as i64 + 0x11,
    )
}

/// `C:0x2f72c`: a note-on whose note-off (engine rule, trap 0x1d) is at or
/// after `at` ends at `at - 1`. The note-off's `f` is kept.
fn cut_note_at(ev: &mut [Event], i: usize, at: i64) {
    if ev[i].is_note_on() {
        if let Some(j) = crate::quantize::note_off_of(ev, i) {
            if at <= ev[j].position() as i64 {
                ev[j].set_position((at - 1) as u32);
            }
        }
    }
}

/// `C:0x2f78c`: delete the event, and a note-on's note-off with it.
fn delete(ev: &mut [Event], i: usize) {
    if ev[i].is_note_on() {
        if let Some(j) = crate::quantize::note_off_of(ev, i) {
            mark_deleted(&mut ev[j]);
        }
    }
    mark_deleted(&mut ev[i]);
}

/// `C:0x3129a`: move an event to `to` and reset its quantize memory `f`
/// to 0x10. A note-on takes its note-off along (clamped to 0..=0xFFFF0, `f`
/// reset too); a note-off on its own is never moved.
fn move_to(ev: &mut [Event], i: usize, to: i64) {
    if ev[i].is_note_off() {
        return;
    }
    let d = to - ev[i].position() as i64;
    ev[i].set_position(to as u32);
    crate::quantize::set_quant(&mut ev[i], 0x10);
    if ev[i].is_note_on() {
        if let Some(j) = crate::quantize::note_off_of(ev, i) {
            let p = (ev[j].position() as i64 + d).clamp(0, 0xFFFF0);
            ev[j].set_position(p as u32);
            crate::quantize::set_quant(&mut ev[j], 0x10);
        }
    }
}

/// The worker `C:0x2f598(slot, left, right, mode)`. It edits the track in
/// place: no undo copy, no renaming (the handlers do that). Returns false,
/// changing nothing, when `right < left` or the track is missing or empty.
///
/// The events are walked in stored order, lead records only, each test
/// using the event's position as it is at that moment (`C:0x2f5ca`):
/// * Cut Inside, Cut & Move: the walk stops at the first event at or after
///   `right`. Before `left`, a note-on whose note-off is at or after `left`
///   is cut to end at `left - 1` ([`cut_note_at`]); events in `left..right`
///   are deleted, a note-on with its note-off wherever that is.
/// * Cut Outside: events before `left` or at/after `right` are deleted
///   (note-ons with their note-offs); notes inside that end at or after
///   `right` end at `right - 1`.
/// * Insert & Move: the walk stops at the first event at or after `left`.
/// * Reverse: every event in `left..=right` except note-offs moves to
///   `left + right - pos`, `f` := 0x10, a note-on taking its note-off along
///   ([`move_to`]); the walk stops at the first such event after `right`.
///
/// Where the walk stopped, Cut & Move adds `left - right` to that event and
/// every later one (engine trap 0x26, `N:0x1582c`, clamped to 0..=0xFFFFF),
/// including note-offs already cut back to `left - 1`, which therefore
/// end up before their note-on. Insert & Move moves that event and every
/// later one by `right - left` with [`move_to`] (`C:0x2f6e0`), so note-offs
/// move only with their note-ons. Deleted events are then squeezed out
/// (trap 0x22) and the track sorted (trap 0x1e, [`resort`]).
pub fn edit_between(
    img: &mut SonImage,
    slot: u16,
    left: i64,
    right: i64,
    edit: LocatorEdit,
) -> bool {
    use LocatorEdit::*;
    if right < left {
        return false;
    }
    let Some(t) = img.track_mut(slot) else {
        return false;
    };
    if t.events.is_empty() {
        return false;
    }
    let ev = &mut t.events;
    let mut stop = None;
    for i in 0..ev.len() {
        let pos = ev[i].position() as i64;
        match edit {
            InsertAndMove => {
                if left <= pos {
                    stop = Some(i);
                    break;
                }
            }
            CutOutside => {
                if left > pos || right <= pos {
                    delete(ev, i);
                } else {
                    cut_note_at(ev, i, right);
                }
            }
            Reverse => {
                if left > pos || ev[i].is_note_off() {
                    continue;
                }
                if right < pos {
                    stop = Some(i);
                    break;
                }
                move_to(ev, i, left + right - pos);
            }
            CutInside | CutAndMove => {
                if right <= pos {
                    stop = Some(i);
                    break;
                }
                if left > pos {
                    cut_note_at(ev, i, left);
                } else {
                    delete(ev, i);
                }
            }
        }
    }
    if let Some(i) = stop {
        match edit {
            CutAndMove => {
                for e in &mut ev[i..] {
                    let p = (e.position() as i64 + left - right).clamp(0, 0xFFFFF);
                    e.set_position(p as u32);
                }
            }
            InsertAndMove => {
                for j in i..ev.len() {
                    let p = ev[j].position() as i64;
                    move_to(ev, j, p + right - left);
                }
            }
            _ => {}
        }
    }
    compact(t);
    resort(t);
    true
}

/// The handler `C:0x2f476` for one track. Nothing happens for a missing
/// track (alert) or a range not after bar 0 (alert, `C:0x2f52c`). Otherwise
/// the track is first committed to undo (`C:0x1e4cc`, as [`commit_track`]),
/// even if the worker then changes nothing; it is renamed only if the worker
/// ran. Returns whether the worker ran.
///
/// In ARRANGE mode (header byte 0x324 set) the program first subtracts an
/// offset taken from the arrangement at the engine cursor from both locators
/// (`C:0x146d6`, `C:0x3143e`). The cursor is screen state that the file does
/// not record. Right after a song is loaded the offset is 0 (checked on
/// five ARRANGE-mode songs). The library always uses that value, so it
/// uses the locators as they are.
fn on_track(img: &mut SonImage, slot: u16, edit: LocatorEdit, mark: &[u8; 8]) -> bool {
    let Some(t) = img.track(slot) else {
        return false;
    };
    let (left, right) = locator_range(img);
    if left <= 0 || right <= 0 {
        return false;
    }
    let mut t = t.clone();
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track(img, slot, t);
    if !edit_between(img, slot, left, right, edit) {
        return false;
    }
    rename(img, slot, mark);
    if edit == LocatorEdit::Reverse {
        place_loop_marker(img, slot);
    }
    true
}

/// Cut Inside Locators (`C:0x2f476` mode 0): see [`edit_between`] and
/// [`on_track`]. Renames to `*CutInsd`.
pub fn cut_inside_locators(img: &mut SonImage, slot: u16) -> bool {
    on_track(img, slot, LocatorEdit::CutInside, b"*CutInsd")
}

/// Cut Outside Locators (`C:0x2f476` mode 1). Renames to `*CutOuts`.
pub fn cut_outside_locators(img: &mut SonImage, slot: u16) -> bool {
    on_track(img, slot, LocatorEdit::CutOutside, b"*CutOuts")
}

/// Reverse Inside Locators (`C:0x2f476` mode 4). Renames to `*revers `,
/// then puts a looped track's loop marker back ([`place_loop_marker`](super::place_loop_marker)).
pub fn reverse_inside_locators(img: &mut SonImage, slot: u16) -> bool {
    on_track(img, slot, LocatorEdit::Reverse, b"*revers ")
}

/// The handler `C:0x2f3ba`: the worker runs on every track of the pattern
/// (slots `16 * pattern + 16 ..`, tracks 0 to 15) with the locators as they
/// are, and each track it ran on is renamed. There is no undo copy, and the
/// tracks are edited in place. Returns whether any track was edited.
fn on_pattern(img: &mut SonImage, pattern: u16, edit: LocatorEdit, mark: &[u8; 8]) -> bool {
    let (left, right) = locator_range(img);
    let mut any = false;
    for track in 0..TRACKS_PER_PATTERN {
        let slot = track_slot(pattern, track);
        if edit_between(img, slot, left, right, edit) {
            rename(img, slot, mark);
            any = true;
        }
    }
    any
}

/// Cut & Move Pattern (`C:0x2f3ba` mode 2). Renames to `*Cut&Mov`.
pub fn cut_and_move_pattern(img: &mut SonImage, pattern: u16) -> bool {
    on_pattern(img, pattern, LocatorEdit::CutAndMove, b"*Cut&Mov")
}

/// Insert & Move Pattern (`C:0x2f3ba` mode 3). Renames to `*Ins&Mov`.
pub fn insert_and_move_pattern(img: &mut SonImage, pattern: u16) -> bool {
    on_pattern(img, pattern, LocatorEdit::InsertAndMove, b"*Ins&Mov")
}
