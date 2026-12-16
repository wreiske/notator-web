//! Loop 9: Score Page/Print Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0x02/+0xC8`),
//! Score Fonts (`Slot 7 +0x2650`), Score Font Styles (`Slot 7 +0x27B0`),
//! Decoded Track Staff Style & 4-Voice Polyphonic Display Parameters (`trk_hdr +0x0B, +0x1F..+0x2B`),
//! and Complete Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0] E0..E5`),
//! matching C-Lab Notator SL 3.21.

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

use crate::image::*;
use crate::options::{
    decode_atari_st, encode_atari_st, SLOT7_BODY, S7_SCORE_FONTS, S7_SCORE_FONT_STYLES,
};

// ── Exact Offsets (`CREATOR.RSC` `C:0x2b256`, `C:0x3b64e`, `C:0x3b9ea`, `C:0x44ffa`) ──

pub const S7_SCORE_FONTS_PATH_LEN: usize = 128;
pub const S7_SCORE_FONT_SLOTS_OFF: usize = S7_SCORE_FONTS + S7_SCORE_FONTS_PATH_LEN; // 0x26D0
pub const SCORE_FONT_SLOT_COUNT: usize = 16;
pub const SCORE_FONT_SLOT_STRIDE: usize = 14; // 0x0E
pub const SCORE_FONT_STYLE_COUNT: usize = 16;
pub const SCORE_FONT_STYLE_STRIDE: usize = 6;
pub const S7_SCORE_TEXT_SELECTORS_OFF: usize = S7_SCORE_FONT_STYLES + 96; // 0x2810

/// Slot 6 body (`+0x2C`) offset of 60-byte Printer Adaptation Name (`CR3.RSC` tree 5 `obj 4`, `C:0x2b394`).
pub const S6_PRINT_HEADER_TEXT: usize = 0xC8;
pub const S6_PRINT_HEADER_TEXT_LEN: usize = 60;

/// Exact 408-byte (`0x198`) default NEC P6 Slot 6 printer adaptation body created by
/// `NOTATOR.FTN` `F:0x1e416..0x1e5a8` (with `body[0x09] = 1` so `C:0x2b0fc` skips legacy `.PRT` migration).
#[rustfmt::skip]
pub const DEFAULT_SLOT6_BODY: [u8; 408] = [
    0x05, 0xA0, 0x01, 0x01, 0x07, 0xBC, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x0D, 0x00, 0x1B, 0x00, 0x33, 0x00, 0x18, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0x00, 0x1B, 0x00, 0x2A, 0x00, 0x27, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0x00, 0x0D, 0x00, 0x0A, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0x00, 0x0C, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x4E, 0x45, 0x43, 0x20, 0x50, 0x36, 0x20, 0x64,
    0x65, 0x66, 0x61, 0x75, 0x6C, 0x74, 0x20, 0x61, 0x64, 0x61, 0x70, 0x74, 0x61, 0x74, 0x69, 0x6F,
    0x6E, 0x20, 0x28, 0x32, 0x34, 0x20, 0x70, 0x69, 0x6E, 0x20, 0x64, 0x6F, 0x74, 0x20, 0x6D, 0x61,
    0x74, 0x72, 0x69, 0x78, 0x29, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20,
    0x20, 0x20, 0x20, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
];

/// `.SON` header Print / Page Layout offsets (`C:0x2b256`, `C:0x457a2`, `CR3.RSC` tree 5).
pub const P_PRINT_RANGE_START: usize = 0x3E0; // BE i32 (`-7680..=0xFE1F0`)
pub const P_PRINT_RANGE_END: usize = 0x3E4; // BE i32 (`-7680..=0xFE1F0`)
pub const P_PRINT_FLAG_3E8: usize = 0x3E8;
pub const P_PRINT_FLAG_3E9: usize = 0x3E9;
pub const P_PRINT_FLAGS_3EA: usize = 0x3EA; // bit0 bar numbers, bits2..1 print_key, bit3 v3, bits5..4 align
pub const P_PRINT_BAR_STEP: usize = 0x3EB; // 0..=100 (`0` stored as `0x65 = 101`, `C:0x2b3bc`)
pub const P_PRINT_BAR_OFFSET: usize = 0x3EC; // BE i16 (`-9999..=+9999`)
pub const P_PRINT_MARGIN_3EE: usize = 0x3EE; // u8
pub const P_PRINT_FLAGS_3EF: usize = 0x3EF; // bit0 inv, bit1, bits5..2, bit6
// Note: 0x3F0..0x3F3 = Song Tempo (skipped by `C:0x2b2a8`).
pub const P_PRINT_MARGIN_3F4: usize = 0x3F4; // u8
pub const P_PRINT_PAGE_OFFSET: usize = 0x3F5; // bits6..0 page_number_offset (0..=127), bit7 page numbers
pub const P_PRINT_SIGNATURE: usize = 0x3F6; // 0..=3 Print Signature scope
pub const P_PRINT_CLEF: usize = 0x3F7; // 0..=3 Print Clef scope

fn slot_body(img: &SonImage, slot: u16) -> Option<&[u8]> {
    let raw = img.blob(slot)?;
    (raw.len() > SLOT7_BODY).then(|| &raw[SLOT7_BODY..])
}

fn slot_body_mut(img: &mut SonImage, slot: u16) -> Option<&mut [u8]> {
    let i = img.block_index(slot)?;
    match &mut img.blocks[i].data {
        BlockData::Raw(raw) if raw.len() > SLOT7_BODY => Some(&mut raw[SLOT7_BODY..]),
        _ => None,
    }
}

// ── 1. Score Fonts (`S7 +0x2650`, 352 B) & Font Styles (`S7 +0x27B0`, 118 B) ─

/// One of 16 score font slots `'a'..='p'` (`S7 +0x26D0 + i*14`, `C:0x3b64e`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ScoreFontSlot {
    /// 8.3 Atari ST filename (`+0x00..+0x0B`).
    pub filename: String,
    /// Trailing pad/NUL byte (`+0x0C`).
    pub pad_byte: u8,
    /// A named slot loads when its on-disk skip flag (+0x0D) is clear.
    pub active: bool,
}

/// Score Font directory & 16 font slots (`S7 +0x2650..+0x27AF`, 352 B).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ScoreFonts {
    /// NUL-terminated font directory path (default `"\*.FNT"`).
    pub directory: String,
    /// 16 font slots `'a'..='p'` (slots 0..=2 built-in, 3..=15 user `.FNT`).
    pub slots: Vec<ScoreFontSlot>,
}

impl Default for ScoreFonts {
    fn default() -> Self {
        Self {
            directory: "\\*.FNT".to_string(),
            slots: vec![ScoreFontSlot::default(); SCORE_FONT_SLOT_COUNT],
        }
    }
}

