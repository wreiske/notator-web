//! Track quantize and groove.

mod common;
use common::content_hash;
use son_parser::image::*;
use son_parser::quantize::*;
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
    let mut roots = vec![m.join("../../public/demos")];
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

/// Positions of note-ons that have a note-off.
fn note_ons(t: &TrackBlock) -> Vec<(u8, u32)> {
    let mut v: Vec<(u8, u32)> = t.events.iter().filter(|e| e.is_note_on()).map(|e| (e.data1(), e.position())).collect();
    v.sort();
    v
}

fn sorted(t: &TrackBlock) -> Vec<Event> {
    let mut v = t.events.clone();
    v.sort_by_key(|e| (e.position(), e.lead, e.ext.len()));
    v
}

#[test]
fn quantize_rounds_remembers_and_restores() {
    let (mut tracks, mut idem, mut restored_ons, mut restored, mut reproduced_notes, mut stored_notes) =
        (0u32, 0u32, 0u32, 0u32, 0u64, 0u64);
    let mut stable = 0u32;
    for (p, data) in files() {
        let img = SonImage::parse(&data).unwrap();
        let slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).collect();
        for slot in slots {
            let Some(orig) = img.track(slot) else { continue };
            if orig.events.iter().filter(|e| e.is_note_on()).count() < 4 || orig.events.windows(2).any(|w| w[0].position() > w[1].position()) {
                continue;
            }
            tracks += 1;
            let tpq = img.ticks_per_quarter();

            // Originals: quantize off.
            let mut a = img.clone();
            assert!(quantize_track(&mut a, slot, 10, QuantizeMode::MusicalII));
            let originals = sorted(a.track(slot).unwrap());
            let original_ons = note_ons(a.track(slot).unwrap());
            assert!(a.track(slot).unwrap().events.iter().filter(|e| e.status() == 9 || e.status() == 8).all(|e| e.quant() == 0x10 || !e.is_note_on()));
            // Off twice changes nothing more.
            let mut a2 = a.clone();
            quantize_track(&mut a2, slot, 10, QuantizeMode::MusicalII);
            // (Not for zero-length notes: the program keeps a note-off after
            // its note-on by pushing it one tick on every pass.)
            if a2.to_bytes() == a.to_bytes() {
                stable += 1;
            }

            // 1/16, plain rounding: every note-on lands on the grid, the
            // event count and every non-note event stay as they were.
            let mut b = img.clone();
            assert!(quantize_track(&mut b, slot, 4, QuantizeMode::MusicalI));
            let tb = b.track(slot).unwrap();
            let grid = tpq / 4;
            assert_eq!(tb.events.len(), orig.events.len());
            assert!(tb.events.windows(2).all(|w| w[0].position() <= w[1].position()));
            assert!(note_ons(tb).iter().all(|(_, pos)| pos % grid == 0), "{} slot {slot}", p.display());
            assert_eq!((tb.header[4], tb.header[8]), (4, 0));
            let others = |t: &TrackBlock| t.events.iter().filter(|e| !matches!(e.status(), 8 | 9)).cloned().collect::<Vec<_>>();
            assert_eq!(others(tb), others(orig));
            // Quantizing again gives the same result.
            let mut b2 = b.clone();
            quantize_track(&mut b2, slot, 4, QuantizeMode::MusicalI);
            if sorted(b2.track(slot).unwrap()) == sorted(tb) {
                idem += 1;
                // And switching it off brings the originals back.
                quantize_track(&mut b2, slot, 10, QuantizeMode::MusicalI);
                if note_ons(b2.track(slot).unwrap()) == original_ons {
                    restored_ons += 1;
                }
                if sorted(b2.track(slot).unwrap()) == originals {
                    restored += 1;
                }
            }

            // The file's own quantize value, redone, gives the stored positions.
            let q = orig.header[4];
            if q < 10 && orig.header[8] == 0 {
                let mut c = img.clone();
                quantize_track(&mut c, slot, q, QuantizeMode::MusicalII);
                let (x, y) = (note_ons(orig), note_ons(c.track(slot).unwrap()));
                stored_notes += x.len() as u64;
                let ys: HashSet<&(u8, u32)> = y.iter().collect();
                reproduced_notes += x.iter().filter(|n| ys.contains(n)).count() as u64;
            }
        }
    }
    eprintln!(
        "{tracks} tracks: {stable} unchanged by a second off; {idem} idempotent; {restored_ons} restore all note-ons; {restored} restore all events; redoing the stored quantize reproduces {reproduced_notes} of {stored_notes} note positions ({:.1}%)",
        100.0 * reproduced_notes as f64 / stored_notes.max(1) as f64
    );
    // Trap 0x30 (N:0x1561c) clamps a colliding same-key note-off to the next
    // note-on's position so LIFO pairing is preserved: note-ons restore
    // almost everywhere, while note-offs on dense repeated-key tracks stay
    // shortened (checked byte-for-byte against 3.21 in quantize_and_groove_match_321).
    assert!(
        tracks > 0
            && idem as f64 >= 0.99 * tracks as f64
            && restored_ons as f64 >= 0.98 * tracks as f64
            && restored as f64 >= 0.80 * tracks as f64
            && stable as f64 >= 0.9 * tracks as f64
    );
}

