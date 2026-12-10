//! `Process Data` (`C:0x1a0e4` / `C:0x2ed00` / `C:0x323ca`), `Normalize`
//! (`C:0x19f0e`), `Process Note Attributes` (`C:0x3b092`), and `Lines`
//! (`C:0x3cab0`, `C:0x14d08`, `C:0x14d5a`, `C:0x3cae4`) against unmodified
//! Notator SL 3.21.
//!
//! Every `content_hash` fingerprint below is the FNV-1a content hash of the
//! `.SON` file saved by live Notator SL 3.21 running in Hatari with 5C060
//! dongle emulation (0 content differences).

mod common;

use common::content_hash;
use son_parser::functions::lines::*;
use son_parser::functions::process::*;
use son_parser::functions::undo_track;
use son_parser::image::*;
use son_parser::quantize::{groove_track_range, QuantizeMode};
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
fn normalize_matches_321() {
    // 1a: Standalone Normalize (d1 = -2) on ALEXA'S.SON slot 100 ("** OK **", tr=-9, vel=+26, ch=1)
    let mut img = demo("ALEXA'S.SON");
    assert!(normalize_track(&mut img, 100, None));
    assert_eq!(&img.track(100).unwrap().header[0x16..0x1E], b"*Normal ");
    assert_eq!(img.track(100).unwrap().header[0x03], 0x01); // standalone preserves hdr[3]
    assert_eq!(img.track(100).unwrap().header[0x05], 0);
    assert_eq!(img.track(100).unwrap().header[0x06], 0);
    assert_eq!(content_hash(&img), 0x35dc11ca1f25d78c);
    assert_roundtrip(&img);

    // 1b: Standalone Normalize on ALEXA'S.SON slot 227 ("Piano1  ", non-'*' name kept)
    let mut img = demo("ALEXA'S.SON");
    assert!(normalize_track(&mut img, 227, None));
    assert_eq!(&img.track(227).unwrap().header[0x16..0x1E], b"Piano1  ");
    assert_eq!(content_hash(&img), 0x3af462eaf3bd463c);
    assert_roundtrip(&img);

    // 1c: Diff-Normalize ALEXA'S.SON slot 227 against slot 36 (no undo, clears hdr[3] low 5 bits)
    let mut img = demo("ALEXA'S.SON");
    assert!(normalize_track(&mut img, 227, Some(36)));
    assert_eq!(img.track(227).unwrap().header[0x03] & 0x1F, 0);
    assert_eq!(content_hash(&img), 0xa952a308903804fc);
    assert_roundtrip(&img);

    // Edge B1/B2: Full parameter Normalize (port+ch, transpose, vel, compress, key-range, delay)
    let make_full_ex = || {
        let mut img = demo("EXAMPLE.SON");
        let h = &mut img.track_mut(353).unwrap().header;
        h[0x03] = 0x23; // port 1 + ch 3
        h[0x05] = 5;
        h[0x06] = (-10i8) as u8;
        h[0x07] = (-1i8) as u8;
        h[0x09] = 36;
        h[0x0A] = 43;
        h[0x10..0x12].copy_from_slice(&(-20i16).to_be_bytes());
        img
    };

    let mut img = make_full_ex();
    assert!(normalize_track(&mut img, 353, None));
    assert_eq!(img.track(353).unwrap().header[0x03], 0x23);
    assert_eq!(img.track(353).unwrap().header[0x09], 0);
    assert_eq!(img.track(353).unwrap().header[0x0A], 0);
    assert_eq!(img.track(353).unwrap().header[0x10..0x12], [0, 0]);
    assert_eq!(content_hash(&img), 0x93a0f17eeb3da457);
    assert_roundtrip(&img);

    let mut img = make_full_ex();
    assert!(normalize_track(&mut img, 353, Some(354)));
    assert_eq!(img.track(353).unwrap().header[0x03], 0x20); // port bits kept, ch cleared
    assert_eq!(content_hash(&img), 0xf03f454a13cb39ef);
    assert_roundtrip(&img);
}

