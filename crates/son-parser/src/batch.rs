//! Reviewed track operations. Keep source indices through deletion, sort
//! and groove so even simultaneous identical notes have an unambiguous diff.
use crate::functions::{commit_track_unmarked, process::*};
use crate::image::*;
use std::hash::{Hash, Hasher};

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(tag = "kind", rename_all = "camelCase")
)]
pub enum BatchEdit {
    Data { params: ProcessDataParams },
    Attrs { params: NoteAttrParams },
    Normalize,
}

type Values = (i32, u8, u8, u8, u8);

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct BatchChange {
    pub index: usize,
    pub kind: String,
    /// Tick from bar one, data 1, channel (zero based), data 2, quantize memory.
    pub before: Values,
    pub after: Option<Values>,
    pub notation: bool,
}

#[derive(Debug, Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct BatchPreview {
    pub revision: String,
    pub source_slot: u16,
    pub name: String,
    pub ppq: u32,
    pub header: ProcessDataParams,
    pub channel_active: bool,
    pub changed: bool,
    pub header_changed: bool,
    pub reordered: bool,
    pub events: usize,
    pub notes: usize,
    pub removed: usize,
    pub removed_notes: usize,
    pub system_exclusive: usize,
    pub unpaired_before: usize,
    pub unpaired_after: usize,
    pub examples: Vec<BatchChange>,
}

const FIRST: i32 = -(TICK_ORIGIN as i32);
const END: i32 = 0xfffff + FIRST;

fn validate_data(p: &ProcessDataParams, img: &SonImage) -> Result<bool, &'static str> {
    if p.en_channel && !(1..=16).contains(&p.channel) {
        return Err("Choose a MIDI channel from 1 to 16.");
    }
    if p.en_quantize && p.quantize_idx > 10 {
        return Err("Choose a fixed grid or Off.");
    }
    if (p.en_transpose && !(-96..=96).contains(&p.transpose))
        || (p.en_velocity && !(-127..=127).contains(&p.velocity_off))
        || (p.en_compress && !(-2..=4).contains(&p.compress))
        || (p.en_delay && !(-32000..=32000).contains(&p.delay))
    {
        return Err("A track setting is outside its allowed range.");
    }
    if p.en_key_range
        && !(0 <= p.key_lowest
            && p.key_lowest <= p.key_highest
            && (1..=127).contains(&p.key_highest))
    {
        return Err("Choose an ordered MIDI key range with an upper key of at least 1.");
    }
    if p.en_crescendo && (!(1..=127).contains(&p.cresc_start) || !(1..=127).contains(&p.cresc_end))
    {
        return Err("Crescendo velocities must be between 1 and 127.");
    }
    if p.en_range && !(FIRST <= p.range_start && p.range_start < p.range_end && p.range_end <= END)
    {
        return Err("Enter a valid range ending after its start.");
    }
    if p.en_groove {
        if !(-18..=16).contains(&p.groove) || (p.groove == 0 && p.en_range) {
            return Err("Choose a groove for this range.");
        }
        if p.groove > 0 {
            let template = &crate::quantize::read_user_grooves(img)[p.groove as usize - 1];
            if !(1..=99).contains(&template.pattern)
                || !img
                    .track(track_slot(template.pattern.into(), template.track.into()))
                    .is_some_and(|t| t.events.iter().any(Event::is_note_on))
            {
                return Err("Choose a user groove whose template contains notes.");
            }
        }
    }
    // A disabled dialog must never sort, rename or touch a Yamaha packet.
    Ok(p.en_channel
        || p.en_quantize
        || p.en_transpose && p.transpose != 0
        || p.en_velocity && p.velocity_off != 0
        || p.en_compress && p.compress != 0
        || p.en_key_range
        || p.en_delay && p.delay != 0
        || p.en_crescendo
        || p.en_subtick_reset
        || p.en_groove)
}

fn validate_attrs(p: &NoteAttrParams) -> Result<bool, &'static str> {
    use AttrFilterMode::*;
    let valid =
        |mode: AttrFilterMode, a: i32, b: i32, min: i32, max: i32, exclusive: bool| match mode {
            All => true,
            Equal => a >= min && a <= max - i32::from(exclusive),
            Inside | Outside => a >= min && a <= b && b <= max && (!exclusive || a < b),
        };
    if p.channel_equal.is_some_and(|ch| ch > 15)
        || !valid(
            p.pitch_mode,
            p.pitch_lo.into(),
            p.pitch_hi.into(),
            0,
            127,
            false,
        )
        || !valid(
            p.velocity_mode,
            p.velocity_lo.into(),
            p.velocity_hi.into(),
            1,
            127,
            false,
        )
        || !valid(
            p.position_mode,
            p.position_start,
            p.position_end,
            FIRST,
            END,
            true,
        )
        || !valid(p.length_mode, p.length_lo, p.length_hi, 0, 0xffffe, false)
    {
        return Err("Check the filter limits. The end tick is excluded from position ranges.");
    }
    if p.attr1_enharmonic.is_some_and(|v| !(-2..=2).contains(&v))
        || p.attr2_flag.is_some_and(|v| !matches!(v, 0 | 8))
        || p.attr3_mode.is_some_and(|v| !matches!(v, 0 | 32 | 64 | 96))
        || p.attr4_offset.is_some_and(|v| !(-15..=15).contains(&v))
        || p.attr5_flag.is_some_and(|v| !matches!(v, 0 | 16))
        || p.attr6_dir.is_some_and(|v| !matches!(v, 0 | 32 | 64))
        || p.attr7_stem.is_some_and(|v| !matches!(v, 0 | 4 | 8 | 12))
        || p.attr8_glyph.is_some_and(|v| v > 13)
        || p.attr9_glyph.is_some_and(|v| v > 2)
        || p.attr10_glyph.is_some_and(|v| v > 10)
    {
        return Err("Choose a supported notation setting.");
    }
    Ok(p.attr1_enharmonic.is_some()
        || p.attr2_flag.is_some()
        || p.attr3_mode.is_some()
        || p.attr4_offset.is_some()
        || p.attr5_flag.is_some()
        || p.attr6_dir.is_some()
        || p.attr7_stem.is_some()
        || p.attr8_glyph.is_some()
        || p.attr9_glyph.is_some()
        || p.attr10_glyph.is_some())
}