#[test]
fn quantize_and_groove_match_321() {
    let demos = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos");
    let load = |name: &str| {
        let mut img = SonImage::parse(&std::fs::read(demos.join(name)).unwrap()).unwrap();
        son_parser::upgrade::upgrade(&mut img);
        img
    };

    // POLYPHON.SON slot 37: quantize 1/16 Musical I (C:0x30b62)
    let mut img = load("POLYPHON.SON");
    assert!(quantize_track(&mut img, 37, 4, QuantizeMode::MusicalI));
    assert_eq!(content_hash(&img), 0x499d2160e717a1fe);

    // ALEXA'S.SON slot 100: quantize 1/16 Musical I (triggers N:0x1561c
    // note-off clamping), then restore Off (10) — both byte-for-byte vs 3.21.
    let mut img = load("ALEXA'S.SON");
    assert!(quantize_track(&mut img, 100, 4, QuantizeMode::MusicalI));
    assert_eq!(content_hash(&img), 0x8e37eaf761105105);
    assert!(quantize_track(&mut img, 100, 10, QuantizeMode::MusicalI));
    assert_eq!(content_hash(&img), 0xb9666bac06fb4d67);

    // ALEXA'S.SON slot 32: built-in groove -5 (16 E, C:0x323ca)
    let mut img = load("ALEXA'S.SON");
    assert!(groove_track(&mut img, 32, -5));
    assert_eq!(content_hash(&img), 0xba7a5bf132d7ec72);
}

#[test]
fn grooves_move_notes_onto_their_grid() {
    let data = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/ALEXA'S.SON")).unwrap();
    let img = SonImage::parse(&data).unwrap();
    let m = img.ticks_per_quarter() / 192;
    let slot = track_slot(1, 0);
    // 16 E: swung sixteenths on triplet positions.
    let mut a = img.clone();
    assert!(groove_track(&mut a, slot, -5));
    let t = a.track(slot).unwrap();
    assert_eq!((t.header[4], t.header[8] as i8), (10, -5));
    let on_grid = note_ons(t).iter().filter(|(_, p)| [0, 64, 96, 160].contains(&((p / m) % 192))).count();
    assert!(on_grid * 10 >= note_ons(t).len() * 9, "{on_grid} of {}", note_ons(t).len());
    // Groove off puts the track back on its plain quantize (off): originals.
    assert!(groove_track(&mut a, slot, 0));
    let mut b = img.clone();
    quantize_track(&mut b, slot, 10, QuantizeMode::MusicalII);
    assert_eq!(sorted(a.track(slot).unwrap()), sorted(b.track(slot).unwrap()));
    assert_eq!(a.track(slot).unwrap().header[8], 0);
    // Every built-in groove keeps the events and stays ordered.
    for g in -18..=-1 {
        let mut c = img.clone();
        assert!(groove_track(&mut c, slot, g));
        let t = c.track(slot).unwrap();
        assert_eq!(t.events.len(), img.track(slot).unwrap().events.len());
        assert!(t.events.windows(2).all(|w| w[0].position() <= w[1].position()));
    }
    // A user groove takes its grid from the template track named in the header.
    let mut d = img.clone();
    d.set_param_u8(0x330, 0); // track 1
    d.set_param_u8(0x340, 1); // of pattern 1: the drums themselves -> another track
    d.set_param_u8(0x350, 0x30);
    d.set_param_u8(0x360, 100);
    let target = track_slot(1, 4);
    assert!(d.track(target).is_some());
    assert!(groove_track(&mut d, target, 1));
    let template: HashSet<u32> = d.track(slot).unwrap().events.iter().filter(|e| e.is_note_on()).map(|e| e.position()).collect();
    let moved = note_ons(d.track(target).unwrap());
    assert!(moved.iter().filter(|(_, p)| template.contains(p)).count() * 2 >= moved.len());
    assert!(!groove_track(&mut d, target, 17));
    assert!(!quantize_track(&mut d, target, 19, QuantizeMode::MusicalII));
}

