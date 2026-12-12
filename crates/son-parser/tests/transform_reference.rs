//! The 3.21 captures cover each track from header through the end
//! sentinel, ignoring the final two bytes of stale ST memory.
#[path = "common/process.rs"]
#[allow(dead_code)]
mod process;
#[path = "common/event_sets.rs"]
mod sets;
use son_parser::functions::events::transform_in_place;
use son_parser::SonImage;
fn tracks_hash(img: &SonImage) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |b: &[u8]| {
        for &v in b {
            h = (h ^ v as u64).wrapping_mul(0x100_0000_01b3);
        }
    };
    for slot in 32..128 {
        let t = img.track(slot).unwrap();
        feed(&t.header);
        for r in &t.leading_ext {
            feed(r);
        }
        for event in &t.events {
            feed(&event.lead);
            for r in &event.ext {
                feed(r);
            }
        }
        feed(&t.end_mark[..4]);
    }
    h
}

#[test]
fn transform_worker_matches_321_at_both_resolutions() {
    for (suite, expected) in [
        ("transform", [0xe4584bcbbf05003f, 0xc606ed8c66cf7fa0]),
        ("delete", [0xee8c867084eb3382, 0x89ebfe74a5d59e6c]),
        ("transcopy", [0x60687c4174ba4f32, 0x6434a4a430c0f019]),
    ] {
        for scale in [1, 2] {
            let mut img = process::probe(scale);
            son_parser::upgrade::upgrade(&mut img);
            for slot in 32..128 {
                let first = &img.track(slot).unwrap().events[0];
                let model = sets::model(suite, scale * 257 + slot as u32, first);
                assert!(transform_in_place(
                    &mut img,
                    slot,
                    &model,
                    &mut || unreachable!()
                ));
            }
            assert_eq!(
                tracks_hash(&img),
                expected[scale as usize - 1],
                "{suite} {scale}"
            );
        }
    }
}

#[test]
fn transform_set_round_trips_uninterpreted_flags() {
    use son_parser::functions::events::{TransformSet, SET_LEN};
    for fill in 0..=255 {
        let raw = [fill; SET_LEN];
        assert_eq!(TransformSet::from_bytes(&raw).to_bytes(), raw);
    }
}
