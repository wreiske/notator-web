//! The load-time upgrade against Notator SL 3.21's own saves.

use son_parser::image::*;
use son_parser::upgrade::*;
use son_parser::SonImage;
use std::path::Path;

/// FNV-1a over a song's content: the header without the fields the
/// program stamps on every save, and every block except the sentinel, with
/// the two never-written bytes after a raw block's end mark left out.
fn content_hash(img: &SonImage) -> u64 {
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

/// Content hashes of what Notator SL 3.21 (in Hatari) wrote after loading
/// each demo song and saving it again.
const SAVED_BY_321: [(&str, u64); 8] = [
    ("ALEXA'S.SON", 0xba7a5bf132d7ec72),
    ("AUTOLOAD.SON", 0x246a5d715fb2b443),
    ("DRUMMAP.SON", 0xd3651cbaffd1b216),
    ("EXAMPLE.SON", 0xc9c5a52ea4666904),
    ("N_TUPLET.SON", 0xc2095fd57c59aeca),
    ("POLYPHON.SON", 0x08a0626ea11f9a65),
    ("SAVING02.SON", 0xc277b971da5a4149),
    ("SAVINGRC.SON", 0x998f7d321eebb424),
];

fn demo(name: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos").join(name);
    SonImage::parse(&std::fs::read(p).unwrap()).unwrap()
}

#[test]
fn demos_upgrade_to_what_321_saves() {
    for (name, want) in SAVED_BY_321 {
        let mut img = demo(name);
        let rep = upgrade(&mut img);
        assert_eq!(content_hash(&img), want, "{name}: {rep:?}");
        let blob = img.blob(SLOT_SETUP).unwrap();
        assert_eq!(blob.len(), SETUP_SIZE);
        assert_eq!(blob[TRACK_HEADER_LEN + 0xFF], 0x1F);
        // Idempotent, and the result still round-trips.
        let once = img.clone();
        assert!(!upgrade(&mut img).changed, "{name}");
        assert_eq!(img, once);
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
    }
}

/// With `SON_321_PAIRS` set to a directory of `NNN.in.SON` / `NNN.out.SON`
/// pairs (a song and 3.21's resave of it), every pair must match.
#[test]
fn corpus_pairs_match_321() {
    let Ok(dir) = std::env::var("SON_321_PAIRS") else { return };
    let (mut ok, mut all) = (0, 0);
    for i in 1..1000 {
        let (Ok(a), Ok(b)) = (std::fs::read(format!("{dir}/{i:03}.in.SON")), std::fs::read(format!("{dir}/{i:03}.out.SON"))) else { continue };
        let (Ok(mut x), Ok(y)) = (SonImage::parse(&a), SonImage::parse(&b)) else { continue };
        upgrade(&mut x);
        all += 1;
        if content_hash(&x) == content_hash(&y) {
            ok += 1;
        } else {
            eprintln!("{i:03} differs");
        }
    }
    eprintln!("{ok} of {all} songs upgrade to what 3.21 saved");
    assert_eq!(ok, all);
}
