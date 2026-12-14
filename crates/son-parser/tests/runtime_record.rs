//! Loop 7 integration tests: Locate Chasing, 32-Track / Pattern Mode,
//! Pattern 0 STOP vs Cycle precedence, P_FLAG 0 loops, 3-state MIDI Thru,
//! Real-Time Recording (Fresh/Overdub/Punch/Autodrop/Cycle/Undo), and Step Input.

use std::path::Path;

use son_parser::edit::{arrange_insert, arrange_update, set_track_loop, P_CYCLE, P_LEFT_LOCATOR, P_OPTION_FLAGS, P_RIGHT_LOCATOR};
use son_parser::file_ops::new_song;
use son_parser::image::*;
use son_parser::options::{InputHandling, ThruMode, P_SYSEX_THRU};
use son_parser::play::{cycle_wraps_at, locate_chase, pattern_tracks, row_tracks, ChaseEventKind};
use son_parser::record::{
    pack_midi_to_event, record_start_tick, step_advance, undo_toggle, unpack_event_to_midi,
    ControlAction, IncomingMidi, LiveThruProcessor, RecordMode, RecordSession, StepInputState,
    BAR1_SNAP_MIN_TICK,
};
use son_parser::song::ArrangeEntry;
use son_parser::view::{build_song_data, loop_ticks};

fn demo(name: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos").join(name);
    SonImage::parse(&std::fs::read(p).unwrap()).unwrap()
}

#[test]
fn an_open_song_has_two_transport_bounds_without_inserting_a_stop() {
    let mut img = new_song();
    for hi in [false, true] {
        if hi {
            assert!(son_parser::options::set_hi_res_1536(&mut img, true));
        }
        let song = build_song_data(&img);
        assert_eq!(song.stop_tick, None);
        let scale = if hi { 2 } else { 1 };
        assert_eq!(song.atari_stop.poll_after * scale, 1_037_824);
        assert_eq!(song.atari_stop.last_tick * scale, 1_038_848);
    }
}

#[test]
fn locate_chase_matches_notator_321_rules() {
    let mut img = new_song();
    // Enable TRUE Program (bit 5) and TRUE Volume (bit 6).
    img.params[P_OPTION_FLAGS] |= 0x60;

    // Pattern 1, Track 0 (slot 32): Port A (0), Ch 1 (forced = 1).
    let slot_p1t0 = track_slot(1, 0);
    img.create_track(slot_p1t0);
    {
        let t = img.track_mut(slot_p1t0).unwrap();
        t.header[0x03] = 1; // Port 0, forced Ch 1
        // Events before bar 2 (TICK_ORIGIN + 768):
        // PC 42 at tick 0, CC 7 = 99 at tick 96, CC 64 (sustain - NOT chased!) at tick 120,
        // PitchBend (NOT chased!) at tick 144, P_USER 1 abs tempo 135 at tick 192,
        // PC 55 AT exact target bar 2 (must NOT be chased — strict `< target`!).
        t.events.push(Event::new(0xC, 42, TICK_ORIGIN, 0, 0, 0x10));
        t.events.push(Event::new(0xB, 7, TICK_ORIGIN + 96, 99, 0, 0x10));
        t.events.push(Event::new(0xB, 64, TICK_ORIGIN + 120, 127, 0, 0x10));
        t.events.push(Event::new(0xE, 0, TICK_ORIGIN + 144, 100, 0, 0x10));
        t.events.push(Event::new(0x7, 1, TICK_ORIGIN + 192, 135 & 0x7F, 8, 0x10)); // 128 + 7 = 135
        t.events.push(Event::new(0xC, 55, TICK_ORIGIN + 768, 0, 0, 0x10));
    }

    // Pattern 1, Track 1 (slot 33): Port B (1), Ch 3 (forced = 3) -> higher index (1<<4)|2 = 18
    // Must flush BEFORE Port A Ch 1 (index 0) due to descending 95..=0 order (`N:0x19214`).
    let slot_p1t1 = track_slot(1, 1);
    img.create_track(slot_p1t1);
    {
        let t = img.track_mut(slot_p1t1).unwrap();
        t.header[0x03] = (1 << 5) | 3; // Port 1, forced Ch 3 (0-based 2)
        t.events.push(Event::new(0xC, 12, TICK_ORIGIN + 10, 0, 2, 0x10));
        t.events.push(Event::new(0xB, 7, TICK_ORIGIN + 20, 80, 2, 0x10));
    }

    // Pattern mode locate to Bar 2 (view tick 768):
    let res = locate_chase(&img, 768, false, 1, false);
    assert_eq!(res.tempo_bpm, Some(135.0));
    assert!(!res.stopped_by_pat0);
    // Exactly 4 chased events: Port 1 Ch 2 (PC 12, CC7 80) THEN Port 0 Ch 0 (PC 42, CC7 99).
    // Sustain CC64, PitchBend, and PC 55 at exact target 768 are excluded!
    assert_eq!(res.events.len(), 4);
    assert_eq!((res.events[0].port, res.events[0].channel, &res.events[0].bytes, res.events[0].kind), (1, 2, &vec![0xC2, 12], ChaseEventKind::ProgramChange));
    assert_eq!((res.events[1].port, res.events[1].channel, &res.events[1].bytes, res.events[1].kind), (1, 2, &vec![0xB2, 7, 80], ChaseEventKind::VolumeCc7));
    assert_eq!((res.events[2].port, res.events[2].channel, &res.events[2].bytes, res.events[2].kind), (0, 0, &vec![0xC0, 42], ChaseEventKind::ProgramChange));
    assert_eq!((res.events[3].port, res.events[3].channel, &res.events[3].bytes, res.events[3].kind), (0, 0, &vec![0xB0, 7, 99], ChaseEventKind::VolumeCc7));

    // Disable TRUE Program (bit 5 = 0) -> only CC7 Volume emitted.
    img.params[P_OPTION_FLAGS] &= !0x20;
    let res_vol_only = locate_chase(&img, 768, false, 1, false);
    assert_eq!(res_vol_only.events.len(), 2);
    assert!(res_vol_only.events.iter().all(|e| e.kind == ChaseEventKind::VolumeCc7));

    // Silent locate suppresses chase completely.
    let res_silent = locate_chase(&img, 768, false, 1, true);
    assert!(res_silent.events.is_empty());

    // Arrange mode: earlier row on chain A is NEVER chased when locating into a later row (`N:0x16fae`).
    img.params[P_OPTION_FLAGS] |= 0x60;
    let slot_p2t0 = track_slot(2, 0);
    img.create_track(slot_p2t0);
    img.track_mut(slot_p2t0).unwrap().header[0x03] = 1;
    // Clear existing arrange entries & insert Pat 1 at bar 1, Pat 2 (no PC/CC7) at bar 5.
    if let Some(arr) = img.track_mut(SLOT_ARRANGE) {
        arr.events.clear();
    }
    arrange_insert(&mut img, &ArrangeEntry {
        pattern: 1,
        position: TICK_ORIGIN,
        transpose: 0,
        chain: 0,
        upbeat: TICK_ORIGIN,
        mute_mask: 0,
        mute_mask_hi: 0x80D2,
        name: "Row1".into(),
        event_index: 0,
    });
    arrange_insert(&mut img, &ArrangeEntry {
        pattern: 2,
        position: TICK_ORIGIN + 4 * 768,
        transpose: 0,
        chain: 0,
        upbeat: TICK_ORIGIN,
        mute_mask: 0,
        mute_mask_hi: 0x80D2,
        name: "Row2".into(),
        event_index: 0,
    });
    // Locating to bar 6 (inside Row 2): Pat 1 from Row 1 is NOT chased!
    let res_arr_r2 = locate_chase(&img, 5 * 768, true, 1, false);
    assert!(res_arr_r2.events.is_empty());
    // Locating to bar 2 (inside Row 1): Pat 1 IS chased!
    let res_arr_r1 = locate_chase(&img, 768, true, 1, false);
    assert_eq!(res_arr_r1.events.len(), 4);

    // Track loop (`P_FLAG 0`) wraps during locate chase (`N:0x114da`):
    // Loop at 1 bar (768 ticks); PC 77 at +200, PC 88 at +500.
    // - Bar 1 + 100 -> neither has fired yet (0 events).
    // - Bar 3 + 100 -> pass 1..2 fired 77 -> 88, wrapped remainder 100 < 200 -> PC 88 active!
    // - Bar 3 + 300 -> pass 1..2 fired 77 -> 88, wrapped remainder 300 > 200 -> PC 77 active!
    let slot_p3t0 = track_slot(3, 0);
    img.create_track(slot_p3t0);
    {
        let t = img.track_mut(slot_p3t0).unwrap();
        t.header[0x03] = 5; // Ch 5
        t.events.push(Event::new(0xC, 77, TICK_ORIGIN + 200, 0, 4, 0x10));
        t.events.push(Event::new(0xC, 88, TICK_ORIGIN + 500, 0, 4, 0x10));
        t.events.push(Event::new(0x4, 0, TICK_ORIGIN + 768, 0, 0, 0)); // P_FLAG 0 loop
    }
    assert_eq!(locate_chase(&img, 100, false, 3, false).events.len(), 0);
    assert_eq!(locate_chase(&img, 2 * 768 + 100, false, 3, false).events[0].bytes, vec![0xC4, 88]);
    assert_eq!(locate_chase(&img, 2 * 768 + 300, false, 3, false).events[0].bytes, vec![0xC4, 77]);
}

