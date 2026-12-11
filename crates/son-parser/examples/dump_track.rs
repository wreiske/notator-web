//! Print a track's header and events as hex: dump_track FILE SLOT
use son_parser::image::BlockData;
use son_parser::SonImage;

fn hex(b: &[u8]) -> String {
    b.iter()
        .map(|x| format!("{x:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    let slot: u16 = a[2].parse().unwrap();
    for b in img.blocks.iter().filter(|b| b.slot == slot) {
        if let BlockData::Track(t) = &b.data {
            println!("hdr {}", hex(&t.header));
            for e in &t.events {
                print!("{}", hex(&e.lead));
                for r in &e.ext {
                    print!(" | {}", hex(r));
                }
                println!();
            }
        }
    }
}
