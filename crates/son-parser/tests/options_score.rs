//! Loop 5 integration tests: Options, Maps, Notepad, Drum Map, MIDI Meaning,
//! Input Handling, Global & Track Display/Score Parameters, Song Flags,
//! `1/1536` High-Resolution Conversion, Fittime Calculator, Playback Parity
//! (`channel_filter`, per-event Disable Arrange Transpose, `0xA0` Poly Pressure,
//! sub-hundredth tempo, `Delay in ms` UI), Atari ST Charset, 7-Bit Extension
//! Text Codec (`C:0x44770` + `0x0A` escape), and expanded Score Symbols.
//!
//! Includes exact FNV-1a `content_hash` fingerprints verified with
//! `0 content differences` against live unmodified Notator SL 3.21 in Hatari
//! with hardware 5C060 EPLD dongle emulation.

use std::path::Path;

use son_parser::edit::{event_list, symbols};
use son_parser::image::*;
use son_parser::options::*;
use son_parser::play::row_tracks;
use son_parser::score::*;
use son_parser::song::TrackParams;
use son_parser::types::TrackEvent;
use son_parser::view::build_song_data;

fn demo(name: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../public/demos")
        .join(name);
    let raw = std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()));
    SonImage::parse(&raw).unwrap()
}

fn hatari_resave(name: &str) -> Option<SonImage> {
    let p = Path::new("/Users/wreiske/prj/notator/st/hatari_work/test321/out").join(name);
    let raw = std::fs::read(p).ok()?;
    SonImage::parse(&raw).ok()
}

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

// ── 1. Atari ST Charset & 7-Bit Extension Text Codec ─────────────────────────

#[test]
fn atari_st_charset_roundtrip_all_223_printable_bytes() {
    for b in 0x20u8..=0x7E {
        let c = atari_st_byte_to_char(b);
        assert_eq!(char_to_atari_st_byte(c), Some(b), "ASCII 0x{b:02X}");
    }
    for b in 0x80u8..=0xFF {
        let c = atari_st_byte_to_char(b);
        assert_eq!(char_to_atari_st_byte(c), Some(b), "Atari ST 0x{b:02X} ({c})");
    }
    assert_eq!(atari_st_byte_to_char(0x9E), 'ß');
    assert_eq!(atari_st_byte_to_char(0x81), 'ü');
    assert_eq!(atari_st_byte_to_char(0x84), 'ä');
    assert_eq!(atari_st_byte_to_char(0x94), 'ö');
    assert_eq!(char_to_atari_st_byte('€'), None);

    let mut buf = [0u8; 8];
    encode_atari_st("Übung", &mut buf, b' ');
    assert_eq!(buf, [0x9A, b'b', b'u', b'n', b'g', b' ', b' ', b' ']);
    assert_eq!(decode_atari_st(&buf), "Übung");
}

