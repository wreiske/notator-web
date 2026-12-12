//! Input for the original Process Data worker. Encode its dialog block
//! independently of the track serialization and compare resulting records.
use son_parser::functions::process::ProcessDataParams;
use son_parser::quantize::QuantizeMode;

pub fn parameters(suite: &str, key: u32, mode: u8, grid: u8, scale: i32) -> ProcessDataParams {
    let base = ProcessDataParams {
        quantize_mode: QuantizeMode::from_index(mode).unwrap(),
        quantize_idx: grid,
        en_quantize: true,
        ..Default::default()
    };
    if suite == "process-grid" {
        return base;
    }
    let channel = 1 + (key / 5 % 16) as i16;
    let tr = [-36, -17, -3, 1, 7, 12, 22, 53][key as usize % 8];
    let do_range = suite == "range";
    ProcessDataParams {
        channel,
        transpose: tr,
        en_transpose: true,
        en_channel: key % 3 != 2,
        velocity_off: [-17, 31, 1, -59][key as usize / 7 % 4],
        en_velocity: true,
        compress: (key / 16 % 7) as i16 - 2,
        en_compress: true,
        key_lowest: 33,
        key_highest: 85,
        en_key_range: key % 5 <= 1,
        delay: [-17, 23, -2, 192, 7][key as usize / 7 % 5],
        en_delay: true,
        range_start: [0, 13, 96, -29, 121][key as usize / 9 % 5] * scale,
        range_end: [192, 777, 3072, 7013][key as usize / 5 % 4] * scale,
        en_range: do_range,
        en_crescendo: key % 3 != 0,
        cresc_start: if key % 2 == 0 { 1 } else { 112 },
        cresc_end: if key % 2 == 0 { 127 } else { 19 },
        en_subtick_reset: key % 7 < 2,
        en_quantize: key % 4 != 3,
        ..base
    }
}

pub fn packed(p: &ProcessDataParams) -> Vec<u16> {
    let mut words = vec![
        p.channel as u16,
        p.quantize_idx.into(),
        p.transpose as u16,
        p.velocity_off as u16,
        p.compress as u16,
        p.key_lowest as u16,
        p.key_highest as u16,
    ];
    for value in [p.delay, p.range_start, p.range_end] {
        words.extend([(value >> 16) as u16, value as u16]);
    }
    words.extend([p.cresc_start as u16, p.cresc_end as u16]);
    for enabled in [
        p.en_channel,
        p.en_quantize,
        p.en_transpose,
        p.en_velocity,
        p.en_compress,
        p.en_key_range,
        p.en_delay,
        p.en_range,
        p.en_crescendo,
        p.en_subtick_reset,
        p.en_groove,
    ] {
        words.push(enabled.into());
    }
    words.push(p.groove as i16 as u16);
    assert_eq!(words.len(), 27);
    words
}

use son_parser::functions::process::{AttrFilterMode, NoteAttrParams};

pub fn attributes(key: u32, channel: u8, pitch: u8, velocity: u8, scale: i32) -> NoteAttrParams {
    use AttrFilterMode::*;
    let mut p = NoteAttrParams {
        pitch_lo: 40,
        pitch_hi: 84,
        velocity_lo: 41,
        velocity_hi: 102,
        position_start: 0,
        position_end: 1251 * scale,
        length_lo: 12 * scale,
        length_hi: 90 * scale,
        ..Default::default()
    };
    match key % 18 {
        0 => p.channel_equal = Some(channel),
        1 | 2 => {
            p.pitch_mode = Equal;
            p.pitch_lo = pitch;
            p.pitch_any_octave = key % 2 == 0;
        }
        3 => p.pitch_mode = Inside,
        4 => p.pitch_mode = Outside,
        5 => {
            p.velocity_mode = Equal;
            p.velocity_lo = velocity;
        }
        6 => p.velocity_mode = Inside,
        7 => p.velocity_mode = Outside,
        8 => p.position_mode = Equal,
        9 => p.position_mode = Inside,
        10 => p.position_mode = Outside,
        11 => {
            p.length_mode = Equal;
            p.length_lo = 48 * scale;
        }
        12 => p.length_mode = Inside,
        13 => p.length_mode = Outside,
        14 => {
            p.velocity_mode = Inside;
            p.length_mode = Inside;
            p.pitch_mode = Outside;
            p.position_mode = Outside;
        }
        _ => {}
    }
    let n = (key / 5) as u8;
    let set = |field: u8, val: u8| {
        (n.wrapping_mul(13).wrapping_add(field * 3) % 9 >= 2).then_some(if key % 11 == 4 {
            0
        } else {
            val
        })
    };
    p.attr1_enharmonic = set(1, (n % 5).wrapping_sub(2)).map(|v| v as i8);
    p.attr2_flag = set(2, 8 * (n % 2));
    p.attr3_mode = set(3, 32 * (n % 4));
    p.attr4_offset = set(4, (n % 31).wrapping_sub(15)).map(|v| v as i8);
    p.attr5_flag = set(5, 16 * ((n / 3) % 2));
    p.attr6_dir = set(6, 32 * (n % 3));
    p.attr7_stem = set(7, 4 * ((n / 3) % 4));
    p.attr8_glyph = set(8, n % 14);
    p.attr9_glyph = set(9, (n / 5) % 3);
    p.attr10_glyph = set(10, n % 11);
    p
}

