//! Integration tests for Notator SL 3.21 File menu operations (`New Song`,
//! `New Pattern`, `New Arrange`) and partial file formats (`.ARR`, `.SEQ`, `.PAT`).
//!
//! Every `content_hash` and raw FNV-1a fingerprint below was captured from
//! unmodified Notator SL 3.21 running in Hatari with hardware 5C060 dongle
//! emulation and verified to 0 content differences.

mod common;

use std::path::Path;

use common::content_hash;
use son_parser::file_ops::*;
use son_parser::image::*;
use son_parser::upgrade::upgrade;
use son_parser::SonImage;

fn fixture(name: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name);
    let data = std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()));
    SonImage::parse(&data).unwrap_or_else(|e| panic!("parse {}: {e}", p.display()))
}

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

/// Fresh New Song upgraded once as Notator 3.21 does when loading a song
/// (`FTN 0x18558` sets `header[0x3C] = 50`).
fn new_song_loaded() -> SonImage {
    let mut img = new_song();
    upgrade(&mut img);
    img
}

#[test]
fn new_song_matches_live_321_content_and_factory_save_metadata() {
    let img = new_song();
    let bytes = img.to_bytes();
    assert_eq!(bytes.len(), 23_292);
    assert_eq!(content_hash(&img), 0x57f6_3693_65ed_1ff2);
    // These two fields are deliberately outside content_hash. Without
    // them, 3.21 discards every track on load, even in a well-formed heap.
    let template = fixture("AUTOLOAD.SON");
    assert_ne!(img.param_u32(0x3DC), 0);
    assert_eq!(img.param_u32(0x3DC), template.param_u32(0x3DC));
    assert_eq!(img.param_u16(2), template.param_u16(2));
    // Round-trip parse stability.
    let reparsed = SonImage::parse(&bytes).expect("reparse new_song");
    assert_eq!(reparsed.to_bytes(), bytes);
    // Slot 15 is not allocated on New Song.
    assert!(img.block_index(SLOT_SIGNATURE).is_none());
    // Pattern 0 model names are intact.
    assert_eq!(img.track(track_slot(0, 2)).unwrap().name(), "  THIS");
    assert_eq!(img.track(track_slot(0, 11)).unwrap().name(), "STOPMARK");
}

#[test]
fn new_arrange_matches_live_321() {
    let mut img = fixture("ALEXA'S.SON");
    let old_arr_mode = img.param_u8(0x324);
    assert!(new_arrange(&mut img));
    assert_eq!(img.to_bytes().len(), 82_428);
    assert_eq!(content_hash(&img), 0x9482_6da4_edab_e53e);
    // Old Slot 3 moved to Undo with header[0x24] = 3; header[0x324] untouched.
    assert_eq!(img.param_u16(0x24), SLOT_ARRANGE);
    assert!(img.track(SLOT_UNDO).is_some());
    assert_eq!(img.param_u8(0x324), old_arr_mode);
}

#[test]
fn new_pattern_lower_and_upper_half_match_live_321() {
    // Lower half (tracks 0..16 of Pattern 1).
    let mut img = fixture("ALEXA'S.SON");
    assert_eq!(new_pattern(&mut img, 1, false), 6);
    assert_eq!(img.to_bytes().len(), 78_954);
    assert_eq!(content_hash(&img), 0x4a4e_5695_c546_b947);
    // Downward loop leaves lowest deleted track (slot 32) in Undo.
    assert_eq!(img.param_u16(0x24), 32);

    // Upper half in 32-track mode (`active_track >= 16` clears Pattern 2!).
    let mut img2 = fixture("ALEXA'S.SON");
    assert_eq!(new_pattern(&mut img2, 1, true), 9);
    assert_eq!(img2.to_bytes().len(), 77_598);
    assert_eq!(content_hash(&img2), 0xff7c_b4e1_8e6e_22df);
    assert_eq!(img2.param_u16(0x24), 48);

    // Pattern 0 is protected (C:0x15470).
    let mut img0 = new_song();
    assert_eq!(new_pattern(&mut img0, 0, false), 0);
    assert_eq!(new_pattern(&mut img0, 0, true), 0);
    assert!(img0.track(track_slot(0, 1)).is_some());
}

