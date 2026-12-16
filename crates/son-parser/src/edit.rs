//! Editing operations beyond notes: the event list, track loops and copies,
//! the arrangement, and the song's transport settings.
//!
//! Every operation changes only the bytes it has to. New records are written
//! with the byte patterns the program itself writes (taken from the corpus).

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

use crate::image::*;
use crate::song::{signature_code, ArrangeEntry, BEAT_TICKS, P_SIG_DENOMINATOR, P_SIG_NUMERATOR};
use crate::view::{to_raw_position, to_view_tick};

// ── Event list ──────────────────────────────────────────────────────────

/// One event of a track as the event editor shows it.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct EventInfo {
    /// Index in the track's event list; valid until the next edit.
    pub index: usize,
    /// View tick (192 per quarter note, 0 = bar 1).
    pub tick: u32,
    /// Exact signed source position. Negative values precede bar one.
    pub file_tick: i32,
    pub partner: Option<usize>,
    /// Absolute tempo in 1/10000 BPM, signed relative BPM, or command value.
    pub command_value: Option<i32>,
    pub movable: bool,
    /// This P_FLAG can be positioned independently in E.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "std::ops::Not::not"))]
    pub loop_marker: bool,
    /// Status nibble: 8 note off, 9 note, 0xA poly pressure, 0xB control,
    /// 0xC program, 0xD channel pressure, 0xE pitch wheel, 0xF SysEx,
    /// 7 P_USER (pseudo event), 4 P_FLAG (loop marker).
    pub status: u8,
    /// Human-readable kind, e.g. "Note", "Control", "Text", "abs. Tempo".
    pub kind: String,
    pub data1: u8,
    pub data2: u8,
    pub channel: u8,
    /// Number of extension records (text, SysEx bytes, symbol geometry).
    pub ext_records: usize,
    /// Text carried by a text-like pseudo event.
    pub text: Option<String>,
    /// Attached event comment, separate from score text.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub comment: Option<String>,
    /// False for events whose fields must not be edited through
    /// [`update_event`] (loop markers and events with undecoded extensions).
    pub editable: bool,
    /// True for note-ons and note-offs. Notes are pairs, so the event list
    /// only changes a note-on's velocity; the rest is the note editor's job.
    pub note: bool,
}

pub(crate) fn p_user_name(subtype: u8) -> &'static str {
    match subtype {
        1 => "abs. Tempo",
        2 => "rel. Tempo",
        3 => "Mute Track",
        4 => "Demute Track",
        5 => "RMG Fader 1",
        6 => "RMG Fader 2",
        7 => "RMG Fader 3",
        8 => "RMG Fader 4",
        9 => "RMG Knob 1",
        10 => "RMG Knob 2",
        11 => "RMG Knob 3",
        12 => "RMG Knob 4",
        16 => "HD-Volume",
        17 => "HD-Prepare",
        18 => "HD-Start",
        19 => "HD-Stop",
        20 => "Load Song",
        21 => "HuTouch Click",
        22 => "HuTouch HIGH",
        23 => "HuTouch LOW",
        24 => "Unitor Parallel",
        25 => "Switch DIN",
        31 => "Pattern Switch C",
        32 => "Pattern Switch D",
        33 => "Pattern Switch A",
        34 => "Pattern Switch B",
        50 => "Song Select",
        55 => "Signature",
        56 => "Repeat",
        58 => "Guitar Chord",
        59 => "Chord",
        60 => "Text",
        61 => "Lyrics",
        62 => "Dynamics",
        63 => "Segno",
        64 => "Slur",
        65 => "Line",
        66 => "Trill",
        67 => "Accent",
        68 => "repeat Bar",
        69 => "mult. Rest",
        70 => "Spacing left",
        71 => "Spacing right",
        72 => "Spacing both",
        73 => "Arpeggio",
        74 => "Graphic Tempo",
        75 => "Graphic Note",
        80 => "upper Clef",
        81 => "lower Clef",
        82 => "upper Key",
        83 => "lower Key",
        84 => "Format Part",
        85 => "Format Score",
        100 => "Midi-Message",
        101 => "Switch MClock",
        120 => "ignore Bytes",
        122 => "CopyEvntToRec",
        125 => "Wait",
        126 => "E&WaitBytes&E",
        127 => "Wait Bytes",
        _ => "P_USER",
    }
}

pub(crate) fn kind_name(ev: &Event) -> String {
    match ev.status() {
        8 => "Note Off".into(),
        9 if ev.data2() == 0 => "Note Off".into(),
        9 => "Note".into(),
        0xA => "Poly Pressure".into(),
        0xB => "Control".into(),
        0xC => "Program".into(),
        0xD => "Channel Pressure".into(),
        0xE => "Pitch Wheel".into(),
        0xF => "SysEx".into(),
        7 => p_user_name(ev.data1()).into(),
        4 => "Track Loop".into(),
        6 => "P_LEVEL".into(),
        3 => "P_PATT".into(),
        s => format!("status {s}"),
    }
}

/// Text of a Text/Lyrics/Chord pseudo event: the records after the first
/// extension hold up to six characters each (`C:0x27ed4` + `C:0x27e40`:
/// 14-entry `0x4478c` table plus `[0x0A, lo]` escapes for Atari ST `0x80..=0xFF`).
pub(crate) fn event_text(ev: &Event) -> Option<String> {
    let label = ev.data1() == 65 && ev.ext.first().is_some_and(|r| r[5] & 7 == 3);
    if ev.status() != 7 || !(matches!(ev.data1(), 58..=61) || label) || ev.ext.len() < 2 {
        return None;
    }
    Some(extension_text(ev))
}

/// E stores a neutral two-byte attribute field on plain MIDI messages,
/// followed by the same packed Atari text records as score labels. A note
/// can already have its own notation in the first record.
pub(crate) fn comment_layout(ev: &Event) -> bool {
    if !matches!(ev.status(), 8..=14) || ev.ext.len() > 15 {
        return false;
    }
    if !ev.ext.is_empty() {
        let (data, count) = ev.ext_payload(0);
        if !(2..=6).contains(&count) || (ev.status() > 9 && data != [0; 6]) {
            return false;
        }
    }
    (1..ev.ext.len()).all(|i| {
        let (bytes, n) = ev.ext_payload(i);
        let last = i + 1 == ev.ext.len();
        (1..=6).contains(&n) && (last || n == 6)
            && (i - 1) * 6 + n as usize <= 80
            && bytes[2] < 128 && bytes[3] < 128
    })
}

pub(crate) fn event_comment(ev: &Event) -> Option<String> {
    (ev.ext.len() > 1 && comment_layout(ev)).then(|| extension_text(ev))
}

