//! The app-facing view and the edit path the web editor uses.

use son_parser::image::*;
use son_parser::types::*;
use son_parser::play::{row_tracks, PlayTrack};
use son_parser::view::*;

/// A row as a flat list of (tick, slot, name, event).
fn row_events(song: &SongData, row: usize) -> Vec<(u32, u16, String, TrackEvent)> {
    row_tracks(song, row)
        .into_iter()
        .flat_map(|t: PlayTrack| {
            let (slot, name) = (t.slot, t.name.clone());
            t.events.into_iter().map(move |e| (e.tick(), slot, name.clone(), e))
        })
        .collect()
}
use std::collections::{HashMap, HashSet};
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

fn files(roots: &[PathBuf]) -> Vec<(PathBuf, Vec<u8>)> {
    let mut paths = Vec::new();
    for r in roots {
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

fn fixture_roots() -> Vec<PathBuf> {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    vec![m.join("tests/fixtures"), m.join("../../public/demos")]
}

/// Legacy view callers still pair note-ons with
/// note-offs per key (last in, first out) and close open notes at the end.
fn editor_notes(track: &Track, total_ticks: u32) -> Vec<EditedNote> {
    let mut out = Vec::new();
    let mut pending: HashMap<u8, Vec<(u32, u8)>> = HashMap::new();
    for ev in &track.events {
        match ev {
            TrackEvent::NoteOn(e) => pending.entry(e.note).or_default().push((e.tick, e.velocity)),
            TrackEvent::NoteOff(e) => {
                if let Some((start, velocity)) = pending.get_mut(&e.note).and_then(Vec::pop) {
                    out.push(EditedNote { start, end: e.tick, key: e.note, velocity });
                }
            }
            _ => {}
        }
    }
    for (key, open) in pending {
        for (start, velocity) in open {
            out.push(EditedNote { start, end: total_ticks, key, velocity });
        }
    }
    out
}

fn check(files: &[(PathBuf, Vec<u8>)]) -> (usize, usize) {
    let (mut tracks, mut events) = (0, 0);
    for (p, data) in files {
        let mut img = SonImage::parse(data).unwrap();
        let song = build_song_data(&img);
        assert!(!song.patterns.is_empty());
        assert_eq!(song.ticks_per_beat, 192);
        assert_eq!(song.tempo_map[0].tick, 0);
        assert!(song.tempo_map.windows(2).all(|w| w[0].tick < w[1].tick));
        assert!(song.tempo_map.iter().all(|t| (20.0..=400.0).contains(&t.bpm)), "{}", p.display());
        for (i, pat) in song.patterns.iter().enumerate() {
            assert_eq!(pat.index, i);
            for tr in &pat.tracks {
                tracks += 1;
                events += tr.events.len();
                assert!(tr.channel < 16);
                assert!(tr.events.windows(2).filter(|w| w[0].tick() > w[1].tick()).count() * 1000 <= tr.events.len().max(1000),
                    "{} slot {}: events badly out of order", p.display(), tr.slot);
                for ev in &tr.events {
                    if let TrackEvent::NoteOn(n) = ev {
                        assert!((1..=127).contains(&n.velocity));
                    }
                }
                // Saving a track from the editor without touching it must not
                // change a single byte of the file.
                if let Some(roll) = son_parser::roll::snapshot(&img, tr.slot) {
                    let result = son_parser::roll::apply(&mut img, tr.slot, roll.source_slot, &roll.revision, &roll.notes)
                        .expect("submitting an unchanged snapshot must always work");
                    assert_eq!((result.kept, result.changed, result.deleted, result.inserted), (roll.notes.len(), 0, 0, 0));
                }
                let notes = editor_notes(tr, pat.total_ticks);
                assert_eq!(tr.recovered, img.track(tr.slot).is_none());
                if tr.recovered {
                    assert!(img.blob(tr.slot).is_some());
                    assert!(!song.warnings.is_empty());
                    assert!(son_parser::roll::snapshot(&img, tr.slot).is_none());
                    assert!(apply_notes(&mut img, tr.slot, &notes).is_none());
                    continue;
                }
                if tr.params.ghost_of != 0 {
                    assert!(apply_notes(&mut img, tr.slot, &notes).is_none());
                    continue;
                }
                let r = apply_notes(&mut img, tr.slot, &notes).unwrap();
                assert_eq!((r.changed, r.deleted, r.inserted), (0, 0, 0), "{} slot {}", p.display(), tr.slot);
            }
        }
        for e in &song.arrangement {
            assert!(!e.chains.is_empty());
            assert_eq!(e.chains[0].pattern as usize, e.pattern_index);
            for c in &e.chains {
                assert!((c.pattern as usize) < song.patterns.len() && c.offset_ticks <= e.tick_position as i32);
            }
            assert!(e.pattern_index < song.patterns.len() && e.length_ticks > 0, "{}", p.display());
        }
        assert!(img.to_bytes() == *data, "{}: no-op edit changed the file", p.display());
    }
    (tracks, events)
}

#[test]
fn fixtures_view_and_noop_edit() {
    let (tracks, events) = check(&files(&fixture_roots()));
    assert!(tracks > 0 && events > 0);
}

#[test]
fn corpus_view_and_noop_edit() {
    let Ok(roots) = std::env::var("SON_CORPUS") else {
        eprintln!("SON_CORPUS not set; skipping");
        return;
    };
    let roots: Vec<PathBuf> = roots.split(':').map(PathBuf::from).collect();
    let fs = files(&roots);
    let (tracks, events) = check(&fs);
    eprintln!("corpus: {} files, {tracks} tracks, {events} playable events", fs.len());
}

#[test]
fn editing_notes_changes_only_those_notes() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("tests/fixtures/EXAMPLE.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let song = build_song_data(&img);
    let (pat, tr) = song
        .patterns
        .iter()
        .flat_map(|p| p.tracks.iter().map(move |t| (p, t)))
        .find(|(_, t)| t.events.iter().filter(|e| matches!(e, TrackEvent::NoteOn(_))).count() >= 4)
        .unwrap();
    let mut notes = editor_notes(tr, pat.total_ticks);
    notes.sort_by_key(|n| (n.start, n.key));
    let n_before = notes.len();
    let events_before = img.track(tr.slot).unwrap().events.len();

    // Move one note up a semitone, delete one, add one.
    notes[0].key += 1;
    notes.remove(1);
    notes.push(EditedNote { start: 96, end: 144, key: 72, velocity: 99 });
    let r = apply_notes(&mut img, tr.slot, &notes).unwrap();
    assert_eq!(r, EditSummary { kept: n_before - 2, changed: 1, deleted: 1, inserted: 1 });
    assert_eq!(img.track(tr.slot).unwrap().events.len(), events_before);

    // The saved file loads back to exactly the edited notes.
    let bytes = img.to_bytes();
    let re = SonImage::parse(&bytes).unwrap();
    let song2 = build_song_data(&re);
    let tr2 = song2.patterns[pat.index].tracks.iter().find(|t| t.slot == tr.slot).unwrap();
    let mut got = editor_notes(tr2, pat.total_ticks);
    got.sort_by_key(|n| (n.start, n.key, n.end));
    notes.sort_by_key(|n| (n.start, n.key, n.end));
    assert_eq!(got, notes);

    // Every other block is byte-identical to the original.
    let orig = SonImage::parse(&data).unwrap();
    for b in &orig.blocks {
        if b.slot != tr.slot {
            let i = re.block_index(b.slot).unwrap();
            assert_eq!(re.blocks[i].data, b.data, "slot {}", b.slot);
        }
    }
    assert_eq!(re.params, orig.params);
}

#[test]
fn transposing_keeps_everything_but_the_pitch() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("../../public/demos/ALEXA'S.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let song = build_song_data(&img);
    let pat = &song.patterns[2];
    let tr = &pat.tracks[0];
    let before = img.track(tr.slot).unwrap().clone();
    let mut notes = editor_notes(tr, pat.total_ticks);
    for n in &mut notes {
        n.key += 1;
    }
    let r = apply_notes(&mut img, tr.slot, &notes).unwrap();
    assert_eq!((r.kept, r.changed, r.deleted, r.inserted), (0, notes.len(), 0, 0));
    let after = img.track(tr.slot).unwrap();
    assert_eq!(after.events.len(), before.events.len());
    for (a, b) in after.events.iter().zip(&before.events) {
        let mut b = b.clone();
        if b.is_note_on() || b.is_note_off() {
            b.set_data1(b.data1() + 1);
        }
        assert_eq!(*a, b);
    }
}

#[test]
fn arrangement_rows_play_all_chains_with_loops_mutes_and_transpose() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("../../public/demos/ALEXA'S.SON")).unwrap();
    let song = build_song_data(&SonImage::parse(&data).unwrap());

    // Bar 2: pattern 1 in chain a, pattern 11 in chain b with every track
    // but the first muted, pattern 99 (program changes) still running in d.
    let row = &song.arrangement[1];
    assert_eq!((row.bar, row.length_ticks), (2, 8 * 768));
    let c: Vec<_> = row.chains.iter().map(|c| (c.chain, c.pattern, c.offset_ticks, c.mute_mask)).collect();
    assert_eq!(c, [(0, 1, 0, 0x0002), (1, 11, 0, 0xFFFE), (3, 99, 768, 0)]);

    let events = row_events(&song, 1);
    let notes_of = |name: &str| {
        events.iter().filter(|(_, _, n, e)| n == name && matches!(e, TrackEvent::NoteOn(_))).count()
    };
    // Drums is a 4-bar loop in an 8-bar row: it plays twice.
    let drums = song.patterns[1].tracks.iter().find(|t| t.name == "Drums").unwrap();
    assert_eq!(drums.loop_ticks, 4 * 768);
    assert_eq!(notes_of("Drums"), 2 * 70);
    assert_eq!(notes_of("24hh"), 0, "muted by the entry");
    assert!(notes_of("Intro...") > 0, "chain b sounds");
    assert_eq!(notes_of("Melody1"), 0, "muted by the entry");
    assert!(events.iter().all(|(t, _, _, _)| *t <= row.length_ticks));
    // No note is left hanging in the exported file.
    let mid_song = build_song_data(&SonImage::parse(&data).unwrap());
    let mut sounding = std::collections::HashMap::new();
    for i in 0..mid_song.arrangement.len() {
        let mut evs = row_events(&mid_song, i);
        evs.sort_by_key(|(t, _, _, e)| (*t, matches!(e, TrackEvent::NoteOn(_))));
        for (_, slot, _, e) in evs {
            match e {
                TrackEvent::NoteOn(n) => *sounding.entry((slot, n.note)).or_insert(0i32) += 1,
                TrackEvent::NoteOff(n) => *sounding.entry((slot, n.note)).or_insert(0i32) -= 1,
                _ => {}
            }
        }
    }
    assert!(sounding.values().all(|&n| n <= 0), "hanging notes: {:?}", sounding.iter().filter(|(_, &n)| n > 0).count());

    // A late row is transposed.
    let (row, chain) = song
        .arrangement
        .iter()
        .enumerate()
        .find_map(|(i, r)| r.chains.iter().find(|c| c.transpose != 0 && c.offset_ticks == 0).map(|c| (i, c)))
        .unwrap();
    let pat = &song.patterns[chain.pattern as usize];
    let tr = pat.tracks.iter().find(|t| t.arrange_transpose && !t.params.muted && t.params.transpose == 0 && chain.mute_mask >> t.track_index & 1 == 0
        && t.events.iter().any(|e| matches!(e, TrackEvent::NoteOn(_)))).unwrap();
    let first = tr.events.iter().find_map(|e| if let TrackEvent::NoteOn(n) = e { Some(n.note) } else { None }).unwrap();
    let played = row_events(&song, row).into_iter()
        .find_map(|(_, slot, _, e)| match e { TrackEvent::NoteOn(n) if slot == tr.slot => Some(n.note), _ => None }).unwrap();
    assert_eq!(played as i16, first as i16 + chain.transpose as i16);
}

