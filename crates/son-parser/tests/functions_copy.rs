//! Copy menu (`0xB1`–`0xB6`) and Arr-to-Patt (`C:0x324d0`) against Notator SL 3.21.
//!
//! Fingerprints are FNV-1a content hashes (see `common`) of the `.SON` files
//! saved by unmodified Notator SL 3.21 running in Hatari with 5C060 dongle
//! emulation after invoking each routine directly.

mod common;

use common::content_hash;
use son_parser::functions::copy::*;
use son_parser::functions::undo_track;
use son_parser::image::*;
use std::path::Path;

fn demo(song: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../public/demos")
        .join(song);
    let mut img = SonImage::parse(&std::fs::read(p).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    img
}

fn assert_roundtrip(img: &SonImage) {
    let bytes = img.to_bytes();
    assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
}

#[test]
fn track_copy_swap_merge_delete_match_321() {
    // Track Copy (EXAMPLE.SON 354 -> 355 empty)
    let mut img = demo("EXAMPLE.SON");
    assert!(copy_track(&mut img, 354, 355, OccupiedAction::Cancel));
    assert_eq!(content_hash(&img), 0xbd0f67fa2f9bd447);
    assert_roundtrip(&img);

    // Track Copy of 0-event occupied track (ALEXA'S.SON 17 -> 500)
    let mut img = demo("ALEXA'S.SON");
    assert!(copy_track(&mut img, 17, 500, OccupiedAction::Cancel));
    assert_eq!(content_hash(&img), 0xfaaa03f1452d2788);
    assert_roundtrip(&img);

    // Track Exchange / Swap with header[0x24] remapping (EXAMPLE 48 <-> 304; h[0x24] was 304 -> 48)
    let mut img = demo("EXAMPLE.SON");
    assert_eq!(img.param_u16(0x24), 304);
    assert!(copy_track(&mut img, 48, 304, OccupiedAction::Exchange));
    assert_eq!(img.param_u16(0x24), 48);
    assert_eq!(content_hash(&img), 0x8a7f8c80df483935);
    assert_roundtrip(&img);

    // Track Merge flags=0x81 (ALEXA 33 -> 32; old dst stays in undo slot 2, src permanently deleted)
    let mut img = demo("ALEXA'S.SON");
    assert!(copy_track(&mut img, 33, 32, OccupiedAction::Merge));
    assert!(img.track(33).is_none());
    assert_eq!(img.param_u16(0x24), 32);
    assert_eq!(content_hash(&img), 0xf4eaa784f88bc6d8);
    assert_roundtrip(&img);

    // Track Delete with Undo (C:0x1475e(354) -> trap 0x19)
    let mut img = demo("EXAMPLE.SON");
    assert!(delete_track(&mut img, 354));
    assert!(img.track(354).is_none());
    assert_eq!(img.param_u16(0x24), 354);
    assert_eq!(content_hash(&img), 0xcd7baaec1b095627);
    // Undoing restores slot 354 cleanly.
    assert_eq!(undo_track(&mut img), Some(354));
    assert!(img.track(354).is_some());
    assert_roundtrip(&img);

    // Track Delete Permanent (trap 0x28): does NOT touch undo slot 2 or header[0x24].
    let mut img = demo("EXAMPLE.SON");
    let undo_before = img.track(2).unwrap().clone();
    let h24_before = img.param_u16(0x24);
    assert!(delete_track_permanent(&mut img, 354));
    assert!(img.track(354).is_none());
    assert_eq!(img.param_u16(0x24), h24_before);
    assert_eq!(img.track(2).unwrap(), &undo_before);
    assert_roundtrip(&img);

    // Occupied destination with Cancel or Ghost destination returns false without changes.
    let mut img = demo("EXAMPLE.SON");
    let snap = img.to_bytes();
    assert!(!copy_track(&mut img, 48, 304, OccupiedAction::Cancel));
    assert_eq!(img.to_bytes(), snap);
    img.track_mut(304).unwrap().header[0x14..0x16].copy_from_slice(&48u16.to_be_bytes());
    let snap = img.to_bytes();
    assert!(!copy_track(&mut img, 48, 304, OccupiedAction::Exchange));
    assert!(!copy_track(&mut img, 48, 304, OccupiedAction::Merge));
    assert_eq!(img.to_bytes(), snap);

    // Merging two 0-event occupied tracks when slot 2 is named "*Undo*  "
    // still renames dst to "*MERGED*" via C:0x17bae (verified live in 3.21).
    let mut img = demo("ALEXA'S.SON");
    img.track_mut(2).unwrap().header[0x16..0x1E].copy_from_slice(b"*Undo*  ");
    assert!(merge_tracks(&mut img, 18, 17));
    assert_eq!(&img.track(17).unwrap().header[0x16..0x1E], b"*MERGED*");
    assert_eq!(content_hash(&img), 0x0fb40e2a1b78167f);
    assert_roundtrip(&img);

    // Merging into SLOT_UNDO or a Raw block (SLOT_SETUP=7) is refused safely without panic/mutation.
    let mut img = demo("ALEXA'S.SON");
    let snap = img.to_bytes();
    assert!(!merge_tracks(&mut img, 32, SLOT_UNDO));
    assert!(!copy_track(&mut img, 32, SLOT_UNDO, OccupiedAction::Merge));
    assert!(!merge_tracks(&mut img, 32, SLOT_SETUP));
    assert!(!copy_track(&mut img, 32, SLOT_SETUP, OccupiedAction::Exchange));
    assert!(!copy_track(&mut img, SLOT_SETUP, 500, OccupiedAction::Cancel));
    assert_eq!(img.to_bytes(), snap);
}

#[test]
fn segment_and_arrange_copy_match_321() {
    // Segment Copy Merge (EXAMPLE 354 -> 355 empty, [0, 768) -> 1536, repeats=2)
    let mut img = demo("EXAMPLE.SON");
    assert!(segment_copy(
        &mut img,
        354,
        355,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 768,
            dst_start: 1536,
            repeats: 2,
            replace: false,
        },
    ));
    assert_eq!(content_hash(&img), 0xdb5d267c23728c4b);
    assert_roundtrip(&img);

    // Segment Copy Replace (ALEXA 32 -> 33, [0, 1536) -> 768, repeats=2)
    let mut img = demo("ALEXA'S.SON");
    assert!(segment_copy(
        &mut img,
        32,
        33,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 1536,
            dst_start: 768,
            repeats: 2,
            replace: true,
        },
    ));
    assert_eq!(content_hash(&img), 0x44ca9981e81cb6b2);
    assert_roundtrip(&img);

    // Segment Copy self-replace (EXAMPLE 354 -> 354, [0, 768) -> 768, repeats=2)
    let mut img = demo("EXAMPLE.SON");
    assert!(segment_copy(
        &mut img,
        354,
        354,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 768,
            dst_start: 768,
            repeats: 2,
            replace: true,
        },
    ));
    assert_eq!(content_hash(&img), 0x024d5d9668092dbb);
    assert_roundtrip(&img);

    // Arrange Copy (ALEXA slot 3 -> 3, [1536, 26112) -> 50688, repeats=1, merge).
    // Bytes 0x17..0x1E of slot 3 are volatile runtime scratch/screen state because
    // strcpy stops at the NUL at slot 3 byte 0x16; events & extension repacking match 100%.
    let mut img = demo("ALEXA'S.SON");
    assert!(arrange_copy(
        &mut img,
        SegmentCopyOptions {
            src_start: 1536,
            src_end: 26112,
            dst_start: 50688,
            repeats: 1,
            replace: false,
        },
    ));
    assert_eq!(img.track(3).unwrap().events.len(), 33);
    assert_eq!(content_hash(&img), 0xf41378b6c08f13d4);
    assert_roundtrip(&img);

    // 0-event occupied src into occupied dst exits early at C:0x31608 without touching dst or undo.
    let mut img = demo("ALEXA'S.SON");
    assert!(segment_copy(
        &mut img,
        17,
        32,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 1536,
            dst_start: 0,
            repeats: 1,
            replace: true,
        },
    ));
    assert_eq!(content_hash(&img), 0xba7a5bf132d7ec72);

    // 0-event occupied src into empty dst allocates empty dst before exiting at C:0x31608.
    let mut img = demo("ALEXA'S.SON");
    assert!(segment_copy(
        &mut img,
        17,
        500,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 1536,
            dst_start: 0,
            repeats: 1,
            replace: true,
        },
    ));
    assert_eq!(content_hash(&img), 0xfaaa03f1452d2788);

    // Multi-Track Segment Copy with exclude_mask (bit 0 skips track 0 = slot 32).
    let mut img = demo("ALEXA'S.SON");
    let copied = multi_segment_copy(
        &mut img,
        1,
        55,
        0x0001,
        SegmentCopyOptions {
            src_start: 0,
            src_end: 768,
            dst_start: 0,
            repeats: 1,
            replace: false,
        },
    );
    assert!(copied > 0);
    assert!(img.track(track_slot(55, 0)).is_none());
    assert!(img.track(track_slot(55, 1)).is_some());
    assert_roundtrip(&img);
}

