//! Track functions against Notator SL 3.21 itself.
//!
//! Each case is a demo song, a track slot, a function and its argument, with
//! the content hash (see `common`) of the song 3.21 saved after loading the
//! demo and running that function on that track in an emulator.

mod common;

use common::content_hash;
use son_parser::functions::*;
use son_parser::SonImage;
use std::path::Path;

#[rustfmt::skip]
const CASES: &[(&str, u16, &str, u32, u64)] = &[
    ("ALEXA'S.SON", 1615, "double", 0, 0xca12c890ec6562d5),
    ("ALEXA'S.SON", 1615, "half", 0, 0x9c97aa68135eae69),
    ("ALEXA'S.SON", 1615, "delshort", 0x18, 0x0dd7cd8b5b20cc35),
    ("ALEXA'S.SON", 1615, "rebuild", 1, 0x0dd7cd8b5b20cc35),
    ("ALEXA'S.SON", 227, "double", 0, 0x8e3ed5fe7dd2e82f),
    ("ALEXA'S.SON", 227, "half", 0, 0xaabe687270d41361),
    ("ALEXA'S.SON", 227, "delshort", 0x18, 0xefd5b948857a63aa),
    ("ALEXA'S.SON", 227, "rebuild", 1, 0x7c6bf98e59f3d3a5),
    ("EXAMPLE.SON", 354, "double", 0, 0xb72b567ef08fbee0),
    ("EXAMPLE.SON", 354, "half", 0, 0x6cc49b6213b86e8a),
    ("EXAMPLE.SON", 354, "delshort", 0x18, 0xec9df8fcbc6bbcfc),
    ("EXAMPLE.SON", 354, "rebuild", 1, 0x19a972052b7e037b),
    ("EXAMPLE.SON", 337, "double", 0, 0x45a798b7dbca28e3),
    ("EXAMPLE.SON", 337, "half", 0, 0xeae3812c92aedad0),
    ("EXAMPLE.SON", 337, "delshort", 0x18, 0x5733896c0e00cf9c),
    ("EXAMPLE.SON", 337, "rebuild", 1, 0xba11f5437c932a3b),
    ("POLYPHON.SON", 54, "double", 0, 0xd64ad44ddbfa7cbf),
    ("POLYPHON.SON", 54, "half", 0, 0x8d0699197d7432a7),
    ("POLYPHON.SON", 54, "delshort", 0x18, 0x218211edaab828a6),
    ("POLYPHON.SON", 54, "rebuild", 1, 0x218211edaab828a6),
    ("POLYPHON.SON", 37, "double", 0, 0xade9e93086091a26),
    ("POLYPHON.SON", 37, "half", 0, 0x5497f3da167a8d36),
    ("POLYPHON.SON", 37, "delshort", 0x18, 0x0306547862002502),
    ("POLYPHON.SON", 37, "rebuild", 1, 0x0306547862002502),
    ("N_TUPLET.SON", 98, "double", 0, 0xd7048367f5160896),
    ("N_TUPLET.SON", 98, "half", 0, 0x2bb16b5c01611474),
    ("N_TUPLET.SON", 98, "delshort", 0x18, 0x78353270488119f7),
    ("N_TUPLET.SON", 98, "rebuild", 1, 0x5ce4202d4a1eb723),
    ("N_TUPLET.SON", 82, "double", 0, 0xe7e7b660fccc0d68),
    ("N_TUPLET.SON", 82, "half", 0, 0x4775d6c298f819be),
    ("N_TUPLET.SON", 82, "delshort", 0x18, 0xc970428f89432a51),
    ("N_TUPLET.SON", 82, "rebuild", 1, 0xd9088731d08f37e8),
    ("DRUMMAP.SON", 50, "double", 0, 0xede75b1706f7cd93),
    ("DRUMMAP.SON", 50, "half", 0, 0x9891d947e1a42f23),
    ("DRUMMAP.SON", 50, "delshort", 0x18, 0x4c13503bf35905d4),
    ("DRUMMAP.SON", 50, "rebuild", 1, 0xd86225624cd6924b),
    ("DRUMMAP.SON", 34, "double", 0, 0x53dfe0a60b2d3cba),
    ("DRUMMAP.SON", 34, "half", 0, 0x22e9d927b8b318d2),
    ("DRUMMAP.SON", 34, "delshort", 0x18, 0xc45a0ccdd69ca447),
    ("DRUMMAP.SON", 34, "rebuild", 1, 0xa8d60efb9c70736c),
    ("ALEXA'S.SON", 106, "double", 0, 0xfda4958000a2aa53),
    ("ALEXA'S.SON", 106, "half", 0, 0x58d79e6b01a408c1),
    ("ALEXA'S.SON", 107, "double", 0, 0x273df557e63a573c),
    ("ALEXA'S.SON", 140, "half", 0, 0x4ed7e03c508da58a),
    ("ALEXA'S.SON", 51, "double", 0, 0xaaccb519c2790163),
    ("ALEXA'S.SON", 51, "half", 0, 0x54b26e7baa3b4b47),
    ("ALEXA'S.SON", 49, "double", 0, 0x8e7a5d1b752d0c6c),
    ("ALEXA'S.SON", 106, "delshort", 0x30, 0x56211caf30ea73ea),
    ("ALEXA'S.SON", 51, "rebuild", 1, 0x6c76ebeaf17f5de3),
    ("ALEXA'S.SON", 1615, "legato", 0, 0x0dd7cd8b5b20cc35),
    ("ALEXA'S.SON", 1615, "overlap", 1, 0x0dd7cd8b5b20cc35),
    ("ALEXA'S.SON", 1615, "overlap", 2, 0x0dd7cd8b5b20cc35),
    ("ALEXA'S.SON", 227, "legato", 0, 0xbce343ee66880e46),
    ("ALEXA'S.SON", 227, "overlap", 1, 0xda647eb6f5ca1c3e),
    ("ALEXA'S.SON", 227, "overlap", 2, 0x8706b52da5817f37),
    ("EXAMPLE.SON", 354, "legato", 0, 0xb66335463e08cd2f),
    ("EXAMPLE.SON", 354, "overlap", 1, 0x45220fc61b24f79e),
    ("EXAMPLE.SON", 354, "overlap", 2, 0x45220fc61b24f79e),
    ("EXAMPLE.SON", 337, "legato", 0, 0xff386a5ea0cdd63d),
    ("EXAMPLE.SON", 337, "overlap", 1, 0xa19248ef7c53492b),
    ("EXAMPLE.SON", 337, "overlap", 2, 0xe84b455c0e8abdca),
    ("POLYPHON.SON", 54, "legato", 0, 0x218211edaab828a6),
    ("POLYPHON.SON", 54, "overlap", 1, 0xf576f18a30689dfd),
    ("POLYPHON.SON", 54, "overlap", 2, 0xdafaeeb9725b6758),
    ("POLYPHON.SON", 37, "legato", 0, 0x03f264a77822b873),
    ("POLYPHON.SON", 37, "overlap", 1, 0x86f0547bea44d0ff),
    ("POLYPHON.SON", 37, "overlap", 2, 0x12416c5180adffce),
    ("N_TUPLET.SON", 98, "legato", 0, 0xb52febc8646ff748),
    ("N_TUPLET.SON", 98, "overlap", 1, 0x5ce4202d4a1eb723),
    ("N_TUPLET.SON", 98, "overlap", 2, 0x5ce4202d4a1eb723),
    ("N_TUPLET.SON", 82, "legato", 0, 0x0ed839276d86ed05),
    ("N_TUPLET.SON", 82, "overlap", 1, 0x8f9f8b709c7fdd45),
    ("N_TUPLET.SON", 82, "overlap", 2, 0x8f9f8b709c7fdd45),
    ("DRUMMAP.SON", 50, "legato", 0, 0x3beb248e6b1cac2c),
    ("DRUMMAP.SON", 50, "overlap", 1, 0xf54110250cdac9f6),
    ("DRUMMAP.SON", 50, "overlap", 2, 0x56aa7880eb0c571b),
    ("DRUMMAP.SON", 34, "legato", 0, 0x65558705b0faf1fd),
    ("DRUMMAP.SON", 34, "overlap", 1, 0x3376c6fc34bc84e9),
    ("DRUMMAP.SON", 34, "overlap", 2, 0x13b7f1e2116e1e78),
    ("ALEXA'S.SON", 106, "legato", 0, 0x033818ab16b42c06),
    ("ALEXA'S.SON", 51, "overlap", 1, 0x238c0978db82d035),
];

