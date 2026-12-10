//! Apply a locator function as Notator SL 3.21 would after loading the song
//! (load upgrade first), for comparison with the program's own result:
//!
//!     fn_apply_locators IN OUT FUNCTION SLOT
//!
//! FUNCTION: cutin, cutout, reverse (SLOT = the track), cutmove, insmove
//! (SLOT = any track of the pattern).
use son_parser::functions::locators::*;
use son_parser::SonImage;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    let slot: u16 = a[4].parse().unwrap();
    let pattern = (slot - 16) / 16;
    let ok = match a[3].as_str() {
        "cutin" => cut_inside_locators(&mut img, slot),
        "cutout" => cut_outside_locators(&mut img, slot),
        "reverse" => reverse_inside_locators(&mut img, slot),
        "cutmove" => cut_and_move_pattern(&mut img, pattern),
        "insmove" => insert_and_move_pattern(&mut img, pattern),
        f => panic!("unknown function {f}"),
    };
    if !ok {
        eprintln!("function did nothing");
    }
    // FN_ARR_STATE_FROM=FILE: take the arrangement header bytes 0x16..0x1C,
    // where the program keeps screen state, from FILE.
    if let Ok(f) = std::env::var("FN_ARR_STATE_FROM") {
        let other = SonImage::parse(&std::fs::read(f).unwrap()).unwrap();
        let src = other.track(3).unwrap().header;
        img.track_mut(3).unwrap().header[0x16..0x1C].copy_from_slice(&src[0x16..0x1C]);
    }
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
