//! Options, Maps, Notepad, Drum Map, MIDI Meaning, Input Handling, Global &
//! Track Display/Score Parameters, Flags, `1/1536` Resolution Conversion,
//! Fittime Calculator, and Atari ST Charset / 7-Bit Extension Text Codec,
//! matching C-Lab Notator SL 3.21.
//!
//! Every offset, bitmask, and formula below is verified directly against
//! `CREATOR.RSC` (`C:`), `NOTATOR.PRG` (`N:`), and live Notator SL 3.21
//! running in Hatari with 5C060 hardware dongle emulation.

use crate::functions::resort;
use crate::image::*;

/// Start of Slot 7 body (immediately after the 44-byte block header).
pub const SLOT7_BODY: usize = TRACK_HEADER_LEN; // 0x2C
/// Minimum full 3.21 Slot 7 body length (`0x39BC` bytes).
pub const SLOT7_BODY_LEN: usize = 0x39BC;

// ── Slot 7 body offsets (C:0x17cfc) ─────────────────────────────────────────
pub const S7_INPUT_HANDLING: usize = 0x0000; // 3 * 4 = 12 bytes
pub const S7_UNIVERSAL_MAPS: usize = 0x0958; // 4 * 128 = 512 bytes (maps 0..3)
pub const S7_DRUM_MAP: usize = 0x0B58; // 768 bytes (+0x0B58 = map 4 out_note)
pub const S7_DRUM_ATTR: usize = 0x0BD8; // 127 bytes attr[0..126]
pub const S7_DRUM_GLOBAL_FLAGS: usize = 0x0C57; // 1 byte (clobbers attr[127])
pub const S7_DRUM_NAMES: usize = 0x0C58; // 128 * 4 = 512 bytes Atari ST
pub const S7_NOTEPAD: usize = 0x0E58; // 16 * 64 = 1024 bytes Atari ST
pub const S7_DISPLAY_HEIGHTS: usize = 0x127C; // 5 bytes
pub const S7_OPTIONS_FLAGS: usize = 0x1282; // 1 byte bitfield
pub const S7_H_ZOOM_INDEX: usize = 0x1283; // 1 byte
pub const S7_SMPTE_BAR_OFFSET: usize = 0x1284; // 4 bytes BE u32
pub const S7_ENGINE_BLOCK_1288: usize = 0x1288; // 10 bytes
pub const S7_RMG_SNAPSHOTS: usize = 0x1D10; // 256 bytes (Flag 6: 16 RMG Snapshots × 16 ch)
pub const S7_HYPER_EDIT_SETS: usize = 0x1E10; // 2112 bytes (Flag 7: 8 Hyper Edit Sets)
/// Legacy alias for [`S7_RMG_SNAPSHOTS`] (verified via Loop 9/10 RE `C:0x17cfc`).
pub const S7_SCORE_PAGE_LAYOUT: usize = S7_RMG_SNAPSHOTS;
/// Legacy alias for [`S7_HYPER_EDIT_SETS`] (verified via Loop 9/10 RE `C:0x17cfc`).
pub const S7_SCORE_STAFF_DEFS: usize = S7_HYPER_EDIT_SETS;
pub const S7_SCORE_FONTS: usize = 0x2650; // 352 bytes (0x160)
pub const S7_SCORE_FONT_STYLES: usize = 0x27B0; // 118 bytes (0x76)
pub const S7_MIDI_MEANING: usize = 0x2826; // 22 bytes (0x16)

// ── Song header offsets ─────────────────────────────────────────────────────
pub const P_SCORE_SCALE: usize = 0x040; // BE u16 (default 50)
pub const P_ARR_TRANSPOSE_OFF: usize = 0x042; // 6 * BE u16, stride 4 (ports 0..5)
pub const P_SCORE_NIBBLES: usize = 0x05A; // 2 bytes (4 nibbles)
pub const P_SCORE_LAYOUT_WORDS: usize = 0x05C; // 2 * BE u16
pub const P_DISPLAY_SYNC_MODE: usize = 0x325;
pub const P_SYSEX_THRU: usize = 0x329;
pub const P_FLAG_32A: usize = 0x32A;
pub const P_OPTION_FLAGS: usize = 0x32B;
pub const P_CAPTURE_FLAG_32C: usize = 0x32C;
pub const P_CAPTURE_RANGE: usize = 0x32D;
pub const P_CAPTURE_WEAK: usize = 0x32E;
pub const P_HI_RES_1536: usize = 0x32F;
pub const P_MIDI_OPTIONS: usize = 0x375;
pub const P_SCORE_FLAGS_376: usize = 0x376;
pub const P_SCORE_LONG1: usize = 0x3E4; // BE u32 (default 0x00000C00)
pub const P_SCORE_LONG2: usize = 0x3E8; // BE u32 (default 0x01000104)
pub const P_TEMPO_PRECISE: usize = 0x3F0; // BE u32 (BPM * 10000)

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

// ── 1. Atari ST Character Set & 7-Bit Packed Extension Text Codec ───────────

/// Standard Atari ST TOS character table for bytes `0x80..=0xFF`.
///
/// Matches Atari ST system font (`0x9E = 'ß'`, `0xB0..0xBF` European/symbols,
/// `0xC0..0xDF` Dutch/Hebrew/`'§'`/`'∧'`/`'∞'`, `0xE0..0xFF` Greek/math).
#[rustfmt::skip]
pub const ATARI_ST_HIGH: [char; 128] = [
    // 0x80..0x8F
    'Ç', 'ü', 'é', 'â', 'ä', 'à', 'å', 'ç', 'ê', 'ë', 'è', 'ï', 'î', 'ì', 'Ä', 'Å',
    // 0x90..0x9F
    'É', 'æ', 'Æ', 'ô', 'ö', 'ò', 'û', 'ù', 'ÿ', 'Ö', 'Ü', '¢', '£', '¥', 'ß', 'ƒ',
    // 0xA0..0xAF
    'á', 'í', 'ó', 'ú', 'ñ', 'Ñ', 'ª', 'º', '¿', '⌐', '¬', '½', '¼', '¡', '«', '»',
    // 0xB0..0xBF
    'ã', 'õ', 'Ø', 'ø', 'œ', 'Œ', 'À', 'Ã', 'Õ', '¨', '´', '†', '¶', '©', '®', '™',
    // 0xC0..0xCF
    'ĳ', 'Ĳ', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 'ל', 'מ', 'נ',
    // 0xD0..0xDF
    'ס', 'ע', 'פ', 'צ', 'ק', 'ר', 'ש', 'ת', 'ן', 'ך', 'ם', 'ף', 'ץ', '§', '∧', '∞',
    // 0xE0..0xEF
    'α', 'β', 'Γ', 'π', 'Σ', 'σ', 'µ', 'τ', 'Φ', 'Θ', 'Ω', 'δ', '∮', 'φ', '∈', '∩',
    // 0xF0..0xFF
    '≡', '±', '≥', '≤', '⌠', '⌡', '÷', '≈', '°', '∙', '·', '√', 'ⁿ', '²', '³', '¯',
];

/// Convert one raw Atari ST byte (`0x00..=0xFF`) to Unicode.
/// Printable ASCII (`0x20..=0x7E`) maps directly, `0x80..=0xFF` uses
/// [`ATARI_ST_HIGH`], and control codes (`0x00..=0x1F`, `0x7F`) map to `' '`.
pub fn atari_st_byte_to_char(b: u8) -> char {
    match b {
        0x20..=0x7E => b as char,
        0x80..=0xFF => ATARI_ST_HIGH[(b - 0x80) as usize],
        _ => ' ',
    }
}

/// Convert a Unicode character to its raw Atari ST byte (`0x20..=0x7E` or `0x80..=0xFF`).
pub fn char_to_atari_st_byte(c: char) -> Option<u8> {
    if (' '..='~').contains(&c) {
        return Some(c as u8);
    }
    ATARI_ST_HIGH
        .iter()
        .position(|&x| x == c)
        .map(|i| (0x80 + i) as u8)
}

/// Decode a raw 8-bit Atari ST string (stopping at the first NUL byte, trimming
/// trailing spaces). Used for track names, pattern names, channel names, and
/// drum map note names.
pub fn decode_atari_st(raw: &[u8]) -> String {
    let end = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
    raw[..end]
        .iter()
        .map(|&b| atari_st_byte_to_char(b))
        .collect::<String>()
        .trim_end()
        .to_string()
}

/// Encode a Unicode string into a fixed-length raw 8-bit Atari ST buffer,
/// padding trailing bytes with `pad` (typically `b' '` or `0x00`) and writing
/// `b'?'` for unmappable characters.
pub fn encode_atari_st(s: &str, out: &mut [u8], pad: u8) {
    out.fill(pad);
    for (dst, ch) in out.iter_mut().zip(s.chars()) {
        *dst = char_to_atari_st_byte(ch).unwrap_or(b'?');
    }
}

/// Exact 14-entry bijective table (`C:0x44770` <-> `C:0x4477e` / `C:0x4478c`)
/// mapping 7-bit control codes (`0x05..0x1F`) in extension records to European
/// Atari ST bytes (`0x80..0xB3`).
pub const EXT_7BIT_TABLE: [(u8, u8); 14] = [
    (0x05, 0x81), // ü
    (0x06, 0x84), // ä
    (0x07, 0x8E), // Ä
    (0x09, 0x86), // å
    (0x0C, 0xB3), // ø
    (0x0D, 0x91), // æ
    (0x0E, 0x8F), // Å
    (0x0F, 0xB2), // Ø
    (0x1A, 0x94), // ö
    (0x1B, 0x80), // Ç
    (0x1C, 0x99), // Ö
    (0x1D, 0x9A), // Ü
    (0x1E, 0x9E), // ß
    (0x1F, 0x92), // Æ
];

