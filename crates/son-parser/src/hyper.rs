//! Hyper Edit, C:23214, 2476c..250d0. Positions passed by the editor
//! are signed file ticks relative to bar one, including half-view ticks.
use crate::image::{Event, SonImage, TrackBlock, TICK_ORIGIN};
use crate::rmg::{HyperLane, HyperSet};

/// Per-track Hyper Edit view state (`trk_hdr +0x0C`, `C:0x1de56`, `C:0x20e04`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct HyperTrackState {
    /// Bit 3 (`0x08`): HYPER Display enabled.
    pub enabled: bool,
    /// Bits 2..0 (`0x07`): selected Hyper Edit set index (`0..=7`).
    pub set_index: u8,
}

/// Read per-track Hyper Edit view state from `trk_hdr[0x0C]` (`C:0x1de56`).
pub fn read_track_hyper_state(img: &SonImage, slot: u16) -> Option<HyperTrackState> {
    let t = img.track(slot)?;
    let b = t.header[0x0C];
    Some(HyperTrackState {
        enabled: (b & 0x08) != 0,
        set_index: b & 0x07,
    })
}

/// Write per-track Hyper Edit view state to `trk_hdr[0x0C]`, preserving upper nibble (`0xF0`)
/// per `C:0x20e1e`.
pub fn write_track_hyper_state(img: &mut SonImage, slot: u16, state: HyperTrackState) -> bool {
    let Some(t) = img.track_mut(slot) else {
        return false;
    };
    let prev = t.header[0x0C];
    t.header[0x0C] = (prev & 0xF0) | (u8::from(state.enabled) << 3) | (state.set_index & 0x07);
    true
}

/// Raw file ticks in a display column, C:46d8a. Unlike the grid table
/// the same zoom uses the same number of raw ticks at both resolutions.
pub const ZOOM: [u32; 11] = [1, 2, 3, 4, 6, 8, 12, 16, 24, 48, 96];

fn value(ev: &Event) -> u8 {
    match ev.status() {
        7 if ev.data1() == 1 => ((ev.channel() & 8) << 3) | (ev.data2() >> 1),
        12 | 13 => ev.data1(),
        _ => ev.data2(),
    }
}

fn write(ev: &mut Event, v: u8) {
    let v = v.min(127);
    match ev.status() {
        7 if ev.data1() == 1 => {
            ev.set_channel((ev.channel() & 7) | ((v >> 3) & 8));
            ev.set_data2((v << 1) & 127);
        }
        9 => ev.set_data2(v.max(1)),
        12 | 13 => ev.set_data1(v),
        _ => ev.set_data2(v),
    }
}

pub(crate) fn offset(track: &mut TrackBlock, set: &HyperSet, idx: usize, delta: i16) -> usize {
    let Some(lane) = set
        .lanes
        .get(idx)
        .filter(|l| l.enabled() && l.status_channel < 0xf0)
    else {
        return 0;
    };
    let mut count = 0;
    for ev in &mut track.events {
        if lane.matches_event(ev, set.all_channels) {
            let v = (i32::from(value(ev)) + i32::from(delta)).clamp(0, 127) as u8;
            write(ev, v);
            count += 1;
        }
    }
    count
}

