//! Read-only Alesis HR-16/16B memory, Service Manual §11. The directory
//! uses big-endian 8051 addresses. Record sizes and counters are little-endian.
//! Never send a dump reconstructed from this subset back to the instrument.
use crate::device::{self, Change, Packet};
use crate::types::SongData;
#[cfg(feature = "wasm")]
use serde::Serialize;

const BASE: usize = 0x8200;
const END: usize = 0xff00;
const HEADER: usize = 0x400;
const ID: &[u8] = &[0xf0, 0, 0, 0x0e, 1];
pub type Setup = device::Setup<Memory>;

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Memory {
    /// 0 is Omni, otherwise one-based.
    pub channel: u8,
    pub receive: bool,
    pub transmit: bool,
    pub triggers: [u8; 16],
    pub click: u8,
    pub echo: bool,
    pub program_select: bool,
    pub clock: u8,
    pub clock_out: bool,
    pub auto_start: bool,
    pub manual: bool,
    pub loop_song: bool,
    pub version: Option<String>,
    pub tempo: u8,
    pub shuffle: u8,
    pub quantize: u8,
    pub free_bytes: u16,
    pub patterns: Vec<Pattern>,
    pub songs: Vec<Song>,
    pub invalid_patterns: Vec<u8>,
    pub invalid_songs: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Pattern {
    pub number: u8,
    pub stored_beats: u16,
    /// Actual loop point from the clock stream, at 96 pulses per beat.
    pub clocks: u32,
    pub pads: Vec<Pad>,
    pub hits: Vec<Hit>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct Pad {
    /// One-based front-panel voice number. PCM is on the instrument.
    pub voice: u8,
    pub volume: u8,
    pub output: u8,
    pub pan: u8,
    pub tune: i8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct Hit {
    pub clock: u32,
    pub pad: u8,
    pub dynamic: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct Song {
    pub number: u8,
    /// 0..99 reference pattern slots, 100..254 set relative tempo (value minus 50 percent).
    pub steps: Vec<u8>,
}

fn word(data: &[u8], start: usize) -> usize {
    usize::from(u16::from_le_bytes([data[start], data[start + 1]]))
}

fn bcd(byte: u8) -> Option<u16> {
    let (hi, lo) = (byte >> 4, byte & 15);
    (hi < 10 && lo < 10).then_some(u16::from(10 * hi + lo))
}

fn pattern(number: u8, data: &[u8]) -> Option<Pattern> {
    if data.len() < 53 || data.last() != Some(&255) {
        return None;
    }
    let stored_beats = bcd(data[3])? * 100 + bcd(data[2])?;
    let mut pads = Vec::with_capacity(16);
    for pad in data[4..52].chunks_exact(3) {
        if pad[0] > 48 || (pad[1] & 127) > 99 || pad[2] >> 5 > 6 {
            return None;
        }
        pads.push(Pad {
            voice: pad[0] + 1,
            volume: pad[1] & 127,
            output: 1 + (pad[1] >> 7),
            pan: pad[2] >> 5,
            tune: (pad[2] & 31) as i8 - 16,
        });
    }
    let mut clocks = 0;
    let mut hits = Vec::new();
    for &byte in &data[52..data.len() - 1] {
        match byte {
            255 => return None,
            128..=254 => clocks += u32::from(byte & 127),
            _ => hits.push(Hit {
                clock: clocks,
                pad: byte & 15,
                dynamic: byte >> 4,
            }),
        }
    }
    if hits.last().is_some_and(|h| h.clock >= clocks) {
        return None;
    }
    Some(Pattern {
        number,
        stored_beats,
        clocks,
        pads,
        hits,
    })
}

fn song(number: u8, data: &[u8]) -> Option<Song> {
    if !(3..=258).contains(&data.len()) || data.last() != Some(&255) {
        return None;
    }
    let steps = &data[2..data.len() - 1];
    if steps.contains(&255) {
        return None;
    }
    Some(Song {
        number,
        steps: steps.to_vec(),
    })
}

/// Decode exactly one F0...F7 complete memory message. Refuse broken
/// directories rather than following a pointer into a header or another
/// pattern. Internally damaged records with valid boundaries are isolated.
pub fn decode(packet: &[u8]) -> Result<Memory, &'static str> {
    let Some(packed) = packet
        .strip_prefix(ID)
        .and_then(|s| s.strip_prefix(&[0]))
        .and_then(|s| s.strip_suffix(&[0xf7]))
    else {
        return Err("Expected a complete HR-16 memory message");
    };
    if packed.len() > (END - BASE + 7) * 8 / 7 + 1 || packed.iter().any(|b| b & 128 != 0) {
        return Err("Invalid HR-16 packed data");
    }
    let mut data = Vec::with_capacity(packed.len() * 7 / 8);
    let mut word_bits = 0u16;
    let mut bits = 0;
    for &byte in packed {
        word_bits = (word_bits << 7) | u16::from(byte);
        bits += 7;
        if bits >= 8 {
            bits -= 8;
            data.push((word_bits >> bits) as u8);
        }
    }
    if data.len() < HEADER || data[0xfe..=0xff] != [0x27, 0xb5] {
        return Err("HR-16 memory header missing or incomplete");
    }
    let free = word(&data, 0x2cd);
    let remaining = word(&data, 0x2d1);
    // Early dumps include another seven RAM bytes after the last song.
    if !(BASE + HEADER..=END).contains(&free)
        || free + remaining != END
        || !(free - BASE..=free - BASE + 7).contains(&data.len())
    {
        return Err("Inconsistent HR-16 memory size");
    }
    if data[0xc8] > 16
        || data[0xc9..=0xca].iter().any(|&x| x > 1)
        || data[0xcb..=0xdb].iter().any(|&x| x > 127)
        || [0xdc, 0xdd, 0xdf, 0xe0, 0xe3, 0xe5]
            .iter()
            .any(|&x| data[x] > 1)
        || data[0xde] > 2
        || data[0x2d5] > 24
        || data[0x2da] > 9
        || data[0x2d8] < 20
    {
        return Err("Invalid HR-16 setup values");
    }
    let mut directory = Vec::new();
    for (is_song, start) in [(false, 0x200), (true, 0x302)] {
        for number in 0..100u8 {
            let i = start + 2 * usize::from(number);
            if data[i] == 0 {
                continue;
            }
            let ptr = usize::from(u16::from_be_bytes([data[i], data[i + 1]]));
            if !(BASE + HEADER..free).contains(&ptr) {
                return Err("Invalid HR-16 directory pointer");
            }
            directory.push((is_song, number, ptr - BASE));
        }
    }
    let version = match &data[0xe7..0xec] {
        [b' ' | b'B', b'0'..=b'9', b'.', b'0'..=b'9', b'0'..=b'9'] => {
            std::str::from_utf8(&data[0xe7..0xec])
                .ok()
                .map(|s| s.trim().to_owned())
        }
        _ => None,
    };
    let mut memory = Memory {
        channel: data[0xc8],
        receive: data[0xc9] != 0,
        transmit: data[0xca] != 0,
        triggers: data[0xcc..=0xdb].try_into().unwrap(),
        click: data[0xcb],
        echo: data[0xdc] != 0,
        program_select: data[0xdd] != 0,
        clock: data[0xde],
        clock_out: data[0xdf] != 0,
        auto_start: data[0xe0] != 0,
        manual: data[0xe3] != 0,
        loop_song: data[0xe5] != 0,
        tempo: data[0x2d8],
        shuffle: data[0x2d5],
        quantize: data[0x2da],
        free_bytes: remaining as u16,
        version,
        patterns: vec![],
        songs: vec![],
        invalid_patterns: vec![],
        invalid_songs: vec![],
    };
    // The next pointer is an independent upper bound. Real backups can
    // contain one corrupt size field even though the next record is sound.
    let end = free - BASE;
    if directory.first().map_or(end, |entry| entry.2) != HEADER {
        return Err("Incomplete HR-16 directory");
    }
    for (i, &(is_song, number, ptr)) in directory.iter().enumerate() {
        let next = directory.get(i + 1).map_or(end, |entry| entry.2);
        if next < ptr + 2 {
            return Err("Inconsistent HR-16 directory");
        }
        let record = &data[ptr..next];
        if word(record, 0) != record.len() {
            if is_song {
                memory.invalid_songs.push(number);
            } else {
                memory.invalid_patterns.push(number);
            }
        } else if is_song {
            if let Some(s) = song(number, record) {
                memory.songs.push(s);
            } else {
                memory.invalid_songs.push(number);
            }
        } else if let Some(p) = pattern(number, record) {
            memory.patterns.push(p);
        } else {
            memory.invalid_patterns.push(number);
        }
    }
    Ok(memory)
}

pub fn inspect(song: &SongData) -> Option<Setup> {
    device::inspect::<false, _>(
        song,
        |bytes| bytes.starts_with(ID),
        |bytes| match &bytes[ID.len()..] {
            [0, ..] => decode(bytes).map(Packet::Memory),
            [1, mode @ 0..=1, number @ 0..=99, 0xf7] => Ok(Packet::Change(Change::Select {
                song: *mode == 1,
                number: *number,
            })),
            [1, ..] => Err("Invalid HR-16 selection"),
            _ => Ok(Packet::Ignore),
        },
        (256 * 1024, 32),
        "HR-16 bank inspection limit reached",
        "HR-16 event inspection limit reached",
        "Looped or long setup. Check the HR-16 selection manually.",
    )
}