impl ScoreFonts {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot_body(img, SLOT_SETUP)?;
        if body.len() < S7_SCORE_FONTS + 0x160 {
            return None;
        }
        let dir_raw = &body[S7_SCORE_FONTS..S7_SCORE_FONTS + 128];
        let dir_end = dir_raw.iter().position(|&b| b == 0).unwrap_or(dir_raw.len());
        let directory = decode_atari_st(&dir_raw[..dir_end]);
        let mut slots = Vec::with_capacity(SCORE_FONT_SLOT_COUNT);
        for i in 0..SCORE_FONT_SLOT_COUNT {
            let off = S7_SCORE_FONT_SLOTS_OFF + i * SCORE_FONT_SLOT_STRIDE;
            let raw = &body[off..off + SCORE_FONT_SLOT_STRIDE];
            let name_end = raw[..12].iter().position(|&b| b == 0).unwrap_or(12);
            slots.push(ScoreFontSlot {
                filename: decode_atari_st(&raw[..name_end]).trim_end().to_string(),
                pad_byte: raw[12],
                active: name_end > 0 && raw[13] == 0,
            });
        }
        Some(Self { directory, slots })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot_body_mut(img, SLOT_SETUP) else {
            return false;
        };
        if body.len() < S7_SCORE_FONTS + 0x160 {
            return false;
        }
        let cur_dir_raw = &body[S7_SCORE_FONTS..S7_SCORE_FONTS + 128];
        let cur_dir_end = cur_dir_raw.iter().position(|&b| b == 0).unwrap_or(128);
        if decode_atari_st(&cur_dir_raw[..cur_dir_end]) != self.directory {
            encode_atari_st(&self.directory, &mut body[S7_SCORE_FONTS..S7_SCORE_FONTS + 127], 0);
            body[S7_SCORE_FONTS + 127] = 0; // Guarantee NUL terminator even for 128+-char inputs
        }
        for (i, slot) in self.slots.iter().take(SCORE_FONT_SLOT_COUNT).enumerate() {
            let off = S7_SCORE_FONT_SLOTS_OFF + i * SCORE_FONT_SLOT_STRIDE;
            let cur_end = body[off..off + 12].iter().position(|&b| b == 0).unwrap_or(12);
            if decode_atari_st(&body[off..off + cur_end]).trim_end() != slot.filename {
                encode_atari_st(&slot.filename, &mut body[off..off + 12], 0);
            }
            body[off + 12] = slot.pad_byte;
            // Preserve unassigned slots and noncanonical skip bytes.
            if !slot.filename.is_empty() && (body[off + 13] == 0) != slot.active {
                body[off + 13] = u8::from(!slot.active);
            }
        }
        true
    }
}

/// Bitmapped font scale ratio (`C:0x38048`, `C:0x46902`, `fmt=0x0166`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum FontScale {
    #[default]
    Scale1To1 = 0, // "   " (100%)
    Scale3To2 = 1, // "3:2" (150%)
    Scale2To1 = 2, // "2:1" (200%)
    Scale2To3 = 3, // "2:3" (67%)
    Scale1To2 = 4, // "1:2" (50%)
}

impl FontScale {
    pub fn from_raw(b: u8) -> Self {
        match b {
            1 => Self::Scale3To2,
            2 => Self::Scale2To1,
            3 => Self::Scale2To3,
            4 => Self::Scale1To2,
            _ => Self::Scale1To1,
        }
    }
}

/// One of 16 Score Font Styles (`S7 +0x27B0 + i*6`, `C:0x3b9ea`, `C:0x470d8`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ScoreFontStyleEntry {
    /// 3 font slot indices (`0` = none/' ', `1..=16` = `'a'..='p'`) for Screen/9-pin, 24-pin, Laser.
    pub font_slots: [u8; 3],
    /// 3 corresponding scale ratios.
    pub scales: [FontScale; 3],
}

/// Score Font Styles & Global Text Style Selectors (`S7 +0x27B0..+0x2825`, 118 B).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ScoreFontStyles {
    /// 16 font style definitions (`+0x27B0..+0x280F`).
    pub styles: Vec<ScoreFontStyleEntry>,
    /// 5 global text element style indices (`0..=15`, `+0x2810..+0x2814`).
    pub text_style_a: [u8; 5],
    /// Global font style ON/OFF flag (`+0x2815`).
    pub global_flag: bool,
    /// 4 additional global text element style indices (`0..=15`, `+0x2816..+0x2819`).
    pub text_style_b: [u8; 4],
    /// 12 trailing reserved bytes (`+0x281A..+0x2825`) preserved losslessly.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub reserved: [u8; 12],
}

impl Default for ScoreFontStyles {
    /// Exact factory defaults initialized by `C:0x3b9ea`.
    fn default() -> Self {
        let mut styles = vec![ScoreFontStyleEntry::default(); SCORE_FONT_STYLE_COUNT];
        styles[0] = ScoreFontStyleEntry {
            font_slots: [1, 1, 1],
            scales: [FontScale::Scale1To1, FontScale::Scale2To1, FontScale::Scale2To1],
        };
        styles[1] = ScoreFontStyleEntry {
            font_slots: [3, 1, 1],
            scales: [FontScale::Scale1To1, FontScale::Scale1To1, FontScale::Scale1To1],
        };
        Self {
            styles,
            text_style_a: [1, 1, 0, 1, 1],
            global_flag: false,
            text_style_b: [0; 4],
            reserved: [0; 12],
        }
    }
}

impl ScoreFontStyles {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot_body(img, SLOT_SETUP)?;
        if body.len() < S7_SCORE_FONT_STYLES + 0x76 {
            return None;
        }
        let mut styles = Vec::with_capacity(SCORE_FONT_STYLE_COUNT);
        for i in 0..SCORE_FONT_STYLE_COUNT {
            let o = S7_SCORE_FONT_STYLES + i * SCORE_FONT_STYLE_STRIDE;
            styles.push(ScoreFontStyleEntry {
                font_slots: [body[o], body[o + 1], body[o + 2]],
                scales: [
                    FontScale::from_raw(body[o + 3]),
                    FontScale::from_raw(body[o + 4]),
                    FontScale::from_raw(body[o + 5]),
                ],
            });
        }
        let s = &body[S7_SCORE_TEXT_SELECTORS_OFF..S7_SCORE_TEXT_SELECTORS_OFF + 22];
        let mut reserved = [0u8; 12];
        reserved.copy_from_slice(&s[10..22]);
        Some(Self {
            styles,
            text_style_a: [s[0], s[1], s[2], s[3], s[4]],
            global_flag: s[5] != 0,
            text_style_b: [s[6], s[7], s[8], s[9]],
            reserved,
        })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot_body_mut(img, SLOT_SETUP) else {
            return false;
        };
        if body.len() < S7_SCORE_FONT_STYLES + 0x76 {
            return false;
        }
        for (i, st) in self.styles.iter().take(SCORE_FONT_STYLE_COUNT).enumerate() {
            let o = S7_SCORE_FONT_STYLES + i * SCORE_FONT_STYLE_STRIDE;
            body[o] = st.font_slots[0].min(16);
            body[o + 1] = st.font_slots[1].min(16);
            body[o + 2] = st.font_slots[2].min(16);
            body[o + 3] = st.scales[0] as u8;
            body[o + 4] = st.scales[1] as u8;
            body[o + 5] = st.scales[2] as u8;
        }
        let s = &mut body[S7_SCORE_TEXT_SELECTORS_OFF..S7_SCORE_TEXT_SELECTORS_OFF + 22];
        for (dst, &src) in s[..5].iter_mut().zip(&self.text_style_a) {
            *dst = src.min(15);
        }
        s[5] = self.global_flag as u8;
        for (dst, &src) in s[6..10].iter_mut().zip(&self.text_style_b) {
            *dst = src.min(15);
        }
        s[10..22].copy_from_slice(&self.reserved);
        true
    }
}