#[test]
fn pattern_copy_matches_321() {
    // Pattern Copy (ALEXA Pat 1 -> Pat 50, 16-track)
    let mut img = demo("ALEXA'S.SON");
    assert!(copy_pattern(&mut img, 1, 50, false, PatternConflict::Skip));
    assert_eq!(content_hash(&img), 0x1da09361bd55ec95);
    assert_roundtrip(&img);

    // Pattern Copy with Ghost Track remapping (slot 33 ghost -> 32 becomes slot 817 -> 816)
    let mut img = demo("ALEXA'S.SON");
    img.track_mut(33).unwrap().header[0x14..0x16].copy_from_slice(&32u16.to_be_bytes());
    assert!(copy_pattern(&mut img, 1, 50, false, PatternConflict::Skip));
    assert_eq!(
        u16::from_be_bytes([
            img.track(track_slot(50, 1)).unwrap().header[0x14],
            img.track(track_slot(50, 1)).unwrap().header[0x15],
        ]),
        track_slot(50, 0)
    );
    assert_eq!(content_hash(&img), 0xa5d7b49b6f1a62ce);
    assert_roundtrip(&img);

    // Pattern Copy conflict Abort: copies pattern name unconditionally, stops on first collision.
    let mut img = demo("ALEXA'S.SON");
    let dst_trk0 = track_slot(2, 0);
    let before_trk0 = img.track(dst_trk0).unwrap().events.clone();
    assert!(copy_pattern(&mut img, 1, 2, false, PatternConflict::Abort));
    assert_eq!(img.track(dst_trk0).unwrap().events, before_trk0);
    // Pattern name in slot 7 WAS copied even though track 0 collided immediately.
    let s7 = img.blob(SLOT_SETUP).unwrap();
    assert_eq!(
        &s7[TRACK_HEADER_LEN + 0x100 + 8..TRACK_HEADER_LEN + 0x100 + 16],
        &s7[TRACK_HEADER_LEN + 0x100 + 16..TRACK_HEADER_LEN + 0x100 + 24]
    );

    // Pattern Copy 32-track mode copies tracks 0..32 (clamping at SLOT_COUNT).
    let mut img = demo("ALEXA'S.SON");
    assert!(copy_pattern(&mut img, 1, 60, true, PatternConflict::Skip));
    assert!(img.track(track_slot(60, 0)).is_some());
    assert!(img.track(track_slot(61, 0)).is_some());
    assert_roundtrip(&img);
}

