//! Musically independent input for the Hatari and native edit tests.
//! No Rust-edited track is used as an expected answer.
use son_parser::adaptive::{read_adaptive_groove_set, write_adaptive_groove_set};
use son_parser::image::{track_slot, Event, SonImage, TICK_ORIGIN as T};
use son_parser::quantize::{write_user_groove, UserGrooveEntry};
use son_parser::song::P_HIGH_RESOLUTION;

pub const SLOT: u16 = 36; // P1 T5

pub fn probe(scale: u32, variant: u32, kind: &str, value: i8, arg: u8) -> SonImage {
    if variant == 32 {
        // One paired note and a controller. Linked and individual reads
        // return visibly different offsets after quantizing to sixteenths.
        let mut img = probe(scale, 0, kind, value, arg);
        let t = img.track_mut(SLOT).unwrap();
        t.events.clear();
        t.header[4] = 10;
        t.insert_note(T + 7, 12, 52, 100, 0);
        t.insert_event(Event::new(11, 7, T + 31, 80, 0, 16));
        return img;
    }
    let mut img = SonImage::parse(include_bytes!("../fixtures/AUTOLOAD.SON")).unwrap();
    img.set_param_u8(P_HIGH_RESOLUTION, (scale - 1) as u8);
    img.set_param_u8(0x32d, [1, 12, 24, 96][variant as usize % 4]);
    img.set_param_u8(0x32e, [0, 12, 65, 90][variant as usize % 4]);
    let tpl = track_slot(1, 0);
    img.create_track(tpl);
    img.create_track(SLOT);
    let t = img.track_mut(tpl).unwrap();
    t.set_name("Template");
    t.events.clear();
    for (start, key, vel) in [
        (0, 36, 100),
        (45, 36, 1),
        (47, 39, 127),
        (47, 41, 32),
        (91, 36, 88),
        (151, 37, 44),
    ] {
        t.insert_note(T + start * scale + (variant & 1), 7 * scale, key, vel, 9);
    }
    if variant % 3 != 0 {
        // Use both straight and odd loop lengths. Jump across whole cycles.
        let len = (if variant % 3 == 1 { 192 } else { 163 }) * scale;
        t.insert_event(Event::new(4, 0, T + len, 0, 0, 16));
    }
    let t = img.track_mut(SLOT).unwrap();
    t.events.clear();
    t.set_name("Probes");
    t.header[3] = 0;
    t.header[4] = 10;
    t.header[8] = match kind {
        "groove" => value as u8,
        "dynamic" => 1,
        _ => 0,
    };
    let mut seed = 1179 + variant * 65537;
    let mut pick = |max: u32| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 8) % max
    };
    // Free timing, triplets, ties, lead-in and tail, crossing pairs on
    // different channels, unpaired events, chord ordering and controllers.
    for j in 0..68 {
        let base = if j < 32 {
            j * 24
        } else if j < 64 {
            768 + (j - 32) * 32
        } else {
            3125 + (j - 64) * 48
        };
        let tick = T + (base + 1) * scale + pick(23 * scale) - 11 * scale;
        let key = (36 + pick(7)) as u8;
        let vel = (1 + pick(127)) as u8;
        let ch = pick(3) as u8;
        let len = 1 + pick(43 * scale);
        t.insert_event(Event::new(9, key, tick, vel, ch, 16));
        let (off, release) = if j % 4 == 0 { (8, 45) } else { (9, 0) };
        t.insert_event(Event::new(off, key, tick + len, release, ch, 16));
        if j % 7 == 0 {
            t.insert_note(tick, len + 3, key + 12, 1, ch);
        }
        if j % 5 == 0 {
            t.insert_event(Event::new(11, 64, tick + 3, 127, ch, 16));
        }
    }
    t.insert_event(Event::new(9, 98, T + 101, 127, 7, 16));
    t.insert_event(Event::new(8, 99, T + 117, 15, 7, 16));
    if variant % 2 == 1 {
        // Already displaced, including backwards movement on dequantize.
        t.header[4] = 4;
        for e in &mut t.events {
            if e.is_note_on() {
                let q = (pick(13) + 10) as u8;
                *e = Event::new(9, e.data1(), e.position(), e.data2(), e.channel(), q);
            }
        }
    }
    // The 3.21 filter is entered through a special first-record path.
    // Cover both encodings of a leading release, displaced channel data
    // and the exact same events after a non-note.
    if (6..12).contains(&variant) {
        let lead = T - 97;
        let mut intro = |status, key, dt, data2| {
            t.insert_event(Event::new(status, key, lead + dt, data2, 3, 23));
        };
        match variant {
            6 => intro(9, 42, 0, 0),
            7 => intro(8, 42, 0, 62),
            8 => intro(11, 42, 0, 44),
            9 => intro(7, 3, 0, 1),
            10 => {
                intro(11, 42, 0, 47);
                intro(9, 42, 13, 0);
            }
            11 => {
                intro(8, 42, 0, 44);
                intro(9, 42, 13, 0);
                intro(8, 42, 31, 64);
            }
            _ => unreachable!(),
        }
    }
    // A note edited near tick zero can move through the 20-bit boundary.
    // Also probe release position zero, the "no partner" return value.
    if (12..16).contains(&variant) {
        let (at, q, release) = match variant {
            12 => (0, 17, Some(10)),
            13 => (0, 12, Some(0)),
            14 => (8, 22, None),
            15 => (0xF_FFE0, 10, Some(0xF_FFF2)),
            _ => unreachable!(),
        };
        t.insert_event(Event::new(9, 7, at, 83, 4, q));
        if let Some(end) = release {
            t.insert_event(Event::new(8, 7, end, 39, 4, 16));
        }
    }
    if variant >= 16 {
        // The final in-place sort also runs after Dynamic and a groove
        // with strength zero. Tie the attacks in descending pitch order.
        for dt in [0, 47] {
            for key in [75, 68, 54] {
                let vel = if dt == 0 { key + 9 } else { 0 };
                t.events
                    .push(Event::new(9, key, T + (4400 + dt) * scale, vel, 3, 16));
            }
        }
        if matches!(variant, 18 | 21) {
            t.insert_event(Event::new(4, 0, T + 480 * scale, 0, 0, 16));
        }
        if variant == 19 {
            // A note display extension immediately after an attack.
            let tpl = img.track_mut(tpl).unwrap();
            tpl.events[0].ext.push([0xc0, 0x80, 0, 0, 0x80, 0]);
        }
        if variant == 20 {
            // The same marker after a score control at a positive tick.
            let mut e = Event::new(7, 60, T + 81 * scale, 0, 2, 16);
            e.ext.push([0xc0, 0, 5, 0, 0x80, 0x80]);
            img.track_mut(tpl).unwrap().insert_event(e);
        }
    }
    let idx = if kind == "groove" && value > 0 {
        value as usize - 1
    } else {
        0
    };
    let user = UserGrooveEntry {
        pattern: 1,
        track: if matches!(variant, 16..=18 | 21) {
            4
        } else {
            0
        },
        dynamic: if kind == "dynamic" { arg } else { 0 },
        range: if variant >= 16 {
            96
        } else {
            [48, 96, 24, 64, 0, 127][variant as usize % 6]
        },
        strength: if (16..23).contains(&variant) {
            63
        } else {
            [100, 77, 54, 1, 100, 0][variant as usize % 6]
        },
    };
    assert!(write_user_groove(&mut img, idx, &user));
    if kind == "custom" {
        let set = (value - 11) as usize;
        let mut cfg = read_adaptive_groove_set(&img, set).unwrap();
        let c = match arg {
            0 => [11, 10, 10, 10], // user template
            1 => [-18, 10, 10, 10],
            2 => [-3, 10, 10, 10], // double pass
            3 => [4, 4, 4, 4],     // exact tie, different outputs
            4 => [4, 5, 11, -18],
            5 => [-15, -16, -17, -18],
            6 => [0, 1, 2, 3],
            7 => [4, 5, 6, 7],
            _ => [-(arg as i8 - 7), 10, 10, 10],
        };
        cfg.cand = [10; 8];
        cfg.cand[..4].copy_from_slice(&c);
        cfg.out_quant = [10; 8];
        cfg.flag = 0;
        cfg.min_hits = [0; 8];
        cfg.weight = [7; 8];
        cfg.range = [48; 8];
        cfg.len = [if scale == 2 { 2 } else { 0 }; 8];
        if arg == 2 {
            cfg.flag = 1;
            cfg.out_quant[0] = 11;
        }
        if arg == 3 {
            cfg.out_quant[..4].copy_from_slice(&[-3, -4, -5, -6]);
        }
        if (4..8).contains(&arg) {
            cfg.len[..4].copy_from_slice(&[2, 2, 4, 4]);
            cfg.weight[..4].copy_from_slice(&[10, 12, 7, 6]);
            cfg.min_hits[..4].copy_from_slice(&[2, 1, 0, 1]);
            cfg.range[..4].copy_from_slice(&[0, 12, 24, 48]);
            cfg.bonus = 9;
            cfg.out_quant[0] = -18;
            cfg.out_quant[1] = 11;
            cfg.flag = (variant % 2) as i8;
        }
        assert!(write_adaptive_groove_set(&mut img, set, &cfg));
    }
    if (24..32).contains(&variant) {
        // Feed the actual export to the original application. Keep the
        // unedited source in the song as well as the new grid.
        mark_source(&mut img, variant, scale);
        let data = son_parser::groove_template::clean_copy(&img, idx, user).unwrap();
        return SonImage::parse(&data).unwrap();
    }
    img
}

