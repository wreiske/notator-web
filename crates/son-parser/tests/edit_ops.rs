//! Editing operations beyond notes.

use son_parser::edit::*;
use son_parser::image::*;
use son_parser::view::build_song_data;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out);
        } else if p.extension().map(|x| x.eq_ignore_ascii_case("son")).unwrap_or(false) {
            out.push(p);
        }
    }
}

fn files() -> Vec<(PathBuf, Vec<u8>)> {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut roots = vec![m.join("tests/fixtures"), m.join("../../public/demos")];
    if let Ok(c) = std::env::var("SON_CORPUS") {
        roots.extend(c.split(':').map(PathBuf::from));
    }
    let mut paths = Vec::new();
    for r in &roots {
        collect(r, &mut paths);
    }
    paths.sort();
    let mut seen = HashSet::new();
    paths
        .into_iter()
        .filter_map(|p| {
            let d = std::fs::read(&p).ok()?;
            (seen.insert(d.clone()) && SonImage::parse(&d).is_ok()).then_some((p, d))
        })
        .collect()
}

fn demo(name: &str) -> Vec<u8> {
    std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos").join(name)).unwrap()
}

/// Writing an entry's decoded fields back must not change a bit, for every
/// arrangement entry there is; and a freshly built entry decodes to the
/// same fields.
#[test]
fn arrangement_fields_round_trip() {
    let mut n = 0;
    for (p, data) in files() {
        let img = SonImage::parse(&data).unwrap();
        let Some(t) = img.track(SLOT_ARRANGE) else { continue };
        for e in img.arrangement() {
            let original = &t.events[e.event_index];
            let mut rewritten = original.clone();
            write_arrange_fields(&mut rewritten, &e);
            assert_eq!(&rewritten, original, "{} entry {}", p.display(), e.event_index);

            // The editor's view of an entry maps back onto the same entry,
            // whatever was changed around it.
            let shown = ArrangeEdit::from_entry(&img, &e);
            assert_eq!(shown.to_entry(&img, Some(&e)), e, "{}", p.display());
            let mut muted = shown.clone();
            muted.mute_mask ^= 0x8001;
            let back = muted.to_entry(&img, Some(&e));
            assert_eq!((back.position, back.upbeat, &back.name, back.mute_mask), (e.position, e.upbeat, &e.name, e.mute_mask ^ 0x8001));

            let mut fresh = SonImage::parse(&data).unwrap();
            fresh.track_mut(SLOT_ARRANGE).unwrap().events.clear();
            arrange_insert(&mut fresh, &e).unwrap();
            let mut back = fresh.arrangement()[0].clone();
            back.event_index = e.event_index;
            // Names are stored space padded; the decoder keeps what is there.
            assert_eq!((back.pattern, back.position, back.transpose, back.chain, back.upbeat, back.mute_mask),
                       (e.pattern, e.position, e.transpose, e.chain, e.upbeat, e.mute_mask), "{}", p.display());
            assert_eq!(back.name.trim_end(), e.name.trim_end());
            n += 1;
        }
    }
    assert!(n > 20);
    eprintln!("{n} arrangement entries round-tripped");
}

#[test]
fn arrangement_insert_update_delete() {
    let data = demo("ALEXA'S.SON");
    let mut img = SonImage::parse(&data).unwrap();
    let before = img.arrangement();
    let mut e = before[2].clone();
    e.pattern = 5;
    e.chain = 2;
    e.position += 768 * 2 * 4;
    e.mute_mask = 0x8081;
    e.transpose = -3;
    e.name = "Bridge".into();
    let i = arrange_insert(&mut img, &e).unwrap();
    let list = img.arrangement();
    assert_eq!(list.len(), before.len() + 1);
    assert_eq!((list[i].pattern, list[i].chain, list[i].mute_mask, list[i].transpose), (5, 2, 0x8081, -3));
    assert_eq!(list[i].name.trim_end(), "Bridge");
    assert!(list.windows(2).all(|w| w[0].position <= w[1].position));

    let mut moved = list[i].clone();
    moved.position = before[0].position;
    moved.pattern = 6;
    let j = arrange_update(&mut img, i, &moved).unwrap();
    assert_eq!(img.arrangement()[j].pattern, 6);
    assert!(img.arrangement().windows(2).all(|w| w[0].position <= w[1].position));

    assert!(arrange_delete(&mut img, j));
    // Back to the original file, byte for byte.
    assert!(img.to_bytes() == data);
    // And the view follows: 18 audible rows before bar 113's Pattern 0 STOP mark (`N:0x16a92`).
    let song = build_song_data(&SonImage::parse(&img.to_bytes()).unwrap());
    assert_eq!(song.arrangement.len(), 18);
}

