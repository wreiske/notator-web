//! Integration tests for Notator SL 3.21 Standard MIDI File (`.MID`) import
//! (`C:0x3f328`) and raw pattern export (`C:0x3fa64`).
//!
//! All FNV-1a and `content_hash` fingerprints below were verified byte-for-byte
//! against live unmodified Notator SL 3.21 in Hatari with 5C060 dongle emulation.

mod common;

use std::path::Path;

use common::content_hash;
use son_parser::file_ops::{load_seq, new_song, save_seq};
use son_parser::image::*;
use son_parser::midi_export::export_pattern_to_midi_321;
use son_parser::midi_import::{import_midi, MidiImportError};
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

fn new_song_loaded() -> SonImage {
    let mut img = new_song();
    upgrade(&mut img);
    img
}

fn wrap_mtrk(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(b"MTrk");
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(body);
    out
}

fn build_smf(format: u16, division: u16, tracks: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"MThd");
    out.extend_from_slice(&6u32.to_be_bytes());
    out.extend_from_slice(&format.to_be_bytes());
    out.extend_from_slice(&(tracks.len() as u16).to_be_bytes());
    out.extend_from_slice(&division.to_be_bytes());
    for t in tracks {
        out.extend_from_slice(t);
    }
    out
}

#[test]
fn export_midi_321_matches_live_format1_1536_and_768() {
    // ALEXA'S.SON Pattern 1: 1/1536 mode (384 PPQN), 6 tracks -> Format 1 (7 chunks).
    let alexa = fixture("ALEXA'S.SON");
    let mid_alexa = export_pattern_to_midi_321(&alexa, 1).expect("export ALEXA P1");
    assert_eq!(mid_alexa.len(), 2_929);
    assert_eq!(fnv1a(&mid_alexa), 0xb7bd_e585_c135_b9aa);
    assert_eq!(&mid_alexa[8..14], &[0x00, 0x01, 0x00, 0x07, 0x01, 0x80]);

    // EXAMPLE.SON Pattern 18: 1/768 mode (192 PPQN), 3 non-empty tracks + text events.
    let example = fixture("EXAMPLE.SON");
    let mid_ex = export_pattern_to_midi_321(&example, 18).expect("export EXAMPLE P18");
    assert_eq!(mid_ex.len(), 1_439);
    assert_eq!(fnv1a(&mid_ex), 0x17f1_b716_113b_7caf);
    assert_eq!(&mid_ex[8..14], &[0x00, 0x01, 0x00, 0x04, 0x00, 0xC0]);

    // Empty pattern returns None.
    assert!(export_pattern_to_midi_321(&new_song(), 1).is_none());
}

#[test]
fn export_midi_321_format0_single_track_matches_live() {
    let alexa = fixture("ALEXA'S.SON");
    let seq32 = save_seq(&alexa, 32).unwrap();
    let mut single = new_song_loaded();
    load_seq(&mut single, 32, &seq32).unwrap();

    let mid = export_pattern_to_midi_321(&single, 1).expect("export Format 0");
    assert_eq!(mid.len(), 617);
    assert_eq!(fnv1a(&mid), 0xeef1_845b_1b7a_e0be);
    // Format 0, 1 track, 192 PPQN, no conductor track.
    assert_eq!(&mid[8..14], &[0x00, 0x00, 0x00, 0x01, 0x00, 0xC0]);
}

#[test]
fn import_midi_example_matches_live_321() {
    let example = fixture("EXAMPLE.SON");
    let mid_ex = export_pattern_to_midi_321(&example, 18).unwrap();

    let mut dst = new_song_loaded();
    let rep = import_midi(&mut dst, 1, &mid_ex).expect("import_midi");
    assert_eq!(rep.format, 1);
    assert_eq!(rep.file_ppqn, 192);
    assert_eq!(rep.imported_slots, vec![32, 33, 34]);
    assert_eq!(dst.to_bytes().len(), 25_146);
    assert_eq!(content_hash(&dst), 0x0c24_1cdb_6043_5ed6);
    // Slot 15 and Undo untouched.
    assert!(dst.block_index(SLOT_SIGNATURE).is_none());
    assert!(dst.track(SLOT_UNDO).is_none());
}

