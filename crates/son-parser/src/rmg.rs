//! Loop 10: RMG (Realtime MIDI Generator), `P_FLAG`/`P_LEVEL` MIDI Mixer,
//! Hyper Edit (`Slot 7 +0x1E10..+0x264F`), and `Load Setup` selective section copy
//! (`C:0x17cfc`), matching C-Lab Notator SL 3.21.

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

use crate::functions::resort;
use crate::image::*;
use crate::options::{decode_atari_st, encode_atari_st, SLOT7_BODY};

// ── Exact Slot 7 Body Offsets (`C:0x17cfc`, `N:0x1418a`) ────────────────────

/// `Slot 7 +0x1310..+0x1B0F` (2048 B): 8 RMG banks (4 Fader + 4 Knob) × 16 ch × 16 B.
pub const S7_RMG_TEMPLATES: usize = 0x1310;
/// `Slot 7 +0x1B10..+0x1D0F` (512 B): 8 × 64 B bank titles (bits 0..6) & group links (bit 7).
pub const S7_RMG_BANK_META: usize = 0x1B10;
/// `Slot 7 +0x1D10..+0x1E0F` (256 B, Load Setup Flag 6): 16 RMG Snapshots × 16 ch.
pub const S7_RMG_SNAPSHOTS: usize = 0x1D10;
/// `Slot 7 +0x1E10..+0x1E4F` (64 B, Load Setup Flag 7): 8 Hyper Edit Set headers × 8 B.
pub const S7_HYPER_SETS: usize = 0x1E10;
/// `Slot 7 +0x1E50..+0x264F` (2048 B, Load Setup Flag 7): 8 × 16 Hyper Edit lanes × 16 B.
pub const S7_HYPER_LANES: usize = 0x1E50;
/// Hyper Edit quantize table (`C:0x43690`: indices `0..=9` in 1/768 ticks).
pub const HYPER_QUA_TICKS: [u16; 10] = [192, 128, 96, 64, 48, 32, 24, 16, 12, 8];

fn slot7_body(img: &SonImage) -> Option<&[u8]> {
    let raw = img.blob(SLOT_SETUP)?;
    (raw.len() > SLOT7_BODY).then(|| &raw[SLOT7_BODY..])
}

fn slot7_body_mut(img: &mut SonImage) -> Option<&mut [u8]> {
    let i = img.block_index(SLOT_SETUP)?;
    match &mut img.blocks[i].data {
        BlockData::Raw(raw) if raw.len() > SLOT7_BODY => Some(&mut raw[SLOT7_BODY..]),
        _ => None,
    }
}

// ── 1. RMG Templates, Banks & Snapshots (`N:0x1418a`, `C:0x1c066..0x1d0dd`) ─

/// One 16-byte RMG MIDI/SysEx template (`N:0x1418a..0x141f0`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RmgTemplate {
    /// Raw MIDI status byte (`0x80..=0xF0`; `0x00` = disabled/empty -> error `0x3E`).
    pub status: u8,
    /// 13-byte encoded body (`0 = skip`, `1 = value placeholder`, `>= 2 => literal byte - 2`).
    pub body: [u8; 13],
    /// Byte 14 bit 7: `true` = 2-state switch/toggle, `false` = continuous fader.
    pub switch_mode: bool,
    /// Byte 14 bits 0..6: continuous min or switch Off value (`0..=127`).
    pub min_or_off: u8,
    /// Byte 15: continuous max or switch On value (`0..=127`).
    pub max_or_on: u8,
}

impl RmgTemplate {
    pub fn from_bytes(raw: &[u8; 16]) -> Self {
        let mut body = [0u8; 13];
        body.copy_from_slice(&raw[1..14]);
        Self {
            status: raw[0],
            body,
            switch_mode: raw[14] & 0x80 != 0,
            min_or_off: raw[14] & 0x7F,
            max_or_on: raw[15],
        }
    }

    pub fn to_bytes(&self) -> [u8; 16] {
        let mut out = [0u8; 16];
        out[0] = self.status;
        out[1..14].copy_from_slice(&self.body);
        out[14] = (self.min_or_off & 0x7F) | if self.switch_mode { 0x80 } else { 0 };
        out[15] = self.max_or_on;
        out
    }

    /// Build a standard Control Change template (`0xB0 | ch, cc, <val>`).
    pub fn control_change(channel: u8, cc: u8) -> Self {
        let mut body = [0u8; 13];
        body[0] = (cc & 0x7F).wrapping_add(2);
        body[1] = 1; // value placeholder
        Self {
            status: 0xB0 | (channel & 0x0F),
            body,
            switch_mode: false,
            min_or_off: 0,
            max_or_on: 127,
        }
    }

