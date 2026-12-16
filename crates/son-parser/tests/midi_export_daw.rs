//! Comprehensive integration tests for the DAW/Reason-ready MIDI exporter
//! (`export_daw_midi`, `export_midi_with_options`, `export_midi_detailed`),
//! smart GM mapping (`gm_map`), and upgraded `son_to_midi` CLI binary.

use son_parser::edit::{arrange_insert, P_OPTION_FLAGS};
use son_parser::file_ops::new_song;
use son_parser::gm_map::GmMappingMode;
use son_parser::image::{track_slot, Event, SonImage, SLOT_ARRANGE, TICK_ORIGIN};
use son_parser::midi_export::{
    export_daw_midi, export_midi_detailed, export_midi_with_options, MidiExportOptions,
};
use son_parser::options::P_HI_RES_1536;
use son_parser::score_layout::TrackStaffStyle;
use son_parser::song::ArrangeEntry;
use son_parser::types::ChannelConfig;
use son_parser::view::build_song_data;
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Eq)]
enum SmfItem {
    Meta { meta_type: u8, data: Vec<u8> },
    SysEx { data: Vec<u8> },
    NoteOn { ch: u8, key: u8, vel: u8 },
    NoteOff { ch: u8, key: u8, vel: u8, via_note_on: bool },
    ControlChange { ch: u8, ctrl: u8, val: u8 },
    ProgramChange { ch: u8, prog: u8 },
    ChannelPressure { ch: u8, val: u8 },
    Aftertouch { ch: u8, key: u8, val: u8 },
    PitchWheel { ch: u8, val: u16 },
}

#[derive(Debug, Clone)]
struct ParsedEvent {
    tick: u32,
    item: SmfItem,
}

#[derive(Debug, Clone)]
struct ParsedTrack {
    name: String,
    instrument: Option<String>,
    port: u8,
    channel_prefix: Option<u8>,
    events: Vec<ParsedEvent>,
}

#[derive(Debug, Clone)]
struct ParsedSmf {
    format: u16,
    ppqn: u16,
    tracks: Vec<ParsedTrack>,
}

fn read_vlq(data: &[u8], pos: &mut usize) -> u32 {
    let mut val = 0u32;
    for _ in 0..4 {
        let b = data[*pos];
        *pos += 1;
        val = (val << 7) | u32::from(b & 0x7F);
        if b < 0x80 {
            return val;
        }
    }
    panic!("invalid VLQ");
}

fn parse_smf(bytes: &[u8]) -> ParsedSmf {
    assert!(bytes.len() >= 14, "SMF too short");
    assert_eq!(&bytes[0..4], b"MThd");
    assert_eq!(u32::from_be_bytes(bytes[4..8].try_into().unwrap()), 6);
    let format = u16::from_be_bytes(bytes[8..10].try_into().unwrap());
    let ntrks = u16::from_be_bytes(bytes[10..12].try_into().unwrap()) as usize;
    let ppqn = u16::from_be_bytes(bytes[12..14].try_into().unwrap());
    assert!(ppqn > 0 && (ppqn & 0x8000) == 0);

    let mut p = 14usize;
    let mut tracks = Vec::with_capacity(ntrks);
    for _ in 0..ntrks {
        assert_eq!(&bytes[p..p + 4], b"MTrk");
        let len = u32::from_be_bytes(bytes[p + 4..p + 8].try_into().unwrap()) as usize;
        p += 8;
        let end = p + len;
        assert!(end <= bytes.len(), "truncated MTrk");

        let mut tick = 0u32;
        let mut name = String::new();
        let mut instrument = None;
        let mut port = 0u8;
        let mut channel_prefix = None;
        let mut events = Vec::new();
        let mut saw_eot = false;

        while p < end {
            let delta = read_vlq(bytes, &mut p);
            tick = tick.checked_add(delta).unwrap();
            let status = bytes[p];
            p += 1;
            if status == 0xFF {
                let meta_type = bytes[p];
                p += 1;
                let mlen = read_vlq(bytes, &mut p) as usize;
                let payload = bytes[p..p + mlen].to_vec();
                p += mlen;
                match meta_type {
                    0x03 if name.is_empty() => {
                        name = String::from_utf8_lossy(&payload).to_string();
                    }
                    0x04 if instrument.is_none() => {
                        instrument = Some(String::from_utf8_lossy(&payload).to_string());
                    }
                    0x20 if payload.len() == 1 => channel_prefix = Some(payload[0]),
                    0x21 if payload.len() == 1 => port = payload[0],
                    0x2F => {
                        assert_eq!(mlen, 0);
                        assert_eq!(p, end, "events after End of Track");
                        saw_eot = true;
                        break;
                    }
                    _ => {}
                }
                events.push(ParsedEvent {
                    tick,
                    item: SmfItem::Meta {
                        meta_type,
                        data: payload,
                    },
                });
            } else if status == 0xF0 {
                let slen = read_vlq(bytes, &mut p) as usize;
                let payload = bytes[p..p + slen].to_vec();
                p += slen;
                assert_eq!(payload.last(), Some(&0xF7), "SysEx must end with F7");
                events.push(ParsedEvent {
                    tick,
                    item: SmfItem::SysEx { data: payload },
                });
            } else {
                let hi = status & 0xF0;
                let ch = status & 0x0F;
                let item = match hi {
                    0x80 => {
                        let k = bytes[p];
                        let v = bytes[p + 1];
                        p += 2;
                        SmfItem::NoteOff {
                            ch,
                            key: k,
                            vel: v,
                            via_note_on: false,
                        }
                    }
                    0x90 => {
                        let k = bytes[p];
                        let v = bytes[p + 1];
                        p += 2;
                        if v == 0 {
                            SmfItem::NoteOff {
                                ch,
                                key: k,
                                vel: 0,
                                via_note_on: true,
                            }
                        } else {
                            SmfItem::NoteOn { ch, key: k, vel: v }
                        }
                    }
                    0xA0 => {
                        let k = bytes[p];
                        let v = bytes[p + 1];
                        p += 2;
                        SmfItem::Aftertouch { ch, key: k, val: v }
                    }
                    0xB0 => {
                        let c = bytes[p];
                        let v = bytes[p + 1];
                        p += 2;
                        SmfItem::ControlChange { ch, ctrl: c, val: v }
                    }
                    0xC0 => {
                        let pr = bytes[p];
                        p += 1;
                        SmfItem::ProgramChange { ch, prog: pr }
                    }
                    0xD0 => {
                        let v = bytes[p];
                        p += 1;
                        SmfItem::ChannelPressure { ch, val: v }
                    }
                    0xE0 => {
                        let lsb = bytes[p] as u16;
                        let msb = bytes[p + 1] as u16;
                        p += 2;
                        SmfItem::PitchWheel {
                            ch,
                            val: (msb << 7) | lsb,
                        }
                    }
                    other => panic!("unexpected status 0x{other:02X}"),
                };
                events.push(ParsedEvent { tick, item });
            }
        }
        assert!(saw_eot, "missing End of Track");
        assert_eq!(p, end);
        tracks.push(ParsedTrack {
            name,
            instrument,
            port,
            channel_prefix,
            events,
        });
    }
    assert_eq!(p, bytes.len(), "trailing bytes after MTrk chunks");
    ParsedSmf {
        format,
        ppqn,
        tracks,
    }
}

