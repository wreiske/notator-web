//! Compare the library's upgrade with 3.21's resaves: upgrade_check DIR
//! (NNN.in.SON / NNN.out.SON pairs). Prints songs whose upgraded content
//! differs from what 3.21 wrote.
use son_parser::image::*;
use son_parser::SonImage;
fn volatile(i: usize) -> bool {
    matches!(i, 0x02..=0x03 | 0x326 | 0x384..=0x387 | 0x3D8..=0x3DF)
}
fn main() {
    let dir = std::env::args().nth(1).unwrap();
    let (mut same, mut all) = (0, 0);
    for i in 1..400 {
        let (Ok(da), Ok(db)) = (std::fs::read(format!("{dir}/{i:03}.in.SON")), std::fs::read(format!("{dir}/{i:03}.out.SON"))) else { continue };
        let (Ok(mut x), Ok(y)) = (SonImage::parse(&da), SonImage::parse(&db)) else { continue };
        let rep = son_parser::upgrade::upgrade(&mut x);
        all += 1;
        let mut d = Vec::new();
        for k in 0..0x400 {
            if x.params[k] != y.params[k] && !volatile(k) { d.push(format!("h{k:03x}:{:02x}/{:02x}", x.params[k], y.params[k])); }
        }
        let sx: Vec<u16> = x.blocks.iter().map(|b| b.slot).collect();
        let sy: Vec<u16> = y.blocks.iter().map(|b| b.slot).collect();
        if sx != sy { d.push("block order".into()); }
        for b in &x.blocks {
            if b.slot == SLOT_SENTINEL { continue }
            let Some(j) = y.block_index(b.slot) else { d.push(format!("slot {} missing", b.slot)); continue };
            match (&b.data, &y.blocks[j].data) {
                (BlockData::Track(p), BlockData::Track(q)) => {
                    for k in 0..TRACK_HEADER_LEN { if p.header[k] != q.header[k] { d.push(format!("s{} +{k:02x}:{:02x}/{:02x}", b.slot, p.header[k], q.header[k])); } }
                    if p.events != q.events { d.push(format!("s{} events", b.slot)); }
                }
                (BlockData::Raw(p), BlockData::Raw(q)) => {
                    if p.len() != q.len() { d.push(format!("s{} len {:#x}/{:#x}", b.slot, p.len(), q.len())); }
                    else {
                        // The two bytes after the end mark are never written.
                        let n = p.len() - 2;
                        let diffs: Vec<usize> = (0..n).filter(|&k| p[k] != q[k]).collect();
                        if !diffs.is_empty() { d.push(format!("s{} {} bytes from body {:#x}", b.slot, diffs.len(), diffs[0] as isize - 0x2C)); }
                    }
                }
                _ => d.push(format!("s{} kind", b.slot)),
            }
        }
        if d.is_empty() { same += 1 } else {
            d.truncate(12);
            println!("{i:03} {:?}: {}", rep.steps, d.join(" "));
        }
    }
    println!("{same} of {all} songs match 3.21 after upgrade");
}