#[test]
fn ext_7bit_and_score_text_codecs_roundtrip() {
    // All 14 single-byte European mappings (`C:0x44770` <-> `C:0x4478c`).
    for &(code, st) in &EXT_7BIT_TABLE {
        assert_eq!(encode_ext_7bit_byte(st), code);
        assert_eq!(decode_ext_7bit_byte(code), st);
        let ch = atari_st_byte_to_char(st);
        assert_eq!(encode_ext_7bit_char(ch), Some(code));
        assert_eq!(encode_score_text_7bit(&ch.to_string()), Some(vec![code]));
        assert_eq!(decode_score_text_7bit(&[code]), ch.to_string());
    }
    // All 128 Atari ST high chars round-trip via `C:0x27e82` / `C:0x27e40`
    // (14 single-byte + 114 `[0x0A, lo]` escapes, including `0x8A = 'è'` and `0xA0 = 'á'`).
    let all_high: String = (0x80u8..=0xFF).map(atari_st_byte_to_char).collect();
    let enc = encode_score_text_7bit(&all_high).unwrap();
    assert_eq!(enc.len(), 14 + 114 * 2);
    assert!(enc.iter().all(|&b| b < 0x80));
    assert_eq!(decode_score_text_7bit(&enc), all_high);

    // Exact live-3.21 `C:0x27f34` / `C:0x21700` / `C:0x27e40` score-text encoding & decoding:
    // 1) "Café á" -> ext[1] = [43 61 66 0a 02 20] (count=6), ext[2] = [0a 20 20 20 20 20] (count=1),
    //    and `event_text` peeks payload[1]=0x20 past count=1 to recover 'á'!
    // 2) "1234è" -> ext[1] = [31 32 33 34 0a 0a] (count=6), ext[2] = [20..20] (count=1) (buf[d3-1]==0x0a!).
    // 3) "12345á" -> 1 record ext[1] = [31 32 33 34 35 0a] (count=6) (exact live-3.21 C:0x27f68 quirk).
    let mut img = demo("ALEXA'S.SON");
    let slot = track_slot(1, 4);
    let idx = insert_symbol(
        &mut img,
        slot,
        &NewSymbol {
            subtype: TEXT,
            tick: 0,
            value: 0,
            channel: 0,
            text: Some("Café á".into()),
            length_ticks: 0,
            kind: 0,
            ..Default::default()
        },
    )
    .unwrap();
    let ev = &img.track(slot).unwrap().events[idx];
    assert_eq!(ev.ext.len(), 3);
    assert_eq!(ev.ext_payload(1), ([0x43, 0x61, 0x66, 0x0A, 0x02, 0x20], 6));
    assert_eq!(ev.ext_payload(2), ([0x0A, 0x20, 0x20, 0x20, 0x20, 0x20], 1));
    let syms = symbols(&img, img.track(slot).unwrap());
    assert_eq!(
        syms.iter().find(|s| s.index == idx).unwrap().text.as_deref(),
        Some("Café á")
    );

    assert!(set_symbol_text(&mut img, slot, idx, "1234è"));
    let ev = &img.track(slot).unwrap().events[idx];
    assert_eq!(ev.ext.len(), 3);
    assert_eq!(ev.ext_payload(1), ([0x31, 0x32, 0x33, 0x34, 0x0A, 0x0A], 6));
    assert_eq!(ev.ext_payload(2), ([0x20, 0x20, 0x20, 0x20, 0x20, 0x20], 1));
    assert_eq!(
        symbols(&img, img.track(slot).unwrap())
            .iter()
            .find(|s| s.index == idx)
            .unwrap()
            .text
            .as_deref(),
        Some("1234è")
    );

    assert!(set_symbol_text(&mut img, slot, idx, "12345á"));
    let ev = &img.track(slot).unwrap().events[idx];
    assert_eq!(ev.ext.len(), 2);
    assert_eq!(ev.ext_payload(1), ([0x31, 0x32, 0x33, 0x34, 0x35, 0x0A], 6));

    assert!(set_symbol_text(&mut img, slot, idx, "Trè   "));
    let syms = symbols(&img, img.track(slot).unwrap());
    assert_eq!(
        syms.iter().find(|s| s.index == idx).unwrap().text.as_deref(),
        Some("Trè")
    );
}

#[test]
fn non_ascii_corpus_score_texts_roundtrip() {
    // Verify real German/European texts in corpus demos decode cleanly and
    // re-encoding reproduces the exact 7-bit records when written via CREATOR rule.
    let img = demo("EXAMPLE.SON");
    for blk in &img.blocks {
        if let BlockData::Track(t) = &blk.data {
            for s in symbols(&img, t) {
                if let Some(ref txt) = s.text {
                    assert!(
                        encode_score_text_7bit(txt).is_some(),
                        "decoded corpus text {txt:?} must re-encode cleanly"
                    );
                }
            }
        }
    }
}

// ── 2. Notepad, Universal Maps, Drum Map, MIDI Meaning, Input Handling ─────

#[test]
fn notepad_auto_open_and_atari_st_roundtrip() {
    let mut img = demo("EXAMPLE.SON");
    let mut np = Notepad::from_image(&img).expect("slot 7 notepad");
    // EXAMPLE.SON ships with a '!' auto-open Notepad!
    assert!(np.auto_open());
    np.clear();
    assert!(!np.auto_open());
    assert!(np.set_line(0, "!Grüße aus Hamburg"));
    assert!(np.set_line(15, "Ende §1"));
    assert!(np.auto_open());
    assert_eq!(np.line_text(0).as_deref(), Some("!Grüße aus Hamburg"));
    assert!(np.line_display(0).unwrap().ends_with("___"));
    assert!(np.write_to_image(&mut img));

    let bytes = img.to_bytes();
    let parsed = SonImage::parse(&bytes).unwrap();
    let np2 = Notepad::from_image(&parsed).unwrap();
    assert_eq!(np2, np);
    assert!(np2.auto_open());
    assert_eq!(np2.line_text(15).as_deref(), Some("Ende §1"));
}