/// A note moved in the note editor keeps its new place when quantize is
/// switched off afterwards.
#[test]
fn hand_moved_notes_survive_quantize_off() {
    use son_parser::types::TrackEvent;
    use son_parser::view::{apply_notes, build_song_data, EditedNote};
    let data = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/ALEXA'S.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let slot = track_slot(1, 4);
    quantize_track(&mut img, slot, 10, QuantizeMode::MusicalII);
    let originals = note_ons(img.track(slot).unwrap());
    quantize_track(&mut img, slot, 2, QuantizeMode::MusicalI);
    let notes = |img: &SonImage| {
        let song = build_song_data(img);
        let tr = song.patterns[1].tracks.iter().find(|t| t.slot == slot).unwrap().clone();
        let mut open: std::collections::HashMap<u8, Vec<(u32, u8)>> = Default::default();
        let mut out = Vec::new();
        for ev in &tr.events {
            match ev {
                TrackEvent::NoteOn(e) => open.entry(e.note).or_default().push((e.tick, e.velocity)),
                TrackEvent::NoteOff(e) => {
                    if let Some((s, v)) = open.get_mut(&e.note).and_then(Vec::pop) {
                        out.push(EditedNote { start: s, end: e.tick, key: e.note, velocity: v });
                    }
                }
                _ => {}
            }
        }
        out
    };
    let mut edited = notes(&img);
    let moved_key = edited[3].key;
    let target = edited[3].start + 37; // off every grid
    edited[3].end += 37;
    edited[3].start = target;
    let r = apply_notes(&mut img, slot, &edited).unwrap();
    assert_eq!((r.changed, r.deleted, r.inserted), (1, 0, 0));
    quantize_track(&mut img, slot, 10, QuantizeMode::MusicalII);
    let after = note_ons(img.track(slot).unwrap());
    let raw = target * (img.ticks_per_quarter() / 192) + TICK_ORIGIN;
    assert!(after.contains(&(moved_key, raw)), "the hand-moved note left its place");
    // Every other note is back at its original position.
    let back = after.iter().filter(|n| originals.contains(n)).count();
    assert_eq!(back, originals.len() - 1);
}

/// Re-applying each track's own groove (built-in or user) gives back the positions
/// stored in the file.
#[test]
fn stored_grooves_reproduce() {
    let (mut tracks, mut same, mut total) = (0u32, 0u64, 0u64);
    let mut per: std::collections::BTreeMap<i8, (u64, u64)> = Default::default();
    for (_, data) in files() {
        let img = SonImage::parse(&data).unwrap();
        let slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).collect();
        for slot in slots {
            let Some(orig) = img.track(slot) else { continue };
            let g = orig.header[8] as i8;
            if !(-18..=16).contains(&g) || g == 0 || orig.events.windows(2).any(|w| w[0].position() > w[1].position()) {
                continue;
            }
            let mut c = img.clone();
            assert!(groove_track(&mut c, slot, g));
            let (x, y) = (note_ons(orig), note_ons(c.track(slot).unwrap()));
            let ys: HashSet<&(u8, u32)> = y.iter().collect();
            let hit = x.iter().filter(|n| ys.contains(n)).count() as u64;
            tracks += 1;
            same += hit;
            total += x.len() as u64;
            let e = per.entry(g).or_default();
            e.0 += hit;
            e.1 += x.len() as u64;
        }
    }
    eprintln!("grooves: {tracks} tracks, {same} of {total} note positions reproduced ({:.1}%); per groove {per:?}", 100.0 * same as f64 / total.max(1) as f64);
    if total > 200 {
        assert!(same * 10 >= total * 7, "groove model reproduces too few stored positions");
    }
}

