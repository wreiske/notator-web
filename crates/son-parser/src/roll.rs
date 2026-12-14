//! Non-destructive editing of the source events behind a piano roll.
//!
//! A displayed note can have many occurrences and a different channel on
//! playback. Identify it by its original event in a specific track revision.
//! Positions here count *file* ticks from bar one, including odd 1/1536 ticks.

use crate::edit::source_slot;
use crate::image::{
    Event, SonImage, TrackBlock, SLOT_FIRST_TRACK, TICK_ORIGIN, TRACKS_PER_PATTERN,
};
use crate::song::Note;
use crate::view::{effective_channel, file_loop_ticks, EditSummary, VIEW_TPQ};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};

pub const LAST_TICK: u32 = 0xFFFFE - TICK_ORIGIN;

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct RollNote {
    /// None for a new event. Repeats refer to the same event, never copies.
    pub event_index: Option<usize>,
    /// Paste can retain an existing note's score attributes and extensions.
    pub copy_from: Option<usize>,
    pub start_file_tick: u32,
    /// None means the source has no release. Rendering a tail must not add one.
    pub end_file_tick: Option<u32>,
    pub key: u8,
    pub velocity: u8,
    pub channel: u8,
    pub release_velocity: u8,
    pub via_note_on: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct RollSnapshot {
    pub source_slot: u16,
    pub revision: String,
    pub file_tick_scale: u32,
    pub loop_file_ticks: u32,
    pub default_channel: u8,
    pub notes: Vec<RollNote>,
}

pub(crate) fn revision(img: &SonImage, slot: u16, t: &TrackBlock) -> String {
    fingerprint(img, slot, t, false)
}

/// Compare before and after a single-track edit, including Undo. Only a
/// verified note or display-only change can retain queued playback. Include
/// unknown extensions, timing commands, loop flags, routing and the linked source.
pub fn non_note_revision(img: &SonImage, target: u16) -> Option<(u16, String)> {
    let slot = source_slot(img, target)?;
    Some((slot, fingerprint(img, slot, img.track(slot)?, true)))
}

fn fingerprint(img: &SonImage, slot: u16, t: &TrackBlock, skip_notes: bool) -> String {
    // An optimistic concurrency check, not a security boundary. Include the
    // physical slot, resolution, and extension records, never heap offsets.
    let mut hash = 0xcbf29ce484222325u64;
    let mut feed = |bytes: &[u8]| {
        for b in bytes {
            hash = (hash ^ u64::from(*b)).wrapping_mul(0x100000001b3);
        }
    };
    feed(&slot.to_be_bytes());
    feed(&img.ticks_per_quarter().to_be_bytes());
    let mut header = t.header;
    if skip_notes {
        // The two saved grid selections already took effect in the
        // events. Undo can stamp the track name without changing playback.
        header[4] = 0;
        header[8] = 0;
        header[22..30].fill(0);
    }
    feed(&header);
    for ev in &t.events {
        if skip_notes && crate::edit::comment_layout(ev) {
            // Note attributes and MIDI event comments never go to the wire.
            if !matches!(ev.status(), 8 | 9) {
                feed(&ev.lead);
            }
            continue;
        }
        feed(&ev.lead);
        for ext in &ev.ext {
            feed(ext);
        }
    }
    format!("{hash:016x}")
}

fn editable(t: &TrackBlock, origin: u32) -> impl Iterator<Item = Note> {
    // Preserve lead-ins and damaged (backwards) pairs outside the edit set.
    t.notes()
        .into_iter()
        .filter(move |n| n.start >= origin && n.end.is_none_or(|end| end >= n.start))
}

fn read_note(t: &TrackBlock, n: &Note, origin: u32) -> RollNote {
    let off = n.off_index.map(|i| &t.events[i]);
    RollNote {
        event_index: Some(n.on_index),
        copy_from: None,
        start_file_tick: n.start - origin,
        end_file_tick: n.end.map(|end| end - origin),
        key: n.key,
        velocity: n.velocity,
        channel: n.channel,
        release_velocity: off.map_or(0, Event::data2),
        via_note_on: off.is_none_or(|e| e.status() == 9),
    }
}

/// Read an empty destination without materializing a track or overwriting Undo.
pub(crate) fn source(img: &SonImage, slot: u16) -> Option<(u16, Cow<'_, TrackBlock>, String)> {
    if (SLOT_FIRST_TRACK..crate::image::SLOT_COUNT as u16).contains(&slot)
        && img.block_index(slot).is_none()
    {
        let empty = TrackBlock::empty(img.track(crate::image::SLOT_SENTINEL)?.header);
        let rev = format!("empty-{}", revision(img, slot, &empty));
        return Some((slot, Cow::Owned(empty), rev));
    }
    let src = source_slot(img, slot)?;
    let t = img.track(src)?;
    Some((src, Cow::Borrowed(t), revision(img, src, t)))
}

pub fn snapshot(img: &SonImage, slot: u16) -> Option<RollSnapshot> {
    let (source_slot, data, revision) = source(img, slot)?;
    let t = &*data;
    let index = ((source_slot - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN) as u8;
    Some(RollSnapshot {
        source_slot,
        revision,
        file_tick_scale: img.ticks_per_quarter() / VIEW_TPQ,
        loop_file_ticks: file_loop_ticks(t),
        default_channel: effective_channel(t, index),
        notes: editable(t, TICK_ORIGIN)
            .map(|n| read_note(t, &n, TICK_ORIGIN))
            .collect(),
    })
}

const STALE: &str =
    "This track changed after the editor opened. Reopen it to use the latest version.";

/// Apply one validated batch to a source or a ghost's owner. Untouched events
/// retain their full bytes and order. A failed edit never consumes Undo.
pub fn apply(
    img: &mut SonImage,
    slot: u16,
    expected_source: u16,
    expected_revision: &str,
    notes: &[RollNote],
) -> Result<EditSummary, &'static str> {
    let (src, data, rev) = source(img, slot).ok_or(STALE)?;
    let t = &*data;
    if src != expected_source || rev != expected_revision {
        return Err(STALE);
    }
    let (summary, updated) = batch(t, notes, Mode::Roll)?;
    let Some(updated) = updated else {
        return Ok(summary);
    };
    if matches!(data, Cow::Owned(_)) {
        crate::edit::with_optional_track(img, src, |img, slot| {
            img.track_mut(slot)?.events = updated.events;
            Some(())
        })
        .ok_or("Unable to create track.")?;
    } else if *t != updated {
        crate::functions::commit_track_unmarked(img, src, updated);
    }
    Ok(summary)
}

/// A full piano roll starts at bar 1. Matrix changes just the indicated
/// events, including pickups. Its internal coordinates start at raw tick 0.
pub(crate) enum Mode<'a> {
    Roll,
    Matrix {
        erase: &'a [usize],
        cursor: Option<usize>,
    },
}