pub fn packed_attrs(p: &NoteAttrParams) -> Vec<u16> {
    let mut b = [0u8; 62];
    b[0] = p.channel_equal.unwrap_or_default();
    b[20] = p.channel_equal.is_some() as u8;
    b[1..5].copy_from_slice(&[p.pitch_lo, p.pitch_hi, p.velocity_lo, p.velocity_hi]);
    b[21] = p.pitch_mode as u8;
    b[23] = p.velocity_mode as u8;
    for (i, v) in [
        p.attr1_enharmonic.map(|v| v as u8),
        p.attr2_flag,
        p.attr3_mode,
        p.attr4_offset.map(|v| v as u8),
        p.attr5_flag,
        p.attr6_dir,
        p.attr7_stem,
        p.attr8_glyph,
        p.attr9_glyph.map(|v| v + 0xf9),
        p.attr10_glyph.map(|v| v + 0xc7),
    ]
    .into_iter()
    .enumerate()
    {
        if let Some(value) = v {
            b[5 + i] = value;
            b[25 + i] = 1;
        }
    }
    b[37] = p.pitch_any_octave as u8;
    b[38] = p.position_mode as u8;
    b[39] = p.length_mode as u8;
    for (i, v) in [p.position_start, p.position_end, p.length_lo, p.length_hi]
        .into_iter()
        .enumerate()
    {
        b[40 + i * 4..44 + i * 4].copy_from_slice(&v.to_be_bytes());
    }
    b.chunks_exact(2)
        .map(|p| u16::from_be_bytes([p[0], p[1]]))
        .collect()
}

#[path = "groove.rs"]
mod groove;
use son_parser::image::{Event, SonImage, TICK_ORIGIN as T};

/// Each file contains 96 independent tracks. Reuse the timing probe's
/// performance and add score data, releases and controller messages.
pub fn probe(scale: u32) -> SonImage {
    let mut img = groove::probe(scale, 2, "quantize", 0, 0);
    for slot in 32..128_u16 {
        img.create_track(slot);
        let variant = (slot as u32 + scale * 3) % 16;
        let mut copy = groove::probe(scale, variant, "quantize", 0, 0);
        let t = copy.track_mut(groove::SLOT).unwrap();
        t.header[3] = (slot % 17) as u8;
        t.header[5] = (slot as i8 % 35 - 17) as u8;
        t.header[6] = (slot as i8 % 23 - 11) as u8;
        t.header[7] = (slot as i8 % 7 - 2) as u8;
        t.header[0x10..0x12].copy_from_slice(&(slot as i16 - 71).to_be_bytes());
        if slot % 3 == 0 {
            t.header[9..11].copy_from_slice(&[32, 70]);
        }
        for (index, event) in t.events.iter_mut().filter(|e| e.is_note_on()).enumerate() {
            if index % 5 == 0 {
                event.ext.push(Event::pack_ext([4, 16, 9, 8, 31, 0], 6));
                if index % 15 == 0 {
                    event.ext.push(Event::pack_ext([1, 2, 3, 4, 5, 6], 6));
                }
            }
        }
        t.insert_event(Event::new(0xa, 64, T + 57, 22, 3, 18));
        t.insert_event(Event::new(0xd, 39, T + 39, 0, 1, 16));
        t.insert_event(Event::new(0xe, 31, T + 18, 64, 2, 19));
        if slot % 7 == 0 {
            t.insert_event(Event::new(8, 47, 0, 64, 0, 17));
        }
        *img.track_mut(slot).unwrap() = t.clone();
    }
    img
}
