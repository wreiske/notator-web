//! Delete/Keep Events, Transform and Check: Duplicated (Notator SL 3.21's
//! Functions menu).
//!
//! Delete/Keep Events and Transform are one routine (`C:0x32bdc`, called with
//! `D1 = 1` from Delete/Keep, `C:0x2d0c8`, and `D1 = 0` from Transform). Its
//! window edits a *transform set* in place: 11 sets of 0x50 bytes kept in the
//! song, in the slot-7 parameter block at body offset 0x5E8 ([`TransformSet`]).
//! The set's mode byte says what happens to the events that meet its
//! conditions: transform them, delete them, or copy them. The program
//! remembers which set is current (`C:0x46488`, not saved).
//!
//! Each function is checked against 3.21 running in an emulator, as in
//! [`crate::functions`].

use super::{commit_track, compact as purge, mark_deleted, mark_name, resort, BEAT_LEN};
use crate::image::*;

/// Offset of the transform sets in the slot-7 body (`C:0x32c0a`).
const SETS_OFFSET: usize = 0x5E8;
/// Size of one transform set.
pub const SET_LEN: usize = 0x50;
/// Number of transform sets (0x370 bytes).
pub const SET_COUNT: usize = 11;
/// Offset of the universal maps in the slot-7 body (`C:0x33180`), 128
/// signed bytes per map.
const MAPS_OFFSET: usize = 0x958;

/// How one condition of a transform set compares a value with its two
/// bounds `lo` and `hi`. The 2-bit codes are the program's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cond {
    /// 0: every value ("*").
    All,
    /// 1: `value == lo`.
    Equal,
    /// 2: inside the bounds. See each field for the exact comparison.
    Inside,
    /// 3: outside the bounds.
    Outside,
}

impl Cond {
    fn from_bits(b: u8) -> Self {
        match b & 3 {
            0 => Cond::All,
            1 => Cond::Equal,
            2 => Cond::Inside,
            _ => Cond::Outside,
        }
    }
    fn bits(self) -> u8 {
        self as u8
    }
}

/// What a transform set does with the events that meet its conditions
/// (set byte 0x3A; the program's names are from `CREATOR.RSC`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetMode {
    /// 0, "Transform": change the events in place.
    Transform,
    /// 1, "DELETE": delete them (a note with its note-off).
    Delete,
    /// 2, "TransCOPY": copy them, then change the copies. Not supported here.
    Copy,
    /// Any other value; treated as Transform by the worker.
    Other(u8),
}

impl SetMode {
    fn from_byte(b: u8) -> Self {
        match b {
            0 => SetMode::Transform,
            1 => SetMode::Delete,
            2 => SetMode::Copy,
            v => SetMode::Other(v),
        }
    }
    fn byte(self) -> u8 {
        match self {
            SetMode::Transform => 0,
            SetMode::Delete => 1,
            SetMode::Copy => 2,
            SetMode::Other(v) => v,
        }
    }
}

/// A result field of a transform set (signed words 0x22..0x28): what the
/// field of a matching event becomes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Result16 {
    /// `-1`: unchanged ("*").
    Keep,
    /// `>= 0`: this value.
    Value(i16),
    /// `-2 ..= -6`: the (processed) value of another field: -2 channel,
    /// -3 data 1, -4 data 2, -5 note length, -6 position. The factory sets
    /// use -2, -3, -4 for channel, data 1 and data 2, i.e. "the field itself,
    /// after processing".
    Field(i16),
}

impl Result16 {
    fn from_word(w: i16) -> Self {
        match w {
            -1 => Result16::Keep,
            w if w >= 0 => Result16::Value(w),
            w => Result16::Field(w),
        }
    }
    fn word(self) -> i16 {
        match self {
            Result16::Keep => -1,
            Result16::Value(v) | Result16::Field(v) => v,
        }
    }
}

