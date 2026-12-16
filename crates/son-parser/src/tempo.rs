//! Tempo / Reference Track (`Slot 5`, `SLOT_REF`), `.REF` File Format,
//! 68k Fixed-Point SMPTE <-> Tick Math, Sync Reference Operations,
//! Tempo Transform, Tempo Interpreter / Tap Tempo (`Slot 7 +0x1258`),
//! and Human Touch (`P_USER 21..=24`), matching C-Lab Notator SL 3.21.
//!
//! All offsets, formulas, clamping bounds, and Undo semantics are verified
//! against `CREATOR.RSC` (`C:`) and `NOTATOR.PRG` (`N:`).

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

use crate::file_ops::FileOpError;
use crate::functions::{commit_track_unmarked, resort};
use crate::image::*;
use crate::options::{
    decode_atari_st, encode_atari_st, fittime_div_10000, fittime_mul_div, SmpteFps, SLOT7_BODY,
    P_TEMPO_PRECISE,
};

// ── Exact 68k Constants (`CREATOR.RSC` / `NOTATOR.PRG`) ─────────────────────

/// Minimum Tempo in 1/10,000 BPM (`25.0000 BPM`, `0x0003_D090`).
pub const TEMPO_10000_MIN: u32 = 250_000;
/// Maximum Tempo in 1/10,000 BPM (`250.0000 BPM`, `0x0026_25A0`).
pub const TEMPO_10000_MAX: u32 = 2_500_000;
/// Minimum engine centi-BPM (`25.00 BPM`, `0x09C4`).
pub const BPM100_MIN: u16 = 2_500;
/// Maximum engine centi-BPM (`250.00 BPM`, `0x61A8`).
pub const BPM100_MAX: u16 = 25_000;
/// `N:0x172ac`: `1/1536` mode engages dual-step (`+2` ticks/IRQ) above `144.00 BPM`.
pub const BPM100_1536_DUAL_STEP: u16 = 14_400;
/// `N:0x18aec`: fallback threshold (`30.00 BPM`) substituting `hdr[0x3F0]/100`.
pub const BPM100_FALLBACK_THRESH: u16 = 3_000;
/// Default SMPTE start time (`01:00:00:00.00` at 25 fps = `7,200,000` subframes).
pub const DEFAULT_SMPTE_START: u32 = 0x006D_DD00;
/// Default Reference track name written by `C:0x3ce14` (`C:0x4758e`).
pub const REF_DEFAULT_NAME: [u8; 8] = *b"*created";
/// Extension record present flag (bit 31 of `ext[0..4]`).
pub const EXT_FLAG_PRESENT: u32 = 0x8000_0000;
/// Tempo-only / No SMPTE anchor flag (bit 30 of `ext[0..4]` -> lead byte `0xC0`).
pub const EXT_FLAG_TEMPO_ONLY: u32 = 0x4000_0000;

/// Slot 7 body offsets (`C:0x13ee2`, `C:0x13ef2`, `C:0x17cfc`).
pub const S7_TEMPO_INTERPRETER: usize = 0x1258; // 32 bytes (`N:0x1a026..0x1a045`)
pub const S7_SYNC_OFFSET: usize = 0x1278; // 4 bytes BE u32 (`N:0x1a236`)
pub const S7_SMPTE_BAR_OFFSET: usize = 0x1284; // 4 bytes BE u32 (`C:0x4b7e6`)

/// Tap Tempo step window table (`C:0x45c30`, indexed by `tap_step_index` `0..=10`).
pub const TAP_WINDOW_TABLE: [u8; 11] = [18, 17, 16, 14, 12, 10, 9, 8, 7, 6, 1];
/// Tap Tempo step tick table (`C:0x43690`, 1/768 mode; entries `0..=9` double in 1/1536).
pub const TAP_STEP_TABLE: [u16; 11] = [192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 1];

// ── Core Types ──────────────────────────────────────────────────────────────

/// Slot 5 `hdr[+0x06]` origin tag (`C:0x3cf54`, `C:0x2c426`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum RefOrigin {
    /// `0x63` (`99`): constant/fixed tempo created by `C:0x3ce14(copy=0)`.
    Fixed,
    /// `0x64` (`100`): variable tempo copied/rebuilt from a track (`C:0x3ce14(copy!=0)`).
    Variable,
    /// Any other raw tag byte.
    Other(u8),
}

impl RefOrigin {
    pub fn from_byte(b: u8) -> Self {
        match b {
            0x63 => Self::Fixed,
            0x64 => Self::Variable,
            other => Self::Other(other),
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            Self::Fixed => 0x63,
            Self::Variable => 0x64,
            Self::Other(b) => b,
        }
    }
}

/// Decoded Slot 5 44-byte Reference Track header.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RefTrackHeader {
    /// `hdr[+0x00]` (note: `NOTATOR.PRG` Slot 5 playback never checks mute bit 0).
    pub flags: u8,
    /// `hdr[+0x05]` SMPTE frame rate code (`0..=3`; invalid defaults to 25 fps per `C:0x2c31c`).
    pub fps_code: u8,
    /// `hdr[+0x06]` origin tag (`Fixed = 99`, `Variable = 100`).
    pub origin: RefOrigin,
    /// `hdr[+0x16..+0x1E]` decoded 8-char Atari ST name.
    pub name: String,
    /// Exact 44-byte raw header preserved for lossless round-trip.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub raw: [u8; TRACK_HEADER_LEN],
}

impl RefTrackHeader {
    pub fn from_raw(raw: [u8; TRACK_HEADER_LEN]) -> Self {
        let fps_code = if raw[0x05] <= 3 { raw[0x05] } else { 1 };
        Self {
            flags: raw[0x00],
            fps_code,
            origin: RefOrigin::from_byte(raw[0x06]),
            name: decode_atari_st(&raw[0x16..0x1E]).trim_end().to_string(),
            raw,
        }
    }

    pub fn fps(&self) -> SmpteFps {
        SmpteFps::from_code(self.fps_code)
    }

    pub fn to_raw(&self) -> [u8; TRACK_HEADER_LEN] {
        let mut h = self.raw;
        h[0x00] = self.flags;
        h[0x02] = TRACK_HEADER_LEN as u8;
        h[0x05] = if self.fps_code <= 3 { self.fps_code } else { 1 };
        h[0x06] = self.origin.to_byte();
        encode_atari_st(&self.name, &mut h[0x16..0x1E], b' ');
        h
    }
}

/// Decoded `P_USER 1` absolute tempo event (12-byte Slot 5 / Fittime or legacy 6-byte).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TempoEvent {
    /// 20-bit raw file tick (`0x1E00` = Bar 1 Beat 1).
    pub tick: u32,
    /// Full 1/10,000 BPM precision (e.g. `1_200_000` = `120.0000 BPM`).
    pub tempo_10000: u32,
    /// Absolute SMPTE anchor in subframes (`Some(sf)` if ext present & bit 30 clear; `None` if `0xC0` or legacy 6B).
    pub smpte_subframes: Option<u32>,
    /// True if stored as legacy 6-byte `P_USER 1` without extension record.
    pub legacy_6byte: bool,
    /// Quantize memory nibble (default `0x10` per `C:0x2c48e`, `C:0x3cfee`).
    pub quant: u8,
}

/// Decoded `P_USER 2` relative tempo event (pattern tracks only, 6-byte record).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RelativeTempoEvent {
    pub tick: u32,
    /// Signed BPM offset `-128..=+127` relative to `hdr[0x3F0] / 100`.
    pub bpm_offset: i16,
}

/// Human Touch hardware output event kinds (`P_USER 21..=24`, `N:0x10fbe..0x11066`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum HumanTouchKind {
    /// `P_USER 21` (`0x15`): pulse HIGH with auto-release via `N:0x1a348`.
    Click,
    /// `P_USER 22` (`0x16`): latched Gate HIGH.
    GateHigh,
    /// `P_USER 23` (`0x17`): latched Gate LOW.
    GateLow,
    /// `P_USER 24` (`0x18`): 4-phase dual-nibble strobe.
    Strobe4Phase,
}

/// Decoded Human Touch trigger event (`P_USER 21..=24`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct HumanTouchEvent {
    pub tick: u32,
    pub kind: HumanTouchKind,
    /// Bits `0..=2` are a mask for three independent outputs, shifted by five;
    /// bits `0..=5` form dual 3-bit nibbles for 24.
    pub data2: u8,
}

/// N:158f4..15960. Every incoming hit updates HZ_200, including
/// rejected ones. Audio-to-note is independent of Tap Sync and MIDI input.
#[derive(Default)]
pub struct AudioTriggers {
    last: Option<u32>,
}

impl AudioTriggers {
    pub fn accept(&mut self, cfg: &TempoInterpreterConfig, tap_sync: bool, hz_200: u32) -> u8 {
        let note = cfg.audio_trigger_always;
        let tap = tap_sync && (cfg.ctrl_flag || note) && cfg.tap_step_ticks != 0;
        if !note && !tap {
            return 0;
        }
        if self.last.replace(hz_200)
            .is_some_and(|at| hz_200.wrapping_sub(at) < cfg.debounce_ticks)
        {
            return 0;
        }
        u8::from(tap) | (u8::from(note) << 1)
    }
}

