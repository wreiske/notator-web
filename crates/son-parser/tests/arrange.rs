use son_parser::arrange::{apply, snapshot, undo, Write};
use son_parser::edit::ArrangeEdit;
use son_parser::file_ops::{new_song, save_arr};
use son_parser::image::{Event, SonImage, SLOT_ARRANGE, SLOT_UNDO, TICK_ORIGIN};
use son_parser::options::P_HI_RES_1536;
use son_parser::view::build_song_data;

fn write(index: Option<usize>, entry: ArrangeEdit) -> Write {
    Write {
        index,
        entry: Some(entry),
        copy: false,
        before: None,
    }
}

fn edit(img: &mut SonImage, writes: Vec<Write>) -> Vec<Option<usize>> {
    apply(img, &snapshot(img).revision, writes).unwrap()
}

#[test]
fn negative_starts_and_half_tick_cuts_roundtrip_at_full_resolution() {
    let mut img = new_song();
    img.set_param_u8(P_HI_RES_1536, 1);
    let first = snapshot(&img).entries[0].clone();
    let pickup = ArrangeEdit {
        tick: -0.5,
        upbeat_ticks: 0.5,
        ..first.clone()
    };
    let other = ArrangeEdit {
        tick: 0.0,
        chain: 1,
        upbeat_ticks: -3.5,
        ..first.clone()
    };
    let cut = ArrangeEdit {
        tick: 768.5,
        upbeat_ticks: -0.5,
        ..first.clone()
    };
    let stop = ArrangeEdit {
        pattern: 0,
        chain: 2,
        tick: 1536.5,
        ..first.clone()
    };
    let entries = [pickup, other, cut, stop];
    let ids = edit(
        &mut img,
        entries
            .iter()
            .enumerate()
            .map(|(i, row)| write((i == 0).then_some(0), row.clone()))
            .collect(),
    );
    assert_eq!(ids, [Some(0), Some(1), Some(2), Some(3)]);
    let saved = img.to_bytes();
    let reopened = SonImage::parse(&saved).unwrap();
    assert_eq!(snapshot(&reopened).entries, entries);
    let view = build_song_data(&reopened);
    assert_eq!(view.start_file_tick, -1536);
    assert_eq!(view.stop_file_tick, Some(3073));
    assert_eq!(view.stop_mask, 4);
    assert_eq!(view.arrangement.len(), 3);
    assert_eq!(view.arrangement[0].file_tick_position, -1);
    assert_eq!(view.arrangement[0].file_length_ticks, 1);
    assert_eq!(view.arrangement[1].chains[0].offset_file_ticks, 0);
    assert_eq!(view.arrangement[1].chains[1].offset_file_ticks, 7);
    assert_eq!(view.arrangement[2].chains[0].offset_file_ticks, 1);
}

#[test]
fn a_whole_gesture_sorts_once_preserves_private_bytes_and_undo_swaps_only_slot_three() {
    let mut img = new_song();
    let first = snapshot(&img).entries[0].clone();
    edit(
        &mut img,
        vec![
            write(
                None,
                ArrangeEdit {
                    tick: 768.,
                    name: "Bass".into(),
                    ..first.clone()
                },
            ),
            write(
                None,
                ArrangeEdit {
                    tick: 768.,
                    chain: 1,
                    name: "Second".into(),
                    ..first
                },
            ),
        ],
    );
    let t = img.track_mut(SLOT_ARRANGE).unwrap();
    // A partial legacy name with NUL padding and a non-pattern event.
    t.events[0].ext[2][1] = 0x80;
    t.events[1].ext[2][3] = 0x19;
    t.events
        .push(Event::new(7, 10, TICK_ORIGIN + 970, 30, 1, 16));
    let before = save_arr(&img).unwrap();
    let old = snapshot(&img);
    let flip = vec![
        write(
            Some(0),
            ArrangeEdit {
                tick: 768.,
                ..old.entries[0].clone()
            },
        ),
        write(
            Some(1),
            ArrangeEdit {
                tick: 0.,
                ..old.entries[1].clone()
            },
        ),
    ];
    assert_eq!(edit(&mut img, flip.clone()), [Some(1), Some(0)]);
    let after = save_arr(&img).unwrap();
    let track = img.track(SLOT_ARRANGE).unwrap();
    assert_eq!(track.events[0].ext[2][3], 0x19);
    assert_eq!(track.events[1].ext[2][1], 0x80);
    assert_eq!(track.events[3].data1(), 10);
    assert_eq!(img.param_u16(0x24), SLOT_ARRANGE);
    let new = snapshot(&img);
    assert!(new.can_undo);
    assert!(apply(&mut img, &old.revision, flip).is_err());
    assert!(undo(&mut img, &old.revision).is_err());
    assert_eq!(save_arr(&img).unwrap(), after);
    undo(&mut img, &new.revision).unwrap();
    assert_eq!(save_arr(&img).unwrap(), before);
    undo(&mut img, &old.revision).unwrap();
    assert_eq!(save_arr(&img).unwrap(), after);
    assert!(img.track(SLOT_UNDO).is_some());
}