/// Encode one Atari ST byte for 7-bit extension record text (`C:0x21700`,
/// default `*(0x447ac) != 0`): remaps the 14 high bytes via [`EXT_7BIT_TABLE`]
/// and strips bit 7 on any other byte.
pub fn encode_ext_7bit_byte(atari_byte: u8) -> u8 {
    if atari_byte >= 0x80 {
        for &(code, st) in &EXT_7BIT_TABLE {
            if st == atari_byte {
                return code;
            }
        }
    }
    atari_byte & 0x7F
}

/// Decode one 7-bit extension record text byte back to an Atari ST byte
/// (`C:0x21782`, default `*(0x447ac) != 0`).
pub fn decode_ext_7bit_byte(b: u8) -> u8 {
    let b = b & 0x7F;
    if b <= 0x1F {
        for &(code, st) in &EXT_7BIT_TABLE {
            if code == b {
                return st;
            }
        }
    }
    b
}

/// Encode a Unicode character into a valid 7-bit packed extension byte
/// (`0x20..=0x7E` ASCII or one of the 14 [`EXT_7BIT_TABLE`] codes).
pub fn encode_ext_7bit_char(c: char) -> Option<u8> {
    if (' '..='~').contains(&c) {
        return Some(c as u8);
    }
    let st = char_to_atari_st_byte(c)?;
    for &(code, high) in &EXT_7BIT_TABLE {
        if high == st {
            return Some(code);
        }
    }
    None
}

/// Decode a slice of 7-bit packed extension text bytes via `C:0x21782` + Atari ST
/// (used for Arrange names and general 7-bit extension records without `0x0A` escapes).
pub fn decode_ext_7bit_str(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| atari_st_byte_to_char(decode_ext_7bit_byte(b)))
        .collect()
}

/// Encode a Unicode string into Notator SL 3.21's 7-bit score-text byte stream
/// (`C:0x27e82`): printable ASCII (`0x20..=0x7E`) stays 1 byte, the 14 European
/// bytes in [`EXT_7BIT_TABLE`] map to 1 byte (`0x05..0x1F`), and every other
/// Atari ST high byte (`0x80..=0xFF`) is encoded as the 2-byte escape
/// `[0x0A, byte & 0x7F]`. Returns `None` if any character has no Atari ST mapping.
pub fn encode_score_text_7bit(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len());
    for c in s.chars() {
        let b = char_to_atari_st_byte(c)?;
        if b >= 0x80 {
            if let Some(&(code, _)) = EXT_7BIT_TABLE.iter().find(|&&(_, st)| st == b) {
                out.push(code);
            } else {
                out.push(0x0A);
                out.push(b & 0x7F);
            }
        } else {
            out.push(b);
        }
    }
    Some(out)
}

/// Decode Notator SL 3.21's 7-bit score-text byte stream (`C:0x27e40`),
/// handling both the 14-entry [`EXT_7BIT_TABLE`] (`0x05..0x1F`) and the
/// 2-byte `[0x0A, lo]` escape for all remaining Atari ST `0x80..=0xFF` bytes.
pub fn decode_score_text_7bit(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let raw = bytes[i] & 0x7F;
        i += 1;
        let st = if raw == 0x0A && i < bytes.len() {
            let lo = bytes[i] & 0x7F;
            i += 1;
            0x80 | lo
        } else {
            decode_ext_7bit_byte(raw)
        };
        out.push(atari_st_byte_to_char(st));
    }
    out
}

// ── 2. Notepad (slot7 + 0x0E58..0x1257, C:0x2bb64, C:0x16d92) ───────────────

pub const NOTEPAD_LINES: usize = 16;
pub const NOTEPAD_COLS: usize = 64;

/// Song Notepad (`slot7_body + 0x0E58..0x1257`, 16 lines x 64 raw Atari ST bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notepad {
    pub lines: [[u8; NOTEPAD_COLS]; NOTEPAD_LINES],
}

impl Default for Notepad {
    fn default() -> Self {
        Self {
            lines: [[0u8; NOTEPAD_COLS]; NOTEPAD_LINES],
        }
    }
}

impl Notepad {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_NOTEPAD + NOTEPAD_LINES * NOTEPAD_COLS {
            return None;
        }
        let mut lines = [[0u8; NOTEPAD_COLS]; NOTEPAD_LINES];
        for (row, dst) in lines.iter_mut().enumerate() {
            let off = S7_NOTEPAD + row * NOTEPAD_COLS;
            dst.copy_from_slice(&body[off..off + NOTEPAD_COLS]);
        }
        Some(Self { lines })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_NOTEPAD + NOTEPAD_LINES * NOTEPAD_COLS {
            return false;
        }
        for (row, src) in self.lines.iter().enumerate() {
            let off = S7_NOTEPAD + row * NOTEPAD_COLS;
            body[off..off + NOTEPAD_COLS].copy_from_slice(src);
        }
        true
    }

    /// True when Notator SL 3.21 automatically pops open Notepad on song load
    /// (`C:0x16d92..0x16dc2`: `slot7_body[0x0E58] == b'!'`).
    pub fn auto_open(&self) -> bool {
        self.lines[0][0] == b'!'
    }

    /// Render one line as Notator's Notepad dialog draws it (`fmt 0x401A`):
    /// byte `0x00` renders as `'_'` (`0x5F`); `0x01..0xFF` via Atari ST charset.
    pub fn line_display(&self, row: usize) -> Option<String> {
        let raw = self.lines.get(row)?;
        Some(
            raw.iter()
                .map(|&b| if b == 0 { '_' } else { atari_st_byte_to_char(b) })
                .collect(),
        )
    }

    /// Decode one line as clean text (treating `0x00` as space and trimming trailing spaces).
    pub fn line_text(&self, row: usize) -> Option<String> {
        let raw = self.lines.get(row)?;
        Some(
            raw.iter()
                .map(|&b| if b == 0 { ' ' } else { atari_st_byte_to_char(b) })
                .collect::<String>()
                .trim_end()
                .to_string(),
        )
    }

    /// Write a line in raw Atari ST bytes, zero-filling any trailing cells.
    pub fn set_line(&mut self, row: usize, text: &str) -> bool {
        let Some(dst) = self.lines.get_mut(row) else {
            return false;
        };
        encode_atari_st(text, dst, 0x00);
        true
    }

    /// Zero-fill all 16 lines.
    pub fn clear(&mut self) {
        self.lines = [[0u8; NOTEPAD_COLS]; NOTEPAD_LINES];
    }
}

// ── 3. Universal Maps 0..4 (slot7 + 0x0958..0x0BD7, C:0x2b920, C:0x33154) ───

/// Total Universal Maps (`0..=3` general + index `4` shared with Drum Map `out_note`).
pub const UNIVERSAL_MAP_COUNT: usize = 5;

/// Edit operations in Notator 3.21's Universal Map dialog (`C:0x2b920..0x2b9f4`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum MapEditOp {
    /// `obj 0x0A`: init identity, then `out[old[i]] = i` (last `i` wins).
    Invert,
    /// `obj 0x0B`: `out[i] = old[127 - i]`.
    Reverse,
    /// `obj 0x0C`: `out[i] = i`.
    Initialize,
    /// `obj 0x0D`: 1-2-1 binomial filter `((old[i-1] + 2*old[i] + old[i+1] + 2) >> 2)` on `1..=126`.
    Smooth,
    /// Right-click Smooth (`obj 0xD5`): same as [`Self::Smooth`], keeping strict local maxima/minima fixed.
    SmoothPreserveExtrema,
}

/// Read Universal Map `map_idx` (`0..=4`; `4` is shared with Drum Map `out_note`).
pub fn read_universal_map(img: &SonImage, map_idx: usize) -> Option<[u8; 128]> {
    if map_idx >= UNIVERSAL_MAP_COUNT {
        return None;
    }
    let body = slot7_body(img)?;
    let off = S7_UNIVERSAL_MAPS + map_idx * 128;
    if body.len() < off + 128 {
        return None;
    }
    let mut out = [0u8; 128];
    out.copy_from_slice(&body[off..off + 128]);
    Some(out)
}

/// Write Universal Map `map_idx` (`0..=4`; `4` updates Drum Map `out_note`).
pub fn write_universal_map(img: &mut SonImage, map_idx: usize, map: &[u8; 128]) -> bool {
    if map_idx >= UNIVERSAL_MAP_COUNT {
        return false;
    }
    let Some(body) = slot7_body_mut(img) else {
        return false;
    };
    let off = S7_UNIVERSAL_MAPS + map_idx * 128;
    if body.len() < off + 128 {
        return false;
    }
    body[off..off + 128].copy_from_slice(map);
    true
}

/// Transform lookup `C:0x33154..0x33188`: `map[(val & 0x7F) as usize]`.
pub fn apply_universal_map(map: &[u8; 128], val: u8) -> u8 {
    map[(val & 0x7F) as usize]
}

