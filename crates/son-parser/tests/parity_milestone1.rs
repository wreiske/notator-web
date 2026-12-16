use son_parser::functions::copy::delete_track_permanent;
use son_parser::image::{Event, SonImage, SLOT_FIRST_TRACK, TICK_ORIGIN, TRACKS_PER_PATTERN};
use son_parser::options::{
    normalize_event_filter, read_soft_link, send_midi_command_messages, set_track_drum_map_enabled,
    track_drum_map_enabled, write_soft_link, SendMidiCommand, SoftLinkSettings,
};
use son_parser::record::{IncomingMidi, RecordMode, RecordSession};
use son_parser::edit::symbols;
use son_parser::score::{
    edit_symbol, insert_symbol, set_symbol_offset, NewSymbol, SymbolEdit, GRAPHIC_NOTE,
};
use son_parser::sysex::yamaha_checksum;
use son_parser::view::pattern_overview;

fn fixture(name: &str) -> SonImage {
    let bytes = std::fs::read(format!("tests/fixtures/{name}")).expect("fixture readable");
    SonImage::parse(&bytes).expect("fixture parses")
}

#[test]
fn soft_link_roundtrip_and_bit_mirroring() {
    let mut img = fixture("EXAMPLE.SON");
    let orig_5c = img.params[0x05C];
    let orig_5d = img.params[0x05D];
    let orig_5f = img.params[0x05F];

    // Bit 1 (Notes, 0x02) mirrors into bit 0 (Note Off, 0x01) per C:0x3c8ca.
    assert_eq!(normalize_event_filter(0x02), 0x03);
    assert_eq!(normalize_event_filter(0x01), 0x00);
    assert_eq!(normalize_event_filter(0x88), 0x88);

    write_soft_link(
        &mut img,
        SoftLinkSettings {
            sysex_thru: true,
            event_filter: 0x02 | 0x08 | 0x80,
        },
    );
    let read = read_soft_link(&img);
    assert!(read.sysex_thru);
    assert_eq!(read.event_filter, 0x03 | 0x08 | 0x80);
    // Unrelated bytes/bits remain preserved.
    assert_eq!(img.params[0x05C], orig_5c);
    assert_eq!(img.params[0x05D] & !0x01, orig_5d & !0x01);
    assert_eq!(img.params[0x05F], orig_5f);

    let reparsed = SonImage::parse(&img.to_bytes()).expect("reparse");
    assert_eq!(read_soft_link(&reparsed), read);
}

#[test]
fn send_midi_command_bytes_match_notator_prg() {
    let reset = send_midi_command_messages(SendMidiCommand::ResetControls);
    assert_eq!(reset.len(), 80); // 5 msgs * 16 ch
    assert_eq!(
        &reset[0..5],
        &[
            vec![0xD0, 0x00],
            vec![0xE0, 0x00, 0x40],
            vec![0xB0, 0x01, 0x00],
            vec![0xB0, 0x40, 0x00],
            vec![0xB0, 0x7B, 0x00],
        ]
    );
    assert_eq!(reset[79], vec![0xBF, 0x7B, 0x00]);

    let omni_off = send_midi_command_messages(SendMidiCommand::OmniOffPoly);
    assert_eq!(omni_off.len(), 32);
    assert_eq!(omni_off[0], vec![0xB0, 0x7C, 0x00]);
    assert_eq!(omni_off[1], vec![0xB0, 0x7F, 0x00]);
    assert_eq!(omni_off[30], vec![0xBF, 0x7C, 0x00]);

    let omni_on = send_midi_command_messages(SendMidiCommand::OmniOnPoly);
    assert_eq!(omni_on.len(), 16);
    assert_eq!(omni_on[0], vec![0xB0, 0x7D, 0x00]);
    assert_eq!(omni_on[15], vec![0xBF, 0x7D, 0x00]);

    let max_vol = send_midi_command_messages(SendMidiCommand::MaxVolume);
    assert_eq!(max_vol.len(), 16);
    assert_eq!(max_vol[0], vec![0xB0, 0x07, 0x7F]);
    assert_eq!(max_vol[15], vec![0xBF, 0x07, 0x7F]);
}