// ── 2. Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0x02/+0xC8`) ─

/// 4-way repeat scope (`fmt=0x83`, `C:0x457a2`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum ScoreRepeatScope {
    #[default]
    None = 0,
    /// First system of the entire print range, across all parts.
    FirstPage = 1,
    /// First system of every printed page, across all parts.
    FirstStave = 2,
    AllStaves = 3,
}

impl ScoreRepeatScope {
    pub fn from_raw(b: u8) -> Self {
        match b & 3 {
            1 => Self::FirstPage,
            2 => Self::FirstStave,
            3 => Self::AllStaves,
            _ => Self::None,
        }
    }
}

/// Page number horizontal alignment (`hdr 0x3EA` bits 5..4, `fmt=0x84`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum PageNumberAlign {
    #[default]
    Center = 0,
    LeftRight = 1,
    Left = 2,
    Right = 3,
}

impl PageNumberAlign {
    pub fn from_raw(b: u8) -> Self {
        match b & 3 {
            1 => Self::LeftRight,
            2 => Self::Left,
            3 => Self::Right,
            _ => Self::Center,
        }
    }
}

/// Printer driver type (`Slot 6 body +0x02`, `fmt=0x7C`, `C:0x45644`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum PrinterType {
    #[default]
    Pin8Or9 = 0,
    Pin24 = 1,
    Single = 2,
    Laser = 3,
    ImgFile = 4,
    Pin48 = 5,
}

impl PrinterType {
    pub fn from_raw(b: u8) -> Self {
        match b {
            1 => Self::Pin24,
            2 => Self::Single,
            3 => Self::Laser,
            4 => Self::ImgFile,
            5 => Self::Pin48,
            _ => Self::Pin8Or9,
        }
    }
}

/// Score Print / Page Layout (`hdr 0x3E0..0x3EF`, `0x3F4..0x3F7` + `Slot 6 +0x02/+0xC8..+0x103`,
/// `C:0x2b256`, `C:0x457a2`, `CR3.RSC` tree 5 `PRINTER`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PrintPageLayout {
    /// Print start tick (`hdr 0x3E0`, clamped `-7680..=0xFE1F0` per `C:0x37a4e`).
    pub range_start: i32,
    /// Print end tick (`hdr 0x3E4`, clamped `-7680..=0xFE1F0` per `C:0x37a4e`).
    pub range_end: i32,
    pub flag_3e8: bool,
    pub flag_3e9: bool,
    /// 0x3EA bit 0 enables bar numbering, including the line-start mode.
    pub bar_numbers_on: bool,
    /// `hdr 0x3EA` bits 2..1 (`obj 39`: Print Key scope).
    pub print_key: ScoreRepeatScope,
    pub migrated_v3: bool,
    pub page_num_align: PageNumberAlign,
    /// `hdr 0x3EB` (`obj 20`: Bar Number Step, `0..=100`; `0` is stored on disk as `101 = 0x65`, `C:0x2b3bc`).
    pub bar_number_step: u8,
    pub bar_number_offset: i16,
    pub margin_a: u8,
    /// `hdr 0x3EF` bit 0 (inverted on disk: `true` -> bit 0 = 0).
    pub flag_3ef_bit0_on: bool,
    pub flag_3ef_bit1: bool,
    /// `hdr 0x3EF` bits 5..2 (`0..=15`).
    pub bars_or_size_3ef: u8,
    pub flag_3ef_bit6: bool,
    pub margin_b: u8,
    /// `hdr 0x3F5` bits 6..0 (`obj 26`: Page Number Offset, `0..=127`).
    pub page_number_offset: u8,
    /// 0x3F5 bit 7 enables page numbers, independent of the bar counter.
    pub page_numbers_on: bool,
    /// `hdr 0x3F6` (`obj 33`: Print Signature scope).
    pub print_signature: ScoreRepeatScope,
    /// `hdr 0x3F7` (`obj 35`: Print Clef scope).
    pub print_clef: ScoreRepeatScope,
    /// 60-char Printer Adaptation Name (`CR3.RSC` tree 5 `obj 4`, `Slot 6 body +0xC8..+0x103`).
    pub printer_adaptation_name: String,
    /// Printer driver type (`Slot 6 body +0x02`, `0..=5`; `None` if Slot 6 unallocated).
    pub printer_type: Option<PrinterType>,
    /// Derived from the current printer body. Editing other page settings
    /// never rewrites the printer's binary fields.
    #[cfg_attr(feature = "wasm", serde(skip_deserializing, skip_serializing_if = "Option::is_none"))]
    pub img_printer: Option<crate::gem_img::ImgPrinter>,
    /// Score grid and output pitch for a printable device page. Read-only.
    #[cfg_attr(feature = "wasm", serde(skip_deserializing, skip_serializing_if = "Option::is_none"))]
    pub page_printer: Option<crate::printer_page::PagePrinter>,
}

impl PrintPageLayout {
    pub fn from_image(img: &SonImage) -> Self {
        let mut f3ea = img.param_u8(P_PRINT_FLAGS_3EA);
        let f3f7 = img.param_u8(P_PRINT_CLEF);
        if f3ea & 0x08 == 0 {
            f3ea = (f3ea & 0x01) | ((f3f7 << 1) & 0x06) | 0x08;
        }
        let raw_3eb = img.param_u8(P_PRINT_BAR_STEP);
        let f3ef = img.param_u8(P_PRINT_FLAGS_3EF);
        let f3f5 = img.param_u8(P_PRINT_PAGE_OFFSET);
        let s6 = slot_body(img, SLOT_PRINTER);
        let printer_adaptation_name = s6
            .and_then(|b| b.get(S6_PRINT_HEADER_TEXT..S6_PRINT_HEADER_TEXT + S6_PRINT_HEADER_TEXT_LEN))
            .map(|sl| {
                let end = sl.iter().position(|&b| b == 0).unwrap_or(sl.len());
                decode_atari_st(&sl[..end]).trim_end().to_string()
            })
            .unwrap_or_default();
        let printer_type = s6
            .and_then(|b| b.get(0x02).copied())
            .filter(|&b| b <= 5)
            .map(PrinterType::from_raw);

        Self {
            range_start: img.param_u32(P_PRINT_RANGE_START) as i32,
            range_end: img.param_u32(P_PRINT_RANGE_END) as i32,
            flag_3e8: img.param_u8(P_PRINT_FLAG_3E8) != 0,
            flag_3e9: img.param_u8(P_PRINT_FLAG_3E9) != 0,
            bar_numbers_on: f3ea & 0x01 != 0,
            print_key: ScoreRepeatScope::from_raw((f3ea >> 1) & 0x03),
            migrated_v3: f3ea & 0x08 != 0,
            page_num_align: PageNumberAlign::from_raw((f3ea >> 4) & 0x03),
            bar_number_step: if raw_3eb > 100 { 0 } else { raw_3eb },
            bar_number_offset: img.param_u16(P_PRINT_BAR_OFFSET) as i16,
            margin_a: img.param_u8(P_PRINT_MARGIN_3EE),
            flag_3ef_bit0_on: f3ef & 0x01 == 0,
            flag_3ef_bit1: f3ef & 0x02 != 0,
            bars_or_size_3ef: (f3ef >> 2) & 0x0F,
            flag_3ef_bit6: f3ef & 0x40 != 0,
            margin_b: img.param_u8(P_PRINT_MARGIN_3F4),
            page_number_offset: f3f5 & 0x7F,
            page_numbers_on: f3f5 & 0x80 != 0,
            print_signature: ScoreRepeatScope::from_raw(img.param_u8(P_PRINT_SIGNATURE)),
            print_clef: ScoreRepeatScope::from_raw(f3f7),
            printer_adaptation_name,
            printer_type,
            img_printer: s6.and_then(crate::gem_img::ImgPrinter::from_slot),
            page_printer: s6.and_then(crate::printer_page::PagePrinter::from_slot),
        }
    }

