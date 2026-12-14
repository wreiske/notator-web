//! Real-Time MIDI Recording, Punch-In/Out, Autodrop, Cycle Overdub/Replace,
//! Live MIDI Thru Processing, and Step-Time Input matching Notator SL 3.21.
//!
//! All record layouts, post-record pipeline stages, boundary note-closing
//! rules, and step-advance formulas follow `NOTATOR.PRG` (`N:`) and
//! `CREATOR.RSC` (`C:`).

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

mod buffer;
pub mod faders;
mod realtime;

pub use buffer::{RecordingBuffer, BUFFER_LIMIT};

use crate::edit::{P_AUTODROP, P_COUNT_IN, P_CYCLE, P_LEFT_LOCATOR, P_RIGHT_LOCATOR};
use crate::functions::{commit_track_unmarked, mark_name, place_loop_marker, resort, undo_track};
use crate::image::*;
use crate::options::{InputHandling, InputPortConfig, ThruMode};
use crate::quantize::{
    groove_track_range_tracking, quantize_track_tracking, QuantizeMode, H_GROOVE, H_QUANTIZE,
    QUANTIZE_OFF,
};
use crate::song::TrackParams;
use crate::view::shift_key;

/// Bar-1 anticipation snap window (`C:0x30a46`: `0x1DDD..=0x1DFF -> 0x1E00`).
pub const BAR1_SNAP_MIN_TICK: u32 = TICK_ORIGIN - 35; // 0x1DDD
/// Maximum valid event position written by recording / step input (`C:0x1fbe4`).
pub const MAX_EVENT_TICK: u32 = 0x000F_FFF0;

/// Result of the foreground Cycle check, for a scheduler that may
/// already be playing the take while its timing changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum CycleUpdate {
    None = 0,
    /// Keep the next event time latched and read subsequent events again.
    Retime = 1,
    /// Slot 1 was marked dirty. Release its held notes and re-locate it.
    Relocate = 2,
}
/// Minimum Cycle span in file ticks (`N:0x15eb8`: `(right - left) > 0xA0`).
pub const MIN_CYCLE_SPAN_TICKS: u32 = 0xA1;
/// Display Format grid table (`C:0x43690`, indexed by `hdr 0x20`).
pub const DISPLAY_GRID_TABLE: [u16; 12] = [192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 1, 1];

/// Track header rename marks (`C:0x43af2`, `C:0x46731..0x4674a`).
const MARK_OK: &[u8; 8] = b"** OK **";
const MARK_PUNCHED: &[u8; 8] = b"*PUNCHED";
const MARK_DUBBED: &[u8; 8] = b"*DUBBED ";
/// `C:0x43af2`: `"*UNDO*\0"` (6 chars + NUL, copied via 8-byte name slot).
const MARK_UNDO_REC: &[u8; 8] = b"*UNDO*\0\0";

/// Display grid length in file ticks (`C:0x438a6` / `C:0x15934..0x1594e`).
///
/// Only entries `0..=9` double in `1/1536` mode; entries `10` and `11` (`1`, `1`)
/// stay `1` file tick in both `1/768` and `1/1536` modes.
pub fn display_grid_ticks(img: &SonImage) -> u32 {
    let idx = (img.param_u16(0x020) as usize).min(DISPLAY_GRID_TABLE.len() - 1);
    let base = DISPLAY_GRID_TABLE[idx] as u32;
    if idx <= 9 && img.ticks_per_quarter() > 192 {
        base * 2
    } else {
        base
    }
}

/// Notator SL 3.21 recording modes (`*0x4b190` / `*0x4b1a4`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum RecordMode {
    /// Left-click `RECORD` / `'*'` (`*0x4b190 == 1`): moves old track to Slot 2 Undo & replaces.
    FreshOrReplace,
    /// Right-click `RECORD` / `'r'` / `DROP` while playing (`*0x4b190 == 2`): merges new take with existing track.
    Overdub,
    /// `PUNCH` armed (`*0x4b1a4 == 1`) + `DROP` or `AUTODROP`: replaces events inside punch window(s).
    PunchReplace,
    /// Shift + `RECORD` (`*0x4b190 == 4`): records into Tempo / Reference track `Slot 5`.
    TempoTrack,
}

/// Incoming raw MIDI message with timestamp in absolute file ticks (`0x1E00` origin).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct IncomingMidi {
    /// Input port `0..=2` (0 = ST MIDI IN, 1 = Unitor In 2, 2 = Unitor In 3).
    pub input_port: u8,
    /// Absolute file tick (`0x1E00` origin, already doubled if `1/1536` mode).
    pub tick: u32,
    /// Raw MIDI bytes (2- or 3-byte channel message, or `0xF0..0xF7` SysEx).
    pub bytes: Vec<u8>,
}

/// Transformed MIDI output event produced by live MIDI Thru (`N:0x149dc`) or
/// boundary note-closing (`N:0x145ca`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ThruOutput {
    /// Output port `0..=5` (Ports A..F).
    pub port: u8,
    /// MIDI message bytes ready to transmit.
    pub bytes: Vec<u8>,
}

/// Control intercept detected on live MIDI input (`N:0x14686..0x14744`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum ControlAction {
    /// Drop Control CC intercepted (`N:0x1a0d0`): value != 0 triggers punch/drop toggle.
    DropControl { value: u8 },
    /// Key Remote note intercepted in `[low, high)` (`N:0x1a0cc..0x1a0ce`).
    KeyRemote { note: u8 },
    /// Eat both explicit Note Off and Note On with velocity zero.
    KeyRelease { note: u8 },
}

/// Result of processing one incoming MIDI message through [`LiveThruProcessor`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ThruProcessResult {
    /// True if the event passed input filters and was NOT intercepted as a remote control.
    pub recordable: bool,
    /// The running take just replaced the unplayed tail of its previous pass.
    pub cycle_cut: bool,
    /// Number of notes carried across the cut and closed in the saved take.
    pub cycle_releases: usize,
    /// Live MIDI Thru output to send (if Thru is active and filters pass).
    pub thru: Option<ThruOutput>,
    /// TransCOPY and automatic releases, in send order after the first output.
    pub extra_thru: Vec<ThruOutput>,
    /// Input bytes for MIDI In and Step Input, before any track parameters.
    /// None when neither live Transform slot is in use.
    pub transformed: Option<Vec<Vec<u8>>>,
    /// Intercepted Drop CC or Key Remote action (if configured and matched).
    pub control: Option<ControlAction>,
}

/// Stored Left/Right locator pair (`hdr 0x388` / `hdr 0x3B0`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct LocatorPair {
    pub left_stored: u32,
    pub right_stored: u32,
    /// `0x10` in `1/768` mode, `0x20` in `1/1536` mode (`N:0x1a286`).
    pub preroll: u32,
}

impl LocatorPair {
    pub fn from_image(img: &SonImage) -> Self {
        let sc = (img.ticks_per_quarter() / 192).max(1);
        Self {
            left_stored: img.param_u32(P_LEFT_LOCATOR),
            right_stored: img.param_u32(P_RIGHT_LOCATOR),
            preroll: 0x10 * sc,
        }
    }

    /// True if `CYCLE` wraps at `raw_tick` (`N:0x15eb6`: `tick == right && right - left > 0xA0`).
    pub fn cycle_wraps(&self, raw_tick: u32) -> bool {
        raw_tick == self.right_stored
            && self.right_stored.saturating_sub(self.left_stored) >= MIN_CYCLE_SPAN_TICKS
    }
}

// ── 1. 6-Byte Record Packing / Unpacking (`N:0x18c74`, `N:0x18b8c`) ─────────

/// Pack raw MIDI bytes into a Notator SL 3.21 [`Event`] (`N:0x18c74`, `N:0x18b8c`).
///
/// Channel messages (`0x80..=0xEF`) pack into one 6-byte lead record with
/// `quant_mem = 0x10` (undisplaced). SysEx (`0xF0 ... [0xF7]`) packs payload
/// bytes (stripping leading `0xF0` and trailing `0xF7`) into lead `(data1, data2)`
/// plus 6-byte extension records with 3-bit count across `ext[1].7`, `ext[4].7`,
/// `ext[5].7`.
pub fn pack_midi_to_event(bytes: &[u8], raw_tick: u32) -> Option<Event> {
    let status = *bytes.first()?;
    let tick = raw_tick.min(MAX_EVENT_TICK);
    match status & 0xF0 {
        0x80 | 0x90 | 0xA0 | 0xB0 | 0xE0 => {
            if bytes.len() < 3 {
                return None;
            }
            Some(Event::new(
                status >> 4,
                bytes[1] & 0x7F,
                tick,
                bytes[2] & 0x7F,
                status & 0x0F,
                0x10,
            ))
        }
        0xC0 | 0xD0 => {
            if bytes.len() < 2 {
                return None;
            }
            Some(Event::new(
                status >> 4,
                bytes[1] & 0x7F,
                tick,
                0,
                status & 0x0F,
                0x10,
            ))
        }
        0xF0 if status == 0xF0 => {
            let mut payload = &bytes[1..];
            if payload.last() == Some(&0xF7) {
                payload = &payload[..payload.len() - 1];
            }
            // `N:0x181e0..0x18284`: MIDI IN ISR requires >= 2 payload bytes
            // before emitting a SysEx lead record; 0- and 1-byte SysEx are dropped.
            if payload.len() < 2 {
                return None;
            }
            let b1 = payload[0] & 0x7F;
            let b2 = payload[1] & 0x7F;
            let mut ev = Event::new(0x0F, b1, tick, b2, 0, 0x10);
            if payload.len() > 2 {
                let chunks: Vec<&[u8]> = payload[2..].chunks(6).collect();
                let last_idx = chunks.len() - 1;
                for (ci, chunk) in chunks.into_iter().enumerate() {
                    let count = chunk.len() as u8; // 1..=6
                    let mut rec = [0u8; RECORD_LEN];
                    for (j, &b) in chunk.iter().enumerate() {
                        rec[j] = b & 0x7F;
                    }
                    rec[0] |= 0x80;
                    if count & 4 != 0 {
                        rec[1] |= 0x80;
                    }
                    // `N:0x18b9c` / `N:0x18bbe`: Notator sets bit 7 of byte 3 on the final
                    // SysEx extension record (`bset.b #7, (3, A1)`).
                    if ci == last_idx {
                        rec[3] |= 0x80;
                    }
                    if count & 2 != 0 {
                        rec[4] |= 0x80;
                    }
                    if count & 1 != 0 {
                        rec[5] |= 0x80;
                    }
                    ev.ext.push(rec);
                }
            }
            Some(ev)
        }
        _ => None,
    }
}

