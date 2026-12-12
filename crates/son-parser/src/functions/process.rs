//! `Process Data` (`C:0x1a0e4` -> `C:0x2ed00` + `C:0x323ca`), `Normalize`
//! (`C:0x19f0e`), and `Process Note Attributes` (`C:0x3afec` -> `C:0x3b092`)
//! matching Notator SL 3.21.

use crate::functions::{compact, mark_deleted, mark_name_occupied, resort_tracking, snapshot_undo};
use crate::image::*;
use crate::quantize::{
    dequantize, groove_track_range_tracking, note_off_of, quantize_grid, set_position_from, set_quant,
    QuantizeMode, F_NONE, P_CAPTURE_RANGE, P_CAPTURE_WEAK, QUANTIZE_OFF,
};

/// Parameters for `Process Data` (`C:0x4b92c`, 54 bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase", default))]
pub struct ProcessDataParams {
    /// Target MIDI channel (`1..=16`; `0` disables channel rewrite).
    pub channel: i16,
    /// Quantize grid index (`0..=10`: `1/4..1/96, OFF`).
    pub quantize_idx: u8,
    /// Semitone transpose (`-96..=96`).
    pub transpose: i16,
    /// Velocity offset (`-127..=127`).
    pub velocity_off: i16,
    /// Velocity compress/dynamics (`-2..=4`).
    pub compress: i16,
    /// Lowest MIDI key for key-range filter (`0..=127`).
    pub key_lowest: i16,
    /// Highest MIDI key for key-range filter (`0..=127`; `0` disables).
    pub key_highest: i16,
    /// Delay shift in ticks (`-32000..=32000`).
    pub delay: i32,
    /// Range start in ticks relative to Bar 1 (`0x1E00` is added internally).
    pub range_start: i32,
    /// Range end in ticks relative to Bar 1 (`0x1E00` is added internally).
    pub range_end: i32,
    /// Crescendo start velocity (`1..=127`).
    pub cresc_start: i16,
    /// Crescendo end velocity (`1..=127`).
    pub cresc_end: i16,
    pub en_channel: bool,
    pub en_quantize: bool,
    pub en_transpose: bool,
    pub en_velocity: bool,
    pub en_compress: bool,
    pub en_key_range: bool,
    pub en_delay: bool,
    pub en_range: bool,
    pub en_crescendo: bool,
    /// Shift-key sub-tick reset (`A2[0x30]`: resets 5-bit quantize memory to `0x10`).
    pub en_subtick_reset: bool,
    pub en_groove: bool,
    /// Groove value (`-18..=-1` built-in, `1..=16` user, `0` re-apply `hdr[4]`).
    pub groove: i8,
    /// Global quantize mode (`*(0x4b856)`, default `QuantizeMode::MusicalII`).
    pub quantize_mode: QuantizeMode,
}

impl Default for ProcessDataParams {
    fn default() -> Self {
        ProcessDataParams {
            channel: 1,
            quantize_idx: QUANTIZE_OFF,
            transpose: 0,
            velocity_off: 0,
            compress: 0,
            key_lowest: 0,
            key_highest: 0,
            delay: 0,
            range_start: 0,
            range_end: 0,
            cresc_start: 1,
            cresc_end: 127,
            en_channel: false,
            en_quantize: false,
            en_transpose: false,
            en_velocity: false,
            en_compress: false,
            en_key_range: false,
            en_delay: false,
            en_range: false,
            en_crescendo: false,
            en_subtick_reset: false,
            en_groove: false,
            groove: 0,
            quantize_mode: QuantizeMode::MusicalII,
        }
    }
}

impl ProcessDataParams {
    /// Populate parameter values from a track's header the exact way `C:0x1a1ac` does.
    pub fn from_track(img: &SonImage, slot: u16) -> Option<Self> {
        let t = img.track(slot)?;
        let h = &t.header;
        let ch = (h[0x03] & 0x1F) as i16;
        let q = h[0x04].min(QUANTIZE_OFF);
        let tr = (h[0x05] as i8) as i16;
        let vel = (h[0x06] as i8) as i16;
        let comp = (h[0x07] as i8) as i16;
        let groove = h[0x08] as i8;
        let key_lo = h[0x09] as i16;
        let key_hi = h[0x0A] as i16;
        let delay = i16::from_be_bytes([h[0x10], h[0x11]]) as i32;
        Some(ProcessDataParams {
            channel: if ch == 0 { 1 } else { ch },
            quantize_idx: q,
            transpose: tr,
            velocity_off: vel,
            compress: comp,
            key_lowest: key_lo,
            key_highest: key_hi,
            delay,
            groove,
            ..Default::default()
        })
    }
}