pub(crate) fn unpaired(t: &TrackBlock) -> usize {
    let links = crate::event_editor::partners(t);
    t.events
        .iter()
        .zip(links)
        .filter(|(e, partner)| partner.is_none() && (e.is_note_on() || e.is_note_off()))
        .count()
}

fn values(e: &Event) -> Values {
    (
        e.position() as i32 + FIRST,
        e.data1(),
        e.channel(),
        e.data2(),
        e.quant(),
    )
}

/// Without a revision this never writes. With one, rerun the operation and
/// compare the physical input and complete result before taking one backup.
pub fn batch_edit(
    img: &mut SonImage,
    requested: u16,
    edit: &BatchEdit,
    expected: Option<&str>,
) -> Result<BatchPreview, &'static str> {
    let slot = crate::edit::source_slot(img, requested)
        .ok_or("Select an existing track or the original of this link.")?;
    let src = img.track(slot).unwrap();
    if src.events.is_empty() {
        return Err("Select a track containing events.");
    }
    let mut next = img.clone();
    let mut ids: Vec<usize> = (0..src.events.len()).collect();
    let done = match edit {
        BatchEdit::Data { params } => {
            !validate_data(params, img)? || process_data_tracking(&mut next, slot, params, &mut ids)
        }
        BatchEdit::Attrs { params } => {
            !validate_attrs(params)? || process_note_attributes(&mut next, slot, params)
        }
        BatchEdit::Normalize => normalize_tracking(&mut next, slot, None, &mut ids),
    };
    if !done {
        return Err("Could not process this track.");
    }
    let dst = next.track(slot).ok_or("The original track is missing.")?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    requested.hash(&mut hash);
    for (doc, track) in [(&*img, src), (&next, dst)] {
        crate::roll::revision(doc, slot, track).hash(&mut hash);
        track.leading_ext.hash(&mut hash);
        track.trailer.hash(&mut hash);
    }
    let revision = format!("{:016x}", hash.finish());
    if expected.is_some_and(|s| s != revision) {
        return Err("This track or the result changed. Refresh the preview before applying.");
    }
    // A name marker alone is not an edit.
    let mut header = dst.header;
    header[0x16..0x1e].copy_from_slice(&src.header[0x16..0x1e]);
    let header_changed = header != src.header;
    let changed = header_changed || src.events != dst.events;
    let mut preview = BatchPreview {
        revision,
        source_slot: slot,
        ppq: img.ticks_per_quarter(),
        name: src.name(),
        header: ProcessDataParams::from_track(img, slot).unwrap(),
        channel_active: src.header[3] & 31 != 0,
        header_changed,
        changed,
        reordered: ids.windows(2).any(|w| w[0] > w[1]),
        events: 0,
        notes: 0,
        removed: 0,
        removed_notes: 0,
        system_exclusive: 0,
        unpaired_before: unpaired(src),
        unpaired_after: unpaired(dst),
        examples: vec![],
    };
    if dst.events.len() != ids.len() {
        return Err("Could not identify affected events.");
    }
    let mut by_source = vec![None; src.events.len()];
    for (id, new) in ids.into_iter().zip(&dst.events) {
        by_source[id] = Some(new);
    }
    for (i, (old, new)) in src.events.iter().zip(by_source).enumerate() {
        if Some(old) == new {
            continue;
        }
        preview.events += 1;
        preview.notes += usize::from(old.is_note_on());
        preview.removed += usize::from(new.is_none());
        preview.removed_notes += usize::from(new.is_none() && old.is_note_on());
        preview.system_exclusive += usize::from(old.status() == 15);
        if preview.examples.len() < 6 {
            preview.examples.push(BatchChange {
                index: i,
                kind: crate::edit::kind_name(old),
                before: values(old),
                after: new.map(values),
                notation: new.is_some_and(|e| e.ext != old.ext),
            });
        }
    }
    if expected.is_some() && changed {
        // The raw worker can mark the undo name and the notation command has
        // no undo. Use one pristine backup for every reviewed browser edit.
        let modified = dst.clone();
        commit_track_unmarked(img, slot, modified);
    }
    Ok(preview)
}