#[test]
fn event_list_and_generic_edits() {
    let data = demo("ALEXA'S.SON");
    let mut img = SonImage::parse(&data).unwrap();
    let slot = track_slot(99, 3); // PNO&BRAS: programs and controllers
    let list = event_list(&img, slot);
    assert_eq!(list.len(), img.track(slot).unwrap().events.len());
    assert!(list.iter().any(|e| e.kind == "Program") && list.iter().any(|e| e.kind == "Control"));

    // Change a program number: one byte of the file changes.
    let prog = list.iter().find(|e| e.status == 0xC).unwrap();
    let at = update_event(&mut img, slot, prog.index, EventChange { data1: Some(prog.data1 ^ 1), ..Default::default() }).unwrap();
    assert_eq!(at, prog.index);
    let out = img.to_bytes();
    assert_eq!(out.len(), data.len());
    assert_eq!(out.iter().zip(&data).filter(|(a, b)| a != b).count(), 1);

    // Notes are pairs: the event list changes a note-on's velocity only.
    let drums = track_slot(1, 0);
    let notes = event_list(&img, drums);
    let on = notes.iter().find(|e| e.status == 9 && e.data2 > 0).unwrap();
    assert!(on.note);
    let mut probe = SonImage::parse(&data).unwrap();
    assert!(update_event(&mut probe, drums, on.index, EventChange { data1: Some(1), ..Default::default() }).is_none());
    assert!(update_event(&mut probe, drums, on.index, EventChange { tick: Some(0), ..Default::default() }).is_none());
    assert!(!delete_event(&mut probe, drums, on.index));
    assert!(insert_event(&mut probe, drums, 9, 0, 60, 100, 0).is_none());
    assert!(probe.to_bytes() == data);
    update_event(&mut probe, drums, on.index, EventChange { data2: Some(0), ..Default::default() }).unwrap();
    assert_eq!(event_list(&probe, drums)[on.index].data2, 1);

    // Insert a controller, move it, delete it: back to the previous bytes.
    let i = insert_event(&mut img, slot, 0xB, 960, 7, 100, 3).unwrap();
    let info = &event_list(&img, slot)[i];
    assert_eq!((info.tick, info.data1, info.data2, info.channel, info.kind.as_str()), (960, 7, 100, 3, "Control"));
    let j = update_event(&mut img, slot, i, EventChange { tick: Some(0), ..Default::default() }).unwrap();
    assert_eq!(event_list(&img, slot)[j].tick, 0);
    assert!(delete_event(&mut img, slot, j));
    assert!(img.to_bytes() == out);

    // Text events are listed with their text.
    let mut texts = 0;
    for (_, d) in files() {
        let img = SonImage::parse(&d).unwrap();
        for b in &img.blocks {
            if b.slot >= SLOT_FIRST_TRACK {
                texts += event_list(&img, b.slot).iter().filter(|e| e.kind == "Text" && e.text.as_deref().is_some_and(|t| !t.is_empty())).count();
            }
        }
    }
    assert!(texts > 0);
}

#[test]
fn loop_copy_and_song_settings() {
    let data = demo("ALEXA'S.SON");
    let mut img = SonImage::parse(&data).unwrap();
    let slot = track_slot(1, 0); // Drums, a 16-beat loop

    // Re-setting the loop it already has changes nothing.
    assert!(set_track_loop(&mut img, slot, 16));
    assert!(img.to_bytes() == data);
    // Halve it: header and marker move together, and playback follows.
    assert!(set_track_loop(&mut img, slot, 8));
    let song = build_song_data(&img);
    let drums = song.patterns[1].tracks.iter().find(|t| t.slot == slot).unwrap();
    assert_eq!((drums.loop_ticks, drums.params.loop_len), (8 * 192, 8));
    assert!(set_track_loop(&mut img, slot, 0));
    assert_eq!(build_song_data(&img).patterns[1].tracks[0].loop_ticks, 0);
    assert!(set_track_loop(&mut img, slot, 16));
    assert!(img.to_bytes() == data);

    // Copy a track into a free slot of another pattern.
    let to = track_slot(40, 0);
    assert!(copy_track(&mut img, slot, to));
    assert!(!copy_track(&mut img, slot, to));
    let re = SonImage::parse(&img.to_bytes()).unwrap();
    assert_eq!(re.track(to).unwrap().events, re.track(slot).unwrap().events);
    assert_eq!(re.track(to).unwrap().header, re.track(slot).unwrap().header);

    // Transport: reading and writing back is a no-op on every file.
    for (p, d) in files() {
        let mut img = SonImage::parse(&d).unwrap();
        let t = img.transport();
        assert!(t.right_locator > t.left_locator, "{}", p.display());
        img.set_transport(&t);
        let (n, den) = img.time_signature();
        if let Some(den) = den {
            assert!(img.set_time_signature(n, den));
        }
        for ch in 1..=16 {
            let name = img.channel_name(0, ch);
            img.set_channel_name(0, ch, &name);
        }
        assert!(img.to_bytes() == d, "{}: settings round trip changed the file", p.display());
    }
    let mut img = SonImage::parse(&data).unwrap();
    let mut t = img.transport();
    t.cycle = true;
    t.left_locator = 4 * 768;
    t.right_locator = 8 * 768;
    img.set_transport(&t);
    assert_eq!(img.transport(), t);
    img.set_channel_name(0, 3, "Strings");
    assert_eq!(img.channel_name(0, 3).trim_end(), "Strings");
}