#[test]
fn import_midi_rich_features_and_reexport_match_live_321() {
    // Conductor: 6/8 time sig, 135 BPM (444444 us), 2nd time sig (ignored), Key Sig (ignored).
    let mut cond = Vec::new();
    cond.extend_from_slice(&[0x00, 0xFF, 0x58, 0x04, 0x06, 0x03, 0x18, 0x08]);
    cond.extend_from_slice(&[0x00, 0xFF, 0x51, 0x03, 0x06, 0xC8, 0x1C]);
    cond.extend_from_slice(&[0x00, 0xFF, 0x58, 0x04, 0x03, 0x02, 0x18, 0x08]);
    cond.extend_from_slice(&[0x00, 0xFF, 0x59, 0x02, 0x02, 0x00]);
    cond.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);

    // Track 1: Ch Prefix, short Track Name, Program Change, NoteOn + running vel=0 + NoteOff,
    // 2nd Tempo 140 BPM (>127 -> 0x78), Lyric >8B, 3B SysEx, 10B SysEx, F7 escape (skipped).
    let mut t1 = Vec::new();
    t1.extend_from_slice(&[0x00, 0xFF, 0x20, 0x01, 0x03]);
    t1.extend_from_slice(&[0x00, 0xFF, 0x03, 0x03, b'B', b'a', b's']);
    t1.extend_from_slice(&[0x00, 0xC3, 0x21]);
    t1.extend_from_slice(&[0x00, 0x93, 0x3C, 0x64]);
    t1.extend_from_slice(&[0x60, 0x3C, 0x00]);
    t1.extend_from_slice(&[0x60, 0x83, 0x40, 0x40]);
    t1.extend_from_slice(&[0x00, 0xFF, 0x51, 0x03, 0x06, 0x8A, 0x1B]);
    t1.extend_from_slice(b"\x00\xFF\x05\x0CHello Lyric!");
    t1.extend_from_slice(&[0x60, 0xF0, 0x03, 0x7E, 0x7F, 0xF7]);
    t1.extend_from_slice(&[0x60, 0xF0, 0x0A, 0x41, 0x10, 0x42, 0x12, 0x40, 0x00, 0x7F, 0x00, 0x41, 0xF7]);
    t1.extend_from_slice(&[0x00, 0xF7, 0x02, 0x01, 0x02]);
    t1.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);

    // Track 2: unnamed ("*MIDIFIL"), 480 PPQN quarter-note delta.
    let mut t2 = Vec::new();
    t2.extend_from_slice(&[0x00, 0x90, 0x48, 0x50]);
    t2.extend_from_slice(&[0x83, 0x60, 0x90, 0x48, 0x00]);
    t2.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);

    let smf = build_smf(1, 480, &[wrap_mtrk(&cond), wrap_mtrk(&t1), wrap_mtrk(&t2)]);

    // 1/768 mode import.
    let mut dst768 = new_song_loaded();
    let rep = import_midi(&mut dst768, 1, &smf).expect("import rich 768");
    assert_eq!(rep.imported_slots, vec![32, 33]);
    assert_eq!(dst768.param_u16(0x1C), 6);
    assert_eq!(dst768.param_u16(0x1E), 2);
    assert_eq!(dst768.param_u32(0x3F0), 1_350_000);
    assert_eq!(dst768.track(32).unwrap().header[3], 4);
    assert_eq!(dst768.track(33).unwrap().name(), "*MIDIFIL");
    // 480 SMF ticks at 480 PPQN -> 192 ticks in 1/768 mode.
    assert_eq!(dst768.track(33).unwrap().events[1].position(), TICK_ORIGIN + 192);
    // 2nd tempo (140 BPM > 127) encoded as status=7, ch=8, d1=1, d2=12.
    let tempo_ev = &dst768.track(32).unwrap().events[4];
    assert_eq!((tempo_ev.status(), tempo_ev.channel(), tempo_ev.data1(), tempo_ev.data2()), (7, 8, 1, 12));

    // Re-exporting produces the exact 160-byte live 3.21 .MID!
    let reexp = export_pattern_to_midi_321(&dst768, 1).expect("re-export rich");
    assert_eq!(reexp.len(), 160);
    assert_eq!(fnv1a(&reexp), 0x7132_81f7_0328_7046);

    // 1/1536 mode import scales 480 SMF ticks -> 384 Notator ticks.
    let mut dst1536 = fixture("ALEXA'S.SON");
    let rep1536 = import_midi(&mut dst1536, 50, &smf).expect("import rich 1536");
    assert_eq!(rep1536.imported_slots, vec![816, 817]);
    assert_eq!(dst1536.track(817).unwrap().events[1].position(), TICK_ORIGIN + 384);
}

#[test]
fn import_midi_rejects_format2_smpte_and_malformed_without_mutation() {
    let mut img = new_song_loaded();
    let before = img.clone();

    let fmt2 = build_smf(2, 192, &[]);
    assert_eq!(import_midi(&mut img, 1, &fmt2), Err(MidiImportError::UnsupportedFormat(2)));
    assert_eq!(img, before);

    let smpte = build_smf(1, 0xE728, &[]); // -25 fps, 40 ticks/frame
    assert_eq!(import_midi(&mut img, 1, &smpte), Err(MidiImportError::SmpteUnsupported));
    assert_eq!(img, before);

    assert_eq!(import_midi(&mut img, 1, b"not a midi file"), Err(MidiImportError::Truncated));
    assert_eq!(import_midi(&mut img, 100, &fmt2), Err(MidiImportError::InvalidPattern));
    assert_eq!(img, before);
}