/// Assert strict DAW hygiene on a parsed SMF:
/// - zero hanging notes
/// - zero orphan NoteOffs
/// - zero overlapping same-(ch, key) NoteOns
/// - zero zero-length notes (NoteOff at same tick as preceding NoteOn)
/// - zero hanging sustain pedal (CC64 >= 64 left on at end)
/// - canonical same-tick ordering (`CC0/CC32 -> PC -> NoteOn`)
fn assert_daw_clean(smf: &ParsedSmf, label: &str) {
    assert_eq!(smf.format, 1, "{label}: expected Type 1 SMF");
    assert!(!smf.tracks.is_empty(), "{label}: missing conductor track");

    for (ti, tr) in smf.tracks.iter().enumerate().skip(1) {
        let mut active: HashMap<(u8, u8), u32> = HashMap::new();
        let mut sustain = [false; 16];
        let mut last_tick = 0u32;
        let mut saw_note_at_tick = false;

        for ev in &tr.events {
            if ev.tick > last_tick {
                last_tick = ev.tick;
                saw_note_at_tick = false;
            }
            match &ev.item {
                SmfItem::NoteOn { ch, key, vel } => {
                    assert!(*vel > 0, "{label} trk {ti}: NoteOn vel 0");
                    saw_note_at_tick = true;
                    let prev = active.insert((*ch, *key), ev.tick);
                    assert!(
                        prev.is_none(),
                        "{label} trk {ti} ({}): overlapping NoteOn ch={ch} key={key} at tick {}",
                        tr.name,
                        ev.tick
                    );
                }
                SmfItem::NoteOff { ch, key, .. } => {
                    let start = active.remove(&(*ch, *key));
                    assert!(
                        start.is_some(),
                        "{label} trk {ti} ({}): orphan NoteOff ch={ch} key={key} at tick {}",
                        tr.name,
                        ev.tick
                    );
                    assert!(
                        start.unwrap() < ev.tick,
                        "{label} trk {ti} ({}): zero-length note ch={ch} key={key} at tick {}",
                        tr.name,
                        ev.tick
                    );
                }
                SmfItem::ControlChange { ch, ctrl: 64, val } => {
                    sustain[*ch as usize] = *val >= 64;
                }
                SmfItem::ProgramChange { .. } => {
                    assert!(
                        !saw_note_at_tick,
                        "{label} trk {ti}: ProgramChange appeared after NoteOn at tick {}",
                        ev.tick
                    );
                }
                _ => {}
            }
        }
        assert!(
            active.is_empty(),
            "{label} trk {ti} ({}): hanging notes at end: {active:?}",
            tr.name
        );
        assert!(
            sustain.iter().all(|&d| !d),
            "{label} trk {ti} ({}): sustain pedal left down at end",
            tr.name
        );
    }
}

fn fixture_path(rel: &str) -> std::path::PathBuf {
    let base = Path::new(env!("CARGO_MANIFEST_DIR"));
    let p = base.join("tests/fixtures").join(rel);
    if p.exists() {
        p
    } else {
        base.join("../../public/demos").join(rel)
    }
}

fn load_fixture(rel: &str) -> SonImage {
    let p = fixture_path(rel);
    let data = std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()));
    SonImage::parse(&data).unwrap_or_else(|e| panic!("parse {}: {e}", p.display()))
}

fn arrange(img: &mut SonImage, tick: u32, chain: u8, pattern: u8) {
    arrange_insert(
        img,
        &ArrangeEntry {
            pattern,
            position: TICK_ORIGIN + tick,
            transpose: 0,
            chain,
            upbeat: TICK_ORIGIN,
            mute_mask: 0,
            mute_mask_hi: 0,
            name: String::new(),
            event_index: 0,
        },
    )
    .unwrap();
}

