use son_parser::image::*;
use son_parser::score::{self, NewSymbol};
use son_parser::score_layout::*;

fn read_demo(name: &str) -> Vec<u8> {
    let paths = [
        format!("../../public/demos/{name}"),
        format!("../../../../st/TUTORIAL/EXAMPLES/{name}"),
        format!("../../../../st/FONTS1/{name}"),
        format!("../../../../st/NOTATOR.321/{name}"),
    ];
    for p in &paths {
        if let Ok(b) = std::fs::read(p) {
            return b;
        }
    }
    panic!("demo file not found: {name}");
}

#[test]
fn autoload_score_fonts_font_styles_and_print_layout_roundtrip_zero_diff() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();

    // 1. Score Fonts (`S7 +0x2650..+0x27AF`)
    let fonts = ScoreFonts::from_image(&img).expect("Slot 7 ScoreFonts");
    assert_eq!(fonts.slots.len(), 16);
    assert!(fonts.write_to_image(&mut img));
    assert_eq!(img.to_bytes(), raw, "ScoreFonts round-trip must be 0-diff");

    // 1b. 128+-char directory guarantees NUL terminator at byte 127
    let mut long_fonts = fonts;
    long_fonts.directory = "A".repeat(140);
    assert!(long_fonts.write_to_image(&mut img));
    let s7 = img.blob(SLOT_SETUP).unwrap();
    assert_eq!(s7[TRACK_HEADER_LEN + son_parser::options::S7_SCORE_FONTS + 127], 0);

    // Reset to clean AUTOLOAD
    img = SonImage::parse(&raw).unwrap();

    // 2. Score Font Styles (`S7 +0x27B0..+0x2825`)
    let styles = ScoreFontStyles::from_image(&img).expect("Slot 7 ScoreFontStyles");
    assert_eq!(styles.styles.len(), 16);
    assert_eq!(styles.styles[0].font_slots, [1, 1, 1]);
    assert_eq!(styles.styles[0].scales, [FontScale::Scale1To1, FontScale::Scale2To1, FontScale::Scale2To1]);
    assert_eq!(styles.text_style_a, [3, 3, 0, 1, 1]);
    assert!(styles.write_to_image(&mut img));
    assert_eq!(img.to_bytes(), raw, "ScoreFontStyles round-trip must be 0-diff");

    // 3. Print / Page Layout (`hdr 0x3E0..0x3F7`)
    let layout = PrintPageLayout::from_image(&img);
    assert_eq!(layout.range_start, 0);
    assert_eq!(layout.range_end, 0x0C00);
    assert!(layout.flag_3e8);
    assert!(!layout.flag_3e9);
    assert!(layout.bar_numbers_on);
    assert!(!layout.page_numbers_on);
    assert!(layout.migrated_v3);
    assert_eq!(layout.print_key, ScoreRepeatScope::AllStaves);
    assert_eq!(layout.bar_number_step, 4);
    assert_eq!(layout.print_signature, ScoreRepeatScope::FirstPage);
    assert_eq!(layout.print_clef, ScoreRepeatScope::AllStaves);
    assert_eq!(layout.printer_type, None);
    assert!(layout.printer_adaptation_name.is_empty());
    layout.write_to_image(&mut img);
    assert_eq!(img.to_bytes(), raw, "PrintPageLayout round-trip must be 0-diff");

    // 4. On-demand Slot 6 allocation matches `F:0x1e416..0x1e5a8` & `C:0x2b364`:
    //    458 B total (`0x1CA`), `raw[0x02] == 0xFF` sentinel, `body[0x09] == 1`, `body[0x02] == PrinterType`, slot order.
    let mut edited = layout;
    edited.range_end = 0x10320; // > 32000 must NOT clamp to 32000 (`C:0x37a4e` max 0xFE1F0)
    edited.bar_number_step = 0;
    edited.bar_number_offset = -12;
    edited.bars_or_size_3ef = 20; // clamps to 15 (does not wrap!)
    edited.page_number_offset = 200; // clamps to 127 (does not wrap!)
    edited.printer_adaptation_name = "HP LaserJet Custom Adaptation".to_string();
    edited.printer_type = Some(PrinterType::Laser);
    edited.write_to_image(&mut img);
    assert_eq!(img.param_u32(P_PRINT_RANGE_END), 0x10320);
    assert_eq!(img.param_u8(P_PRINT_BAR_STEP), 0x65);
    assert_eq!(img.param_u16(P_PRINT_BAR_OFFSET) as i16, -12);
    let s6_raw = img.blob(SLOT_PRINTER).expect("Slot 6 allocated");
    assert_eq!(s6_raw.len(), 458, "Slot 6 must be 458 B (0x1CA) matching F:0x1e416");
    assert_eq!(s6_raw[0x02], 0xFF, "raw[0x02] must be 0xFF sentinel for C:0x2b320");
    assert_eq!(s6_raw[TRACK_HEADER_LEN + 0x09], 1, "body[0x09] must be 1 to skip C:0x2b0fc migration");
    assert_eq!(s6_raw[TRACK_HEADER_LEN + 0x02], PrinterType::Laser as u8);
    // Slot order check: Slot 6 precedes Slot 7
    assert!(img.block_index(SLOT_PRINTER).unwrap() < img.block_index(SLOT_SETUP).unwrap());

    let reparsed = SonImage::parse(&img.to_bytes()).unwrap();
    let again = PrintPageLayout::from_image(&reparsed);
    assert_eq!(again.range_end, 0x10320);
    assert_eq!(again.bar_number_step, 0);
    assert_eq!(again.bar_number_offset, -12);
    assert_eq!(again.bars_or_size_3ef, 15);
    assert_eq!(again.page_number_offset, 127);
    assert_eq!(again.printer_adaptation_name, "HP LaserJet Custom Adaptation");
    assert_eq!(again.printer_type, Some(PrinterType::Laser));

    // Setting printer_type = None on an existing Slot 6 must NOT corrupt body[0x02] with 0xFF
    let mut keep_pt = again;
    keep_pt.printer_type = None;
    keep_pt.write_to_image(&mut img);
    assert_eq!(img.blob(SLOT_PRINTER).unwrap()[TRACK_HEADER_LEN + 0x02], PrinterType::Laser as u8);
}