fn extension_text(ev: &Event) -> String {
    let mut raw = Vec::with_capacity((ev.ext.len() - 1) * 6);
    let mut trailing_after_count: Option<u8> = None;
    for i in 1..ev.ext.len() {
        let (payload, count) = ev.ext_payload(i);
        let n = if count == 0 || count > 6 { 6 } else { count as usize };
        raw.extend_from_slice(&payload[..n]);
        if i + 1 == ev.ext.len() && n < 6 {
            trailing_after_count = Some(payload[n]);
        }
    }
    // C:0x21782 copies all 6 bytes of the final record into the unpack buffer
    // before advancing D4 by `count`, so when the last encoded char is `'á'`
    // (`[0x0A, 0x20]`, stored with `count` stopping on `0x0A`), `C:0x27e40`
    // reads `payload[n]` (`0x20`) immediately past `count` to decode `0xA0`.
    let trailing_esc = raw.iter().rev().take_while(|&&b| (b & 0x7F) == 0x0A).count();
    if trailing_esc % 2 == 1 {
        if let Some(next_b) = trailing_after_count {
            raw.push(next_b);
        }
    }
    let s = crate::options::decode_score_text_7bit(&raw);
    s.trim_end().to_string()
}

/// Decode an 8-character Atari filename stored across continuation records (`+6`/`+12`) of
/// `P_USER 18` (`HD - Start`) or `P_USER 20` (`Load Song`) (`C:0x1b256`, `C:0x2836a`).
pub fn decode_puser_filename(ev: &Event) -> Option<String> {
    if ev.status() != 7 || !matches!(ev.data1(), 18 | 20) || ev.ext.is_empty() {
        return None;
    }
    let mut raw = Vec::with_capacity(ev.ext.len() * 6);
    for i in 0..ev.ext.len() {
        let (payload, count) = ev.ext_payload(i);
        let n = if count == 0 || count > 6 { 6 } else { count as usize };
        for &b in &payload[..n] {
            if b == 0 {
                let s = crate::options::decode_atari_st(&raw).trim_end().to_string();
                return (!s.is_empty()).then_some(s);
            }
            raw.push(b);
        }
    }
    let s = crate::options::decode_atari_st(&raw).trim_end().to_string();
    (!s.is_empty()).then_some(s)
}

/// Human-readable Notator SL 3.21 description for extended `P_USER` subtypes
/// (`16..=20`, `24..=25`, `31..=34`, `56`).
pub fn puser_subtype_description(subtype: u8, data2: u8) -> Option<String> {
    Some(match subtype {
        16 => format!("HD-Volume {data2}"),
        17 => format!("HD-Prepare {data2}"),
        18 => format!("HD-Start {data2}"),
        19 => format!("HD-Stop {data2}"),
        20 => format!("Load Song {data2}"),
        24 => format!("Unitor 6-bit parallel strobe ({data2:#04x})"),
        25 => format!(
            "Switch DIN Sync Run/Stop ({})",
            if data2 != 0 { "ON" } else { "OFF" }
        ),
        31..=34 => {
            let col = ['A', 'B', 'C', 'D'][((subtype - 21) & 3) as usize];
            if data2 == 0 {
                format!("Pattern Switch Col {col} -> Stop")
            } else {
                format!("Pattern Switch Col {col} -> Pat {data2}")
            }
        }
        56 => format!(
            "Repeat ({} bar mark, notation-only)",
            if data2 <= 1 { "single" } else { "multi" }
        ),
        _ => return None,
    })
}

/// All events of a track block, in file order.
pub fn event_list(img: &SonImage, slot: u16) -> Vec<EventInfo> {
    let Some(t) = img.track(slot) else { return Vec::new() };
    track_events(img, t)
}

pub(crate) fn track_events(img: &SonImage, t: &TrackBlock) -> Vec<EventInfo> {
    let links = crate::event_editor::partners(t);
    t.events
        .iter()
        .enumerate()
        .map(|(index, ev)| EventInfo {
            index,
            tick: to_view_tick(img, ev.position()),
            file_tick: ev.position() as i32 - TICK_ORIGIN as i32,
            partner: links[index],
            command_value: crate::event_editor::command_value(ev),
            movable: crate::event_editor::movable(ev),
            loop_marker: is_loop_marker(ev),
            status: ev.status(),
            kind: kind_name(ev),
            data1: ev.data1(),
            data2: ev.data2(),
            channel: ev.channel(),
            ext_records: ev.ext.len(),
            text: event_text(ev),
            comment: event_comment(ev),
            editable: ev.status() >= 8 || (ev.status() == 7 && ev.ext.is_empty()),
            note: matches!(ev.status(), 8 | 9),
        })
        .collect()
}

/// Fields of an event to change; `None` leaves a field alone.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase", default))]
pub struct EventChange {
    pub tick: Option<u32>,
    pub data1: Option<u8>,
    pub data2: Option<u8>,
    pub channel: Option<u8>,
}

/// Change fields of one event. Extension records, the quantize memory and
/// every other bit of the record are kept. Returns the event's new index
/// (it moves when its tick changes), or `None` if it cannot be edited.
pub fn update_event(img: &mut SonImage, slot: u16, index: usize, change: EventChange) -> Option<usize> {
    let position = change.tick.map(|t| to_raw_position(img, t));
    let t = img.track_mut(slot)?;
    let ev = t.events.get(index)?;
    if ev.status() < 7 {
        return None; // loop marker and friends have their own operations
    }
    let mut ev = ev.clone();
    if matches!(ev.status(), 8 | 9) {
        // A note is a pair of events: only a note-on's velocity may change
        // here, and never to 0, which would make it a note-off.
        if change.tick.is_some() || change.data1.is_some() || change.channel.is_some() || !ev.is_note_on() {
            return None;
        }
        if let Some(v) = change.data2 {
            ev.set_data2(v.clamp(1, 127));
        }
        t.events[index] = ev;
        return Some(index);
    }
    if let Some(v) = change.data1 {
        ev.set_data1(v);
    }
    if let Some(v) = change.data2 {
        ev.set_data2(v);
    }
    if let Some(v) = change.channel {
        ev.set_channel(v);
    }
    match position {
        Some(p) if p != ev.position() => {
            ev.set_position(p);
            t.events.remove(index);
            Some(t.insert_event(ev))
        }
        _ => {
            t.events[index] = ev;
            Some(index)
        }
    }
}

/// Insert a plain event (status 7 or 0xA-0xE, no extension records; notes
/// are inserted as pairs by the note editor) the way the
/// program's event editor does. Returns its index.
pub fn insert_event(
    img: &mut SonImage,
    slot: u16,
    status: u8,
    tick: u32,
    data1: u8,
    data2: u8,
    channel: u8,
) -> Option<usize> {
    if !(status == 7 || (0xA..=0xE).contains(&status)) {
        return None;
    }
    let position = to_raw_position(img, tick);
    let t = img.track_mut(slot)?;
    Some(t.insert_event(Event::new(status, data1, position, data2, channel, 0x10)))
}

