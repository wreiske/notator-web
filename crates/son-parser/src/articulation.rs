//! Attached score marks, F:0ef62..0f110 (partbox), F:0b632..0b6f2
//! (remove) and F:12574..1259e (written length). A sign changes MIDI
//! on entry and removal. Playback reads the resulting events exactly once.

use crate::edit::{source_slot, with_track_undo};
use crate::image::{Event, SonImage, TrackBlock, TICK_ORIGIN};
use crate::options::MidiMeaning;
use crate::score_layout::SingleNoteAttributes;
use crate::song::Note;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum Kind {
    Accent,
    Gate,
    Fermata,
    Hand,
    /// H / Shift-H / Alt-H in the score affect only the written pitch.
    Spelling,
}

#[derive(Clone, Copy, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Mark {
    pub kind: Kind,
    /// One-based within the family. Zero removes just this family.
    pub value: u8,
}

#[derive(Clone, Copy, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Target {
    pub event_index: usize,
    pub file_tick: i32,
    pub pitch: u8,
    pub channel: u8,
    pub velocity: u8,
}

impl MidiMeaning {
    pub fn enabled(&self) -> bool {
        self.flags & 1 != 0
    }
    pub fn fixed_velocities(&self) -> bool {
        self.flags & 2 != 0
    }
    fn shift(&self, code: u8) -> u32 {
        match code {
            1 | 2 if self.enabled() => self.gate_values[(code - 1) as usize].min(4) as u32,
            _ => 0,
        }
    }

    /// Undo the gate division for notation, without extending audition or
    /// MIDI playback. The program truncates odd divided lengths.
    pub fn written_ticks(&self, ticks: u32, attrs: &SingleNoteAttributes) -> u32 {
        let factor = 1 << self.shift(attrs.gate_articulation);
        ticks.saturating_mul(factor).min(0xffffe)
    }

    fn velocity(&self, velocity: u8, previous: u8, next: u8) -> u8 {
        if !self.enabled() {
            return velocity;
        }
        let lookup = |n: u8| {
            self.velocity_offsets
                .get(n.wrapping_sub(1) as usize)
                .copied()
                .map(i16::from)
        };
        let v = i16::from(velocity);
        let new = match (next == 0, self.fixed_velocities()) {
            // F:b6b6 reads the editor's default velocity. 64 after a
            // clean boot, including when the note originally had another velocity.
            (true, true) if previous != 0 => 64,
            (true, _) => v - lookup(previous).unwrap_or(0),
            (false, true) => lookup(next).unwrap_or(v),
            (false, false) => v + lookup(next).unwrap_or(0),
        };
        new.clamp(1, 127) as u8
    }

    fn release(&self, start: u32, end: u32, previous: u8, next: u8) -> Option<u32> {
        if !self.enabled() || (next == 0 && previous == 0) {
            return Some(end);
        }
        let duration = end.checked_sub(start)?;
        let length = if next == 0 {
            duration.checked_mul(1 << self.shift(previous))?
        } else {
            (duration >> self.shift(next)).max(1)
        };
        start.checked_add(length).filter(|&at| at < 0xfffff)
    }
}

impl Mark {
    fn field(self) -> Option<(usize, u8, u8)> {
        match self.kind {
            Kind::Accent if self.value <= 9 => Some((2, 0x0f, 0)),
            Kind::Gate if self.value <= 3 => Some((2, 0x30, 4)),
            Kind::Fermata if self.value <= 2 => Some((2, 0xc0, 6)),
            Kind::Hand if self.value <= 2 => Some((3, 0xc0, 6)),
            Kind::Spelling if self.value <= 5 => Some((0, 7, 0)),
            _ => None,
        }
    }

    fn apply(self, t: &mut TrackBlock, n: &Note, mm: &MidiMeaning) -> Option<bool> {
        let (byte, mask, shift) = self.field()?;
        let attack = &mut t.events[n.on_index];
        // Edit only the chosen bits. Do not normalize unknown head codes,
        // tuplets, enharmonic values or later extension records.
        let (mut raw, count) = if attack.ext.is_empty() {
            ([0; 6], 3)
        } else {
            attack.ext_payload(0)
        };
        let previous = (raw[byte] & mask) >> shift;
        if previous == 0 && self.value == 0 {
            return Some(false);
        }
        raw[byte] = (raw[byte] & !mask) | (self.value << shift);
        if raw == [0; 6] && attack.ext.len() == 1 {
            attack.ext.clear();
        } else if attack.ext.is_empty() {
            attack.ext.push(Event::pack_ext(raw, count));
        } else {
            attack.ext[0] = Event::pack_ext(raw, count);
        }
        if self.kind == Kind::Accent {
            attack.set_data2(mm.velocity(attack.data2(), previous, self.value));
        } else if self.kind == Kind::Gate {
            if let (Some(i), Some(end)) = (n.off_index, n.end) {
                let new = mm.release(n.start, end, previous, self.value)?;
                if new != end {
                    t.events[i].set_position(new);
                    return Some(true);
                }
            }
        }
        Some(false)
    }
}

