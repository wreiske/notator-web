use son_parser::{
    device::Change,
    file_ops::new_song,
    image::{track_slot, Event, SonImage, TICK_ORIGIN as T},
    sound_canvas::{decode, Library},
    sysex::pack_sysex_event,
    view::build_song_data,
};

fn packet(unit: u8, area: u8, offset: usize, bytes: &[u8]) -> Vec<u8> {
    let mut data = vec![
        240,
        65,
        unit,
        66,
        18,
        area,
        (offset / 128) as u8,
        (offset % 128) as u8,
    ];
    data.extend_from_slice(bytes);
    let sum = data[5..].iter().fold(0u8, |a, x| a.wrapping_add(*x));
    data.extend([sum.wrapping_neg() & 127, 247]);
    data
}
fn bulk(unit: u8, area: u8, offset: usize, data: &[u8], size: usize) -> Vec<Vec<u8>> {
    let nibbles = data
        .iter()
        .flat_map(|n| [n >> 4, n & 15])
        .collect::<Vec<_>>();
    nibbles
        .chunks(size)
        .enumerate()
        .map(|(i, c)| packet(unit, area, offset + i * size, c))
        .collect()
}
fn patch() -> Vec<u8> {
    let mut b = vec![0; 1864];
    b[..8].copy_from_slice(&[4, 0, 123, 84, 66, 64, 64, 0]);
    b[8..16].copy_from_slice(b"Test Rig");
    b[24] = 2;
    b[42..48].copy_from_slice(&[2, 2, 0, 80, 64, 0]);
    b[50..58].copy_from_slice(&[2, 0, 80, 8, 80, 3, 19, 0]);
    for (i, p) in b[72..].chunks_exact_mut(112).enumerate() {
        p[..16].copy_from_slice(&[
            0,
            34 + i as u8,
            0xfd,
            0xff,
            i as u8,
            129,
            63,
            130,
            90,
            47,
            64,
            95,
            21,
            108,
            10,
            80,
        ]);
        p[16..38].fill(64);
        p[26] = 52;
        p[38..40].copy_from_slice(&[16, 17]);
        for n in 0..6 {
            p[40 + n * 12..52 + n * 12].copy_from_slice(&[64, 64, 64, 0, 64, 0, 0, 0, 64, 0, 0, 0]);
        }
        p[45] = 10;
        p[52] = 76;
        p[69] = 7;
        p[89] = 31;
    }
    b[72 + 5] = 0xd0; // map 2, single, poly
    b[72 + 112 + 5] = 1; // mono, limited
    b[72 + 224 + 4] = 16;
    b
}
fn drum() -> Vec<u8> {
    let mut d = vec![0; 908];
    d[896..902].copy_from_slice(b"Studio");
    for (row, v) in [65, 110, 2, 53, 44, 11, 17].iter().enumerate() {
        d[row * 128 + 42] = *v;
    }
    d
}
fn parse(data: &[Vec<u8>]) -> Vec<Library> {
    decode(data.iter().map(Vec::as_slice)).unwrap()
}

#[test]
fn high_first_nibbles_can_cross_a_packet_boundary_and_a_base_128_page() {
    let mut packets = bulk(0, 72, 0, &patch(), 127);
    packets.extend(bulk(0, 73, 2048, &drum(), 121));
    packets.extend(bulk(4, 73, 0, &drum(), 111));
    packets.reverse();
    packets.push(packets.last().unwrap().clone());
    let banks = parse(&packets);
    assert_eq!(banks.len(), 2);
    let lib = &banks[0];
    assert_eq!(lib.system.as_ref().unwrap().volume, 123);
    let common = lib.common.as_ref().unwrap();
    assert_eq!(common.name, "Test Rig");
    assert_eq!(common.chorus[2], 80);
    assert_eq!(lib.parts.len(), 16);
    let p = &lib.parts[0];
    let mix = p.mix.as_ref().unwrap();
    let ctrl = p.controls.as_ref().unwrap();
    assert_eq!(ctrl.cc, [16, 17]);
    assert_eq!(ctrl.wheel.lfo[0].pitch, 10);
    assert_eq!(ctrl.bend.pitch, 12);
    assert_eq!(ctrl.pressure.lfo[0].pitch, 7);
    assert_eq!(ctrl.cc1.cutoff, -33);
    assert_eq!(
        (p.number, p.channel, p.program, p.receive, p.poly, p.assign),
        (1, 1, 35, 253, false, 1)
    );
    assert_eq!(
        (
            mix.level,
            mix.pan,
            mix.shift,
            mix.fine,
            mix.depth,
            mix.scale[0],
            mix.bend
        ),
        (90, 47, -1, 2, 95, -12, Some(12))
    );
    assert_eq!(lib.parts[1].channel, 16);
    assert_eq!((lib.parts[9].channel, lib.parts[9].rhythm), (0, 2));
    assert_eq!(lib.kits.len(), 1);
    let kit = &lib.kits[0];
    assert_eq!(
        (kit.name.as_str(), kit.number, kit.keys.len()),
        ("Studio", 2, 62)
    );
    let h = &kit.keys[42 - 27];
    assert_eq!(
        (h.note, h.level, h.group, h.receive, h.gate),
        (42, 110, 2, true, true)
    );
    assert_eq!(banks[1].unit, 4);
    assert_eq!(banks[1].kits[0].number, 1);
    assert!(banks[1].parts.is_empty());
}

