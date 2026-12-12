//! Kawai K1/K1m MIDI implementation §§4–9. Each block has a separate
//! checksum per patch. The multi section data on the wire is transposed
//! relative to the printed section-by-section table (see the K1 factory
//! MIDI file). This reader never treats a memory write as a program select.
use crate::{
    device::{self, Packet},
    types::SongData,
};
#[cfg(feature = "wasm")]
use serde::Serialize;

pub type Setup = device::Setup<Memory>;

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Memory {
    pub channel: u8,
    pub external: bool,
    pub singles: Vec<Single>,
    pub multis: Vec<Multi>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Single {
    pub number: u8,
    pub name: String,
    pub level: u8,
    pub poly: u8,
    pub bend: u8,
    pub modulation: [u8; 2],
    pub key_curve: u8,
    pub sources: Vec<Source>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Source {
    /// Original instrument wave, one-based.
    pub wave: u16,
    pub muted: bool,
    pub key_track: bool,
    pub coarse: i8,
    pub fixed: u8,
    pub fine: i8,
    pub velocity_curve: u8,
    pub key_level: i8,
    pub velocity_level: i8,
    pub level: u8,
    pub delay: u8,
    pub attack: u8,
    pub decay: u8,
    pub sustain: u8,
    pub release: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Multi {
    /// Original MIDI program (64..95). 96..127 select the same 32 slots.
    pub number: u8,
    pub name: String,
    pub level: u8,
    pub sections: Vec<Section>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Section {
    pub single: u8,
    pub low: u8,
    pub high: u8,
    /// 0 variable, 1 muted, 2..9 limit to one through eight notes.
    pub poly: u8,
    pub output: u8,
    pub mode: u8,
    pub channel: u8,
    pub velocity: u8,
    pub transpose: i8,
    pub tune: i8,
    pub level: u8,
}

fn name(p: &[u8]) -> String {
    p[..10]
        .iter()
        .map(|&c| {
            if (32..=126).contains(&c) {
                char::from(c)
            } else {
                ' '
            }
        })
        .collect::<String>()
        .trim()
        .to_owned()
}

fn single(number: u8, p: &[u8]) -> Result<Single, &'static str> {
    if p[10] > 100
        || p[15] > 12
        || p[22] > 15
        || p[23..27].iter().chain(&p[39..87]).any(|&x| x > 100)
    {
        return Err("Invalid K1 Single settings");
    }
    let mut sources = Vec::new();
    for i in 0..if p[11] & 4 == 0 { 2 } else { 4 } {
        let bits = p[35 + i];
        let key_track = bits & 2 != 0;
        if key_track && !(60..=108).contains(&p[27 + i]) {
            return Err("Invalid K1 source tuning");
        }
        // The factory bank uses a *set* bit to mute a source. A literal
        // reading of the inverted legend in the table silences most presets.
        sources.push(Source {
            wave: 1 + u16::from(p[31 + i]) + (u16::from(bits & 1) << 7),
            muted: p[22] & (1 << i) != 0,
            key_track,
            coarse: if key_track { p[27 + i] as i8 - 84 } else { 0 },
            fixed: if key_track { 0 } else { p[27 + i] },
            fine: p[23 + i] as i8 - 50,
            velocity_curve: 1 + (bits >> 4),
            key_level: p[71 + i] as i8 - 50,
            velocity_level: p[63 + i] as i8 - 50,
            level: p[39 + i],
            delay: p[43 + i],
            attack: p[47 + i],
            decay: p[51 + i],
            sustain: p[55 + i],
            release: p[59 + i],
        });
    }
    Ok(Single {
        number,
        name: name(p),
        level: p[10],
        poly: p[11] & 3,
        bend: p[15],
        key_curve: 1 + ((p[17] >> 2) & 7),
        modulation: [(p[11] >> 3) & 3, (p[11] >> 5) & 3],
        sources,
    })
}

fn multi(number: u8, p: &[u8]) -> Result<Multi, &'static str> {
    let mut sections = Vec::with_capacity(8);
    for i in 0..8 {
        let (poly, rx) = (p[35 + i], p[43 + i]);
        let mode = (poly >> 6) | ((rx >> 5) & 2);
        let out = (poly >> 4) & 3;
        let velocity = (rx >> 4) & 3;
        if p[10] > 100
            || p[11 + i] > 63
            || p[19 + i] > p[27 + i]
            || poly & 15 > 9
            || out > 2
            || mode > 2
            || velocity > 2
            || p[51 + i] > 48
            || p[59 + i] > 100
            || p[67 + i] > 100
        {
            return Err("Invalid K1 Multi section");
        }
        sections.push(Section {
            single: p[11 + i],
            low: p[19 + i],
            high: p[27 + i],
            poly: poly & 15,
            output: out,
            mode,
            channel: rx & 15,
            velocity,
            transpose: p[51 + i] as i8 - 24,
            tune: p[59 + i] as i8 - 50,
            level: p[67 + i],
        });
    }
    Ok(Multi {
        number,
        name: name(p),
        level: p[10],
        sections,
    })
}

fn is_k1(data: &[u8]) -> bool {
    matches!(data, [0xf0, 0x40, 0..=15, 0x20 | 0x21, 0, 3, ..])
}

/// One Single, one Multi or a full 32-program bank. A partially corrupt
/// block is never combined with older data from another memory image.
pub fn decode(data: &[u8]) -> Result<Memory, &'static str> {
    if !is_k1(data) || data.len() < 9 || data.last() != Some(&0xf7) || data[6] > 1 || data[7] > 95 {
        return Err("Invalid K1 memory header or address");
    }
    let base = data[7];
    let count = if data[3] == 0x20 { 1 } else { 32 };
    let width = if base < 64 { 88 } else { 76 };
    if (count == 32 && base % 32 != 0)
        || data.len() != 9 + width * count
        || data[1..data.len() - 1].iter().any(|&x| x >= 128)
    {
        return Err("Invalid K1 block size, data or address");
    }
    let mut m = Memory {
        channel: data[2],
        external: data[6] != 0,
        singles: vec![],
        multis: vec![],
    };
    for (i, p) in data[8..data.len() - 1].chunks_exact(width).enumerate() {
        let check = p[..width - 1]
            .iter()
            .fold(0xa5u8, |a, &b| a.wrapping_add(b))
            & 127;
        if check != p[width - 1] {
            return Err("Invalid K1 patch checksum");
        }
        let n = base + i as u8;
        if n < 64 {
            m.singles.push(single(n, p)?);
        } else {
            m.multis.push(multi(n, p)?);
        }
    }
    Ok(m)
}

pub fn inspect(song: &SongData) -> Option<Setup> {
    device::inspect::<false, _>(
        song,
        is_k1,
        |p| decode(p).map(Packet::Memory),
        (96 * 1024, 192),
        "K1 bank inspection limit reached",
        "K1 event inspection limit reached",
        "Looped or long setup. Check the K1 selection manually.",
    )
}
