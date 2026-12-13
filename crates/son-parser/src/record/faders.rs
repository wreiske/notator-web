//! RMG, C:1c3f0 -> C:1787a. Each movement uses the fader's channel,
//! even for a template that sends to a different channel or issues SysEx.
//! Previewing, committing and deleting are separate actions.

use super::{
    default_new_track_header, mark_name, place_loop_marker, Event, RecordMode, RecordSession,
    SonImage, TrackBlock, MARK_DUBBED, MARK_OK, MAX_EVENT_TICK, SLOT_COUNT, SLOT_FIRST_TRACK,
    TICK_ORIGIN, TRACKS_PER_PATTERN,
};
use crate::{edit::with_optional_track, rmg, roll, view::file_loop_ticks};
use std::collections::HashSet;

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

pub const MAX_FADER_MOVES: usize = 65_536;

/// Status nibble and number. The latter selects a key (A), controller
/// (B), or user template (7). The remaining statuses use number zero.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
pub struct Fader {
    pub status: u8,
    pub channel: u8,
    pub number: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(Serialize, Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct FaderMove {
    pub fader: Fader,
    pub file_tick: i32,
    pub value: u8,
}

#[derive(Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct FaderTrack {
    pub revision: String,
    pub file_tick_scale: u32,
    pub loop_file_ticks: u32,
    pub port: u8,
    pub forced_channel: u8,
    pub occupied: bool,
    pub moves: Vec<FaderMove>,
}

#[derive(Debug)]
#[cfg_attr(feature = "wasm", derive(Deserialize))]
pub struct FaderEdit {
    pub revision: String,
    /// Session setting. All Events includes the controller stream at Stop.
    #[cfg_attr(feature = "wasm", serde(default, rename = "quantizeMode"))]
    pub quantize_mode: Option<u8>,
    /// At least one message passed the RMG writer before Drop.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub previewed: bool,
    pub port: u8,
    pub moves: Vec<FaderMove>,
    /// Only remove prior events. The current recording is still separate.
    pub erase: Vec<Fader>,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct FaderResult {
    pub recorded: usize,
    pub removed: usize,
}

impl Fader {
    fn valid(self) -> bool {
        self.channel < 16
            && match self.status {
                7 => (5..=12).contains(&self.number),
                10 => self.number < 128,
                // Channel mode changes (Local, Omni, Reset etc.) are commands.
                // Keep these out of fader gestures, copy-to-all and snapshots.
                11 => self.number < 120,
                12..=14 => self.number == 0,
                _ => false,
            }
    }

    fn from_event(e: &Event) -> Option<Self> {
        let status = e.status();
        let fader = Self {
            status,
            channel: e.channel(),
            number: if matches!(status, 7 | 10 | 11) {
                e.data1()
            } else {
                0
            },
        };
        fader.valid().then_some(fader)
    }
}

impl FaderMove {
    fn from_event(e: &Event) -> Option<Self> {
        let fader = Fader::from_event(e)?;
        Some(Self {
            fader,
            file_tick: e.position() as i32 - TICK_ORIGIN as i32,
            value: if matches!(fader.status, 12 | 13) {
                e.data1()
            } else {
                e.data2()
            },
        })
    }

    fn event(self) -> Option<Event> {
        let f = self.fader;
        let position = TICK_ORIGIN.checked_add_signed(self.file_tick)?;
        if !f.valid() || self.value > 127 || position > MAX_EVENT_TICK {
            return None;
        }
        // The first RMG record starts with zero quantize memory. Program and channel pressure
        // duplicate the value in the low word. Pitch bend uses MSB only.
        let first = if matches!(f.status, 12 | 13) {
            self.value
        } else {
            f.number
        };
        Some(Event::new(
            f.status, first, position, self.value, f.channel, 0,
        ))
    }

