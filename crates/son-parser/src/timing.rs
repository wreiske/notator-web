//! Audition a timing command without touching the open song. Checking the
//! revision and committing the exact same command is one editor transaction.
use crate::adaptive::{self, AdaptiveGrooveSet, AdaptiveReport};
use crate::image::*;
use crate::quantize::{self, QuantizeMode, UserGrooveEntry};
use std::hash::{Hash, Hasher};

mod memory;
mod positions;
pub use positions::AttackTicks;
pub use memory::{EventCounts, GridReplay, OffsetTrial, TimingMemory};

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(tag = "kind", rename_all = "camelCase")
)]
pub enum TimingEdit {
    Fix,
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
    /// Either side uses the last safe file tick, adjacent to the track terminator.
    pub last_tick: bool,
    /// A second, read-only pass over this track's displacement fields.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub memory: Option<TimingMemory>,
    /// Possible inputs if the observed attacks in `before` came from one
    /// pass of Dynamic with the displayed template. (0, 0) means impossible.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub velocity_inputs: Option<Vec<(u8, u8)>>,
    pub revision: String,
    pub ppq: u32,
    /// Signed position from bar one, source key, channel and velocity.
    pub before: Vec<(i32, u8, u8, u8)>,
    pub after: Vec<(i32, u8, u8, u8)>,
    /// Source event ID, status, key, channel, old/new signed file ticks
    /// and old/new values. Only visible changes are reported.
    pub changes: Vec<(usize, u8, u8, u8, i32, i32, u8, u8)>,
    pub adaptive: Option<AdaptiveReport>,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub group: Option<TimingGroup>,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub fixed: Option<usize>,
}

pub(crate) fn attacks(t: &TrackBlock) -> Vec<(i32, u8, u8, u8)> {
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
    pub(crate) fn run(
        &self,
        img: &mut SonImage,
        slot: u16,
        ids: &mut [usize],
    ) -> Result<Option<AdaptiveReport>, &'static str> {
        let ok = match self {
            Self::Fix => {
                // F accepts the current timing as the reference for
                // subsequent corrections, including controllers and flags.
                if !crate::functions::snapshot_undo(img, slot) {
                    return Err("Choose a track with events to fix.");
                }
                crate::functions::mark_name(img, slot, b"*Fixed  ");
                for event in &mut img.track_mut(slot).unwrap().events {
                    quantize::set_quant(event, quantize::F_NONE);
                }
                true
            }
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
                if mode == QuantizeMode::Capture && *index != quantize::QUANTIZE_OFF {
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
                quantize::dynamic_track_tracking(img, slot, *index, ids).is_some()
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
    let mut next = img.clone();
    let mut ids = (0..t.events.len()).collect::<Vec<_>>();
    let adaptive = cmd.run(&mut next, slot, &mut ids)?;
    let changed = next.track(slot).ok_or("Track unavailable.")?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    let mut inputs = None;
    if let TimingEdit::Dynamic { index, template } = cmd {
        // A change in the reference track can leave the forward preview
        // unchanged after rounding but give a different inverse.
        let source = track_slot(template.pattern.into(), template.track.into());
        if let Some(tpl) = img.track(source) {
            crate::roll::revision(img, source, tpl).hash(&mut hash);
        }
        if crate::groove_template::check(img, *template).is_none() {
            inputs = quantize::velocity_inputs(&next, slot, *index, t);
        }
    }
    for doc in [&*img, &next] {
        crate::roll::revision(doc, slot, doc.track(slot).unwrap()).hash(&mut hash);
        doc.params[0x32d..0x370].hash(&mut hash);
        doc.blob(SLOT_SETUP).hash(&mut hash);
    }
    let mut preview = track_preview(
        t,
        changed,
        memory::report(img, slot, cmd, t, changed, &ids),
        ids,
        adaptive,
        img.ticks_per_quarter(),
        format!("{:016x}", hash.finish()),
    );
    preview.velocity_inputs = inputs;
    if matches!(cmd, TimingEdit::Fix) {
        preview.fixed = Some(
            t.events
                .iter()
                .filter(|e| e.quant() != quantize::F_NONE)
                .count(),
        );
    }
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
        // Dynamic and Fix make their own backups and mark the track.
        if !matches!(cmd, TimingEdit::Dynamic { .. } | TimingEdit::Fix) && changed != t {
            let modified = std::mem::replace(next.track_mut(slot).unwrap(), t.clone());
            crate::functions::commit_track_unmarked(&mut next, slot, modified);
        }
        *img = next;
    }
    Ok(preview)
}

/// Export a hypothesis only when the velocities are unique under this
/// command and replaying it produces the complete observed event stream.
/// Neither the open file nor its Undo slot is ever edited.
pub fn dynamic_input_copy(
    img: &SonImage,
    slot: u16,
    cmd: &TimingEdit,
    revision: &str,
) -> Result<Vec<u8>, &'static str> {
    if !matches!(cmd, TimingEdit::Dynamic { .. }) {
        return Err("Choose a Dynamic template first.");
    }
    let mut copy = img.clone();
    let preview = timing_edit(&mut copy, slot, cmd, None)?;
    if preview.revision != revision {
        return Err("Timing or settings changed. Preview the latest version first.");
    }
    let bounds = preview
        .velocity_inputs
        .ok_or("Choose a separate, regular template track.")?;
    let t = copy.track_mut(slot).ok_or("Track unavailable.")?;
    let mut changed = false;
    let mut attacks = t.events.iter_mut().filter(|e| e.is_note_on());
    for (low, high) in bounds {
        if low == 0 || low != high {
            return Err("Some attacks have no unique input with these settings.");
        }
        let e = attacks.next().ok_or("Attack list changed.")?;
        changed |= e.data2() != low;
        e.set_data2(low);
    }
    if attacks.next().is_some() || !changed {
        return Err("There are no different velocities to export.");
    }
    let bytes = copy.to_bytes();
    let mut replay = SonImage::parse(&bytes).map_err(|_| "Could not read the new song.")?;
    if replay != copy {
        return Err("Could not verify the new song.");
    }
    cmd.run(&mut replay, slot, &mut [])?;
    if replay.track(slot).map(|t| &t.events) != img.track(slot).map(|t| &t.events) {
        return Err("Replaying Dynamic would change other events.");
    }
    Ok(bytes)
}

