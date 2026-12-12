//! Audition a timing command without touching the open song. Checking the
//! revision and committing the exact same command is one editor transaction.
use crate::adaptive::{self, AdaptiveGrooveSet, AdaptiveReport};
use crate::image::*;
use crate::quantize::{self, QuantizeMode, UserGrooveEntry};
use std::hash::{Hash, Hasher};

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(tag = "kind", rename_all = "camelCase")
)]
pub enum TimingEdit {
    Quantize {
        index: u8,
        mode: u8,
        range: u8,
        strength: u8,
    },
    Adaptive {
        index: u8,
        set: AdaptiveGrooveSet,
    },
    Groove {
        index: i8,
        template: Option<UserGrooveEntry>,
    },
    Dynamic {
        index: u8,
        template: UserGrooveEntry,
    },
    Humanize {
        amount: u8,
        seed: u32,
    },
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TimingPreview {
    pub revision: String,
    pub ppq: u32,
    /// Signed position from bar one, source key, channel and velocity.
    pub before: Vec<(i32, u8, u8, u8)>,
    pub after: Vec<(i32, u8, u8, u8)>,
    /// Source event ID, status, key, channel, old/new signed file ticks
    /// and old/new values. Only visible changes are reported.
    pub changes: Vec<(usize, u8, u8, u8, i32, i32, u8, u8)>,
    pub adaptive: Option<AdaptiveReport>,
}

fn attacks(t: &TrackBlock) -> Vec<(i32, u8, u8, u8)> {
    t.events
        .iter()
        .filter(|e| e.is_note_on())
        .map(|e| {
            (
                e.position() as i32 - TICK_ORIGIN as i32,
                e.data1(),
                e.channel(),
                e.data2(),
            )
        })
        .collect()
}

fn template(img: &mut SonImage, index: u8, entry: &UserGrooveEntry) -> Result<(), &'static str> {
    if !(1..=16).contains(&index)
        || !(1..=99).contains(&entry.pattern)
        || entry.track >= 16
        || entry.dynamic > 15
        || entry.strength > 100
    {
        return Err("Choose a user groove and a source pattern.");
    }
    let src = track_slot(entry.pattern.into(), entry.track.into());
    if !img
        .track(src)
        .is_some_and(|t| t.events.iter().any(Event::is_note_on))
    {
        return Err("Choose a template track containing notes.");
    }
    quantize::write_user_groove(img, (index - 1) as usize, entry);
    Ok(())
}

impl TimingEdit {
    fn run(
        &self,
        img: &mut SonImage,
        slot: u16,
        ids: &mut [usize],
    ) -> Result<Option<AdaptiveReport>, &'static str> {
        let ok = match self {
            Self::Adaptive { index, set } => {
                if !(11..=18).contains(index) {
                    return Err("This song has no matching Adaptive Groove set.");
                }
                let i = (index - 11) as usize;
                // Imported names may have nonstandard padding or a private
                // terminator byte. A track-only apply leaves the set intact.
                if adaptive::read_adaptive_groove_set(img, i).as_ref() != Some(set)
                    && !adaptive::write_adaptive_groove_set(img, i, set)
                {
                    return Err("This song has no matching Adaptive Groove set.");
                }
                let report = adaptive::adaptive_tracking(img, slot, *index, ids)
                    .ok_or("Adaptive Groove is unavailable.")?;
                return Ok(Some(report));
            }
            Self::Quantize {
                index,
                mode,
                range,
                strength,
            } => {
                let mode = QuantizeMode::from_index(*mode).ok_or("Unknown quantize mode.")?;
                if *index > 10 || *strength > 100 {
                    return Err("Invalid grid or strength.");
                }
                if mode == QuantizeMode::Capture {
                    img.set_param_u8(quantize::P_CAPTURE_RANGE, *range);
                    img.set_param_u8(quantize::P_CAPTURE_WEAK, 100 - strength);
                }
                quantize::quantize_track_tracking(img, slot, *index, mode, ids)
            }
            Self::Groove {
                index,
                template: entry,
            } => {
                if *index > 0 {
                    template(
                        img,
                        *index as u8,
                        entry.as_ref().ok_or("Select a user groove template.")?,
                    )?;
                }
                quantize::groove_track_range_tracking(
                    img,
                    slot,
                    *index,
                    None,
                    true,
                    QuantizeMode::MusicalII,
                    ids,
                )
            }
            Self::Dynamic {
                index,
                template: entry,
            } => {
                template(img, *index, entry)?;
                quantize::dynamic_track(img, slot, *index).is_some()
            }
            Self::Humanize { amount, seed } => {
                quantize::humanize_track_tracking(img, slot, (*amount).into(), *seed, ids)
            }
        };
        ok.then_some(None)
            .ok_or("This timing command cannot be applied.")
    }
}

/// With no expected revision, return the before/after preview only. Cancel
/// and failed validation must preserve prior Undo and all setup definitions.
/// The original Adaptive command can stop partway through a track. Surface
/// that condition and let the user revise the slots before a destructive save.
pub fn timing_edit(
    img: &mut SonImage,
    slot: u16,
    cmd: &TimingEdit,
    expected: Option<&str>,
) -> Result<TimingPreview, &'static str> {
    let t = img.track(slot).ok_or("Select a track first.")?;
    if slot < SLOT_FIRST_TRACK || t.params().ghost_of != 0 {
        return Err("Open the original track to change its timing.");
    }
    let before = attacks(t);
    let mut next = img.clone();
    let mut ids = (0..t.events.len()).collect::<Vec<_>>();
    let adaptive = cmd.run(&mut next, slot, &mut ids)?;
    let changed = next.track(slot).ok_or("Track unavailable.")?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    for doc in [&*img, &next] {
        crate::roll::revision(doc, slot, doc.track(slot).unwrap()).hash(&mut hash);
        doc.params[0x32d..0x370].hash(&mut hash);
        doc.blob(SLOT_SETUP).hash(&mut hash);
    }
    let mut changes = Vec::new();
    for (id, new) in ids.into_iter().zip(&changed.events) {
        let old = &t.events[id];
        if old.position() != new.position() || old.data2() != new.data2() {
            changes.push((
                id,
                old.status(),
                old.data1(),
                old.channel(),
                old.position() as i32 - TICK_ORIGIN as i32,
                new.position() as i32 - TICK_ORIGIN as i32,
                old.data2(),
                new.data2(),
            ));
        }
    }
    changes.sort_unstable_by_key(|c| c.0);
    let preview = TimingPreview {
        changes,
        revision: format!("{:016x}", hash.finish()),
        ppq: img.ticks_per_quarter(),
        before,
        after: attacks(changed),
        adaptive,
    };
    if let Some(expected) = expected {
        if expected != preview.revision {
            return Err("Timing or settings changed. Preview the latest version first.");
        }
        if preview
            .adaptive
            .as_ref()
            .is_some_and(|r| r.irregular_file_tick.is_some())
        {
            return Err("Irregular Qua-Slots. Choose compatible segment lengths and output grids.");
        }
        // Dynamic already creates its own backup and marks the track name.
        if !matches!(cmd, TimingEdit::Dynamic { .. }) && changed != t {
            let modified = std::mem::replace(next.track_mut(slot).unwrap(), t.clone());
            crate::functions::commit_track_unmarked(&mut next, slot, modified);
        }
        *img = next;
    }
    Ok(preview)
}