#[test]
fn arr_save_and_load_match_live_321() {
    let alexa = fixture("ALEXA'S.SON");
    let arr = save_arr(&alexa).expect("save_arr");
    assert_eq!(arr.len(), 746);
    assert_eq!(fnv1a(&arr), 0x7934_8b4d_96b8_93b9);

    let mut dst = new_song_loaded();
    assert!(load_arr(&mut dst, &arr, false).expect("load_arr"));
    assert_eq!(dst.to_bytes().len(), 24_038);
    assert_eq!(content_hash(&dst), 0x23c9_b3fc_bc83_e9cc);
    assert_eq!(dst.param_u16(0x24), SLOT_ARRANGE);
    assert!(dst.track(SLOT_UNDO).is_some());
}

#[test]
fn arr_load_validation_and_repair() {
    let alexa = fixture("ALEXA'S.SON");
    let mut bad = save_arr(&alexa).unwrap();
    // Corrupt first event's status nibble from 3 to 9 (Note-On).
    bad[TRACK_HEADER_LEN + 1] = (bad[TRACK_HEADER_LEN + 1] & 0x0F) | 0x90;

    let mut dst = new_song_loaded();
    let before = dst.clone();
    assert!(matches!(load_arr(&mut dst, &bad, false), Err(FileOpError::InvalidFormat(_))));
    assert_eq!(dst, before, "failed load_arr must not mutate image");

    // With repair=true, bad entry is stripped and remaining valid entries load.
    assert!(load_arr(&mut dst, &bad, true).expect("repaired load_arr"));
    let orig_count = alexa.track(SLOT_ARRANGE).unwrap().events.len();
    assert_eq!(dst.track(SLOT_ARRANGE).unwrap().events.len(), orig_count - 1);
}

#[test]
fn seq_save_and_load_match_live_321_and_legacy_header_upgrade() {
    let alexa = fixture("ALEXA'S.SON");
    let seq = save_seq(&alexa, 32).expect("save_seq");
    assert_eq!(seq.len(), 896);
    assert_eq!(fnv1a(&seq), 0xd934_5d58_3b26_f67f);

    let mut dst = new_song_loaded();
    assert!(load_seq(&mut dst, 32, &seq).expect("load_seq"));
    assert_eq!(dst.to_bytes().len(), 24_188);
    assert_eq!(content_hash(&dst), 0x4f01_3660_c858_d4a6);

    // Pattern 0 and reserved slots rejected; empty slots fail save_seq.
    assert_eq!(load_seq(&mut dst, 16, &seq), Err(FileOpError::InvalidSlot));
    assert_eq!(load_seq(&mut dst, 31, &seq), Err(FileOpError::InvalidSlot));
    assert_eq!(save_seq(&dst, 33), Err(FileOpError::EmptySlot));

    // Legacy 0x20-byte track header upgrade (C:0x18a5e -> C:0x1456e).
    let mut legacy = Vec::new();
    legacy.extend_from_slice(&seq[..0x20]);
    legacy[2] = 0x20;
    legacy.extend_from_slice(&seq[TRACK_HEADER_LEN..]);
    assert!(load_seq(&mut dst, 33, &legacy).expect("legacy load_seq"));
    let loaded = dst.track(33).unwrap();
    assert_eq!(loaded.header[2], 0x2C);
    assert_eq!(
        &loaded.header[0x20..0x2C],
        &[0x9C, 0x22, 0x20, 0x39, 0x38, 0x00, 0x80, 0, 0, 0, 0, 0]
    );
    assert_eq!(loaded.events, alexa.track(32).unwrap().events);

    // Loading a .SEQ clears both hdr[0x1E] and hdr[0x1F] (C:0x1ab52 word write).
    let mut dirty = seq.clone();
    dirty[0x1E] = 0xAA;
    dirty[0x1F] = 0x55;
    assert!(load_seq(&mut dst, 34, &dirty).expect("dirty 0x1E/0x1F load_seq"));
    let loaded34 = dst.track(34).unwrap();
    assert_eq!(&loaded34.header[0x1E..0x20], &[0x00, 0x00]);

    // 0-event .SEQ commits into empty and occupied slots (moving old occupant to Undo).
    let example = fixture("EXAMPLE.SON");
    let zero_seq = save_seq(&example, 310).expect("save 0-event seq");
    assert!(load_seq(&mut dst, 35, &zero_seq).expect("load 0-event into empty"));
    assert!(dst.track(35).is_some());
    assert!(dst.track(35).unwrap().events.is_empty());

    let mut occ = fixture("ALEXA'S.SON");
    assert!(load_seq(&mut occ, 32, &zero_seq).expect("load 0-event over occupied"));
    assert_eq!(occ.param_u16(0x24), 32);
    assert_eq!(occ.track(SLOT_UNDO).unwrap().name(), "Drums");
    assert!(occ.track(32).unwrap().events.is_empty());
    assert_eq!(occ.track(32).unwrap().name(), "grace");
}