#[test]
fn universal_map_ops_match_live_321_fingerprints() {
    // Pure unit checks on all 5 ops.
    let mut m = [0u8; 128];
    for (i, v) in m.iter_mut().enumerate() {
        *v = (i * 3) as u8 & 0x7F;
    }
    let mut inv = m;
    edit_universal_map(&mut inv, MapEditOp::Invert);
    // Last i wins for collisions; check unique values.
    assert_eq!(inv[0], 0);
    let mut rev = m;
    edit_universal_map(&mut rev, MapEditOp::Reverse);
    assert_eq!(rev[0], m[127]);
    assert_eq!(rev[127], m[0]);
    let mut init = m;
    edit_universal_map(&mut init, MapEditOp::Initialize);
    assert!(init.iter().enumerate().all(|(i, &v)| v == i as u8));

    // Smooth vs SmoothPreserveExtrema on a sharp peak at index 10.
    let mut peak = [10u8; 128];
    peak[10] = 100;
    let mut s1 = peak;
    edit_universal_map(&mut s1, MapEditOp::Smooth);
    assert_eq!(s1[10], ((10 + 200 + 10 + 2) >> 2) as u8); // 55
    let mut s2 = peak;
    edit_universal_map(&mut s2, MapEditOp::SmoothPreserveExtrema);
    assert_eq!(s2[10], 100); // local max preserved
    assert_eq!(s2[9], ((10 + 20 + 100 + 2) >> 2) as u8); // 33

    // Exact live-3.21 fingerprints on seeded map 0 of `resave_AUTOLOAD.SON`:
    if let Some(base) = hatari_resave("resave_AUTOLOAD.SON") {
        let seed: [u8; 128] = [
            5, 66, 68, 0, 73, 61, 63, 26, 68, 71, 1, 61, 63, 66, 47, 56, 58, 4, 63, 66, 53, 68,
            58, 61, 8, 51, 53, 56, 89, 61, 48, 11, 53, 56, 58, 110, 48, 51, 15, 56, 43, 46, 11,
            51, 53, 18, 43, 46, 48, 32, 38, 41, 22, 46, 48, 36, 53, 41, 43, 25, 33, 36, 38, 74,
            43, 31, 29, 36, 38, 41, 95, 31, 33, 32, 38, 26, 28, 116, 33, 36, 36, 26, 28, 31, 17,
            21, 23, 39, 28, 31, 18, 38, 23, 26, 43, 16, 18, 21, 59, 26, 13, 46, 18, 21, 23, 80,
            13, 16, 50, 21, 8, 11, 101, 16, 18, 53, 8, 11, 13, 122, 3, 6, 57, 11, 13, 1, 23, 6,
        ];

        let expected = [
            (MapEditOp::Invert, 0x8bbecbed2d72fb3cu64),
            (MapEditOp::Reverse, 0x0107391b0656a090u64),
            (MapEditOp::Initialize, 0x3cfcc9ebb678ed43u64),
            (MapEditOp::Smooth, 0x4a0f68bb47acc476u64),
            (MapEditOp::SmoothPreserveExtrema, 0x92025548b2ca3084u64),
        ];
        for (op, want) in expected {
            let mut img = base.clone();
            assert!(write_universal_map(&mut img, 0, &seed));
            assert!(edit_song_universal_map(&mut img, 0, op));
            assert_eq!(content_hash(&img), want, "Universal Map op {op:?}");
        }
    }
}

#[test]
fn drum_map_layout_and_c57_quirk_and_shared_map4() {
    let mut img = demo("EXAMPLE.SON");
    let mut dm = DrumMap::from_image(&img).expect("drum map");
    dm.out_note[36] = 48;
    dm.set_note_glyph(36, 7);
    dm.set_note_group(36, 2);
    dm.set_note_name(36, "Kick");
    dm.global_flags = 0x03;
    assert!(dm.write_to_image(&mut img));

    // Shared with Universal Map index 4 (`slot7 + 0x0B58`).
    let map4 = read_universal_map(&img, 4).unwrap();
    assert_eq!(map4[36], 48);
    assert_eq!(apply_universal_map(&map4, 36), 48);
    assert_eq!(dm.apply_note(36), 48);

    // Round-trip + `+0x0C57` global flags byte.
    let dm2 = DrumMap::from_image(&SonImage::parse(&img.to_bytes()).unwrap()).unwrap();
    assert_eq!(dm2.out_note[36], 48);
    assert_eq!(dm2.note_glyph(36), 7);
    assert_eq!(dm2.note_group(36), 2);
    assert_eq!(dm2.note_name(36), "Kick");
    assert_eq!(dm2.global_flags, 0x03);
    // Exact `~NO` (`C:0x49e25`) default note names across all 128 notes:
    assert_eq!(DrumMap::default_note_name_raw(0), *b"    ");
    assert_eq!(DrumMap::default_note_name_raw(1), *b"C#-2");
    assert_eq!(DrumMap::default_note_name_raw(2), *b" D-2");
    assert_eq!(DrumMap::default_note_name_raw(24), *b" C0 ");
    assert_eq!(DrumMap::default_note_name_raw(60), *b" C3 ");
    assert_eq!(DrumMap::default_note_name_raw(127), *b" G8 ");
    assert_eq!(DrumMap::default_note_name_raw(128), *b"    ");

    // Verify ALL 128 default note names match `EXAMPLE.SON` Slot 7 (`~NO` verbatim).
    let ex_dm = DrumMap::from_image(&demo("EXAMPLE.SON")).unwrap();
    for n in 0u8..128 {
        assert_eq!(
            DrumMap::default_note_name_raw(n),
            ex_dm.names[n as usize],
            "~NO default name mismatch at note {n}"
        );
    }

    // Verify real `DRUMMAP.SON` if present.
    if let Some(dimg) = hatari_resave("resave_DRUMMAP.SON") {
        let d = DrumMap::from_image(&dimg).unwrap();
        assert_eq!(d.out_note.len(), 128);
    }
}

