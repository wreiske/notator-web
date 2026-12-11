//! CLI helper to apply Loop 4 functions (`process-data`, `normalize`,
//! `note-attrs`, `extract-one`, `extract-all`, `lines-to-ch`) and diff against
//! live Notator SL 3.21 Hatari oracles.

use std::env;
use std::fs;
use std::process;

use son_parser::functions::lines::*;
use son_parser::functions::process::*;
use son_parser::image::*;
use son_parser::quantize::QuantizeMode;
use son_parser::SonImage;

fn load(p: &str) -> SonImage {
    let raw = fs::read(p).unwrap_or_else(|e| {
        eprintln!("read {p}: {e}");
        process::exit(1);
    });
    SonImage::parse(&raw).unwrap_or_else(|e| {
        eprintln!("parse {p}: {e}");
        process::exit(1);
    })
}

fn diff_son(a_path: &str, b_path: &str) {
    let a = load(a_path);
    let b = load(b_path);
    let mut diffs = 0usize;
    for i in 0..PARAMS_LEN {
        if matches!(i, 0x02..=0x03 | 0x326 | 0x384..=0x387 | 0x3D8..=0x3DF) {
            continue;
        }
        if a.params[i] != b.params[i] {
            eprintln!("hdr[0x{i:03X}]: A=0x{:02X} B=0x{:02X}", a.params[i], b.params[i]);
            diffs += 1;
        }
    }
    let ab: Vec<&Block> = a.blocks.iter().filter(|x| x.slot != SLOT_SENTINEL).collect();
    let bb: Vec<&Block> = b.blocks.iter().filter(|x| x.slot != SLOT_SENTINEL).collect();
    if ab.len() != bb.len() {
        eprintln!("block count: A={} B={}", ab.len(), bb.len());
        diffs += 1;
    }
    for (i, (x, y)) in ab.iter().zip(bb.iter()).enumerate() {
        if x.slot != y.slot {
            eprintln!("block[{i}] slot: A={} B={}", x.slot, y.slot);
            diffs += 1;
            continue;
        }
        match (&x.data, &y.data) {
            (BlockData::Track(ta), BlockData::Track(tb)) => {
                if ta.header != tb.header {
                    eprintln!("slot {} header differs:", x.slot);
                    for k in 0..TRACK_HEADER_LEN {
                        if ta.header[k] != tb.header[k] {
                            eprintln!("  +0x{k:02X}: A=0x{:02X} B=0x{:02X}", ta.header[k], tb.header[k]);
                        }
                    }
                    diffs += 1;
                }
                if ta.events != tb.events {
                    eprintln!("slot {} events differ: A={} B={}", x.slot, ta.events.len(), tb.events.len());
                    for (ei, (ea, eb)) in ta.events.iter().zip(tb.events.iter()).enumerate() {
                        if ea != eb {
                            eprintln!("  ev[{ei}]: A={:02X?} ext={:02X?} | B={:02X?} ext={:02X?}", ea.lead, ea.ext, eb.lead, eb.ext);
                            break;
                        }
                    }
                    diffs += 1;
                }
            }
            (BlockData::Raw(ra), BlockData::Raw(rb)) => {
                if ra[..ra.len().saturating_sub(2)] != rb[..rb.len().saturating_sub(2)] {
                    eprintln!("slot {} raw differs", x.slot);
                    diffs += 1;
                }
            }
            _ => {
                eprintln!("slot {} kind differs", x.slot);
                diffs += 1;
            }
        }
    }
    println!("{diffs} content differences ({} vs {} bytes)", a.to_bytes().len(), b.to_bytes().len());
    if diffs > 0 {
        process::exit(2);
    }
}

