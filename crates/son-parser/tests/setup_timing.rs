use son_parser::file_ops::new_song;
use son_parser::image::{TrackBlock, TICK_ORIGIN, TRACK_HEADER_LEN};
use son_parser::options::set_hi_res_1536;
use son_parser::sysex::{
    encode_sysex_handshake, pack_sysex_event, setup_timing, SetupRisk, SysExHandshake, RELOCATE_LAG,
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