/// One transform set: the conditions, the processing and the results of the
/// Transform window (`SUP16.RSC`: "FOUR CONDITIONS", "TRANSFORM MODEL INTO
/// THIS RESULT", "Event Value may be processed"). Layout as stored, offsets in
/// the 0x50-byte set; positions are relative to bar 1 (`pos - 0x1E00`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransformSet {
    /// Byte 0 bit 0: the event's status must be [`status`](Self::status)
    /// (`N:0x112ae`; a status-8 note-off also passes when it is 0x90). It
    /// also selects [`result_status`](Self::result_status), and note-offs
    /// are only looked at with it set.
    pub status_cond: bool,
    /// Byte 0 bits 2-3: channel nibble against bytes 0x19/0x1A.
    /// Inside = `ch == lo || lo < ch < hi`, Outside = `ch < lo || ch >= hi`.
    pub channel_cond: Cond,
    /// Byte 0 bits 4-5: data 1 against bytes 0x1B/0x1C, compared like the
    /// channel. With All, notes with key 0 or 127 are never processed.
    pub data1_cond: Cond,
    /// Byte 0 bits 6-7: data 2 against bytes 0x1D/0x1E, compared like the
    /// channel.
    pub data2_cond: Cond,
    /// Byte 1 bits 0-1: position against longs 0x04/0x08. Inside =
    /// `lo <= p < hi`, Outside = `p < lo || p >= hi`. The track is sorted,
    /// so the scan stops at the first event at or after `hi` (Inside) or
    /// after `lo` (Equal).
    pub position_cond: Cond,
    /// Byte 1 bits 2-3: position within its bar (ticks) against words
    /// 0x14/0x16. Inside = `lo <= v < hi`, Outside = `v < lo || v >= hi`.
    pub subposition_cond: Cond,
    /// Byte 1 bits 4-5: note length (note-ons only; 3000 when the note has
    /// no note-off) against longs 0x0C/0x10. Inside = `lo <= l < hi`.
    /// Outside lets every note pass: the program compares with `lo` twice.
    pub length_cond: Cond,
    pub position: (i32, i32),
    pub length: (i32, i32),
    pub subposition: (i16, i16),
    /// Byte 0x18: status (high nibble, e.g. 0x90) for `status_cond`.
    pub status: u8,
    pub channel: (u8, u8),
    pub data1: (u8, u8),
    pub data2: (u8, u8),
    /// Byte 0x1F: the status matching events get when `status_cond` is set.
    /// Note-offs (status 9 with velocity 0) are only looked at when it is
    /// 0x80.
    pub result_status: u8,
    /// Word 0x22: the channel nibble.
    pub result_channel: Result16,
    /// Word 0x24: data 1, then limited to 0..=127.
    pub result_data1: Result16,
    /// Word 0x26: data 2, then limited to 0..=127 (P_USER: see the worker).
    pub result_data2: Result16,
    /// Word 0x28: note length. `> 0` = this length, `< 0` = the processed
    /// length, 0 = unchanged.
    pub result_length: i16,
    /// Byte 0x2A: the field that is processed: 0 none, 1 channel, 2 data 1,
    /// 3 data 2, 4 note length, 5 position.
    pub process: u8,
    /// Byte 2 bit 1: multiply by long 0x36 / 10000 ("MUL").
    pub op_mul: bool,
    /// Byte 2 bit 0: add word 0x2C ("ADD").
    pub op_add: bool,
    /// Byte 2 bit 2: add a ramp from [`start`](Self::start) to
    /// [`end`](Self::end) ("AUTOFADE"): along the position range when
    /// `position_cond` is Inside, otherwise `start`, `start ± 1`, ... per
    /// processed event.
    pub op_ramp: bool,
    /// Byte 2 bit 3: add a random value between `start` and `end`
    /// ("RANDOM"). Not supported here: the program draws from its own
    /// generator.
    pub op_random: bool,
    /// Byte 2 bit 4: look the value up in universal map
    /// [`map`](Self::map) ("MAP No").
    pub op_map: bool,
    pub add: i16,
    /// Words 0x30/0x32: START and END for the ramp and the random range.
    pub start: i16,
    pub end: i16,
    /// Byte 0x35: universal map number.
    pub map: u8,
    /// Long 0x36: multiplier in 1/10000 (10000 = 1).
    pub mul: i32,
    /// Byte 0x3A.
    pub mode: SetMode,
    /// The set as stored; bytes not decoded above (byte 1 bits 6-7, byte 2
    /// bits 5-7, bytes 0x03, 0x20-0x21, 0x2B, 0x2E-0x2F, 0x34, 0x3B-0x4F) are
    /// written back from here.
    pub raw: [u8; SET_LEN],
}