#[test]
fn arr_to_patt_matches_321() {
    // Arr-to-Patt Accept channel mismatch (ALEXA Chain 0 Track 0 -> Pat 60, [0, 38400))
    let mut img = demo("ALEXA'S.SON");
    assert!(arr_to_patt_track(
        &mut img,
        0,
        0,
        60,
        0,
        38400,
        true,
        ChannelMismatch::Accept,
    ));
    assert_eq!(content_hash(&img), 0x7652e2b54a0adad1);
    assert_roundtrip(&img);

    // Arr-to-Patt Ignore channel mismatch (ALEXA Chain 0 Track 4 -> Pat 60, [0, 38400))
    let mut img = demo("ALEXA'S.SON");
    assert!(arr_to_patt_track(
        &mut img,
        0,
        4,
        60,
        0,
        38400,
        true,
        ChannelMismatch::Ignore,
    ));
    assert_eq!(content_hash(&img), 0xb02c5c5abf53b6d7);
    assert_roundtrip(&img);

    // Arr-to-Patt replacing an existing occupied track (ALEXA Chain 0 Track 0 -> Pat 1 slot 32)
    let mut img = demo("ALEXA'S.SON");
    assert!(arr_to_patt_track(
        &mut img,
        0,
        0,
        1,
        0,
        38400,
        true,
        ChannelMismatch::Accept,
    ));
    assert_eq!(content_hash(&img), 0x56a594e9a6a5fe53);
    assert_roundtrip(&img);

    // Refusing overwrite when replace_existing=false leaves song untouched.
    let mut img = demo("ALEXA'S.SON");
    let snap = img.to_bytes();
    assert!(!arr_to_patt_track(
        &mut img,
        0,
        0,
        1,
        0,
        38400,
        false,
        ChannelMismatch::Accept,
    ));
    assert_eq!(img.to_bytes(), snap);

    // Multi-track Arr-to-Patt wrapper across tracks 0..=4.
    let mut img = demo("ALEXA'S.SON");
    let n = arr_to_patt(
        &mut img,
        ArrToPattOptions {
            start_tick: 0,
            end_tick: 38400,
            chain: 0,
            dst_pat: 65,
            start_trk: 0,
            end_trk: 4,
            replace_existing: true,
            on_channel_mismatch: ChannelMismatch::Accept,
        },
    );
    assert_eq!(n, 5);
    assert!(img.track(track_slot(65, 0)).is_some());
    assert_roundtrip(&img);
}