#[test]
fn invalid_or_unchanged_groups_never_consume_undo() {
    let mut img = new_song();
    let first = snapshot(&img).entries[0].clone();
    let second = ArrangeEdit {
        tick: 300.,
        ..first.clone()
    };
    edit(&mut img, vec![write(None, second.clone())]);
    let bytes = img.to_bytes();
    let state = snapshot(&img);
    for entry in [
        first.clone(), // new collision
        ArrangeEdit {
            tick: f64::NAN,
            ..first.clone()
        },
        ArrangeEdit {
            tick: 300.5,
            ..first.clone()
        },
        ArrangeEdit {
            tick: 2_000_000.,
            ..first.clone()
        },
        ArrangeEdit {
            upbeat_ticks: 7681.,
            ..second.clone()
        },
        ArrangeEdit {
            chain: 4,
            ..second.clone()
        },
        ArrangeEdit {
            pattern: 100,
            ..second.clone()
        },
        ArrangeEdit {
            name: "Unstorable".into(),
            ..second.clone()
        },
        ArrangeEdit {
            name: "♯".into(),
            ..second.clone()
        },
    ] {
        let other = ArrangeEdit {
            transpose: 7,
            ..first.clone()
        };
        assert!(apply(
            &mut img,
            &state.revision,
            vec![write(Some(0), other), write(Some(1), entry)]
        )
        .is_err());
        assert_eq!(img.to_bytes(), bytes);
    }
    edit(&mut img, vec![write(Some(1), second)]);
    assert_eq!(img.to_bytes(), bytes);
    img.set_param_u8(P_HI_RES_1536, 1);
    assert!(apply(&mut img, &state.revision, vec![]).is_err());
    img.set_param_u8(P_HI_RES_1536, 0);
    img.set_param_u16(0x24, 32);
    assert!(undo(&mut img, &state.revision).is_err());
}

#[test]
fn graphics_insertion_and_the_two_mirrored_mute_bits_match_the_saved_321_records() {
    let mut img = new_song();
    let first = snapshot(&img).entries[0].clone();
    let mut insert = write(
        None,
        ArrangeEdit {
            tick: 2304.,
            chain: 3,
            mute_mask: 2,
            mute_mask_hi: Some(0x80d2),
            ..first.clone()
        },
    );
    insert.before = Some(0);
    assert_eq!(edit(&mut img, vec![insert]), [Some(1)]);
    let saved = save_arr(&img).unwrap();
    assert_eq!(
        &saved[68..92],
        &[
            1, 0x30, 0x27, 0, 0x7e, 3, 0x80, 0, 0x1e, 0, 0, 2, 0xf0, 0xe1, 0x74, 0x74, 0xe5, 0x72,
            0xee, 0xba, 0x20, 0, 0x80, 0xd2,
        ]
    );
    for (mute, flag) in [(0x80, 1), (0x8000, 2), (0x8080, 3), (0, 0)] {
        edit(
            &mut img,
            vec![write(
                Some(0),
                ArrangeEdit {
                    mute_mask: mute | 2,
                    ..first.clone()
                },
            )],
        );
        let raw = save_arr(&img).unwrap();
        assert_eq!(
            &raw[50..56],
            &[0x80 | flag, 0, 0x1e, 0, (mute >> 8) as u8, mute as u8 | 2]
        );
    }
}

#[test]
fn side_by_side_launch_copy_delete_and_blank_undo_keep_the_right_entry() {
    let mut img = new_song();
    let base = snapshot(&img);
    let first = base.entries[0].clone();
    let mut copy = write(
        Some(0),
        ArrangeEdit {
            chain: 1,
            name: "B".into(),
            ..first.clone()
        },
    );
    copy.copy = true;
    copy.before = Some(0);
    assert_eq!(edit(&mut img, vec![copy]), [Some(0)]);
    assert_eq!(snapshot(&img).entries[1], first);
    let delete = |i| Write {
        index: Some(i),
        entry: None,
        copy: false,
        before: None,
    };
    let after = save_arr(&img).unwrap();
    assert_eq!(edit(&mut img, vec![delete(0), delete(1)]), [None, None]);
    assert!(snapshot(&img).entries.is_empty());
    let rev = snapshot(&img).revision;
    undo(&mut img, &rev).unwrap();
    assert_eq!(save_arr(&img).unwrap(), after);
    img.delete_block(SLOT_ARRANGE);
    edit(&mut img, vec![write(None, first)]);
    let rev = snapshot(&img).revision;
    undo(&mut img, &rev).unwrap();
    assert!(img.track(SLOT_ARRANGE).is_none());
    let empty = snapshot(&img);
    assert!(empty.can_undo);
    undo(&mut img, &empty.revision).unwrap();
    assert_eq!(snapshot(&img).entries.len(), 1);
}