/// One pass of `C:0x22ef2(D0w = apply, A0 = events, D1 = start, D2 = end, delta)`:
/// scans note-ons in `[start, end)` with `1 <= pitch <= 126`, returns `max_pitch`,
/// and when `apply` is true shifts both the note-on and its matching `trap 0x1d`
/// note-off by `delta` with `[1..=126]` octave wrapping.
fn transpose_pass(events: &mut [Event], start: u32, end: u32, apply: bool, delta: i32) -> i32 {
    let mut max_pitch: i32 = 0;
    for i in 0..events.len() {
        let pos = events[i].position();
        if pos >= end {
            break;
        }
        if pos < start {
            continue;
        }
        if !events[i].is_note_on() {
            continue;
        }
        let p = events[i].data1() as i32;
        if p == 0 || p >= 127 {
            continue;
        }
        if p > max_pitch {
            max_pitch = p;
        }
        if apply {
            let mut new_p = p + delta;
            while new_p >= 127 {
                new_p -= 12;
            }
            while new_p <= 0 {
                new_p += 12;
            }
            // Trap 0x1d returns a tick, not a boolean (C:22f7c).
            if let Some(off) = note_off_of(events, i).filter(|&j| events[j].position() != 0) {
                events[off].set_data1(new_p as u8);
            }
            events[i].set_data1(new_p as u8);
        }
    }
    max_pitch
}

/// Three-pass octave-wrapping transpose (`C:0x22fb4`).
fn transpose_events(events: &mut [Event], en_range: bool, start: u32, end: u32, transpose: i16) {
    let (s, e) = if en_range {
        (start, end.min(0x000F_FFFF))
    } else {
        (0, 0x000F_FFFF)
    };
    let max_p = transpose_pass(events, s, e, false, 0);
    let shift_up = 0x7E - max_p;
    let _ = transpose_pass(events, s, e, true, shift_up);
    let _ = transpose_pass(events, s, e, true, transpose as i32 - shift_up);
}

/// Forward depth-tracking note-off search matching `trap #8 0x1d` (`N:0x15292`)
/// for an explicit `(pitch, ch)` pair starting at `start_idx`.
fn find_note_off_depth(events: &[Event], start_idx: usize, pitch: u8, ch: u8) -> Option<usize> {
    let mut depth: u32 = 1;
    for (k, e) in events.iter().enumerate().skip(start_idx) {
        if e.data1() != pitch || e.channel() != ch {
            continue;
        }
        if e.is_note_on() {
            depth += 1;
        } else if e.is_note_off() {
            depth -= 1;
            if depth == 0 {
                return Some(k);
            }
        }
    }
    None
}

/// Velocity dynamics/compress formula (`C:0x2f24a`).
fn compress_velocity(v: i32, comp: i16) -> i32 {
    let out = match comp {
        -2 => 4 * v - 192,
        -1 => 2 * v - 64,
        0 => v,
        1 => (v >> 1) + 32,
        2 => (v >> 2) + 48,
        3 => (v >> 3) + 56,
        4 => 64,
        _ => v,
    };
    out.clamp(1, 127)
}

/// Per-event transform `C:0x2f14a` applied to a single event (or note-on / note-off).
/// `vel_override` carries the unpacked `*(0x4b116)` word when crescendo wrote an
/// unclamped non-zero value before `C:0x2f14a`.
/// Returns `true` if the event was deleted by the key-range filter (`C:0x2f78c`).
#[allow(clippy::too_many_arguments)]
fn apply_event_2f14a(
    ev: &mut Event,
    vel_override: Option<i16>,
    en_delay: bool,
    delay: i32,
    en_channel: bool,
    ch_nibble: u8,
    en_key_range: bool,
    key_lo: i16,
    key_hi: i16,
    en_compress: bool,
    compress: i16,
    en_velocity: bool,
    vel_off: i16,
    en_subtick_reset: bool,
) -> bool {
    let st = ev.status();
    let mut unpacked_vel = vel_override.map_or(ev.data2() as i32, |v| v as i32);
    if en_delay {
        let p = (ev.position() as i64 + delay as i64).clamp(0, 0x000F_FFF0) as u32;
        ev.set_position(p);
    }
    if en_channel {
        ev.set_channel(ch_nibble);
    }
    if en_key_range && ((st == 9 && unpacked_vel != 0) || st == 0xA) {
        let pitch = ev.data1() as i16;
        if pitch < key_lo || pitch > key_hi {
            mark_deleted(ev);
            return true;
        }
    }
    if en_compress && st == 9 && unpacked_vel != 0 {
        let pitch = ev.data1();
        if pitch != 0 && pitch < 127 {
            unpacked_vel = compress_velocity(unpacked_vel, compress);
        }
    }
    if en_velocity && (st == 8 || st == 9) && unpacked_vel != 0 {
        let pitch = ev.data1();
        if pitch != 0 && pitch < 127 {
            unpacked_vel = (unpacked_vel + vel_off as i32).clamp(1, 127);
        }
    }
    // Pack N:0x18e70 masks data2 with 0x7F.
    if vel_override.is_some() || en_compress || en_velocity {
        ev.set_data2((unpacked_vel & 0x7F) as u8);
    }
    if en_subtick_reset {
        set_quant(ev, F_NONE);
    }
    false
}

