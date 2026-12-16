//! Creating and editing score symbols (P_USER 56, 58-75, 80-85) the way
//! Notator SL 3.21 writes them; see `docs/re/08-score-symbols.md` and
//! `docs/re/13-options-maps-score.md`.
//!
//! There is no score layout here: the screen offset bytes are written as
//! 0x40, "no offset" (as the event list creates Text; for the other kinds
//! the program's score sets them from the mouse, and Notator 3.0 accepts
//! 0x40 but the drawing is not checked). Text,
//! Chord, Lyrics and Repeat Ending labels are written with the rule of the
//! program's text dialog (`C:0x27e82`, `C:0x27f34..0x2818c`, `C:0x21700`):
//! the text is space padded in 6-character records, the last record's count
//! is one past its last non-space character (1 if all spaces), and clearing
//! the text deletes the symbol except on repeat endings and guitar grids.
//!
//! Time signature meta-events (`P_USER 55`, [`SIGNATURE`]) live on Slot 15
//! and are edited via [`crate::edit::set_signatures`], not [`insert_symbol`].

use crate::image::*;

/// Time signature meta-event subtype (`P_USER 55`, stored on Slot 15 and
/// managed via [`crate::edit::set_signatures`], not [`insert_symbol`]).
pub const SIGNATURE: u8 = 55;

/// Subtypes that can be created via [`insert_symbol`].
pub const REPEAT: u8 = 56;
pub const TEXT: u8 = 60;
pub const LYRICS: u8 = 61;
pub const CHORD: u8 = 59;
pub const GUITAR_CHORD: u8 = 58;
pub const DYNAMICS: u8 = 62;
pub const SEGNO: u8 = 63;
pub const SLUR: u8 = 64;
pub const LINE: u8 = 65;
pub const TRILL: u8 = 66;
pub const ACCENT: u8 = 67;
pub const REPEAT_BAR: u8 = 68;
pub const MULTI_REST: u8 = 69;
pub const SPACING_LEFT: u8 = 70;
pub const SPACING_RIGHT: u8 = 71;
pub const SPACING_BOTH: u8 = 72;
pub const ARPEGGIO: u8 = 73;
pub const GRAPHIC_TEMPO: u8 = 74;
pub const GRAPHIC_NOTE: u8 = 75;
pub const CLEF_UPPER: u8 = 80;
pub const CLEF_LOWER: u8 = 81;
pub const KEY_UPPER: u8 = 82;
pub const KEY_LOWER: u8 = 83;
pub const FORMAT_PART: u8 = 84;
pub const FORMAT_SCORE: u8 = 85;

/// Line kind of a Repeat Ending (byte 5 of the geometry record); the only
/// line that carries a label.
pub const LINE_REPEAT_ENDING: u8 = 3;
/// Longest text the program's dialog takes.
pub const MAX_TEXT: usize = 80;
/// Longest lyric string NOTATOR.FTN accepts interactively (`F:0x4498`: `0x63` = 99 chars).
pub const MAX_LYRIC_FTN: usize = 99;
/// Graphic Tempo (`P_USER 74`) note-unit lengths in sixteenths (`F:0x2ab3b`: `[0, 4, 6, 8, 12, 2, 3]`).
pub const GRAPHIC_TEMPO_NOTE_UNITS: [u8; 7] = [0, 4, 6, 8, 12, 2, 3];

/// Compute Graphic Tempo (`P_USER 74`) `data2` BPM value from variant `1..=6` and song tempo
/// in `BPM × 100` (`F:0x00df84..0x00dfb0`: `d7 = table[variant] * 25; (bpm_100 + d7 / 2) / d7`).
pub fn graphic_tempo_bpm(variant: u8, song_bpm_100: u32) -> u8 {
    let Some(&units) = GRAPHIC_TEMPO_NOTE_UNITS.get(usize::from(variant)) else {
        return 0;
    };
    if units == 0 {
        return 0;
    }
    let d7 = u32::from(units) * 25;
    ((song_bpm_100 + d7 / 2) / d7).min(255) as u8
}