/// Delete one event with its extension records.
pub fn delete_event(img: &mut SonImage, slot: u16, index: usize) -> bool {
    match img.track_mut(slot) {
        Some(t) if index < t.events.len() && !matches!(t.events[index].status(), 4 | 8 | 9) => {
            t.events.remove(index);
            true
        }
        _ => false,
    }
}

/// Commit only a successful, changed single-block operation to the original
/// undo slot. The closure may only edit the contents of the specified track.
/// Failed validation restores the block and leaves the previous undo intact.
pub(crate) fn with_track_undo<T>(
    img: &mut SonImage,
    slot: u16,
    apply: impl FnOnce(&mut SonImage, u16) -> Option<T>,
) -> Option<T> {
    let before = img.track(slot)?.clone();
    let result = apply(img, slot);
    let track = img.track_mut(slot)?;
    if *track != before {
        let after = std::mem::replace(track, before);
        if result.is_some() {
            crate::functions::commit_track_unmarked(img, slot, after);
        }
    }
    result
}

/// As above, permitting the first note or controller to create a track.
/// A failed insertion also restores the original (possibly vintage) sentinel.
pub(crate) fn with_optional_track<T>(
    img: &mut SonImage,
    slot: u16,
    apply: impl FnOnce(&mut SonImage, u16) -> Option<T>,
) -> Option<T> {
    if img.block_index(slot).is_some() {
        return with_track_undo(img, slot, apply);
    }
    let sentinel = img.block_index(SLOT_SENTINEL)?;
    let before = img.blocks[sentinel].clone();
    if !img.create_track(slot) {
        return None;
    }
    let result = apply(img, slot);
    if result.is_some() {
        img.delete_block(SLOT_UNDO);
        img.set_param_u16(0x24, slot);
    } else {
        img.blocks.pop();
        img.blocks[sentinel] = before;
    }
    result
}

/// An untouched song has no signature block. Materialize its implicit
/// opening meter for the first repeat or subsequent meter change. Undo
/// must then remove the whole block, leaving the header meter alone.
pub(crate) fn with_signature_undo<T>(
    img: &mut SonImage,
    apply: impl FnOnce(&mut SonImage, u16) -> Option<T>,
) -> Option<T> {
    if img.track(SLOT_SIGNATURE).is_some() {
        return with_track_undo(img, SLOT_SIGNATURE, apply);
    }
    let n = img.param_u16(P_SIG_NUMERATOR);
    let d = img.param_u16(P_SIG_DENOMINATOR);
    let len = BEAT_TICKS.get(usize::from(d))? * (img.ticks_per_quarter() / 192) * u32::from(n);
    if !(1..=99).contains(&n) || !img.create_track(SLOT_SIGNATURE) {
        return None;
    }
    let opening = signature_event(TICK_ORIGIN % len, n as u8, d as u8, -((TICK_ORIGIN / len) as i16));
    img.track_mut(SLOT_SIGNATURE)?.events.push(opening);
    let result = apply(img, SLOT_SIGNATURE);
    if result.is_some() {
        img.delete_block(SLOT_UNDO);
        img.set_param_u16(0x24, SLOT_SIGNATURE);
    } else {
        img.delete_block(SLOT_SIGNATURE);
    }
    result
}

fn signature_event(position: u32, n: u8, d: u8, bar: i16) -> Event {
    let mut ev = Event::new(7, 55, position, n, d, 0x10);
    let mut entered = ev.lead;
    entered[0] |= 0x80;
    entered[4..6].copy_from_slice(&bar.to_be_bytes());
    ev.ext.push(entered);
    ev
}

/// Insert, change or remove a meter at a bar line after bar one. Re-snap
/// later signatures from their stored nominal positions. A collision is
/// rejected rather than dropping a subsequent change from the user’s song.
pub fn change_meter(img: &mut SonImage, tick: u32, numerator: u8, denominator: u16) -> bool {
    let Some(code) = signature_code(denominator) else { return false };
    let Some(pos) = tick.checked_mul(img.ticks_per_quarter() / 192).and_then(|t| t.checked_add(TICK_ORIGIN)) else { return false };
    if tick == 0 || numerator > 99 || pos > 0xF_FFFE {
        return false;
    }
    let signatures = img.signatures();
    let Some(current) = signatures.iter().rev().find(|s| s.tick <= tick) else { return false };
    if current.bar_ticks == 0 || (tick - current.tick) % current.bar_ticks != 0
        || (numerator == 0 && current.tick != tick) {
        return false;
    }
    with_signature_undo(img, |img, slot| {
        let track = img.track_mut(slot)?;
        let existing = track.events.iter().position(|e| is_signature(e) && e.position() == pos);
        if let Some(index) = existing {
            if numerator == 0 {
                track.events.remove(index);
            } else {
                let ev = &mut track.events[index];
                ev.set_data2(numerator);
                ev.set_channel(code as u8);
            }
        } else if numerator != 0 {
            track.insert_event(signature_event(pos, numerator, code as u8, 0));
        } else {
            return None;
        }
        let count = track.events.len();
        img.rebuild_signature_track();
        (img.track(slot)?.events.len() == count).then_some(())
    }).is_some()
}

/// Locate the actual owner of a linked note or symbol. Never redirect an
/// edit into a system slot, a dangling link or another ghost.
pub fn source_slot(img: &SonImage, slot: u16) -> Option<u16> {
    if slot < SLOT_FIRST_TRACK || slot as usize >= SLOT_COUNT {
        return None;
    }
    let ghost = img.track(slot)?.params().ghost_of;
    if ghost == 0 {
        return Some(slot);
    }
    if ghost < SLOT_FIRST_TRACK || img.track(ghost)?.params().ghost_of != 0 {
        return None;
    }
    Some(ghost)
}

/// Delete the actual note under the pointer. Reject stale indices so a
/// quantized, tied, repeated or ghost note cannot erase a nearby note.
pub fn delete_score_note(
    img: &mut SonImage,
    slot: u16,
    index: usize,
    tick: i32,
    key: u8,
) -> bool {
    let Some(src) = source_slot(img, slot) else { return false };
    let Some(track) = img.track(src) else { return false };
    let Some(ev) = track.events.get(index) else { return false };
    if !ev.is_note_on() || ev.data1() != key
        || crate::view::score_tick(img, ev.position()) != tick
    {
        return false;
    }
    let mut updated = track.clone();
    if !updated.delete_note(index) {
        return false;
    }
    crate::functions::commit_track_unmarked(img, src, updated);
    true
}

/// Add one visual score note. Invert the playback transforms only here, and
/// preserve untouched events (including odd file ticks and score attributes).
pub fn insert_score_note(
    img: &mut SonImage,
    slot: u16,
    note: crate::view::EditedNote,
    arrange_transpose: i8,
) -> bool {
    insert_voice_note(img, slot, note, arrange_transpose, None)
}

