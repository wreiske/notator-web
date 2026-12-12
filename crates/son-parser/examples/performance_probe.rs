//! Generate a small .SON for comparing the Atari MIDI wire output and the player.
//! Contains notes, a mixer fader, a controller template and a non-commercial SysEx.
use son_parser::edit::arrange_insert;
use son_parser::file_ops::new_song;
use son_parser::image::{track_slot, Event, SLOT_ARRANGE, TICK_ORIGIN as T};
use son_parser::rmg::{MidiMixerEvent as Mixer, RmgConfig, RmgTemplate};
use son_parser::song::ArrangeEntry;
use son_parser::sysex::pack_sysex_event;

pub fn song() -> son_parser::image::SonImage {
    let mut img = new_song();
    img.set_param_u8(0x324, 1);
    img.track_mut(SLOT_ARRANGE).unwrap().events.clear();
    for (pos, pattern) in [(0, 1), (1536, 0)] {
        arrange_insert(
            &mut img,
            &ArrangeEntry {
                pattern,
                position: T + pos,
                chain: 0,
                transpose: 0,
                upbeat: T,
                mute_mask: 0,
                mute_mask_hi: 0,
                name: String::new(),
                event_index: 0,
            },
        )
        .unwrap();
    }
    let mut rmg = RmgConfig::from_image(&img).unwrap();
    rmg.banks[0].templates[3] = RmgTemplate::control_change(3, 11);
    assert!(rmg.write_to_image(&mut img));
    let mut track = |index, name: &str, events: Vec<Event>| {
        let slot = track_slot(1, index);
        img.create_track(slot);
        let track = img.track_mut(slot).unwrap();
        track.header[3] = 0;
        track.set_name(name);
        track.events = events;
    };
    let e = |tick, kind, a, b, ch| Event::new(kind, a, T + tick, b, ch, 0x10);
    track(
        0,
        "Mute",
        vec![
            e(0, 12, 1, 0, 1),
            e(192, 7, 3, 2, 0),
            e(576, 7, 4, 2, 0),
            e(768, 7, 3, 3, 0),
            e(1152, 7, 4, 3, 0),
        ],
    );
    track(
        1,
        "Piano",
        vec![
            e(48, 9, 60, 80, 1),
            e(96, 8, 60, 36, 1),
            e(144, 9, 61, 81, 1),
            e(240, 8, 61, 38, 1),
            e(288, 9, 62, 82, 1),
            e(336, 8, 62, 40, 1),
            e(432, 11, 7, 85, 1),
            e(576, 9, 63, 83, 1),
            e(624, 9, 63, 0, 1),
            e(864, 9, 64, 84, 1),
            e(912, 8, 64, 44, 1),
        ],
    );
    track(
        2,
        "Loop",
        vec![e(16, 9, 70, 97, 2), e(32, 8, 70, 42, 2), e(192, 4, 0, 0, 0)],
    );
    track(
        3,
        "Devices",
        vec![
            e(60, 7, 5, 98, 3),
            Mixer::Level {
                index: 1,
                level: 101,
            }
            .to_event(T + 96),
            Mixer::Flag {
                index: 1,
                flag_type: 6,
                on: true,
            }
            .to_event(T + 156),
            Mixer::Level {
                index: 1,
                level: 88,
            }
            .to_event(T + 216),
            Mixer::Flag {
                index: 1,
                flag_type: 6,
                on: false,
            }
            .to_event(T + 276),
            pack_sysex_event(T + 336, &[0x7d, 0x01, 0, 0x23]).unwrap(),
            e(408, 7, 50, 37, 0),
            e(488, 10, 63, 88, 3),
            e(536, 13, 44, 0, 3),
            e(584, 14, 20, 64, 3),
        ],
    );
    img
}

/// Modes 0/2 start with the automatic clock on. Modes 2/3 turn it off
/// again just before the terminal row. The controller marks quarter beats.
pub fn clock_song(mode: u8) -> son_parser::image::SonImage {
    let mut img = song();
    img.set_param_u8(0x375, (img.param_u8(0x375) & !1) | (mode & 1));
    for i in 0..4 {
        img.track_mut(track_slot(1, i)).unwrap().events.clear();
    }
    let track = img.track_mut(track_slot(1, 0)).unwrap();
    for i in 0..16 {
        let t = T + i * 96;
        track.events.push(Event::new(11, 11, t, i as u8, 0, 16));
        let (sub, byte) = match i {
            1 => (100, 250),
            2 => (100, 251),
            3 => (100, 252),
            4 => (100, 248),
            5 => (101, 0),
            9 => (101, 1),
            14 if mode >= 2 => (101, 0),
            _ => continue,
        };
        track
            .events
            .push(Event::new(7, sub, t, byte & 127, (byte >> 4) & 8, 16));
    }
    img
}