fn w16(b: &[u8], o: usize) -> i16 {
    i16::from_be_bytes([b[o], b[o + 1]])
}
fn w32(b: &[u8], o: usize) -> i32 {
    i32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

impl TransformSet {
    /// Decode a stored set.
    pub fn from_bytes(b: &[u8; SET_LEN]) -> Self {
        TransformSet {
            status_cond: b[0] & 1 != 0,
            channel_cond: Cond::from_bits(b[0] >> 2),
            data1_cond: Cond::from_bits(b[0] >> 4),
            data2_cond: Cond::from_bits(b[0] >> 6),
            position_cond: Cond::from_bits(b[1]),
            subposition_cond: Cond::from_bits(b[1] >> 2),
            length_cond: Cond::from_bits(b[1] >> 4),
            position: (w32(b, 4), w32(b, 8)),
            length: (w32(b, 0xC), w32(b, 0x10)),
            subposition: (w16(b, 0x14), w16(b, 0x16)),
            status: b[0x18],
            channel: (b[0x19], b[0x1A]),
            data1: (b[0x1B], b[0x1C]),
            data2: (b[0x1D], b[0x1E]),
            result_status: b[0x1F],
            result_channel: Result16::from_word(w16(b, 0x22)),
            result_data1: Result16::from_word(w16(b, 0x24)),
            result_data2: Result16::from_word(w16(b, 0x26)),
            result_length: w16(b, 0x28),
            process: b[0x2A],
            op_add: b[2] & 1 != 0,
            op_mul: b[2] & 2 != 0,
            op_ramp: b[2] & 4 != 0,
            op_random: b[2] & 8 != 0,
            op_map: b[2] & 0x10 != 0,
            add: w16(b, 0x2C),
            start: w16(b, 0x30),
            end: w16(b, 0x32),
            map: b[0x35],
            mul: w32(b, 0x36),
            mode: SetMode::from_byte(b[0x3A]),
            raw: *b,
        }
    }

    /// Encode as stored.
    pub fn to_bytes(&self) -> [u8; SET_LEN] {
        let mut b = self.raw;
        b[0] = self.status_cond as u8
            | self.channel_cond.bits() << 2
            | self.data1_cond.bits() << 4
            | self.data2_cond.bits() << 6;
        b[1] = (b[1] & 0xC0)
            | self.position_cond.bits()
            | self.subposition_cond.bits() << 2
            | self.length_cond.bits() << 4;
        b[2] = (b[2] & 0xE0)
            | self.op_add as u8
            | (self.op_mul as u8) << 1
            | (self.op_ramp as u8) << 2
            | (self.op_random as u8) << 3
            | (self.op_map as u8) << 4;
        let mut put = |o: usize, v: &[u8]| b[o..o + v.len()].copy_from_slice(v);
        put(4, &self.position.0.to_be_bytes());
        put(8, &self.position.1.to_be_bytes());
        put(0xC, &self.length.0.to_be_bytes());
        put(0x10, &self.length.1.to_be_bytes());
        put(0x14, &self.subposition.0.to_be_bytes());
        put(0x16, &self.subposition.1.to_be_bytes());
        put(
            0x18,
            &[
                self.status,
                self.channel.0,
                self.channel.1,
                self.data1.0,
                self.data1.1,
                self.data2.0,
                self.data2.1,
                self.result_status,
            ],
        );
        put(0x22, &self.result_channel.word().to_be_bytes());
        put(0x24, &self.result_data1.word().to_be_bytes());
        put(0x26, &self.result_data2.word().to_be_bytes());
        put(0x28, &self.result_length.to_be_bytes());
        put(0x2A, &[self.process]);
        put(0x2C, &self.add.to_be_bytes());
        put(0x30, &self.start.to_be_bytes());
        put(0x32, &self.end.to_be_bytes());
        put(0x35, &[self.map]);
        put(0x36, &self.mul.to_be_bytes());
        put(0x3A, &[self.mode.byte()]);
        b
    }
}

/// The slot-7 parameter block body (after its 0x2C-byte header).
fn setup_body(img: &SonImage) -> Option<&[u8]> {
    img.blob(SLOT_SETUP)
        .and_then(|r| r.get(TRACK_HEADER_LEN..))
        .filter(|b| b.len() >= SETS_OFFSET + SET_COUNT * SET_LEN)
}

fn setup_body_mut(img: &mut SonImage) -> Option<&mut [u8]> {
    let i = img.block_index(SLOT_SETUP)?;
    match &mut img.blocks[i].data {
        BlockData::Raw(r) if r.len() >= TRACK_HEADER_LEN + SETS_OFFSET + SET_COUNT * SET_LEN => {
            Some(&mut r[TRACK_HEADER_LEN..])
        }
        _ => None,
    }
}

/// Transform set `index` (0..11) as stored in the song.
pub fn transform_set(img: &SonImage, index: usize) -> Option<TransformSet> {
    if index >= SET_COUNT {
        return None;
    }
    let b = setup_body(img)?;
    let o = SETS_OFFSET + index * SET_LEN;
    Some(TransformSet::from_bytes(b[o..o + SET_LEN].try_into().ok()?))
}

/// Store transform set `index`, as the Transform window does when it is
/// edited. False when the song has no slot-7 block.
pub fn store_transform_set(img: &mut SonImage, index: usize, set: &TransformSet) -> bool {
    if index >= SET_COUNT {
        return false;
    }
    let Some(b) = setup_body_mut(img) else {
        return false;
    };
    let o = SETS_OFFSET + index * SET_LEN;
    b[o..o + SET_LEN].copy_from_slice(&set.to_bytes());
    true
}

/// The set the window opens with (`C:0x32be8`–`C:0x32c54`), given the
/// program's current set `current`. Delete/Keep Events (`delete`) needs a
/// DELETE set: unless the current set is one, set 0 is used and made one
/// (mode byte := 1). Transform refuses a DELETE set: set 0 is used and, if it
/// is a DELETE set, its mode byte is cleared. The change is stored in the
/// song. None without a slot-7 block.
pub fn open_set(img: &mut SonImage, current: usize, delete: bool) -> Option<usize> {
    let body = setup_body_mut(img)?;
    let mode = |b: &[u8], i: usize| b[SETS_OFFSET + i * SET_LEN + 0x3A];
    let mut idx = current.min(SET_COUNT - 1);
    loop {
        let is_delete = mode(body, idx) == 1;
        if delete && !is_delete {
            if idx != 0 {
                idx = 0;
                continue;
            }
            body[SETS_OFFSET + 0x3A] = 1;
        } else if !delete && is_delete {
            if idx != 0 {
                idx = 0;
                continue;
            }
            body[SETS_OFFSET + 0x3A] = 0;
        }
        return Some(idx);
    }
}

/// Delete/Keep Events (`C:0x2d0c8` → `C:0x32bdc(slot, 1)`): open the DELETE
/// set ([`open_set`]) and apply it to the track (`C:0x32b96`), which is then
/// named `*DeletEv`. Returns false (track unchanged) for an empty or missing
/// track, a song without a slot-7 block, or a set this library cannot apply
/// ([`apply_transform_set`]); slot 7 may still have been changed by
/// [`open_set`], as in the program.
pub fn delete_keep_events(img: &mut SonImage, slot: u16, current: usize) -> bool {
    run_set(img, slot, current, true)
}

/// Transform (`C:0x32bdc(slot, 0)`): open a set ([`open_set`]) and apply it
/// to the track, which is then named `*DeletEv` if it is a DELETE set,
/// `*TransEv` otherwise. Return value as for [`delete_keep_events`].
pub fn transform(img: &mut SonImage, slot: u16, current: usize) -> bool {
    run_set(img, slot, current, false)
}

fn run_set(img: &mut SonImage, slot: u16, current: usize, delete: bool) -> bool {
    let Some(idx) = open_set(img, current, delete) else {
        return false;
    };
    let set = transform_set(img, idx).expect("slot 7 checked by open_set");
    if !apply_transform_set(img, slot, &set) {
        return false;
    }
    let mark = if set.mode == SetMode::Delete {
        b"*DeletEv"
    } else {
        b"*TransEv"
    };
    mark_name(img, slot, mark);
    true
}

/// Engine filter for status, channel, data 1 and data 2 (`N:0x11274`).
/// All comparisons are unsigned bytes.
fn engine_filter(s: &[u8; SET_LEN], status: u8, ch: u8, d1: u8, d2: u8) -> bool {
    let b0 = s[0];
    if b0 & 1 != 0 && s[0x18] != status && !(status == 0x80 && s[0x18] == 0x90) {
        return false;
    }
    let range = |code: u8, v: u8, lo: u8, hi: u8| match code & 3 {
        0 => true,
        1 => v == lo,
        2 => v == lo || (v > lo && v < hi),
        _ => v < lo || v >= hi,
    };
    range(b0 >> 2, ch, s[0x19], s[0x1A])
        && range(b0 >> 4, d1, s[0x1B], s[0x1C])
        && range(b0 >> 6, d2, s[0x1D], s[0x1E])
}

/// The bar grid for the subposition condition (`C:0x3043e`).
struct BarGrid {
    /// The records of the signature track (slot 15), if it has events.
    signatures: Option<Vec<Record>>,
    /// Beat lengths, doubled in 1/1536 songs.
    scale: i64,
    /// From the song header: numerator (word 0x1C), denominator code
    /// (word 0x1E).
    num: i64,
    den: u16,
}

impl BarGrid {
    fn new(img: &SonImage) -> Self {
        let signatures = img
            .track(SLOT_SIGNATURE)
            .filter(|t| !t.events.is_empty())
            .map(|t| {
                let mut v = t.leading_ext.clone();
                for e in &t.events {
                    v.push(e.lead);
                    v.extend(e.ext.iter().copied());
                }
                v.push(t.end_mark);
                v
            });
        BarGrid {
            signatures,
            scale: img.ticks_per_quarter() as i64 / 192,
            num: img.param_u16(0x1C) as i16 as i64,
            den: img.param_u16(0x1E),
        }
    }

    /// Position within its bar (`C:0x3986e`): `pos - start`, less whole
    /// bars, the bar count kept to 16 bits. Without signature changes, bars
    /// start at `0x1E00 % bar` and use the header's signature
    /// (`C:0x3007e`). With them (`C:0x2ffcc`), the signature is the last
    /// lead with byte 0 = 0x37 (P_USER 55) before the first record, from the
    /// third on, that lies after `pos` (extension records never do); its
    /// position is the start, data 2 the numerator and the channel nibble
    /// the denominator code. None for a zero bar or a denominator code
    /// above 8 (the program reads past its table).
    fn offset(&self, pos: i64) -> Option<i64> {
        let (start, num, den) = match &self.signatures {
            Some(recs) if rec_pos(&recs[0]) < 0xF_FFFF => {
                let p = if pos >= 0xF_FFFF { 0xF_FFF0 } else { pos };
                let key = |r: &Record| {
                    i32::from_be_bytes([r[0], r[1], r[2], r[3]]) & (0x800F_FFFFu32 as i32)
                };
                let mut k = 2.min(recs.len() - 1);
                while k < recs.len() - 1 && key(&recs[k]) as i64 <= p {
                    k += 1;
                }
                loop {
                    k = k.checked_sub(1)?;
                    if recs[k][0] == 0x37 {
                        break;
                    }
                }
                let r = recs[k];
                (rec_pos(&r), (r[4] >> 1) as i64, (r[5] & 0xF) as u16)
            }
            _ => (-1, self.num, self.den),
        };
        if den > 8 {
            return None;
        }
        let bar = num * BEAT_LEN[den as usize] * self.scale;
        if bar <= 0 {
            return None;
        }
        let start = if start < 0 {
            TICK_ORIGIN as i64 % bar
        } else {
            start
        };
        let rel = pos - start;
        let n = (rel / bar) as i16 as i64;
        Some(rel - bar * n)
    }
}

/// MUL (`C:0x2c5b4` with 10000): `v / 10000 * m + v % 10000 * m / 10000`.
fn mul(v: i64, m: i64) -> i64 {
    let v = v as i32 as i64;
    ((v / 10000) * m) as i32 as i64 + (((v % 10000) * m) as i32 as i64) / 10000
}

/// Apply a transform set to a track: the worker `C:0x32d94(slot, 0, set)`.
///
/// Each lead event, in stored order, is tested against the conditions
/// (position, subposition, note length, then the engine filter
/// [`engine_filter`] for status, channel, data 1 and data 2). Note-offs are
/// skipped unless `status_cond` is set and the status is 0x80
/// (`result_status` for status-9 note-offs, `status` for status 8). Notes
/// with key 0 or 127 are skipped unless `data1_cond` is set.
///
/// DELETE: the event is deleted, a note-on with its note-off (trap 0x1d,
/// `C:0x2f78c`).
///
/// Transform: the event's fields (channel, data 1, data 2, note length,
/// position) are collected; the processed field (`process`) is run through
/// MUL, ADD, ramp, MAP in that order; then data 1, data 2, status/channel and
/// position are set from the results. A note whose note-off was found keeps
/// it: the note-off gets the new channel and key and is placed the note's
/// length (or the result length) after the new position. If the event is no
/// longer a note, its note-off is marked deleted ([`mark_deleted`]) and,
/// as in the program, the marked record stays in the track. A note without
/// a note-off gets one, 0x18 ticks (or the result length) after it. P_USER
/// events with data 1 < 5 keep status 0x70 on channel 0; a value of 128 or
/// more is stored with channel bit 3 (abs. tempo, data 1 = 1: value / 100
/// into the extension, value % 100 into data 2).
///
/// DELETE purges the marked events (trap 0x22). The track is then sorted
/// (trap 0x1e) and committed with undo ([`commit_track`]). Returns false
/// (track unchanged) for an empty or missing track, and for what is not
/// supported: RANDOM, TransCOPY, and values the program would read from
/// outside its tables (a MAP index outside the slot-7 block, a result field
/// below -6, a process field above 5, a bar grid that is zero or has a
/// denominator code above 8).
pub fn apply_transform_set(img: &mut SonImage, slot: u16, set: &TransformSet) -> bool {
    if set.op_random || set.mode == SetMode::Copy {
        return false;
    }
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    let s = set.to_bytes();
    let maps: Option<Vec<u8>> = setup_body(img).map(|b| b.to_vec());
    let bar = BarGrid::new(img);
    let mut t = old.clone();
    let delete = set.mode == SetMode::Delete;
    let (plo, phi) = (set.position.0 as i64, set.position.1 as i64);
    let prange = (phi - plo).max(1);
    let span = set.end.wrapping_sub(set.start) as i64;
    let dir: i64 = if set.end.wrapping_sub(set.start) < 0 {
        -1
    } else {
        1
    };
    let mut ramp = set.start as i64;
    // D4 survives from one note-on to the next event (the program never
    // resets it); its value before the first note is the caller's.
    let mut length: i64 = 0;
    let mut i = 0;
    'events: while i < t.events.len() {
        let ev = t.events[i].clone();
        let pos = ev.position() as i64 - TICK_ORIGIN as i64;
        match set.position_cond {
            Cond::All => {}
            Cond::Inside => {
                if pos < plo {
                    i += 1;
                    continue;
                }
                if pos >= phi {
                    break 'events;
                }
            }
            Cond::Outside => {
                if pos >= plo && pos < phi {
                    i += 1;
                    continue;
                }
            }
            Cond::Equal => {
                if pos < plo {
                    i += 1;
                    continue;
                }
                if pos > plo {
                    break 'events;
                }
            }
        }
        if set.subposition_cond != Cond::All {
            let Some(v) = bar.offset(ev.position() as i64) else {
                return false;
            };
            let (lo, hi) = (set.subposition.0 as i64, set.subposition.1 as i64);
            let pass = match set.subposition_cond {
                Cond::Inside => v >= lo && v < hi,
                Cond::Outside => v < lo || v >= hi,
                _ => v == lo,
            };
            if !pass {
                i += 1;
                continue;
            }
        }
        let status = ev.status() << 4;
        let (d1, d2, ch) = (ev.data1(), ev.data2(), ev.channel());
        let mut note_off: Option<usize> = None;
        if status == 0x90 && d2 != 0 {
            note_off = crate::quantize::note_off_of(&t.events, i);
            length = match note_off {
                Some(j) => t.events[j].position() as i64 - ev.position() as i64,
                None => 0xBB8,
            };
            let (lo, hi) = (set.length.0 as i64, set.length.1 as i64);
            let pass = match set.length_cond {
                Cond::All | Cond::Outside => true,
                Cond::Inside => length >= lo && length < hi,
                Cond::Equal => length == lo,
            };
            if !pass {
                i += 1;
                continue;
            }
        } else if status == 0x90 {
            if s[0x1F] != 0x80 || !set.status_cond {
                i += 1;
                continue;
            }
        } else if status == 0x80 && (s[0x18] != 0x80 || !set.status_cond) {
            i += 1;
            continue;
        }
        if !engine_filter(&s, status, ch, d1, d2) {
            i += 1;
            continue;
        }
        if set.data1_cond == Cond::All && status == 0x90 && (d1 == 0 || d1 == 0x7F) {
            i += 1;
            continue;
        }
        if delete {
            if status == 0x90 && d2 != 0 {
                if let Some(j) = crate::quantize::note_off_of(&t.events, i) {
                    mark_deleted(&mut t.events[j]);
                }
            }
            mark_deleted(&mut t.events[i]);
            i += 1;
            continue;
        }

        // Transform. A4 fields: 2 channel, 3 data 1, 4 data 2, 5 length,
        // 6 position.
        let mut f = [0i64; 7];
        f[5] = length;
        f[6] = pos;
        f[2] = ch as i64;
        f[3] = d1 as i64;
        f[4] = d2 as i64;
        let mut tempo: i64 = 0;
        if status == 0x70 {
            if d1 == 1 {
                tempo = match ev.ext.first() {
                    Some(r) => i16::from_be_bytes([r[4], r[5]]) as i64 * 100 + d2 as i64,
                    None => 0,
                };
                if tempo != 0 {
                    f[4] = tempo;
                }
            }
            if tempo == 0 && ch & 8 != 0 && d1 < 5 {
                f[4] += 0x80;
            }
        }
        if set.process != 0 {
            let k = set.process as usize + 1;
            if k > 6 {
                return false;
            }
            let mut v = f[k];
            if set.op_mul {
                v = mul(v, set.mul as i64);
            }
            if set.op_add {
                v += set.add as i64;
            }
            if set.op_ramp {
                if set.position_cond == Cond::Inside {
                    let frac = (((pos - plo) << 9) as i32 as i64) / prange;
                    v = (ramp + v) as i32 as i64 + (frac * span) as i32 as i64 / 0x200;
                } else {
                    v += ramp;
                    ramp += dir;
                }
            }
            if set.op_map {
                let Some(b) = &maps else { return false };
                let at = MAPS_OFFSET as i64 + ((set.map as i64) << 7) + v as i16 as i64;
                match usize::try_from(at).ok().and_then(|a| b.get(a)) {
                    Some(&m) => v = m as i8 as i64,
                    None => return false,
                }
            }
            f[k] = v;
        }
        let field = |w: i16| f[(-(w as i64)) as usize];
        // Data 1.
        let mut nd1: i64 = d1 as i64;
        match set.result_data1 {
            Result16::Value(v) => nd1 = v as i64,
            Result16::Field(w) if w >= -6 => nd1 = field(w) as i16 as i64,
            Result16::Field(_) => return false,
            Result16::Keep => {}
        }
        let nd1 = nd1.clamp(0, 0x7F);
        // Data 2 (word), then status.
        let mut d3: i64 = d2 as i64;
        match set.result_data2 {
            Result16::Value(v) => d3 = v as i64,
            Result16::Field(w) if w >= -6 => d3 = field(w),
            Result16::Field(_) => return false,
            Result16::Keep => {}
        }
        let mut nd2: i64 = d3 as i16 as i64;
        let kind: i64 = if set.status_cond {
            set.result_status as i64
        } else {
            status as i64
        };
        let mut st: i64 = match set.result_channel {
            Result16::Value(v) => kind + v as i64,
            Result16::Keep => kind + ch as i64,
            Result16::Field(w) if w >= -6 => kind + ((field(w) as i16 as i64) & 0xF),
            Result16::Field(_) => return false,
        };
        let mut ext_word: Option<i16> = None;
        if kind == 0x70 && nd1 < 5 {
            st = 0x70;
            if tempo != 0 {
                let v = d3.min(2_500_000);
                ext_word = Some((v / 100) as i16);
                nd2 = v % 100;
            } else if d3 >= 0x80 {
                st = 0x78;
                nd2 &= 0x7F;
            }
        } else if d3 > 0x7F {
            nd2 = 0x7F;
        }
        if d3 < 0 {
            nd2 = 0;
        }
        let new_pos = f[6] + TICK_ORIGIN as i64;
        {
            let e = &mut t.events[i];
            e.set_data1(nd1 as u8);
            e.set_data2(nd2 as u8);
            e.set_status(((st & 0xF0) >> 4) as u8);
            e.set_channel((st & 0xF) as u8);
            e.set_position((new_pos & 0xF_FFFF) as u32);
            if let Some(w) = ext_word {
                match e.ext.first_mut() {
                    Some(r) => r[4..6].copy_from_slice(&w.to_be_bytes()),
                    None => return false,
                }
            }
        }
        let now_note = st & 0xF0 == 0x90;
        if let Some(j) = note_off {
            if now_note {
                if nd2 as i16 <= 0 {
                    t.events[i].set_data2(1);
                }
                let len = match set.result_length {
                    0 => length,
                    l if l > 0 => l as i64,
                    _ => f[5],
                };
                let off = &mut t.events[j];
                off.set_channel((st & 0xF) as u8);
                off.set_data1(nd1 as u8);
                off.set_position(((new_pos + len) & 0xF_FFFF) as u32);
            } else {
                mark_deleted(&mut t.events[j]);
            }
        } else if now_note && t.events[i].data2() != 0 {
            // Engine trap 0x21 opens a record after the note-on's lead; the
            // new note-off is a copy of it with velocity 0.
            let len = if set.result_length > 0 {
                set.result_length as i64
            } else {
                0x18
            };
            let on = &mut t.events[i];
            let mut off = Event {
                lead: on.lead,
                ext: std::mem::take(&mut on.ext),
            };
            off.set_data2(0);
            off.set_position(((new_pos + len) & 0xF_FFFF) as u32);
            t.events.insert(i + 1, off);
            i += 1;
        }
        i += 1;
    }
    if delete {
        purge(&mut t);
    }
    resort(&mut t);
    t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
    commit_track(img, slot, t);
    true
}