#[test]
fn n_tuplet_and_polyphon_decode_and_roundtrip_byte_identical() {
    // 1. N_TUPLET.SON:
    //    - Slot 32 has two 1/4 triplets with syncopation (`80 80 00 10 80 23`)
    //    - Slot 48 has 1/4 triplets WITHOUT syncopation (`90 80 00 09 00 23`) -> ntuplet_enabled MUST still be true (`E5 != 0`)!
    let nt_raw = read_demo("N_TUPLET.SON");
    let mut nt_img = SonImage::parse(&nt_raw).unwrap();
    for (slot, want_sync) in [(32u16, true), (48u16, false)] {
        let t = nt_img.track(slot).expect("N_TUPLET slot");
        let ntuplet_notes: Vec<_> = t
            .events
            .iter()
            .filter(|e| e.is_note_on() && !e.ext.is_empty() && (e.ext_payload(0).0[5] & 0x7F) != 0)
            .collect();
        assert!(!ntuplet_notes.is_empty(), "expected N-tuplet notes in slot {slot}");
        for ev in &ntuplet_notes {
            let a = SingleNoteAttributes::from_note_event(ev);
            assert!(a.ntuplet_enabled, "slot {slot}: E5 != 0 must decode ntuplet_enabled");
            assert_eq!(a.syncopation, want_sync, "slot {slot}: E3 bit 4 is independent syncopation");
            assert_eq!(a.ntuplet_count, 3);
            assert_eq!(a.ntuplet_base_dur, 2);
            let mut copy = (*ev).clone();
            a.apply_to_note_event(&mut copy);
            assert_eq!(copy.ext[0], ev.ext[0], "N-Tuplet round-trip must be byte-identical");

            // Disabling ntuplet_enabled clears E5 to 0 without touching syncopation!
            let mut off = a;
            off.ntuplet_enabled = false;
            off.apply_to_note_event(&mut copy);
            assert_eq!(copy.ext_payload(0).0[5] & 0x7F, 0, "disabling N-tuplet must clear E5");
            assert_eq!(SingleNoteAttributes::from_note_event(&copy).syncopation, want_sync);
        }
    }

    // 2. all_zero clears ev.ext[0] even when ev.ext.len() > 1
    let mut multi_ext = Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10);
    multi_ext.ext.push(Event::pack_ext([0x04, 0x02, 0x01, 0x10, 0x12, 0x23], 6));
    multi_ext.ext.push(Event::pack_ext([1, 2, 3, 4, 5, 6], 6));
    SingleNoteAttributes::default().apply_to_note_event(&mut multi_ext);
    assert_eq!(multi_ext.ext.len(), 2);
    assert_eq!(multi_ext.ext_payload(0).0, [0; 6], "ext[0] must be zeroed when ext.len() > 1");

    // 3. POLYPHON.SON: decode all 4 PolyVoiceConfig entries & TrackStaffStyle fields in Slot 33.
    let poly_raw = read_demo("POLYPHON.SON");
    let mut poly_img = SonImage::parse(&poly_raw).unwrap();
    let t33 = poly_img.track(33).expect("POLYPHON slot 33");
    let style = TrackStaffStyle::from_track(t33);
    assert_eq!(style.voices[0].channel, 1);
    assert_eq!(style.voices[0].stem_dir, StemDirection::Up);
    assert!(!style.voices[0].show_rests);
    assert!(style.voices[0].enabled);
    assert_eq!(style.voices[1].channel, 2);
    assert!(style.voices[1].enabled);
    assert_eq!(style.voices[2].channel, 2);
    assert!(style.voices[2].show_rests);
    assert!(!style.voices[2].enabled);
    assert_eq!(style.voices[3].channel, 3);
    assert_eq!(style.voices[3].stem_dir, StemDirection::Down);
    // hdr[0x26] = 0xB0: bit4 (INTER)=1, bit5 (REST inv)=1->false, bit6 (NO_OVERLAP inv)=0->true
    assert!(style.interpretation);
    assert!(!style.show_rests);
    assert!(style.no_overlap);

    // 4. Round-trip TrackStaffStyle AND every NoteOn ext[0] across ALL tracks in N_TUPLET & POLYPHON.
    for (label, img) in [("N_TUPLET", &mut nt_img), ("POLYPHON", &mut poly_img)] {
        let before = img.to_bytes();
        for blk in &mut img.blocks {
            if blk.slot < SLOT_FIRST_TRACK {
                continue;
            }
            if let BlockData::Track(t) = &mut blk.data {
                let h_orig = t.header;
                let st = TrackStaffStyle::from_track(t);
                st.write_to_track(t);
                assert_eq!(t.header, h_orig, "{label} slot {} header drift", blk.slot);
                for (ei, ev) in t.events.iter_mut().enumerate() {
                    if ev.is_note_on() && !ev.ext.is_empty() {
                        let orig = ev.ext[0];
                        let a = SingleNoteAttributes::from_note_event(ev);
                        a.apply_to_note_event(ev);
                        assert_eq!(ev.ext[0], orig, "{label} slot {} ev {ei} ext[0] drift", blk.slot);
                    }
                }
            }
        }
        assert_eq!(img.to_bytes(), before, "{label} round-trip must be 0-diff");
    }
}