#[test]
fn track_parameters_shape_what_is_played() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("../../public/demos/ALEXA'S.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let slot = track_slot(1, 5); // BassLine
    let plain = build_song_data(&img);
    let before = plain.patterns[1].tracks.iter().find(|t| t.slot == slot).unwrap().clone();
    assert_eq!(before.played.len(), before.events.len());

    let mut p = img.track(slot).unwrap().params();
    p.transpose = 12;
    p.velocity = -20;
    p.compress = 1; // 1:2
    p.delay = 96 * plain.file_tick_scale as i16;
    p.event_filter = 0x40; // no pitch wheel
    img.track_mut(slot).unwrap().set_params(&p);
    let song = build_song_data(&img);
    let tr = song.patterns[1].tracks.iter().find(|t| t.slot == slot).unwrap();
    // The stored events are untouched; only what is played changes.
    assert_eq!(tr.events.len(), before.events.len());
    for (a, b) in tr.played.iter().zip(&before.events) {
        if let (TrackEvent::NoteOn(a), TrackEvent::NoteOn(b)) = (a, b) {
            assert_eq!(a.note, b.note + 12);
            assert_eq!(a.velocity as i32, ((b.velocity as i32 >> 1) + 0x20 - 20).clamp(1, 127));
            assert_eq!(a.tick, b.tick);
        }
    }
    // Delay shifts the track inside the row.
    let row = &song.arrangement[1];
    let first = |s: &SongData| row_events(s, 1).into_iter().find(|(_, sl, _, _)| *sl == slot).unwrap().0;
    assert_eq!(first(&song), first(&plain) + 96);
    assert_eq!(row.chains[0].pattern, 1);

    // Octave wrap, as the engine does it.
    assert_eq!(shift_key(120, 12), 120);
    assert_eq!(shift_key(5, -12), 5);
    assert_eq!(shift_key(60, -12), 48);

    // A muted track is silent.
    p.muted = true;
    img.track_mut(slot).unwrap().set_params(&p);
    let song = build_song_data(&img);
    assert!(row_events(&song, 1).iter().all(|(_, sl, _, _)| *sl != slot));
}

