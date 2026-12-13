//! Notator keyboard macros (N:10066, N:101bc–10632).
//! The File menu's setup pass (C:13f74, C:14334) copies *1000 bytes*,
//! one quarter of what Load System calls the extended setup group.
//! Loading a song only decodes this data. It must never inject input.

use crate::{
    image::SonImage,
    rmg::{slot7_body, slot7_body_mut},
};
#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

pub const MACRO_OFFSET: usize = 0x2a1c;
pub const MACRO_BYTES: usize = 1000;
const CELLS: usize = MACRO_BYTES / 4;
const INVALID: &str = "Unrecognized keyboard macro data. The original bytes have been preserved.";
const MISSING: &str = "This song needs a 3.21 setup block before storing shortcuts.";

/// BIOS keyboard record. Bits 0 and 1 are right and left Shift respectively.
/// ASCII is part of the native key identity, including for control characters.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
pub struct Key {
    pub modifiers: u8,
    pub scan: u8,
    pub ascii: u8,
}

impl Key {
    fn trigger(self) -> [u8; 4] {
        [self.modifiers, self.scan, 0, self.ascii]
    }
    fn valid(self) -> bool {
        self.modifiers <= 31 && self.scan > 0 && self.scan < 128
    }
    fn reserved(self) -> bool {
        self.scan == 57 && matches!(self.modifiers, 8 | 10) && self.ascii == 32
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(Serialize),
    serde(tag = "type", rename_all = "camelCase")
)]
pub enum Action {
    Key {
        key: Key,
    },
    Pointer {
        x: u16,
        y: u16,
        buttons: u8,
        modifiers: u8,
    },
    Wait {
        count: u16,
    },
}

impl Action {
    fn read(cell: [u8; 4]) -> Option<Self> {
        let [tag, a, b, c] = cell;
        match tag & 0x38 {
            8 if tag == 8 => {
                let key = Key {
                    modifiers: a,
                    scan: b,
                    ascii: c,
                };
                key.valid().then_some(Self::Key { key })
            }
            16 => Some(Self::Pointer {
                x: u16::from_be_bytes([tag, a]) & 2047,
                y: u16::from_be_bytes([b, c]) & 2047,
                buttons: tag >> 6,
                modifiers: b >> 3,
            }),
            // N:103d8 writes the tag and N:1039c writes only the
            // count. Byte 1 can contain part of a previous gesture.
            24 if tag == 24 => Some(Self::Wait {
                count: u16::from_be_bytes([b, c]),
            }),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct KeyboardMacro {
    pub trigger: Key,
    pub actions: Vec<Action>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct MacroBank {
    pub revision: String,
    pub entries: Vec<KeyboardMacro>,
    /// Number of four-byte cells up to (excluding) the bank terminator.
    pub used: usize,
    pub capacity: usize,
}

fn data(song: &SonImage) -> Option<&[u8]> {
    slot7_body(song)?.get(MACRO_OFFSET..MACRO_OFFSET + MACRO_BYTES)
}

/// A zero *word* ends a run. The original can leave arbitrary data behind
/// the second terminator after deleting or shortening a recording.
fn cell(bytes: &[u8], i: usize) -> Result<[u8; 4], &'static str> {
    bytes
        .get(4 * i..4 * i + 4)
        .and_then(|x| x.try_into().ok())
        .ok_or(INVALID)
}

fn decode(bytes: &[u8]) -> Result<MacroBank, &'static str> {
    let mut i = 0;
    let mut entries: Vec<KeyboardMacro> = Vec::new();
    loop {
        let [modifiers, scan, reserved, ascii] = cell(bytes, i)?;
        if modifiers == 0 && scan == 0 {
            break;
        }
        let trigger = Key {
            modifiers,
            scan,
            ascii,
        };
        if reserved != 0 || !trigger.valid() || entries.iter().any(|m| m.trigger == trigger) {
            return Err(INVALID);
        }
        i += 1;
        let mut actions = Vec::new();
        loop {
            let word = cell(bytes, i)?;
            i += 1;
            if word[..2] == [0, 0] {
                break;
            }
            actions.push(Action::read(word).ok_or(INVALID)?);
        }
        if actions.is_empty() {
            return Err(INVALID);
        }
        entries.push(KeyboardMacro { trigger, actions });
    }
    let hash = bytes.iter().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x100000001b3)
    });
    Ok(MacroBank {
        revision: format!("{hash:016x}"),
        entries,
        used: i,
        capacity: CELLS - 1,
    })
}

pub fn key_macros(song: &SonImage) -> Result<MacroBank, &'static str> {
    decode(data(song).ok_or(MISSING)?)
}