/// Apply one of Notator SL 3.21's 5 exact 68k Universal Map edit operations
/// (`C:0x2b920..0x2b9f4`) in place.
pub fn edit_universal_map(map: &mut [u8; 128], op: MapEditOp) {
    let old = *map;
    match op {
        MapEditOp::Invert => {
            for (i, dst) in map.iter_mut().enumerate() {
                *dst = i as u8;
            }
            for (i, &v) in old.iter().enumerate() {
                let idx = (v as i8) as isize;
                if (0..128).contains(&idx) {
                    map[idx as usize] = i as u8;
                }
            }
        }
        MapEditOp::Reverse => {
            for i in 0..128 {
                map[i] = old[127 - i];
            }
        }
        MapEditOp::Initialize => {
            for (i, dst) in map.iter_mut().enumerate() {
                *dst = i as u8;
            }
        }
        MapEditOp::Smooth => {
            for i in 1..127 {
                let prev = (old[i - 1] as i8) as i16;
                let cur = (old[i] as i8) as i16;
                let next = (old[i + 1] as i8) as i16;
                map[i] = ((prev + 2 * cur + next + 2) >> 2) as u8;
            }
        }
        MapEditOp::SmoothPreserveExtrema => {
            for i in 1..127 {
                let prev = (old[i - 1] as i8) as i16;
                let cur = (old[i] as i8) as i16;
                let next = (old[i + 1] as i8) as i16;
                let local_max = next < cur && prev < cur;
                let local_min = next > cur && prev > cur;
                if !local_max && !local_min {
                    map[i] = ((prev + 2 * cur + next + 2) >> 2) as u8;
                }
            }
        }
    }
}

/// Apply a [`MapEditOp`] directly to Universal Map `map_idx` (`0..=4`) in Slot 7.
pub fn edit_song_universal_map(img: &mut SonImage, map_idx: usize, op: MapEditOp) -> bool {
    let Some(mut map) = read_universal_map(img, map_idx) else {
        return false;
    };
    edit_universal_map(&mut map, op);
    write_universal_map(img, map_idx, &map)
}

// ── 4. Drum Map (slot7 + 0x0B58..0x0E57, C:0x2b7d8, C:0x33624) ──────────────

/// Drum Map (`slot7_body + 0x0B58..0x0E57`, 768 bytes).
///
/// Matches Notator SL 3.21's exact layout including the `+0x0C57` quirk where
/// the global flags byte overwrites note 127's attribute byte (`C:0x2b8da`),
/// and sharing `out_note` (`+0x0B58`) with Universal Map 4 (`C:0x33154`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrumMap {
    /// Display pitch (`0..127`), shared with Universal Map index 4.
    /// This is not a change to the sounding note on the MIDI wire.
    pub out_note: [u8; 128],
    /// Per-note drum notation attribute (`notes 0..=126`):
    /// bits 0..3 = notehead glyph (`0..15`), bits 4..5 = group (`0..3`).
    pub attr: [u8; 127],
    /// Global flags at `+0x0C57`. Cleared bit 0 forces horizontal beams.
    /// Cleared bit 1 displays the percussion clef on mapped tracks.
    pub global_flags: u8,
    /// 128 x 4-byte raw Atari ST drum note names (`+0x0C58..0x0E57`).
    pub names: [[u8; 4]; 128],
}

impl Default for DrumMap {
    fn default() -> Self {
        let mut out_note = [0u8; 128];
        let mut names = [[b' '; 4]; 128];
        for i in 0..128 {
            out_note[i] = i as u8;
            names[i] = Self::default_note_name_raw(i as u8);
        }
        Self {
            out_note,
            attr: [0u8; 127],
            global_flags: 0,
            names,
        }
    }
}

impl DrumMap {
    /// Standard 4-byte note name from `~NO` (`C:0x49e25`, copied by `C:0x33624`):
    /// note `0` = `"    "`, `1..=127` = `"C#-2"`, `" D-2"`, ..., `" C0 "`, `" C3 "`, `" G8 "`.
    pub fn default_note_name_raw(note: u8) -> [u8; 4] {
        let note = note & 0x7F;
        if note == 0 {
            return *b"    ";
        }
        const PITCHES: [&[u8; 2]; 12] = [
            b" C", b"C#", b" D", b"D#", b" E", b" F", b"F#", b" G", b"G#", b" A", b"A#", b" B",
        ];
        let p = PITCHES[(note % 12) as usize];
        let oct = (note / 12) as i8 - 2;
        let oct_bytes = if oct < 0 {
            [b'-', b'0' + (-oct) as u8]
        } else {
            [b'0' + oct as u8, b' ']
        };
        [p[0], p[1], oct_bytes[0], oct_bytes[1]]
    }

    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_DRUM_MAP + 0x300 {
            return None;
        }
        let mut out_note = [0u8; 128];
        out_note.copy_from_slice(&body[S7_DRUM_MAP..S7_DRUM_MAP + 128]);
        let mut attr = [0u8; 127];
        attr.copy_from_slice(&body[S7_DRUM_ATTR..S7_DRUM_ATTR + 127]);
        let global_flags = body[S7_DRUM_GLOBAL_FLAGS];
        let mut names = [[0u8; 4]; 128];
        for (i, dst) in names.iter_mut().enumerate() {
            let off = S7_DRUM_NAMES + i * 4;
            dst.copy_from_slice(&body[off..off + 4]);
        }
        Some(Self {
            out_note,
            attr,
            global_flags,
            names,
        })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_DRUM_MAP + 0x300 {
            return false;
        }
        body[S7_DRUM_MAP..S7_DRUM_MAP + 128].copy_from_slice(&self.out_note);
        body[S7_DRUM_ATTR..S7_DRUM_ATTR + 127].copy_from_slice(&self.attr);
        body[S7_DRUM_GLOBAL_FLAGS] = self.global_flags;
        for (i, src) in self.names.iter().enumerate() {
            let off = S7_DRUM_NAMES + i * 4;
            body[off..off + 4].copy_from_slice(src);
        }
        true
    }

    pub fn note_glyph(&self, note: u8) -> u8 {
        self.attr.get(note as usize).map_or(0, |&b| b & 0x0F)
    }

    pub fn set_note_glyph(&mut self, note: u8, glyph: u8) {
        if let Some(b) = self.attr.get_mut(note as usize) {
            *b = (*b & !0x0F) | (glyph & 0x0F);
        }
    }

    pub fn note_group(&self, note: u8) -> u8 {
        self.attr.get(note as usize).map_or(0, |&b| (b >> 4) & 0x03)
    }

    pub fn set_note_group(&mut self, note: u8, group: u8) {
        if let Some(b) = self.attr.get_mut(note as usize) {
            *b = (*b & !0x30) | ((group & 0x03) << 4);
        }
    }

    pub fn note_name(&self, note: u8) -> String {
        self.names
            .get(note as usize)
            .map_or_else(String::new, |r| decode_atari_st(r))
    }

    pub fn set_note_name(&mut self, note: u8, name: &str) {
        if let Some(dst) = self.names.get_mut(note as usize) {
            encode_atari_st(name, dst, b' ');
        }
    }

    /// Map a note number through the Drum Map (equivalent to Transform Use Map 4).
    pub fn apply_note(&self, note: u8) -> u8 {
        self.out_note[(note & 0x7F) as usize]
    }
}

/// Track header `+0x0B` bit 7 (`0x80`): display Drum Map note names (`C:0x1523a`).
pub fn track_drum_map_enabled(t: &TrackBlock) -> bool {
    t.header[0x0B] & 0x80 != 0
}

pub fn set_track_drum_map_enabled(t: &mut TrackBlock, enabled: bool) {
    if enabled {
        t.header[0x0B] |= 0x80;
    } else {
        t.header[0x0B] &= !0x80;
    }
}

// ── 5. MIDI Meaning (slot7 + 0x2826..0x283B, C:0x3af3e, C:0x3b9ea) ──────────

/// MIDI Meaning table (`slot7_body + 0x2826..0x283B`, 22 bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct MidiMeaning {
    /// 9 velocity offsets (`-127..=127`) for score articulation glyphs `0xC8..0xD0`.
    pub velocity_offsets: [i8; 9],
    /// 2 staccato right-shift counts (`0..=4`) for glyphs `0xFA..0xFB`.
    pub gate_values: [u8; 2],
    /// Toggle bits at `+0x283A` (bit 0 = MIDI Meaning, bit 1 = fixed velocities).
    pub flags: u8,
    /// Initialization sentinel at `+0x283B` (`2` once initialized by `C:0x3b9ea`).
    pub init_sentinel: u8,
}

impl Default for MidiMeaning {
    fn default() -> Self {
        Self {
            velocity_offsets: [30, 15, 0, 0, 0, 0, 0, 0, 0],
            gate_values: [1, 2],
            flags: 0,
            init_sentinel: 2,
        }
    }
}

impl MidiMeaning {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_MIDI_MEANING + 0x16 {
            return None;
        }
        let s = &body[S7_MIDI_MEANING..S7_MIDI_MEANING + 0x16];
        let mut velocity_offsets = [0i8; 9];
        for (i, dst) in velocity_offsets.iter_mut().enumerate() {
            *dst = s[i] as i8;
        }
        Some(Self {
            velocity_offsets,
            gate_values: [s[0x10], s[0x11]],
            flags: s[0x14],
            init_sentinel: s[0x15],
        })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_MIDI_MEANING + 0x16 {
            return false;
        }
        let s = &mut body[S7_MIDI_MEANING..S7_MIDI_MEANING + 0x16];
        for (i, &v) in self.velocity_offsets.iter().enumerate() {
            s[i] = v as u8;
        }
        s[0x10] = self.gate_values[0];
        s[0x11] = self.gate_values[1];
        s[0x14] = self.flags;
        s[0x15] = self.init_sentinel;
        true
    }
}

// ── 6. Input Handling (slot7 + 0x0000..0x000B + hdr 0x329, C:0x3d3c6) ───────