#[test]
fn process_data_transforms_and_quantize_match_321() {
    // 2a: Combined channel, transpose, velocity, compress, key-range, delay on ALEXA slot 37 (0x80 & 0x90)
    let mut img = demo("ALEXA'S.SON");
    let mut p = ProcessDataParams::from_track(&img, 37).unwrap();
    p.channel = 5;
    p.en_channel = true;
    p.transpose = 12;
    p.en_transpose = true;
    p.velocity_off = 15;
    p.en_velocity = true;
    p.compress = 2;
    p.en_compress = true;
    p.key_lowest = 30;
    p.key_highest = 90;
    p.en_key_range = true;
    p.delay = -12;
    p.en_delay = true;
    assert!(process_data_raw(&mut img, 37, &p));
    assert_eq!(content_hash(&img), 0x62f18e89a7cd9c5f);
    assert_roundtrip(&img);

    // 2b: Unranged crescendo + Shift sub-tick reset on ALEXA slot 227
    let mut img = demo("ALEXA'S.SON");
    let mut p = ProcessDataParams::from_track(&img, 227).unwrap();
    p.cresc_start = 20;
    p.cresc_end = 110;
    p.en_crescendo = true;
    p.en_subtick_reset = true;
    assert!(process_data_raw(&mut img, 227, &p));
    assert_eq!(content_hash(&img), 0x92c045f597743451);
    assert_roundtrip(&img);

    // 2c: Ranged crescendo + compress -2 + transpose -24 on ALEXA slot 227
    let mut img = demo("ALEXA'S.SON");
    let mut p = ProcessDataParams::from_track(&img, 227).unwrap();
    p.transpose = -24;
    p.en_transpose = true;
    p.compress = -2;
    p.en_compress = true;
    p.range_start = 768;
    p.range_end = 3072;
    p.en_range = true;
    p.cresc_start = 100;
    p.cresc_end = 30;
    p.en_crescendo = true;
    assert!(process_data_raw(&mut img, 227, &p));
    assert_eq!(content_hash(&img), 0x7f15638787b63224);
    assert_roundtrip(&img);

    // 2d: Quantize modes 0, 1, 2 (Capture), 3 (OnAndOff), 4 (On), 5 (All) on EXAMPLE slot 353 (1/768)
    for (mode, expected) in [
        (QuantizeMode::MusicalI, 0x46d58ba6f0107cbcu64),
        (QuantizeMode::MusicalII, 0xb9b0a6b44f887acd),
        (QuantizeMode::OnAndOff, 0x5a76955a39859322),
        (QuantizeMode::On, 0xf2c34e2766d06863),
        (QuantizeMode::All, 0x5a76955a39859322),
    ] {
        let mut img = demo("EXAMPLE.SON");
        let mut p = ProcessDataParams::from_track(&img, 353).unwrap();
        p.quantize_idx = 4;
        p.en_quantize = true;
        p.quantize_mode = mode;
        assert!(process_data_raw(&mut img, 353, &p));
        assert_eq!(content_hash(&img), expected, "qmode={mode:?}");
        assert_roundtrip(&img);
    }

    // Capture quantize (qmode=2) with hdr[0x32D]=12, hdr[0x32E]=40
    let mut img = demo("EXAMPLE.SON");
    img.params[0x32D] = 12;
    img.params[0x32E] = 40;
    let mut p = ProcessDataParams::from_track(&img, 353).unwrap();
    p.quantize_idx = 4;
    p.en_quantize = true;
    p.quantize_mode = QuantizeMode::Capture;
    assert!(process_data_raw(&mut img, 353, &p));
    assert_eq!(content_hash(&img), 0x4d6e201ffe8f9ccb);
    assert_roundtrip(&img);

    // 1/1536 mode Quantize on ALEXA slot 36: q=4 MusicalII AND q=0 (384 > 0xC0 -> halved to 192)
    let mut img = demo("ALEXA'S.SON");
    let mut p = ProcessDataParams::from_track(&img, 36).unwrap();
    p.quantize_idx = 4;
    p.en_quantize = true;
    p.quantize_mode = QuantizeMode::MusicalII;
    assert!(process_data_raw(&mut img, 36, &p));
    assert_eq!(content_hash(&img), 0x34445fad766ae1ad);

    let mut img = demo("ALEXA'S.SON");
    let mut p = ProcessDataParams::from_track(&img, 36).unwrap();
    p.quantize_idx = 0;
    p.en_quantize = true;
    p.quantize_mode = QuantizeMode::MusicalI;
    assert!(process_data_raw(&mut img, 36, &p));
    assert_eq!(content_hash(&img), 0x09255069cc47c8bf);
    assert_roundtrip(&img);

    // Edge C1/C2: Yamaha SysEx 0xF0 d1=0x43 quirk (with and without en_channel)
    let make_syx = || {
        let mut img = demo("EXAMPLE.SON");
        let ev = &mut img.track_mut(353).unwrap().events[3];
        ev.lead = [0x43, 0xF0, 0x1E, 0x06, 0x2B, 0x00];
        img
    };
    let mut img = make_syx();
    let mut p = ProcessDataParams::from_track(&img, 353).unwrap();
    p.channel = 7;
    p.en_channel = true;
    assert!(process_data_raw(&mut img, 353, &p));
    assert_eq!(content_hash(&img), 0x809085111b0eaf81);

    let mut img = make_syx();
    let mut p = ProcessDataParams::from_track(&img, 353).unwrap();
    p.transpose = 2;
    p.en_transpose = true;
    assert!(process_data_raw(&mut img, 353, &p));
    assert_eq!(content_hash(&img), 0x76936b2f8b59d8c9);
}