fn erase(track: &mut TrackBlock, mut test: impl FnMut(&Event) -> bool) -> usize {
    let mut remove = Vec::with_capacity(track.events.len());
    let mut count = 0;
    let mut notes = false;
    for e in &track.events {
        let yes = test(e);
        if yes {
            count += 1;
            notes |= e.is_note_on();
        }
        remove.push(yes);
    }
    if count == 0 {
        return 0;
    }
    if notes {
        for note in track.notes() {
            if remove[note.on_index] {
                if let Some(off) = note.off_index {
                    remove[off] = true;
                }
            }
        }
    }
    let mut iter = remove.into_iter();
    track.events.retain(|_| !iter.next().unwrap());
    count
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Point {
    pub tick: u32,
    pub value: u8,
    pub force: bool,
    pub erase: bool,
    pub alt: bool,
    pub start: u32,
    pub fixed: u8,
}

impl Point {
    pub(crate) fn draw(tick: u32, value: u8) -> Self {
        Self {
            tick,
            value,
            force: false,
            erase: false,
            alt: false,
            start: 0,
            fixed: 64,
        }
    }
}

fn inside(e: &Event, center: u32, half: u32, start: u32) -> bool {
    let t = e.position();
    t >= start && t >= center.saturating_sub(half) && t < center + half
}

fn closest(
    track: &TrackBlock,
    lane: &HyperLane,
    all: bool,
    at: Point,
    center: u32,
    half: u32,
) -> Option<usize> {
    // C:2492e. Inside the cell, distance is measured to the unsnapped
    // pointer. For ties, take the later record, except for exact hits.
    let mut dist = u32::MAX;
    let mut best = None;
    for (i, e) in track.events.iter().enumerate() {
        if !inside(e, center, half, at.start) || !lane.matches_event(e, all) {
            continue;
        }
        let d = e.position().abs_diff(at.tick);
        if d == 0 {
            return Some(i);
        }
        if d <= dist {
            dist = d;
            best = Some(i);
        }
    }
    best
}

pub(crate) fn paint(
    track: &mut TrackBlock,
    set: &HyperSet,
    idx: usize,
    at: Point,
    hi: bool,
) -> bool {
    let Some(lane) = set
        .lanes
        .get(idx)
        .filter(|l| l.enabled() && l.status_channel < 0xf0)
    else {
        return false;
    };
    let half = lane.half_grid(hi) as u32;
    let center = lane.snap_tick(at.tick.min(0xffc00) as i32, hi) as u32;
    let all = set.all_channels;
    if at.erase {
        return erase(track, |e| {
            (!at.alt || e.position() == at.tick)
                && inside(e, center, half, at.start)
                && lane.matches_event(e, all)
        }) != 0;
    }
    let status = lane.status_channel >> 4;
    let v = if status == 9 && set.fixed_velocity {
        at.fixed
    } else {
        at.value
    };
    if let Some(i) = closest(track, lane, all, at, center, half) {
        if at.alt {
            return false;
        }
        let time = track.events[i].position();
        let end = time + ZOOM[set.zoom_idx.min(10) as usize];
        for e in &mut track.events {
            if (time..end).contains(&e.position()) && lane.matches_event(e, all) {
                write(e, v);
            }
        }
        return true;
    }
    if !(set.auto_insert || at.force || at.alt)
        || (status == 9 && lane.data1 == 0)
        || center < at.start
    {
        return false;
    }
    if let Some(group) = set.hhat_choke_group(idx) {
        erase(track, |e| {
            group.clone().any(|i| {
                let other = &set.lanes[i];
                i != idx
                    && other.status_channel < 0xf0
                    && inside(e, center, half.min(other.half_grid(hi) as u32), 0)
                    && other.matches_event(e, all)
            })
        });
    }
    let channel = lane.status_channel & 15;
    let mut event = Event::new(status, lane.data1 & 127, center, 0, channel, 16);
    write(&mut event, v);
    // The Atari opens space before the first event at this clock, then
    // sorts. Appending to the end reverses same-pitch release/retrigger ties.
    let insert = track
        .events
        .iter()
        .position(|e| e.position() >= center)
        .unwrap_or(track.events.len());
    track.events.insert(insert, event);
    if status == 9 {
        let off = (center + lane.length.clamp(1, 999) as u32).min(0xffff0);
        track.events.insert(
            insert + 1,
            Event::new(9, lane.data1 & 127, off, 0, channel, 16),
        );
    }
    crate::functions::resort(track);
    true
}

pub(crate) fn draw(
    img: &mut SonImage,
    slot: u16,
    set: &HyperSet,
    idx: usize,
    tick: u32,
    value: u8,
) -> bool {
    let hi = img.ticks_per_quarter() > 192;
    let at = Point::draw(tick, value);
    if let Some(t) = img.track_mut(slot) {
        return paint(t, set, idx, at, hi);
    }
    if img.block_index(slot).is_some() {
        return false;
    }
    crate::edit::with_optional_track(img, slot, |img, slot| {
        paint(img.track_mut(slot)?, set, idx, at, hi).then_some(())
    })
    .is_some()
}

const INVALID: &str = "Invalid Hyper Edit lane, position or value.";
const STALE: &str = "The track or Hyper Set changed. Reload the lanes before editing.";
const MISSING: &str = "This song needs a 3.21 setup block for Hyper Edit.";
const TOO_LONG: &str = "This stroke is too long. Draw it in shorter sections.";
type EditResult<T> = Result<T, &'static str>;

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Hit {
    pub event_index: usize,
    pub file_tick: i32,
    pub value: u8,
    pub key: u8,
    pub channel: u8,
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct HyperSnapshot {
    pub source_slot: u16,
    pub set_index: usize,
    pub set: HyperSet,
    pub file_tick_scale: u32,
    pub zoom: [u32; 11],
    pub grids: [u32; 10],
    pub revision: String,
    pub lanes: Vec<Vec<Hit>>,
    pub can_undo: bool,
}

fn revision(img: &SonImage, track: &str, idx: usize) -> Option<String> {
    use crate::rmg::{slot7_body, S7_HYPER_LANES, S7_HYPER_SETS};
    let b = slot7_body(img)?;
    if idx >= 8 {
        return None;
    }
    // A set conversion also reads the destination. Bind gestures to the
    // full 2 KiB bank so reordering a different page invalidates the preview.
    let mut hash = 0xcbf29ce484222325u64;
    for &v in b.get(S7_HYPER_SETS..S7_HYPER_LANES + 8 * 256)? {
        hash = (hash ^ u64::from(v)).wrapping_mul(0x100000001b3);
    }
    Some(format!("{track}-{idx}-{hash:016x}"))
}

pub fn snapshot(img: &SonImage, slot: u16, idx: usize) -> Option<HyperSnapshot> {
    let (source_slot, data, rev) = crate::roll::source(img, slot)?;
    let set = HyperSet::from_image(img)?.into_iter().nth(idx)?;
    let file_tick_scale = img.ticks_per_quarter() / 192;
    let lanes = set
        .lanes
        .iter()
        .map(|l| {
            data.events
                .iter()
                .enumerate()
                .filter(|(_, ev)| l.matches_event(ev, set.all_channels))
                .map(|(event_index, ev)| Hit {
                    event_index,
                    file_tick: ev.position() as i32 - TICK_ORIGIN as i32,
                    value: value(ev),
                    key: ev.data1(),
                    channel: ev.channel(),
                })
                .collect()
        })
        .collect();
    Some(HyperSnapshot {
        source_slot,
        set_index: idx,
        revision: revision(img, &rev, idx)?,
        file_tick_scale,
        set,
        zoom: ZOOM,
        grids: crate::rmg::HYPER_QUA_TICKS.map(|v| u32::from(v) * file_tick_scale),
        lanes,
        can_undo: img.param_u16(0x24) == source_slot,
    })
}

#[derive(Clone, Copy, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Pointer {
    pub file_tick: i32,
    pub value: u8,
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(
        tag = "kind",
        rename_all = "camelCase",
        rename_all_fields = "camelCase"
    )
)]
pub enum HyperEdit {
    Stroke {
        lane: usize,
        points: Vec<Pointer>,
        erase: bool,
        force: bool,
        alt: bool,
        start: i32,
        fixed: u8,
    },
    Offset {
        lane: usize,
        delta: i16,
    },
    Clean {
        lane: usize,
    },
    Groove {
        lane: usize,
        groove: i8,
    },
    Copy {
        lane: usize,
        to: usize,
    },
    Convert {
        lane: usize,
        status_channel: u8,
        data1: u8,
    },
    ConvertSet {
        target: usize,
    },
}

