//! What Quantize Off can actually read back. There is no source-mode
//! field in the file. Treat different results as alternatives.
use super::TimingEdit;
use crate::image::{Event, SonImage, TrackBlock, SLOT_UNDO, TICK_ORIGIN};
use crate::quantize::{
    trial_grid, trial_off, QuantizeMode, F_NONE, H_GROOVE, H_QUANTIZE, QUANTIZE_OFF,
};

#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct EventCounts {
    pub attacks: usize,
    pub releases: usize,
    pub other: usize,
}

impl EventCounts {
    fn count(&mut self, e: &Event) {
        if e.is_note_on() {
            self.attacks += 1;
        } else if e.is_note_off() {
            self.releases += 1;
        } else {
            self.other += 1;
        }
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct OffsetTrial {
    pub mode: u8,
    pub changed: EventCounts,
    /// Source index and signed file ticks (current, trial).
    pub largest: Option<(usize, i32, i32)>,
    pub remaining: usize,
    /// Exact tick/key/channel/velocity matches in the song's alternate
    /// take, with duplicates counted only once per occurrence.
    pub matching: Option<usize>,
}

/// Can the same mode reproduce this track after going to Off and back?
/// Several modes can produce exactly the same records.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct GridReplay {
    pub index: u8,
    pub matches: Vec<u8>,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TimingMemory {
    pub stored: EventCounts,
    /// For a correction, the difference from the *current* track after
    /// immediately switching that correction off.
    pub back: Option<OffsetTrial>,
    /// For Off, the different interpretations of the *existing* memory.
    pub choices: Vec<OffsetTrial>,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub grid_replay: Option<GridReplay>,
    /// Only populated for independent Off readings of a saved grid.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub attack_ticks: Option<Vec<super::AttackTicks>>,
    pub undo_attacks: Option<usize>,
    pub matching_now: Option<usize>,
}

type Attack = (i32, u8, u8, u8);

fn matching(t: &TrackBlock, saved: &[Attack]) -> usize {
    let mut lane = super::attacks(t);
    lane.sort_unstable();
    let mut i = 0;
    let mut count = 0;
    for a in lane {
        while i < saved.len() && saved[i] < a {
            i += 1;
        }
        if saved.get(i) == Some(&a) {
            count += 1;
            i += 1;
        }
    }
    count
}

fn compare(
    t: &TrackBlock,
    after: &TrackBlock,
    ids: &[usize],
    mode: QuantizeMode,
    saved: Option<&[Attack]>,
) -> OffsetTrial {
    let mut result = OffsetTrial {
        mode: mode as u8,
        matching: saved.map(|lane| matching(after, lane)),
        ..Default::default()
    };
    let mut max = 0;
    for (&id, event) in ids.iter().zip(&after.events) {
        let source = &t.events[id];
        if event.quant() != F_NONE {
            result.remaining += 1;
        }
        let diff = source.position().abs_diff(event.position());
        if diff != 0 {
            result.changed.count(source);
            if diff > max {
                max = diff;
                result.largest = Some((
                    id,
                    source.position() as i32 - TICK_ORIGIN as i32,
                    event.position() as i32 - TICK_ORIGIN as i32,
                ));
            }
        }
    }
    result
}

pub(super) fn report(
    img: &SonImage,
    slot: u16,
    cmd: &TimingEdit,
    t: &TrackBlock,
    changed: &TrackBlock,
    ids: &[usize],
) -> Option<TimingMemory> {
    let mode = match cmd {
        TimingEdit::Quantize { mode, .. } => QuantizeMode::from_index(*mode)?,
        TimingEdit::Fix | TimingEdit::Dynamic { .. } => return None,
        _ => QuantizeMode::MusicalII,
    };
    let mut report = TimingMemory {
        stored: EventCounts::default(),
        back: None,
        choices: Vec::new(),
        grid_replay: None,
        attack_ticks: None,
        undo_attacks: None,
        matching_now: None,
    };
    for e in &t.events {
        if e.quant() != F_NONE {
            report.stored.count(e);
        }
    }
    if matches!(
        cmd,
        TimingEdit::Quantize {
            index: QUANTIZE_OFF,
            ..
        }
    ) {
        let saved = if slot == img.param_u16(0x24) && crate::saved_take::available(img) {
            let mut lane = super::attacks(img.track(SLOT_UNDO)?);
            lane.sort_unstable();
            (!lane.is_empty()).then_some(lane)
        } else {
            None
        };
        if let Some(lane) = &saved {
            report.undo_attacks = Some(lane.len());
            report.matching_now = Some(matching(t, lane));
        }
        // Musical I, Musical II and Capture read identical displacements
        // on the unit grid. Reuse the already calculated selected result.
        let selected = if (mode as u8) < 3 {
            QuantizeMode::MusicalII
        } else {
            mode
        };
        let index = t.header[H_QUANTIZE];
        if index < QUANTIZE_OFF && t.header[H_GROOVE] == 0 {
            if mode as u8 >= 3 {
                report.attack_ticks = super::positions::inputs(img, t, index);
            }
            report.grid_replay = Some(GridReplay {
                index,
                matches: Vec::new(),
            });
        }
        for candidate in [
            QuantizeMode::MusicalII,
            QuantizeMode::OnAndOff,
            QuantizeMode::On,
            QuantizeMode::All,
        ] {
            let (mut trial, mut order);
            let (off, source_ids) = if candidate == selected {
                (changed, ids)
            } else {
                trial = t.clone();
                order = (0..t.events.len()).collect::<Vec<_>>();
                trial_off(&mut trial, candidate, &mut order);
                (&trial, order.as_slice())
            };
            if let Some(grid) = &mut report.grid_replay {
                let modes = [
                    QuantizeMode::MusicalI,
                    QuantizeMode::MusicalII,
                    QuantizeMode::Capture,
                ];
                let retry = if candidate == QuantizeMode::MusicalII {
                    modes.as_slice()
                } else {
                    std::slice::from_ref(&candidate)
                };
                for &mode in retry {
                    if trial_grid(img, off, t, mode) {
                        grid.matches.push(mode as u8);
                    }
                }
            }
            report
                .choices
                .push(compare(t, off, source_ids, candidate, saved.as_deref()));
        }
    } else {
        // Retain input record identity across both sorts. This includes
        // release reordering, orphan notes, status 9 velocity zero and CC.
        let mut trial = changed.clone();
        let mut order = ids.to_vec();
        trial_off(&mut trial, mode, &mut order);
        report.back = Some(compare(t, &trial, &order, mode, None));
    }
    Some(report)
}