// Moving a release through other events must not change which attack it
// belongs to. Verify original indices across the same-key LIFO pairing.
fn order_releases(t: &mut TrackBlock, before: &[Note]) -> Option<()> {
    if t.events
        .windows(2)
        .all(|e| e[0].position() <= e[1].position())
    {
        return Some(());
    }
    let mut order: Vec<_> = (0..t.events.len()).collect();
    order.sort_by_key(|&i| t.events[i].position());
    let pairs: HashMap<_, _> = before.iter().map(|n| (n.on_index, n.off_index)).collect();
    t.events.sort_by_key(Event::position);
    for note in t.notes() {
        if *pairs.get(&order[note.on_index])? != note.off_index.map(|i| order[i]) {
            return None;
        }
    }
    Some(())
}

/// A single gesture, including selection or chord entry, has one undo.
/// The caller supplies the original note identity even on loop copies.
pub fn mark_notes(img: &mut SonImage, slot: u16, targets: &[Target], mark: Mark) -> bool {
    let Some(src) = source_slot(img, slot) else {
        return false;
    };
    if targets.is_empty() || mark.field().is_none() {
        return false;
    }
    let mm = MidiMeaning::from_image(img).unwrap_or_default();
    with_track_undo(img, src, |img, src| {
        let t = img.track_mut(src)?;
        let before = t.notes();
        let mut selected = HashMap::new();
        if targets.len() > before.len() {
            return None;
        }
        for target in targets {
            if selected.insert(target.event_index, target).is_some() {
                return None;
            }
        }
        let mut moved = false;
        for note in &before {
            let Some(target) = selected.remove(&note.on_index) else {
                continue;
            };
            if note.start as i32 - TICK_ORIGIN as i32 != target.file_tick
                || note.channel != target.channel
                || note.key != target.pitch
                || note.velocity != target.velocity
                || note.key == 0
                || note.key == 127
            {
                return None;
            }
            moved |= mark.apply(t, note, &mm)?;
        }
        if !selected.is_empty() {
            return None;
        }
        if moved {
            order_releases(t, &before)?;
        }
        Some(())
    })
    .is_some()
}

/// The attribute inspector can also change marks. Only fields that
/// changed trigger MIDI Meaning. Plain saving must not reapply an accent.
pub fn edit_attributes(
    img: &mut SonImage,
    slot: u16,
    index: usize,
    attrs: SingleNoteAttributes,
) -> bool {
    let Some(src) = source_slot(img, slot) else {
        return false;
    };
    let mm = MidiMeaning::from_image(img).unwrap_or_default();
    with_track_undo(img, src, |img, src| {
        let t = img.track_mut(src)?;
        let ev = t.events.get(index)?;
        if !ev.is_note_on() {
            return None;
        }
        let previous = SingleNoteAttributes::from_note_event(ev);
        let vel = attrs.vel_articulation != previous.vel_articulation;
        let gate = attrs.gate_articulation != previous.gate_articulation;
        if !vel && !gate {
            attrs.apply_to_note_event(t.events.get_mut(index)?);
            return Some(());
        }
        let notes = t.notes();
        let n = notes.iter().find(|n| n.on_index == index)?;
        let mut moved = false;
        if vel {
            Mark {
                kind: Kind::Accent,
                value: attrs.vel_articulation,
            }
            .apply(t, n, &mm)?;
        }
        if gate {
            moved = Mark {
                kind: Kind::Gate,
                value: attrs.gate_articulation,
            }
            .apply(t, n, &mm)?;
        }
        let ev = &mut t.events[index];
        if SingleNoteAttributes::from_note_event(ev) != attrs {
            attrs.apply_to_note_event(ev);
        }
        if moved {
            order_releases(t, &notes)?;
        }
        Some(())
    })
    .is_some()
}