/// N:10fbe..11066. Writes to the three output lines share a single
/// register. Strobe sends the high group, then low group, toggling bit 2.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(tag="op",rename_all="camelCase"))]
pub enum TouchWrite {
    Pulse { mask: u8 },
    Raise { mask: u8 },
    Lower { mask: u8 },
    Strobe { sequence: [u8;4] },
    Sync { enabled: bool },
}

pub fn touch_write(ev: &Event) -> Option<TouchWrite> {
    if ev.status()!=7 { return None; }
    let value=ev.data2();
    let mask=value & 7;
    Some(match ev.data1() {
        21 => TouchWrite::Pulse{mask},
        22 => TouchWrite::Raise{mask},
        23 => TouchWrite::Lower{mask},
        24 => {
            let upper=(value << 2) & 0xe0;
            let lower=mask<<5;
            TouchWrite::Strobe{sequence:[upper,upper|4,lower|4,lower]}
        }
        25 => TouchWrite::Sync{enabled:value!=0},
        _ => return None,
    })
}

/// Transform operation on `P_USER 1` tempo events (`C:0x33040..0x332de`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase"))]
pub enum TempoTransformOp {
    /// `C:0x2c5f8`: scale by `factor_10000 / 10_000` (`10_000 = 100.00%`).
    ScalePercent { factor_10000: i32 },
    /// Signed offset in 1/10,000 BPM units. The UI accepts offsets
    /// up to 150 BPM (1,500,000), well beyond an i16.
    Offset { delta_10000: i32 },
    /// Position-based linear ramp (`C:0x33108`, 9-bit fixed-point slope `/ 512`).
    LinearRampByTick {
        start_tick: u32,
        end_tick: u32,
        start_10000: i32,
        end_10000: i32,
    },
    /// Event-stepped linear ramp.
    LinearRampByEvent { start_10000: i32, step_10000: i32 },
    /// Fix all matched events to a constant `tempo_10000` (`0..=2_500_000`).
    SetConstant { tempo_10000: u32 },
}

/// 32-byte Tempo Interpreter configuration (`Slot 7 +0x1258..+0x1277`, `N:0x1a026..0x1a045`).
///
/// Field offsets match `C:0x45c3c` 14-byte descriptor table (`f6=0` = BE `u16`,
/// `f6=1` = `u8`, `f6=2` = BE `u32`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TempoInterpreterConfig {
    /// N:17dac/17fca accepts positive Note On statuses from 0x90
    /// through the unsigned byte at N:1a02b. The transport must also
    /// be in Tap Sync (signed 0x325 = -1, C:439b2).
    pub active: bool,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub midi_input_last_channel: u8,
    /// `+0x06` bit 7 (`N:0x1a02c`, free-sync / window disabled).
    pub window_disabled: bool,
    /// `+0x07` (`N:0x1a02d`, `0..=255`).
    pub window_ticks: u8,
    /// `+0x08..+0x09` BE `u16` (`N:0x1a02e`, `192`/`384` for 1/4 note).
    pub tap_step_ticks: u16,
    /// `+0x0A` (`N:0x1a030`, `0..=10`).
    pub tap_step_index: u8,
    /// `+0x0B` (`N:0x1a031`, `0..=8`).
    pub response_shift: u8,
    /// `+0x0C..+0x0D` BE `u16` (`N:0x1a032`, `0..=999` = `0.00..9.99 BPM`).
    pub max_step_bpm100: u16,
    /// `+0x0E` (`N:0x1a034`).
    pub tap_click_sound: bool,
    /// `+0x0F` (`N:0x1a035`).
    pub adjust_click_sound: bool,
    /// `+0x11` bit 0 (`N:0x1a037`, word `+0x10..+0x11` mask `0x0001`).
    pub ctrl_flag: bool,
    /// `+0x11` bit 7 (`N:0x1a037` sign bit, `N:0x158f4` always-on audio trigger).
    pub audio_trigger_always: bool,
    /// `+0x12..+0x13` BE `u16` (`N:0x1a038`).
    pub pre_tap_count: u16,
    /// `+0x14..+0x17` BE `u32` (`N:0x1a03a`, audio-trigger debounce ticks, `0..=199`;
    /// default `12 = tap_step >> 4`, updated by `C:0x2c778` and read at `N:0x1592c`).
    pub debounce_ticks: u32,
    /// `+0x19` bit 0 (`N:0x1a03f`).
    pub record_tempo: bool,
    /// `+0x19` bit 1 (`N:0x1a03f`).
    pub smooth_no_snap: bool,
    /// +0x1B, N:1a041. P_USER 25 sets the same run/clock switch.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub human_touch_sync: bool,
    /// `+0x1C` low nibble (`0x90 | ch`).
    pub midi_trigger_channel: u8,
    /// N:18d00 generates a synthetic 8-tick Note On with this key
    /// and velocity. These two bytes are independent, not a range.
    #[cfg_attr(feature = "wasm", serde(rename = "midiNote", alias = "midiMinNote"))]
    pub midi_min_note: u8,
    #[cfg_attr(feature = "wasm", serde(rename = "midiVelocity", alias = "midiMaxNote"))]
    pub midi_max_note: u8,
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub raw: [u8; 32],
}

impl Default for TempoInterpreterConfig {
    /// Exact Notator SL 3.21 initial `N:0x1a026..0x1a045` bytes.
    fn default() -> Self {
        Self::from_raw([
            0x00, 0x00, 0x00, 0x00, 0x00, 0x9F, 0x00, 0x12, 0x00, 0xC0, 0x00, 0x02, 0x00, 0xC8,
            0x00, 0x01, 0x00, 0x01, 0x00, 0x04, 0x00, 0x00, 0x00, 0x0C, 0x00, 0x01, 0x00, 0x00,
            0x90, 0x3C, 0x40, 0x00,
        ])
    }
}

impl TempoInterpreterConfig {
    pub fn accepts_tap(&self, status: u8, velocity: u8) -> bool {
        self.active && (0x90..=(0x90 | (self.midi_input_last_channel & 15))).contains(&status)
            && (1..=127).contains(&velocity)
    }

    pub fn from_raw(raw: [u8; 32]) -> Self {
        Self {
            active: raw[0x05] >= 0x90,
            midi_input_last_channel: if raw[0x05] > 0x9f { 15 } else { raw[0x05] & 15 },
            window_disabled: raw[0x06] & 0x80 != 0,
            window_ticks: raw[0x07],
            tap_step_ticks: u16::from_be_bytes([raw[0x08], raw[0x09]]),
            tap_step_index: raw[0x0A].min(10),
            response_shift: raw[0x0B].min(8),
            max_step_bpm100: u16::from_be_bytes([raw[0x0C], raw[0x0D]]).min(999),
            tap_click_sound: raw[0x0E] != 0,
            adjust_click_sound: raw[0x0F] != 0,
            ctrl_flag: raw[0x11] & 0x01 != 0,
            audio_trigger_always: raw[0x11] & 0x80 != 0,
            pre_tap_count: u16::from_be_bytes([raw[0x12], raw[0x13]]),
            debounce_ticks: u32::from_be_bytes([raw[0x14], raw[0x15], raw[0x16], raw[0x17]]).min(199),
            record_tempo: raw[0x19] & 0x01 != 0,
            smooth_no_snap: raw[0x19] & 0x02 != 0,
            human_touch_sync: raw[0x1B] != 0,
            midi_trigger_channel: raw[0x1C] & 0x0F,
            midi_min_note: raw[0x1D].clamp(1, 126),
            midi_max_note: raw[0x1E].clamp(1, 127),
            raw,
        }
    }

    pub fn to_raw(&self) -> [u8; 32] {
        let mut r = self.raw;
        let old = Self::from_raw(self.raw);
        if old.active != self.active || old.midi_input_last_channel != self.midi_input_last_channel {
            r[0x05] = (if self.active { 0x90 } else { r[0x05] & 0x70 }) | (self.midi_input_last_channel & 15);
        }
        r[0x06] = (r[0x06] & !0x80) | ((self.window_disabled as u8) << 7);
        r[0x07] = self.window_ticks;
        r[0x08..0x0A].copy_from_slice(&self.tap_step_ticks.to_be_bytes());
        r[0x0A] = self.tap_step_index.min(10);
        r[0x0B] = self.response_shift.min(8);
        r[0x0C..0x0E].copy_from_slice(&self.max_step_bpm100.min(999).to_be_bytes());
        r[0x0E] = self.tap_click_sound as u8;
        r[0x0F] = self.adjust_click_sound as u8;
        r[0x11] = (r[0x11] & !0x81)
            | (self.ctrl_flag as u8)
            | ((self.audio_trigger_always as u8) << 7);
        r[0x12..0x14].copy_from_slice(&self.pre_tap_count.to_be_bytes());
        r[0x14..0x18].copy_from_slice(&self.debounce_ticks.min(199).to_be_bytes());
        r[0x19] = (r[0x19] & !0x03)
            | (self.record_tempo as u8)
            | ((self.smooth_no_snap as u8) << 1);
        if old.human_touch_sync != self.human_touch_sync {
            r[0x1B] = u8::from(self.human_touch_sync);
        }
        r[0x1C] = 0x90 | (self.midi_trigger_channel & 0x0F);
        r[0x1D] = self.midi_min_note.clamp(1, 126);
        r[0x1E] = self.midi_max_note.clamp(1, 127);
        r
    }

