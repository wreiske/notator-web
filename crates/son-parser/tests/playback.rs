//! Changing one Arrange chain must not retrigger or strand another's notes.

use son_parser::edit::{arrange_insert, P_OPTION_FLAGS};
use son_parser::file_ops::new_song;
use son_parser::image::{track_slot, Event, SonImage, SLOT_ARRANGE, TICK_ORIGIN};
use son_parser::play::{pattern_tracks, row_tracks};
use son_parser::song::ArrangeEntry;
use son_parser::types::TrackEvent;
use son_parser::view::build_song_data;

fn arrange(img: &mut SonImage, tick: u32, chain: u8, pattern: u8) {
    arrange_insert(
        img,
        &ArrangeEntry {
            pattern,
            position: TICK_ORIGIN + tick,
            transpose: 0,
            chain,
            upbeat: TICK_ORIGIN,
            mute_mask: 0,
            mute_mask_hi: 0,
            name: String::new(),
            event_index: 0,
        },
    )
    .unwrap();
}

fn song_with_track(pattern: u16, events: &[Event]) -> SonImage {
    let mut img = new_song();
    img.track_mut(SLOT_ARRANGE).unwrap().events.clear();
    arrange(&mut img, 0, 0, 1);
    let slot = track_slot(pattern, 0);
    img.create_track(slot);
    let track = img.track_mut(slot).unwrap();
    track.header[3] = 0; // Preserve the original MIDI channels.
    track.events.extend_from_slice(events);
    img
}

