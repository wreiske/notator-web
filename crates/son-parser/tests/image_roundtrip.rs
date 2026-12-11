//! Byte-identical round-trip of the container model.
//!
//! The fixture test always runs. The corpus test walks every `.SON` under the
//! directories in `SON_CORPUS` (colon separated); it is skipped when the
//! variable is unset, because the corpus is not part of the repository.

use son_parser::image::*;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out);
        } else if p
            .extension()
            .map(|x| x.eq_ignore_ascii_case("son"))
            .unwrap_or(false)
        {
            out.push(p);
        }
    }
}

struct Stats {
    files: usize,
    track_blocks: usize,
    raw_blocks: usize,
    raw_non_blob: Vec<String>,
    events: usize,
}

fn check(paths: &[PathBuf]) -> Stats {
    let mut st = Stats { files: 0, track_blocks: 0, raw_blocks: 0, raw_non_blob: vec![], events: 0 };
    let mut seen = HashSet::new();
    for p in paths {
        let data = std::fs::read(p).unwrap();
        if !seen.insert(data.clone()) {
            continue;
        }
        let img = match SonImage::parse(&data) {
            Ok(i) => i,
            Err(e) => {
                eprintln!("skip {}: {e}", p.display());
                continue;
            }
        };
        st.files += 1;
        let out = img.to_bytes();
        assert!(out == data, "round-trip mismatch: {}", p.display());

        assert_eq!(img.blocks.first().unwrap().slot, SLOT_EMPTY, "{}", p.display());
        assert_eq!(img.blocks.last().unwrap().slot, SLOT_SENTINEL, "{}", p.display());
        for b in &img.blocks {
            match &b.data {
                BlockData::Track(t) => {
                    st.track_blocks += 1;
                    st.events += t.events.len();
                    // Field accessors and the lead packer must be exact inverses.
                    for ev in &t.events {
                        let re = Event::new(ev.status(), ev.data1(), ev.position(), ev.data2(), ev.channel(), ev.quant());
                        assert_eq!(re.lead, ev.lead, "{} slot {}", p.display(), b.slot);
                        for i in 0..ev.ext.len() {
                            let (payload, count) = ev.ext_payload(i);
                            assert_eq!(Event::pack_ext(payload, count), ev.ext[i]);
                        }
                    }
                }
                BlockData::Raw(_) => {
                    st.raw_blocks += 1;
                    if b.slot != SLOT_PRINTER && b.slot != SLOT_SETUP {
                        st.raw_non_blob.push(format!("{} slot {}", p.display(), b.slot));
                    }
                }
            }
        }
    }
    st
}

#[test]
fn fixtures_round_trip() {
    let mut paths = Vec::new();
    collect(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures"), &mut paths);
    collect(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/demos"), &mut paths);
    let st = check(&paths);
    assert!(st.files >= 5, "expected fixtures, found {}", st.files);
    assert!(st.raw_non_blob.is_empty(), "{:?}", st.raw_non_blob);
}

#[test]
fn corpus_round_trip() {
    let Ok(roots) = std::env::var("SON_CORPUS") else {
        eprintln!("SON_CORPUS not set; skipping corpus round-trip");
        return;
    };
    let mut paths = Vec::new();
    for r in roots.split(':') {
        collect(Path::new(r), &mut paths);
    }
    paths.sort();
    let st = check(&paths);
    eprintln!(
        "corpus: {} unique valid files, {} track blocks, {} raw blocks, {} events; non-blob raw: {:?}",
        st.files, st.track_blocks, st.raw_blocks, st.events, st.raw_non_blob
    );
    assert!(st.files > 0);
}

#[test]
fn create_and_delete_track_keep_image_well_formed() {
    let data = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/AUTOLOAD.SON")).unwrap();
    let mut img = SonImage::parse(&data).unwrap();
    // Find a free pattern slot.
    let slot = (SLOT_FIRST_TRACK..SLOT_COUNT as u16).find(|&s| img.block_index(s).is_none()).unwrap();
    assert!(img.create_track(slot));
    let t = img.track_mut(slot).unwrap();
    t.set_name("NEW");
    let on = Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10);
    let off = Event::new(8, 60, TICK_ORIGIN + 96, 64, 0, 0x10);
    t.insert_event(off);
    t.insert_event(on);
    assert!(t.events[0].is_note_on() && t.events[1].is_note_off());

    let bytes = img.to_bytes();
    assert_eq!(bytes.len(), data.len() + EMPTY_BLOCK_LEN + 12);
    let re = SonImage::parse(&bytes).unwrap();
    assert_eq!(re, img);
    assert_eq!(re.track(slot).unwrap().name(), "NEW");
    // Loader's length test: slot[1] + 0x32 == file length.
    let s1 = u32::from_be_bytes(bytes[SLOT_TABLE_OFFSET + 4..SLOT_TABLE_OFFSET + 8].try_into().unwrap()) as usize;
    assert_eq!(s1 + EMPTY_BLOCK_LEN, bytes.len());

    let mut img2 = re;
    assert!(img2.delete_block(slot));
    // Create turned the old sentinel into the track and appended a fresh
    // sentinel, so deleting the track returns the file to its original size.
    assert_eq!(img2.to_bytes().len(), data.len());
}