#[test]
fn arr_all_repaired_commits_empty_slot3_and_saves_undo() {
    let mut dst = new_song_loaded();
    let mut bad = save_arr(&dst).unwrap();
    bad[TRACK_HEADER_LEN + 1] = (bad[TRACK_HEADER_LEN + 1] & 0x0F) | 0x90;
    assert!(load_arr(&mut dst, &bad, true).expect("repair all-bad arr"));
    assert_eq!(dst.param_u16(0x24), SLOT_ARRANGE);
    assert!(dst.track(SLOT_UNDO).is_some());
    assert!(dst.track(SLOT_ARRANGE).unwrap().events.is_empty());
}

#[test]
fn pat_save_load_conflict_and_ghost_tracks_match_live_321() {
    let alexa = fixture("ALEXA'S.SON");
    let pat = save_pat(&alexa, 1).expect("save_pat");
    assert_eq!(pat.len(), 4_406);

    // Load into empty Pattern 2 with filename stem "MYPAT.PAT".
    let mut dst = new_song_loaded();
    let rep = load_pat(&mut dst, 2, &pat, Some("MYPAT.PAT")).expect("load_pat");
    assert_eq!(rep.loaded_slots, vec![48, 49, 52, 53, 57, 58]);
    assert!(rep.skipped_occupied.is_empty());
    assert_eq!(dst.to_bytes().len(), 27_588);
    assert_eq!(content_hash(&dst), 0xe5ee_01d5_41e2_190b);
    // Undo is untouched by Load Pattern.
    assert_eq!(dst.param_u16(0x24), 0);
    assert!(dst.track(SLOT_UNDO).is_none());

    // Conflict test: slot 32 already occupied -> skipped without overwriting.
    let mut conf = new_song_loaded();
    let seq32 = save_seq(&alexa, 32).unwrap();
    load_seq(&mut conf, 32, &seq32).unwrap();
    let rep_conf = load_pat(&mut conf, 1, &pat, Some("CONF.PAT")).expect("load_pat conflict");
    assert_eq!(rep_conf.skipped_occupied, vec![32]);
    assert_eq!(rep_conf.loaded_slots, vec![33, 36, 37, 41, 42]);
    assert_eq!(conf.to_bytes().len(), 27_588);
    assert_eq!(content_hash(&conf), 0xc1cf_78fa_aa42_58cc);

    // Ghost tracks (0-event occupied tracks from EXAMPLE.SON Pattern 18) + Slot 0 side effect.
    let example = fixture("EXAMPLE.SON");
    let ghost_pat = save_pat(&example, 18).expect("save_pat ghost");
    assert_eq!(ghost_pat.len(), 2_576);
    let mut dst_g = new_song_loaded();
    let rep_g = load_pat(&mut dst_g, 3, &ghost_pat, Some("GHOST.PAT")).expect("load_pat ghost");
    assert_eq!(rep_g.loaded_slots, vec![64, 65, 66, 69, 70, 71, 72, 73, 74, 75, 76, 77]);
    assert_eq!(dst_g.to_bytes().len(), 25_698);
    assert_eq!(content_hash(&dst_g), 0x48f7_432f_10ad_51b6);

    // 0-event ghost track with embedded NUL overlays strcpy onto "* New * \0" (C:0x2ec92).
    let mut ghost_nul = ghost_pat.clone();
    let needle = b"insert  ";
    let off = ghost_nul.windows(needle.len()).position(|w| w == needle).expect("find insert");
    ghost_nul[off..off + 8].copy_from_slice(b"Gh\x00XYZ  ");
    let mut dst_gn = new_song_loaded();
    load_pat(&mut dst_gn, 3, &ghost_nul, Some("GHOST.PAT")).expect("load_pat ghost nul");
    assert_eq!(&dst_gn.track(77).unwrap().header[0x16..0x1E], b"Gh\x00ew * ");

    // Empty pattern returns EmptySlot.
    let fresh = new_song();
    assert_eq!(save_pat(&fresh, 1), Err(FileOpError::EmptySlot));
}