    /// Recompute `tap_step_ticks`, `window_ticks`, and `debounce_ticks` from `tap_step_index`
    /// exactly as `C:0x2c75e..0x2c778` does.
    pub fn apply_step_index(&mut self, index: u8, hi_res_1536: bool) {
        let idx = (index as usize).min(10);
        self.tap_step_index = idx as u8;
        let base = TAP_STEP_TABLE[idx];
        let step = if idx <= 9 && hi_res_1536 {
            base * 2
        } else {
            base
        };
        self.tap_step_ticks = step;
        self.window_ticks = TAP_WINDOW_TABLE[idx];
        self.debounce_ticks = (step >> 4) as u32;
    }
}

// ── 1. Exact 68k Fixed-Point SMPTE <-> Tick Math ────────────────────────────

/// Active SMPTE rate constant `C:0x468de`:
/// `[1200, 1250, 1500, 1500]` in `1/768`, `[600, 625, 750, 750]` in `1/1536`.
pub fn smpte_rate(fps: SmpteFps, hi_res_1536: bool) -> i32 {
    fps.fittime_rate(hi_res_1536)
}

/// Quarter-note grid step in file ticks (`192` in `1/768`, `384` in `1/1536`).
pub fn quarter_grid_ticks(hi_res_1536: bool) -> u32 {
    if hi_res_1536 { 384 } else { 192 }
}

/// Exact `C:0x2c4ce` / `C:0x3cecc`: convert file-tick delta -> SMPTE subframe delta.
/// `smpte_delta = fittime_div_10000(dt * rate[fps], 2 * tempo_10000)`.
pub fn ticks_to_smpte_delta(dt: u32, tempo_10000: u32, fps: SmpteFps, hi_res_1536: bool) -> u32 {
    let tempo = tempo_10000.max(1) as i32;
    let rate = smpte_rate(fps, hi_res_1536);
    let num = (dt as i64).saturating_mul(rate as i64).clamp(i32::MIN as i64, i32::MAX as i64) as i32;
    let den = tempo.saturating_mul(2);
    fittime_div_10000(num, den).max(0) as u32
}

/// Exact `C:0x399fc`: convert SMPTE subframe delta -> file-tick delta.
pub fn smpte_delta_to_ticks(ds: u32, bpm100: u16, fps: SmpteFps, hi_res_1536: bool) -> u32 {
    if bpm100 == 0 {
        return 0;
    }
    let rate = smpte_rate(fps, hi_res_1536) as u64;
    let ds64 = ds as u64;
    if bpm100 > 15_000 {
        ((ds64 * (bpm100 >> 1) as u64) / (25 * rate)) as u32
    } else {
        ((ds64 * bpm100 as u64) / (50 * rate)) as u32
    }
}

/// Exact `N:0x1648c`: interpolate raw tick from a Slot 5 anchor `(prev_tick, prev_smpte, prev_bpm100)`.
pub fn smpte_interp_tick(
    prev_tick: u32,
    prev_smpte: u32,
    prev_bpm100: u16,
    cur_smpte: u32,
    fps: SmpteFps,
    hi_res_1536: bool,
) -> u32 {
    if cur_smpte <= prev_smpte || prev_bpm100 == 0 {
        return prev_tick;
    }
    let divisor = 25 * smpte_rate(fps, hi_res_1536) as u64;
    let delta_sf = (cur_smpte - prev_smpte) as u64;
    let add = ((delta_sf * prev_bpm100 as u64) / divisor) >> 1;
    prev_tick.saturating_add(add as u32).min(0x000F_EFFF)
}

// ── 2. Event Record Codecs (`P_USER 1`, `P_USER 2`, `P_USER 21..=24`) ───────

/// Decode a `P_USER 1` absolute tempo [`Event`] (`C:0x29d78`, `C:0x3cde2`, `C:0x29ee4`).
pub fn decode_tempo_event(ev: &Event) -> Option<TempoEvent> {
    if ev.status() != 0x7 || ev.data1() != 1 {
        return None;
    }
    if let Some(ext) = ev.ext.first() {
        if ext[0] & 0x80 != 0 {
            let bpm100 = u16::from_be_bytes([ext[4], ext[5]]) as u32;
            let sub = (ev.lead[4] >> 1) as u32;
            let tempo_10000 = bpm100 * 100 + sub;
            let ext_w = u32::from_be_bytes([ext[0], ext[1], ext[2], ext[3]]);
            let smpte_subframes = if ext_w & EXT_FLAG_TEMPO_ONLY != 0 {
                None
            } else {
                Some(ext_w & 0x3FFF_FFFF)
            };
            return Some(TempoEvent {
                tick: ev.position(),
                tempo_10000,
                smpte_subframes,
                legacy_6byte: false,
                quant: ev.quant(),
            });
        }
    }
    // Legacy 6-byte `P_USER 1` (`C:0x29ee4` / `N:0x145be`): bit 3 of channel nibble is bit 7!
    let bpm_8bit = (((ev.channel() & 0x08) as u32) << 4) | ((ev.lead[4] >> 1) as u32);
    Some(TempoEvent {
        tick: ev.position(),
        tempo_10000: bpm_8bit * 10_000,
        smpte_subframes: None,
        legacy_6byte: true,
        quant: ev.quant(),
    })
}

/// Encode a [`TempoEvent`] into a Notator SL 3.21 [`Event`] (12B lead+ext or legacy 6B).
pub fn encode_tempo_event(t: &TempoEvent) -> Event {
    let tick = t.tick.min(0x000F_FFFE);
    if t.legacy_6byte {
        let bpm = (t.tempo_10000 / 10_000).min(255) as u8;
        let ch = if bpm & 0x80 != 0 { 0x08 } else { 0x00 };
        return Event::new(0x7, 1, tick, bpm & 0x7F, ch, t.quant);
    }
    let clamped = t.tempo_10000.min(TEMPO_10000_MAX);
    let bpm100 = (clamped / 100) as u16;
    let sub = (clamped % 100) as u8;
    let mut ev = Event::new(0x7, 1, tick, sub & 0x7F, 0, t.quant);
    let ext_w = match t.smpte_subframes {
        Some(sf) => EXT_FLAG_PRESENT | (sf & 0x3FFF_FFFF),
        None => EXT_FLAG_PRESENT | EXT_FLAG_TEMPO_ONLY,
    };
    let wb = ext_w.to_be_bytes();
    let bb = bpm100.to_be_bytes();
    ev.ext.push([wb[0], wb[1], wb[2], wb[3], bb[0], bb[1]]);
    ev
}

/// Decode a `P_USER 2` relative tempo event (`N:0x1423c`).
pub fn decode_relative_tempo_event(ev: &Event) -> Option<RelativeTempoEvent> {
    if ev.status() != 0x7 || ev.data1() != 2 {
        return None;
    }
    let d2_8bit = (((ev.channel() & 0x08) as i16) << 4) | ((ev.lead[4] >> 1) as i16);
    Some(RelativeTempoEvent {
        tick: ev.position(),
        bpm_offset: d2_8bit - 128,
    })
}

/// Encode a `P_USER 2` relative tempo event.
pub fn encode_relative_tempo_event(r: &RelativeTempoEvent) -> Event {
    let raw = (r.bpm_offset.clamp(-128, 127) + 128) as u8;
    let ch = if raw & 0x80 != 0 { 0x08 } else { 0x00 };
    Event::new(0x7, 2, r.tick.min(0x000F_FFFE), raw & 0x7F, ch, 0x10)
}

/// Decode a `P_USER 21..=24` Human Touch event (`N:0x142d6..0x14305`).
pub fn decode_human_touch_event(ev: &Event) -> Option<HumanTouchEvent> {
    if ev.status() != 0x7 {
        return None;
    }
    let kind = match ev.data1() {
        21 => HumanTouchKind::Click,
        22 => HumanTouchKind::GateHigh,
        23 => HumanTouchKind::GateLow,
        24 => HumanTouchKind::Strobe4Phase,
        _ => return None,
    };
    Some(HumanTouchEvent {
        tick: ev.position(),
        kind,
        data2: ev.data2(),
    })
}

/// Encode a `P_USER 21..=24` Human Touch event.
pub fn encode_human_touch_event(h: &HumanTouchEvent) -> Event {
    let sub = match h.kind {
        HumanTouchKind::Click => 21,
        HumanTouchKind::GateHigh => 22,
        HumanTouchKind::GateLow => 23,
        HumanTouchKind::Strobe4Phase => 24,
    };
    Event::new(0x7, sub, h.tick.min(0x000F_FFFE), h.data2 & 0x7F, 0, 0x10)
}