/// Record a key sequence. Empty recordings delete the assignment. Never
/// synthesize mouse coordinates for the browser, and never truncate a take.
pub fn record_keys(
    song: &mut SonImage,
    revision: &str,
    trigger: Key,
    keys: &[Key],
) -> Result<MacroBank, &'static str> {
    let bank = key_macros(song)?;
    if bank.revision != revision {
        return Err("Shortcuts have changed. Reload them before editing.");
    }
    if !trigger.valid()
        || keys.iter().any(|k| !k.valid() || k.reserved())
        || (!keys.is_empty() && trigger.reserved())
    {
        return Err("Invalid or reserved Atari key.");
    }
    // N:10618 removes the old definition and moves the next run to the
    // front. A replacement is appended at the end, even for the first key.
    let mut buf = [0u8; MACRO_BYTES];
    buf.copy_from_slice(data(song).ok_or(MISSING)?);
    let mut end = bank.used;
    let mut start = 0;
    for entry in &bank.entries {
        let len = entry.actions.len() + 2;
        if entry.trigger == trigger {
            buf.copy_within((start + len) * 4..end * 4, start * 4);
            end -= len;
            buf[4 * end..4 * end + 4].fill(0);
            break;
        }
        start += len;
    }
    // N:104c2 refuses to start with four or fewer free cells. Three
    // reserved cells hold the trigger and the two trailing zero longs.
    let free = CELLS - end;
    if !keys.is_empty() && (free <= 4 || keys.len() > free - 3) {
        return Err(
            "This shortcut does not fit in the song. Shorten it or remove an unused shortcut.",
        );
    }
    if free > 4 {
        let pos = 4 * end;
        for (dst, k) in buf[pos + 4..].chunks_exact_mut(4).zip(keys) {
            dst.copy_from_slice(&[8, k.modifiers, k.scan, k.ascii]);
        }
        let terminator = pos + 4 + keys.len() * 4;
        buf[terminator..terminator + 8].fill(0);
        // N:10514 discards an empty definition or one containing only
        // the trigger itself. Remaining bytes after the end are inert.
        buf[pos..pos + 4].copy_from_slice(&if keys.is_empty() || keys == [trigger] {
            [0; 4]
        } else {
            trigger.trigger()
        });
    }
    let result = decode(&buf)?;
    slot7_body_mut(song).ok_or(MISSING)?[MACRO_OFFSET..MACRO_OFFSET + MACRO_BYTES]
        .copy_from_slice(&buf);
    Ok(result)
}

/// Apply an already reviewed sequence of complete naming commands. A
/// group must either fit entirely or leave the song as it was.
#[derive(Debug)]
#[cfg_attr(feature = "wasm", derive(Deserialize))]
pub struct NameChange {
    pub pattern: u16,
    /// No track selects Shift+N (the pattern name).
    pub track: Option<u16>,
    pub name: String,
}