    /// Exact `N:0x1418a..0x141f0` runtime template evaluation:
    /// returns `None` when `status == 0x00`; auto-appends `0xF7` when `status == 0xF0`.
    pub fn evaluate(&self, value: u8) -> Option<Vec<u8>> {
        if self.status == 0 {
            return None;
        }
        let mut out = Vec::with_capacity(15);
        out.push(self.status);
        let v7 = value & 0x7F;
        for &b in &self.body {
            match b {
                0 => continue,
                1 => {
                    let emitted = if self.switch_mode {
                        if v7 == 0 {
                            self.min_or_off & 0x7F
                        } else {
                            self.max_or_on
                        }
                    } else {
                        v7
                    };
                    out.push(emitted);
                }
                lit => out.push(lit.wrapping_sub(2)),
            }
        }
        if self.status == 0xF0 {
            out.push(0xF7);
        }
        Some(out)
    }

    /// Two-pass MIDI Learn (`C:0x1cb9a..0x1ccea`): captures `pass1`, compares against `pass2`,
    /// and replaces every changing data byte (`< 0x80`) with placeholder `0x01`.
    /// Ignores status bytes `< 0x80` or `> 0xF0` (`C:0x1cc46`).
    pub fn from_midi_learn(pass1: &[u8], pass2: &[u8]) -> Option<Self> {
        let &status = pass1.first()?;
        if !(0x80..=0xF0).contains(&status) {
            return None;
        }
        fn strip_eox(status: u8, s: &[u8]) -> &[u8] {
            if status == 0xF0 && s.last() == Some(&0xF7) {
                &s[1..s.len() - 1]
            } else {
                &s[1..]
            }
        }
        let d1 = strip_eox(status, pass1);
        let d2 = if pass2.first() == Some(&status) {
            strip_eox(status, pass2)
        } else {
            &[]
        };
        let mut body = [0u8; 13];
        for (i, &b) in d1.iter().take(13).enumerate() {
            if b >= 0x80 {
                break;
            }
            if let Some(&b2) = d2.get(i) {
                if b2 < 0x80 && b2 != b {
                    body[i] = 1; // changing byte -> value placeholder!
                    continue;
                }
            }
            body[i] = b.wrapping_add(2);
        }
        Some(Self {
            status,
            body,
            switch_mode: false,
            min_or_off: 0,
            max_or_on: 127,
        })
    }
}

#[cfg(feature = "wasm")]
fn default_raw_meta() -> [u8; 64] {
    [0u8; 64]
}

/// One of 8 RMG banks (`0..=3` = Faders 1..4 / `P_USER 5..=8`, `4..=7` = Knobs 1..4 / `P_USER 9..=12`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RmgBank {
    pub templates: Vec<RmgTemplate>,
    /// 62-char bank title (`Slot 7 +0x1B10 + bank*0x40`, bytes `0..62`; `C:0x4425a`/`C:0x44284`).
    /// Fader banks `0..3` store 7-bit text (bit 7 of `0..15` = group links); Knob banks `4..7` store 8-bit Atari ST text.
    pub title: String,
    /// 16-bit per-channel Fader Group Link bitmask (bit 7 of bytes `0..15`, active on banks `0..3`).
    pub group_link_mask: u16,
    #[cfg_attr(feature = "wasm", serde(skip, default = "default_raw_meta"))]
    pub raw_meta: [u8; 64],
}

fn decode_bank_title(raw_meta: &[u8; 64], is_fader_bank: bool) -> String {
    let mut buf = [0u8; 62];
    for (dst, &src) in buf.iter_mut().zip(&raw_meta[..62]) {
        *dst = if is_fader_bank { src & 0x7F } else { src };
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(62);
    decode_atari_st(&buf[..end]).trim_end().to_string()
}

/// One of 16 RMG Snapshots (`Slot 7 +0x1D10 + idx*16`, `C:0x1c066`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RmgSnapshot {
    /// `None` if raw byte >= `0x80` (excluded channel); `Some(0..=127)` if active.
    pub values: Vec<Option<u8>>,
}

/// Complete RMG configuration decoded from `Slot 7 +0x1310..+0x1E0F`.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct RmgConfig {
    pub banks: Vec<RmgBank>,
    pub snapshots: Vec<RmgSnapshot>,
}