/// Score voices are independent of the forced MIDI output channel.
/// Keep the chosen source channel on the pair, including user rests.
pub fn insert_voice_note(
    img: &mut SonImage,
    slot: u16,
    note: crate::view::EditedNote,
    arrange_transpose: i8,
    voice: Option<u8>,
) -> bool {
    let (Ok(start), Ok(end)) = (i32::try_from(note.start), i32::try_from(note.end)) else {
        return false;
    };
    place_score_note(img, slot, ScoreNote {
        start, end, key: note.key, velocity: note.velocity, voice,
    }, arrange_transpose)
}

/// Unlike the transport, the score can address ticks preceding bar one.
#[derive(Clone, Copy, Debug)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub struct ScoreNote {
    pub start: i32,
    pub end: i32,
    pub key: u8,
    pub velocity: u8,
    pub voice: Option<u8>,
}

/// Undo the visible track's delay and fold only loop copies into the
/// first pass. Events before bar one are played a single time.
pub(crate) fn score_position(tick: i64, delay: i16, cycle: u32) -> Option<u32> {
    let local = tick - i64::from(delay);
    let offset = if cycle > 0 && local >= 0 { local % i64::from(cycle) } else { local };
    let position = i64::from(TICK_ORIGIN) + offset;
    (0..=0x000F_FFFE).contains(&position).then_some(position as u32)
}

pub fn place_score_note(img: &mut SonImage, slot: u16, note: ScoreNote, arrange_transpose: i8) -> bool {
    place_notation_note(img, slot, note, arrange_transpose, false)
}

/// In Written mode the score already shows the original note and tick.
/// An event beyond the loop marker must stay there, even if never sounded.
pub fn place_notation_note(
    img: &mut SonImage, slot: u16, note: ScoreNote, arrange_transpose: i8, written: bool,
) -> bool {
    if note.end <= note.start || note.key > 127 {
        return false;
    }
    let Some(src) = source_slot(img, slot) else { return false };
    let Some(track) = img.track(src) else { return false };
    let visible = img.track(slot).expect("checked by source_slot");
    let params = visible.params();
    let style = crate::score_layout::TrackStaffStyle::from_track(visible);
    let active = style.active_voices();
    let channel = if let Some(index) = note.voice.or(active.first().copied()) {
        if !active.contains(&index) {
            return false;
        }
        style.voices[usize::from(index)].channel
    } else {
        crate::view::effective_channel(track, ((src - SLOT_FIRST_TRACK) % 16) as u8)
    };
    let output = if params.channel == 0 { channel } else { (params.channel - 1) & 15 };
    let mask = img.param_u16(crate::song::P_ARR_TRANSPOSE_OFF + 4 * usize::from(params.port.min(5)));
    let arrangement = if mask & (1 << output) == 0 { arrange_transpose } else { 0 };
    // Both reserved pitches are user rests. Their velocity sets the
    // vertical position and they must remain silent under transposition.
    let key = match note.key {
        0 | 127 => note.key,
        // Drum mapping is a display transform. The score supplies the
        // selected raw drum key even if playback transposes this track.
        key if written || style.drum_staff => key,
        key => crate::view::shift_key(
            crate::view::shift_key(key, arrangement.wrapping_neg()),
            params.transpose.wrapping_neg(),
        ),
    };
    let scale = img.ticks_per_quarter() / crate::view::VIEW_TPQ;
    let cycle = if written { 0 } else { crate::view::file_loop_ticks(track) };
    let delay = if written { 0 } else { params.delay };
    let Some(start) = score_position(i64::from(note.start) * i64::from(scale), delay, cycle) else {
        return false;
    };
    let Some(length) = note.end.abs_diff(note.start).checked_mul(scale) else { return false };
    let Some(mut end) = start.checked_add(length) else { return false };
    if cycle != 0 {
        end = end.min(TICK_ORIGIN + cycle);
    }
    if start >= end || end > 0x000F_FFFE {
        return false;
    }
    let mut updated = track.clone();
    updated.insert_note(start, end - start, key, note.velocity, channel);
    crate::functions::commit_track_unmarked(img, src, updated);
    true
}

// ── Track loop, copy ────────────────────────────────────────────────────

pub(crate) fn is_loop_marker(ev: &Event) -> bool {
    ev.status() == 4 && ev.data1() == 0 && (ev.lead[5] >> 1) & 7 == 0
}

/// Set a track's loop length in quarter notes (0 = no loop). The header
/// field and the loop marker event are kept in step, as the program does.
pub fn set_track_loop(img: &mut SonImage, slot: u16, beats: u16) -> bool {
    let tpq = img.ticks_per_quarter();
    let Some(t) = img.track_mut(slot) else { return false };
    t.events.retain(|e| !is_loop_marker(e));
    t.header[0x12..0x14].copy_from_slice(&beats.to_be_bytes());
    if beats > 0 {
        let position = (TICK_ORIGIN + beats as u32 * tpq).min(0x000F_FFFE);
        t.insert_event(Event::new(4, 0, position, 0, 0, 0));
    }
    true
}

/// Copy a track block to a free slot.
pub fn copy_track(img: &mut SonImage, from: u16, to: u16) -> bool {
    if from == to || to < SLOT_FIRST_TRACK || img.block_index(to).is_some() {
        return false;
    }
    let Some(src) = img.track(from).cloned() else { return false };
    if !img.create_track(to) {
        return false;
    }
    let Some(dst) = img.track_mut(to) else { return false };
    dst.header = src.header;
    dst.events = src.events;
    true
}

// ── Arrangement ─────────────────────────────────────────────────────────

/// Write the decoded fields of an arrangement entry into its records,
/// leaving every bit that is not one of those fields as it was.
pub fn write_arrange_fields(ev: &mut Event, e: &ArrangeEntry) {
    ev.set_data1(e.pattern);
    ev.set_position(e.position);
    ev.set_data2((e.transpose as i16 + 0x3F).clamp(0, 0x7F) as u8);
    ev.set_channel(e.chain & 3);
    let Some([e1, e2, e3]) = ev.ext.get_mut(..3).and_then(|s| <&mut [Record; 3]>::try_from(s).ok()) else {
        return;
    };
    // ext1: upbeat in the low 20 bits of the long; the mute mask in bytes
    // 4-5 with mask bits 7 and 15 mirrored into byte 0 bits 0 and 1.
    let long = (u32::from_be_bytes([e1[0], e1[1], e1[2], e1[3]]) & 0xFFF0_0000) | (e.upbeat & 0x000F_FFFF);
    e1[..4].copy_from_slice(&long.to_be_bytes());
    e1[0] = (e1[0] & !3) | ((e.mute_mask >> 7) & 1) as u8 | (((e.mute_mask >> 15) & 1) << 1) as u8;
    let m = e.mute_mask.to_be_bytes();
    e1[4] = (e1[4] & 0x80) | (m[0] & 0x7F);
    e1[5] = (e1[5] & 0x80) | (m[1] & 0x7F);
    // Name: six characters in ext2, three in ext3, 7-bit (`C:0x21700`), space padded.
    let mut name = [b' '; 9];
    for (dst, ch) in name.iter_mut().zip(e.name.chars()) {
        *dst = crate::options::encode_ext_7bit_char(ch).unwrap_or(b'?');
    }
    for i in 0..6 {
        e2[i] = (e2[i] & 0x80) | name[i];
    }
    for i in 0..3 {
        e3[i] = (e3[i] & 0x80) | name[6 + i];
    }
    // ext3[4..5]: raw big-endian upper mute mask (tracks 17..32 in 32-track mode,
    // `N:0x16b20`, `C:0x215e8`). Preserving decoded value keeps 16-track `0x80D2` intact.
    e3[4..6].copy_from_slice(&e.mute_mask_hi.to_be_bytes());
}

