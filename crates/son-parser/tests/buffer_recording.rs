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
fn opting_into_packets_counts_complete_records_and_never_retains_a_fragment() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    let mut live = LiveThruProcessor::from_image_and_track(&img, slot);
    live.input_handling.ports[0].filter_mask = 0;
    let mut b = RecordingBuffer::default();
    let packet = |records: usize| {
        let mut bytes = vec![0xf0, 125, 3];
        bytes.resize(3 + 6 * (records - 1), 23);
        bytes.push(247);
        bytes
    };
    b.include_sysex(true);
    for invalid in [
        &[240, 247][..],
        &[240, 125, 247],
        &[240, 125, 3, 56],
        &[240, 125, 3, 0xb7, 47, 3, 247],
    ] {
        b.monitor(&incoming(1, invalid), &mut live);
    }
    assert_eq!(b.packet_count(), 0);
    assert!(b.is_empty());
    b.monitor(&incoming(2, &[176, 7, 54]), &mut live);
    b.monitor(&incoming(3, &packet(BUFFER_LIMIT + 1)), &mut live);
    assert_eq!((b.len(), b.packet_count(), b.truncated()), (1, 0, true));
    b.clear();
    b.monitor(&incoming(20, &packet(BUFFER_LIMIT - 1)), &mut live);
    b.monitor(&incoming(21, &[176, 7, 70]), &mut live);
    assert_eq!((b.len(), b.packet_count(), b.truncated()), (2, 1, false));
    b.monitor(&incoming(25, &packet(5)), &mut live);
    assert_eq!((b.len(), b.packet_count(), b.truncated()), (2, 1, true));
    let r = b.recover(&mut img, slot, TICK_ORIGIN + 48).unwrap();
    assert_eq!((r.recorded_events, b.packet_count(), b.truncated()), (2, 0, false));
    let events = &img.track(slot).unwrap().events;
    assert_eq!(events[0].data2(), 70);
    assert_eq!(son_parser::record::unpack_event_to_midi(&events[1]).unwrap(), packet(5));
}

#[test]
fn shift_return_preserves_the_raw_flag_only_on_unserviced_two_byte_packets() {
    for follow in [false, true] {
        let mut img = new_song();
        let slot = track_slot(1, 0);
        let mut live = LiveThruProcessor::from_image_and_track(&img, slot);
        live.input_handling.ports[0].filter_mask = 0;
        let mut b = RecordingBuffer::default();
        b.include_sysex(true);
        for n in 0..2 {
            b.monitor(&incoming(n, &[240, 125, 62, 247]), &mut live);
        }
        if follow {
            b.monitor(&incoming(3, &[240, 125, 61, 60, 247]), &mut live);
        }
        b.recover(&mut img, slot, TICK_ORIGIN + 18).unwrap();
        for e in &img.track(slot).unwrap().events[..2] {
            assert_eq!(e.lead[5], if follow { 0 } else { 0x10 });
            assert_eq!(son_parser::record::unpack_event_to_midi(e).unwrap(), [240, 125, 62, 247]);
        }
    }
}

#[test]
fn packet_consent_can_be_revoked_without_clearing_the_notes() {
    let mut img = new_song();
    let slot = track_slot(1, 0);
    let mut live = LiveThruProcessor::from_image_and_track(&img, slot);
    live.input_handling.ports[0].filter_mask = 0;
    let mut b = RecordingBuffer::default();
    let packet = incoming(1, &[240, 125, 3, 14, 53, 247]);
    b.include_sysex(true);
    b.monitor(&incoming(0, &[144, 60, 72]), &mut live);
    b.monitor(&packet, &mut live);
    assert_eq!(b.packet_count(), 1);
    b.include_sysex(false);
    b.monitor(&packet, &mut live);
    b.monitor(&incoming(2, &[144, 60, 0]), &mut live);
    assert_eq!((b.packet_count(), b.len()), (0, 2));
    assert_eq!(b.recover(&mut img, slot, TICK_ORIGIN + 3).unwrap().recorded_events, 2);
    assert!(img.track(slot).unwrap().events.iter().all(|e| e.status() == 9));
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
