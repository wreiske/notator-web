use son_parser::image::*;
use son_parser::rmg::*;
use son_parser::sysex::*;

fn read_demo(name: &str) -> Vec<u8> {
    let paths = [
        format!("../../public/demos/{name}"),
        format!("../../../../st/NOTATOR.321/{name}"),
        format!("../../../../st/TUTORIAL/EXAMPLES/{name}"),
    ];
    for p in &paths {
        if let Ok(b) = std::fs::read(p) {
            return b;
        }
    }
    panic!("demo file not found: {name}");
}

#[test]
fn rmg_config_and_hyper_sets_roundtrip_zero_diff() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();

    // 1. RMG round-trip 0-diff
    let rmg = RmgConfig::from_image(&img).expect("Slot 7 RMG");
    assert_eq!(rmg.banks.len(), 8);
    assert_eq!(rmg.snapshots.len(), 16);
    assert!(rmg.write_to_image(&mut img));
    assert_eq!(img.to_bytes(), raw, "RMG round-trip must be 0-diff");

    // 2. Hyper Edit Sets round-trip 0-diff
    let sets = HyperSet::from_image(&img).expect("Slot 7 HyperSets");
    assert_eq!(sets.len(), 8);
    assert!(HyperSet::write_all_to_image(&sets, &mut img));
    assert_eq!(img.to_bytes(), raw, "HyperSet round-trip must be 0-diff");
}

#[test]
fn rmg_template_eval_midi_learn_and_group_links() {
    // 1. CC template (`N:0x1418a`)
    let cc7 = RmgTemplate::control_change(2, 7);
    assert_eq!(cc7.evaluate(100), Some(vec![0xB2, 7, 100]));

    // 2. Switch mode (`byte14 bit 7`): 0 -> min_or_off, non-zero -> max_or_on
    let mut sw = cc7;
    sw.switch_mode = true;
    sw.min_or_off = 12;
    sw.max_or_on = 110;
    assert_eq!(sw.evaluate(0), Some(vec![0xB2, 7, 12]));
    assert_eq!(sw.evaluate(1), Some(vec![0xB2, 7, 110]));
    assert_eq!(sw.evaluate(127), Some(vec![0xB2, 7, 110]));

    // 3. Disabled template (`status == 0x00`) returns None (`error 0x3E`)
    let disabled = RmgTemplate::default();
    assert_eq!(disabled.evaluate(64), None);

    // 4. Two-pass MIDI Learn (`C:0x1cb9a`) on Roland SysEx automatically appends 0xF7 on eval
    let p1 = [0xF0, 0x41, 0x10, 0x16, 0x12, 0x04, 0x00, 0x10, 0xF7];
    let p2 = [0xF0, 0x41, 0x10, 0x16, 0x12, 0x04, 0x00, 0x7F, 0xF7];
    let learned = RmgTemplate::from_midi_learn(&p1, &p2).expect("MIDI Learn SysEx");
    assert_eq!(learned.status, 0xF0);
    assert_eq!(learned.body[6], 1, "changing byte becomes placeholder 1");
    assert_eq!(
        learned.evaluate(0x55),
        Some(vec![0xF0, 0x41, 0x10, 0x16, 0x12, 0x04, 0x00, 0x55, 0xF7])
    );

    // 5. Full 62-char bank title (bits 0..6 on fader banks 0..3, 8-bit on knob banks 4..7) + Group Link bit 7
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();
    let mut cfg = RmgConfig::from_image(&img).unwrap();
    assert!(cfg.banks[0].title.len() > 26, "AUTOLOAD bank 0 title is 62 chars, not truncated to 26");
    cfg.banks[0].title = "DX7 Operators 1-6 Full 62-Char Bank Title Test Line!".to_string();
    cfg.banks[0].group_link_mask = 0b1010_0101_0001_0011;
    cfg.banks[0].templates[3] = learned;
    cfg.banks[4].title = "Knob Bank 8-bit Müller".to_string();
    cfg.snapshots[0].values[0] = Some(99);
    cfg.snapshots[0].values[1] = None; // excluded (0x80)
    assert!(cfg.write_to_image(&mut img));

    let reparsed = SonImage::parse(&img.to_bytes()).unwrap();
    let cfg2 = RmgConfig::from_image(&reparsed).unwrap();
    assert_eq!(cfg2.banks[0].title, "DX7 Operators 1-6 Full 62-Char Bank Title Test Line!");
    assert_eq!(cfg2.banks[0].group_link_mask, 0b1010_0101_0001_0011);
    assert_eq!(cfg2.banks[0].templates[3], learned);
    assert_eq!(cfg2.banks[4].title, "Knob Bank 8-bit Müller");
    assert_eq!(cfg2.snapshots[0].values[0], Some(99));
    assert_eq!(cfg2.snapshots[0].values[1], None);

    // 6. MIDI Learn ignores Realtime / System Common > 0xF0 (`C:0x1cc46`)
    assert_eq!(RmgTemplate::from_midi_learn(&[0xF8], &[0xF8]), None);
    assert_eq!(RmgTemplate::from_midi_learn(&[0xF2, 1, 2], &[0xF2, 1, 3]), None);
}