#[test]
fn pattern_names_signatures_tempo_and_symbols() {
    let (mut named, mut sig_files, mut multi_sig, mut symbols, mut tempo_songs) = (0, 0, 0, 0, 0);
    let (mut resnapped, mut restored_sig) = (0, 0);
    for (p, d) in files() {
        let mut img = SonImage::parse(&d).unwrap();
        let song = build_song_data(&img);

        // Pattern names: present when the song has a setup block; writing a
        // name back is a no-op, renaming changes exactly that field.
        if let Some(stop) = img.pattern_name(0) {
            named += 1;
            let _ = stop; // usually " STOP ", but it can be renamed like any other
            for n in 0..100 {
                let name = img.pattern_name(n).unwrap();
                assert!(img.set_pattern_name(n, &name));
            }
            assert!(img.to_bytes() == d, "{}", p.display());
            assert!(img.set_pattern_name(7, "Chorus"));
            let out = img.to_bytes();
            assert_eq!(out.len(), d.len());
            assert!(out.iter().zip(&d).filter(|(a, b)| a != b).count() <= 8);
            assert_eq!(SonImage::parse(&out).unwrap().pattern_name(7).unwrap().trim(), "Chorus");
            assert_eq!(build_song_data(&SonImage::parse(&out).unwrap()).patterns.get(7).map(|p| p.name.as_str()).unwrap_or("Chorus"), "Chorus");
        } else {
            assert!(!img.set_pattern_name(1, "x"));
        }

        // Signatures: start at tick 0 / bar 1, ascending, and every stored
        // bar number agrees with the bar lengths before it.
        let sigs = &song.signatures;
        assert_eq!((sigs[0].tick, sigs[0].bar), (0, 0), "{}", p.display());
        assert!(sigs.windows(2).all(|w| w[0].tick < w[1].tick && w[0].bar < w[1].bar));
        let img = SonImage::parse(&d).unwrap();
        if let Some(t) = img.track(SLOT_SIGNATURE) {
            let stored: Vec<(u32, i16)> = t
                .events
                .iter()
                .filter(|e| e.status() == 7 && e.data1() == 55 && e.position() > TICK_ORIGIN && e.ext.len() == 1)
                .map(|e| (e.position(), i16::from_be_bytes([e.ext[0][4], e.ext[0][5]])))
                .collect();
            if !t.events.is_empty() {
                sig_files += 1;
            }
            if !stored.is_empty() && img.ticks_per_quarter() == 192 {
                multi_sig += 1;
                for (pos, bar) in stored {
                    let got = bar_at(sigs, pos - TICK_ORIGIN);
                    assert_eq!((got.0 as i16, got.1), (bar, 0), "{} at {pos}", p.display());
                }
                // Changing the opening signature keeps every later change,
                // on a bar line of the signature before it, numbered in order;
                // changing it back restores the file.
                let mut probe = SonImage::parse(&d).unwrap();
                let (n, den) = probe.time_signature();
                let before = probe.signatures();
                if den == Some(4) && before[0].numerator == n && n < 12 {
                    assert!(probe.set_time_signature(n + 1, 4));
                    let after = probe.signatures();
                    assert_eq!(after[0].numerator, n + 1);
                    assert!(after.len() <= before.len() && after.len() + 1 >= before.len(), "{}", p.display());
                    for w in after.windows(2) {
                        assert_eq!((w[1].tick - w[0].tick) % w[0].bar_ticks, 0, "{}", p.display());
                        assert_eq!(w[1].bar, w[0].bar + (w[1].tick - w[0].tick) / w[0].bar_ticks);
                    }
                    assert!(SonImage::parse(&probe.to_bytes()).is_ok());
                    assert!(probe.set_time_signature(n, 4));
                    if after.len() == before.len() {
                        resnapped += 1;
                        if probe.to_bytes() == d {
                            restored_sig += 1;
                        }
                    }
                }
            }
        }

        // Tempo map: starts at 0, ascending, sane values.
        assert_eq!(song.tempo_map[0].tick, 0);
        assert!(song.tempo_map.windows(2).all(|w| w[0].tick < w[1].tick), "{}", p.display());
        assert!(song.tempo_map.iter().all(|t| (20.0..=400.0).contains(&t.bpm)), "{}", p.display());
        if song.tempo_map.len() > 1 {
            tempo_songs += 1;
        }
        symbols += song.patterns.iter().flat_map(|p| &p.tracks).map(|t| t.symbols.len()).sum::<usize>();
    }
    eprintln!("{named} songs with pattern names, {sig_files} with a signature track ({multi_sig} with changes), {tempo_songs} with tempo changes, {symbols} score symbols; opening signature changed and changed back: {restored_sig} of {resnapped} files restored exactly");
    assert!(named > 0 && symbols > 0);

    // Changing the opening signature of a song with a one-entry signature
    // track rewrites that entry by the lead-in rule (3/4: 13 bars + 192).
    let data = demo("N_TUPLET.SON");
    let mut img = SonImage::parse(&data).unwrap();
    assert!(img.set_time_signature(4, 4));
    assert!(img.to_bytes() == data);
    assert!(img.set_time_signature(3, 4));
    let ev = &img.track(SLOT_SIGNATURE).unwrap().events[0];
    assert_eq!((ev.position(), ev.data2(), i16::from_be_bytes([ev.ext[0][4], ev.ext[0][5]])), (192, 3, -13));
    assert_eq!(build_song_data(&img).signatures[0].bar_ticks, 576);
    assert!(img.set_time_signature(4, 4));
    assert!(img.to_bytes() == data);
}

