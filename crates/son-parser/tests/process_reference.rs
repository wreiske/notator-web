//! Full saved-song fingerprints of ten synthetic 3.21 processing runs.
//! See tools/oracle/321.md to regenerate the captures.
mod common;
#[path = "common/process.rs"]
#[allow(dead_code)]
mod process;
use son_parser::functions::process::{normalize_track, process_note_attributes, ProcessSession};

#[test]
fn process_matches_321_at_both_resolutions() {
    for (suite, expected) in [
        ("mix", [0xd9512778c05714d3, 0x2f54d3f04265fae1]),
        ("range", [0x0c2b7fb48793cb09, 0x1107fbc90d9a1409]),
        ("process-grid", [0x36d5fddf7c2b590a, 0x9f5f0c4175523e03]),
        ("normalize", [0x36bf749c9bf4dbd7, 0xc2266d6addabda2e]),
        ("attrs", [0xee2eeb7cb0798345, 0x7f58e0561c008e4f]),
    ] {
        for scale in [1, 2] {
            let mut img = process::probe(scale);
            son_parser::upgrade::upgrade(&mut img);
            let mut session = ProcessSession::default();
            for slot in 32..128 {
                let key = scale * 257 + slot as u32;
                let done = match suite {
                    "normalize" => normalize_track(&mut img, slot, None),
                    "attrs" => {
                        let first = img
                            .track(slot)
                            .unwrap()
                            .events
                            .iter()
                            .find(|e| e.is_note_on())
                            .unwrap();
                        let attrs = process::attributes(
                            key,
                            first.channel(),
                            first.data1(),
                            first.data2(),
                            scale as i32,
                        );
                        process_note_attributes(&mut img, slot, &attrs)
                    }
                    _ => {
                        let p = process::parameters(
                            suite,
                            key,
                            (key % 6) as u8,
                            (key / 6 % 10) as u8,
                            scale as i32,
                        );
                        session.run(&mut img, slot, &p)
                    }
                };
                assert!(done, "{suite} {scale} {slot}");
            }
            assert_eq!(
                common::content_hash(&img),
                expected[scale as usize - 1],
                "{suite} {scale}"
            );
        }
    }
}