fn position(t: i32) -> EditResult<u32> {
    let tick = i64::from(t) + i64::from(TICK_ORIGIN);
    (0..=0xffc00)
        .contains(&tick)
        .then_some(tick as u32)
        .ok_or(INVALID)
}

fn command_lane(set: &HyperSet, idx: usize) -> EditResult<&HyperLane> {
    let l = set.lanes.get(idx).ok_or(INVALID)?;
    if !(0x70..0xf0).contains(&l.status_channel) || l.data1 > 127 {
        return Err("Choose an enabled lane. Use the SysEx editor for device messages.");
    }
    if l.status_channel >> 4 == 7 && !matches!(l.data1,1..=12|21..=25|50|100|101) {
        return Err("Choose a supported P_USER command. Edit special records in their own editor.");
    }
    Ok(l)
}

fn cleanup(t: &mut TrackBlock, set: &HyperSet, lane: usize, hi: bool) -> EditResult<()> {
    let active = command_lane(set, lane)?;
    let group = set
        .hhat_choke_group(lane)
        .ok_or("Turn on Hi-hat for a group of adjacent instruments.")?;
    let mut centers: Vec<_> = t
        .events
        .iter()
        .filter(|e| active.matches_event(e, set.all_channels))
        .map(Event::position)
        .collect();
    centers.sort_unstable();
    erase(t, |e| {
        group.clone().any(|i| {
            let other = &set.lanes[i];
            if i == lane
                || other.status_channel >= 0xf0
                || !other.matches_event(e, set.all_channels)
            {
                return false;
            }
            let h = active.half_grid(hi).min(other.half_grid(hi)) as u32;
            let n = centers.partition_point(|&p| p + h <= e.position());
            centers.get(n).is_some_and(|&p| inside(e, p, h, 0))
        })
    });
    Ok(())
}