/// Unpack a channel or SysEx [`Event`] back into raw MIDI bytes (appending `0xF7`
/// for SysEx, matching `N:0x14832..0x14910`).
pub fn unpack_event_to_midi(ev: &Event) -> Option<Vec<u8>> {
    let ch = ev.channel() & 0x0F;
    match ev.status() {
        s @ (0x8 | 0x9 | 0xA | 0xB | 0xE) => Some(vec![(s << 4) | ch, ev.data1(), ev.data2()]),
        s @ (0xC | 0xD) => Some(vec![(s << 4) | ch, ev.data1()]),
        0xF => {
            // `N:0x1485e`: unconditionally emits lead `data1` and `data2` (7-bit),
            // and masks every extension byte with `and.w #0x7f` (`N:0x14904`, stripping
            // the final-record marker `ext[3] & 0x80` set by `N:0x18b9c`).
            let mut out = vec![0xF0, ev.data1() & 0x7F, ev.data2() & 0x7F];
            for i in 0..ev.ext.len() {
                let (payload, count) = ev.ext_payload(i);
                let n = if count == 0 || count > 6 { 6 } else { count as usize };
                for &b in &payload[..n] {
                    out.push(b & 0x7F);
                }
            }
            if out.last() != Some(&0xF7) {
                out.push(0xF7);
            }
            Some(out)
        }
        _ => None,
    }
}

/// Velocity shaping matching `N:0x14b42` (`COMPRESS` + `VELOCITY`, clamped `1..=127`).
fn shape_velocity(velocity: u8, compress: i8, add: i8) -> u8 {
    let v = velocity as i32;
    let v = match compress {
        0 => v,
        4 => 64,
        c @ 1..=5 => (v >> c) + [0, 0x20, 0x30, 0x38, 0x3C, 0x3E][c as usize],
        c @ -3..=-1 => (v << -c) - [0, 0x40, 0xC0, 0xFF][-c as usize],
        _ => v,
    };
    (v + add as i32).clamp(1, 127) as u8
}

// ── 2. Live MIDI Input & Thru Processor (`N:0x17a28`, `N:0x149dc`) ──────────

fn empty_model(img: &SonImage) -> Option<&TrackBlock> {
    // SonImage::track(0) intentionally returns None for unallocated tracks.
    let template = img.blocks.first()?;
    match &template.data {
        BlockData::Track(t) if template.slot == SLOT_EMPTY => Some(t),
        _ => None,
    }
}

/// Real-time MIDI Input Filter, Channelizer, and Voice `0x43` MIDI Thru engine.
#[derive(Debug, Clone)]
pub struct LiveThruProcessor {
    pub input_handling: InputHandling,
    pub thru_mode: ThruMode,
    pub track_params: TrackParams,
    pub arrange_transpose: i8,
    pub arrange_transpose_off_mask: u16,
    /// Optional host override outside Cycle. The original's cycle layer number
    /// is applied separately by RecordSession, after input filtering.
    pub channelize: bool,
    /// `N:0x1a0d0`: optional Drop Control CC intercepted on voice `0x43`.
    pub drop_control_cc: Option<u8>,
    /// `[N:0x1a0cc, N:0x1a0ce)`: optional Key Remote pitch range intercepted on voice `0x43`.
    pub key_remote_range: Option<(u8, u8)>,
    /// Active live notes per 0-based stored channel (`128-bit` bitmap per channel).
    pub active_live_notes: [u128; 16],
    live_sets: [[Option<realtime::Stage>; 2]; 3],
    /// N:181e8 / N:18c74 leave the previous data byte in the input buffer
    /// for program changes and channel pressure. This is per input, not channel.
    pub(crate) live_latch: [u8; 3],
}

impl LiveThruProcessor {
    pub fn from_image_and_track(img: &SonImage, slot: u16) -> Self {
        let input_handling = InputHandling::from_image(img).unwrap_or_else(|| InputHandling {
            ports: [InputPortConfig::default(); 3],
            sysex_thru: img.param_u8(crate::options::P_SYSEX_THRU) != 0,
            thru_mode_byte: img.param_u8(crate::options::P_SYSEX_THRU),
        });
        let thru_mode = ThruMode::from_byte(img.param_u8(crate::options::P_SYSEX_THRU));
        let track_params = img.track(slot).or_else(|| empty_model(img))
            .map(|t| t.params()).unwrap_or_default();
        let remote = img.param_u8(crate::options::P_OPTION_FLAGS) & 0x80 != 0;
        let base = img.param_u8(0x373);
        let off_mask = crate::options::arrange_transpose_disabled_mask(img, track_params.port);
        Self {
            input_handling,
            thru_mode,
            track_params,
            arrange_transpose: 0,
            arrange_transpose_off_mask: off_mask,
            channelize: false,
            drop_control_cc: remote.then(|| img.param_u8(0x374)),
            key_remote_range: remote.then(|| (base, base.saturating_add(11))),
            active_live_notes: [0; 16],
            live_sets: input_handling.ports.map(|port| realtime::Stage::pair(img, port)),
            live_latch: [0; 3],
        }
    }

    /// First-result compatibility API. For live TransCOPY or automatic
    /// note-offs use process_group to retain every generated event.
    pub fn process_incoming(
        &mut self,
        msg: &IncomingMidi,
    ) -> (Option<Event>, Option<ThruOutput>, Option<ControlAction>) {
        let (events, result) = self.process_group(msg);
        (events.into_iter().next(), result.thru, result.control)
    }

    /// One incoming wire message can write multiple records. Preserve the
    /// queue order through Key Remote, Channelize, both Thru paths and Rec.
    pub fn process_group(&mut self, msg: &IncomingMidi) -> (Vec<Event>, ThruProcessResult) {
        let mut result = ThruProcessResult::default();
        let mut events = Vec::new();
        let Some(mut primary) = pack_midi_to_event(&msg.bytes, msg.tick) else {
            return (events, result);
        };
        let port = msg.input_port as usize;
        // A masked status never opens the receiver for its data bytes
        // (N:183a4..183d0). A later channel-mode CC rejection is different.
        let cfg = self.input_handling.ports.get(port).copied().unwrap_or_default();
        if cfg.blocks_status(msg.bytes[0]) {
            return (events, result);
        }
        if let Some(latch) = self.live_latch.get_mut(port) {
            match primary.status() {
                12 | 13 => primary.set_data2(*latch),
                8..=11 | 14 => *latch = primary.data2(),
                15 => {
                    // N:18244..18284 reuses the input buffer after the
                    // first two bytes, then every six. A one-byte tail
                    // leaves its previous second byte in place. Transform
                    // can turn that value into an audible controller.
                    *latch = (0..primary.ext.len())
                        .rev()
                        .find_map(|i| {
                            let (data, count) = primary.ext_payload(i);
                            (count >= 2).then_some(data[1])
                        })
                        .unwrap_or_else(|| primary.data2());
                }
                _ => {}
            }
        }
        // N:1837c filters the wire status once, before the first set.
        if cfg.drops_midi(msg.bytes[0], primary.data1()) {
            return (events, result);
        }
        let mut extra = Vec::new();
        let mut keep = true;
        if primary.status() < 15 {
            if let Some(pair) = self.live_sets.get(port) {
                for stage in pair.iter().flatten() {
                    result.transformed.get_or_insert_with(Vec::new);
                    if !stage.apply(&mut primary, &mut extra) {
                        keep = false;
                        break;
                    }
                }
            }
        }
        for ev in keep.then_some(primary).into_iter().chain(extra) {
            let input = result.transformed.as_ref().and_then(|_| unpack_event_to_midi(&ev));
            let (record, output, control) = self.process_filtered(ev, &msg.bytes);
            if let Some(ev) = record {
                if let (Some(input), Some(ref mut list)) = (input, &mut result.transformed) {
                    list.push(input);
                }
                events.push(ev);
            }
            if let Some(output) = output {
                if result.thru.is_some() {
                    result.extra_thru.push(output);
                } else {
                    result.thru = Some(output);
                }
            }
            result.control = result.control.or(control);
        }
        result.recordable = !events.is_empty();
        (events, result)
    }