#[test]
fn midi_mixer_events_and_hardware_pitch_bend() {
    let lvl = MidiMixerEvent::Level { index: 19, level: 201 };
    let ev = lvl.to_event(TICK_ORIGIN + 192);
    assert_eq!(MidiMixerEvent::from_event(&ev), Some(lvl));
    // Index 19 -> m = 18 (ch 2, bank 1), level = 201 = 0xC9 (lsb=1, msb=100)
    assert_eq!(lvl.to_pitch_bend_hardware(false, None), Some([0xE2, 0x41, 100]));
    assert_eq!(lvl.to_pitch_bend_hardware(true, None), Some([0xE2, 0x51, 100]));

    let flg_on = MidiMixerEvent::Flag { index: 33, flag_type: 6, on: true };
    let ev_f = flg_on.to_event(TICK_ORIGIN + 384);
    assert_eq!(MidiMixerEvent::from_event(&ev_f), Some(flg_on));
    // Index 33 -> m = 32 (ch 0, bank 2), mute flag 6 ON -> [0xE0, 0x22, 0x00] (NO 0x40 bit per N:0x116b8!)
    assert_eq!(flg_on.to_pitch_bend_hardware(false, None), Some([0xE0, 0x22, 0x00]));
    // Unmute (on = false) restores channel's stored level (never sends 0x20!)
    let flg_off = MidiMixerEvent::Flag { index: 33, flag_type: 6, on: false };
    assert_eq!(flg_off.to_pitch_bend_hardware(false, None), None);
    assert_eq!(flg_off.to_pitch_bend_hardware(false, Some(201)), Some([0xE0, 0x42, 100]));
}

