//! Staff-style gestures in the score editor. Change only the affected
//! header bytes. A ghost owns its layout independently of its note source.
use crate::image::{SonImage, SLOT_COUNT, SLOT_FIRST_TRACK};
use crate::roll::revision;
use std::collections::BTreeSet;

#[derive(Debug, Default)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Change {
    pub slot: u16,
    pub revision: String,
    pub upper_gap: Option<u8>,
    pub lower_gap: Option<u8>,
    pub flags: Option<u8>,
    pub interpretation: Option<bool>,
    pub rest_correction: Option<bool>,
}

struct Group {
    slot: u16,
    expected: Vec<u8>,
    alternate: SonImage,
}

#[derive(Default)]
pub struct Session {
    group: Option<Group>,
}

impl Session {
    pub fn can_swap(&self, img: &SonImage, slot: u16) -> bool {
        self.group
            .as_ref()
            .is_some_and(|g| g.slot == slot && g.expected == img.to_bytes())
    }
    /// The .SON undo slot holds the lead part. In this session, swap all
    /// the affected parts together, only against the exact expected image.
    pub fn swap(&mut self, img: &mut SonImage, slot: Option<u16>) -> Option<u16> {
        let group = self.group.as_mut()?;
        if slot.is_some_and(|s| s != group.slot) || img.to_bytes() != group.expected {
            return None;
        }
        std::mem::swap(img, &mut group.alternate);
        group.expected = img.to_bytes();
        Some(group.slot)
    }

    pub fn apply(&mut self, img: &mut SonImage, changes: &[Change]) -> Result<bool, &'static str> {
        let mut seen = BTreeSet::new();
        let mut edits = Vec::new();
        for change in changes {
            let s = change.slot;
            if !(SLOT_FIRST_TRACK..SLOT_COUNT as u16).contains(&s) || !seen.insert(s) {
                return Err("Select each part only once.");
            }
            let t = img.track(s).ok_or("Choose an existing part.")?;
            if revision(img, s, t) != change.revision {
                return Err("The part changed. Select it again.");
            }
            let mut h = t.header;
            if let Some(v) = change.upper_gap {
                h[0x21] = v;
            }
            if let Some(v) = change.lower_gap {
                h[0x22] = v;
            }
            if let Some(v) = change.flags {
                h[0x25] = v;
            }
            if let Some(v) = change.interpretation {
                h[0x26] = (h[0x26] & !0x10) | ((v as u8) << 4);
            }
            if let Some(v) = change.rest_correction {
                h[0x26] = (h[0x26] & !0x20) | ((!v as u8) << 5);
            }
            if h != t.header {
                edits.push((s, h));
            }
        }
        let Some((&(slot, header), rest)) = edits.split_first() else {
            return Ok(false);
        };
        let before = (!rest.is_empty()).then(|| img.clone());
        let mut lead = img.track(slot).unwrap().clone();
        lead.header = header;
        crate::functions::commit_track_unmarked(img, slot, lead);
        for &(s, h) in rest {
            img.track_mut(s).unwrap().header = h;
        }
        self.group = before.map(|alternate| Group {
            slot,
            expected: img.to_bytes(),
            alternate,
        });
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changes_validate_the_whole_group_and_undo_both_gaps() {
        let mut img = crate::file_ops::new_song();
        let s = SLOT_FIRST_TRACK + 16;
        img.create_track(s);
        img.create_track(s + 1);
        let mut session = Session::default();
        let mut changes = [s, s + 1].map(|slot| Change {
            slot,
            revision: revision(&img, slot, img.track(slot).unwrap()),
            upper_gap: Some(if slot == s { 48 } else { 20 }),
            flags: Some(9),
            rest_correction: Some(false),
            ..Change::default()
        });
        let before = img.to_bytes();
        let valid = std::mem::take(&mut changes[1].revision);
        assert!(session.apply(&mut img, &changes).is_err());
        assert_eq!(before, img.to_bytes());
        changes[1].revision = valid;
        assert_eq!(session.apply(&mut img, &changes), Ok(true));
        assert_eq!(img.track(s).unwrap().header[0x21], 48);
        assert_eq!(img.track(s + 1).unwrap().header[0x21], 20);
        assert_eq!(img.track(s + 1).unwrap().header[0x26] & 0x20, 0x20);
        let after = img.to_bytes();
        assert_eq!(session.swap(&mut img, Some(s + 1)), None);
        assert_eq!(session.swap(&mut img, Some(s)), Some(s));
        assert_eq!(before, img.to_bytes());
        assert_eq!(session.swap(&mut img, None), Some(s));
        assert_eq!(after, img.to_bytes());
        img.track_mut(s).unwrap().header[0] ^= 1;
        assert_eq!(session.swap(&mut img, None), None);
    }
}
