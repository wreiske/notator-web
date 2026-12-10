//! Locator functions against Notator SL 3.21 itself.
//!
//! Each case is a demo song with its locators set so that the functions use
//! `left..right` (stored left = left - 0x10, stored right = right - 0x11),
//! optionally with ARRANGE mode (header byte 0x324) changed, then a track
//! slot and a function, and the content hash (see `common`) of the song 3.21
//! saved after loading that song and running the function's menu handler on
//! that track (or its pattern) in an emulator.

mod common;

use common::content_hash;
use son_parser::functions::locators::*;
use son_parser::SonImage;
use std::path::Path;

/// (song, left, right, ARRANGE byte, slot, function, hash of 3.21's save)
type Case = (&'static str, u32, u32, Option<u8>, u16, &'static str, u64);

#[rustfmt::skip]
const CASES: &[Case] = &[
    ("EXAMPLE.SON", 0x2100, 0x2280, None, 337, "cutin", 0x4d3d3981f061b140),
    ("EXAMPLE.SON", 0x2100, 0x2280, None, 337, "cutout", 0x5620a665de972436),
    ("EXAMPLE.SON", 0x2100, 0x2280, None, 337, "reverse", 0x9f276c5614cedcc5),
    ("EXAMPLE.SON", 0x2100, 0x2280, None, 337, "cutmove", 0x1ce712b3c332e796),
    ("EXAMPLE.SON", 0x2100, 0x2280, None, 337, "insmove", 0x1f26ae6ab0fa9add),
    ("EXAMPLE.SON", 0x2160, 0x2220, None, 337, "cutin", 0x68463733763ec579),
    ("EXAMPLE.SON", 0x2160, 0x2220, None, 337, "reverse", 0x34603c17f4d33f5f),
    ("EXAMPLE.SON", 0x2160, 0x2220, None, 337, "cutmove", 0x9f3f53f1e7ab3aec),
    ("EXAMPLE.SON", 0x2160, 0x2220, None, 337, "insmove", 0x4551898e67bb1fd1),
    ("EXAMPLE.SON", 0x1D00, 0x3000, None, 337, "cutin", 0xb5aa5173c522cd35),
    ("EXAMPLE.SON", 0x1D00, 0x3000, None, 337, "cutmove", 0x90e1e51392589d5e),
    ("EXAMPLE.SON", 0x2200, 0x2100, None, 337, "cutin", 0x5c94933c656ccb9a),
    ("EXAMPLE.SON", 0x2200, 0x2100, None, 337, "cutmove", 0x8613f6f3e9abf366),
    ("N_TUPLET.SON", 0x1F00, 0x2000, None, 97, "cutin", 0x2c4a455977e86f47),
    ("N_TUPLET.SON", 0x1F00, 0x2000, None, 97, "cutout", 0x0335291ae5d33749),
    ("N_TUPLET.SON", 0x1F00, 0x2000, None, 97, "reverse", 0x1f11fa914063fc29),
    ("N_TUPLET.SON", 0x1F00, 0x2000, None, 97, "cutmove", 0x4e3ae30cb65afda7),
    ("N_TUPLET.SON", 0x1F00, 0x2000, None, 97, "insmove", 0xe57440469c580a22),
    ("POLYPHON.SON", 0x2000, 0x2400, None, 54, "cutin", 0xec8a49fc662ea223),
    ("POLYPHON.SON", 0x2000, 0x2400, None, 54, "reverse", 0x2da12eb4151d1875),
    ("POLYPHON.SON", 0x2000, 0x2400, None, 54, "cutmove", 0xcc42f618efcad83b),
    ("POLYPHON.SON", 0x2000, 0x2400, None, 54, "insmove", 0xc8fb93b9df44cb98),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 106, "reverse", 0x783d7ff2755fc455),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 107, "reverse", 0x8b49cf55bf4f2993),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 32, "cutin", 0x4a457e2a05c5845e),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 112, "cutmove", 0x181680e3d9d20cb3),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 112, "insmove", 0x933fc4400ca5fabf),
    ("ALEXA'S.SON", 0x2400, 0x2A00, None, 32, "cutin", 0x2619ec03aed69327),
    ("DRUMMAP.SON", 0x2000, 0x2200, None, 49, "cutin", 0x339ca1bfc48555ab),
    ("DRUMMAP.SON", 0x2000, 0x2200, None, 50, "cutout", 0x008102fd53e9a1f6),
    ("DRUMMAP.SON", 0x2000, 0x2200, None, 49, "cutmove", 0xe7cc6209569c2d42),
    ("ALEXA'S.SON", 0x1D00, 0x2000, Some(0), 97, "cutin", 0xdd61faab9a72a3be),
    ("ALEXA'S.SON", 0x1D00, 0x2000, Some(0), 96, "cutmove", 0x0873ead9a1a9d65a),
    ("ALEXA'S.SON", 0x3500, 0x3700, Some(0), 32, "cutin", 0x5719d173e2068677),
    ("ALEXA'S.SON", 0x2400, 0x2A00, Some(0), 107, "cutout", 0x5c94c94a2ff15ead),
    // right < left: undo copy, no edit, no rename; the pattern function does nothing.
    ("ALEXA'S.SON", 0x2A00, 0x2400, Some(0), 107, "cutin", 0x5e56d6195cc2caa6),
    ("ALEXA'S.SON", 0x2A00, 0x2400, Some(0), 96, "cutmove", 0xae4a138fd29681f5),
];