#[test]
fn hyper_edit_snap_choke_and_offset() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();
    let slot = SLOT_FIRST_TRACK;
    img.create_track(slot);

    let mut sets = HyperSet::from_image(&img).unwrap();
    // Configure lanes 0 & 1 as contiguous Hi-Hat Choke group (Closed HH note 42 & Open HH note 46)
    sets[0].all_channels = true;
    sets[0].lanes[0] = HyperLane {
        status_channel: 0x99,
        data1: 42,
        quantize_idx: 4, // 48 ticks (1/16) -> half_grid = 24
        hhat_choke: true,
        delay: 0,
        length: 24,
        name: "ClosedHH".into(),
        pad4: 0,
    };
    sets[0].lanes[1] = HyperLane {
        status_channel: 0x99,
        data1: 46,
        quantize_idx: 4,
        hhat_choke: true,
        delay: 0,
        length: 48,
        name: "OpenHH".into(),
        pad4: 0,
    };
    sets[0].lanes[2].hhat_choke = false;
    assert_eq!(sets[0].hhat_choke_group(0), Some(0..=1));
    assert_eq!(sets[0].hhat_choke_group(1), Some(0..=1));
    assert_eq!(sets[0].hhat_choke_group(2), None);

    // Exact snap formula (`C:0x24af6`): half_grid=24, full=48 -> tick TICK_ORIGIN+23 snaps to +0, +24 snaps to +48
    assert_eq!(sets[0].lanes[0].snap_tick(TICK_ORIGIN as i32 + 23, false), TICK_ORIGIN as i32);
    assert_eq!(sets[0].lanes[0].snap_tick(TICK_ORIGIN as i32 + 24, false), TICK_ORIGIN as i32 + 48);

    // Draw OpenHH at bar 1 beat 1, then draw ClosedHH at the same snapped tick -> chokes BOTH OpenHH NoteOn AND NoteOff!
    assert!(hyper_draw_event(&mut img, slot, &sets[0], 1, TICK_ORIGIN, 100));
    assert!(hyper_draw_event(&mut img, slot, &sets[0], 0, TICK_ORIGIN + 10, 90));
    let all_ev: Vec<(u8, u8, u8, u32)> = img
        .track(slot)
        .unwrap()
        .events
        .iter()
        .map(|e| (e.status(), e.data1(), e.data2(), e.position()))
        .collect();
    assert_eq!(
        all_ev,
        vec![(9, 42, 90, TICK_ORIGIN), (9, 42, 0, TICK_ORIGIN + 24)],
        "OpenHH NoteOn AND its paired NoteOff must both be choked by ClosedHH"
    );

    // Overflow safety on extreme raw_tick (no panic)
    assert!(hyper_draw_event(&mut img, slot, &sets[0], 0, 0x7FFF_FFFE, 80));

    // Wildcard Note lane (`data1 == 0`) refuses to insert Note 0 (`C:0x24c52`), and `auto_insert == false` skips insert.
    sets[0].lanes[3] = HyperLane {
        status_channel: 0x99,
        data1: 0,
        quantize_idx: 4,
        hhat_choke: false,
        delay: 0,
        length: 24,
        name: "Wild".into(),
        pad4: 0,
    };
    assert!(!hyper_draw_event(&mut img, slot, &sets[0], 3, TICK_ORIGIN + 96, 80));
    sets[0].auto_insert = false;
    assert!(!hyper_draw_event(&mut img, slot, &sets[0], 0, TICK_ORIGIN + 192, 80));
    // Returning false with auto_insert=false must NOT choke sibling lane or allocate missing slots!
    let ev_before = img.track(slot).unwrap().events.len();
    assert!(!hyper_draw_event(&mut img, slot, &sets[0], 1, TICK_ORIGIN, 90));
    assert_eq!(img.track(slot).unwrap().events.len(), ev_before);
    let empty_slot = track_slot(2, 0);
    assert!(img.block_index(empty_slot).is_none());
    assert!(!hyper_draw_event(&mut img, empty_slot, &sets[0], 0, TICK_ORIGIN, 90));
    assert!(img.block_index(empty_slot).is_none(), "rejected draw must not allocate track");
    sets[0].auto_insert = true;

    // `matches_event`: 0xC0/0xD0/0xE0 ignore lane.data1 (`C:0x23288`), 0xF0 ignores channel (`C:0x2323c`)
    let pb_lane = HyperLane { status_channel: 0xE2, data1: 5, quantize_idx: 4, hhat_choke: false, delay: 0, length: 16, name: "PB".into(), pad4: 0 };
    assert!(pb_lane.matches_event(&Event::new(0xE, 64, TICK_ORIGIN, 90, 2, 0x10), false));
    let syx_lane = HyperLane { status_channel: 0xF3, data1: 0, quantize_idx: 4, hhat_choke: false, delay: 0, length: 16, name: "SYX".into(), pad4: 0 };
    assert!(syx_lane.matches_event(&Event::new(0xF, 0x41, TICK_ORIGIN, 0x10, 0, 0x10), false));

    // Vertical offset +20 raises velocity of matching notes (90 -> 110, 80 -> 100); extreme i16::MAX/MIN must not overflow
    assert_eq!(hyper_offset_lane(&mut img, slot, &sets[0], 0, 20), 2);
    let vel = img.track(slot).unwrap().events.iter().find(|e| e.is_note_on()).unwrap().data2();
    assert_eq!(vel, 110);
    assert_eq!(hyper_offset_lane(&mut img, slot, &sets[0], 0, i16::MAX), 2);
    assert_eq!(img.track(slot).unwrap().events.iter().find(|e| e.is_note_on()).unwrap().data2(), 127);
    assert_eq!(hyper_offset_lane(&mut img, slot, &sets[0], 0, i16::MIN), 2);
    assert_eq!(img.track(slot).unwrap().events.iter().find(|e| e.is_note_on()).unwrap().data2(), 1);
}

