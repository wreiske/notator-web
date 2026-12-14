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
    assert_eq!(fixture.lines().count(), 1032);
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
fn off_preview_checks_actual_recovery_and_does_not_guess_the_source_mode() {
    use son_parser::timing::{timing_edit, EventCounts, TimingEdit};
    let mut img = probe(1, 32, "quantize", 4, 0);
    let command = |index, mode| TimingEdit::Quantize {
        index,
        mode,
        range: 28,
        strength: 75,
    };
    let before = img.to_bytes();
    let p = timing_edit(&mut img, SLOT, &command(4, 1), None).unwrap();
    assert_eq!(
        p.memory.as_ref().unwrap().back.as_ref().unwrap().changed,
        EventCounts::default()
    );
    let all = timing_edit(&mut img, SLOT, &command(4, 5), None).unwrap();
    let lossy = all.memory.unwrap().back.unwrap();
    assert_eq!(
        lossy.changed,
        EventCounts {
            attacks: 1,
            releases: 1,
            other: 1
        }
    );
    // On / off / CC came back at 8 / 24 / 32 in the original save.
    assert_eq!(lossy.largest, Some((1, 19, 24)));
    assert_eq!(img.to_bytes(), before);
    timing_edit(&mut img, SLOT, &command(4, 1), Some(&p.revision)).unwrap();
    let after = img.to_bytes();
    let mut alternatives = vec![];
    for mode in 0..6 {
        let preview = timing_edit(&mut img, SLOT, &command(10, mode), None).unwrap();
        let mem = preview.memory.unwrap();
        assert_eq!(mem.matching_now, Some(0));
        assert_eq!(mem.undo_attacks, Some(1));
        assert_eq!(mem.choices[0].matching, Some(1));
        assert_eq!(mem.choices[1].matching, Some(0));
        assert_eq!(mem.choices[0].remaining, 0);
        assert_eq!(mem.choices[0].changed.attacks, 1);
        assert_eq!(mem.choices[0].changed.releases, 1);
        assert_eq!(preview.after[0].0, if mode < 3 { 7 } else { 8 });
        assert_eq!(img.to_bytes(), after);
        alternatives.push(mem.choices);
    }
    assert!(alternatives.windows(2).all(|w| w[0] == w[1]));
    let capture = command(10, 2);
    let rev = timing_edit(&mut img, SLOT, &capture, None)
        .unwrap()
        .revision;
    timing_edit(&mut img, SLOT, &capture, Some(&rev)).unwrap();
    assert_eq!(img.params[0x32d..=0x32e], after[0x32d..=0x32e]);
}

#[test]
fn template_check_stops_at_the_first_real_loop_and_ignores_the_intro() {
    use son_parser::{groove_template::check, image::Event, quantize::read_user_grooves};
    let mut img = probe(1, 1, "groove", 1, 0);
    let def = read_user_grooves(&img)[0];
    let mut text = Event::new(7, 60, 7680, 0, 2, 16);
    text.ext.push([0xc0, 0, 5, 0, 0x80, 0x80]);
    let t = img.track_mut(32).unwrap();
    t.events.insert(0, text.clone());
    text.set_position(8000);
    t.events.push(text);
    t.events[1].ext.push([0xc0, 1, 5, 0, 0x80, 0x80]);
    assert_eq!(check(&img, def), None);
    groove::mark_source(&mut img, 27, 1);
    let risk = check(&img, def).unwrap();
    assert_eq!((risk.first_tick, risk.extensions), (43, 1));
    assert_eq!(risk.loop_ticks, Some(192));
    assert!(!risk.may_stall);
}

#[test]
fn groove_copy_preserves_source_undo_and_every_other_slot() {
    use son_parser::{
        groove_template::{check, clean_copy},
        image::*,
        quantize::*,
    };
    for variant in 24..32 {
        let mut img = probe(2, variant % 3, "groove", 8, 0);
        let mut draft = read_user_grooves(&img)[7];
        draft.strength = 58;
        draft.dynamic = 11;
        draft.range = -7;
        groove::mark_source(&mut img, variant, 2);
        img.create_track(SLOT_UNDO);
        img.set_param_u16(0x24, track_slot(97, 4));
        let before = img.clone();
        let risk = check(&img, draft).unwrap();
        assert_eq!(risk.may_stall, !matches!(variant, 27 | 31));
        assert_eq!(risk.notes, 6);
        let mut copy = SonImage::parse(&clean_copy(&img, 7, draft).unwrap()).unwrap();
        assert_eq!(img, before);
        draft.pattern = risk.free_pattern.unwrap();
        let saved = read_user_grooves(&copy)[7];
        assert_eq!(draft, saved);
        assert_eq!(check(&copy, saved), None);
        let slot = track_slot(saved.pattern as u16, 0);
        let t = copy.track(slot).unwrap();
        assert!(t.params().muted);
        assert_eq!(t.name(), "GROOVE08");
        assert_eq!(t.events.iter().filter(|e| e.is_note_on()).count(), 6);
        assert_eq!(t.events.iter().filter(|e| e.is_note_off()).count(), 6);
        assert!(t.events.iter().all(|e| e.ext.is_empty() && e.quant() == 16));
        let ends: Vec<_> = t
            .events
            .iter()
            .filter(|e| e.status() == 4)
            .map(|e| e.position() - TICK_ORIGIN)
            .collect();
        assert_eq!(ends, risk.loop_ticks.into_iter().collect::<Vec<_>>());
        assert!(copy.delete_block(slot));
        write_user_groove(&mut copy, 7, &read_user_grooves(&img)[7]);
        assert_eq!(copy, img);
    }
}

#[test]
fn reserved_and_upper_banks_are_never_available_for_a_new_template() {
    use son_parser::{
        edit::P_OPTION_FLAGS,
        groove_template::{check, clean_copy},
        image::*,
        quantize::*,
    };
    let mut img = probe(1, 0, "groove", 1, 0);
    groove::mark_source(&mut img, 24, 1);
    let def = read_user_grooves(&img)[0];
    write_user_groove(&mut img, 1, &UserGrooveEntry { pattern: 99, ..def });
    img.set_param_u16(0x24, track_slot(98, 1));
    img.track_mut(36).unwrap().header[0x14..0x16].copy_from_slice(&track_slot(97, 0).to_be_bytes());
    img.set_param_u8(P_OPTION_FLAGS, img.param_u8(P_OPTION_FLAGS) | 1);
    img.create_track(SLOT_ARRANGE);
    img.track_mut(SLOT_ARRANGE)
        .unwrap()
        .events
        .push(Event::new(3, 95, TICK_ORIGIN, 63, 0, 16));
    assert_eq!(check(&img, def).unwrap().free_pattern, Some(94));
    for p in 2..95 {
        img.create_track(track_slot(p, 6));
    }
    assert_eq!(check(&img, def).unwrap().free_pattern, None);
    assert!(clean_copy(&img, 0, def).is_err());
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
