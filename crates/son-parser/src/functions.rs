//! Track functions from Notator SL 3.21's Functions menu.
//!
//! Each function follows the program's own code (addresses in `CREATOR.RSC`,
//! `C:`) and is checked against 3.21 running in an emulator: the function is
//! called on a song, the song saved, and the result compared with what the
//! library writes (`examples/fn_check.rs`).
//!
//! Like the program, every function leaves the previous version of the track
//! in the undo slot 2 ([`commit_track`]).

use crate::image::*;
pub mod channels;
pub mod copy;
pub mod events;
pub mod lines;
pub mod locators;
pub mod process;
mod resort;

/// The engine's sort after a function (trap 0x1e, `NOTATOR.PRG` 0x1551c).
/// Unlike the quantize path it always runs. Each event moves towards the
/// front while the one before it is later, or at the same position with a
/// higher byte 0 (ascending, `high_first == false`) or lower byte 0
/// (descending, `high_first == true`, matching `*(N:0x1a11e) != 0`) when the
/// moving event is a note or P_FLAG. When a step swaps two note-offs of the
/// same key and channel, neither with extension records, their quantize
/// memories `f` are exchanged so that each stays with its position
/// (`N:0x1569c`, `N:0x155bc`).
pub(crate) fn resort_with_pitch_order(t: &mut TrackBlock, high_first: bool) {
    resort_tracking(t, high_first, &mut []);
}

pub(crate) fn resort_tracking(t: &mut TrackBlock, high_first: bool, ids: &mut [usize]) {
    debug_assert!(ids.is_empty() || ids.len() == t.events.len());
    if t.events.len() >= 256 {
        resort::large(&mut t.events, high_first, ids);
    } else {
        insertion_sort(t, high_first, ids);
    }
}

fn insertion_sort(t: &mut TrackBlock, high_first: bool, ids: &mut [usize]) {
    let off = |e: &Event| e.status() == 8 || (e.status() == 9 && e.lead[4] & 0xFE == 0);
    let ev = &mut t.events;
    for i in 1..ev.len() {
        let mut j = i;
        while j > 0 {
            let (p, e) = (&ev[j - 1], &ev[j]);
            let later = p.position() > e.position();
            let pitch_out_of_order = if high_first {
                p.lead[0] < e.lead[0]
            } else {
                p.lead[0] > e.lead[0]
            };
            let tie = p.position() == e.position()
                && pitch_out_of_order
                && matches!(e.status(), 9 | 4);
            if !(later || tie) {
                break;
            }
            ev.swap(j - 1, j);
            if !ids.is_empty() {
                ids.swap(j - 1, j);
            }
            let (e, p) = (&ev[j - 1], &ev[j]);
            if e.ext.is_empty()
                && p.ext.is_empty()
                && e.lead[0] == p.lead[0]
                && e.channel() == p.channel()
                && off(e)
                && off(p)
            {
                let (fe, fp) = (e.quant(), p.quant());
                crate::quantize::set_quant(&mut ev[j - 1], fp);
                crate::quantize::set_quant(&mut ev[j], fe);
            }
            j -= 1;
        }
    }
}

pub(crate) fn resort(t: &mut TrackBlock) {
    resort_with_pitch_order(t, false);
}

/// Name the program gives the undo copy (`C:0x466f6`).
const UNDO_MARK: &[u8; 8] = b"*Undo*  ";

/// `C:0x17bae` on any occupied track block (even when it has 0 events, e.g.
/// after `SetMode::Delete` empties a track or when Multi-Track Transform
/// visits a 0-event occupied track): a track whose name starts with `*` gets
/// `mark`; otherwise, for the undo mark only, byte `0x1D` becomes `'U'`.
pub(crate) fn mark_name_occupied(img: &mut SonImage, slot: u16, mark: &[u8; 8]) {
    if slot == SLOT_EMPTY {
        return;
    }
    let Some(t) = img.track_mut(slot) else { return };
    if t.header[0x16] == b'*' {
        t.header[0x16..0x1E].copy_from_slice(mark);
    } else if mark[1] == b'U' {
        t.header[0x1D] = b'U';
    }
}