impl RmgConfig {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_RMG_SNAPSHOTS + 0x100 {
            return None;
        }
        let mut banks = Vec::with_capacity(8);
        for b in 0..8usize {
            let mut templates = Vec::with_capacity(16);
            for ch in 0..16usize {
                let off = S7_RMG_TEMPLATES + b * 0x100 + ch * 16;
                let arr: [u8; 16] = body[off..off + 16].try_into().ok()?;
                templates.push(RmgTemplate::from_bytes(&arr));
            }
            let m_off = S7_RMG_BANK_META + b * 64;
            let mut raw_meta = [0u8; 64];
            raw_meta.copy_from_slice(&body[m_off..m_off + 64]);
            let is_fader = b < 4;
            let title = decode_bank_title(&raw_meta, is_fader);
            let mut group_link_mask = 0u16;
            if is_fader {
                for (ch, &mb) in raw_meta[..16].iter().enumerate() {
                    if mb & 0x80 != 0 {
                        group_link_mask |= 1u16 << ch;
                    }
                }
            }
            banks.push(RmgBank {
                templates,
                title,
                group_link_mask,
                raw_meta,
            });
        }
        let mut snapshots = Vec::with_capacity(16);
        for s in 0..16usize {
            let off = S7_RMG_SNAPSHOTS + s * 16;
            let values = body[off..off + 16]
                .iter()
                .map(|&v| (v < 0x80).then_some(v))
                .collect();
            snapshots.push(RmgSnapshot { values });
        }
        Some(Self { banks, snapshots })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_RMG_SNAPSHOTS + 0x100 {
            return false;
        }
        for (b, bank) in self.banks.iter().take(8).enumerate() {
            for (ch, tmpl) in bank.templates.iter().take(16).enumerate() {
                let off = S7_RMG_TEMPLATES + b * 0x100 + ch * 16;
                body[off..off + 16].copy_from_slice(&tmpl.to_bytes());
            }
            let m_off = S7_RMG_BANK_META + b * 64;
            let mut meta = bank.raw_meta;
            let is_fader = b < 4;
            let cur_title = decode_bank_title(&meta, is_fader);
            if cur_title != bank.title {
                let mut enc = [0u8; 62];
                if !bank.title.is_empty() {
                    encode_atari_st(&bank.title, &mut enc, b' ');
                }
                if is_fader {
                    for i in 0..62 {
                        meta[i] = (meta[i] & 0x80) | (enc[i] & 0x7F);
                    }
                } else {
                    meta[..62].copy_from_slice(&enc);
                }
                meta[62] = 0;
                meta[63] = 0;
            }
            // Write 16-bit group link bitmask into bit 7 of bytes `0..15` on Fader banks `0..3` (`C:0x1d07e`).
            if is_fader {
                for (ch, slot_b) in meta[..16].iter_mut().enumerate() {
                    if (bank.group_link_mask >> ch) & 1 != 0 {
                        *slot_b |= 0x80;
                    } else {
                        *slot_b &= 0x7F;
                    }
                }
            }
            body[m_off..m_off + 64].copy_from_slice(&meta);
        }
        for (s, snap) in self.snapshots.iter().take(16).enumerate() {
            let off = S7_RMG_SNAPSHOTS + s * 16;
            for (ch, val) in snap.values.iter().take(16).enumerate() {
                body[off + ch] = match val {
                    Some(v) => v & 0x7F,
                    None => 0x80,
                };
            }
        }
        true
    }
}

/// MIDI Mixer (`P_FLAG 0x40` / `P_LEVEL 0x60`) encode/decode (`N:0x115f0`, `C:0x297b8..0x299e2`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase"))]
pub enum MidiMixerEvent {
    TrackLoop,
    Flag { index: u16, flag_type: u8, on: bool },
    Level { index: u16, level: u8 },
}

impl MidiMixerEvent {
    pub fn from_event(ev: &Event) -> Option<Self> {
        let idx = (ev.data1() as u16) | ((((ev.lead[5] >> 1) & 0x07) as u16) << 7);
        match ev.status() {
            0x4 => {
                if idx == 0 && ev.data2() == 0 {
                    Some(Self::TrackLoop)
                } else {
                    Some(Self::Flag {
                        index: idx,
                        flag_type: ev.data2(),
                        on: (ev.lead[5] & 1) != 0,
                    })
                }
            }
            0x6 => {
                let level = (ev.lead[4] & 0xFE) | (ev.lead[5] & 0x01);
                Some(Self::Level { index: idx, level })
            }
            _ => None,
        }
    }