fn apply(img: &mut SonImage, slot: u16, f: &str, arg: u32) -> bool {
    match f {
        "double" => change_speed(img, slot, true),
        "half" => change_speed(img, slot, false),
        "delshort" => delete_short_notes(img, slot, arg),
        "rebuild" => rebuild_notes(img, slot, true, arg),
        "legato" => force_legato(img, slot),
        "overlap" => overlap_correction(img, slot, arg == 2),
        _ => unreachable!("{f}"),
    }
}

#[test]
fn functions_match_321() {
    let mut bad = vec![];
    for &(song, slot, f, arg, want) in CASES {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../public/demos")
            .join(song);
        let mut img = SonImage::parse(&std::fs::read(p).unwrap()).unwrap();
        son_parser::upgrade::upgrade(&mut img);
        assert!(apply(&mut img, slot, f, arg), "{song} {slot} {f}");
        if content_hash(&img) != want {
            bad.push(format!("{song} {slot} {f} {arg}"));
        }
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
    }
    assert!(bad.is_empty(), "differ from 3.21: {bad:?}");
}

#[test]
fn undo_keeps_the_old_track() {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/EXAMPLE.SON");
    let mut img = SonImage::parse(&std::fs::read(p).unwrap()).unwrap();
    let before = img.track(48).unwrap().events.clone();
    assert!(change_speed(&mut img, 48, true));
    assert_eq!(img.param_u16(0x24), 48);
    let undo = img.track(2).unwrap();
    assert_eq!(undo.events, before);
    assert_eq!(&undo.header[0x16..0x1E], b"ExampleU");
    // The new track is the last block before the sentinel.
    assert_eq!(img.blocks[img.blocks.len() - 2].slot, 48);
    // An empty track is left alone.
    assert!(!change_speed(&mut img, 33, true));
}

