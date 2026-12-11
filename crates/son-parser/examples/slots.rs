//! List the track slots of a song with their event counts.
use son_parser::image::BlockData;
use son_parser::SonImage;

fn main() {
    let p = std::env::args().nth(1).expect("usage: slots FILE");
    let img = SonImage::parse(&std::fs::read(p).unwrap()).unwrap();
    for b in &img.blocks {
        if let BlockData::Track(t) = &b.data {
            if !t.events.is_empty() {
                print!("{}:{} ", b.slot, t.events.len());
            }
        }
    }
    println!();
}