    /// Encode to a 6-byte Notator [`Event`] at `raw_tick`.
    pub fn to_event(self, raw_tick: u32) -> Event {
        let tick = raw_tick.min(0x000F_FFFE);
        match self {
            Self::TrackLoop => Event::new(0x4, 0, tick, 0, 0, 0),
            Self::Flag { index, flag_type, on } => {
                let ch = ((((index >> 7) & 0x07) as u8) << 1) | u8::from(on);
                Event::new(0x4, (index & 0x7F) as u8, tick, flag_type & 0x7F, ch, 0x10)
            }
            Self::Level { index, level } => {
                let ch = ((((index >> 7) & 0x07) as u8) << 1) | (level & 1);
                Event::new(0x6, (index & 0x7F) as u8, tick, (level >> 1) & 0x7F, ch, 0x10)
            }
        }
    }

    /// Hardware MIDI Mixer Pitch Bend output (`N:0x115f0..0x116c2`, indices `1..=64`).
    ///
    /// - `Level`: `[0xE0 | (m & 0x0F), mode | ((m >> 4) & 3) | ((level & 1) << 6), (level >> 1) & 0x7F]`
    ///   where `mode = 0x10` when `muted`, else `0x00`.
    /// - `Flag { flag_type: 6, on: true }` (Mute ON, `N:0x116b8 -> 0x115f2` with `D4=0, D1=0x20`):
    ///   `[0xE0 | (m & 0x0F), 0x20 | ((m >> 4) & 3), 0x00]` (bit 6 is NOT set).
    /// - `Flag { flag_type: 6, on: false }` (Unmute, `N:0x116ae -> 0x115f0` with `D4=restored_level, D1=0x00`):
    ///   restores the unmuted fader Pitch Bend when `restored_level` is `Some(lvl)` (never sends `0x20`).
    pub fn to_pitch_bend_hardware(self, muted: bool, restored_level: Option<u8>) -> Option<[u8; 3]> {
        match self {
            Self::TrackLoop => None,
            Self::Level { index, level } if (1..=64).contains(&index) => {
                let m = (index - 1) as u8;
                let mode = if muted { 0x10 } else { 0x00 };
                Some([
                    0xE0 | (m & 0x0F),
                    mode | ((m >> 4) & 0x03) | ((level & 1) << 6),
                    (level >> 1) & 0x7F,
                ])
            }
            Self::Flag { index, flag_type: 6, on: true } if (1..=64).contains(&index) => {
                let m = (index - 1) as u8;
                Some([0xE0 | (m & 0x0F), 0x20 | ((m >> 4) & 0x03), 0x00])
            }
            Self::Flag { index, flag_type: 6, on: false } if (1..=64).contains(&index) => {
                let level = restored_level?;
                let m = (index - 1) as u8;
                Some([
                    0xE0 | (m & 0x0F),
                    ((m >> 4) & 0x03) | ((level & 1) << 6),
                    (level >> 1) & 0x7F,
                ])
            }
            _ => None,
        }
    }
}

// ── 2. Hyper Edit Sets & Lanes (`Slot 7 +0x1E10..+0x264F`, `C:0x23034`) ─────

/// One of 16 lanes inside a [`HyperSet`] (`C:0x23fce`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct HyperLane {
    /// `STATUS | CHA` (`< 0x70` = disabled/unused; e.g. `0x90` Note, `0xB0` CC, `0xD0` ChP, `0xE0` PB).
    pub status_channel: u8,
    /// Data1 (`0..=127`; `0` = wildcard match in `C:0x23248`).
    pub data1: u8,
    /// Quantize index (`0..=9` into [`HYPER_QUA_TICKS`]; default `4` = 1/16).
    pub quantize_idx: u8,
    /// Bit 0 of byte `+3`: Hi-Hat Choke group membership (`C:0x24f92`).
    pub hhat_choke: bool,
    /// Signed grid delay (`-127..=+127` ticks).
    pub delay: i8,
    /// Note length (`1..=999` ticks, default `16`).
    pub length: i16,
    /// 8-char Atari ST lane name.
    pub name: String,
    pub pad4: u8,
}

impl HyperLane {
    pub fn from_bytes(raw: &[u8; 16]) -> Self {
        Self {
            status_channel: raw[0],
            data1: raw[1],
            quantize_idx: raw[2].min(9),
            hhat_choke: raw[3] & 0x01 != 0,
            pad4: raw[4],
            delay: raw[5] as i8,
            length: i16::from_be_bytes([raw[6], raw[7]]),
            name: decode_atari_st(&raw[8..16]).trim_end().to_string(),
        }
    }