#[test]
fn symbol_offsets_and_font_style_roundtrip() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();
    let slot = SLOT_FIRST_TRACK;
    img.create_track(slot);

    let idx = score::insert_symbol(
        &mut img,
        slot,
        &NewSymbol {
            subtype: score::TEXT,
            tick: 192,
            text: Some("Allegro".into()),
            x_offset: -12,
            y_offset: 18,
            font_style: 4,
            ..Default::default()
        },
    )
    .expect("insert text symbol");

    let syms = son_parser::edit::symbols(&img, img.track(slot).unwrap());
    assert_eq!(syms.len(), 1);
    assert_eq!(syms[0].x_offset, -12);
    assert_eq!(syms[0].y_offset, 18);
    assert_eq!(syms[0].font_style, 4);

    assert!(score::set_symbol_offset(&mut img, slot, idx, 7, -9));
    assert!(score::set_symbol_font_style(&mut img, slot, idx, 2));
    let syms2 = son_parser::edit::symbols(&img, img.track(slot).unwrap());
    assert_eq!(syms2[0].x_offset, 7);
    assert_eq!(syms2[0].y_offset, -9);
    assert_eq!(syms2[0].font_style, 2);
    assert_eq!(syms2[0].text.as_deref(), Some("Allegro"));

    // F:24546 uses the horizontal position even with count 2.
    {
        let ev = &mut img.track_mut(slot).unwrap().events[idx];
        let (mut p, _) = ev.ext_payload(0);
        p[2] = 1;
        ev.ext[0] = Event::pack_ext(p, 2);
    }
    let syms_cnt2 = son_parser::edit::symbols(&img, img.track(slot).unwrap());
    assert_eq!(syms_cnt2[0].text_position, 1);
    assert_eq!(syms_cnt2[0].font_style, 2);

    // Changing a style keeps count, position and text intact.
    for style in 0..16 {
        assert!(score::set_symbol_font_style(&mut img, slot, idx, style));
        let event = &img.track(slot).unwrap().events[idx];
        assert_eq!(event.channel(), style);
        assert_eq!(event.ext_payload(0).0[2], 1);
        assert_eq!(event.ext_payload(0).1, 2);
        assert_eq!(score::symbol_value(event), 0);
    }
    assert!(!score::set_symbol_font_style(&mut img, slot, idx, 16));
    let before = img.track(slot).unwrap().events[idx].clone();
    let change = score::SymbolEdit {
        index: idx,
        subtype: score::TEXT,
        original_value: 0,
        original_file_tick: syms_cnt2[0].file_tick,
        original_font_style: Some(15),
        original_text_position: Some(1),
        text_position: Some(4),
        font_style: Some(10),
        value: Some(9),
        ..Default::default()
    };
    assert_eq!(score::edit_symbol(&mut img, slot, &change), Some(idx));
    let bytes = img.to_bytes();
    let reopened = SonImage::parse(&bytes).unwrap();
    let event = &reopened.track(slot).unwrap().events[idx];
    assert_eq!((event.channel(), score::symbol_value(event), score::text_position(event)), (10, 9, 4));
    assert_eq!(event.ext_payload(0).1, 2);
    assert_eq!(&event.ext[1..], &before.ext[1..]);
    assert_eq!(score::edit_symbol(&mut img, slot, &change), None);
    assert_eq!(son_parser::functions::undo_track(&mut img), Some(slot));
    assert_eq!(img.track(slot).unwrap().events[idx], before);
    assert!(score::set_symbol_font_style(&mut img, slot, idx, 0));
    let (_, cnt) = img.track(slot).unwrap().events[idx].ext_payload(0);
    assert_eq!(cnt, 2);
    assert_eq!(
        son_parser::edit::symbols(&img, img.track(slot).unwrap())[0].text.as_deref(),
        Some("Allegro")
    );
}

