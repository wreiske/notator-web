//! Notator page preview. Local format events at the first tick of each
//! printed system are independent of the notes' DELAY and LOOP settings.
//! Format Part (84) and Format Score (85) can coexist at the same position.
use crate::edit::with_optional_track;
use crate::image::{Event, SonImage, TICK_ORIGIN};
use crate::roll::{source, LAST_TICK};
use crate::score::{FORMAT_PART, FORMAT_SCORE};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Line {
    /// Signed native file ticks. A range can start inside a bar or in the pickup.
    pub file_tick: i32,
    pub bars: u8,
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
pub enum Edit {
    Set {
        full_score: bool,
        lines: Vec<Line>,
        /// When moving a line boundary, remove the old boundary in the same edit.
        #[cfg_attr(feature = "wasm", serde(default))]
        remove: Vec<i32>,
        /// L off. Clear subsequent overrides, leaving the opposite view alone.
        reflow_from: Option<i32>,
    },
    Undo,
}

const STALE: &str = "This track changed. Reopen the current page to format it.";
const BAD_LINE: &str = "Choose a valid starting position and 1–127 bars per line.";
fn position(tick: i32) -> Result<u32, &'static str> {
    if !(-(TICK_ORIGIN as i32)..=LAST_TICK as i32).contains(&tick) {
        return Err(BAD_LINE);
    }
    Ok((tick + TICK_ORIGIN as i32) as u32)
}

/// Edit a set of line starts in one undoable write. The stored order of
/// simultaneous musical events and any untouched duplicates is significant.
pub fn apply(
    img: &mut SonImage,
    slot: u16,
    expected: &str,
    edit: Edit,
) -> Result<bool, &'static str> {
    let (src, track, rev) = source(img, slot).ok_or(STALE)?;
    if rev != expected {
        return Err(STALE);
    }
    let Edit::Set {
        full_score,
        lines,
        remove,
        reflow_from,
    } = edit
    else {
        if img.param_u16(0x24) != src {
            return Err("Undo belongs to another track.");
        }
        return crate::functions::undo_track(img)
            .map(|_| true)
            .ok_or("No score edit to undo.");
    };
    let kind = if full_score {
        FORMAT_SCORE
    } else {
        FORMAT_PART
    };
    let drop_at = remove
        .into_iter()
        .map(position)
        .collect::<Result<BTreeSet<_>, _>>()?;
    let after = reflow_from.map(position).transpose()?;
    let mut changes = BTreeMap::new();
    for line in lines {
        let tick = position(line.file_tick)?;
        if !(1..=127).contains(&line.bars) || changes.insert(tick, line.bars).is_some() {
            return Err(BAD_LINE);
        }
    }
    let is_format = |e: &Event| e.status() == 7 && e.data1() == kind;
    let mut remaining: Vec<_> = track
        .events
        .iter()
        .filter_map(|event| {
            let mut v = event.clone();
            if is_format(event) {
                let p = event.position();
                if drop_at.contains(&p) || after.is_some_and(|start| p >= start) {
                    return None;
                }
                if let Some(bars) = changes.remove(&p) {
                    v.set_data2(bars)
                }
            }
            Some(v)
        })
        .collect();

    // The page formatter inserts after notes on the same tick, ahead of
    // existing score symbols. Avoid the note editor's destructive pair sort.
    if !changes.is_empty() {
        let mut ordered = Vec::with_capacity(remaining.len() + changes.len());
        let mut pending = changes.into_iter().peekable();
        for e in remaining {
            while pending
                .peek()
                .is_some_and(|&(at, _)| at < e.position() || at == e.position() && e.status() == 7)
            {
                let (at, bars) = pending.next().unwrap();
                ordered.push(Event::new(7, kind, at, bars, 0, 0x10))
            }
            ordered.push(e);
        }
        ordered.extend(pending.map(|(at, bars)| Event::new(7, kind, at, bars, 0, 0x10)));
        remaining = ordered;
    }
    if remaining == track.events {
        return Ok(false);
    }
    with_optional_track(img, src, |img, slot| {
        img.track_mut(slot)?.events = remaining;
        Some(true)
    })
    .ok_or("Unable to save the page format.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::SLOT_FIRST_TRACK as SLOT;
    fn change(lines: &[(i32, u8)], remove: &[i32], reflow_from: Option<i32>) -> Edit {
        Edit::Set {
            full_score: false,
            lines: lines
                .iter()
                .map(|&(file_tick, bars)| Line { file_tick, bars })
                .collect(),
            remove: remove.to_vec(),
            reflow_from,
        }
    }
    fn revision(img: &SonImage) -> String {
        source(img, SLOT).unwrap().2
    }
    #[test]
    fn preserve_other_view_and_order() {
        let mut img = crate::file_ops::new_song();
        img.create_track(SLOT);
        let t = img.track_mut(SLOT).unwrap();
        t.events = vec![
            Event::new(9, 66, TICK_ORIGIN, 95, 0, 0x10),
            Event::new(7, 85, TICK_ORIGIN, 7, 0, 0x10),
            Event::new(7, 84, TICK_ORIGIN + 10, 4, 0, 0x10),
            Event::new(7, 85, TICK_ORIGIN + 10, 2, 0, 0x10),
            Event::new(7, 84, TICK_ORIGIN + 192, 5, 0, 0x10),
        ];
        let before = t.events.clone();
        let rev = revision(&img);
        let edit = change(&[(-2, 1), (0, 2), (40, 3)], &[10], Some(100));
        assert_eq!(apply(&mut img, SLOT, &rev, edit.clone()), Ok(true));
        let saved = img.track(SLOT).unwrap().events.clone();
        assert_eq!(
            saved.iter().map(|e| e.data1()).collect::<Vec<_>>(),
            [84, 66, 84, 85, 85, 84]
        );
        assert_eq!(saved[2].lead, [84, 0x70, 0x1e, 0, 5, 0]);
        assert_eq!(saved[0].position(), TICK_ORIGIN - 2);
        assert_eq!(saved[4], before[3]);
        assert_eq!(apply(&mut img, SLOT, &rev, edit.clone()), Err(STALE));
        let current = revision(&img);
        assert_eq!(apply(&mut img, SLOT, &current, edit), Ok(false));
        apply(&mut img, SLOT, &current, Edit::Undo).unwrap();
        assert_eq!(img.track(SLOT).unwrap().events, before);
        apply(&mut img, SLOT, &rev, Edit::Undo).unwrap();
        assert_eq!(img.track(SLOT).unwrap().events, saved);
    }
    #[test]
    fn invalid_edits_leave_empty_slot_and_heap_alone() {
        let mut img = crate::file_ops::new_song();
        let before = img.to_bytes();
        let rev = revision(&img);
        for lines in [
            &[(1, 1), (1, 2)],
            &[(1, 0), (2, 4)],
            &[(-7681, 2), (1, 3)],
            &[(1, 2), (2, 128)],
        ] {
            assert_eq!(
                apply(&mut img, SLOT, &rev, change(lines, &[], None)),
                Err(BAD_LINE)
            );
        }
        assert_eq!(
            apply(&mut img, SLOT, &rev, change(&[], &[], Some(0))),
            Ok(false)
        );
        assert_eq!(img.to_bytes(), before);
    }
}