    fn process_filtered(
        &mut self,
        mut ev: Event,
        raw: &[u8],
    ) -> (Option<Event>, Option<ThruOutput>, Option<ControlAction>) {
        if ev.status() < 8 {
            return (Some(ev), None, None);
        }
        let status = (ev.status() << 4) | ev.channel();
        let data1 = ev.data1();
        let data2 = ev.data2();

        // 2. Voice 0x43 Key Remote & Drop Control CC intercept (`N:0x14686..0x14744`).
        if (status & 0xF0) == 0xB0 {
            if let Some(drop_cc) = self.drop_control_cc {
                if (data1 & 0x7F) == drop_cc {
                    return (None, None, Some(ControlAction::DropControl { value: data2 & 0x7F }));
                }
            }
        }
        if matches!(status & 0xF0, 0x80 | 0x90) {
            if let Some((lo, hi)) = self.key_remote_range {
                let note = data1 & 0x7F;
                if note >= lo && note < hi {
                    let act = if (status & 0xF0) == 0x90 && (data2 & 0x7F) > 0 {
                        Some(ControlAction::KeyRemote { note })
                    } else {
                        Some(ControlAction::KeyRelease { note })
                    };
                    return (None, None, act);
                }
            }
        }

        let p = &self.track_params;
        let is_sysex = status == 0xF0;

        // 3. Channelize on record (`N:0x14746..0x14775`): rewrites byte[5] low nibble in Slot 1.
        if !is_sysex && self.channelize && p.channel != 0 {
            let forced = p.channel.wrapping_sub(1) & 0x0F;
            ev.set_channel(forced);
        }

        // Update active live note bitmap (untransposed stored pitch + stored channel).
        if matches!(status & 0xF0, 0x80 | 0x90) {
            let note = (data1 & 0x7F) as usize;
            let ch = (ev.channel() & 0x0F) as usize;
            if (status & 0xF0) == 0x90 && (data2 & 0x7F) > 0 {
                self.active_live_notes[ch] |= 1u128 << note;
            } else {
                self.active_live_notes[ch] &= !(1u128 << note);
            }
        }

        // 4. Compute live MIDI Thru output (`N:0x149dc` -> `N:0x1464c`).
        let thru = self.compute_thru(raw, status, data1, data2);
        (Some(ev), thru, None)
    }

    fn compute_thru(&self, raw: &[u8], status: u8, data1: u8, data2: u8) -> Option<ThruOutput> {
        let p = &self.track_params;
        let port = p.port.min(5);
        let filtered = |bit: u8| (p.event_filter >> bit) & 1 != 0;

        if status == 0xF0 {
            if !self.thru_mode.passes_sysex() || filtered(7) {
                return None;
            }
            return Some(ThruOutput {
                port,
                bytes: raw.to_vec(),
            });
        }

        let in_ch = status & 0x0F;
        let out_ch = if p.channel != 0 {
            let forced = p.channel.wrapping_sub(1) & 0x0F;
            if p.channel_filter && in_ch != forced {
                return None;
            }
            forced
        } else {
            in_ch
        };

        // 3-state MIDI Thru / Auto-Off (`N:0x14776..0x14783`).
        if !self.thru_mode.passes_channel(out_ch) {
            return None;
        }

        let in_range = |key: u8| p.highest_note == 0 || (p.lowest_note..=p.highest_note).contains(&key);
        let allow_arr_trans = (self.arrange_transpose_off_mask >> out_ch) & 1 == 0;

        match status & 0xF0 {
            0x90 if (data2 & 0x7F) > 0 => {
                let k = data1 & 0x7F;
                if filtered(1) || k == 0 || k == 127 || !in_range(k) {
                    return None;
                }
                let mut key = shift_key(k, p.transpose);
                if allow_arr_trans && self.arrange_transpose != 0 {
                    key = shift_key(key, self.arrange_transpose);
                }
                let vel = shape_velocity(data2 & 0x7F, p.compress, p.velocity);
                Some(ThruOutput {
                    port,
                    bytes: vec![0x90 | out_ch, key, vel],
                })
            }
            0x80 | 0x90 => {
                let k = data1 & 0x7F;
                if filtered(1) || k == 0 || k == 127 || !in_range(k) {
                    return None;
                }
                let mut key = shift_key(k, p.transpose);
                if allow_arr_trans && self.arrange_transpose != 0 {
                    key = shift_key(key, self.arrange_transpose);
                }
                let out_st = if (status & 0xF0) == 0x80 {
                    0x80 | out_ch
                } else {
                    0x90 | out_ch
                };
                Some(ThruOutput {
                    port,
                    bytes: vec![out_st, key, if (status & 0xF0) == 0x80 { data2 & 0x7F } else { 0 }],
                })
            }
            0xA0 => {
                let k = data1 & 0x7F;
                if filtered(2) || !in_range(k) {
                    return None;
                }
                // PolyAT ALWAYS applies Arrange transpose (`N:0x14ab6`).
                let mut key = shift_key(k, p.transpose);
                if self.arrange_transpose != 0 {
                    key = shift_key(key, self.arrange_transpose);
                }
                Some(ThruOutput {
                    port,
                    bytes: vec![0xA0 | out_ch, key, data2 & 0x7F],
                })
            }
            0xB0 => {
                if filtered(3) {
                    return None;
                }
                Some(ThruOutput {
                    port,
                    bytes: vec![0xB0 | out_ch, data1 & 0x7F, data2 & 0x7F],
                })
            }
            0xC0 => {
                if filtered(4) {
                    return None;
                }
                Some(ThruOutput {
                    port,
                    bytes: vec![0xC0 | out_ch, data1 & 0x7F],
                })
            }
            0xD0 => {
                if filtered(5) {
                    return None;
                }
                Some(ThruOutput {
                    port,
                    bytes: vec![0xD0 | out_ch, data1 & 0x7F],
                })
            }
            0xE0 => {
                if filtered(6) {
                    return None;
                }
                Some(ThruOutput {
                    port,
                    bytes: vec![0xE0 | out_ch, data1 & 0x7F, data2 & 0x7F],
                })
            }
            _ => None,
        }
    }
}

// ── 3. Recording Start Tick, Session, Punch/Cycle & Commit ──────────────────

/// Compute transport start position in raw file ticks (`C:0x17ad4`).
///
/// - When `CYCLE` (`hdr 0x328`) is ON: starts at `LeftLoc + preroll`.
/// - Else when `arrange_mode` is ON: starts at `current_raw_tick` (`>= TICK_ORIGIN`).
/// - Else: starts at `TICK_ORIGIN` (Bar 1).
/// - When `use_count_in` is true (`RECORD`, or `PLAY` when `PUNCH` is armed):
///   subtracts `hdr 0x022` (Count-In ticks, already scaled in `1/1536` mode), clamped `>= 0`.
pub fn record_start_tick(
    img: &SonImage,
    use_count_in: bool,
    arrange_mode: bool,
    current_raw_tick: u32,
) -> u32 {
    let loc = LocatorPair::from_image(img);
    let base = if img.param_u8(P_CYCLE) != 0 {
        loc.left_stored.saturating_add(loc.preroll)
    } else if arrange_mode {
        current_raw_tick.max(TICK_ORIGIN)
    } else {
        TICK_ORIGIN
    };
    if use_count_in {
        let count_in = img.param_u16(P_COUNT_IN) as i16 as i32;
        (base as i32 - count_in).max(0) as u32
    } else {
        base
    }
}

/// Summary returned by [`RecordSession::commit`].
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RecordCommitResult {
    pub target_slot: u16,
    pub recorded_events: usize,
    pub thinned_events: usize,
    pub total_track_events: usize,
    pub undo_saved: bool,
    /// Some(false) if a newer Arrange edit prevented committing the masks.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub groups_saved: Option<bool>,
}

/// One observed 3.21 service interval. No channels, notes, output data or
/// record offsets are taken from the reference machine.
#[derive(Debug, Clone)]
struct BoundaryClock {
    ticks: Vec<u32>,
    before_poll: bool,
}

/// Active real-time recording session mirroring Slot 1 + `CREATOR.RSC` commit pipeline.
#[derive(Debug, Clone)]
pub struct RecordSession {
    pub mode: RecordMode,
    /// The Functions menu setting is live program state, not song data.
    pub quantize_mode: QuantizeMode,
    last_display_position: Option<u32>,
    rewind_pending: bool,
    pub target_slot: u16,
    pub slot1_events: Vec<Event>,
    pub(crate) groups: crate::memories::LiveGroups,
    /// True while punch gate (`N:0x1a084`) is open. Always `true` for Fresh/Overdub/Tempo.
    pub punch_active: bool,
    pub autodrop: bool,
    pub cycle: bool,
    /// Cycle Overdub tags events with the current pass, modulo sixteen,
    /// when playback is forced to one output channel (N:14746..14770).
    pub cycle_layer: u8,
    /// The 3.21 defaults are Record Cycle Overdub on, Punch Cycle
    /// Overdub off (N:1663e). With Overdub off the first two-data-byte
    /// channel input after a wrap cuts the previous pass.
    pub cycle_replace: bool,
    /// Between the rewind and that cut, short channel messages remain
    /// provisional. A new pass or a normal Stop commits them instead.
    before_cut: Option<Vec<Event>>,
    boundary_clock: Option<BoundaryClock>,
    last_live_channel: u8,
    wrap_channel: u8,
    layer_mask: u16,
    /// Hosts using a pinned source track supply local ticks and expect
    /// Undo even when dropping in silence or creating a track.
    editing: bool,
    arrange_transpose: i8,
    arrange_off: u16,
    pub locators: LocatorPair,
    /// Open punch-in tick (when `punch_active` in `PunchReplace` mode).
    punch_open_tick: Option<u32>,
    /// Completed `[in_tick, out_tick)` intervals to erase on `PunchReplace` commit.
    pub punch_erased_ranges: Vec<(u32, u32)>,
    /// Untransposed `(pitch, stored_ch)` currently sounding from target track's playback voice (`N:0x19ffc`).
    pub active_playback_notes: Vec<(u8, u8)>,
    /// Untransposed `(pitch, stored_ch)` currently held live on voice `0x43`.
    pub active_live_notes: Vec<(u8, u8)>,
    /// Preserved custom 8-byte name (`DAT_0004b842`) from target track on Fresh Record.
    pub saved_custom_name: Option<[u8; 8]>,
    /// Bar-1 anticipation snap (`DAT_00043858`: `0x1DDD..=0x1DFF -> 0x1E00`).
    pub bar1_snap_enabled: bool,
    /// C:30652..30662, session word C:438b6. Opt in before committing
    /// to thin frequent non-note events on the incoming take only.
    pub thin_events: bool,
    thinned: usize,
    pub hi_res_1536: bool,
    pub arrange_mode: bool,
    /// Upper-bank tracks 17..32 are owned by the previous pattern's
    /// Arrange entry even though their events live in the next pattern.
    pub upper_bank: bool,
    pub track_port: u8,
    pub track_forced_ch: u8,
    pub track_transpose: i8,
}

