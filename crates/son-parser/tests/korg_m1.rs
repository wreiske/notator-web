use son_parser::{
    file_ops::new_song,
    image::{track_slot, Event, TICK_ORIGIN as T},
    korg_m1::{decode, Change},
    sysex::pack_sysex_event,
    view::build_song_data,
};

fn packet(f: u8, prefix: &[u8], bytes: &[u8]) -> Vec<u8> {
    let mut result = vec![240, 66, 51, 25, f];
    result.extend_from_slice(prefix);
    for group in bytes.chunks(7) {
        result.push(
            group
                .iter()
                .enumerate()
                .fold(0, |m, (i, b)| m | ((b >> 7) << i)),
        );
        result.extend(group.iter().map(|b| b & 127));
    }
    result.push(247);
    result
}

fn patch() -> Vec<u8> {
    let mut data = vec![0; 143];
    data[..10].copy_from_slice(b"Bass\x00Two  ");
    data[10..16].copy_from_slice(&[1, 0, 16, 255, 15, 1]);
    data
}
fn combo() -> Vec<u8> {
    let mut data = vec![0; 124];
    data[..10].copy_from_slice(b"Scene No 1");
    data[10] = 4;
    for t in data[36..].chunks_exact_mut(11) {
        t[10] = 16;
    }
    data[36..47].copy_from_slice(&[3, 90, 244, 234, 0x85, 93, 23, 127, 3, 1, 13]);
    data
}
fn global() -> Vec<u8> {
    let mut data = vec![0; 861];
    data[0] = 255;
    data[1] = 3;
    data[21..28].copy_from_slice(&[4, 41, 3, 136, 99, 157, 0]);
    data[28..35].copy_from_slice(&[3, 24, 5, 0, 0, 0, 0]);
    data
}

#[test]
fn reads_both_m1_oscillators_after_unpacking_and_isolates_bad_contours() {
    let mut data = patch();
    data[11] = 3;
    data[16..19].copy_from_slice(&[244, 206, 99]);
    data[32] = 251;
    data[71..75].copy_from_slice(&[54, 72, 248, 55]);
    data[77..86].copy_from_slice(&[226, 1, 90, 10, 208, 70, 230, 32, 157]);
    data[86..92].copy_from_slice(&[82, 48, 246, 207, 10, 63]);
    data[92..99].copy_from_slice(&[1, 99, 2, 94, 3, 70, 4]);
    data[101] = 0x55;
    data[102] = 0xcc;
    data[126] = 70;
    data[132..139].copy_from_slice(&[5, 92, 9, 80, 31, 63, 82]);
    let mut bank = data.repeat(50);
    bank[143 + 138] = 100;
    let decoded = decode(&packet(0x4c, &[2], &bank)).unwrap();
    let p = &decoded.programs[0];
    assert!(p.mono && p.hold);
    assert_eq!(p.bend, Some(-5));
    let voices = p.oscillators.as_ref().unwrap();
    assert_eq!(voices.len(), 2);
    let (a, b) = (&voices[0], &voices[1]);
    assert_eq!((a.interval, a.detune, a.delay), (0, 0, 0));
    assert_eq!((a.level, a.velocity, a.key_track), (82, -49, -10));
    assert_eq!((a.key_mask, a.velocity_mask), (0x55, 0xcc));
    assert_eq!((a.cutoff, a.filter_track, a.filter_velocity), (54, -8, -30));
    assert_eq!(a.filter, [1, 90, 10, -48, 70, -26, 32, -99]);
    assert_eq!(a.amp, [1, 99, 2, 94, 3, 70, 4]);
    assert_eq!((b.interval, b.detune, b.delay, b.level), (-12, -50, 99, 70));
    assert_eq!(b.amp, [5, 92, 9, 80, 31, 63, 82]);
    assert!(decoded.programs[1].oscillators.is_none());
    assert_eq!(decoded.programs[1].name, p.name);
    assert_eq!(decoded.programs[49], *p);
    data[10] = 0;
    data[16..19].fill(255);
    let single = decode(&packet(0x40, &[], &data)).unwrap();
    assert_eq!(single.programs[0].oscillators.as_ref().unwrap(), std::slice::from_ref(a));
}

