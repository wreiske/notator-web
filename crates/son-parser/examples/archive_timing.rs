//! Inventory real tracks for the emulator, or compare a batch of independently saved edits.
//! Used by tools/oracle/archive321.py. No filenames or musical content go in fixtures.
#[path = "../tests/common/process.rs"]
mod process;
use serde_json::json;
use son_parser::functions::process::{normalize_track, process_note_attributes, ProcessSession};
use son_parser::image::SonImage;
use son_parser::quantize::{groove_track, quantize_track, QuantizeMode};
use son_parser::upgrade::upgrade;
use std::fs;
use std::path::Path;

fn read(path: &str) -> SonImage {
    SonImage::parse(&fs::read(path).unwrap()).unwrap()
}

fn main() {
    let args = std::env::args().collect::<Vec<_>>();
    if args[1] == "--probes" {
        let dir = Path::new(&args[2]);
        fs::create_dir_all(dir).unwrap();
        for scale in [1, 2] {
            let path = dir.join(format!("{scale:03}.out.SON"));
            let bytes = process::probe(scale).to_bytes();
            if path.exists() {
                assert_eq!(
                    fs::read(&path).unwrap(),
                    bytes,
                    "Use a fresh probe directory"
                );
            } else {
                fs::write(path, bytes).unwrap();
            }
        }
        return;
    }
    let mut img = read(&args[1]);
    let suite = args[2].as_str();
    let seed = args[3].parse::<u32>().unwrap();
    let orig = read(&args[4]);
    let mut slots = img
        .blocks
        .iter()
        .filter(|b| b.slot >= 32)
        .map(|b| b.slot)
        .collect::<Vec<_>>();
    slots.sort();
    let mut plan = vec![];
    let mut attacks = 0;
    let mut params = std::collections::BTreeMap::new();
    let mut attrs = std::collections::BTreeMap::new();
    let processing = matches!(suite, "process-grid" | "mix" | "range");
    for slot in slots {
        let Some(t) = img.track(slot) else { continue };
        let n = t.events.iter().filter(|e| e.is_note_on()).count();
        if t.events.is_empty() || n == 0 && !processing && suite != "normalize" {
            continue;
        }
        let key = seed * 257 + slot as u32;
        let q = t.header[4];
        let mut mode = 1;
        let value = match suite {
            "off" => 10,
            "restore" => orig.track(slot).unwrap().header[4].min(18) as i8,
            "adaptive" => (11 + key % 8) as i8,
            "preset" => -(1 + (key % 18) as i8),
            "normalize" | "attrs" => 0,
            "grid" | "process-grid" | "mix" | "range" => {
                mode = (key % 6) as u8;
                ((key / 6) % 10) as i8
            }
            _ => panic!("Unknown suite"),
        };
        if processing {
            let p = process::parameters(
                suite,
                key,
                mode,
                value as u8,
                (img.ticks_per_quarter() / 192) as i32,
            );
            params.insert(slot, p);
        } else if suite == "attrs" {
            let first = t.events.iter().find(|e| e.is_note_on()).unwrap();
            attrs.insert(
                slot,
                process::attributes(
                    key,
                    first.channel(),
                    first.data1(),
                    first.data2(),
                    (img.ticks_per_quarter() / 192) as i32,
                ),
            );
        }
        if value < 0 {
            img.track_mut(slot).unwrap().header[8] = value as u8;
        }
        attacks += n;
        plan.push((slot, q, value, mode));
    }
    if let Some(before) = args.get(5) {
        assert_ne!(Path::new(before), Path::new(&args[1]));
        fs::write(before, img.to_bytes()).unwrap();
    }
    let mut diffs = vec![];
    if let Some(after) = args.get(6) {
        upgrade(&mut img);
        let actual = read(after);
        let mut session = ProcessSession::default();
        for &(slot, _, value, mode) in &plan {
            if processing {
                session.run(&mut img, slot, &params[&slot]);
            } else if suite == "attrs" {
                process_note_attributes(&mut img, slot, &attrs[&slot]);
            } else if suite == "normalize" {
                normalize_track(&mut img, slot, None);
            } else if value < 0 {
                assert!(groove_track(&mut img, slot, value));
            } else {
                assert!(quantize_track(
                    &mut img,
                    slot,
                    value as u8,
                    QuantizeMode::from_index(mode).unwrap()
                ));
            }
            let ours = img.track(slot).unwrap();
            let theirs = actual.track(slot).expect("missing target track");
            let h = ours.header != theirs.header;
            if h || ours.events != theirs.events {
                let mut changed = ours.events.len().abs_diff(theirs.events.len());
                let mut first = None;
                for (i, (x, y)) in ours.events.iter().zip(&theirs.events).enumerate() {
                    if x != y {
                        changed += 1;
                        first.get_or_insert(i);
                    }
                }
                diffs.push(json!({"slot":slot,"target":value,"mode":mode,"first":first,"changes":changed,"header":h}));
            }
        }
        if let Some(result) = args.get(7) {
            fs::write(result, img.to_bytes()).unwrap();
        }
    }
    let settings = params
        .into_iter()
        .map(|(slot, p)| (slot, process::packed(&p)))
        .chain(
            attrs
                .into_iter()
                .map(|(slot, p)| (slot, process::packed_attrs(&p))),
        )
        .collect::<std::collections::BTreeMap<_, _>>();
    println!(
        "{}",
        json!({"plan":plan,"notes":attacks,"diffs":diffs,"settings":settings})
    );
}