    pub fn write_to_image(&self, img: &mut SonImage) {
        // `C:0x37a4e`: true max clamp is `0xFE1F0` (1_040_880), NOT dialog sentinel `32000`.
        img.set_param_u32(P_PRINT_RANGE_START, self.range_start.clamp(-7680, 0x000F_E1F0) as u32);
        img.set_param_u32(P_PRINT_RANGE_END, self.range_end.clamp(-7680, 0x000F_E1F0) as u32);
        img.params[P_PRINT_FLAG_3E8] = self.flag_3e8 as u8;
        img.params[P_PRINT_FLAG_3E9] = self.flag_3e9 as u8;
        let f3ea = (img.params[P_PRINT_FLAGS_3EA] & 0xC0)
            | (self.bar_numbers_on as u8)
            | (((self.print_key as u8) & 0x03) << 1)
            | (if self.migrated_v3 { 0x08 } else { 0 })
            | (((self.page_num_align as u8) & 0x03) << 4);
        img.params[P_PRINT_FLAGS_3EA] = f3ea;
        img.params[P_PRINT_BAR_STEP] = if self.bar_number_step == 0 {
            0x65
        } else {
            self.bar_number_step.min(100)
        };
        img.set_param_u16(P_PRINT_BAR_OFFSET, self.bar_number_offset.clamp(-9999, 9999) as u16);
        img.params[P_PRINT_MARGIN_3EE] = self.margin_a;
        let f3ef = (img.params[P_PRINT_FLAGS_3EF] & 0x80)
            | ((!self.flag_3ef_bit0_on) as u8)
            | ((self.flag_3ef_bit1 as u8) << 1)
            | (self.bars_or_size_3ef.min(15) << 2)
            | ((self.flag_3ef_bit6 as u8) << 6);
        img.params[P_PRINT_FLAGS_3EF] = f3ef;
        img.params[P_PRINT_MARGIN_3F4] = self.margin_b;
        img.params[P_PRINT_PAGE_OFFSET] = self.page_number_offset.min(127) | ((self.page_numbers_on as u8) << 7);
        img.params[P_PRINT_SIGNATURE] = self.print_signature as u8;
        img.params[P_PRINT_CLEF] = self.print_clef as u8;

        let need_s6 = !self.printer_adaptation_name.is_empty() || self.printer_type.is_some();
        if img.block_index(SLOT_PRINTER).is_none() && need_s6 {
            // Exact `F:0x1e416..0x1e5a8` + `C:0x2b364` Slot 6 creation:
            // 44 B header (copied from Slot 0 with `raw[0x02] = 0xFF` adaptation sentinel!)
            // + 408 B (`0x198`) NEC P6 default body (with `body[0x09] = 1` so `C:0x2b0fc` skips legacy migration!)
            // + 6 B end mark = 458 B (`0x1CA`), inserted in slot order.
            let mut raw = vec![0u8; TRACK_HEADER_LEN + DEFAULT_SLOT6_BODY.len() + RECORD_LEN];
            if let Some(Block { data: BlockData::Track(t0), .. }) = img.blocks.first() {
                raw[..TRACK_HEADER_LEN].copy_from_slice(&t0.header);
            }
            raw[0x02] = 0xFF; // `C:0x2b320`/`C:0x2b364` valid adaptation sentinel!
            raw[TRACK_HEADER_LEN..TRACK_HEADER_LEN + DEFAULT_SLOT6_BODY.len()]
                .copy_from_slice(&DEFAULT_SLOT6_BODY);
            let tail = raw.len() - RECORD_LEN;
            raw[tail..].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]);
            let insert_at = img
                .blocks
                .iter()
                .position(|b| b.slot > SLOT_PRINTER)
                .unwrap_or(img.blocks.len().saturating_sub(1));
            img.blocks.insert(insert_at, Block { slot: SLOT_PRINTER, data: BlockData::Raw(raw) });
        }
        if let Some(s6) = slot_body_mut(img, SLOT_PRINTER) {
            // Never write invalid `0xFF` to `body[0x02]` (`PrinterType`, valid range `0..=5` per `C:0x45644`).
            if let (Some(pt_byte), Some(pt)) = (s6.get_mut(0x02), self.printer_type) {
                *pt_byte = pt as u8;
            }
            if let Some(dst) = s6.get_mut(S6_PRINT_HEADER_TEXT..S6_PRINT_HEADER_TEXT + S6_PRINT_HEADER_TEXT_LEN) {
                let end = dst.iter().position(|&b| b == 0).unwrap_or(dst.len());
                if decode_atari_st(&dst[..end]).trim_end() != self.printer_adaptation_name {
                    encode_atari_st(&self.printer_adaptation_name, dst, b' ');
                }
            }
        }
    }
}

fn read_esc_seq(body: &[u8], off: usize) -> [i16; 16] {
    let mut seq = [-1i16; 16];
    for (i, slot) in seq.iter_mut().enumerate() {
        if let Some(pair) = body.get(off + i * 2..off + i * 2 + 2) {
            let v = i16::from_be_bytes([pair[0], pair[1]]);
            *slot = if v < 0 { -1 } else { v.clamp(0, 255) };
        }
    }
    seq
}

fn write_esc_seq(body: &mut [u8], off: usize, seq: &[i16; 16]) {
    for (i, &val) in seq.iter().enumerate() {
        if let Some(pair) = body.get_mut(off + i * 2..off + i * 2 + 2) {
            let encoded = if val < 0 { -1i16 } else { val.clamp(0, 255) };
            pair.copy_from_slice(&encoded.to_be_bytes());
        }
    }
}