#[test]
fn process_data_groove_matches_321() {
    // Full-track and ranged Groove C:0x323ca on 1/768 (EXAMPLE slot 353)
    let mut img = demo("EXAMPLE.SON");
    assert!(groove_track_range(&mut img, 353, -3, None, false, QuantizeMode::MusicalII));
    assert_eq!(img.track(353).unwrap().header[0x04], 10);
    assert_eq!(img.track(353).unwrap().header[0x08], 0); // write_groove_hdr=false
    assert_eq!(content_hash(&img), 0xa79c05bd79c31bea);
    assert_roundtrip(&img);

    let mut img = demo("EXAMPLE.SON");
    assert!(groove_track_range(
        &mut img,
        353,
        -3,
        Some((TICK_ORIGIN, TICK_ORIGIN + 1536)),
        false,
        QuantizeMode::MusicalII,
    ));
    assert_eq!(content_hash(&img), 0x9a62b700451da0b4);
    assert_roundtrip(&img);

    // Full-track and ranged Groove C:0x323ca on 1/1536 (ALEXA slot 36)
    let mut img = demo("ALEXA'S.SON");
    assert!(groove_track_range(&mut img, 36, -3, None, false, QuantizeMode::MusicalII));
    assert_eq!(content_hash(&img), 0x9e3367ed7275bc10);

    let mut img = demo("ALEXA'S.SON");
    assert!(groove_track_range(
        &mut img,
        36,
        -3,
        Some((TICK_ORIGIN + 768, TICK_ORIGIN + 3072)),
        false,
        QuantizeMode::MusicalII,
    ));
    assert_eq!(content_hash(&img), 0x0b4a29d68136e93d);
    assert_roundtrip(&img);
}