#[test]
fn tracks_32_mode_bank_ownership_and_mute_mask_hi() {
    let mut img = new_song();
    // Enable 32 Track / Pattern mode (`hdr 0x32B bit 0`).
    img.params[P_OPTION_FLAGS] |= 0x01;

    // Pattern 1 Track 0 (slot 32) = lower half, Pattern 2 Track 0 (slot 48) = upper half (Track 17 of Pat 1!).
    let s_lo = track_slot(1, 0);
    let s_hi = track_slot(2, 0);
    img.create_track(s_lo);
    img.create_track(s_hi);
    img.track_mut(s_lo).unwrap().events.extend([
        Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10),
        Event::new(9, 60, TICK_ORIGIN + 192, 0, 0, 0x10),
    ]);
    img.track_mut(s_hi).unwrap().events.extend([
        Event::new(9, 72, TICK_ORIGIN, 100, 1, 0x10),
        Event::new(9, 72, TICK_ORIGIN + 192, 0, 1, 0x10),
    ]);

    // Pattern mode plays BOTH halves (tracks 0..15 + 16..31).
    let song = build_song_data(&img);
    assert!(song.tracks_32_mode);
    let pt = pattern_tracks(&song, 1);
    assert_eq!(pt.len(), 2);
    assert_eq!(pt[0].index_in_pattern, 0);
    assert_eq!(pt[1].index_in_pattern, 16);

    // Arrange mode: Chain A plays Pat 1 with `mute_mask = 0` and `mute_mask_hi = 0x0001` (mutes Track 17!).
    if let Some(arr) = img.track_mut(SLOT_ARRANGE) {
        arr.events.clear();
    }
    let idx = arrange_insert(&mut img, &ArrangeEntry {
        pattern: 1,
        position: TICK_ORIGIN,
        transpose: 0,
        chain: 0,
        upbeat: TICK_ORIGIN,
        mute_mask: 0x0000,
        mute_mask_hi: 0x0001,
        name: "32Trk".into(),
        event_index: 0,
    }).unwrap();
    // Verify ext3[4..5] round-trips raw BE u16 = 0x0001.
    let parsed = SonImage::parse(&img.to_bytes()).unwrap();
    assert_eq!(parsed.arrangement()[idx].mute_mask_hi, 0x0001);

    let song_muted_hi = build_song_data(&parsed);
    let rt = row_tracks(&song_muted_hi, 0);
    assert_eq!(rt.len(), 1); // Track 17 muted by mute_mask_hi bit 0!
    assert_eq!(rt[0].slot, s_lo);

    // Unmute Track 17 (`mute_mask_hi = 0`) -> BOTH Track 1 and Track 17 sound!
    let mut e = parsed.arrangement()[idx].clone();
    e.mute_mask_hi = 0;
    arrange_update(&mut img, idx, &e);
    let song_both = build_song_data(&img);
    let rt_both = row_tracks(&song_both, 0);
    assert_eq!(rt_both.len(), 2);
    assert_eq!(rt_both[0].slot, s_lo);
    assert_eq!(rt_both[1].slot, s_hi);

    // Chain D (`chain == 3`) is strictly 16-track only (`N:0x16b6a`): ignores Pat 2 upper half.
    let mut e_d = img.arrangement()[0].clone();
    e_d.chain = 3;
    arrange_update(&mut img, 0, &e_d);
    let song_d = build_song_data(&img);
    let rt_d = row_tracks(&song_d, 0);
    assert_eq!(rt_d.len(), 1);
    assert_eq!(rt_d[0].slot, s_lo);
}

