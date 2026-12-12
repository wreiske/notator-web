//! Roland GS Sound Canvas. See docs/device-setup.md for the SC-55 bulk
//! and DT1 maps. Each part, common block and drum map has its own validity.
//! One missing packet must never shift the following parts into other channels.
use crate::{
    device::{self, Change, Packet},
    types::SongData,
};
#[cfg(feature = "wasm")]
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_PACKETS: usize = 1024;
const MAX_UNITS: usize = 64;
const PATCH: usize = 3728; // Nibbles, beginning at 48 00 00
const DRUM: usize = 1816; // One map at 49 00 00 or 49 10 00
const UNKNOWN: u8 = 255;
const CONFLICT: u8 = 254;

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Setup {
    pub libraries: Vec<Library>,
    pub programs: Vec<device::Marker>,
    pub tone_loads: Vec<ToneLoad>,
    pub warnings: Vec<&'static str>,
}

#[derive(Debug, Clone, Default)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Library {
    pub slot: u16,
    pub port: u8,
    /// Wire device ID, 0..31.
    pub unit: u8,
    pub packets: usize,
    pub complete_playback: bool,
    pub last_load: i32,
    pub incomplete: usize,
    pub conflicts: usize,
    pub invalid: usize,
    pub system: Option<System>,
    pub common: Option<Common>,
    pub parts: Vec<Part>,
    pub kits: Vec<Kit>,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct ToneLoad {
    pub file_tick: i32,
    pub slot: u16,
    pub port: u8,
    pub unit: u8,
    pub number: u8,
    /// Number of program and bank changes *before* this write, including events
    /// earlier on the very same tick. Time alone cannot resolve that order.
    pub before: usize,
    pub address: u32,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct System {
    pub tuning: u16,
    pub volume: u8,
    pub shift: i8,
    pub pan: u8,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Common {
    pub name: String,
    pub reserve: [u8; 16],
    /// Macro, character, pre-LPF, level, time, delay feedback.
    pub reverb: [u8; 6],
    /// Macro, pre-LPF, level, feedback, delay, rate, depth, reverb send.
    pub chorus: [u8; 8],
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Part {
    pub number: u8,
    pub bank: u8,
    pub program: u8,
    /// 0..15, or 16 for Rx Off. Independent of the physical part number.
    pub channel: u8,
    /// 0 melodic, 1/2 select a drum map.
    pub rhythm: u8,
    pub bulk: bool,
    pub defaults: bool,
    /// Bend, channel pressure, program, CC, poly pressure, note, RPN, NRPN (MSB first).
    pub receive: u8,
    /// Modulation, volume, pan, expression, hold, portamento, sostenuto, soft.
    pub pedals: u8,
    pub poly: bool,
    pub assign: u8,
    pub mix: Option<Mix>,
    pub controls: Option<Controls>,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Controls {
    pub cc: [u8; 2],
    pub wheel: Route,
    pub bend: Route,
    pub pressure: Route,
    pub key: Route,
    pub cc1: Route,
    pub cc2: Route,
}

#[derive(Debug, Clone, Copy)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Route {
    /// Semitones.
    pub pitch: i8,
    /// Centered TVF / TVA controls, raw scale.
    pub cutoff: i8,
    pub amplitude: i8,
    pub lfo: [Wave; 2],
}

#[derive(Debug, Clone, Copy)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Wave {
    pub rate: i8,
    pub pitch: u8,
    pub filter: u8,
    pub amplitude: u8,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Mix {
    pub level: u8,
    pub pan: u8,
    pub shift: i8,
    /// Offset in tenths of a hertz.
    pub fine: i16,
    pub low: u8,
    pub high: u8,
    pub depth: u8,
    pub offset: u8,
    pub chorus: u8,
    pub reverb: u8,
    pub bend: Option<i8>,
    pub scale: [i8; 12],
    pub tone: [i8; 8],
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Kit {
    pub number: u8,
    pub name: String,
    pub keys: Vec<Key>,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct Key {
    pub note: u8,
    pub pitch: u8,
    pub level: u8,
    pub group: u8,
    pub pan: u8,
    pub reverb: u8,
    pub chorus: u8,
    pub receive: bool,
    pub gate: bool,
}

fn name(b: &[u8]) -> Option<String> {
    if b.iter().any(|&x| x != 0 && !(32..=126).contains(&x)) {
        return None;
    }
    Some(
        b.iter()
            .map(|&x| if x == 0 { ' ' } else { x as char })
            .collect::<String>()
            .trim()
            .to_owned(),
    )
}
fn shift(b: u8) -> i8 {
    (i16::from(b) - 64).clamp(-64, 63) as i8
}
fn number(block: usize) -> u8 {
    match block {
        0 => 10,
        1..=9 => block as u8,
        _ => block as u8 + 1,
    }
}

fn system(b: &[u8]) -> Option<System> {
    let tuning = u16::from_be_bytes([b[0], b[1]]);
    if tuning > 2047 || b[2] > 127 || !(40..=88).contains(&b[5]) || b[6] > 127 {
        return None;
    }
    Some(System {
        tuning,
        volume: b[2],
        shift: shift(b[5]),
        pan: b[6],
    })
}
fn common(b: &[u8]) -> Option<Common> {
    if b[16..].iter().any(|&x| x > 127) || b[34] > 7 || b[42] > 7 {
        return None;
    }
    Some(Common {
        name: name(&b[..16])?,
        reserve: b[16..32].try_into().ok()?,
        reverb: b[34..40].try_into().ok()?,
        chorus: b[42..50].try_into().ok()?,
    })
}
fn kit(map: u8, b: &[u8]) -> Option<Kit> {
    let mut keys = Vec::with_capacity(62);
    for n in 27..=88 {
        let [pitch, level, group, pan, reverb, chorus, flags] =
            std::array::from_fn(|i| b[128 * i + n]);
        if [pitch, level, group, pan, reverb, chorus]
            .iter()
            .any(|&v| v > 127)
            || flags & !0x11 != 0
        {
            return None;
        }
        keys.push(Key {
            note: n as u8,
            pitch,
            level,
            group,
            pan,
            reverb,
            chorus,
            receive: flags & 16 != 0,
            gate: flags & 1 != 0,
        });
    }
    Some(Kit {
        number: map,
        name: name(&b[896..])?,
        keys,
    })
}

/// SC-55 pp. 80-81. Six 11-byte blocks on 40 2n move to 12-byte
/// strides in a bulk part. Byte 3 in each stride is not an LFO control.
fn controls(b: &[u8]) -> Option<Controls> {
    if b[38..40].iter().any(|&v| v > 95) {
        return None;
    }
    let route = |i: usize| {
        let a = &b[40 + 12 * i..52 + 12 * i];
        if !(40..=88).contains(&a[0]) || a[..3].iter().chain(&a[4..]).any(|&n| n > 127) {
            return None;
        }
        let wave = |at: usize| Wave {
            rate: shift(a[at]),
            pitch: a[at + 1],
            filter: a[at + 2],
            amplitude: a[at + 3],
        };
        Some(Route {
            pitch: shift(a[0]),
            cutoff: shift(a[1]),
            amplitude: shift(a[2]),
            lfo: [wave(4), wave(8)],
        })
    };
    Some(Controls {
        cc: [b[38], b[39]],
        wheel: route(0)?,
        bend: route(1)?,
        pressure: route(2)?,
        key: route(3)?,
        cc1: route(4)?,
        cc2: route(5)?,
    })
}

fn mix(b: &[u8]) -> Option<Mix> {
    if !(40..=88).contains(&b[6])
        || !(8..=248).contains(&b[7])
        || b[12] > b[13]
        || b[8..24].iter().chain(&b[26..38]).any(|&n| n > 127)
    {
        return None;
    }
    Some(Mix {
        shift: shift(b[6]),
        fine: i16::from(b[7]) - 128,
        level: b[8],
        pan: b[9],
        offset: b[10],
        depth: b[11],
        low: b[12],
        high: b[13],
        chorus: b[14],
        reverb: b[15],
        tone: std::array::from_fn(|i| shift(b[16 + i])),
        scale: std::array::from_fn(|i| shift(b[26 + i])),
        bend: (40..=88).contains(&b[52]).then(|| shift(b[52])),
    })
}
fn part(block: usize, b: &[u8]) -> Option<Part> {
    let flags = b[5];
    let rhythm = (flags >> 5) & 3;
    if b[0] > 127
        || b[1] > 127
        || b[4] > 16
        || flags & 15 > 2
        || rhythm == 3
        || (flags & 16 != 0) != (rhythm != 0)
    {
        return None;
    }
    Some(Part {
        number: number(block),
        bank: b[0],
        program: b[1],
        channel: b[4],
        receive: b[2],
        pedals: b[3],
        poly: flags & 128 != 0,
        rhythm,
        assign: flags & 15,
        bulk: true,
        defaults: false,
        mix: mix(b),
        controls: controls(b),
    })
}

/// Individual writes use ordinary bytes, not the nibble stream. Offer a
/// preset only after both halves of TONE NUMBER are present. The routing
/// defaults are marked so callers can distinguish them from explicit writes.
fn direct(block: usize, b: &[u8]) -> Option<Part> {
    let num = number(block);
    let read = |i: usize, default: u8| if b[i] == UNKNOWN { default } else { b[i] };
    let channel = read(2, num - 1);
    let rhythm = read(0x15, u8::from(num == 10));
    let poly = read(0x13, 1);
    let assign = read(0x14, u8::from(rhythm == 0));
    if b[0] > 127
        || b[1] > 127
        || channel > 16
        || rhythm > 2
        || poly > 1
        || assign > 2
        || b[3..0x13].iter().any(|&n| n != UNKNOWN && n > 1)
    {
        return None;
    }
    let flags = |first: usize| (0..8).fold(0u8, |mask, i| (mask << 1) | read(first + i, 1));
    let fine = match (b[0x17], b[0x18]) {
        (UNKNOWN, UNKNOWN) => 128,
        (h, l) if h <= 15 && l <= 15 => 16 * h + l,
        _ => 0,
    };
    // The defaults apply only to a stand-alone tone selection. Missing
    // portions of archival bulk images must never be silently filled in.
    let mut route_data = [0u8; 112];
    route_data[38] = read(0x1f, 16);
    route_data[39] = read(0x20, 17);
    for i in 0..6 {
        let base = 128 + 16 * i;
        let offset = 40 + i * 12;
        let row = &mut route_data[offset..offset + 12];
        for (k, &default) in [64, 64, 64, 64, 0, 0, 0, 64, 0, 0, 0].iter().enumerate() {
            let value = match (i, k) {
                (0, 4) => 10,
                (1, 0) => 66,
                _ => default,
            };
            row[k + usize::from(k >= 3)] = read(base + k, value);
        }
    }
    let settings = if b[0x16..0x1f].iter().any(|&n| n != UNKNOWN)
        || b[0x21..=0x22].iter().any(|&n| n != UNKNOWN)
        || b[0x30..0x38].iter().any(|&n| n != UNKNOWN)
        || b[0x40..0x4c].iter().any(|&n| n != UNKNOWN)
        || b[0x90] != UNKNOWN
    {
        let mut raw = [64; 112];
        raw[6] = read(0x16, 64);
        raw[7] = fine;
        raw[8] = read(0x19, 100);
        raw[9] = read(0x1c, 64);
        raw[10] = read(0x1b, 64);
        raw[11] = read(0x1a, 64);
        raw[12] = read(0x1d, 0);
        raw[13] = read(0x1e, 127);
        raw[14] = read(0x21, 0);
        raw[15] = read(0x22, 40);
        raw[52] = route_data[52];
        for i in 0..12 {
            raw[26 + i] = read(0x40 + i, 64)
        }
        for i in 0..8 {
            raw[16 + i] = read(0x30 + i, 64)
        }
        mix(&raw)
    } else {
        None
    };
    Some(Part {
        number: num,
        bank: b[0],
        program: b[1],
        channel,
        rhythm,
        poly: poly == 1,
        assign,
        receive: flags(3),
        pedals: flags(11),
        bulk: false,
        defaults: b[2] == UNKNOWN || b[0x15] == UNKNOWN,
        mix: settings,
        controls: controls(&route_data),
    })
}

enum Area {
    Patch,
    Drum(usize),
    Direct(usize),
    Controllers(usize),
}
struct Write {
    unit: u8,
    area: Area,
    start: usize,
    bytes: Vec<u8>,
}
fn matches(p: &[u8]) -> bool {
    matches!(p, [0xf0, 0x41, _, 0x42, 0x12, ..])
}
fn parse(p: &[u8]) -> Result<Packet<Write>, &'static str> {
    if !matches(p)
        || !(11..=138).contains(&p.len())
        || p[2] >= 32
        || p.last() != Some(&0xf7)
        || p[5..p.len() - 1].iter().any(|&n| n > 127)
    {
        return Err("Invalid Sound Canvas DT1 header or length.");
    }
    if p[5..p.len() - 1]
        .iter()
        .map(|&n| usize::from(n))
        .sum::<usize>()
        & 127
        != 0
    {
        return Err("Invalid Sound Canvas checksum.");
    }
    let page = usize::from(p[6]);
    let off = usize::from(p[7]);
    let body = &p[8..p.len() - 2];
    let (area, start, len) = match p[5] {
        0x48 => (Area::Patch, page * 128 + off, PATCH),
        0x49 if page <= 31 => (Area::Drum(page >> 4), (page & 15) * 128 + off, DRUM),
        0x49 => return Err("Invalid Sound Canvas drum map."),
        0x40 if (16..32).contains(&page) => (Area::Direct(page - 16), off, 128),
        0x40 if (32..48).contains(&page) => (Area::Controllers(page - 32), 128 + off, 256),
        _ => return Ok(Packet::Ignore),
    };
    if start + body.len() > len
        || (!matches!(area, Area::Direct(_) | Area::Controllers(_)) && body.iter().any(|&n| n > 15))
    {
        return Err("Invalid Sound Canvas address or nibble data.");
    }
    Ok(Packet::Memory(Write {
        unit: p[2],
        area,
        start,
        bytes: body.to_vec(),
    }))
}

fn store(dest: &mut [u8], w: &Write) {
    for (target, &n) in dest[w.start..].iter_mut().zip(&w.bytes) {
        *target = if *target == UNKNOWN || *target == n {
            n
        } else {
            CONFLICT
        };
    }
}
fn unpack(data: &[u8]) -> Vec<u8> {
    data.chunks_exact(2).map(|p| p[0] * 16 + p[1]).collect()
}

struct Image {
    patch: Vec<u8>,
    drums: [Vec<u8>; 2],
    direct: BTreeMap<usize, Vec<u8>>,
    aligned: bool,
    info: Library,
}
impl Image {
    fn new(slot: u16, port: u8, unit: u8) -> Self {
        Self {
            patch: vec![UNKNOWN; PATCH],
            drums: [vec![UNKNOWN; DRUM], vec![UNKNOWN; DRUM]],
            direct: BTreeMap::new(),
            aligned: false,
            info: Library {
                slot,
                port,
                unit,
                complete_playback: true,
                ..Library::default()
            },
        }
    }
    fn add(&mut self, w: &Write, tick: Option<i32>) {
        self.info.packets += 1;
        if let Some(t) = tick {
            self.info.last_load = if self.info.packets == 1 { t } else { self.info.last_load.max(t) };
        } else {
            self.info.complete_playback = false;
        }
        match w.area {
            Area::Patch => {
                self.aligned |= (w.start >= 144 && (w.start - 144) % 224 == 0)
                    || w.start + w.bytes.len() == PATCH;
                store(&mut self.patch, w)
            }
            Area::Drum(m) => store(&mut self.drums[m], w),
            Area::Direct(block) | Area::Controllers(block) => store(
                self.direct
                    .entry(block)
                    .or_insert_with(|| vec![UNKNOWN; 256]),
                w,
            ),
        }
    }
    fn finish(mut self) -> Library {
        let lib = &mut self.info;
        lib.system = lib.record(&self.patch[..16], system);
        lib.common = lib.record(&self.patch[16..144], common);
        // A whole part can be missing even if every present block is
        // intact. Only flag gaps in a system + patch snapshot. Individual
        // part requests are legitimate sparse messages.
        let snapshot = lib.system.is_some()
            && lib.common.is_some()
            && self.patch[144..].iter().any(|&x| x != UNKNOWN);
        for (i, block) in self.patch[144..].chunks_exact(224).enumerate() {
            let writes = self.direct.get(&i);
            if block.iter().any(|&x| x != UNKNOWN) {
                // Do not combine live parameter changes with a snapshot.
                if writes.is_some() {
                    lib.conflicts += 1;
                    continue;
                }
                if !self.aligned {
                    lib.incomplete += 1;
                    continue;
                }
                if let Some(p) = lib.record(block, |b| part(i, b)) {
                    lib.parts.push(p);
                }
            } else if let Some(b) = writes {
                if b.contains(&CONFLICT) {
                    lib.conflicts += 1;
                } else if let Some(p) = direct(i, b) {
                    lib.parts.push(p);
                } else if b[0] != UNKNOWN && b[1] != UNKNOWN {
                    lib.invalid += 1;
                } else {
                    lib.incomplete += 1;
                }
            } else if snapshot {
                lib.incomplete += 1;
            }
        }
        for (i, d) in self.drums.iter().enumerate() {
            if let Some(map) = lib.record(d, |b| kit(i as u8 + 1, b)) {
                lib.kits.push(map);
            }
        }
        lib.parts.sort_by_key(|p| p.number);
        self.info
    }
}
impl Library {
    fn record<T>(&mut self, b: &[u8], read: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
        if b.iter().all(|&x| x == UNKNOWN) {
            return None;
        }
        if b.contains(&CONFLICT) {
            self.conflicts += 1;
            return None;
        }
        if b.contains(&UNKNOWN) {
            self.incomplete += 1;
            return None;
        }
        let out = read(&unpack(b));
        if out.is_none() {
            self.invalid += 1
        }
        out
    }
}

const LIMIT: &str = "Sound Canvas inspection limit reached.";
pub fn decode<'a>(
    packets: impl IntoIterator<Item = &'a [u8]>,
) -> Result<Vec<Library>, &'static str> {
    let mut images = BTreeMap::new();
    let mut size = 0;
    for (i, p) in packets.into_iter().enumerate() {
        if i >= MAX_PACKETS || p.len() > MAX_BYTES - size {
            return Err(LIMIT);
        }
        size += p.len();
        if let Packet::Memory(w) = parse(p)? {
            images
                .entry(w.unit)
                .or_insert_with(|| Image::new(0, 0, w.unit))
                .add(&w, None);
        }
    }
    Ok(images.into_values().map(Image::finish).collect())
}

pub fn inspect(song: &SongData) -> Option<Setup> {
    let s = device::inspect::<true, _>(
        song,
        matches,
        parse,
        (MAX_BYTES, MAX_PACKETS),
        LIMIT,
        LIMIT,
        "Looped or long setup. Check Sound Canvas program changes manually.",
    )?;
    let mut warnings = s.warnings;
    let mut programs = vec![];
    let mut tone_loads = vec![];
    let mut loads = vec![None; s.banks.len()];
    let mut repeats = HashSet::new();
    for m in s.timeline {
        match m.change {
            Change::Load { index } => {
                let w = &s.banks[index].memory;
                let mut marker = |block: usize, pos: usize, base: usize| {
                    if (w.start..w.start + w.bytes.len()).contains(&pos) {
                        tone_loads.push(ToneLoad {
                            file_tick: m.file_tick,
                            port: m.port,
                            slot: m.slot,
                            unit: w.unit,
                            number: number(block),
                            before: programs.len(),
                            address: (base + pos) as u32,
                        });
                    }
                };
                // The last byte of TONE NUMBER, not the end of the kit.
                match w.area {
                    Area::Direct(block) => marker(block, 1, 0x40 * 16384 + (16 + block) * 128),
                    Area::Patch => {
                        for block in 0..16 {
                            marker(block, 144 + block * 224 + 3, 0x48 * 16384)
                        }
                    }
                    Area::Drum(_) | Area::Controllers(_) => (),
                }
                if loads[index].replace(m.file_tick).is_some() {
                    repeats.insert(m.slot);
                }
            }
            Change::Program { .. } | Change::Bank { .. } => programs.push(m),
            _ => (),
        }
    }
    let mut images = BTreeMap::new();
    for (bank, tick) in s.banks.into_iter().zip(loads) {
        let w = bank.memory;
        let key = (bank.slot, bank.port, w.unit);
        if images.len() >= MAX_UNITS && !images.contains_key(&key) {
            if !warnings.contains(&LIMIT) {
                warnings.push(LIMIT);
            }
            continue;
        }
        images
            .entry(key)
            .or_insert_with(|| Image::new(bank.slot, bank.port, w.unit))
            .add(&w, tick);
    }
    let libraries: Vec<_> = images
        .into_values()
        .map(|im| {
            let mut lib = im.finish();
            lib.complete_playback &= !repeats.contains(&lib.slot);
            lib
        })
        .collect();
    if libraries.iter().any(|l| l.conflicts != 0) {
        warnings.push("Conflicting Sound Canvas settings. Affected parts were skipped.");
    }
    if libraries
        .iter()
        .any(|l| l.invalid != 0 || l.incomplete != 0)
    {
        warnings
            .push("Incomplete Sound Canvas setup. Only readable parts and drum maps are available.")
    }
    Some(Setup {
        libraries,
        programs,
        tone_loads,
        warnings,
    })
}
