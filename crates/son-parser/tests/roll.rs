use son_parser::{
    file_ops::new_song,
    functions::undo_track,
    image::*,
    roll::{apply, snapshot},
    song::P_HIGH_RESOLUTION,
};

fn fixture() -> (SonImage, u16) {
    let mut img = new_song();
    img.set_param_u8(P_HIGH_RESOLUTION, 1);
    let slot = track_slot(1, 4);
    assert!(img.create_track(slot));
    let t = img.track_mut(slot).unwrap();
    let mut attack = Event::new(9, 36, TICK_ORIGIN + 1, 103, 9, 19);
    attack.ext.push(Event::pack_ext([3, 4, 5, 6, 7, 8], 1));
    t.events = vec![
        Event::new(9, 36, TICK_ORIGIN - 4, 71, 8, 16),
        attack,
        Event::new(9, 36, TICK_ORIGIN + 3, 101, 0, 16),
        Event::new(11, 1, TICK_ORIGIN + 4, 121, 5, 16),
        Event::new(8, 36, TICK_ORIGIN + 5, 48, 9, 19),
        Event::new(9, 36, TICK_ORIGIN + 7, 0, 0, 16),
        Event::new(9, 36, TICK_ORIGIN + 10, 0, 8, 16),
        Event::new(4, 0, TICK_ORIGIN + 11, 0, 0, 16),
        Event::new(9, 47, TICK_ORIGIN + 13, 44, 8, 16),
    ];
    (img, slot)
}

#[test]
fn exact_pairs_preserve_channels_release_flags_extensions_and_hidden_notes() {
    let (mut img, slot) = fixture();
    let original = img.track(slot).unwrap().clone();
    let mut roll = snapshot(&img, slot).unwrap();
    assert_eq!(
        (roll.file_tick_scale, roll.loop_file_ticks, roll.notes.len()),
        (2, 11, 3)
    );
    assert_eq!(roll.notes[0].end_file_tick, Some(5));
    assert_eq!(roll.notes[1].end_file_tick, Some(7));
    assert_eq!(roll.notes[2].end_file_tick, None);
    roll.notes[0].key = 40;
    roll.notes[0].velocity = 97;
    roll.notes[0].channel = 5;
    roll.notes[1].end_file_tick = Some(8);
    roll.notes[1].release_velocity = 21;
    roll.notes[1].via_note_on = false;
    let result = apply(&mut img, slot, slot, &roll.revision, &roll.notes).unwrap();
    assert_eq!((result.changed, result.kept), (2, 1));
    let t = img.track(slot).unwrap();
    for i in [0, 2, 3, 6, 7, 8] {
        assert_eq!(t.events[i], original.events[i]);
    }
    assert_eq!(t.events[1].ext, original.events[1].ext);
    assert_eq!(t.events[1].quant(), 19);
    assert_eq!(t.events[4], Event::new(8, 40, TICK_ORIGIN + 5, 48, 5, 19));
    assert_eq!(t.events[5], Event::new(8, 36, TICK_ORIGIN + 8, 21, 0, 16));
    let edited = img.to_bytes();
    let reloaded = SonImage::parse(&edited).unwrap();
    assert_eq!(snapshot(&reloaded, slot).unwrap().notes, roll.notes);
    assert_eq!(undo_track(&mut img), Some(slot));
    assert_eq!(img.track(slot), Some(&original));
    undo_track(&mut img);
    assert_eq!(img.to_bytes(), edited);
}

#[test]
fn linked_cut_paste_and_stale_or_invalid_batch_are_atomic() {
    let (mut img, slot) = fixture();
    let ghost = track_slot(3, 5);
    assert!(img.create_track(ghost));
    img.track_mut(ghost).unwrap().header[0x14..0x16].copy_from_slice(&slot.to_be_bytes());
    let linked = img.track(ghost).unwrap().clone();
    let r = snapshot(&img, ghost).unwrap();
    assert_eq!(r.source_slot, slot);
    let before = img.to_bytes();
    let mut batch = r.notes.clone();
    batch.push(r.notes[0].clone());
    assert!(apply(&mut img, ghost, slot, &r.revision, &batch).is_err());
    batch.pop();
    batch[1].end_file_tick = Some(0);
    assert!(apply(&mut img, ghost, slot, &r.revision, &batch).is_err());
    assert!(apply(&mut img, ghost, ghost, &r.revision, &r.notes).is_err());
    assert_eq!(img.to_bytes(), before);
    let mut batch = r.notes.clone();
    batch[0].copy_from = batch[0].event_index.take();
    batch[0].start_file_tick = 2;
    batch[0].end_file_tick = Some(9);
    let res = apply(&mut img, ghost, slot, &r.revision, &batch).unwrap();
    assert_eq!((res.inserted, res.deleted, res.kept), (1, 1, 2));
    let t = img.track(slot).unwrap();
    assert_eq!(t.events[1].ext.len(), 1);
    assert_eq!(t.events[1].quant(), 16);
    assert_eq!(t.events[5].quant(), 16);
    assert_eq!(img.track(ghost), Some(&linked));
    let edited = img.to_bytes();
    assert!(apply(&mut img, ghost, slot, &r.revision, &r.notes).is_err());
    assert_eq!(img.to_bytes(), edited);
    assert_eq!(undo_track(&mut img), Some(slot));
    assert_eq!(snapshot(&img, ghost).unwrap(), r);
}