/// Per-port MIDI Input Handling config (`slot7_body + 4*port`, 4 bytes).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct InputPortConfig {
    /// Big-endian 16-bit input filter word (`N:0x1A0A6`/`0x1A110`/`0x1A112`).
    /// Low byte bits 0..7 drop incoming status `0x80..0xF0` (bit 0 mirrored from bit 1).
    pub filter_mask: u16,
    /// Byte `+0x02` (`0..=10`, bits 2..5 in dialog `C:0x4748e`).
    pub param2: u8,
    /// Byte `+0x03` (`0..=10`, bits 2..5 in dialog `C:0x47480`).
    pub param3: u8,
}

impl InputPortConfig {
    /// Mirror bit 0 (Note Off) from bit 1 (Note On) exactly as `C:0x13754` does.
    pub fn sync_note_off_bit(&mut self) {
        if self.filter_mask & 0x0002 != 0 {
            self.filter_mask |= 0x0001;
        } else {
            self.filter_mask &= !0x0001;
        }
    }

    // Status filtering happens before the two receive data bytes can
    // change. Channel-mode CC suppression follows the first data byte.
    pub(crate) fn blocks_status(&self, status: u8) -> bool {
        (0x80..=0xf0).contains(&status) && ((self.filter_mask >> ((status >> 4) & 7)) & 1 != 0)
    }

    /// True if incoming MIDI status byte `0x80..=0xFF` is dropped by this port's filter.
    /// Matches `N:0x1837c`/`N:0x17e9a`/`N:0x180b6`: `cmp.b #0xF0, D0b; bhi` bypasses
    /// System Common & Real-Time (`0xF1..=0xFF`), bit `(status >> 4) & 7` filters
    /// `0x80..=0xF0` (bit 7 = `0xF0` SysEx only), and CC `122..=127` (Channel Mode
    /// Messages) are unconditionally dropped.
    pub fn drops_midi(&self, status: u8, data1: u8) -> bool {
        self.blocks_status(status) || ((status & 0xF0) == 0xB0 && data1 >= 122)
    }
}

/// 3-state MIDI Thru / Auto-Off mode stored at `.SON` header `0x329`
/// (`N:0x14776..0x14783`, `N:0x14816`, `C:0x1a3b2`):
/// - `0`: MIDI Thru OFF (drops both channel Thru and SysEx Thru; recording still captures).
/// - `1..=16`: Auto-Off on 1-based MIDI channel `ch` (passes SysEx Thru & all other channels).
/// - `0xFF` (or `> 16`): MIDI Thru ON for all channels + SysEx.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThruMode {
    Off,
    AutoOffChannel(u8),
    AllOn,
}

impl ThruMode {
    pub fn from_byte(b: u8) -> Self {
        match b {
            0 => ThruMode::Off,
            1..=16 => ThruMode::AutoOffChannel(b),
            _ => ThruMode::AllOn,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            ThruMode::Off => 0,
            ThruMode::AutoOffChannel(ch) => ch.clamp(1, 16),
            ThruMode::AllOn => 0xFF,
        }
    }

    /// True if live SysEx Thru passes (`N:0x14816`: `hdr 0x329 != 0`).
    pub fn passes_sysex(self) -> bool {
        self != ThruMode::Off
    }

    /// True if a channel message targeting 0-based `out_ch` passes live Thru (`N:0x1477c..0x14782`).
    pub fn passes_channel(self, out_ch: u8) -> bool {
        match self {
            ThruMode::Off => false,
            ThruMode::AutoOffChannel(ch) => (out_ch & 0x0F) + 1 != ch,
            ThruMode::AllOn => true,
        }
    }
}

/// Song MIDI Input Handling (3 input ports in Slot 7 + `hdr 0x329` MIDI Thru / Auto-Off).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct InputHandling {
    /// Port 0 = ST MIDI IN, Port 1 = Unitor In 2, Port 2 = Unitor In 3.
    pub ports: [InputPortConfig; 3],
    /// `.SON` header `0x329 != 0` (`false` = MIDI Thru OFF, `true` = Thru ON / Auto-Off).
    pub sysex_thru: bool,
    /// Exact `.SON` header `0x329` byte (`0` = Off, `1..=16` = Auto-Off Ch 1..16, `0xFF` = All On).
    /// When `0` and `sysex_thru` is `true`, [`write_to_image`] writes `0xFF` (All On).
    #[cfg_attr(feature = "wasm", serde(default))]
    pub thru_mode_byte: u8,
}

impl InputHandling {
    pub fn thru_mode(&self) -> ThruMode {
        if !self.sysex_thru {
            ThruMode::Off
        } else if self.thru_mode_byte == 0 {
            ThruMode::AllOn
        } else {
            ThruMode::from_byte(self.thru_mode_byte)
        }
    }

    pub fn set_thru_mode(&mut self, mode: ThruMode) {
        self.thru_mode_byte = mode.to_byte();
        self.sysex_thru = mode.passes_sysex();
    }

    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_INPUT_HANDLING + 12 {
            return None;
        }
        let mut ports = [InputPortConfig::default(); 3];
        for (i, dst) in ports.iter_mut().enumerate() {
            let o = S7_INPUT_HANDLING + i * 4;
            dst.filter_mask = u16::from_be_bytes([body[o], body[o + 1]]);
            dst.param2 = body[o + 2];
            dst.param3 = body[o + 3];
        }
        let raw_thru = img.param_u8(P_SYSEX_THRU);
        Some(Self {
            ports,
            sysex_thru: raw_thru != 0,
            thru_mode_byte: raw_thru,
        })
    }

    /// Write back to Slot 7 + `hdr 0x329`, syncing bit 0 from bit 1 (`C:0x13754`).
    /// Validates Slot 7 before mutating `img` so failure leaves the image untouched.
    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_INPUT_HANDLING + 12 {
            return false;
        }
        for (i, src) in self.ports.iter().enumerate() {
            let mut p = *src;
            p.sync_note_off_bit();
            let o = S7_INPUT_HANDLING + i * 4;
            body[o..o + 2].copy_from_slice(&p.filter_mask.to_be_bytes());
            body[o + 2] = p.param2;
            body[o + 3] = p.param3;
        }
        img.params[P_SYSEX_THRU] = self.thru_mode().to_byte();
        true
    }
}

// ── 7. Disable Arrange Transpose (hdr 0x042 + 4*port, C:0x1a2fe, N:0x17b62) ─

/// Read the 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
/// Bit `ch` (`0..=15`) = `1` disables Arrange transpose on MIDI channel `ch + 1`.
pub fn arrange_transpose_disabled_mask(img: &SonImage, port: u8) -> u16 {
    let off = P_ARR_TRANSPOSE_OFF + 4 * (port as usize).min(5);
    img.param_u16(off)
}

/// Write the 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5`).
pub fn set_arrange_transpose_disabled_mask(img: &mut SonImage, port: u8, mask: u16) {
    let off = P_ARR_TRANSPOSE_OFF + 4 * (port as usize).min(5);
    img.set_param_u16(off, mask);
}

pub fn is_arrange_transpose_disabled(img: &SonImage, port: u8, channel_0based: u8) -> bool {
    (arrange_transpose_disabled_mask(img, port) >> (channel_0based & 0x0F)) & 1 != 0
}

pub fn set_arrange_transpose_disabled(
    img: &mut SonImage,
    port: u8,
    channel_0based: u8,
    disabled: bool,
) {
    let mut mask = arrange_transpose_disabled_mask(img, port);
    let bit = 1u16 << (channel_0based & 0x0F);
    if disabled {
        mask |= bit;
    } else {
        mask &= !bit;
    }
    set_arrange_transpose_disabled_mask(img, port, mask);
}

// ── 8. Global Score, Track Display Params & Slot 7 Score/Font Blocks ────────

/// Global score parameters in `.SON` header (`C:0x2adbe(D0!=0)`, `C:0x44f8a`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct GlobalScoreParams {
    /// `hdr 0x040` (`1..=2000`, default `50`).
    pub scale: u16,
    /// `hdr 0x05A` bits 4..7 (`0..=15`, default `3`).
    pub nibble_a: u8,
    /// `hdr 0x05A` bits 0..3 (`1..=15`, default `3`).
    pub nibble_b: u8,
    /// `hdr 0x05B` bits 4..7 (`0..=15`, default `1`).
    pub nibble_c: u8,
    /// `hdr 0x05B` bits 0..3 (`0..=15`, default `5`).
    pub nibble_d: u8,
    /// `hdr 0x05C..0x05F` (2 x BE `u16`).
    pub layout_words: [u16; 2],
    /// `hdr 0x376` bit 0 (`0x01`).
    pub flag_0: bool,
    /// `hdr 0x376` bit 1 (`0x02`).
    pub flag_1: bool,
    /// `hdr 0x376` bit 4 (`0x10`).
    pub flag_4: bool,
    /// `hdr 0x3E4` (BE `u32`, default `0x0000_0C00`).
    pub global_long1: u32,
    /// `hdr 0x3E8` (BE `u32`, default `0x0100_0104`).
    pub global_long2: u32,
}

impl GlobalScoreParams {
    pub fn from_image(img: &SonImage) -> Self {
        let b5a = img.param_u8(P_SCORE_NIBBLES);
        let b5b = img.param_u8(P_SCORE_NIBBLES + 1);
        let f = img.param_u8(P_SCORE_FLAGS_376);
        Self {
            scale: img.param_u16(P_SCORE_SCALE),
            nibble_a: b5a >> 4,
            nibble_b: b5a & 0x0F,
            nibble_c: b5b >> 4,
            nibble_d: b5b & 0x0F,
            layout_words: [
                img.param_u16(P_SCORE_LAYOUT_WORDS),
                img.param_u16(P_SCORE_LAYOUT_WORDS + 2),
            ],
            flag_0: f & 0x01 != 0,
            flag_1: f & 0x02 != 0,
            flag_4: f & 0x10 != 0,
            global_long1: img.param_u32(P_SCORE_LONG1),
            global_long2: img.param_u32(P_SCORE_LONG2),
        }
    }

