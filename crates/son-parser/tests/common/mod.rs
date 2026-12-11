//! Helpers shared by the integration tests.

use son_parser::image::*;
use son_parser::SonImage;

/// FNV-1a over a song's content: the header without the fields the
/// program stamps on every save, and every block except the sentinel, with
/// the two never-written bytes after a raw block's end mark left out.
pub fn content_hash(img: &SonImage) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |b: &[u8]| {
        for &x in b {
            h ^= x as u64;
            h = h.wrapping_mul(0x100_0000_01b3);
        }
    };
    for (i, &b) in img.params.iter().enumerate() {
        let volatile = matches!(i, 0x02..=0x03 | 0x326 | 0x384..=0x387 | 0x3D8..=0x3DF);
        eat(&[if volatile { 0 } else { b }]);
    }
    for blk in img.blocks.iter().filter(|b| b.slot != SLOT_SENTINEL) {
        eat(&blk.slot.to_be_bytes());
        match &blk.data {
            BlockData::Track(t) => {
                eat(&t.header);
                for e in &t.events {
                    eat(&e.lead);
                    for r in &e.ext {
                        eat(r);
                    }
                }
            }
            BlockData::Raw(r) => eat(&r[..r.len().saturating_sub(2)]),
        }
    }
    h
}
