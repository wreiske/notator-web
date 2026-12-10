//! Extract One Channel, Demix All Channels and Mixdown 16 Tracks against
//! Notator SL 3.21 itself.
//!
//! Each case is a song, a track slot, a function and its two arguments, with
//! the content hash (see `common`) of the song 3.21 saved after loading it and
//! running that function in an emulator:
//!
//! * `extract`: destination slot, MIDI channel 1..=16 (worker `C:0x2d4d2`);
//! * `demix`: the answer to "track not empty" (1 = skip it, 0 = stop), via
//!   the menu handler `C:0x2daa6`;
//! * `mixdown`: the menu handler `C:0x2e9c8`.
//!
//! The songs are the demos, plus `tests/fixtures/DEADNITE.SON` for track
//! DELAY and TRANSPOSE. On that song 3.21 also writes `35 80` at offset
//! 0x39EC of the slot-7 block whatever the function (a load/save
//! difference outside these functions), which the test copies before
//! hashing.

mod common;

use common::content_hash;
use son_parser::functions::channels::*;
use son_parser::image::*;
use son_parser::SonImage;
use std::path::Path;

#[rustfmt::skip]
const CASES: &[(&str, u16, &str, u16, u8, u64)] = &[
    ("ALEXA'S.SON", 193, "extract", 194, 3, 0xe3902017c5c1c985),
    ("ALEXA'S.SON", 227, "extract", 228, 4, 0x113389fe1c266ce3),
    ("ALEXA'S.SON", 227, "extract", 228, 1, 0xc16d4a4d1e336df0),
    ("ALEXA'S.SON", 143, "extract", 144, 3, 0x034694f69bb718bc),
    ("ALEXA'S.SON", 240, "extract", 241, 10, 0xa6e9e12e4a67e3ec),
    ("ALEXA'S.SON", 1615, "extract", 1610, 4, 0xa46751cb31395af8),
    ("ALEXA'S.SON", 37, "extract", 34, 2, 0x27de8d050a2d554f),
    ("ALEXA'S.SON", 193, "extract", 194, 5, 0xba7a5bf132d7ec72),
    ("EXAMPLE.SON", 48, "extract", 51, 2, 0xe74c6074f04f6169),
    ("EXAMPLE.SON", 320, "extract", 323, 3, 0xdbe3ff20f1b61d74),
    ("POLYPHON.SON", 33, "extract", 38, 4, 0xde984acd95bb2646),
    ("DRUMMAP.SON", 32, "extract", 35, 2, 0xbf3b59300d7fbeeb),
    ("ALEXA'S.SON", 227, "demix", 1, 0, 0xfc021afd72005716),
    ("ALEXA'S.SON", 1615, "demix", 1, 0, 0xba7a5bf132d7ec72),
    ("ALEXA'S.SON", 1615, "demix", 0, 0, 0xba7a5bf132d7ec72),
    ("ALEXA'S.SON", 143, "demix", 1, 0, 0xe84dcd1b20d60dca),
    ("EXAMPLE.SON", 320, "demix", 1, 0, 0x24971ba3a30de7f5),
    ("ALEXA'S.SON", 240, "demix", 1, 0, 0x95e07f341d6c7614),
    ("ALEXA'S.SON", 192, "mixdown", 0, 0, 0x9052c094233af420),
    ("ALEXA'S.SON", 32, "mixdown", 0, 0, 0x2729eba296764690),
    ("ALEXA'S.SON", 96, "mixdown", 0, 0, 0xf7858f5b44edd706),
    ("ALEXA'S.SON", 128, "mixdown", 0, 0, 0x1a851aa926bb32d7),
    ("ALEXA'S.SON", 16, "mixdown", 0, 0, 0x8a05d1a482813401),
    ("ALEXA'S.SON", 1600, "mixdown", 0, 0, 0xafb02fbec1b7472e),
    ("ALEXA'S.SON", 80, "mixdown", 0, 0, 0x47caa81376ca0ec9),
    ("ALEXA'S.SON", 48, "mixdown", 0, 0, 0xda853944b53486f3),
    ("EXAMPLE.SON", 48, "mixdown", 0, 0, 0x7fc466acf6c3afd3),
    ("EXAMPLE.SON", 320, "mixdown", 0, 0, 0xd51b6f29879a17a6),
    ("POLYPHON.SON", 32, "mixdown", 0, 0, 0x339107bd91ecfc4c),
    ("DRUMMAP.SON", 48, "mixdown", 0, 0, 0x353c00d231de7d9f),
    ("N_TUPLET.SON", 32, "mixdown", 0, 0, 0x6687fdd92ea94115),
    ("DEADNITE.SON", 160, "mixdown", 0, 0, 0x08bbc07cba6e643e),
    ("DEADNITE.SON", 176, "mixdown", 0, 0, 0xa4fb14e60e65cc16),
    ("DEADNITE.SON", 192, "mixdown", 0, 0, 0xcbf1719254b6cb59),
    ("DEADNITE.SON", 64, "mixdown", 0, 0, 0xb29138817b590da8),
    ("DEADNITE.SON", 112, "mixdown", 0, 0, 0x01a831886ac2a07f),
    ("DEADNITE.SON", 32, "mixdown", 0, 0, 0x83d860fc90d64201),
    ("DEADNITE.SON", 80, "mixdown", 0, 0, 0x9a68f11ee1766ab4),
    ("DEADNITE.SON", 32, "extract", 37, 9, 0x6b4ae842fdc2bdb7),
    ("DEADNITE.SON", 48, "demix", 1, 0, 0xbde469e4e75f5530),
    ("DEADNITE.SON", 48, "demix", 0, 0, 0xbde469e4e75f5530),
    ("ALEXA'S.SON", 214, "demix", 0, 0, 0x875c4f7628f73a5c),
    ("ALEXA'S.SON", 214, "demix", 1, 0, 0x875c4f7628f73a5c),
    ("ALEXA'S.SON", 192, "demix", 1, 0, 0x2d6c6712207616f1),
    ("ALEXA'S.SON", 203, "demix", 1, 0, 0x0429756ddccf43ac),
    ("ALEXA'S.SON", 127, "demix", 1, 0, 0x508caa309cb5bc51),
    ("DEADNITE.SON", 189, "extract", 182, 8, 0x5099ade5a2c49359),
    ("DEADNITE.SON", 189, "extract", 182, 9, 0x1dd360e3b6157586),
    ("EXAMPLE.SON", 322, "extract", 323, 4, 0x1c6cd53438cc88b0),
    // "Stop" at the first occupied track: unlike `demix 1` above, nothing
    // is extracted (same hash as loading and saving the song).
    ("ALEXA'S.SON", 240, "demix", 0, 0, 0xba7a5bf132d7ec72),
    ("ALEXA'S.SON", 192, "demix", 0, 0, 0xba7a5bf132d7ec72),
];