/// Duplicate tolerance per status nibble (`C:0x46298`): an event is a
/// duplicate of a later one less than this many ticks after it. 0 = never
/// checked (notes are handled by the rebuild).
const DUP_WINDOW: [i64; 16] = [
    0, 0, 0, 0, 0, 0, 0x0F, 0x17, 0, 0, 0x17, 0x0F, 0x5F, 0x17, 0x07, 0,
];
/// What else must agree (`C:0x462a9`): 0 status and channel; 1 also data 1;
/// 2 (P_USER) data 1 5 or 6 as 1, data 1 = 1 without the channel, other
/// subtypes never; 3 status, channel bits 1-3 and data 1.
const DUP_MODE: [u8; 16] = [1, 1, 1, 1, 1, 1, 3, 2, 0, 0, 1, 1, 0, 0, 0, 0];

fn rec_pos(r: &Record) -> i64 {
    (u32::from_be_bytes([r[0], r[1], r[2], r[3]]) & 0xF_FFFF) as i64
}

/// Delete duplicated non-note events (`C:0x3086e`), the last step of
/// Check: Duplicated.
///
/// The records are walked backwards from the last; the first record is never
/// taken as the reference. For each lead record whose status has a window
/// ([`DUP_WINDOW`]), the records before it are scanned back while their
/// position is later than `pos - window`; those with the same key
/// ([`DUP_MODE`]) are marked deleted (`0x7F00` into the first word, which
/// also clears the top 4 position bits the scan goes on reading). Marked
/// records are then purged (trap 0x22). The track is changed in place: no
/// undo.
pub fn delete_duplicated_events(img: &mut SonImage, slot: u16) -> bool {
    let Some(old) = img.track(slot) else {
        return false;
    };
    if old.events.is_empty() {
        return false;
    }
    let mut t = old.clone();
    let mut recs: Vec<Record> = t.leading_ext.clone();
    for e in &t.events {
        recs.push(e.lead);
        recs.extend(e.ext.iter().copied());
    }
    let mut a = recs.len() - 1;
    while a > 0 {
        let r = recs[a];
        let st = (r[1] >> 4) as usize;
        let win = DUP_WINDOW[st];
        if win == 0 || r[0] & 0x80 != 0 {
            a -= 1;
            continue;
        }
        let d1 = r[0];
        let mut mode = DUP_MODE[st];
        let status = (r[1] & 0xF0) as u16;
        let key = match mode {
            0 | 1 => status + (r[5] & 0xF) as u16,
            2 => {
                if d1 == 5 || d1 == 6 {
                    mode = 1;
                    status + (r[5] & 0xF) as u16
                } else if d1 == 1 {
                    status
                } else {
                    a -= 1;
                    continue;
                }
            }
            3 => status + (r[5] & 0xE) as u16,
            _ => status,
        };
        let from = rec_pos(&r) - win;
        let mut j = a;
        while j > 0 {
            j -= 1;
            if from >= rec_pos(&recs[j]) {
                break;
            }
            let o = recs[j];
            let och = match mode {
                0 | 1 => o[5] & 0xF,
                2 => 0,
                _ => o[5] & 0xE,
            };
            if (o[1] & 0xF0) as u16 + och as u16 != key {
                continue;
            }
            if mode != 0 && o[0] != d1 {
                continue;
            }
            if o[0] & 0x80 != 0 {
                continue;
            }
            recs[j][0] = 0x7F;
            recs[j][1] = 0;
        }
        a -= 1;
    }
    // Back into events; trap 0x22 drops marked leads with their extensions.
    let mut events: Vec<Event> = Vec::new();
    let mut leading = Vec::new();
    for r in recs {
        if is_extension(&r) {
            match events.last_mut() {
                Some(e) => e.ext.push(r),
                None => leading.push(r),
            }
        } else {
            events.push(Event {
                lead: r,
                ext: Vec::new(),
            });
        }
    }
    t.leading_ext = leading;
    t.events = events;
    purge(&mut t);
    *img.track_mut(slot).expect("checked above") = t;
    true
}