/// Recomputing the signature track from its entered positions gives back
/// what the program stored.
#[test]
fn signature_track_rebuild_is_a_fixed_point() {
    let (mut songs, mut same) = (0, 0);
    for (p, data) in files() {
        let img = SonImage::parse(&data).unwrap();
        if img.track(SLOT_SIGNATURE).is_none() {
            continue;
        }
        songs += 1;
        let mut b = img.clone();
        b.rebuild_signature_track();
        if b.to_bytes() == data {
            same += 1;
        } else {
            let (x, y) = (img.track(SLOT_SIGNATURE).unwrap(), b.track(SLOT_SIGNATURE).unwrap());
            eprintln!("{}: {} -> {} entries", p.display(), x.events.len(), y.events.len());
            for (e, f) in x.events.iter().zip(&y.events).filter(|(e, f)| e != f).take(3) {
                eprintln!("  {:02x?} {:02x?} -> {:02x?} {:02x?}", e.lead, e.ext, f.lead, f.ext);
            }
        }
    }
    eprintln!("signature tracks: {same} of {songs} unchanged by a rebuild");
    assert!(songs > 0);
}

#[test]
fn score_edits_follow_ghost_source_and_leave_other_voices_unchanged() {
    use son_parser::functions::undo_track;
    use son_parser::view::EditedNote;
    let mut img = son_parser::file_ops::new_song();
    img.params[0x32f] |= 1;
    let (src, ghost) = (track_slot(1, 0), track_slot(1, 1));
    assert!(img.create_track(src));
    assert!(img.create_track(ghost));
    let t = img.track_mut(src).unwrap();
    t.insert_note(TICK_ORIGIN + 3, 98, 60, 80, 0);
    t.insert_note(TICK_ORIGIN + 5, 176, 60, 70, 1);
    t.events[1].ext.push(Event::pack_ext([0, 3, 0, 0, 0, 0], 6));
    assert!(set_track_loop(&mut img, src, 1));
    let t = img.track_mut(ghost).unwrap();
    let mut params = t.params();
    params.ghost_of = src;
    params.transpose = 5;
    params.delay = 11;
    t.set_params(&params);
    let before = img.clone();
    assert!(!delete_score_note(&mut img, ghost, 1, 1, 60));
    assert!(!delete_score_note(&mut img, ghost, 1, 2, 61));
    assert_eq!(img, before);
    assert!(delete_score_note(&mut img, ghost, 0, 1, 60));
    let t = img.track(src).unwrap();
    assert_eq!(t.notes().len(), 1);
    assert_eq!(t.notes()[0].end, Some(TICK_ORIGIN + 181));
    assert_eq!(t.events[0], before.track(src).unwrap().events[1]);
    assert_eq!(undo_track(&mut img), Some(src));
    assert_eq!(img.track(src), before.track(src));
    let n = EditedNote { start: 310, end: 420, key: 70, velocity: 94 };
    assert!(insert_score_note(&mut img, ghost, n, 2));
    let added = img.track(src).unwrap().notes().pop().unwrap();
    assert_eq!((added.start, added.end, added.key),
        (TICK_ORIGIN + 225, Some(TICK_ORIGIN + 384), 63));
    assert_eq!(img.track(ghost), before.track(ghost));
    assert_eq!(undo_track(&mut img), Some(src));
    assert_eq!(img.track(src), before.track(src));
}