/// A new symbol.
#[derive(Debug, Clone, Default)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(default, rename_all = "camelCase"))]
pub struct NewSymbol {
    /// P_USER subtype (see the constants).
    pub subtype: u8,
    /// Position in view ticks (192 per quarter note) from bar 1.
    pub tick: i32,
    /// Lead data2: glyph variant (Dynamics, Trill ...), chord root 0-11,
    /// text size, slur curvature, line height, 1 or 2 for repeat Bar.
    pub value: u8,
    /// Channel nibble. Text and Lyrics use it for the font style.
    pub channel: u8,
    /// Text of Text, Lyrics and Chord; label of a Repeat Ending.
    pub text: Option<String>,
    /// Slurs and lines: length in view ticks.
    pub length_ticks: u32,
    /// Lines (`P_USER 65`): `0..=7` (`0=Crescendo`, `1=Decrescendo`, `2=Line`,
    /// `3=Repeat Ending`, `4=Open Arrow`, `5=Solid Arrow`). Kinds 6 and
    /// 7 print as plain lines (F:13c38).
    pub kind: u8,
    /// Graphic X offset (`-64..=+63`, encoded as `0x40 + x_offset`, `0` = centered `0x40`).
    pub x_offset: i8,
    /// Graphic Y offset (`-64..=+63`, encoded as `0x40 + y_offset`, `0` = centered `0x40`).
    pub y_offset: i8,
    /// Secondary X/end offset for Slurs & Lines (`-64..=+63`, `0` -> `0x40`).
    pub x2_offset: i8,
    /// Slur end rise relative to the start, in half staff spaces. Positive is up.
    pub y2_offset: i8,
    /// Zero-based Slot 7 style for Text and Lyrics. F:24558 reads the lead nibble.
    pub font_style: u8,
    /// F:2453e, 24894. Note center, left margin, right margin, line center or note left.
    pub text_position: u8,
    /// Guitar strings from low E to high E. See [Fingering].
    pub fingering: Option<Fingering>,
    /// Chord and grid enharmonic code. 0 is automatic, 1..5 mean -2..+2.
    pub spelling: Option<u8>,
}

/// Six strings, low E first. A blank string is 0, open is 1 and muted
/// is 2. Values 3 through 7 mark the first through fifth frets.
pub type Fingering = [u8; 6];

pub fn fingering(ev: &Event) -> Option<Fingering> {
    if ev.status() != 7 || ev.data1() != GUITAR_CHORD || ev.ext.is_empty() {
        return None;
    }
    let (p, count) = ev.ext_payload(0);
    (count >= 5).then(|| std::array::from_fn(|i| (p[2 + i / 2] >> (4 * (i & 1))) & 7))
}

fn write_fingering(ev: &mut Event, strings: Fingering) -> Option<()> {
    if strings.iter().any(|&v| v > 7) || fingering(ev).is_none() {
        return None;
    }
    let (mut p, count) = ev.ext_payload(0);
    for (out, pair) in p[2..5].iter_mut().zip(strings.chunks_exact(2)) {
        // Leave both unused bits alone on an existing grid. The high
        // bit of the final byte belongs to the extension count.
        *out = (*out & 0x88) | pair[0] | (pair[1] << 4);
    }
    ev.ext[0] = Event::pack_ext(p, count);
    Some(())
}

/// H / Shift-H on a chord updates the low bits of E5, even though
/// the encoded count stays 5 for a grid and is only 3 for a plain chord.
fn chord_spelling(ev: &Event) -> Option<u8> {
    if ev.status() != 7 || !matches!(ev.data1(), GUITAR_CHORD | CHORD) {
        return None;
    }
    Some(ev.ext.first()?[5] & 7)
}

fn write_spelling(ev: &mut Event, code: u8) -> Option<()> {
    if code > 5 {
        return None;
    }
    let previous = chord_spelling(ev)?;
    if code != previous {
        let (mut p, count) = ev.ext_payload(0);
        p[5] = (p[5] & !7) | code;
        ev.ext[0] = Event::pack_ext(p, count.max(3));
    }
    Some(())
}

fn is_symbol(ev: &Event) -> bool {
    ev.status() == 7 && matches!(ev.data1(), 56 | 58..=75 | 80..=85)
}

