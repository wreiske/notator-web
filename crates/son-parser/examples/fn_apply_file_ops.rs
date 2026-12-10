//! Apply a File-menu or MIDI operation to a `.SON` image and compare against a
//! live Notator SL 3.21 Hatari oracle.
//!
//! Usage:
//!   fn_apply_file_ops new-song OUT.SON
//!   fn_apply_file_ops new-pattern IN.SON OUT.SON PAT UPPER_HALF
//!   fn_apply_file_ops new-arrange IN.SON OUT.SON
//!   fn_apply_file_ops save-arr IN.SON OUT.ARR
//!   fn_apply_file_ops load-arr IN.SON IN.ARR OUT.SON
//!   fn_apply_file_ops save-seq IN.SON SLOT OUT.SEQ
//!   fn_apply_file_ops load-seq IN.SON SLOT IN.SEQ OUT.SON
//!   fn_apply_file_ops save-pat IN.SON PAT OUT.PAT
//!   fn_apply_file_ops load-pat IN.SON PAT IN.PAT OUT.SON [STEM]
//!   fn_apply_file_ops export-mid IN.SON PAT OUT.MID
//!   fn_apply_file_ops import-mid IN.SON PAT IN.MID OUT.SON
//!   fn_apply_file_ops diff-son A.SON B.SON

use std::env;
use std::fs;
use std::process;

use son_parser::file_ops::*;
use son_parser::image::*;
use son_parser::midi_export::export_pattern_to_midi_321;
use son_parser::midi_import::import_midi;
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
                if ta.leading_ext != tb.leading_ext {
                    eprintln!("slot {} leading_ext differs: A={} B={}", x.slot, ta.leading_ext.len(), tb.leading_ext.len());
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
                let la = &ra[..ra.len().saturating_sub(2)];
                let lb = &rb[..rb.len().saturating_sub(2)];
                if la != lb {
                    eprintln!("slot {} raw differs: len A={} B={}", x.slot, ra.len(), rb.len());
                    for k in 0..la.len().min(lb.len()) {
                        if la[k] != lb[k] {
                            eprintln!("  raw[0x{k:04X}]: A=0x{:02X} B=0x{:02X}", la[k], lb[k]);
                            break;
                        }
                    }
                    diffs += 1;
                }
            }
            _ => {
                eprintln!("slot {} block kind differs", x.slot);
                diffs += 1;
            }
        }
    }
    println!("{diffs} content differences ({} vs {} bytes)", a.to_bytes().len(), b.to_bytes().len());
    if diffs > 0 {
        process::exit(2);
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        eprintln!("missing subcommand");
        process::exit(1);
    }
    match args[1].as_str() {
        "new-song" => {
            let img = new_song();
            fs::write(&args[2], img.to_bytes()).unwrap();
        }
        "new-pattern" => {
            let mut img = load(&args[2]);
            let pat: u16 = args[4].parse().unwrap();
            let upper: bool = args[5] != "0";
            let n = new_pattern(&mut img, pat, upper);
            eprintln!("deleted {n} tracks");
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "new-arrange" => {
            let mut img = load(&args[2]);
            assert!(new_arrange(&mut img));
            fs::write(&args[3], img.to_bytes()).unwrap();
        }
        "save-arr" => {
            let img = load(&args[2]);
            let data = save_arr(&img).unwrap();
            fs::write(&args[3], data).unwrap();
        }
        "load-arr" => {
            let mut img = load(&args[2]);
            let data = fs::read(&args[3]).unwrap();
            load_arr(&mut img, &data, false).unwrap();
            fs::write(&args[4], img.to_bytes()).unwrap();
        }
        "save-seq" => {
            let img = load(&args[2]);
            let slot: u16 = args[3].parse().unwrap();
            let data = save_seq(&img, slot).unwrap();
            fs::write(&args[4], data).unwrap();
        }
        "load-seq" => {
            let mut img = load(&args[2]);
            let slot: u16 = args[3].parse().unwrap();
            let data = fs::read(&args[4]).unwrap();
            load_seq(&mut img, slot, &data).unwrap();
            fs::write(&args[5], img.to_bytes()).unwrap();
        }
        "save-pat" => {
            let img = load(&args[2]);
            let pat: u16 = args[3].parse().unwrap();
            let data = save_pat(&img, pat).unwrap();
            fs::write(&args[4], data).unwrap();
        }
        "load-pat" => {
            let mut img = load(&args[2]);
            let pat: u16 = args[3].parse().unwrap();
            let data = fs::read(&args[4]).unwrap();
            let stem = args.get(6).map(String::as_str);
            let rep = load_pat(&mut img, pat, &data, stem).unwrap();
            eprintln!("loaded={:?} skipped={:?}", rep.loaded_slots, rep.skipped_occupied);
            fs::write(&args[5], img.to_bytes()).unwrap();
        }
        "export-mid" => {
            let img = load(&args[2]);
            let pat: u16 = args[3].parse().unwrap();
            let data = export_pattern_to_midi_321(&img, pat).unwrap();
            fs::write(&args[4], data).unwrap();
        }
        "import-mid" => {
            let mut img = load(&args[2]);
            let pat: u16 = args[3].parse().unwrap();
            let data = fs::read(&args[4]).unwrap();
            let rep = import_midi(&mut img, pat, &data).unwrap();
            eprintln!("imported={:?}", rep);
            fs::write(&args[5], img.to_bytes()).unwrap();
        }
        "diff-son" => diff_son(&args[2], &args[3]),
        other => {
            eprintln!("unknown subcommand: {other}");
            process::exit(1);
        }
    }
}