#[test]
fn printer_images_and_undo_are_independent_of_adjacent_slots() {
    use son_parser::functions::undo_track;
    use son_parser::score_layout::{PrintPageLayout, PrinterType};
    let mut img = new_song_loaded();
    assert_eq!(save_prt(&img), Err(FileOpError::EmptySlot));
    let mut layout = PrintPageLayout::from_image(&img);
    layout.printer_type = Some(PrinterType::Pin24);
    layout.printer_adaptation_name = "Müller 24".into();
    layout.write_to_image(&mut img);
    let created = save_prt(&img).unwrap();
    assert_eq!(created.len(), 464);
    assert_eq!(&created[458..], &[0; 6]);
    let jet = save_prt(&fixture("DRUMMAP.SON")).unwrap();
    assert_eq!(fnv1a(&jet), 0x4610_4a06_d3c0_1d18); // JET_300.PRT
    let example = fixture("EXAMPLE.SON");
    assert_eq!(save_prt(&example).unwrap()[2], 0xff);
    assert_eq!(example.blob(SLOT_PRINTER).unwrap()[2], 0x2c);
    load_prt(&mut img, &jet).unwrap();
    let mut img = SonImage::parse(&img.to_bytes()).unwrap();
    assert_eq!(img.blob(SLOT_PRINTER).unwrap().len(), 470);
    assert_eq!(save_prt(&img).unwrap(), jet);
    assert_eq!(undo_track(&mut img), Some(SLOT_PRINTER));
    assert_eq!(save_prt(&img).unwrap(), created);
    assert_eq!(PrintPageLayout::from_image(&img).printer_adaptation_name, "Müller 24");
    let before = img.clone();
    for (i, value) in [(2, 44), (46, 6), (53, 0)] {
        let mut bad = jet.clone();
        bad[i] = value;
        assert!(load_prt(&mut img, &bad).is_err());
    }
    for len in [0, 2, 311, 312, 313, 458, 463] {
        assert!(load_prt(&mut img, &jet[..len]).is_err());
    }
    assert_eq!(img, before);
    let mut old = created[..312].to_vec();
    old[53] = 0;
    old[296..312].copy_from_slice(b"abcdefghijklmnop");
    load_prt(&mut img, &old).unwrap();
    let modern = save_prt(&img).unwrap();
    assert_eq!(modern[53], 1);
    assert_eq!(&modern[296..310], b"abcdefghijklmn");
    assert_eq!(&modern[310..406], &[255; 96]);
    assert_eq!(&modern[406..444], &[0; 38]);
    assert_eq!(&modern[444..458], b"cdefghijklmnop");
    assert_eq!(&modern[458..], &[0, 15, 255, 255, 0, 0]);
    // Body +0xFC is also the final eight characters of the name.
    assert_eq!(
        PrintPageLayout::from_image(&img).printer_adaptation_name,
        format!("{:52}abcdefgh", "Müller 24")
    );
    // A .SON with the unconverted import still present takes the same path.
    let i = img.block_index(SLOT_PRINTER).unwrap();
    old.extend_from_slice(&[0, 15, 255, 255, 0, 0]);
    img.blocks[i].data = BlockData::Raw(old);
    assert!(upgrade(&mut img).steps.iter().any(|s| s == "a"));
    assert_eq!(save_prt(&img).unwrap(), modern);
}

#[test]
fn local_printer_adaptations() {
    fn visit(root: &Path, seen: &mut std::collections::HashSet<Vec<u8>>) {
        let Ok(entries) = std::fs::read_dir(root) else { return };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_symlink() {
                continue;
            }
            if p.is_dir() {
                visit(&p, seen);
            } else if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("prt")) {
                seen.insert(std::fs::read(p).unwrap());
            }
        }
    }
    let Some(roots) = std::env::var_os("SON_CORPUS") else { return };
    let mut seen = std::collections::HashSet::new();
    for p in std::env::split_paths(&roots) {
        visit(&p, &mut seen);
    }
    let mut legacy = 0;
    for data in &seen {
        let mut img = new_song_loaded();
        load_prt(&mut img, data).unwrap();
        let restored = SonImage::parse(&img.to_bytes()).unwrap();
        let modern = save_prt(&restored).unwrap();
        if data.len() == 464 {
            assert_eq!(*data, modern);
        } else {
            legacy += 1;
            assert_eq!(modern.len(), 464);
            if fnv1a(data) == 0xfb27_d9db_85f9_d0b2 {
                // NEC_P6.PRT in both CHD_DEMO.SON and SYB_DEMO.SON.
                assert_eq!(fnv1a(&modern[..462]), 0x960f_340e_8004_da29);
            }
        }
        load_prt(&mut img, &modern).unwrap();
        assert_eq!(save_prt(&img).unwrap(), modern);
    }
    eprintln!("{} unique .PRT files including {legacy} legacy", seen.len());
}