fn alexa() -> SonImage {
    SonImage::parse(&std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/ALEXA'S.SON")).unwrap()).unwrap()
}

/// (key, start, length) of every paired note.
fn notes(t: &TrackBlock) -> Vec<(u8, u32, i64)> {
    let mut out = Vec::new();
    let mut taken = vec![false; t.events.len()];
    for i in 0..t.events.len() {
        if !t.events[i].is_note_on() {
            continue;
        }
        let key = t.events[i].data1();
        if let Some(j) = (i + 1..t.events.len()).find(|&j| !taken[j] && t.events[j].is_note_off() && t.events[j].data1() == key) {
            taken[j] = true;
            out.push((key, t.events[i].position(), t.events[j].position() as i64 - t.events[i].position() as i64));
        }
    }
    out.sort();
    out
}

#[test]
fn other_quantize_modes() {
    let img = alexa();
    let m = img.ticks_per_quarter() / 192;
    let grid = 48 * m;
    let slot = track_slot(1, 4);
    let mut plain = img.clone();
    quantize_track(&mut plain, slot, 10, QuantizeMode::MusicalI);
    let originals = notes(plain.track(slot).unwrap());

    // On: note-ons on the grid, note-offs where they were played. (Starting
    // from unquantized notes: the displacement memory means different
    // things in the linked and the independent modes, as in the program.)
    let mut a = plain.clone();
    assert!(quantize_track(&mut a, slot, 4, QuantizeMode::On));
    let on = notes(a.track(slot).unwrap());
    assert!(on.iter().all(|n| n.1 % grid == 0));
    let ends = |v: &[(u8, u32, i64)]| { let mut e: Vec<(u8, i64)> = v.iter().map(|n| (n.0, n.1 as i64 + n.2)).collect(); e.sort(); e };
    let same_ends = ends(&on).iter().zip(ends(&originals).iter()).filter(|(x, y)| x == y).count();
    assert!(same_ends * 10 >= originals.len() * 9, "{same_ends} of {}", originals.len());

    // On & Off: both ends on the grid.
    let mut b = plain.clone();
    assert!(quantize_track(&mut b, slot, 4, QuantizeMode::OnAndOff));
    assert!(notes(b.track(slot).unwrap()).iter().all(|n| n.1 % grid == 0 && n.2 % grid as i64 == 0));

    // All: every event on the grid, loop marker untouched.
    let mut c = img.clone();
    let ctl = track_slot(99, 3);
    assert!(quantize_track(&mut c, ctl, 2, QuantizeMode::All));
    assert!(c.track(ctl).unwrap().events.iter().filter(|e| e.status() != 4).all(|e| e.position() % (96 * m) == 0));

    // Capture with range 0 moves nothing that is off the grid; with a wide
    // range and full strength it equals Musical Quantize II.
    let mut d = img.clone();
    d.set_param_u8(0x32D, 0);
    d.set_param_u8(0x32E, 0);
    quantize_track(&mut d, slot, 4, QuantizeMode::Capture);
    assert_eq!(notes(d.track(slot).unwrap()), originals);
    let mut e = img.clone();
    e.set_param_u8(0x32D, 192);
    quantize_track(&mut e, slot, 4, QuantizeMode::Capture);
    let mut f = img.clone();
    quantize_track(&mut f, slot, 4, QuantizeMode::MusicalII);
    assert_eq!(notes(e.track(slot).unwrap()), notes(f.track(slot).unwrap()));
    // Half strength: every note ends up between its original and the grid.
    let mut g = img.clone();
    g.set_param_u8(0x32D, 192);
    g.set_param_u8(0x32E, 50);
    quantize_track(&mut g, slot, 4, QuantizeMode::Capture);
    let half = notes(g.track(slot).unwrap());
    assert!(half.iter().any(|n| n.1 % grid != 0));
    // ... and switching quantize off still restores the originals.
    quantize_track(&mut g, slot, 10, QuantizeMode::MusicalI);
    assert_eq!(notes(g.track(slot).unwrap()), originals);
}

#[test]
fn length_humanize_and_dynamic() {
    let img = alexa();
    let slot = track_slot(1, 4);
    let before = notes(img.track(slot).unwrap());
    let run = |op, v| {
        let mut x = img.clone();
        assert!(length_track(&mut x, slot, op, v));
        let n = notes(x.track(slot).unwrap());
        assert_eq!(n.len(), before.len());
        assert!(x.track(slot).unwrap().events.windows(2).all(|w| w[0].position() <= w[1].position()));
        n
    };
    assert!(run(LengthOp::Fixed, 96).iter().all(|n| n.2 == 96));
    assert!(run(LengthOp::Minimum, 200).iter().all(|n| n.2 >= 200));
    assert!(run(LengthOp::Maximum, 50).iter().all(|n| n.2 <= 50));
    assert!(run(LengthOp::Quantize, 48).iter().all(|n| n.2 % 48 == 0 || n.2 == 1));
    assert!(run(LengthOp::QuantizeMin, 48).iter().all(|n| n.2 % 48 == 0 && n.2 >= 48));
    let total = |v: &[(u8, u32, i64)]| v.iter().map(|n| n.2).sum::<i64>();
    assert_eq!(total(&run(LengthOp::Add, 10)), total(&before) + 10 * before.len() as i64);
    assert!(run(LengthOp::Subtract, 100000).iter().all(|n| n.2 == 1));

    // Humanize: notes move by at most amount/2, lengths are kept, the same
    // seed gives the same result, and quantize off undoes it.
    let mut h = img.clone();
    quantize_track(&mut h, slot, 10, QuantizeMode::MusicalI);
    let base = notes(h.track(slot).unwrap());
    let mut h2 = h.clone();
    assert!(humanize_track(&mut h, slot, 40, 7));
    assert!(humanize_track(&mut h2, slot, 40, 7));
    assert!(h.to_bytes() == h2.to_bytes());
    let moved = notes(h.track(slot).unwrap());
    assert_ne!(moved, base);
    let mut lens_a: Vec<i64> = moved.iter().map(|n| n.2).collect();
    let mut lens_b: Vec<i64> = base.iter().map(|n| n.2).collect();
    lens_a.sort();
    lens_b.sort();
    assert_eq!(lens_a, lens_b);
    quantize_track(&mut h, slot, 10, QuantizeMode::MusicalI);
    assert_eq!(notes(h.track(slot).unwrap()), base);

    // Dynamic: velocities move toward the template's, positions stay.
    let mut d = img.clone();
    d.set_param_u8(0x330, 0xF0); // template = track 1, DYNAMIC 15 (full)
    d.set_param_u8(0x340, 1); // of pattern 1 (the drums)
    d.set_param_u8(0x350, 0x60);
    let positions = |t: &TrackBlock| t.events.iter().map(|e| e.position()).collect::<Vec<_>>();
    let pos_before = positions(d.track(slot).unwrap());
    let changed = dynamic_track(&mut d, slot, 1).unwrap();
    assert!(changed > 0);
    assert_eq!(positions(d.track(slot).unwrap()), pos_before);
    let template: HashSet<u8> = d.track(track_slot(1, 0)).unwrap().events.iter().filter(|e| e.is_note_on()).map(|e| e.data2()).collect();
    let hits = d.track(slot).unwrap().events.iter().filter(|e| e.is_note_on() && template.contains(&e.data2())).count();
    assert!(hits >= changed);
    assert_eq!(dynamic_track(&mut d, slot, 0), None);
}

/// Historical fixed-point diagnostic for Adaptive Groove (QUANTIZE 11-18).
/// 3.21 itself changes some saved positions. The command comparison against
/// those original application saves is in tests/groove_reference.rs.
#[test]
fn adaptive_groove_reproduces() {
    let mut per: std::collections::BTreeMap<u8, (u64, u64, u64, u64, u32)> = Default::default();
    for (_, data) in files() {
        let img = SonImage::parse(&data).unwrap();
        let slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).collect();
        for slot in slots {
            let Some(orig) = img.track(slot) else { continue };
            let q = orig.header[4];
            if !(11..=18).contains(&q) {
                continue;
            }
            let mut c = img.clone();
            if !quantize_track(&mut c, slot, q, QuantizeMode::MusicalII) {
                continue;
            }
            let t = c.track(slot).unwrap();
            assert_eq!(t.events.len(), orig.events.len());
            assert!(t.events.windows(2).all(|w| w[0].position() <= w[1].position()));
            assert_eq!((t.header[4], t.header[8]), (q, 0));
            // Notes the program displaced (memory not at rest).
            let moved: Vec<(u8, u32)> = orig.events.iter().filter(|e| e.is_note_on() && e.quant() != 0x10).map(|e| (e.data1(), e.position())).collect();
            let (x, y) = (note_ons(orig), note_ons(t));
            let ys: HashSet<&(u8, u32)> = y.iter().collect();
            let e = per.entry(q - 10).or_default();
            e.0 += x.iter().filter(|n| ys.contains(n)).count() as u64;
            e.1 += x.len() as u64;
            e.2 += moved.iter().filter(|n| ys.contains(n)).count() as u64;
            e.3 += moved.len() as u64;
            e.4 += 1;
        }
    }
    for (set, (hit, all, mhit, mall, tracks)) in &per {
        eprintln!("adaptive set {set}: {tracks} tracks, {hit} of {all} note-ons reproduced, displaced ones {mhit} of {mall}");
    }
    let (mh, ma) = per.values().fold((0, 0), |a, v| (a.0 + v.2, a.1 + v.3));
    eprintln!("adaptive: displaced note-ons reproduced {mh} of {ma} ({:.1}%)", 100.0 * mh as f64 / ma.max(1) as f64);
    if ma > 200 {
        assert!(mh * 10 >= ma * 8);
    }
}