    pub fn to_bytes(&self) -> [u8; 16] {
        let mut out = [0u8; 16];
        out[0] = self.status_channel;
        out[1] = self.data1 & 0x7F;
        out[2] = self.quantize_idx.min(9);
        out[3] = self.hhat_choke as u8;
        out[4] = self.pad4;
        out[5] = self.delay as u8;
        out[6..8].copy_from_slice(&self.length.clamp(0, 999).to_be_bytes());
        if self.name.is_empty() && !self.enabled() {
            out[8..16].fill(0);
        } else {
            encode_atari_st(&self.name, &mut out[8..16], b' ');
        }
        out
    }

    pub fn enabled(&self) -> bool {
        self.status_channel >= 0x70
    }

    /// Half grid in ticks (`C:0x249c2`: `max(QUA_TABLE[idx] / 2, 4)`).
    pub fn half_grid(&self, hi_res_1536: bool) -> i32 {
        let scale = if hi_res_1536 { 2 } else { 1 };
        let q = HYPER_QUA_TICKS[self.quantize_idx.min(9) as usize] as i32 * scale;
        (q / 2).max(4 * scale)
    }

    /// Exact `C:0x24af6` Hyper Edit snap formula (overflow-safe `i64`, clamped `0..=0x000F_FC00`).
    pub fn snap_tick(&self, raw_tick: i32, hi_res_1536: bool) -> i32 {
        let t = (raw_tick as i64).clamp(0, 0x000F_FC00);
        let hg = self.half_grid(hi_res_1536) as i64;
        let fg = hg * 2;
        let d = self.delay as i64;
        let adj = t + hg - d;
        (adj - adj.rem_euclid(fg) + d).clamp(0, 0x000F_FFF0) as i32
    }

    /// True if `ev` matches this lane (`C:0x23214..0x232f6`).
    ///
    /// - `0xF0` (SysEx) unconditionally bypasses channel matching (`C:0x2323c`).
    /// - `data1` matching applies ONLY when `status <= 0xB` or `status == 0xF`
    ///   (skipped for `0xC0` ProgChg, `0xD0` ChPress, `0xE0` PitchBend per `C:0x23288`).
    pub fn matches_event(&self, ev: &Event, all_channels: bool) -> bool {
        if !self.enabled() {
            return false;
        }
        let want_st = (self.status_channel >> 4) & 0x0F;
        if ev.status() != want_st {
            return false;
        }
        if want_st == 9 && ev.data2() == 0 {
            return false; // NoteOff does not match NoteOn lane
        }
        if want_st != 0xF && !all_channels && ev.channel() != (self.status_channel & 0x0F) {
            return false;
        }
        if (want_st <= 0xB || want_st == 0xF) && self.data1 != 0 && ev.data1() != self.data1 {
            return false;
        }
        true
    }
}

/// One of 8 Hyper Edit Sets (`Slot 7 +0x1E10 + s*8` header + `+0x1E50 + s*256` lanes).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct HyperSet {
    pub top_lane: u8,
    pub zoom_idx: u8,
    pub lane_height: u8,
    pub pen_width: u8,        // bits 0..3 of +4
    pub grid_lines: bool,     // bit 5 (0x20) of +4
    pub bar_fill: bool,       // bit 6 (0x40) of +4
    /// ACTIVE-LOW on disk (`flags & 0x01 == 0` -> ON).
    pub auto_insert: bool,
    pub fixed_velocity: bool, // flags & 0x02 != 0
    /// ACTIVE-LOW on disk (`flags & 0x04 == 0` -> ON).
    pub all_channels: bool,
    pub lock_score: bool,     // flags & 0x08 != 0
    pub lanes: Vec<HyperLane>,
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub raw_header_pad: [u8; 3],
}

impl HyperSet {
    /// Exact contiguous Hi-Hat Choke group containing `lane_idx` (`C:0x24f92..0x250d0`).
    pub fn hhat_choke_group(&self, lane_idx: usize) -> Option<std::ops::RangeInclusive<usize>> {
        if !self.lanes.get(lane_idx)?.hhat_choke {
            return None;
        }
        let mut lo = lane_idx;
        while lo > 0 && self.lanes[lo - 1].hhat_choke {
            lo -= 1;
        }
        let mut hi = lane_idx;
        while hi + 1 < self.lanes.len() && self.lanes[hi + 1].hhat_choke {
            hi += 1;
        }
        Some(lo..=hi)
    }