#[test]
fn missing_and_conflicting_regions_are_local_to_a_single_part() {
    let mut packets = bulk(0, 72, 0, &patch(), 16);
    packets
        .retain(|p| !((144 + 224)..(144 + 448)).contains(&(128 * p[6] as usize + p[7] as usize)));
    packets.push(packet(0, 72, 144 + 448, &[1]));
    packets.push(packet(0, 72, 144 + 448, &[0]));
    let banks = parse(&packets);
    let lib = &banks[0];
    assert_eq!((lib.parts.len(), lib.incomplete, lib.conflicts), (14, 1, 1));
    assert_eq!((lib.parts[0].number, lib.parts[0].program), (3, 37));
    assert_eq!(lib.parts[9 - 2].rhythm, 2);
    let mut bad = patch();
    bad[72 + 5] = 0x70;
    bad[72 + 112 + 12] = 120;
    let p = parse(&bulk(0, 72, 0, &bad, 128));
    assert_eq!((p[0].parts.len(), p[0].invalid), (15, 1));
    assert!(p[0].parts[0].mix.is_none());
}

#[test]
fn standalone_assignments_and_backups_use_the_right_track_port_and_device() {
    let base = 0x16 * 128;
    let p = vec![
        packet(5, 64, base, &[0, 62]),
        packet(5, 64, base + 2, &[11, 0]),
        packet(5, 64, base + 21, &[0]),
        packet(5, 64, base + 25, &[80]),
        packet(7, 64, base, &[0, 34]),
    ];
    let mut image = new_song();
    image.set_param_u8(0x324, 0);
    for pattern in [1, 2] {
        let slot = track_slot(pattern, 0);
        image.create_track(slot);
        let track = image.track_mut(slot).unwrap();
        track.header[3] = 0;
        track.events = p
            .iter()
            .enumerate()
            .map(|(i, b)| pack_sysex_event(T + i as u32 + 1, b).unwrap())
            .collect();
        track.events.push(Event::new(12, 46, T + 30, 0, 11, 16));
    }
    let bytes = image.to_bytes();
    let setup = build_song_data(&image).sound_canvas.unwrap();
    assert_eq!(setup.libraries.len(), 4);
    let l = &setup.libraries[0];
    assert_eq!(
        (l.slot, l.unit, l.complete_playback, l.last_load),
        (32, 5, true, 4)
    );
    let part = &l.parts[0];
    assert_eq!(
        (part.channel, part.program, part.number, part.receive),
        (11, 62, 6, 127)
    );
    assert!(!part.defaults);
    assert_eq!(part.mix.as_ref().unwrap().level, 80);
    assert!(setup.libraries[1].parts[0].defaults);
    assert!(!setup.libraries[2].complete_playback);
    assert_eq!(setup.tone_loads.len(), 2);
    let load = &setup.tone_loads[0];
    assert_eq!(
        (load.file_tick, load.before, load.number, load.unit),
        (1, 0, 6, 5)
    );
    assert_eq!(load.address, (0x40 * 16384 + base + 1) as u32);
    assert_eq!(setup.programs.len(), 1);
    assert!(matches!(
        setup.programs[0].change,
        Change::Program { program: 46, .. }
    ));
    assert_eq!(image.to_bytes(), bytes);
}
#[test]
fn controller_destinations_have_independent_addressing_and_defaults() {
    let bank = parse(&[
        packet(5, 64, 0x12 * 128, &[0, 71]),
        packet(5, 64, 0x22 * 128 + 4, &[24]),
        packet(5, 64, 0x22 * 128 + 0x10, &[76]),
        packet(5, 64, 0x22 * 128 + 0x20, &[61, 70, 48]),
        packet(5, 64, 0x22 * 128 + 0x5a, &[42]),
    ]);
    let p = &bank[0].parts[0];
    let ctrl = p.controls.as_ref().unwrap();
    assert_eq!(ctrl.cc, [16, 17]);
    assert_eq!(ctrl.wheel.lfo[0].pitch, 24);
    assert_eq!(ctrl.pressure.pitch, -3);
    assert_eq!((ctrl.pressure.cutoff, ctrl.pressure.amplitude), (6, -16));
    assert_eq!(ctrl.cc2.lfo[1].amplitude, 42);
    assert_eq!(p.mix.as_ref().unwrap().bend, Some(12));
}

