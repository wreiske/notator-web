use son_parser::{
    device::Change,
    file_ops::new_song,
    hr16::decode,
    image::{track_slot, Event, TICK_ORIGIN as T},
    sysex::pack_sysex_event,
    view::build_song_data,
};

fn pack(memory: &[u8]) -> Vec<u8> {
    let mut bytes = vec![0xf0, 0, 0, 14, 1, 0];
    let mut bits = 0;
    let mut word = 0u16;
    for &byte in memory {
        word = (word << 8) | byte as u16;
        bits += 8;
        while bits >= 7 {
            bits -= 7;
            bytes.push(((word >> bits) & 127) as u8);
        }
    }
    if bits != 0 {
        bytes.push(((word << (7 - bits)) & 127) as u8);
    }
    bytes.push(0xf7);
    bytes
}

fn fixture() -> Vec<u8> {
    let mut data = vec![0; 0x400];
    data[0xc8..=0xca].copy_from_slice(&[9, 1, 1]);
    data[0xcc..0xdc].copy_from_slice(&[
        36, 38, 42, 44, 46, 39, 67, 68, 48, 45, 41, 63, 51, 49, 65, 62,
    ]);
    data[0xdd] = 1;
    data[0xe7..0xec].copy_from_slice(b" 2.00");
    data[0xfe..0x100].copy_from_slice(&[0x27, 0xb5]);
    data[0x2d8] = 105;
    data[0x210..0x212].copy_from_slice(&0x8600u16.to_be_bytes());
    data.extend_from_slice(&[60, 0, 0x02, 0]);
    data.extend_from_slice(&[4, 0xe3, 0xd1].repeat(16));
    data.extend_from_slice(&[128, 112, 33, 224, 0, 224, 128, 255]);
    data[0x302..0x304].copy_from_slice(&0x863cu16.to_be_bytes());
    data.extend_from_slice(&[7, 0, 150, 8, 8, 140, 255]);
    let free = 0x8200u16 + data.len() as u16;
    data[0x2cd..0x2cf].copy_from_slice(&free.to_le_bytes());
    data[0x2d1..0x2d3].copy_from_slice(&(0xff00 - free).to_le_bytes());
    data
}

#[test]
fn directory_kit_clocks_and_song_steps() {
    let data = fixture();
    let m = decode(&pack(&data)).unwrap();
    assert_eq!((m.channel, m.click, m.triggers[15]), (9, 0, 62));
    assert_eq!(m.version.as_deref(), Some("2.00"));
    assert!(m.receive && m.transmit && m.program_select && !m.manual);
    let p = &m.patterns[0];
    assert_eq!((p.number, p.clocks, p.stored_beats), (8, 192, 2));
    let pad = &p.pads[0];
    assert_eq!(
        (pad.voice, pad.volume, pad.output, pad.pan, pad.tune),
        (5, 99, 2, 6, 1)
    );
    assert_eq!(
        p.hits
            .iter()
            .map(|h| (h.clock, h.pad, h.dynamic))
            .collect::<Vec<_>>(),
        vec![(0, 0, 7), (0, 1, 2), (96, 0, 0)]
    );
    assert_eq!(m.songs[0].steps, [150, 8, 8, 140]);
    let mut early = data;
    early.extend_from_slice(&[255; 7]);
    early[0xe7..0xec].fill(255);
    early[0x402] = 3;
    let p = decode(&pack(&early)).unwrap();
    assert!(p.version.is_none());
    assert_eq!(p.patterns[0].clocks, 192);
    assert_eq!(p.patterns[0].stored_beats, 3);
}

#[test]
fn malformed_directories_fail_closed_and_record_damage_is_local() {
    let data = fixture();
    let bytes = pack(&data);
    for i in 0..bytes.len() {
        assert!(decode(&bytes[..i]).is_err());
    }
    for (index, value) in [
        (0xfe, 0),
        (0x2d1, 9),
        (0x2cd, 22),
        (0x210, 0x85),
        (0x302, 0xff),
        (0x303, 0),
        (0xca, 2),
        (0xcd, 128),
    ] {
        let mut bad = data.clone();
        bad[index] = value;
        assert!(decode(&pack(&bad)).is_err(), "{index:x}");
    }
    for (index, value) in [
        (0x400, 90),
        (0x402, 0x1a),
        (0x404, 49),
        (0x405, 100),
        (0x406, 224),
        (0x435, 255),
        (0x43b, 0),
    ] {
        let mut bad = data.clone();
        bad[index] = value;
        let m = decode(&pack(&bad)).unwrap();
        assert!(m.patterns.is_empty());
        assert_eq!(m.invalid_patterns, [8]);
        assert_eq!(m.songs[0].steps, [150, 8, 8, 140]);
    }
    let mut bad = data;
    bad[0x43e] = 255;
    let m = decode(&pack(&bad)).unwrap();
    assert_eq!(m.invalid_songs, [0]);
    assert_eq!(m.patterns.len(), 1);
    let mut bad = bytes;
    bad[10] = 0x80;
    assert!(decode(&bad).is_err());
}