fn load(song: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../public/demos")
        .join(song);
    SonImage::parse(&std::fs::read(p).unwrap()).unwrap()
}

fn set_locators(img: &mut SonImage, left: u32, right: u32) {
    img.set_param_u32(0x388, left - 0x10);
    img.set_param_u32(0x3B0, right - 0x11);
}

fn apply(img: &mut SonImage, slot: u16, f: &str) -> bool {
    let pattern = (slot - 16) / 16;
    match f {
        "cutin" => cut_inside_locators(img, slot),
        "cutout" => cut_outside_locators(img, slot),
        "reverse" => reverse_inside_locators(img, slot),
        "cutmove" => cut_and_move_pattern(img, pattern),
        "insmove" => insert_and_move_pattern(img, pattern),
        _ => unreachable!("{f}"),
    }
}

#[test]
fn locator_functions_match_321() {
    let mut bad = vec![];
    for &(song, left, right, arrange, slot, f, want) in CASES {
        let mut img = load(song);
        set_locators(&mut img, left, right);
        if let Some(a) = arrange {
            img.set_param_u8(0x324, a);
        }
        son_parser::upgrade::upgrade(&mut img);
        apply(&mut img, slot, f);
        if content_hash(&img) != want {
            bad.push(format!("{song} {left:#x}..{right:#x} {slot} {f}"));
        }
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
    }
    assert!(bad.is_empty(), "differ from 3.21: {bad:?}");
}

/// Reverse on a looped track without a loop marker: 3.21 inserts one where
/// LOOP says. The input is 3.21's own save after Cut Inside 0x3500..0x3700
/// removed the marker of ALEXA'S slot 32 (LOOP 16, marker at 0x3600).
#[test]
fn reverse_inserts_a_missing_loop_marker() {
    let mut img = load("ALEXA'S.SON");
    set_locators(&mut img, 0x3500, 0x3700);
    img.set_param_u8(0x324, 0);
    son_parser::upgrade::upgrade(&mut img);
    assert!(cut_inside_locators(&mut img, 32));
    let mut img = SonImage::parse(&img.to_bytes()).unwrap();
    set_locators(&mut img, 0x2400, 0x2A00);
    son_parser::upgrade::upgrade(&mut img);
    assert!(reverse_inside_locators(&mut img, 32));
    let t = img.track(32).unwrap();
    assert!(t
        .events
        .iter()
        .any(|e| e.status() == 4 && e.position() == 0x3600));
    assert_eq!(content_hash(&img), 0x7346462a25f04d63);
}

#[test]
fn range_and_no_op_cases() {
    let mut img = load("EXAMPLE.SON");
    set_locators(&mut img, 0x2100, 0x2280);
    assert_eq!(locator_range(&img), (0x2100, 0x2280));
    // A missing track: nothing happens, not even an undo copy.
    let before = img.to_bytes();
    assert!(!cut_inside_locators(&mut img, 33));
    assert_eq!(img.to_bytes(), before);
    // The worker refuses a range that ends before it starts.
    assert!(!edit_between(
        &mut img,
        337,
        0x2280,
        0x2100,
        LocatorEdit::CutInside
    ));
    assert_eq!(img.to_bytes(), before);
}