/// Characters the dialog can store via `C:0x27e82` / `C:0x44770`: printable ASCII
/// (`0x20..=0x7E`), the 14 European Atari ST bytes (`0x05..0x1F`), and all other
/// Atari ST `0x80..=0xFF` bytes via the 2-byte `[0x0A, b & 0x7F]` escape, fitting
/// within `MAX_TEXT` (80) encoded bytes.
pub(crate) fn valid_text(text: &str) -> bool {
    crate::options::encode_score_text_7bit(text).is_some_and(|b| b.len() <= MAX_TEXT)
}

/// Chord text in the program's two-field form `upper|lower`: the chord
/// dialog puts '|' one past the last non-space of the upper field, and at
/// least at index 1 (C:2c604; every corpus chord has it, e.g. " |m7/9").
/// Text without '|' is taken as the lower field.
pub fn chord_text(text: &str) -> String {
    if text.contains('|') {
        return text.to_string();
    }
    format!(" |{text}")
}

/// Text records by the exact CREATOR dialog rule (`C:0x27e82`, `C:0x27f34..0x2818c`,
/// `C:0x21700`): 80-byte space-padded buffer, backwards scan for last non-space `d3`,
/// `if d3 > 0 && buf[d3 - 1] == 0x0A { d3 += 1 }`, `num_recs = d3 / 6 + 1`, with
/// `count = 6` on all records except the last (`1 + last_non_space`, or `1` if all spaces).
pub(crate) fn text_records(text: &str) -> Vec<Record> {
    let Some(enc) = crate::options::encode_score_text_7bit(text) else {
        return Vec::new();
    };
    let mut buf = [b' '; MAX_TEXT];
    let copy_len = enc.len().min(MAX_TEXT);
    buf[..copy_len].copy_from_slice(&enc[..copy_len]);
    let mut d3: isize = (MAX_TEXT - 1) as isize;
    while d3 >= 0 && buf[d3 as usize] == b' ' {
        d3 -= 1;
    }
    if d3 > 0 && buf[(d3 - 1) as usize] == 0x0A {
        d3 += 1;
    }
    if d3 < 0 {
        return Vec::new();
    }
    let num_recs = ((d3 as usize) / 6 + 1).min(MAX_TEXT.div_ceil(6));
    let mut out = Vec::with_capacity(num_recs);
    for r in 0..num_recs {
        let start = r * 6;
        let mut payload = [b' '; 6];
        for (k, p) in payload.iter_mut().enumerate() {
            if let Some(&b) = buf.get(start + k) {
                *p = b;
            }
        }
        let count = if r + 1 == num_recs {
            payload
                .iter()
                .rposition(|&b| b != b' ')
                .map_or(1, |i| (i + 1) as u8)
        } else {
            6
        };
        out.push(Event::pack_ext(payload, count));
    }
    out
}

/// Pack Score Lyric extension records (`params` + text records) using NOTATOR.FTN's
/// native 99-char rule (`F:0x4346..0x4688`): max 99 encoded bytes, no 80-char space-pad,
/// carrying uncleared struct tail bytes across consecutive records matching FTN's unpack buffer.
pub fn lyric_ftn_records(text: &str, init_y: u8) -> Vec<Record> {
    let Some(enc) = crate::options::encode_score_text_7bit(text) else {
        return Vec::new();
    };
    let len = enc.len().min(MAX_LYRIC_FTN);
    let mut struct_buf = [0x40u8, init_y, 0, 0, 0, 0];
    let mut out = Vec::with_capacity(1 + len.div_ceil(6));
    out.push(Event::pack_ext(struct_buf, 2));
    if len == 0 {
        return out;
    }
    let mut i = 0;
    while i < len {
        let end = (i + 6).min(len);
        let chunk = &enc[i..end];
        let count = chunk.len() as u8;
        struct_buf[..chunk.len()].copy_from_slice(chunk);
        out.push(Event::pack_ext(struct_buf, count));
        i = end;
    }
    out
}