#[test]
fn undo_track_matches_321() {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/EXAMPLE.SON");
    let mut img = SonImage::parse(&std::fs::read(p).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    assert!(change_speed(&mut img, 354, true));
    assert_eq!(content_hash(&img), 0xb72b567ef08fbee0);

    // First UNDO: swaps slot 2 and slot 354 in place without moving heap blocks.
    assert_eq!(undo_track(&mut img), Some(354));
    assert_eq!(img.param_u16(0x24), 354);
    assert_eq!(&img.track(354).unwrap().header[0x16..0x1E], b"ExercisU");
    assert_eq!(&img.track(2).unwrap().header[0x16..0x1E], b"Exercise");
    assert_eq!(content_hash(&img), 0x3d4192c020907514);

    // Second UNDO (Redo): exact involution back to the post-double-speed song.
    assert_eq!(undo_track(&mut img), Some(354));
    assert_eq!(content_hash(&img), 0xb72b567ef08fbee0);

    // Undo / redo when target slot is empty (simulating track delete):
    img.delete_block(354);
    assert!(img.track(354).is_none());
    assert_eq!(undo_track(&mut img), Some(354));
    assert!(img.track(354).is_some());
    assert!(img.track(2).is_none());
    assert_eq!(undo_track(&mut img), Some(354));
    assert!(img.track(354).is_none());
    assert!(img.track(2).is_some());

    // Fresh header[0x24] == 0 is a safe no-op returning Some(0).
    img.set_param_u16(0x24, 0);
    let snap = img.to_bytes();
    assert_eq!(undo_track(&mut img), Some(0));
    assert_eq!(img.to_bytes(), snap);

    // Malformed header[0x24] == SLOT_SENTINEL (1) is refused without breaking sentinel.
    img.set_param_u16(0x24, 1);
    let snap = img.to_bytes();
    assert_eq!(undo_track(&mut img), None);
    assert_eq!(img.to_bytes(), snap);
}
