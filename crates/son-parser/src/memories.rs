//! Function-key memories in the song header (C:123aa..12594).
//! The active locator pair is followed by eight pairs. The two mute
//! words for the same shortcut are stored in separate ten-word banks.

use crate::arrange::{self, Write};
use crate::edit::{P_LEFT_LOCATOR, P_RIGHT_LOCATOR};
use crate::image::{SonImage, TICK_ORIGIN};
use crate::record::LocatorPair;
use crate::roll::LAST_TICK;

const LOW: usize = 0x028;
const HIGH: usize = 0x2e4;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct LocatorRange {
    /// View ticks. The right end is exclusive, including at 384 PPQ.
    pub left: f64,
    pub right: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct MuteGroup {
    pub low: u16,
    pub high: u16,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Memories {
    /// F3..F10. Preserve unusable ranges in the file until explicitly stored.
    pub locators: [Option<LocatorRange>; 8],
    /// Alt+F1..F10. Zero is a useful "all on" group.
    pub groups: [MuteGroup; 10],
}

fn locator_offset(key: usize) -> Result<usize> {
    if !(3..=10).contains(&key) {
        return Err("Choose locator memory F3 through F10.");
    }
    Ok((key - 2) * 4)
}

fn group_offset(key: usize) -> Result<usize> {
    if !(1..=10).contains(&key) {
        return Err("Choose mute group F1 through F10.");
    }
    Ok((key - 1) * 2)
}

fn range(img: &SonImage, offset: usize) -> Option<LocatorRange> {
    let scale = img.ticks_per_quarter() / 192;
    let base = TICK_ORIGIN - LocatorPair::from_image(img).preroll;
    let left = img.param_u32(P_LEFT_LOCATOR + offset).checked_sub(base)?;
    let right = img
        .param_u32(P_RIGHT_LOCATOR + offset)
        .checked_sub(base - 1)?;
    if left >= right || right > LAST_TICK {
        return None;
    }
    Some(LocatorRange {
        left: f64::from(left) / f64::from(scale),
        right: f64::from(right) / f64::from(scale),
    })
}

fn group(img: &SonImage, offset: usize) -> MuteGroup {
    MuteGroup {
        low: img.param_u16(LOW + offset),
        high: img.param_u16(HIGH + offset),
    }
}

impl SonImage {
    pub fn performance_memories(&self) -> Memories {
        Memories {
            locators: std::array::from_fn(|i| range(self, 4 * (i + 1))),
            groups: std::array::from_fn(|i| group(self, 2 * i)),
        }
    }

    /// Copy both raw longs. Do not re-encode Cycle, count-in, click or sync.
    pub fn locator_memory(&mut self, key: usize, store: bool) -> Result<LocatorRange> {
        let offset = locator_offset(key)?;
        let (src, dst) = if store { (0, offset) } else { (offset, 0) };
        let pair = range(self, src).ok_or("Set a valid locator range before using this memory.")?;
        for at in [P_LEFT_LOCATOR, P_RIGHT_LOCATOR] {
            self.set_param_u32(at + dst, self.param_u32(at + src));
        }
        Ok(pair)
    }

    /// The target is a physical P_PATT index, including for a chain
    /// continuing across a different chain's launch. The upper word is
    /// copied even in a 16-track song. Neither command changes track Hide.
    pub fn mute_group(
        &mut self,
        key: usize,
        store: bool,
        index: usize,
        revision: &str,
    ) -> Result<bool> {
        let offset = group_offset(key)?;
        let snapshot = arrange::snapshot(self);
        if snapshot.revision != revision {
            return Err("The arrangement changed. Select the entry again.");
        }
        let mut entry = snapshot
            .entries
            .into_iter()
            .nth(index)
            .filter(|e| e.pattern != 0)
            .ok_or("Select a pattern on the Arrange track.")?;
        let current = MuteGroup {
            low: entry.mute_mask,
            high: entry.mute_mask_hi.unwrap_or(0),
        };
        let saved = group(self, offset);
        if saved == current {
            return Ok(false);
        }
        if store {
            self.set_param_u16(LOW + offset, current.low);
            self.set_param_u16(HIGH + offset, current.high);
        } else {
            entry.mute_mask = saved.low;
            entry.mute_mask_hi = Some(saved.high);
            arrange::apply(
                self,
                revision,
                vec![Write {
                    index: Some(index),
                    entry: Some(entry),
                    copy: false,
                    before: None,
                }],
            )?;
        }
        Ok(true)
    }
}

/// During recording SL auditions only P_USER commands that pass through
/// the punch gate. Save the complete pairs on commit. Aborting drops both
/// the pending P_PATT edits and the captured events.
#[derive(Debug, Clone, Default)]
pub(crate) struct LiveGroups {
    revision: String,
    rows: std::collections::BTreeMap<usize, LiveRow>,
}

#[derive(Debug, Clone)]
struct LiveRow {
    chain: u8,
    pattern: u8,
    tick: i32,
    heard: u16,
    full: MuteGroup,
}

impl crate::record::RecordSession {
    pub fn recall_mute_group(
        &mut self,
        img: &SonImage,
        tick: u32,
        key: usize,
        index: usize,
        revision: &str,
    ) -> Result<u16> {
        if !self.punch_active || self.mode == crate::record::RecordMode::TempoTrack {
            return Err("Start a MIDI take before recording mute groups.");
        }
        let saved = group(img, group_offset(key)?);
        let snapshot = arrange::snapshot(img);
        if snapshot.revision != revision
            || (!self.groups.rows.is_empty() && self.groups.revision != revision)
        {
            return Err("The arrangement changed. Finish the take first.");
        }
        let entry = snapshot
            .entries
            .get(index)
            .filter(|e| e.pattern != 0)
            .ok_or("Select a pattern on the Arrange track.")?;
        let prior = self
            .groups
            .rows
            .get(&index)
            .map_or(entry.mute_mask, |row| row.heard);
        let changed = self.capture_mute_group(tick, prior, saved.low);
        self.groups.revision = snapshot.revision;
        self.groups.rows.insert(
            index,
            LiveRow {
                chain: entry.chain,
                pattern: entry.pattern,
                tick: (entry.tick * f64::from(snapshot.file_tick_scale)) as i32,
                heard: prior ^ changed,
                full: saved,
            },
        );
        Ok(changed)
    }

    /// Apply to the playback view only. Identify launches by their original
    /// file tick so overlapping chains, repeats and half ticks stay separate.
    pub fn monitor_mute_groups(&self, song: &mut crate::types::SongData) {
        if self.groups.rows.is_empty() {
            return;
        }
        for row in &mut song.arrangement {
            for c in &mut row.chains {
                if let Some(s) = self.groups.rows.values().find(|s| {
                    s.tick == c.start_file_tick && s.pattern == c.pattern && s.chain == c.chain
                }) {
                    c.mute_mask = s.heard;
                }
            }
        }
        song.tempo_map = crate::play::tempo_map(song);
    }
}

impl LiveGroups {
    /// None means there was no effective arrangement edit. A conflicting
    /// edit keeps precedence without losing the MIDI take.
    pub(crate) fn commit(&self, img: &mut SonImage) -> Option<bool> {
        if self.rows.is_empty() {
            return None;
        }
        let snapshot = arrange::snapshot(img);
        if snapshot.revision != self.revision {
            return Some(false);
        }
        let mut writes = Vec::new();
        for (&index, row) in &self.rows {
            let Some(mut entry) = snapshot.entries.get(index).cloned() else {
                return Some(false);
            };
            if entry.mute_mask == row.full.low && entry.mute_mask_hi == Some(row.full.high) {
                continue;
            }
            entry.mute_mask = row.full.low;
            entry.mute_mask_hi = Some(row.full.high);
            writes.push(Write {
                index: Some(index),
                entry: Some(entry),
                copy: false,
                before: None,
            });
        }
        if writes.is_empty() {
            return None;
        }
        Some(arrange::apply(img, &self.revision, writes).is_ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_ops::new_song;
    use crate::options::set_hi_res_1536;
    use crate::record::{RecordMode, RecordSession};

    #[test]
    fn locator_bank_copies_both_halves_without_touching_transport() {
        let mut img = new_song();
        let first = img.performance_memories();
        for (n, range) in first.locators.iter().enumerate() {
            assert_eq!(range.unwrap().left, n as f64 * 3072.);
            assert_eq!(range.unwrap().right, (n + 1) as f64 * 3072.);
        }
        assert!(set_hi_res_1536(&mut img, true));
        assert_eq!(img.performance_memories(), first);
        let mut t = img.transport();
        t.cycle = true;
        t.left_locator = 77;
        t.left_half_tick = true;
        t.right_locator = 1111;
        t.right_half_tick = true;
        img.set_transport(&t);
        let b = img.to_bytes();
        let odd = LocatorRange {
            left: 77.5,
            right: 1111.5,
        };
        assert_eq!(img.locator_memory(10, true), Ok(odd));
        for (i, (&x, y)) in b.iter().zip(img.to_bytes()).enumerate() {
            if !(0x3a8..0x3ac).contains(&i) && !(0x3d0..0x3d4).contains(&i) {
                assert_eq!(x, y, "{i:x}");
            }
        }
        let mut img = SonImage::parse(&img.to_bytes()).unwrap();
        assert_eq!(img.locator_memory(3, false), Ok(first.locators[0].unwrap()));
        assert_eq!(img.locator_memory(10, false), Ok(odd));
        assert_eq!(img.transport(), t);
    }

    #[test]
    fn invalid_ranges_are_preserved_and_not_recalled() {
        let mut img = new_song();
        img.set_param_u32(0x38c, 0);
        img.set_param_u32(0x3b8, u32::MAX);
        img.set_param_u32(0x3bc, img.param_u32(0x394) - 1);
        assert_eq!(img.performance_memories().locators[..3], [None; 3]);
        let bytes = img.to_bytes();
        for key in [0, 1, 2, 3, 4, 5, 11, usize::MAX] {
            assert!(img.locator_memory(key, false).is_err());
        }
        assert_eq!(bytes, img.to_bytes());
        assert!(img.locator_memory(3, true).is_ok());
    }

    #[test]
    fn recall_targets_both_arrange_words_and_preserves_undo_on_noop() {
        let mut img = new_song();
        let before = arrange::snapshot(&img);
        let original = img
            .track(crate::image::SLOT_ARRANGE)
            .unwrap()
            .events
            .clone();
        let rev = &before.revision;
        assert!(img.mute_group(0, true, 0, rev).is_err());
        assert!(img.mute_group(11, false, 0, rev).is_err());
        assert!(img.mute_group(1, true, 400, rev).is_err());
        img.set_param_u16(LOW, 0xc08b);
        img.set_param_u16(HIGH, 0x8003);
        assert_eq!(img.mute_group(1, false, 0, rev), Ok(true));
        let after = arrange::snapshot(&img);
        assert_eq!(after.entries[0].mute_mask, 0xc08b);
        assert_eq!(after.entries[0].mute_mask_hi, Some(0x8003));
        assert!(after.can_undo);
        let current = img.to_bytes();
        assert!(img.mute_group(2, true, 0, rev).is_err());
        assert!(img.mute_group(2, false, 0, rev).is_err());
        assert_eq!(img.mute_group(1, false, 0, &after.revision), Ok(false));
        assert_eq!(current, img.to_bytes());
        assert_eq!(img.mute_group(10, true, 0, &after.revision), Ok(true));
        assert_eq!(img.param_u16(0x03a), 0xc08b);
        assert_eq!(img.param_u16(0x2f6), 0x8003);
        arrange::undo(&mut img, &after.revision).unwrap();
        assert_eq!(
            img.track(crate::image::SLOT_ARRANGE).unwrap().events,
            original
        );
        assert_eq!(
            img.performance_memories().groups[9],
            MuteGroup {
                low: 0xc08b,
                high: 0x8003
            }
        );
    }

    #[test]
    fn live_group_records_only_changes_one_through_fifteen() {
        let img = new_song();
        let mut r = RecordSession::start(&img, RecordMode::Overdub, 37);
        assert_eq!(r.capture_mute_group(TICK_ORIGIN, 0, 0xc08b), 0x408b);
        assert_eq!(r.capture_mute_group(TICK_ORIGIN, 0xc08b, 0xc08b), 0);
        assert_eq!(r.capture_mute_group(TICK_ORIGIN + 50, 0xc08b, 0), 0x408b);
        for (i, &n) in [1, 2, 4, 8, 15].iter().enumerate() {
            let a = &r.slot1_events[i];
            let b = &r.slot1_events[5 + i];
            assert_eq!(
                (a.status(), a.data1(), a.data2(), a.position()),
                (7, 3, n, TICK_ORIGIN)
            );
            assert_eq!(
                (b.status(), b.data1(), b.data2(), b.position()),
                (7, 4, n, TICK_ORIGIN + 50)
            );
        }
        r.punch_active = false;
        assert_eq!(r.capture_mute_group(TICK_ORIGIN, 0, 0xffff), 0);
        assert_eq!(r.slot1_events.len(), 10);
    }
}
