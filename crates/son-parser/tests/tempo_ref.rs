//! Loop 8 integration tests: Slot 5 (`SLOT_REF`), `.REF` save/load + legacy
//! 32B header upgrade + Undo, 68k SMPTE <-> Tick math, Sync Reference ops,
//! Smooth/Thin/Resample, Tempo Transform, Tempo Interpreter / Tap Tempo, and
//! Human Touch (`P_USER 21..=24`).

use son_parser::file_ops::new_song;
use son_parser::image::*;
use son_parser::options::SmpteFps;
use son_parser::tempo::*;

#[test]
fn tempo_and_human_touch_event_codecs_roundtrip() {
    // 12-byte SMPTE anchor P_USER 1
    let e1 = TempoEvent {
        tick: TICK_ORIGIN + 192,
        tempo_10000: 123_4567, // 123.4567 BPM
        smpte_subframes: Some(DEFAULT_SMPTE_START + 1000),
        legacy_6byte: false,
        quant: 0x10,
    };
    assert_eq!(decode_tempo_event(&encode_tempo_event(&e1)), Some(e1));

    // 12-byte Tempo-only (`0xC0`) P_USER 1
    let e2 = TempoEvent {
        tick: TICK_ORIGIN + 384,
        tempo_10000: 98_7654,
        smpte_subframes: None,
        legacy_6byte: false,
        quant: 0x10,
    };
    let enc2 = encode_tempo_event(&e2);
    assert_eq!(enc2.ext[0][0], 0xC0);
    assert_eq!(decode_tempo_event(&enc2), Some(e2));

    // Legacy 6-byte P_USER 1 (>127 BPM uses bit 3 of channel nibble!)
    let e3 = TempoEvent {
        tick: TICK_ORIGIN,
        tempo_10000: 145_0000,
        smpte_subframes: None,
        legacy_6byte: true,
        quant: 0x10,
    };
    let enc3 = encode_tempo_event(&e3);
    assert!(enc3.ext.is_empty());
    assert_eq!(enc3.channel() & 8, 8);
    assert_eq!(decode_tempo_event(&enc3), Some(e3));

    // P_USER 2 Relative Tempo (-128..=+127)
    for off in [-128i16, -25, 0, 1, 64, 127] {
        let rel = RelativeTempoEvent { tick: TICK_ORIGIN + 48, bpm_offset: off };
        assert_eq!(decode_relative_tempo_event(&encode_relative_tempo_event(&rel)), Some(rel));
    }

    // Human Touch P_USER 21..=24
    for (kind, d2) in [
        (HumanTouchKind::Click, 5),
        (HumanTouchKind::GateHigh, 3),
        (HumanTouchKind::GateLow, 7),
        (HumanTouchKind::Strobe4Phase, 0x2B),
    ] {
        let ht = HumanTouchEvent { tick: TICK_ORIGIN + 96, kind, data2: d2 };
        assert_eq!(decode_human_touch_event(&encode_human_touch_event(&ht)), Some(ht));
    }
}