fn track_preview(
    t: &TrackBlock,
    changed: &TrackBlock,
    memory: Option<TimingMemory>,
    ids: Vec<usize>,
    adaptive: Option<AdaptiveReport>,
    ppq: u32,
    revision: String,
) -> TimingPreview {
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
    TimingPreview {
        last_tick: t.events.iter().chain(&changed.events).any(|e| e.position() == 0xF_FFFE),
        memory,
        velocity_inputs: None,
        changes,
        revision,
        ppq,
        before: attacks(t),
        after: attacks(changed),
        adaptive,
        group: None,
        fixed: None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum TimingScope {
    /// Q, G or a direct parameter change preserves the file Undo slot.
    Track,
    /// Shift. The physical bank of sixteen tracks.
    Pattern,
    /// Alt. The same MIDI destination in this bank.
    Channel,
    /// Shift+Alt. The same destination across the song.
    Song,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TimingGroup {
    pub targets: Vec<TimingTarget>,
    pub empty_default: bool,
    /// Present only if every affected source retained its non-note events.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub note_slots: Option<Vec<u16>>,
    pub damaged: usize,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TimingTarget {
    pub slot: u16,
    pub name: String,
    pub changes: usize,
    pub linked: bool,
    pub muted: bool,
}

/// Shift, Alt and Shift+Alt on the main QUANTIZE or GROOVE fields.
/// The preview covers a single scratch image. Its revision includes the
/// complete input and output, including templates, defaults and sibling
/// tracks. The local Undo restores that whole operation atomically.
pub fn pattern_timing(
    img: &mut SonImage,
    slot: u16,
    scope: TimingScope,
    cmd: &TimingEdit,
    expected: Option<&str>,
    history: &mut crate::transform::TransformSession,
) -> Result<TimingPreview, &'static str> {
    if !matches!(
        cmd,
        TimingEdit::Groove { .. } | TimingEdit::Quantize { .. } | TimingEdit::Adaptive { .. }
    ) {
        return Err("Choose a quantize grid or groove for a group.");
    }
    let target = img.track(slot).ok_or("Select a track first.")?;
    if slot < SLOT_FIRST_TRACK || target.params().ghost_of != 0 {
        return Err("Select an original track to change timing.");
    }
    let destination = target.header[3];
    let matches = |t: &TrackBlock| scope == TimingScope::Pattern || t.header[3] == destination;
    let mut next = img.clone();
    let mut group = TimingGroup {
        targets: Vec::new(),
        empty_default: false,
        note_slots: Some(Vec::new()),
        damaged: 0,
    };
    let mut focus = None;
    let first = slot / TRACKS_PER_PATTERN * TRACKS_PER_PATTERN;
    let slots = match scope {
        TimingScope::Track => slot..slot + 1,
        // Pattern 0 contains channel defaults. Shift+Alt visits 1..99.
        TimingScope::Song => track_slot(1, 0)..SLOT_COUNT as u16,
        TimingScope::Pattern | TimingScope::Channel => first..first + TRACKS_PER_PATTERN,
    };
    for s in slots {
        let Some(track) = img.track(s) else {
            if img.block_index(s).is_some() {
                group.damaged += 1;
            } else if let BlockData::Track(empty) = &img.blocks[0].data {
                group.empty_default |= matches(empty);
            }
            continue;
        };
        if !matches(track) {
            continue;
        }
        // A parameter edit visits the physical link block in place.
        // Following ghost_of here would apply the correction twice.
        let mut ids: Vec<_> = (0..track.events.len()).collect();
        let adaptive = cmd.run(&mut next, s, &mut ids)?;
        if adaptive
            .as_ref()
            .is_some_and(|r| r.irregular_file_tick.is_some())
        {
            return Err("Irregular Qua-Slots in the selection. No track was changed.");
        }
        let after = next.track(s).ok_or("Track unavailable.")?;
        let changes = ids
            .iter()
            .zip(&after.events)
            .filter(|(id, e)| track.events[**id].position() != e.position())
            .count();
        let p = track.params();
        if track != after && p.ghost_of == 0 && group.note_slots.is_some() {
            if crate::roll::non_note_revision(img, s) != crate::roll::non_note_revision(&next, s) {
                group.note_slots = None;
            } else if let Some(slots) = &mut group.note_slots {
                slots.push(s);
            }
        }
        group.targets.push(TimingTarget {
            slot: s,
            name: p.name,
            linked: p.ghost_of != 0,
            muted: p.muted,
            changes,
        });
        if s == slot {
            focus = Some(track_preview(
                track,
                after,
                memory::report(img, s, cmd, track, after, &ids),
                ids,
                adaptive,
                img.ticks_per_quarter(),
                String::new(),
            ));
        }
    }
    if group.empty_default {
        // Every unallocated slot points to block 0. The sentinel becomes
        // the next allocated track. Do not materialize empty tracks.
        for block in next
            .blocks
            .iter_mut()
            .filter(|b| matches!(b.slot, SLOT_EMPTY | SLOT_SENTINEL))
        {
            let BlockData::Track(t) = &mut block.data else {
                return Err("Missing empty track header.");
            };
            match cmd {
                TimingEdit::Quantize { index, .. } | TimingEdit::Adaptive { index, .. } => {
                    t.header[4] = *index;
                    if *index != quantize::QUANTIZE_OFF {
                        t.header[8] = 0;
                    }
                }
                TimingEdit::Groove { index, .. } => {
                    t.header[8] = *index as u8;
                    if *index != 0 {
                        t.header[4] = quantize::QUANTIZE_OFF;
                    }
                }
                _ => unreachable!(),
            }
        }
    }
    let mut preview = focus.ok_or("Track unavailable.")?;
    let before = img.to_bytes();
    let output = next.to_bytes();
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    before.hash(&mut hash);
    output.hash(&mut hash);
    slot.hash(&mut hash);
    scope.hash(&mut hash);
    preview.revision = format!("{:016x}", hash.finish());
    if let Some(revision) = expected {
        if revision != preview.revision {
            return Err("Timing or settings changed. Review the group again.");
        }
        if before != output {
            let info = crate::transform::History {
                slot,
                tracks: group.targets.len(),
                stored: false,
                redo: false,
                timing: true,
                note_slots: group.note_slots.clone(),
            };
            history.commit_group(img, next, output, info);
        }
    }
    if scope != TimingScope::Track {
        preview.group = Some(group);
    }
    Ok(preview)
}