/// The mark the note rebuild worker `C:0x2cd4e` gives the track after it
/// commits (`C:0x466ed`; the second byte is 0x08).
pub const CHECK_MARK: &[u8; 8] = b"*\x08 Check";

/// Check: Duplicated (`C:0x2ccb2`), after its alert is answered "OK".
///
/// 1. Every note gets at least 1 tick ([`minimum_length_1`]); in place, no
///    undo.
/// 2. The notes are rebuilt ([`super::rebuild_notes`] with min = 1, channels
///    ignored when the track's channel parameter, header byte 3, is not 0):
///    a note that starts again before it ends is cut there, duplicates of
///    the same key at the same position collapse into one note. This
///    commits the track: the undo slot holds the track after step 1.
/// 3. Duplicated other events are deleted ([`delete_duplicated_events`]),
///    in place.
///
/// A track whose name starts with `*` is named `*`, 0x08, ` Check` by the
/// rebuild worker ([`CHECK_MARK`]); other names are kept. False for an empty
/// or missing track.
pub fn check_duplicated(img: &mut SonImage, slot: u16) -> bool {
    let Some(t) = img.track_mut(slot) else {
        return false;
    };
    if t.events.is_empty() {
        return false;
    }
    let any_channel = t.header[3] != 0;
    minimum_length_1(t);
    super::rebuild_notes(img, slot, any_channel, 1);
    // The worker's own mark (`C:0x2cf4a`, after a successful commit), which
    // `rebuild_notes` leaves to its callers.
    mark_name(img, slot, CHECK_MARK);
    delete_duplicated_events(img, slot);
    true
}

