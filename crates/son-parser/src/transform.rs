//! The reviewable Transform window. A draft never changes the bank or the
//! active track. Recompute before committing and keep one transaction for
//! the entire affected pattern range, including a saved set when requested.
use crate::functions::events::*;
use crate::image::*;
use std::hash::{Hash, Hasher};

const NAME: std::ops::Range<usize> = 0x3c..0x4c;
const STALE: &str = "This song or the chosen settings changed. Review the transform again.";
const INVALID: &str =
    "The selected set cannot be applied to this track. Check the map, meter and result fields.";
type Checked<T> = Result<T, &'static str>;

fn fingerprint(bytes: &[u8]) -> String {
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut hash);
    format!("{:016x}", hash.finish())
}

#[derive(Clone, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct NamedSet {
    pub name: String,
    pub model: TransformSet,
}

pub(crate) fn set_name(model: &TransformSet) -> String {
    model.raw[NAME]
        .iter()
        .copied()
        .take_while(|&b| b != 0)
        .map(|b| match b {
            1 => '↑',
            2 => '↓',
            3 => '→',
            4 => '←',
            _ => crate::options::atari_st_byte_to_char(b),
        })
        .collect::<String>()
        .trim_end()
        .to_owned()
}

impl NamedSet {
    fn new(model: TransformSet) -> Self {
        Self {
            name: set_name(&model),
            model,
        }
    }