#[test]
fn ref_create_save_load_legacy_upgrade_smpte_and_ops() {
    let mut img = new_song();
    // Create Fixed-Tempo Ref Track: 4 bars at 120.0000 BPM, 25 fps, starting 01:00:00:00.00
    let count = create_fixed_ref(
        &mut img,
        TICK_ORIGIN,
        TICK_ORIGIN + 4 * 768,
        1_200_000,
        DEFAULT_SMPTE_START,
        SmpteFps::Fps25,
    );
    assert_eq!(count, 17); // 16 quarter notes + endpoint inclusive

    let (hdr, evs) = read_ref_track(&img).unwrap();
    assert_eq!(hdr.name, "*created");
    assert_eq!(hdr.origin, RefOrigin::Fixed);
    assert_eq!(hdr.fps(), SmpteFps::Fps25);
    // At 120 BPM & 25 fps (2000 subframes/sec): 1 quarter note = 0.5 sec = 1000 subframes!
    assert_eq!(evs[0].smpte_subframes, Some(DEFAULT_SMPTE_START));
    assert_eq!(evs[1].smpte_subframes, Some(DEFAULT_SMPTE_START + 1000));
    assert_eq!(evs[4].smpte_subframes, Some(DEFAULT_SMPTE_START + 4000));

    // Exact Tick <-> SMPTE round-trip (`C:0x39b48` & `C:0x3d312`)
    let sf_half_beat = tick_to_smpte(&img, TICK_ORIGIN + 96).unwrap();
    assert_eq!(sf_half_beat, DEFAULT_SMPTE_START + 500);
    assert_eq!(smpte_to_tick(&img, sf_half_beat, false), Some(TICK_ORIGIN + 96));

    // Save `.REF` and reload into a fresh song (verifying Undo Slot 2 & byte-identical round-trip).
    let ref_bytes = save_ref(&img).unwrap();
    let mut img2 = new_song();
    let loaded_hdr = load_ref(&mut img2, &ref_bytes).unwrap();
    assert_eq!(loaded_hdr.name, "*created");
    assert_eq!(save_ref(&img2).unwrap(), ref_bytes);
    assert!(SonImage::parse(&img2.to_bytes()).is_ok());

    // Legacy 32-byte `.REF` header (`hdr[0x02] == 0x20`) upgrades cleanly to 44 bytes (`C:0x18a5e`).
    let mut legacy = Vec::new();
    let mut h32 = [0u8; 32];
    h32[0x02] = 0x20;
    h32[0x05] = 2; // 30 drop
    h32[0x16..0x1E].copy_from_slice(b"LegacyRf");
    legacy.extend_from_slice(&h32);
    legacy.extend_from_slice(&ref_bytes[TRACK_HEADER_LEN..]);
    let mut img3 = new_song();
    let lhdr = load_ref(&mut img3, &legacy).unwrap();
    assert_eq!(lhdr.name, "LegacyRf");
    assert_eq!(lhdr.fps(), SmpteFps::Fps30Drop);
    assert_eq!(img3.track(SLOT_REF).unwrap().header[0x02], 0x2C);

    // Shift SMPTE, Shift Ticks, Overwrite Fixed, and Delete to Undo (`N:0x1505c`)
    assert!(shift_ref_smpte(&mut img, 2000));
    assert_eq!(read_ref_track(&img).unwrap().1[0].smpte_subframes, Some(DEFAULT_SMPTE_START + 2000));
    assert!(shift_ref_ticks(&mut img, 192));
    assert_eq!(read_ref_track(&img).unwrap().1[0].tick, TICK_ORIGIN + 192);
    assert!(overwrite_fixed_ref(&mut img, TICK_ORIGIN, DEFAULT_SMPTE_START, 1_500_000));
    assert_eq!(read_ref_track(&img).unwrap().1[0].tempo_10000, 1_500_000);
    assert!(delete_ref_track(&mut img));
    assert!(read_ref_track(&img).is_none());
    assert_eq!(img.param_u16(0x024), SLOT_REF);
    assert!(img.track(SLOT_UNDO).is_some());
}

