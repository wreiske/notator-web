//! Atomic edits to the four chains in the arrangement (slot 3).
//!
//! An arrangement row in playback is the combined state of up to four
//! patterns, some of which started earlier. Address the actual P_PATT
//! records here. Re-sorting after each command would lose their identities
//! when a group moves over another entry, especially on repeated patterns.

use crate::edit::{with_optional_track, write_arrange_fields, ArrangeEdit, P_OPTION_FLAGS};
use crate::image::{Event, SonImage, SLOT_ARRANGE, SLOT_UNDO, TICK_ORIGIN};
use crate::roll::{revision, LAST_TICK};
use std::collections::{BTreeMap, BTreeSet};

type Result<T> = std::result::Result<T, &'static str>;
const STALE: &str = "The arrangement changed. Reload before editing.";
const INVALID: &str = "This arrangement edit no longer has a valid entry.";

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Snapshot {
    pub revision: String,
    pub entries: Vec<ArrangeEdit>,
    pub file_tick_scale: u32,
    pub tracks_32: bool,
    pub can_undo: bool,
}

/// Indices refer to the original list throughout a transaction. Without
/// an index the entry is new. Without an entry the index is deleted.
/// A copy keeps the source and its extra bytes, including slot flags.
#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Write {
    pub index: Option<usize>,
    pub entry: Option<ArrangeEdit>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub copy: bool,
    /// Place a new record before this source before stable sorting.
    pub before: Option<usize>,
}

fn current(img: &SonImage) -> String {
    let block = img
        .track(SLOT_ARRANGE)
        .map(|t| revision(img, SLOT_ARRANGE, t))
        .unwrap_or_default();
    format!(
        "{}:{}:{}",
        img.ticks_per_quarter(),
        img.param_u8(P_OPTION_FLAGS) & 1,
        block
    )
}

pub fn snapshot(img: &SonImage) -> Snapshot {
    Snapshot {
        revision: current(img),
        entries: img
            .arrangement()
            .iter()
            .map(|e| ArrangeEdit::from_entry(img, e))
            .collect(),
        file_tick_scale: img.ticks_per_quarter() / 192,
        tracks_32: img.param_u8(P_OPTION_FLAGS) & 1 != 0,
        can_undo: img.param_u16(0x24) == SLOT_ARRANGE
            && (img.track(SLOT_UNDO).is_some() || img.track(SLOT_ARRANGE).is_some()),
    }
}

fn validate(
    entry: &ArrangeEdit,
    old: Option<&crate::song::ArrangeEntry>,
    scale: f64,
) -> Result<()> {
    let start = entry.tick * scale;
    let upbeat = entry.upbeat_ticks * scale;
    let in_range = |tick: f64, prior: Option<u32>| {
        tick.fract() == 0.0
            && ((-(TICK_ORIGIN as f64)..=LAST_TICK as f64).contains(&tick)
                || prior.is_some_and(|p| f64::from(p) == tick + f64::from(TICK_ORIGIN)))
    };
    if !in_range(start, old.map(|e| e.position)) {
        return Err("Choose a whole file tick within the song's position range.");
    }
    if !in_range(-upbeat, old.map(|e| e.upbeat)) {
        return Err("Use a whole file tick within the pickup or cut range.");
    }
    if entry.pattern > 99 || entry.chain > 3 || !(-63..=64).contains(&entry.transpose) {
        return Err("Check the pattern, chain and transpose values.");
    }
    if !old.is_some_and(|o| o.name == entry.name)
        && (entry.name.chars().count() > 9
            || entry
                .name
                .chars()
                .any(|ch| crate::options::encode_ext_7bit_char(ch).is_none()))
    {
        return Err("Use up to 9 characters supported by Notator for the name.");
    }
    Ok(())
}

fn count(events: impl Iterator<Item = (u32, u8)>) -> BTreeMap<(u32, u8), usize> {
    let mut result = BTreeMap::new();
    for key in events {
        *result.entry(key).or_default() += 1;
    }
    result
}