#[test]
fn original_dump_plan_uses_record_adjacency_and_does_not_modify_track() {
    use AtariDumpAction::*;
    let mut t = TrackBlock::empty([0; TRACK_HEADER_LEN]);
    let packet = |n| pack_sysex_event(TICK_ORIGIN + n, &[0x7d, 12, 1]).unwrap();
    let wait = |n| encode_sysex_handshake(
        TICK_ORIGIN + n, SysExHandshake::WaitBytesRestart { count: 2 },
    );
    t.events = vec![
        packet(6),
        encode_sysex_handshake(TICK_ORIGIN + 13, SysExHandshake::WaitBytesContinue { count: 3 }),
        packet(192), wait(204), packet(302), wait(310),
    ];
    let original = t.clone();
    let plan = atari_dump_plan(&t);
    assert_eq!(t, original);
    assert_eq!(plan.len(), 6);
    for (index, step) in plan.iter().enumerate() {
        assert_eq!((step.event_index, step.tick), (index, TICK_ORIGIN + 6));
    }
    assert_eq!(plan[0].action, Payload { start: true, end: false, short: false });
    assert_eq!(plan[1].action, Bytes { count: 3, restart: false, trailing_eox: false, reads_end: false });
    assert_eq!(plan[2].action, Payload { start: false, end: true, short: false });
    assert_eq!(plan[3].action, Bytes { count: 2, restart: true, trailing_eox: false, reads_end: false });
    assert_eq!(plan[4].action, Payload { start: true, end: true, short: false });
    assert_eq!(plan[5].action, Bytes { count: 2, restart: true, trailing_eox: false, reads_end: true });
    assert_eq!(plan[5].end_data, Some([127, 0]));
    assert!(plan[..5].iter().all(|s| s.end_data.is_none()));
    let safe = reassemble_sysex_streams(&t);
    t.end_mark = [0x53, 0xff, 0xff, 0xff, 0x20, 0];
    assert_eq!(atari_dump_plan(&t)[5].end_data, Some([83, 16]));
    assert_eq!(reassemble_sysex_streams(&t), safe);
    t.end_mark = [0x00, 0x0f, 0xff, 0xff, 0, 0];
    assert_eq!(atari_dump_plan(&t)[5].end_data, None);
    assert_eq!(atari_dump_plan(&t)[5].action,
        Bytes { count: 2, restart: true, trailing_eox: true, reads_end: false });
    t.events[0] = pack_sysex_event(TICK_ORIGIN + 6, &[0x7d, 5]).unwrap();
    t.events[4] = Event::new(11, 7, TICK_ORIGIN + 302, 50, 2, 0x10);
    let plan = atari_dump_plan(&t);
    assert_eq!(plan[0].action, Payload { start: true, end: false, short: true });
    assert_eq!(plan[1].action, Skipped);
    assert_eq!(plan[2].tick, TICK_ORIGIN + 192);
    assert_eq!(plan[3].action, Bytes { count: 2, restart: true, trailing_eox: true, reads_end: false });
    assert_eq!((plan[4].event_index, &plan[4].action), (5, &Skipped));
}