#[test]
fn process_note_attributes_matches_321() {
    // 3a: All 10 attributes + Pitch Any-Octave (C) + Attr #1=-2, Attr #4=-16, Attr #9=2, Attr #10=10
    let mut img = demo("ALEXA'S.SON");
    let p = NoteAttrParams {
        pitch_mode: AttrFilterMode::Equal,
        pitch_lo: 60,
        pitch_any_octave: true,
        attr1_enharmonic: Some(-2),
        attr2_flag: Some(8),
        attr3_mode: Some(0x40),
        attr4_offset: Some(-16),
        attr5_flag: Some(0x10),
        attr6_dir: Some(0x20),
        attr7_stem: Some(0x0C),
        attr8_glyph: Some(9),
        attr9_glyph: Some(2),
        attr10_glyph: Some(10),
        ..Default::default()
    };
    assert!(process_note_attributes(&mut img, 227, &p));
    assert_eq!(content_hash(&img), 0x47131844c002a026);
    assert_roundtrip(&img);

    // 3b: Position Inside + Length Inside on EXAMPLE slot 336
    let mut img = demo("EXAMPLE.SON");
    let p = NoteAttrParams {
        position_mode: AttrFilterMode::Inside,
        position_start: 0,
        position_end: 1536,
        length_mode: AttrFilterMode::Inside,
        length_lo: 10,
        length_hi: 500,
        attr1_enharmonic: Some(2),
        attr4_offset: Some(15),
        attr7_stem: Some(4),
        attr8_glyph: Some(5),
        ..Default::default()
    };
    assert!(process_note_attributes(&mut img, 336, &p));
    assert_eq!(content_hash(&img), 0xd3f5bcd8d5265640);
    assert_roundtrip(&img);

    // 3c: Clear all 10 attributes on EXAMPLE slot 64 -> deletes single all-zero extension records
    let mut img = demo("EXAMPLE.SON");
    let p = NoteAttrParams {
        attr1_enharmonic: Some(0),
        attr2_flag: Some(0),
        attr3_mode: Some(0),
        attr4_offset: Some(0),
        attr5_flag: Some(0),
        attr6_dir: Some(0),
        attr7_stem: Some(0),
        attr8_glyph: Some(0),
        attr9_glyph: Some(0),
        attr10_glyph: Some(0),
        ..Default::default()
    };
    assert!(process_note_attributes(&mut img, 64, &p));
    assert_eq!(content_hash(&img), 0xf75d04265c7c82ac);
    assert_roundtrip(&img);

    // 3d: Channel Equal + Velocity Outside + Pitch Outside on ALEXA slot 227
    let mut img = demo("ALEXA'S.SON");
    let p = NoteAttrParams {
        channel_equal: Some(2),
        velocity_mode: AttrFilterMode::Outside,
        velocity_lo: 70,
        velocity_hi: 95,
        pitch_mode: AttrFilterMode::Outside,
        pitch_lo: 64,
        pitch_hi: 70,
        attr2_flag: Some(8),
        attr3_mode: Some(0x60),
        attr5_flag: Some(0x10),
        attr6_dir: Some(0x40),
        attr9_glyph: Some(1),
        attr10_glyph: Some(5),
        ..Default::default()
    };
    assert!(process_note_attributes(&mut img, 227, &p));
    assert_eq!(content_hash(&img), 0xc4b5011f4cf8d0aa);
    assert_roundtrip(&img);
}