fn empty_song() -> SonImage {
    let mut img = new_song();
    img.track_mut(SLOT_ARRANGE).unwrap().events.clear();
    img
}

#[test]
fn all_real_fixture_and_demo_songs_export_daw_cleanly() {
    let names = [
        "ALEXA'S.SON",
        "DEADNITE.SON",
        "DRUMMAP.SON",
        "EXAMPLE.SON",
        "SAVINGRC.SON",
        "SAVING02.SON",
        "POLYPHON.SON",
        "N_TUPLET.SON",
    ];
    for name in names {
        let img = load_fixture(name);
        let song = build_song_data(&img);
        let report = export_midi_detailed(&song, name, &MidiExportOptions::daw());
        let smf = parse_smf(&report.bytes);
        assert_daw_clean(&smf, name);
        assert!(report.note_count > 0, "{name}: expected exported notes");
        assert!(report.track_count >= 2, "{name}: expected conductor + data tracks");
        assert_eq!(report.hanging_notes_fixed, 0, "{name}: sanitizer closed all held notes cleanly");
    }
}

#[test]
fn alexas_song_preserves_384_ppqn_mix_program_changes_fadeout_and_markers() {
    let img = load_fixture("ALEXA'S.SON");
    let song = build_song_data(&img);
    let report = export_midi_detailed(&song, "ALEXA'S", &MidiExportOptions::daw());
    let smf = parse_smf(&report.bytes);
    assert_daw_clean(&smf, "ALEXA'S");

    assert_eq!(smf.ppqn, 384);
    assert_eq!(report.track_count, 9);
    assert_eq!(report.markers, 18);

    // Track names & GM/original programs from port instrument names & setup pattern
    let ch4 = smf
        .tracks
        .iter()
        .find(|t| t.channel_prefix == Some(3))
        .expect("Ch 4 piano/brass");
    assert_eq!(ch4.name, "PIANO");
    let ch4_pcs: Vec<(u32, u8)> = ch4
        .events
        .iter()
        .filter_map(|e| match e.item {
            SmfItem::ProgramChange { prog, .. } => Some((e.tick, prog)),
            _ => None,
        })
        .collect();
    // P99 sets PC 0 (Piano), later switches to PC 61 (Brass), then back to PC 0
    assert_eq!(ch4_pcs.first().copied(), Some((1, 0)));
    assert!(ch4_pcs.iter().any(|&(_, p)| p == 61));
    assert_eq!(ch4_pcs.last().copied().map(|(_, p)| p), Some(0));

    // FadeOut track's CC 7 automation distributed across channels (not stuck on one track!)
    assert!(ch4.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ControlChange { ctrl: 7, val, .. } if e.tick > 150_000 && val < 80
    )));

    // Text meta events projected into DAW tracks
    let has_text = smf.tracks[1..].iter().any(|t| {
        t.events
            .iter()
            .any(|e| matches!(e.item, SmfItem::Meta { meta_type: 0x01, .. }))
    });
    assert!(has_text, "expected projected text events from P99");
}

#[test]
fn deadnite_consolidates_132_slots_into_9_tracks_with_gm_patches_and_hr16_drums() {
    let img = load_fixture("DEADNITE.SON");
    let song = build_song_data(&img);
    let report = export_midi_detailed(&song, "DEADNITE", &MidiExportOptions::daw());
    let smf = parse_smf(&report.bytes);
    assert_daw_clean(&smf, "DEADNITE");

    assert_eq!(smf.ppqn, 192);
    assert_eq!(report.track_count, 9);
    assert_eq!(report.markers, 22);
    assert!(report.tempo_changes >= 60);

    // No default CC7=100 / CC10=64 injected when no custom mix override is passed
    let total_cc: usize = report.tracks.iter().map(|t| t.controllers).sum();
    assert_eq!(total_cc, 0, "DEADNITE has no CCs and should not receive fake CC7=100/CC10=64");

    // HR-16 Ch 9 routed to GM Ch 10 (0-based 9) with non-GM PC 8 suppressed
    let drums = smf
        .tracks
        .iter()
        .find(|t| t.channel_prefix == Some(9))
        .expect("GM Ch 10 drums");
    assert_eq!(drums.instrument.as_deref(), Some("GM Drums"));
    assert!(!drums
        .events
        .iter()
        .any(|e| matches!(e.item, SmfItem::ProgramChange { .. })));

    // Check inferred GM programs per channel (including PC 0 Piano!)
    let prog_for = |ch: u8| {
        smf.tracks
            .iter()
            .find(|t| t.channel_prefix == Some(ch))
            .and_then(|t| {
                t.events.iter().find_map(|e| match e.item {
                    SmfItem::ProgramChange { prog, .. } => Some(prog),
                    _ => None,
                })
            })
    };
    assert_eq!(prog_for(0), Some(33)); // BASS -> Electric Bass (finger)
    assert_eq!(prog_for(1), Some(61)); // BRASS -> Brass Section
    assert_eq!(prog_for(3), Some(0));  // PIANO -> Acoustic Grand Piano
    assert_eq!(prog_for(4), Some(52)); // muted "choir" -> Choir Aahs
    assert_eq!(prog_for(5), Some(16)); // organ -> Drawbar Organ
    assert_eq!(prog_for(7), Some(0));  // k-1piano -> Acoustic Grand Piano
}