    pub fn from_image(img: &SonImage) -> Option<Vec<HyperSet>> {
        let body = slot7_body(img)?;
        if body.len() < S7_HYPER_LANES + 8 * 256 {
            return None;
        }
        let mut sets = Vec::with_capacity(8);
        for s in 0..8usize {
            let h = &body[S7_HYPER_SETS + s * 8..S7_HYPER_SETS + s * 8 + 8];
            let mut lanes = Vec::with_capacity(16);
            for l in 0..16usize {
                let off = S7_HYPER_LANES + s * 256 + l * 16;
                let arr: [u8; 16] = body[off..off + 16].try_into().ok()?;
                lanes.push(HyperLane::from_bytes(&arr));
            }
            sets.push(HyperSet {
                top_lane: h[0].min(15),
                zoom_idx: h[1].min(10),
                lane_height: h[2],
                pen_width: h[4] & 0x0F,
                grid_lines: h[4] & 0x20 != 0,
                bar_fill: h[4] & 0x40 != 0,
                auto_insert: h[5] & 0x01 == 0,
                fixed_velocity: h[5] & 0x02 != 0,
                all_channels: h[5] & 0x04 == 0,
                lock_score: h[5] & 0x08 != 0,
                lanes,
                raw_header_pad: [h[3], h[6], h[7]],
            });
        }
        Some(sets)
    }

    pub fn write_all_to_image(sets: &[HyperSet], img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_HYPER_LANES + 8 * 256 {
            return false;
        }
        for (s, set) in sets.iter().take(8).enumerate() {
            let h = &mut body[S7_HYPER_SETS + s * 8..S7_HYPER_SETS + s * 8 + 8];
            h[0] = set.top_lane.min(15);
            h[1] = set.zoom_idx.min(10);
            h[2] = set.lane_height;
            h[3] = set.raw_header_pad[0];
            h[4] = (set.pen_width & 0x0F)
                | ((set.grid_lines as u8) << 5)
                | ((set.bar_fill as u8) << 6);
            h[5] = ((!set.auto_insert) as u8)
                | ((set.fixed_velocity as u8) << 1)
                | (((!set.all_channels) as u8) << 2)
                | ((set.lock_score as u8) << 3);
            h[6] = set.raw_header_pad[1];
            h[7] = set.raw_header_pad[2];
            for (l, lane) in set.lanes.iter().take(16).enumerate() {
                let off = S7_HYPER_LANES + s * 256 + l * 16;
                let mut bytes = lane.to_bytes();
                let cur_name = decode_atari_st(&body[off + 8..off + 16]).trim_end().to_string();
                if cur_name == lane.name {
                    bytes[8..16].copy_from_slice(&body[off + 8..off + 16]);
                }
                bytes[3] = (body[off + 3] & !0x01) | (lane.hhat_choke as u8);
                body[off..off + 16].copy_from_slice(&bytes);
            }
        }
        true
    }
}