/// `C:0x17bae`: after a function, a track whose name starts with `*` (never
/// renamed) is renamed after the function; otherwise, for the undo mark only,
/// the last name character becomes `U`. Empty tracks are left alone.
pub fn mark_name(img: &mut SonImage, slot: u16, mark: &[u8; 8]) {
    let Some(t) = img.track_mut(slot) else { return };
    if t.events.is_empty() {
        return;
    }
    mark_name_occupied(img, slot, mark);
}

/// Replace a track as engine trap 0x0b (`NOTATOR.PRG` 0x150f8) does, without
/// marking the undo copy's name: if `slot` holds a block, the previous undo
/// block is deleted, `slot`'s old block becomes `SLOT_UNDO` in place, header
/// word 0x24 records `slot`, and `track` is appended before the sentinel.
pub(crate) fn commit_track_unmarked(img: &mut SonImage, slot: u16, track: TrackBlock) {
    if slot != SLOT_UNDO && img.block_index(slot).is_some() {
        img.delete_block(SLOT_UNDO);
        let i = img.block_index(slot).expect("checked above");
        img.blocks[i].slot = SLOT_UNDO;
        img.set_param_u16(0x24, slot);
    } else {
        img.delete_block(slot);
    }
    let si = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
    img.blocks.insert(
        si,
        Block {
            slot,
            data: BlockData::Track(track),
        },
    );
}

/// Replace a track the way the engine commits a rebuilt track (trap 0x0b,
/// `NOTATOR.PRG` 0x150f8): the old block stays where it is in the heap and
/// becomes the undo slot 2 (the previous undo block is deleted, header word
/// 0x24 records where it came from), and the new block is appended at the end
/// of the heap. The undo copy is then marked as the program does.
pub fn commit_track(img: &mut SonImage, slot: u16, track: TrackBlock) {
    commit_track_unmarked(img, slot, track);
    mark_name(img, SLOT_UNDO, UNDO_MARK);
}

/// Snapshot a track into undo slot 2 (`C:0x1e4cc` -> `C:0x2f30a` ->
/// `C:0x2e256(slot, slot)` + `C:0x17bae(2, "*Undo*  ")`): the existing block
/// becomes `SLOT_UNDO` in place, header word 0x24 records `slot`, a copy of
/// the track is appended before the sentinel, and slot 2 is marked `*Undo*  `
/// (or gets `'U'` at byte 0x1D). Returns false for a missing or 0-event track.
pub fn snapshot_undo(img: &mut SonImage, slot: u16) -> bool {
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    let mut copy = old.clone();
    copy.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track(img, slot, copy);
    true
}

/// Track UNDO / Redo (`C:0x110c0` -> `trap #8` service `0x0c(0x6100)`,
/// `N:0x17086`): swaps the slot-table ownership of undo slot 2 and the target
/// slot stored in song header word `0x24` without moving heap blocks, changing
/// track names, or modifying header word `0x24`.
///
/// Calling `undo_track` twice is an exact involution (Undo <-> Redo), including
/// when either slot 2 or the target slot is empty (e.g. undoing/redoing track
/// deletion). Returns `Some(target_slot)`, or `None` if header word `0x24` is
/// out of range.
pub fn undo_track(img: &mut SonImage) -> Option<u16> {
    let target = img.param_u16(0x24);
    if target == SLOT_SENTINEL || target as usize >= SLOT_COUNT {
        return None;
    }
    if target == SLOT_UNDO || target == SLOT_EMPTY {
        return Some(target);
    }
    let u = img.block_index(SLOT_UNDO);
    let t = img.block_index(target);
    match (u, t) {
        (Some(ui), Some(ti)) => {
            img.blocks[ui].slot = target;
            img.blocks[ti].slot = SLOT_UNDO;
        }
        (Some(ui), None) => {
            img.blocks[ui].slot = target;
        }
        (None, Some(ti)) => {
            img.blocks[ti].slot = SLOT_UNDO;
        }
        (None, None) => {}
    }
    Some(target)
}

/// Signed division truncating toward zero (`C:0x42828`).
fn div(a: i64, b: i64) -> i64 {
    a / b
}