#[test]
fn copy_track_tempo_smooth_transform_and_tap_interpreter() {
    let mut img = new_song();
    // Put two tempo events on Pattern 1 Track 0 (120 BPM at Bar 1, 60 BPM at Bar 2).
    let slot = track_slot(1, 0);
    img.create_track(slot);
    img.track_mut(slot).unwrap().events.extend([
        encode_tempo_event(&TempoEvent {
            tick: TICK_ORIGIN,
            tempo_10000: 1_200_000,
            smpte_subframes: None,
            legacy_6byte: false,
            quant: 0x10,
        }),
        encode_tempo_event(&TempoEvent {
            tick: TICK_ORIGIN + 768,
            tempo_10000: 600_000,
            smpte_subframes: None,
            legacy_6byte: false,
            quant: 0x10,
        }),
    ]);

    // Copy Track Tempo -> Slot 5 (`C:0x3ce14(copy!=0)`):
    let n = copy_track_tempo_to_ref(
        &mut img,
        slot,
        TICK_ORIGIN,
        TICK_ORIGIN + 2 * 768,
        1_200_000,
        DEFAULT_SMPTE_START,
        SmpteFps::Fps25,
    );
    assert_eq!(n, 9);
    let (hdr, evs) = read_ref_track(&img).unwrap();
    assert_eq!(hdr.origin, RefOrigin::Variable);
    // Bar 1 (4 quarters @ 120 BPM) = +4000 sf; Bar 2 (4 quarters @ 60 BPM) = +8000 sf -> total +12000 sf!
    assert_eq!(evs[4].smpte_subframes, Some(DEFAULT_SMPTE_START + 4000));
    assert_eq!(evs[8].smpte_subframes, Some(DEFAULT_SMPTE_START + 12_000));

    // Transform `P_USER 1` events (`C:0x33040`): Scale 50% (60 BPM -> 30 BPM) and LinearRamp.
    let changed = transform_tempo_events(
        &mut img,
        slot,
        TICK_ORIGIN,
        TICK_ORIGIN + 768,
        TempoTransformOp::ScalePercent { factor_10000: 5_000 },
    );
    assert_eq!(changed, 2);
    let t_evs: Vec<TempoEvent> = img.track(slot).unwrap().events.iter().filter_map(decode_tempo_event).collect();
    assert_eq!(t_evs[0].tempo_10000, 600_000);
    assert_eq!(t_evs[1].tempo_10000, 300_000);

    // Smooth & Rebuild noisy recorded Slot 5 (`C:0x3d0a6`):
    {
        let r = img.track_mut(SLOT_REF).unwrap();
        r.events.clear();
        // Alternating slight jitter around 120 BPM every 16th note (48 ticks, ~250 sf/step)
        let mut sf = DEFAULT_SMPTE_START;
        for step in 0..=16u32 {
            r.events.push(encode_tempo_event(&TempoEvent {
                tick: TICK_ORIGIN + step * 48,
                tempo_10000: 1_200_000,
                smpte_subframes: Some(sf),
                legacy_6byte: false,
                quant: 0x10,
            }));
            sf += if step % 2 == 0 { 246 } else { 256 };
        }
    }
    let thinned = smooth_and_rebuild_ref(&mut img).unwrap();
    assert!(thinned > 0, "oscillating jitter points should be thinned");

    // Tempo Interpreter config round-trip in Slot 7 (`+0x1258`) + Sync Offset (`+0x1278`).
    let mut cfg = read_tempo_interpreter(&img).unwrap();
    cfg.active = true;
    cfg.apply_step_index(0, false); // 1/4 note = 192 ticks, window = 18, debounce = 12
    cfg.pre_tap_count = 4;
    cfg.response_shift = 2;
    cfg.max_step_bpm100 = 250;
    cfg.record_tempo = true;
    cfg.midi_trigger_channel = 9;
    assert!(write_tempo_interpreter(&mut img, &cfg));
    let read_back = read_tempo_interpreter(&img).unwrap();
    assert_eq!(read_back.to_raw(), cfg.to_raw());
    assert_eq!(read_back.to_raw()[0x05] & 0x80, 0x80); // active lives at +0x05 bit 7 (`N:0x1a02b`)
    assert_eq!(read_back.debounce_ticks, 12);
    assert_eq!((read_back.active, read_back.window_ticks, read_back.tap_step_ticks, read_back.pre_tap_count, read_back.response_shift, read_back.max_step_bpm100, read_back.record_tempo, read_back.midi_trigger_channel), (true, 18, 192, 4, 2, 250, true, 9));
    assert!(write_sync_offset(&mut img, 4000));
    assert_eq!(read_sync_offset(&img), Some(4000));

    // Exact 200 Hz Tap Tempo pre-tap measurement (`N:0x10e40`):
    // 4 taps spanning 400 ticks @ 200 Hz (2.00s = 0.50s/beat) -> 120.00 BPM (`12000`)!
    let mut tap = TempoInterpreterState::new(10_000);
    assert!(!tap.on_tap(&cfg, 1000, TICK_ORIGIN, 10_000, false).start_playback); // arm (4 left)
    assert!(!tap.on_tap(&cfg, 1100, TICK_ORIGIN, 10_000, false).start_playback); // 3 left
    assert!(!tap.on_tap(&cfg, 1200, TICK_ORIGIN, 10_000, false).start_playback); // 2 left
    assert!(!tap.on_tap(&cfg, 1300, TICK_ORIGIN, 10_000, false).start_playback); // 1 left
    let go = tap.on_tap(&cfg, 1400, TICK_ORIGIN, 10_000, false);
    assert!(go.start_playback);
    assert_eq!(go.bpm100, Some(12_004)); // D0=1 on the final pre-tap.
    // Playing tap 5 ticks early (within window=18) -> speeds up by `5 << 2 = 20` centi-BPM (`120.24 BPM`)!
    let adj = tap.on_tap(&cfg, 1500, TICK_ORIGIN + 192 - 5, 12_000, false);
    assert_eq!(adj.bpm100, Some(12_024));
    assert_eq!(adj.command_tick, Some(TICK_ORIGIN + 197));
}