// ── 3. `.REF` File Format I/O (`C:0x18c86`, `C:0x18ca2`, `C:0x19422`) ───────

/// Parse raw `.REF` bytes into a [`TrackBlock`] (upgrading legacy 32-byte header
/// `hdr[0x02] == 0x20` to 44 bytes and zeroing `+0x1E`, matching `C:0x18a5e` / `C:0x19542`).
pub fn parse_ref_block(bytes: &[u8]) -> Result<TrackBlock, FileOpError> {
    if bytes.len() < 0x20 + RECORD_LEN {
        return Err(FileOpError::TooSmall);
    }
    let (mut header, payload_start) = if bytes[0x02] == 0x20 {
        let mut h = [0u8; TRACK_HEADER_LEN];
        h[..0x20].copy_from_slice(&bytes[..0x20]);
        h[0x02] = TRACK_HEADER_LEN as u8;
        (h, 0x20usize)
    } else if bytes.len() >= TRACK_HEADER_LEN + RECORD_LEN {
        let mut h = [0u8; TRACK_HEADER_LEN];
        h.copy_from_slice(&bytes[..TRACK_HEADER_LEN]);
        (h, TRACK_HEADER_LEN)
    } else {
        return Err(FileOpError::TooSmall);
    };
    // `C:0x19542`: clear aux byte `+0x1E`; `C:0x18a5e`: clear invalid ghost link.
    header[0x1E] = 0;
    let ghost = u16::from_be_bytes([header[0x14], header[0x15]]);
    if ghost as usize >= SLOT_COUNT {
        header[0x14] = 0;
        header[0x15] = 0;
    }

    let mut events: Vec<Event> = Vec::new();
    let mut leading_ext: Vec<Record> = Vec::new();
    let mut end_mark: Record = [0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00];
    let mut pos = payload_start;
    while pos + RECORD_LEN <= bytes.len() {
        let rec: Record = bytes[pos..pos + RECORD_LEN].try_into().unwrap();
        pos += RECORD_LEN;
        if is_end_mark(&rec) {
            end_mark = rec;
            break;
        }
        if is_extension(&rec) {
            if let Some(last) = events.last_mut() {
                last.ext.push(rec);
            } else {
                leading_ext.push(rec);
            }
        } else {
            events.push(Event {
                lead: rec,
                ext: Vec::new(),
            });
        }
    }

    Ok(TrackBlock {
        header,
        leading_ext,
        events,
        end_mark,
        trailer: Vec::new(),
    })
}

/// Serialize a [`TrackBlock`] to exact `.REF` file bytes (`C:0x18ca2`: header + records + end mark).
pub fn serialize_ref_block(t: &TrackBlock) -> Vec<u8> {
    let mut out = Vec::with_capacity(
        TRACK_HEADER_LEN
            + (t.leading_ext.len()
                + t.events.iter().map(|e| 1 + e.ext.len()).sum::<usize>()
                + 1)
                * RECORD_LEN,
    );
    // The in-memory header already includes the display defaults. A
    // legacy size byte would misalign every event in the exported .REF.
    let mut header = t.header;
    if header[2] == LEGACY_TRACK_HEADER_LEN as u8 {
        header[2] = TRACK_HEADER_LEN as u8;
    }
    out.extend_from_slice(&header);
    for rec in &t.leading_ext {
        out.extend_from_slice(rec);
    }
    for ev in &t.events {
        out.extend_from_slice(&ev.lead);
        for ext in &ev.ext {
            out.extend_from_slice(ext);
        }
    }
    out.extend_from_slice(&t.end_mark);
    out
}

/// Save `Slot 5` (`SLOT_REF`) to raw `.REF` bytes (`C:0x18ca2`).
/// Returns `Err(FileOpError::EmptySlot)` if Slot 5 is unallocated.
pub fn save_ref(img: &SonImage) -> Result<Vec<u8>, FileOpError> {
    let Some(t) = img.track(SLOT_REF) else {
        return Err(FileOpError::EmptySlot);
    };
    Ok(serialize_ref_block(t))
}

/// Load `.REF` bytes into `Slot 5` (`SLOT_REF`) matching `C:0x18c86 -> C:0x19422(5) -> C:0x2c2c0`:
/// upgrades legacy 32B header, clears `+0x1E`, does NOT sort, saves old Slot 5 to `SLOT_UNDO` (`hdr 0x24 = 5`),
/// and validates `hdr[+0x05]` FPS (`> 3` falls back to 25 fps).
pub fn load_ref(img: &mut SonImage, bytes: &[u8]) -> Result<RefTrackHeader, FileOpError> {
    let mut tb = parse_ref_block(bytes)?;
    // `C:0x2c31c`: invalid FPS falls back to 1 (25 fps).
    if tb.header[0x05] > 3 {
        tb.header[0x05] = 1;
    }
    let hdr = RefTrackHeader::from_raw(tb.header);
    commit_track_unmarked(img, SLOT_REF, tb);
    Ok(hdr)
}

// ── 4. Slot 5 Inspection & SMPTE <-> Tick Conversion ────────────────────────

/// Read Slot 5 header and all decoded `P_USER 1` tempo events.
pub fn read_ref_track(img: &SonImage) -> Option<(RefTrackHeader, Vec<TempoEvent>)> {
    let t = img.track(SLOT_REF)?;
    let hdr = RefTrackHeader::from_raw(t.header);
    let events: Vec<TempoEvent> = t.events.iter().filter_map(decode_tempo_event).collect();
    Some((hdr, events))
}

/// Convert raw file tick -> SMPTE subframes via Slot 5 (`N:0x187e8` + `C:0x39b48`).
pub fn tick_to_smpte(img: &SonImage, raw_tick: u32) -> Option<u32> {
    let (hdr, events) = read_ref_track(img)?;
    if events.is_empty() {
        return None;
    }
    let tick = raw_tick.min(0x000F_FFFE);
    if tick < events[0].tick {
        return None;
    }
    let anchor = events.iter().rfind(|e| e.tick <= tick)?;
    let anchor_sf = anchor.smpte_subframes?;
    let dt = tick - anchor.tick;
    // `C:0x39b80`: `cmp.l #0x300, D4; ble 0x39b8c; moveq #3, D0`
    if dt > 0x300 {
        return None;
    }
    let bpm100 = (anchor.tempo_10000 / 100) as u16;
    // `C:0x39b94`: if `bpm100 == 0`, delta = 0 (returns `anchor_sf`, not error).
    if bpm100 == 0 {
        return Some(anchor_sf);
    }
    let hi_res = img.ticks_per_quarter() > 192;
    let rate = smpte_rate(hdr.fps(), hi_res) as u64;
    let add = (dt as u64 * 50 * rate) / bpm100 as u64;
    Some(anchor_sf.saturating_add(add as u32))
}

/// Convert SMPTE subframes -> raw file tick via Slot 5 (`C:0x3d312` + `C:0x399fc`).
pub fn smpte_to_tick(img: &SonImage, smpte: u32, snap_to_frame: bool) -> Option<u32> {
    let (hdr, events) = read_ref_track(img)?;
    // C:3d38a needs both the current and following event. The last
    // anchor ends the search, even for an exact match.
    if events.len() < 2 {
        return None;
    }
    let sf = if snap_to_frame {
        // `C:0x3d33a..0x3d34e`: `add.l #0x14, D4` (`+20`, rounds up iff `smpte % 80 >= 60`).
        let s = smpte.saturating_add(20);
        s - (s % 80)
    } else {
        smpte
    };
    let last_sf = events.last()?.smpte_subframes?;
    if sf >= last_sf {
        return None;
    }
    // C:3d352 tests the *next* time. A lead-in before the first point
    // therefore uses the first tempo with a negative subframe distance.
    // C:399fc truncates signed division toward zero. Only expose results
    // that can be represented as song positions, including pickups.
    let position = events.iter().skip(1).position(|e| e.smpte_subframes.is_some_and(|s| s > sf))?;
    let anchor = &events[position];
    let anchor_sf = anchor.smpte_subframes?;
    let bpm100 = (anchor.tempo_10000 / 100) as u16;
    let hi_res = img.ticks_per_quarter() > 192;
    let dt = smpte_delta_to_ticks(sf.abs_diff(anchor_sf), bpm100, hdr.fps(), hi_res);
    if sf < anchor_sf {
        anchor.tick.checked_sub(dt)
    } else {
        anchor.tick.checked_add(dt).filter(|t| *t <= 0x000F_FFFE)
    }
}

// ── 5. Sync Reference Operations (`C:0x3ce14`, `0x2c40a`, `0x2c382`, `0x3d0a6`)

/// Default Slot 0 template header copied by `C:0x1a5c0` (`trap #8 0x0c(0x72)`)
/// when initializing Slot 1 -> Slot 5 (`C:0x3cf10`).
fn default_slot0_header(img: &SonImage) -> [u8; TRACK_HEADER_LEN] {
    if let Some(b) = img.blocks.iter().find(|b| b.slot == SLOT_EMPTY) {
        if let BlockData::Track(t) = &b.data {
            return t.header;
        }
    }
    let mut h = [0u8; TRACK_HEADER_LEN];
    h[0x02] = TRACK_HEADER_LEN as u8;
    h[0x03] = 0x01;
    h[0x04] = 0x0A;
    h[0x20..0x2C].copy_from_slice(&[
        0x9C, 0x22, 0x20, 0x39, 0x38, 0x00, 0x80, 0x21, 0x00, 0x00, 0x02, 0x23,
    ]);
    h
}