/// A new arrangement entry, with the constant bytes the program writes.
pub fn new_arrange_event(e: &ArrangeEntry) -> Event {
    let mut ev = Event::new(3, 0, TICK_ORIGIN, 0x3F, 0, 0);
    ev.ext = vec![
        [0x80, 0x80, 0x1E, 0x00, 0x80, 0x00],
        [0x80, 0x80, 0x00, 0x00, 0x80, 0x00],
        [0x80, 0x00, 0x00, 0x00, 0x80, 0xD2],
    ];
    write_arrange_fields(&mut ev, e);
    ev
}

/// An arrangement entry as an editor shows it: positions in view ticks.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ArrangeEdit {
    /// Pattern number, 0 = stop.
    pub pattern: u8,
    /// Start in view ticks. A 384 PPQ song can start a pattern on a half tick.
    pub tick: f64,
    /// 0 = a .. 3 = d.
    pub chain: u8,
    pub transpose: i8,
    /// Bit n set = track n+1 muted.
    pub mute_mask: u16,
    /// Optional tracks 17..32 mute mask (`ext3[4..5]` in 32-track mode).
    /// `None` preserves the existing entry's bytes (or default `0x80D2` in 16-track / `0` in 32-track).
    #[cfg_attr(feature = "wasm", serde(default))]
    pub mute_mask_hi: Option<u16>,
    /// Positive plays a pickup, negative cuts into the pattern, zero starts at bar 1.
    pub upbeat_ticks: f64,
    pub name: String,
}

impl ArrangeEdit {
    pub fn from_entry(img: &SonImage, e: &ArrangeEntry) -> Self {
        let sc = f64::from(img.ticks_per_quarter() / 192);
        ArrangeEdit {
            pattern: e.pattern,
            tick: (f64::from(e.position) - f64::from(TICK_ORIGIN)) / sc,
            chain: e.chain,
            transpose: e.transpose,
            mute_mask: e.mute_mask,
            mute_mask_hi: Some(e.mute_mask_hi),
            upbeat_ticks: (f64::from(TICK_ORIGIN) - f64::from(e.upbeat)) / sc,
            name: e.name.trim_end().to_string(),
        }
    }

    /// Reuse the raw entry when a field is unchanged. New values on this
    /// low-level path are limited to the file's 20-bit range. Interactive
    /// callers use `arrange::apply` to reject invalid values before writing.
    pub fn to_entry(&self, img: &SonImage, old: Option<&ArrangeEntry>) -> ArrangeEntry {
        let sc = f64::from(img.ticks_per_quarter() / 192);
        let raw = |tick: f64, prior: Option<u32>| {
            let pos = f64::from(TICK_ORIGIN) + tick * sc;
            prior.filter(|&p| f64::from(p) == pos)
                .unwrap_or_else(|| pos.round().clamp(0.0, 0x000F_FFFE as f64) as u32)
        };
        ArrangeEntry {
            pattern: self.pattern.min(99),
            position: raw(self.tick, old.map(|o| o.position)),
            transpose: self.transpose.clamp(-63, 64),
            chain: self.chain & 3,
            upbeat: raw(-self.upbeat_ticks, old.map(|o| o.upbeat)),
            mute_mask: self.mute_mask,
            mute_mask_hi: self.mute_mask_hi.unwrap_or_else(|| {
                old.map(|o| o.mute_mask_hi).unwrap_or_else(|| {
                    if img.param_u8(P_OPTION_FLAGS) & 1 != 0 {
                        0
                    } else {
                        0x80D2
                    }
                })
            }),
            name: match old {
                Some(o) if o.name.trim_end() == self.name => o.name.clone(),
                _ => self.name.clone(),
            },
            event_index: old.map_or(0, |o| o.event_index),
        }
    }
}

fn arrange_track(img: &mut SonImage) -> Option<&mut TrackBlock> {
    if img.block_index(SLOT_ARRANGE).is_none() {
        img.create_track(SLOT_ARRANGE);
    }
    img.track_mut(SLOT_ARRANGE)
}

/// Add an arrangement entry. `e.event_index` is ignored. Returns the
/// entry's index in [`SonImage::arrangement`].
pub fn arrange_insert(img: &mut SonImage, e: &ArrangeEntry) -> Option<usize> {
    let t = arrange_track(img)?;
    let at = t.insert_event(new_arrange_event(e));
    img.arrangement().iter().position(|x| x.event_index == at)
}

/// Replace the fields of arrangement entry `index` (as listed by
/// [`SonImage::arrangement`]). Returns its new index.
pub fn arrange_update(img: &mut SonImage, index: usize, e: &ArrangeEntry) -> Option<usize> {
    let old = img.arrangement().get(index)?.clone();
    let t = img.track_mut(SLOT_ARRANGE)?;
    let mut ev = t.events[old.event_index].clone();
    write_arrange_fields(&mut ev, e);
    let at = if e.position != old.position {
        t.events.remove(old.event_index);
        t.insert_event(ev)
    } else {
        t.events[old.event_index] = ev;
        old.event_index
    };
    img.arrangement().iter().position(|x| x.event_index == at)
}

/// Remove arrangement entry `index`.
pub fn arrange_delete(img: &mut SonImage, index: usize) -> bool {
    let Some(old) = img.arrangement().get(index).cloned() else { return false };
    match img.track_mut(SLOT_ARRANGE) {
        Some(t) => {
            t.events.remove(old.event_index);
            true
        }
        None => false,
    }
}

// ── Song settings ───────────────────────────────────────────────────────

pub const P_COUNT_IN: usize = 0x022;
pub const P_AUTODROP: usize = 0x327;
pub const P_CYCLE: usize = 0x328;
pub const P_PLAY_CLICK: usize = 0x32A;
pub const P_OPTION_FLAGS: usize = 0x32B;
pub const P_LEFT_LOCATOR: usize = 0x388;
pub const P_RIGHT_LOCATOR: usize = 0x3B0;
pub const P_CHANNEL_NAMES: usize = crate::song::P_CHANNEL_NAMES;

