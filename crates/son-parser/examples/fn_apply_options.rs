//! CLI helper to apply Loop 5 operations (`hi-res`, `map-edit`, `fittime-calc`,
//! `fittime-insert`, `fittime-song-tempo`, `hash`, `diff-son`) and diff against
//! live Notator SL 3.21 Hatari oracles.

use std::env;
use std::fs;
use std::process;

use son_parser::image::*;
use son_parser::options::*;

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
                            eprintln!(
                                "  ev[{ei}]: A={:02X?} ext={:02X?} | B={:02X?} ext={:02X?}",
                                ea.lead, ea.ext, eb.lead, eb.ext
                            );
                            break;
                        }
                    }
                    diffs += 1;
                }
            }
            (BlockData::Raw(ra), BlockData::Raw(rb)) => {
                let la = &ra[..ra.len().saturating_sub(2)];
                let lb = &rb[..rb.len().saturating_sub(2)];
                if la != lb {
                    eprintln!("slot {} raw differs (len {} vs {})", x.slot, la.len(), lb.len());
                    for (off, (&ba, &bb)) in la.iter().zip(lb.iter()).enumerate() {
                        if ba != bb {
                            eprintln!("  +0x{off:04X} (body+0x{:04X}): A=0x{ba:02X} B=0x{bb:02X}", off.saturating_sub(0x2C));
                            break;
                        }
                    }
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

fn content_hash(img: &SonImage) -> u64 {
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
    h
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        eprintln!("missing subcommand");
        process::exit(1);
    }
    match args[1].as_str() {
        "hi-res" => {
            let mut img = load(&args[2]);
            let enable = args[4] != "0";
            let ok = set_hi_res_1536(&mut img, enable);
            eprintln!("set_hi_res_1536({enable}) -> {ok}");
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "map-edit" => {
            let mut img = load(&args[2]);
            let idx: usize = args[4].parse().unwrap();
            let op = match args[5].as_str() {
                "invert" => MapEditOp::Invert,
                "reverse" => MapEditOp::Reverse,
                "init" => MapEditOp::Initialize,
                "smooth" => MapEditOp::Smooth,
                "smooth-ext" => MapEditOp::SmoothPreserveExtrema,
                o => panic!("unknown op {o}"),
            };
            assert!(edit_song_universal_map(&mut img, idx, op));
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "fittime-insert" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[4].parse().unwrap();
            let mut st = FittimeState {
                start_tick: args[5].parse().unwrap(),
                end_tick: args[6].parse().unwrap(),
                smpte_subframes: args[7].parse().unwrap(),
                tempo_10000: args[8].parse().unwrap(),
            };
            assert!(st.insert_tempo_event(&mut img, slot));
            eprintln!("after insert: start={} end={}", st.start_tick, st.end_tick);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "fittime-song-tempo" => {
            let mut img = load(&args[2]);
            let st = FittimeState {
                tempo_10000: args[4].parse().unwrap(),
                ..Default::default()
            };
            st.set_song_tempo(&mut img);
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "fittime-calc" => {
            // fittime-calc <obj: 10|8|4> <fps: 0..3> <hi_res: 0|1> <bar_ticks> <start> <end> <smpte> <tempo>
            let obj: u16 = args[2].parse().unwrap();
            let fps = SmpteFps::from_code(args[3].parse().unwrap());
            let hi_res = args[4] != "0";
            let bar: i32 = args[5].parse().unwrap();
            let mut st = FittimeState {
                start_tick: args[6].parse().unwrap(),
                end_tick: args[7].parse().unwrap(),
                smpte_subframes: args[8].parse().unwrap(),
                tempo_10000: args[9].parse().unwrap(),
            };
            if obj == 0x0A {
                st.compute_end_tick(fps, hi_res);
            } else {
                st.compute_tempo(fps, hi_res, bar, obj == 0x08);
            }
            println!(
                "start={} end={} smpte={} tempo={}",
                st.start_tick, st.end_tick, st.smpte_subframes, st.tempo_10000
            );
        }
        "hash" => {
            let img = load(&args[2]);
            println!("0x{:016x}", content_hash(&img));
        }
        "diff-son" => diff_son(&args[2], &args[3]),
        other => {
            eprintln!("unknown subcommand {other}");
            process::exit(1);
        }
    }
}