pub(crate) fn batch(
    t: &TrackBlock,
    notes: &[RollNote],
    mode: Mode<'_>,
) -> Result<(EditSummary, Option<TrackBlock>), &'static str> {
    let origin = match mode {
        Mode::Roll => TICK_ORIGIN,
        Mode::Matrix { .. } => 0,
    };
    let last = TICK_ORIGIN + LAST_TICK - origin;
    let originals: HashMap<_, _> = editable(t, origin).map(|n| (n.on_index, n)).collect();
    let mut used = HashSet::new();
    let mut summary = EditSummary {
        kept: 0,
        changed: 0,
        inserted: 0,
        deleted: 0,
    };
    let mut modified = HashMap::new();
    let mut order = crate::song::Revoicing::default();
    let mut additions: BTreeMap<u32, Vec<(Event, bool)>> = BTreeMap::new();

    for n in notes {
        if n.key > 127
            || !(1..=127).contains(&n.velocity)
            || n.channel > 15
            || n.release_velocity > 127
            || n.via_note_on && n.release_velocity != 0
            || n.end_file_tick.is_none() && n.release_velocity != 0
        {
            return Err("Invalid note, channel or velocity.");
        }
        if n.start_file_tick > last
            || n.end_file_tick
                .is_some_and(|end| end < n.start_file_tick || end > last)
        {
            return Err("Note extends outside the song's time range.");
        }
        if let Some(index) = n.event_index {
            if n.copy_from.is_some() || !used.insert(index) {
                return Err("Duplicate or ambiguous note reference.");
            }
            let old = originals.get(&index).ok_or(STALE)?;
            if n == &read_note(t, old, origin) {
                summary.kept += 1;
                continue;
            }
            summary.changed += 1;
            order.change(old, n.key, n.channel);
        } else {
            summary.inserted += 1;
        }
        let template = n
            .event_index
            .or(n.copy_from)
            .map(|i| originals.get(&i).ok_or(STALE))
            .transpose()?;
        let start = origin + n.start_file_tick;
        let moved = template.is_none_or(|old| old.start != start) || n.event_index.is_none();
        let old_off = template.and_then(|old| old.off_index);
        let new_pair = template.is_some_and(|old| {
            (old.end == Some(old.start)) != (n.end_file_tick == Some(n.start_file_tick))
        });
        let mut stage = |index: Option<usize>, ev: Event| {
            if let Some(i) = index.filter(|_| n.event_index.is_some()) {
                if !new_pair && t.events[i].position() == ev.position() {
                    modified.insert(i, Some(ev));
                    return;
                }
                modified.insert(i, None);
            }
            let ends_earlier = ev.is_note_off() && ev.position() > start;
            additions
                .entry(ev.position())
                .or_default()
                .push((ev, ends_earlier));
        };
        let mut on = template
            .map(|old| t.events[old.on_index].clone())
            .unwrap_or_else(|| Event::new(9, n.key, start, n.velocity, n.channel, 0x10));
        on.set_position(start);
        on.set_data1(n.key);
        on.set_data2(n.velocity);
        on.set_channel(n.channel);
        if moved {
            crate::quantize::set_quant(&mut on, 0x10);
        }
        stage(n.event_index, on);
        if let Some(end) = n.end_file_tick {
            let end = origin + end;
            let mut off = old_off
                .map(|i| t.events[i].clone())
                .unwrap_or_else(|| Event::new(9, n.key, end, 0, n.channel, 0x10));
            if moved || off.position() != end {
                crate::quantize::set_quant(&mut off, 0x10);
            }
            off.set_position(end);
            off.set_status(if n.via_note_on { 9 } else { 8 });
            off.set_data1(n.key);
            off.set_data2(n.release_velocity);
            off.set_channel(n.channel);
            stage(old_off, off);
        } else if let Some(i) = old_off.filter(|_| n.event_index.is_some()) {
            modified.insert(i, None);
        }
    }
    let mut remove = |n: &Note| {
        summary.deleted += 1;
        modified.insert(n.on_index, None);
        if let Some(i) = n.off_index {
            modified.insert(i, None);
        }
    };
    let cursor = match mode {
        Mode::Roll => {
            for n in originals.values().filter(|n| !used.contains(&n.on_index)) {
                remove(n);
            }
            None
        }
        Mode::Matrix { erase, cursor } => {
            for &index in erase {
                if !used.insert(index) {
                    return Err("A note cannot be changed and erased in the same stroke.");
                }
                remove(originals.get(&index).ok_or(STALE)?);
            }
            cursor
        }
    };
    if summary.changed + summary.inserted + summary.deleted == 0 {
        return Ok((summary, None));
    }

    // Merge by position once per batch. Equal-time insertions use the editor's
    // own tie rule. Do not re-sort existing controllers, flags or chords.
    order.prepare(originals.values());
    let mut updated = t.clone();
    let mut events = Vec::with_capacity(t.events.len());
    let mut pending = additions.into_iter().peekable();
    let mut gap = None;
    let flush = |events: &mut Vec<Event>, (_, group): (u32, Vec<(Event, bool)>), gap| {
        for (ev, ends_earlier) in group {
            crate::song::insert_note_at_cursor(events, ev, ends_earlier, gap);
        }
    };
    for (i, ev) in updated.events.into_iter().enumerate() {
        while let Some(group) = pending.next_if(|(pos, _)| *pos < ev.position()) {
            flush(&mut events, group, gap);
        }
        // Cursor indices refer to the unmodified snapshot. Translate
        // once, even when the stroke also lifted the current event.
        if cursor == Some(i) {
            gap = Some(events.len());
        }
        let Some(ev) = modified.remove(&i).unwrap_or(Some(ev)) else {
            continue;
        };
        order.append(&mut events, i, ev);
    }
    for group in pending {
        flush(&mut events, group, gap);
    }
    updated.events = events;
    Ok((summary, Some(updated)))
}
