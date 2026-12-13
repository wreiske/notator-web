//! 3.21 header and P_USER 55 metering. See tools/oracle/meter321.cjs.
use son_parser::edit::{bar_at, change_meter};
use son_parser::file_ops::new_song;
use son_parser::image::{SonImage, SLOT_SIGNATURE};
use son_parser::options::set_hi_res_1536;
use son_parser::song::P_SIG_DENOMINATOR;

const BEATS: [(u16, u32); 9] = [
    (4, 192),
    (6, 128),
    (8, 96),
    (12, 64),
    (16, 48),
    (24, 32),
    (32, 24),
    (48, 16),
    (2, 384),
];

#[test]
fn header_and_later_changes_share_each_original_beat_length() {
    for scale in [1, 2] {
        for (code, (den, beat)) in BEATS.into_iter().enumerate() {
            let mut img = new_song();
            if scale == 2 {
                assert!(set_hi_res_1536(&mut img, true));
            }
            assert!(img.set_time_signature(5, den));
            assert_eq!(img.param_u16(P_SIG_DENOMINATOR), code as u16);
            assert_eq!(img.time_signature(), (5, Some(den)));
            assert_eq!(img.ticks_per_bar(), 5 * beat * scale);
            assert_eq!(img.signatures()[0].bar_ticks, 5 * beat);
            let change = 10 * beat;
            assert!(change_meter(&mut img, change, 3, den));
            let raw = img.to_bytes();
            let mut copy = SonImage::parse(&raw).unwrap();
            let sigs = copy.signatures();
            assert_eq!(sigs.len(), 2);
            assert_eq!(
                (
                    sigs[1].bar,
                    sigs[1].tick,
                    sigs[1].denominator,
                    sigs[1].bar_ticks
                ),
                (2, change, den, 3 * beat)
            );
            assert_eq!(bar_at(&sigs, change + 6 * beat), (4, 0));
            assert!(copy.set_time_signature(5, den));
            assert_eq!(copy.to_bytes(), raw);
        }
    }
}

#[test]
fn preview_resnaps_nominal_signature_positions_and_preserves_the_source() {
    for high in [false, true] {
        let mut original = new_song();
        if high {
            assert!(set_hi_res_1536(&mut original, true));
        }
        assert!(change_meter(&mut original, 1536, 3, 4));
        assert!(change_meter(&mut original, 3264, 6, 8));
        let bytes = original.to_bytes();
        for (den, beat) in BEATS {
            for n in [1, 4, 11, 99] {
                let preview = original.preview_time_signature(n, den).unwrap();
                // A later change can snap back onto bar one.
                assert!(preview[0].bar_ticks == u32::from(n) * beat || preview[0].bar_ticks == 576);
                assert_eq!(original.to_bytes(), bytes);
                let mut copy = original.clone();
                assert!(copy.set_time_signature(n, den));
                assert_eq!(copy.signatures(), preview);
                assert_eq!(
                    copy.time_signature(),
                    (preview[0].numerator, Some(preview[0].denominator))
                );
                for pair in preview.windows(2) {
                    assert_eq!((pair[1].tick - pair[0].tick) % pair[0].bar_ticks, 0);
                }
            }
        }
    }
}

#[test]
fn invalid_meters_do_not_mutate_header_or_signature_events() {
    let mut img = new_song();
    assert!(change_meter(&mut img, 1536, 3, 4));
    let bytes = img.to_bytes();
    for (n, d) in [(0, 4), (100, 4), (3, 0), (3, 3), (3, 5), (4, 64)] {
        assert_eq!(img.preview_time_signature(n, d), None);
        assert!(!img.set_time_signature(n, d));
        assert_eq!(img.to_bytes(), bytes);
    }
    img.set_param_u16(P_SIG_DENOMINATOR, 9);
    assert_eq!(img.time_signature(), (4, None));
}

#[test]
fn edited_meter_resets_the_count_and_preserves_raw_locator_positions() {
    for high in [false, true] {
        let mut img = new_song();
        if high {
            assert!(set_hi_res_1536(&mut img, true));
        }
        let mut transport = img.transport();
        transport.left_locator = 53;
        transport.right_locator = 3027;
        transport.left_half_tick = high;
        transport.right_half_tick = high;
        transport.count_in_ticks = 0;
        img.set_transport(&transport);
        for (n, d) in [(4, 4), (4, 32), (4, 2), (3, 4), (9, 12)] {
            assert!(img.set_time_signature(n, d));
            if (n, d) != (4, 4) {
                transport.count_in_ticks = u32::from(n) * 768 / u32::from(d);
            }
            assert_eq!(img.transport(), transport);
        }
    }
}

#[test]
fn overlapping_barlines_keep_the_later_change_and_follow_the_active_pickup_meter() {
    // 3.21 hit2sshort. Two later changes land on tick 768.
    let mut img = new_song();
    assert!(img.set_time_signature(2, 4));
    assert!(change_meter(&mut img, 384, 3, 4));
    assert!(change_meter(&mut img, 960, 6, 8));
    assert!(img.set_time_signature(2, 2));
    let after = img.signatures();
    assert_eq!(
        after
            .iter()
            .map(|s| (s.tick, s.numerator, s.denominator))
            .collect::<Vec<_>>(),
        [(0, 2, 2), (768, 6, 8)]
    );
    // wide9sdec. The second change moves to bar one. The first
    // survives at a negative bar, and SL adopts the active 3/4.
    let mut img = new_song();
    assert!(change_meter(&mut img, 1536, 3, 4));
    assert!(change_meter(&mut img, 3264, 6, 8));
    assert!(img.set_time_signature(9, 4));
    assert!(img.set_time_signature(9, 2));
    assert_eq!(img.time_signature(), (3, Some(4)));
    assert_eq!(img.transport().count_in_ticks, 576);
    let t = img.track(SLOT_SIGNATURE).unwrap();
    assert_eq!(t.events[0].data2(), 9);
    assert_eq!(t.events[1].position(), son_parser::image::TICK_ORIGIN);
}

#[test]
fn a_reversed_pair_keeps_original_file_order_with_a_monotone_playback_view() {
    let mut img = new_song();
    assert!(img.set_time_signature(10, 4));
    assert!(change_meter(&mut img, 1920, 3, 4));
    assert!(change_meter(&mut img, 2496, 6, 8));
    assert!(img.set_time_signature(10, 2));
    let t = img.track(SLOT_SIGNATURE).unwrap();
    assert!(t.events[1].position() > t.events[2].position());
    assert_eq!(
        img.signatures().iter().map(|s| s.tick).collect::<Vec<_>>(),
        [0, 3264, 3840]
    );
}

#[test]
fn stale_header_does_not_reset_the_active_meter_or_block_a_real_change() {
    let mut img = new_song();
    assert!(change_meter(&mut img, 1536, 3, 4));
    assert!(change_meter(&mut img, 3264, 6, 8));
    assert!(img.set_time_signature(19, 4));
    img.set_param_u16(son_parser::song::P_SIG_NUMERATOR, 19);
    let original = img.to_bytes();
    assert_eq!(img.signatures()[0].numerator, 3);
    assert!(img.set_time_signature(3, 4));
    assert_eq!(img.to_bytes(), original);
    assert!(img.set_time_signature(19, 4));
    assert_ne!(img.to_bytes(), original);
}