#[test]
fn separate_pitch_control_and_filter_timing_survive_packing() {
    let mut d = patch();
    d[19..27].copy_from_slice(&[0xe1, 8, 12, 99, 0x42, 20, 10, 44]);
    d[27..32].copy_from_slice(&[244, 25, 157, 80, 245]);
    d[33..38].copy_from_slice(&[157, 97, 1, 13, 2]);
    d[63..71].copy_from_slice(&[157, 7, 99, 5, 18, 228, 230, 255]);
    d[103..111].copy_from_slice(&[222, 0, 4, 9, 41, 99, 0, 157]);
    d[115..117].copy_from_slice(&[33, 91]);
    d[139..141].copy_from_slice(&[0x88, 0x31]);
    let p = decode(&packet(0x40, &[], &d)).unwrap().programs.remove(0);
    let m = p.modulation.unwrap();
    assert_eq!(m.pitch, [0xe1, 8, 12, 99]);
    assert_eq!(m.filter, [0x42, 20, 10, 44]);
    assert_eq!(m.pressure, [-12, 25, -99, 80, -11]);
    assert_eq!(m.joystick, [-99, 97, 1, 13, 2]);
    let voices = p.oscillators.unwrap();
    assert_eq!(voices[0].pitch, Some([-99, 7, 99, 5, 18, -28, -26, -1]));
    let b = &voices[1];
    assert_eq!(b.pitch, Some([-34, 0, 4, 9, 41, 99, 0, -99]));
    assert_eq!((b.filter_time_key, b.filter_time_velocity), (33, 91));
    assert_eq!((b.filter_key_mask, b.filter_velocity_mask), (0x88, 0x31));
    // One unsupported contour needn't take down the other oscillator.
    d[64] = 255;
    d[27] = 13;
    let bad = decode(&packet(0x40, &[], &d)).unwrap().programs.remove(0);
    assert!(bad.modulation.is_none());
    let other = bad.oscillators.unwrap();
    assert!(other[0].pitch.is_none());
    assert_eq!(&other[1], b);
}

#[test]
fn both_bank_sizes_and_edit_buffers_decode_signed_high_bits() {
    for (count, flags) in [(50, 2), (100, 0)] {
        let data = decode(&packet(76, &[flags], &patch().repeat(count))).unwrap();
        assert_eq!(data.global_channel, 3);
        assert_eq!(data.programs.len(), count);
        let p = &data.programs[count - 1];
        assert_eq!(p.name, "Bass Two");
        assert_eq!(
            (p.mode, p.octave, p.second, p.second_octave),
            (1, -1, Some(15), 1)
        );
        let data = decode(&packet(77, &[flags | 1], &combo().repeat(count))).unwrap();
        assert!(data.card);
        assert_eq!(data.combinations.len(), count);
        let c = &data.combinations[count - 1];
        assert_eq!(c.parts.len(), 1);
        let t = &c.parts[0];
        assert_eq!(
            (
                t.index,
                t.channel,
                t.transpose,
                t.detune,
                t.instrument_pan,
                t.program_changes
            ),
            (0, 13, -12, -22, true, true)
        );
    }
    assert!(decode(&packet(64, &[], &patch())).unwrap().buffer);
    assert!(decode(&packet(73, &[], &combo())).unwrap().buffer);
}

#[test]
fn full_memory_boundaries_and_drum_keys_are_validated() {
    let mut raw = global();
    raw.extend(combo().repeat(50));
    raw.extend(patch().repeat(50));
    raw.extend(vec![0; 1522 + 4 * 133]);
    let bytes = packet(80, &[2, 5, 1], &raw);
    let m = decode(&bytes).unwrap();
    assert_eq!(m.combinations[49].name, "Scene No 1");
    assert_eq!(m.programs[49].name, "Bass Two");
    let g = m.global.unwrap();
    assert_eq!((g.tune, g.transpose), (-1, 3));
    assert_eq!(g.kits[0][0].key, 24);
    let d = &g.kits[0][1];
    assert_eq!((d.key, d.tune, d.level, d.decay), (41, -120, 99, -99));
    assert!(decode(&packet(80, &[2, 4, 1], &raw)).is_err());
    for n in [0, 1, 4, 6, 7, 11, 138, 672, bytes.len() - 1] {
        assert!(decode(&bytes[..n]).is_err());
    }
    let mut corrupt = bytes;
    corrupt[22] = 0x8a;
    assert!(decode(&corrupt).is_err());
    let mut kit = global();
    kit[29] = 41;
    assert!(decode(&packet(81, &[0], &kit)).is_err());
    assert!(decode(&[240, 66, 51, 25, 35, 247]).is_err());
    assert!(decode(&packet(76, &[0], &patch())).is_err());
}

#[test]
fn setup_follows_the_active_arrangement_and_does_not_change_the_file() {
    let mut image = new_song();
    image.set_param_u8(0x324, 0);
    for pattern in [1, 2] {
        let slot = track_slot(pattern, 0);
        image.create_track(slot);
        let track = image.track_mut(slot).unwrap();
        track.header[3] = 0;
        track.events = vec![
            pack_sysex_event(T + 24, &packet(77, &[2], &combo().repeat(50))).unwrap(),
            pack_sysex_event(T + 28, &[240, 66, 51, 25, 78, 0, 16, 247]).unwrap(),
            Event::new(12, 4, T + 96, 0, 3, 16),
            Event::new(9, 60, T + 144, 88, 13, 16),
        ];
    }
    let original = image.to_bytes();
    let song = build_song_data(&image);
    let m = song.korg_m1.unwrap();
    assert!(m.warnings.is_empty());
    assert_eq!(m.banks.len(), 2);
    assert_eq!(m.timeline.len(), 3);
    assert_eq!(m.timeline[0].file_tick, 24);
    assert!(matches!(m.timeline[0].change, Change::Load { index: 0 }));
    assert!(matches!(
        m.timeline[1].change,
        Change::Mode {
            channel: 3,
            mode: 0
        }
    ));
    assert!(matches!(
        m.timeline[2].change,
        Change::Program {
            channel: 3,
            program: 4
        }
    ));
    assert_eq!(image.to_bytes(), original);
}