/// User grooves follow the program's template walk: every moved note lands
/// on a template note-on (or one tick before a loop boundary after a jump),
/// the last template note is never a target for notes after it, and notes
/// out of range keep their played position.
#[test]
fn user_groove_walk() {
    let mut img = alexa();
    let template = track_slot(1, 0); // drums
    let target = track_slot(1, 4);
    img.set_param_u8(0x330, 0x00);
    img.set_param_u8(0x340, 1);
    img.set_param_u8(0x350, 0x30);
    img.set_param_u8(0x360, 100);
    let tpl_has_loop = img.track(template).unwrap().events.iter().any(|e| e.status() == 4 && e.data1() == 0);
    let tpl: Vec<u32> = img.track(template).unwrap().events.iter().filter(|e| e.is_note_on()).map(|e| e.position()).collect();
    let mut played = img.clone();
    quantize_track(&mut played, target, 10, QuantizeMode::MusicalII);
    let before = note_ons(played.track(target).unwrap());
    assert!(groove_track(&mut img, target, 1));
    let after = note_ons(img.track(target).unwrap());
    assert_eq!(after.len(), before.len());
    // Looped template: every target is a template point shifted by whole
    // loop lengths (stepping from the start, or measured from 0x1E00 after
    // a jump), or the x-1 point of a jump.
    let len = img.track(template).unwrap().events.iter().find(|e| e.status() == 4 && e.data1() == 0).map(|e| e.position() as i64 - TICK_ORIGIN as i64).unwrap();
    assert!(tpl_has_loop && len > 0);
    let on_grid = |x: i64| (x + 1) % len == 0 || tpl.iter().any(|&t| (x - t as i64).rem_euclid(len) == 0 || (x - t as i64 + TICK_ORIGIN as i64).rem_euclid(len) == 0);
    for (n, b) in after.iter().zip(&before) {
        assert!(n == b || on_grid(n.1 as i64), "{n:?} from {b:?} is not on the looped template");
    }
    let moved = after.iter().zip(&before).filter(|(a, b)| a != b).count();
    eprintln!("user groove 1: {moved} of {} notes moved, template loop: {tpl_has_loop}", after.len());
    // Groove off restores the played positions.
    assert!(groove_track(&mut img, target, 0));
    assert_eq!(note_ons(img.track(target).unwrap()), before);
    // Template without a loop mark: targets are template points, and notes
    // past the last one never land on it (only `next` moves on).
    let mut u = alexa();
    for (k, v) in [(0x330, 0x00), (0x340, 1), (0x350, 0x30), (0x360, 100)] {
        u.set_param_u8(k, v);
    }
    // Keep the template's first half only, so later notes lie past its end.
    let tpos: Vec<u32> = note_ons(u.track(target).unwrap()).iter().map(|n| n.1).collect();
    let cut = tpos[tpos.len() / 2];
    u.track_mut(template).unwrap().events.retain(|e| !(e.status() == 4 && e.data1() == 0) && e.position() < cut);
    let tpl_once: Vec<u32> = u.track(template).unwrap().events.iter().filter(|e| e.is_note_on()).map(|e| e.position()).collect();
    let last = *tpl_once.iter().max().unwrap();
    let points: HashSet<u32> = tpl_once.iter().copied().collect();
    quantize_track(&mut u, target, 10, QuantizeMode::MusicalII);
    let b0 = note_ons(u.track(target).unwrap());
    assert!(groove_track(&mut u, target, 1));
    let a0 = note_ons(u.track(target).unwrap());
    let mut past = 0;
    let lastn = tpl_once.iter().filter(|&&t| t < last).max().copied().unwrap_or(0);
    for (n, b) in a0.iter().zip(&b0) {
        assert!(n == b || points.contains(&n.1), "{n:?} from {b:?}");
        if b.1 > last {
            past += 1;
            // Only the second-to-last template note is still a target.
            assert!(n == b || n.1 == lastn, "{n:?} from {b:?}: past the end");
            assert_ne!(n.1, last);
        }
    }
    assert!(past > 0);
    eprintln!("unlooped template: {} of {} notes moved, {past} past its end", a0.iter().zip(&b0).filter(|(a, b)| a != b).count(), a0.len());
    // An empty template moves nothing.
    let mut e = alexa();
    e.set_param_u8(0x330, 0x0F);
    e.set_param_u8(0x340, 98);
    e.set_param_u8(0x350, 0x30);
    assert!(e.track(track_slot(98, 15)).is_none());
    quantize_track(&mut e, target, 10, QuantizeMode::MusicalII);
    let b2 = note_ons(e.track(target).unwrap());
    assert!(groove_track(&mut e, target, 1));
    assert_eq!(note_ons(e.track(target).unwrap()), b2);
    // A negative RANGE byte catches nothing.
    let mut n = alexa();
    n.set_param_u8(0x330, 0x00);
    n.set_param_u8(0x340, 1);
    n.set_param_u8(0x350, 0x90);
    quantize_track(&mut n, target, 10, QuantizeMode::MusicalII);
    let b3 = note_ons(n.track(target).unwrap());
    assert!(groove_track(&mut n, target, 1));
    assert_eq!(note_ons(n.track(target).unwrap()), b3);
}

