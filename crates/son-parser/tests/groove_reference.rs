//! Reproduce saved .SONs made by the original 3.21 on a known performance.
//! These references avoid guessing what was recorded before a song was edited.
mod common;
#[path = "common/groove.rs"]
mod groove;
use groove::{probe, SLOT};
use son_parser::quantize::{
    dynamic_track, groove_track, humanize_track, quantize_track, QuantizeMode,
};
use son_parser::upgrade::upgrade;

#[test]
fn synthetic_groove_edits_match_321() {
    let fixture = include_str!("fixtures/groove321.txt");
    assert_eq!(fixture.lines().count(), 956);
    let mut errors = Vec::new();
    for row in fixture.lines() {
        let fields: Vec<_> = row.split_whitespace().collect();
        let [scale, variant, kind, value, arg, expected, off] = fields[..] else {
            panic!("{row}")
        };
        let value = value.parse().unwrap();
        let arg = arg.parse().unwrap();
        let mut img = probe(
            scale.parse().unwrap(),
            variant.parse().unwrap(),
            kind,
            value,
            arg,
        );
        upgrade(&mut img);
        let ok = match kind {
            "humanize" => humanize_track(&mut img, SLOT, value as u32, 0x12345678),
            "dynamic" => dynamic_track(&mut img, SLOT, 1).is_some(),
            "groove" => groove_track(&mut img, SLOT, value),
            "quantize" | "adaptive" | "custom" => {
                let mode = if kind == "quantize" {
                    QuantizeMode::from_index(arg).unwrap()
                } else {
                    QuantizeMode::MusicalII
                };
                quantize_track(&mut img, SLOT, value as u8, mode)
            }
            _ => panic!("{row}"),
        };
        let actual = common::content_hash(&img);
        if !ok || actual != u64::from_str_radix(expected, 16).unwrap() {
            errors.push(format!("{row} got {actual:016x}"));
        }
        // Reload as 3.21 does before the second operation. The original
        // timing memory can be lossy, so compare to that save, not the input.
        upgrade(&mut img);
        let ok = if kind == "groove" {
            groove_track(&mut img, SLOT, 0)
        } else {
            let mode = if kind == "quantize" {
                QuantizeMode::from_index(arg).unwrap()
            } else {
                QuantizeMode::MusicalII
            };
            quantize_track(&mut img, SLOT, 10, mode)
        };
        let after = common::content_hash(&img);
        if !ok || after != u64::from_str_radix(off, 16).unwrap() {
            errors.push(format!("restoring {row} got {after:016x}"));
        }
    }
    assert!(
        errors.is_empty(),
        "{} differ from 3.21\n{}",
        errors.len(),
        errors.join("\n")
    );
}

#[test]
fn report_interrupted_adaptive_apply_and_keep_the_original_safe() {
    use son_parser::adaptive::read_adaptive_groove_set;
    use son_parser::timing::{timing_edit, TimingEdit};
    // This exact input opened "Irregular Qua-Slots" on the Atari after the
    // first pass moved a note past two consecutive window ends.
    let mut img = probe(2, 1, "custom", 17, 6);
    let set = read_adaptive_groove_set(&img, 6).unwrap();
    let command = TimingEdit::Adaptive { index: 17, set };
    let original = img.to_bytes();
    let p = timing_edit(&mut img, SLOT, &command, None).unwrap();
    assert_eq!(img.to_bytes(), original);
    let report = p.adaptive.unwrap();
    assert!(report.irregular_file_tick.is_some());
    assert!(report.chosen.iter().sum::<u32>() > 0);
    assert!(timing_edit(&mut img, SLOT, &command, Some(&p.revision)).is_err());
    assert_eq!(img.to_bytes(), original);
}

#[test]
fn audition_cancel_apply_and_undo_a_user_template() {
    use son_parser::{
        functions::undo_track,
        quantize::read_user_grooves,
        timing::{timing_edit, TimingEdit},
    };
    let mut img = probe(1, 0, "groove", 8, 0);
    let entry = read_user_grooves(&img)[7];
    let command = TimingEdit::Groove {
        index: 8,
        template: Some(entry),
    };
    let original = img.to_bytes();
    let track = img.track(SLOT).unwrap().clone();
    let p = timing_edit(&mut img, SLOT, &command, None).unwrap();
    assert_eq!(img.to_bytes(), original);
    assert_ne!(p.before, p.after);
    assert!(timing_edit(&mut img, SLOT, &command, Some("old")).is_err());
    assert_eq!(img.to_bytes(), original);
    assert_eq!(
        timing_edit(&mut img, SLOT, &command, Some(&p.revision))
            .unwrap()
            .after,
        p.after
    );
    assert_eq!(undo_track(&mut img), Some(SLOT));
    assert_eq!(img.track(SLOT), Some(&track));
}

#[test]
fn zero_length_loop_in_a_score_annotation_cannot_halt_the_walk() {
    use son_parser::image::{Event, TICK_ORIGIN as T};
    let mut clean = probe(1, 0, "groove", 1, 0);
    let mut text = Event::new(7, 60, T, 0, 2, 16);
    text.ext.push([0xc0, 0, 5, 0, 0x80, 0x80]);
    let mut marked = clean.clone();
    marked.track_mut(32).unwrap().events.insert(1, text);
    let source = marked.track(32).unwrap().clone();
    assert!(groove_track(&mut clean, SLOT, 1));
    assert!(groove_track(&mut marked, SLOT, 1));
    assert_eq!(clean.track(SLOT), marked.track(SLOT));
    assert_eq!(marked.track(32).unwrap(), &source);
}

