//! The event list works on the original track, including pickups and odd
//! file ticks. Commands are validated before touching the document or Undo.
use crate::edit::{track_events, with_optional_track, with_track_undo, EventInfo};
use crate::image::{Event, SonImage, TrackBlock, TICK_ORIGIN};
use crate::roll::{self, source, RollNote, LAST_TICK};
use crate::score::{build_symbol, set_symbol_text, NewSymbol};
use crate::tempo::{
    decode_relative_tempo_event, decode_tempo_event, encode_tempo_event, TempoEvent,
};
use std::collections::BTreeSet;

const STALE: &str = "This track has changed. Reload its events before editing.";
const INVALID: &str = "That value cannot be stored in this event.";
const READ_ONLY: &str = "Use the dedicated editor for this event.";
type EditResult<T> = Result<T, &'static str>;

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct CursorTiming {
    pub edge: u32,
    /// Source index, first pass interrupt and repeated interrupt in file ticks.
    pub shifts: Vec<(usize, i32, i32)>,
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct EventSnapshot {
    pub source_slot: u16,
    pub file_tick_scale: u32,
    /// FORMAT from the song header. Zero means single file ticks.
    pub format_division: u16,
    /// Exact P_FLAG interval before the view rounds to 192 PPQN.
    pub loop_file_ticks: u32,
    pub timing: CursorTiming,
    /// Audible key, velocity and channel by attack index on this track (including ghosts).
    pub preview: Vec<(usize, u8, u8, u8)>,
    pub revision: String,
    pub events: Vec<EventInfo>,
    pub can_undo: bool,
}

pub fn snapshot(img: &SonImage, slot: u16) -> Option<EventSnapshot> {
    let (source_slot, t, revision) = source(img, slot)?;
    let loop_file_ticks = crate::view::file_loop_ticks(&t);
    let params = img.track(slot).unwrap_or(&t).params();
    let preview = t
        .notes()
        .into_iter()
        .filter_map(|note| {
            let (key, velocity, channel) = crate::view::played_note(&params, &note)?;
            Some((note.on_index, key, velocity, channel))
        })
        .collect();
    Some(EventSnapshot {
        source_slot,
        revision,
        loop_file_ticks,
        timing: crate::view::cursor_timing(img, &t, loop_file_ticks),
        preview,
        file_tick_scale: img.ticks_per_quarter() / 192,
        format_division: match crate::record::display_grid_ticks(img) {
            1 => 0,
            ticks => (img.ticks_per_quarter() * 4 / ticks) as u16,
        },
        events: track_events(img, &t),
        can_undo: img.param_u16(0x24) == source_slot,
    })
}

pub(crate) fn partners(track: &TrackBlock) -> Vec<Option<usize>> {
    let mut links = vec![None; track.events.len()];
    for note in track.notes() {
        if let Some(off) = note.off_index {
            links[note.on_index] = Some(off);
            links[off] = Some(note.on_index);
        }
    }
    links
}

pub(crate) fn command_value(ev: &Event) -> Option<i32> {
    if ev.status() != 7 {
        return None;
    }
    match ev.data1() {
        1 if ev.ext.len() <= 1 => Some(decode_tempo_event(ev)?.tempo_10000 as i32),
        2 if ev.ext.is_empty() => Some(i32::from(decode_relative_tempo_event(ev)?.bpm_offset)),
        3..=12 | 21..=25 | 50 | 101 if ev.ext.is_empty() => Some(ev.data2().into()),
        100 if ev.ext.is_empty() => Some(i32::from(ev.data2() | ((ev.channel() & 8) << 4))),
        _ => None,
    }
}

/// Split SysEx, handshakes and raw loop markers stay together in their own editors.
pub(crate) fn movable(ev: &Event) -> bool {
    matches!(ev.status(), 8..=14)
        || ev.status() == 7 && (command_value(ev).is_some() || matches!(ev.data1(),58..=75|80..=85))
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(
        tag = "kind",
        rename_all = "camelCase",
        rename_all_fields = "camelCase"
    )
)]
pub enum Insert {
    Note {
        key: u8,
        velocity: u8,
        channel: u8,
        length: u32,
    },
    Midi {
        status: u8,
        data1: u8,
        data2: u8,
        channel: u8,
    },
    Command {
        subtype: u8,
        value: i32,
        channel: u8,
    },
    Symbol {
        symbol: NewSymbol,
    },
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum Field {
    FileTick,
    Channel,
    Data1,
    Data2,
    Length,
    Command,
    Bend,
    ViaNoteOn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum MidiColumn {
    Both,
    Data1,
    Data2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum FastAction {
    Next,
    All,
    Delete,
    Keep,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(
        tag = "kind",
        rename_all = "camelCase",
        rename_all_fields = "camelCase"
    )
)]
pub enum EventEdit {
    Comment {
        index: usize,
        text: String,
    },
    Ripple {
        index: usize,
        value: i32,
    },
    Quantize {
        index: usize,
        division: u16,
        restore: bool,
    },
    QuickInsert {
        index: Option<usize>,
        note: bool,
    },
    Matrix {
        notes: Vec<MatrixNote>,
        erase: Vec<usize>,
    },
    /// Open the gap at the current event, like a 3.21 Matrix right click.
    /// Keep ordinary drawing, dragging and copying independent of the cursor.
    AtariStamp {
        cursor: usize,
        notes: Vec<MatrixNote>,
        erase: Vec<usize>,
    },
    Fast {
        index: usize,
        field: Field,
        action: FastAction,
    },
    MidiInput {
        index: usize,
        column: MidiColumn,
        bytes: Vec<u8>,
    },
    Insert {
        file_tick: i32,
        record: Insert,
    },
    Set {
        index: usize,
        field: Field,
        value: i32,
    },
    /// Replace both handshake columns with one Undo and one revision check.
    Handshake {
        index: usize,
        command: i32,
        value: i32,
    },
    Text {
        index: usize,
        text: String,
    },
    Shift {
        indices: Vec<usize>,
        delta: i32,
        copy: bool,
    },
    Delete {
        indices: Vec<usize>,
    },
    Undo,
}

/// A note drawn in Matrix or changed in the graphic event list. Source
/// references are always indices in the same pre-gesture snapshot.
#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct MatrixNote {
    pub index: Option<usize>,
    pub copy_from: Option<usize>,
    pub file_tick: i32,
    pub length: Option<u32>,
    pub key: u8,
    pub velocity: u8,
    pub channel: u8,
}

fn matrix(
    t: &mut TrackBlock,
    notes: &[MatrixNote],
    erase: &[usize],
    cursor: Option<usize>,
) -> EditResult<Option<usize>> {
    if notes.is_empty() && erase.is_empty() {
        return Err("Select or draw a note.");
    }
    if cursor.is_some_and(|i| i > t.events.len()) {
        return Err(STALE);
    }
    if cursor.is_some()
        && notes
            .iter()
            .any(|n| n.index.is_some() || n.copy_from.is_some())
    {
        return Err("Only newly stamped notes can use the Matrix insertion cursor.");
    }
    let links = partners(t);
    let mut changes = Vec::with_capacity(notes.len());
    for n in notes {
        let start = position(n.file_tick.into())?;
        let end = n
            .length
            .map(|length| position(i64::from(n.file_tick) + i64::from(length)))
            .transpose()?;
        let template = n.index.or(n.copy_from);
        let off = template
            .and_then(|i| links.get(i).copied().flatten())
            .map(|i| &t.events[i]);
        if end.is_none() && (template.is_none() || off.is_some()) {
            return Err("A new or paired note must have a release.");
        }
        changes.push(RollNote {
            event_index: n.index,
            copy_from: n.copy_from,
            start_file_tick: start,
            end_file_tick: end,
            key: n.key,
            velocity: n.velocity,
            channel: n.channel,
            release_velocity: off.map_or(0, Event::data2),
            via_note_on: off.is_none_or(|e| e.status() == 9),
        });
    }
    let (_, updated) = roll::batch(t, &changes, roll::Mode::Matrix { erase, cursor })?;
    if let Some(updated) = updated {
        *t = updated;
    }
    if let Some(n) = changes.last() {
        return Ok(t.events.iter().rposition(|ev| {
            ev.is_note_on()
                && ev.position() == n.start_file_tick
                && ev.channel() == n.channel
                && ev.data1() == n.key
                && ev.data2() == n.velocity
        }));
    }
    Ok(t.events.len().checked_sub(1).map(|last| erase[0].min(last)))
}

fn position(tick: i64) -> EditResult<u32> {
    if !(-(TICK_ORIGIN as i64)..=i64::from(LAST_TICK)).contains(&tick) {
        return Err("Position falls outside the song.");
    }
    Ok((tick + i64::from(TICK_ORIGIN)) as u32)
}

fn set_command(ev: &mut Event, value: i32) -> EditResult<()> {
    if ev.status() != 7 {
        return Err(INVALID);
    }
    let byte = match ev.data1() {
        1 if ev.ext.len() <= 1 && (250_000..=2_500_000).contains(&value) => {
            let precise = encode_tempo_event(&TempoEvent {
                tick: ev.position(),
                tempo_10000: value as u32,
                smpte_subframes: decode_tempo_event(ev).and_then(|t| t.smpte_subframes),
                legacy_6byte: ev.ext.is_empty() && value % 10_000 == 0,
                quant: ev.quant(),
            });
            ev.set_data2(precise.data2());
            ev.set_channel((ev.channel() & 7) | (precise.channel() & 8));
            ev.ext = precise.ext;
            return Ok(());
        }
        2 if (-128..=127).contains(&value) => value + 128,
        3 | 4 if (1..=16).contains(&value) => value,
        5..=12 | 50 if (0..=127).contains(&value) => value,
        100 if matches!(value, 0xf8 | 0xfa | 0xfb | 0xfc) => value,
        21..=23 if (0..=7).contains(&value) => value,
        24 if (0..=63).contains(&value) => value,
        25 | 101 if matches!(value, 0 | 1) => value,
        _ => return Err(INVALID),
    } as u8;
    if !ev.ext.is_empty() {
        return Err(READ_ONLY);
    }
    if matches!(ev.data1(), 2 | 100) {
        ev.set_channel((ev.channel() & 7) | ((byte >> 4) & 8));
    }
    ev.set_data2(byte);
    Ok(())
}

fn insert(img: &SonImage, t: &mut TrackBlock, at: u32, record: Insert) -> EditResult<usize> {
    let event = match record {
        Insert::Note {
            key,
            velocity,
            channel,
            length,
        } if key < 128 && channel < 16 && (1..=127).contains(&velocity) && length > 0 => {
            let end = position(i64::from(at) - i64::from(TICK_ORIGIN) + i64::from(length))?;
            t.insert_event(Event::new(9, key, end, 0, channel, 16));
            Event::new(9, key, at, velocity, channel, 16)
        }
        Insert::Midi {
            status,
            data1,
            data2,
            channel,
        } if (10..=14).contains(&status) && channel < 16 && data1 < 128 && data2 < 128 => {
            Event::new(status, data1, at, data2, channel, 16)
        }
        Insert::Command {
            subtype,
            value,
            channel,
        } if channel < 16 && subtype < 128 => {
            let mut e = Event::new(
                7,
                subtype,
                at,
                0,
                if (5..=12).contains(&subtype) {
                    channel
                } else {
                    0
                },
                16,
            );
            set_command(&mut e, value)?;
            e
        }
        Insert::Symbol { symbol } if matches!(symbol.subtype,58..=75|80..=85) => {
            let mut e = build_symbol(img, &symbol)
                .ok_or("The symbol or text does not fit the Atari format.")?;
            e.set_position(at);
            return crate::score::insert_event(t, e).ok_or(INVALID);
        }
        _ => return Err(INVALID),
    };
    Ok(t.insert_event(event))
}

/// E / Q quantizes one event from its recorded position. Unlike the
/// track quantizer it uses the full FORMAT interval even at 384 PPQN.
/// Return the moved event so the cursor can advance in the new order.
fn quantize_one(
    img: &SonImage,
    track: &mut TrackBlock,
    index: usize,
    division: u16,
    restore: bool,
) -> EditResult<Option<usize>> {
    use crate::quantize::{dequantize, note_off_of, resort_tracking, set_position_from};
    let event = track.events.get(index).ok_or(STALE)?;
    if !event.is_note_on() && !(10..=14).contains(&event.status()) {
        return Err(READ_ONLY);
    }
    let whole = img.ticks_per_quarter() * 4;
    let grid = match division as u32 {
        0 => 1,
        d if d >= 4 && whole % d == 0 => i64::from(whole / d),
        _ => return Err(INVALID),
    };
    let off = if event.is_note_on() {
        note_off_of(&track.events, index)
    } else {
        None
    };
    let pos = dequantize(&mut track.events, index, off, true);
    if !restore && grid > 1 {
        let new = (pos + grid / 2) / grid * grid;
        set_position_from(&mut track.events, index, off, pos, new, 3, true);
    }
    let mut ids: Vec<_> = (0..track.events.len()).collect();
    resort_tracking(track, &mut ids);
    Ok(ids.iter().position(|&id| id == index))
}

fn quick_insert(
    img: &SonImage,
    track: &mut TrackBlock,
    index: Option<usize>,
    note: bool,
) -> EditResult<usize> {
    let (i, pos) = match index {
        Some(i) => (i, track.events.get(i).ok_or(STALE)?.position()),
        None if track.events.is_empty() => (0, TICK_ORIGIN),
        None => return Err(STALE),
    };
    // The shortcut writes immediately before the cursor and then
    // reorders notes by pitch. Inserting after equal-time records changes
    // the order for same-pitch attacks and adjacent controller changes.
    if note {
        let length = 95 * (img.ticks_per_quarter() / 192);
        let end = position(i64::from(pos) - i64::from(TICK_ORIGIN) + i64::from(length))?;
        track.events.insert(i, Event::new(9, 64, pos, 64, 0, 16));
        track.insert_event(Event::new(9, 64, end, 0, 0, 16));
    } else {
        track.events.insert(i, Event::new(11, 1, pos, 0, 0, 16));
    }
    let mut ids: Vec<_> = (0..track.events.len()).collect();
    crate::quantize::resort_tracking(track, &mut ids);
    ids.iter().position(|&id| id == i).ok_or(INVALID)
}

fn comment(ev: &mut Event, text: &str) -> EditResult<()> {
    if !crate::edit::comment_layout(ev) {
        return Err(READ_ONLY);
    }
    if text.chars().any(char::is_control) || !crate::score::valid_text(text) {
        return Err("Comments must fit 80 encoded Atari bytes.");
    }
    let blank = Event::pack_ext([0; 6], 2);
    if text.trim().is_empty() {
        if ev.ext.len() > 1 {
            ev.ext.truncate(usize::from(ev.ext[0] != blank));
        }
    } else {
        ev.ext.resize(1, blank);
        ev.ext.extend(crate::score::text_records(text));
    }
    Ok(())
}

// E accepts sub-beat loop markers. Only an exact number of quarter
// notes can also be represented in the legacy two-byte header field.
fn loop_header(img: &SonImage, target: i64) -> [u8; 2] {
    let tpq = i64::from(img.ticks_per_quarter());
    let beats = if target >= 0 && target % tpq == 0 {
        (target / tpq) as u16
    } else {
        u16::MAX
    };
    beats.to_be_bytes()
}

/// E / Shift+I moves the suffix in *record order*, including releases
/// belonging to earlier notes. It clears quantize memory on the cursor
/// alone. Do not split a transmission by starting at an arbitrary packet.
fn move_records(
    img: &SonImage,
    t: &mut TrackBlock,
    index: usize,
    value: i32,
    insert_mode: bool,
) -> EditResult<Option<usize>> {
    let selected = t.events.get(index).ok_or(STALE)?;
    if !movable(selected) && !crate::edit::is_loop_marker(selected) {
        return Err(READ_ONLY);
    }
    let delta = i64::from(position(value.into())?) - i64::from(selected.position());
    if delta == 0 {
        return Ok(Some(index));
    }
    let count = if insert_mode { t.events.len() - index } else { 1 };
    for ev in &mut t.events[index..index + count] {
        let target = i64::from(ev.position()) - i64::from(TICK_ORIGIN) + delta;
        ev.set_position(position(target)?);
        if crate::edit::is_loop_marker(ev) {
            t.header[0x12..0x14].copy_from_slice(&loop_header(img, target));
        }
    }
    if matches!(t.events[index].status(), 4 | 8..=14) {
        crate::quantize::set_quant(&mut t.events[index], 16);
    }
    let mut ids: Vec<_> = (0..t.events.len()).collect();
    crate::functions::resort_tracking(t, false, &mut ids);
    Ok(ids.iter().position(|&id| id == index))
}

fn shift(
    t: &mut TrackBlock,
    indices: &[usize],
    delta: Option<i32>,
    copy: bool,
) -> EditResult<Option<usize>> {
    if indices.is_empty() {
        return Err("Select at least one event.");
    }
    let mut selected = BTreeSet::new();
    let links = partners(t);
    for &i in indices {
        let e = t.events.get(i).ok_or(STALE)?;
        if !movable(e) {
            return Err(READ_ONLY);
        }
        selected.insert(i);
        if let Some(pair) = links[i] {
            selected.insert(pair);
        }
    }
    if delta == Some(0) && !copy {
        return Ok(selected.first().copied());
    }
    let mut added = Vec::new();
    if let Some(offset) = delta {
        for &i in &selected {
            let mut event = t.events[i].clone();
            let target = i64::from(event.position()) - i64::from(TICK_ORIGIN) + i64::from(offset);
            event.set_position(position(target)?);
            if offset != 0 && matches!(event.status(), 8..=14) {
                crate::quantize::set_quant(&mut event, 16);
            }
            added.push(event);
        }
    }
    let mut first = selected.first().copied().unwrap();
    if !copy {
        let mut i = 0;
        t.events.retain(|_| {
            let keep = !selected.contains(&i);
            i += 1;
            keep
        });
    }
    if !added.is_empty() {
        // Merge once for long controller lanes. The editor's insertion
        // rule still handles ties without sorting untouched records.
        added.sort_by_key(Event::position);
        first = usize::MAX;
        let mut old = std::mem::take(&mut t.events).into_iter().peekable();
        t.events.reserve(old.len() + added.len());
        for ev in added {
            while let Some(before) = old.next_if(|e| e.position() <= ev.position()) {
                t.events.push(before);
            }
            first = first.min(t.insert_event(ev));
        }
        t.events.extend(old);
    }
    Ok((!t.events.is_empty()).then(|| first.min(t.events.len() - 1)))
}

fn handshake(ev: &mut Event, command: i32, value: i32) -> EditResult<()> {
    if crate::sysex::decode_sysex_handshake(ev).is_none() || !ev.ext.is_empty() {
        return Err(READ_ONLY);
    }
    if !matches!(command, 120 | 125..=127) || !(0..=255).contains(&value) {
        return Err(INVALID);
    }
    // The event list uses all eight bits, even for the two wait commands
    // that mask to seven during transmission. Keep the low channel bits,
    // tick and timing correction intact.
    let byte = value as u8;
    ev.set_data1(command as u8);
    ev.set_data2(byte & 127);
    ev.set_channel((ev.channel() & 7) | ((byte >> 4) & 8));
    Ok(())
}

fn set(t: &mut TrackBlock, index: usize, field: Field, value: i32) -> EditResult<Option<usize>> {
    let ev = t.events.get(index).ok_or(STALE)?;
    if crate::sysex::decode_sysex_handshake(ev).is_some() {
        let (command, data) = match field {
            Field::Data1 => (value, i32::from(crate::sysex::handshake_value(ev))),
            Field::Data2 => (i32::from(ev.data1()), value),
            _ => return Err(READ_ONLY),
        };
        handshake(&mut t.events[index], command, data)?;
        return Ok(Some(index));
    }
    // The two decimal columns in SysExcl are the lead data bytes.
    // A direct edit never moves the packet past its waits or extensions.
    let lead = ev.status() == 15 && matches!(field, Field::Data1 | Field::Data2);
    if !lead && !movable(ev) {
        return Err(READ_ONLY);
    }
    let midi = lead || matches!(ev.status(), 8..=14);
    let linked = matches!(ev.status(), 8 | 9);
    let pair = if linked { partners(t)[index] } else { None };
    match field {
        Field::FileTick => {
            let at = position(value.into())?;
            if ev.position() == at {
                return Ok(Some(index));
            }
            if ev.is_note_off() {
                if pair.is_some_and(|on| at < t.events[on].position()) {
                    return Err("A release cannot precede its attack.");
                }
                let mut moved = t.events.remove(index);
                moved.set_position(at);
                crate::quantize::set_quant(&mut moved, 16);
                return Ok(Some(t.insert_event(moved)));
            }
            return shift(t, &[index], Some(at as i32 - ev.position() as i32), false);
        }
        Field::Length if ev.is_note_on() && value >= 0 => {
            let end =
                position(i64::from(ev.position()) - i64::from(TICK_ORIGIN) + i64::from(value))?;
            let mut off = if let Some(i) = pair {
                if t.events[i].position() == end {
                    return Ok(Some(index));
                }
                t.events.remove(i)
            } else {
                Event::new(9, ev.data1(), end, 0, ev.channel(), 16)
            };
            off.set_position(end);
            crate::quantize::set_quant(&mut off, 16);
            t.insert_event(off);
        }
        Field::Command => set_command(&mut t.events[index], value)?,
        Field::Channel
            if (midi || ev.status() == 7 && (5..=12).contains(&ev.data1()))
                && (0..16).contains(&value) =>
        {
            t.events[index].set_channel(value as u8);
            if let Some(i) = pair {
                t.events[i].set_channel(value as u8);
            }
        }
        Field::Data1 if midi && (0..128).contains(&value) => {
            t.events[index].set_data1(value as u8);
            if let Some(i) = pair {
                t.events[i].set_data1(value as u8);
            }
        }
        Field::Data2 if midi && !matches!(ev.status(), 12 | 13) && (0..128).contains(&value) => {
            if ev.is_note_on() && value == 0 {
                return Err("An attack needs a velocity of at least 1.");
            }
            if ev.is_note_off() && value > 0 {
                t.events[index].set_status(8);
            }
            t.events[index].set_data2(value as u8);
        }
        Field::Bend if ev.status() == 14 && (-8192..=8191).contains(&value) => {
            let bend = value + 8192;
            t.events[index].set_data1((bend & 127) as u8);
            t.events[index].set_data2((bend >> 7) as u8);
        }
        Field::ViaNoteOn if ev.is_note_off() && matches!(value, 0 | 1) => {
            if value == 1 {
                t.events[index].set_data2(0);
            }
            t.events[index].set_status(if value == 1 { 9 } else { 8 });
        }
        _ => return Err(INVALID),
    }
    Ok(Some(index))
}

/// MIDI In in the event list. The cursor chooses which data bytes arrive.
/// The recorded channel, time, quantize memory and extensions are untouched.
/// Keep both bytes and the paired release in a single undo transaction.
fn midi_input(
    t: &mut TrackBlock,
    index: usize,
    column: MidiColumn,
    bytes: &[u8],
) -> EditResult<Option<usize>> {
    let e = t.events.get(index).ok_or(STALE)?;
    let status = e.status();
    if !matches!(status, 9..=14) || e.is_note_off() {
        return Err("Select an attack, controller, program, pressure or pitch wheel event.");
    }
    let size = if matches!(status, 12 | 13) { 2 } else { 3 };
    if bytes.len() != size
        || bytes[0] >> 4 != status
        || bytes[1..].iter().any(|&b| b > 127)
        || status == 9 && bytes[2] == 0
    {
        return Err("Send a matching MIDI event.");
    }
    if column != MidiColumn::Data2 {
        set(t, index, Field::Data1, bytes[1] as i32)?;
    }
    if column != MidiColumn::Data1 {
        // A one-data-byte status writes 0 to the unused second field.
        // Most songs already carry 0 there, imported ones can differ.
        t.events[index].set_data2(bytes.get(2).copied().unwrap_or(0));
    }
    Ok(Some(index))
}

/// Event edit shortcuts C:2d2d4 and C:2d428 build a temporary Transform
/// model at C:33516. No stored set changes. "Keep" only reverses the Data 1
/// filter for notes, controllers and P_USER. The other statuses delete all.
fn fast(
    img: &SonImage,
    slot: u16,
    index: usize,
    field: Field,
    action: FastAction,
) -> EditResult<(TrackBlock, Option<usize>)> {
    use crate::functions::events::{
        run_transform_worker, Cond, Result16, Scan, SetMode, TransformSet, SET_LEN,
    };
    let track = img.track(slot).ok_or(STALE)?;
    let src = track.events.get(index).ok_or(STALE)?;
    let deleting = matches!(action, FastAction::Delete | FastAction::Keep);
    if !(9..=14).contains(&src.status()) && !(deleting && src.status() == 7 && movable(src))
        || src.is_note_off()
    {
        return Err("Choose an attack or a supported MIDI event.");
    }
    let mut set = TransformSet::from_bytes(&[0; SET_LEN]);
    set.status_cond = true;
    set.status = src.status() << 4;
    set.result_status = set.status;
    set.result_channel = Result16::Field(-2);
    set.result_data1 = Result16::Field(-3);
    set.result_data2 = Result16::Field(-4);
    set.result_length = -1;
    if deleting {
        if src.status() == 7
            && action == FastAction::Keep
            && track
                .events
                .iter()
                .any(|ev| ev.status() == 7 && !movable(ev))
        {
            return Err("This track includes protected setup or timing data.");
        }
        set.mode = SetMode::Delete;
        if matches!(src.status(), 7 | 9 | 11) {
            set.data1 = (src.data1(), src.data1() + 1);
            set.data1_cond = if action == FastAction::Keep {
                Cond::Outside
            } else {
                Cond::Equal
            };
        }
    } else {
        match field {
            Field::Channel => set.result_channel = Result16::Value(src.channel().into()),
            Field::Data1 => set.result_data1 = Result16::Value(src.data1().into()),
            Field::Data2 => set.result_data2 = Result16::Value(src.data2().into()),
            Field::Length if src.is_note_on() => {
                let j = crate::quantize::note_off_of(&track.events, index)
                    .ok_or("This note has no linked release.")?;
                let len = track.events[j].position() as i64 - src.position() as i64;
                if !(1..=32767).contains(&len) {
                    return Err("Choose a note from 1 to 32767 ticks long.");
                }
                set.result_length = len as i16;
            }
            _ => return Err("Choose channel, data 1, data 2 or length."),
        }
    }
    let mut scan = Scan {
        start: if deleting { 0 } else { index + 1 },
        one: action == FastAction::Next,
        ..Default::default()
    };
    let (mut t, _) = run_transform_worker(img, slot, &set, &mut || 0, &mut scan).ok_or(INVALID)?;
    if scan.matches == 0 {
        return Err("No matching events to edit.");
    }
    if deleting {
        crate::functions::compact(&mut t);
    }
    let focus = if deleting {
        None
    } else if scan.one {
        scan.first
    } else {
        Some(index)
    };
    // Keep the intended field cursor after reordering. The worker already
    // updated the attack and release before the final time and pitch sort.
    let mut ids: Vec<usize> = (0..t.events.len()).collect();
    crate::functions::resort_tracking(&mut t, false, &mut ids);
    Ok((t, focus.and_then(|id| ids.iter().position(|&v| v == id))))
}

/// Return the first affected index (if any) after sorting. The UI refreshes
/// from the actual saved bytes, including the new revision and paired indices.
pub fn apply(
    img: &mut SonImage,
    slot: u16,
    expected_source: u16,
    revision: &str,
    edit: EventEdit,
) -> EditResult<Option<usize>> {
    let (src, data, actual) = source(img, slot).ok_or(STALE)?;
    if expected_source != src || revision != actual {
        return Err(STALE);
    }
    let mut t = data.into_owned();
    let selected = match edit {
        EventEdit::Handshake { index, command, value } => {
            handshake(t.events.get_mut(index).ok_or(STALE)?, command, value)?;
            Some(index)
        }
        EventEdit::Comment { index, text } => {
            comment(t.events.get_mut(index).ok_or(STALE)?, &text)?;
            Some(index)
        }
        EventEdit::Ripple { index, value } => move_records(img, &mut t, index, value, true)?,

        EventEdit::Quantize {
            index,
            division,
            restore,
        } => quantize_one(img, &mut t, index, division, restore)?,
        EventEdit::QuickInsert { index, note } => Some(quick_insert(img, &mut t, index, note)?),
        EventEdit::Matrix { notes, erase } => matrix(&mut t, &notes, &erase, None)?,
        EventEdit::AtariStamp {
            cursor,
            notes,
            erase,
        } => matrix(&mut t, &notes, &erase, Some(cursor))?,
        EventEdit::Fast {
            index,
            field,
            action,
        } => {
            let (result, focus) = fast(img, src, index, field, action)?;
            t = result;
            focus
        }
        EventEdit::Undo => {
            if img.param_u16(0x24) != src {
                return Err("Undo belongs to another track.");
            }
            return crate::functions::undo_track(img)
                .map(|_| None)
                .ok_or("No event edit to undo.");
        }
        EventEdit::MidiInput {
            index,
            column,
            bytes,
        } => midi_input(&mut t, index, column, &bytes)?,
        EventEdit::Text { index, text } => {
            return with_track_undo(img, src, |img, slot| {
                set_symbol_text(img, slot, index, &text).then_some(Some(index))
            })
            .ok_or("Text must fit 80 encoded Atari bytes.");
        }
        EventEdit::Insert { file_tick, record } => {
            Some(insert(img, &mut t, position(file_tick.into())?, record)?)
        }
        EventEdit::Set {
            index,
            field: Field::FileTick,
            value,
        } if t.events.get(index).is_some_and(crate::edit::is_loop_marker) => {
            move_records(img, &mut t, index, value, false)?
        }
        EventEdit::Set { index, field, value } => set(&mut t, index, field, value)?,
        EventEdit::Shift {
            indices,
            delta,
            copy,
        } => shift(&mut t, &indices, Some(delta), copy)?,
        EventEdit::Delete { indices } => shift(&mut t, &indices, None, false)?,
    };
    with_optional_track(img, src, |img, slot| {
        let dest = img.track_mut(slot)?;
        dest.header[0x12..0x14].copy_from_slice(&t.header[0x12..0x14]);
        dest.events = t.events;
        Some(selected)
    })
    .ok_or("Cannot save this track.")
}