    pub fn write_to_image(&self, img: &mut SonImage) {
        img.set_param_u16(P_SCORE_SCALE, self.scale.clamp(1, 2000));
        img.params[P_SCORE_NIBBLES] = ((self.nibble_a & 0x0F) << 4) | (self.nibble_b & 0x0F);
        img.params[P_SCORE_NIBBLES + 1] = ((self.nibble_c & 0x0F) << 4) | (self.nibble_d & 0x0F);
        img.set_param_u16(P_SCORE_LAYOUT_WORDS, self.layout_words[0]);
        img.set_param_u16(P_SCORE_LAYOUT_WORDS + 2, self.layout_words[1]);
        let mut f = img.param_u8(P_SCORE_FLAGS_376) & !0x13;
        if self.flag_0 {
            f |= 0x01;
        }
        if self.flag_1 {
            f |= 0x02;
        }
        if self.flag_4 {
            f |= 0x10;
        }
        img.params[P_SCORE_FLAGS_376] = f;
        img.set_param_u32(P_SCORE_LONG1, self.global_long1);
        img.set_param_u32(P_SCORE_LONG2, self.global_long2);
    }
}

/// Display Quantize labels (`trk_hdr + 0x26` bits 0..3, `C:0x46930`).
pub const DISPLAY_QUANTIZE_NAMES: [&str; 17] = [
    "def", "4", "4-6", "6", "8", "8-12", "12", "16", "16-24", "24", "32", "32-48", "48", "64",
    "64-96", "96", "768",
];

/// Track Display / Score Parameters (`trk_hdr + 0x0B` & `+0x1F..=0x2B`,
/// `C:0x2adbe(D0==0)` -> `C:0x44ffa`, 33 entries).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TrackDisplayParams {
    pub flag_0b_bit5: bool,
    pub drum_map_names: bool,
    pub raw_1f: u8,
    pub staff_mode: u8,
    pub flag_20_bit6: bool,
    pub upper_voice: u8,
    pub flag_23_bit7: bool,
    pub lower_voice: u8,
    pub flag_24_bit7: bool,
    pub raw_25: u8,
    pub display_quantize: u8,
    pub flags_26_hi: u8,
    pub raw_27: u8,
    pub upper_transpose: i8,
    pub lower_transpose: i8,
    pub raw_2a: u8,
    pub raw_2b: u8,
}

impl TrackDisplayParams {
    pub fn from_track(t: &TrackBlock) -> Self {
        let h = &t.header;
        Self {
            flag_0b_bit5: h[0x0B] & 0x20 != 0,
            drum_map_names: h[0x0B] & 0x80 != 0,
            raw_1f: h[0x1F],
            staff_mode: h[0x20] & 0x3F,
            flag_20_bit6: h[0x20] & 0x40 != 0,
            upper_voice: (h[0x23] >> 3) & 0x0F,
            flag_23_bit7: h[0x23] & 0x80 != 0,
            lower_voice: (h[0x24] >> 3) & 0x0F,
            flag_24_bit7: h[0x24] & 0x80 != 0,
            raw_25: h[0x25],
            display_quantize: h[0x26] & 0x0F,
            flags_26_hi: h[0x26] & 0xF0,
            raw_27: h[0x27],
            upper_transpose: h[0x28] as i8,
            lower_transpose: h[0x29] as i8,
            raw_2a: h[0x2A],
            raw_2b: h[0x2B],
        }
    }

    /// Write back to `t.header`, enforcing `C:0x2afe0`/`C:0x2b00a`'s `0x78 -> 0x70`
    /// clamp (`voice == 15 -> 14`) on `+0x23`/`+0x24` and `-96..=96` transpose range.
    pub fn write_to_track(&self, t: &mut TrackBlock) {
        let h = &mut t.header;
        h[0x0B] = (h[0x0B] & !0xA0)
            | (if self.flag_0b_bit5 { 0x20 } else { 0 })
            | (if self.drum_map_names { 0x80 } else { 0 });
        h[0x1F] = self.raw_1f;
        h[0x20] = (h[0x20] & 0x80)
            | (self.staff_mode & 0x3F)
            | (if self.flag_20_bit6 { 0x40 } else { 0 });
        let mut b23 = (h[0x23] & 0x07)
            | ((self.upper_voice & 0x0F) << 3)
            | (if self.flag_23_bit7 { 0x80 } else { 0 });
        if (b23 & 0x78) == 0x78 {
            b23 = (b23 & !0x78) | 0x70;
        }
        h[0x23] = b23;
        let mut b24 = (h[0x24] & 0x07)
            | ((self.lower_voice & 0x0F) << 3)
            | (if self.flag_24_bit7 { 0x80 } else { 0 });
        if (b24 & 0x78) == 0x78 {
            b24 = (b24 & !0x78) | 0x70;
        }
        h[0x24] = b24;
        h[0x25] = self.raw_25;
        h[0x26] = (self.flags_26_hi & 0xF0) | (self.display_quantize & 0x0F);
        h[0x27] = self.raw_27;
        h[0x28] = self.upper_transpose.clamp(-96, 96) as u8;
        h[0x29] = self.lower_transpose.clamp(-96, 96) as u8;
        h[0x2A] = self.raw_2a;
        h[0x2B] = self.raw_2b;
    }
}

/// Slot 7 display & score/font blocks (`+0x127C..+0x1291`, `+0x1D10..+0x2825`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Slot7ScoreBlocks {
    pub display_heights: [u8; 5],
    pub h_zoom_index: u8,
    pub smpte_bar_offset: u32,
    pub engine_block_1288: [u8; 10],
    pub page_layout: [u8; 256],
    pub staff_defs: Vec<u8>,
    pub fonts: Vec<u8>,
    pub font_styles: Vec<u8>,
}

impl Slot7ScoreBlocks {
    pub fn from_image(img: &SonImage) -> Option<Self> {
        let body = slot7_body(img)?;
        if body.len() < S7_SCORE_FONT_STYLES + 0x76 {
            return None;
        }
        let mut display_heights = [0u8; 5];
        display_heights.copy_from_slice(&body[S7_DISPLAY_HEIGHTS..S7_DISPLAY_HEIGHTS + 5]);
        let h_zoom_index = body[S7_H_ZOOM_INDEX];
        let smpte_bar_offset = u32::from_be_bytes([
            body[S7_SMPTE_BAR_OFFSET],
            body[S7_SMPTE_BAR_OFFSET + 1],
            body[S7_SMPTE_BAR_OFFSET + 2],
            body[S7_SMPTE_BAR_OFFSET + 3],
        ]);
        let mut engine_block_1288 = [0u8; 10];
        engine_block_1288.copy_from_slice(&body[S7_ENGINE_BLOCK_1288..S7_ENGINE_BLOCK_1288 + 10]);
        let mut page_layout = [0u8; 256];
        page_layout.copy_from_slice(&body[S7_SCORE_PAGE_LAYOUT..S7_SCORE_PAGE_LAYOUT + 256]);
        Some(Self {
            display_heights,
            h_zoom_index,
            smpte_bar_offset,
            engine_block_1288,
            page_layout,
            staff_defs: body[S7_SCORE_STAFF_DEFS..S7_SCORE_STAFF_DEFS + 0x840].to_vec(),
            fonts: body[S7_SCORE_FONTS..S7_SCORE_FONTS + 0x160].to_vec(),
            font_styles: body[S7_SCORE_FONT_STYLES..S7_SCORE_FONT_STYLES + 0x76].to_vec(),
        })
    }

    pub fn write_to_image(&self, img: &mut SonImage) -> bool {
        let Some(body) = slot7_body_mut(img) else {
            return false;
        };
        if body.len() < S7_SCORE_FONT_STYLES + 0x76
            || self.staff_defs.len() != 0x840
            || self.fonts.len() != 0x160
            || self.font_styles.len() != 0x76
        {
            return false;
        }
        body[S7_DISPLAY_HEIGHTS..S7_DISPLAY_HEIGHTS + 5].copy_from_slice(&self.display_heights);
        body[S7_H_ZOOM_INDEX] = self.h_zoom_index;
        body[S7_SMPTE_BAR_OFFSET..S7_SMPTE_BAR_OFFSET + 4]
            .copy_from_slice(&self.smpte_bar_offset.to_be_bytes());
        body[S7_ENGINE_BLOCK_1288..S7_ENGINE_BLOCK_1288 + 10]
            .copy_from_slice(&self.engine_block_1288);
        body[S7_SCORE_PAGE_LAYOUT..S7_SCORE_PAGE_LAYOUT + 256].copy_from_slice(&self.page_layout);
        body[S7_SCORE_STAFF_DEFS..S7_SCORE_STAFF_DEFS + 0x840].copy_from_slice(&self.staff_defs);
        body[S7_SCORE_FONTS..S7_SCORE_FONTS + 0x160].copy_from_slice(&self.fonts);
        body[S7_SCORE_FONT_STYLES..S7_SCORE_FONT_STYLES + 0x76].copy_from_slice(&self.font_styles);
        true
    }
}

// ── 9. Flags, Options Menu Toggles, Delay-in-ms UI, PlayAlgorithm & 1/1536 ──