/// Hardware click and synchronization destinations. Ports and channels
/// are zero based. Keep separate from the GM remapping used for voices.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct MidiTiming {
    pub port: u8,
    pub channel: u8,
    pub note: u8,
    pub velocity: u8,
    pub clock_port: u8,
}

/// Transport settings stored in the song.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct Transport {
    pub cycle: bool,
    pub autodrop: bool,
    pub play_click: bool,
    pub midi_click: bool,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub midi_timing: Option<MidiTiming>,
    /// Count-in length in view ticks.
    pub count_in_ticks: u32,
    /// Locators in view ticks (0 = bar 1); the right locator is exclusive.
    pub left_locator: u32,
    pub right_locator: u32,
    /// Remainders for odd file ticks at 384 PPQN. Keep the integer view
    /// tick API usable for native callers, including older serialized edits.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub count_in_half_tick: bool,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub left_half_tick: bool,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub right_half_tick: bool,
}

impl SonImage {
    /// Locators are stored a fixed pre-roll before the displayed position
    /// (16 ticks, 32 in 1/1536 songs); the right one additionally as end - 1.
    fn locator_preroll(&self) -> u32 {
        0x10 * (self.ticks_per_quarter() / 192)
    }

    fn midi_timing(&self) -> MidiTiming {
        let dest = self.param_u8(0x370);
        MidiTiming {
            port: if dest & 0x80 != 0 { 0 } else { (dest >> 4).min(5) },
            channel: dest & 15,
            note: self.param_u8(0x371) & 127,
            velocity: self.param_u8(0x372) & 127,
            clock_port: (self.param_u8(0x378) / 4).min(5),
        }
    }

    pub fn transport(&self) -> Transport {
        let sc = self.ticks_per_quarter() / 192;
        let pre = self.locator_preroll();
        let count = self.param_u16(P_COUNT_IN) as u32;
        let left = self.param_u32(P_LEFT_LOCATOR).saturating_add(pre).saturating_sub(TICK_ORIGIN);
        let right = self.param_u32(P_RIGHT_LOCATOR).saturating_add(1 + pre).saturating_sub(TICK_ORIGIN);
        Transport {
            cycle: self.param_u8(P_CYCLE) != 0,
            autodrop: self.param_u8(P_AUTODROP) != 0,
            play_click: self.param_u8(P_PLAY_CLICK) != 0,
            midi_click: self.param_u8(P_OPTION_FLAGS) & 0x08 == 0,
            midi_timing: Some(self.midi_timing()),
            count_in_ticks: count / sc,
            left_locator: left / sc,
            right_locator: right / sc,
            count_in_half_tick: count % sc != 0,
            left_half_tick: left % sc != 0,
            right_half_tick: right % sc != 0,
        }
    }

    pub fn set_transport(&mut self, t: &Transport) {
        let sc = self.ticks_per_quarter() / 192;
        let pre = self.locator_preroll();
        self.set_param_u8(P_CYCLE, t.cycle as u8);
        self.set_param_u8(P_AUTODROP, t.autodrop as u8);
        self.set_param_u8(P_PLAY_CLICK, t.play_click as u8);
        let flags = self.param_u8(P_OPTION_FLAGS);
        self.set_param_u8(P_OPTION_FLAGS, if t.midi_click { flags & !0x08 } else { flags | 0x08 });
        if let Some(m) = t.midi_timing {
            let before = self.midi_timing();
            if (m.port, m.channel) != (before.port, before.channel) {
                self.set_param_u8(0x370, (m.port.min(5) << 4) | (m.channel & 15));
            }
            if m.note != before.note { self.set_param_u8(0x371, m.note.min(127)); }
            if m.velocity != before.velocity { self.set_param_u8(0x372, m.velocity.min(127)); }
            if m.clock_port != before.clock_port { self.set_param_u8(0x378, m.clock_port.min(5) * 4); }
        }
        let full = |ticks: u32, half| ticks.saturating_mul(sc)
            .saturating_add(u32::from(sc == 2 && half));
        self.set_param_u16(P_COUNT_IN, full(t.count_in_ticks, t.count_in_half_tick).min(0x7FFF) as u16);
        let limit = 0x000F_FFFE - TICK_ORIGIN;
        let left = full(t.left_locator, t.left_half_tick).min(limit - 1);
        let right = full(t.right_locator, t.right_half_tick).clamp(left + 1, limit);
        self.set_param_u32(P_LEFT_LOCATOR, TICK_ORIGIN + left - pre);
        self.set_param_u32(P_RIGHT_LOCATOR, TICK_ORIGIN + right - pre - 1);
    }

    /// Recalculate bar lines without touching any song, transport or undo bytes.
    /// The resnap uses nominal positions saved in slot 15, which can differ
    /// from the displayed ticks. Avoid cloning the other tracks during typing.
    pub fn preview_time_signature(&self, numerator: u16, denominator: u16) -> Option<Vec<SignatureChange>> {
        let mut draft = SonImage {
            params: self.params.clone(),
            blocks: self.blocks.iter().filter(|b| b.slot == SLOT_SIGNATURE).cloned().collect(),
        };
        draft.set_time_signature(numerator, denominator).then(|| draft.signatures())
    }