/// Complete Slot 6 Printer Adaptation editor model (`CR3.RSC Tree 3`, `C:0x45644`, `C:0x2b0fc`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PrinterAdaptation {
    /// `+0xC8..+0x103`: 60-byte Atari ASCII name.
    pub name: String,
    /// `+0x00..+0x01` BE u16: printable dots per line (`0..=30000`).
    pub width: u16,
    /// `+0x04..+0x05` BE u16: printable height in dots per page (`0..=9999`).
    pub length: u16,
    /// `+0x02`: printer type `0..=5`.
    pub printer_type: PrinterType,
    /// `+0x03`: `+ WIDTH LOW/HIGH BYTE` (or PCL compression).
    pub width_low_high_byte: bool,
    /// `+0x06`: `HOR. REPEAT` (`0..=3`, repeat = `val + 1`).
    pub hor_repeat: u8,
    /// `+0x07`: `SKIP 2.STEPS` (horizontal draft mode).
    pub skip_two_steps: bool,
    /// `+0x08`: `REVERSE DOTS` (bit-reverse pin output byte).
    pub reverse_dots: bool,
    /// `+0x09`: version sentinel (`0` legacy 268B, `1` current 408B+ v3.21).
    pub version: u8,
    /// `+0x0A`: `MICRO-FEEDS` (`0..=3`, interlaced passes = `val + 1`).
    pub micro_feeds: u8,
    /// `+0x0B bit 0`: `SINGLE PAPER` (manual sheet pause).
    pub single_paper: bool,
    /// `+0x0B bit 1` **INVERTED**: `SPEEDER` (`bit1 == 0` -> `true` ON, `bit1 == 1` -> `false` OFF).
    pub speeder: bool,
    /// `+0x0B bits 5..4`: `FIXED FONT` (`0=Auto, 1=72, 2=180, 3=300` dpi).
    pub fixed_font: u8,
    /// `+0x20..+0x3F`: `START PRINT` (`16 x BE i16`, `-1` empty, `0..=255` byte).
    pub start_print: [i16; 16],
    /// `+0x10A..+0x129`: `START PAGE` (`16 x BE i16`).
    pub start_page: [i16; 16],
    /// `+0x40..+0x5F`: `START LINE` (`16 x BE i16`).
    pub start_line: [i16; 16],
    /// `+0x60..+0x7F`: `END LINE` (`16 x BE i16`).
    pub end_line: [i16; 16],
    /// `+0x80..+0x9F`: `END PAGE` (`16 x BE i16`).
    pub end_page: [i16; 16],
    /// `+0xA0..+0xBF`: `EXIT PRINT` (`16 x BE i16`).
    pub exit_print: [i16; 16],
    /// `SLM804 Laser` (`printer_type == Laser`): `+0x3A` (`start_print[13]`) copy count.
    pub slm_copy: u16,
    /// `SLM804 Laser`: `+0x3C` (`start_print[14]`) ACSI device ID.
    pub slm_dev: u16,
    /// `SLM804 Laser`: `+0x3E` (`start_print[15]`) page format (`0=A4, 1=STD, 2=LETTER`).
    pub slm_fmt: u16,
}

impl Default for PrinterAdaptation {
    fn default() -> Self {
        Self::default_nec_p6()
    }
}

impl PrinterAdaptation {
    /// Default NEC P6 24-pin adaptation from `DEFAULT_SLOT6_BODY` (`F:0x1e416`).
    pub fn default_nec_p6() -> Self {
        Self::from_body(&DEFAULT_SLOT6_BODY)
    }

    /// Decode a Slot 6 body slice (either 268 B legacy or 408 B+ 3.21).
    pub fn from_body(body: &[u8]) -> Self {
        let u8_at = |i: usize| body.get(i).copied().unwrap_or(0);
        let u16_at = |i: usize| {
            body.get(i..i + 2)
                .map_or(0, |p| u16::from_be_bytes([p[0], p[1]]))
        };
        let f0b = u8_at(0x0B);
        let name = body
            .get(S6_PRINT_HEADER_TEXT..S6_PRINT_HEADER_TEXT + S6_PRINT_HEADER_TEXT_LEN)
            .map(|sl| {
                let end = sl.iter().position(|&b| b == 0).unwrap_or(sl.len());
                decode_atari_st(&sl[..end]).trim_end().to_string()
            })
            .unwrap_or_default();
        let start_print = read_esc_seq(body, 0x20);
        let slm_raw = |idx: usize, fallback: u16| -> u16 {
            body.get(0x20 + idx * 2..0x22 + idx * 2)
                .map_or(fallback, |p| u16::from_be_bytes([p[0], p[1]]))
        };
        Self {
            name,
            width: u16_at(0x00).min(30_000),
            length: u16_at(0x04).min(9_999),
            printer_type: PrinterType::from_raw(u8_at(0x02)),
            width_low_high_byte: u8_at(0x03) != 0,
            hor_repeat: u8_at(0x06).min(3),
            skip_two_steps: u8_at(0x07) != 0,
            reverse_dots: u8_at(0x08) != 0,
            version: u8_at(0x09),
            micro_feeds: u8_at(0x0A).min(3),
            single_paper: f0b & 0x01 != 0,
            speeder: f0b & 0x02 == 0, // inverted!
            fixed_font: (f0b >> 4) & 0x03,
            start_print,
            start_page: read_esc_seq(body, 0x10A),
            start_line: read_esc_seq(body, 0x40),
            end_line: read_esc_seq(body, 0x60),
            end_page: read_esc_seq(body, 0x80),
            exit_print: read_esc_seq(body, 0xA0),
            slm_copy: slm_raw(13, 1),
            slm_dev: slm_raw(14, 7),
            slm_fmt: slm_raw(15, 0),
        }
    }

    /// Read Slot 6 adaptation from `img`, falling back to NEC P6 default if absent.
    pub fn from_image(img: &SonImage) -> Self {
        match slot_body(img, SLOT_PRINTER) {
            Some(body) if body.len() >= 0x104 => Self::from_body(body),
            _ => Self::default_nec_p6(),
        }
    }

    /// Write all adaptation fields into Slot 6, allocating/migrating legacy Slot 6 blocks
    /// as needed while preserving reserved/unused body bytes.
    pub fn write_to_image(&self, img: &mut SonImage) {
        let min_len = TRACK_HEADER_LEN + DEFAULT_SLOT6_BODY.len() + RECORD_LEN;
        match img.block_index(SLOT_PRINTER) {
            None => {
                let mut raw = vec![0u8; min_len];
                if let Some(Block { data: BlockData::Track(t0), .. }) = img.blocks.first() {
                    raw[..TRACK_HEADER_LEN].copy_from_slice(&t0.header);
                }
                raw[0x02] = 0xFF;
                raw[TRACK_HEADER_LEN..TRACK_HEADER_LEN + DEFAULT_SLOT6_BODY.len()]
                    .copy_from_slice(&DEFAULT_SLOT6_BODY);
                let tail = raw.len() - RECORD_LEN;
                raw[tail..].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]);
                let insert_at = img
                    .blocks
                    .iter()
                    .position(|b| b.slot > SLOT_PRINTER)
                    .unwrap_or(img.blocks.len().saturating_sub(1));
                img.blocks.insert(insert_at, Block { slot: SLOT_PRINTER, data: BlockData::Raw(raw) });
            }
            Some(idx) => {
                if let BlockData::Raw(raw) = &mut img.blocks[idx].data {
                    if raw.len() < min_len {
                        let old_body_end = raw.len().saturating_sub(RECORD_LEN);
                        let mut migrated = vec![0u8; min_len];
                        let copy_hdr = old_body_end.min(TRACK_HEADER_LEN + 0xFC);
                        migrated[..copy_hdr].copy_from_slice(&raw[..copy_hdr]);
                        migrated[0x02] = 0xFF;
                        // Fill newly added 0x10A..0x169 ESC/P slots with 0xFFFF matching C:0x2b0fc
                        for off in (TRACK_HEADER_LEN + 0x10A..TRACK_HEADER_LEN + 0x16A).step_by(2) {
                            migrated[off] = 0xFF;
                            migrated[off + 1] = 0xFF;
                        }
                        let tail = migrated.len() - RECORD_LEN;
                        migrated[tail..].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]);
                        *raw = migrated;
                    }
                }
            }
        }
        if let Some(body) = slot_body_mut(img, SLOT_PRINTER) {
            body[0x00..0x02].copy_from_slice(&self.width.min(30_000).to_be_bytes());
            body[0x02] = self.printer_type as u8;
            body[0x03] = u8::from(self.width_low_high_byte);
            body[0x04..0x06].copy_from_slice(&self.length.min(9_999).to_be_bytes());
            body[0x06] = self.hor_repeat.min(3);
            body[0x07] = u8::from(self.skip_two_steps);
            body[0x08] = u8::from(self.reverse_dots);
            body[0x09] = 1; // v3.21 adaptation
            body[0x0A] = self.micro_feeds.min(3);
            let prev_0b = body[0x0B];
            body[0x0B] = (prev_0b & 0xCC)
                | u8::from(self.single_paper)
                | (if self.speeder { 0 } else { 0x02 })
                | ((self.fixed_font & 0x03) << 4);
            let mut sp = self.start_print;
            if self.printer_type == PrinterType::Laser {
                sp[13] = (self.slm_copy as i16).clamp(0, 255);
                sp[14] = (self.slm_dev as i16).clamp(0, 255);
                sp[15] = (self.slm_fmt as i16).clamp(0, 2);
            }
            write_esc_seq(body, 0x20, &sp);
            if self.printer_type == PrinterType::Laser {
                body[0x3A..0x3C].copy_from_slice(&self.slm_copy.to_be_bytes());
                body[0x3C..0x3E].copy_from_slice(&self.slm_dev.to_be_bytes());
                body[0x3E..0x40].copy_from_slice(&(self.slm_fmt.min(2)).to_be_bytes());
            }
            write_esc_seq(body, 0x40, &self.start_line);
            write_esc_seq(body, 0x60, &self.end_line);
            write_esc_seq(body, 0x80, &self.end_page);
            write_esc_seq(body, 0xA0, &self.exit_print);
            if body.len() >= 0x12A {
                write_esc_seq(body, 0x10A, &self.start_page);
            }
            if let Some(dst) = body.get_mut(S6_PRINT_HEADER_TEXT..S6_PRINT_HEADER_TEXT + S6_PRINT_HEADER_TEXT_LEN) {
                encode_atari_st(&self.name, dst, b' ');
            }
        }
    }
}