#[test]
fn dynamic_tracks_velocity_by_source_id_when_the_final_sort_reorders_a_chord() {
    use son_parser::{
        functions::undo_track,
        quantize::read_user_grooves,
        timing::{timing_edit, TimingEdit},
    };
    for amount in [0, 7, 15] {
        let mut img = probe(1, 19, "dynamic", 1, amount);
        let source = img.track(SLOT).unwrap().clone();
        let cmd = TimingEdit::Dynamic {
            index: 1,
            template: read_user_grooves(&img)[0],
        };
        let p = timing_edit(&mut img, SLOT, &cmd, None).unwrap();
        assert_eq!(p.changes.is_empty(), amount == 0);
        for &(id, status, key, ch, before, after, old, new) in &p.changes {
            let e = &source.events[id];
            assert_eq!(
                (status, key, ch, old),
                (9, e.data1(), e.channel(), e.data2())
            );
            assert_eq!(before, after);
            assert_ne!(old, new);
        }
        let actual = timing_edit(&mut img, SLOT, &cmd, Some(&p.revision)).unwrap();
        assert_eq!(actual.changes, p.changes);
        let keys = |t: &son_parser::image::TrackBlock| {
            t.events
                .iter()
                .rev()
                .filter(|e| e.is_note_on())
                .take(3)
                .map(|e| e.data1())
                .collect::<Vec<_>>()
        };
        assert_eq!(keys(&source), [54, 68, 75]);
        assert_eq!(keys(img.track(SLOT).unwrap()), [75, 68, 54]);
        assert_eq!(undo_track(&mut img), Some(SLOT));
        let mut saved = source;
        saved.header[0x1d] = b'U'; // Notator labels its native Undo copy.
        assert_eq!(img.track(SLOT), Some(&saved));
    }
}

#[test]
fn timing_preview_follows_source_ids_through_boundary_and_sort() {
    use son_parser::functions::undo_track;
    use son_parser::image::TICK_ORIGIN;
    use son_parser::timing::{timing_edit, TimingEdit};
    let mut img = probe(1, 12, "quantize", 10, 1);
    let track = img.track(SLOT).unwrap().clone();
    let cmd = TimingEdit::Quantize {
        index: 10,
        mode: 1,
        range: 0,
        strength: 100,
    };
    let preview = timing_edit(&mut img, SLOT, &cmd, None).unwrap();
    let first = preview.changes[0];
    let origin = TICK_ORIGIN as i32;
    assert_eq!(first, (0, 9, 7, 4, -origin, 0xffff8 - origin, 83, 83));
    assert_eq!(preview.after.last().unwrap().0, first.5);
    assert_eq!(img.track(SLOT), Some(&track));
    let applied = timing_edit(&mut img, SLOT, &cmd, Some(&preview.revision)).unwrap();
    assert_eq!(applied.changes, preview.changes);
    assert_eq!(undo_track(&mut img), Some(SLOT));
    assert_eq!(img.track(SLOT), Some(&track));
}

/// Direct comparison with the Atari after reapplying each track's *own*
/// Adaptive set. A historical .SON need not be a fixed point of this edit.
#[test]
fn reapply_saved_adaptive_against_original() {
    use son_parser::image::SonImage;
    use std::collections::HashSet;
    use std::fs;
    let Some(dir) = std::env::var_os("SON_321_REAPPLY") else {
        return;
    };
    let load = |p: &std::path::Path| SonImage::parse(&fs::read(p).unwrap()).unwrap();
    let (mut edits, mut different, mut displaced, mut reproduced) = (0, 0, 0, 0);
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let Some(key) = path
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_suffix(".reapply.in.SON"))
        else {
            continue;
        };
        let mut img = load(&path);
        let expected = std::cell::LazyCell::new(|| {
            load(&path.with_file_name(format!("{key}.reapply.out.SON")))
        });
        upgrade(&mut img);
        let mut slots = img
            .blocks
            .iter()
            .filter(|b| b.slot >= 32)
            .map(|b| b.slot)
            .collect::<Vec<_>>();
        slots.sort_unstable();
        for slot in slots {
            let Some(orig) = img.track(slot) else {
                continue;
            };
            let q = orig.header[4];
            if !(11..=18).contains(&q) || !orig.events.iter().any(|e| e.is_note_on()) {
                continue;
            }
            let saved = expected.track(slot).unwrap();
            edits += 1;
            different += usize::from(orig.events != saved.events);
            // Repeat the historical (key,tick) diagnostic on *Atari output*.
            // The correctness check below compares the full ordered events.
            let positions: HashSet<_> = saved
                .events
                .iter()
                .filter(|e| e.is_note_on())
                .map(|e| (e.data1(), e.position()))
                .collect();
            for e in orig
                .events
                .iter()
                .filter(|e| e.is_note_on() && e.quant() != 16)
            {
                displaced += 1;
                reproduced += usize::from(positions.contains(&(e.data1(), e.position())));
            }
            assert!(quantize_track(&mut img, slot, q, QuantizeMode::MusicalII));
            let actual = img.track(slot).unwrap();
            assert_eq!(actual.header, saved.header, "{key} {slot} header");
            assert!(actual.events == saved.events, "{key} {slot} events");
        }
    }
    assert!(edits > 0, "Run archive321.py reapply first");
    eprintln!("3.21 matched all {edits} edits and changed {different} event lists. Historical positions reproduced by 3.21: {reproduced}/{displaced}");
}
