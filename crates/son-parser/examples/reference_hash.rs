//! Fingerprint saves from Hatari using the integration tests' volatile-field rules.
#[path = "../tests/common/mod.rs"]
mod common;
use son_parser::{image::SLOT_ARRANGE, SonImage};

fn main() {
    for path in std::env::args_os().skip(1) {
        let mut image = SonImage::parse(&std::fs::read(&path).unwrap()).unwrap();
        // The redraws for e.g. Legato change the arrange window's screen
        // state. Preserve the input UI as in tests/functions_events.rs.
        let input = std::path::Path::new(&path)
            .with_extension("")
            .with_extension("in.SON");
        let src = SonImage::parse(&std::fs::read(input).unwrap()).unwrap();
        if let (Some(dst), Some(old)) = (image.track_mut(SLOT_ARRANGE), src.track(SLOT_ARRANGE)) {
            dst.header[0x16..0x1c].copy_from_slice(&old.header[0x16..0x1c]);
        }
        println!("{:016x}", common::content_hash(&image));
    }
}
