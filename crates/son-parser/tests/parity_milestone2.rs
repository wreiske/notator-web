use son_parser::edit::{decode_puser_filename, puser_subtype_description};
use son_parser::hyper::{read_track_hyper_state, write_track_hyper_state, HyperTrackState};
use son_parser::image::{Event, SonImage, TICK_ORIGIN};
use son_parser::options::{
    read_score_vertical_spacing, read_sync_delay, write_score_vertical_spacing, write_sync_delay,
    PlayAlgorithm, SmpteFps, SongFlags,
};
use son_parser::play::{merge_tracks, PlayTrack};
use son_parser::score::{graphic_tempo_bpm, insert_lyric_ftn, MAX_LYRIC_FTN};
use son_parser::score_layout::{PrinterAdaptation, PrinterType, TrackStaffStyle};
use son_parser::tempo::{commit_unitor_learn, read_ref_track, UnitorLearnMode, UnitorLearnRecorder};
use son_parser::types::{
    ControlChangeEvent, HardwareEvent, HardwareMessage, NoteOnEvent, TrackEvent,
};
use son_parser::view::build_song_data;

fn blank_song() -> SonImage {
    let raw = std::fs::read("tests/fixtures/EXAMPLE.SON").expect("fixture");
    SonImage::parse(&raw).expect("parse")
}

#[test]
fn merge_tracks_implements_old_vs_new_interleaved() {
    let t0 = PlayTrack {
        slot: 16,
        port: 0,
        channel: 0,
        name: "T0".into(),
        pattern: 0,
        index_in_pattern: 0,
        chain: -1,
        offset_ticks: 0,
        offset_file_ticks: 0,
        continues: false,
        events: vec![
            TrackEvent::NoteOn(NoteOnEvent { tick: 100, note: 60, velocity: 100 }),
            TrackEvent::ControlChange(ControlChangeEvent { tick: 100, controller: 7, value: 90 }),
            TrackEvent::NoteOn(NoteOnEvent { tick: 100, note: 64, velocity: 100 }),
        ],
        event_channels: vec![0, 0, 0],
        file_ticks: vec![],
    };
    let t1 = PlayTrack {
        slot: 17,
        port: 0,
        channel: 1,
        name: "T1".into(),
        pattern: 0,
        index_in_pattern: 1,
        chain: -1,
        offset_ticks: 0,
        offset_file_ticks: 0,
        continues: false,
        events: vec![TrackEvent::NoteOn(NoteOnEvent { tick: 100, note: 67, velocity: 110 })],
        event_channels: vec![1],
        file_ticks: vec![],
    };

    let old = merge_tracks(&[t0.clone(), t1.clone()], PlayAlgorithm::OldTrackByTrack);
    assert_eq!(old.len(), 4);
    assert_eq!(old[0].slot, 16);
    assert_eq!(old[1].slot, 16);
    assert_eq!(old[2].slot, 16);
    assert_eq!(old[3].slot, 17);
    assert!(old.iter().all(|e| e.tick == 100));

    let interleaved = merge_tracks(&[t0, t1], PlayAlgorithm::NewInterleaved);
    assert_eq!(interleaved.len(), 4);
    // Track 0 sends first NoteOn at 100, yields before CC so Track 1 sends NoteOn at 100,
    // then Track 0 resumes CC and trailing NoteOn at tick 101.
    assert_eq!(interleaved[0].slot, 16);
    assert_eq!(interleaved[0].tick, 100);
    assert_eq!(interleaved[1].slot, 17);
    assert_eq!(interleaved[1].tick, 100);
    assert_eq!(interleaved[2].slot, 16);
    assert_eq!(interleaved[2].tick, 101);
    assert_eq!(interleaved[3].slot, 16);
    assert_eq!(interleaved[3].tick, 101);
}