#[test]
fn savingrc_replaces_non_gm_k1_k5_patches_unless_preserve_explicit_is_used() {
    let img = load_fixture("SAVINGRC.SON");
    let song = build_song_data(&img);

    let auto_smf = parse_smf(&export_daw_midi(&song, "SAVINGRC"));
    assert_daw_clean(&auto_smf, "SAVINGRC auto");
    let ch0_pc = auto_smf
        .tracks
        .iter()
        .find(|t| t.channel_prefix == Some(0))
        .unwrap()
        .events
        .iter()
        .find_map(|e| match e.item {
            SmfItem::ProgramChange { prog, .. } => Some(prog),
            _ => None,
        });
    assert_eq!(ch0_pc, Some(43), "K1 IC-8 + stringbs/bass -> Contrabass (43)");

    let mut preserve = MidiExportOptions::daw();
    preserve.gm_mapping = GmMappingMode::PreserveExplicit;
    let pres_smf = parse_smf(&export_midi_with_options(&song, "SAVINGRC", &preserve));
    assert_daw_clean(&pres_smf, "SAVINGRC preserve");
    let ch0_pres_pc = pres_smf
        .tracks
        .iter()
        .find(|t| t.channel_prefix == Some(0))
        .unwrap()
        .events
        .iter()
        .find_map(|e| match e.item {
            SmfItem::ProgramChange { prog, .. } => Some(prog),
            _ => None,
        });
    assert_eq!(ch0_pres_pc, Some(87), "PreserveExplicit keeps K1's original PC 87");
}

#[test]
fn polyphon_exports_key_signature_and_9_8_time_signature() {
    let img = load_fixture("POLYPHON.SON");
    let song = build_song_data(&img);
    let smf = parse_smf(&export_daw_midi(&song, "POLYPHON"));
    assert_daw_clean(&smf, "POLYPHON");

    let conductor = &smf.tracks[0];
    // 9/8 time signature: FF 58 04 09 03 18 08
    assert!(conductor.events.iter().any(|e| matches!(
        &e.item,
        SmfItem::Meta { meta_type: 0x58, data } if data == &[9, 3, 24, 8]
    )));
    // F Major (-1 flat, major): FF 59 02 FF 00
    assert!(conductor.events.iter().any(|e| matches!(
        &e.item,
        SmfItem::Meta { meta_type: 0x59, data } if data == &[0xFF, 0x00]
    )));
}