    /// A pure preview, never opens or writes to a device.
    pub fn message(&self, image: &SonImage) -> Option<Vec<u8>> {
        let e = self.event()?;
        if e.status() != 7 {
            return super::unpack_event_to_midi(&e);
        }
        let offset = rmg::S7_RMG_TEMPLATES
            + usize::from(e.data1() - 5) * 256
            + usize::from(e.channel()) * 16;
        let raw = rmg::slot7_body(image)?
            .get(offset..offset + 16)?
            .try_into()
            .ok()?;
        rmg::RmgTemplate::from_bytes(raw).evaluate(e.data2())
    }
}

fn target(
    image: &SonImage,
    slot: u16,
) -> Result<(std::borrow::Cow<'_, TrackBlock>, String), &'static str> {
    if !(SLOT_FIRST_TRACK + TRACKS_PER_PATTERN..SLOT_COUNT as u16).contains(&slot) {
        return Err("Select a track in an editable pattern.");
    }
    let Some((source, t, revision)) = roll::source(image, slot) else {
        return Err("This track is unavailable.");
    };
    if slot != source || t.params().ghost_of != 0 {
        return Err("Open the original track to record its faders.");
    }
    // The same P_USER value can mean a different message after Load Setup.
    let templates = rmg::slot7_body(image)
        .and_then(|body| body.get(rmg::S7_RMG_TEMPLATES..rmg::S7_RMG_BANK_META))
        .unwrap_or(&[]);
    let hash = templates.iter().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x100000001b3)
    });
    Ok((t, format!("{revision}-{hash:x}")))
}

pub fn fader_track(image: &SonImage, slot: u16) -> Result<FaderTrack, &'static str> {
    let (t, revision) = target(image, slot)?;
    let params = t.params();
    let allocated = image.track(slot).is_some();
    Ok(FaderTrack {
        revision,
        file_tick_scale: image.ticks_per_quarter() / 192,
        loop_file_ticks: file_loop_ticks(&t),
        port: if allocated { params.port.min(5) } else { 0 },
        forced_channel: if allocated { params.channel } else { 0 },
        occupied: !t.events.is_empty(),
        moves: t.events.iter().filter_map(FaderMove::from_event).collect(),
    })
}