#[test]
fn loop9_full_corpus_zero_diff_stress() {
    // Always check EXAMPLE.SON locally, plus ALL files in SON_CORPUS when set (DEMO2, DEMO3, PASTLIFE, etc.)!
    let mut paths: Vec<std::path::PathBuf> = vec![
        std::path::PathBuf::from("../../public/demos/EXAMPLE.SON"),
        std::path::PathBuf::from("../../public/demos/AUTOLOAD.SON"),
        std::path::PathBuf::from("../../public/demos/ALEXA'S.SON"),
        std::path::PathBuf::from("../../public/demos/DRUMMAP.SON"),
    ];
    if let Ok(corpus_env) = std::env::var("SON_CORPUS") {
        fn collect(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            if let Ok(rd) = std::fs::read_dir(dir) {
                for e in rd.flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        collect(&p, out);
                    } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("son")) {
                        out.push(p);
                    }
                }
            }
        }
        for root in corpus_env.split(':') {
            collect(std::path::Path::new(root), &mut paths);
        }
    }

    let mut files_checked = 0usize;
    let mut notes_checked = 0usize;
    for path in paths {
        let Ok(raw) = std::fs::read(&path) else { continue };
        let Ok(mut img) = SonImage::parse(&raw) else { continue };

        if let Some(f) = ScoreFonts::from_image(&img) {
            assert!(f.write_to_image(&mut img));
        }
        if let Some(s) = ScoreFontStyles::from_image(&img) {
            assert!(s.write_to_image(&mut img));
        }
        // Only assert PrintPageLayout 0-diff when v3 migration bit is already set (pre-3.0 intentionally migrates 0x3EA bit 3).
        let is_v3_print = (img.param_u8(P_PRINT_FLAGS_3EA) & 0x08 != 0)
            && (img.param_u8(P_PRINT_BAR_STEP) <= 100 || img.param_u8(P_PRINT_BAR_STEP) == 0x65);
        if is_v3_print {
            let pl = PrintPageLayout::from_image(&img);
            pl.write_to_image(&mut img);
        }

        for blk in &mut img.blocks {
            if blk.slot < SLOT_FIRST_TRACK {
                continue;
            }
            if let BlockData::Track(t) = &mut blk.data {
                // Skip raw-only corrupted/legacy headers whose clamped values were outside spec; verify all valid tracks
                let uc_ok = ((t.header[0x23] >> 3) & 0x0F) <= 14 && ((t.header[0x24] >> 3) & 0x0F) <= 14;
                let tr_ok = (-96..=96).contains(&(t.header[0x28] as i8))
                    && (-96..=96).contains(&(t.header[0x29] as i8));
                if uc_ok && tr_ok {
                    let st = TrackStaffStyle::from_track(t);
                    st.write_to_track(t);
                }
                for ev in &mut t.events {
                    if ev.is_note_on() && !ev.ext.is_empty() {
                        let orig = ev.ext[0];
                        let a = SingleNoteAttributes::from_note_event(ev);
                        a.apply_to_note_event(ev);
                        assert_eq!(ev.ext[0], orig, "{} slot {} ext[0] drift", path.display(), blk.slot);
                        notes_checked += 1;
                    }
                }
            }
        }
        assert_eq!(img.to_bytes(), raw, "Loop 9 round-trip drift on {}", path.display());
        files_checked += 1;
    }
    assert!(files_checked >= 4 && notes_checked > 0);
}