pub fn name_parts(song: &mut SonImage, changes: &[NameChange]) -> Result<(), &'static str> {
    use crate::image::{track_slot, PATTERN_COUNT, TRACKS_PER_PATTERN};
    if changes.is_empty() || changes.len() > CELLS {
        return Err("Invalid number of names.");
    }
    let mut next = song.clone();
    for c in changes {
        if c.pattern >= PATTERN_COUNT
            || c.name.chars().count() > 8
            || c.name.chars().any(char::is_control)
        {
            return Err("Choose a valid pattern and an eight-character name.");
        }
        match c.track {
            Some(track) if track < TRACKS_PER_PATTERN => {
                let slot = track_slot(c.pattern, track);
                if next.block_index(slot).is_none() && !next.create_track(slot) {
                    return Err("This track cannot be initialized.");
                }
                let t = next.track_mut(slot).ok_or("This track cannot be named.")?;
                t.set_name(if c.name.trim().is_empty() {
                    "* New *"
                } else {
                    &c.name
                });
            }
            None if next.set_pattern_name(c.pattern, &c.name) => {}
            None => return Err("This song needs a setup block for pattern names."),
            Some(_) => return Err("Track out of range."),
        }
    }
    *song = next;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_ops::new_song;
    const TRIGGER: Key = Key {
        modifiers: 1,
        scan: 30,
        ascii: b'A',
    };
    const OTHER: Key = Key {
        modifiers: 1,
        scan: 48,
        ascii: b'B',
    };
    const DOWN: Key = Key {
        modifiers: 0,
        scan: 80,
        ascii: 0,
    };

    #[test]
    fn replace_moves_to_end_and_does_not_touch_other_setup() {
        let mut song = new_song();
        let before = slot7_body(&song).unwrap().to_vec();
        let bank = key_macros(&song).unwrap();
        assert_eq!(bank.used, 0);
        let a = record_keys(&mut song, &bank.revision, TRIGGER, &[DOWN, DOWN]).unwrap();
        assert_eq!(
            &data(&song).unwrap()[..16],
            &[1, 30, 0, b'A', 8, 0, 80, 0, 8, 0, 80, 0, 0, 0, 0, 0]
        );
        assert!(record_keys(&mut song, &bank.revision, OTHER, &[DOWN]).is_err());
        assert_eq!(key_macros(&song).unwrap(), a);
        let b = record_keys(&mut song, &a.revision, OTHER, &[DOWN]).unwrap();
        let c = record_keys(&mut song, &b.revision, TRIGGER, &[OTHER]).unwrap();
        assert_eq!(c.entries[0].trigger, OTHER);
        assert_eq!(c.entries[1].trigger, TRIGGER);
        let d = record_keys(&mut song, &c.revision, TRIGGER, &[]).unwrap();
        assert_eq!(d.entries.len(), 1);
        let e = record_keys(&mut song, &d.revision, OTHER, &[OTHER]).unwrap();
        assert!(e.entries.is_empty());
        let after = slot7_body(&song).unwrap();
        assert_eq!(before[..MACRO_OFFSET], after[..MACRO_OFFSET]);
        assert_eq!(
            before[MACRO_OFFSET + MACRO_BYTES..],
            after[MACRO_OFFSET + MACRO_BYTES..]
        );
    }

    #[test]
    fn malformed_or_full_blocks_never_wrap_or_overwrite() {
        let mut song = new_song();
        let bank = key_macros(&song).unwrap();
        assert!(record_keys(&mut song, &bank.revision, TRIGGER, &[DOWN; 248]).is_err());
        assert!(record_keys(
            &mut song,
            &bank.revision,
            TRIGGER,
            &[Key { scan: 0, ..DOWN }]
        )
        .is_err());
        let b = record_keys(&mut song, &bank.revision, TRIGGER, &[DOWN; 247]).unwrap();
        assert_eq!(b.used, 249);
        assert!(record_keys(&mut song, &b.revision, OTHER, &[DOWN]).is_err());
        assert_eq!(key_macros(&song).unwrap(), b);
        assert_eq!(
            record_keys(&mut song, &b.revision, TRIGGER, &[])
                .unwrap()
                .used,
            0
        );
        let data =
            &mut slot7_body_mut(&mut song).unwrap()[MACRO_OFFSET..MACRO_OFFSET + MACRO_BYTES];
        data.fill(8);
        data[..4].copy_from_slice(&TRIGGER.trigger());
        assert!(decode(data).is_err());
        data[4..8].fill(0);
        assert!(decode(data).is_err());
        assert!(record_keys(&mut song, &b.revision, TRIGGER, &[DOWN]).is_err());
    }

    #[test]
    fn no_partial_names() {
        let mut song = new_song();
        let edits = [
            NameChange {
                pattern: 1,
                track: Some(1),
                name: "Kick".into(),
            },
            NameChange {
                pattern: 2,
                track: None,
                name: "VERSE".into(),
            },
            NameChange {
                pattern: 101,
                track: None,
                name: "TOO FAR".into(),
            },
        ];
        let slot = crate::image::track_slot(1, 1);
        assert!(name_parts(&mut song, &edits).is_err());
        assert!(song.track(slot).is_none());
        name_parts(&mut song, &edits[..2]).unwrap();
        assert_eq!(song.track(slot).unwrap().name(), "Kick");
        assert_eq!(song.pattern_name(2).as_deref(), Some("VERSE"));
    }

    #[test]
    fn decode_motion_and_delay_without_playing_them() {
        let bytes = [
            1, 48, 0, 66, 0x91, 0x2d, 0, 0x89, 24, 0xa3, 0, 7, 0x11, 0x2d, 0, 0x89, 8, 0, 80, 0, 0,
            0, 0, 0, 0, 0, 0, 0, 128, 32, 0, 0,
        ];
        let bank = decode(&bytes).unwrap();
        assert_eq!(bank.used, 6);
        assert_eq!(
            bank.entries[0].actions,
            vec![
                Action::Pointer {
                    x: 301,
                    y: 137,
                    buttons: 2,
                    modifiers: 0
                },
                Action::Wait { count: 7 },
                Action::Pointer {
                    x: 301,
                    y: 137,
                    buttons: 0,
                    modifiers: 0
                },
                Action::Key { key: DOWN },
            ]
        );
    }
}
