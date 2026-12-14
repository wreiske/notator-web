use son_parser::event_editor::{apply, snapshot, EventEdit as E, Field as F, Insert, MatrixNote};
use son_parser::file_ops::new_song;
use son_parser::image::{track_slot, Event, SonImage, TICK_ORIGIN as T};
use son_parser::options::P_HI_RES_1536;

fn edit(img: &mut SonImage, slot: u16, e: E) -> Option<usize> {
    let old = snapshot(img, slot).unwrap();
    apply(img, slot, old.source_slot, &old.revision, e).unwrap()
}
fn set(img: &mut SonImage, slot: u16, index: usize, field: F, value: i32) {
    edit(
        img,
        slot,
        E::Set {
            index,
            field,
            value,
        },
    );
}
fn add(img: &mut SonImage, slot: u16, tick: i32, record: Insert) -> usize {
    edit(
        img,
        slot,
        E::Insert {
            file_tick: tick,
            record,
        },
    )
    .unwrap()
}

#[test]
fn edit_wait_preserves_position_and_undo_across_the_eighth_bit() {
    use son_parser::sysex::{decode_sysex_handshake, SysExHandshake as H};
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let packet = Event::new(15, 125, T - 8, 3, 4, 18);
    let original = Event::new(7, 125, T - 1, 127, 5, 29);
    let note = Event::new(9, 64, T + 10, 91, 6, 3);
    let before = vec![packet, original, note];
    img.track_mut(slot).unwrap().events = before.clone();
    let initial = snapshot(&img, slot).unwrap();
    for op in [
        E::Handshake { index: 0, command: 125, value: 1 },
        E::Handshake { index: 1, command: 124, value: 1 },
        E::Handshake { index: 1, command: 126, value: 256 },
        E::Handshake { index: 2, command: 127, value: 0 },
        E::Set { index: 1, field: F::Data2, value: -1 },
        E::Set { index: 1, field: F::FileTick, value: 22 },
        E::Set { index: 1, field: F::Channel, value: 0 },
    ] {
        assert!(apply(&mut img, slot, slot, &initial.revision, op).is_err());
        assert_eq!(img.track(slot).unwrap().events, before);
    }
    let op = E::Handshake { index: 1, command: 127, value: 128 };
    assert_eq!(edit(&mut img, slot, op), Some(1));
    let mut expected = before.clone();
    expected[1] = Event::new(7, 127, T - 1, 0, 13, 29);
    assert_eq!(img.track(slot).unwrap().events, expected);
    assert_eq!(decode_sysex_handshake(&expected[1]), Some(H::WaitBytesRestart { count: 0 }));
    assert!(apply(&mut img, slot, slot, &initial.revision, E::Undo).is_err());
    edit(&mut img, slot, E::Undo);
    assert_eq!(img.track(slot).unwrap().events, before);
    for (field, value, effective) in [
        (F::Data2, 255, H::WaitEox { timeout_units: 255 }),
        (F::Data1, 126, H::WaitBytesContinue { count: 127 }),
        (F::Data1, 120, H::IgnoreBytes { count: 255 }),
        (F::Data2, 127, H::IgnoreBytes { count: 127 }),
    ] {
        set(&mut img, slot, 1, field, value);
        let e = &img.track(slot).unwrap().events[1];
        assert_eq!(decode_sysex_handshake(e), Some(effective));
        assert_eq!((e.channel() & 7, e.position(), e.quant()), (5, T - 1, 29));
    }
}

