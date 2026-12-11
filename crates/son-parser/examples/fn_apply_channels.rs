//! Apply Extract One Channel, Demix All Channels or Mixdown 16 Tracks as
//! Notator SL 3.21 would after loading the song (load upgrade first), for
//! comparison with the program's own result:
//!
//!     fn_apply_channels IN OUT FUNCTION SLOT [ARG...]
//!
//! FUNCTION: extract DST CHANNEL(1-16), demix ANSWER (1 = skip occupied
//! tracks, else stop), mixdown.
use son_parser::functions::channels::*;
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
        // false also when no event was on the channel (no track created).
        "extract" => {
            extract_channel(&mut img, slot, arg(5) as u16, arg(6) as u8);
            true
        }
        "demix" => demix_channels(&mut img, slot, a.get(5).is_none_or(|v| v == "1")),
        "mixdown" => mixdown(&mut img, slot),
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