/// Step 1 of Check: Duplicated: `C:0x30bfc(slot, 1, 0, grid 1, mode 12)`,
/// the length function `C:0x3100a` as Minimum Length 1. For each note-on
/// in stored order whose note-off the engine finds (trap 0x1d), the length
/// becomes at least 1 tick; the note-off is moved to the note-on plus that
/// length and its quantize memory reset (`f = 0x10`), changed or not. Then
/// the engine sort in its quantize form, [`resort_quantize`] (trap 0x30).
fn minimum_length_1(t: &mut TrackBlock) {
    for i in 0..t.events.len() {
        if !t.events[i].is_note_on() {
            continue;
        }
        let Some(j) = crate::quantize::note_off_of(&t.events, i) else {
            continue;
        };
        let on = t.events[i].position() as i64;
        let len = (t.events[j].position() as i64 - on).max(1);
        t.events[j].set_position((on + len) as u32 & 0xF_FFFF);
        crate::quantize::set_quant(&mut t.events[j], 0x10);
    }
    resort_quantize(t);
}

/// The engine sort as trap 0x30 runs it (`N:0x15494`: `N:0x1551c` with
/// `D5` bits 31 and 29). As [`resort`], an event moves towards the front
/// while the one before it is later, or at the same position with a higher
/// byte 0 when the moving event is a note or P_FLAG; two note-offs of the
/// same key and channel exchange their `f` fields. In addition:
/// * a note-on that would move in front of a note-off of the same key and
///   channel stays behind it, and the note-off takes the note-on's position
///   (`N:0x1561c`) and moves on towards the front in its place: the earlier
///   note ends where the new one starts;
/// * the sort ends at the first event at position 0xFFFFE or later.
fn resort_quantize(t: &mut TrackBlock) {
    let off = |e: &Event| e.status() == 8 || (e.status() == 9 && e.lead[4] & 0xFE == 0);
    let on = |e: &Event| e.status() == 9 && e.lead[4] & 0xFE != 0;
    let ev = &mut t.events;
    if ev.first().is_some_and(|e| e.position() >= 0xF_FFFE) {
        return;
    }
    for i in 1..ev.len() {
        if ev[i].position() >= 0xF_FFFE {
            break;
        }
        let mut j = i;
        while j > 0 {
            let (p, e) = (&ev[j - 1], &ev[j]);
            let later = p.position() > e.position();
            let tie = p.position() == e.position()
                && p.lead[0] > e.lead[0]
                && matches!(e.status(), 9 | 4);
            if !(later || tie) {
                break;
            }
            let same = e.ext.is_empty()
                && p.ext.is_empty()
                && e.lead[0] == p.lead[0]
                && e.channel() == p.channel();
            if same && off(p) && on(e) {
                // The note-off stays in front, now at the note-on's
                // position, and goes on moving towards the front.
                let pos = e.position();
                ev[j - 1].set_position(pos);
                j -= 1;
                continue;
            }
            ev.swap(j - 1, j);
            if same && off(&ev[j - 1]) && off(&ev[j]) {
                let (fe, fp) = (ev[j - 1].quant(), ev[j].quant());
                crate::quantize::set_quant(&mut ev[j - 1], fp);
                crate::quantize::set_quant(&mut ev[j], fe);
            }
            j -= 1;
        }
    }
}