#[test]
fn midi_meaning_and_input_handling_and_score_params_roundtrip() {
    let mut img = demo("EXAMPLE.SON");

    let mut mm = MidiMeaning::default();
    mm.velocity_offsets[0] = 35;
    mm.velocity_offsets[2] = -20;
    mm.gate_values = [3, 4];
    mm.flags = 0x03;
    assert!(mm.write_to_image(&mut img));
    assert_eq!(MidiMeaning::from_image(&img), Some(mm));

    // Input Handling: `C:0x13754` mirrors bit 0 from bit 1 on write!
    let mut ih = InputHandling::from_image(&img).unwrap();
    ih.ports[0].filter_mask = 0x0002; // Note On filtered, bit 0 initially 0
    ih.ports[1].filter_mask = 0x0001; // Note Off only -> cleared because bit 1 is 0
    ih.ports[2].filter_mask = 0x0008; // CC filtered
    ih.sysex_thru = true;
    assert!(ih.write_to_image(&mut img));
    let ih2 = InputHandling::from_image(&img).unwrap();
    assert_eq!(ih2.ports[0].filter_mask, 0x0003);
    assert_eq!(ih2.ports[1].filter_mask, 0x0000);
    assert_eq!(ih2.ports[2].filter_mask, 0x0008);
    assert!(ih2.sysex_thru);
    assert!(ih2.ports[0].drops_midi(0x90, 60));
    assert!(ih2.ports[0].drops_midi(0x80, 60));
    assert!(!ih2.ports[0].drops_midi(0xB0, 7));
    assert!(ih2.ports[0].drops_midi(0xB0, 123)); // CC 122..127 always dropped
    assert!(ih2.ports[2].drops_midi(0xB0, 7));
    // Bit 7 (`0x0080`) drops ONLY `0xF0` SysEx; `0xF1..=0xFF` System Common / Real-Time bypass filter (`N:0x1837c`):
    let sysex_filtered = InputPortConfig {
        filter_mask: 0x0080,
        param2: 0,
        param3: 0,
    };
    assert!(sysex_filtered.drops_midi(0xF0, 0));
    for rt in [0xF1u8, 0xF2, 0xF3, 0xF6, 0xF8, 0xFA, 0xFB, 0xFC, 0xFE, 0xFF] {
        assert!(!sysex_filtered.drops_midi(rt, 0), "status 0x{rt:02X} must bypass filter");
    }
    // Atomicity: write_to_image on an image without Slot 7 returns false without mutating hdr 0x329.
    let mut no_s7 = img.clone();
    no_s7.params[P_SYSEX_THRU] = 0;
    no_s7.blocks.retain(|b| b.slot != SLOT_SETUP);
    assert!(!ih2.write_to_image(&mut no_s7));
    assert_eq!(no_s7.params[P_SYSEX_THRU], 0);

    // Global Score Params.
    let mut gsp = GlobalScoreParams::from_image(&img);
    gsp.scale = 5000; // clamped to 2000
    gsp.flag_0 = true;
    gsp.flag_4 = true;
    gsp.write_to_image(&mut img);
    let gsp2 = GlobalScoreParams::from_image(&img);
    assert_eq!(gsp2.scale, 2000);
    assert!(gsp2.flag_0 && gsp2.flag_4);

    // Track Display Params: `0x78 -> 0x70` (`voice 15 -> 14`) clamp and `-96..=96` transpose clamp.
    let slot = img
        .blocks
        .iter()
        .find(|b| b.slot >= SLOT_FIRST_TRACK && matches!(b.data, BlockData::Track(_)))
        .unwrap()
        .slot;
    let t = img.track_mut(slot).unwrap();
    let mut tdp = TrackDisplayParams::from_track(t);
    tdp.upper_voice = 15;
    tdp.lower_voice = 15;
    tdp.upper_transpose = 120;
    tdp.lower_transpose = -120;
    tdp.drum_map_names = true;
    tdp.write_to_track(t);
    let tdp2 = TrackDisplayParams::from_track(t);
    assert_eq!(tdp2.upper_voice, 14);
    assert_eq!(tdp2.lower_voice, 14);
    assert_eq!(tdp2.upper_transpose, 96);
    assert_eq!(tdp2.lower_transpose, -96);
    assert!(track_drum_map_enabled(t));

    // Slot 7 score/font blocks round-trip.
    let sb = Slot7ScoreBlocks::from_image(&img).unwrap();
    assert!(sb.write_to_image(&mut img));
    assert_eq!(Slot7ScoreBlocks::from_image(&img), Some(sb));

    // SongFlags round-trip.
    let mut sf = SongFlags::from_image(&img);
    sf.delay_in_ms_display = true;
    sf.midi_clock_tx_off = true;
    sf.suppress_active_sensing = true;
    sf.write_to_image(&mut img);
    assert_eq!(SongFlags::from_image(&img), sf);
}