#[test]
fn unarranged_multi_pattern_song_sequences_all_patterns_with_markers_and_loops() {
    // Default new_song() has an untouched stub arrangement (bar 1 -> Pattern 1) and ARRANGE off.
    let mut img = new_song();
    img.set_pattern_name(1, "Intro");
    img.set_pattern_name(2, "Chorus");

    // Pattern 1: Piano track with a 192-tick loop inside a 768-tick bar (rest at end if not looping,
    // or repeated 4 times across 768 ticks; plus track 2 plays one note at tick 384).
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Piano");
        tr.header[3] = 1; // ch 1
        tr.events = vec![
            Event::new(9, 60, TICK_ORIGIN, 90, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 96, 0, 0, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
        ];
        // Set key signature to D Major (index 9 => +2 sharps)
        let mut style = TrackStaffStyle::from_track(tr);
        style.upper_key = 9;
        style.upper_minor = false;
        style.write_to_track(tr);
    }
    let s1b = track_slot(1, 1);
    img.create_track(s1b);
    {
        let tr = img.track_mut(s1b).unwrap();
        tr.set_name("Bass");
        tr.header[3] = 2; // ch 2
        tr.events = vec![
            Event::new(9, 36, TICK_ORIGIN + 384, 100, 1, 0x10),
            Event::new(8, 36, TICK_ORIGIN + 576, 0, 1, 0x10),
        ];
        let mut style = TrackStaffStyle::from_track(tr);
        style.upper_key = 9;
        style.upper_minor = false;
        style.write_to_track(tr);
    }

    // Pattern 2: Drums on ch 9 (relocated to GM ch 10!)
    let s2 = track_slot(2, 0);
    img.create_track(s2);
    {
        let tr = img.track_mut(s2).unwrap();
        tr.set_name("Kick");
        tr.header[3] = 9; // ch 9 (0-based 8)
        tr.events = vec![
            Event::new(9, 36, TICK_ORIGIN, 110, 8, 0x10),
            Event::new(8, 36, TICK_ORIGIN + 48, 0, 8, 0x10),
        ];
        let mut style = TrackStaffStyle::from_track(tr);
        style.drum_staff = true;
        style.write_to_track(tr);
    }

    let song = build_song_data(&img);
    let report = export_midi_detailed(&song, "MultiPat", &MidiExportOptions::daw());
    assert_eq!(report.scope_used, "all-patterns");
    assert_eq!(report.markers, 2);

    let smf = parse_smf(&report.bytes);
    assert_daw_clean(&smf, "MultiPat");

    let marker_labels: Vec<(u32, String)> = smf.tracks[0]
        .events
        .iter()
        .filter_map(|e| match &e.item {
            SmfItem::Meta { meta_type: 0x06, data } => {
                Some((e.tick, String::from_utf8_lossy(data).to_string()))
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        marker_labels,
        vec![(0, "Intro".to_string()), (768, "Chorus".to_string())]
    );

    // Pattern 1's 192-tick loop repeats 4 times across Pattern 1's 768-tick bar!
    let piano = smf.tracks.iter().find(|t| t.channel_prefix == Some(0)).unwrap();
    let piano_ons: Vec<u32> = piano
        .events
        .iter()
        .filter_map(|e| matches!(e.item, SmfItem::NoteOn { .. }).then_some(e.tick))
        .collect();
    assert_eq!(piano_ons, vec![0, 192, 384, 576]);

    // Pattern 2's Kick starts at tick 768 on GM Ch 10 (0-based 9)
    let drums = smf.tracks.iter().find(|t| t.channel_prefix == Some(9)).unwrap();
    let drum_ons: Vec<u32> = drums
        .events
        .iter()
        .filter_map(|e| matches!(e.item, SmfItem::NoteOn { .. }).then_some(e.tick))
        .collect();
    assert_eq!(drum_ons, vec![768]);

    // Key signature: D Major (+2 sharps, major) -> [2, 0]
    assert!(smf.tracks[0].events.iter().any(|e| matches!(
        &e.item,
        SmfItem::Meta { meta_type: 0x59, data } if data == &[2, 0]
    )));
}

#[test]
fn arrangement_handles_loops_ghosts_pickups_transposes_and_32_track_mode() {
    let mut img = empty_song();
    img.params[P_OPTION_FLAGS] |= 1; // 32-track mode
    img.set_param_u8(P_HI_RES_1536, 1); // 384 PPQN

    // Pattern 1 (lower bank): Source track with loop + lead-in setup + velocity shaping
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Lead");
        tr.header[3] = 1; // ch 1 (0-based 0)
        tr.header[6] = 10u8; // +10 velocity offset
        tr.events = vec![
            Event::new(0xB, 0, TICK_ORIGIN - 32, 3, 0, 0x10),   // Bank MSB in lead-in
            Event::new(0xC, 81, TICK_ORIGIN - 24, 0, 0, 0x10),  // Program 81 in lead-in
            Event::new(9, 60, TICK_ORIGIN, 80, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 100, 40, 0, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 384, 0, 0, 0),      // loop at 384 file ticks
        ];
    }
    // Ghost of s1 on ch 2, transposed +12, delayed +2 file ticks
    let ghost = track_slot(1, 1);
    img.create_track(ghost);
    {
        let tr = img.track_mut(ghost).unwrap();
        tr.set_name("GhostLead");
        tr.header[3] = 2; // ch 2 (0-based 1)
        tr.header[5] = 12u8; // +12 transpose
        tr.header[0x10..0x12].copy_from_slice(&2i16.to_be_bytes());
        tr.header[0x14..0x16].copy_from_slice(&s1.to_be_bytes());
    }

    // Pattern 2 (upper bank for Pattern 1 in 32-track mode!): Track 17 on ch 3
    let s2 = track_slot(2, 0);
    img.create_track(s2);
    {
        let tr = img.track_mut(s2).unwrap();
        tr.set_name("Strings");
        tr.header[3] = 3; // ch 3 (0-based 2)
        tr.events = vec![
            Event::new(9, 48, TICK_ORIGIN, 75, 2, 0x10),
            Event::new(8, 48, TICK_ORIGIN + 384, 0, 2, 0x10),
        ];
    }

    // Arrange with a negative pickup (-384 ticks before bar 1) and transpose +2, then STOP at +768
    arrange_insert(
        &mut img,
        &ArrangeEntry {
            pattern: 1,
            position: TICK_ORIGIN - 384,
            transpose: 2,
            chain: 0,
            upbeat: TICK_ORIGIN,
            mute_mask: 0,
            mute_mask_hi: 0,
            name: "Intro".to_string(),
            event_index: 0,
        },
    )
    .unwrap();
    arrange(&mut img, 768, 0, 0);

    let song = build_song_data(&img);
    let smf = parse_smf(&export_daw_midi(&song, "Complex"));
    assert_daw_clean(&smf, "Complex");
    assert_eq!(smf.ppqn, 384);

    // Lead-in Bank MSB=3 & PC=81 chased to tick 0 on Ch 1!
    let tr_ch1 = smf.tracks.iter().find(|t| t.channel_prefix == Some(0)).unwrap();
    assert!(tr_ch1.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ControlChange { ctrl: 0, val: 3, .. } if e.tick == 0
    )));
    assert!(tr_ch1.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ProgramChange { prog: 81, .. } if e.tick == 0
    )));

    // Verify pickup shift: start_file_tick = -1536 (full 4/4 bar at 384 PPQN before bar 1),
    // entry starts at -384 => shifted forward by +1536 => entry begins at tick 1152!
    let ch1_ons: Vec<(u32, u8, u8)> = tr_ch1
        .events
        .iter()
        .filter_map(|e| match e.item {
            SmfItem::NoteOn { key, vel, .. } => Some((e.tick, key, vel)),
            _ => None,
        })
        .collect();
    // 3 loops inside 1152 ticks (1152..2304): ticks 1152, 1536, 1920; key 60 + 2 = 62; vel 80 + 10 = 90!
    assert_eq!(ch1_ons, vec![(1152, 62, 90), (1536, 62, 90), (1920, 62, 90)]);

    // Ghost on Ch 2: delayed +2 ticks, pitch 60 + 12 + 2 = 74
    let tr_ch2 = smf.tracks.iter().find(|t| t.channel_prefix == Some(1)).unwrap();
    let ch2_ons: Vec<(u32, u8, u8)> = tr_ch2
        .events
        .iter()
        .filter_map(|e| match e.item {
            SmfItem::NoteOn { key, vel, .. } => Some((e.tick, key, vel)),
            _ => None,
        })
        .collect();
    assert_eq!(ch2_ons, vec![(1154, 74, 80), (1538, 74, 80), (1922, 74, 80)]);

    // Upper bank (Pattern 2, Strings on Ch 3) sounded too, transposed +2 => key 50
    let tr_ch3 = smf.tracks.iter().find(|t| t.channel_prefix == Some(2)).unwrap();
    assert!(tr_ch3.events.iter().any(|e| matches!(
        e.item,
        SmfItem::NoteOn { key: 50, vel: 75, .. } if e.tick == 1152
    )));
}