// C:259c6..25b36. Channel assignment follows All Channels. A note
// destination updates the paired release as well. When converting an
// attack to a controller the release stays in the track (3.21 behavior).
fn convert(
    t: &mut TrackBlock,
    from: &HyperLane,
    to: &HyperLane,
    all: bool,
    copy: bool,
) -> EditResult<()> {
    if !from.enabled()
        || !to.enabled()
        || (from.status_channel, from.data1) == (to.status_channel, to.data1)
    {
        return Ok(());
    }
    if !(0x80..0xf0).contains(&from.status_channel)
        || !(0x80..0xf0).contains(&to.status_channel)
        || to.data1 > 127
    {
        return Err("Convert between MIDI channel events only.");
    }
    let status = to.status_channel >> 4;
    let change = |e: &mut Event| {
        if !all {
            e.set_channel(to.status_channel & 15)
        }
        e.set_data1(to.data1);
    };
    let pairs = crate::quantize::paired_releases(t);
    let mut copies = Vec::new();
    for (on, off) in pairs.into_iter().enumerate() {
        let e = &t.events[on];
        if !from.matches_event(e, all) {
            continue;
        }
        if !e.ext.is_empty() && (copy || e.status() != status) {
            return Err("This conversion would separate attached notation or extension data.");
        }
        let v = value(e);
        let note = e.is_note_on() && status == 9;
        let mut dest = e.clone();
        change(&mut dest);
        dest.set_status(status);
        write(&mut dest, v);
        if copy {
            copies.push((on, dest))
        } else {
            t.events[on] = dest
        }
        if let Some(off) = off.filter(|_| note) {
            let mut release = t.events[off].clone();
            change(&mut release);
            if copy {
                copies.push((off, release))
            } else {
                t.events[off] = release
            }
        }
    }
    if !copies.is_empty() {
        let old = std::mem::take(&mut t.events);
        copies.sort_unstable_by_key(|k| k.0);
        t.events.reserve(old.len() + copies.len());
        let mut extra = copies.into_iter().peekable();
        for (i, e) in old.into_iter().enumerate() {
            if extra.peek().is_some_and(|(at, _)| *at == i) {
                t.events.push(extra.next().unwrap().1);
            }
            t.events.push(e);
        }
    }
    Ok(())
}

fn apply_to_track(
    img: &SonImage,
    slot: u16,
    t: &mut TrackBlock,
    sets: &[HyperSet],
    idx: usize,
    edit: HyperEdit,
) -> EditResult<Option<HyperSet>> {
    let hi = img.ticks_per_quarter() > 192;
    let set = sets.get(idx).ok_or(INVALID)?;
    match edit {
        HyperEdit::Clean { lane } => cleanup(t, set, lane, hi)?,
        HyperEdit::Groove { lane, groove } => {
            let l = command_lane(set, lane)?;
            if !crate::quantize::groove_instrument(img, slot, t, groove, |e| {
                l.matches_event(e, set.all_channels)
            }) {
                return Err(INVALID);
            }
        }
        HyperEdit::Copy { lane, to } => {
            let from = command_lane(set, lane)?;
            let to = command_lane(set, to)?;
            convert(t, from, to, set.all_channels, true)?;
        }
        HyperEdit::Convert {
            lane,
            status_channel,
            data1,
        } => {
            let from = command_lane(set, lane)?;
            let mut changed = set.clone();
            let to = &mut changed.lanes[lane];
            to.status_channel = status_channel;
            to.data1 = data1;
            if !(0x80..0xf0).contains(&status_channel) || data1 > 127 {
                return Err(INVALID);
            }
            convert(t, from, to, set.all_channels, false)?;
            return Ok(Some(changed));
        }
        HyperEdit::ConvertSet { target } => {
            let dest = sets.get(target).ok_or(INVALID)?;
            // C:25b38 proceeds in increasing lane order. Events moved to
            // a later instrument can therefore be converted a second time.
            for (from, to) in set.lanes.iter().zip(&dest.lanes) {
                convert(t, from, to, dest.all_channels, false)?;
            }
        }
        HyperEdit::Offset { lane, delta } => {
            command_lane(set, lane)?;
            if !(-127..=127).contains(&delta) {
                return Err(INVALID);
            }
            if delta != 0 {
                offset(t, set, lane, delta);
            }
        }
        HyperEdit::Stroke {
            lane,
            points,
            start,
            force,
            alt,
            erase,
            fixed,
        } => {
            let l = command_lane(set, lane)?;
            let start = position(start)?;
            if points.is_empty() || !(1..=127).contains(&fixed) {
                return Err(INVALID);
            }
            if points.len() > 8192 {
                return Err(TOO_LONG);
            }
            let step = l.half_grid(hi) * 2;
            let mut prev: Option<i32> = None;
            let mut remaining = 8192usize;
            for p in points {
                let tick = position(p.file_tick)?;
                if tick < start || p.value > 127 {
                    return Err(INVALID);
                }
                let mut at = Point {
                    tick,
                    value: p.value,
                    force,
                    alt,
                    erase,
                    start,
                    fixed,
                };
                let center = l.snap_tick(tick as i32, hi);
                // Fill all cells crossed between samples, using the newly
                // sampled height in both directions (C:24e74).
                if let Some(old) = prev {
                    let delta: i32 = center - old;
                    let stride = delta.signum() * step;
                    let mut pos = old + stride;
                    while (pos - center).signum() == -stride.signum() && stride != 0 {
                        remaining = remaining.checked_sub(1).ok_or(TOO_LONG)?;
                        at.tick = pos as u32;
                        paint(t, set, lane, at, hi);
                        pos += stride;
                    }
                }
                remaining = remaining.checked_sub(1).ok_or(TOO_LONG)?;
                at.tick = tick;
                paint(t, set, lane, at, hi);
                prev = Some(center);
            }
        }
    }
    Ok(None)
}