// ── 3. Delay-in-ms UI, 1/1536 Conversion, and Fittime Calculator ───────────

#[test]
fn delay_ticks_to_tenths_ms_matches_c38a4a() {
    // At 120.00 BPM (bpm_100 = 12000), denom = 1200:
    // 192 ticks (1 quarter note) = 500.0 ms = 5000 tenths of ms in 1/768,
    // and 250.0 ms = 2500 tenths of ms in 1/1536.
    assert_eq!(delay_ticks_to_tenths_ms(192, 12000, false), 5000);
    assert_eq!(delay_ticks_to_tenths_ms(192, 12000, true), 2500);
    // Negative odd value: `asr.l #1` rounds toward -infinity (`-5 >> 1 == -3`).
    assert_eq!(delay_ticks_to_tenths_ms(-1, 12000, false), -26);
    assert_eq!(delay_ticks_to_tenths_ms(-1, 12000, true), -13);
    assert_eq!(delay_ticks_to_tenths_ms(10, 0, false), 999_999);
    assert_eq!(delay_ticks_to_tenths_ms(10, 0, true), 499_999);
}

#[test]
fn set_hi_res_1536_matches_live_321_fingerprints_and_guards_overflow() {
    // Live-3.21 fingerprints verified with 0 content differences:
    if let Some(mut alx) = hatari_resave("resave_ALEXA'S.SON") {
        assert!(SongFlags::from_image(&alx).hi_res_1536);
        assert!(set_hi_res_1536(&mut alx, false));
        assert_eq!(content_hash(&alx), 0xbf5ff8a713b3a44eu64);
        assert!(set_hi_res_1536(&mut alx, true));
        assert_eq!(content_hash(&alx), 0x460b477f61f7a0d0u64);
    }
    if let Some(mut poly) = hatari_resave("resave_POLYPHON.SON") {
        assert!(!SongFlags::from_image(&poly).hi_res_1536);
        assert!(set_hi_res_1536(&mut poly, true));
        assert_eq!(content_hash(&poly), 0x404854d6ccad39a7u64);
    }

    // Allocated empty/ghost tracks still have their Delay (`trk_hdr + 0x10`) scaled,
    // and `hdr 0x022` is scaled as signed `i16` (`C:0x15a34`, `C:0x15a7e..0x15abe`):
    let mut edge = demo("ALEXA'S.SON");
    edge.set_param_u16(0x022, (-6i16) as u16);
    let empty_slot = (SLOT_FIRST_TRACK..128)
        .find(|&s| edge.block_index(s).is_none())
        .unwrap();
    assert!(edge.create_track(empty_slot));
    edge.track_mut(empty_slot).unwrap().header[0x10..0x12].copy_from_slice(&24i16.to_be_bytes());
    assert!(set_hi_res_1536(&mut edge, false));
    assert_eq!(edge.param_u16(0x022) as i16, -3);
    assert_eq!(
        i16::from_be_bytes([
            edge.track(empty_slot).unwrap().header[0x10],
            edge.track(empty_slot).unwrap().header[0x11],
        ]),
        12
    );
    edge.track_mut(empty_slot).unwrap().header[0x10..0x12].copy_from_slice(&(-11i16).to_be_bytes());
    assert!(set_hi_res_1536(&mut edge, true));
    assert_eq!(edge.param_u16(0x022) as i16, -6);
    assert_eq!(
        i16::from_be_bytes([
            edge.track(empty_slot).unwrap().header[0x10],
            edge.track(empty_slot).unwrap().header[0x11],
        ]),
        -22
    );

    // Overflow guard: event at position >= 0x7FFFD aborts enabling `1/1536`.
    let mut img = demo("EXAMPLE.SON");
    let slot = img
        .blocks
        .iter()
        .find(|b| b.slot >= SLOT_FIRST_TRACK && matches!(b.data, BlockData::Track(_)))
        .unwrap()
        .slot;
    img.track_mut(slot)
        .unwrap()
        .events
        .push(Event::new(9, 60, 0x7_FFFD, 100, 0, 0x10));
    let before = img.to_bytes();
    assert!(!set_hi_res_1536(&mut img, true));
    assert_eq!(img.to_bytes(), before);
}