/// Core `Process Data` worker (`C:0x2ed00`) without undo snapshot, track rename,
/// or optional Groove pass.
pub fn process_data_raw(img: &mut SonImage, slot: u16, params: &ProcessDataParams) -> bool {
    ProcessSession::default().run(img, slot, params)
}

/// Scratch register shared by repeated C:2ed00 calls in a single 3.21
/// session. Keep this explicit so a standalone edit never inherits the
/// Yamaha device channel of a previously opened song.
#[derive(Default)]
pub struct ProcessSession {
    yamaha_channel: u8,
}

impl ProcessSession {
    pub fn run(&mut self, img: &mut SonImage, slot: u16, params: &ProcessDataParams) -> bool {
        process_in_session(img, slot, params, &mut self.yamaha_channel, &mut Vec::new())
    }
}

fn process_in_session(
    img: &mut SonImage,
    slot: u16,
    params: &ProcessDataParams,
    yamaha_channel: &mut u8,
    ids: &mut Vec<usize>,
) -> bool {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return false;
    }

    // Zero-value auto-disables (C:0x2ed28..0x2eda4).
    let en_delay = params.en_delay && params.delay != 0;
    let en_transpose = params.en_transpose && params.transpose != 0;
    let en_compress = params.en_compress && params.compress != 0;
    let en_velocity = params.en_velocity && params.velocity_off != 0;
    let en_key_range = params.en_key_range && params.key_highest != 0;
    let en_channel = params.en_channel && params.channel > 0;
    if en_channel {
        *yamaha_channel = ((params.channel - 1) & 0x0F) as u8;
    }
    let ch_nibble = *yamaha_channel;

    let start = (params.range_start as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32;
    let end = (params.range_end as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32;
    let range_span = (end as i64 - start as i64).max(0);

    // Quantize grid setup (C:0x2ee2c..0x2ee82).
    let mut grid = quantize_grid(img, params.quantize_idx.min(QUANTIZE_OFF)).unwrap_or(1) as i64;
    if grid > 0xC0 {
        grid /= 2;
    }
    let half = grid / 2;
    let quarter = grid / 4;
    let q_mode = params.quantize_mode;
    let linked = (q_mode as u8) < 3;
    let cap_range = img.param_u8(P_CAPTURE_RANGE) as i64;
    let cap_weak = img.param_u8(P_CAPTURE_WEAK) as i64;

    let Some(t) = img.track_mut(slot) else {
        return false;
    };

    // Pass 1: Transpose (C:0x22fb4).
    if en_transpose {
        transpose_events(&mut t.events, params.en_range, start, end, params.transpose);
    }

    // Crescendo setup (C:0x2edfe..0x2ee28).
    let cresc_start = params.cresc_start;
    let cresc_end = params.cresc_end;
    let cresc_step: i16 = if cresc_end == cresc_start {
        0
    } else if cresc_end > cresc_start {
        1
    } else {
        -1
    };
    let cresc_diff = cresc_end.wrapping_sub(cresc_start) as i64;
    let mut cresc_cur = cresc_start;
    let mut carry: i64 = 0;

    // Pass 2: Forward scan over main events (C:0x2eed8..0x2f0f8).
    for i in 0..t.events.len() {
        let pos = t.events[i].position();
        if params.en_range {
            if pos < start {
                continue;
            }
            if pos >= end {
                break;
            }
        }

        // C:2eee4 checks the range before decoding status. A quantized
        // release marked for deletion still terminates the scan if it
        // moved beyond the right edge.
        if super::is_deleted(&t.events[i]) {
            continue;
        }
        let st = t.events[i].status();

        // 1. Quantize (C:0x2ef0e..0x2efa8 -> C:0x30f6e).
        if params.en_quantize {
            let visit = match q_mode {
                QuantizeMode::All => true,
                QuantizeMode::OnAndOff => t.events[i].is_note_on() || t.events[i].is_note_off(),
                _ => t.events[i].is_note_on(),
            };
            if visit {
                let off = if t.events[i].is_note_on() {
                    note_off_of(&t.events, i).filter(|&j| t.events[j].position() != 0)
                } else {
                    None
                };
                let orig_pos = dequantize(&mut t.events, i, off, linked);
                let mut new_pos = (orig_pos + half + carry) / grid * grid;
                if q_mode == QuantizeMode::Capture {
                    let d = new_pos - orig_pos;
                    if d.abs() <= cap_range {
                        if cap_weak != 0 {
                            new_pos -= d * cap_weak / 100;
                        }
                        carry += set_position_from(&mut t.events, i, off, orig_pos, new_pos, 1, linked);
                    }
                } else {
                    carry += set_position_from(&mut t.events, i, off, orig_pos, new_pos, 1, linked);
                }
                if q_mode == QuantizeMode::MusicalII {
                    carry = (carry / 2).clamp(-quarter, quarter);
                } else {
                    carry = 0;
                }
            }
        }

        // 2. Crescendo (C:0x2efa8..0x2f05e).
        // Writes to unpacked *(0x4b116) before C:0x2f09c/C:0x2f14a; in unranged
        // mode, C:0x2f056 writes D3w without clamping so D3w == 0 causes
        // C:0x2f09c to skip C:0x2f14a (and pack), leaving the note untouched.
        let mut cresc_vel_override: Option<i16> = None;
        if params.en_crescendo && st == 9 && t.events[i].data2() != 0 {
            let pitch = t.events[i].data1();
            if pitch != 0 && pitch < 127 {
                if params.en_range && range_span > 0 {
                    let ev_pos = t.events[i].position() as i64;
                    let frac = ((ev_pos - start as i64) * 500) / range_span;
                    let v = (cresc_start as i64 + (frac * cresc_diff) / 500).clamp(1, 127);
                    cresc_vel_override = Some(v as i16);
                } else {
                    if cresc_step > 0 {
                        if cresc_cur > cresc_end {
                            cresc_cur = cresc_end;
                        }
                        if cresc_cur < cresc_start {
                            cresc_cur = cresc_start;
                        }
                    } else if cresc_step < 0 {
                        if cresc_cur < cresc_end {
                            cresc_cur = cresc_end;
                        }
                        if cresc_cur > cresc_start {
                            cresc_cur = cresc_start;
                        }
                    }
                    cresc_vel_override = Some(cresc_cur);
                    cresc_cur = cresc_cur.wrapping_add(cresc_step);
                }
            }
        }

        // 3. Yamaha SysEx channel quirk (C:0x2f05e..0x2f082):
        // 3.21 unconditionally writes `(d2 & 0x70) + *(0x4bce0)` without
        // checking `en_channel` (in a clean session `*(0x4bce0) == 0` when
        // `!en_channel`), and skips C:0x2f14a for all 0xF0 SysEx events.
        if st == 0xF {
            if t.events[i].data1() == 0x43 {
                let d2 = (t.events[i].data2() & 0x70) | ch_nibble;
                t.events[i].set_data2(d2);
            }
            continue;
        }

        // 4. Per-event transform C:0x2f14a.
        if st > 9 {
            apply_event_2f14a(
                &mut t.events[i],
                None,
                en_delay,
                params.delay,
                en_channel,
                ch_nibble,
                en_key_range,
                params.key_lowest,
                params.key_highest,
                en_compress,
                params.compress,
                en_velocity,
                params.velocity_off,
                params.en_subtick_reset,
            );
        } else if st == 9 {
            let unpacked_vel = cresc_vel_override.unwrap_or(t.events[i].data2() as i16);
            if unpacked_vel == 0 {
                continue;
            }
            // Save original pitch and channel before C:0x2f14a (C:0x2f0a0..0x2f0b6).
            let orig_pitch = t.events[i].data1();
            let orig_ch = t.events[i].channel();
            let deleted = apply_event_2f14a(
                &mut t.events[i],
                cresc_vel_override,
                en_delay,
                params.delay,
                en_channel,
                ch_nibble,
                en_key_range,
                params.key_lowest,
                params.key_highest,
                en_compress,
                params.compress,
                en_velocity,
                params.velocity_off,
                params.en_subtick_reset,
            );
            if deleted {
                // Inside C:0x2f14a, en_channel (0x2f18e) has already overwritten
                // *(0x4b10e)'s channel nibble BEFORE key_range calls C:0x2f78c
                // (0x2f1d4). C:0x2f78c's trap 0x1d (N:0x15292, depth-tracked)
                // therefore searches for a note-off matching (orig_pitch, post_ch).
                let post_ch = if en_channel { ch_nibble } else { orig_ch };
                if let Some(off_idx) = find_note_off_depth(&t.events, i + 1, orig_pitch, post_ch).filter(|&j| t.events[j].position() != 0) {
                    mark_deleted(&mut t.events[off_idx]);
                }
            }
            // C:0x2f0c0..0x2f0e6: unconditionally restores original pitch &
            // channel, calls trap 0x1d (N:0x15292, depth-tracked), and runs
            // C:0x2f14a on the found note-off.
            if let Some(off_idx) = find_note_off_depth(&t.events, i + 1, orig_pitch, orig_ch).filter(|&j| t.events[j].position() != 0) {
                apply_event_2f14a(
                    &mut t.events[off_idx],
                    None,
                    en_delay,
                    params.delay,
                    en_channel,
                    ch_nibble,
                    false,
                    0,
                    0,
                    false,
                    0,
                    en_velocity,
                    params.velocity_off,
                    params.en_subtick_reset,
                );
            }
        }
    }

    // Before the first sort each id is still its source index.
    ids.retain(|&i| !super::is_deleted(&t.events[i]));
    compact(t);
    resort_tracking(t, false, ids);
    true
}

/// Full `Functions -> Process Data` (`C:0x1a0e4`):
/// 1. Snapshots `slot` into Undo (`C:0x1e4cc`).
/// 2. Runs [`process_data_raw`] (`C:0x2ed00`).
/// 3. Renames `*`-prefixed tracks to `"*Process"` (`C:0x17bae`).
/// 4. If `params.en_groove`, runs Groove (`C:0x323ca`, with locator range if `en_range`).
///
/// Unlike [`normalize_track`], does **not** reset track header parameters
/// (except `C:0x323ca` sets `hdr[4] = 10` when `en_groove && !en_range && groove != 0`).
pub fn process_data(img: &mut SonImage, slot: u16, params: &ProcessDataParams) -> bool {
    process_data_tracking(img, slot, params, &mut Vec::new())
}

pub(crate) fn process_data_tracking(
    img: &mut SonImage, slot: u16, params: &ProcessDataParams, ids: &mut Vec<usize>,
) -> bool {
    if img.track(slot).is_none_or(|t| t.events.is_empty()) {
        return false;
    }
    // C:0x1a1ac (0x1a24c..0x1a264) resets (cresc_start, cresc_end) to (1, 127)
    // whenever either is <= 0 before opening the Process Data dialog.
    let mut eff = params.clone();
    if eff.cresc_start <= 0 || eff.cresc_end <= 0 {
        eff.cresc_start = 1;
        eff.cresc_end = 127;
    }
    snapshot_undo(img, slot);
    process_in_session(img, slot, &eff, &mut 0, ids);
    mark_name_occupied(img, slot, b"*Process");
    if eff.en_groove {
        let range = if eff.en_range {
            let s = (eff.range_start as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32;
            let e = (eff.range_end as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32;
            Some((s, e))
        } else {
            None
        };
        groove_track_range_tracking(img, slot, eff.groove, range, false, eff.quantize_mode, ids);
    }
    true
}

/// `Normalize` (`C:0x19f0e(slot, against)`): bakes track header parameters
/// (`CHANNEL`, `TRANSPOSE`, `VELOCITY`, `COMPRESS`, `KEY RANGE`, `DELAY`) into
/// the track's events and resets those header fields.
///
/// - When `against == None` (standalone `Normalize`, `D1w = -2`): takes an undo
///   snapshot (`C:0x1e4cc`), bakes all active parameters, preserves `hdr[3]`
///   (channel), clears `hdr[5..=7]`, `hdr[9..=10]`, `hdr[0x10..=0x11]`, and
///   renames `*`-prefixed tracks to `"*Normal "`.
/// - When `against == Some(other)` (pre-merge normalize, `D1w >= 0`): skips undo
///   and rename, clears any parameter enable flag where `slot` and `other` have
///   identical header values, and clears `hdr[3] &= 0xE0` when channel differed.
pub fn normalize_track(img: &mut SonImage, slot: u16, against: Option<u16>) -> bool {
    normalize_tracking(img, slot, against, &mut Vec::new())
}

pub(crate) fn normalize_tracking(
    img: &mut SonImage, slot: u16, against: Option<u16>, ids: &mut Vec<usize>,
) -> bool {
    let Some(mut params) = ProcessDataParams::from_track(img, slot) else {
        return false;
    };
    let port_flags = img.track(slot).map_or(0, |t| t.header[0x03] & 0xE0);
    let ch_raw = img.track(slot).map_or(0, |t| t.header[0x03] & 0x1F);

    if against.is_none() {
        snapshot_undo(img, slot);
    }

    params.en_channel = ch_raw != 0;
    params.en_transpose = true;
    params.en_velocity = true;
    params.en_compress = true;
    params.en_key_range = params.key_highest != 0;
    params.en_delay = true;
    params.en_quantize = false;

    if let Some(other) = against {
        if let (Some(t1), Some(t2)) = (img.track(slot), img.track(other)) {
            if t1.header[0x03] == t2.header[0x03] {
                params.en_channel = false;
            }
            if t1.header[0x05] == t2.header[0x05] {
                params.en_transpose = false;
            }
            if t1.header[0x06] == t2.header[0x06] {
                params.en_velocity = false;
            }
            if t1.header[0x07] == t2.header[0x07] {
                params.en_compress = false;
            }
            if t1.header[0x10..0x12] == t2.header[0x10..0x12] {
                params.en_delay = false;
            }
        }
    }

    // Track auto-disabled enables mirror C:0x2ed00 mutating its stack struct!
    let eff_ch = params.en_channel && params.channel > 0;
    let eff_tr = params.en_transpose && params.transpose != 0;
    let eff_vel = params.en_velocity && params.velocity_off != 0;
    let eff_comp = params.en_compress && params.compress != 0;
    let eff_delay = params.en_delay && params.delay != 0;

    let ran = process_in_session(img, slot, &params, &mut 0, ids);
    if let Some(t) = img.track_mut(slot) {
        if ran {
            if eff_ch && against.is_some() {
                t.header[0x03] = port_flags;
            }
            if eff_tr {
                t.header[0x05] = 0;
            }
            if eff_vel {
                t.header[0x06] = 0;
            }
            if eff_comp {
                t.header[0x07] = 0;
            }
            if eff_delay {
                t.header[0x10] = 0;
                t.header[0x11] = 0;
            }
        } else {
            // Even when 0-event track returns early from 0x2ed00, 0x19f0e still resets
            // header fields whose enable flags remained non-zero.
            if params.en_channel && against.is_some() {
                t.header[0x03] = port_flags;
            }
            if params.en_transpose {
                t.header[0x05] = 0;
            }
            if params.en_velocity {
                t.header[0x06] = 0;
            }
            if params.en_compress {
                t.header[0x07] = 0;
            }
            if params.en_delay {
                t.header[0x10] = 0;
                t.header[0x11] = 0;
            }
        }
        // LOWEST/HIGHEST are cleared unconditionally (C:0x1a068..0x1a07a).
        t.header[0x09] = 0;
        t.header[0x0A] = 0;
    }

    if against.is_none() {
        mark_name_occupied(img, slot, b"*Normal ");
    }
    true
}

// ── Process Note Attributes (C:0x3afec -> C:0x3b092) ─────────────────────────

/// Filter mode for `Process Note Attributes` (`C:0x4bf42`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum AttrFilterMode {
    #[default]
    All = 0,
    Equal = 1,
    Inside = 2,
    Outside = 3,
}

/// Parameters for `Process Note Attributes` (`C:0x4bf42`, 62 bytes).
///
/// Each of the 10 score note-attribute fields is `Option<...>` where `None`
/// means disabled (`enable == 0`) and `Some(v)` means enabled (`enable == 1`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase", default))]
pub struct NoteAttrParams {
    // ── Filters ──────────────────────────────────────────────────────────
    pub channel_equal: Option<u8>,
    pub pitch_mode: AttrFilterMode,
    pub pitch_lo: u8,
    pub pitch_hi: u8,
    pub pitch_any_octave: bool,
    pub velocity_mode: AttrFilterMode,
    pub velocity_lo: u8,
    pub velocity_hi: u8,
    pub position_mode: AttrFilterMode,
    /// Relative to Bar 1 (`0x1E00` added internally).
    pub position_start: i32,
    /// Relative to Bar 1 (`0x1E00` added internally).
    pub position_end: i32,
    pub length_mode: AttrFilterMode,
    pub length_lo: i32,
    pub length_hi: i32,

    // ── 10 Note Extension Attributes (`A4[0..=4]`) ───────────────────────
    /// Attr #1 (`+0x05`, `-2..=2`): enharmonic/accidental offset (`A4[0]` bits `2..0`).
    pub attr1_enharmonic: Option<i8>,
    /// Attr #2 (`+0x06`, `0` or `8`): flag (`A4[0]` bit `3`).
    pub attr2_flag: Option<u8>,
    /// Attr #3 (`+0x07`, `0, 0x20, 0x40, 0x60`): 2-bit mode (`A4[4]` bits `6..5`).
    pub attr3_mode: Option<u8>,
    /// Attr #4 (`+0x08`, `-16..=15`): graphic offset (`A4[4]` bits `4..0`).
    pub attr4_offset: Option<i8>,
    /// Attr #5 (`+0x09`, `0` or `0x10`): flag (`A4[1]` bit `4`).
    pub attr5_flag: Option<u8>,
    /// Attr #6 (`+0x0a`, `0, 0x20, 0x40`): auto / up / down (`A4[1]` bits `6..5`).
    pub attr6_dir: Option<u8>,
    /// Attr #7 (`+0x0b`, `0, 4, 8, 0x0c`): auto / up / down / hide (`A4[3]` bits `3..2`).
    pub attr7_stem: Option<u8>,
    /// Attr #8 (`+0x0c`, `0..=13`): score glyph (`A4[1]` bits `3..0`).
    pub attr8_glyph: Option<u8>,
    /// Attr #9 (`+0x0d`, adjusted `0..=2`, raw dialog `0xF9..=0xFB`): score glyph (`A4[2]` bits `5..4`).
    pub attr9_glyph: Option<u8>,
    /// Attr #10 (`+0x0e`, adjusted `0..=10`, raw dialog `0xC7..=0xD1`): score glyph (`A4[2]` bits `3..0`).
    pub attr10_glyph: Option<u8>,
}

impl Default for NoteAttrParams {
    fn default() -> Self {
        NoteAttrParams {
            channel_equal: None,
            pitch_mode: AttrFilterMode::All,
            pitch_lo: 0x3C,
            pitch_hi: 0x7E,
            pitch_any_octave: false,
            velocity_mode: AttrFilterMode::All,
            velocity_lo: 1,
            velocity_hi: 0x7F,
            position_mode: AttrFilterMode::All,
            position_start: 0,
            position_end: 0,
            length_mode: AttrFilterMode::All,
            length_lo: 0,
            length_hi: 0x30,
            attr1_enharmonic: None,
            attr2_flag: None,
            attr3_mode: None,
            attr4_offset: None,
            attr5_flag: None,
            attr6_dir: None,
            attr7_stem: None,
            attr8_glyph: None,
            attr9_glyph: None,
            attr10_glyph: None,
        }
    }
}

/// `Functions -> Process Note Attributes` (`C:0x3b092`).
///
/// Modifies (or creates/deletes) the 6-byte note-attribute extension record
/// (`D2 = 6`) on every note-on matching all enabled filters. Matches 3.21's exact
/// side effects: **no** undo snapshot, **no** track rename, **no** sort — only
/// compaction of deleted all-zero single extension records (`trap #8 0x22`).
pub fn process_note_attributes(img: &mut SonImage, slot: u16, params: &NoteAttrParams) -> bool {
    let Some(t) = img.track_mut(slot) else {
        return false;
    };
    if t.events.is_empty() {
        return false;
    }

    // D4b: true if any enabled attribute writes a non-zero value.
    let any_nonzero = params.attr1_enharmonic.is_some_and(|v| v != 0)
        || params.attr2_flag.is_some_and(|v| v != 0)
        || params.attr3_mode.is_some_and(|v| v != 0)
        || params.attr4_offset.is_some_and(|v| v != 0)
        || params.attr5_flag.is_some_and(|v| v != 0)
        || params.attr6_dir.is_some_and(|v| v != 0)
        || params.attr7_stem.is_some_and(|v| v != 0)
        || params.attr8_glyph.is_some_and(|v| v != 0)
        || params.attr9_glyph.is_some_and(|v| v != 0)
        || params.attr10_glyph.is_some_and(|v| v != 0);

    let pos_start_raw = params.position_start.wrapping_add(TICK_ORIGIN as i32);
    let pos_end_raw = params.position_end.wrapping_add(TICK_ORIGIN as i32);
    let (pos_lo, limit_tick, pos_outside) = match params.position_mode {
        AttrFilterMode::All => (0i32, 0x000F_FFFFi32, false),
        AttrFilterMode::Equal => (pos_start_raw, pos_start_raw.wrapping_add(1), false),
        AttrFilterMode::Inside => (pos_start_raw, pos_end_raw, false),
        AttrFilterMode::Outside => (pos_start_raw, 0x000F_FFFFi32, true),
    };

    let enc_attr1 = params.attr1_enharmonic.map(|v| if v == 0 { 0 } else { (v.wrapping_add(3)) as u8 });
    let enc_attr4 = params.attr4_offset.map(|v| if v == 0 { 0 } else { (v.wrapping_add(0x10)) as u8 });
    let enc_attr9 = params.attr9_glyph.map(|v| v.wrapping_shl(4));

    for i in 0..t.events.len() {
        let tick = t.events[i].position() as i32;
        if tick >= limit_tick {
            break;
        }
        if !t.events[i].is_note_on() {
            continue;
        }

        // Position filter.
        if pos_outside {
            if tick >= pos_lo && tick < pos_end_raw {
                continue;
            }
        } else if tick < pos_lo {
            continue;
        }

        // Channel filter.
        if let Some(ch) = params.channel_equal {
            if t.events[i].channel() != ch {
                continue;
            }
        }

        // Velocity filter.
        let vel = t.events[i].data2();
        let vel_ok = match params.velocity_mode {
            AttrFilterMode::All => true,
            AttrFilterMode::Equal => vel == params.velocity_lo,
            AttrFilterMode::Inside => vel >= params.velocity_lo && vel <= params.velocity_hi,
            AttrFilterMode::Outside => vel < params.velocity_lo || vel > params.velocity_hi,
        };
        if !vel_ok {
            continue;
        }

        // Pitch filter.
        let pitch = t.events[i].data1();
        let pitch_ok = match params.pitch_mode {
            AttrFilterMode::All => true,
            AttrFilterMode::Equal => {
                if params.pitch_any_octave {
                    pitch % 12 == params.pitch_lo % 12
                } else {
                    pitch == params.pitch_lo
                }
            }
            AttrFilterMode::Inside => pitch >= params.pitch_lo && pitch <= params.pitch_hi,
            AttrFilterMode::Outside => pitch < params.pitch_lo || pitch > params.pitch_hi,
        };
        if !pitch_ok {
            continue;
        }

        // Length filter (C:0x3b28a..0x3b306: orphan note-on leaves D3 = tick!).
        if params.length_mode != AttrFilterMode::All {
            let len = match note_off_of(&t.events, i) {
                Some(off) => t.events[off].position() as i32 - tick,
                None => tick,
            };
            let len_ok = match params.length_mode {
                AttrFilterMode::All => true,
                AttrFilterMode::Equal => len == params.length_lo,
                AttrFilterMode::Inside => len >= params.length_lo && len <= params.length_hi,
                AttrFilterMode::Outside => len < params.length_lo || len > params.length_hi,
            };
            if !len_ok {
                continue;
            }
        }

        // Allocate or unpack extension record 0.
        let (mut payload, count) = if t.events[i].ext.is_empty() {
            if !any_nonzero {
                continue;
            }
            ([0u8; 6], 6u8)
        } else {
            let (p, c) = t.events[i].ext_payload(0);
            (p, if c == 0 { 1 } else { c })
        };

        if let Some(v) = enc_attr1 {
            payload[0] = (payload[0] & !0x07) | (v & 0x07);
        }
        if let Some(v) = params.attr2_flag {
            payload[0] = (payload[0] & !0x08) | (v & 0x08);
        }
        if let Some(v) = params.attr3_mode {
            payload[4] = (payload[4] & !0x60) | (v & 0x60);
        }
        if let Some(v) = enc_attr4 {
            payload[4] = (payload[4] & !0x1F) | (v & 0x1F);
        }
        if let Some(v) = params.attr5_flag {
            payload[1] = (payload[1] & !0x10) | (v & 0x10);
        }
        if let Some(v) = params.attr6_dir {
            payload[1] = (payload[1] & !0x60) | (v & 0x60);
        }
        if let Some(v) = params.attr7_stem {
            payload[3] = (payload[3] & !0x0C) | (v & 0x0C);
        }
        if let Some(v) = params.attr8_glyph {
            payload[1] = (payload[1] & !0x0F) | (v & 0x0F);
        }
        if let Some(v) = enc_attr9 {
            payload[2] = (payload[2] & !0x30) | (v & 0x30);
        }
        if let Some(v) = params.attr10_glyph {
            payload[2] = (payload[2] & !0x0F) | (v & 0x0F);
        }

        // Delete single all-zero extension when clearing (D4b == 0 && ext.len() == 1).
        let all_zero = payload.iter().all(|&b| b == 0);
        if !any_nonzero && all_zero && t.events[i].ext.len() == 1 {
            t.events[i].ext.clear();
        } else {
            let packed = Event::pack_ext(payload, count);
            if t.events[i].ext.is_empty() {
                t.events[i].ext.push(packed);
            } else {
                t.events[i].ext[0] = packed;
            }
        }
    }

    true
}