#[test]
fn staff_format_comes_from_track_or_song_in_either_resolution() {
    let mut img = SonImage::parse(&read_demo("N_TUPLET.SON")).unwrap();
    let mut style = TrackStaffStyle::from_track(img.track(32).unwrap());
    for hi in 0..=1 {
        img.set_param_u8(son_parser::song::P_HIGH_RESOLUTION, hi);
        style.display_quantize = 0;
        for (i, ticks) in [192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 1, 1].iter().enumerate() {
            img.set_param_u16(0x020, i as u16);
            let expected = match i {
                0 => vec![192, 128],
                2 => vec![96, 64],
                4 => vec![48, 32],
                6 => vec![24, 16],
                8 => vec![12, 8],
                _ => vec![*ticks],
            };
            assert_eq!(style.display_grids(&img), expected);
        }
        for (i, (straight, swing)) in [(192, 128), (96, 64), (48, 32), (24, 16), (12, 8)]
            .into_iter().enumerate()
        {
            let base = (i as u8) * 3 + 1;
            for (code, expected) in [
                (base, vec![straight]),
                (base + 1, vec![straight, swing]),
                (base + 2, vec![swing]),
            ] {
                style.display_quantize = code;
                assert_eq!(style.display_grids(&img), expected);
            }
        }
    }
}