    /// Set the opening meter using the same beat codes as later changes.
    ///
    /// A song with a signature track (slot 15) repeats its opening signature
    /// there, placed before bar 1 so that whole bars lead up to it; that
    /// entry is rewritten and later signature changes are moved to the new
    /// bar lines and renumbered, as the program does. False only for values
    /// the program cannot store.
    pub fn set_time_signature(&mut self, numerator: u16, denominator: u16) -> bool {
        let Some(code) = signature_code(denominator) else { return false };
        let idx = code as u16;
        if !(1..=99).contains(&numerator) {
            return false;
        }
        // A file can still contain an older header after a later signature
        // snapped to bar one. Base a no-op on the meter the user sees.
        let current = self.track(SLOT_SIGNATURE)
            .and_then(|t| t.events.iter()
                .filter(|e| is_signature(e) && e.ext.len() == 1 && e.position() <= TICK_ORIGIN)
                .max_by_key(|e| e.position()))
            .map(|e| (u16::from(e.data2()), u16::from(e.channel())))
            .unwrap_or_else(|| (self.param_u16(P_SIG_NUMERATOR), self.param_u16(P_SIG_DENOMINATOR)));
        if current == (numerator, idx) {
            return true;
        }
        // The entry in force at bar 1 takes the new signature and becomes
        // the opening one; every later entry is then re-snapped to the new
        // bar lines and renumbered (C:2fe6e, C:300ec).
        let mut active = (numerator, idx);
        if let Some(t) = self.track_mut(SLOT_SIGNATURE) {
            let sigs: Vec<usize> = (0..t.events.len()).filter(|&i| is_signature(&t.events[i]) && t.events[i].ext.len() == 1).collect();
            let target = sigs.iter().copied()
                .filter(|&i| t.events[i].position() <= TICK_ORIGIN)
                .max_by_key(|&i| t.events[i].position())
                .or(sigs.first().copied());
            if let Some(target) = target {
                // SL folds consecutive identical signatures on load
                // (C:3021c). Defer this until an edit to preserve untouched
                // files. Keep any other event types between signatures.
                let mut prior = (t.events[target].data2(), t.events[target].channel());
                let mut index = 0;
                t.events.retain_mut(|ev| {
                    let i = index;
                    index += 1;
                    if !is_signature(ev) || ev.ext.len() != 1 {
                        return true;
                    }
                    if i < target {
                        return false;
                    }
                    if i == target {
                        ev.set_data2(numerator as u8);
                        ev.set_channel(idx as u8);
                        ev.ext[0][1] &= 0xF0;
                        ev.ext[0][2..4].copy_from_slice(&[0, 0]);
                        return true;
                    }
                    let value = (ev.data2(), ev.channel());
                    let keep = value != prior;
                    prior = value;
                    keep
                });
                self.resnap_signatures(true);
                // A long bar can pull a later change back to bar one.
                // The header follows the meter active there, even when
                // an earlier signature survives in the count-in.
                if let Some(track) = self.track(SLOT_SIGNATURE) {
                    if let Some(opening) = track.events.iter()
                        .filter(|e| is_signature(e) && e.position() <= TICK_ORIGIN && e.channel() <= 8)
                        .max_by_key(|e| e.position())
                    {
                        active = (u16::from(opening.data2().max(1)), u16::from(opening.channel()));
                    }
                    // C:30404 removes an exhausted signature list. Keep
                    // existing single-entry tracks and unrelated records.
                    if sigs.len() > 1 && track.events.len() == 1 && is_signature(&track.events[0]) {
                        self.delete_block(SLOT_SIGNATURE);
                    }
                }
            }
        }
        self.set_param_u16(P_SIG_NUMERATOR, active.0);
        self.set_param_u16(P_SIG_DENOMINATOR, active.1);
        // A meter edit resets the count-in to one bar at the file
        // resolution. Leave both raw locator positions alone.
        self.set_param_u16(P_COUNT_IN, self.ticks_per_bar().min(0x7fff) as u16);
        true
    }

    /// Recompute the stored position and bar number of every signature
    /// entry from the positions they were entered at, the way the program
    /// does after any signature edit (C:300ec): the first entry goes
    /// before bar 1 so whole bars lead up to it, each later one snaps to
    /// the nearest bar line of the signature before it.
    pub fn rebuild_signature_track(&mut self) {
        self.resnap_signatures(false);
    }

    fn resnap_signatures(&mut self, editing_opening: bool) {
        let scale = self.ticks_per_quarter() / 192;
        let Some(t) = self.track_mut(SLOT_SIGNATURE) else { return };
        let nominal = |e: &Event| ((e.ext[0][1] as u32 & 0xF) << 16) | u16::from_be_bytes([e.ext[0][2], e.ext[0][3]]) as u32;
        let bar_len = |e: &Event| (e.data2().max(1) as u32 * BEAT_TICKS[(e.channel() as usize).min(8)] * scale) as i64;
        let mut idx: Vec<usize> = (0..t.events.len()).filter(|&i| is_signature(&t.events[i]) && t.events[i].ext.len() == 1).collect();
        idx.sort_by_key(|&i| nominal(&t.events[i]));
        // SL restarts its scan when two signatures land on one barline
        // (C:302a6..302ea). The just-edited opening has priority. At
        // later collisions the newer change replaces the earlier one.
        // Pop only the invalidated suffix, keeping this pass linear.
        let mut placed: Vec<(usize, i64, i64, i64)> = Vec::new();
        let mut remove = vec![false; t.events.len()];
        'event: for &i in &idx {
            let length = bar_len(&t.events[i]);
            let (pos, bar) = loop {
                let Some(&(previous, start, bar, span)) = placed.last() else {
                    let origin = i64::from(TICK_ORIGIN);
                    break (origin % length, -(origin / length));
                };
                let rounded = i64::from(nominal(&t.events[i])) + span / 2;
                let offset = (rounded - start) / span;
                if offset != 0 {
                    break (start + span * offset, bar + offset);
                }
                if editing_opening && placed.len() == 1 {
                    remove[i] = true;
                    continue 'event;
                }
                remove[previous] = true;
                placed.pop();
            };
            let ev = &mut t.events[i];
            ev.set_position(pos.clamp(0, 0xF_FFFE) as u32);
            ev.ext[0][4..6].copy_from_slice(&(bar as i16).to_be_bytes());
            placed.push((i, pos, bar, length));
        }
        let mut discard = remove.into_iter();
        t.events.retain(|_| !discard.next().unwrap());
        // SL writes signatures in the order of their entered positions.
        // A very wide opening bar can reverse two snapped positions.
        // Keep that order on disk, then sort only the playback view.
        if !editing_opening && !t.events.windows(2).all(|w| w[0].position() <= w[1].position()) {
            t.events.sort_by_key(|e| e.position());
        }
    }

    /// The song's time signatures in order, the first at tick 0. Songs
    /// without a signature track have just the header's.
    pub fn signatures(&self) -> Vec<SignatureChange> {
        let mut out: Vec<SignatureChange> = Vec::new();
        if let Some(t) = self.track(SLOT_SIGNATURE) {
            let mut order: Vec<_> = t.events.iter().filter(|e| is_signature(e)).collect();
            order.sort_by_key(|ev| ev.position());
            for ev in order {
                let beat = BEAT_TICKS[(ev.channel() as usize).min(8)];
                let sig = SignatureChange {
                    tick: to_view_tick(self, ev.position()),
                    bar: 0,
                    numerator: ev.data2().max(1) as u16,
                    denominator: (768 / beat) as u16,
                    bar_ticks: ev.data2().max(1) as u32 * beat,
                };
                if ev.position() <= TICK_ORIGIN {
                    out.clear(); // the opening signature, stored before bar 1
                    out.push(SignatureChange { tick: 0, ..sig });
                } else if out.last().is_some_and(|l| l.tick < sig.tick) {
                    let l = out.last().unwrap();
                    let bar = l.bar + (sig.tick - l.tick).div_ceil(l.bar_ticks);
                    out.push(SignatureChange { bar, ..sig });
                }
            }
        }
        if out.is_empty() {
            let (n, d) = self.time_signature();
            let n = n.max(1);
            let d = d.unwrap_or(4);
            out.push(SignatureChange { tick: 0, bar: 0, numerator: n, denominator: d, bar_ticks: n as u32 * 768 / d as u32 });
        }
        out
    }

    /// Name of pattern `pattern` (0-99) from the setup block, if the song
    /// has one. Pattern 0 is " STOP ".
    pub fn pattern_name(&self, pattern: u16) -> Option<String> {
        let raw = self.setup_block()?;
        let off = SETUP_PATTERN_NAMES + 8 * pattern as usize;
        (pattern < PATTERN_COUNT && raw.len() >= SETUP_PATTERN_NAMES + 800).then(|| crate::song::ascii(&raw[off..off + 8]))
    }

    /// Rename a pattern (8 characters). False if the song has no setup block.
    pub fn set_pattern_name(&mut self, pattern: u16, name: &str) -> bool {
        if pattern >= PATTERN_COUNT || self.pattern_name(pattern).is_none() {
            return false;
        }
        if self.pattern_name(pattern).as_deref() == Some(name) {
            return true;
        }
        let Some(i) = self.block_index(SLOT_SETUP) else { return false };
        let BlockData::Raw(raw) = &mut self.blocks[i].data else { return false };
        let off = SETUP_PATTERN_NAMES + 8 * pattern as usize;
        let mut field = [b' '; 8];
        crate::options::encode_atari_st(name, &mut field, b' ');
        raw[off..off + 8].copy_from_slice(&field);
        true
    }

    fn setup_block(&self) -> Option<&[u8]> {
        match &self.blocks[self.block_index(SLOT_SETUP)?].data {
            BlockData::Raw(raw) => Some(raw),
            BlockData::Track(_) => None,
        }
    }

    /// Set an eight-character label without touching another port. A
    /// short or vintage setup may have no E/F area at all.
    pub fn set_channel_name(&mut self, port: u8, channel: u8, name: &str) -> bool {
        let Some(range) = crate::song::channel_name_range(port, channel) else { return false };
        let Some(field) = self.channel_name_field(port, channel) else { return false };
        if crate::options::decode_atari_st(field) == name {
            return true;
        }
        let mut raw = [0u8; 9];
        crate::options::encode_atari_st(name, &mut raw[..8], b' ');
        if port < 4 {
            self.params[range].copy_from_slice(&raw);
        } else if let Some(body) = crate::rmg::slot7_body_mut(self) {
            body[range].copy_from_slice(&raw[..8]);
        } else {
            return false;
        }
        true
    }
}