/// Insert a Score Lyric using NOTATOR.FTN's native 99-char packing (`F:0x4566..0x4688`),
/// placing the lyric before events at the exact same file tick.
pub fn insert_lyric_ftn(
    img: &mut SonImage,
    slot: u16,
    file_tick: i32,
    y_offset: i8,
    font_style: u8,
    text: &str,
) -> Option<usize> {
    let enc = crate::options::encode_score_text_7bit(text)?;
    if enc.is_empty() || enc.len() > MAX_LYRIC_FTN || font_style > 15 {
        return None;
    }
    let scale = i64::from(img.ticks_per_quarter() / 192);
    let raw_tick = i64::from(file_tick) * scale;
    let position = crate::edit::score_position(raw_tick, 0, 0)?;
    let (_, ry) = crate::score_layout::signed_to_score_offset(0, y_offset);
    let mut ev = Event::new(7, LYRICS, position, 0, font_style, 0x10);
    ev.ext = lyric_ftn_records(text, ry);
    let target = crate::edit::source_slot(img, slot)?;
    crate::edit::with_track_undo(img, target, |img, s| insert_event(img.track_mut(s)?, ev))
}

fn to_position(img: &SonImage, tick: u32) -> u32 {
    let scale = img.ticks_per_quarter() / 192;
    tick.saturating_mul(scale).saturating_add(TICK_ORIGIN).min(0xF_FFF0)
}

fn params(x: u8, y: u8, rest: [u8; 4], count: u8) -> Record {
    Event::pack_ext([x, y, rest[0], rest[1], rest[2], rest[3]], count)
}

/// Build a symbol event; None for subtypes or values that cannot be made.
pub fn build_symbol(img: &SonImage, s: &NewSymbol) -> Option<Event> {
    if s.fingering.is_some() && s.subtype != GUITAR_CHORD {
        return None;
    }
    let tick = i64::from(s.tick) * i64::from(img.ticks_per_quarter() / 192);
    let position = crate::edit::score_position(tick, 0, 0)?;
    // Most marks borrow channel bit 3 for data2 (F:1d744). Text and
    // lyrics pass all four bits to the printer as a single style index.
    let mut ch = s.channel & 7;
    if s.value > 0x7F {
        ch |= 8;
    }
    if matches!(s.subtype, TEXT | LYRICS) {
        if s.font_style > 15 || s.text_position > 4 || (s.subtype != TEXT && s.text_position != 0) {
            return None;
        }
        // Accept the older packed channel/value input when no style
        // is specified. A selected style supersedes both parts.
        if s.font_style != 0 {
            ch = s.font_style;
        }
    }
    let mut ev = Event::new(7, s.subtype, position, s.value & 0x7F, ch, 0x10);
    let text = match (s.subtype, s.text.as_deref()) {
        (CHORD | GUITAR_CHORD, Some(t)) if !t.trim().is_empty() => chord_text(t),
        (_, t) => t.unwrap_or("").to_string(),
    };
    let text = text.as_str();
    let none = [0u8; 4];
    let (rx, ry) = crate::score_layout::signed_to_score_offset(s.x_offset, s.y_offset);
    let (rx2, ry2) = crate::score_layout::signed_to_score_offset(s.x2_offset, s.y2_offset);
    match s.subtype {
        TEXT | CHORD | LYRICS => {
            if !valid_text(text) || text.trim().is_empty() {
                return None;
            }
            if s.subtype == CHORD && (s.value > 0x1F || s.value & 15 > 11) {
                return None;
            }
            if s.subtype == TEXT && s.text_position != 0 {
                ev.ext.push(params(rx, ry, [s.text_position, 0, 0, 0], 3));
            } else {
                ev.ext.push(params(rx, ry, none, 2));
            }
            ev.ext.extend(text_records(text));
        }
        GUITAR_CHORD => {
            if s.value > 31 || s.value & 15 > 11 || !valid_text(text) {
                return None;
            }
            ev.ext.push(params(rx, ry, none, 5));
            write_fingering(&mut ev, s.fingering.unwrap_or_default())?;
            ev.ext.extend(text_records(text));
        }
        DYNAMICS | SEGNO | TRILL | ACCENT | ARPEGGIO => ev.ext.push(params(rx, ry, none, 2)),
        GRAPHIC_TEMPO => ev.ext.push(params(rx, ry, [s.kind, 0, 0, 0], 3)),
        GRAPHIC_NOTE => ev.ext.push(params(0, 0x50, [0, 0x14, 0, 0x35], 6)),
        REPEAT => {
            repeat_copy(&mut ev, 0xC0);
        }
        REPEAT_BAR
        | MULTI_REST
        | SPACING_LEFT
        | SPACING_RIGHT
        | SPACING_BOTH
        | CLEF_UPPER
        | CLEF_LOWER
        | KEY_UPPER
        | KEY_LOWER
        | FORMAT_PART
        | FORMAT_SCORE => {}
        SLUR | LINE => {
            let len = s.length_ticks.saturating_mul(img.ticks_per_quarter() / 192);
            // C:0x282a4..0x282f6: P_USER 65 kinds 0..=7 (0=Crescendo, 1=Decrescendo,
            // 2=Line, 3=Repeat Ending, 4/5=Arrow, 6/7=Line).
            if len == 0 || len > 0xFFFF || (s.subtype == LINE && s.kind > 7) {
                return None;
            }
            let last = if s.subtype == LINE { s.kind } else { ry2 };
            let [hi, lo] = (len as u16).to_be_bytes();
            ev.ext.push(Event::pack_ext([rx, ry, hi, lo, rx2, last], 7));
            if s.subtype == LINE && s.kind == LINE_REPEAT_ENDING && !text.trim().is_empty() {
                if !valid_text(text) {
                    return None;
                }
                ev.ext.extend(text_records(text));
            }
        }
        _ => return None,
    }
    if let Some(code) = s.spelling {
        write_spelling(&mut ev, code)?;
    }
    Some(ev)
}