#[test]
fn load_setup_selective_copy_and_sysex_bulk_dump() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut src = SonImage::parse(&raw).unwrap();
    let mut dst = SonImage::parse(&raw).unwrap();

    // Mutate notepad & RMG in src, then selectively copy ONLY notepad into dst.
    let mut np = son_parser::options::Notepad::default();
    np.set_line(0, "!Copied Notepad");
    assert!(np.write_to_image(&mut src));
    let mut rmg = RmgConfig::from_image(&src).unwrap();
    rmg.banks[0].title = "ShouldNotCopy".into();
    assert!(rmg.write_to_image(&mut src));

    let flags = LoadSetupFlags {
        notepad: true,
        ..Default::default()
    };
    assert!(load_setup_from(&mut dst, &src, flags));
    assert_eq!(
        son_parser::options::Notepad::from_image(&dst).unwrap().line_text(0).as_deref(),
        Some("!Copied Notepad")
    );
    assert_ne!(RmgConfig::from_image(&dst).unwrap().banks[0].title, "ShouldNotCopy");

    // SysEx pack, unpack, P_USER 126 split reassembly, manufacturer table (including 0x0D ADA & 0x19 Harmony), checksums.
    assert_eq!(notator_manufacturer_name(0x01), Some("Sequential"));
    assert_eq!(notator_manufacturer_name(0x0D), Some("ADA"));
    assert_eq!(notator_manufacturer_name(0x19), Some("Harmony"));
    assert_eq!(notator_manufacturer_name(0x41), Some("Roland"));
    assert_eq!(notator_manufacturer_name(0x51), Some("Fostex"));
    assert_eq!(notator_manufacturer_name(0x45), None);

    // Roland MT-32 / GS checksum: sum(0x10, 0x00, 0x00, 0x01) = 0x11 -> (128 - 0x11) & 0x7F = 0x6F
    assert_eq!(roland_checksum(&[0x10, 0x00, 0x00, 0x01]), 0x6F);
    assert_eq!(xor_checksum(&[0x41, 0x10, 0x51]), 0x00);

    let slot = SLOT_FIRST_TRACK;
    dst.create_track(slot);
    let seg1 = pack_sysex_event(TICK_ORIGIN, &[0x41, 0x10, 0x16, 0x12, 0x01, 0x02]).unwrap();
    let wait_cont = encode_sysex_handshake(TICK_ORIGIN + 10, SysExHandshake::WaitBytesContinue { count: 4 });
    let seg2 = pack_sysex_event(TICK_ORIGIN + 20, &[0x03, 0x04, 0x05]).unwrap();
    let t = dst.track_mut(slot).unwrap();
    t.events.push(seg1);
    t.events.push(wait_cont);
    t.events.push(seg2);

    let steps = extract_bulk_dump(dst.track(slot).unwrap());
    assert_eq!(steps.len(), 3);
    if let BulkDumpStep::Packet { message, .. } = &steps[0] {
        assert_eq!(message.manufacturer.as_deref(), Some("Roland"));
        assert!(message.has_eox);
    } else {
        panic!("expected Packet");
    }

    let streams = reassemble_sysex_streams(dst.track(slot).unwrap());
    assert_eq!(streams.len(), 1, "P_USER 126 must stitch seg1 + seg2 into one logical F0..F7 stream");
    assert_eq!(
        streams[0],
        (TICK_ORIGIN, vec![0xF0, 0x41, 0x10, 0x16, 0x12, 0x01, 0x02, 0x03, 0x04, 0x05, 0xF7])
    );
}