#[test]
fn open_loop_repeats_extends_unarranged_and_open_arrange_loops() {
    let mut img = empty_song();
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Bass");
        tr.header[3] = 1;
        tr.events = vec![
            Event::new(9, 40, TICK_ORIGIN, 95, 0, 0x10),
            Event::new(8, 40, TICK_ORIGIN + 96, 0, 0, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
        ];
    }
    arrange(&mut img, 0, 0, 1); // Open-ended arrangement (no Stop)

    let song = build_song_data(&img);
    let mut opts = MidiExportOptions::daw();
    opts.open_loop_repeats = 3;
    let report = export_midi_detailed(&song, "Loop3", &opts);
    let smf = parse_smf(&report.bytes);
    assert_daw_clean(&smf, "Loop3");

    let ons: Vec<u32> = smf.tracks[1]
        .events
        .iter()
        .filter_map(|e| matches!(e.item, SmfItem::NoteOn { .. }).then_some(e.tick))
        .collect();
    // Row has 768 ticks (4 repeats), 3 * 192 = 576 <= 768; test 6 repeats = 1152 ticks!
    assert_eq!(ons, vec![0, 192, 384, 576]);

    opts.open_loop_repeats = 6;
    let report6 = export_midi_detailed(&song, "Loop6", &opts);
    let smf6 = parse_smf(&report6.bytes);
    assert_daw_clean(&smf6, "Loop6");
    let ons6: Vec<u32> = smf6.tracks[1]
        .events
        .iter()
        .filter_map(|e| matches!(e.item, SmfItem::NoteOn { .. }).then_some(e.tick))
        .collect();
    assert_eq!(ons6, vec![0, 192, 384, 576, 768, 960]);
}

#[test]
fn sanitizer_fixes_hanging_notes_zero_length_orphans_overlaps_and_sustain() {
    let mut img = empty_song();
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Piano");
        tr.header[3] = 1;
        tr.events = vec![
            // Orphan NoteOff at tick 0
            Event::new(8, 55, TICK_ORIGIN, 64, 0, 0x10),
            // Duplicate same-tick NoteOns (velocities 70 and 112 -> keep 112)
            Event::new(9, 60, TICK_ORIGIN + 10, 70, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 10, 112, 0, 0x10),
            // Overlapping NoteOn at tick 50 before NoteOff at tick 90
            Event::new(9, 60, TICK_ORIGIN + 50, 95, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 90, 0, 0, 0x10),
            // Zero-length note at tick 120 (NoteOn + NoteOff both at 120)
            Event::new(9, 64, TICK_ORIGIN + 120, 88, 0, 0x10),
            Event::new(8, 64, TICK_ORIGIN + 120, 0, 0, 0x10),
            // Sustain pedal pressed and never released, plus hanging note 67!
            Event::new(0xB, 64, TICK_ORIGIN + 150, 127, 0, 0x10),
            Event::new(9, 67, TICK_ORIGIN + 160, 100, 0, 0x10),
        ];
    }
    // Note: without Stop, arrangement row closes at 768 via Notator's forced note-off scan.
    // Test direct Pattern export with sanitizer on a track whose forced release is omitted?
    // Even better: test both Pattern export (which releases at 768) and raw sanitizer counts!
    let song = build_song_data(&img);
    let report = export_midi_detailed(&song, "Dirty", &MidiExportOptions::daw());
    let smf = parse_smf(&report.bytes);
    assert_daw_clean(&smf, "Dirty");

    assert_eq!(report.orphan_offs_dropped, 1);
    assert!(report.overlaps_resolved >= 2);

    // Note 60 at tick 10 took velocity 112, and zero-length note 64 at tick 120 ended at tick 121!
    let piano = &smf.tracks[1];
    assert!(piano.events.iter().any(|e| matches!(
        e.item,
        SmfItem::NoteOn { key: 60, vel: 112, .. } if e.tick == 10
    )));
    assert!(piano.events.iter().any(|e| matches!(
        e.item,
        SmfItem::NoteOff { key: 64, .. } if e.tick == 121
    )));
    // Sustain pedal released at end of track
    assert!(matches!(
        piano.events.last().map(|e| &e.item),
        Some(SmfItem::ControlChange { ctrl: 64, val: 0, .. })
    ));
}

#[test]
fn melodic_ch10_is_relocated_and_six_ports_keep_ff21_prefixes() {
    let mut img = empty_song();
    // Track 1 on Port A, Ch 10 (1-based) labeled "Trumpet"
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Trumpet");
        tr.header[3] = 10; // Port 0, Ch 10 (0-based 9)
        tr.events = vec![
            Event::new(9, 60, TICK_ORIGIN, 90, 9, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 96, 0, 9, 0x10),
        ];
    }
    // Track 2 on Port C (2), Ch 1 labeled "Bass"
    let s2 = track_slot(1, 1);
    img.create_track(s2);
    {
        let tr = img.track_mut(s2).unwrap();
        tr.set_name("Bass");
        tr.header[3] = (2 << 5) | 1; // Port 2 (C), Ch 1 (0-based 0)
        tr.events = vec![
            Event::new(9, 40, TICK_ORIGIN, 95, 0, 0x10),
            Event::new(8, 40, TICK_ORIGIN + 96, 0, 0, 0x10),
        ];
    }
    arrange(&mut img, 0, 0, 1);
    arrange(&mut img, 768, 0, 0);

    let song = build_song_data(&img);
    let smf = parse_smf(&export_daw_midi(&song, "Ports"));
    assert_daw_clean(&smf, "Ports");

    // Port A Trumpet relocated off Ch 10 (9) onto free Ch 1 (0) with PC 56 (Trumpet)!
    let tpt = smf
        .tracks
        .iter()
        .find(|t| t.port == 0 && t.name == "Trumpet")
        .expect("Trumpet track");
    assert_eq!(tpt.channel_prefix, Some(0));
    assert!(tpt.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ProgramChange { ch: 0, prog: 56 }
    )));

    // Port C Bass keeps Port 2 (FF 21 01 02) and Ch 1 (0) with PC 33!
    let bass = smf
        .tracks
        .iter()
        .find(|t| t.port == 2 && t.name == "Bass")
        .expect("Port C Bass track");
    assert_eq!(bass.channel_prefix, Some(0));
    assert!(bass.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ProgramChange { ch: 0, prog: 33 }
    )));
}