impl RecordSession {
    /// Start a recording session for `target_slot` (or `SLOT_REF` for `RecordMode::TempoTrack`).
    pub fn start(img: &SonImage, mode: RecordMode, target_slot: u16) -> Self {
        let slot = if mode == RecordMode::TempoTrack {
            SLOT_REF
        } else {
            target_slot
        };
        let (saved_custom_name, track_port, track_forced_ch, track_transpose) =
            if let Some(t) = img.track(slot) {
                let mut name = [b' '; 8];
                name.copy_from_slice(&t.header[0x16..0x1E]);
                let p = t.params();
                (
                    (name[0] != b'*').then_some(name),
                    p.port.min(5),
                    p.channel,
                    p.transpose,
                )
            } else {
                let model = empty_model(img).map(|t| t.params()).unwrap_or_default();
                (None, model.port.min(5), model.channel, model.transpose)
            };
        let autodrop = img.param_u8(P_AUTODROP) != 0;
        let cycle = img.param_u8(P_CYCLE) != 0;
        let punch_active = !matches!(mode, RecordMode::PunchReplace);
        Self {
            mode,
            quantize_mode: QuantizeMode::MusicalII,
            last_display_position: None,
            rewind_pending: false,
            target_slot: slot,
            slot1_events: Vec::new(),
            groups: Default::default(),
            punch_active,
            autodrop,
            cycle,
            cycle_layer: 0,
            cycle_replace: mode == RecordMode::PunchReplace,
            before_cut: None,
            boundary_clock: None,
            last_live_channel: 0,
            wrap_channel: 0,
            layer_mask: 0,
            editing: false,
            arrange_transpose: 0,
            arrange_off: crate::options::arrange_transpose_disabled_mask(img, track_port),
            locators: LocatorPair::from_image(img),
            punch_open_tick: None,
            punch_erased_ranges: Vec::new(),
            active_playback_notes: Vec::new(),
            active_live_notes: Vec::new(),
            saved_custom_name,
            bar1_snap_enabled: true,
            thin_events: false,
            thinned: 0,
            hi_res_1536: img.ticks_per_quarter() > 192,
            arrange_mode: img.param_u8(0x324) != 0,
            upper_bank: false,
            track_port,
            track_forced_ch,
            track_transpose,
        }
    }

    /// The player anchors every event to a single recording destination.
    /// It already converted song to source time, including any continuation
    /// offset. Do not shift these events a second time on commit.
    pub fn edit_in_pattern(
        &mut self,
        cycle: bool,
        left: u32,
        release: u32,
        transpose: i8,
    ) {
        self.editing = true;
        self.arrange_mode = false;
        self.arrange_transpose = transpose;
        self.cycle = cycle && release > left;
        self.locators.left_stored = left.saturating_sub(self.locators.preroll);
        self.locators.right_stored = release;
    }

    fn sounding_key(&self, pitch: u8, channel: u8) -> u8 {
        let key = shift_key(pitch, self.track_transpose);
        if self.arrange_off & (1 << channel) == 0 {
            shift_key(key, self.arrange_transpose)
        } else {
            key
        }
    }

    /// N:14758 skips the layer rewrite when Record Cycle Overdub is
    /// unchecked. Original-channel tracks always keep the input channel.
    pub fn cycle_layers(&self) -> Option<(u8, u16)> {
        (self.cycle && !self.cycle_replace && self.track_forced_ch != 0 && self.mode != RecordMode::TempoTrack)
            .then_some((self.cycle_layer, self.layer_mask))
    }

    /// Undo consumes the current layer, even when it is empty. Selecting
    /// a specific layer leaves the current layer and all other passes alone.
    /// Never borrow or discard the document's Slot 2 undo buffer here.
    pub fn delete_layer(&mut self, selected: Option<u8>) -> Option<Vec<ThruOutput>> {
        let (current, _) = self.cycle_layers()?;
        let layer = selected.unwrap_or(current);
        if layer >= 16 {
            return None;
        }
        if selected.is_none() {
            self.cycle_layer = current.wrapping_sub(1) & 15;
        }
        self.slot1_events.retain(|e| e.channel() != layer || !(8..=14).contains(&e.status()));
        self.layer_mask &= !(1 << layer);
        let mut offs = Vec::new();
        for (pitch, ch) in std::mem::take(&mut self.active_live_notes) {
            if ch != layer {
                self.active_live_notes.push((pitch, ch));
                continue;
            }
            let channel = self.track_forced_ch.wrapping_sub(1) & 15;
            offs.push(ThruOutput {
                port: self.track_port,
                bytes: vec![0x90 | channel, self.sounding_key(pitch, channel), 0],
            });
        }
        Some(offs)
    }

    /// Offline comparison only. Apply the raw release clock to exactly
    /// one incoming message, punch-out or wrap. The player always uses
    /// musical cut times and each attack's own stored channel.
    pub fn atari_boundary_clock(&mut self, ticks: &[u32], before_poll: bool) {
        self.boundary_clock = Some(BoundaryClock {
            ticks: ticks.iter().take(128).map(|&t| t.min(MAX_EVENT_TICK)).collect(),
            before_poll,
        });
    }

    /// N:14db8..14e74 has a single 128-bit map per voice, even when
    /// multiple keys map to the same bit. Each attack overwrites its
    /// channel nibble. N:14cba..14ce6 visits set bits in descending order.
    fn atari_held(&self, notes: impl Iterator<Item = (bool, u8, u8)>) -> Vec<(u8, u8)> {
        let mut keys = [None; 128];
        for (on, pitch, ch) in notes {
            let out = if self.track_forced_ch == 0 { ch } else { self.track_forced_ch - 1 };
            let sounding = self.sounding_key(pitch, out);
            let index = (sounding.wrapping_add(out << 4) & 127) as usize;
            keys[index] = on.then_some((sounding, out));
        }
        keys.into_iter().rev().flatten().collect()
    }

    /// N:145d2..14616 latches the previous live input at the wrap.
    /// N:16080 reuses that value for playback voice 66, although the
    /// actual MIDI output still uses the sounding channel (N:14d78).
    fn atari_releases(&mut self, held: Vec<(u8, u8)>, clock: &BoundaryClock, fallback: u32) -> Vec<ThruOutput> {
        let mut offs = Vec::with_capacity(held.len());
        for (i, (pitch, out)) in held.into_iter().enumerate() {
            // The 1-based override is masked to four bits at N:14d0a.
            let ch = if self.track_forced_ch == 0 || self.wrap_channel == 15 {
                out
            } else {
                self.wrap_channel
            };
            let tick = clock.ticks.get(i).copied().unwrap_or(fallback);
            self.slot1_events.push(Event::new(9, pitch, tick, 0, ch, 0x10));
            offs.push(ThruOutput { port: self.track_port, bytes: vec![0x90 | out, pitch, 0] });
        }
        offs
    }

    /// Only a played pass replaces the tail. Close every unmatched
    /// attack, including stacked repetitions of one pitch. A single bit
    /// loses these and lets orphan repair move releases to another beat.
    fn replace_from(&mut self, tick: u32, clock: Option<&BoundaryClock>, result: &mut ThruProcessResult) {
        self.slot1_events.retain(|e| e.position() < tick);
        let notes = self.slot1_events.iter()
            .filter(|e| matches!(e.status(), 8 | 9))
            .map(|e| (e.status() == 9 && e.data2() != 0, e.data1(), e.channel()));
        if let Some(clock) = clock {
            let held = self.atari_held(notes);
            result.cycle_releases = held.len();
            result.extra_thru.extend(self.atari_releases(held, clock, tick));
            return;
        }
        let mut counts = [0usize; 16 * 128];
        for (on, pitch, ch) in notes {
            let n = &mut counts[ch as usize * 128 + pitch as usize];
            if on { *n += 1; } else { *n = n.saturating_sub(1); }
        }
        for (key, n) in counts.into_iter().enumerate() {
            result.cycle_releases += n;
            for _ in 0..n {
                let pitch = (key & 127) as u8;
                let ch = (key / 128) as u8;
                self.slot1_events.push(Event::new(9, pitch, tick, 0, ch, 0x10));
            }
        }
    }

    fn keep_short_messages(&mut self) {
        if let Some(messages) = self.before_cut.take() {
            self.slot1_events.extend(messages);
        }
    }