#[test]
fn midi_export_produces_a_valid_file() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("tests/fixtures/EXAMPLE.SON")).unwrap();
    let song = son_parser::parse_song_data(&data).unwrap();
    let mid = son_parser::export_to_midi(&song, "EXAMPLE");
    assert_eq!(&mid[..4], b"MThd");
    assert_eq!(&mid[12..14], &[0x00, 0xC0]);
    assert!(mid.windows(4).filter(|w| w == b"MTrk").count() >= 2);
}

#[test]
fn rejects_non_son_data() {
    assert!(SonImage::parse(&[]).is_err());
    assert!(SonImage::parse(&[0u8; 4096]).is_err());
    let mut d = vec![0u8; 0x2000];
    d[0] = 0x3B;
    d[1] = 0x9E;
    assert!(SonImage::parse(&d).is_err());
}

/// Events stored before bar 1 of a pattern sound only when the pattern
/// starts early: through an arrangement entry with an upbeat.
#[test]
fn lead_in_events_play_only_with_an_upbeat() {
    let mut with_lead_in = 0;
    let mut heard = 0;
    let mut roots = vec![Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos")];
    if let Ok(c) = std::env::var("SON_CORPUS") {
        roots.extend(c.split(':').map(PathBuf::from));
    }
    for (_, data) in files(&roots) {
        let song = build_song_data(&SonImage::parse(&data).unwrap());
        for (row, entry) in song.arrangement.iter().enumerate() {
            let played = row_tracks(&song, row);
            for chain in &entry.chains {
                let Some(pat) = song.patterns.get(chain.pattern as usize) else { continue };
                for tr in pat.tracks.iter().filter(|t| !t.lead_in.is_empty() && t.loop_ticks == 0) {
                    with_lead_in += 1;
                    let Some(out) = played.iter().find(|p| p.slot == tr.slot && p.chain == chain.chain as i8) else { continue };
                    // Use exact scheduled file ticks. Stored view ticks round
                    // away half-ticks and omit the serial delay between releases.
                    let lead = tr.params.delay as i64 - chain.offset_file_ticks as i64;
                    let len = entry.file_length_ticks as i64;
                    let expect = tr.playback_file_ticks().filter(|&t| (0..len).contains(&(t as i64 + lead))).count();
                    let closing = out.events.iter().filter(|e| matches!(e, TrackEvent::NoteOff(_))).count();
                    assert!(out.events.len() >= expect && out.events.len() <= expect + closing, "slot {} row {row}: {} events, expected {expect} (+{closing}), lead {lead}, len {len}, lead_in {}, played {}", tr.slot, out.events.len(), tr.lead_in.len(), tr.played.len());
                    if lead > 0 && tr.playback_file_ticks().any(|t| (-lead..0).contains(&(t as i64))) {
                        heard += 1;
                    }
                }
            }
        }
    }
    eprintln!("{with_lead_in} track plays with events before bar 1, {heard} of them heard through an upbeat or delay");
    assert!(with_lead_in > 0);
}

#[test]
fn coincident_new_notes_keep_the_supplied_order_across_documents() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("tests/fixtures/EXAMPLE.SON")).unwrap();
    let mut song = SonImage::parse(&data).unwrap();
    let slot = (SLOT_FIRST_TRACK..SLOT_COUNT as u16)
        .find(|&s| song.block_index(s).is_none()).unwrap();
    assert!(song.create_track(slot));
    let velocities = [66, 49, 107, 66, 51, 22, 86, 94];
    for _ in 0..12 {
        let mut img = song.clone();
        let notes = velocities.map(|velocity| EditedNote { start: 45, end: 75, key: 36, velocity });
        assert_eq!(apply_notes(&mut img, slot, &notes).unwrap().inserted, notes.len());
        let saved: Vec<_> = img.track(slot).unwrap().notes().iter().map(|n| n.velocity).collect();
        assert_eq!(saved, velocities);
        let original = img.to_bytes();
        assert_eq!(apply_notes(&mut img, slot, &notes).unwrap().kept, notes.len());
        assert_eq!(img.to_bytes(), original);
    }
}
