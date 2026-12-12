//! Content fingerprints of saves captured by tools/oracle/edits321.py.
//! Includes untouched tracks, existing timing memory and both resolutions.
mod common;

use son_parser::functions::{change_speed, delete_short_notes, force_legato, overlap_correction};
use son_parser::quantize::{
    dynamic_track, groove_track, length_track, quantize_track, LengthOp, QuantizeMode,
};
use son_parser::{upgrade, SonImage};
use std::path::Path;

const LENGTH: [LengthOp; 7] = [
    LengthOp::Quantize,
    LengthOp::QuantizeMin,
    LengthOp::Minimum,
    LengthOp::Maximum,
    LengthOp::Fixed,
    LengthOp::Add,
    LengthOp::Subtract,
];

#[test]
fn captured_edits_match_321() {
    let mut differences = Vec::new();
    let fixture = include_str!("fixtures/edits321.txt");
    assert_eq!(fixture.lines().count(), 606);
    for row in fixture.lines() {
        let fields: Vec<_> = row.split_whitespace().collect();
        let [song, slot, op, value, arg, hash] = fields[..] else {
            panic!("{row}")
        };
        let slot = slot.parse::<u16>().unwrap();
        let value = value.parse::<i8>().unwrap();
        let arg = arg.parse::<u16>().unwrap();
        let demo = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../public/demos")
            .join(song);
        let mut img = SonImage::parse(&std::fs::read(demo).unwrap()).unwrap();
        if op == "quantize" && arg == 2 {
            img.set_param_u8(0x32d, 24);
            img.set_param_u8(0x32e, 30);
        }
        if op == "groove" && value > 0 {
            let i = value as usize - 1;
            img.set_param_u8(0x330 + i, (arg % 16) as u8);
            img.set_param_u8(0x340 + i, (arg / 16 - 1) as u8);
            img.set_param_u8(0x350 + i, 48);
            img.set_param_u8(0x360 + i, 75);
        }
        if op == "dynamic" {
            img.track_mut(slot).unwrap().header[8] = 1;
            img.set_param_u8(0x330, ((value as u8) << 4) | (arg % 16) as u8);
            img.set_param_u8(0x340, (arg / 16 - 1) as u8);
            img.set_param_u8(0x350, 48);
            img.set_param_u8(0x360, 75);
        }
        upgrade::upgrade(&mut img);
        let ok = match op {
            "quantize" => quantize_track(
                &mut img,
                slot,
                value as u8,
                QuantizeMode::from_index(arg as u8).unwrap(),
            ),
            "dynamic" => dynamic_track(&mut img, slot, 1).is_some(),
            "groove" => groove_track(&mut img, slot, value),
            "length" => length_track(&mut img, slot, LENGTH[value as usize - 10], arg.into()),
            "speed" => change_speed(&mut img, slot, value == 1),
            "short" => delete_short_notes(&mut img, slot, value as u32),
            "legato" => force_legato(&mut img, slot),
            "overlap" => overlap_correction(&mut img, slot, arg == 2),
            _ => panic!("{row}"),
        };
        let got = common::content_hash(&img);
        if !ok || got != u64::from_str_radix(hash, 16).unwrap() {
            differences.push(format!("{row} got {got:016x} (applied {ok})"));
            if let Some(dir) = std::env::var_os("SON_321_DUMP") {
                let name = format!(
                    "{}-{slot}-{op}-{value}-{arg}.rust.SON",
                    song.trim_end_matches(".SON")
                );
                std::fs::write(Path::new(&dir).join(name), img.to_bytes()).unwrap();
            }
        }
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes, "{row}");
    }
    assert!(
        differences.is_empty(),
        "{} differ from 3.21\n{}",
        differences.len(),
        differences.join("\n")
    );
}