    /// Track a NoteOn/NoteOff dispatched by the target track's playback voice (`N:0x19ffc`)
    /// so [`on_punch_in`] can clip sustained notes cleanly (`N:0x145ca(1)`).
    pub fn note_playback_state(&mut self, is_on: bool, untransposed_pitch: u8, ch: u8) {
        let key = (untransposed_pitch & 0x7F, ch & 0x0F);
        if is_on {
            if !self.active_playback_notes.contains(&key) {
                self.active_playback_notes.push(key);
            }
        } else if let Some(idx) = self.active_playback_notes.iter().position(|&x| x == key) {
            self.active_playback_notes.swap_remove(idx);
        }
    }

    /// Check `AUTODROP` automatic punch-in (`LeftLoc`) and punch-out (`RightLoc`)
    /// at `raw_tick` (`N:0x15f6a`). Returns `(commit_pending, note_offs)`.
    pub fn tick_autodrop(&mut self, raw_tick: u32) -> (bool, Vec<ThruOutput>) {
        if !self.autodrop || self.mode != RecordMode::PunchReplace {
            return (false, Vec::new());
        }
        if raw_tick == self.locators.left_stored && !self.punch_active {
            return (false, self.on_punch_in(raw_tick));
        }
        if raw_tick == self.locators.right_stored && self.punch_active {
            let offs = self.on_punch_out(raw_tick);
            return (true, offs);
        }
        (false, Vec::new())
    }

    /// Ingest one incoming MIDI message through `thru`.
    /// When `PunchReplace` is armed and `!punch_active`, still produces live Thru
    /// monitoring output while discarding the recorded event (`N:0x17a8e..0x17aa8`).
    pub fn ingest_midi(
        &mut self,
        msg: &IncomingMidi,
        thru: &mut LiveThruProcessor,
    ) -> ThruProcessResult {
        let clock = self.boundary_clock.take();
        let (events, mut result) = thru.process_group(msg);
        if !self.punch_active || self.mode == RecordMode::TempoTrack {
            result.recordable = false;
        } else {
            // N:166ac..166c2 arms replacement at the wrap. N:181f2,
            // 1829a..182d8 and 18330..1836e rewind the record pointer
            // on the first data byte of a three-byte channel message.
            // PC and channel pressure alone never move that pointer.
            // A Key Remote command sent through the raw input can do
            // so too. The browser consumes its transport keys upstream.
            let cut = match msg.bytes.as_slice() {
                [0x80..=0xaf | 0xe0..=0xef, _, _, ..] => true,
                [0xb0..=0xbf, cc, _, ..] => *cc < 122,
                _ => false,
            };
            if self.before_cut.is_some() && cut && (result.recordable || result.control.is_some()) {
                self.before_cut = None;
                self.replace_from(msg.tick, clock.as_ref(), &mut result);
                result.cycle_cut = true;
            }
            // If N:14d3a advances voice 67 or N:15162 seals the track
            // before N:17762 polls, the raw input (including Key Remote)
            // can survive with its $10 flag. Only offline clocks do this.
            if clock.as_ref().is_some_and(|c| c.before_poll) {
                result.thru = None;
                let n = result.extra_thru.len() - result.cycle_releases;
                result.extra_thru.drain(..n);
                if let Some(mut raw) = pack_midi_to_event(&msg.bytes, msg.tick) {
                    raw.lead[5] |= 0x10;
                    // The interrupt reserves its slot before the releases.
                    let pos = self.slot1_events.len() - result.cycle_releases;
                    self.slot1_events.insert(pos, raw);
                }
                return result;
            }
            if clock.is_some() && self.cycle && result.control.is_some() {
                // N:15706 replaces a consumed remote record with $7f,
                // status zero and cleared velocity. It can still sort
                // past an attack under Quantize All on the next lap.
                let ch = msg.bytes.first().copied().unwrap_or(0) & 15;
                let tick = msg.tick.min(MAX_EVENT_TICK);
                self.slot1_events.push(Event::new(0, 127, tick, 0, ch, 0));
            }
            for ev in events {
                self.store_live(ev);
            }
        }
        result
    }

    fn store_live(&mut self, mut ev: Event) {
        if (8..=14).contains(&ev.status()) {
            self.last_live_channel = ev.channel();
        }
        if matches!(ev.status(), 12 | 13) {
            if let Some(short) = &mut self.before_cut {
                short.push(ev);
                return;
            }
        }
        if (8..=14).contains(&ev.status()) && self.cycle_layers().is_some() {
            ev.set_channel(self.cycle_layer);
            self.last_live_channel = self.cycle_layer;
            self.layer_mask |= 1 << self.cycle_layer;
        }
        // Track held live notes for boundary closing (`N:0x145ca(0)`).
        if matches!(ev.status(), 8 | 9) {
            let key = (ev.data1(), ev.channel() & 0x0F);
            if ev.status() == 9 && ev.data2() > 0 {
                if !self.active_live_notes.contains(&key) {
                    self.active_live_notes.push(key);
                }
            } else if let Some(idx) = self.active_live_notes.iter().position(|&x| x == key) {
                self.active_live_notes.swap_remove(idx);
            }
        }
        self.slot1_events.push(ev);
    }

    /// N:18cda inserts a pair directly in the input buffer, bypassing
    /// MIDI input filters, Thru, layer channels and the track transpose.
    pub fn capture_trigger(&mut self, tick: u32, cfg: &crate::tempo::TempoInterpreterConfig) -> bool {
        if !self.punch_active || !cfg.audio_trigger_always || self.mode == RecordMode::TempoTrack
            || tick > MAX_EVENT_TICK - 8
        {
            return false;
        }
        for (at, velocity) in [(tick, cfg.midi_max_note), (tick + 8, 0)] {
            self.slot1_events.push(Event::new(
                9, cfg.midi_min_note, at, velocity, cfg.midi_trigger_channel, 0,
            ));
        }
        true
    }

    /// Screen recording (Notator SL manual 1.2.1, N:184ec..18574).
    /// Tempo-only changes have a 0xC0 extension, no SMPTE anchor.
    pub fn capture_tempo(&mut self, tick: u32, bpm_10000: u32) -> bool {
        if !self.punch_active || !(250_000..=2_500_000).contains(&bpm_10000) {
            return false;
        }
        let event = crate::tempo::encode_tempo_event(&crate::tempo::TempoEvent {
            tick: tick.min(MAX_EVENT_TICK),
            tempo_10000: bpm_10000,
            smpte_subframes: None,
            legacy_6byte: false,
            quant: 0x10,
        });
        self.slot1_events.push(event);
        true
    }

    /// C:12512..1254e scans bits 0 through 14 in ascending order. Both
    /// full words still go to P_PATT. Do not record the remaining 17 bits.
    pub fn capture_mute_group(&mut self, tick: u32, before: u16, after: u16) -> u16 {
        let first = self.target_slot & !15;
        let mut written = 0;
        for n in 0..15 {
            let bit = 1 << n;
            if (before ^ after) & bit != 0 && self.capture_mute(tick, first + n, after & bit != 0) {
                written |= bit;
            }
        }
        written
    }

    /// Screen mutes are 1-based track numbers in the same 16-track bank.
    pub fn capture_mute(&mut self, tick: u32, target: u16, muted: bool) -> bool {
        if !self.punch_active || self.mode == RecordMode::TempoTrack || target < SLOT_FIRST_TRACK
            || target >= SLOT_COUNT as u16 || self.target_slot / 16 != target / 16
        {
            return false;
        }
        self.slot1_events.push(Event::new(
            7, if muted { 3 } else { 4 }, tick.min(MAX_EVENT_TICK),
            (target % 16) as u8 + 1, 0, if self.hi_res_1536 { 0x10 } else { 0 },
        ));
        true
    }

    /// Manual or Autodrop Punch-In (`N:0x145ca(1)`):
    /// opens erase interval at `raw_tick`, closes every held playback note on the
    /// target track with both MIDI NoteOff and a synthetic Slot 1 NoteOff at `raw_tick`.
    pub fn on_punch_in(&mut self, raw_tick: u32) -> Vec<ThruOutput> {
        let tick = raw_tick.min(MAX_EVENT_TICK);
        self.punch_active = true;
        self.punch_open_tick = Some(tick);
        let mut offs = Vec::new();
        for (pitch, ch) in std::mem::take(&mut self.active_playback_notes) {
            self.slot1_events.push(Event::new(9, pitch, tick, 0, ch, 0x10));
            let out_ch = if self.track_forced_ch != 0 {
                self.track_forced_ch.wrapping_sub(1) & 0x0F
            } else {
                ch
            };
            let sounding = self.sounding_key(pitch, out_ch);
            offs.push(ThruOutput {
                port: self.track_port,
                bytes: vec![0x90 | out_ch, sounding, 0],
            });
        }
        offs
    }

    /// Manual or Autodrop Punch-Out (`N:0x145ca(0)`):
    /// closes erase interval at `raw_tick`, closes every held live note with both
    /// MIDI NoteOff and a synthetic Slot 1 NoteOff at `raw_tick`.
    pub fn on_punch_out(&mut self, raw_tick: u32) -> Vec<ThruOutput> {
        let tick = raw_tick.min(MAX_EVENT_TICK);
        self.keep_short_messages();
        self.punch_active = false;
        if let Some(in_tick) = self.punch_open_tick.take() {
            if tick > in_tick {
                self.punch_erased_ranges.push((in_tick, tick));
            }
        }
        self.close_held_live_notes(tick)
    }