/// Double Speed (`double`) or Half Speed (`C:0x2f856`): every event's
/// distance from bar 1 is halved (truncating toward zero) or doubled, and so
/// is the quantize memory `f - 16`. Note lengths follow from the note-offs,
/// which move like any other event; the end position kept in the extension of
/// a status-3 event moves too. Returns false for a missing or empty track.
pub fn change_speed(img: &mut SonImage, slot: u16, double: bool) -> bool {
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    let mut t = old.clone();
    let scale = |p: i64| if double { div(p, 2) } else { p * 2 };
    for ev in &mut t.events {
        let f = scale(ev.quant() as i64 - 16) + 16;
        let f = if (0..=0x1F).contains(&f) { f } else { 16 };
        let p = (scale(ev.position() as i64 - TICK_ORIGIN as i64) + TICK_ORIGIN as i64)
            .clamp(0, 0xFFFF0);
        ev.set_position(p as u32);
        crate::quantize::set_quant(ev, f as u8);
        if ev.status() == 3 {
            if let Some(r) = ev.ext.first_mut() {
                let long = u32::from_be_bytes([r[0], r[1], r[2], r[3]]);
                let p = (scale((long & 0xF_FFFF) as i64 - TICK_ORIGIN as i64) + TICK_ORIGIN as i64)
                    .min(0xFFFF0);
                let long = (long & 0xFFF0_0000) | (p as u32);
                r[..4].copy_from_slice(&long.to_be_bytes());
            }
        }
    }
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    if loop_length(&t) != 0 {
        // The program doubles its tick tables in 1/1536 songs.
        let scale = img.ticks_per_quarter() as i64 / 192;
        let beat = BEAT_LEN[(img.param_u16(0x1E) as usize).min(8)] * scale;
        let l = relooped(&t, beat);
        t.header[0x12..0x14].copy_from_slice(&l.to_be_bytes());
    }
    commit_track(img, slot, t);
    mark_name(img, slot, if double { b"*Double " } else { b"*Half   " });
    true
}

/// Beat length in ticks for the signature denominator codes (`C:0x436ba`).
pub(crate) const BEAT_LEN: [i64; 9] = [192, 128, 96, 64, 48, 32, 24, 16, 384];

/// LOOP (header +0x12), 0 = not looped.
pub(crate) fn loop_length(t: &TrackBlock) -> u16 {
    u16::from_be_bytes([t.header[0x12], t.header[0x13]])
}

/// LOOP recomputed from the loop marker (`C:0x2fa70`): the first P_FLAG 0
/// event (status 4, data 0, channel 0) among the first 0x7D01 records gives
/// the length in beats from bar 1, `0xFFFF` if that is not a whole number of
/// beats, 0 if there is no marker.
pub(crate) fn relooped(t: &TrackBlock, beat: i64) -> u16 {
    let mut n = 0;
    for ev in &t.events {
        if n > 0x7D00 {
            break;
        }
        if ev.lead[1] >> 4 == 4 && ev.channel() == 0 && ev.data1() == 0 {
            let d = ev.position() as i64 - TICK_ORIGIN as i64;
            let q = (d / beat) as i16;
            return if q as i64 * beat == d {
                q as u16
            } else {
                0xFFFF
            };
        }
        n += ev.record_count();
    }
    0
}

/// The fields the program unpacks from any record, lead or extension.
pub(crate) struct Unpacked {
    pub(crate) data1: u8,
    pub(crate) status: u8,
    pub(crate) velocity: u8,
    pub(crate) position: u32,
}

pub(crate) fn unpack(r: &Record) -> Unpacked {
    Unpacked {
        data1: r[0] & 0x7F,
        status: (r[1] & 0xF0) | (r[5] & 0x0F),
        velocity: r[4] >> 1,
        position: u32::from_be_bytes([r[0], r[1], r[2], r[3]]) & 0xF_FFFF,
    }
}

