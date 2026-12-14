use son_parser::file_ops::new_song;
use son_parser::image::{TrackBlock, TICK_ORIGIN, TRACK_HEADER_LEN};
use son_parser::options::set_hi_res_1536;
use son_parser::sysex::{
    encode_sysex_handshake, opening_timing, opening_timing_with_traffic, pack_sysex_event, setup_timing, OpeningPacket, SetupRisk,
    SetupWatchdog, SysExHandshake, RELOCATE_LAG,
};

fn packets(positions: &[u32], size: usize) -> TrackBlock {
    let mut track = TrackBlock::empty([0; TRACK_HEADER_LEN]);
    for pos in positions {
        track
            .events
            .push(pack_sysex_event(TICK_ORIGIN + pos, &vec![0x7d; size - 2]).unwrap());
    }
    track
}

#[test]
fn a_bank_can_exceed_the_same_file_tick_limit_only_at_high_resolution() {
    let mut img = new_song();
    let track = packets(&[0], 8192);
    let normal = setup_timing(&img, &track);
    assert_eq!(normal.bytes, 8192);
    assert_eq!(normal.din_ms, 2621.44);
    assert_eq!(normal.risk, SetupRisk::Low);
    assert_eq!(normal.peak_lag, Some(949));
    assert_eq!(normal.song_position, None);
    set_hi_res_1536(&mut img, true);
    let high = setup_timing(&img, &track);
    assert_eq!(high.ppqn, 384);
    assert_eq!(high.risk, SetupRisk::Likely);
    assert_eq!(high.peak_lag, Some(1898));
    assert_eq!(high.song_position, Some(19));
    img.set_tempo_bpm(180.0);
    assert_eq!(setup_timing(&img, &track).song_position, Some(29));
    assert_eq!(
        setup_timing(&img, &packets(&[128], 8192)).song_position,
        None
    );
}

#[test]
fn the_timer_phase_is_uncertain_near_the_relocation_threshold() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    assert_eq!(RELOCATE_LAG, 1536);
    for (length, expected) in [(6717, 1535), (6721, 1536), (6725, 1537)] {
        let info = setup_timing(&img, &packets(&[0], length));
        assert_eq!(info.peak_lag, Some(expected));
        assert_eq!(info.risk, SetupRisk::NearLimit);
        assert_eq!(info.song_position, None);
    }
    // Both sides of the single/double timer switch in the boundary captures.
    for (bpm, len) in [(144.0, 5683), (144.01, 5674), (250.0, 3472)] {
        img.set_tempo_bpm(bpm);
        assert_eq!(
            setup_timing(&img, &packets(&[0], len)).risk,
            SetupRisk::NearLimit
        );
    }
}

#[test]
fn queued_packets_share_capacity_and_idle_time_allows_the_ring_to_drain() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    let close = setup_timing(&img, &packets(&[0, 2], 4096));
    let apart = setup_timing(&img, &packets(&[0, 1536], 4096));
    assert_eq!(close.risk, SetupRisk::Likely);
    assert_eq!(close.song_position, None);
    assert_eq!(apart.risk, SetupRisk::Low);
    assert_eq!(close.din_ms, apart.din_ms);
    assert_eq!(setup_timing(&img, &packets(&[], 0)).bytes, 0);
}

#[test]
fn a_later_dump_counts_only_its_own_interrupt_but_aligns_to_the_song() {
    let mut img = new_song();
    img.set_tempo_bpm(181.20);
    let packet = OpeningPacket { tick: 384, bytes: 10123 };
    let burst = opening_timing(&img, &[packet], 90).unwrap();
    assert_eq!(burst.song_position, Some(45));
    assert!(burst.live_tick.abs_diff(2172) <= 3);
    assert!(burst.peak_lag.abs_diff(1788) <= 3);
    assert!(burst.watchdog.is_none());
    let later = OpeningPacket { tick: 1599, ..packet };
    assert_eq!(opening_timing(&img, &[later], 90).unwrap().song_position, Some(70));
    assert!(opening_timing(&img, &[packet, later], 90).is_none());
    assert!(opening_timing(&img, &[OpeningPacket { tick: u32::MAX, ..later }], 0).is_none());
    let long = OpeningPacket { bytes: 20000, ..later };
    assert_eq!(opening_timing(&img, &[long], 0).unwrap().watchdog, Some(SetupWatchdog::Likely));
    set_hi_res_1536(&mut img, true);
    img.set_tempo_bpm(249.99);
    let pair = OpeningPacket { tick: 3198, bytes: 1990 };
    let both = opening_timing(&img, &[pair, pair], 120).unwrap();
    assert_eq!(both.song_position, Some(51));
    assert!(both.live_tick.abs_diff(4980) <= 4);
    assert!(both.watchdog.is_none());
}