    fn close_held_live_notes(&mut self, tick: u32) -> Vec<ThruOutput> {
        self.wrap_channel = self.last_live_channel;
        if let Some(clock) = self.boundary_clock.take() {
            let notes = std::mem::take(&mut self.active_live_notes);
            let held = self.atari_held(notes.into_iter().map(|(p, c)| (true, p, c)));
            return self.atari_releases(held, &clock, tick);
        }
        let mut offs = Vec::new();
        for (pitch, ch) in std::mem::take(&mut self.active_live_notes) {
            self.slot1_events.push(Event::new(9, pitch, tick, 0, ch, 0x10));
            let out_ch = if self.track_forced_ch != 0 {
                self.track_forced_ch.wrapping_sub(1) & 0x0F
            } else {
                ch
            };
            let sounding = self.sounding_key(pitch, out_ch);
            offs.push(ThruOutput {
                port: self.track_port,
                bytes: vec![0x90 | out_ch, sounding, 0],
            });
        }
        offs
    }

    /// N:15ee2 closes held notes at Right Locator. The live layer still
    /// plays at the input ticks. Processing Slot 1 at each rewind would
    /// re-quantize both the audible pass and its stored displacement.
    pub fn on_cycle_wrap(&mut self, img: &SonImage) -> (u32, Vec<ThruOutput>) {
        self.keep_short_messages();
        let offs = self.close_held_live_notes(self.locators.right_stored);
        self.rewind_pending = true;
        self.cycle_layer = (self.cycle_layer + 1) & 15;
        if self.cycle && self.cycle_replace {
            self.before_cut = Some(Vec::new());
        }
        if self.punch_active && self.mode == RecordMode::PunchReplace {
            if let Some(in_tick) = self.punch_open_tick.take() {
                let end = self.locators.right_stored;
                if end > in_tick {
                    self.punch_erased_ranges.push((in_tick, end));
                }
            }
        }

        let mut rewind = self.locators.left_stored.saturating_add(self.locators.preroll);
        if self.autodrop && self.mode == RecordMode::PunchReplace && !self.editing {
            let count_in = img.param_u16(P_COUNT_IN) as i16 as i32;
            rewind = (rewind as i32 - count_in).max(0) as u32;
            self.punch_active = false;
        } else if self.punch_active && self.mode == RecordMode::PunchReplace {
            // An editor can supply its own gate and exact cycle endpoints.
            self.punch_open_tick = Some(rewind);
        }
        (rewind, offs)
    }

    /// C:1b628 calls C:1a666 from the display loop, independently of
    /// the interrupt that rewinds the sequencer. Slot 1 is processed if
    /// the new position is earlier than the last display sample. A busy
    /// screen can miss a rewind, even while the take is heard every lap.
    pub fn observe_position(&mut self, img: &mut SonImage, tick: u32) -> CycleUpdate {
        if !self.cycle || !self.punch_active || self.mode == RecordMode::TempoTrack {
            return CycleUpdate::None;
        }
        let previous = self.last_display_position.replace(tick);
        if !std::mem::take(&mut self.rewind_pending)
            || !previous.is_some_and(|p| tick < p)
            || self.slot1_events.is_empty()
        {
            return CycleUpdate::None;
        }
        let header = self.take_header(img);
        if header[H_QUANTIZE] == QUANTIZE_OFF && header[H_GROOVE] == 0 {
            return CycleUpdate::None;
        }
        let mut live = TrackBlock::empty(header);
        live.events = std::mem::take(&mut self.slot1_events);
        resort(&mut live);
        // C:1a6b2 targets Slot 1. During overdub the old destination
        // remains available as a user groove. Replace has no old part.
        let slot = if self.mode == RecordMode::FreshOrReplace {
            self.target_slot
        } else {
            SLOT_SENTINEL
        };
        let (live, update) = self.apply_timing(img, live, slot, true);
        self.slot1_events = live.events;
        update
    }

    fn take_header(&self, img: &SonImage) -> [u8; TRACK_HEADER_LEN] {
        img.track(self.target_slot).map(|t| t.header)
            .unwrap_or_else(|| default_new_track_header(img))
    }

    /// C:306ce runs at Stop on incoming events before merging.
    fn prepare_take(&mut self, img: &mut SonImage) -> TrackBlock {
        let take = self.collect_take(img, true);
        self.apply_timing(img, take, self.target_slot, false).0
    }

    fn apply_timing(
        &self, img: &mut SonImage, mut take: TrackBlock, slot: u16, live: bool,
    ) -> (TrackBlock, CycleUpdate) {
        let q = take.header[H_QUANTIZE];
        if q == QUANTIZE_OFF && take.header[H_GROOVE] == 0 {
            return (take, CycleUpdate::None);
        }
        // The live buffer ends in a temporary record at FFFFE. Quantize
        // All can round it past 20 bits (e.g. 1/16 in 1536). Its swap
        // invalidates the cursor even if no musical events changed order.
        // Track its identity rather than deleting any matching user data.
        let tail = live && q < QUANTIZE_OFF && self.quantize_mode == QuantizeMode::All;
        if tail {
            take.events.push(Event::new(0, 127, 0xF_FFFE, 0, 0, 16));
        }
        let mut ids: Vec<usize> = if live {
            (0..take.events.len()).collect()
        } else {
            Vec::new()
        };
        // C:306e0 passes D1 = 10 (no previous grid)
        // to C:30b62 even on an already quantized destination. That
        // selects fix 3 (one tick) for collapsed linked note pairs.
        if q < QUANTIZE_OFF {
            take.header[H_QUANTIZE] = QUANTIZE_OFF;
        }
        // Use the destination identity for self-referencing templates. A
        // separate image would clone every track at Stop. Temporarily give
        // the timing routines the incoming track, leaving Undo untouched.
        let pending = Block { slot, data: BlockData::Track(take) };
        let index = img.block_index(slot).unwrap_or(img.blocks.len());
        let saved = if let Some(block) = img.blocks.get_mut(index) {
            Some(std::mem::replace(block, pending))
        } else {
            img.blocks.push(pending);
            None
        };
        let mut edited = q != QUANTIZE_OFF
            && quantize_track_tracking(img, slot, q, self.quantize_mode, &mut ids);
        // Quantize can clear Groove. The original reads the field again.
        let g = img.track(slot).expect("take was inserted").header[H_GROOVE] as i8;
        if g != 0 {
            edited |= groove_track_range_tracking(img, slot, g, None, true, self.quantize_mode, &mut ids);
        }
        let done = match saved {
            Some(old) => std::mem::replace(&mut img.blocks[index], old),
            None => img.blocks.remove(index),
        };
        let BlockData::Track(mut take) = done.data else { unreachable!() };
        // Adaptive tests the full sort result (C:3c7ec), including
        // bit 29. Regular Quantize and Groove test just the low word.
        let update = if !live || !edited {
            CycleUpdate::None
        } else if q > QUANTIZE_OFF || ids.iter().copied().ne(0..ids.len()) {
            CycleUpdate::Relocate
        } else {
            CycleUpdate::Retime
        };
        if tail {
            let marker = ids.iter().position(|&id| id == ids.len()-1).expect("temporary record");
            take.events.remove(marker);
        }
        (take, update)
    }