fn make_ref_header(img: &SonImage, fps: SmpteFps, origin: RefOrigin) -> [u8; TRACK_HEADER_LEN] {
    let mut h = default_slot0_header(img);
    h[0x02] = TRACK_HEADER_LEN as u8;
    h[0x05] = fps as u8;
    h[0x06] = origin.to_byte();
    h[0x16..0x1E].copy_from_slice(&REF_DEFAULT_NAME);
    h
}

/// Emit quarter-note grid `P_USER 1` + SMPTE events on `[start_tick..=end_tick]` (`C:0x3cfa6`).
/// Uses `do-while` loop semantics matching `C:0x3d020..0x3d086` (always emits `start_tick` once).
fn emit_ref_segment(
    out: &mut Vec<Event>,
    start_tick: u32,
    end_tick: u32,
    tempo_10000: u32,
    start_smpte: u32,
    fps: SmpteFps,
    hi_res_1536: bool,
) {
    let step = quarter_grid_ticks(hi_res_1536);
    let mut tick = start_tick;
    loop {
        if tick > 0x000F_FFFE {
            break;
        }
        let dt = tick - start_tick;
        let sf = start_smpte.saturating_add(ticks_to_smpte_delta(dt, tempo_10000, fps, hi_res_1536));
        out.push(encode_tempo_event(&TempoEvent {
            tick,
            tempo_10000,
            smpte_subframes: Some(sf),
            legacy_6byte: false,
            quant: 0x10,
        }));
        match tick.checked_add(step) {
            Some(next) if next <= end_tick => tick = next,
            _ => break,
        }
    }
}

/// Create a Fixed-Tempo Reference Track in `Slot 5` (`C:0x3ce14(copy = 0)`).
/// Commits via `SLOT_UNDO` (`hdr 0x24 = 5`), names `"*created"`, sets `hdr[+0x05] = fps`, `hdr[+0x06] = 99`.
pub fn create_fixed_ref(
    img: &mut SonImage,
    start_tick: u32,
    end_tick: u32,
    tempo_10000: u32,
    start_smpte: u32,
    fps: SmpteFps,
) -> usize {
    let hi_res = img.ticks_per_quarter() > 192;
    let clamped_tempo = tempo_10000.clamp(TEMPO_10000_MIN, TEMPO_10000_MAX);
    let mut events = Vec::new();
    emit_ref_segment(
        &mut events,
        start_tick,
        end_tick,
        clamped_tempo,
        start_smpte,
        fps,
        hi_res,
    );
    let count = events.len();
    let tb = TrackBlock {
        header: make_ref_header(img, fps, RefOrigin::Fixed),
        leading_ext: Vec::new(),
        events,
        end_mark: [0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00],
        trailer: Vec::new(),
    };
    commit_track_unmarked(img, SLOT_REF, tb);
    count
}

/// Copy `P_USER 1` tempo events from `src_slot` onto a clean quarter-note Reference Track in `Slot 5`
/// (`C:0x3ce14(copy != 0)`, `C:0x3cd5e`, `C:0x3ce78..0x3cf06`).
///
/// Exact 3.21 rules:
/// - Skips source events `< start_tick` without altering `initial_tempo_10000` (`C:0x3cda4`).
/// - Processes all source `P_USER 1` events `>= start_tick` (including past `end_tick`, without
///   clamping source tempos).
/// - After processing `>= 1` source events, emits trailing `[cur_tick..=end_tick]` ONLY when
///   `cur_tick < end_tick` (strict `<`, `C:0x3cef4`).
pub fn copy_track_tempo_to_ref(
    img: &mut SonImage,
    src_slot: u16,
    start_tick: u32,
    end_tick: u32,
    initial_tempo_10000: u32,
    start_smpte: u32,
    fps: SmpteFps,
) -> usize {
    let hi_res = img.ticks_per_quarter() > 192;
    let src_events: Vec<TempoEvent> = img
        .track(src_slot)
        .map(|t| t.events.iter().filter_map(decode_tempo_event).collect())
        .unwrap_or_default();

    let mut cur_tick = start_tick;
    let mut cur_tempo = initial_tempo_10000;
    let mut cur_smpte = start_smpte;
    let mut events = Vec::new();
    let mut saw_src = false;

    for ev in src_events {
        // `C:0x3cda4`: skip source events strictly before `start_tick` without modifying `cur_tempo`.
        if ev.tick < start_tick {
            continue;
        }
        saw_src = true;
        if ev.tick > cur_tick {
            emit_ref_segment(
                &mut events,
                cur_tick,
                ev.tick - 1,
                cur_tempo,
                cur_smpte,
                fps,
                hi_res,
            );
            cur_smpte = match ev.smpte_subframes {
                Some(anchor_sf) => anchor_sf,
                None => cur_smpte.saturating_add(ticks_to_smpte_delta(
                    ev.tick - cur_tick,
                    cur_tempo,
                    fps,
                    hi_res,
                )),
            };
            cur_tick = ev.tick;
        } else if let Some(anchor_sf) = ev.smpte_subframes {
            cur_smpte = anchor_sf;
        }
        if ev.tempo_10000 > 0 {
            cur_tempo = ev.tempo_10000;
        }
    }

    // `C:0x3cef0..0x3cef4`: emit trailing segment only if no source events were seen OR `cur_tick < end_tick`.
    if !saw_src || cur_tick < end_tick {
        emit_ref_segment(
            &mut events,
            cur_tick,
            end_tick,
            cur_tempo,
            cur_smpte,
            fps,
            hi_res,
        );
    }

    let count = events.len();
    let tb = TrackBlock {
        header: make_ref_header(img, fps, RefOrigin::Variable),
        leading_ext: Vec::new(),
        events,
        end_mark: [0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00],
        trailer: Vec::new(),
    };
    commit_track_unmarked(img, SLOT_REF, tb);
    count
}

/// Overwrite/recalculate Fixed Tempo in Slot 5 in-place, preserving existing event count (`C:0x2c40a`).
/// Returns `false` if Slot 5 is unallocated.
pub fn overwrite_fixed_ref(
    img: &mut SonImage,
    start_tick: u32,
    start_smpte: u32,
    tempo_10000: u32,
) -> bool {
    let hi_res = img.ticks_per_quarter() > 192;
    let step = quarter_grid_ticks(hi_res);
    let tempo = tempo_10000.clamp(TEMPO_10000_MIN, TEMPO_10000_MAX);
    let Some(t) = img.track_mut(SLOT_REF) else {
        return false;
    };
    let fps = SmpteFps::from_code(if t.header[0x05] <= 3 { t.header[0x05] } else { 1 });
    let mut tick = start_tick;
    for ev in &mut t.events {
        if ev.status() != 0x7 || ev.data1() != 1 {
            continue;
        }
        let dt = tick.saturating_sub(start_tick);
        let sf = start_smpte.saturating_add(ticks_to_smpte_delta(dt, tempo, fps, hi_res));
        *ev = encode_tempo_event(&TempoEvent {
            tick,
            tempo_10000: tempo,
            smpte_subframes: Some(sf),
            legacy_6byte: false,
            quant: 0x10,
        });
        tick = tick.saturating_add(step).min(0x000F_FFFE);
    }
    true
}

/// Shift every `P_USER 1` SMPTE anchor in Slot 5 in-place (`C:0x2c382`, no Undo).
pub fn shift_ref_smpte(img: &mut SonImage, delta_subframes: i32) -> bool {
    let Some(t) = img.track_mut(SLOT_REF) else {
        return false;
    };
    for ev in &mut t.events {
        if ev.status() == 0x7 && ev.data1() == 1 {
            if let Some(ext) = ev.ext.first_mut() {
                if ext[0] & 0x80 != 0 && ext[0] & 0x40 == 0 {
                    let cur = u32::from_be_bytes([ext[0], ext[1], ext[2], ext[3]]) & 0x3FFF_FFFF;
                    let shifted = (cur as i64 + delta_subframes as i64).clamp(0, 0x3FFF_FFFF) as u32;
                    let wb = (EXT_FLAG_PRESENT | shifted).to_be_bytes();
                    ext[0..4].copy_from_slice(&wb);
                }
            }
        }
    }
    true
}

/// Shift every lead event tick in Slot 5 in-place (`trap #8 0x26`, `N:0x1582c`, clamps `0..=0xFFFFF`).
pub fn shift_ref_ticks(img: &mut SonImage, delta_ticks: i32) -> bool {
    let Some(t) = img.track_mut(SLOT_REF) else {
        return false;
    };
    for ev in &mut t.events {
        let shifted = (ev.position() as i64 + delta_ticks as i64).clamp(0, 0x000F_FFFE) as u32;
        ev.set_position(shifted);
    }
    true
}