pub fn record_faders(
    image: &mut SonImage,
    slot: u16,
    edit: FaderEdit,
) -> Result<FaderResult, &'static str> {
    let (t, revision) = target(image, slot)?;
    if edit.revision != revision {
        return Err(
            "Track or fader assignments changed. Review the current song before recording again.",
        );
    }
    if edit.port > 5 || edit.moves.len() > MAX_FADER_MOVES || edit.erase.len() > 4096 {
        return Err("The fader take or its output port is out of range.");
    }
    if !t.events.is_empty() && t.params().port != edit.port {
        return Err("Choose the track's original port or an empty track.");
    }
    if edit.erase.iter().any(|f| !f.valid()) {
        return Err("Invalid automation selection.");
    }
    let erase: HashSet<_> = edit.erase.into_iter().collect();
    let mut take = RecordSession::start(image, RecordMode::FreshOrReplace, slot);
    if let Some(mode) = edit.quantize_mode {
        take.quantize_mode = crate::quantize::QuantizeMode::from_index(mode)
            .ok_or("Unknown recording quantize mode.")?;
    }
    // Input ticks already refer to a single pattern and include its pickups.
    take.arrange_mode = false;
    take.cycle = false;
    let mut last = HashSet::new();
    for (i, m) in edit.moves.into_iter().enumerate().rev() {
        let Some(mut e) = m.event() else {
            return Err("Invalid fader value or time.");
        };
        // 1536 initializes the quantize bit after the first write, even
        // if compaction subsequently discards that initial movement.
        if (i != 0 || edit.previewed) && take.hi_res_1536 {
            crate::quantize::set_quant(&mut e, 16);
        }
        // A stopped take can contain many moves per control. Keep the
        // last in actual arrival order. 3.21 only thins the first two
        // P_USER fader banks, even for identical values in banks 3 and 4.
        if m.fader.status == 7 && m.fader.number > 6 || last.insert((m.file_tick, m.fader)) {
            take.slot1_events.push(e);
        }
    }
    take.slot1_events.reverse();
    let recorded = take.slot1_events.len();
    let occupied = !t.events.is_empty();
    let allocated = image.track(slot).is_some();
    let mut out = t.into_owned();
    let count = out.events.len();
    out.events
        .retain(|e| !Fader::from_event(e).is_some_and(|key| erase.contains(&key)));
    let removed = count - out.events.len();
    if recorded == 0 && removed == 0 {
        return Ok(FaderResult { recorded, removed });
    }
    if recorded > 0 {
        let mut new = take.prepare_take(image);
        if !allocated {
            out.header = default_new_track_header(image);
        }
        if !occupied {
            out.header[3] = edit.port << 5;
        }
        // An overdub merges two streams, newest first on a tie. Sorting
        // by position only preserves unrelated note and extension order.
        new.events.append(&mut out.events);
        new.events.sort_by_key(Event::position);
        out.events = new.events;
    }
    if image.track(slot) == Some(&out) {
        return Ok(FaderResult {
            recorded: 0,
            removed: 0,
        });
    }
    with_optional_track(image, slot, |img, id| {
        *img.track_mut(id)? = out;
        if recorded > 0 {
            mark_name(img, id, if occupied { MARK_DUBBED } else { MARK_OK });
            place_loop_marker(img, id);
        }
        Some(FaderResult { recorded, removed })
    })
    .ok_or("Could not save this automation track.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{file_ops::new_song, image::track_slot, record::undo_toggle};

    const VOL: Fader = Fader {
        status: 11,
        channel: 2,
        number: 7,
    };
    fn edit(img: &SonImage, slot: u16) -> FaderEdit {
        FaderEdit {
            revision: fader_track(img, slot).unwrap().revision,
            port: 0,
            previewed: false,
            quantize_mode: None,
            moves: vec![FaderMove {
                fader: VOL,
                file_tick: 0,
                value: 52,
            }],
            erase: vec![],
        }
    }

    #[test]
    fn overdub_keeps_native_channel_order_notes_and_undo() {
        let mut img = new_song();
        let slot = track_slot(1, 1);
        let mut first = edit(&img, slot);
        first.moves.insert(
            0,
            FaderMove {
                value: 86,
                ..first.moves[0]
            },
        );
        first.moves.push(FaderMove {
            fader: Fader { channel: 4, ..VOL },
            value: 70,
            ..first.moves[0]
        });
        let stale = edit(&img, slot);
        let result = record_faders(&mut img, slot, first).unwrap();
        assert_eq!(
            result,
            FaderResult {
                recorded: 2,
                removed: 0
            }
        );
        let t = img.track_mut(slot).unwrap();
        assert_eq!(t.events[0].lead, [7, 0xb0, 0x1e, 0, 104, 2]);
        assert_eq!(t.events[1].lead, [7, 0xb0, 0x1e, 0, 140, 4]);
        t.insert_note(TICK_ORIGIN + 112, 24, 71, 75, 0);
        let old = t.clone();
        assert!(record_faders(&mut img, slot, stale).is_err());
        let mut over = edit(&img, slot);
        over.erase.push(VOL);
        over.moves[0].value = 61;
        assert_eq!(
            record_faders(&mut img, slot, over).unwrap(),
            FaderResult {
                recorded: 1,
                removed: 1
            }
        );
        let t = img.track(slot).unwrap();
        assert_eq!(&t.events[1..], &old.events[1..]);
        assert_eq!(t.events[0].lead, [7, 0xb0, 0x1e, 0, 122, 2]);
        assert_eq!(undo_toggle(&mut img), Some(slot));
        assert_eq!(img.track(slot), Some(&old));
    }

    #[test]
    fn fader_commands_cannot_create_notes_change_channel_mode_write_the_model_or_lose_a_take() {
        let mut img = new_song();
        let slot = track_slot(1, 3);
        let empty = img.to_bytes();
        for bad in [
            Fader { status: 9, ..VOL },
            Fader {
                status: 7,
                number: 1,
                ..VOL
            },
            Fader { channel: 16, ..VOL },
            Fader { number: 123, ..VOL },
        ] {
            let mut invalid = edit(&img, slot);
            invalid.moves.push(FaderMove {
                fader: bad,
                ..invalid.moves[0]
            });
            assert!(invalid.moves[1].message(&img).is_none());
            assert!(record_faders(&mut img, slot, invalid).is_err());
            assert_eq!(img.to_bytes(), empty);
        }
        let first = edit(&img, slot);
        assert!(record_faders(&mut img, track_slot(0, 0), first).is_err());
        assert_eq!(img.to_bytes(), empty);
        let valid = edit(&img, slot);
        record_faders(&mut img, slot, valid).unwrap();
        let prior = img.to_bytes();
        for (file_tick, value) in [(-7681, 72), (i32::MAX, 10), (0, 128)] {
            let mut bad = edit(&img, slot);
            bad.erase.push(VOL);
            bad.moves.push(FaderMove {
                file_tick,
                value,
                fader: VOL,
            });
            assert!(record_faders(&mut img, slot, bad).is_err());
            assert_eq!(img.to_bytes(), prior);
        }
        assert_eq!(undo_toggle(&mut img), Some(slot));
        assert!(img.track(slot).is_none());
    }
}