#[test]
fn lines_extract_and_channels_match_321() {
    // 4a: Extract One Line (LOW & HIGH) on POLYPHON slot 34 and ALEXA slot 227
    let mut img = demo("POLYPHON.SON");
    assert_eq!(extract_one_line(&mut img, 34, LinePriority::Low), Some(38));
    assert_eq!(content_hash(&img), 0xe00fa8674c4bf6f6);
    assert_roundtrip(&img);

    let mut img = demo("POLYPHON.SON");
    assert_eq!(extract_one_line(&mut img, 34, LinePriority::High), Some(38));
    assert_eq!(content_hash(&img), 0x1e040fb21d4f12ee);
    assert_roundtrip(&img);

    let mut img = demo("ALEXA'S.SON");
    assert_eq!(extract_one_line(&mut img, 227, LinePriority::Low), Some(228));
    assert_eq!(content_hash(&img), 0x35ca5fd6f7a7c0b9);
    assert_roundtrip(&img);

    let mut img = demo("ALEXA'S.SON");
    assert_eq!(extract_one_line(&mut img, 227, LinePriority::High), Some(228));
    assert_eq!(content_hash(&img), 0x05f4da89d081aa92);
    assert_roundtrip(&img);

    // 4b: Extract All Lines (LOW & HIGH) on POLYPHON 34, EXAMPLE 48, and monophonic ALEXA 33
    let mut img = demo("POLYPHON.SON");
    assert_eq!(
        extract_all_lines(&mut img, 34, LinePriority::Low),
        vec![38, 39, 40, 41, 42, 43]
    );
    assert!(img.track(34).is_none()); // source permanently deleted
    assert_eq!(content_hash(&img), 0xcdc60c8a7462ff6f);
    assert_roundtrip(&img);

    let mut img = demo("POLYPHON.SON");
    assert_eq!(
        extract_all_lines(&mut img, 34, LinePriority::High),
        vec![38, 39, 40, 41, 42, 43]
    );
    assert_eq!(content_hash(&img), 0xcdc6332ac783da0f);
    assert_roundtrip(&img);

    let mut img = demo("EXAMPLE.SON");
    assert_eq!(
        extract_all_lines(&mut img, 48, LinePriority::Low),
        vec![51, 52, 57, 58, 59]
    );
    assert_eq!(content_hash(&img), 0x242ab16728b90bcb);
    assert_roundtrip(&img);

    let mut img = demo("ALEXA'S.SON");
    assert_eq!(extract_all_lines(&mut img, 33, LinePriority::Low), vec![34]);
    assert!(img.track(33).is_none());
    assert_eq!(content_hash(&img), 0x75a282bbc3d1b1b7);
    assert_roundtrip(&img);

    // 4c: Lines to Channels (LOW & HIGH) on POLYPHON 34, EXAMPLE 48, ALEXA 227
    let mut img = demo("POLYPHON.SON");
    assert!(lines_to_channels(&mut img, 34, LinePriority::Low));
    assert_eq!(content_hash(&img), 0xb923330721bfc6c1);
    assert_roundtrip(&img);

    let mut img = demo("POLYPHON.SON");
    assert!(lines_to_channels(&mut img, 34, LinePriority::High));
    assert_eq!(content_hash(&img), 0x1b3fe937e215485d);
    assert_roundtrip(&img);

    let mut img = demo("EXAMPLE.SON");
    assert!(lines_to_channels(&mut img, 48, LinePriority::Low));
    assert_eq!(content_hash(&img), 0x69ee813c246ee7a1);
    assert_roundtrip(&img);

    let mut img = demo("ALEXA'S.SON");
    assert!(lines_to_channels(&mut img, 227, LinePriority::High));
    assert_eq!(content_hash(&img), 0x1adc16fb01d7e576);
    assert_roundtrip(&img);
}

#[test]
fn process_and_lines_edge_and_safety_cases() {
    // Missing or empty slots are safe no-ops.
    let mut img = demo("EXAMPLE.SON");
    assert!(!process_data(&mut img, 999, &ProcessDataParams::default()));
    assert!(!normalize_track(&mut img, 999, None));
    assert!(!process_note_attributes(&mut img, 999, &NoteAttrParams::default()));
    assert_eq!(extract_one_line(&mut img, 999, LinePriority::Low), None);
    assert!(extract_all_lines(&mut img, 999, LinePriority::High).is_empty());
    assert!(!lines_to_channels(&mut img, 999, LinePriority::Low));

    // Full process_data snapshots undo, renames '*'-prefixed track to "*Process", runs groove,
    // and preserves non-groove track header fields.
    let mut img = demo("ALEXA'S.SON");
    let orig_100 = img.track(100).unwrap().clone();
    let mut p = ProcessDataParams::from_track(&img, 100).unwrap();
    p.en_transpose = true;
    p.en_groove = true;
    p.groove = -3;
    assert!(process_data(&mut img, 100, &p));
    assert_eq!(&img.track(100).unwrap().header[0x16..0x1E], b"*Process");
    assert_eq!(img.track(100).unwrap().header[0x05], orig_100.header[0x05]); // NOT cleared
    assert_eq!(img.track(100).unwrap().header[0x04], 10); // groove sets Q=OFF
    assert_eq!(img.param_u16(0x24), 100);
    assert_eq!(undo_track(&mut img), Some(100));
    assert_eq!(img.track(100).unwrap().events, orig_100.events);

    // Multi-extension chain: clearing all 10 note attributes does NOT delete ext[0] when ext.len() > 1.
    let mut img = demo("EXAMPLE.SON");
    let note_idx = img
        .track(64)
        .unwrap()
        .events
        .iter()
        .position(|e| e.is_note_on() && !e.ext.is_empty())
        .unwrap();
    let extra = Event::pack_ext([1, 2, 3, 4, 5, 6], 6);
    img.track_mut(64).unwrap().events[note_idx].ext.push(extra);
    let clear_all = NoteAttrParams {
        attr1_enharmonic: Some(0),
        attr2_flag: Some(0),
        attr3_mode: Some(0),
        attr4_offset: Some(0),
        attr5_flag: Some(0),
        attr6_dir: Some(0),
        attr7_stem: Some(0),
        attr8_glyph: Some(0),
        attr9_glyph: Some(0),
        attr10_glyph: Some(0),
        ..Default::default()
    };
    assert!(process_note_attributes(&mut img, 64, &clear_all));
    assert_eq!(img.track(64).unwrap().events[note_idx].ext.len(), 2);
    assert_eq!(img.track(64).unwrap().events[note_idx].ext[1], extra);
    assert_roundtrip(&img);
}