/// Delete Slot 5 to `SLOT_UNDO` (`trap #8 0x19`, `N:0x1505c`: moves Slot 5 -> Slot 2, `hdr 0x24 = 5`).
pub fn delete_ref_track(img: &mut SonImage) -> bool {
    let Some(idx) = img.block_index(SLOT_REF) else {
        return false;
    };
    img.delete_block(SLOT_UNDO);
    let idx = img.block_index(SLOT_REF).unwrap_or(idx);
    img.blocks[idx].slot = SLOT_UNDO;
    img.set_param_u16(0x024, SLOT_REF);
    true
}

/// Smooth / Thin / Recalc / Resample recorded Slot 5 (`C:0x3d0a6 -> 0x3d1ec -> 0x3d136 -> 0x3ce14`).
///
/// 1. Sorts Slot 5 and recalculates `bpm100` from adjacent `(tick, smpte)` intervals
///    with the authentic `-1` subframe bias (`C:0x3d2b2`).
/// 2. Runs the sliding-window jitter thinner (`C:0x3d136`): strips interior oscillating
///    points where trend accumulator `|D7| <= 1` (up to 16 events per window).
/// 3. Recomputes `bpm100` across surviving anchors and resamples onto a clean quarter-note
///    grid via [`copy_track_tempo_to_ref`] (committing with `SLOT_UNDO`).
///
/// Returns `Some(thinned_count)` or `None` if Slot 5 has `< 2` valid SMPTE anchors.
pub fn smooth_and_rebuild_ref(img: &mut SonImage) -> Option<usize> {
    let hi_res = img.ticks_per_quarter() > 192;
    let quarter = quarter_grid_ticks(hi_res);
    let song_tempo = {
        let raw = img.param_u32(P_TEMPO_PRECISE);
        if raw >= TEMPO_10000_MIN { raw } else { 1_200_000 }
    };

    let (fps, mut anchors): (SmpteFps, Vec<(u32, u32, u16)>) = {
        let t = img.track_mut(SLOT_REF)?;
        resort(t);
        let fps = SmpteFps::from_code(if t.header[0x05] <= 3 { t.header[0x05] } else { 1 });
        let v: Vec<(u32, u32, u16)> = t
            .events
            .iter()
            .filter_map(decode_tempo_event)
            .filter_map(|e| Some((e.tick, e.smpte_subframes?, (e.tempo_10000 / 100) as u16)))
            .collect();
        (fps, v)
    };
    if anchors.len() < 2 {
        return None;
    }

    let rate = smpte_rate(fps, hi_res) as i64;
    // `C:0x3d1ec..0x3d30a`: when `ds <= 0`, leaves existing `bpm100` untouched;
    // writes raw `u16` quotient without `[2500, 25000]` clamping.
    let recalc_bpm100 = |list: &mut [(u32, u32, u16)]| {
        for i in 0..list.len() - 1 {
            let dt = list[i + 1].0.saturating_sub(list[i].0) as i64;
            // `C:0x3d2b2`: authentic `-1` subframe bias.
            let ds = (list[i + 1].1 as i64 - list[i].1 as i64) - 1;
            if ds > 0 && dt > 0 {
                list[i].2 = ((dt * 50 * rate) / ds) as u16;
            }
        }
        if list.len() >= 2 {
            list[list.len() - 1].2 = list[list.len() - 2].2;
        }
    };

    // Pass 1 BPM100 recalc (`C:0x3d1ec`).
    recalc_bpm100(&mut anchors);

    // Exact 68k jitter-thinning smoother (`C:0x3d136..0x3d1ea`).
    let mut keep = vec![true; anchors.len()];
    let mut d3: i16 = 0x2EE0; // 12000
    let mut cur: usize = 0;
    'outer: loop {
        let win: u32 = if d3 > 0x2710 { quarter } else { quarter >> 1 };
        let d5 = anchors[cur].0.saturating_add(win);
        let mut d6: usize = 16; // 0x10
        let mut d7: i16 = 0;
        let start_idx = cur;
        let mut d4: usize = 0;
        while d4 <= d6 {
            if cur + 1 >= anchors.len() {
                break 'outer;
            }
            cur += 1;
            if anchors[cur].0 >= d5 {
                d6 = d4;
                break;
            }
            d3 = anchors[cur - 1].2 as i16;
            let next_b = anchors[cur].2 as i16;
            if d3 < next_b {
                d7 += 1;
            }
            if d3 > next_b {
                d7 -= 1;
            }
            d4 += 1;
        }
        if (-1..=1).contains(&d7) {
            for k in 1..=d6 {
                if start_idx + k < keep.len() {
                    keep[start_idx + k] = false;
                }
            }
        }
    }

    let before_len = anchors.len();
    let mut thinned: Vec<(u32, u32, u16)> = anchors
        .into_iter()
        .zip(keep)
        .filter_map(|(a, k)| k.then_some(a))
        .collect();
    let thinned_count = before_len - thinned.len();

    // Pass 2 BPM100 recalc across surviving anchors (`C:0x3d1ec`).
    recalc_bpm100(&mut thinned);

    let start_tick = thinned[0].0;
    let start_smpte = thinned[0].1;
    let end_tick = thinned.last()?.0;

    // Write thinned anchors into Slot 5 first, then resample via `copy_track_tempo_to_ref` (`C:0x3cd22`).
    if let Some(t) = img.track_mut(SLOT_REF) {
        t.events = thinned
            .iter()
            .map(|&(tick, sf, bpm100)| {
                encode_tempo_event(&TempoEvent {
                    tick,
                    tempo_10000: (bpm100 as u32) * 100,
                    smpte_subframes: Some(sf),
                    legacy_6byte: false,
                    quant: 0x10,
                })
            })
            .collect();
    }
    copy_track_tempo_to_ref(img, SLOT_REF, start_tick, end_tick, song_tempo, start_smpte, fps);
    Some(thinned_count)
}

/// Unitor Learn Mode (`CR3 0x8e..0x90`, `C:0x11cb4`, `C:0x13a54`, `N:0x18510..0x18574`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum UnitorLearnMode {
    /// `CR3 0x8e` (`D7=-1`, `N:0x19fd9=0xB1`): records at every Tap / Click pulse.
    SmpteTap,
    /// `CR3 0x8f` (`D7=1`, `N:0x19fd9=0xA3`): records on `0xFA` Start and every 6th `0xF8` pulse (`1/16`).
    SmpteMidi,
    /// `CR3 0x90` (`D7=2`, `N:0x19fd9=0xA0`): records on start and internal tempo changes.
    SmpteIntern,
}

/// Captured anchor pair recorded into Slot 5 by `N:0x18510..0x18574`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct UnitorLearnAnchor {
    pub raw_tick: u32,
    pub smpte_subframes: u32,
    pub bpm_100: u16,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub bpm_frac: u8,
}

/// Stateful capture helper mirroring `NOTATOR.PRG`'s live Unitor learn interrupt triggers.
#[derive(Debug, Clone)]
pub struct UnitorLearnRecorder {
    pub mode: UnitorLearnMode,
    pub fps: SmpteFps,
    clock_countdown: u8,
    anchors: Vec<UnitorLearnAnchor>,
}

impl UnitorLearnRecorder {
    pub fn new(mode: UnitorLearnMode, fps: SmpteFps) -> Self {
        Self {
            mode,
            fps,
            clock_countdown: 0,
            anchors: Vec::new(),
        }
    }

    pub fn record_tap(&mut self, raw_tick: u32, smpte_subframes: u32, tempo_10000: u32) {
        self.push_anchor(raw_tick, smpte_subframes, tempo_10000);
    }

    /// Mirror `N:0x18a7e` / `N:0x1891a..0x1893c`: records on `0xFA` Start (`is_start`) and
    /// then every 6th `0xF8` MIDI Clock pulse (reload `0x1a34a = 5` after decrement hits 0).
    pub fn record_midi_clock(
        &mut self,
        raw_tick: u32,
        smpte_subframes: u32,
        is_start: bool,
        tempo_10000: u32,
    ) -> bool {
        if is_start {
            self.clock_countdown = 6;
            self.push_anchor(raw_tick, smpte_subframes, tempo_10000);
            return true;
        }
        if self.clock_countdown > 1 {
            self.clock_countdown -= 1;
            return false;
        }
        self.clock_countdown = 6;
        self.push_anchor(raw_tick, smpte_subframes, tempo_10000);
        true
    }

    pub fn record_intern_tempo(&mut self, raw_tick: u32, smpte_subframes: u32, tempo_10000: u32) {
        self.push_anchor(raw_tick, smpte_subframes, tempo_10000);
    }

    fn push_anchor(&mut self, raw_tick: u32, smpte_subframes: u32, tempo_10000: u32) {
        let t = tempo_10000.clamp(TEMPO_10000_MIN, TEMPO_10000_MAX);
        self.anchors.push(UnitorLearnAnchor {
            raw_tick,
            smpte_subframes,
            bpm_100: (t / 100) as u16,
            bpm_frac: (t % 100) as u8,
        });
    }