#[test]
fn pattern_0_stop_cycle_precedence_and_p_flag_0_loops() {
    // 1. ALEXA'S.SON stops at bar 113 on Chain A's Pattern 0 even while Chain D holds Pat 99.
    let alexa = demo("ALEXA'S.SON");
    let song = build_song_data(&alexa);
    assert_eq!(song.arrangement.len(), 18);
    let last = song.arrangement.last().unwrap();
    assert_eq!(last.tick_position + last.length_ticks, 172_032 / 2);

    // 2. Cycle wrap check (`N:0x15eb6`): requires `right - left > 0xA0` (161+ file ticks).
    let mut img = new_song();
    img.params[P_CYCLE] = 1;
    img.set_param_u32(P_LEFT_LOCATOR, TICK_ORIGIN - 0x10);
    img.set_param_u32(P_RIGHT_LOCATOR, TICK_ORIGIN + 0x90); // span = 0xA0 -> too short!
    assert_eq!(cycle_wraps_at(&img, TICK_ORIGIN + 0x90), None);
    img.set_param_u32(P_RIGHT_LOCATOR, TICK_ORIGIN + 0x91); // span = 0xA1 -> wraps!
    assert_eq!(cycle_wraps_at(&img, TICK_ORIGIN + 0x91), Some(TICK_ORIGIN - 0x10));

    // 3. `loop_ticks` driven purely by P_FLAG 0 (`pos > TICK_ORIGIN`), even when trk_hdr[0x12] == 0.
    let slot = track_slot(1, 0);
    img.create_track(slot);
    {
        let t = img.track_mut(slot).unwrap();
        t.header[0x12] = 0;
        t.header[0x13] = 0;
        t.events.push(Event::new(4, 0, TICK_ORIGIN + 768, 0, 0, 0));
    }
    assert_eq!(loop_ticks(&img, img.track(slot).unwrap()), 768);
}

#[test]
fn midi_pack_unpack_thru_modes_and_live_filters() {
    // Channel messages round-trip.
    for msg in [
        vec![0x92, 60, 100],
        vec![0x82, 60, 64],
        vec![0xA5, 64, 50],
        vec![0xB1, 7, 120],
        vec![0xC3, 42],
        vec![0xD4, 88],
        vec![0xE0, 0x12, 0x45],
    ] {
        let ev = pack_midi_to_event(&msg, TICK_ORIGIN + 48).unwrap();
        assert_eq!(ev.quant(), 0x10);
        assert_eq!(unpack_event_to_midi(&ev).unwrap(), msg);
    }

    // Multi-extension SysEx (Roland GS style, 15 bytes) packs & unpacks bit-exactly.
    let sysex = vec![0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x00, 0x7F, 0x00, 0x41, 0x01, 0x02, 0x03, 0x04, 0xF7];
    let ev = pack_midi_to_event(&sysex, TICK_ORIGIN).unwrap();
    assert_eq!(ev.status(), 0x0F);
    assert_eq!(ev.ext.len(), 2); // 13 payload bytes: 2 in lead + 6 in ext[0] + 5 in ext[1]
    assert_eq!(unpack_event_to_midi(&ev).unwrap(), sysex);

    // 3-state ThruMode (`hdr 0x329`): 0 = Off, 1..=16 = AutoOffChannel, 0xFF = AllOn.
    let mut img = new_song();
    let mut ih = InputHandling::from_image(&img).unwrap();
    ih.set_thru_mode(ThruMode::AllOn);
    assert!(ih.write_to_image(&mut img));
    assert_eq!(img.param_u8(P_SYSEX_THRU), 0xFF);
    ih.set_thru_mode(ThruMode::AutoOffChannel(3));
    assert!(ih.write_to_image(&mut img));
    assert_eq!(img.param_u8(P_SYSEX_THRU), 3);

    // LiveThruProcessor: AutoOffChannel(3) blocks Ch 3 (0-based 2) Thru while passing Ch 1 and SysEx,
    // and still records Ch 3! CC 123 (All Notes Off) is unconditionally dropped before both.
    let slot = track_slot(1, 0);
    img.create_track(slot);
    img.track_mut(slot).unwrap().header[0x03] = 0; // original channel
    let mut thru = LiveThruProcessor::from_image_and_track(&img, slot);
    let (ev_ch3, out_ch3, _) = thru.process_incoming(&IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN,
        bytes: vec![0x92, 60, 100], // Ch 3 (0-based 2)
    });
    assert!(ev_ch3.is_some());
    assert!(out_ch3.is_none()); // Auto-Off muted Ch 3 Thru

    let (ev_ch1, out_ch1, _) = thru.process_incoming(&IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN,
        bytes: vec![0x90, 60, 100], // Ch 1 (0-based 0)
    });
    assert!(ev_ch1.is_some());
    assert_eq!(out_ch1.unwrap().bytes, vec![0x90, 60, 100]);

    let (ev_cc123, out_cc123, _) = thru.process_incoming(&IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN,
        bytes: vec![0xB0, 123, 0],
    });
    assert!(ev_cc123.is_none() && out_cc123.is_none());

    // Drop Control CC & Key Remote intercept.
    thru.drop_control_cc = Some(64);
    thru.key_remote_range = Some((24, 36));
    let (ev_d, _, act_d) = thru.process_incoming(&IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN,
        bytes: vec![0xB0, 64, 127],
    });
    assert!(ev_d.is_none());
    assert_eq!(act_d, Some(ControlAction::DropControl { value: 127 }));
    let (ev_k, _, act_k) = thru.process_incoming(&IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN,
        bytes: vec![0x90, 30, 90],
    });
    assert!(ev_k.is_none());
    assert_eq!(act_k, Some(ControlAction::KeyRemote { note: 30 }));
}