/// One attack on each incoming clock boundary, with a release in between.
/// The same pulse advances 8 or 16 file ticks at 192 and 384 PPQN.
pub fn follow_song(hi_res: bool) -> son_parser::image::SonImage {
    let mut img = song();
    img.set_param_u8(0x325, 1);
    img.set_param_u32(0x3f0, 1_200_000);
    for i in 0..4 {
        img.track_mut(track_slot(1, i)).unwrap().events.clear();
    }
    let tr = img.track_mut(track_slot(1, 0)).unwrap();
    for n in 0..192 {
        let key = 30 + (n % 90) as u8;
        tr.events.push(Event::new(9, key, T + n * 8, 90, 0, 16));
        tr.events.push(Event::new(8, key, T + n * 8 + 4, 64, 0, 16));
    }
    if hi_res {
        assert!(son_parser::options::set_hi_res_1536(&mut img, true));
    }
    img
}

/// An open three-beat tempo loop against a half-beat controller loop.
/// Both cross the finite length estimate and window boundaries repeatedly.
fn open_tempo(mode: u8) -> son_parser::image::SonImage {
    let mut img = song();
    img.set_param_u32(0x3f0, 1_200_000);
    img.set_param_u8(0x324, mode & 1);
    img.track_mut(SLOT_ARRANGE)
        .unwrap()
        .events
        .retain(|e| e.position() <= T);
    for i in 0..4 {
        img.track_mut(track_slot(1, i)).unwrap().events.clear();
    }
    img.track_mut(track_slot(1, 0)).unwrap().events = vec![
        Event::new(7, 1, T, 100, 0, 16),
        Event::new(7, 1, T + 192, 22, 8, 16),
        Event::new(4, 0, T + 576, 0, 0, 16),
    ];
    img.track_mut(track_slot(1, 1)).unwrap().events = vec![
        Event::new(11, 11, T, 11, 0, 16),
        Event::new(4, 0, T + 96, 0, 0, 16),
    ];
    if mode >= 2 {
        assert!(son_parser::options::set_hi_res_1536(&mut img, true));
    }
    img
}

/// Controllers before, on and after the cycle interrupt, plus a held
/// key whose authored release falls inside the pre-roll. Use the original
/// file ticks so a cycle can also be one tick off a 16th-note boundary.
pub fn cycle_song(left: u32, right: u32, high: bool, clock: bool) -> son_parser::image::SonImage {
    let mut img = clock_song(u8::from(!clock));
    img.set_param_u32(0x3f0, 1_200_000);
    if high {
        assert!(son_parser::options::set_hi_res_1536(&mut img, true));
    }
    let sc = img.ticks_per_quarter() / 192;
    assert!(left < right && right >= 44 * sc && right < 0xf0000);
    img.set_param_u8(0x328, 1);
    img.set_param_u32(0x388, T + left - 16 * sc);
    img.set_param_u32(0x3b0, T + right - 16 * sc - 1);
    let a = img.track_mut(track_slot(1, 0)).unwrap();
    a.events.clear();
    for i in 0..128 {
        a.events
            .push(Event::new(11, 11, T + i * 12 * sc, i as u8, 0, 16));
    }
    let b = img.track_mut(track_slot(1, 1)).unwrap();
    let points = [
        right - 16 * sc - 3,
        right - 16 * sc - 1,
        right - 16 * sc,
        right - 1,
        right,
        right + 1,
    ];
    for (i, p) in points.into_iter().enumerate() {
        b.events.push(Event::new(11, 12, T + p, i as u8, 1, 16));
    }
    let c = img.track_mut(track_slot(1, 2)).unwrap();
    c.events
        .push(Event::new(9, 67, T + right - 44 * sc, 103, 1, 16));
    c.events
        .push(Event::new(8, 67, T + right - 8 * sc, 54, 1, 16));
    img
}

fn main() {
    let path = std::env::args_os().nth(1).expect("output file path");
    let image = match std::env::args().nth(2) {
        Some(mode) if mode.starts_with("cycle-") => {
            let args: Vec<u32> = mode[6..].split('-').map(|s| s.parse().unwrap()).collect();
            assert!(
                args.len() == 4 && matches!(args[2], 192 | 384),
                "cycle-left-right-ppqn-clock"
            );
            cycle_song(args[0], args[1], args[2] == 384, args[3] != 0)
        }
        Some(mode) if mode.starts_with("tempo-") => {
            open_tempo(mode[6..].parse().expect("tempo mode 0..3"))
        }
        Some(mode) if mode == "follow" => follow_song(false),
        Some(mode) if mode == "follow-384" => follow_song(true),
        Some(mode) => clock_song(mode.parse().expect("clock probe number (0..3)")),
        None => song(),
    };
    std::fs::write(path, image.to_bytes()).unwrap();
}
