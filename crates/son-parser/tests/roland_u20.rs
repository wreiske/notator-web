use son_parser::roland_u20::decode;

const AREA: usize = 128 * 128;
fn dt1(address: usize, unit: u8, body: &[u8]) -> Vec<u8> {
    let mut p = vec![
        240,
        65,
        unit,
        43,
        18,
        (address / AREA) as u8,
        ((address / 128) % 128) as u8,
        (address % 128) as u8,
    ];
    p.extend_from_slice(body);
    let sum = p[5..].iter().map(|x| usize::from(*x)).sum::<usize>() % 128;
    p.extend([(128 - sum) as u8 & 127, 247]);
    p
}
fn bank(address: usize, unit: u8, body: &[u8], size: usize) -> Vec<Vec<u8>> {
    let n: Vec<_> = body.iter().flat_map(|x| [x & 15, x >> 4]).collect();
    n.chunks(size)
        .enumerate()
        .map(|(i, c)| dt1(address + i * size, unit, c))
        .collect()
}

#[test]
fn dense_banks_include_card_crossings_and_odd_packet_boundaries() {
    let mut bytes = vec![0; 128 * 80];
    for (i, b) in bytes.chunks_mut(80).enumerate() {
        b[..8].copy_from_slice(format!("Test {i:03}").as_bytes());
        b[26..29].copy_from_slice(&[3 << 5, 9 | ((i as u8 & 3) << 5), 228]);
        b[30..38].copy_from_slice(&[i as u8 | 128, 0x42, 0x67, 0x7f, 0x94, 0xe5, 9, 98]);
    }
    let mut p = bank(3 * AREA, 16, &bytes, 127);
    let mut tones = vec![0; 256 * 32];
    for (i, b) in tones.chunks_mut(32).enumerate() {
        b[12..22].copy_from_slice(&[i as u8, 0, i as u8, 101, 0x24, 0x96, 51, 20, 78, 0]);
    }
    p.extend(bank(2 * AREA, 16, &tones, 128));
    p.extend(bank(0, 16, &[124, 0x30, 0, 0, 42, 16], 11));
    p.reverse();
    p.push(p[2].clone());
    let libs = decode(p.iter().map(Vec::as_slice)).unwrap();
    assert_eq!(libs.len(), 1);
    let lib = &libs[0];
    assert_eq!(
        (lib.unit, lib.patches.len(), lib.timbres.len()),
        (17, 128, 256)
    );
    assert_eq!(lib.incomplete, 0);
    let control = lib.setup.as_ref().unwrap();
    assert_eq!(control.channel, 10);
    assert!(control.receive_timbre && control.reverb && control.chorus);
    for (n, b) in lib.patches.iter().enumerate() {
        assert_eq!(b.name, format!("Test {n:03}"));
        assert_eq!(b.rhythm_receive_hold, n & 1 != 0);
        assert_eq!(b.rhythm_receive_volume, n & 2 != 0);
        assert_eq!(b.number, n as u8);
        assert_eq!(
            (b.rhythm, b.rhythm_channel, b.rhythm_level, b.boost),
            (3, 9, 100, true)
        );
        let t = &b.parts[0];
        assert_eq!(
            (t.channel, t.pan, t.reserve, t.output, t.level, t.timbre),
            (7, 7, 2, 2, 123, n as u8)
        );
        assert!(t.receive_hold && t.receive_pan && t.receive_volume);
        assert_eq!(
            (t.low, t.high, t.min_velocity, t.max_velocity),
            (20, 101, 9, 98)
        );
    }
    for (n, b) in lib.timbres.iter().enumerate() {
        assert_eq!(b.number, n as u16);
        assert_eq!(
            (b.media, b.tone, b.coarse, b.fine),
            ((n / 128) as u8, (n % 128 + 1) as u8, -12, -13)
        );
        assert_eq!(b.adsr, [4, 2, 6, 9]);
        assert_eq!(b.velocity_sensitivity, ((n & 15) != 0).then_some((n & 15) as i8 - 8));
        assert_eq!(b.pressure_sensitivity, (n >= 16).then_some((n >> 4) as i8 - 8));
        assert_eq!((b.bend_down, b.bend_up), (0, 2));
    }
}