/// The worker behind Delete Short Notes and Check Duplicated (`C:0x2cd4e`).
///
/// The track is rebuilt: other events are copied with their extensions; each
/// note-on is written with a fresh note-off (a copy of the note-on with
/// velocity 0) at the end found by scanning forward, unless the note is
/// shorter than `min_len`, in which case both are dropped. Old note-offs are
/// not copied. The end is the next record with the same key that is a
/// note-on of the same status (one tick before it if it has a velocity, at it
/// if not) or a note-off (status 8) of the same channel; with
/// `any_channel`, channels are ignored. A note without an end lasts 0x18
/// ticks.
pub fn rebuild_notes(img: &mut SonImage, slot: u16, any_channel: bool, min_len: u32) -> bool {
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    // The record stream as the program walks it.
    let recs: Vec<(Record, usize)> = old
        .events
        .iter()
        .enumerate()
        .flat_map(|(i, e)| std::iter::once((e.lead, i)).chain(e.ext.iter().map(move |r| (*r, i))))
        .collect();
    let lead_at: Vec<bool> = {
        let mut v = Vec::with_capacity(recs.len());
        for e in &old.events {
            v.push(true);
            v.extend(std::iter::repeat_n(false, e.ext.len()));
        }
        v
    };
    let mut out: Vec<Event> = Vec::new();
    for (k, (rec, ei)) in recs.iter().enumerate() {
        if !lead_at[k] {
            continue;
        }
        let u = unpack(rec);
        let kind = u.status & 0xF0;
        if (kind == 0x90 && u.velocity == 0) || kind == 0x80 {
            continue;
        }
        if kind != 0x90 {
            out.push(old.events[*ei].clone());
            continue;
        }
        let own = if any_channel { kind } else { u.status };
        let mut end: Option<i64> = None;
        for (r, _) in &recs[k + 1..] {
            let v = unpack(r);
            if v.data1 != u.data1 {
                continue;
            }
            let st = if any_channel {
                v.status & 0xF0
            } else {
                v.status
            };
            if st == own {
                end = Some(if v.velocity != 0 {
                    v.position as i64 - 1
                } else {
                    v.position as i64
                });
                break;
            }
            if v.status & 0xF0 == 0x80 && (any_channel || v.status & 0x0F == u.status & 0x0F) {
                end = Some(v.position as i64);
                break;
            }
        }
        let end = end.unwrap_or_else(|| (u.position as i64 + 0x18).min(0xFFFFE));
        if end < u.position as i64 + min_len as i64 {
            continue;
        }
        let on = old.events[*ei].clone();
        let mut off = Event {
            lead: on.lead,
            ext: Vec::new(),
        };
        off.set_position(end as u32);
        off.set_data2(0);
        out.push(on);
        out.push(off);
    }
    let mut t = old.clone();
    t.events = out;
    resort(&mut t);
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track(img, slot, t);
    true
}

/// Delete Short Notes (`C:0x2cc50`): drop notes shorter than `min_len` ticks.
pub fn delete_short_notes(img: &mut SonImage, slot: u16, min_len: u32) -> bool {
    let ok = rebuild_notes(img, slot, false, min_len);
    if ok {
        mark_name(img, slot, b"*DelShor");
    }
    ok
}

/// Force Legato (`C:0x3c924` mode 2) and Overlap Correction (mode 3).
///
/// For each note-on, in stored order, the next later note-on of any key
/// (`C:0x3c8dc`) is found; Force Legato moves the note's note-off (engine
/// rule, [`crate::quantize`]) to one tick before it when the note ends
/// earlier, Overlap Correction when the note ends at or after it. The track
/// is then put back in order.
///
/// Overlap Correction asks once, at the first note-on that starts where the
/// previous one did, whether to delete such notes; `delete_chord_notes` is
/// the answer. Only the note-ons are deleted, as in the program, so their
/// note-offs remain. Force Legato never asks.
fn legato(img: &mut SonImage, slot: u16, overlap: bool, delete_chord_notes: bool) -> bool {
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    let mut t = old.clone();
    let mut prev_on: Option<u32> = None;
    let mut i = 0;
    while i < t.events.len() {
        if !t.events[i].is_note_on() {
            i += 1;
            continue;
        }
        let pos = t.events[i].position();
        if overlap && prev_on == Some(pos) && delete_chord_notes {
            // Engine trap 0x23 deletes the current event only: the note-off
            // stays behind.
            t.events.remove(i);
            continue;
        }
        prev_on = Some(pos);
        if let Some(off) = crate::quantize::note_off_of(&t.events, i) {
            let next = t.events[i + 1..]
                .iter()
                .find(|e| e.is_note_on() && e.position() > pos)
                .map(|e| e.position());
            if let Some(next) = next {
                let end = t.events[off].position();
                if (!overlap && next > end) || (overlap && next <= end) {
                    t.events[off].set_position(next - 1);
                }
            }
        }
        i += 1;
    }
    resort(&mut t);
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track(img, slot, t);
    true
}

