//! Compare two songs by content: header bytes (minus the fields the program
//! stamps on every save) and every block except the sentinel's scratch bytes.
//! Usage: content_diff A.SON B.SON
use son_parser::image::*;
use son_parser::SonImage;
fn volatile(i: usize) -> bool {
    matches!(i, 0x02..=0x03 | 0x326 | 0x384..=0x387 | 0x3D8..=0x3DF)
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (x, y) = (SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap(), SonImage::parse(&std::fs::read(&a[2]).unwrap()).unwrap());
    let mut diffs = 0;
    for i in 0..x.params.len() {
        if x.params[i] != y.params[i] && !volatile(i) {
            println!("header {i:#05x}: {:02x} -> {:02x}", x.params[i], y.params[i]);
            diffs += 1;
        }
    }
    let slots = |m: &SonImage| m.blocks.iter().map(|b| b.slot).collect::<Vec<_>>();
    if slots(&x) != slots(&y) {
        println!("slot lists differ: {:?} vs {:?}", slots(&x), slots(&y));
        diffs += 1;
    }
    for b in &x.blocks {
        if b.slot == SLOT_SENTINEL { continue }
        match (x.track(b.slot), y.track(b.slot)) {
            (Some(p), Some(q)) => {
                if p.header != q.header { println!("slot {} header differs", b.slot); diffs += 1; }
                if p.events != q.events { println!("slot {} events differ ({} vs {})", b.slot, p.events.len(), q.events.len()); diffs += 1; }
            }
            _ => {
                let i = y.block_index(b.slot);
                if i.map(|i| &y.blocks[i].data) != Some(&b.data) { println!("slot {} raw block differs", b.slot); diffs += 1; }
            }
        }
    }
    println!("{} bytes vs {} bytes, {diffs} content differences", std::fs::metadata(&a[1]).unwrap().len(), std::fs::metadata(&a[2]).unwrap().len());
}