/// Draw or update one event in a Hyper Edit lane (`C:0x2476c`, `C:0x24af6`, `C:0x24f92`).
///
/// Snaps `raw_tick` to the lane's grid, enforces contiguous Hi-Hat Choke deletion across
/// sibling lanes, updates an existing matching event at the snapped tick or inserts a new
/// event (including paired NoteOff for `0x90` lanes), and resorts the track.
pub fn hyper_draw_event(
    img: &mut SonImage,
    slot: u16,
    set: &HyperSet,
    lane_idx: usize,
    raw_tick: u32,
    value: u8,
) -> bool {
    let Some(lane) = set.lanes.get(lane_idx) else {
        return false;
    };
    if !lane.enabled() {
        return false;
    }
    let hi_res = img.ticks_per_quarter() > 192;
    let clamped_in = raw_tick.min(0x000F_FC00) as i32;
    let snapped = lane.snap_tick(clamped_in, hi_res).clamp(0, 0x000F_FFF0) as u32;
    let status = (lane.status_channel >> 4) & 0x0F;
    let ch = lane.status_channel & 0x0F;
    let mut val = value.min(127);
    if status == 9 && val == 0 {
        val = 1; // `C:0x2476c`: NoteOn never writes velocity 0
    }

    // 1. Update closest matching event inside `[snapped - half_grid, snapped + half_grid)` (`C:0x24bde..0x24c4e`).
    let hg = lane.half_grid(hi_res) as i64;
    let lo_win = snapped as i64 - hg;
    let hi_win = snapped as i64 + hg;
    if let Some(t) = img.track_mut(slot) {
        let closest_idx = t
            .events
            .iter()
            .enumerate()
            .filter(|(_, ev)| {
                let p = ev.position() as i64;
                p >= lo_win && p < hi_win && lane.matches_event(ev, set.all_channels)
            })
            .min_by_key(|(_, ev)| (ev.position() as i64 - snapped as i64).abs())
            .map(|(i, _)| i);

        if let Some(ci) = closest_idx {
            let existing = &mut t.events[ci];
            match status {
                0xC | 0xD => existing.set_data1(val),
                _ => existing.set_data2(val),
            }
            return true;
        }
    }

    // 2. Reject insert BEFORE creating track or running Hi-Hat Choke (`C:0x24c3a..0x24c64`).
    if !set.auto_insert {
        return false;
    }
    if status == 9 && lane.data1 == 0 {
        return false;
    }

    if img.block_index(slot).is_none() {
        img.create_track(slot);
    }
    let Some(t) = img.track_mut(slot) else {
        return false;
    };

    // 3. Contiguous Hi-Hat Choke group cleanup (`C:0x24e46 -> C:0x24f92 -> C:0x2481c` runs ONLY on insert!).
    if let Some(group) = set.hhat_choke_group(lane_idx) {
        let hg_src = lane.half_grid(hi_res);
        let mut to_delete = vec![false; t.events.len()];
        for sib_idx in group {
            if sib_idx == lane_idx {
                continue;
            }
            let sib = &set.lanes[sib_idx];
            let tol = hg_src.min(sib.half_grid(hi_res));
            for i in 0..t.events.len() {
                if to_delete[i] {
                    continue;
                }
                let ev = &t.events[i];
                if sib.matches_event(ev, set.all_channels)
                    && (ev.position() as i64 - snapped as i64).abs() <= tol as i64
                {
                    to_delete[i] = true;
                    // `C:0x2481c..0x2488e`: when deleting a NoteOn, also delete its matching NoteOff.
                    if ev.is_note_on() {
                        let pitch = ev.data1();
                        let ev_ch = ev.channel();
                        for (j, del) in to_delete.iter_mut().enumerate().skip(i + 1) {
                            if !*del
                                && t.events[j].is_note_off()
                                && t.events[j].data1() == pitch
                                && t.events[j].channel() == ev_ch
                            {
                                *del = true;
                                break;
                            }
                        }
                    }
                }
            }
        }
        let mut idx = 0usize;
        t.events.retain(|_| {
            let keep = !to_delete[idx];
            idx += 1;
            keep
        });
    }

    // 4. Insert new event (+ paired NoteOff for NoteOn lanes; `C:0x24c94` adds raw `lane.length` directly).
    let (d1, d2) = match status {
        0xC | 0xD => (val, 0),
        _ => (lane.data1 & 0x7F, val),
    };
    t.events.push(Event::new(status, d1, snapped, d2, ch, 0x10));
    if status == 9 {
        let off_tick = snapped
            .saturating_add(lane.length.clamp(1, 999) as u32)
            .min(0x000F_FFF0);
        t.events.push(Event::new(9, d1, off_tick, 0, ch, 0x10));
    }
    resort(t);
    true
}

/// Apply vertical Ctrl+drag offset (`delta`, clamped `0..=127`) to all matching events
/// in a Hyper Edit lane (`C:0x24a52`). Returns count of modified events.
pub fn hyper_offset_lane(
    img: &mut SonImage,
    slot: u16,
    set: &HyperSet,
    lane_idx: usize,
    delta: i16,
) -> usize {
    let Some(lane) = set.lanes.get(lane_idx) else {
        return 0;
    };
    let Some(t) = img.track_mut(slot) else {
        return 0;
    };
    let status = (lane.status_channel >> 4) & 0x0F;
    let mut count = 0usize;
    for ev in &mut t.events {
        if !lane.matches_event(ev, set.all_channels) {
            continue;
        }
        match status {
            0xC | 0xD => {
                let v = (ev.data1() as i32 + delta as i32).clamp(0, 127) as u8;
                ev.set_data1(v);
            }
            9 => {
                let v = (ev.data2() as i32 + delta as i32).clamp(1, 127) as u8;
                ev.set_data2(v);
            }
            _ => {
                let v = (ev.data2() as i32 + delta as i32).clamp(0, 127) as u8;
                ev.set_data2(v);
            }
        }
        count += 1;
    }
    count
}

// ── 3. `Load Setup` Selective Section Copy (`C:0x17cfc..0x17f3e`) ───────────