#[test]
fn accepted_sysex_updates_the_second_input_byte_per_port_before_transform() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let mut rx = LiveThruProcessor::from_image_and_track(&img, slot);
    for cfg in &mut rx.input_handling.ports {
        cfg.filter_mask = 0;
    }
    let send = |rx: &mut LiveThruProcessor, input_port, bytes| {
        rx.process_incoming(&IncomingMidi { input_port, bytes, tick: TICK_ORIGIN }).0
    };
    for n in 2..=148 {
        let payload: Vec<u8> = (0..n).map(|i| (i % 127) as u8).collect();
        let mut frame = vec![0xf0];
        frame.extend_from_slice(&payload);
        frame.push(0xf7);
        let event = send(&mut rx, 1, frame.clone()).unwrap();
        assert_eq!(unpack_event_to_midi(&event).unwrap(), frame);
        let index = if n < 4 { 1 } else { 3 + (n - 4) / 6 * 6 };
        for status in [0xc5, 0xd3] {
            assert_eq!(send(&mut rx, 1, vec![status, 77]).unwrap().data2(), payload[index]);
        }
    }
    send(&mut rx, 0, vec![0xe0, 0, 81]);
    rx.input_handling.ports[0].filter_mask = 0x88;
    assert!(send(&mut rx, 0, vec![0xf0, 125, 2, 3, 4, 0xf7]).is_none());
    assert!(send(&mut rx, 0, vec![0xb0, 1, 3]).is_none());
    assert_eq!(send(&mut rx, 0, vec![0xc2, 65]).unwrap().data2(), 81);
}

#[test]
fn optional_321_thinning_uses_strict_file_tick_windows_only_on_the_new_take() {
    for hi in [false, true] {
        let mut img = new_song();
        if hi {
            assert!(son_parser::options::set_hi_res_1536(&mut img, true));
        }
        let slot = track_slot(1, 0);
        img.create_track(slot);
        for (status, width) in [(10, 23), (11, 15), (12, 95), (13, 23), (14, 7)] {
            let tick = TICK_ORIGIN + 192;
            let event = |offset: u32, channel: u8, num: u8| {
                Event::new(status, num, tick + offset, 66, channel, 0x10)
            };
            for (difference, removed) in [(width - 1, 1), (width, 0), (width + 1, 0)] {
                let mut take = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
                take.thin_events = true;
                take.slot1_events = vec![
                    event(0, 0, 20),
                    event(1, 1, 20),
                    event(difference, 0, if status < 12 { 20 } else { 41 }),
                ];
                let r = take.commit(&mut img);
                assert_eq!(r.thinned_events, removed, "status {status}, gap {difference}");
                assert_eq!(r.recorded_events, 3 - removed);
                assert_eq!(img.track(slot).unwrap().events.len(), 3 - removed);
            }
        }
    }
}

#[test]
fn receive_padding_affects_the_321_scan_but_never_leaks_to_saved_sysex() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    for (second, removed) in [(73, 1), (64, 0)] {
        let mut take = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
        take.thin_events = true;
        let tick = TICK_ORIGIN + 47;
        let frame = [0xf0, 125, second, 86, 0xf7];
        let packet = pack_midi_to_event(&frame, tick + 32).unwrap();
        take.slot1_events = vec![
            Event::new(12, 31, tick, 66, 5, 0x10),
            packet.clone(),
            Event::new(12, 32, tick + 64, second, 5, 0x10),
        ];
        assert_eq!(take.commit(&mut img).thinned_events, removed);
        let saved = &img.track(slot).unwrap().events[1 - removed];
        assert_eq!(saved.ext, packet.ext);
        assert_eq!(unpack_event_to_midi(saved).unwrap(), frame);
    }
}

