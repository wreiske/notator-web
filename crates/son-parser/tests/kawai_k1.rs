use son_parser::{
    file_ops::new_song, kawai_k1::decode, midi_import::import_midi, view::build_song_data,
};

fn message(base: u8, block: bool) -> Vec<u8> {
    let mut data = vec![240, 64, 15, if block { 33 } else { 32 }, 0, 3, 1, base];
    for _ in 0..if block { 32 } else { 1 } {
        let mut p = vec![0u8; if base < 64 { 87 } else { 75 }];
        p[..10].copy_from_slice(b"Patch     ");
        p[10] = 99;
        if base < 64 {
            p[11] = 5;
            p[15] = 2;
            p[22] = 8;
            p[23] = 47;
            p[27] = 72;
            p[31] = 96;
            p[35] = 19;
            p[39] = 98;
        } else {
            p[11 + 5] = 48;
            p[19 + 5] = 41;
            p[27 + 5] = 87;
            p[35 + 5] = 0x50;
            p[43 + 5] = 0x2a;
            p[51 + 5] = 31;
            p[59 + 5] = 44;
            p[67 + 5] = 100;
        }
        let check = p.iter().fold(165u8, |sum, v| sum.wrapping_add(*v)) & 127;
        data.extend(p);
        data.push(check);
    }
    data.push(247);
    data
}

#[test]
fn single_and_block_addresses_preserve_card_and_wave_bits() {
    let m = decode(&message(32, true)).unwrap();
    assert!(m.external && m.multis.is_empty());
    assert_eq!(
        (m.channel, m.singles.len(), m.singles[31].number),
        (15, 32, 63)
    );
    let p = &m.singles[0];
    assert_eq!(
        (p.name.as_str(), p.level, p.poly, p.bend),
        ("Patch", 99, 1, 2)
    );
    assert_eq!(p.sources.len(), 4);
    assert!(p.sources[3].muted && !p.sources[0].muted);
    let s = &p.sources[0];
    assert_eq!(
        (s.wave, s.coarse, s.fine, s.velocity_curve, s.level),
        (225, -12, -3, 2, 98)
    );
    let multi = decode(&message(76, false)).unwrap();
    let sec = &multi.multis[0].sections[5];
    assert_eq!(
        (sec.single, sec.low, sec.high, sec.poly, sec.output, sec.mode),
        (48, 41, 87, 0, 1, 1)
    );
    assert_eq!(
        (
            sec.channel,
            sec.velocity,
            sec.transpose,
            sec.tune,
            sec.level
        ),
        (10, 2, 7, -6, 100)
    );
    assert_eq!(decode(&message(64, true)).unwrap().multis[31].number, 95);
}

#[test]
fn reject_a_single_bad_checksum_or_address_in_the_bank() {
    let good = message(0, true);
    for len in [0, 3, 6, 8, 96, 97, good.len() - 1] {
        assert!(decode(&good[..len]).is_err());
    }
    for at in [8, 8 + 88 * 13, good.len() - 2] {
        let mut bad = good.clone();
        bad[at] ^= 1;
        assert!(decode(&bad).is_err());
    }
    for (at, n) in [
        (1, 65),
        (2, 16),
        (3, 17),
        (5, 4),
        (6, 2),
        (7, 1),
        (7, 64),
        (8, 128),
    ] {
        let mut bad = good.clone();
        bad[at] = n;
        assert!(decode(&bad).is_err());
    }
    let mut bad = message(64, false);
    bad[8 + 19] = 127;
    bad[83] = bad[8..83].iter().fold(165u8, |sum, v| sum.wrapping_add(*v)) & 127;
    assert!(decode(&bad).is_err());
}

#[test]
fn factory_smf_interoperability() {
    let Ok(path) = std::env::var("SON_K1_FACTORY") else {
        return;
    };
    let mut img = new_song();
    img.set_param_u8(0x324, 0);
    import_midi(&mut img, 1, &std::fs::read(path).unwrap()).unwrap();
    let before = img.to_bytes();
    let setup = build_song_data(&img).kawai_k1.unwrap();
    assert!(setup.warnings.is_empty());
    assert_eq!(setup.banks.len(), 3);
    let singles = setup
        .banks
        .iter()
        .flat_map(|b| &b.memory.singles)
        .collect::<Vec<_>>();
    let multis = setup
        .banks
        .iter()
        .flat_map(|b| &b.memory.multis)
        .collect::<Vec<_>>();
    assert_eq!((singles.len(), multis.len()), (64, 32));
    let sections = &multis[12].sections;
    assert_eq!(
        (
            multis[12].number,
            sections[0].single,
            sections[1].single,
            sections[2].single
        ),
        (76, 48, 50, 24)
    );
    assert_eq!(
        (sections[0].low, sections[1].low, sections[2].high),
        (60, 60, 59)
    );
    assert!(sections[3..].iter().all(|s| s.poly == 1));
    assert_eq!(
        singles
            .iter()
            .filter(|s| s.sources.iter().any(|src| !src.muted && src.level > 0))
            .count(),
        64
    );
    assert_eq!(img.to_bytes(), before);
}