#[test]
fn sysex_lead_edits_keep_layout_time_quant_and_handshake() {
    use son_parser::sysex::*;
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let mut syx = Event::new(15, 125, T + 23, 43, 7, 31);
    syx.ext = vec![
        Event::pack_ext([1, 2, 131, 132, 21, 23], 3),
        Event::pack_ext([5, 6, 7, 8, 25, 26], 4),
    ];
    let wait = encode_sysex_handshake(T + 33, SysExHandshake::WaitBytesRestart { count: 1 });
    img.track_mut(slot).unwrap().events = vec![syx.clone(), wait.clone()];
    for (field, value) in [(F::Data1, 126), (F::Data2, 0)] {
        set(&mut img, slot, 0, field, value);
    }
    syx.set_data1(126);
    syx.set_data2(0);
    assert_eq!(img.track(slot).unwrap().events, [syx.clone(), wait]);
    let snapshot = snapshot(&img, slot).unwrap();
    for (field, value) in [(F::Data1, -1), (F::Data2, 128), (F::Channel, 2), (F::FileTick, 13)] {
        let op = E::Set { index: 0, field, value };
        assert!(apply(&mut img, slot, snapshot.source_slot, &snapshot.revision, op).is_err());
    }

    let msg = unpack_sysex_event(&syx).unwrap();
    let layout = msg.storage.unwrap();
    assert_eq!((layout.early_markers, layout.short_blocks, layout.padding, layout.masked), (1, 1, 5, 1));
    assert!(!msg.has_eox);
    assert_eq!(msg.data, [126, 0, 1, 2, 3, 5, 6, 7, 8]);
    let original = syx.clone();
    assert!(update_sysex_event(&mut syx, &msg.data));
    assert_eq!(syx, original);
    assert!(!update_sysex_event(&mut syx, &[125, 0, 255]));
    assert_eq!(syx, original);
    let mut change = msg.data;
    change[4] = 9;
    assert!(update_sysex_event(&mut syx, &change));
    let mut expected = original;
    expected.ext[0][2] = 137;
    assert_eq!(syx, expected);
    assert!(update_sysex_event(&mut syx, &[240, 125, 2, 3, 247]));
    assert_eq!((syx.position(), syx.channel(), syx.quant()), (T + 23, 7, 31));
    assert!(unpack_sysex_event(&syx).unwrap().storage.is_none());
}

#[test]
fn impossible_sysex_lengths_do_not_send_the_tail_as_an_independent_message() {
    use son_parser::sysex::*;
    let mut img = new_song();
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let good = pack_sysex_event(T, &[125, 2, 3, 4]).unwrap();
    let wait = encode_sysex_handshake(T, SysExHandshake::WaitBytesContinue { count: 1 });
    let track = img.track_mut(slot).unwrap();
    for n in [0, 7] {
        let mut bad = good.clone();
        bad.ext[0] = Event::pack_ext([1, 2, 3, 4, 5, 6], n);
        let info = unpack_sysex_event(&bad).unwrap().storage.unwrap();
        assert_eq!(info.invalid, Some((1, n)));
        track.events = vec![good.clone(), wait.clone(), bad, wait.clone(), good.clone()];
        assert!(transmission(&track.events, 0).is_none());
        assert_eq!(transmissions(track).count(), 0);
        assert!(update_sysex_event(&mut track.events[2], &[125, 4, 5]));
        assert_eq!(transmissions(track).count(), 1);
    }
}
fn check_reopen(img: &SonImage, slot: u16) {
    let before = snapshot(img, slot).unwrap();
    let saved = img.to_bytes();
    let other = SonImage::parse(&saved).unwrap();
    let reopened = snapshot(&other, slot).unwrap();
    assert_eq!(before.events, reopened.events);
    assert_eq!(before.revision, reopened.revision);
    assert_eq!(before.source_slot, reopened.source_slot);
    assert_eq!(other.to_bytes(), saved);
}

#[test]
fn event_edits_keep_both_ends_and_their_extensions_even_in_a_pickup_on_a_linked_track() {
    let mut img = new_song();
    img.set_param_u8(P_HI_RES_1536, 1);
    let (src, ghost) = (track_slot(1, 0), track_slot(2, 4));
    img.create_track(src);
    img.create_track(ghost);
    img.track_mut(ghost).unwrap().header[0x14..0x16].copy_from_slice(&src.to_be_bytes());
    let mut on = Event::new(9, 60, T - 5, 100, 7, 13);
    on.ext.push(Event::pack_ext([1, 3, 7, 9, 8, 4], 6));
    img.track_mut(src).unwrap().events = vec![
        on.clone(),
        Event::new(11, 64, T + 1, 127, 1, 19),
        Event::new(8, 60, T + 5, 73, 7, 18),
    ];
    let orig = img.track(src).unwrap().clone();
    let header = img.track(ghost).unwrap().clone();
    let ss = snapshot(&img, ghost).unwrap();
    assert_eq!(ss.file_tick_scale, 2);
    assert_eq!(ss.events[0].file_tick, -5);
    assert_eq!(ss.events[2].partner, Some(0));
    set(&mut img, ghost, 0, F::FileTick, 3);
    assert_eq!(
        snapshot(&img, ghost)
            .unwrap()
            .events
            .iter()
            .map(|e| e.file_tick)
            .collect::<Vec<_>>(),
        [1, 3, 13]
    );
    assert_eq!(img.track(src).unwrap().events[1].ext, on.ext);
    assert_eq!(img.track(src).unwrap().events[2].data2(), 73);
    assert_eq!(img.track(src).unwrap().events[0], orig.events[1]);
    check_reopen(&img, ghost);
    let stale = img.to_bytes();
    assert!(apply(
        &mut img,
        ghost,
        src,
        &ss.revision,
        E::Delete { indices: vec![1] }
    )
    .is_err());
    assert_eq!(img.to_bytes(), stale);
    edit(&mut img, ghost, E::Undo);
    assert_eq!(img.track(src).unwrap(), &orig);
    edit(&mut img, ghost, E::Undo);
    set(&mut img, ghost, 2, F::FileTick, 17);
    set(&mut img, ghost, 2, F::Channel, 15);
    set(&mut img, ghost, 1, F::Data1, 48);
    for ev in &img.track(src).unwrap().events[1..] {
        assert_eq!((ev.channel(), ev.data1()), (15, 48));
    }
    set(&mut img, ghost, 1, F::Length, 1);
    set(&mut img, ghost, 2, F::ViaNoteOn, 1);
    let off = &img.track(src).unwrap().events[2];
    assert_eq!((off.position(), off.status(), off.data2()), (T + 4, 9, 0));
    set(&mut img, ghost, 2, F::Data2, 111);
    assert_eq!(img.track(src).unwrap().events[2].status(), 8);
    assert_eq!(img.track(ghost).unwrap(), &header);
    check_reopen(&img, ghost);
}