#[test]
fn no_push_near_1_snaps_boundary_correctly() {
    let base = fixture("AUTOLOAD.SON");
    let slot = SLOT_FIRST_TRACK + TRACKS_PER_PATTERN; // Pattern 1 Track 1

    // 1. Default ON (`0x43858 = 1`): 0x1DDC stays untouched, 0x1DDD & 0x1DFF snap to 0x1E00.
    let mut img_on = base.clone();
    let mut sess = RecordSession::start(&img_on, RecordMode::FreshOrReplace, slot);
    assert!(sess.bar1_snap_enabled);
    sess.slot1_events.push(Event::new(9, 60, TICK_ORIGIN - 36, 90, 0, 0x10)); // 0x1DDC
    sess.slot1_events.push(Event::new(9, 60, TICK_ORIGIN - 35, 0, 0, 0x10));
    sess.slot1_events.push(Event::new(9, 62, TICK_ORIGIN - 35, 95, 0, 0x10)); // 0x1DDD -> 0x1E00
    sess.slot1_events.push(Event::new(9, 62, TICK_ORIGIN + 100, 0, 0, 0x10));
    sess.slot1_events.push(Event::new(9, 64, TICK_ORIGIN - 1, 100, 0, 0x10)); // 0x1DFF -> 0x1E00
    sess.slot1_events.push(Event::new(9, 64, TICK_ORIGIN + 200, 0, 0, 0x10));
    let _ = sess.commit(&mut img_on);
    let ons: Vec<(u8, u32)> = img_on
        .track(slot)
        .unwrap()
        .events
        .iter()
        .filter(|e| e.is_note_on())
        .map(|e| (e.data1(), e.position()))
        .collect();
    assert_eq!(
        ons,
        vec![
            (60, TICK_ORIGIN - 36),
            (62, TICK_ORIGIN),
            (64, TICK_ORIGIN),
        ]
    );

    // 2. Disabled (`bar1_snap_enabled = false`): 0x1DDD and 0x1DFF are preserved!
    let mut img_off = base;
    let mut sess_off = RecordSession::start(&img_off, RecordMode::FreshOrReplace, slot);
    sess_off.bar1_snap_enabled = false;
    let _ = IncomingMidi {
        input_port: 0,
        tick: TICK_ORIGIN - 1,
        bytes: vec![0x90, 64, 100],
    };
    sess_off.slot1_events.push(Event::new(9, 62, TICK_ORIGIN - 35, 95, 0, 0x10));
    sess_off.slot1_events.push(Event::new(9, 62, TICK_ORIGIN + 100, 0, 0, 0x10));
    let _ = sess_off.commit(&mut img_off);
    let ons_off: Vec<(u8, u32)> = img_off
        .track(slot)
        .unwrap()
        .events
        .iter()
        .filter(|e| e.is_note_on())
        .map(|e| (e.data1(), e.position()))
        .collect();
    assert_eq!(ons_off, vec![(62, TICK_ORIGIN - 35)]);
}

#[test]
fn pattern_overview_counts_and_chains_match_example() {
    let img = fixture("EXAMPLE.SON");
    let rows = pattern_overview(&img);
    assert_eq!(rows.len(), 99);
    assert_eq!(rows[0].pattern, 1);
    assert_eq!(rows[98].pattern, 99);

    let non_empty: Vec<u8> = rows.iter().filter(|r| r.non_empty).map(|r| r.pattern).collect();
    assert!(!non_empty.is_empty());
    // EXAMPLE.SON arrangement uses patterns 2..=7, 9..=11, 13..=22
    let p2 = &rows[1];
    assert_eq!(p2.pattern, 2);
    assert!(p2.non_empty);
    assert!(p2.track_count > 0);
    assert_ne!(p2.arrange_chains, 0);
}

#[test]
fn graphic_note_offset_and_kind_edit_preserves_other_params() {
    let mut img = fixture("EXAMPLE.SON");
    let slot = SLOT_FIRST_TRACK + 18 * TRACKS_PER_PATTERN; // Pattern 18 Track 1 (populated)
    let idx = insert_symbol(
        &mut img,
        slot,
        &NewSymbol {
            subtype: GRAPHIC_NOTE,
            tick: 192,
            length_ticks: 0,
            text: None,
            fingering: None,
            spelling: None,
            value: 60,
            channel: 0,
            font_style: 0,
            text_position: 0,
            kind: 0,
            x_offset: 0,
            y_offset: 0,
            x2_offset: 0,
            y2_offset: 0,
        },
    )
    .expect("insert graphic note");

    assert!(set_symbol_offset(&mut img, slot, idx, 10, -16));
    let ev = &img.track(slot).unwrap().events[idx];
    let (p, count) = ev.ext_payload(0);
    assert_eq!(count, 6);
    assert_eq!(p[0], 0); // E0 preserved
    assert_eq!(p[1], 0x30); // 0x40 - 16
    assert_eq!(p[3], 0x14);
    assert_eq!(p[5], 0x35);

    let sym = symbols(&img, img.track(slot).unwrap())
        .into_iter()
        .find(|s| s.index == idx)
        .unwrap();
    let edited = edit_symbol(
        &mut img,
        slot,
        &SymbolEdit {
            index: idx,
            subtype: GRAPHIC_NOTE,
            original_file_tick: sym.file_tick,
            original_value: sym.value,
            original_spelling: None,
            spelling: None,
            original_fingering: None,
            fingering: None,
            global: false,
            delete: false,
            file_tick: None,
            length_file_ticks: None,
            channel: None,
            value: Some(64),
            text: None,
            font_style: None,
            original_font_style: None,
            text_position: None,
            original_text_position: None,
            offset: Some((0, 16)),
            end_offset: None,
            kind: Some(4),
        },
    )
    .expect("edit graphic note");
    let ev2 = &img.track(slot).unwrap().events[edited];
    assert_eq!(ev2.data2(), 64);
    let (p2, _) = ev2.ext_payload(0);
    assert_eq!(p2, [0, 0x50, 0, 0x14, 4, 0x35]);
}

#[test]
fn drum_map_flag_checksum_and_permanent_delete() {
    let mut img = fixture("EXAMPLE.SON");
    let slot = SLOT_FIRST_TRACK + 18 * TRACKS_PER_PATTERN; // Pattern 18 Track 1
    let t = img.track_mut(slot).expect("slot exists");
    let was = track_drum_map_enabled(t);
    set_track_drum_map_enabled(t, !was);
    assert_eq!(track_drum_map_enabled(img.track(slot).unwrap()), !was);
    assert_eq!(yamaha_checksum(&[0x01, 0x02, 0x03]), (128 - (6 & 0x7F)) & 0x7F);
    assert!(delete_track_permanent(&mut img, slot));
    assert!(img.track(slot).is_none());
}