#[test]
fn the_opening_queue_finishes_the_current_tick_before_servicing_a_jump() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    let early = OpeningPacket { tick: 0, bytes: 7372 };
    let next = OpeningPacket { tick: 1, bytes: 819 };
    let separate = opening_timing(&img, &[early, next], 0).unwrap();
    assert_eq!((separate.packets, separate.bytes, separate.song_position), (1, 7372, Some(17)));
    let together = opening_timing(&img, &[early, OpeningPacket { tick: 0, ..next }], 0).unwrap();
    assert_eq!((together.packets, together.bytes, together.song_position), (2, 8191, Some(19)));
    let half = OpeningPacket { tick: 0, bytes: 4096 };
    let joined = opening_timing(&img, &[half, OpeningPacket { tick: 2, ..half }], 0).unwrap();
    // N:148ac read 1898 on the second queue, then N:15c7c read
    // 1899 at the locate. Only the first value includes two ticks of prior work.
    assert_eq!((joined.live_tick, joined.peak_lag, joined.song_position), (1899, 1896, Some(19)));
    assert_eq!(joined.alternate_position, None);
    let boundary = OpeningPacket { tick: 0, bytes: 6721 };
    let uncertain = opening_timing(&img, &[boundary, next], 0).unwrap();
    assert_eq!(uncertain.risk, SetupRisk::NearLimit);
    assert_eq!(uncertain.song_position, None);
    assert!(opening_timing(&img, &[], 0).is_none());
    // A single delayed transfer can also start before the second clock.
    assert_eq!(opening_timing(&img, &[next], 0).unwrap().risk, SetupRisk::Low);
    let late = OpeningPacket { tick: 8, ..early };
    let delayed = opening_timing(&img, &[late], 90).unwrap();
    assert_eq!(delayed.song_position, Some(17));
    assert!(delayed.live_tick >= separate.live_tick);
    assert_eq!(opening_timing(&img, &[next, late], 90).unwrap().packets, 2);
    assert!(opening_timing(&img, &[half, next, half], 0).is_none());
    assert_eq!(opening_timing(&img, &[half, OpeningPacket { tick: 16, ..next }], 0).unwrap().packets, 2);
    assert!(opening_timing(&img, &[half, OpeningPacket { tick: 193, ..next }], 0).is_none());
    assert!(opening_timing(&img, &[OpeningPacket { bytes: 0, ..half }], 0).is_none());
}

#[test]
fn a_busy_ring_can_reach_a_later_sixteenth_without_extra_sysex_bytes() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    img.set_tempo_bpm(120.0);
    let packets = [OpeningPacket { tick: 384, bytes: 5048 }, OpeningPacket { tick: 556, bytes: 2862 }];
    let empty = opening_timing(&img, &packets, 180).unwrap();
    // N:17514 read 2217 after 36 note and clock bytes between F7 and F0.
    let busy = opening_timing_with_traffic(&img, &packets, &[0, 36], 180).unwrap();
    assert_eq!((empty.bytes, busy.bytes, busy.packets), (7910, 7910, 2));
    assert_eq!((empty.song_position, busy.song_position), (Some(22), Some(23)));
    assert_eq!(busy.live_tick, 2216);
    // The last byte enters the ring a little before N:17514 samples it.
    assert_eq!(busy.peak_lag, 1658);
    assert!(opening_timing_with_traffic(&img, &packets, &[1, 0], 180).is_none());
    assert!(opening_timing_with_traffic(&img, &packets, &[0], 180).is_none());
}

#[test]
fn the_stop_watchdog_counts_timer_entries_not_file_ticks() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    let near = setup_timing(&img, &packets(&[0], 12630));
    assert_eq!(near.watchdog, Some(SetupWatchdog::Possible));
    assert_eq!(near.song_position, None);
    let large = packets(&[0], 13106);
    let hit = setup_timing(&img, &large);
    assert_eq!(hit.watchdog, Some(SetupWatchdog::Likely));
    assert_eq!(hit.song_position, None);
    // One carry advances two ticks above 144 BPM at 384 PPQN.
    img.set_tempo_bpm(144.01);
    let twice = setup_timing(&img, &large);
    assert_eq!(twice.watchdog, None);
    assert!(twice.peak_lag.unwrap() > 3000);
    assert!(twice.song_position.is_some());
}

#[test]
fn locate_on_a_sixteenth_boundary_returns_both_adjacent_phases() {
    let mut img = new_song();
    set_hi_res_1536(&mut img, true);
    img.set_tempo_bpm(152.0);
    let p = OpeningPacket { tick: 0, bytes: 18950 };
    let estimate = opening_timing(&img, &[p], 100).unwrap();
    assert_eq!(estimate.live_tick % 2, 0);
    assert_eq!(estimate.song_position, Some(60));
    assert_eq!(estimate.alternate_position, Some(59));
}

#[test]
fn joined_streams_count_framing_once_and_positive_waits_have_no_delay_prediction() {
    let img = new_song();
    for (handshake, bytes, waits) in [
        (SysExHandshake::WaitBytesContinue { count: 0 }, 10, false),
        (SysExHandshake::WaitBytesContinue { count: 3 }, 10, true),
        (SysExHandshake::WaitBytesRestart { count: 3 }, 12, true),
        (SysExHandshake::WaitBytesRestart { count: 0 }, 12, false),
        (SysExHandshake::WaitEox { timeout_units: 40 }, 12, true),
        (SysExHandshake::IgnoreBytes { count: 5 }, 12, false),
    ] {
        let mut t = packets(&[0, 2], 6);
        t.events
            .insert(1, encode_sysex_handshake(TICK_ORIGIN + 1, handshake));
        let report = setup_timing(&img, &t);
        assert_eq!(report.bytes, bytes);
        assert_eq!(report.peak_lag.is_none(), waits);
        assert_eq!(report.risk == SetupRisk::WaitForReply, waits);
    }
}
