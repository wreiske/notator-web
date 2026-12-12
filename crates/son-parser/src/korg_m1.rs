//! Read-only Korg M1 memory dumps, from the M1 Owner's Manual, MIDI
//! Implementation, notes 1-12 and tables 1-3. Never transmits or rewrites data.
use crate::types::*;
#[cfg(feature = "wasm")]
use serde::Serialize;

const PROGRAM: usize = 143;
const COMBI: usize = 124;
const GLOBAL: usize = 861;
const SEQ: usize = 1522;
const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Program {
    pub name: String,
    /// 0 single, 1 dual, 2 drums. In drum mode sound is the kit number.
    pub mode: u8,
    pub sound: u8,
    pub octave: i8,
    pub second: Option<u8>,
    pub second_octave: i8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Timbre {
    pub index: u8,
    pub program: u8,
    pub channel: u8,
    pub level: u8,
    pub transpose: i8,
    pub detune: i8,
    pub pan: u8,
    pub instrument_pan: bool,
    pub low: u8,
    pub high: u8,
    pub min_velocity: u8,
    pub max_velocity: u8,
    pub program_changes: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Combination {
    pub name: String,
    pub kind: u8,
    pub parts: Vec<Timbre>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct Drum {
    pub key: u8,
    pub instrument: u8,
    pub pan: u8,
    /// 10-cent units, signed.
    pub tune: i8,
    pub level: i8,
    pub decay: i8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct Global {
    pub tune: i8,
    pub transpose: i8,
    pub kits: Vec<Vec<Drum>>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Memory {
    pub global_channel: u8,
    pub card: bool,
    pub programs: Vec<Program>,
    pub combinations: Vec<Combination>,
    pub global: Option<Global>,
    /// Single edits are a working buffer, never an entire bank or slot 00.
    pub buffer: bool,
}

/// Data groups have one high-bit mask followed by up to seven low bytes.
/// Check length before allocation, including the short final group.
fn unpack(data: &[u8], n: usize) -> Result<Vec<u8>, &'static str> {
    if data.len() != n + n.div_ceil(7) || data.iter().any(|b| b & 0x80 != 0) {
        return Err("Incorrect Korg M1 payload size or data byte");
    }
    let mut out = Vec::with_capacity(n);
    for group in data.chunks(8) {
        for (i, low) in group[1..].iter().enumerate() {
            out.push(low | (((group[0] >> i) & 1) << 7));
        }
    }
    Ok(out)
}

fn name(data: &[u8]) -> String {
    data[..10]
        .iter()
        .map(|&b| {
            if (32..127).contains(&b) {
                b as char
            } else {
                ' '
            }
        })
        .collect::<String>()
        .trim_end()
        .to_owned()
}

fn program(data: &[u8]) -> Result<Program, &'static str> {
    let mode = data[10];
    if mode > 2
        || !(-1..=1).contains(&(data[13] as i8))
        || (mode == 1 && !(-1..=1).contains(&(data[15] as i8)))
        || (mode == 2 && data[12] >= 4)
    {
        return Err("Invalid Korg M1 oscillator settings");
    }
    Ok(Program {
        name: name(data),
        mode,
        sound: data[12],
        octave: data[13] as i8,
        second: (mode == 1).then_some(data[14]),
        second_octave: data[15] as i8,
    })
}

fn combination(data: &[u8]) -> Result<Combination, &'static str> {
    let kind = data[10];
    if kind > 4 {
        return Err("Invalid Korg M1 combination type");
    }
    let mut parts = Vec::new();
    for (index, t) in data[36..].chunks_exact(11).enumerate() {
        if t[10] & 16 != 0 || (kind == 0 && index > 0) || ((1..=3).contains(&kind) && index > 1) {
            continue;
        }
        if t[0] >= 200
            || t[1] > 99
            || !(-12..=12).contains(&(t[2] as i8))
            || !(-50..=50).contains(&(t[3] as i8))
            || t[4] & 15 > 13
            || t[5..9].iter().any(|&v| v > 127)
        {
            return Err("Invalid Korg M1 combination timbre");
        }
        // Note 12's +1 bias applies to Parameter Change, not bulk data.
        parts.push(Timbre {
            index: index as u8,
            program: t[0],
            channel: t[10] & 15,
            level: t[1],
            transpose: t[2] as i8,
            detune: t[3] as i8,
            pan: t[4] & 15,
            instrument_pan: t[4] & 128 != 0,
            high: t[5],
            low: t[6],
            max_velocity: t[7],
            min_velocity: t[8],
            program_changes: t[9] & 1 != 0,
        });
    }
    Ok(Combination {
        name: name(data),
        kind,
        parts,
    })
}

fn global(data: &[u8]) -> Result<Global, &'static str> {
    let mut kits = Vec::new();
    if !(-50..=50).contains(&(data[0] as i8)) || !(-12..=12).contains(&(data[1] as i8)) {
        return Err("Invalid Korg M1 global tuning");
    }
    for kit in data[21..].chunks_exact(30 * 7) {
        let mut sounds = Vec::new();
        for d in kit.chunks_exact(7).filter(|d| d[0] != 0) {
            if !(12..=115).contains(&d[1])
                || d[2] > 13
                || !(-120..=120).contains(&(d[3] as i8))
                // The drum editor (F4) and factory banks use ±99 for
                // level/decay, despite ±50 in the MIDI appendix.
                || d[4..6].iter().any(|&v| !(-99..=99).contains(&(v as i8)))
            {
                return Err("Invalid Korg M1 drum assignment");
            }
            sounds.push(Drum {
                instrument: d[0],
                key: d[1],
                pan: d[2],
                tune: d[3] as i8,
                level: d[4] as i8,
                decay: d[5] as i8,
            });
        }
        sounds.sort_by_key(|d| d.key);
        if sounds.windows(2).any(|w| w[0].key == w[1].key) {
            return Err("Duplicate key in Korg M1 drum kit");
        }
        kits.push(sounds);
    }
    Ok(Global {
        tune: data[0] as i8,
        transpose: data[1] as i8,
        kits,
    })
}

/// Parse exactly one complete M1 SysEx memory message. Unknown functions
/// (including requests and load acknowledgements) are never interpreted as data.
pub fn decode(packet: &[u8]) -> Result<Memory, &'static str> {
    let [0xf0, 0x42, unit @ 0x30..=0x3f, 0x19, function, body @ .., 0xf7] = packet else {
        return Err("Expected a complete Korg M1 packet");
    };
    let mut bank = Memory {
        global_channel: unit & 15,
        ..Memory::default()
    };
    if matches!(function, 0x40 | 0x49) {
        bank.buffer = true;
        if *function == 0x40 {
            bank.programs.push(program(&unpack(body, PROGRAM)?)?);
        } else {
            bank.combinations.push(combination(&unpack(body, COMBI)?)?);
        }
        return Ok(bank);
    }
    let Some((&flags, data)) = body.split_first() else {
        return Err("Missing Korg M1 bank");
    };
    if flags > 3 {
        return Err("Invalid Korg M1 bank selector");
    }
    let count = if flags & 2 == 0 { 100 } else { 50 };
    bank.card = flags & 1 != 0;
    let (n, source) = match *function {
        0x4c => (count * PROGRAM, data),
        0x4d => (count * COMBI, data),
        0x51 => (GLOBAL, data),
        0x50 => {
            let [lo, hi, packed @ ..] = data else {
                return Err("Missing Korg M1 sequence size");
            };
            let size = (*lo as usize) + ((*hi as usize) << 7);
            if *lo > 127 || *hi > 63 || size > if count == 100 { 4400 } else { 7700 } {
                return Err("Invalid Korg M1 sequence size");
            }
            (GLOBAL + count * (COMBI + PROGRAM) + SEQ + 4 * size, packed)
        }
        _ => return Err("Unsupported Korg M1 memory format"),
    };
    let bytes = unpack(source, n)?;
    let mut raw = &bytes[..];
    if matches!(*function, 0x50 | 0x51) {
        bank.global = Some(global(&raw[..GLOBAL])?);
        raw = &raw[GLOBAL..];
    }
    if matches!(*function, 0x4d | 0x50) {
        let (a, b) = raw.split_at(COMBI * count);
        bank.combinations = a
            .chunks_exact(COMBI)
            .map(combination)
            .collect::<Result<_, _>>()?;
        raw = b;
    }
    if matches!(*function, 0x4c | 0x50) {
        bank.programs = raw[..PROGRAM * count]
            .chunks_exact(PROGRAM)
            .map(program)
            .collect::<Result<_, _>>()?;
    }
    Ok(bank)
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Bank {
    pub slot: u16,
    pub port: u8,
    pub memory: Memory,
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
    Program { channel: u8, program: u8 },
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Marker {
    pub file_tick: u32,
    pub port: u8,
    pub slot: u16,
    pub change: Change,
}

#[derive(Clone, Debug, Default)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Setup {
    pub banks: Vec<Bank>,
    pub timeline: Vec<Marker>,
    pub warnings: Vec<&'static str>,
}

fn is_m1(ev: &TrackEvent) -> bool {
    matches!(ev,TrackEvent::SysEx(p) if matches!(p.data.as_slice(),[0xf0,0x42,0x30..=0x3f,0x19,..]))
}

/// Preserve the difference between stored memory and music actually
/// selected by an enabled track. Include Program Changes from RMG templates.
pub fn inspect(song: &SongData) -> Option<Setup> {
    let tracks = || {
        song.patterns
            .iter()
            .filter(|p| p.index != 0)
            .flat_map(|p| &p.tracks)
    };
    if !tracks().any(|t| t.lead_in.iter().chain(&t.played).any(is_m1)) {
        return None;
    }
    let mut result = Setup::default();
    let mut indices = std::collections::HashMap::new();
    let mut size = 0;
    let mut count = 0;
    for track in tracks() {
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
                TrackEvent::Hardware(HardwareEvent {
                    message: HardwareMessage::Rmg { bytes },
                    ..
                }) => {
                    let [status @ 0xc0..=0xcf, prog @ 0..=127] = bytes.as_slice() else {
                        continue;
                    };
                    Change::Program {
                        channel: status & 15,
                        program: *prog,
                    }
                }
                TrackEvent::SysEx(p) if is_m1(ev) => {
                    size += p.data.len();
                    if size > MAX_BYTES || result.banks.len() >= 32 {
                        result
                            .warnings
                            .push("Korg M1 bank inspection limit reached");
                        return Some(result);
                    }
                    match p.data.as_slice() {
                        [_, _, unit, _, 0x4e, mode, _, 0xf7] if mode & 16 == 0 => Change::Mode {
                            channel: unit & 15,
                            mode: mode & 7,
                        },
                        [_, _, _, _, 0x40 | 0x49 | 0x4c | 0x4d | 0x50 | 0x51, ..] => {
                            match decode(&p.data) {
                                Ok(memory) => {
                                    let index = result.banks.len();
                                    result.banks.push(Bank { slot, port, memory });
                                    Change::Load { index }
                                }
                                Err(reason) => {
                                    if !result.warnings.contains(&reason) {
                                        result.warnings.push(reason);
                                    }
                                    continue;
                                }
                            }
                        }
                        _ => continue,
                    }
                }
                _ => continue,
            };
            count += 1;
            if count > 4096 {
                result
                    .warnings
                    .push("Korg M1 event inspection limit reached");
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
        result
            .warnings
            .push("Looped or long setup. Check the M1 selection manually.");
    }
    Some(result)
}