pub fn mark_source(img: &mut SonImage, variant: u32, scale: u32) {
    let tpl = img.track_mut(track_slot(1, 0)).unwrap();
    let mut comment = Event::new(7, 60, T, 0, 2, 16);
    comment.ext.push([0xc0, 0, 5, 0, 0x80, 0x80]);
    let flag = Event::new(4, 0, T, 0, 0, 16);
    tpl.events[0].set_position(T);
    match variant {
        24 => tpl.events.insert(1, comment),
        25 => tpl.events.insert(1, flag),
        26 => tpl.events[0].ext.push([0xc0, 0x80, 0, 0, 0x80, 0]),
        27 => {
            comment.set_position(T + 43 * scale);
            tpl.insert_event(comment);
        }
        28 => {
            tpl.events[0].set_position(T - 9);
            comment.set_position(T - 7);
            tpl.events.insert(1, comment);
        }
        29 => {
            comment.ext.push([0xcf, 0x80, 0, 0, 0, 0]);
            tpl.events.insert(1, comment);
        }
        30 => {
            tpl.events[0].ext.push([0xc0, 0, 0, 0, 0, 0]);
            tpl.events.insert(1, flag);
        }
        31 => {
            comment.set_position(T + 60 * scale);
            tpl.insert_event(comment);
            tpl.insert_event(Event::new(4, 0, T + 64 * scale, 0, 0, 16));
        }
        _ => unreachable!(),
    }
}
