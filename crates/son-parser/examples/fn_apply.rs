//! Apply a track function as Notator SL 3.21 would after loading the song
//! (load upgrade first), for comparison with the program's own result:
//!
//!     fn_apply IN OUT FUNCTION SLOT [ARG]
//!
//! FUNCTION: double, half, delshort ARG, rebuild ARG (worker, channels ignored)
use son_parser::functions::*;
use son_parser::SonImage;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    let slot: u16 = a[4].parse().unwrap();
    let arg = |i: usize| -> u32 {
        let s = &a[i];
        s.strip_prefix("0x").map_or_else(
            || s.parse().unwrap(),
            |h| u32::from_str_radix(h, 16).unwrap(),
        )
    };
    let ok = match a[3].as_str() {
        "double" => change_speed(&mut img, slot, true),
        "half" => change_speed(&mut img, slot, false),
        "delshort" => delete_short_notes(&mut img, slot, arg(5)),
        "rebuild" => rebuild_notes(&mut img, slot, true, arg(5)),
        "legato" => force_legato(&mut img, slot),
        "overlap" => overlap_correction(&mut img, slot, a.get(5).is_some_and(|v| v == "2")),
        "undo" => undo_track(&mut img).is_some(),
        "quantize" => son_parser::quantize::quantize_track(
            &mut img,
            slot,
            arg(5) as u8,
            son_parser::quantize::QuantizeMode::from_index(a.get(6).map_or(1, |s| s.parse().unwrap()))
                .unwrap(),
        ),
        "groove" => son_parser::quantize::groove_track(&mut img, slot, a[5].parse::<i8>().unwrap()),
        f => panic!("unknown function {f}"),
    };
    assert!(ok, "function did nothing");
    // FN_ARR_STATE_FROM=FILE: take the arrangement header bytes 0x16..0x1C,
    // where the program keeps screen state, from FILE.
    if let Ok(f) = std::env::var("FN_ARR_STATE_FROM") {
        let other = SonImage::parse(&std::fs::read(f).unwrap()).unwrap();
        let src = other.track(3).unwrap().header;
        img.track_mut(3).unwrap().header[0x16..0x1C].copy_from_slice(&src[0x16..0x1C]);
    }
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