/// Returns the new index of each write (None for a deletion). No stale,
/// invalid or unchanged edit consumes the previous Undo.
pub fn apply(img: &mut SonImage, expected: &str, writes: Vec<Write>) -> Result<Vec<Option<usize>>> {
    if expected != current(img) {
        return Err(STALE);
    }
    let mut result = vec![None; writes.len()];
    if writes.is_empty() {
        return Ok(result);
    }
    let original = img.arrangement();
    let track = img.track(SLOT_ARRANGE);
    let events = track.map(|t| t.events.as_slice()).unwrap_or_default();
    let mut pending: Vec<Option<(Event, Option<usize>)>> =
        events.iter().cloned().map(|ev| Some((ev, None))).collect();
    let mut changed = BTreeSet::new();
    let mut anchors = vec![None; writes.len()];
    let scale = f64::from(img.ticks_per_quarter() / 192);
    for (k, write) in writes.into_iter().enumerate() {
        let source = match write.index {
            None if !write.copy => None,
            None => return Err(INVALID),
            Some(i) => Some(original.get(i).ok_or(INVALID)?),
        };
        if let Some(before) = write.before {
            if source.is_some() && !write.copy {
                return Err(INVALID);
            }
            anchors[k] = Some(original.get(before).ok_or(INVALID)?.event_index);
        }
        if let Some(old) = source {
            if !write.copy && !changed.insert(old.event_index) {
                return Err(INVALID);
            }
        }
        let Some(entry) = write.entry else {
            if write.copy {
                return Err(INVALID);
            }
            pending[source.ok_or(INVALID)?.event_index] = None;
            continue;
        };
        validate(&entry, source, scale)?;
        let e = entry.to_entry(img, source);
        let mut item = match source {
            Some(old) => {
                let mut ev = events[old.event_index].clone();
                if *old != e {
                    let text = [ev.ext[1], ev.ext[2]];
                    write_arrange_fields(&mut ev, &e);
                    // Early songs can have NUL-terminated or noncanonical names.
                    if old.name == e.name {
                        ev.ext[1] = text[0];
                        ev.ext[2][..3].copy_from_slice(&text[1][..3]);
                    }
                }
                ev
            }
            None => {
                let mut ev = crate::file_ops::default_arrange_event(e.mute_mask_hi.to_be_bytes());
                write_arrange_fields(&mut ev, &e);
                ev
            }
        };
        // C:215a4 reconstructs this extension when changing a mute or
        // upbeat. Both copies of bits 7 and 15 are written. A drag or
        // transpose leaves the original representation alone.
        if source.is_none_or(|old| {
            old.upbeat != e.upbeat
                || old.mute_mask != e.mute_mask
                || old.mute_mask_hi != e.mute_mask_hi
        }) {
            item.ext[0][..4].copy_from_slice(
                &(0x8000_0000
                    | e.upbeat
                    | (u32::from(e.mute_mask & 0x80) << 17)
                    | (u32::from(e.mute_mask & 0x8000) << 10))
                    .to_be_bytes(),
            );
            item.ext[0][4..].copy_from_slice(&e.mute_mask.to_be_bytes());
        }
        if let Some(old) = source.filter(|_| !write.copy) {
            pending[old.event_index] = Some((item, Some(k)));
        } else {
            pending.push(Some((item, Some(k))));
        }
    }
    if anchors.iter().any(Option::is_some) {
        let mut extra: BTreeMap<usize, Vec<_>> = BTreeMap::new();
        for item in &mut pending[events.len()..] {
            if let Some(at) = item.as_ref().and_then(|(_, k)| *k).and_then(|k| anchors[k]) {
                extra.entry(at).or_default().push(item.take());
            }
        }
        let mut reordered = Vec::with_capacity(pending.len());
        for (i, item) in pending.into_iter().enumerate() {
            if let Some(more) = extra.remove(&i) {
                reordered.extend(more);
            }
            reordered.push(item);
        }
        pending = reordered;
    }
    let mut sorted: Vec<_> = pending.into_iter().flatten().collect();
    let valid = |ev: &Event| ev.status() == 3 && ev.ext.len() == 3;
    let before = count(original.iter().map(|e| (e.position, e.chain)));
    let after = count(
        sorted
            .iter()
            .filter(|(e, _)| valid(e))
            .map(|(e, _)| (e.position(), e.channel())),
    );
    // Keep any historical duplicates editable. A new collision would hide
    // the earlier entry on playback. Other chains at that tick are legal.
    for (key, n) in after {
        if n > 1 && n > before.get(&key).copied().unwrap_or_default() {
            return Err(
                "This chain already has an entry here. Choose a different position or chain.",
            );
        }
    }
    sorted.sort_by_key(|(ev, _)| ev.position());
    for (index, (_, owner)) in sorted.iter().filter(|(ev, _)| valid(ev)).enumerate() {
        if let Some(k) = owner {
            result[*k] = Some(index)
        }
    }
    if events.iter().eq(sorted.iter().map(|(ev, _)| ev)) {
        return Ok(result);
    }
    with_optional_track(img, SLOT_ARRANGE, |img, slot| {
        img.track_mut(slot)?.events = sorted.into_iter().map(|(ev, _)| ev).collect();
        Some(())
    })
    .ok_or("Could not update the arrangement.")?;
    Ok(result)
}

pub fn undo(img: &mut SonImage, expected: &str) -> Result<()> {
    if expected != current(img) {
        return Err(STALE);
    }
    if img.param_u16(0x24) != SLOT_ARRANGE
        || (img.track(SLOT_UNDO).is_none() && img.track(SLOT_ARRANGE).is_none())
    {
        return Err("The last edit was outside the arrangement.");
    }
    crate::functions::undo_track(img).ok_or("Unable to exchange the arrangement with Undo.")?;
    Ok(())
}
