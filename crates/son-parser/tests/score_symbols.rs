//! Score symbols: writing them the program's way.

use son_parser::edit::symbols;
use son_parser::image::*;
use son_parser::score::*;
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if !p.to_string_lossy().contains("hatari_work") {
                collect(&p, out);
            }
        } else if p.extension().map(|x| x.eq_ignore_ascii_case("son")).unwrap_or(false) {
            out.push(p);
        }
    }
}

fn files() -> Vec<Vec<u8>> {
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
    paths.into_iter().filter_map(|p| std::fs::read(&p).ok()).filter(|d| seen.insert(d.clone()) && SonImage::parse(d).is_ok()).collect()
}

/// Re-entering a stored symbol's own text through the dialog rule leaves
/// its bytes as they are, for symbols last written by the dialog.
#[test]
fn dialog_text_rule_reproduces_the_corpus() {
    let mut per: BTreeMap<u8, (u32, u32)> = BTreeMap::new();
    for data in files() {
        let img = SonImage::parse(&data).unwrap();
        let slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).collect();
        for slot in slots {
            let Some(t) = img.track(slot).cloned() else { continue };
            for s in symbols(&img, &t) {
                let Some(text) = s.text.clone() else { continue };
                let ev = &t.events[s.index];
                // Only texts the dialog can store as they are.
                let raw: Vec<u8> = (1..ev.ext.len()).flat_map(|i| ev.ext_payload(i).0).collect();
                if raw.iter().any(|&b| !(0x20..=0x7E).contains(&b)) || text.is_empty() {
                    continue;
                }
                let mut c = img.clone();
                assert!(set_symbol_text(&mut c, slot, s.index, &text));
                let e = per.entry(s.subtype).or_default();
                e.1 += 1;
                if c.track(slot).unwrap().events[s.index] == *ev {
                    e.0 += 1;
                }
            }
        }
    }
    for (sub, (same, all)) in &per {
        eprintln!("subtype {sub}: {same} of {all} unchanged by re-entering their text");
    }
    let text = per.get(&TEXT).copied().unwrap_or_default();
    assert!(text.1 > 100 && text.0 * 100 >= text.1 * 95);
}