#[test]
fn multi_selection_copies_and_deletes_paired_events_only_once_and_turns_into_one_undo() {
    let mut img = new_song();
    let slot = track_slot(2, 7);
    let insert = Insert::Note {
        channel: 2,
        key: 60,
        velocity: 80,
        length: 31,
    };
    add(&mut img, slot, 0, insert);
    let orig = img.track(slot).unwrap().clone();
    edit(
        &mut img,
        slot,
        E::Shift {
            indices: vec![1, 0, 1],
            delta: 57,
            copy: true,
        },
    );
    let both = img.track(slot).unwrap().clone();
    assert_eq!(both.events.len(), 4);
    assert_eq!(both.events[3].position(), T + 88);
    edit(&mut img, slot, E::Delete { indices: vec![3] });
    assert_eq!(img.track(slot).unwrap(), &orig);
    edit(&mut img, slot, E::Undo);
    assert_eq!(img.track(slot).unwrap(), &both);
    check_reopen(&img, slot);
    let events = snapshot(&img, slot).unwrap();
    let saved = img.to_bytes();
    for bad in [
        E::Set {
            index: 1,
            field: F::FileTick,
            value: -1,
        },
        E::Set {
            index: 0,
            field: F::Length,
            value: i32::MAX,
        },
        E::Set {
            index: 0,
            field: F::Data2,
            value: 0,
        },
        E::Set {
            index: 0,
            field: F::Data1,
            value: 128,
        },
        E::Shift {
            indices: vec![0, 2],
            delta: -8000,
            copy: false,
        },
        E::Delete {
            indices: vec![0, 9],
        },
    ] {
        assert!(apply(&mut img, slot, slot, &events.revision, bad).is_err());
        assert_eq!(img.to_bytes(), saved);
    }
}

#[test]
fn command_values_round_trip_the_eighth_bit_precise_bpm_and_signed_relative_tempo() {
    let mut img = new_song();
    let slot = track_slot(1, 3);
    let commands = [
        (1, 1_283_456),
        (2, -37),
        (2, 115),
        (3, 8),
        (4, 11),
        (6, 94),
        (50, 17),
        (100, 250),
        (101, 1),
    ];
    for (i, (subtype, value)) in commands.iter().copied().enumerate() {
        add(
            &mut img,
            slot,
            1 + i as i32,
            Insert::Command {
                subtype,
                value,
                channel: 11,
            },
        );
    }
    let before = snapshot(&img, slot).unwrap();
    for (event, (sub, value)) in before.events.iter().zip(commands) {
        assert_eq!(event.command_value, Some(value));
        assert_eq!(event.data1, sub);
    }
    assert_eq!(before.events[0].ext_records, 1);
    assert_eq!((before.events[7].channel, before.events[7].data2), (8, 122));
    assert_eq!(before.events[5].channel, 11);
    let bytes = img.to_bytes();
    for (index, value) in [(0, 249999), (1, 128), (2, -129), (3, 0), (7, 0xf0), (8, 2)] {
        assert!(apply(
            &mut img,
            slot,
            slot,
            &before.revision,
            E::Set {
                index,
                field: F::Command,
                value
            }
        )
        .is_err());
        assert_eq!(img.to_bytes(), bytes);
    }
    check_reopen(&img, slot);
    set(&mut img, slot, 0, F::Command, 1_200_000);
    set(&mut img, slot, 7, F::Command, 252);
    let after = snapshot(&img, slot).unwrap();
    assert_eq!(after.events[0].ext_records, 1);
    assert_eq!(after.events[7].data2, 124);
    check_reopen(&img, slot);
}

