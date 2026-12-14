//! Check a User Groove source before taking it back to 3.21. The template
//! reader visits extension records as if they were independent events.
use crate::edit::P_OPTION_FLAGS;
use crate::image::*;
use crate::quantize::{read_user_grooves, write_user_groove, UserGrooveEntry, F_NONE};

/// C:321d6 advances by six bytes. N:18f48 decodes an extension's payload
/// without reading a new position. C:3222e accepts status 4, index zero.
pub(crate) fn looks_like_loop(b: &Record) -> bool {
    b[0] & 0x70 == 0x40 && b[1] & 0x7f == 0
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct GrooveRisk {
    /// Signed file ticks relative to bar one. A note extension can instead
    /// inherit the current target position on entry to the walk.
    pub first_tick: i32,
    pub extensions: usize,
    pub may_stall: bool,
    /// A positive explicit P_FLAG loop to preserve in the separate grid.
    pub loop_ticks: Option<u32>,
    pub notes: usize,
    /// Track 1 of a completely empty, unreferenced pattern, when available.
    pub free_pattern: Option<u8>,
}

fn unused_pattern(img: &SonImage) -> Option<u8> {
    let mut used = [false; PATTERN_COUNT as usize + 1];
    // The player can start in pattern mode even with no arrangement.
    used[0] = true;
    used[1] = true;
    let wide = img.param_u8(P_OPTION_FLAGS) & 1 != 0;
    for b in &img.blocks {
        if b.slot >= SLOT_FIRST_TRACK {
            used[((b.slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as usize] = true;
        }
        if let BlockData::Track(track) = &b.data {
            // Include stale links and the undo track. Filling an empty
            // source must never bring a silent ghost back to life.
            let source = u16::from_be_bytes([track.header[0x14], track.header[0x15]]);
            if (SLOT_FIRST_TRACK..SLOT_COUNT as u16).contains(&source) {
                used[((source - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as usize] = true;
            }
            if b.slot == SLOT_ARRANGE {
                for e in track.events.iter().filter(|e| e.status() == 3) {
                    let p = e.data1() as usize;
                    if p < PATTERN_COUNT as usize {
                        used[p] = true;
                        if wide {
                            used[p + 1] = true;
                        }
                    }
                }
            }
        } else if b.slot == SLOT_ARRANGE {
            return None;
        }
    }
    for def in read_user_grooves(img) {
        if let Some(p) = used.get_mut(def.pattern as usize) {
            *p = true;
        }
    }
    let undo = img.param_u16(0x24);
    if (SLOT_FIRST_TRACK..SLOT_COUNT as u16).contains(&undo) {
        used[((undo - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as usize] = true;
    }
    (1..PATTERN_COUNT as u8)
        .rev()
        .find(|&p| !used[p as usize] && (!wide || !used[p as usize - 1]))
}

fn source(img: &SonImage, entry: UserGrooveEntry) -> Option<&TrackBlock> {
    if !(1..=99).contains(&entry.pattern) || entry.track >= 16 {
        return None;
    }
    img.track(track_slot(entry.pattern.into(), entry.track.into()))
}

/// Inspect the *draft* definition without applying it. Ignore introductions
/// and records past the first real loop, just like the template cursor.
pub fn check(img: &SonImage, entry: UserGrooveEntry) -> Option<GrooveRisk> {
    let t = source(img, entry)?;
    let first = t.events.iter().position(Event::is_note_on)?;
    let mut first_tick = None;
    let mut extensions = 0;
    let mut may_stall = false;
    let mut loop_ticks = None;
    for e in &t.events[first..] {
        let tick = e.position() as i32 - TICK_ORIGIN as i32;
        if e.status() == 4 && e.data1() == 0 {
            if tick > 0 {
                loop_ticks = Some(tick as u32);
            } else {
                first_tick.get_or_insert(tick);
                may_stall = true;
            }
            break;
        }
        let hits = e.ext.iter().filter(|b| looks_like_loop(b)).count();
        if hits != 0 {
            first_tick.get_or_insert(tick);
            extensions += hits;
            may_stall |= tick <= 0 || e.is_note_on();
        }
    }
    Some(GrooveRisk {
        first_tick: first_tick?,
        extensions,
        may_stall,
        loop_ticks,
        notes: t.events.iter().filter(|e| e.is_note_on()).count(),
        free_pattern: unused_pattern(img),
    })
}

/// Export a separate song. Give only this User slot a private muted grid,
/// keeping the musical track, score, undo buffer and other definitions.
pub fn clean_copy(
    img: &SonImage,
    index: usize,
    mut entry: UserGrooveEntry,
) -> Result<Vec<u8>, &'static str> {
    if index >= 16 || entry.dynamic > 15 || entry.strength > 100 {
        return Err("Choose a valid User Groove definition.");
    }
    let risk = check(img, entry).ok_or("This template has no conflicting loop records.")?;
    let pattern = risk
        .free_pattern
        .ok_or("No empty pattern is available for a separate template.")?;
    let mut grid = TrackBlock::empty(crate::file_ops::default_track_header(1, b"        "));
    grid.header[0] = 1;
    grid.set_name(&format!("GROOVE{:02}", index + 1));
    let mut seen_attack = false;
    let mut pending = risk.loop_ticks;
    for e in &source(img, entry).unwrap().events {
        if e.is_note_on() || e.is_note_off() {
            seen_attack |= e.is_note_on();
            grid.events.push(Event::new(
                e.status(),
                e.data1(),
                e.position(),
                e.data2(),
                e.channel(),
                F_NONE,
            ));
        } else if pending.is_some() && seen_attack && e.status() == 4 && e.data1() == 0 {
            grid.events
                .push(Event::new(4, 0, e.position(), 0, 0, F_NONE));
            let ticks = e.position() - TICK_ORIGIN;
            let ppq = img.ticks_per_quarter();
            let beats = if ticks % ppq == 0 {
                (ticks / ppq) as u16
            } else {
                u16::MAX
            };
            grid.header[0x12..0x14].copy_from_slice(&beats.to_be_bytes());
            pending = None;
        }
    }
    let mut copy = img.clone();
    let end = copy
        .block_index(SLOT_SENTINEL)
        .ok_or("Missing song sentinel.")?;
    copy.blocks.insert(
        end,
        Block {
            slot: track_slot(pattern.into(), 0),
            data: BlockData::Track(grid),
        },
    );
    entry.pattern = pattern;
    entry.track = 0;
    write_user_groove(&mut copy, index, &entry);
    let bytes = copy.to_bytes();
    if SonImage::parse(&bytes).as_ref() != Ok(&copy) {
        return Err("Could not verify the new song. Your original is unchanged.");
    }
    Ok(bytes)
}