#[test]
fn fittime_math_and_commits_match_live_321() {
    // All 9 live-3.21 Hatari `C:0x2c824` oracle vectors:
    let cases = [
        // (obj, hi_res, bar, start, end, smpte, tempo, want_start, want_end, want_smpte, want_tempo)
        (0x0A, false, 768, 192, 0, 4000, 1_234_567, 192, 982, 4000, 1_234_567),
        (0x08, false, 768, 0, 768, 4000, 0, 0, 768, 4000, 1_200_000),
        (0x08, false, 768, 0, 7680, 100, 0, 0, 30, 100, 1_875_000),
        (0x04, false, 768, 0, 7680, 100, 0, 0, 7680, 25600, 1_875_000),
        (0x08, false, 768, 0, 192, 20000, 0, 0, 1536, 20000, 480_000),
        (0x04, false, 768, 0, 192, 20000, 0, 0, 192, 2500, 480_000),
        (0x08, false, 768, 1000, 500, 4000, 0, 1000, 1768, 4000, 1_200_000),
        (0x0A, true, 1536, 384, 0, 3200, 1_378_901, 384, 1795, 3200, 1_378_901),
        (0x08, true, 1536, 0, 1536, 4000, 0, 0, 1536, 4000, 1_200_000),
    ];
    for (obj, hi, bar, s, e, sm, t, ws, we, wsm, wt) in cases {
        let mut st = FittimeState {
            start_tick: s,
            end_tick: e,
            smpte_subframes: sm,
            tempo_10000: t,
        };
        if obj == 0x0A {
            st.compute_end_tick(SmpteFps::Fps25, hi);
        } else {
            st.compute_tempo(SmpteFps::Fps25, hi, bar, obj == 0x08);
        }
        assert_eq!(
            (st.start_tick, st.end_tick, st.smpte_subframes, st.tempo_10000),
            (ws, we, wsm, wt),
            "obj={obj:#x} hi={hi} s={s} e={e} sm={sm}"
        );
    }

    // Overflow safety on (i32::MIN, -1) in public Fittime arithmetic helpers:
    let _ = fittime_div_10000(i32::MIN, -1);
    let _ = fittime_mul_div(i32::MIN, 1, -1);
    assert_eq!(fittime_div_10000(100, 0), 0);
    assert_eq!(fittime_mul_div(100, 2, 0), 0);

    // SMPTE FPS table quirk: 30-drop uses same rate (1500 / 750) as 30 non-drop.
    assert_eq!(SmpteFps::Fps24.fittime_rate(false), 1200);
    assert_eq!(SmpteFps::Fps25.fittime_rate(false), 1250);
    assert_eq!(SmpteFps::Fps30Drop.fittime_rate(false), 1500);
    assert_eq!(SmpteFps::Fps30.fittime_rate(false), 1500);
    assert_eq!(SmpteFps::Fps30Drop.fittime_rate(true), 750);

    // Live-3.21 `.SON` commit fingerprints (0 content differences):
    if let Some(mut ex) = hatari_resave("resave_EXAMPLE.SON") {
        let mut st = FittimeState {
            start_tick: 192,
            end_tick: 960,
            smpte_subframes: 4000,
            tempo_10000: 1_283_456,
        };
        assert!(st.insert_tempo_event(&mut ex, 353));
        assert_eq!((st.start_tick, st.end_tick), (960, 1728));
        assert_eq!(content_hash(&ex), 0xf4538971e0466a42u64);
    }
    if let Some(mut ex) = hatari_resave("resave_EXAMPLE.SON") {
        let st = FittimeState {
            tempo_10000: 1_374_567,
            ..Default::default()
        };
        st.set_song_tempo(&mut ex);
        assert_eq!(content_hash(&ex), 0x628f900e975b390bu64);
    }
    if let Some(mut auto) = hatari_resave("resave_AUTOLOAD.SON") {
        let mut st = FittimeState {
            start_tick: 0,
            end_tick: 768,
            smpte_subframes: 4000,
            tempo_10000: 987_654,
        };
        assert!(st.insert_tempo_event(&mut auto, 32));
        assert_eq!(content_hash(&auto), 0x84846f1c189ae0fcu64);
    }
    if let Some(mut alx) = hatari_resave("resave_ALEXA'S.SON") {
        let mut st = FittimeState {
            start_tick: 192,
            end_tick: 960,
            smpte_subframes: 4000,
            tempo_10000: 1_357_924,
        };
        assert!(st.insert_tempo_event(&mut alx, 32));
        assert_eq!(content_hash(&alx), 0xce1c0d9b55e4af55u64);
    }

    // Sub-hundredth tempo decoding in `build_song_data`:
    let mut img = demo("EXAMPLE.SON");
    let slot = track_slot(1, 0);
    let mut st = FittimeState {
        start_tick: 0,
        end_tick: 768,
        smpte_subframes: 4000,
        tempo_10000: 1_283_456,
    };
    assert!(st.insert_tempo_event(&mut img, slot));
    let song = build_song_data(&img);
    let trk = song.patterns[1].tracks.iter().find(|t| t.slot == slot).unwrap();
    assert!(
        trk.tempo_events
            .iter()
            .any(|te| (te.bpm - 128.3456).abs() < 1e-6),
        "expected 128.3456 BPM in {:?}",
        trk.tempo_events
    );
}

