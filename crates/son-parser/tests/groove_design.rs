use son_parser::adaptive::{read_adaptive_groove_set, write_adaptive_groove_set};
use son_parser::image::SonImage;
use son_parser::quantize::{read_user_grooves, write_user_groove, UserGrooveEntry};

fn read_demo(name: &str) -> Vec<u8> {
    let paths = [
        format!("../../public/demos/{name}"),
        format!("../../../../st/NOTATOR.321/{name}"),
    ];
    for p in &paths {
        if let Ok(b) = std::fs::read(p) {
            return b;
        }
    }
    panic!("demo file not found: {name}");
}

#[test]
fn autoload_adaptive_grooves_and_user_grooves_roundtrip_zero_diff() {
    let raw = read_demo("AUTOLOAD.SON");
    let mut img = SonImage::parse(&raw).unwrap();

    // 1. All 8 Adaptive Groove sets in Slot 7 (+0x2868, 60 bytes each) round-trip 0-diff
    let mut names = Vec::new();
    for set_idx in 0..8 {
        let set = read_adaptive_groove_set(&img, set_idx).expect("AUTOLOAD adaptive groove set");
        names.push(set.name.clone());
        assert!(write_adaptive_groove_set(&mut img, set_idx, &set));
    }
    assert_eq!(img.to_bytes(), raw, "Adaptive Groove sets round-trip must be 0-diff");
    assert_eq!(names[0], "1624");
    assert_eq!(names[1], "16C+24");
    assert_eq!(names[2], "1632");

    // 2. All 16 User Grooves in header (0x330..0x36F) round-trip 0-diff
    let ugs = read_user_grooves(&img);
    assert_eq!(ugs.len(), 16);
    for (idx, ug) in ugs.iter().enumerate() {
        assert!(write_user_groove(&mut img, idx, ug));
    }
    assert_eq!(img.to_bytes(), raw, "User Grooves round-trip must be 0-diff");

    // 3. Mutation round-trip for Adaptive Groove Set 0 & User Groove 0
    let mut ag0 = read_adaptive_groove_set(&img, 0).unwrap();
    ag0.cand[0] = 5;
    ag0.len[0] = 6;
    ag0.weight[0] = 90;
    ag0.min_hits[0] = 3;
    ag0.range[0] = 16;
    ag0.out_quant[0] = 4;
    ag0.bonus = 12;
    ag0.flag = 1;
    ag0.name = "SWING8".to_string();
    assert!(write_adaptive_groove_set(&mut img, 0, &ag0));
    let ag0_back = read_adaptive_groove_set(&img, 0).unwrap();
    assert_eq!(ag0_back, ag0);

    let ug0 = UserGrooveEntry {
        pattern: 7,
        track: 11,
        dynamic: 13,
        range: 24,
        strength: 85,
    };
    assert!(write_user_groove(&mut img, 0, &ug0));
    assert_eq!(read_user_grooves(&img)[0], ug0);

    // 4. Out-of-bounds indices return false cleanly
    assert!(!write_adaptive_groove_set(&mut img, 8, &ag0));
    assert!(read_adaptive_groove_set(&img, 8).is_none());
    assert!(!write_user_groove(&mut img, 16, &ug0));
}