#[test]
fn track_header_0b_clef_msbs_and_0c_hyper_state_round_trip() {
    let mut img = blank_song();
    let slot = 16;

    // 4-bit clef IDs >= 8 set trk_hdr[0x0B] bits 4 & 3 while preserving drum/single-line bits.
    let mut style = TrackStaffStyle::from_track(img.track(slot).unwrap());
    style.drum_staff = true;
    style.flag_0b_bit5 = true;
    style.upper_clef = 11;
    style.lower_clef = 9;
    style.write_to_track(img.track_mut(slot).unwrap());

    let h = &img.track(slot).unwrap().header;
    assert_eq!(h[0x0B] & 0xB8, 0x80 | 0x20 | 0x10 | 0x08);
    let back = TrackStaffStyle::from_track(img.track(slot).unwrap());
    assert_eq!(back.upper_clef, 11);
    assert_eq!(back.lower_clef, 9);
    assert!(back.drum_staff && back.flag_0b_bit5);

    // trk_hdr[0x0C] preserves upper nibble while updating enabled bit 3 + set index 0..7.
    img.track_mut(slot).unwrap().header[0x0C] = 0x50;
    assert!(write_track_hyper_state(
        &mut img,
        slot,
        HyperTrackState { enabled: true, set_index: 6 }
    ));
    assert_eq!(img.track(slot).unwrap().header[0x0C], 0x5E);
    assert_eq!(
        read_track_hyper_state(&img, slot),
        Some(HyperTrackState { enabled: true, set_index: 6 })
    );
}

#[test]
fn printer_adaptation_round_trips_all_slot6_fields_and_inverted_speeder() {
    let mut img = blank_song();
    let mut adapt = PrinterAdaptation::default_nec_p6();
    assert!(adapt.speeder); // default NEC P6 has bit 1 = 0 -> speeder ON

    adapt.name = "HP DeskJet Test".into();
    adapt.width = 2400;
    adapt.length = 3100;
    adapt.printer_type = PrinterType::Laser;
    adapt.hor_repeat = 2;
    adapt.micro_feeds = 1;
    adapt.single_paper = true;
    adapt.speeder = false;
    adapt.fixed_font = 3;
    adapt.slm_copy = 2;
    adapt.slm_dev = 6;
    adapt.slm_fmt = 2;
    adapt.start_page[0] = 0x1B;
    adapt.start_page[1] = 0x45;
    adapt.write_to_image(&mut img);

    let bytes = img.to_bytes();
    let parsed = SonImage::parse(&bytes).unwrap();
    let back = PrinterAdaptation::from_image(&parsed);
    assert_eq!(back.name, "HP DeskJet Test");
    assert_eq!(back.width, 2400);
    assert_eq!(back.length, 3100);
    assert_eq!(back.printer_type, PrinterType::Laser);
    assert_eq!(back.hor_repeat, 2);
    assert_eq!(back.micro_feeds, 1);
    assert!(back.single_paper);
    assert!(!back.speeder);
    assert_eq!(back.fixed_font, 3);
    assert_eq!(back.slm_copy, 2);
    assert_eq!(back.slm_dev, 6);
    assert_eq!(back.slm_fmt, 2);
    assert_eq!(back.start_page[0], 0x1B);
    assert_eq!(back.start_page[1], 0x45);
}

#[test]
fn unitor_learn_recorder_and_commit_write_valid_slot5_ref() {
    let mut img = blank_song();
    let mut rec = UnitorLearnRecorder::new(UnitorLearnMode::SmpteMidi, SmpteFps::Fps25);
    // Start + 12 clocks -> start recorded (1) + 6th clock recorded (2) + 12th clock recorded (3).
    assert!(rec.record_midi_clock(TICK_ORIGIN, 7_200_000, true, 1_200_000));
    for pulse in 1..=12u32 {
        let recorded = rec.record_midi_clock(
            TICK_ORIGIN + pulse * 8,
            7_200_000 + pulse * 200,
            false,
            1_200_000,
        );
        assert_eq!(recorded, pulse % 6 == 0);
    }
    assert_eq!(rec.anchors().len(), 3);
    let written = rec.commit(&mut img);
    assert!(written >= 2);
    let (hdr, events) = read_ref_track(&img).expect("Slot 5 created");
    assert_eq!(hdr.fps(), SmpteFps::Fps25);
    assert!(!events.is_empty());

    let bpm100_anchors = vec![
        son_parser::tempo::UnitorLearnAnchor {
            raw_tick: TICK_ORIGIN,
            smpte_subframes: 7_200_000,
            bpm_100: 12_000,
            bpm_frac: 37,
        },
        son_parser::tempo::UnitorLearnAnchor {
            raw_tick: TICK_ORIGIN + 192,
            smpte_subframes: 7_200_800,
            bpm_100: 12_500,
            bpm_frac: 42,
        },
    ];
    let intern_written = commit_unitor_learn(
        &mut img,
        UnitorLearnMode::SmpteIntern,
        SmpteFps::Fps30,
        &bpm100_anchors,
    );
    assert_eq!(intern_written, 2);
    let (_, intern_events) = read_ref_track(&img).expect("Slot 5 intern");
    assert_eq!(intern_events[0].tempo_10000, 1_200_037);
    assert_eq!(intern_events[1].tempo_10000, 1_250_042);
}