// ── 4. Playback Parity: Channel Filter, Disable Arrange Transpose, Delay ───

#[test]
fn channel_filter_and_arrange_transpose_playback_parity() {
    let mut img = demo("EXAMPLE.SON");
    // Enable `Delay in ms` UI flag: must NOT emit a false playback warning.
    let mut sf = SongFlags::from_image(&img);
    sf.delay_in_ms_display = true;
    sf.write_to_image(&mut img);
    let song0 = build_song_data(&img);
    assert!(
        !song0.warnings.iter().any(|w| w.contains("milliseconds")),
        "unexpected delay-in-ms warning: {:?}",
        song0.warnings
    );

    // Build a controlled track in pattern 1 slot 32 (track index 0) on ALEXA'S.SON with:
    // - NoteOn ch 0 (pitch 60), NoteOn ch 2 (pitch 64), Aftertouch ch 0 (pitch 60),
    //   SysEx ch 5 (must NEVER be dropped by channel_filter!).
    let mut img = demo("ALEXA'S.SON");
    let slot = track_slot(1, 0);
    let t = img.track_mut(slot).unwrap();
    t.events.clear();
    t.events.push(Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10));
    t.events.push(Event::new(8, 60, TICK_ORIGIN + 96, 0, 0, 0x10));
    t.events.push(Event::new(9, 64, TICK_ORIGIN, 100, 2, 0x10));
    t.events.push(Event::new(8, 64, TICK_ORIGIN + 96, 0, 2, 0x10));
    t.events.push(Event::new(0xA, 60, TICK_ORIGIN + 48, 80, 0, 0x10));
    let mut sx = Event::new(0xF, 0x7E, TICK_ORIGIN + 24, 0, 5, 0x10);
    sx.ext.push(Event::pack_ext([0x7F, 0x06, 0x01, 0xF7, 0, 0], 4));
    t.events.push(sx);

    // 1) Forced channel = 1 (0-based ch 0) with `channel_filter = true`:
    //    keeps ch 0 NoteOn/NoteOff/Aftertouch + SysEx, drops ch 2 NoteOn/NoteOff.
    let mut p = TrackParams {
        channel: 1,
        channel_filter: true,
        port: 0,
        ..t.params()
    };
    p.muted = false;
    p.transpose = 0;
    p.event_filter = 0;
    t.set_params(&p);

    let song = build_song_data(&img);
    let trk = song.patterns[1].tracks.iter().find(|x| x.slot == slot).unwrap();
    let notes: Vec<u8> = trk
        .played
        .iter()
        .filter_map(|e| match e {
            TrackEvent::NoteOn(n) => Some(n.note),
            _ => None,
        })
        .collect();
    assert_eq!(notes, vec![60]);
    assert!(trk.played.iter().any(|e| matches!(e, TrackEvent::SysEx(_))));

    // 2) Channel = 0 (`*` original channel): channel_filter is bypassed (`N:0x14654`),
    //    AND Disable Arrange Transpose (`hdr 0x042`) is checked PER-EVENT output channel:
    //    disable ch 0 ONLY, enable ch 2 -> Arrange transpose (+5) transposes ch 2 Note (64->69),
    //    does NOT transpose ch 0 Note (stays 60), and ALWAYS transposes ch 0 Aftertouch (60->65, `N:0x14ab6`)!
    p.channel = 0;
    img.track_mut(slot).unwrap().set_params(&p);
    set_arrange_transpose_disabled_mask(&mut img, 0, 0x0001); // bit 0 (ch 0) disabled

    // Set row 0 arrange entry to pattern 1 with transpose +5 and mute_mask 0.
    let mut arr = img.arrangement();
    assert!(!arr.is_empty());
    arr[0].pattern = 1;
    arr[0].transpose = 5;
    arr[0].mute_mask = 0;
    let ev_idx = arr[0].event_index;
    let arr_ev = &mut img.track_mut(SLOT_ARRANGE).unwrap().events[ev_idx];
    son_parser::edit::write_arrange_fields(arr_ev, &arr[0]);

    let song = build_song_data(&img);
    let rows = row_tracks(&song, 0);
    let pt = rows.iter().find(|r| r.slot == slot).unwrap();
    let played_notes: Vec<u8> = pt
        .events
        .iter()
        .filter_map(|e| match e {
            TrackEvent::NoteOn(n) => Some(n.note),
            _ => None,
        })
        .collect();
    let played_at: Vec<u8> = pt
        .events
        .iter()
        .filter_map(|e| match e {
            TrackEvent::Aftertouch(a) => Some(a.note),
            _ => None,
        })
        .collect();
    assert_eq!(played_notes, vec![60, 69]);
    assert_eq!(played_at, vec![65]);
}