#[test]
fn import_midi_format0_keeps_single_track_without_channel_split() {
    let mut body = Vec::new();
    body.extend_from_slice(&[0x00, 0x90, 0x3C, 0x64]); // Ch 1
    body.extend_from_slice(&[0x00, 0x91, 0x40, 0x50]); // Ch 2
    body.extend_from_slice(&[0x60, 0x80, 0x3C, 0x00]);
    body.extend_from_slice(&[0x00, 0x81, 0x40, 0x00]);
    body.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);
    let smf = build_smf(0, 192, &[wrap_mtrk(&body)]);

    let mut img = new_song_loaded();
    let rep = import_midi(&mut img, 1, &smf).expect("import Format 0");
    assert_eq!(rep.format, 0);
    assert_eq!(rep.imported_slots, vec![32]);
    assert_eq!(img.track(32).unwrap().events.len(), 4);
    assert_eq!(img.track(32).unwrap().name(), "*MIDIFIL");
}

#[test]
fn midi_321_edge_quirks_shared_regs_i16_tempo_denom11_and_trailing_0a() {
    // 1. Shared 6-word engine registers E[0..6] across Lyric, PC, SysEx, Tempo, and cross-track.
    let mut t1 = Vec::new();
    t1.extend_from_slice(b"\x00\xFF\x03\x04Trk1");
    t1.extend_from_slice(&[0x00, 0x90, 0x3C, 0x64]);
    t1.extend_from_slice(b"\x00\xFF\x05\x0CHello Lyric!");
    t1.extend_from_slice(&[0x30, 0xC0, 0x06]); // PC after Lyric -> d2 = 'r' (0x72)
    t1.extend_from_slice(&[0x00, 0xF0, 0x06, 0x41, 0x10, 0x42, 0x43, 0x44, 0xF7]); // partial SysEx -> ext c2 43 44 f7 e3 a1
    t1.extend_from_slice(&[0x20, 0xC0, 0x07]); // PC after 6B SysEx -> d2 = 0x44
    t1.extend_from_slice(&[0x00, 0xF0, 0x04, 0x41, 0x10, 0x42, 0xF7]); // 4B SysEx -> ext c2 77 10 f7 63 a1
    t1.extend_from_slice(&[0x00, 0xFF, 0x51, 0x03, 0x00, 0x03, 0xE8]); // 1st tempo: us=1000 -> 60000 as i16 = -5536 -> clamped 25 BPM!
    t1.extend_from_slice(&[0x00, 0x90, 0x3C, 0x64]); // restore arg_count=2
    t1.extend_from_slice(&[0x00, 0xFF, 0x51, 0x03, 0x06, 0x8A, 0x1B]); // 2nd tempo: 140 BPM -> clobbers E[0]=0x78
    t1.extend_from_slice(&[0x30, 0x3C, 0x00]); // running status after 2nd tempo -> status=7, ch=8!
    t1.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);
    let smf = build_smf(0, 192, &[wrap_mtrk(&t1)]);

    let mut img = new_song_loaded();
    import_midi(&mut img, 1, &smf).expect("import quirk smf");
    assert_eq!(img.param_u32(0x3F0), 250_000); // signed i16 clamp to 25 BPM
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs[2].lead, [0x06, 0xC0, 0x1E, 0x30, 0xE5, 0x00]); // PC d2='r'
    assert_eq!(evs[3].ext, vec![[0xC2, 0x43, 0x44, 0xF7, 0xE3, 0xA1]]);
    assert_eq!(evs[4].lead, [0x07, 0xC0, 0x1E, 0x50, 0x89, 0x00]); // PC d2=0x44
    assert_eq!(evs[5].ext, vec![[0xC2, 0x77, 0x10, 0xF7, 0x63, 0xA1]]);
    assert_eq!(evs[8].lead, [0x3C, 0x70, 0x1E, 0x80, 0x01, 0x08]); // running status clobbered to 0x78

    // 2. DENOM_TO_SMF_POW2[11] == 7 and trailing 0x0A dropped in decode_text_321.
    let mut img2 = new_song_loaded();
    img2.set_param_u16(0x1E, 11);
    assert!(img2.create_track(32));
    assert!(img2.create_track(33));
    let mut text_ev = Event::new(7, 0x3C, TICK_ORIGIN, 0, 0, 0x10);
    text_ev.ext.push(Event::pack_ext([0x40, 0x4C, 0, 0, 0, 0], 6));
    text_ev.ext.push(Event::pack_ext([b'A', 0x0A, 0, 0, 0, 0], 2));
    img2.track_mut(32).unwrap().events.push(text_ev);
    img2.track_mut(33).unwrap().events.push(Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10));

    let out = export_pattern_to_midi_321(&img2, 1).expect("export denom11 + trailing 0x0A");
    // Conductor time sig byte at offset 0x1B must be 7 (not fallback 2).
    assert_eq!(out[0x1B], 7);
    // Text meta must be FF 01 01 41 (trailing 0x0A dropped).
    assert!(out.windows(4).any(|w| w == [0xFF, 0x01, 0x01, b'A']));
    assert!(!out.windows(5).any(|w| w == [0xFF, 0x01, 0x02, b'A', 0x0A]));
}