#[test]
fn song_view_preserves_sysex_device_id_marker_byte_and_zero_checksum() {
    let mut img = SonImage::parse(&read_demo("AUTOLOAD.SON")).unwrap();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let packets = [
        vec![0xf0, 0x41, 0x02, 0x42, 0x12, 0x40, 0x01, 0x00, 0x3f, 0x00, 0xf7],
        vec![0xf0, 0x00, 0x00, 0x0e, 0x01, 0x00, 0x00, 0xf7],
        vec![0xf0, 0x7d, 0x00, 0xf7],
    ];
    img.track_mut(slot).unwrap().events = packets
        .iter()
        .map(|bytes| pack_sysex_event(TICK_ORIGIN, bytes).unwrap())
        .collect();
    let song = son_parser::view::build_song_data(&img);
    let events = &song.patterns[1].tracks[0].events;
    assert_eq!(events.len(), packets.len());
    for (event, packet) in events.iter().zip(packets) {
        let son_parser::types::TrackEvent::SysEx(sysex) = event else { panic!("expected SysEx") };
        assert_eq!(sysex.data, packet);
    }
}

#[test]
fn loop10_corpus_rmg_hyper_zero_diff_and_v1_load_setup_gating() {
    // 1. Verify v1 Slot 7 (`src_body[0xFF] == 1`) gating in `load_setup_from` (`C:0x17e1a`).
    let raw = read_demo("AUTOLOAD.SON");
    let mut src_v1 = SonImage::parse(&raw).unwrap();
    let mut dst = SonImage::parse(&raw).unwrap();
    // Mark src as schema v1 and sentinel-fill bank 2 (`0x1510`) and Hyper Edit (`0x1E10`).
    let si = src_v1.block_index(SLOT_SETUP).unwrap();
    if let BlockData::Raw(r) = &mut src_v1.blocks[si].data {
        r[TRACK_HEADER_LEN + 0xFF] = 1;
        r[TRACK_HEADER_LEN + 0x1310] = 0xB5; // bank 0 ch 0 (copied in v1)
        r[TRACK_HEADER_LEN + 0x1510] = 0xAA; // bank 2 ch 0 (must NOT overwrite dst in v1!)
        r[TRACK_HEADER_LEN + 0x1E10] = 0xEE; // Hyper Edit (must NOT overwrite dst in v1!)
    }
    let orig_dst_bank2 = dst.blob(SLOT_SETUP).unwrap()[TRACK_HEADER_LEN + 0x1510];
    let orig_dst_hyper = dst.blob(SLOT_SETUP).unwrap()[TRACK_HEADER_LEN + 0x1E10];
    assert!(load_setup_from(
        &mut dst,
        &src_v1,
        LoadSetupFlags {
            rmg_templates: true,
            hyper_edit_sets: true,
            ..Default::default()
        }
    ));
    let db = dst.blob(SLOT_SETUP).unwrap();
    assert_eq!(db[TRACK_HEADER_LEN + 0x1310], 0xB5, "v1 copies banks 0..1");
    assert_eq!(db[TRACK_HEADER_LEN + 0x1510], orig_dst_bank2, "v1 must NOT clobber banks 2..7");
    assert_eq!(db[TRACK_HEADER_LEN + 0x1E10], orig_dst_hyper, "v1 must NOT clobber Hyper Edit");

    // 2. Corpus-wide 0-diff check on RmgConfig and HyperSet across SON_CORPUS if present.
    let Ok(corpus_env) = std::env::var("SON_CORPUS") else { return };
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
    let mut files = Vec::new();
    for root in corpus_env.split(':') {
        collect(std::path::Path::new(root), &mut files);
    }
    let mut rmg_checked = 0usize;
    let mut hyper_checked = 0usize;
    for path in files {
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let Ok(mut img) = SonImage::parse(&bytes) else { continue };
        if let Some(rmg) = RmgConfig::from_image(&img) {
            assert!(rmg.write_to_image(&mut img));
            assert_eq!(img.to_bytes(), bytes, "RMG 0-diff failed on {}", path.display());
            rmg_checked += 1;
        }
        if let Some(sets) = HyperSet::from_image(&img) {
            assert!(HyperSet::write_all_to_image(&sets, &mut img));
            assert_eq!(img.to_bytes(), bytes, "HyperSet 0-diff failed on {}", path.display());
            hyper_checked += 1;
        }
    }
    assert!(rmg_checked > 0 && hyper_checked > 0);
}