#[test]
fn record_fresh_overdub_punch_autodrop_cycle_and_undo_toggle() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    img.track_mut(slot).unwrap().header[0x16..0x1E].copy_from_slice(b"LeadSyn ");
    img.track_mut(slot).unwrap().events.extend([
        Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10),
        Event::new(9, 60, TICK_ORIGIN + 384, 0, 0, 0x10),
        Event::new(9, 64, TICK_ORIGIN + 768, 100, 0, 0x10),
        Event::new(9, 64, TICK_ORIGIN + 1152, 0, 0, 0x10),
    ]);
    let orig_bytes = img.to_bytes();

    // 1. Fresh Record with Bar-1 anticipation snap (`BAR1_SNAP_MIN_TICK` -> `TICK_ORIGIN`):
    let mut thru = LiveThruProcessor::from_image_and_track(&img, slot);
    let mut sess = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
    let r1 = sess.ingest_midi(&IncomingMidi { input_port: 0, tick: BAR1_SNAP_MIN_TICK, bytes: vec![0x90, 72, 110] }, &mut thru);
    assert!(r1.recordable);
    sess.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 192, bytes: vec![0x90, 72, 0] }, &mut thru);
    let res = sess.commit(&mut img);
    assert!(res.undo_saved);
    assert_eq!(res.total_track_events, 2);
    // Snapped to Bar 1 (`TICK_ORIGIN`), custom name preserved (`C:0x2d7dc`), round-trips valid .SON!
    let t = img.track(slot).unwrap();
    assert_eq!(t.events[0].position(), TICK_ORIGIN);
    assert_eq!(&t.header[0x16..0x1E], b"LeadSyn ");
    assert!(SonImage::parse(&img.to_bytes()).is_ok());

    // Undo toggle restores exact original track (`N:0x17086`), second toggle redoes!
    assert_eq!(undo_toggle(&mut img), Some(slot));
    assert_eq!(img.track(slot).unwrap().events.len(), 4);
    assert_eq!(undo_toggle(&mut img), Some(slot));
    assert_eq!(img.track(slot).unwrap().events.len(), 2);

    // 2. Overdub merges new note with existing track & saves pre-overdub in Slot 2.
    let mut sess_od = RecordSession::start(&img, RecordMode::Overdub, slot);
    sess_od.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 384, bytes: vec![0x90, 76, 95] }, &mut thru);
    sess_od.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 576, bytes: vec![0x90, 76, 0] }, &mut thru);
    let res_od = sess_od.commit(&mut img);
    assert_eq!(res_od.total_track_events, 4);

    // 3. PunchReplace: held playback note clipped at punch-in (`N:0x145ca(1)`),
    // old events inside [punch_in, punch_out) erased, held live note closed at punch-out (`N:0x145ca(0)`).
    img = SonImage::parse(&orig_bytes).unwrap();
    let mut sess_p = RecordSession::start(&img, RecordMode::PunchReplace, slot);
    assert!(!sess_p.punch_active);
    // Input before punch-in is NOT recorded!
    let pre = sess_p.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 10, bytes: vec![0x90, 50, 90] }, &mut thru);
    assert!(!pre.recordable);
    // Track is currently sounding pitch 60 (started at bar 1); punch in at tick +200!
    sess_p.note_playback_state(true, 60, 0);
    let in_offs = sess_p.on_punch_in(TICK_ORIGIN + 200);
    assert_eq!(in_offs.len(), 1);
    assert_eq!(in_offs[0].bytes, vec![0x90, 60, 0]);
    // Play a live note 67 at tick +300 and hold it across punch-out at tick +900!
    sess_p.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 300, bytes: vec![0x90, 67, 105] }, &mut thru);
    let out_offs = sess_p.on_punch_out(TICK_ORIGIN + 900);
    assert_eq!(out_offs.len(), 1);
    assert_eq!(out_offs[0].bytes, vec![0x90, 67, 0]);
    let res_p = sess_p.commit(&mut img);
    // Original events at +0 (60 ON) and +1152 (64 OFF) remain; +384 and +768 were erased;
    // synthetic NoteOff for 60 at +200, new 67 ON at +300, synthetic 67 OFF at +900 added!
    assert_eq!(res_p.total_track_events, 5);
    let evs = &img.track(slot).unwrap().events;
    assert_eq!(evs[0].position(), TICK_ORIGIN); // 60 ON
    assert_eq!(evs[1].position(), TICK_ORIGIN + 200); // synthetic 60 OFF
    assert_eq!(evs[2].position(), TICK_ORIGIN + 300); // 67 ON
    assert_eq!(evs[3].position(), TICK_ORIGIN + 900); // synthetic 67 OFF
    assert_eq!(evs[4].position(), TICK_ORIGIN + 1152); // 64 OFF

    // 4. Record start tick with Count-In (`C:0x17ad4`) & Loop marker refresh.
    set_track_loop(&mut img, slot, 4);
    img.set_param_u16(0x022, 768); // 1 bar count-in
    assert_eq!(record_start_tick(&img, true, false, TICK_ORIGIN), TICK_ORIGIN - 768);
    assert_eq!(record_start_tick(&img, false, false, TICK_ORIGIN), TICK_ORIGIN);
}

#[test]
fn step_input_advance_chords_and_rests_match_creator_rsc() {
    // Exact `FUN_0001d1ba` (`C:0x1d1ba`) straight, triplet, 1/1536, and fallback cases:
    assert_eq!(step_advance(23, 48, false), 24);   // 1/32
    assert_eq!(step_advance(47, 48, false), 48);   // 1/16
    assert_eq!(step_advance(95, 48, false), 96);   // 1/8
    assert_eq!(step_advance(191, 48, false), 192); // 1/4
    assert_eq!(step_advance(31, 48, false), 32);   // 1/16T (3*32 >= 2*48)
    assert_eq!(step_advance(15, 48, false), 17);   // 1/32T with 1/16 grid: 3*16 < 2*48 -> 17 (`C:0x1d224`!)
    assert_eq!(step_advance(143, 48, false), 144); // dotted 1/8 fallback
    assert_eq!(step_advance(20, 48, false), 48);   // staccato 1/16 -> full 48 step
    assert_eq!(step_advance(48, 48, false), 96);   // exact 48 triggers >= -> 96
    assert_eq!(step_advance(46, 48, true), 48);    // 1/1536 mode adds +1 -> 47 -> 48!

    // Chord entry, authentic NoteOff counter reset, and TAB rest accumulation:
    let mut img = new_song();
    let slot = track_slot(1, 0);
    let mut st = StepInputState::from_image(&img);
    st.active = true;
    st.set_step_duration(96, 100); // eighth note (gate = 95)

    // Hold C4 + E4 + G4 simultaneously -> all 3 land on Bar 1 (`TICK_ORIGIN`).
    assert_eq!(st.on_midi_event(&mut img, slot, 0x90, 60, 100), Some(TICK_ORIGIN));
    assert_eq!(st.on_midi_event(&mut img, slot, 0x90, 64, 100), Some(TICK_ORIGIN));
    assert_eq!(st.on_midi_event(&mut img, slot, 0x90, 67, 100), Some(TICK_ORIGIN));
    // Releasing ANY single key resets held_chord_count to 0 (`C:0x1d382`).
    assert_eq!(st.on_midi_event(&mut img, slot, 0x80, 60, 0), None);
    assert_eq!(st.held_chord_count, 0);

    // Insert one TAB rest (+96 ticks), then play C5 -> lands at TICK_ORIGIN + 96 (prev) + 96 (rest) = +192!
    assert_eq!(st.insert_rest(), 96);
    assert_eq!(st.on_midi_event(&mut img, slot, 0x90, 72, 110), Some(TICK_ORIGIN + 192));
    assert_eq!(img.track(slot).unwrap().events.len(), 8); // 4 NoteOns + 4 NoteOffs
    // Resulting .SON round-trips cleanly.
    assert!(SonImage::parse(&img.to_bytes()).is_ok());
}