#[test]
fn loop_closes_on_the_boundary_and_lead_in_plays_only_once_per_wrap() {
    let mut img = song_with_track(
        1,
        &[
            Event::new(0xc, 44, TICK_ORIGIN - 8, 0, 3, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 12, 96, 3, 0x10),
            // A different channel's release cannot close the held note.
            Event::new(8, 60, TICK_ORIGIN + 24, 0, 8, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
        ],
    );
    arrange(&mut img, 384, 0, 0);
    let flatten = |img: &SonImage| {
        let song = build_song_data(img);
        let mut events = Vec::new();
        for (i, row) in song.arrangement.iter().enumerate() {
            let track = row_tracks(&song, i).remove(0);
            for (e, ch) in track.events.iter().zip(track.event_channels) {
                let kind = match e {
                    TrackEvent::NoteOn(_) => "on",
                    TrackEvent::NoteOff(_) => "off",
                    TrackEvent::ProgramChange(_) => "pc",
                    _ => panic!("unexpected event"),
                };
                events.push((row.tick_position + e.tick(), ch, kind));
            }
        }
        events
    };
    let original = flatten(&img);
    assert_eq!(
        original,
        [
            (12, 3, "on"),
            (24, 8, "off"),
            (192, 3, "off"),
            (193, 3, "pc"),
            (204, 3, "on"),
            (216, 8, "off"),
            (384, 3, "off"),
        ]
    );
    // Split inside each pass, then exactly on the first wrap as well.
    for tick in [80, 275, 192] {
        arrange(&mut img, tick, 1, 2);
        assert_eq!(flatten(&img), original, "after splitting at {tick}");
    }
}

#[test]
fn upper_bank_eviction_releases_a_note_sustained_across_rows() {
    let mut img = song_with_track(
        2,
        &[
            Event::new(9, 63, TICK_ORIGIN, 88, 2, 0x10),
            Event::new(8, 63, TICK_ORIGIN + 240, 0, 2, 0x10),
        ],
    );
    img.params[P_OPTION_FLAGS] |= 1;
    arrange(&mut img, 96, 3, 4); // D leaves A's upper half alone.
    arrange(&mut img, 192, 1, 3); // B takes over A's upper half.
    let song = build_song_data(&img);
    let first = row_tracks(&song, 0).remove(0);
    assert!(first.continues);
    assert!(matches!(&first.events[..], [TrackEvent::NoteOn(_)]));
    let second = row_tracks(&song, 1).remove(0);
    assert!(!second.continues);
    assert_eq!(second.event_channels, [2]);
    assert!(matches!(&second.events[..], [TrackEvent::NoteOff(n)] if n.tick == 96 && n.note == 63));
}

#[test]
fn unordered_tracks_keep_file_order_but_play_in_time_on_original_channels() {
    let img = song_with_track(
        1,
        &[
            Event::new(8, 60, TICK_ORIGIN + 800, 0, 3, 0x10),
            Event::new(0xc, 11, TICK_ORIGIN, 0, 3, 0x10),
            Event::new(0xc, 71, TICK_ORIGIN, 0, 5, 0x10),
            Event::new(9, 60, TICK_ORIGIN, 96, 3, 0x10),
        ],
    );
    let song = build_song_data(&img);
    assert_eq!(song.patterns[1].tracks[0].events[0].tick(), 800);
    assert_eq!(song.channel_config.programs[3], 11);
    assert_eq!(song.channel_config.programs[5], 71);
    let track = pattern_tracks(&song, 1).remove(0);
    assert_eq!(track.event_channels, [3, 5, 3, 3]);
    assert_eq!(
        track
            .events
            .iter()
            .map(TrackEvent::tick)
            .collect::<Vec<_>>(),
        // The next program waits for a separate interrupt. Its following
        // positive note-on can sound immediately in the same interrupt.
        [0, 1, 1, 800]
    );
}

#[allow(dead_code)]
#[path = "../examples/performance_probe.rs"]
mod probe;

#[test]
fn performance_probe_plays_the_atari_mute_loop_setup_and_releases() {
    use son_parser::types::HardwareMessage;
    let song = build_song_data(&probe::song());
    let tracks = row_tracks(&song, 0);
    let ticks = |i: usize| {
        tracks[i]
            .events
            .iter()
            .map(TrackEvent::tick)
            .collect::<Vec<_>>()
    };
    // Captured with tools/oracle/midi321.py. T2 is cut off at 192, T3
    // loses two loop iterations, and the original note-off velocities survive.
    assert_eq!(ticks(1), [48, 96, 144, 192, 576, 624, 864, 912]);
    assert!(
        matches!(&tracks[1].events[1], TrackEvent::NoteOff(e) if !e.via_note_on && e.velocity == 36)
    );
    assert!(
        matches!(&tracks[1].events[3], TrackEvent::NoteOff(e) if e.via_note_on && e.note == 61)
    );
    assert!(
        matches!(&tracks[1].events[5], TrackEvent::NoteOff(e) if e.via_note_on && e.note == 63)
    );
    assert_eq!(
        ticks(2),
        [16, 32, 208, 224, 400, 416, 592, 608, 1168, 1184, 1360, 1376]
    );
    assert_eq!(ticks(3), [60, 96, 156, 216, 276, 336, 408, 488, 536, 584]);
    let devices = &tracks[3].events;
    assert!(matches!(&devices[0], TrackEvent::Hardware(e) if matches!(
        &e.message, HardwareMessage::Rmg { bytes } if bytes == &[0xb3,11,98]
    )));
    assert!(matches!(&devices[5], TrackEvent::SysEx(e) if e.data == [0xf0,0x7d,1,0,0x23,0xf7]));
    assert!(matches!(&devices[6], TrackEvent::Hardware(e)
        if matches!(e.message, HardwareMessage::SongSelect { song: 37 })));
}

#[test]
fn delayed_looping_mute_survives_other_chains_and_resets_on_pattern_start() {
    let mut img = song_with_track(
        1,
        &[
            Event::new(7, 3, TICK_ORIGIN + 20, 2, 0, 0x10),
            Event::new(7, 4, TICK_ORIGIN + 90, 2, 0, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 120, 0, 0, 0),
        ],
    );
    img.track_mut(track_slot(1, 0)).unwrap().header[0x10..0x12]
        .copy_from_slice(&10i16.to_be_bytes());
    let slot = track_slot(1, 1);
    img.create_track(slot);
    let voice = img.track_mut(slot).unwrap();
    voice.events = [10, 20, 45, 80, 105, 145, 205, 225]
        .into_iter()
        .map(|tick| Event::new(9, 60, TICK_ORIGIN + tick, 96, 0, 0x10))
        .collect();
    for pos in [24, 32, 99, 130, 160] {
        arrange(&mut img, pos, 1, 3);
    }
    arrange(&mut img, 190, 0, 1);
    arrange(&mut img, 320, 0, 0);
    let song = build_song_data(&img);
    let events = song
        .arrangement
        .iter()
        .enumerate()
        .flat_map(|(i, row)| {
            row_tracks(&song, i)
                .into_iter()
                .filter(|tr| tr.slot == slot)
                .flat_map(|tr| tr.events)
                .map(|e| {
                    (
                        row.tick_position + e.tick(),
                        matches!(e, TrackEvent::NoteOn(_)),
                    )
                })
        })
        .collect::<Vec<_>>();
    assert_eq!(
        events,
        [
            (10, true),
            (20, true),
            (30, false),
            (105, true),
            (145, true),
            (150, false),
            (200, true),
            (210, true),
            (220, false),
            (295, true),
            (320, false)
        ]
    );
}

#[test]
fn high_resolution_delays_and_original_midi_channels_survive_smf_export() {
    let mut img = song_with_track(
        1,
        &[
            Event::new(9, 61, TICK_ORIGIN + 2, 88, 4, 0x10),
            Event::new(8, 61, TICK_ORIGIN + 5, 22, 4, 0x10),
            Event::new(9, 62, TICK_ORIGIN + 6, 80, 6, 0x10),
            Event::new(9, 62, TICK_ORIGIN + 8, 0, 6, 0x10),
        ],
    );
    img.set_param_u8(son_parser::options::P_HI_RES_1536, 1);
    img.track_mut(track_slot(1, 0)).unwrap().header[0x10..0x12]
        .copy_from_slice(&(-1i16).to_be_bytes());
    arrange(&mut img, 768, 0, 0);
    let song = build_song_data(&img);
    let tr = row_tracks(&song, 0).remove(0);
    assert_eq!(tr.file_ticks, [1, 4, 5, 7]);
    assert_eq!(tr.event_channels, [4, 4, 6, 6]);
    let mid = son_parser::midi_export::export_song_to_midi(&song, "hi");
    assert_eq!(&mid[12..14], &384u16.to_be_bytes());
    assert!(mid
        .windows(16)
        .any(|w| w == [1, 0x94, 61, 88, 3, 0x84, 61, 22, 1, 0x96, 62, 80, 2, 0x96, 62, 0]));
}

#[test]
fn click_and_clock_ports_round_trip_without_normalizing_old_header_bytes() {
    let mut img = new_song();
    img.set_param_u8(0x370, 0x89);
    img.set_param_u8(0x378, 0x09);
    let mut transport = img.transport();
    img.set_transport(&transport);
    assert_eq!(img.param_u8(0x370), 0x89);
    assert_eq!(img.param_u8(0x378), 0x09);
    let m = transport.midi_timing.as_mut().unwrap();
    m.clock_port = 3;
    m.port = 5;
    m.channel = 14;
    m.note = 59;
    m.velocity = 97;
    img.set_transport(&transport);
    assert_eq!(img.param_u8(0x370), 0x5e);
    assert_eq!(img.param_u8(0x378), 12);
    assert_eq!(img.transport().midi_timing, transport.midi_timing);
}

#[test]
fn raw_midi_messages_take_the_high_bit_from_the_channel_and_clock_switches_follow_their_tick() {
    use son_parser::types::HardwareMessage;
    let mut img = new_song();
    img.track_mut(SLOT_ARRANGE).unwrap().events.clear();
    arrange(&mut img, 768, 0, 1);
    let slot = track_slot(1, 0);
    img.create_track(slot);
    let tr = img.track_mut(slot).unwrap();
    tr.events = vec![
        Event::new(7, 100, TICK_ORIGIN + 16, 122, 8, 16),
        Event::new(7, 100, TICK_ORIGIN + 24, 124, 0, 16),
        Event::new(7, 101, TICK_ORIGIN + 36, 0, 0, 16),
        Event::new(7, 101, TICK_ORIGIN + 40, 1, 0, 16),
    ];
    assert_eq!(build_song_data(&img).stop_tick, None);
    arrange(&mut img, 1536, 0, 0);
    let song = build_song_data(&img);
    assert_eq!(song.stop_tick, Some(1536));
    let tracks = row_tracks(&song, 0);
    let messages: Vec<_> = tracks[0].events.iter().filter_map(|e| match e {
        TrackEvent::Hardware(ev) => Some((ev.tick, &ev.message)),
        _ => None,
    }).collect();
    assert!(matches!(messages.as_slice(), [
        (16, HardwareMessage::MidiByte { value: 250 }),
        (24, HardwareMessage::MidiByte { value: 124 }),
        (36, HardwareMessage::ClockSwitch { enabled: false }),
        (40, HardwareMessage::ClockSwitch { enabled: true }),
    ]));
}

#[test]
fn chords_fit_one_interrupt_but_each_stored_release_needs_its_own_file_tick() {
    // Six equal releases starting 1..4 ticks before a change give exactly
    // 1..4 stored releases in the ST captures at 64..240 BPM and both PPQNs.
    for hi in [0, 1] {
        for lead in 1..=4 {
            let mut events = Vec::new();
            for key in 60..66 {
                events.push(Event::new(9, key, TICK_ORIGIN + 48, 92, 3, 16));
            }
            for key in 60..66 {
                events.push(Event::new(8, key, TICK_ORIGIN + 384 - lead, 64, 3, 16));
            }
            let mut img = song_with_track(1, &events);
            img.set_param_u8(0x32f, hi);
            arrange(&mut img, 384, 0, 0);
            let song = build_song_data(&img);
            let tr = row_tracks(&song, 0).remove(0);
            assert_eq!(tr.events.len(), 12);
            for (i, e) in tr.events.iter().enumerate() {
                let tick = if hi == 1 { tr.file_ticks[i] } else { e.tick() };
                if i < 6 {
                    assert_eq!(tick, 48);
                } else if let TrackEvent::NoteOff(off) = e {
                    let j = (i - 6) as u32;
                    assert_eq!(tick, (384 - lead + j).min(384));
                    assert_eq!(off.via_note_on, j >= lead);
                    assert_eq!(off.forced, j >= lead);
                    assert_eq!(off.velocity, if j < lead { 64 } else { 0 });
                    assert_eq!(off.note as u32, if j < lead { 60 + j } else { 65 - j + lead });
                } else {
                    panic!("expected release");
                }
            }
        }
    }
}

#[test]
fn an_odd_arrange_split_preserves_half_ticks_and_an_unreplaced_chain_gets_its_last_interrupt() {
    let mut img = song_with_track(1, &[Event::new(9, 62, TICK_ORIGIN + 101, 80, 1, 16)]);
    img.set_param_u8(0x32f, 1);
    arrange(&mut img, 99, 1, 2);
    arrange(&mut img, 101, 1, 0);
    let song = build_song_data(&img);
    assert_eq!(song.stop_file_tick, Some(101));
    assert_eq!(song.arrangement[0].file_length_ticks, 99);
    assert_eq!(song.arrangement[1].file_tick_position, 99);
    assert_eq!(song.arrangement[1].chains[0].offset_file_ticks, 99);
    let tr = row_tracks(&song, 1).remove(0);
    assert_eq!(tr.file_ticks, [2, 2]);
    assert!(matches!(tr.events.as_slice(), [TrackEvent::NoteOn(_), TrackEvent::NoteOff(_)]));
}

#[test]
fn a_damaged_slot_can_sound_its_channel_prefix_but_cannot_invent_setup_commands_or_modify_the_image() {
    let mut img = song_with_track(1, &[
        Event::new(9, 42, TICK_ORIGIN + 1, 123, 0, 16),
        Event::new(8, 42, TICK_ORIGIN + 90, 64, 0, 16),
        Event::new(7, 100, TICK_ORIGIN + 150, 123, 8, 16),
        Event::new(9, 70, TICK_ORIGIN + 170, 123, 0, 16),
    ]);
    // Deliberately remove the sentinel. The bytes must remain isolated
    // from the following valid track in the same file.
    let slot = track_slot(1, 0);
    img.track_mut(slot).unwrap().end_mark = [79, 30, 129, 8, 50, 144];
    img.create_track(slot + 1);
    let original = img.to_bytes();
    let parsed = SonImage::parse(&original).unwrap();
    assert!(parsed.track(slot).is_none());
    let song = build_song_data(&parsed);
    assert_eq!(song.warnings.len(), 1);
    let tracks = row_tracks(&song, 0);
    assert!(matches!(tracks[0].events.as_slice(), [TrackEvent::NoteOn(_), TrackEvent::NoteOff(_)]));
    assert!(parsed.track(slot + 1).is_some());
    assert!(parsed.repaired_track_copy(6).is_none());
    assert!(parsed.repaired_track_copy(slot + 1).is_none());
    let bytes = parsed.repaired_track_copy(slot).unwrap();
    let copy = SonImage::parse(&bytes).unwrap();
    assert_eq!(copy.track(slot).unwrap().events.len(), 2);
    assert!(copy.repaired_track_copy(slot).is_none());
    for block in &parsed.blocks {
        if block.slot != slot {
            assert_eq!(&copy.blocks[copy.block_index(block.slot).unwrap()], block);
        }
    }
    assert_eq!(parsed.to_bytes(), original);
}

#[test]
fn a_final_open_row_can_stream_for_hours_without_retriggering_held_or_one_shot_events() {
    use son_parser::play::open_row_tracks;
    let mut img = song_with_track(1, &[
        Event::new(9, 36, TICK_ORIGIN, 100, 8, 16),
        Event::new(8, 36, TICK_ORIGIN + 65, 48, 8, 16),
        Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
    ]);
    let slot = track_slot(1, 1);
    img.create_track(slot);
    img.track_mut(slot).unwrap().events = vec![
        Event::new(9, 62, TICK_ORIGIN + 20, 70, 3, 16),
        Event::new(8, 62, TICK_ORIGIN + 330, 60, 3, 16),
    ];
    let song = build_song_data(&img);
    let a = open_row_tracks(&song, 0, 50).unwrap();
    assert_eq!(a[0].events.len(), 1);
    assert_eq!(a[1].events.len(), 1);
    let b = open_row_tracks(&song, 50, 320).unwrap();
    assert_eq!(b[0].events.iter().map(TrackEvent::tick).collect::<Vec<_>>(), [15, 142, 207]);
    assert_eq!(b[1].events.len(), 1);
    assert_eq!(b[1].events[0].tick(), 280);
    let c = open_row_tracks(&song, 192 * 1_000_000, 192).unwrap();
    assert_eq!(c[0].events.len(), 2);
    assert!(c[1].events.is_empty());
    assert!(open_row_tracks(&song, 1, 0).is_err());
    assert!(open_row_tracks(&song, 1, 6145).is_err());
    arrange(&mut img, 768, 0, 0);
    assert!(open_row_tracks(&build_song_data(&img), 768, 96).is_err());
}

#[test]
fn pattern_mode_starts_on_one_and_streams_only_the_stored_loops() {
    use son_parser::play::open_pattern_tracks;
    let mut img = song_with_track(1, &[
        Event::new(9, 45, TICK_ORIGIN + 101, 80, 1, 16),
        Event::new(8, 45, TICK_ORIGIN + 103, 64, 1, 16),
        Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
    ]);
    img.set_param_u8(0x324, 0);
    img.set_param_u8(0x326, 2);
    img.set_param_u8(0x32f, 1);
    let slot = track_slot(1, 1);
    img.create_track(slot);
    img.track_mut(slot).unwrap().events = vec![
        Event::new(9, 52, TICK_ORIGIN + 101, 80, 1, 16),
        Event::new(8, 52, TICK_ORIGIN + 293, 64, 1, 16),
    ];
    let song = build_song_data(&img);
    assert!(!song.arrange_mode);
    assert_eq!(song.active_pattern_index, 1);
    let tr = open_pattern_tracks(&song, 1, 192, 192).unwrap();
    assert_eq!(tr[0].file_ticks, [101, 103]);
    assert_eq!(tr[1].file_ticks, [101]);
    assert!(matches!(tr[1].events[0], TrackEvent::NoteOff(_)));
    assert!(open_pattern_tracks(&song, 0, 0, 192).is_err());
    assert!(open_pattern_tracks(&song, 100, 0, 192).is_err());
}

#[test]
fn start_plays_the_silent_fraction_of_the_first_arranged_bar() {
    // The 16 ST runs emitted FA for the first bar, or F2/Spp + FB beyond it.
    for dt in [1, 48, 192, 287, 384, 576, 720, 767, 768, 769, 816, 1152, 1536, 1600, 2304, 3072] {
        let mut img = song_with_track(1, &[]);
        img.track_mut(SLOT_ARRANGE).unwrap().events.clear();
        arrange(&mut img, dt, 0, 1);
        let song = build_song_data(&img);
        assert_eq!(song.start_tick, dt / 768 * 768);
        assert_eq!(song.arrangement[0].tick_position, dt);
    }
}

#[test]
fn silent_records_use_interrupts_and_cutoff_scans_the_rotated_channel_bitset() {
    let img = song_with_track(1, &[
        Event::new(7, 61, TICK_ORIGIN, 0, 0, 16),
        Event::new(8, 60, TICK_ORIGIN, 32, 4, 16),
        Event::new(9, 52, TICK_ORIGIN, 100, 4, 16),
        Event::new(9, 88, TICK_ORIGIN, 80, 4, 16),
        Event::new(9, 64, TICK_ORIGIN, 80, 4, 16),
    ]);
    let mut img = img;
    arrange(&mut img, 192, 0, 0);
    let song = build_song_data(&img);
    let tr = row_tracks(&song, 0).remove(0);
    assert_eq!(tr.events.iter().map(TrackEvent::tick).collect::<Vec<_>>(), [1, 1, 1, 1, 192, 192, 192]);
    let released: Vec<_> = tr.events.iter().filter_map(|e| match e {
        TrackEvent::NoteOff(o) => Some(o.note),
        _ => None,
    }).collect();
    assert_eq!(released, [60, 52, 88, 64]);
}

#[test]
fn the_flag_and_a_pickup_release_consume_ticks_at_each_loop_without_drifting() {
    use son_parser::play::open_row_tracks;
    let img = song_with_track(1, &[
        Event::new(9, 46, TICK_ORIGIN - 96, 100, 9, 16),
        Event::new(8, 46, TICK_ORIGIN - 1, 64, 9, 16),
        Event::new(9, 42, TICK_ORIGIN, 100, 9, 16),
        Event::new(8, 42, TICK_ORIGIN + 66, 64, 9, 16),
        Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
    ]);
    let song = build_song_data(&img);
    let tr = open_row_tracks(&song, 0, 576).unwrap().remove(0);
    assert_eq!(tr.events.iter().map(TrackEvent::tick).collect::<Vec<_>>(), [0, 66, 193, 193, 258, 385, 385, 450]);
    assert!(matches!(&tr.events[2], TrackEvent::NoteOff(e) if e.note == 46));
    let tr = open_row_tracks(&song, 192, 192).unwrap().remove(0);
    assert_eq!(tr.events.iter().map(TrackEvent::tick).collect::<Vec<_>>(), [1, 1, 66]);
}

#[test]
fn six_stored_releases_delay_the_first_chord_after_the_loop_flag_by_five_ticks() {
    use son_parser::play::open_pattern_tracks;
    let mut events = Vec::new();
    for k in 55..=61 {
        events.push(Event::new(9, k, TICK_ORIGIN, 80, 1, 16));
    }
    for k in 55..=60 {
        events.push(Event::new(8, k, TICK_ORIGIN + 191, 64, 1, 16));
    }
    events.push(Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0));
    for hi in [0, 1] {
        let mut img = song_with_track(1, &events);
        img.set_param_u8(0x32f, hi);
        let song = build_song_data(&img);
        for tick in [192, 384, 192_000] {
            let tr = open_pattern_tracks(&song, 1, tick - 1, 16).unwrap().remove(0);
            let ticks: Vec<_> = tr.events.iter().enumerate().map(|(i, e)| {
                tr.file_ticks.get(i).copied().unwrap_or_else(|| e.tick())
            }).collect();
            assert_eq!(ticks, [0, 1, 2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6]);
            assert!(matches!(&tr.events[6], TrackEvent::NoteOff(e) if e.via_note_on && e.note == 61));
        }
    }
}