fn load(song: &str) -> SonImage {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let demo = dir.join("../../public/demos").join(song);
    let p = if demo.exists() {
        demo
    } else {
        dir.join("tests/fixtures").join(song)
    };
    SonImage::parse(&std::fs::read(p).unwrap()).unwrap()
}

#[test]
fn channel_functions_match_321() {
    let mut bad = vec![];
    for &(song, slot, f, a, b, want) in CASES {
        let mut img = load(song);
        son_parser::upgrade::upgrade(&mut img);
        match f {
            "extract" => {
                extract_channel(&mut img, slot, a, b);
            }
            "demix" => assert!(demix_channels(&mut img, slot, a == 1), "{song} {slot}"),
            "mixdown" => assert!(mixdown(&mut img, slot), "{song} {slot}"),
            _ => unreachable!("{f}"),
        }
        if song == "DEADNITE.SON" {
            let i = img.block_index(SLOT_SETUP).unwrap();
            if let BlockData::Raw(r) = &mut img.blocks[i].data {
                r[0x39EC..0x39EE].copy_from_slice(&[0x35, 0x80]);
            }
        }
        if content_hash(&img) != want {
            bad.push(format!("{song} {slot} {f} {a} {b}"));
        }
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
    }
    assert!(bad.is_empty(), "differ from 3.21: {bad:?}");
}

#[test]
fn extract_moves_one_channel() {
    let mut img = load("ALEXA'S.SON");
    let before = img.track(227).unwrap().events.clone();
    let on = |c: u8| move |e: &&Event| (8..=0xE).contains(&e.status()) && e.channel() == c;
    let n3 = before.iter().filter(on(3)).count();
    assert!(n3 > 0);
    assert!(extract_channel(&mut img, 227, 228, 4));
    let src = img.track(227).unwrap();
    let dst = img.track(228).unwrap();
    assert_eq!(src.events.iter().filter(on(3)).count(), 0);
    assert_eq!(src.events.len(), before.len() - n3);
    assert_eq!(dst.events.len(), n3);
    assert_eq!(&dst.header[0x16..0x1F], b"*EXTRACT\0");
    assert_eq!(dst.header[3] & 0x1F, 4);
    // The source is edited in place: no undo copy.
    assert!(img.track(SLOT_UNDO).is_none_or(|u| u.events != before));
    // Refused: occupied destination, same slot, channel out of range.
    assert!(!extract_channel(&mut img, 227, 228, 1));
    assert!(!extract_channel(&mut img, 227, 227, 1));
    assert!(!extract_channel(&mut img, 227, 229, 17));
}

#[test]
fn mixdown_leaves_one_track() {
    let mut img = load("DEADNITE.SON");
    let n: usize = (160..176)
        .filter_map(|s| img.track(s))
        .map(|t| t.events.len())
        .sum();
    assert!(mixdown(&mut img, 165));
    let left: Vec<u16> = (160..176).filter(|&s| img.track(s).is_some()).collect();
    assert_eq!(left, [160]);
    // Only the loop markers (none here) are dropped.
    assert_eq!(img.track(160).unwrap().events.len(), n);
    // The last track merged in is the undo copy.
    assert_eq!(img.param_u16(0x24), 161);
}