#[test]
fn custom_map_overrides_channels_programs_and_only_writes_modified_mix() {
    let img = load_fixture("DEADNITE.SON");
    let song = build_song_data(&img);
    let mut cfg: ChannelConfig = song.channel_config.clone();
    cfg.programs[0] = 34; // Electric Bass (pick)
    cfg.volumes[0] = 85;  // Modified from default 100
    cfg.pans[0] = 40;     // Modified from default 64

    let mut opts = MidiExportOptions::daw();
    opts.custom_map = Some((cfg, vec![0]));
    let smf = parse_smf(&export_midi_with_options(&song, "Custom", &opts));
    assert_daw_clean(&smf, "Custom");

    let ch0 = smf.tracks.iter().find(|t| t.channel_prefix == Some(0)).unwrap();
    assert_eq!(ch0.instrument.as_deref(), Some("Electric Bass (pick)"));
    assert!(ch0.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ProgramChange { ch: 0, prog: 34 } if e.tick == 0
    )));
    assert!(ch0.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ControlChange { ch: 0, ctrl: 7, val: 85 } if e.tick == 0
    )));
    assert!(ch0.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ControlChange { ch: 0, ctrl: 10, val: 40 } if e.tick == 0
    )));

    // Unmodified channel 1 should NOT get default CC7=100 / CC10=64 stamped onto it
    let ch1 = smf.tracks.iter().find(|t| t.channel_prefix == Some(1)).unwrap();
    assert!(!ch1.events.iter().any(|e| matches!(
        e.item,
        SmfItem::ControlChange { ctrl: 7 | 10, .. }
    )));
}

#[test]
fn overlapping_notes_at_different_ticks_preserve_second_note_full_duration() {
    let mut img = empty_song();
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Piano");
        tr.header[3] = 1;
        tr.events = vec![
            Event::new(9, 60, TICK_ORIGIN, 90, 0, 0x10),
            Event::new(9, 60, TICK_ORIGIN + 50, 100, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 100, 0, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 150, 0, 0, 0x10),
        ];
    }
    arrange(&mut img, 0, 0, 1);
    arrange(&mut img, 384, 0, 0);

    let song = build_song_data(&img);
    let smf = parse_smf(&export_daw_midi(&song, "Overlap"));
    assert_daw_clean(&smf, "Overlap");

    let piano = &smf.tracks[1];
    let notes: Vec<(u32, &'static str, u8)> = piano
        .events
        .iter()
        .filter_map(|e| match e.item {
            SmfItem::NoteOn { key: 60, vel, .. } => Some((e.tick, "on", vel)),
            SmfItem::NoteOff { key: 60, .. } => Some((e.tick, "off", 0)),
            _ => None,
        })
        .collect();
    // Second note retriggered cleanly at 50 and kept its true release at 150 (NOT chopped at 100!)
    assert_eq!(
        notes,
        vec![
            (0, "on", 90),
            (50, "off", 0),
            (50, "on", 100),
            (150, "off", 0),
        ]
    );
}

#[test]
fn sysex_only_track_and_lead_in_sysex_respect_include_sysex_flag() {
    let mut img = empty_song();
    // Track 1: note-less SysEx dump track (including lead-in SysEx)
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Dump");
        tr.header[3] = 1;
        let mut lead_sx = Event::new(0xF, 0x7E, TICK_ORIGIN - 24, 0, 0, 0x10);
        lead_sx.ext.push(Event::pack_ext([0x7F, 0x06, 0x01, 0xF7, 0, 0], 4));
        let mut main_sx = Event::new(0xF, 0x7D, TICK_ORIGIN + 24, 1, 0, 0x10);
        main_sx.ext.push(Event::pack_ext([0x02, 0x03, 0xF7, 0, 0, 0], 3));
        tr.events = vec![lead_sx, main_sx];
    }
    // Track 2: actual notes on Ch 2
    let s2 = track_slot(1, 1);
    img.create_track(s2);
    {
        let tr = img.track_mut(s2).unwrap();
        tr.set_name("Bass");
        tr.header[3] = 2;
        tr.events = vec![
            Event::new(9, 40, TICK_ORIGIN, 95, 1, 0x10),
            Event::new(8, 40, TICK_ORIGIN + 96, 0, 1, 0x10),
        ];
    }
    arrange(&mut img, 0, 0, 1);
    arrange(&mut img, 384, 0, 0);

    let song = build_song_data(&img);

    // Default DAW export omits SysEx entirely (conductor + Bass only)
    let daw_smf = parse_smf(&export_daw_midi(&song, "NoSysEx"));
    assert_daw_clean(&daw_smf, "NoSysEx");
    assert_eq!(daw_smf.tracks.len(), 2);

    // Enabling include_sysex puts note-less SysEx on a dedicated "SysEx Setup" track with no FF 20 prefix
    let mut opts = MidiExportOptions::daw();
    opts.include_sysex = true;
    let sx_smf = parse_smf(&export_midi_with_options(&song, "WithSysEx", &opts));
    assert_daw_clean(&sx_smf, "WithSysEx");
    let sx_track = sx_smf
        .tracks
        .iter()
        .find(|t| t.name == "SysEx Setup")
        .expect("dedicated SysEx Setup track");
    assert_eq!(sx_track.channel_prefix, None);
    let sysex_ticks: Vec<u32> = sx_track
        .events
        .iter()
        .filter_map(|e| matches!(e.item, SmfItem::SysEx { .. }).then_some(e.tick))
        .collect();
    assert_eq!(sysex_ticks, vec![0, 24]);
}