    pub fn anchors(&self) -> &[UnitorLearnAnchor] {
        &self.anchors
    }

    pub fn commit(&self, img: &mut SonImage) -> usize {
        commit_unitor_learn(img, self.mode, self.fps, &self.anchors)
    }
}

/// Encode captured Unitor Learn Mode `(tick, smpte_subframes, bpm)` anchors into Slot 5
/// (`N:0x18510..0x18574`) and run post-stop analysis (`C:0x2d672 -> C:0x3d0a6`):
/// - `SmpteTap` & `SmpteMidi` (`D0 = 1`): writes raw anchors then invokes `smooth_and_rebuild_ref`.
/// - `SmpteIntern` (`D0 = 0`): writes internal tempo/SMPTE anchors directly to Slot 5.
/// Returns the number of events written into Slot 5.
pub fn commit_unitor_learn(
    img: &mut SonImage,
    mode: UnitorLearnMode,
    fps: SmpteFps,
    anchors: &[UnitorLearnAnchor],
) -> usize {
    if anchors.is_empty() {
        return 0;
    }
    let mut clean: Vec<UnitorLearnAnchor> = anchors
        .iter()
        .copied()
        .filter(|a| a.raw_tick <= 0x000F_FFFE)
        .collect();
    clean.sort_by_key(|a| (a.raw_tick, a.smpte_subframes));
    clean.dedup_by_key(|a| a.raw_tick);
    if clean.is_empty() {
        return 0;
    }

    let events: Vec<Event> = clean
        .iter()
        .map(|a| {
            let tempo_10000 = u32::from(a.bpm_100) * 100 + u32::from(a.bpm_frac % 100);
            let mut ev = encode_tempo_event(&TempoEvent {
                tick: a.raw_tick,
                tempo_10000,
                smpte_subframes: Some(a.smpte_subframes),
                legacy_6byte: false,
                quant: 0x10,
            });
            // Match `N:0x18510..0x18574`: `byte4 = ((bpm_frac & 0x7F) << 1) | 1`.
            ev.lead[4] |= 0x01;
            ev
        })
        .collect();

    let tb = TrackBlock {
        header: make_ref_header(img, fps, RefOrigin::Variable),
        leading_ext: Vec::new(),
        events,
        end_mark: [0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00],
        trailer: Vec::new(),
    };
    commit_track_unmarked(img, SLOT_REF, tb);

    if matches!(mode, UnitorLearnMode::SmpteTap | UnitorLearnMode::SmpteMidi) && clean.len() >= 2 {
        smooth_and_rebuild_ref(img);
    }

    img.track(SLOT_REF).map_or(0, |t| t.events.len())
}

// ── 6. Transform Operations on `P_USER 1` (`C:0x33040..0x332de`) ────────────

/// Apply a Transform operation to `P_USER 1` tempo events in `slot` within `tick_range`
/// (`C:0x33040..0x332de`: clamps `[0, 2_500_000]`, preserves `ext[0..3]`, sorts track).
/// Returns count of transformed events.
pub fn transform_tempo_events(
    img: &mut SonImage,
    slot: u16,
    tick_start: u32,
    tick_end: u32,
    op: TempoTransformOp,
) -> usize {
    let Some(t) = img.track_mut(slot) else {
        return 0;
    };
    let mut matched = 0usize;
    for ev in &mut t.events {
        let pos = ev.position();
        if pos < tick_start || pos > tick_end {
            continue;
        }
        let Some(decoded) = decode_tempo_event(ev) else {
            continue;
        };
        let mut val = decoded.tempo_10000 as i32;
        match op {
            TempoTransformOp::ScalePercent { factor_10000 } => {
                // `C:0x2c5f8`: `(val / 10_000) * factor + ((val % 10_000) * factor) / 10_000`
                val = fittime_mul_div(val, factor_10000, 10_000);
            }
            TempoTransformOp::Offset { delta_10000 } => {
                val = val.saturating_add(delta_10000);
            }
            TempoTransformOp::LinearRampByTick {
                start_tick,
                end_tick,
                start_10000,
                end_10000,
            } => {
                let range = end_tick.saturating_sub(start_tick).max(1) as i64;
                let rel = pos.saturating_sub(start_tick).min(range as u32) as i64;
                let delta = i64::from(end_10000) - i64::from(start_10000);
                let frac_512 = (rel << 9) / range;
                val = (start_10000 as i64 + (frac_512 * delta) / 512) as i32;
            }
            TempoTransformOp::LinearRampByEvent {
                start_10000,
                step_10000,
            } => {
                val = start_10000.saturating_add((matched as i32).saturating_mul(step_10000));
            }
            TempoTransformOp::SetConstant { tempo_10000 } => {
                val = tempo_10000 as i32;
            }
        }
        // `C:0x33258`: Transform clamps `[0, 2_500_000]` (no 25 BPM floor!).
        let clamped = val.clamp(0, TEMPO_10000_MAX as i32) as u32;
        if ev.ext.first().is_some_and(|e| e[0] & 0x80 != 0) {
            // Preserve `ext[0..4]` (SMPTE anchor or `0xC0`) untouched!
            let bpm100 = (clamped / 100) as u16;
            let sub = (clamped % 100) as u8;
            ev.set_data2(sub & 0x7F);
            ev.ext[0][4..6].copy_from_slice(&bpm100.to_be_bytes());
        } else {
            // `C:0x3325e`: set channel nibble cleanly to `0x00` or `0x08` (bit 7 of BPM).
            let bpm = (clamped / 10_000).min(255) as u8;
            ev.set_data2(bpm & 0x7F);
            ev.set_channel(if bpm & 0x80 != 0 { 0x08 } else { 0x00 });
        }
        matched += 1;
    }
    if matched > 0 {
        resort(t);
    }
    matched
}

// ── 7. Slot 7 Tempo Interpreter, Sync Offset & Tap Tempo State Machine ──────

/// Read 32-byte Tempo Interpreter config from `Slot 7 +0x1258..+0x1277`.
pub fn read_tempo_interpreter(img: &SonImage) -> Option<TempoInterpreterConfig> {
    let raw_s7 = img.blob(SLOT_SETUP)?;
    let start = SLOT7_BODY + S7_TEMPO_INTERPRETER;
    let slice = raw_s7.get(start..start + 32)?;
    let mut raw = [0u8; 32];
    raw.copy_from_slice(slice);
    Some(TempoInterpreterConfig::from_raw(raw))
}

/// Write 32-byte Tempo Interpreter config to `Slot 7 +0x1258..+0x1277`.
pub fn write_tempo_interpreter(img: &mut SonImage, cfg: &TempoInterpreterConfig) -> bool {
    let Some(idx) = img.block_index(SLOT_SETUP) else {
        return false;
    };
    let start = SLOT7_BODY + S7_TEMPO_INTERPRETER;
    if let BlockData::Raw(raw_s7) = &mut img.blocks[idx].data {
        if raw_s7.len() >= start + 32 {
            raw_s7[start..start + 32].copy_from_slice(&cfg.to_raw());
            return true;
        }
    }
    false
}