#[test]
fn split_transmissions_preserve_reply_positions_and_file_order() {
    use son_parser::types::{HardwareMessage, TrackEvent};
    let mut img = son_parser::file_ops::new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let t = img.track_mut(slot).unwrap();
    let packet = |n: u32| pack_sysex_event(TICK_ORIGIN + n, &[0x7d, n as u8, 0]).unwrap();
    let wait = |n: u32, count| encode_sysex_handshake(
        TICK_ORIGIN + n,
        SysExHandshake::WaitBytesContinue { count },
    );
    t.events = vec![
        packet(0), wait(1, 5), packet(2), wait(3, 0), packet(4),
        encode_sysex_handshake(TICK_ORIGIN + 5, SysExHandshake::WaitBytesRestart {count: 3}),
        packet(6),
    ];
    let bytes = img.to_bytes();
    let song = son_parser::view::build_song_data(&img);
    let tr = son_parser::play::pattern_tracks(&song, 1).remove(0);
    assert_eq!(tr.events.len(), 3);
    let TrackEvent::SysEx(first) = &tr.events[0] else { panic!("expected initial packet") };
    assert_eq!(first.data, [0xf0,0x7d,0,0,0x7d,2,0,0x7d,4,0,0xf7]);
    assert_eq!(first.waits, [(4,5),(7,0)]);
    assert!(matches!(&tr.events[1], TrackEvent::Hardware(e) if matches!(e.message,
        HardwareMessage::Handshake {handshake: SysExHandshake::WaitBytesRestart { count:3 }})));
    // N:1488e re-enters 14832 directly after the wait. File ticks
    // remain available from the editor and the individual streams.
    assert!(matches!(&tr.events[1], TrackEvent::Hardware(e) if e.tick == 0));
    assert!(matches!(&tr.events[2], TrackEvent::SysEx(p) if p.waits.is_empty() && p.tick == 0));
    assert_eq!(transmissions(img.track(slot).unwrap()).nth(1).unwrap().1.tick, TICK_ORIGIN + 6);
    assert_eq!(img.to_bytes(), bytes);
    assert_eq!(extract_bulk_dump(img.track(slot).unwrap()).len(), 7);
    assert!(pack_sysex_event(0, &[0xf0, 0x7d, 0x80, 0xf7]).is_none());
}

#[test]
fn hyper_preserves_other_lane_bytes_on_edit() {
    let mut img = SonImage::parse(&read_demo("AUTOLOAD.SON")).unwrap();
    let slot = img.block_index(SLOT_SETUP).unwrap();
    let BlockData::Raw(r) = &mut img.blocks[slot].data else { panic!() };
    let body = &mut r[TRACK_HEADER_LEN..];
    body[S7_HYPER_SETS..S7_HYPER_SETS + 6].copy_from_slice(&[255, 19, 8, 6, 0xdc, 0xf0]);
    body[S7_HYPER_LANES..S7_HYPER_LANES + 8].copy_from_slice(&[144, 234, 30, 128, 8, 0, 255, 255]);
    let mut expected = r.clone();
    let mut sets = HyperSet::from_image(&img).unwrap();
    sets[0].lanes[0].delay = -3;
    expected[TRACK_HEADER_LEN + S7_HYPER_LANES + 5] = 253;
    assert!(HyperSet::write_all_to_image(&sets, &mut img));
    assert_eq!(img.blob(SLOT_SETUP), Some(&expected[..]));
}