#[test]
fn judge_regression_edge_cases_match_321() {
    let make_track_son = |slot: u16, events: Vec<Event>, patch: &dyn Fn(&mut TrackBlock)| {
        let mut img = demo("AUTOLOAD.SON");
        img.create_track(slot);
        let t = img.track_mut(slot).unwrap();
        t.events = events;
        patch(t);
        img
    };

    // Defect 1a: overlapping same-pitch notes with delay=+20, vel=+10 (depth-tracked trap 0x1d).
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 48, 80, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 192, 64, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 384, 64, 0, 0x10),
        ],
        &|_| {},
    );
    let p = ProcessDataParams {
        delay: 20,
        en_delay: true,
        velocity_off: 10,
        en_velocity: true,
        ..Default::default()
    };
    assert!(process_data_raw(&mut img, 32, &p));
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs[2].position(), TICK_ORIGIN + 212);
    assert_eq!(evs[2].data2(), 74);
    assert_eq!(evs[3].position(), TICK_ORIGIN + 404);
    assert_eq!(evs[3].data2(), 74);

    // Defect 1b: Note 1 deleted by key_range inside [0, 150) must NOT touch Note 2 at 192..288.
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 96, 64, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 192, 80, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 288, 64, 0, 0x10),
        ],
        &|_| {},
    );
    let p = ProcessDataParams {
        key_lowest: 65,
        key_highest: 80,
        en_key_range: true,
        delay: 20,
        en_delay: true,
        range_start: 0,
        range_end: 150,
        en_range: true,
        ..Default::default()
    };
    assert!(process_data_raw(&mut img, 32, &p));
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs.len(), 2);
    assert_eq!(evs[0].position(), TICK_ORIGIN + 192);
    assert_eq!(evs[1].position(), TICK_ORIGIN + 288);

    // Defect 2a: Groove -3 on [0, 192) checks range_end AFTER grooving (note at 210 grooves to 192).
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN + 10, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 50, 0, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 210, 80, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 250, 0, 0, 0x10),
        ],
        &|_| {},
    );
    assert!(groove_track_range(
        &mut img,
        32,
        -3,
        Some((TICK_ORIGIN, TICK_ORIGIN + 192)),
        false,
        QuantizeMode::MusicalII,
    ));
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs[2].position(), TICK_ORIGIN + 192);
    assert_eq!(evs[2].quant(), 0x0D);

    // Defect 2b: Groove -3 on [0, 192) breaks after 180 snaps to 192, leaving 185 untouched.
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN + 180, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 220, 0, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 185, 80, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 230, 0, 0, 0x10),
        ],
        &|_| {},
    );
    assert!(groove_track_range(
        &mut img,
        32,
        -3,
        Some((TICK_ORIGIN, TICK_ORIGIN + 192)),
        false,
        QuantizeMode::MusicalII,
    ));
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs[0].position(), TICK_ORIGIN + 185);
    assert_eq!(evs[0].quant(), 0x10);
    assert_eq!(evs[1].position(), TICK_ORIGIN + 192);

    // Defect 3: Groove 0 honors quantize_mode (OnAndOff quantizes note-off independently).
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN + 10, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 70, 0, 0, 0x10),
        ],
        &|t| t.header[4] = 4, // 1/16
    );
    assert!(groove_track_range(&mut img, 32, 0, None, false, QuantizeMode::OnAndOff));
    let evs = &img.track(32).unwrap().events;
    assert_eq!(evs[0].position(), TICK_ORIGIN);
    assert_eq!(evs[1].position(), TICK_ORIGIN + 48);

    // Defect 4: Extract All Lines preserves 0-count extension on non-note events verbatim.
    let mut cc = Event::new(0xB, 7, TICK_ORIGIN + 48, 100, 0, 0x10);
    cc.ext.push([0x81, 0x02, 0x03, 0x04, 0x05, 0x06]);
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN, 80, 0, 0x10),
            cc,
            Event::new(9, 60, TICK_ORIGIN + 96, 0, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 96, 0, 0, 0x10),
        ],
        &|_| {},
    );
    let ds = extract_all_lines(&mut img, 32, LinePriority::Low);
    assert_eq!(ds, vec![33, 34]);
    let cc_out = img.track(34).unwrap().events.iter().find(|e| e.status() == 0xB).unwrap();
    assert_eq!(cc_out.ext, vec![[0x81, 0x02, 0x03, 0x04, 0x05, 0x06]]);

    // Defect 5: Extract One Line omits extensions attached to extracted note-offs.
    let mut off_with_ext = Event::new(9, 60, TICK_ORIGIN + 96, 0, 0, 0x10);
    off_with_ext.ext.push([0x81, 0x02, 0x03, 0x04, 0x05, 0x86]);
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN, 80, 0, 0x10),
            off_with_ext,
            Event::new(9, 64, TICK_ORIGIN + 96, 0, 0, 0x10),
        ],
        &|_| {},
    );
    assert_eq!(extract_one_line(&mut img, 32, LinePriority::Low), Some(33));
    let dst = img.track(33).unwrap();
    assert!(dst.events.iter().find(|e| e.is_note_off()).unwrap().ext.is_empty());

    // Defect 6: Unranged crescendo cresc_start=0 skips C:0x2f14a on ev[0] in process_data_raw,
    // while dialog wrapper process_data resets (0, 50) -> (1, 127) via C:0x1a1ac.
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 48, 0, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 96, 90, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 144, 0, 0, 0x10),
        ],
        &|_| {},
    );
    let p = ProcessDataParams {
        cresc_start: 0,
        cresc_end: 50,
        en_crescendo: true,
        ..Default::default()
    };
    assert!(process_data_raw(&mut img, 32, &p));
    assert_eq!(img.track(32).unwrap().events[0].data2(), 80); // untouched when D3w == 0
    assert_eq!(img.track(32).unwrap().events[2].data2(), 1);

    let mut img2 = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 48, 0, 0, 0x10),
        ],
        &|_| {},
    );
    assert!(process_data(&mut img2, 32, &p));
    assert_eq!(img2.track(32).unwrap().events[0].data2(), 1); // dialog reset -> 1

    // Defect 7: Extract One Line wrap-around on slot 0x64F (1615) resets header to slot0_header.
    let mut img = make_track_son(
        1615,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 96, 0, 0, 0x10),
            Event::new(9, 64, TICK_ORIGIN + 96, 0, 0, 0x10),
        ],
        &|t| {
            t.header[5] = 7;
            t.header[0x16..0x1E].copy_from_slice(b"MyTrk   ");
        },
    );
    assert_eq!(extract_one_line(&mut img, 1615, LinePriority::Low), Some(1615));
    assert_eq!(img.track(1615).unwrap().header[5], 0);

    // Defect 8: Extreme i16 ProcessDataParams inputs do not panic in debug builds.
    let mut img = make_track_son(
        32,
        vec![
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 48, 0, 0, 0x10),
        ],
        &|_| {},
    );
    let extreme = ProcessDataParams {
        transpose: i16::MIN,
        en_transpose: true,
        velocity_off: i16::MAX,
        en_velocity: true,
        cresc_start: i16::MIN,
        cresc_end: i16::MAX,
        en_crescendo: true,
        ..Default::default()
    };
    assert!(process_data_raw(&mut img, 32, &extreme));
    assert_roundtrip(&img);
}
