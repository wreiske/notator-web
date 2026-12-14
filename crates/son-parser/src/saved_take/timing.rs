//! Timing from another complete performance. Never pair events by index,
//! since moving a chord or its releases can change their order.
use super::{revision, tracks, verified_copy, Comparison, Take};
use crate::image::{track_slot, Event, Record, SonImage, TrackBlock, SLOT_COUNT};
use crate::quantize::{H_GROOVE, H_QUANTIZE};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub enum TimingMatch {
    Available,
    OffsetsOnly,
    Same,
    DifferentEvents,
    Unavailable,
}

// The upper nibble of the status byte and all extensions are significant.
// Only channel messages have a displacement field we can safely ignore.
// Keep pseudo-events, score attributes and device data bit for bit.
fn payload(e: &Event) -> (Record, &[Record]) {
    let mut lead = e.lead;
    lead[1] &= 0xf0;
    lead[2..4].fill(0);
    if (8..=14).contains(&e.status()) {
        lead[4] &= 0xfe;
        lead[5] &= 0x0f;
    }
    (lead, &e.ext)
}

pub(super) fn comparable(t: &TrackBlock) -> bool {
    !t.events.is_empty()
        && t.leading_ext.is_empty()
        && t.events
            .windows(2)
            .all(|w| w[0].position() <= w[1].position())
}

pub(super) fn timing_match(current: Option<&TrackBlock>, saved: &TrackBlock) -> TimingMatch {
    let Some(now) = current else {
        return TimingMatch::Unavailable;
    };
    if !comparable(now) || !comparable(saved) {
        return TimingMatch::Unavailable;
    }
    if now.events == saved.events {
        return TimingMatch::Same;
    }
    if now.events.len() != saved.events.len() {
        return TimingMatch::DifferentEvents;
    }
    if now
        .events
        .iter()
        .zip(&saved.events)
        .all(|(a, b)| a.position() == b.position() && payload(a) == payload(b))
    {
        return TimingMatch::OffsetsOnly;
    }
    // Preserve the sequence of system data, including fragmented dumps.
    let sys = |e: &&Event| e.status() == 15;
    if !now
        .events
        .iter()
        .filter(sys)
        .map(payload)
        .eq(saved.events.iter().filter(sys).map(payload))
    {
        return TimingMatch::DifferentEvents;
    }
    let mut a: Vec<_> = now.events.iter().map(payload).collect();
    let mut b: Vec<_> = saved.events.iter().map(payload).collect();
    a.sort_unstable();
    b.sort_unstable();
    if a == b {
        TimingMatch::Available
    } else {
        TimingMatch::DifferentEvents
    }
}

fn pair<'a>(
    img: &'a SonImage,
    slot: u16,
    other: &'a SonImage,
) -> Result<(&'a TrackBlock, &'a TrackBlock), &'static str> {
    if !(track_slot(1, 0)..SLOT_COUNT as u16).contains(&slot) {
        return Err("Select a track in patterns 1 to 99.");
    }
    if img.ticks_per_quarter() != other.ticks_per_quarter() {
        return Err("Choose a backup with the same file resolution (192 or 384 PPQN).");
    }
    let now = img
        .track(slot)
        .ok_or("The selected track is unavailable.")?;
    let saved = other
        .track(slot)
        .ok_or("The backup has no track at this position.")?;
    if now.params().ghost_of != 0 || saved.params().ghost_of != 0 {
        return Err("Select the source of the linked track in both files.");
    }
    if now.events.is_empty() || saved.events.is_empty() {
        return Err("Both tracks need recorded events.");
    }
    Ok((now, saved))
}

fn backup_revision(
    img: &SonImage,
    slot: u16,
    now: &TrackBlock,
    other: &SonImage,
    saved: &TrackBlock,
) -> String {
    format!(
        "backup-{}-{}",
        crate::roll::revision(img, slot, now),
        crate::roll::revision(other, slot, saved)
    )
}

/// Inspect a matching physical slot in two independent song images.
pub fn compare_backup(
    img: &SonImage,
    slot: u16,
    other: &SonImage,
) -> Result<Comparison, &'static str> {
    let (now, saved) = pair(img, slot, other)?;
    Ok(Comparison {
        slot,
        revision: backup_revision(img, slot, now, other, saved),
        ppq: img.ticks_per_quarter(),
        current: Take::from(now),
        saved: Take::from(saved),
        timing: timing_match(Some(now), saved),
        replay: super::replay::check(img, slot, Some(now), saved, Some(other)),
    })
}

/// Output only. Keep the current track name, routing, score settings, end
/// marker and other blocks (especially slot 2). Use the exact reference
/// record sequence, including releases, order, displacement bytes and the
/// two grid selections. No reconstruction or grid rounding takes place.
pub fn export_timing(
    img: &SonImage,
    backup: Option<(u16, &SonImage)>,
    expected: &str,
) -> Result<Vec<u8>, &'static str> {
    let (slot, now, saved, version) = if let Some((slot, other)) = backup {
        let (now, saved) = pair(img, slot, other)?;
        (
            slot,
            Some(now),
            saved,
            backup_revision(img, slot, now, other, saved),
        )
    } else {
        let (slot, now, saved) = tracks(img).ok_or("No Undo track is available.")?;
        (slot, now, saved, revision(img, slot, now, saved))
    };
    if version != expected {
        return Err("A track changed. Compare both versions again.");
    }
    if !matches!(
        timing_match(now, saved),
        TimingMatch::Available | TimingMatch::OffsetsOnly
    ) {
        return Err("Only matching events with different timing can be copied.");
    }
    let mut copy = img.clone();
    let target = copy
        .track_mut(slot)
        .ok_or("The selected track is unavailable.")?;
    target.events.clone_from(&saved.events);
    for field in [H_QUANTIZE, H_GROOVE] {
        target.header[field] = saved.header[field];
    }
    verified_copy(copy)
}