/// An Adaptive Groove set with a user-groove slot only moves notes onto the
/// template's grid points or the set's other grids.
#[test]
fn adaptive_set_with_user_groove() {
    let mut img = alexa();
    let template = track_slot(1, 0);
    let target = track_slot(1, 4);
    img.set_param_u8(0x330, 0x00);
    img.set_param_u8(0x340, 1);
    img.set_param_u8(0x350, 0x30);
    // Set 1, slot 0: user groove 1 over a 192-tick window (length index 2,
    // 96 ticks doubled in this 1/1536 song), others off.
    let i = img.blocks.iter().position(|b| b.slot == SLOT_SETUP).unwrap();
    let BlockData::Raw(raw) = &mut img.blocks[i].data else { panic!() };
    let at = 0x2868;
    for j in 0..8 {
        raw[at + j] = 10; // candidate off
        raw[at + 0x28 + j] = 10;
    }
    raw[at] = 11; // user groove 1
    raw[at + 8] = 2;
    raw[at + 0x10] = 5;
    raw[at + 0x18] = 0;
    let tpl: HashSet<u32> = img.track(template).unwrap().events.iter().filter(|e| e.is_note_on()).map(|e| e.position()).collect();
    let mut played = img.clone();
    quantize_track(&mut played, target, 10, QuantizeMode::MusicalII);
    let before = note_ons(played.track(target).unwrap());
    assert!(quantize_track(&mut img, target, 11, QuantizeMode::MusicalII));
    let after = note_ons(img.track(target).unwrap());
    let moved: Vec<_> = after.iter().zip(&before).filter(|(a, b)| a != b).collect();
    eprintln!("adaptive with user groove: {} of {} notes moved", moved.len(), after.len());
    assert!(!moved.is_empty());
    let len = img.track(template).unwrap().events.iter().find(|e| e.status() == 4 && e.data1() == 0).map(|e| e.position() as i64 - TICK_ORIGIN as i64).unwrap();
    for (a, _) in &moved {
        let x = a.1 as i64;
        let ok = (x + 1) % len == 0 || tpl.iter().any(|&t| (x - t as i64).rem_euclid(len) == 0 || (x - t as i64 + TICK_ORIGIN as i64).rem_euclid(len) == 0);
        assert!(ok, "{a:?} is not on the template");
    }
}