/// Every kind of symbol can be created, read back and edited; the file
/// stays well formed.
#[test]
fn create_edit_delete() {
    let data = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos/ALEXA'S.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    let slot = track_slot(1, 4);
    let base = symbols(&img, img.track(slot).unwrap()).len();
    let mk = |subtype, text: Option<&str>, value, length_ticks, kind| NewSymbol {
        subtype,
        tick: 768,
        value,
        channel: 0,
        text: text.map(String::from),
        length_ticks,
        kind,
        ..Default::default()
    };
    let all = [
        mk(TEXT, Some("Verse one, softly"), 0, 0, 0),
        mk(LYRICS, Some("la"), 0, 0, 0),
        mk(CHORD, Some("m7"), 9, 0, 0),
        mk(GUITAR_CHORD, None, 0, 0, 0),
        mk(DYNAMICS, None, 3, 0, 0),
        mk(SEGNO, None, 0, 0, 0),
        mk(SLUR, None, 0x38, 384, 0),
        mk(LINE, None, 0x40, 768, 1),
        mk(LINE, Some("1."), 0x40, 768, LINE_REPEAT_ENDING),
        mk(TRILL, None, 1, 0, 0),
        mk(ACCENT, None, 0x16, 0, 0),
        mk(REPEAT_BAR, None, 1, 0, 0),
        mk(MULTI_REST, None, 1, 0, 0),
        mk(ARPEGGIO, None, 0, 0, 0),
        mk(GRAPHIC_TEMPO, None, 5, 0, 2),
        mk(GRAPHIC_NOTE, None, 0, 0, 0),
    ];
    for s in &all {
        assert!(insert_symbol(&mut img, slot, s).is_some(), "{}", s.subtype);
    }
    let t = img.track(slot).unwrap();
    assert!(t.events.windows(2).all(|w| w[0].position() <= w[1].position()));
    let syms = symbols(&img, t);
    assert_eq!(syms.len(), base + all.len());
    let find = |img: &SonImage, sub: u8| symbols(img, img.track(slot).unwrap()).into_iter().find(|s| s.subtype == sub && s.tick == 768).unwrap();
    assert_eq!(find(&img, TEXT).text.as_deref(), Some("Verse one, softly"));
    assert_eq!(find(&img, CHORD).value, 9);
    // Chords get the dialog's two-field form.
    let ev = &img.track(slot).unwrap().events[find(&img, CHORD).index];
    assert_eq!(&ev.ext_payload(1).0[..4], b" |m7");
    assert_eq!(ev.ext_payload(1).1, 4);
    assert_eq!(find(&img, SLUR).length_ticks, 384);
    let ending = symbols(&img, img.track(slot).unwrap()).into_iter().find(|s| s.kind == "Repeat Ending").unwrap();
    assert_eq!(ending.text.as_deref(), Some("1."));
    // Text: 17 characters -> params + 3 records, last count 5.
    let ev = &img.track(slot).unwrap().events[find(&img, TEXT).index];
    assert_eq!(ev.ext.len(), 4);
    assert_eq!(ev.ext_payload(0), ([0x40, 0x40, 0, 0, 0, 0], 2));
    assert_eq!(ev.ext_payload(3).1, 5);
    // Lyrics go in front of the events at the same position.
    let ly = find(&img, LYRICS).index;
    let t = img.track(slot).unwrap();
    assert!(ly == 0 || t.events[ly - 1].position() < t.events[ly].position());
    // Edits.
    let i = find(&img, TEXT).index;
    assert!(set_symbol_text(&mut img, slot, i, "Chorus"));
    assert_eq!(find(&img, TEXT).text.as_deref(), Some("Chorus"));
    let i = find(&img, CHORD).index;
    assert!(set_symbol_value(&mut img, slot, i, 2));
    assert!(!set_symbol_value(&mut img, slot, i, 12));
    assert_eq!(find(&img, CHORD).value, 2);
    let i = find(&img, DYNAMICS).index;
    assert!(set_symbol_value(&mut img, slot, i, 0x90));
    assert_eq!(find(&img, DYNAMICS).value, 0x90);
    let i = find(&img, TEXT).index;
    let moved = move_symbol(&mut img, slot, i, 1536).unwrap();
    assert_eq!(symbols(&img, img.track(slot).unwrap()).iter().find(|s| s.index == moved).unwrap().tick, 1536);
    // Clearing a text deletes it; a Repeat Ending only loses its label.
    let before = symbols(&img, img.track(slot).unwrap()).len();
    let i = symbols(&img, img.track(slot).unwrap()).into_iter().find(|s| s.subtype == TEXT && s.tick == 1536).unwrap().index;
    assert!(set_symbol_text(&mut img, slot, i, "   "));
    assert_eq!(symbols(&img, img.track(slot).unwrap()).len(), before - 1);
    let e = symbols(&img, img.track(slot).unwrap()).into_iter().find(|s| s.kind == "Repeat Ending").unwrap();
    assert!(set_symbol_text(&mut img, slot, e.index, ""));
    assert_eq!(symbols(&img, img.track(slot).unwrap()).len(), before - 1);
    // Atari ST European & escaped 7-bit text (`C:0x27e82` / `C:0x44770`) round-trips cleanly;
    // characters outside the Atari ST charset, too long (> 80 encoded bytes), and non-symbols are refused.
    let i = find(&img, CHORD).index;
    assert!(set_symbol_text(&mut img, slot, i, "Café Übung á"));
    assert_eq!(find(&img, CHORD).text.as_deref(), Some(" |Café Übung á"));
    assert!(!set_symbol_text(&mut img, slot, i, "€"));
    assert!(!set_symbol_text(&mut img, slot, i, &"x".repeat(81)));
    assert!(!delete_symbol(&mut img, slot, 0) || symbols(&img, img.track(slot).unwrap()).len() < before);
    // The file still parses and round-trips.
    let bytes = img.to_bytes();
    assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
}