#[test]
fn loop8_judge_regression_cases() {
    let mut img = new_song();
    create_fixed_ref(
        &mut img,
        TICK_ORIGIN,
        TICK_ORIGIN + 4 * 768,
        1_200_000,
        DEFAULT_SMPTE_START,
        SmpteFps::Fps25,
    );
    // 1. Slot 5 inherits Slot 0 header (`+0x03=1, +0x04=0x0A, +0x20=0x9C`) & `end_mark = 7F FF FF FF 00 00`.
    let s5 = img.track(SLOT_REF).unwrap();
    assert_eq!(s5.header[0x03], 0x01);
    assert_eq!(s5.header[0x04], 0x0A);
    assert_eq!(s5.header[0x20], 0x9C);
    assert_eq!(s5.end_mark, [0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]);

    // 2. `smpte_to_tick(snap_to_frame=true)` uses `+20` (`C:0x3d33a`), matching live 3.21 `C:0x3d312`!
    assert_eq!(smpte_to_tick(&img, 7_200_045, true), Some(0x1E00));
    assert_eq!(smpte_to_tick(&img, 7_200_065, true), Some(0x1E0F));

    // 3. `tick_to_smpte` enforces `dt <= 0x300` (`C:0x39b80`) and returns `Some(anchor_sf)` when `bpm100 == 0`.
    assert!(tick_to_smpte(&img, 0x2A00 + 0x300).is_some());
    assert_eq!(tick_to_smpte(&img, 0x2A00 + 0x301), None);

    // 4. `copy_track_tempo_to_ref`: skips pre-`start_tick` without altering `initial_tempo_10000`,
    //    processes source events past `end_tick`, and uses strict `cur_tick < end_tick` for trailing fill.
    let slot = track_slot(1, 0);
    img.create_track(slot);
    img.track_mut(slot).unwrap().events.extend([
        encode_tempo_event(&TempoEvent { tick: 0x1E00, tempo_10000: 1_000_000, smpte_subframes: None, legacy_6byte: false, quant: 0x10 }),
        encode_tempo_event(&TempoEvent { tick: 0x2100, tempo_10000: 600_000, smpte_subframes: None, legacy_6byte: false, quant: 0x10 }),
        encode_tempo_event(&TempoEvent { tick: 0x2700, tempo_10000: 900_000, smpte_subframes: None, legacy_6byte: false, quant: 0x10 }),
    ]);
    let n = copy_track_tempo_to_ref(&mut img, slot, 0x1F80, 0x2400, 1_200_000, DEFAULT_SMPTE_START, SmpteFps::Fps25);
    assert_eq!(n, 10); // 0x1F80..0x2640 matching live 3.21!
    let evs = read_ref_track(&img).unwrap().1;
    assert_eq!(evs[0].tick, 0x1F80);
    assert_eq!(evs[0].tempo_10000, 1_200_000); // pre-range 100 BPM was ignored!
    assert_eq!(evs.last().unwrap().tick, 0x2640);

    // 5. `TempoInterpreterConfig::default()` matches exact `N:0x1a026..0x1a045` bytes.
    let def_raw = TempoInterpreterConfig::default().to_raw();
    assert_eq!(def_raw[0x05], 0x9F);
    assert_eq!(def_raw[0x11], 0x01);
    assert_eq!(&def_raw[0x14..0x18], &[0x00, 0x00, 0x00, 0x0C]);

    // 6. `TempoInterpreterState::on_tap`: early-tap ignores dead zone outside `window_ticks`,
    //    doesn't destroy grid on dead-zone tap, preserves `27.00 BPM` (`2700`), and allows slow 1-tap start!
    let mut cfg = TempoInterpreterConfig {
        window_ticks: 18,
        tap_step_ticks: 192,
        response_shift: 1,
        max_step_bpm100: 200,
        ..Default::default()
    };
    let mut tap = TempoInterpreterState::new(2700);
    tap.playing = true;
    tap.prev_tap_tick = TICK_ORIGIN;
    tap.expected_tap_tick = TICK_ORIGIN + 192;
    // Dead-zone tap (cur = +96: late_err=96 > 18, early_rem=96 >= 18) -> ignored & grid preserved!
    let dz = tap.on_tap(&cfg, 1000, TICK_ORIGIN + 96, 12_000, false);
    assert_eq!(dz.bpm100, None);
    assert_eq!(tap.expected_tap_tick, TICK_ORIGIN + 192);
    // Early tap 4 ticks before grid at 27.00 BPM -> adjusts from 2700 (NOT jumped to 12000!).
    let low = tap.on_tap(&cfg, 1100, TICK_ORIGIN + 188, 12_000, false);
    assert_eq!(low.bpm100, Some(2708));
    // Pre-tap count == 1 at 30 BPM (dt = 400 > 350 @ 200 Hz) succeeds because final tap skips >350 timeout!
    cfg.pre_tap_count = 1;
    let mut tap1 = TempoInterpreterState::new(12_000);
    assert!(!tap1.on_tap(&cfg, 1000, TICK_ORIGIN, 12_000, false).start_playback);
    let go30 = tap1.on_tap(&cfg, 1400, TICK_ORIGIN, 12_000, false);
    assert!(go30.start_playback);
    assert_eq!(go30.bpm100, Some(3002));
}

