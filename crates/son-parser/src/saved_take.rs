//! Compare the other physical track in the file's Undo / Redo slot.
//! The slot has no direction bit and no relationship to cloud revisions.
use crate::image::*;
mod replay;
mod timing;
pub use replay::{Command, Replay, Trials};
pub use timing::{compare_backup, export_dynamics, export_timing, TimingMatch};

#[derive(Debug, PartialEq, Eq, Default)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Take {
    pub name: String,
    pub events: usize,
    pub offsets: usize,
    pub muted: bool,
    pub attacks: Vec<(i32, u8, u8, u8)>,
}

impl From<&TrackBlock> for Take {
    fn from(t: &TrackBlock) -> Self {
        Self {
            name: t.name(),
            events: t.events.len(),
            offsets: t
                .events
                .iter()
                .filter(|e| e.quant() != crate::quantize::F_NONE)
                .count(),
            muted: t.params().muted,
            attacks: crate::timing::attacks(t),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Comparison {
    pub slot: u16,
    pub revision: String,
    pub ppq: u32,
    pub current: Take,
    pub saved: Take,
    pub timing: TimingMatch,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub velocity_changes: Option<usize>,
    pub replay: Option<Replay>,
}

/// Skip special tracks (arrangement, signature, etc.), raw blocks, empty
/// backups and ghosts. An empty *destination* can be a deleted track.
fn tracks(img: &SonImage) -> Option<(u16, Option<&TrackBlock>, &TrackBlock)> {
    let slot = img.param_u16(0x24);
    if !(track_slot(1, 0)..SLOT_COUNT as u16).contains(&slot) {
        return None;
    }
    let saved = img.track(SLOT_UNDO)?;
    if saved.events.is_empty() || saved.params().ghost_of != 0 {
        return None;
    }
    let current = img.track(slot);
    if img.block_index(slot).is_some() && !current.is_some_and(|t| t.params().ghost_of == 0) {
        return None;
    }
    Some((slot, current, saved))
}

pub fn available(img: &SonImage) -> bool {
    tracks(img).is_some()
}

fn revision(img: &SonImage, slot: u16, current: Option<&TrackBlock>, saved: &TrackBlock) -> String {
    format!(
        "{}-{}-{}",
        slot,
        current
            .map(|t| crate::roll::revision(img, slot, t))
            .unwrap_or_default(),
        crate::roll::revision(img, SLOT_UNDO, saved)
    )
}

pub fn compare(img: &SonImage) -> Option<Comparison> {
    let (slot, current, saved) = tracks(img)?;
    Some(Comparison {
        slot,
        revision: revision(img, slot, current, saved),
        ppq: img.ticks_per_quarter(),
        current: current.map(Take::from).unwrap_or_default(),
        saved: Take::from(saved),
        timing: timing::timing_match(current, saved),
        velocity_changes: timing::velocity_changes(current, saved),
        replay: replay::check(img, slot, current, saved, None),
    })
}

/// Use the same pointer swap as trap #8 0x0c(0x6100). This leaves the
/// current track in slot 2 of the copy, including an empty destination.
pub fn export(img: &SonImage, expected: &str) -> Result<Vec<u8>, &'static str> {
    let (slot, current, saved) =
        tracks(img).ok_or("This song has no saved Undo track to compare.")?;
    if revision(img, slot, current, saved) != expected {
        return Err("The track changed. Reopen the comparison to see both versions.");
    }
    let mut copy = img.clone();
    if crate::functions::undo_track(&mut copy) != Some(slot) {
        return Err("Could not swap the tracks.");
    }
    verified_copy(copy)
}

fn verified_copy(copy: SonImage) -> Result<Vec<u8>, &'static str> {
    let bytes = copy.to_bytes();
    if SonImage::parse(&bytes).as_ref() != Ok(&copy) {
        return Err("Could not verify the copy. Your original is unchanged.");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    const ACTIVE: u16 = 34;

    fn sample() -> SonImage {
        let mut song = SonImage::parse(include_bytes!("../tests/fixtures/AUTOLOAD.SON")).unwrap();
        song.create_track(ACTIVE);
        song.create_track(SLOT_UNDO);
        song.set_param_u16(0x24, ACTIVE);
        let t = song.track_mut(SLOT_UNDO).unwrap();
        t.events.clear();
        t.insert_note(TICK_ORIGIN - 1, 12, 49, 89, 11);
        t.events[0].ext.push([0x80, 0x80, 0, 0, 0, 0]);
        song
    }

    #[test]
    fn backup_survives_a_deleted_track_and_the_export_is_a_literal_swap() {
        let mut song = sample();
        song.delete_block(ACTIVE);
        let before = song.to_bytes();
        let report = compare(&song).unwrap();
        assert_eq!(report.saved.attacks, vec![(-1, 49, 11, 89)]);
        assert_eq!(report.current.events, 0);
        let mut restored = SonImage::parse(&export(&song, &report.revision).unwrap()).unwrap();
        assert_eq!(restored.track(ACTIVE), song.track(SLOT_UNDO));
        assert!(restored.track(SLOT_UNDO).is_none());
        assert_eq!(song.to_bytes(), before);
        assert_eq!(crate::functions::undo_track(&mut restored), Some(ACTIVE));
        assert_eq!(restored.to_bytes(), before);
    }

    #[test]
    fn only_matching_timing_and_grid_fields_enter_the_new_song() {
        let mut song = sample();
        let saved = song.track_mut(SLOT_UNDO).unwrap();
        saved.header[4] = 3;
        saved.header[8] = 7;
        let mut expected = saved.clone();
        expected.set_name("TODAY");
        expected.header[6] ^= 1;
        expected.end_mark[4] = 53;
        let t = song.track_mut(ACTIVE).unwrap();
        *t = expected.clone();
        t.header[4] = 11;
        t.header[8] = 0;
        t.events[0].set_position(TICK_ORIGIN);
        crate::quantize::set_quant(&mut t.events[1], 1);

        let original = song.to_bytes();
        let undo = compare(&song).unwrap();
        assert_eq!(undo.timing, TimingMatch::Available);
        let out = export_timing(&song, None, &undo.revision).unwrap();
        assert_eq!(song.to_bytes(), original);
        let mut other = song.clone();
        *other.track_mut(ACTIVE).unwrap() = song.track(SLOT_UNDO).unwrap().clone();
        let summary = compare_backup(&song, ACTIVE, &other).unwrap();
        let backup = Some((ACTIVE, &other));
        assert_eq!(
            export_timing(&song, backup, &summary.revision).unwrap(),
            out
        );
        assert!(export_timing(&song, backup, &undo.revision).is_err());
        *song.track_mut(ACTIVE).unwrap() = expected;
        assert_eq!(out, song.to_bytes());
        assert_eq!(compare(&song).unwrap().timing, TimingMatch::Same);
        assert!(export_timing(&song, None, &undo.revision).is_err());
        assert!(export_timing(&song, backup, &summary.revision).is_err());

        let offset = &mut other.track_mut(ACTIVE).unwrap().events[1];
        crate::quantize::set_quant(offset, offset.quant() ^ 1);
        let again = compare_backup(&song, ACTIVE, &other).unwrap();
        assert_eq!(again.timing, TimingMatch::OffsetsOnly);
        assert!(export_timing(&song, Some((ACTIVE, &other)), &again.revision).is_ok());
        other.track_mut(ACTIVE).unwrap().set_name("CHANGED");
        assert!(export_timing(&song, Some((ACTIVE, &other)), &again.revision).is_err());
    }

    #[test]
    fn dynamics_recovery_preserves_repeats_and_excludes_unrelated_changes() {
        let mut song = sample();
        let saved = song.track_mut(SLOT_UNDO).unwrap();
        saved.header[4] = 3;
        saved.header[8] = 2;
        for (i, v) in [60, 60, 70].into_iter().enumerate() {
            saved.insert_note(TICK_ORIGIN + 48 + i as u32 * 24, 12, 49, v, 11);
        }
        for cc in [7, 10] {
            saved.insert_event(Event::new(11, cc, TICK_ORIGIN + 144, 78, 3, 16));
        }
        let mut expected = saved.clone();
        expected.set_name("CURRENT");
        expected.header[6] ^= 1;
        expected.end_mark[4] = 51;
        let live = song.track_mut(ACTIVE).unwrap();
        *live = expected.clone();
        live.header[4] = 11;
        live.header[8] = 0;
        // Compare [60,60,70] with [70,61,60] on the same channel and key.
        // Only one velocity needs to differ. Do not pair these by index.
        live.events[2].set_data2(70);
        live.events[4].set_data2(61);
        live.events[6].set_data2(60);
        live.events[4].set_position(TICK_ORIGIN + 73);
        let view = compare(&song).unwrap();
        assert_eq!(view.velocity_changes, Some(1));
        assert_eq!(view.timing, TimingMatch::DifferentEvents);
        assert!(export_timing(&song, None, &view.revision).is_err());
        let before = song.to_bytes();
        let bytes = export_dynamics(&song, None, &view.revision).unwrap();
        assert_eq!(song.to_bytes(), before);
        let mut target = song.clone();
        *target.track_mut(ACTIVE).unwrap() = expected;
        assert_eq!(bytes, target.to_bytes());
        let other = compare_backup(&song, ACTIVE, &target).unwrap();
        assert_eq!(other.velocity_changes, Some(1));
        let backup = Some((ACTIVE, &target));
        assert_eq!(
            export_dynamics(&song, backup, &other.revision).unwrap(),
            bytes
        );
        assert!(export_dynamics(&song, backup, &view.revision).is_err());
        assert!(export_dynamics(&target, None, &compare(&target).unwrap().revision).is_err());
        for i in 0..9 {
            let mut bad = song.clone();
            let events = &mut bad.track_mut(SLOT_UNDO).unwrap().events;
            match i {
                0 => events[2].set_data1(55),
                1 => events[2].set_data2(0),
                2 => events[2].set_channel(1),
                3 => events[0].ext[0][2] ^= 1,
                4 => events[3].set_status(8),
                5 => events[8].set_data2(79),
                6 => events.swap(8, 9),
                7 => events[4].set_position(TICK_ORIGIN + 200),
                _ => events.truncate(9),
            }
            let check = compare(&bad).unwrap();
            assert_eq!(check.velocity_changes, None, "case {i}");
            assert!(export_dynamics(&bad, None, &check.revision).is_err());
            assert!(export_dynamics(&bad, None, &view.revision).is_err());
        }
    }

    #[test]
    fn require_matching_content_even_if_all_attacks_match() {
        let mut song = sample();
        let t = song.track_mut(ACTIVE).unwrap();
        t.events.clear();
        t.insert_note(TICK_ORIGIN, 12, 49, 89, 11);
        t.insert_note(TICK_ORIGIN, 12, 55, 89, 1);
        t.insert_note(TICK_ORIGIN + 48, 12, 55, 89, 1);
        t.events[0].ext.push([0x80, 0x80, 0, 0, 0, 0]);
        t.insert_event(Event::new(7, 42, TICK_ORIGIN + 99, 23, 2, 1));
        for n in [1, 2] {
            t.insert_event(Event::new(15, n, TICK_ORIGIN + 100, 23, 2, 1));
        }
        let mut earlier = song.clone();
        let t = earlier.track_mut(ACTIVE).unwrap();
        t.events[0].set_position(TICK_ORIGIN + 1);
        t.events.swap(0, 1);
        let compare = |backup: &SonImage| compare_backup(&song, ACTIVE, backup).unwrap();
        assert_eq!(compare(&earlier).timing, TimingMatch::Available);
        for i in 0..9 {
            let mut bad = earlier.clone();
            let e = &mut bad.track_mut(ACTIVE).unwrap().events;
            match i {
                0 => e[1].set_data1(55),
                1 => e[1].set_data2(88),
                2 => e[1].set_channel(10),
                3 => e[1].ext[0][3] ^= 32,
                4 => e[2].set_status(8),
                5 => e[3].set_data2(12),
                6 => e[4].set_channel(2),
                7 => crate::quantize::set_quant(&mut e[6], 5),
                _ => e.swap(7, 8),
            }
            let check = compare(&bad);
            assert_eq!(check.timing, TimingMatch::DifferentEvents, "case {i}");
            assert!(export_timing(&song, Some((ACTIVE, &bad)), &check.revision).is_err());
        }
        let t = earlier.track_mut(ACTIVE).unwrap();
        t.events.swap(1, 2);
        assert_eq!(compare(&earlier).timing, TimingMatch::Unavailable);
        let t = earlier.track_mut(ACTIVE).unwrap();
        t.events.swap(1, 2);
        t.leading_ext.push([0x80; 6]);
        assert_eq!(compare(&earlier).timing, TimingMatch::Unavailable);
    }

    #[test]
    fn compare_only_like_slots_and_resolutions() {
        let mut song = sample();
        let saved = song.track(SLOT_UNDO).unwrap().clone();
        *song.track_mut(ACTIVE).unwrap() = saved;
        let mut backup = song.clone();
        assert!(compare_backup(&song, SLOT_UNDO, &backup).is_err());
        let offset = crate::song::P_HIGH_RESOLUTION;
        backup.set_param_u8(offset, song.param_u8(offset) ^ 1);
        assert!(compare_backup(&song, ACTIVE, &backup).is_err());
        backup.set_param_u8(offset, song.param_u8(offset));
        backup.track_mut(ACTIVE).unwrap().header[0x15] = 33;
        assert!(compare_backup(&song, ACTIVE, &backup).is_err());
        backup.track_mut(ACTIVE).unwrap().header[0x15] = 0;
        backup.track_mut(ACTIVE).unwrap().events.clear();
        assert!(compare_backup(&song, ACTIVE, &backup).is_err());
        backup.delete_block(ACTIVE);
        assert!(compare_backup(&song, ACTIVE, &backup).is_err());
    }

    #[test]
    fn stale_comparison_or_unusable_slot_blocks_download() {
        let mut song = sample();
        let prior = compare(&song).unwrap();
        song.track_mut(SLOT_UNDO).unwrap().events[0].ext[0][3] = 1;
        assert!(export(&song, &prior.revision).is_err());
        let prior = compare(&song).unwrap();
        song.track_mut(ACTIVE)
            .unwrap()
            .insert_note(TICK_ORIGIN, 33, 60, 45, 0);
        assert!(export(&song, &prior.revision).is_err());
        for target in [0, 1, 2, 3, 7, 15, 31, 1616, u16::MAX] {
            song.set_param_u16(0x24, target);
            assert!(!available(&song));
        }
        song.set_param_u16(0x24, ACTIVE);
        for slot in [SLOT_UNDO, ACTIVE] {
            song.track_mut(slot).unwrap().header[0x15] = 55;
            assert!(!available(&song));
            song.track_mut(slot).unwrap().header[0x15] = 0;
        }
        song.track_mut(SLOT_UNDO).unwrap().events.clear();
        assert!(!available(&song));
    }
}