#[test]
fn loop7_judge_regression_cases() {
    use son_parser::options::set_hi_res_1536;
    use son_parser::record::display_grid_ticks;

    // 1. SysEx: drop 0-/1-byte payloads (`N:0x17e9a`), preserve 2-byte `[0xF0, 0x41, 0x00, 0xF7]`,
    //    set `ext[3] |= 0x80` on final ext record (`N:0x18b9c`), and mask `& 0x7F` on unpack (`N:0x14904`).
    assert!(pack_midi_to_event(&[0xF0, 0xF7], TICK_ORIGIN).is_none());
    assert!(pack_midi_to_event(&[0xF0, 0x41, 0xF7], TICK_ORIGIN).is_none());
    let sx2 = pack_midi_to_event(&[0xF0, 0x41, 0x00, 0xF7], TICK_ORIGIN).unwrap();
    assert_eq!(unpack_event_to_midi(&sx2).unwrap(), vec![0xF0, 0x41, 0x00, 0xF7]);
    let sx_long = vec![0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x00, 0x7F, 0x00, 0x41, 0x01, 0x02, 0x03, 0x04, 0xF7];
    let ev_sx = pack_midi_to_event(&sx_long, TICK_ORIGIN).unwrap();
    assert_eq!(ev_sx.ext[0][3] & 0x80, 0);
    assert_ne!(ev_sx.ext[1][3] & 0x80, 0); // final ext record has bit 7 set on byte 3!
    let unpacked = unpack_event_to_midi(&ev_sx).unwrap();
    assert_eq!(unpacked, sx_long);
    assert!(unpacked[1..unpacked.len() - 1].iter().all(|&b| b < 0x80));

    // 2. `RecordSession::commit` loop marker uses `BEAT_LEN[hdr 0x1E] * scale` (`C:0x2fb70`):
    //    6/8 + 1/1536 + loop_beats = 6 -> P_FLAG 0 at TICK_ORIGIN + 6 * 96 * 2 = 0x2280!
    let mut img68 = new_song();
    img68.set_time_signature(6, 8);
    assert!(set_hi_res_1536(&mut img68, true));
    let slot = track_slot(1, 0);
    img68.create_track(slot);
    img68.track_mut(slot).unwrap().header[0x12..0x14].copy_from_slice(&6u16.to_be_bytes());
    let mut thru = LiveThruProcessor::from_image_and_track(&img68, slot);
    let mut sess = RecordSession::start(&img68, RecordMode::FreshOrReplace, slot);
    sess.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN, bytes: vec![0x90, 60, 100] }, &mut thru);
    sess.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN + 192, bytes: vec![0x90, 60, 0] }, &mut thru);
    sess.commit(&mut img68);
    let loop_ev = img68.track(slot).unwrap().events.iter().find(|e| e.status() == 4 && e.data1() == 0).unwrap();
    assert_eq!(loop_ev.position(), TICK_ORIGIN + 6 * 96 * 2); // 0x2280 exact match to live 3.21!

    // 3. `display_grid_ticks`: indices 10..=11 stay 1 in `1/1536` mode (`C:0x15934..0x1594e`)!
    img68.set_param_u16(0x020, 10);
    assert_eq!(display_grid_ticks(&img68), 1);
    let st10 = StepInputState::from_image(&img68);
    assert_eq!(st10.display_grid, 1);
    assert_eq!(step_advance(21, st10.display_grid, true), 23); // live 3.21 returned 0x17 (23)!

    // 4. `locate_chase`: odd target_view_tick in 1/768, exact loop boundary `while d2_rel > pos`,
    //    `P_USER 3/4` with `data2 == 0` is no-op, and no overflow on `u32::MAX`.
    let mut img = new_song();
    img.params[P_OPTION_FLAGS] |= 0x60;
    let s = track_slot(1, 0);
    img.create_track(s);
    {
        let t = img.track_mut(s).unwrap();
        t.header[0x03] = 1;
        t.events.push(Event::new(0xC, 11, TICK_ORIGIN - 10, 0, 0, 0x10)); // lead-in PC
        t.events.push(Event::new(0xC, 22, TICK_ORIGIN + 100, 0, 0, 0x10)); // in-loop PC at tick 100
        t.events.push(Event::new(0x7, 3, TICK_ORIGIN + 10, 0, 0, 0x10)); // P_USER 3 d2=0 -> no-op!
        t.events.push(Event::new(0x4, 0, TICK_ORIGIN + 768, 0, 0, 0)); // loop at 1 bar
    }
    // Odd target 101 in 1/768 MUST chase tick 100 (`22`)!
    let r_odd = locate_chase(&img, 101, false, 1, false);
    assert_eq!(r_odd.events.len(), 1);
    assert_eq!(r_odd.events[0].bytes, vec![0xC0, 22]);
    assert_eq!(r_odd.chain_mutes[0], 0); // P_USER 3 with data2==0 did NOT mute Track 1!
    // Exact loop multiple (2 * 768 = 1536): `while d2_rel > pos` keeps d2_rel == TICK_ORIGIN + 768 -> chases PC 22!
    let r_exact = locate_chase(&img, 2 * 768, false, 1, false);
    assert_eq!(r_exact.events[0].bytes, vec![0xC0, 22]);
    // Overflow safety on huge target tick:
    let _ = locate_chase(&img, u32::MAX, false, 1, false);

    // 5. `Pattern 0` STOP halts arrangement emission completely (post-STOP rows not emitted).
    if let Some(arr) = img.track_mut(SLOT_ARRANGE) {
        arr.events.clear();
    }
    arrange_insert(&mut img, &ArrangeEntry {
        pattern: 1, position: TICK_ORIGIN, transpose: 0, chain: 0, upbeat: TICK_ORIGIN,
        mute_mask: 0, mute_mask_hi: 0x80D2, name: "Start".into(), event_index: 0,
    });
    arrange_insert(&mut img, &ArrangeEntry {
        pattern: 0, position: TICK_ORIGIN + 768, transpose: 0, chain: 0, upbeat: TICK_ORIGIN,
        mute_mask: 0, mute_mask_hi: 0x80D2, name: "STOP".into(), event_index: 0,
    });
    arrange_insert(&mut img, &ArrangeEntry {
        pattern: 1, position: TICK_ORIGIN + 1536, transpose: 0, chain: 1, upbeat: TICK_ORIGIN,
        mute_mask: 0, mute_mask_hi: 0x80D2, name: "After".into(), event_index: 0,
    });
    let song_stop = build_song_data(&img);
    assert_eq!(song_stop.arrangement.len(), 1);
    assert_eq!(song_stop.arrangement[0].length_ticks, 768);

    // 6. `RecordSession::commit` on `SLOT_EMPTY (0)` does not panic; 0-event PunchReplace leaves Undo untouched.
    let mut sess_empty = RecordSession::start(&img, RecordMode::FreshOrReplace, SLOT_EMPTY);
    sess_empty.ingest_midi(&IncomingMidi { input_port: 0, tick: TICK_ORIGIN, bytes: vec![0x90, 60, 100] }, &mut thru);
    let r_empty = sess_empty.commit(&mut img);
    assert_eq!(r_empty.recorded_events, 0);

    let mut sess_p0 = RecordSession::start(&img, RecordMode::PunchReplace, s);
    sess_p0.on_punch_in(TICK_ORIGIN + 50);
    sess_p0.on_punch_out(TICK_ORIGIN + 150);
    let prev_undo = img.param_u16(0x024);
    let r_p0 = sess_p0.commit(&mut img);
    assert!(!r_p0.undo_saved);
    assert_eq!(img.param_u16(0x024), prev_undo);

    // 7. `P_LEVEL` LSB comes from `lead[5] & 1` (NOT `lead[4] & 1` quant bit!), and `P_FLAG` bit 0
    //    sets flag bit 0 without suppressing flush (`N:0x114fe`, `N:0x11548..0x115b6`).
    let mut img_rmg = new_song();
    let sr = track_slot(1, 0);
    img_rmg.create_track(sr);
    {
        let t = img_rmg.track_mut(sr).unwrap();
        // P_LEVEL idx=1, data2=64 (0x40), ch=0 (lead[5]&1 == 0), quant=0x10 (lead[4]&1 == 1!)
        t.events.push(Event::new(6, 1, TICK_ORIGIN, 64, 0, 0x10));
        // P_FLAG idx=2, bit_num=0, bit_val=1 (lead[5]&1 == 1) -> dirty (bit 1 == 0), MUST still flush!
        t.events.push(Event::new(4, 2, TICK_ORIGIN, 0, 1, 0x10));
    }
    let ch_rmg = locate_chase(&img_rmg, 100, false, 1, false);
    // Flushed descending: idx 2 first (ch=1, b1=0, b2=0), then idx 1 (ch=0, b1=0 [NOT 0x40!], b2=64).
    assert_eq!(ch_rmg.events.len(), 2);
    assert_eq!(ch_rmg.events[0].bytes, vec![0xE1, 0x00, 0x00]);
    assert_eq!(ch_rmg.events[1].bytes, vec![0xE0, 0x00, 64]);
}