#[test]
fn the_list_keeps_split_sysex_and_loop_markers_together() {
    let mut img = new_song();
    let slot = track_slot(2, 2);
    img.create_track(slot);
    img.track_mut(slot).unwrap().events = vec![
        Event::new(11, 7, T, 41, 6, 16),
        son_parser::sysex::pack_sysex_event(T + 1, &[0x7d, 1, 2, 3]).unwrap(),
        Event::new(7, 126, T + 2, 3, 0, 16),
        Event::new(4, 0, T + 384, 0, 0, 16),
    ];
    let snap = snapshot(&img, slot).unwrap();
    let bytes = img.to_bytes();
    for i in 1..=3 {
        assert!(!snap.events[i].movable);
        assert!(apply(
            &mut img,
            slot,
            slot,
            &snap.revision,
            E::Delete {
                indices: vec![0, i]
            }
        )
        .is_err());
        assert_eq!(img.to_bytes(), bytes);
    }
}

#[test]
fn matrix_changes_only_selected_pairs_including_the_signed_pickup() {
    let mut img = new_song();
    img.set_param_u8(P_HI_RES_1536, 1);
    let (src, ghost) = (track_slot(1, 3), track_slot(4, 5));
    img.create_track(src);
    img.create_track(ghost);
    img.track_mut(ghost).unwrap().header[0x14..0x16].copy_from_slice(&src.to_be_bytes());
    let mut on = Event::new(9, 60, T - 17, 100, 3, 14);
    on.ext.push(Event::pack_ext([42, 3, 7, 8, 9, 5], 6));
    let cc = Event::new(11, 64, T + 1, 127, 3, 10);
    img.track_mut(src).unwrap().events = vec![
        on.clone(),
        cc.clone(),
        Event::new(8, 60, T + 7, 71, 3, 15),
        Event::new(9, 65, T + 9, 85, 3, 16),
        Event::new(9, 65, T + 14, 0, 3, 16),
        Event::new(9, 90, T + 41, 96, 3, 12),
    ];
    let old = img.track(src).unwrap().clone();
    let link = img.track(ghost).unwrap().clone();
    let s = snapshot(&img, ghost).unwrap();
    let stamp = MatrixNote {
        index: Some(0),
        copy_from: None,
        file_tick: -9,
        length: Some(18),
        key: 65,
        velocity: 83,
        channel: 3,
    };
    let stroke = E::Matrix {
        notes: vec![
            stamp.clone(),
            MatrixNote {
                index: None,
                copy_from: Some(0),
                file_tick: 17,
                length: Some(5),
                key: 68,
                ..stamp
            },
        ],
        erase: vec![],
    };
    assert_eq!(edit(&mut img, ghost, stroke.clone()), Some(5));
    let t = img.track(src).unwrap();
    assert_eq!(
        t.notes()
            .iter()
            .map(|n| (n.start, n.end))
            .collect::<Vec<_>>(),
        [
            (T - 9, Some(T + 9)),
            (T + 9, Some(T + 14)),
            (T + 17, Some(T + 22)),
            (T + 41, None)
        ]
    );
    for i in [0, 5] {
        assert_eq!(t.events[i].ext, on.ext);
    }
    for i in [2, 6] {
        assert_eq!(t.events[i].status(), 8);
        assert_eq!(t.events[i].data2(), 71);
    }
    assert_eq!(t.events[1], cc);
    assert_eq!(t.events[7], old.events[5]);
    assert_eq!(img.track(ghost).unwrap(), &link);
    check_reopen(&img, ghost);
    let after = img.to_bytes();
    assert!(apply(&mut img, ghost, src, &s.revision, stroke).is_err());
    assert_eq!(img.to_bytes(), after);
    edit(&mut img, ghost, E::Undo);
    assert_eq!(img.track(src).unwrap(), &old);
    edit(&mut img, ghost, E::Undo);
    let moved = img.track(src).unwrap().clone();
    let removed = edit(
        &mut img,
        ghost,
        E::Matrix {
            notes: vec![],
            erase: vec![0, 5],
        },
    );
    assert_eq!(removed, Some(0));
    assert_eq!(
        img.track(src).unwrap().events,
        vec![
            cc,
            old.events[3].clone(),
            old.events[4].clone(),
            old.events[5].clone()
        ]
    );
    edit(&mut img, ghost, E::Undo);
    assert_eq!(img.track(src).unwrap(), &moved);
}

