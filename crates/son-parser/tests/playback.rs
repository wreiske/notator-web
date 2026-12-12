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
            (192, 3, "pc"),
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
        track.events.iter().map(TrackEvent::tick).collect::<Vec<_>>(),
        [0, 0, 0, 800]
    );
}