#[test]
fn cycle_tags_the_take_by_pass_without_changing_monitoring_or_original_channels() {
    for channel in [0, 1, 7] {
        let mut img = new_song();
        let slot = track_slot(1, 0);
        img.create_track(slot);
        img.track_mut(slot).unwrap().header[3] = channel;
        img.set_param_u8(P_SYSEX_THRU, 255);
        img.set_param_u8(P_CYCLE, 1);
        img.set_param_u32(P_RIGHT_LOCATOR, TICK_ORIGIN + 367);
        let mut session = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
        let mut thru = LiveThruProcessor::from_image_and_track(&img, slot);
        let monitor = if channel == 0 { 9 } else { channel - 1 };
        for pass in 0..18 {
            let mut msg = IncomingMidi {
                input_port: 0,
                tick: TICK_ORIGIN + pass * 5,
                bytes: vec![0xb9, 7, 80],
            };
            let r = session.ingest_midi(&msg, &mut thru);
            assert_eq!(r.thru.unwrap().bytes, [0xb0 | monitor, 7, 80]);
            msg.bytes = vec![0x99, 64, 95];
            let r = session.ingest_midi(&msg, &mut thru);
            assert_eq!(r.thru.unwrap().bytes, [0x90 | monitor, 64, 95]);
            let (_, offs) = session.on_cycle_wrap(&img);
            assert_eq!(offs[0].bytes, [0x90 | monitor, 64, 0]);
            let expected = if channel == 0 { 9 } else { pass as u8 & 15 };
            let end = session.slot1_events.len();
            for e in &session.slot1_events[end - 3..] {
                assert_eq!(e.channel(), expected);
            }
            assert_eq!(session.slot1_events[end - 1].position(), TICK_ORIGIN + 367);
        }
    }
}