/// Song-level flags & Options menu toggles stored across `.SON` header
/// (`0x325, 0x329..0x32F, 0x375`) and Slot 7 (`+0x1282`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SongFlags {
    // ── hdr 0x32B (all 8 bits) ───────────────────────────────────────────
    pub tracks_32_per_pattern: bool,
    pub length_time_display: bool,
    /// UI display-only (`C:0x38a4a`): tracks ALWAYS store & play delay in file ticks.
    pub delay_in_ms_display: bool,
    /// `hdr 0x32B` bit 3 (inverted engine flag `1 - (N:0x1A0BC & 1)`).
    pub flag_32b_bit3_inv: bool,
    pub flag_32b_bit4: bool,
    /// `hdr 0x32B` bit 5: `TRUE Program` — chase Program Changes (`0xC0`) on Locate (`N:0x1a0e4`, menu `0x67`).
    pub flag_32b_bit5: bool,
    /// `hdr 0x32B` bit 6: `TRUE Volume` — chase CC 7 Volume on Locate (`N:0x1a0e6`, menu `0x68`).
    pub flag_32b_bit6: bool,
    pub midi_remote_control: bool,
    /// 0x373 and 0x374. Older web clients may omit these when saving flags.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub remote_basic_note: Option<u8>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub drop_control_cc: Option<u8>,
    // ── hdr 0x32F ────────────────────────────────────────────────────────
    pub hi_res_1536: bool,
    // ── hdr 0x375 (bits 0..3) ────────────────────────────────────────────
    /// Inverted: `false` = MIDI Clock TX ON, `true` = MIDI Clock TX OFF.
    pub midi_clock_tx_off: bool,
    pub midi_reset_on_stop: bool,
    pub swap_mouse_buttons: bool,
    pub suppress_active_sensing: bool,
    // ── Other header bytes ───────────────────────────────────────────────
    pub display_sync_mode: u8,
    pub sysex_thru: bool,
    pub flag_32a: u8,
    pub capture_flag_32c: u8,
    pub capture_range: u8,
    pub capture_weak: u8,
    // ── Slot 7 +0x1282 (bits 0..5) ───────────────────────────────────────
    pub slot7_flags_1282: u8,
}

impl SongFlags {
    pub fn from_image(img: &SonImage) -> Self {
        let f32b = img.param_u8(P_OPTION_FLAGS);
        let f375 = img.param_u8(P_MIDI_OPTIONS);
        let s7 = slot7_body(img)
            .and_then(|b| b.get(S7_OPTIONS_FLAGS).copied())
            .unwrap_or(0);
        Self {
            tracks_32_per_pattern: f32b & 0x01 != 0,
            length_time_display: f32b & 0x02 != 0,
            delay_in_ms_display: f32b & 0x04 != 0,
            flag_32b_bit3_inv: f32b & 0x08 != 0,
            flag_32b_bit4: f32b & 0x10 != 0,
            flag_32b_bit5: f32b & 0x20 != 0,
            flag_32b_bit6: f32b & 0x40 != 0,
            midi_remote_control: f32b & 0x80 != 0,
            remote_basic_note: Some(img.param_u8(0x373)),
            drop_control_cc: Some(img.param_u8(0x374)),
            hi_res_1536: img.param_u8(P_HI_RES_1536) & 0x01 != 0,
            midi_clock_tx_off: f375 & 0x01 != 0,
            midi_reset_on_stop: f375 & 0x02 != 0,
            swap_mouse_buttons: f375 & 0x04 != 0,
            suppress_active_sensing: f375 & 0x08 != 0,
            display_sync_mode: img.param_u8(P_DISPLAY_SYNC_MODE),
            sysex_thru: img.param_u8(P_SYSEX_THRU) != 0,
            flag_32a: img.param_u8(P_FLAG_32A),
            capture_flag_32c: img.param_u8(P_CAPTURE_FLAG_32C),
            capture_range: img.param_u8(P_CAPTURE_RANGE),
            capture_weak: img.param_u8(P_CAPTURE_WEAK),
            slot7_flags_1282: s7,
        }
    }

    /// Write flag bytes back to `.SON` header and Slot 7 `+0x1282` (note: to
    /// change `hi_res_1536` with full song tick scaling, call [`set_hi_res_1536`]).
    pub fn write_to_image(&self, img: &mut SonImage) {
        let f32b = (self.tracks_32_per_pattern as u8)
            | ((self.length_time_display as u8) << 1)
            | ((self.delay_in_ms_display as u8) << 2)
            | ((self.flag_32b_bit3_inv as u8) << 3)
            | ((self.flag_32b_bit4 as u8) << 4)
            | ((self.flag_32b_bit5 as u8) << 5)
            | ((self.flag_32b_bit6 as u8) << 6)
            | ((self.midi_remote_control as u8) << 7);
        img.params[P_OPTION_FLAGS] = f32b;
        if let Some(base) = self.remote_basic_note {
            img.params[0x373] = base;
        }
        if let Some(cc) = self.drop_control_cc {
            img.params[0x374] = cc;
        }
        img.params[P_HI_RES_1536] = (img.params[P_HI_RES_1536] & !1) | (self.hi_res_1536 as u8);
        let f375 = (img.params[P_MIDI_OPTIONS] & !0x0F)
            | (self.midi_clock_tx_off as u8)
            | ((self.midi_reset_on_stop as u8) << 1)
            | ((self.swap_mouse_buttons as u8) << 2)
            | ((self.suppress_active_sensing as u8) << 3);
        img.params[P_MIDI_OPTIONS] = f375;
        img.params[P_DISPLAY_SYNC_MODE] = self.display_sync_mode;
        img.params[P_SYSEX_THRU] = if self.sysex_thru {
            let cur = img.params[P_SYSEX_THRU];
            if cur != 0 { cur } else { 0xFF }
        } else {
            0
        };
        img.params[P_FLAG_32A] = self.flag_32a;
        img.params[P_CAPTURE_FLAG_32C] = self.capture_flag_32c;
        img.params[P_CAPTURE_RANGE] = self.capture_range;
        img.params[P_CAPTURE_WEAK] = self.capture_weak;
        if let Some(body) = slot7_body_mut(img) {
            if let Some(slot) = body.get_mut(S7_OPTIONS_FLAGS) {
                *slot = self.slot7_flags_1282;
            }
        }
    }
}

impl SongFlags {
    /// Inverted Slot 7 `+0x1282` bit 1 (`NOTE Display` split in Event Editor, `C:0x13f24`, `CR3 0xa2`).
    pub fn note_display_enabled(&self) -> bool {
        (self.slot7_flags_1282 & 0x02) == 0
    }

    /// Set inverted Slot 7 `+0x1282` bit 1 (`NOTE Display`).
    pub fn set_note_display_enabled(&mut self, enabled: bool) {
        if enabled {
            self.slot7_flags_1282 &= !0x02;
        } else {
            self.slot7_flags_1282 |= 0x02;
        }
    }

    /// Inverted Slot 7 `+0x1282` bit 2 (`Edit -> Chord` MIDI-Out chord audition, `C:0x13f3a`, `CR3 0xaa`).
    pub fn chord_audition_enabled(&self) -> bool {
        (self.slot7_flags_1282 & 0x04) == 0
    }

    /// Set inverted Slot 7 `+0x1282` bit 2 (`Edit -> Chord`).
    pub fn set_chord_audition_enabled(&mut self, enabled: bool) {
        if enabled {
            self.slot7_flags_1282 &= !0x04;
        } else {
            self.slot7_flags_1282 |= 0x04;
        }
    }

    /// Inverted Slot 7 `+0x1282` bit 5 (`Flags -> Dynamic Mouse`, `C:0x13f50`, `N:0x010d16`).
    pub fn dynamic_mouse_enabled(&self) -> bool {
        (self.slot7_flags_1282 & 0x20) == 0
    }

    /// Set inverted Slot 7 `+0x1282` bit 5 (`Dynamic Mouse`).
    pub fn set_dynamic_mouse_enabled(&mut self, enabled: bool) {
        if enabled {
            self.slot7_flags_1282 &= !0x20;
        } else {
            self.slot7_flags_1282 |= 0x20;
        }
    }
}

/// Read `.SON` header `0x008` (`SyncDELAY` in ticks, `-999..=9999`, `C:0x434c2[17]`, `N:0x17682`).
pub fn read_sync_delay(img: &SonImage) -> i16 {
    img.param_u16(0x008) as i16
}

/// Write `.SON` header `0x008` (`SyncDELAY` in ticks, clamped `-999..=9999`).
pub fn write_sync_delay(img: &mut SonImage, ticks: i16) {
    img.set_param_u16(0x008, ticks.clamp(-999, 9999) as u16);
}

/// Read `.SON` header `0x03C` (Score inter-system vertical spacing, `F:0x28574`, default `50`)
/// and `0x03E` (Score top margin / first-stave offset, `F:0x27f78`).
pub fn read_score_vertical_spacing(img: &SonImage) -> (i16, i16) {
    (img.param_u16(0x03C) as i16, img.param_u16(0x03E) as i16)
}

/// Write `.SON` header `0x03C` (clamped `>= 10` or `0` to use default) and `0x03E`.
pub fn write_score_vertical_spacing(img: &mut SonImage, system_distance: i16, top_margin: i16) {
    let dist = if system_distance <= 0 {
        50
    } else {
        system_distance.clamp(10, 999)
    };
    img.set_param_u16(0x03C, dist as u16);
    img.set_param_u16(0x03E, top_margin.clamp(-999, 999) as u16);
}