#[test]
fn looping_lyrics_and_rmg_export_while_mixer_faders_are_excluded() {
    let mut img = empty_song();
    // Configure RMG slot 0 (ch 0) as CC 11 Expression on ch 2 (0-based 1)
    {
        let mut cfg = son_parser::rmg::RmgConfig::from_image(&img).unwrap();
        cfg.banks[0].templates[0] = son_parser::rmg::RmgTemplate::control_change(1, 11);
        assert!(cfg.write_to_image(&mut img));
    }
    let s1 = track_slot(1, 0);
    img.create_track(s1);
    {
        let tr = img.track_mut(s1).unwrap();
        tr.set_name("Vocal");
        tr.header[3] = 2; // ch 2
        let mut lyric = Event::new(7, 0x3D, TICK_ORIGIN, 0, 0, 0x10);
        lyric.ext.push(Event::pack_ext([0x40, 0x4C, 0, 0, 0, 0], 6));
        lyric.ext.push(Event::pack_ext([b'l', b'a', 0, 0, 0, 0], 2));
        tr.events = vec![
            lyric,
            Event::new(9, 64, TICK_ORIGIN, 90, 1, 0x10),
            Event::new(8, 64, TICK_ORIGIN + 96, 0, 1, 0x10),
            // RMG fader P_USER 5 -> CC 11 val 77 on ch 2
            Event::new(7, 5, TICK_ORIGIN + 48, 77, 0, 0x10),
            // Proprietary MIDI Mixer event (status 6) -> must NOT leak as pitch bend!
            Event::new(6, 1, TICK_ORIGIN + 60, 50, 0, 0x10),
            Event::new(4, 0, TICK_ORIGIN + 192, 0, 0, 0),
        ];
    }
    arrange(&mut img, 0, 0, 1);
    arrange(&mut img, 384, 0, 0);

    let song = build_song_data(&img);
    let smf = parse_smf(&export_daw_midi(&song, "LyricsRmg"));
    assert_daw_clean(&smf, "LyricsRmg");

    let vocal = &smf.tracks[1];
    let lyric_ticks: Vec<(u32, String)> = vocal
        .events
        .iter()
        .filter_map(|e| match &e.item {
            SmfItem::Meta { meta_type: 0x05, data } => {
                Some((e.tick, String::from_utf8_lossy(data).to_string()))
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        lyric_ticks,
        vec![(0, "la".to_string()), (192, "la".to_string())]
    );

    let expr_ticks: Vec<(u32, u8)> = vocal
        .events
        .iter()
        .filter_map(|e| match e.item {
            SmfItem::ControlChange { ch: 1, ctrl: 11, val } => Some((e.tick, val)),
            _ => None,
        })
        .collect();
    assert_eq!(expr_ticks, vec![(48, 77), (240, 77)]);
    assert!(!vocal
        .events
        .iter()
        .any(|e| matches!(e.item, SmfItem::PitchWheel { .. })));
}

#[test]
fn son_to_midi_cli_converts_fixtures_with_flags_cleanly() {
    let bin = env!("CARGO_BIN_EXE_son_to_midi");
    let tmp = std::env::temp_dir().join(format!("son_to_midi_cli_test_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();

    let out_file = tmp.join("deadnite_custom.mid");
    let output = Command::new(bin)
        .args([
            "-v",
            "-f",
            "-o",
            out_file.to_str().unwrap(),
            fixture_path("DEADNITE.SON").to_str().unwrap(),
        ])
        .output()
        .expect("run son_to_midi");
    assert!(
        output.status.success(),
        "son_to_midi failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let midi_bytes = std::fs::read(&out_file).unwrap();
    assert_daw_clean(&parse_smf(&midi_bytes), "CLI DEADNITE");

    // Also test --layout slot --no-gm --pattern 1
    let out_slot = tmp.join("alexa_p1_slot.mid");
    let output2 = Command::new(bin)
        .args([
            "--layout",
            "slot",
            "--no-gm",
            "--pattern",
            "1",
            "-f",
            "-o",
            out_slot.to_str().unwrap(),
            fixture_path("ALEXA'S.SON").to_str().unwrap(),
        ])
        .output()
        .expect("run son_to_midi --layout slot");
    assert!(output2.status.success());
    let slot_smf = parse_smf(&std::fs::read(&out_slot).unwrap());
    assert_daw_clean(&slot_smf, "CLI ALEXA P1 slot");
    assert_eq!(slot_smf.ppqn, 384);

    let _ = std::fs::remove_dir_all(&tmp);
}
