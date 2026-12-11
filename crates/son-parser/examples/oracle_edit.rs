//! Apply a set of library edits to a song, for checking against the original
//! program (see tools/oracle). Usage: oracle_edit IN.SON OUT.SON
use son_parser::image::*;
use son_parser::view::*;
use son_parser::SonImage;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    let song = build_song_data(&img);
    // First track with notes: transpose all, drop one, add one.
    let tr = song.patterns.iter().flat_map(|p| &p.tracks).find(|t| t.events.len() >= 8).unwrap();
    let mut notes: Vec<EditedNote> = Vec::new();
    let mut open: std::collections::HashMap<u8, Vec<(u32, u8)>> = Default::default();
    for ev in &tr.events {
        match ev {
            son_parser::types::TrackEvent::NoteOn(e) => open.entry(e.note).or_default().push((e.tick, e.velocity)),
            son_parser::types::TrackEvent::NoteOff(e) => {
                if let Some((s, v)) = open.get_mut(&e.note).and_then(Vec::pop) {
                    notes.push(EditedNote { start: s, end: e.tick, key: e.note + 2, velocity: v });
                }
            }
            _ => {}
        }
    }
    notes.remove(0);
    notes.push(EditedNote { start: 96, end: 240, key: 60, velocity: 100 });
    println!("slot {} {:?}", tr.slot, apply_notes(&mut img, tr.slot, &notes).unwrap());
    img.track_mut(tr.slot).unwrap().set_name("EDITED");
    // A brand-new track in the first free slot of that pattern.
    let base = tr.slot - (tr.slot - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN;
    let free = (base..base + 16).find(|&s| img.block_index(s).is_none());
    if let Some(slot) = free {
        img.create_track(slot);
        let n = [EditedNote { start: 0, end: 192, key: 48, velocity: 90 }, EditedNote { start: 192, end: 384, key: 52, velocity: 90 }];
        println!("new slot {slot} {:?}", apply_notes(&mut img, slot, &n).unwrap());
        img.track_mut(slot).unwrap().set_name("NEWTRACK");
    }
    img.set_tempo_bpm(133.0);
    if a.get(3).map(String::as_str) == Some("full") {
        use son_parser::edit::*;
        let slot = tr.slot;
        // Event list edits: a controller, a program change, a pitch bend.
        insert_event(&mut img, slot, 0xB, 0, 7, 100, 0).unwrap();
        insert_event(&mut img, slot, 0xC, 0, 5, 0, 0).unwrap();
        let i = insert_event(&mut img, slot, 0xE, 384, 0, 0x50, 0).unwrap();
        update_event(&mut img, slot, i, EventChange { tick: Some(480), data2: Some(0x60), ..Default::default() }).unwrap();
        // Loop, copy, parameters.
        set_track_loop(&mut img, slot, 8);
        if let Some(free) = (base..base + 16).find(|&s| img.block_index(s).is_none()) {
            assert!(copy_track(&mut img, slot, free));
            let t = img.track_mut(free).unwrap();
            t.set_name("COPY");
            let mut p = t.params();
            p.transpose = 12;
            p.velocity = -10;
            p.delay = 6;
            t.set_params(&p);
        }
        // Quantize the edited track to 1/16, groove another one, name the pattern.
        use son_parser::quantize::*;
        assert!(quantize_track(&mut img, slot, 4, QuantizeMode::MusicalII));
        if let Some(other) = (base..base + 16).find(|&s| s != slot && img.track(s).is_some_and(|t| t.events.len() > 8)) {
            assert!(groove_track(&mut img, other, -5));
        }
        // Adaptive Groove, length functions and a signature change as well.
        if let Some(third) = (base..base + 16).find(|&s| s != slot && img.track(s).is_some_and(|t| t.events.len() > 8 && t.header[8] == 0)) {
            quantize_track(&mut img, third, 15, QuantizeMode::MusicalII);
            length_track(&mut img, third, LengthOp::Minimum, 24);
        }
        img.set_time_signature(3, 4);
        img.set_pattern_name((slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN, "LibPat");
        // Arrangement: change the second entry, add one on chain b, drop the last.
        let list = img.arrangement();
        if list.len() >= 3 {
            let mut e = list[1].clone();
            e.transpose = 2;
            e.mute_mask = 0x8081;
            e.name = "LibEdit".into();
            arrange_update(&mut img, 1, &e).unwrap();
            let mut n = list[1].clone();
            n.chain = 1;
            n.pattern = ((slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as u8;
            n.mute_mask = 0;
            n.name = "ChainB".into();
            arrange_insert(&mut img, &n).unwrap();
            let last = img.arrangement().len() - 1;
            arrange_delete(&mut img, last);
        }
        // Song settings.
        let mut t = img.transport();
        t.cycle = true;
        t.play_click = true;
        t.left_locator = 2 * 768;
        t.right_locator = 6 * 768;
        img.set_transport(&t);
        img.set_time_signature(3, 4);
        img.set_channel_name(0, 5, "LibName");
    }
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