// ── 3. Decoded Track Staff Style & 4-Voice Polyphonic Display (`C:0x44ffa`, `CR3.RSC` tree 9) ─

/// Stem / N-Tuplet direction (`fmt=0x81`: `auto / UP / DOWN / HIDE`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum StemDirection {
    #[default]
    Auto = 0,
    Up = 1,
    Down = 2,
    Hide = 3,
}

impl StemDirection {
    pub fn from_raw(v: u8) -> Self {
        match v & 3 {
            1 => Self::Up,
            2 => Self::Down,
            3 => Self::Hide,
            _ => Self::Auto,
        }
    }
}

/// One of 4 polyphonic voices in a track header (`+0x1F, +0x27, +0x2A, +0x2B`, `C:0x44ffa`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PolyVoiceConfig {
    /// 0-based MIDI channel (`0..=15`, printed `1..=16`).
    pub channel: u8,
    /// Stem direction (`Auto / Up / Down / Hide`).
    pub stem_dir: StemDirection,
    /// Show rests for this voice (INVERTED on disk: `bit 6 == 0` -> show rests).
    pub show_rests: bool,
    /// Enable bit (bit 7: Voice 1 = polyphonic mode, Voice 2 & 4 = enable).
    pub enabled: bool,
}

impl PolyVoiceConfig {
    pub fn from_byte(b: u8) -> Self {
        Self {
            channel: b & 0x0F,
            stem_dir: StemDirection::from_raw((b >> 4) & 0x03),
            show_rests: (b & 0x40) == 0,
            enabled: (b & 0x80) != 0,
        }
    }

    pub fn to_byte(self) -> u8 {
        (self.channel & 0x0F)
            | (((self.stem_dir as u8) & 0x03) << 4)
            | (if self.show_rests { 0 } else { 0x40 })
            | (if self.enabled { 0x80 } else { 0 })
    }
}

/// Fully decoded per-track Staff Style & 4-Voice Polyphonic Display config
/// (`trk_hdr +0x0B, +0x1F..+0x2B`, `CR3.RSC` tree 9, `C:0x2adbe..0x2b06e`, `C:0x44ffa`, `C:0x3888a`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TrackStaffStyle {
    pub drum_staff: bool, // +0x0B bit 7
    pub flag_0b_bit5: bool, // +0x0B bit 5: single-line staff
    /// Grand-staff split point MIDI note `32..=95` (`(hdr[0x20] & 0x3F) + 32`, `C:0x395b6`).
    pub split_point_midi: u8,
    /// Grand-staff split enabled (`hdr[0x20] bit 6`).
    pub split_enabled: bool,
    /// Low three bits of 0x23 and 0x24. Verified with the eight clef
    /// settings on the same pitch in the 3.21 score editor.
    pub upper_clef: u8,
    pub lower_clef: u8,
    /// Upper staff key signature index `0..=14` (`~KY` at `C:0x3888a`: `0=Cb/ab .. 7=C/a .. 14=C#/a#`).
    pub upper_key: u8,
    /// Upper staff minor key flag (`+0x23` bit 7, `obj 37`).
    pub upper_minor: bool,
    /// Lower staff key signature index `0..=14` (`+0x24` bits `6..3`).
    pub lower_key: u8,
    /// Lower staff minor key flag (`+0x24` bit 7, `obj 50`).
    pub lower_minor: bool,
    pub display_quantize: u8, // +0x26 bits 3..0 (`0..=15`)
    /// `INTER` (`+0x26` bit 4 `0x10`, normal polarity, `CR3.RSC` tree 9 `obj 10`).
    pub interpretation: bool,
    /// `REST` correction (`+0x26` bit 5 `0x20`, INVERTED on disk: `0` -> close gaps).
    pub show_rests: bool,
    /// `NO OVERLAP` (`+0x26` bit 6 `0x40`, INVERTED on disk: `0` -> no overlap).
    pub no_overlap: bool,
    /// Upper staff display transpose `-96..=+96` semitones (`+0x28`).
    pub upper_transpose: i8,
    /// Lower staff display transpose `-96..=+96` semitones (`+0x29`).
    pub lower_transpose: i8,
    /// 4 polyphonic voices (`+0x1F, +0x27, +0x2A, +0x2B`).
    pub voices: [PolyVoiceConfig; 4],
    /// Distance from the preceding staff or top of the system (+0x21).
    /// Absent in older editor snapshots. Preserve file bytes in that case.
    pub upper_gap: Option<u8>,
    /// Distance to the bass staff on split systems (+0x22).
    pub lower_gap: Option<u8>,
    /// Small staff, brackets, braces and joined barlines (+0x25).
    pub raw_25: u8,
}

impl TrackStaffStyle {
    /// The first enable bit is the POLYPHONIC switch. Voice 3 is the
    /// primary lower voice, voice 4 can double as a third single-staff
    /// voice. A disabled polyphonic mode retains its voice settings.
    pub fn active_voices(&self) -> Vec<u8> {
        if !self.voices[0].enabled {
            return Vec::new();
        }
        (0..4u8)
            .filter(|&i| match i {
                0 => true,
                2 => self.split_enabled,
                _ => self.voices[usize::from(i)].enabled,
            })
            .collect()
    }