#[test]
fn step_entry_preserves_existing_header_and_events_across_chords_and_undo() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let t = img.track_mut(slot).unwrap();
    t.set_name("STEPS");
    for (time, key, velocity) in [(0, 70, 91), (16, 70, 0), (32, 41, 72), (55, 41, 0)] {
        t.events.push(Event::new(9, key, TICK_ORIGIN + time, velocity, 0, 16));
    }
    let original = t.clone();
    let mut st = StepInputState::from_image(&img);
    st.arm(&img, slot, 0, "").unwrap();
    st.set_step_duration(16, 100);
    for key in [67, 60, 64] {
        assert_eq!(st.insert(&mut img, slot, 0x92, key, 98), Ok(Some(TICK_ORIGIN)));
    }
    let written = SonImage::parse(&img.to_bytes()).unwrap();
    let track = written.track(slot).unwrap();
    assert_eq!(track.header, original.header);
    assert_eq!(track.events.len(), 10);
    for e in &original.events {
        assert!(track.events.contains(e));
    }
    assert_eq!(undo_toggle(&mut img), Some(slot));
    assert_eq!(img.track(slot), Some(&original));
    let before = img.to_bytes();
    assert!(st.insert(&mut img, slot, 0x92, 70, 92).is_err());
    assert_eq!(img.to_bytes(), before);
}

#[test]
fn step_project_cannot_corrupt_slot_zero_or_overflow_the_event_field() {
    let mut img = new_song();
    let mut st = StepInputState::from_image(&img);
    let before = img.to_bytes();
    assert!(st.arm(&img, SLOT_EMPTY, 0, "").is_err());
    let slot = track_slot(1, 1);
    st.arm(&img, slot, -(TICK_ORIGIN as i32), "").unwrap();
    st.set_step_duration(96, 100);
    assert_eq!(st.project(0x90, 100), Ok(Some((0, 95))));
    st.arm(&img, slot, (son_parser::record::MAX_EVENT_TICK - TICK_ORIGIN - 2) as i32, "").unwrap();
    st.set_step_duration(u32::MAX, 85);
    let frozen = st.clone();
    assert!(st.insert(&mut img, slot, 0x90, 64, 88).is_err());
    assert_eq!(st, frozen);
    assert_eq!(img.to_bytes(), before);
}

// The two 3.21 captures wrap_1_4_0_1 and wrap_1_4_0_5 have identical
// incoming timestamps and audible passes, but different saved takes.
#[test]
fn cycle_quantizes_at_stop_when_the_display_missed_the_rewind() {
    use son_parser::quantize::QuantizeMode;

    for (mode, expected) in [
        (QuantizeMode::MusicalII, [192, 254, 318, 384, 446]),
        (QuantizeMode::All, [192, 240, 336, 336, 432]),
    ] {
        let mut img = new_song();
        let slot = track_slot(1, 0);
        img.create_track(slot);
        img.track_mut(slot).unwrap().header[4] = 4;
        let old = img.track(slot).unwrap().clone();
        let mut take = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
        take.arrange_mode = false;
        take.cycle = true;
        take.quantize_mode = mode;
        let start = TICK_ORIGIN;
        take.slot1_events = vec![
            Event::new(9, 61, start + 170, 91, 8, 16),
            Event::new(8, 61, start + 232, 67, 8, 16),
            Event::new(11, 7, start + 318, 20, 8, 16),
            Event::new(9, 62, start + 359, 91, 11, 16),
            Event::new(8, 62, start + 421, 67, 11, 16),
        ];
        let before = take.slot1_events.clone();
        for _ in 0..2 {
            let pass = take.preview(&img, start, start + 576).unwrap();
            assert_eq!(pass.events.iter().map(|e| e.tick()).collect::<Vec<_>>(), [170, 232, 318, 359, 421]);
            take.on_cycle_wrap(&img);
            assert_eq!(take.slot1_events, before);
        }
        take.commit(&mut img);
        let events = &img.track(slot).unwrap().events;
        assert_eq!(events.iter().map(|e| e.position() - start).collect::<Vec<_>>(), expected);
        assert_eq!(img.track(SLOT_UNDO), Some(&old));
    }
}

#[test]
fn recording_a_short_pair_uses_the_new_grid_minimum_even_on_a_quantized_track() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    img.track_mut(slot).unwrap().header[4] = 4;
    let mut take = RecordSession::start(&img, RecordMode::FreshOrReplace, slot);
    take.arrange_mode = false;
    take.cycle = false;
    take.slot1_events = vec![
        Event::new(9, 65, TICK_ORIGIN + 171, 91, 8, 16),
        Event::new(8, 65, TICK_ORIGIN + 171, 50, 8, 16),
    ];
    take.commit(&mut img);
    let events = &img.track(slot).unwrap().events;
    assert_eq!(events[0].position() - TICK_ORIGIN, 192);
    assert_eq!(events[1].position() - TICK_ORIGIN, 193);
}

#[test]
fn a_visible_cycle_rewind_processes_only_the_incoming_layer() {
    use son_parser::record::CycleUpdate::{None, Relocate, Retime};

    for (grid, expected) in [(4, Retime), (11, Relocate), (10, None)] {
        let mut img = new_song();
        let slot = track_slot(1, 0);
        img.create_track(slot);
        img.track_mut(slot).unwrap().header[4] = grid;
        let before = img.clone();
        let mut take = RecordSession::start(&img, RecordMode::Overdub, slot);
        take.arrange_mode = false;
        take.cycle = true;
        let start = TICK_ORIGIN;
        take.slot1_events = vec![
            Event::new(9, 61, start + 135, 91, 8, 16),
            Event::new(8, 61, start + 197, 67, 8, 16),
        ];
        let original = take.slot1_events.clone();
        assert_eq!(take.observe_position(&mut img, start + 150), None);
        take.on_cycle_wrap(&img);
        assert_eq!(take.observe_position(&mut img, start + 480), None);
        assert_eq!(take.slot1_events, original);
        take.on_cycle_wrap(&img);
        assert_eq!(take.observe_position(&mut img, start + 250), expected);
        assert_eq!(take.observe_position(&mut img, start + 250), None);
        assert!(img == before);
        if grid == 4 {
            assert_eq!(take.slot1_events[0].position() - start, 144);
            assert_eq!(take.slot1_events[1].position() - start, 206);
        }
    }
}