    fn collect_take(&mut self, img: &SonImage, committing: bool) -> TrackBlock {
        let slot = self.target_slot;
        // ── Stage A: Post-record pipeline on NEW take (`C:0x3062e`) ──────
        // 1. Bar-1 anticipation snap (`C:0x30a46`: 0x1DDD..=0x1DFF -> 0x1E00).
        if self.bar1_snap_enabled {
            for ev in &mut self.slot1_events {
                let p = ev.position();
                if (BAR1_SNAP_MIN_TICK..TICK_ORIGIN).contains(&p) {
                    ev.set_position(TICK_ORIGIN);
                }
            }
        }

        // 2. Sort new take chronologically.
        let mut take = TrackBlock::empty(self.take_header(img));
        take.events = std::mem::take(&mut self.slot1_events);
        // Discard the consumed remote commands in the offline buffer.
        // No such records go to a playback voice or a finished track.
        take.events.retain(|e| e.status() != 0 || e.data1() != 127);
        // A fresh take is written in buffer order (N:1112a). A full
        // pitch resort changes simultaneous copies and generated releases.
        // Cycle wraps still use the original track resort.
        if self.cycle {
            resort(&mut take);
        } else {
            take.events.sort_by_key(Event::position);
        }

        // Live monitoring and Cycle previews retain the full input.
        // C:30652 precedes orphan repair, Quantize, Groove and merging.
        if self.thin_events && committing && self.mode != RecordMode::TempoTrack {
            self.thinned = crate::functions::events::thin_non_notes(&mut take, true);
        }

        // 3. CYCLE orphan NoteOn cleanup (`C:0x2d02a` -> `C:0x1e932`).
        // It runs at Stop. Doing it in the audible pass cuts a held
        // note short before the actual release service can reach it.
        if self.cycle && committing {
            let grid_ticks = display_grid_ticks(img);
            close_orphan_note_ons(&mut take, grid_ticks);
        }

        // 4. Arrange mode offset shift (`C:0x31558` -> `C:0x314a2`).
        if self.arrange_mode && slot >= SLOT_FIRST_TRACK {
            let mut pat = ((slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as u8;
            if self.upper_bank && pat > 1 {
                pat -= 1;
            }
            if let Some(first_tick) = take.events.first().map(|e| e.position()) {
                if let Some(offset) = find_arrange_record_offset(img, pat, first_tick) {
                    for ev in &mut take.events {
                        let shifted = (ev.position() as i64 - offset).clamp(0, 0x000F_FFFF) as u32;
                        ev.set_position(shifted);
                    }
                }
            }
        }

        take
    }

    /// Project just Slot 1 onto the next Cycle pass without touching the
    /// real Slot 1 buffer, current live notes, undo history or song cache.
    /// Called during lookahead, before the physical Cycle interrupt.
    pub fn preview(&self, img: &SonImage, from: u32, through: u32) -> Option<crate::play::PlayTrack> {
        if !self.cycle || self.target_slot < SLOT_FIRST_TRACK
            || (self.slot1_events.is_empty() && self.before_cut.as_ref().is_none_or(Vec::is_empty))
            || from >= through || through > MAX_EVENT_TICK
        {
            return None;
        }
        let mut scratch = self.clone();
        scratch.keep_short_messages();
        scratch.close_held_live_notes(self.locators.right_stored);
        let track = scratch.collect_take(img, false);
        crate::play::recording_track(
            img, self.target_slot, &track, from, through, self.arrange_transpose,
        )
    }

    /// Commit recorded Slot 1 take to `img` (`C:0x2d672` + `C:0x3062e`).
    pub fn commit(mut self, img: &mut SonImage) -> RecordCommitResult {
        self.keep_short_messages();
        // Close any still-open punch range or held live notes.
        let last_tick = self
            .slot1_events
            .last()
            .map(|e| e.position())
            .unwrap_or(TICK_ORIGIN);
        if self.punch_active && self.mode == RecordMode::PunchReplace {
            let _ = self.on_punch_out(last_tick);
        } else {
            let _ = self.close_held_live_notes(last_tick);
        }

        let slot = self.target_slot;
        if slot == SLOT_EMPTY || slot == SLOT_SENTINEL || slot as usize >= SLOT_COUNT {
            return RecordCommitResult {
                target_slot: slot,
                recorded_events: 0,
                thinned_events: 0,
                total_track_events: 0,
                groups_saved: None,
                undo_saved: false,
            };
        }
        let groups_saved = self.groups.commit(img);
        let recorded_count = self.slot1_events.len();

        // `C:0x2d770..0x2d784`: PunchReplace with 0 new events compacts erased ranges
        // in-place (`trap #8 0x22`) without modifying Slot 2 Undo or renaming to `*PUNCHED`.
        if recorded_count == 0
            && self.mode == RecordMode::PunchReplace
            && !self.punch_erased_ranges.is_empty()
        {
            let keep = |e: &Event| {
                let p = e.position();
                !self.punch_erased_ranges.iter().any(|&(a, b)| p >= a && p < b)
            };
            let mut undo_saved = false;
            if self.editing {
                if let Some(t) = img.track(slot).filter(|t| t.events.iter().any(|e| !keep(e))) {
                    let mut next = t.clone();
                    next.events.retain(keep);
                    commit_track_unmarked(img, slot, next);
                    undo_saved = true;
                }
            } else if let Some(t) = img.track_mut(slot) {
                t.events.retain(keep);
            }
            return RecordCommitResult {
                target_slot: slot,
                recorded_events: 0,
                thinned_events: 0,
                total_track_events: img.track(slot).map_or(0, |t| t.events.len()),
                groups_saved,
                undo_saved,
            };
        }

        if recorded_count == 0 {
            let total = img.track(slot).map_or(0, |t| t.events.len());
            return RecordCommitResult {
                target_slot: slot,
                recorded_events: 0,
                thinned_events: 0,
                total_track_events: total,
                groups_saved,
                undo_saved: false,
            };
        }

        let take = self.prepare_take(img);

        // ── Stage B: Merge / Replace & Undo Slot 2 (`C:0x2d672`) ─────────
        // `N:0x15078`: Slot 2 Undo is replaced iff `slot` currently points to an allocated block.
        let had_allocated = slot != SLOT_UNDO && img.block_index(slot).is_some();
        let old_track = img.track(slot).cloned();

        let final_track = match self.mode {
            RecordMode::FreshOrReplace | RecordMode::TempoTrack => take,
            RecordMode::Overdub => {
                if let Some(mut merged) = old_track.clone() {
                    merged.events.extend(take.events);
                    resort(&mut merged);
                    merged
                } else {
                    take
                }
            }
            RecordMode::PunchReplace => {
                if let Some(mut merged) = old_track.clone() {
                    merged.events.retain(|e| {
                        let p = e.position();
                        !self.punch_erased_ranges.iter().any(|&(a, b)| p >= a && p < b)
                    });
                    merged.events.extend(take.events);
                    resort(&mut merged);
                    merged
                } else {
                    take
                }
            }
        };

        let total_track_events = final_track.events.len();

        // Commit moves any allocated pre-existing `slot` into `SLOT_UNDO` & writes `hdr 0x24 = slot`
        // (`N:0x150f8`); if `slot` was unallocated (Slot 0), Slot 2 & `hdr 0x24` stay untouched.
        commit_track_unmarked(img, slot, final_track);
        // `C:0x1216c`: Fresh Record renames Slot 2 to `"*UNDO*\0"` (via `C:0x17bae`);
        // Overdub/PunchReplace merge via `C:0x2ea8a` without re-marking Slot 2.
        if self.editing && !had_allocated {
            // An empty Slot 2 can swap ownership with a new track. This
            // restores a genuinely unallocated track on Undo.
            img.delete_block(SLOT_UNDO);
            img.set_param_u16(0x24, slot);
        } else if !self.editing && had_allocated && self.mode == RecordMode::FreshOrReplace {
            mark_name(img, SLOT_UNDO, MARK_UNDO_REC);
        }

        // Track rename (`C:0x2d7dc`, `C:0x17bae`).
        match self.mode {
            RecordMode::FreshOrReplace => {
                if let Some(custom) = self.saved_custom_name {
                    if let Some(t) = img.track_mut(slot) {
                        t.header[0x16..0x1E].copy_from_slice(&custom);
                    }
                } else {
                    mark_name(img, slot, MARK_OK);
                }
            }
            RecordMode::Overdub => mark_name(img, slot, MARK_DUBBED),
            RecordMode::PunchReplace => mark_name(img, slot, MARK_PUNCHED),
            RecordMode::TempoTrack => {}
        }

        // Refresh Loop Marker using exact `C:0x2fb70` beat-length table (`BEAT_LEN[hdr 0x1E] * scale`).
        if slot >= SLOT_FIRST_TRACK {
            place_loop_marker(img, slot);
        }

        RecordCommitResult {
            target_slot: slot,
            recorded_events: recorded_count - self.thinned,
            thinned_events: self.thinned,
            total_track_events,
            undo_saved: had_allocated || self.editing,
            groups_saved,
        }
    }
}

/// Exact `N:0x17086` (`fn 0x0C`) Track UNDO / REDO involution wrapper.
pub fn undo_toggle(img: &mut SonImage) -> Option<u16> {
    undo_track(img)
}

fn default_new_track_header(img: &SonImage) -> [u8; TRACK_HEADER_LEN] {
    // The free Slot 1 block starts with the Slot 0 header. In particular
    // a take on track 2 can still monitor on channel 1 and store channel 6.
    let mut header = empty_model(img).map_or_else(|| {
        let mut h = [0; TRACK_HEADER_LEN];
        h[3] = 1;
        h[4] = 10;
        h
    }, |t| t.header);
    header[2] = TRACK_HEADER_LEN as u8;
    header[0x16..0x1E].copy_from_slice(b"* New * ");
    header
}

/// Close orphan NoteOns lacking a matching NoteOff (`C:0x2d02a` -> `C:0x1e932`).
fn close_orphan_note_ons(t: &mut TrackBlock, grid_ticks: u32) {
    // Pair in reverse with a count of available NoteOffs for each key.
    // This is the same nested pairing as N:15292, in O(events) even for
    // a long take containing many overlapping repetitions of one note.
    let mut available = [0u32; 16 * 128];
    let mut synthetics = Vec::new();
    for ev in t.events.iter().rev().filter(|e| matches!(e.status(), 8 | 9)) {
        let key = ev.data1();
        let ch = ev.channel();
        let count = &mut available[ch as usize * 128 + (key & 127) as usize];
        if ev.status() == 8 || ev.data2() == 0 {
            *count += 1;
        } else if *count > 0 {
            *count -= 1;
        } else {
            let off_tick = (ev.position() + grid_ticks).min(MAX_EVENT_TICK);
            // C:1e932..1e99c inserts a copy of the attack, advances its
            // position and clears velocity. The five displacement bits
            // survive. C:306ce then uses them during the final quantize.
            synthetics.push(Event::new(9, key, off_tick, 0, ch, ev.quant()));
        }
    }
    synthetics.reverse();
    if !synthetics.is_empty() {
        t.events.extend(synthetics);
        resort(t);
    }
}

/// Find Arrange row offset for recorded events on `pattern` (`C:0x31558` -> `C:0x314a2`).
fn find_arrange_record_offset(img: &SonImage, pattern: u8, first_tick: u32) -> Option<i64> {
    let entries = img.arrangement();
    // C:314e8..31540 walks chain A through the probe position inclusive.
    let offset = |probe| entries.iter().rev()
        .find(|e| e.chain == 0 && e.pattern == pattern && e.position <= probe)
        .map(|e| i64::from(e.position) - i64::from(e.upbeat));
    // C:30690..306bc first reaches forward by exactly 192 *file* ticks.
    // A zero result, including a matching entry at bar 1, retries one
    // whole bar after the first event using the signature at that event.
    let first = offset(first_tick.saturating_add(0xc0));
    if first.unwrap_or_default() != 0 {
        return first;
    }
    let scale = img.ticks_per_quarter() / 192;
    let tick = first_tick.saturating_sub(TICK_ORIGIN) / scale;
    let bar = img.signatures().iter().rev().find(|s| s.tick <= tick)
        .map_or_else(|| img.ticks_per_bar(), |s| s.bar_ticks * scale);
    offset(first_tick.saturating_add(bar))
}

// ── 4. Step-Time Input State Machine (`C:0x1d1ba`, `C:0x1d32c`, `C:0x1fc0e`) ─

/// Exact `CREATOR.RSC` step-advance calculation (`FUN_0001d1ba`, `C:0x1d1ba..0x1d240`).
///
/// Matches the 10-entry straight/triplet table (including the `1/1536` `+1`
/// adjustment and the `3 * d4 < 2 * display_grid` branch at `C:0x1d224`) and
/// the general `((d4 / display_grid) + 1) * display_grid` fallback.
pub fn step_advance(len: u32, display_grid: u32, hi_res_1536: bool) -> u32 {
    let grid = display_grid.max(1);
    let mut d4 = if hi_res_1536 { len.saturating_add(1) } else { len };
    match d4 as u16 {
        // Straight nominal-minus-1: 1/32, 1/16, 1/8, 1/4
        0x17 | 0x2F | 0x5F | 0xBF => d4 + 1,
        // Triplet nominal-minus-1: 1/32T, 1/16T, 1/8T, 1/4T, 1/2T, 1/1T
        0x0F | 0x1F | 0x3F | 0x7F | 0xFF | 0x1FF => {
            d4 += 1;
            if 3 * d4 < 2 * grid {
                d4 + 1
            } else {
                d4
            }
        }
        _ => ((d4 / grid) + 1) * grid,
    }
}

/// Step-Time Input state machine matching Event/Matrix editor `IN` mode (`C:0x1d256..0x1d623`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct StepInputState {
    /// `DAT_0004b7f2` (`IN` button): enable step-time insertion.
    pub active: bool,
    /// `DAT_0004ba4a` (`MIDI Edit`): overwrite selected event in-place when `!active`.
    pub midi_edit_mode: bool,
    /// `DAT_0004ba60`: current cursor in raw file ticks. Initially bar one.
    pub cursor_tick: u32,
    /// `DAT_0004ba56`: note duration in file ticks (standard = `nominal - 1` in 1/768, `- 2` in 1/1536).
    pub gate_len: u32,
    /// `DAT_0004ba52`: previous note's gate length (used to compute step advance).
    pub prev_gate_len: u32,
    /// `DAT_0004ba50`: true on editor open so the very first note lands at `cursor_tick` without advancing.
    pub suppress_next_advance: bool,
    /// `DAT_0004ba64`: accumulated rest ticks from `TAB` (`C:0x207fe`).
    pub pending_rest_ticks: i32,
    /// `DAT_0004bb44`: count of simultaneously held chord keys (reset to 0 on ANY NoteOff, `C:0x1d382`).
    pub held_chord_count: u16,
    /// `DAT_000438a6`: `DISPLAY_GRID_TABLE[hdr 0x20]`.
    pub display_grid: u32,
    /// `hdr 0x32F bit 0`.
    pub hi_res_1536: bool,
    /// Logical target, resolved source and revision. Never stored in a song.
    #[cfg_attr(feature = "wasm", serde(skip))]
    binding: Option<(u16, u16, String)>,
}

impl StepInputState {
    pub fn from_image(img: &SonImage) -> Self {
        let hi_res = img.ticks_per_quarter() > 192;
        let display_grid = display_grid_ticks(img);
        let default_gate = display_grid.saturating_sub(if hi_res { 2 } else { 1 }).max(1);
        Self {
            active: false,
            midi_edit_mode: false,
            cursor_tick: TICK_ORIGIN,
            gate_len: default_gate,
            prev_gate_len: default_gate,
            suppress_next_advance: true,
            pending_rest_ticks: 0,
            held_chord_count: 0,
            display_grid,
            hi_res_1536: hi_res,
            binding: None,
        }
    }