#[test]
fn program_order_is_retained_when_a_tone_write_splits_a_tick() {
    let mut image = new_song();
    image.set_param_u8(0x324, 0);
    // A track's serial delay can put adjacent PCs on different ticks.
    // Use parallel tracks to exercise the true equal-tick ordering.
    let bytes = packet(3, 64, 0x11 * 128, &[0, 24]);
    for (i, event) in [
        Event::new(12, 81, T + 5, 0, 0, 16),
        pack_sysex_event(T + 5, &bytes).unwrap(),
        Event::new(11, 0, T + 5, 8, 0, 16),
        Event::new(12, 39, T + 5, 0, 0, 16),
    ]
    .into_iter()
    .enumerate()
    {
        let slot = track_slot(1, i as u16);
        image.create_track(slot);
        let track = image.track_mut(slot).unwrap();
        track.header[3] = 0;
        track.events = vec![event];
    }
    let setup = build_song_data(&image).sound_canvas.unwrap();
    assert_eq!(setup.programs.len(), 3);
    assert!(matches!(
        setup.programs[1].change,
        Change::Bank {
            channel: 0,
            bank: 8
        }
    ));
    assert_eq!(setup.tone_loads.len(), 1);
    assert!(setup.programs.iter().all(|m| m.file_tick == 5));
    assert_eq!(setup.tone_loads[0].file_tick, 5);
    assert_eq!(setup.tone_loads[0].before, 1);
}

#[test]
fn invalid_dumps_and_unbounded_packet_counts_are_rejected() {
    let mut wrong = packet(0, 72, 0, &[0, 0]);
    wrong[8] ^= 1;
    for data in [
        wrong,
        packet(8, 72, 0, &[16]),
        packet(32, 72, 0, &[0]),
        packet(0, 72, 3727, &[0, 1]),
        packet(0, 73, 2047, &[0]),
        packet(0, 73, 4096, &[1]),
        packet(0, 72, 0, &[1; 129]),
        vec![240, 247],
    ] {
        assert!(decode([data.as_slice()]).is_err())
    }
    let p = packet(1, 72, 0, &[1]);
    assert!(decode(std::iter::repeat_n(p.as_slice(), 1025)).is_err());
}

// Optional local captures. Keep commercial setups and all names out of test output.
#[test]
fn archived_sound_canvas_banks_preserve_every_song_byte() {
    let Some(paths) = std::env::var_os("SON_GS_PAIRS") else {
        return;
    };
    let (mut songs, mut parts, mut kits, mut missing, mut mono, mut rx) = (0, 0, 0, 0, 0, 0);
    for folder in std::env::split_paths(&paths) {
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if !path.to_string_lossy().ends_with(".in.SON") {
                continue;
            }
            let data = std::fs::read(path).unwrap();
            let image = SonImage::parse(&data).unwrap();
            let Some(setup) = build_song_data(&image).sound_canvas else {
                continue;
            };
            assert_eq!(image.to_bytes(), data);
            for b in setup.libraries {
                songs += 1;
                parts += b.parts.len();
                kits += b.kits.len();
                missing += b.incomplete;
                for p in b.parts {
                    assert!((1..=16).contains(&p.number));
                    if !p.poly {
                        mono += 1
                    }
                    if p.receive != 255 || p.pedals != 255 {
                        rx += 1
                    }
                }
                for map in b.kits {
                    assert_eq!(map.keys.len(), 62)
                }
            }
        }
    }
    assert!(parts > 0);
    eprintln!("{songs} GS setups, {parts} parts, {kits} kits, {missing} incomplete blocks, {mono} mono, {rx} receive masks");
}
