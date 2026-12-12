//! Shared, read-only bank inspection. Selections use the Rust transport's
//! effective port, channel, loop, row offset and mute rules.
use crate::types::*;
#[cfg(feature = "wasm")]
use serde::Serialize;

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Bank<T> {
    pub slot: u16,
    pub port: u8,
    pub memory: T,
}

#[derive(Clone, Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(Serialize),
    serde(tag = "kind", rename_all = "camelCase")
)]
pub enum Change {
    Load { index: usize },
    Mode { channel: u8, mode: u8 },
    Select { song: bool, number: u8 },
    Program { channel: u8, program: u8 },
    Bank { channel: u8, bank: u8 },
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Marker {
    pub file_tick: i32,
    pub port: u8,
    pub slot: u16,
    pub change: Change,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Setup<T> {
    pub banks: Vec<Bank<T>>,
    pub timeline: Vec<Marker>,
    pub warnings: Vec<&'static str>,
}

pub(crate) enum Packet<T> {
    Memory(T),
    Change(Change),
    Ignore,
}

/// Preserve the difference between stored memory and music actually
/// selected by an enabled track. Include Program Changes from RMG templates.
// Only GS uses bank MSB. Do not spend another device's bounded marker
// budget on controllers that it cannot interpret.
pub(crate) fn inspect<const BANK_SELECT: bool, T>(
    song: &SongData,
    matches: impl Fn(&[u8]) -> bool,
    decode: impl Fn(&[u8]) -> Result<Packet<T>, &'static str>,
    (max_bytes, max_banks): (usize, usize),
    bank_limit: &'static str,
    event_limit: &'static str,
    timeline_limit: &'static str,
) -> Option<Setup<T>> {
    let accepts = |ev: &TrackEvent| matches!(ev,TrackEvent::SysEx(p) if matches(&p.data));
    let tracks = || {
        song.patterns
            .iter()
            .filter(|p| p.index != 0)
            .flat_map(|p| &p.tracks)
    };
    if !tracks().any(|t| t.lead_in.iter().chain(&t.played).any(accepts)) {
        return None;
    }
    let mut result = Setup {
        banks: vec![],
        timeline: vec![],
        warnings: vec![],
    };
    let mut seen = std::collections::HashSet::new();
    let mut indices = std::collections::HashMap::new();
    let mut size = 0;
    let mut count = 0;
    for track in tracks() {
        if !seen.insert(track.slot) {
            continue;
        }
        let port = track.params.port;
        let slot = track.slot;
        let mut events = Vec::new();
        let mut channels = track.lead_in_channels.iter().chain(&track.played_channels);
        for (ev, tick) in track
            .lead_in
            .iter()
            .chain(&track.played)
            .zip(track.playback_file_ticks())
        {
            let ch = channels.next().copied().unwrap_or(track.channel);
            let change = match ev {
                TrackEvent::ProgramChange(p) => Change::Program {
                    channel: ch,
                    program: p.program,
                },
                TrackEvent::ControlChange(c) if BANK_SELECT && c.controller == 0 => Change::Bank {
                    channel: ch,
                    bank: c.value,
                },
                TrackEvent::Hardware(HardwareEvent {
                    message: HardwareMessage::Rmg { bytes },
                    ..
                }) => match bytes.as_slice() {
                    [status @ 0xc0..=0xcf, prog @ 0..=127] => Change::Program {
                        channel: status & 15,
                        program: *prog,
                    },
                    [status @ 0xb0..=0xbf, 0, bank @ 0..=127] if BANK_SELECT => Change::Bank {
                        channel: status & 15,
                        bank: *bank,
                    },
                    _ => continue,
                },
                TrackEvent::SysEx(p) if accepts(ev) => {
                    size += p.data.len();
                    if size > max_bytes || result.banks.len() >= max_banks {
                        result.warnings.push(bank_limit);
                        return Some(result);
                    }
                    match decode(&p.data) {
                        Ok(Packet::Memory(memory)) => {
                            let index = result.banks.len();
                            result.banks.push(Bank { slot, port, memory });
                            Change::Load { index }
                        }
                        Ok(Packet::Change(change)) => change,
                        Ok(Packet::Ignore) => continue,
                        Err(reason) => {
                            if !result.warnings.contains(&reason) {
                                result.warnings.push(reason);
                            }
                            continue;
                        }
                    }
                }
                _ => continue,
            };
            count += 1;
            if count > 4096 {
                result.warnings.push(event_limit);
                return Some(result);
            }
            events.push((tick, change));
        }
        if !events.is_empty() {
            indices.insert(slot, events);
        }
    }
    let complete = crate::play::setup_timeline(song, &indices, &mut result.timeline);
    if !complete {
        result.warnings.push(timeline_limit);
    }
    Some(result)
}