/// A gesture is a single transaction. If validation fails, or a tablet
/// sends a second copy of the same stroke, retain the previous Undo.
pub fn apply(
    img: &mut SonImage,
    slot: u16,
    idx: usize,
    expected: &str,
    edit: HyperEdit,
) -> EditResult<bool> {
    let (src, data, rev) = crate::roll::source(img, slot).ok_or(STALE)?;
    if revision(img, &rev, idx).ok_or(MISSING)? != expected {
        return Err(STALE);
    }
    let mut sets = HyperSet::from_image(img).ok_or(MISSING)?;
    let mut after = data.as_ref().clone();
    let settings = apply_to_track(img, src, &mut after, &sets, idx, edit)?;
    let changed = after != *data;
    drop(data);
    if changed {
        crate::edit::with_optional_track(img, src, |img, slot| {
            img.track_mut(slot)?.events = after.events;
            Some(())
        })
        .ok_or(STALE)?;
    }
    if let Some(settings) = settings.filter(|s| s != &sets[idx]) {
        sets[idx] = settings;
        // The same layout check was already made by from_image.
        if !HyperSet::write_all_to_image(&sets, img) {
            return Err(MISSING);
        }
        return Ok(true);
    }
    Ok(changed)
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct HyperPreview {
    pub snapshot: HyperSnapshot,
    pub track_changed: bool,
    pub set_changed: bool,
    pub events_before: usize,
    pub events_after: usize,
    pub open_notes: i64,
    pub unmatched_releases: i64,
}

fn unpaired(t: &TrackBlock) -> (i64, i64) {
    let notes = t.notes();
    let pairs = notes.iter().filter(|n| n.off_index.is_some()).count() as i64;
    (
        notes.len() as i64 - pairs,
        t.events.iter().filter(|e| e.is_note_off()).count() as i64 - pairs,
    )
}

/// Execute the same command on an isolated copy for review. For bank
/// conversion show the destination page with the converted data.
pub fn preview(
    img: &SonImage,
    slot: u16,
    idx: usize,
    expected: &str,
    edit: HyperEdit,
) -> EditResult<HyperPreview> {
    let show = match edit {
        HyperEdit::ConvertSet { target } => target,
        _ => idx,
    };
    let mut work = img.clone();
    apply(&mut work, slot, idx, expected, edit)?;
    let snapshot = snapshot(&work, slot, show).ok_or(STALE)?;
    let (_, a, _) = crate::roll::source(img, slot).ok_or(STALE)?;
    let (_, b, _) = crate::roll::source(&work, slot).ok_or(STALE)?;
    let (on, off) = unpaired(&a);
    let (new_on, new_off) = unpaired(&b);
    Ok(HyperPreview {
        snapshot,
        track_changed: a.events != b.events,
        set_changed: crate::rmg::slot7_body(img) != crate::rmg::slot7_body(&work),
        events_before: a.events.len(),
        events_after: b.events.len(),
        open_notes: new_on - on,
        unmatched_releases: new_off - off,
    })
}
