//! Shift+Return operates independently of the armed recording session.
use son_parser::file_ops::new_song;
use son_parser::image::{track_slot, BlockData, Event, TICK_ORIGIN};
use son_parser::record::{
    undo_toggle, IncomingMidi, LiveThruProcessor, RecordingBuffer, BUFFER_LIMIT,
};

fn incoming(tick: u32, bytes: &[u8]) -> IncomingMidi {
    IncomingMidi {
        tick: TICK_ORIGIN + tick,
        bytes: bytes.to_vec(),
        input_port: 0,
    }
}

#[test]
fn buffer_is_bounded_and_does_not_store_device_commands() {
    let mut img = new_song();
    let target = track_slot(1, 0);
    let mut live = LiveThruProcessor::from_image_and_track(&img, target);
    let mut buffer = RecordingBuffer::default();
    for bytes in [
        &[0xf0, 0x7d, 65, 66, 67, 68, 0xf7][..],
        &[0xf8],
        &[0xbf, 123, 0],
        &[0x91, 52],
    ] {
        buffer.monitor(&incoming(0, bytes), &mut live);
    }
    assert!(buffer.is_empty());
    let before = img.to_bytes();
    for i in 0..BUFFER_LIMIT + 17 {
        buffer.monitor(&incoming(i as u32, &[0xb7, 7, 11]), &mut live);
    }
    assert_eq!(buffer.len(), BUFFER_LIMIT);
    assert!(buffer.truncated());
    assert_eq!(img.to_bytes(), before);
    let result = buffer
        .recover(&mut img, target, TICK_ORIGIN + 20000)
        .unwrap();
    assert_eq!(result.recorded_events, BUFFER_LIMIT);
    assert_eq!(
        img.track(target).unwrap().events[0].position(),
        TICK_ORIGIN + 17
    );
    assert!(buffer.is_empty());
    assert!(!buffer.truncated());
    assert!(buffer.recover(&mut img, target, TICK_ORIGIN).is_err());
}

#[test]
fn no_replacement_of_existing_events_opaque_tracks_or_pattern_zero() {
    let mut img = new_song();
    let a = track_slot(1, 0);
    let b = track_slot(1, 1);
    let c = track_slot(1, 2);
    let d = track_slot(3, 15);
    for slot in [a, b, c] {
        assert!(img.create_track(slot));
    }
    img.track_mut(a)
        .unwrap()
        .events
        .push(Event::new(7, 8, TICK_ORIGIN, 20, 0, 16));
    let index = img.block_index(b).unwrap();
    img.blocks[index].data = BlockData::Raw(vec![0; 50]);
    img.track_mut(c).unwrap().trailer = vec![7; 6];
    let before = img.to_bytes();
    let mut live = LiveThruProcessor::from_image_and_track(&img, a);
    let mut buffer = RecordingBuffer::default();
    buffer.monitor(&incoming(43, &[0x93, 53, 88]), &mut live);
    for slot in [a, b, c, 0, 1, 2, 16, 31, u16::MAX] {
        assert!(buffer.recover(&mut img, slot, TICK_ORIGIN + 172).is_err());
        assert_eq!(img.to_bytes(), before);
        assert_eq!(buffer.len(), 1);
    }
    assert!(
        buffer
            .recover(&mut img, d, TICK_ORIGIN + 200)
            .unwrap()
            .undo_saved
    );
    let events = img.track(d).unwrap().events.clone();
    assert_eq!(events.len(), 2);
    assert_eq!(events[1].position(), TICK_ORIGIN + 200);
    assert_eq!(undo_toggle(&mut img), Some(d));
    assert!(img.track(d).is_none());
    assert_eq!(undo_toggle(&mut img), Some(d));
    assert_eq!(img.track(d).unwrap().events, events);
}

#[test]
fn only_the_current_pass_survives_with_automatic_closures_on_original_channels() {
    let mut img = new_song();
    let slot = track_slot(1, 9);
    let mut live = LiveThruProcessor::from_image_and_track(&img, slot);
    let mut buffer = RecordingBuffer::default();
    buffer.monitor(&incoming(850, &[0x94, 81, 90]), &mut live);
    buffer.clear();
    assert!(buffer.is_empty());
    for (t, b) in [
        (10, [0x93, 62, 97]),
        (29, [0x92, 72, 76]),
        (55, [0x93, 62, 108]),
        (80, [0x91, 62, 90]),
        (97, [0x81, 62, 44]),
    ] {
        buffer.monitor(&incoming(t, &b), &mut live);
    }
    let result = buffer.recover(&mut img, slot, TICK_ORIGIN + 150).unwrap();
    assert_eq!(result.recorded_events, 8);
    let events = &img.track(slot).unwrap().events;
    assert_eq!(events[4].data2(), 44);
    assert_eq!(events[5], Event::new(9, 72, TICK_ORIGIN + 150, 0, 2, 16));
    assert_eq!(events[6], Event::new(9, 62, TICK_ORIGIN + 150, 0, 3, 16));
    assert_eq!(events[7], events[6]);
}