/// Pattern names in the setup block: 100 fields of 8 characters, right
/// after the block's version byte (block offset 0x2C + 0xFF).
const SETUP_PATTERN_NAMES: usize = 0x2C + 0x100;

fn is_signature(ev: &Event) -> bool {
    ev.status() == 7 && ev.data1() == 55
}

/// A time signature and where it starts.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SignatureChange {
    /// View tick at which it starts.
    pub tick: u32,
    /// Bar it starts at, 0 = bar 1.
    pub bar: u32,
    pub numerator: u16,
    pub denominator: u16,
    /// Length of one bar in view ticks.
    pub bar_ticks: u32,
}

/// Bar (0 = bar 1) and tick within the bar for a song position.
pub fn bar_at(signatures: &[SignatureChange], tick: u32) -> (u32, u32) {
    let s = signatures.iter().rev().find(|s| s.tick <= tick).or(signatures.first());
    match s {
        Some(s) => (s.bar + (tick - s.tick.min(tick)) / s.bar_ticks, (tick - s.tick.min(tick)) % s.bar_ticks),
        None => (tick / 768, tick % 768),
    }
}

/// A score symbol or other pseudo event carried by a track.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct Symbol {
    /// Index of the event in its track (for editing).
    pub index: usize,
    /// P_USER subtype.
    pub subtype: u8,
    pub tick: i32,
    /// Exact position and span before conversion to view ticks.
    pub file_tick: i32,
    pub length_file_ticks: u32,
    /// Staff or verse. Channel bit 3 belongs to the symbol value.
    pub channel: u8,
    pub parameters: Option<[u8; 6]>,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub fingering: Option<crate::score::Fingering>,
    /// "Text", "Lyrics", "Chord", "Dynamics", "Slur", "Crescendo", ...
    pub kind: String,
    /// Text of Text, Lyrics and Chord symbols.
    pub text: Option<String>,
    /// Symbol number for Dynamics, chord root for Chord, else the raw value.
    pub value: u8,
    /// Length in view ticks of slurs and lines, 0 otherwise.
    pub length_ticks: u32,
    /// Graphic X offset (`-64..=+63`, `0` = centered `0x40`).
    pub x_offset: i8,
    /// Graphic Y offset (`-64..=+63`, `0` = centered `0x40`).
    pub y_offset: i8,
    /// Slot 7 style index (`0..=15`) for Text and Lyrics.
    pub font_style: u8,
    /// Text-only horizontal placement (F:24540..24552).
    pub text_position: u8,
}

/// Printed shape of P_USER 65 (F:139e2..13dda). The event list can group
/// kinds 4..=7 together, but only 4 and 5 print with an arrowhead.
const LINE_KINDS: [&str; 8] = [
    "Crescendo",
    "Decrescendo",
    "Line",
    "Repeat Ending",
    "Open Arrow",
    "Solid Arrow",
    "Line",
    "Line",
];

/// The score symbols of a track (`P_USER 56..=75` and `80..=85`), in order.
pub fn symbols(img: &SonImage, t: &TrackBlock) -> Vec<Symbol> {
    let sc = img.ticks_per_quarter() / 192;
    t.events
        .iter()
        .enumerate()
        .filter(|(_, e)| e.status() == 7 && matches!(e.data1(), 56..=75 | 80..=85))
        .map(|(index, ev)| {
            let parameters = (!ev.ext.is_empty() && ev.data1() != 56).then(|| ev.ext_payload(0).0);
            let first = parameters.filter(|_| matches!(ev.data1(), 64 | 65));
            let length_file_ticks = first.map_or(0, |p| u16::from_be_bytes([p[2], p[3]]) as u32);
            let kind = match (ev.data1(), first) {
                (65, Some(p)) => LINE_KINDS.get((p[5] & 7) as usize).copied().unwrap_or("Line").to_string(),
                _ => p_user_name(ev.data1()).to_string(),
            };
            let (x_offset, y_offset) = crate::score::symbol_offset(ev).unwrap_or((0, 0));
            let styled = matches!(ev.data1(), crate::score::TEXT | crate::score::LYRICS);
            Symbol {
                index,
                subtype: ev.data1(),
                tick: crate::view::score_tick(img, ev.position()),
                kind,
                text: event_text(ev),
                value: crate::score::symbol_value(ev),
                length_ticks: length_file_ticks / sc,
                file_tick: ev.position() as i32 - TICK_ORIGIN as i32,
                channel: if styled { 0 } else { ev.channel() & 7 },
                parameters,
                fingering: crate::score::fingering(ev),
                length_file_ticks,
                x_offset,
                y_offset,
                font_style: if styled { ev.channel() } else { 0 },
                text_position: crate::score::text_position(ev),
            }
        })
        .collect()
}
