//! Read-only Korg M1 memory dumps, from the M1 Owner's Manual, MIDI
//! Implementation, notes 1-12 and tables 1-3. Never transmits or rewrites data.
use crate::types::*;
#[cfg(feature = "wasm")]
use serde::Serialize;

const PROGRAM: usize = 143;
const COMBI: usize = 124;
const GLOBAL: usize = 861;
const SEQ: usize = 1522;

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
    pub mono: bool,
    pub hold: bool,
    pub bend: Option<i8>,
    pub modulation: Option<Modulation>,
    /// Omit detailed playback for an unrecognized field rather than
    /// losing the name or the other 99 programs in the bank.
    pub oscillators: Option<Vec<Oscillator>>,
}

/// Program-wide modulation generators and their control inputs. In each
/// generator byte 0 stores waveform, routing and key sync, then rate, delay
/// and intensity. The joystick also sets pitch bend separately at byte 32.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Modulation {
    pub pitch: [u8; 4],
    pub filter: [u8; 4],
    /// Pitch, pitch MG, cutoff, cutoff MG and amplitude.
    pub pressure: [i8; 5],
    /// Cutoff sweep, pitch MG depth and rate, cutoff MG depth and rate.
    pub joystick: [i8; 5],
}

/// M1 MIDI implementation, table 1. The second block is 40 bytes after
/// the first. Signed quantities are full bytes after seven-bit unpacking.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Oscillator {
    pub level: u8,
    pub interval: i8,
    pub detune: i8,
    pub delay: u8,
    pub velocity: i8,
    pub center: u8,
    pub key_track: i8,
    pub time_key: u8,
    pub time_velocity: u8,
    pub key_mask: u8,
    pub velocity_mask: u8,
    /// Attack time/level, decay time, break point, slope time, sustain
    /// level and release time.
    pub amp: [u8; 7],
    /// Start level, attack time/level, decay time, release time/level,
    /// velocity sensitivity for time and level.
    pub pitch: Option<[i8; 8]>,
    pub cutoff: u8,
    pub filter_center: u8,
    pub filter_track: i8,
    pub intensity: u8,
    pub filter_velocity: i8,
    pub filter_time_key: u8,
    pub filter_time_velocity: u8,
    pub filter_key_mask: u8,
    pub filter_velocity_mask: u8,
    /// VDF uses signed levels and an additional release level.
    pub filter: [i8; 8],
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

fn modulation(data: &[u8]) -> Option<Modulation> {
    let pitch: [u8; 4] = data[19..23].try_into().ok()?;
    let filter: [u8; 4] = data[23..27].try_into().ok()?;
    let pressure: [u8; 5] = data[27..32].try_into().ok()?;
    let joystick: [u8; 5] = data[33..38].try_into().ok()?;
    if pitch[1..]
        .iter()
        .chain(&filter[1..])
        .chain(&joystick[1..])
        .any(|&x| x > 99)
        || !(-12..=12).contains(&(pressure[0] as i8))
        || pressure[1] > 99
        || pressure[3] > 99
        || [pressure[2], pressure[4], joystick[0]]
            .iter()
            .any(|&x| !(-99..=99).contains(&(x as i8)))
    {
        return None;
    }
    Some(Modulation {
        pitch,
        filter,
        pressure: pressure.map(|b| b as i8),
        joystick: joystick.map(|b| b as i8),
    })
}

fn pitch_envelope(block: &[u8]) -> Option<[i8; 8]> {
    let bytes: [u8; 8] = block[63..71].try_into().ok()?;
    let values = bytes.map(|b| b as i8);
    values
        .iter()
        .enumerate()
        .all(|(i, v)| {
            let min = if matches!(i, 1 | 3 | 4) { 0 } else { -99 };
            (min..=99).contains(v)
        })
        .then_some(values)
}

fn oscillator(data: &[u8], second: bool) -> Option<Oscillator> {
    let block = &data[if second { 40 } else { 0 }..];
    let signed = |n: u8, limit: i8| {
        let value = n as i8;
        (-limit..=limit).contains(&value).then_some(value)
    };
    let param = |n: u8| (n <= 99).then_some(n);
    let amp: [u8; 7] = block[92..99].try_into().ok()?;
    let filter: [u8; 8] = block[78..86].try_into().ok()?;
    if amp.iter().any(|&x| x > 99)
        || filter.iter().enumerate().any(|(i, &x)| {
            if i % 2 == 0 { x > 99 } else { signed(x, 99).is_none() }
        })
        || block[87] > 127
        || block[72] > 127
    {
        return None;
    }
    Some(Oscillator {
        level: param(block[86])?,
        interval: if second { signed(data[16], 12)? } else { 0 },
        detune: if second { signed(data[17], 50)? } else { 0 },
        delay: if second { param(data[18])? } else { 0 },
        velocity: signed(block[89], 99)?,
        center: block[87],
        key_track: signed(block[88], 99)?,
        time_key: param(block[90])?,
        time_velocity: param(block[91])?,
        key_mask: block[101],
        velocity_mask: block[102],
        amp,
        pitch: pitch_envelope(block),
        cutoff: param(block[71])?,
        filter_center: block[72],
        filter_track: signed(block[73], 99)?,
        intensity: param(block[74])?,
        filter_velocity: signed(block[77], 99)?,
        filter_time_key: param(block[75])?,
        filter_time_velocity: param(block[76])?,
        filter_key_mask: block[99],
        filter_velocity_mask: block[100],
        filter: filter.map(|v| v as i8),
    })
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
        mono: data[11] & 1 != 0,
        hold: data[11] & 2 != 0,
        bend: Some(data[32] as i8).filter(|v| (-12..=12).contains(v)),
        modulation: modulation(data),
        oscillators: (0..if mode == 1 { 2 } else { 1 })
            .map(|i| oscillator(data, i != 0))
            .collect(),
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

pub use crate::device::{Change, Marker};
pub type Setup = crate::device::Setup<Memory>;
pub type Bank = crate::device::Bank<Memory>;

pub fn inspect(song: &SongData) -> Option<Setup> {
    use crate::device::{inspect, Packet};
    inspect::<false, _>(
        song,
        |bytes| matches!(bytes, [0xf0, 0x42, 0x30..=0x3f, 0x19, ..]),
        |bytes| match bytes {
            [_, _, unit, _, 0x4e, mode, _, 0xf7] if mode & 16 == 0 => {
                Ok(Packet::Change(Change::Mode {
                    channel: unit & 15,
                    mode: mode & 7,
                }))
            }
            [_, _, _, _, 0x40 | 0x49 | 0x4c | 0x4d | 0x50 | 0x51, ..] => {
                decode(bytes).map(Packet::Memory)
            }
            _ => Ok(Packet::Ignore),
        },
        (2 * 1024 * 1024, 32),
        "Korg M1 bank inspection limit reached",
        "Korg M1 event inspection limit reached",
        "Looped or long setup. Check the M1 selection manually.",
    )
}
