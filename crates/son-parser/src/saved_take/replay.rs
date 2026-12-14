//! Replay one whole-track command from either take. A match establishes
//! compatibility only. Neither the Functions mode nor edit order is stored.
use super::timing::comparable;
use crate::image::{SonImage, TrackBlock};
use crate::quantize::{self, QuantizeMode, H_GROOVE, H_QUANTIZE};
use crate::timing::TimingEdit;

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(tag = "kind", rename_all = "camelCase")
)]
pub enum Command {
    Quantize { index: u8, mode: u8 },
    Adaptive { index: u8, interrupted: bool },
    Groove { index: i8 },
    Dynamic { index: u8 },
    Fix,
}

#[derive(Debug, PartialEq, Eq, Default)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Trials {
    pub tried: usize,
    pub matches: Vec<Command>,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Replay {
    pub to_current: Trials,
    pub to_saved: Trials,
}

fn same(a: &TrackBlock, b: &TrackBlock) -> bool {
    a.header[H_QUANTIZE] == b.header[H_QUANTIZE]
        && a.header[H_GROOVE] == b.header[H_GROOVE]
        && a.events == b.events
}

pub(super) fn check(
    img: &SonImage,
    slot: u16,
    current: Option<&TrackBlock>,
    saved: &TrackBlock,
    backup: Option<&SonImage>,
) -> Option<Replay> {
    let now = current?;
    // None of these commands can insert or delete a lead or its extensions.
    if !comparable(now)
        || !comparable(saved)
        || now.events.len() != saved.events.len()
        || same(now, saved)
    {
        return None;
    }
    // Use the source song's actual template tracks, Adaptive sets and
    // Capture settings in each direction. The command sees the selected
    // slot, even if the source was originally stored as the Undo track.
    Some(Replay {
        to_current: direction(backup.unwrap_or(img), slot, saved, now),
        to_saved: direction(img, slot, now, saved),
    })
}

fn direction(doc: &SonImage, slot: u16, from: &TrackBlock, to: &TrackBlock) -> Trials {
    let mut result = Trials::default();
    let mut song = doc.clone();
    // Dynamic and Fix snapshot slot 2. Run those last. Grid commands
    // only change the selected track, which we restore before each try.
    let mut attempt = |mut cmd: Command| {
        song.track_mut(slot).unwrap().clone_from(from);
        let ok = match &mut cmd {
            Command::Quantize { index, mode } => quantize::quantize_track(
                &mut song,
                slot,
                *index,
                QuantizeMode::from_index(*mode).unwrap(),
            ),
            Command::Adaptive { index, interrupted } => {
                let Some(report) =
                    crate::adaptive::adaptive_tracking(&mut song, slot, *index, &mut [])
                else {
                    return;
                };
                *interrupted = report.irregular_file_tick.is_some();
                true
            }
            Command::Groove { index } => quantize::groove_track(&mut song, slot, *index),
            Command::Dynamic { index } => {
                quantize::dynamic_track(&mut song, slot, *index).is_some()
            }
            Command::Fix => TimingEdit::Fix.run(&mut song, slot, &mut []).is_ok(),
        };
        if ok {
            result.tried += 1;
            if song.track(slot).is_some_and(|changed| same(changed, to)) {
                result.matches.push(cmd);
            }
        }
    };
    let index = to.header[H_QUANTIZE];
    let previous = from.header[H_GROOVE] as i8;
    let groove = to.header[H_GROOVE] as i8;
    if index <= 10 {
        for mode in 0..6 {
            attempt(Command::Quantize { index, mode })
        }
    } else if index <= 18 {
        attempt(Command::Adaptive {
            index,
            interrupted: false,
        });
    }
    if (-18..=16).contains(&groove) && (groove != 0 || previous != 0) {
        attempt(Command::Groove { index: groove });
    }
    // With no current selection, Dynamic uses the last groove. The
    // destination field is the only candidate that could reproduce it.
    let selected = if previous == 0 { groove } else { previous };
    if (1..=16).contains(&selected) {
        attempt(Command::Dynamic {
            index: selected as u8,
        });
    }
    attempt(Command::Fix);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::{SLOT_UNDO, TICK_ORIGIN};
    use crate::saved_take::{compare, compare_backup};

    #[test]
    fn matching_the_entire_stream_in_either_direction_is_not_a_timestamp() {
        let mut song =
            SonImage::parse(include_bytes!("../../tests/fixtures/AUTOLOAD.SON")).unwrap();
        let slot = 34;
        song.set_param_u16(0x24, slot);
        song.create_track(slot);
        let t = song.track_mut(slot).unwrap();
        t.events.clear();
        t.header[H_QUANTIZE] = 10;
        t.header[H_GROOVE] = 0;
        for (k, tick) in [12, 60, 80, 96, 190, 365, 405].into_iter().enumerate() {
            t.insert_note(TICK_ORIGIN + tick, 44, 60 + k as u8, 56, 0);
        }
        let before = song.clone();
        let old = song.track(slot).unwrap().clone();
        song.create_track(SLOT_UNDO);
        *song.track_mut(SLOT_UNDO).unwrap() = old;
        assert!(quantize::quantize_track(
            &mut song,
            slot,
            4,
            QuantizeMode::MusicalII
        ));
        let bytes = song.to_bytes();
        let undo = compare(&song).unwrap().replay.unwrap();
        assert!(undo
            .to_current
            .matches
            .contains(&Command::Quantize { index: 4, mode: 1 }));
        assert!(undo
            .to_saved
            .matches
            .contains(&Command::Quantize { index: 10, mode: 0 }));
        assert_eq!(
            compare_backup(&song, slot, &before)
                .unwrap()
                .replay
                .as_ref(),
            Some(&undo)
        );
        assert!(compare_backup(&song, slot, &song).unwrap().replay.is_none());
        assert_eq!(song.to_bytes(), bytes);
        let mut altered = before;
        let t = altered.track_mut(slot).unwrap();
        t.events[0].ext.push([0x80, 0, 0, 0, 0, 0]);
        let miss = compare_backup(&song, slot, &altered)
            .unwrap()
            .replay
            .unwrap();
        assert!(miss.to_current.matches.is_empty());
        assert!(miss.to_saved.matches.is_empty());
    }
}