#[test]
fn internal_playback_keeps_the_last_slowdown_and_leaves_smpte_reference_anchors_alone() {
    use son_parser::{options::SmpteFps, tempo::create_fixed_ref};
    let mut img = song_with_track(
        1,
        &[
            Event::new(7, 1, TICK_ORIGIN, 95, 0, 16),
            Event::new(9, 60, TICK_ORIGIN, 85, 0, 16),
            Event::new(8, 60, TICK_ORIGIN + 10, 0, 0, 16),
            Event::new(7, 1, TICK_ORIGIN + 768, 47, 0, 16),
        ],
    );
    create_fixed_ref(&mut img, TICK_ORIGIN, TICK_ORIGIN + 1536, 800_000, 0, SmpteFps::Fps25);
    let original = img.to_bytes();
    let song = build_song_data(&img);
    assert_eq!(song.patterns[1].total_ticks, 1536);
    assert_eq!(song.arrangement[0].length_ticks, 1536);
    for map in [&song.tempo_map, &son_parser::play::pattern_tempo_map(&song, 1)] {
        let times: Vec<_> = map.iter().map(|e| (e.tick, e.bpm)).collect();
        assert_eq!(times, [(0, 95.0), (768, 47.0)]);
    }
    assert_eq!(img.to_bytes(), original);
}