#[test]
fn temporary_parts_rhythm_remapping_and_memory_selection_stay_separate() {
    let mut p = bank(6 * 128, 1, &[0; 80], 128);
    let mut b = [0; 784];
    b[14..26].copy_from_slice(&[127, 0, 64, 7, 206, 185, 143, 136, 46, 42, 247, 1]);
    b[770..782].copy_from_slice(&[213, 6, 14, 0, 0, 0, 0, 0, 60, 34, 14, 0]);
    for n in 0..6 {
        p.extend(bank((16 + n) * 128, 1, &[0; 32], 31));
    }
    p.extend(bank(32 * 128, 1, &b, 128));
    p.extend(bank(5 * AREA + 7 * 1568, 1, &b, 128));
    let libs = decode(p.iter().map(Vec::as_slice)).unwrap();
    let l = &libs[0];
    assert_eq!(l.patches[0].number, 128);
    assert_eq!(
        l.timbres.iter().map(|x| x.number).collect::<Vec<_>>(),
        vec![256, 257, 258, 259, 260, 261]
    );
    assert_eq!(l.rhythms.len(), 2);
    for (i, r) in l.rhythms.iter().enumerate() {
        assert_eq!(r.number, 7 + i as u8);
        assert_eq!(r.instruments.len(), 64);
        let a = &r.instruments[0];
        assert_eq!(
            (a.key, a.tone, a.media, a.source, a.mute),
            (35, 128, 0, 46, 42)
        );
        assert_eq!(
            (a.coarse, a.fine, a.level, a.pan, a.output, a.one_shot),
            (0, 0, 31, 7, 0, true)
        );
        let z = &r.instruments[63];
        assert_eq!(
            (z.key, z.tone, z.media, z.coarse, z.fine),
            (98, 86, 13, -36, -50)
        );
    }
}

#[test]
fn invalid_data_never_fills_a_gap_in_another_dump() {
    let mut b = bank(6 * 128, 1, &[0; 80], 128);
    b[1][2] = 2;
    let libs = decode(b.iter().map(Vec::as_slice)).unwrap();
    assert_eq!(libs.len(), 2);
    assert!(libs
        .iter()
        .all(|l| l.patches.is_empty() && l.incomplete == 1));
    b[1][2] = 1;
    b.push(dt1(6 * 128, 1, &[1]));
    b.extend(bank(2 * AREA, 1, &[0; 32], 64));
    let libs = decode(b.iter().map(Vec::as_slice)).unwrap();
    assert_eq!(
        (
            libs[0].patches.len(),
            libs[0].conflicts,
            libs[0].timbres.len()
        ),
        (0, 1, 1)
    );
    for bad in [
        dt1(2 * AREA, 1, &[16]),
        dt1(16 * 128 + 1, 1, &[0; 128]),
        dt1(6 * 128, 1, &[0; 129]),
        dt1(6 * 128, 32, &[1]),
    ] {
        assert!(decode([bad.as_slice()]).is_err());
    }
    b[0][12] ^= 1;
    assert!(decode(b.iter().map(Vec::as_slice)).is_err());
}

#[test]
fn optional_u220_reference_dumps() {
    let Some(dir) = std::env::var_os("SON_U220_INIT") else {
        return;
    };
    let mut p = vec![];
    for ty in ["Drum", "Multi", "Timbre"] {
        p.extend(
            std::fs::read(std::path::Path::new(&dir).join(format!("RolandU220{ty}.init"))).unwrap(),
        );
    }
    let l = decode(p.split_inclusive(|b| *b == 247)).unwrap().remove(0);
    assert_eq!(
        (l.unit, l.patches.len(), l.timbres.len(), l.rhythms.len()),
        (17, 1, 1, 1)
    );
    assert_eq!(l.timbres[0].number, 127);
    assert_eq!(l.patches[0].rhythm_channel, 9);
    for (i, part) in l.patches[0].parts.iter().enumerate() {
        assert_eq!(
            (part.timbre, part.channel, part.level, part.pan),
            (i as u8, i as u8, 127, 7)
        );
    }
    let keys = &l.rhythms[0].instruments;
    assert_eq!(
        keys.iter()
            .filter(|x| x.media == 0 && x.tone == 128)
            .count(),
        39
    );
    assert_eq!(
        keys.iter().filter(|x| x.media == 2 && x.tone == 2).count(),
        23
    );
    assert_eq!((keys[7].key, keys[7].mute), (42, 46));
    assert_eq!(
        (keys[20].key, keys[20].source, keys[20].coarse),
        (55, 49, 12)
    );
    assert_eq!((keys[41].key, keys[41].tone, keys[41].source), (76, 28, 70));
}