    /// Notated positions in 192-tick view units (C:0x46930).
    /// Each straight value is followed by mixed, then triplet resolution.
    pub fn display_grids(&self, img: &SonImage) -> Vec<u16> {
        if self.display_quantize == 0 {
            // Def inherits FORMAT. On the score, each straight FORMAT
            // includes its triplet partner (manual 9.2). This does not
            // change MIDI recording, step input or song quantization.
            let i = usize::from(img.param_u16(0x020));
            let grid = crate::record::DISPLAY_GRID_TABLE;
            return if i < 10 && i % 2 == 0 {
                vec![grid[i], grid[i + 1]]
            } else {
                vec![grid[i.min(grid.len() - 1)]]
            };
        }
        let code = usize::from(self.display_quantize.min(15) - 1);
        let i = code / 3 * 2;
        let grid = crate::record::DISPLAY_GRID_TABLE;
        match code % 3 {
            0 => vec![grid[i]],
            1 => vec![grid[i], grid[i + 1]],
            _ => vec![grid[i + 1]],
        }
    }

    pub fn from_track(t: &TrackBlock) -> Self {
        let h = &t.header;
        Self {
            drum_staff: h[0x0B] & 0x80 != 0,
            flag_0b_bit5: h[0x0B] & 0x20 != 0,
            split_point_midi: (h[0x20] & 0x3F) + 32,
            split_enabled: h[0x20] & 0x40 != 0,
            upper_clef: (h[0x23] & 7) | ((h[0x0B] & 0x10) >> 1),
            lower_clef: (h[0x24] & 7) | (h[0x0B] & 0x08),
            upper_key: ((h[0x23] >> 3) & 0x0F).min(14),
            upper_minor: h[0x23] & 0x80 != 0,
            lower_key: ((h[0x24] >> 3) & 0x0F).min(14),
            lower_minor: h[0x24] & 0x80 != 0,
            display_quantize: h[0x26] & 0x0F,
            interpretation: h[0x26] & 0x10 != 0,
            show_rests: h[0x26] & 0x20 == 0,
            no_overlap: h[0x26] & 0x40 == 0,
            upper_transpose: (h[0x28] as i8).clamp(-96, 96),
            lower_transpose: (h[0x29] as i8).clamp(-96, 96),
            voices: [
                PolyVoiceConfig::from_byte(h[0x1F]),
                PolyVoiceConfig::from_byte(h[0x27]),
                PolyVoiceConfig::from_byte(h[0x2A]),
                PolyVoiceConfig::from_byte(h[0x2B]),
            ],
            upper_gap: Some(h[0x21]),
            lower_gap: Some(h[0x22]),
            raw_25: h[0x25],
        }
    }

    pub fn write_to_track(&self, t: &mut TrackBlock) {
        let h = &mut t.header;
        h[0x0B] = (h[0x0B] & !0xB8)
            | ((self.drum_staff as u8) << 7)
            | ((self.flag_0b_bit5 as u8) << 5)
            | (((self.upper_clef >> 3) & 1) << 4)
            | (((self.lower_clef >> 3) & 1) << 3);
        h[0x1F] = self.voices[0].to_byte();
        let split_raw = self.split_point_midi.clamp(32, 95) - 32;
        h[0x20] = (h[0x20] & 0x80) | (split_raw & 0x3F) | ((self.split_enabled as u8) << 6);
        if let Some(gap) = self.upper_gap {
            h[0x21] = gap;
        }
        if let Some(gap) = self.lower_gap {
            h[0x22] = gap;
        }
        let uk = self.upper_key.min(14);
        h[0x23] = (self.upper_clef & 7) | (uk << 3) | ((self.upper_minor as u8) << 7);
        let lk = self.lower_key.min(14);
        h[0x24] = (self.lower_clef & 7) | (lk << 3) | ((self.lower_minor as u8) << 7);
        h[0x25] = self.raw_25;
        h[0x26] = (h[0x26] & 0x80)
            | (self.display_quantize & 0x0F)
            | ((self.interpretation as u8) << 4)
            | (if self.show_rests { 0 } else { 0x20 })
            | (if self.no_overlap { 0 } else { 0x40 });
        h[0x27] = self.voices[1].to_byte();
        h[0x28] = self.upper_transpose.clamp(-96, 96) as u8;
        h[0x29] = self.lower_transpose.clamp(-96, 96) as u8;
        h[0x2A] = self.voices[2].to_byte();
        h[0x2B] = self.voices[3].to_byte();
    }
}

// ── 4. Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0] E0..E5`) ───

/// Beam break/group override (`E3 bits 1..0`, `fmt=0x82`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum BeamMode {
    #[default]
    Auto = 0,
    BeamOn = 1,
    BreakBeam = 2,
}

impl BeamMode {
    pub fn from_raw(v: u8) -> Self {
        match v & 3 {
            1 => Self::BeamOn,
            2 => Self::BreakBeam,
            _ => Self::Auto,
        }
    }
}

/// Complete single-note score attributes (`NoteOn ext[0]` `E0..E5`), matching
/// `NOTATOR.FTN` `F:0x08672..0x08860`, `SUP16.RSC` tree 30 `NOTE ATTRIBUTES`,
/// `C:0x3b4ee..0x3b5ea` (`C:0x46ff8`), and `C:0x3afec`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SingleNoteAttributes {
    /// Enharmonic spelling shift (`E0 bits 2..0`): `None` = Auto (`0`), `Some(-2..=+2)` (`raw = shift + 3`).
    pub enharmonic_shift: Option<i8>,
    /// `E0 bit 3`: courtesy accidental flag.
    pub courtesy_flag: bool,
    /// `E0 bits 5..4` (`SUP16.RSC` tree 30 `obj 9`): N-Tuplet bracket/number direction.
    pub ntuplet_dir: StemDirection,
    /// `E0 bit 6` (`obj 2`): Independent Note (also unlocks `1/32` & `1/64` N-tuplet bases).
    pub independent_note: bool,
    /// `E1 bits 3..0`: independent notehead glyph (`0..=13`).
    pub notehead: u8,
    /// `E1 bit 4` (`obj 27`): Miniature note size.
    pub miniature_size: bool,
    /// `E1 bits 6..5` (`obj 31`): Tie direction override (`0 = Auto, 1 = Up, 2 = Down`).
    pub tie_dir: u8,
    /// `E2 bits 3..0`: MIDI Meaning velocity articulation (`0 = none, 1..=10`).
    pub vel_articulation: u8,
    /// `E2 bits 5..4`: MIDI Meaning gate articulation (`0..=3`, preserved across all 2 bits).
    pub gate_articulation: u8,
    /// `E3 bits 1..0`: beam break/group (`Auto / BeamOn / BreakBeam`).
    pub beam_mode: BeamMode,
    /// `E3 bits 3..2`: stem direction (`Auto / Up / Down / Hide`).
    pub stem_dir: StemDirection,
    /// `E3 bit 4` (`obj 10`): Syncopation override (independent of N-Tuplet!).
    pub syncopation: bool,
    /// `E3 bit 5` (`obj 14`): Disable Interpretation.
    pub disable_interpretation: bool,
    /// `E4 bits 4..0`: horizontal graphic offset `None` = Auto (`0`), `Some(-15..=+15)` (`raw = off + 16`).
    pub x_offset: Option<i8>,
    /// `E4 bits 6..5` (`obj 21`): Accidental distance (`0..=3`).
    pub accidental_distance: u8,
    /// N-Tuplet enabled (`E5 != 0`, per `F:0x0870c..0x08722`; clearing sets `E5 = 0`).
    pub ntuplet_enabled: bool,
    /// `E5 bits 3..0`: N-Tuplet count `n` (`2..=15`, e.g. `3` = triplet, `5` = quintuplet).
    pub ntuplet_count: u8,
    /// `E5 bits 6..4`: N-Tuplet base duration (`0="1/1", 1="1/2", 2="1/4", 3="1/8", 4="1/16", 5="1/32", 6="1/64"`).
    pub ntuplet_base_dur: u8,
    /// Fermata (E2 bits 7..6). 0x40 above, 0x80 below.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub e2_hi: u8,
    /// Handgrip (E3 bits 7..6). 0x40 circle, 0x80 square.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub e3_hi: u8,
}