#[test]
fn human_touch_timer_and_output_bus_are_independent_of_midi() {
    let mut cfg = TempoInterpreterConfig {
        active: false,
        debounce_ticks: 12,
        ctrl_flag: true,
        ..Default::default()
    };
    let mut state = AudioTriggers::default();
    assert_eq!(state.accept(&cfg, false, 100), 0);
    assert_eq!(state.accept(&cfg, true, u32::MAX - 8), 1);
    assert_eq!(state.accept(&cfg, true, 2), 0);
    assert_eq!(state.accept(&cfg, true, 12), 0);
    cfg.audio_trigger_always = true;
    assert_eq!(state.accept(&cfg, false, 24), 2);
    assert_eq!(state.accept(&cfg, true, 36), 3);
    cfg.raw[0x1b] = 0xff;
    let mut setup = TempoInterpreterConfig::from_raw(cfg.to_raw());
    setup.human_touch_sync = true;
    assert!(TempoInterpreterConfig::from_raw(setup.to_raw()).human_touch_sync);
    setup.raw[0x1b] = 0x21;
    assert_eq!(setup.to_raw()[0x1b], 0x21);

    for value in 0..=127 {
        let action = |sub| touch_write(&Event::new(7, sub, TICK_ORIGIN, value, 0, 0x10));
        let mask = value & 7;
        assert_eq!(action(21), Some(TouchWrite::Pulse { mask }));
        assert_eq!(action(22), Some(TouchWrite::Raise { mask }));
        assert_eq!(action(23), Some(TouchWrite::Lower { mask }));
        let hi = ((value >> 3) & 7) * 32;
        let lo = (value & 7) * 32;
        assert_eq!(action(24), Some(TouchWrite::Strobe { sequence: [hi, hi+4, lo+4, lo] }));
        assert_eq!(action(25), Some(TouchWrite::Sync { enabled: value != 0 }));
    }
}