/// Convert a track delay in file ticks (`trk_hdr + 0x10`) to tenths of a
/// millisecond (`0.1 ms` units) exactly as Notator SL 3.21 displays it when
/// `Delay in ms` (`hdr 0x32B bit 2`) is enabled (`C:0x38a4a..0x38a98`).
pub fn delay_ticks_to_tenths_ms(ticks: i16, bpm_100: u16, hi_res_1536: bool) -> i32 {
    let denom = (bpm_100 as i32) / 10;
    let mut tenths = if denom == 0 {
        999_999
    } else {
        (ticks as i32 * 31_250) / denom
    };
    if hi_res_1536 {
        tenths >>= 1;
    }
    tenths
}

/// Session-only `Play Algorithm` (`N:0x1A07A`, Menu `0x87`, NOT saved in `.SON`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum PlayAlgorithm {
    /// `N:0x1A07A == 0`: drain all due events on track `t` before advancing to `t + 1`.
    OldTrackByTrack,
    /// `N:0x1A07A != 0` (3.21 default): yield to next track after non-note-on events so
    /// simultaneous note-ons across tracks suffer minimum serial MIDI jitter.
    #[default]
    NewInterleaved,
}

/// Toggle `1/1536` High Resolution (`C:0x159ba`, Menu `0x82`), converting the
/// entire song in place:
/// - Rejects enabling if any track (excluding undo slot 2) has an event at
///   position `>= 0x7FFFD`.
/// - Updates `hdr 0x32F` (`0` or `1`) and scales `hdr 0x022` (doubling iff `< 0x3FFF`).
/// - Scales every track block (`slots 2..0x650`, including Undo, Arrange,
///   Tempo, Signature, and pattern tracks) in place via `C:0x2f856` (`D1=0x40|0x41`,
///   no undo snapshot or rename), plus `trk_hdr + 0x10` Delay (`* 2` or `/ 2`).
/// - Scales all 9 locator pairs (`hdr 0x388..0x3AB` left, `0x3B0..0x3D3` right)
///   around `TICK_ORIGIN` with the `0x10`/`0x20` sub-bar offset (`C:0x16fb4`).
///
/// Returns `true` if conversion ran (or already in the requested mode),
/// `false` if enabling was aborted due to event overflow (`>= 0x7FFFD`).
pub fn set_hi_res_1536(img: &mut SonImage, enable: bool) -> bool {
    let currently_hi = img.param_u8(P_HI_RES_1536) & 1 != 0;
    if currently_hi == enable {
        return true;
    }

    // C:0x159d2..0x15a20: overflow pre-check when doubling (skips slot 2).
    if enable {
        for blk in &img.blocks {
            if blk.slot <= SLOT_UNDO || blk.slot as usize >= SLOT_COUNT {
                continue;
            }
            if let BlockData::Track(t) = &blk.data {
                if t.events.iter().any(|e| e.position() >= 0x7_FFFD) {
                    return false;
                }
            }
        }
    }

    // C:0x15a26: write hdr 0x32F.
    img.params[P_HI_RES_1536] = enable as u8;

    // C:0x15a34..0x15a64 & C:0x1a91c: hdr 0x022 is read as signed i16 (`ext.l`).
    let h22 = (img.param_u16(0x022) as i16) as i32;
    let new_h22 = if enable {
        if h22 < 0x3FFF {
            h22.wrapping_mul(2)
        } else {
            h22
        }
    } else {
        h22 / 2
    };
    img.set_param_u16(0x022, new_h22 as u16);

    // C:0x15a6a..0x15aca: scale all allocated track blocks (slots 2..0x650) in place + Delay
    // (including allocated empty & ghost tracks: C:0x1a8ee checks allocation, not event count).
    let scale_val = |v: i64| if enable { v * 2 } else { v / 2 };
    for blk in &mut img.blocks {
        if blk.slot < SLOT_UNDO || blk.slot as usize >= SLOT_COUNT {
            continue;
        }
        let BlockData::Track(t) = &mut blk.data else {
            continue;
        };
        for ev in &mut t.events {
            let f = scale_val(ev.quant() as i64 - 16) + 16;
            let f = if (0..=0x1F).contains(&f) { f } else { 16 };
            let p = (scale_val(ev.position() as i64 - TICK_ORIGIN as i64) + TICK_ORIGIN as i64)
                .clamp(0, 0xF_FFF0);
            ev.set_position(p as u32);
            crate::quantize::set_quant(ev, f as u8);
            if ev.status() == 3 {
                if let Some(r) = ev.ext.first_mut() {
                    let long = u32::from_be_bytes([r[0], r[1], r[2], r[3]]);
                    let ep = (scale_val((long & 0xF_FFFF) as i64 - TICK_ORIGIN as i64)
                        + TICK_ORIGIN as i64)
                        .min(0xF_FFF0);
                    let long = (long & 0xFFF0_0000) | (ep as u32);
                    r[..4].copy_from_slice(&long.to_be_bytes());
                }
            }
        }
        let delay = i16::from_be_bytes([t.header[0x10], t.header[0x11]]);
        let new_delay = if enable { delay.wrapping_mul(2) } else { delay / 2 };
        t.header[0x10..0x12].copy_from_slice(&new_delay.to_be_bytes());
    }

    // C:0x15ad4..0x15b6c: scale 9 locator pairs (0..=8) around TICK_ORIGIN.
    let old_d5: i32 = if enable { 0x10 } else { 0x20 };
    let new_d5: i32 = if enable { 0x20 } else { 0x10 };
    for i in 0..=8usize {
        let lo_off = 0x388 + i * 4;
        let lo = img.param_u32(lo_off) as i32;
        let v = lo.wrapping_add(old_d5 - TICK_ORIGIN as i32);
        let scaled = if enable { v.wrapping_mul(2) } else { v / 2 };
        let out_lo = scaled.wrapping_sub(new_d5).wrapping_add(TICK_ORIGIN as i32);
        img.set_param_u32(lo_off, out_lo as u32);

        let hi_off = 0x3B0 + i * 4;
        let hi = img.param_u32(hi_off) as i32;
        let v = hi.wrapping_add(old_d5 - 0x1DFF);
        let scaled = if enable { v.wrapping_mul(2) } else { v / 2 };
        let out_hi = scaled
            .wrapping_sub(1)
            .wrapping_sub(new_d5)
            .wrapping_add(TICK_ORIGIN as i32);
        img.set_param_u32(hi_off, out_hi as u32);
    }

    true
}

// ── 10. Fittime Calculator (C:0x2c824, C:0x2c52a, C:0x2c5b4, C:0x2c9e0) ────

/// SMPTE frame rate stored in Slot 5 (Tempo Track) header byte `+0x05` (`C:0x2c2c0`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum SmpteFps {
    Fps24 = 0,
    #[default]
    Fps25 = 1,
    /// 30-drop (29.97); quirk: Fittime rate table uses exact 1500 / 750 like 30 non-drop.
    Fps30Drop = 2,
    Fps30 = 3,
}

impl SmpteFps {
    pub fn from_code(code: u8) -> Self {
        match code & 3 {
            0 => Self::Fps24,
            1 => Self::Fps25,
            2 => Self::Fps30Drop,
            _ => Self::Fps30,
        }
    }

    pub fn from_image(img: &SonImage) -> Self {
        img.track(SLOT_REF)
            .map_or(Self::Fps25, |t| Self::from_code(t.header[0x05]))
    }

    pub fn write_to_image(self, img: &mut SonImage) -> bool {
        let Some(t) = img.track_mut(SLOT_REF) else {
            return false;
        };
        t.header[0x05] = self as u8;
        true
    }

    /// Rate table `C:0x468de[fps]` (`1/768`: `[1200, 1250, 1500, 1500]`;
    /// `1/1536`: `[600, 625, 750, 750]`).
    pub fn fittime_rate(self, hi_res_1536: bool) -> i32 {
        let base = match self {
            Self::Fps24 => 1200,
            Self::Fps25 => 1250,
            Self::Fps30Drop | Self::Fps30 => 1500,
        };
        if hi_res_1536 { base / 2 } else { base }
    }
}

/// Exact 68k 2-stage base-100 truncating `div_10000(num, den)` (`C:0x2c52a`).
pub fn fittime_div_10000(num: i32, den: i32) -> i32 {
    if den == 0 {
        return 0;
    }
    let q0 = num.wrapping_div(den);
    let r0 = num.wrapping_rem(den).wrapping_mul(100);
    let q1 = r0.wrapping_div(den);
    let r1 = r0.wrapping_rem(den).wrapping_mul(100);
    let q2 = r1.wrapping_div(den);
    q0.wrapping_mul(10_000)
        .wrapping_add(q1.wrapping_mul(100))
        .wrapping_add(q2)
}

/// Exact 68k truncating `mul_div(a, b, c)` (`C:0x2c5b4`).
pub fn fittime_mul_div(a: i32, b: i32, c: i32) -> i32 {
    if c == 0 {
        return 0;
    }
    a.wrapping_div(c)
        .wrapping_mul(b)
        .wrapping_add(a.wrapping_rem(c).wrapping_mul(b).wrapping_div(c))
}

/// Working state of Notator SL 3.21's Fittime Calculator (`C:0x4610c`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct FittimeState {
    /// Start position relative to Bar 1 (`+0x0C`, ticks).
    pub start_tick: i32,
    /// End position relative to Bar 1 (`+0x10`, ticks).
    pub end_tick: i32,
    /// SMPTE duration in 1/80-frame subframes (`+0x1C`, 80 sf = 1 frame).
    pub smpte_subframes: i32,
    /// Tempo in BPM x 10000 (`+0x20`, valid range `250_000..=2_500_000`).
    pub tempo_10000: i32,
}

impl Default for FittimeState {
    fn default() -> Self {
        Self {
            start_tick: 0,
            end_tick: 0x300,
            smpte_subframes: 0xFA0,
            tempo_10000: 1_200_000,
        }
    }
}