/// Read Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
pub fn read_sync_offset(img: &SonImage) -> Option<u32> {
    let raw_s7 = img.blob(SLOT_SETUP)?;
    let start = SLOT7_BODY + S7_SYNC_OFFSET;
    let s = raw_s7.get(start..start + 4)?;
    Some(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

/// Write Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
pub fn write_sync_offset(img: &mut SonImage, subframes: u32) -> bool {
    let Some(idx) = img.block_index(SLOT_SETUP) else {
        return false;
    };
    let start = SLOT7_BODY + S7_SYNC_OFFSET;
    if let BlockData::Raw(raw_s7) = &mut img.blocks[idx].data {
        if raw_s7.len() >= start + 4 {
            raw_s7[start..start + 4].copy_from_slice(&subframes.to_be_bytes());
            return true;
        }
    }
    false
}

/// Result of one tap in [`TempoInterpreterState::on_tap`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TapResult {
    /// True if pre-tap countdown completed and transport should start!
    pub start_playback: bool,
    /// Updated centi-BPM (`2500..=25000`), if tempo changed.
    pub bpm100: Option<u16>,
    /// Snapped playhead raw tick (if `!cfg.smooth_no_snap` and snap occurred).
    pub snapped_tick: Option<u32>,
    /// Raw song position for P_USER 1. An early tap does not take
    /// effect until the timer reaches the next grid boundary.
    pub command_tick: Option<u32>,
    /// Remaining pre-taps before start (`0` when running or armed immediately).
    pub pre_taps_remaining: u16,
}

/// Pure Tempo Interpreter / Tap Tempo runtime state machine (`N:0x10d4a..0x10fbc`).
#[derive(Debug, Clone, Default)]
pub struct TempoInterpreterState {
    pub playing: bool,
    pub pre_taps_remaining: u16,
    pub t_start_200hz: u32,
    pub t_last_200hz: u32,
    pub live_bpm100: u16,
    /// Previous grid tick (`G_prev`, `<= cur_tick`).
    pub prev_tap_tick: u32,
    /// Next expected grid tick (`G_next = G_prev + tap_step`).
    pub expected_tap_tick: u32,
}

impl TempoInterpreterState {
    pub fn new(initial_bpm100: u16) -> Self {
        Self {
            playing: false,
            pre_taps_remaining: 0,
            t_start_200hz: 0,
            t_last_200hz: 0,
            live_bpm100: if initial_bpm100 == 0 {
                0
            } else {
                initial_bpm100.clamp(BPM100_MIN, BPM100_MAX)
            },
            prev_tap_tick: TICK_ORIGIN,
            expected_tap_tick: TICK_ORIGIN,
        }
    }

    /// Process one live tap at `hz_200` (200 Hz timer ticks, i.e., `ms / 5`) and `cur_tick`
    /// (raw file tick) matching `N:0x10d4a..0x10fa4` & `N:0x15ad2..0x15ae2`.
    pub fn on_tap(
        &mut self,
        cfg: &TempoInterpreterConfig,
        hz_200: u32,
        cur_tick: u32,
        song_bpm100: u16,
        hi_res_1536: bool,
    ) -> TapResult {
        let tap_step = cfg.tap_step_ticks.max(1) as u32;

        // 1. Stopped state (`N:0x10da6..0x10e80`): pre-tap countdown & initial tempo measurement.
        if !self.playing {
            if cfg.pre_tap_count == 0 {
                self.playing = true;
                self.prev_tap_tick = cur_tick;
                self.expected_tap_tick = cur_tick.saturating_add(tap_step);
                return TapResult {
                    start_playback: true,
                    bpm100: None,
                    snapped_tick: None,
                    command_tick: Some(cur_tick),
                    pre_taps_remaining: 0,
                };
            }
            if self.pre_taps_remaining == 0 {
                // First tap arms countdown.
                self.pre_taps_remaining = cfg.pre_tap_count;
                self.t_start_200hz = hz_200;
                self.t_last_200hz = hz_200;
                return TapResult {
                    start_playback: false,
                    bpm100: None,
                    snapped_tick: None,
                    command_tick: None,
                    pre_taps_remaining: self.pre_taps_remaining,
                };
            }
            // `N:0x10dce..0x10de6`: decrement first; inter-tap `> 350` (1.75s) timeout is ONLY
            // checked when remaining > 0 (skipped on final pre-tap!).
            self.pre_taps_remaining -= 1;
            if self.pre_taps_remaining > 0 {
                if hz_200.saturating_sub(self.t_last_200hz) > 350 {
                    self.pre_taps_remaining = cfg.pre_tap_count;
                    self.t_start_200hz = hz_200;
                    self.t_last_200hz = hz_200;
                    return TapResult {
                        start_playback: false,
                        bpm100: None,
                        snapped_tick: None,
                        command_tick: None,
                        pre_taps_remaining: self.pre_taps_remaining,
                    };
                }
                self.t_last_200hz = hz_200;
                return TapResult {
                    start_playback: false,
                    bpm100: None,
                    snapped_tick: None,
                    command_tick: None,
                    pre_taps_remaining: self.pre_taps_remaining,
                };
            }
            self.t_last_200hz = hz_200;
            let dt = hz_200.saturating_sub(self.t_start_200hz);
            if dt == 0 {
                return TapResult {
                    start_playback: false,
                    bpm100: None,
                    snapped_tick: None,
                    command_tick: None,
                    pre_taps_remaining: 0,
                };
            }
            // `N:0x10e40`: `num = pre_taps * tap_step * 6250` (halved in `1/1536`).
            let mut num = (cfg.pre_tap_count as u64) * (tap_step as u64) * 6250;
            if hi_res_1536 {
                num >>= 1;
            }
            let bpm100 = (num / dt as u64) as u32;
            if bpm100 < BPM100_MIN as u32 || bpm100 > BPM100_MAX as u32 {
                return TapResult {
                    start_playback: false,
                    bpm100: None,
                    snapped_tick: None,
                    command_tick: None,
                    pre_taps_remaining: 0,
                };
            }
            // The final pre-tap leaves D0.w = 1. After calculating the
            // quotient N:10e76 branches into N:10f36, applying a single
            // tick of early correction before recording the first tempo.
            let kick = (1u16 << cfg.response_shift.min(8)).min(cfg.max_step_bpm100.min(999));
            self.live_bpm100 = (bpm100 as u16 + kick).min(BPM100_MAX);
            self.playing = true;
            self.prev_tap_tick = cur_tick;
            self.expected_tap_tick = cur_tick.saturating_add(tap_step);
            return TapResult {
                start_playback: true,
                bpm100: Some(self.live_bpm100),
                snapped_tick: None,
                command_tick: Some(cur_tick),
                pre_taps_remaining: 0,
            };
        }

        // 2. Playing state (`N:0x10e82..0x10fa4` & `N:0x15ad2..0x15ae2`):
        // Advance grid boundaries `(prev_tap_tick, expected_tap_tick)` across missed beats
        // without destroying grid alignment!
        if cur_tick < self.prev_tap_tick {
            // A seek or cycle can cross a previous tap point backwards.
            self.prev_tap_tick = TICK_ORIGIN.min(cur_tick);
            self.expected_tap_tick = self.prev_tap_tick.saturating_add(tap_step);
        }
        if self.expected_tap_tick <= self.prev_tap_tick {
            self.expected_tap_tick = self.prev_tap_tick.saturating_add(tap_step);
        }
        if cur_tick >= self.expected_tap_tick {
            self.prev_tap_tick = cur_tick - (cur_tick - self.expected_tap_tick) % tap_step;
            self.expected_tap_tick = self.prev_tap_tick.saturating_add(tap_step);
        }

        // `N:0x10f42`: fallback to `song_bpm100` ONLY when `live_bpm100 == 0`
        // (preserving valid `25.00..29.99 BPM` tempos!).
        let base_bpm = if self.live_bpm100 == 0 {
            song_bpm100.clamp(BPM100_MIN, BPM100_MAX)
        } else {
            self.live_bpm100
        };
        let shift = cfg.response_shift.min(8) as u32;
        let max_step = cfg.max_step_bpm100.min(999) as i32;
        let window = cfg.window_ticks as u32;

        if cfg.window_disabled {
            // Free-sync (`N:0x10e92`): advance directly to next grid point and speed up.
            let rem = self.expected_tap_tick.saturating_sub(cur_tick);
            let delta = ((rem << shift) as i32).min(max_step);
            let next_bpm = (base_bpm as i32 + delta).clamp(BPM100_MIN as i32, BPM100_MAX as i32) as u16;
            self.live_bpm100 = next_bpm;
            let snap_to = self.expected_tap_tick;
            self.prev_tap_tick = snap_to;
            self.expected_tap_tick = snap_to.saturating_add(tap_step);
            return TapResult {
                start_playback: false,
                bpm100: Some(next_bpm),
                snapped_tick: Some(snap_to),
                command_tick: Some(snap_to),
                pre_taps_remaining: 0,
            };
        }

        let late_err = cur_tick.saturating_sub(self.prev_tap_tick);
        let early_rem = self.expected_tap_tick.saturating_sub(cur_tick);

        // Late tap within `[G_prev, G_prev + window]` (`N:0x10e96..0x10f20`): slow down!
        if late_err <= window {
            let delta = ((late_err << shift) as i32).min(max_step);
            let next_bpm = (base_bpm as i32 - delta).clamp(BPM100_MIN as i32, BPM100_MAX as i32) as u16;
            self.live_bpm100 = next_bpm;
            let snapped = (!cfg.smooth_no_snap).then_some(self.prev_tap_tick);
            return TapResult {
                start_playback: false,
                bpm100: Some(next_bpm),
                snapped_tick: snapped,
                command_tick: Some(snapped.unwrap_or(cur_tick)),
                pre_taps_remaining: 0,
            };
        }

        // Early tap within `(G_next - window, G_next)` (`N:0x10f24..0x10fa0`: strict `< window`): speed up!
        if early_rem < window {
            let delta = ((early_rem << shift) as i32).min(max_step);
            let next_bpm = (base_bpm as i32 + delta).clamp(BPM100_MIN as i32, BPM100_MAX as i32) as u16;
            self.live_bpm100 = next_bpm;
            let snap_to = self.expected_tap_tick;
            self.prev_tap_tick = snap_to;
            self.expected_tap_tick = snap_to.saturating_add(tap_step);
            let snapped = (!cfg.smooth_no_snap).then_some(snap_to);
            return TapResult {
                start_playback: false,
                bpm100: Some(next_bpm),
                snapped_tick: snapped,
                // N:15a80..15ac6 consumes the pending advance. Smooth
                // mode advances just one interrupt instead of the full gap.
                command_tick: Some(snap_to.saturating_add(if cfg.smooth_no_snap { 1 } else { early_rem })),
                pre_taps_remaining: 0,
            };
        }

        // Dead zone: ignore tap completely without shifting grid!
        TapResult {
            start_playback: false,
            bpm100: None,
            snapped_tick: None,
            command_tick: None,
            pre_taps_remaining: 0,
        }
    }
}
