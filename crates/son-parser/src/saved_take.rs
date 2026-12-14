//! Compare the other physical track in the file's Undo / Redo slot.
//! The slot has no direction bit and no relationship to cloud revisions.
use crate::image::*;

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