#[test]
fn tempo_limits_relative_offsets_and_simultaneous_changes_follow_the_timer() {
    use son_parser::tempo::{encode_relative_tempo_event, RelativeTempoEvent};
    let rel = |tick, bpm_offset| {
        encode_relative_tempo_event(&RelativeTempoEvent { tick: TICK_ORIGIN + tick, bpm_offset })
    };
    let mut img = song_with_track(
        1,
        &[
            Event::new(7, 1, TICK_ORIGIN, 12, 0, 16),
            Event::new(7, 1, TICK_ORIGIN + 96, 127, 8, 16),
            rel(192, 20),
            rel(384, -20),
            rel(576, -120),
            rel(672, 127),
        ],
    );
    img.set_param_u32(0x3f0, 1_200_000);
    let map = |img: &SonImage| build_song_data(img).tempo_map.into_iter().map(|e| e.bpm).collect::<Vec<_>>();
    assert_eq!(map(&img), [25.0, 250.0, 140.0, 100.0, 120.0, 247.0]);
    let other = track_slot(1, 1);
    img.create_track(other);
    img.track_mut(other).unwrap().events.push(Event::new(7, 1, TICK_ORIGIN, 78, 0, 16));
    assert_eq!(map(&img)[0], 78.0);
}

#[test]
fn tempo_pickups_and_odd_file_ticks_survive_delays_and_export_at_384_ppqn() {
    let mut img = song_with_track(
        1,
        &[
            Event::new(7, 1, TICK_ORIGIN - 1, 120, 0, 16),
            Event::new(7, 1, TICK_ORIGIN, 100, 0, 16),
            Event::new(7, 1, TICK_ORIGIN + 1, 60, 0, 16),
        ],
    );
    img.set_param_u8(son_parser::options::P_HI_RES_1536, 1);
    img.track_mut(track_slot(1, 0)).unwrap().header[0x10..0x12].copy_from_slice(&1i16.to_be_bytes());
    let song = build_song_data(&img);
    let map: Vec<_> = song.tempo_map.iter().map(|e| (e.file_tick, e.bpm)).collect();
    assert_eq!(map, [(0, 120.0), (1, 100.0), (2, 60.0)]);
    let mid = son_parser::midi_export::export_song_to_midi(&song, "rit.");
    assert!(mid.windows(14).any(|w| w == [
        1, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 1, 0xff, 0x51, 3, 0x0f, 0x42, 0x40
    ]));
}