/// Force Legato: every note lasts until one tick before the next note starts.
pub fn force_legato(img: &mut SonImage, slot: u16) -> bool {
    legato(img, slot, false, false)
}

/// Overlap Correction: notes that last into the next note are cut one tick
/// before it. See [`legato`] for `delete_chord_notes`.
pub fn overlap_correction(img: &mut SonImage, slot: u16, delete_chord_notes: bool) -> bool {
    legato(img, slot, true, delete_chord_notes)
}

/// Trap 0x23 (`N:0x15700`): the current lead record is marked deleted
/// (data1 0x7F, status nibble 0, byte 4 cleared). Its extension records stay
/// until [`compact`].
pub(crate) fn mark_deleted(e: &mut Event) {
    e.lead[1] &= 0x0F;
    e.lead[0] = 0x7F;
    e.lead[4] = 0;
}

fn is_deleted(e: &Event) -> bool {
    e.lead[0] == 0x7F && e.lead[1] & 0xF0 == 0
}

/// Trap 0x22 (`N:0x1571c`): drop every lead record whose byte 0 is 0x7F and
/// whose status nibble is 0 (the mark of [`mark_deleted`]), together with the
/// extension records after it. Extension records before the first lead go
/// too.
pub(crate) fn compact(t: &mut TrackBlock) {
    t.leading_ext.clear();
    t.events.retain(|e| !is_deleted(e));
}

/// Beat length in ticks for the song's signature denominator (`C:0x436ba`,
/// doubled in 1/1536 songs).
fn beat_len(img: &SonImage) -> i64 {
    let scale = img.ticks_per_quarter() as i64 / 192;
    BEAT_LEN[(img.param_u16(0x1E) as usize).min(8)] * scale
}

/// `C:0x2fb70`: for a looped track (LOOP, header word 0x12, ≠ 0) with
/// events, `C:0x2fbd8` → `C:0x2fc80` puts the loop marker where LOOP says.
/// The first P_FLAG 0 (status byte 0x40, data 0) becomes
/// `status 0x40, data 0, velocity 0, f 0` at `LOOP * beat + 0x1E00` (LOOP read
/// as a signed word); without one, such an event is inserted in front. The
/// track is then sorted (trap 0x1e). If the position falls outside
/// 0..=0xFFFF0 nothing is written and the track is compacted (trap 0x22)
/// instead.
pub(crate) fn place_loop_marker(img: &mut SonImage, slot: u16) {
    let beat = beat_len(img);
    let Some(t) = img.track_mut(slot) else {
        return;
    };
    let l = loop_length(t) as i16;
    if l == 0 || t.events.is_empty() {
        return;
    }
    let pos = l as i64 * beat + TICK_ORIGIN as i64;
    if !(0..=0xFFFF0).contains(&pos) {
        compact(t);
        return;
    }
    let marker = Event::new(4, 0, pos as u32, 0, 0, 0);
    match t
        .events
        .iter()
        .position(|e| e.lead[1] >> 4 == 4 && e.channel() == 0 && e.data1() == 0)
    {
        Some(i) => t.events[i].lead = marker.lead,
        None => {
            // A 6-byte gap opened at the first record.
            let ext = std::mem::take(&mut t.leading_ext);
            t.events.insert(
                0,
                Event {
                    lead: marker.lead,
                    ext,
                },
            );
        }
    }
    resort(t);
}