fn repeat_copy(ev: &mut Event, marker: u8) {
    let mut copy = ev.lead;
    copy[0] |= marker;
    if ev.ext.is_empty() {
        ev.ext.push(copy);
    } else {
        ev.ext[0] = copy;
    }
}

/// Insert a symbol into a track. Lyrics go before the events at the same
/// position (the score's lyric entry does not sort); every other symbol
/// goes after them and the track is kept in the engine's order. Returns
/// the event's index.
pub fn insert_symbol(img: &mut SonImage, slot: u16, s: &NewSymbol) -> Option<usize> {
    let ev = build_symbol(img, s)?;
    insert_event(img.track_mut(slot)?, ev)
}

pub(crate) fn insert_event(t: &mut TrackBlock, ev: Event) -> Option<usize> {
    if ev.data1() == LYRICS {
        let at = t.events.iter().position(|e| e.position() >= ev.position()).unwrap_or(t.events.len());
        t.events.insert(at, ev);
        return Some(at);
    }
    Some(t.insert_event(ev))
}

/// Replace the text of a Text, Chord or Lyrics symbol, or the label of a
/// Repeat Ending. The parameter or geometry record stays; an empty text
/// deletes the symbol. Repeat endings and guitar grids lose only the label.
pub fn set_symbol_text(img: &mut SonImage, slot: u16, index: usize, text: &str) -> bool {
    if !valid_text(text) {
        return false;
    }
    let Some(t) = img.track_mut(slot) else { return false };
    let Some(ev) = t.events.get_mut(index) else { return false };
    let label = ev.data1() == LINE && ev.ext.first().is_some_and(|r| r[5] & 7 == LINE_REPEAT_ENDING);
    let grid = ev.data1() == GUITAR_CHORD;
    if ev.status() != 7 || !(matches!(ev.data1(), TEXT | CHORD | LYRICS) || label || grid) || ev.ext.is_empty() {
        return false;
    }
    let records = if (ev.data1() == CHORD || grid) && !text.trim().is_empty() {
        let chord = chord_text(text);
        if !valid_text(&chord) {
            return false;
        }
        text_records(&chord)
    } else {
        text_records(text)
    };
    if records.is_empty() && !label && !grid {
        t.events.remove(index);
        return true;
    }
    ev.ext.truncate(1);
    ev.ext.extend(records);
    true
}