#[test]
fn looping_tempo_tracks_follow_the_same_window_as_open_patterns_and_arrange_rows() {
    use son_parser::play::open_tempo_map;
    let mut img = song_with_track(
        1,
        &[
            Event::new(7, 1, TICK_ORIGIN, 100, 0, 16),
            Event::new(7, 1, TICK_ORIGIN + 192, 22, 8, 16),
            Event::new(4, 0, TICK_ORIGIN + 576, 0, 0, 16),
        ],
    );
    for scale in [1, 2] {
        if scale == 2 {
            assert!(son_parser::options::set_hi_res_1536(&mut img, true));
        }
        let song = build_song_data(&img);
        for pattern in [None, Some(1)] {
            let changes = open_tempo_map(&song, pattern, 768 * scale, 1536 * scale).unwrap();
            let map: Vec<_> = changes.iter().map(|e| (e.tick, e.bpm)).collect();
            assert_eq!(map, [(0, 150.0), (384, 100.0), (576, 150.0), (960, 100.0), (1152, 150.0)]);
            let far = open_tempo_map(&song, pattern, 115_200_000 * scale, 384 * scale).unwrap();
            assert_eq!(far.len(), 2);
            assert_eq!(far[1].file_tick, 192 * scale as i32);
        }
        assert!(open_tempo_map(&song, Some(0), 0, 1).is_err());
        assert!(open_tempo_map(&song, None, 0, 6145).is_err());
    }
    arrange(&mut img, 3072, 0, 0);
    assert!(open_tempo_map(&build_song_data(&img), None, 0, 1).is_err());
}