fn parse_priority(s: &str) -> LinePriority {
    match s {
        "low" | "2" => LinePriority::Low,
        "high" | "3" => LinePriority::High,
        _ => panic!("bad priority: {s}"),
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        eprintln!("missing subcommand");
        process::exit(1);
    }
    match args[1].as_str() {
        "normalize" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let against: Option<u16> = args.get(5).and_then(|s| if s == "-2" { None } else { Some(s.parse().unwrap()) });
            normalize_track(&mut img, slot, against);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "process-raw" | "process-full" => {
            // key=value pairs after SLOT
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let mut p = ProcessDataParams::from_track(&img, slot).unwrap_or_default();
            for kv in &args[5..] {
                let (k, v) = kv.split_once('=').unwrap();
                match k {
                    "ch" => { p.channel = v.parse().unwrap(); p.en_channel = true; }
                    "q" => { p.quantize_idx = v.parse().unwrap(); p.en_quantize = true; }
                    "qmode" => { p.quantize_mode = QuantizeMode::from_index(v.parse().unwrap()).unwrap(); }
                    "tr" => { p.transpose = v.parse().unwrap(); p.en_transpose = true; }
                    "vel" => { p.velocity_off = v.parse().unwrap(); p.en_velocity = true; }
                    "comp" => { p.compress = v.parse().unwrap(); p.en_compress = true; }
                    "klo" => { p.key_lowest = v.parse().unwrap(); p.en_key_range = true; }
                    "khi" => { p.key_highest = v.parse().unwrap(); p.en_key_range = true; }
                    "del" => { p.delay = v.parse().unwrap(); p.en_delay = true; }
                    "rs" => { p.range_start = v.parse().unwrap(); p.en_range = true; }
                    "re" => { p.range_end = v.parse().unwrap(); p.en_range = true; }
                    "cs" => { p.cresc_start = v.parse().unwrap(); p.en_crescendo = true; }
                    "ce" => { p.cresc_end = v.parse().unwrap(); p.en_crescendo = true; }
                    "sub" => { p.en_subtick_reset = v != "0"; }
                    "grv" => { p.groove = v.parse().unwrap(); p.en_groove = true; }
                    _ => panic!("unknown param {k}"),
                }
            }
            if args[1] == "process-raw" {
                process_data_raw(&mut img, slot, &p);
            } else {
                process_data(&mut img, slot, &p);
            }
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "note-attrs" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let mut p = NoteAttrParams::default();
            for kv in &args[5..] {
                let (k, v) = kv.split_once('=').unwrap();
                let fm = |x: &str| match x {
                    "0" => AttrFilterMode::All,
                    "1" => AttrFilterMode::Equal,
                    "2" => AttrFilterMode::Inside,
                    "3" => AttrFilterMode::Outside,
                    _ => panic!("bad mode"),
                };
                match k {
                    "ch" => p.channel_equal = Some(v.parse().unwrap()),
                    "pm" => p.pitch_mode = fm(v),
                    "plo" => p.pitch_lo = v.parse().unwrap(),
                    "phi" => p.pitch_hi = v.parse().unwrap(),
                    "poct" => p.pitch_any_octave = v != "0",
                    "vm" => p.velocity_mode = fm(v),
                    "vlo" => p.velocity_lo = v.parse().unwrap(),
                    "vhi" => p.velocity_hi = v.parse().unwrap(),
                    "posm" => p.position_mode = fm(v),
                    "poss" => p.position_start = v.parse().unwrap(),
                    "pose" => p.position_end = v.parse().unwrap(),
                    "lm" => p.length_mode = fm(v),
                    "llo" => p.length_lo = v.parse().unwrap(),
                    "lhi" => p.length_hi = v.parse().unwrap(),
                    "a1" => p.attr1_enharmonic = Some(v.parse().unwrap()),
                    "a2" => p.attr2_flag = Some(v.parse().unwrap()),
                    "a3" => p.attr3_mode = Some(v.parse().unwrap()),
                    "a4" => p.attr4_offset = Some(v.parse().unwrap()),
                    "a5" => p.attr5_flag = Some(v.parse().unwrap()),
                    "a6" => p.attr6_dir = Some(v.parse().unwrap()),
                    "a7" => p.attr7_stem = Some(v.parse().unwrap()),
                    "a8" => p.attr8_glyph = Some(v.parse().unwrap()),
                    "a9" => p.attr9_glyph = Some(v.parse().unwrap()),
                    "a10" => p.attr10_glyph = Some(v.parse().unwrap()),
                    _ => panic!("unknown attr param {k}"),
                }
            }
            process_note_attributes(&mut img, slot, &p);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "extract-one" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let prio = parse_priority(&args[5]);
            let d = extract_one_line(&mut img, slot, prio);
            eprintln!("extracted -> {d:?}");
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "extract-all" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let prio = parse_priority(&args[5]);
            let ds = extract_all_lines(&mut img, slot, prio);
            eprintln!("extracted all -> {ds:?}");
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "lines-to-ch" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let prio = parse_priority(&args[5]);
            lines_to_channels(&mut img, slot, prio);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "groove-range" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let grv: i8 = args[5].parse().unwrap();
            let qmode = args
                .iter()
                .find_map(|s| s.strip_prefix("qmode="))
                .map(|v| QuantizeMode::from_index(v.parse().unwrap()).unwrap())
                .unwrap_or(QuantizeMode::MusicalII);
            let range = if args.len() >= 8 && !args[6].starts_with("qmode=") {
                let s: i32 = args[6].parse().unwrap();
                let e: i32 = args[7].parse().unwrap();
                Some((
                    (s as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32,
                    (e as i64 + TICK_ORIGIN as i64).clamp(0, 0x000F_FFFF) as u32,
                ))
            } else {
                None
            };
            son_parser::quantize::groove_track_range(&mut img, slot, grv, range, false, qmode);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "hash" => {
            let mut img = load(&args[2]);
            if args.get(3).map(|s| s.as_str()) == Some("--mask-arr-ui") {
                if let Some(t3) = img.track_mut(3) {
                    t3.header[0x16] = 0;
                }
            }
            let mut h: u64 = 0xcbf2_9ce4_8422_2325;
            let mut eat = |b: &[u8]| {
                for &x in b {
                    h ^= x as u64;
                    h = h.wrapping_mul(0x100_0000_01b3);
                }
            };
            for (i, &b) in img.params.iter().enumerate() {
                let volatile = matches!(i, 0x02..=0x03 | 0x326 | 0x384..=0x387 | 0x3D8..=0x3DF);
                eat(&[if volatile { 0 } else { b }]);
            }
            for blk in img.blocks.iter().filter(|b| b.slot != SLOT_SENTINEL) {
                eat(&blk.slot.to_be_bytes());
                match &blk.data {
                    BlockData::Track(t) => {
                        eat(&t.header);
                        for e in &t.events {
                            eat(&e.lead);
                            for r in &e.ext {
                                eat(r);
                            }
                        }
                    }
                    BlockData::Raw(r) => eat(&r[..r.len().saturating_sub(2)]),
                }
            }
            println!("0x{h:016x}");
        }
        "diff-son" => diff_son(&args[2], &args[3]),
        other => {
            eprintln!("unknown subcommand: {other}");
            process::exit(1);
        }
    }
}