/// Change a symbol's value (lead data2): glyph variant, chord root (low
/// nibble; bit 4 is kept), text size, curvature or height.
pub fn set_symbol_value(img: &mut SonImage, slot: u16, index: usize, value: u8) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    let Some(ev) = t.events.get_mut(index) else { return false };
    if !is_symbol(ev) {
        return false;
    }
    let value = if matches!(ev.data1(), CHORD | GUITAR_CHORD) {
        if value > 11 {
            return false;
        }
        (ev.data2() & 0x10) | value
    } else {
        value
    };
    ev.set_data2(value & 0x7F);
    if !matches!(ev.data1(), TEXT | LYRICS) {
        ev.set_channel((ev.channel() & 7) | ((value >> 7) << 3));
    }
    if ev.data1() == REPEAT {
        let marker = ev.ext.first().map_or(0xC0, |r| r[0] & 0xC0);
        repeat_copy(ev, marker);
    }
    true
}

/// The full value. The text pen uses the channel exclusively for style.
pub fn symbol_value(ev: &Event) -> u8 {
    if matches!(ev.data1(), TEXT | LYRICS) {
        ev.data2()
    } else {
        ev.data2() | ((ev.channel() & 8) << 4)
    }
}

pub fn text_position(ev: &Event) -> u8 {
    if ev.data1() != TEXT || ev.ext.is_empty() {
        return 0;
    }
    let position = ev.ext_payload(0).0[2];
    if position > 4 { position & 3 } else { position }
}

/// Move a symbol to another position: taken out and put back with the
/// insertion rule of [`insert_symbol`].
pub fn move_symbol(img: &mut SonImage, slot: u16, index: usize, tick: u32) -> Option<usize> {
    let position = to_position(img, tick);
    let t = img.track_mut(slot)?;
    if !t.events.get(index).is_some_and(is_symbol) {
        return None;
    }
    let mut ev = t.events.remove(index);
    ev.set_position(position);
    if ev.data1() == REPEAT {
        repeat_copy(&mut ev, 0x80);
    }
    insert_event(t, ev)
}

/// Delete a score symbol.
pub fn delete_symbol(img: &mut SonImage, slot: u16, index: usize) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    if !t.events.get(index).is_some_and(is_symbol) {
        return false;
    }
    t.events.remove(index);
    true
}

/// True if a `P_USER` subtype stores `0x40`-biased graphic `(x, y)` offsets in `ext[0]` bytes `0..=1`.
pub fn has_xy_offset(subtype: u8) -> bool {
    matches!(
        subtype,
        GUITAR_CHORD
            | CHORD
            | TEXT
            | LYRICS
            | DYNAMICS
            | SEGNO
            | SLUR
            | LINE
            | TRILL
            | ACCENT
            | ARPEGGIO
            | GRAPHIC_TEMPO
    )
}

/// Read the signed graphic `(x_offset, y_offset)` (`-64..=+63`) of a symbol event.
pub fn symbol_offset(ev: &Event) -> Option<(i8, i8)> {
    if !is_symbol(ev) || !has_xy_offset(ev.data1()) || ev.ext.is_empty() {
        return None;
    }
    let (p, _) = ev.ext_payload(0);
    Some(crate::score_layout::score_offset_to_signed(p[0], p[1]))
}

/// Update a symbol's graphic `(x_offset, y_offset)` (`-64..=+63`, biased by `0x40`),
/// preserving all other parameter/geometry bytes and extension count losslessly.
pub fn set_symbol_offset(img: &mut SonImage, slot: u16, index: usize, x_offset: i8, y_offset: i8) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    let Some(ev) = t.events.get_mut(index) else { return false };
    if !is_symbol(ev) || ev.ext.is_empty() {
        return false;
    }
    if ev.data1() == GRAPHIC_NOTE {
        let (mut p, count) = ev.ext_payload(0);
        let (_, ry) = crate::score_layout::signed_to_score_offset(0, y_offset);
        p[1] = ry;
        ev.ext[0] = Event::pack_ext(p, count);
        return true;
    }
    if !has_xy_offset(ev.data1()) {
        return false;
    }
    let (mut p, count) = ev.ext_payload(0);
    let (rx, ry) = crate::score_layout::signed_to_score_offset(x_offset, y_offset);
    p[0] = rx;
    p[1] = ry;
    ev.ext[0] = Event::pack_ext(p, count);
    true
}