    // Merge the draft with the original opaque bytes, including unused
    // conditions and the actual padding of a name the user has not edited.
    fn prepare(&self, original: &TransformSet, store: bool) -> Checked<TransformSet> {
        let mut m = self.model.clone();
        m.raw = original.raw;
        if store && self.name != set_name(original) {
            if self.name.chars().count() > 16 {
                return Err("A Transform name can have at most 16 characters.");
            }
            m.raw[NAME].fill(b' ');
            for (dst, c) in m.raw[NAME].iter_mut().zip(self.name.chars()) {
                *dst = match c {
                    '↑' => 1,
                    '↓' => 2,
                    '→' => 3,
                    '←' => 4,
                    _ => crate::options::char_to_atari_st_byte(c)
                        .ok_or("Use characters from the Atari ST set for the name.")?,
                };
            }
            m.raw[NAME.end] = 0;
        }
        if matches!(m.mode, SetMode::Other(_)) {
            return Err("Choose Transform, Delete or TransCOPY.");
        }
        let status = |v: u8| (0x60..=0xf0).contains(&v) && v & 0x0f == 0;
        if m.status_cond
            && (!status(m.status) || (m.mode != SetMode::Delete && !status(m.result_status)))
        {
            return Err("Choose a supported MIDI status.");
        }
        if m.mode != SetMode::Delete {
            if m.process > 5 || (m.op_map && m.map as usize >= crate::options::UNIVERSAL_MAP_COUNT)
            {
                return Err("Choose a valid processing field and universal map.");
            }
            if matches!(m.result_channel,Result16::Value(v) if !(0..16).contains(&v)) {
                return Err("A fixed MIDI channel must be from 1 to 16.");
            }
            for result in [m.result_channel, m.result_data1, m.result_data2] {
                if matches!(result, Result16::Field(v) if !(-6..=-2).contains(&v)) {
                    return Err("Choose a supported source field.");
                }
            }
            if m.status_cond
                && m.result_status != m.status
                && (m.status == 0xf0 || m.result_status == 0xf0)
            {
                return Err("System Exclusive packets must stay intact. Use the setup editor for these messages.");
            }
        }
        Ok(m)
    }
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TransformBank {
    pub sets: Vec<NamedSet>,
    pub can_store: bool,
    pub ppq: u32,
    pub slot: u16,
    pub name: String,
    pub channel: u8,
    pub revision: String,
}

pub fn bank(img: &SonImage, requested: u16) -> Checked<TransformBank> {
    let slot =
        crate::edit::source_slot(img, requested).ok_or("Select a track with a valid source.")?;
    let reference = img.track(slot).unwrap();
    let defaults = transform_set(img, 0)
        .is_none()
        .then(crate::file_ops::new_song);
    let source = defaults.as_ref().unwrap_or(img);
    let sets = (0..SET_COUNT)
        .map(|i| {
            transform_set(source, i)
                .map(NamedSet::new)
                .ok_or("Cannot read this song's Transform bank.")
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(TransformBank {
        sets,
        can_store: defaults.is_none(),
        ppq: img.ticks_per_quarter(),
        slot,
        name: reference.name(),
        channel: reference.header[3],
        revision: fingerprint(&img.to_bytes()),
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum Action {
    Apply,
    Store,
    Both,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct TransformEdit {
    pub base: String,
    pub index: usize,
    pub preset: NamedSet,
    pub action: Action,
    pub range: Option<MultiTransformOptions>,
    pub seed: u32,
}

// Capture the matched record and its linked release before the worker can
// move them. Re-associating notes after sorting loses overlapping unisons.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Sample {
    pub tick: i32,
    pub kind: String,
    pub status: u8,
    pub channel: u8,
    pub data1: u8,
    pub data2: u8,
    pub length: Option<i32>,
}
impl Sample {
    fn from_event(ev: &Event, length: Option<i64>) -> Self {
        Self {
            tick: ev.position() as i32 - TICK_ORIGIN as i32,
            kind: crate::edit::kind_name(ev),
            status: ev.status(),
            channel: ev.channel(),
            data1: ev.data1(),
            data2: ev.data2(),
            length: length.map(|n| n as i32),
        }
    }
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Change {
    pub before: Sample,
    pub after: Option<Sample>,
}

#[derive(Debug, Default)]
pub(crate) struct Trace {
    pub commands: usize,
    pub setup: usize,
    pub wrapped: usize,
    pub examples: Vec<Change>,
}
impl Trace {
    pub(crate) fn capture(
        &mut self,
        ev: &Event,
        old_length: Option<i64>,
        result: Option<(&Event, Option<i64>)>,
        copy: bool,
    ) {
        self.commands += usize::from(ev.status() < 8);
        self.setup +=
            usize::from(ev.status() == 15 || (ev.status() == 7 && matches!(ev.data1(), 120..=127)));
        if self.examples.len() >= 4 {
            return;
        }
        let before = Sample::from_event(ev, old_length);
        let after = result.map(|(e, len)| Sample::from_event(e, len));
        if copy || after.as_ref() != Some(&before) || result.is_some_and(|(e, _)| e.ext != ev.ext) {
            self.examples.push(Change { before, after });
        }
    }
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TrackResult {
    pub slot: u16,
    pub name: String,
    pub channel: u8,
    pub matched: usize,
    pub before: usize,
    pub after: usize,
    pub attacks_before: usize,
    pub attacks_after: usize,
    pub unpaired_before: usize,
    pub unpaired_after: usize,
    pub examples: Vec<Change>,
}

#[derive(Default, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct TransformPreview {
    pub revision: String,
    pub stored: bool,
    pub eligible: usize,
    pub matched: usize,
    pub tracks: Vec<TrackResult>,
    pub commands: usize,
    pub setup: usize,
    pub wrapped: usize,
    pub skipped_links: usize,
    pub skipped_damaged: usize,
}

#[derive(Clone, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct History {
    pub slot: u16,
    pub tracks: usize,
    pub stored: bool,
    pub redo: bool,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "std::ops::Not::not"))]
    pub timing: bool,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub note_slots: Option<Vec<u16>>,
}
struct Undo {
    info: History,
    expected: Vec<u8>,
    alternate: SonImage,
}

#[derive(Default)]
pub struct TransformSession {
    undo: Option<Undo>,
}

impl TransformSession {
    pub fn history(&self, img: &SonImage) -> Option<History> {
        self.undo
            .as_ref()
            .filter(|last| last.expected == img.to_bytes())
            .map(|last| last.info.clone())
    }

    /// Never roll a late edit, a recording or another user's changes back
    /// with the transaction. The complete local image has to match.
    pub fn swap(&mut self, img: &mut SonImage) -> Option<History> {
        let last = self.undo.as_mut()?;
        if last.expected != img.to_bytes() {
            return None;
        }
        let info = last.info.clone();
        std::mem::swap(img, &mut last.alternate);
        last.expected = img.to_bytes();
        last.info.redo = !last.info.redo;
        Some(info)
    }

    // Multi-track timing uses the same one-level, image-guarded Undo
    // as Transform. A new group must replace the previous one.
    pub(crate) fn commit_group(
        &mut self,
        img: &mut SonImage,
        next: SonImage,
        output: Vec<u8>,
        info: History,
    ) {
        self.undo = Some(Undo {
            alternate: std::mem::replace(img, next),
            expected: output,
            info,
        });
    }

    pub fn edit(
        &mut self,
        img: &mut SonImage,
        requested: u16,
        cmd: &TransformEdit,
        expected: Option<&str>,
    ) -> Checked<TransformPreview> {
        let reference = crate::edit::source_slot(img, requested)
            .ok_or("Select a track with a valid source.")?;
        if cmd.base != fingerprint(&img.to_bytes()) {
            return Err(STALE);
        }
        let store = cmd.action != Action::Apply;
        if cmd.index >= SET_COUNT {
            return Err("Choose a set from 0 to 10.");
        }
        let original = transform_set(img, cmd.index)
            .or_else(|| {
                if !store {
                    transform_set(&crate::file_ops::new_song(), cmd.index)
                } else {
                    None
                }
            })
            .ok_or("Upgrade this song to 3.21 before storing a Transform set.")?;
        let set = cmd.preset.prepare(&original, store)?;
        let mut next = img.clone();
        let mut report = TransformPreview::default();
        if store && set.to_bytes() != original.raw {
            if !store_transform_set(&mut next, cmd.index, &set) {
                return Err("Could not store the Transform set.");
            }
            report.stored = true;
        }
        let mut target = reference;
        if cmd.action != Action::Store {
            let first_channel = img.track(reference).unwrap().header[3];
            let (first, last) = if let Some(r) = cmd.range {
                if r.from_pattern == 0
                    || r.from_pattern > r.to_pattern
                    || r.to_pattern as u16 >= PATTERN_COUNT
                {
                    return Err("Choose an ordered pattern range from 1 to 99.");
                }
                (
                    track_slot(r.from_pattern as u16, 0),
                    track_slot(r.to_pattern as u16, TRACKS_PER_PATTERN - 1),
                )
            } else {
                (reference, reference)
            };
            let mut state = cmd.seed;
            // Use the real worker for every match, including the intermediate
            // undo image it makes during a merge. Only reviewed tracks are
            // copied out. The temporary undo slot is never published.
            let mut work = img.clone();
            let mut saved = None;
            for slot in first..=last {
                let Some(t) = img.track(slot) else {
                    report.skipped_damaged += usize::from(img.block_index(slot).is_some());
                    continue;
                };
                if t.params().ghost_of != 0 {
                    report.skipped_links += 1;
                    continue;
                }
                if t.events.is_empty()
                    || cmd.range.is_some_and(|r| {
                        (!r.all_channels && t.header[3] != first_channel)
                            || (!r.include_muted && t.header[0] & 1 != 0)
                    })
                {
                    continue;
                }
                report.eligible += 1;
                let mut scan = Scan {
                    trace: Some(Trace::default()),
                    ..Default::default()
                };
                let (transformed, scratch) = run_transform_worker(
                    img,
                    slot,
                    &set,
                    &mut || tos_random_next(&mut state),
                    &mut scan,
                )
                .ok_or(INVALID)?;
                report.matched += scan.matches;
                if scan.matches == 0 {
                    continue;
                }
                if transformed.events.iter().any(|ev| is_end_mark(&ev.lead)) {
                    return Err("A transformed event would end the track early. Change the position or length.");
                }
                finish_transform_in_place(&mut work, slot, &set, transformed, scratch);
                let result = work.track(slot).ok_or(INVALID)?;
                if t.events == result.events && t.leading_ext == result.leading_ext {
                    continue;
                }
                if !t.leading_ext.is_empty() || !t.trailer.is_empty() {
                    return Err("This edit touches an irregular track boundary. Choose a smaller pattern range.");
                }
                let trace = scan.trace.unwrap();
                report.commands += trace.commands;
                report.setup += trace.setup;
                report.wrapped += trace.wrapped;
                let attacks =
                    |track: &TrackBlock| track.events.iter().filter(|ev| ev.is_note_on()).count();
                report.tracks.push(TrackResult {
                    slot,
                    name: t.name(),
                    channel: t.header[3],
                    matched: scan.matches,
                    before: t.events.len(),
                    after: result.events.len(),
                    attacks_before: attacks(t),
                    attacks_after: attacks(result),
                    unpaired_before: crate::batch::unpaired(t),
                    unpaired_after: crate::batch::unpaired(result),
                    examples: trace.examples,
                });
                let mark = if set.mode == SetMode::Delete {
                    b"*DeletEv"
                } else {
                    b"*TransEv"
                };
                crate::functions::mark_name_occupied(&mut work, slot, mark);
                let edited = work.track(slot).unwrap().clone();
                if slot == reference || saved.is_none() {
                    if let Some((prev_slot, prev_track)) = saved.replace((slot, edited)) {
                        *next.track_mut(prev_slot).unwrap() = prev_track;
                    }
                    target = slot;
                } else {
                    *next.track_mut(slot).unwrap() = edited;
                }
            }
            if let Some((slot, track)) = saved {
                // Keep the active source as a pristine Notator track undo
                // as well as the in-memory, all-track transaction.
                crate::functions::commit_track_unmarked(&mut next, slot, track);
            }
        }
        let output = next.to_bytes();
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        cmd.base.hash(&mut hasher);
        requested.hash(&mut hasher);
        cmd.index.hash(&mut hasher);
        cmd.action.hash(&mut hasher);
        cmd.seed.hash(&mut hasher);
        cmd.range.hash(&mut hasher);
        set.to_bytes().hash(&mut hasher);
        output.hash(&mut hasher);
        report.revision = format!("{:016x}", hasher.finish());
        if let Some(key) = expected {
            if key != report.revision {
                return Err(STALE);
            }
            if report.stored || !report.tracks.is_empty() {
                let info = History {
                    slot: target,
                    tracks: report.tracks.len(),
                    stored: report.stored,
                    redo: false,
                    timing: false,
                    note_slots: None,
                };
                self.commit_group(img, next, output, info);
            }
        }
        Ok(report)
    }
}