#[test]
fn graphic_tempo_and_ftn_99_char_lyric_match_disassembly() {
    // F:0x2ab3b / F:0x00df84 at 120.00 BPM (12000)
    let expected = [0u8, 120, 80, 60, 40, 240, 160];
    for (variant, &bpm) in expected.iter().enumerate() {
        assert_eq!(graphic_tempo_bpm(variant as u8, 12_000), bpm);
    }

    let mut img = blank_song();
    let long_lyric = "a".repeat(MAX_LYRIC_FTN);
    let idx = insert_lyric_ftn(&mut img, 16, 0, 0, 0, &long_lyric).expect("99-char lyric");
    let ev = &img.track(16).unwrap().events[idx];
    assert_eq!(ev.data1(), 61);
    assert_eq!(ev.ext.len(), 1 + MAX_LYRIC_FTN.div_ceil(6));
    assert!(insert_lyric_ftn(&mut img, 16, 0, 0, 0, &"x".repeat(100)).is_none());
}

#[test]
fn puser_31_34_and_header_fields_and_slot7_flags_work() {
    let mut img = blank_song();
    {
        let t = img.track_mut(16).unwrap();
        // P_USER 31 (col C), 32 (col D), 33 (col A), 34 (col B)
        for (i, sub) in (31u8..=34).enumerate() {
            t.events.push(Event::new(7, sub, TICK_ORIGIN + i as u32 * 48, 5, 0, 0));
        }
        // P_USER 56 Repeat -> playback no-op
        t.events.push(Event::new(7, 56, TICK_ORIGIN + 240, 1, 0, 0));
        // P_USER 20 Load Song with filename continuation (6 bytes per record)
        let mut load_ev = Event::new(7, 20, TICK_ORIGIN + 288, 1, 0, 0);
        load_ev.ext.push(Event::pack_ext(*b"NEXTSO", 6));
        load_ev.ext.push(Event::pack_ext(*b"NG\0\0\0\0", 6));
        assert_eq!(decode_puser_filename(&load_ev).as_deref(), Some("NEXTSONG"));
        load_ev.ext.clear();
        load_ev.ext.push(Event::pack_ext(*b"SONG1\0", 6));
        assert_eq!(decode_puser_filename(&load_ev).as_deref(), Some("SONG1"));
        t.events.push(load_ev);
    }

    assert_eq!(
        puser_subtype_description(33, 4).as_deref(),
        Some("Pattern Switch Col A -> Pat 4")
    );
    assert_eq!(
        puser_subtype_description(31, 0).as_deref(),
        Some("Pattern Switch Col C -> Stop")
    );

    let song = build_song_data(&img);
    let tr = &song.patterns[0].tracks[0];
    let switches: Vec<(u8, u8)> = tr
        .played
        .iter()
        .filter_map(|e| match e {
            TrackEvent::Hardware(HardwareEvent {
                message: HardwareMessage::PatternSwitch { column, pattern },
                ..
            }) => Some((*column, *pattern)),
            _ => None,
        })
        .collect();
    assert_eq!(switches, vec![(2, 5), (3, 5), (0, 5), (1, 5)]);

    // Header 0x008 SyncDELAY, 0x03C/0x03E spacing, and Slot 7 +0x1282 bits 1/2/5
    write_sync_delay(&mut img, -120);
    assert_eq!(read_sync_delay(&img), -120);
    write_score_vertical_spacing(&mut img, 72, 14);
    assert_eq!(read_score_vertical_spacing(&img), (72, 14));

    let mut flags = SongFlags::from_image(&img);
    flags.set_note_display_enabled(false);
    flags.set_chord_audition_enabled(false);
    flags.set_dynamic_mouse_enabled(false);
    flags.write_to_image(&mut img);
    let flags2 = SongFlags::from_image(&img);
    assert!(!flags2.note_display_enabled());
    assert!(!flags2.chord_audition_enabled());
    assert!(!flags2.dynamic_mouse_enabled());
}