/// F:24558..24564. Chord roots and suffixes use the global styles.
pub fn set_symbol_font_style(img: &mut SonImage, slot: u16, index: usize, font_style: u8) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    let Some(ev) = t.events.get_mut(index) else { return false };
    if ev.status() != 7 || !matches!(ev.data1(), TEXT | LYRICS) || ev.ext.is_empty() || font_style > 15 {
        return false;
    }
    ev.set_channel(font_style);
    true
}

/// Place a palette mark at a displayed position, using the same loop and
/// delay inversion as note entry. Global barlines live on the signature track.
pub fn place_symbol(img: &mut SonImage, slot: u16, s: &NewSymbol) -> Option<usize> {
    place_notation_symbol(img, slot, s, false)
}

/// Written mode and page format marks use the stored tick directly.
pub fn place_notation_symbol(
    img: &mut SonImage, slot: u16, s: &NewSymbol, written: bool,
) -> Option<usize> {
    let mut ev = build_symbol(img, s)?;
    let tick = i64::from(s.tick) * i64::from(img.ticks_per_quarter() / 192);
    let target = if s.subtype == REPEAT {
        SLOT_SIGNATURE
    } else {
        let src = crate::edit::source_slot(img, slot)?;
        if !written && !matches!(s.subtype, FORMAT_PART | FORMAT_SCORE) {
            let cycle = crate::view::file_loop_ticks(img.track(src)?);
            let delay = img.track(slot)?.params().delay;
            ev.set_position(crate::edit::score_position(tick, delay, cycle)?);
        }
        src
    };
    if s.subtype == REPEAT {
        repeat_copy(&mut ev, 0xC0);
        return crate::edit::with_signature_undo(img, |img, slot| insert_event(img.track_mut(slot)?, ev));
    }
    crate::edit::with_track_undo(img, target, |img, slot| insert_event(img.track_mut(slot)?, ev))
}

/// Edit only the fields selected in the inspector. Guard the source index
/// with the original position and value so sorting cannot target a new mark.
#[derive(Clone, Debug, Default)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SymbolEdit {
    pub index: usize,
    pub subtype: u8,
    pub original_file_tick: i32,
    pub original_value: u8,
    /// Reject a stale click if a collaborator changed a chord or string.
    pub original_spelling: Option<u8>,
    pub spelling: Option<u8>,
    pub original_fingering: Option<Fingering>,
    pub fingering: Option<Fingering>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub global: bool,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub delete: bool,
    pub file_tick: Option<i32>,
    pub length_file_ticks: Option<u16>,
    pub channel: Option<u8>,
    pub value: Option<u8>,
    pub text: Option<String>,
    pub font_style: Option<u8>,
    pub original_font_style: Option<u8>,
    pub text_position: Option<u8>,
    pub original_text_position: Option<u8>,
    pub offset: Option<(i8, i8)>,
    pub end_offset: Option<(i8, i8)>,
    pub kind: Option<u8>,
}