#[test]
fn selections_and_backup_banks_do_not_mutate_the_song() {
    let mut image = new_song();
    image.set_param_u8(0x324, 0);
    for pattern in [1, 2] {
        let slot = track_slot(pattern, 0);
        image.create_track(slot);
        let t = image.track_mut(slot).unwrap();
        t.header[3] = 0;
        t.events = vec![
            pack_sysex_event(T + 12, &pack(&fixture())).unwrap(),
            pack_sysex_event(T + 16, &[240, 0, 0, 14, 1, 1, 0, 8, 247]).unwrap(),
            Event::new(12, 8, T + 24, 0, 8, 16),
        ];
    }
    let original = image.to_bytes();
    let setup = build_song_data(&image).hr16.unwrap();
    assert!(setup.warnings.is_empty());
    assert_eq!(setup.banks.len(), 2);
    assert_eq!(setup.timeline.len(), 3);
    assert_eq!(setup.timeline[0].file_tick, 12);
    assert!(matches!(
        setup.timeline[0].change,
        Change::Load { index: 0 }
    ));
    assert!(matches!(
        setup.timeline[1].change,
        Change::Select {
            song: false,
            number: 8
        }
    ));
    assert!(matches!(
        setup.timeline[2].change,
        Change::Program {
            channel: 8,
            program: 8
        }
    ));
    assert_eq!(image.to_bytes(), original);
}

fn round_trip(memory: &son_parser::hr16::Memory, is_song: bool, number: u8) -> usize {
    let smf = son_parser::midi_export::export_hr16_midi(memory, is_song, number).unwrap();
    let mut img = new_song();
    img.set_param_u8(0x32f, 0);
    let report = son_parser::midi_import::import_midi(&mut img, 1, &smf).unwrap();
    assert_eq!((report.format, report.file_ppqn), (0, 96));
    let mut clock = 0;
    let mut expected = Vec::new();
    let steps = if is_song {
        memory
            .songs
            .iter()
            .find(|s| s.number == number)
            .unwrap()
            .steps
            .clone()
    } else {
        vec![number]
    };
    for n in steps {
        if n >= 100 {
            continue;
        }
        let p = memory.patterns.iter().find(|p| p.number == n).unwrap();
        for h in &p.hits {
            expected.push((
                T + 2 * (clock + h.clock),
                if memory.channel == 0 {
                    9
                } else {
                    memory.channel - 1
                },
                memory.triggers[h.pad as usize],
                h.dynamic * 16 + 15,
            ));
        }
        clock += p.clocks;
    }
    let mut actual = Vec::new();
    for slot in report.imported_slots {
        for ev in &img.track(slot).unwrap().events {
            if ev.status() == 9 && ev.data2() > 0 {
                actual.push((ev.position(), ev.channel(), ev.data1(), ev.data2()));
            }
        }
    }
    actual.sort_unstable();
    expected.sort_unstable();
    assert_eq!(actual.len(), expected.len());
    for (a, b) in actual.iter().zip(&expected) {
        assert_eq!(a, b);
    }
    actual.len()
}

#[test]
fn recover_midi_with_simultaneous_hits_tempo_and_tail() {
    let mut m = decode(&pack(&fixture())).unwrap();
    assert_eq!(round_trip(&m, false, 8), 3);
    assert_eq!(round_trip(&m, true, 0), 6);
    m.songs[0].steps = vec![140, 8, 150, 8];
    m.channel = 0;
    assert_eq!(round_trip(&m, true, 0), 6);
    let file = son_parser::midi_export::export_hr16_midi(&m, true, 0).unwrap();
    assert_eq!(file.windows(3).filter(|a| *a == [0xff, 81, 3]).count(), 2);
    assert_eq!(&file[file.len() - 4..], &[95, 255, 47, 0]);
    m.songs[0].steps.push(1);
    assert!(son_parser::midi_export::export_hr16_midi(&m, true, 0).is_err());
    m.songs[0].steps.clear();
    assert!(son_parser::midi_export::export_hr16_midi(&m, true, 0).is_err());
}

#[test]
fn local_memory_messages_round_trip() {
    let Ok(dir) = std::env::var("SON_HR16_DUMPS") else {
        return;
    };
    let mut counts = [0; 6];
    for path in std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()) {
        if path.extension().and_then(|s| s.to_str()) != Some("syx") {
            continue;
        }
        let m = decode(&std::fs::read(path).unwrap()).unwrap();
        counts[0] += 1;
        for p in &m.patterns {
            if p.clocks == 0 {
                continue;
            }
            counts[1] += 1;
            counts[2] += round_trip(&m, false, p.number);
        }
        for s in &m.songs {
            if !s.steps.iter().any(|n| *n < 100)
                || s.steps
                    .iter()
                    .any(|n| *n < 100 && !m.patterns.iter().any(|p| p.number == *n && p.clocks > 0))
            {
                assert!(son_parser::midi_export::export_hr16_midi(&m, true, s.number).is_err());
                counts[5] += 1;
                continue;
            }
            counts[3] += 1;
            counts[4] += round_trip(&m, true, s.number);
        }
    }
    eprintln!("HR-16 dumps, patterns, hits, songs, hits, unavailable: {counts:?}");
    assert!(counts[0] > 0);
}