impl FittimeState {
    /// Mode 1 (`obj == 0x0A`, `C:0x2c83c..0x2c88e`): recompute `end_tick` from
    /// `start_tick`, `smpte_subframes`, and `tempo_10000`.
    pub fn compute_end_tick(&mut self, fps: SmpteFps, hi_res_1536: bool) {
        let rate = fps.fittime_rate(hi_res_1536);
        let span = fittime_mul_div(self.smpte_subframes / 10, self.tempo_10000 / 10, rate * 50);
        self.end_tick = self.start_tick.wrapping_add(span);
    }

    /// Mode 2 (`obj != 0x0A`, `C:0x2c892..0x2c97c`): recompute `tempo_10000` from
    /// `[start_tick, end_tick]` and `smpte_subframes`, iterating up to 500 times
    /// to auto-adjust into `[250_000, 2_500_000]` (25.0000..250.0000 BPM).
    pub fn compute_tempo(
        &mut self,
        fps: SmpteFps,
        hi_res_1536: bool,
        ticks_per_bar: i32,
        edited_smpte: bool,
    ) {
        let rate = fps.fittime_rate(hi_res_1536);
        let bar = ticks_per_bar.max(1);
        for _ in 0..500 {
            let mut delta = self.end_tick.wrapping_sub(self.start_tick);
            if delta < 1 {
                delta = bar;
                self.end_tick = self.start_tick.wrapping_add(delta);
            }
            if self.smpte_subframes < 1 {
                self.smpte_subframes = 1;
            }
            let den = self.smpte_subframes.wrapping_mul(2);
            self.tempo_10000 = fittime_div_10000(delta.wrapping_mul(rate), den);
            if self.tempo_10000 > 2_500_000 || self.tempo_10000 < 0 {
                if edited_smpte {
                    delta >>= 1;
                    self.end_tick = self.start_tick.wrapping_add(delta);
                    if delta == 0 {
                        self.smpte_subframes = self.smpte_subframes.wrapping_add(80);
                    }
                } else {
                    self.smpte_subframes = self.smpte_subframes.wrapping_mul(2);
                }
            } else if self.tempo_10000 < 250_000 {
                if edited_smpte {
                    let next_end = self.start_tick.wrapping_add(delta.wrapping_mul(2));
                    if next_end < 0xF_E1FE {
                        self.end_tick = next_end;
                    } else {
                        self.end_tick = self.start_tick.wrapping_add(delta);
                        self.smpte_subframes >>= 1;
                    }
                } else {
                    self.smpte_subframes >>= 1;
                }
            } else {
                break;
            }
        }
    }

    /// Commit `obj 0x0B` (`C:0x2c9f2..0x2cac6`): insert a `P_USER 1` tempo event
    /// at `start_tick + TICK_ORIGIN` in `slot` (allocating `slot` if empty),
    /// with `data2 = tempo_10000 % 100` (`C:0x29f08`) and extension
    /// `[0xC0, 0x00, 0x00, 0x00, (tempo_10000 / 100) as u16]`, re-sort `slot`,
    /// and advance `[start_tick, end_tick]` forward by `end_tick - start_tick`.
    pub fn insert_tempo_event(&mut self, img: &mut SonImage, slot: u16) -> bool {
        if slot == SLOT_EMPTY || slot == SLOT_SENTINEL || slot as usize >= SLOT_COUNT {
            return false;
        }
        if img.block_index(slot).is_none() {
            crate::functions::copy::alloc_empty_track(img, slot);
            if let Some(t) = img.track_mut(slot) {
                t.header[0x16..0x1F].copy_from_slice(b"* New * \0");
            }
        }
        let Some(t) = img.track_mut(slot) else {
            return false;
        };
        // C:0x2ca02 calls C:0x31608(0x101, 0, slot) which unpacks event 0 (or the
        // 7F FF FF FF 00 00 end marker on a new track), and never overwrites
        // *(0x4b11e) (`quant`), so the inserted P_USER 1 inherits ev[0]'s quant
        // (0 on an empty track).
        let quant = t.events.first().map_or(0, |e| e.quant());
        let pos = (self.start_tick as i64 + TICK_ORIGIN as i64).clamp(0, 0xF_FFFF) as u32;
        let rem = (self.tempo_10000 % 100) as i16;
        let ch = if rem > 0x7F { 8 } else { 0 };
        let d2 = (rem & 0x7F) as u8;
        let bpm100 = (self.tempo_10000 / 100) as u16;
        let [hi, lo] = bpm100.to_be_bytes();
        let mut ev = Event::new(7, 1, pos, d2, ch, quant);
        ev.ext.push([0xC0, 0x00, 0x00, 0x00, hi, lo]);
        t.events.insert(0, ev);
        resort(t);

        let span = self.end_tick.wrapping_sub(self.start_tick);
        self.start_tick = self.start_tick.wrapping_add(span);
        self.end_tick = self.end_tick.wrapping_add(span);
        true
    }

    /// Commit `obj 0x0C` (`C:0x2caca..0x2cad8` -> `C:0x136f6`): write `tempo_10000`
    /// to `.SON` header `0x3F0` (defaulting to `1_200_000` if `< 250_000`).
    pub fn set_song_tempo(&self, img: &mut SonImage) {
        let t = if self.tempo_10000 < 250_000 {
            1_200_000u32
        } else {
            self.tempo_10000 as u32
        };
        img.set_param_u32(P_TEMPO_PRECISE, t);
    }
}

// ── 11. Soft Link (0x05C..0x05F, C:0x3c8a2) & SEND TO MIDI (N:0x18d64) ──────

/// Soft Link filter & SysEx Thru configuration (`CR3 0x8c`, `SUP16 Tree 23`,
/// `C:0x3c8a2`, `.SON` header `0x05C..0x05F`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SoftLinkSettings {
    /// Header `0x05D` bit 0 (`SUP16` Tree 23 obj 11: "SysEx THRU").
    pub sysex_thru: bool,
    /// Header `0x05E` (`C:0x47384`, struct `+0x22`):
    /// bit 1 NOTES (mirrored to bit 0), bit 2 P-PRESS, bit 3 CONTROL,
    /// bit 4 PROGRAM, bit 5 C-PRESS, bit 6 PITCH W, bit 7 SysEx.
    pub event_filter: u8,
}

/// Normalize an event filter mask the way `CREATOR.RSC` does (`C:0x33934` /
/// `C:0x3c8ca`): clear bit 0 (`Note Off`) and mirror bit 1 (`Notes`) into bit 0.
pub fn normalize_event_filter(mask: u8) -> u8 {
    let mut f = mask & !0x01;
    if f & 0x02 != 0 {
        f |= 0x01;
    }
    f
}

/// Read Soft Link settings from `.SON` header `0x05D` and `0x05E`.
pub fn read_soft_link(img: &SonImage) -> SoftLinkSettings {
    SoftLinkSettings {
        sysex_thru: img.param_u8(0x05D) & 0x01 != 0,
        event_filter: img.param_u8(0x05E),
    }
}

/// Write Soft Link settings to `.SON` header `0x05D` bit 0 and `0x05E`,
/// preserving all unrelated bits in `0x05C..0x05F`.
pub fn write_soft_link(img: &mut SonImage, settings: SoftLinkSettings) {
    let cur_d = img.param_u8(0x05D);
    img.params[0x05D] = (cur_d & !0x01) | u8::from(settings.sysex_thru);
    img.params[0x05E] = normalize_event_filter(settings.event_filter);
}

/// `MIDI -> SEND TO MIDI` commands (`CR3 0x6a..0x6d`, `C:0x15100..0x1512c`,
/// `NOTATOR.PRG 0x018d64..0x018d82`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendMidiCommand {
    /// `0x6d` Reset Controls (`N:0x18d64`, also used for `MIDI-Reset On Stop`).
    ResetControls,
    /// `0x6b` Omni Off / Poly (3) (`N:0x18d73`).
    OmniOffPoly,
    /// `0x6a` Omni On / Poly (1) (`N:0x18d7a`).
    OmniOnPoly,
    /// `0x6c` Maximum Volume (`N:0x18d7e`).
    MaxVolume,
}

/// Generate the exact 16-channel MIDI packets emitted by `NOTATOR.PRG`
/// (`0x018d64..0x018d82`) for a `SEND TO MIDI` command.
pub fn send_midi_command_messages(cmd: SendMidiCommand) -> Vec<Vec<u8>> {
    let mut out = Vec::with_capacity(match cmd {
        SendMidiCommand::ResetControls => 80,
        SendMidiCommand::OmniOffPoly => 32,
        SendMidiCommand::OmniOnPoly | SendMidiCommand::MaxVolume => 16,
    });
    for ch in 0u8..16 {
        match cmd {
            SendMidiCommand::ResetControls => {
                out.push(vec![0xD0 | ch, 0x00]);
                out.push(vec![0xE0 | ch, 0x00, 0x40]);
                out.push(vec![0xB0 | ch, 0x01, 0x00]);
                out.push(vec![0xB0 | ch, 0x40, 0x00]);
                out.push(vec![0xB0 | ch, 0x7B, 0x00]);
            }
            SendMidiCommand::OmniOffPoly => {
                out.push(vec![0xB0 | ch, 0x7C, 0x00]);
                out.push(vec![0xB0 | ch, 0x7F, 0x00]);
            }
            SendMidiCommand::OmniOnPoly => {
                out.push(vec![0xB0 | ch, 0x7D, 0x00]);
            }
            SendMidiCommand::MaxVolume => {
                out.push(vec![0xB0 | ch, 0x07, 0x7F]);
            }
        }
    }
    out
}