/// Return the event's new index. A failed edit leaves both the source
/// and its undo snapshot unchanged, including on a linked track.
pub fn edit_symbol(img: &mut SonImage, slot: u16, change: &SymbolEdit) -> Option<usize> {
    let target = if change.global {
        (change.subtype == REPEAT).then_some(SLOT_SIGNATURE)?
    } else {
        crate::edit::source_slot(img, slot)?
    };
    crate::edit::with_track_undo(img, target, |img, slot| {
        let index = change.index;
        let ev = img.track(slot)?.events.get(index)?;
        if !is_symbol(ev)
            || ev.data1() != change.subtype
            || ev.position() as i32 - TICK_ORIGIN as i32 != change.original_file_tick
            || symbol_value(ev) != change.original_value
            || change.original_font_style.is_some_and(|old| ev.channel() != old)
            || change.original_text_position.is_some_and(|old| text_position(ev) != old)
            || change.original_spelling.is_some_and(|old| chord_spelling(ev) != Some(old))
            || change.original_fingering.is_some_and(|old| fingering(ev) != Some(old))
        {
            return None;
        }
        if change.delete {
            return delete_symbol(img, slot, index).then_some(index);
        }
        if let Some((x, y)) = change.offset {
            if !(-64..=63).contains(&x) || !(-64..=63).contains(&y)
                || !set_symbol_offset(img, slot, index, x, y)
            {
                return None;
            }
        }
        if let Some(font) = change.font_style {
            if font > 15 || !set_symbol_font_style(img, slot, index, font) {
                return None;
            }
        }
        let ev = img.track_mut(slot)?.events.get_mut(index)?;
        if let Some(position) = change.text_position {
            if ev.data1() != TEXT || ev.ext.is_empty() || position > 4 {
                return None;
            }
            // F:24540 reads the byte directly even with extension count 2.
            // Keep the original count and the other extension bytes.
            ev.ext[0][2] = position;
        }
        if let Some(code) = change.spelling {
            write_spelling(ev, code)?;
        }
        if let Some(strings) = change.fingering {
            write_fingering(ev, strings)?;
        }
        if let Some(ch) = change.channel {
            if ch > 7 || change.global || matches!(ev.data1(), TEXT | LYRICS) {
                return None;
            }
            ev.set_channel((ev.channel() & 8) | ch);
        }
        if let Some(value) = change.value {
            if matches!(change.subtype, CHORD | GUITAR_CHORD) && (value > 31 || value & 15 > 11) {
                return None;
            }
            ev.set_data2(value & 127);
            if !matches!(ev.data1(), TEXT | LYRICS) {
                ev.set_channel((ev.channel() & 7) | ((value >> 7) << 3));
            }
            if change.subtype == REPEAT {
                let marker = ev.ext.first().map_or(0xC0, |r| r[0] & 0xC0);
                repeat_copy(ev, marker);
            }
        }
        if change.length_file_ticks.is_some() || change.end_offset.is_some() || change.kind.is_some() {
            if ev.ext.is_empty() {
                return None;
            }
            let (mut p, count) = ev.ext_payload(0);
            if let Some(len) = change.length_file_ticks {
                if len == 0 || !matches!(change.subtype, SLUR | LINE) {
                    return None;
                }
                [p[2], p[3]] = len.to_be_bytes();
            }
            if let Some((x, y)) = change.end_offset {
                if !matches!(change.subtype, SLUR | LINE)
                    || !(-64..=63).contains(&x) || !(-64..=63).contains(&y)
                {
                    return None;
                }
                let (rx, ry) = crate::score_layout::signed_to_score_offset(x, y);
                p[4] = rx;
                if change.subtype == SLUR {
                    p[5] = ry;
                }
            }
            if let Some(kind) = change.kind {
                match change.subtype {
                    GRAPHIC_TEMPO if kind <= 7 => p[2] = kind,
                    GRAPHIC_NOTE if kind <= 127 => p[4] = kind,
                    LINE if kind <= 7 => {
                        if p[5] & 7 == LINE_REPEAT_ENDING && kind != LINE_REPEAT_ENDING {
                            ev.ext.truncate(1);
                        }
                        p[5] = (p[5] & !7) | kind;
                    }
                    _ => return None,
                }
            }
            ev.ext[0] = Event::pack_ext(p, count);
        }
        if let Some(text) = &change.text {
            if (text.trim().is_empty() && !matches!(change.subtype, LINE | GUITAR_CHORD))
                || !set_symbol_text(img, slot, index, text) {
                return None;
            }
        }
        if let Some(tick) = change.file_tick.filter(|t| *t != change.original_file_tick) {
            let position = TICK_ORIGIN.checked_add_signed(tick)?;
            if position > 0xF_FFFE {
                return None;
            }
            let t = img.track_mut(slot)?;
            let mut ev = t.events.remove(index);
            ev.set_position(position);
            if ev.data1() == REPEAT {
                repeat_copy(&mut ev, 0x80);
            }
            return insert_event(t, ev);
        }
        Some(index)
    })
}