/// 11 selective setup sections copied from another `.SON` file (`File -> Load Setup`, `C:0x17cfc`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct LoadSetupFlags {
    /// Flag 0: Instrument/Channel Names (Ports A–D in header `+0x64..+0x2E3` + Ports E–F in Slot 7 `+0x04E8..+0x05E7`).
    pub instrument_names: bool,
    /// Flag 1: 11 Transform Presets (`Slot 7 +0x05E8..+0x0957`, 880 B).
    pub transform_presets: bool,
    /// Flag 2: RMG Templates + Bank Metadata (`Slot 7 +0x1310..+0x1D0F`, 2560 B).
    pub rmg_templates: bool,
    /// Flag 3: 4 Universal / Transform User Maps (`Slot 7 +0x0958..+0x0B57`, 512 B).
    pub universal_maps: bool,
    /// Flag 4: Drum Map (`Slot 7 +0x0B58..+0x0E57`, 768 B).
    pub drum_map: bool,
    /// Flag 5: Notepad (`Slot 7 +0x0E58..+0x1257`, 1024 B).
    pub notepad: bool,
    /// Flag 6: 16 RMG Snapshots (`Slot 7 +0x1D10..+0x1E0F`, 256 B).
    pub rmg_snapshots: bool,
    /// Flag 7: 8 Hyper Edit Sets (`Slot 7 +0x1E10..+0x264F`, 2112 B).
    pub hyper_edit_sets: bool,
    /// Flag 8: Score Fonts & Font Styles (`Slot 7 +0x2650..+0x2825`, 470 B).
    pub score_fonts_and_styles: bool,
    /// Flag 9: 8 Adaptive Quantize / Groove Design Presets (`Slot 7 +0x283C..+0x2A1B`, 480 B).
    pub adaptive_grooves: bool,
    /// Flag 10: Engine Extended Setup Block (`Slot 7 +0x2A1C..+0x39BB`, 4000 B).
    pub extended_setup: bool,
}

/// Copy selected setup sections from `src` into `dst` matching `C:0x17cfc..0x17f3e`.
/// Returns `true` if at least one section was copied.
pub fn load_setup_from(dst: &mut SonImage, src: &SonImage, flags: LoadSetupFlags) -> bool {
    let mut copied = false;
    if flags.instrument_names {
        // Flag 0a: Ports A..D channel names in song header (`+0x64..+0x2E4`, 640 B).
        dst.params[0x64..0x2E4].copy_from_slice(&src.params[0x64..0x2E4]);
        copied = true;
    }
    let Some(src_body) = slot7_body(src).map(|b| b.to_vec()) else {
        return copied;
    };
    let Some(dst_body) = slot7_body_mut(dst) else {
        return copied;
    };
    let mut copy_range = |off: usize, len: usize| {
        if src_body.len() >= off + len && dst_body.len() >= off + len {
            dst_body[off..off + len].copy_from_slice(&src_body[off..off + len]);
            copied = true;
        }
    };
    if flags.instrument_names {
        copy_range(0x04E8, 0x0100); // Ports E & F names
    }
    if flags.transform_presets {
        copy_range(0x05E8, 0x0370);
    }
    if flags.universal_maps {
        copy_range(0x0958, 0x0200);
    }
    if flags.drum_map {
        copy_range(0x0B58, 0x0300);
    }
    if flags.notepad {
        copy_range(0x0E58, 0x0400);
    }
    // `C:0x17e1a..0x17e94`: gate Flags 2, 6, and 7..10 by `src_body[0xFF]` schema version.
    let src_ver = src_body.get(0xFF).copied().unwrap_or(0);
    if src_ver < 1 {
        return copied;
    }
    if src_ver == 1 {
        if flags.rmg_templates {
            // v1 `.SON`: only banks 0..1 (`0x1310..0x1510`) + bank meta (`0x1B10..0x1D10`).
            copy_range(0x1310, 0x0200);
            copy_range(0x1B10, 0x0200);
        }
        if flags.rmg_snapshots {
            copy_range(0x1D10, 0x0100);
        }
        return copied;
    }
    if flags.rmg_templates {
        copy_range(0x1310, 0x0A00); // Full 8 banks + metadata
    }
    if flags.rmg_snapshots {
        copy_range(0x1D10, 0x0100);
    }
    if flags.hyper_edit_sets {
        copy_range(0x1E10, 0x0840);
    }
    if flags.score_fonts_and_styles {
        copy_range(0x2650, 0x01D6);
    }
    if flags.adaptive_grooves {
        copy_range(0x283C, 0x01E0);
    }
    if flags.extended_setup {
        copy_range(0x2A1C, 0x0FA0);
    }
    copied
}