impl SingleNoteAttributes {
    pub fn from_note_event(ev: &Event) -> Self {
        if ev.ext.is_empty() {
            return Self::default();
        }
        let (p, _) = ev.ext_payload(0);
        let e0 = p[0] & 0x7F;
        let e1 = p[1] & 0x7F;
        let e2 = p[2];
        let e3 = p[3];
        let e4 = p[4] & 0x7F;
        let e5 = p[5] & 0x7F;
        let enh_raw = e0 & 0x07;
        let enharmonic_shift = if (1..=5).contains(&enh_raw) {
            Some(enh_raw as i8 - 3)
        } else {
            None
        };
        let x_raw = e4 & 0x1F;
        let x_offset = if x_raw == 0 {
            None
        } else {
            Some(x_raw as i8 - 16)
        };
        Self {
            enharmonic_shift,
            courtesy_flag: e0 & 0x08 != 0,
            ntuplet_dir: StemDirection::from_raw((e0 >> 4) & 0x03),
            independent_note: e0 & 0x40 != 0,
            notehead: (e1 & 0x0F).min(13),
            miniature_size: e1 & 0x10 != 0,
            tie_dir: ((e1 >> 5) & 0x03).min(2),
            vel_articulation: (e2 & 0x0F).min(10),
            gate_articulation: (e2 >> 4) & 0x03,
            beam_mode: BeamMode::from_raw(e3 & 0x03),
            stem_dir: StemDirection::from_raw((e3 >> 2) & 0x03),
            syncopation: e3 & 0x10 != 0,
            disable_interpretation: e3 & 0x20 != 0,
            x_offset,
            accidental_distance: (e4 >> 5) & 0x03,
            ntuplet_enabled: e5 != 0,
            ntuplet_count: e5 & 0x0F,
            ntuplet_base_dur: (e5 >> 4) & 0x07,
            e2_hi: e2 & 0xC0,
            e3_hi: e3 & 0xC0,
        }
    }

    /// Encode attributes into `ev.ext[0]` (allocating a `count = 6` extension record if
    /// non-zero, or deleting a single non-zero-turned-zero extension record matching `C:0x3b092`,
    /// or zeroing `ev.ext[0]` when `ev.ext.len() > 1`).
    pub fn apply_to_note_event(&self, ev: &mut Event) {
        let enh_raw: u8 = match self.enharmonic_shift {
            Some(s) if (-2..=2).contains(&s) => (s + 3) as u8,
            _ => 0,
        };
        let e0 = (enh_raw & 0x07)
            | ((self.courtesy_flag as u8) << 3)
            | (((self.ntuplet_dir as u8) & 0x03) << 4)
            | ((self.independent_note as u8) << 6);
        let e1 = (self.notehead.min(13) & 0x0F)
            | ((self.miniature_size as u8) << 4)
            | ((self.tie_dir.min(2) & 0x03) << 5);
        let e2 = (self.e2_hi & 0xC0)
            | (self.vel_articulation.min(10) & 0x0F)
            | ((self.gate_articulation & 0x03) << 4);
        let e3 = (self.e3_hi & 0xC0)
            | ((self.beam_mode as u8) & 0x03)
            | (((self.stem_dir as u8) & 0x03) << 2)
            | ((self.syncopation as u8) << 4)
            | ((self.disable_interpretation as u8) << 5);
        let x_raw: u8 = match self.x_offset {
            Some(x) => (x.clamp(-15, 15) + 16) as u8,
            None => 0,
        };
        let e4 = (x_raw & 0x1F) | ((self.accidental_distance & 0x03) << 5);
        let max_dur = if self.independent_note { 6 } else { 4 };
        // `F:0x08834..0x08858`: N-Tuplet ON/OFF is `E5 != 0`; disabling clears `E5` to 0.
        let e5 = if self.ntuplet_enabled {
            (self.ntuplet_count.clamp(2, 15) & 0x0F)
                | ((self.ntuplet_base_dur.min(max_dur) & 0x07) << 4)
        } else {
            0
        };
        let all_zero = (e0 | e1 | e2 | e3 | e4 | e5) == 0;
        if all_zero {
            if ev.ext.len() == 1 && ev.ext_payload(0).0 != [0; 6] {
                ev.ext.clear();
            } else if ev.ext.len() > 1 {
                let (_, existing_count) = ev.ext_payload(0);
                let cnt = if existing_count == 0 { 6 } else { existing_count };
                ev.ext[0] = Event::pack_ext([0; 6], cnt);
            }
            return;
        }
        let count = if ev.ext.is_empty() {
            6
        } else {
            let (_, existing_count) = ev.ext_payload(0);
            if existing_count == 0 {
                6
            } else {
                existing_count
            }
        };
        let rec = Event::pack_ext([e0, e1, e2, e3, e4, e5], count);
        if ev.ext.is_empty() {
            ev.ext.push(rec);
        } else {
            ev.ext[0] = rec;
        }
    }
}

/// Convert pixel delta `(dx, dy)` -> biased `0x40` Notator score offset bytes (`F:0x0eb74..0x0ebc4`).
pub fn pixel_to_score_offset(dx: i32, dy: i32, size_idx: usize) -> (u8, u8) {
    const H: [i32; 5] = [16, 8, 6, 25, 2];
    const V: [i32; 5] = [6, 3, 2, 10, 1];
    let s = size_idx.min(4);
    let rx = (((dx * 4 + H[s] / 2) / H[s]) + 0x40).clamp(0, 127) as u8;
    let ry = (((dy + V[s] / 2) / V[s]) + 0x40).clamp(0, 127) as u8;
    (rx, ry)
}

/// Convert biased `0x40` Notator score offset bytes -> signed delta `(-64..=+63)`.
pub fn score_offset_to_signed(raw_x: u8, raw_y: u8) -> (i8, i8) {
    ((raw_x & 0x7F) as i8 - 64, (raw_y & 0x7F) as i8 - 64)
}

/// Convert signed delta `(-64..=+63)` -> biased `0x40` Notator score offset bytes (`0..=127`).
pub fn signed_to_score_offset(dx: i8, dy: i8) -> (u8, u8) {
    (
        (dx as i16 + 64).clamp(0, 127) as u8,
        (dy as i16 + 64).clamp(0, 127) as u8,
    )
}