#[test]
fn edits_retain_only_keys_held_before_the_frontier_on_each_continuing_chain() {
    use son_parser::play::held_before;
    let mut img = song_with_track(1, &[
        Event::new(9, 58, TICK_ORIGIN + 10, 80, 5, 16),
        Event::new(9, 58, TICK_ORIGIN + 12, 72, 5, 16),
        Event::new(8, 58, TICK_ORIGIN + 110, 0, 5, 16),
        Event::new(8, 58, TICK_ORIGIN + 125, 0, 5, 16),
        Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
    ]);
    let source = track_slot(1, 0);
    let ghost = track_slot(1, 1);
    img.create_track(ghost);
    let header = &mut img.track_mut(ghost).unwrap().header;
    header[3] = 7;
    header[5] = 3;
    header[0x10..0x12].copy_from_slice(&8i16.to_be_bytes());
    header[0x14..0x16].copy_from_slice(&source.to_be_bytes());
    // Another chain splits the playing bank without retriggering it.
    arrange(&mut img, 96, 1, 2);
    let song = build_song_data(&img);
    let at = |tick| held_before(&song, Some(1), 0, tick, source);
    assert_eq!(at(0), [(0, source, 5, 58, 2, true), (0, ghost, 6, 61, 2, true)]);
    assert_eq!(at(14), at(0));
    assert_eq!(at(15), [(0, source, 5, 58, 1, false), (0, ghost, 6, 61, 2, true)]);
    assert_eq!(at(30), [(0, ghost, 6, 61, 1, false)]);
    assert!(at(38).is_empty());
    assert_eq!(at(192 * 1_000_000), at(0));
    assert!(held_before(&song, None, 1, 10, source).is_empty());
    assert_eq!(held_before(&song, None, 1, 11, source), [(-1, source, 5, 58, 1, true)]);
    assert!(held_before(&song, None, 1, 19, source + 2).is_empty());
}