#[test]
fn invalid_matrix_strokes_do_not_consume_undo_or_apply_an_earlier_stamp() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    let note = MatrixNote {
        index: None,
        copy_from: None,
        file_tick: 11,
        length: Some(79),
        key: 50,
        velocity: 96,
        channel: 1,
    };
    let add = E::Matrix {
        notes: vec![note.clone()],
        erase: vec![],
    };
    assert_eq!(edit(&mut img, slot, add), Some(0));
    let s = snapshot(&img, slot).unwrap();
    let before = img.to_bytes();
    for (invalid, erase) in [
        (
            MatrixNote {
                index: Some(1),
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                index: Some(0),
                length: None,
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                index: Some(0),
                ..note
            },
            vec![0],
        ),
        (
            MatrixNote {
                index: Some(0),
                copy_from: Some(0),
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                copy_from: Some(5),
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                file_tick: 0xffffe,
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                file_tick: -(T as i32) - 1,
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                length: Some(u32::MAX),
                ..note
            },
            vec![],
        ),
        (
            MatrixNote {
                velocity: 0,
                ..note
            },
            vec![],
        ),
        (note.clone(), vec![1]),
        (note.clone(), vec![0, 0]),
    ] {
        let stroke = E::Matrix {
            notes: vec![note.clone(), invalid],
            erase,
        };
        assert!(apply(&mut img, slot, slot, &s.revision, stroke).is_err());
        assert_eq!(img.to_bytes(), before);
    }
    edit(&mut img, slot, E::Undo);
    assert!(img.track(slot).is_none());
}

#[test]
fn atari_stamp_opens_at_the_cursor_and_keeps_existing_events_and_extensions() {
    for (cursor, before) in [(0, true), (2, false), (4, false)] {
        let mut img = new_song();
        let slot = track_slot(1, 0);
        img.create_track(slot);
        let mut end = Event::new(8, 60, T + 96, 45, 3, 15);
        end.ext.push(Event::pack_ext([48, 3, 3, 2, 9, 0], 6));
        let ctrl = Event::new(11, 7, T + 192, 83, 3, 16);
        img.track_mut(slot).unwrap().events = vec![
            Event::new(9, 60, T, 90, 3, 16),
            end.clone(),
            Event::new(9, 64, T + 144, 80, 3, 16),
            ctrl.clone(),
            Event::new(9, 64, T + 240, 0, 3, 16),
        ];
        let original = img.track(slot).unwrap().clone();
        let note = MatrixNote {
            index: None,
            copy_from: None,
            file_tick: 96,
            length: Some(96),
            key: 71,
            velocity: 90,
            channel: 3,
        };
        let stroke = |cursor, note| E::AtariStamp {
            cursor,
            notes: vec![note],
            erase: vec![],
        };
        let s = snapshot(&img, slot).unwrap();
        let before_edit = img.to_bytes();
        for invalid in [
            stroke(6, note.clone()),
            stroke(
                cursor,
                MatrixNote {
                    index: Some(0),
                    ..note.clone()
                },
            ),
        ] {
            assert!(apply(&mut img, slot, slot, &s.revision, invalid).is_err());
            assert_eq!(img.to_bytes(), before_edit);
        }
        let index = edit(&mut img, slot, stroke(cursor, note.clone())).unwrap();
        let t = img.track(slot).unwrap();
        assert_eq!(index, if before { 1 } else { 2 });
        assert_eq!(t.events[if before { 2 } else { 1 }], end);
        // At cursor 2 the attack sorts backwards from the gap,
        // but its release still sorts forward towards the controller.
        assert_eq!(t.events[if cursor < 3 { 5 } else { 4 }], ctrl);
        assert_eq!(t.events[if cursor < 3 { 4 } else { 5 }].data1(), 71);
        check_reopen(&img, slot);
        edit(&mut img, slot, E::Undo);
        assert_eq!(img.track(slot).unwrap(), &original);
        // Keep the earlier release ahead of an immediate re-strike,
        // including if the insertion cursor is at the first attack.
        let key = MatrixNote { key: 60, ..note };
        edit(&mut img, slot, stroke(cursor, key));
        let track = img.track(slot).unwrap();
        assert_eq!(track.events[1], end);
        let pairs: Vec<_> = track
            .notes()
            .into_iter()
            .filter(|n| n.key == 60)
            .map(|n| (n.start, n.end))
            .collect();
        assert_eq!(pairs, [(T, Some(T + 96)), (T + 96, Some(T + 192))]);
    }
}
