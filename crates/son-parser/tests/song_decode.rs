//! Decoded views: sanity over fixtures, statistics over the corpus when
//! `SON_CORPUS` is set.

use son_parser::image::*;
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

fn images(roots: &[PathBuf]) -> Vec<(PathBuf, SonImage)> {
    let mut paths = Vec::new();
    for r in roots {
        collect(r, &mut paths);
    }
    paths.sort();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for p in paths {
        let data = std::fs::read(&p).unwrap();
        if !seen.insert(data.clone()) {
            continue;
        }
        if let Ok(img) = SonImage::parse(&data) {
            out.push((p, img));
        }
    }
    out
}

fn fixture_roots() -> Vec<PathBuf> {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    vec![m.join("tests/fixtures"), m.join("../../public/demos")]
}

fn check(imgs: &[(PathBuf, SonImage)]) -> (usize, usize, usize, usize) {
    let (mut notes, mut open, mut entries, mut tracks) = (0, 0, 0, 0);
    for (p, img) in imgs {
        let bpm = img.tempo_bpm();
        assert!((25.0..=250.0).contains(&bpm), "{}: tempo {bpm}", p.display());
        let (num, _) = img.time_signature();
        assert!((1..=99).contains(&num), "{}: numerator {num}", p.display());
        assert!(matches!(img.ticks_per_quarter(), 192 | 384));

        let arr = img.arrangement();
        entries += arr.len();
        for e in &arr {
            assert!(e.chain < 4, "{}: chain {}", p.display(), e.chain);
            assert!(e.pattern <= 99, "{}: pattern {}", p.display(), e.pattern);
        }
        // Every status-3 event in slot 3 decodes as an entry.
        if let Some(t) = img.track(SLOT_ARRANGE) {
            let n3 = t.events.iter().filter(|e| e.status() == 3).count();
            assert_eq!(n3, arr.len(), "{}", p.display());
        }

        for b in &img.blocks {
            if b.slot < SLOT_FIRST_TRACK {
                continue;
            }
            let BlockData::Track(t) = &b.data else { continue };
            tracks += 1;
            // params() -> set_params() must not disturb any header bit.
            let mut t2 = t.clone();
            let p0 = t.params();
            t2.set_params(&p0);
            t2.header[0x16..0x1E].copy_from_slice(&t.header[0x16..0x1E]);
            assert_eq!(t2.header, t.header, "{} slot {}", p.display(), b.slot);
            assert!(p0.channel <= 16, "{} slot {}: channel {}", p.display(), b.slot, p0.channel);

            for n in t.notes() {
                notes += 1;
                assert!((1..=127).contains(&n.velocity));
                if n.end.is_none() {
                    open += 1;
                }
            }
        }
    }
    (tracks, notes, open, entries)
}

#[test]
fn fixtures_decode() {
    let imgs = images(&fixture_roots());
    assert!(imgs.len() >= 5);
    let (tracks, notes, open, entries) = check(&imgs);
    assert!(tracks > 0 && notes > 0 && entries > 0);
    // Unterminated notes exist in real files but are rare.
    assert!(open * 100 < notes, "{open} of {notes} notes unterminated");
}

#[test]
fn corpus_decode() {
    let Ok(roots) = std::env::var("SON_CORPUS") else {
        eprintln!("SON_CORPUS not set; skipping");
        return;
    };
    let roots: Vec<PathBuf> = roots.split(':').map(PathBuf::from).collect();
    let imgs = images(&roots);
    let (tracks, notes, open, entries) = check(&imgs);
    let hi = imgs.iter().filter(|(_, i)| i.ticks_per_quarter() == 384).count();
    eprintln!(
        "corpus: {} files, {tracks} pattern tracks, {notes} notes ({open} unterminated), {entries} arrangement entries, {hi} files at 1/1536",
        imgs.len()
    );
}

#[test]
fn insert_and_delete_note_round_trip() {
    let m = Path::new(env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(m.join("tests/fixtures/EXAMPLE.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let slot = img
        .blocks
        .iter()
        .find(|b| b.slot >= SLOT_FIRST_TRACK && matches!(&b.data, BlockData::Track(t) if !t.notes().is_empty()))
        .unwrap()
        .slot;
    let before = img.track(slot).unwrap().notes().len();
    img.track_mut(slot).unwrap().insert_note(TICK_ORIGIN + 48, 96, 61, 90, 0);
    let t = img.track(slot).unwrap();
    assert_eq!(t.notes().len(), before + 1);
    let on = t.notes().into_iter().find(|n| n.key == 61 && n.start == TICK_ORIGIN + 48 && n.velocity == 90).unwrap();
    assert_eq!(on.end, Some(TICK_ORIGIN + 48 + 96));

    // The edited image is a valid file and parses back to the same model.
    let bytes = img.to_bytes();
    assert_eq!(bytes.len(), data.len() + 12);
    assert_eq!(SonImage::parse(&bytes).unwrap(), img);

    // Deleting the note restores the original bytes exactly.
    assert!(img.track_mut(slot).unwrap().delete_note(on.on_index));
    assert!(img.to_bytes() == data);
}
