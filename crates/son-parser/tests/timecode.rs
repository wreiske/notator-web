use son_parser::file_ops::new_song;
use son_parser::image::{SLOT_REF, TICK_ORIGIN};
use son_parser::options::{
    set_hi_res_1536,
    SmpteFps::{self, *},
};
use son_parser::tempo::{create_fixed_ref, tick_to_smpte};
use son_parser::timecode::*;

#[test]
fn drop_frame_entire_day_is_reversible() {
    assert_eq!(frames(Fps30Drop, [0, 1, 0, 0]), None);
    assert_eq!(frames(Fps30Drop, [0, 1, 0, 1]), None);
    assert_eq!(frames(Fps30Drop, [0, 1, 0, 2]), Some(1800));
    assert_eq!(format(Fps30Drop, 1800 * 80 + 79, true), "00:01:00;02.79");
    assert_eq!(label(Fps30Drop, 17982), [0, 10, 0, 0]);
    assert_eq!(label(Fps30Drop, 107892), [1, 0, 0, 0]);
    assert_eq!(day(Fps30Drop), 2_589_408);
    for pos in 0..day(Fps30Drop) {
        assert_eq!(frames(Fps30Drop, label(Fps30Drop, pos)), Some(pos));
    }
}

fn collect(r: &mut Reader, stream: impl Iterator<Item = [u8; 2]>) -> Vec<Position> {
    stream
        .enumerate()
        .filter_map(|(i, msg)| r.feed(&msg, i as f64 * 10.))
        .collect()
}

#[test]
fn read_timecode_in_both_directions() {
    let mut reader = Reader::default();
    for fps in [Fps24, Fps25, Fps30Drop, Fps30] {
        for frame in [0, 1, 1799, 17982, 19999, day(fps) - 1] {
            let full = full_frame(fps, frame, 127);
            assert_eq!(
                reader.feed(&full, 1.),
                Some(Position {
                    fps,
                    frame,
                    direction: 0
                })
            );
            let q = quarter_frames(fps, frame);
            assert_eq!(
                collect(&mut reader, q.into_iter()),
                [Position {
                    fps,
                    frame: (frame + 2) % day(fps),
                    direction: 1
                }]
            );
            assert_eq!(
                collect(&mut reader, q.into_iter().rev()),
                [Position {
                    fps,
                    frame,
                    direction: -1
                }]
            );
        }
    }
}

#[test]
fn partial_and_malformed_timecode_cannot_launch() {
    let mut r = Reader::default();
    let q = quarter_frames(Fps25, 350);
    let full = full_frame(Fps25, 350, 127);
    for i in 0..8 {
        r.clear();
        let mut b = q.to_vec();
        b.remove(i);
        assert!(collect(&mut r, b.into_iter()).is_empty());
    }
    assert!(r
        .feed(&[0xf0, 0x7f, 0, 1, 1, 24, 0, 0, 0, 0xf7], 0.)
        .is_none());
    assert!(r
        .feed(&[0xf0, 0x7f, 0, 1, 1, 0, 0, 0, 24, 0xf7], 0.)
        .is_none());
    assert!(r.feed(&[0xf0, 0x7f, 0, 4, 1, 0, 0, 0xf7], 0.).is_none());
    assert!(collect(&mut r, q.into_iter().take(5)).is_empty());
    assert!(r.feed(&full, 50.).is_some());
    assert!(collect(&mut r, q.into_iter().skip(5)).is_empty());
    r.clear();
    assert!(collect(&mut r, q.into_iter().take(5)).is_empty());
    for (i, byte) in q.iter().enumerate().skip(5) {
        assert!(r.feed(byte, 200. + i as f64 * 10.).is_none());
    }
    assert_eq!(collect(&mut r, q.into_iter()).len(), 1);
}

#[test]
fn indexed_smpte_checks_boundaries_and_reference_rates() {
    for fps in [Fps24, Fps25, Fps30Drop, Fps30] {
        for hi in [false, true] {
            let mut img = new_song();
            if hi {
                assert!(set_hi_res_1536(&mut img, true));
            }
            let scale = if hi { 2 } else { 1 };
            let start = frames(fps, [1, 0, 0, 0]).unwrap();
            let first = TICK_ORIGIN;
            let end = first + 192 * scale * 12;
            create_fixed_ref(&mut img, first, end, 1_200_000, start * 80, fps);
            let reference = Reference::read(&img).unwrap();
            for tick in (first - 1..=end + 800).step_by(7) {
                assert_eq!(reference.at_tick(tick), tick_to_smpte(&img, tick));
            }
            let p = Position {
                fps,
                frame: start,
                direction: 1,
            };
            let window = reference.locate(p).unwrap();
            assert_eq!(window.tick, 0.);
            assert_eq!(window.bpm, 120.);
            assert_eq!(window.seconds, 2. * frame_seconds(fps));
            assert!(window.through > 24.);
            assert!(reference
                .locate(Position {
                    frame: start - 2,
                    ..p
                })
                .is_none());
            assert!(reference
                .locate(Position {
                    fps: SmpteFps::from_code(1 + fps as u8),
                    ..p
                })
                .is_none());
            assert!(reference.at_time(reference.end() + 1).is_none());
            let track = img.track_mut(SLOT_REF).unwrap();
            track.events.swap(1, 2);
            assert!(Reference::read(&img).is_none());
        }
    }
}
