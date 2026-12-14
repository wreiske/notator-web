//! Roland U-20/U-220 MIDI implementation, DT1 bulk tables 1 and 4–10.
//! Roland uses three base-128 address digits and transmits the low nibble
//! first. In a bank a single packet can contain the end of a sound patch
//! and the beginning of the next. Temporary timbres have a wider stride.
//! Source songs and outgoing messages always retain the original bytes.
use crate::{
    device::{self, Change, Packet},
    types::SongData,
};
#[cfg(feature = "wasm")]
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Setup {
    pub libraries: Vec<Library>,
    pub programs: Vec<device::Marker>,
    pub warnings: Vec<&'static str>,
}

#[derive(Clone, Debug, Default)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Library {
    pub port: u8,
    pub slot: u16,
    /// 1–32 as shown on the instrument.
    pub unit: u8,
    pub complete_playback: bool,
    pub last_load: i32,
    pub incomplete: usize,
    pub conflicts: usize,
    pub setup: Option<Control>,
    pub patches: Vec<Sound>,
    pub timbres: Vec<Timbre>,
    pub rhythms: Vec<Rhythm>,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Control {
    /// Sound control, not keyboard transmit. 16 = disabled.
    pub channel: u8,
    pub receive_timbre: bool,
    pub chorus: bool,
    pub reverb: bool,
    pub tune: u8,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Sound {
    /// Internal 0–63, card 64–127, temporary 128.
    pub number: u8,
    pub name: String,
    pub rhythm: u8,
    pub rhythm_channel: u8,
    pub rhythm_level: u8,
    pub rhythm_receive_volume: bool,
    pub rhythm_receive_hold: bool,
    pub boost: bool,
    pub chorus_type: u8,
    pub chorus_level: u8,
    pub reverb_type: u8,
    pub reverb_level: u8,
    pub parts: Vec<Part>,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Part {
    pub timbre: u8,
    pub channel: u8,
    pub level: u8,
    pub pan: u8,
    pub output: u8,
    pub reserve: u8,
    pub low: u8,
    pub high: u8,
    pub min_velocity: u8,
    pub max_velocity: u8,
    pub receive_volume: bool,
    pub receive_hold: bool,
    pub receive_pan: bool,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Timbre {
    /// Internal 0–127, card 128–255, temporary 256–261 (per part).
    pub number: u16,
    pub name: String,
    /// PCM tone, one-based. Media zero is the built-in waveform set.
    pub tone: u8,
    pub media: u8,
    pub level: u8,
    pub detune: u8,
    /// A zero nibble is reserved. The center of the signed range is eight.
    pub velocity_sensitivity: Option<i8>,
    pub pressure_sensitivity: Option<i8>,
    pub adsr: [u8; 4],
    pub coarse: i8,
    pub fine: i8,
    pub bend_down: i8,
    pub bend_up: u8,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Rhythm {
    /// Internal 0–3, card 4–7, temporary 8.
    pub number: u8,
    pub name: String,
    pub instruments: Vec<Instrument>,
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Instrument {
    pub key: u8,
    pub tone: u8,
    pub media: u8,
    pub source: u8,
    pub mute: u8,
    pub coarse: i8,
    pub fine: i8,
    pub level: u8,
    pub pan: u8,
    pub output: u8,
    pub one_shot: bool,
}

fn word(data: &[u8], n: usize) -> u16 {
    u16::from_le_bytes([data[n], data[n + 1]])
}

fn name(b: &[u8]) -> String {
    b[..12]
        .iter()
        .map(|&x| if x.is_ascii_graphic() { x as char } else { ' ' })
        .collect::<String>()
        .trim()
        .into()
}

fn pitch(x: u8) -> i8 {
    match x {
        0 => -36,
        1 => -24,
        _ => x as i8 - 14,
    }
}

fn sound(number: u8, b: &[u8]) -> Sound {
    let parts = b[30..78]
        .chunks_exact(8)
        .map(|p| Part {
            timbre: p[0] & 127,
            receive_volume: p[0] & 128 != 0,
            reserve: p[1] & 31,
            output: (p[1] >> 5) & 3,
            channel: p[2] & 31,
            level: ((word(p, 2) >> 5) & 127) as u8,
            pan: p[3] >> 4,
            low: p[4] & 127,
            receive_hold: p[4] & 128 != 0,
            high: p[5] & 127,
            receive_pan: p[5] & 128 != 0,
            min_velocity: p[6] & 127,
            max_velocity: p[7] & 127,
        })
        .collect();
    Sound {
        number,
        name: name(b),
        parts,
        rhythm: (b[26] >> 5) & 3,
        rhythm_channel: b[27] & 31,
        rhythm_level: b[28] & 127,
        rhythm_receive_volume: b[27] & 64 != 0,
        rhythm_receive_hold: b[27] & 32 != 0,
        boost: b[28] & 128 != 0,
        chorus_type: b[15] >> 5,
        chorus_level: ((word(b, 12) >> 6) & 31) as u8,
        reverb_type: (b[19] >> 4) & 7,
        reverb_level: b[18] & 31,
    }
}

fn timbre(number: u16, b: &[u8]) -> Timbre {
    let sensitivity = |x: u8| (x > 0).then_some(x as i8 - 8);
    Timbre {
        number,
        name: name(b),
        tone: (b[12] & 127) + 1,
        media: ((word(b, 12) >> 7) & 31) as u8,
        detune: b[13] >> 4,
        velocity_sensitivity: sensitivity(b[14] & 15),
        pressure_sensitivity: sensitivity(b[14] >> 4),
        level: b[15] & 127,
        adsr: [b[16] & 15, b[16] >> 4, b[17] & 15, b[17] >> 4],
        coarse: (b[19] & 63) as i8 - 32,
        fine: (b[18] & 127) as i8 - 64,
        bend_down: pitch(b[20] & 31),
        bend_up: ((word(b, 20) >> 5) & 15) as u8,
    }
}

fn rhythm(number: u8, b: &[u8]) -> Rhythm {
    let instruments = b[14..782]
        .chunks_exact(12)
        .enumerate()
        .map(|(n, p)| Instrument {
            key: 35 + n as u8,
            tone: (p[0] & 127) + 1,
            media: ((word(p, 0) >> 7) & 31) as u8,
            source: p[8] & 127,
            mute: p[9] & 127,
            coarse: pitch(((word(p, 2) >> 7) & 31) as u8),
            fine: (p[2] & 127) as i8 - 64,
            level: ((word(p, 10) >> 4) & 31) as u8,
            pan: p[10] & 15,
            output: (p[11] >> 1) & 3,
            one_shot: p[5] & 128 != 0,
        })
        .collect();
    Rhythm {
        number,
        name: name(b),
        instruments,
    }
}

const PAGE: usize = 128;
const AREA: usize = PAGE * PAGE;
const TIMBRE: usize = AREA * 2;
const SOUND: usize = AREA * 3;
const RHYTHM: usize = AREA * 5;
const TEMP_SOUND: usize = 6 * PAGE;
const TEMP_TIMBRE: usize = 16 * PAGE;
const TEMP_RHYTHM: usize = 32 * PAGE;
const MAX_BYTES: usize = 512 * 1024;
const MAX_PACKETS: usize = 4096;

struct Write {
    unit: u8,
    address: usize,
    data: Vec<u8>,
}

fn matches_dt1(data: &[u8]) -> bool {
    matches!(data, [0xf0, 0x41, _, 0x2b, 0x12, ..])
}

fn parse(data: &[u8]) -> Result<Packet<Write>, &'static str> {
    if !matches_dt1(data)
        || !(11..=138).contains(&data.len())
        || data[2] >= 32
        || data.last() != Some(&0xf7)
        || data[5..data.len() - 1].iter().any(|x| x & 128 != 0)
    {
        return Err("Invalid Roland U-20 data header, device ID or length.");
    }
    if data[5..data.len() - 1]
        .iter()
        .fold(0u8, |n, x| n.wrapping_add(*x))
        & 127
        != 0
    {
        return Err("Invalid Roland U-20 data checksum.");
    }
    let address = data[5..8]
        .iter()
        .fold(0usize, |n, x| n * 128 + usize::from(*x));
    let body = &data[8..data.len() - 2];
    // Exclude keyboard and chord memory. Individual parameter writes use
    // different addresses and semantics, so never fold them into this image.
    if (0x10..=0x11).contains(&data[5]) || data[5] == 0x60 {
        return Err("Individual U-20 edits or mode changes require manual review.");
    }
    if record(address).is_none() {
        return Ok(Packet::Ignore);
    }
    if body.iter().any(|&x| x > 15) || (0..body.len()).any(|i| record(address + i).is_none()) {
        return Err("Invalid Roland U-20 bulk address or nibble.");
    }
    Ok(Packet::Memory(Write {
        unit: data[2] + 1,
        address,
        data: body.to_vec(),
    }))
}

#[derive(PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
enum Region {
    Control,
    Sound(u8),
    Timbre(u16),
    Rhythm(u8),
}

/// (record, nibble offset, record size). Addresses count transmitted
/// nibbles, including when a patch reaches area 04.
fn record(a: usize) -> Option<(Region, usize, usize)> {
    if a < 12 {
        return Some((Region::Control, a, 12));
    }
    if (TEMP_SOUND..TEMP_SOUND + 160).contains(&a) {
        return Some((Region::Sound(128), a - TEMP_SOUND, 160));
    }
    if (TEMP_TIMBRE..TEMP_TIMBRE + 6 * PAGE).contains(&a) && a % PAGE < 64 {
        return Some((
            Region::Timbre(256 + ((a - TEMP_TIMBRE) / PAGE) as u16),
            a % PAGE,
            64,
        ));
    }
    if (TEMP_RHYTHM..TEMP_RHYTHM + 1568).contains(&a) {
        return Some((Region::Rhythm(8), a - TEMP_RHYTHM, 1568));
    }
    if (TIMBRE..SOUND).contains(&a) {
        return Some((Region::Timbre(((a - TIMBRE) / 64) as u16), a % 64, 64));
    }
    if (SOUND..SOUND + 128 * 160).contains(&a) {
        return Some((
            Region::Sound(((a - SOUND) / 160) as u8),
            (a - SOUND) % 160,
            160,
        ));
    }
    if (RHYTHM..RHYTHM + 8 * 1568).contains(&a) {
        return Some((
            Region::Rhythm(((a - RHYTHM) / 1568) as u8),
            (a - RHYTHM) % 1568,
            1568,
        ));
    }
    None
}

#[derive(Default)]
struct Image {
    blocks: BTreeMap<Region, Vec<u8>>,
    conflict: bool,
    last_load: Option<i32>,
    absent: bool,
}

impl Image {
    fn add(&mut self, w: &Write, tick: Option<i32>) {
        self.absent |= tick.is_none();
        self.last_load = self.last_load.max(tick);
        for (i, &nibble) in w.data.iter().enumerate() {
            let Some((id, offset, size)) = record(w.address + i) else {
                continue;
            };
            let block = self.blocks.entry(id).or_insert_with(|| vec![0xff; size]);
            if !block.is_empty() {
                if block[offset] != 0xff && block[offset] != nibble {
                    block.clear();
                    self.conflict = true;
                } else {
                    block[offset] = nibble;
                }
            }
        }
    }

    fn finish(self, slot: u16, port: u8, unit: u8) -> Library {
        let mut lib = Library {
            slot,
            port,
            unit,
            last_load: self.last_load.unwrap_or(0),
            complete_playback: !self.absent && !self.conflict,
            ..Library::default()
        };
        for (id, block) in self.blocks {
            if block.is_empty() {
                lib.conflicts += 1;
                continue;
            }
            if block.contains(&0xff) {
                lib.incomplete += 1;
                continue;
            }
            let b: Vec<_> = block.chunks_exact(2).map(|p| p[0] | p[1] << 4).collect();
            match id {
                Region::Control => {
                    lib.setup = Some(Control {
                        channel: b[4] & 31,
                        receive_timbre: b[4] & 32 != 0,
                        chorus: b[1] & 32 != 0,
                        reverb: b[1] & 16 != 0,
                        tune: b[0],
                    })
                }
                Region::Sound(n) => lib.patches.push(sound(n, &b)),
                Region::Timbre(n) => lib.timbres.push(timbre(n, &b)),
                Region::Rhythm(n) => lib.rhythms.push(rhythm(n, &b)),
            }
        }
        lib.complete_playback &= lib.incomplete == 0;
        lib
    }
}

/// Assemble one bare .syx bank or a sequence of DT1 records. Multiple
/// device IDs are kept apart. Duplicate packets are harmless, but two
/// different values for one location invalidate the affected record.
pub fn decode<'a>(
    packets: impl IntoIterator<Item = &'a [u8]>,
) -> Result<Vec<Library>, &'static str> {
    let mut images = BTreeMap::<u8, Image>::new();
    let mut size = 0;
    for (i, p) in packets.into_iter().enumerate() {
        if i >= MAX_PACKETS || p.len() > MAX_BYTES - size {
            return Err("U-20 bank inspection limit reached.");
        }
        size += p.len();
        if let Packet::Memory(w) = parse(p)? {
            images.entry(w.unit).or_default().add(&w, None);
        }
    }
    Ok(images
        .into_iter()
        .map(|(unit, b)| b.finish(0, 0, unit))
        .collect())
}

pub fn inspect(song: &SongData) -> Option<Setup> {
    let setup = device::inspect::<false, _>(
        song,
        matches_dt1,
        parse,
        (MAX_BYTES, MAX_PACKETS),
        "U-20 bank inspection limit reached.",
        "U-20 event inspection limit reached.",
        "Looped or long setup. Check the U-20 selection manually.",
    )?;
    let mut warnings = setup.warnings;
    let mut programs = Vec::new();
    let mut loaded = vec![None; setup.banks.len()];
    let mut repeats = HashSet::new();
    for m in setup.timeline {
        match m.change {
            Change::Load { index } => {
                if loaded[index].replace(m.file_tick).is_some() {
                    repeats.insert(m.slot);
                }
            }
            Change::Program { .. } => programs.push(m),
            _ => (),
        }
    }
    let mut images = BTreeMap::<(u16, u8, u8), Image>::new();
    for (bank, tick) in setup.banks.into_iter().zip(loaded) {
        let w = bank.memory;
        images
            .entry((bank.slot, bank.port, w.unit))
            .or_default()
            .add(&w, tick);
    }
    let libraries: Vec<_> = images
        .into_iter()
        .map(|((slot, port, unit), image)| {
            let mut lib = image.finish(slot, port, unit);
            lib.complete_playback &= !repeats.contains(&slot);
            lib
        })
        .collect();
    if libraries.iter().any(|l| l.conflicts > 0) {
        warnings.push("Conflicting U-20 writes. Affected patches were skipped.");
    }
    if libraries.iter().any(|l| l.incomplete > 0) {
        warnings.push("Incomplete U-20 data. Only complete patches are available.");
    }
    Some(Setup {
        libraries,
        programs,
        warnings,
    })
}