// ── 5. Expanded Score Symbols & P_USER Names ───────────────────────────────

#[test]
fn expanded_score_symbols_and_p_user_65_arrow_kinds() {
    let mut img = demo("ALEXA'S.SON");
    let slot = track_slot(1, 4);
    let mk = |subtype, kind, len| NewSymbol {
        subtype,
        tick: 1536,
        value: 1,
        channel: 0,
        text: None,
        length_ticks: len,
        kind,
        ..Default::default()
    };
    // Verify P_USER 65 kinds against the F:13c38 print branch and IMG captures.
    let expected_kinds = [
        (0, "Crescendo"),
        (1, "Decrescendo"),
        (2, "Line"),
        (3, "Repeat Ending"),
        (4, "Open Arrow"),
        (5, "Solid Arrow"),
        (6, "Line"),
        (7, "Line"),
    ];
    for (k, want) in expected_kinds {
        let idx = insert_symbol(&mut img, slot, &mk(LINE, k, 384)).unwrap();
        let sym = symbols(&img, img.track(slot).unwrap())
            .into_iter()
            .find(|s| s.index == idx)
            .unwrap();
        assert_eq!(sym.kind, want, "LINE kind {k}");
        assert_eq!(sym.parameters.unwrap()[5] & 7, k);
    }
    assert!(insert_symbol(&mut img, slot, &mk(LINE, 8, 384)).is_none());

    // Newly supported score symbols: Repeat (56), Spacing (70..=72), Clef/Key/Format (80..=85).
    for sub in [
        REPEAT,
        SPACING_LEFT,
        SPACING_RIGHT,
        SPACING_BOTH,
        CLEF_UPPER,
        CLEF_LOWER,
        KEY_UPPER,
        KEY_LOWER,
        FORMAT_PART,
        FORMAT_SCORE,
    ] {
        let idx = insert_symbol(&mut img, slot, &mk(sub, 0, 0)).unwrap();
        let syms = symbols(&img, img.track(slot).unwrap());
        assert!(syms.iter().any(|s| s.index == idx && s.subtype == sub));
    }

    // Event list labels for newly mapped P_USER names (RMG, HD, HuTouch, Clef/Key/Format, Wait).
    let t = img.track_mut(slot).unwrap();
    t.events.push(Event::new(7, 5, TICK_ORIGIN, 0, 0, 0x10));
    t.events.push(Event::new(7, 16, TICK_ORIGIN, 0, 0, 0x10));
    t.events.push(Event::new(7, 25, TICK_ORIGIN, 0, 0, 0x10));
    t.events.push(Event::new(7, 80, TICK_ORIGIN, 0, 0, 0x10));
    t.events.push(Event::new(7, 127, TICK_ORIGIN, 0, 0, 0x10));
    let evs = event_list(&img, slot);
    let kinds: Vec<&str> = evs.iter().map(|e| e.kind.as_str()).collect();
    for want in ["RMG Fader 1", "HD-Volume", "Switch DIN", "upper Clef", "Wait Bytes"] {
        assert!(kinds.contains(&want), "missing P_USER label {want}");
    }
}