    /// Set note gate length from a nominal step length (in 192-tpq view ticks),
    /// optional staccato percentage (`1..=100`, `100` = authentic `nominal - 1`/`- 2`).
    pub fn set_step_duration(&mut self, nominal_view_ticks: u32, gate_percent: u8) {
        let sc = if self.hi_res_1536 { 2 } else { 1 };
        let nominal_file = nominal_view_ticks.clamp(1, 0x7fff) * sc;
        if gate_percent >= 100 {
            self.gate_len = nominal_file.saturating_sub(if self.hi_res_1536 { 2 } else { 1 }).max(1);
        } else {
            self.gate_len = ((nominal_file * gate_percent.max(1) as u32) / 100).max(1);
        }
    }

    /// `TAB` key (`C:0x207fe`): accumulate one step rest.
    pub fn insert_rest(&mut self) -> u32 {
        let adv = step_advance(self.gate_len, self.display_grid, self.hi_res_1536);
        self.pending_rest_ticks = self.pending_rest_ticks.saturating_add(adv as i32);
        adv
    }

    /// The next insertion point, including pending rests. The stored cursor
    /// stays on the last inserted note until the following chord begins.
    pub fn next_step_tick(&self) -> u32 {
        let start = if self.suppress_next_advance {
            self.cursor_tick
        } else {
            self.cursor_tick.saturating_add(step_advance(
                self.prev_gate_len, self.display_grid, self.hi_res_1536,
            ))
        };
        start.saturating_add_signed(self.pending_rest_ticks).min(MAX_EVENT_TICK)
    }

    /// Arm the physical source at a signed file position. A linked source
    /// requires a reviewed snapshot. Opening/closing never creates a track.
    pub fn arm(
        &mut self, img: &SonImage, slot: u16, file_tick: i32, expected: &str,
    ) -> Result<(), &'static str> {
        let (src, _, rev) = crate::roll::source(img, slot).ok_or("Missing or broken step track.")?;
        if src != slot && expected.is_empty() {
            return Err("Open the original track or review the linked source first.");
        }
        if !expected.is_empty() && expected != rev {
            return Err("The step target changed. Reload the track first.");
        }
        let raw = (file_tick as i64 + TICK_ORIGIN as i64) as u32;
        if raw >= MAX_EVENT_TICK {
            return Err("Choose a position inside the song.");
        }
        self.cursor_tick = raw;
        self.active = true;
        self.suppress_next_advance = true;
        self.pending_rest_ticks = 0;
        self.held_chord_count = 0;
        self.binding = Some((slot, src, rev));
        Ok(())
    }

    /// The piano roll owns an unsaved draft. Advance the same cursor and
    /// give it the exact note bounds without touching the source or Undo.
    pub fn project(&mut self, status: u8, velocity: u8) -> Result<Option<(u32, u32)>, &'static str> {
        let kind = status & 0xf0;
        if kind == 0x80 || (kind == 0x90 && velocity & 0x7f == 0) {
            // C:1d382 and a partial-release chord in the running program.
            self.held_chord_count = 0;
            return Ok(None);
        }
        if !self.active || kind != 0x90 {
            return Ok(None);
        }
        let first = self.held_chord_count == 0;
        let on = if first { self.next_step_tick() } else { self.cursor_tick };
        let off = on.saturating_add(self.gate_len);
        if on >= off || off > MAX_EVENT_TICK {
            return Err("The step would run past the last file tick.");
        }
        if first {
            self.cursor_tick = on;
            self.suppress_next_advance = false;
            self.prev_gate_len = self.gate_len;
            self.pending_rest_ticks = 0;
        }
        self.held_chord_count = self.held_chord_count.saturating_add(1);
        Ok(Some((on, off)))
    }

    /// Commit a chord as one undoable edit. The first Note On captures
    /// Undo, including an unallocated slot. Later keys use the same backup.
    pub fn insert(
        &mut self, img: &mut SonImage, slot: u16, status: u8, key: u8, velocity: u8,
    ) -> Result<Option<u32>, &'static str> {
        if status & 0xf0 != 0x90 || velocity & 0x7f == 0 || !self.active {
            self.project(status, velocity)?;
            return Ok(None);
        }
        let (src, data, rev) = crate::roll::source(img, slot).ok_or("Missing or broken step track.")?;
        if let Some((bound, source, version)) = &self.binding {
            if *bound != slot || *source != src || *version != rev
                || self.display_grid != display_grid_ticks(img)
                || self.hi_res_1536 != (img.ticks_per_quarter() > 192)
            {
                return Err("The track or grid changed. Restart Step Input to continue.");
            }
        } else if src != slot {
            return Err("Open the original track first.");
        }
        let new_track = matches!(data, std::borrow::Cow::Owned(_));
        let mut next = self.clone();
        let Some((on, off)) = next.project(status, velocity)? else { return Ok(None) };
        let add = |img: &mut SonImage, slot| {
            let t = img.track_mut(slot)?;
            if new_track {
                t.set_name("* New *");
            }
            for (pos, vel) in [(on, velocity & 0x7f), (off, 0)] {
                t.events.push(Event::new(9, key & 0x7f, pos, vel, status & 15, 0x10));
            }
            resort(t);
            Some(crate::roll::revision(img, slot, img.track(slot)?))
        };
        let revision = if self.held_chord_count == 0 {
            crate::edit::with_optional_track(img, src, add)
        } else {
            if img.param_u16(0x24) != src {
                return Err("Undo changed while the chord was held. Restart Step Input.");
            }
            add(img, src)
        }.ok_or("Could not insert a step on this track.")?;
        next.binding = Some((slot, src, revision));
        *self = next;
        Ok(Some(on))
    }

    /// Process a MIDI message, returning the inserted absolute tick if any.
    pub fn on_midi_event(
        &mut self, img: &mut SonImage, slot: u16, status: u8, key: u8, velocity: u8,
    ) -> Option<u32> {
        self.insert(img, slot, status, key, velocity).ok().flatten()
    }
}
