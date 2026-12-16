//! Standard MIDI File (SMF Type 1) writer.
//!
//! Exports a SongData to a complete .mid file with:
//!   Track 0 = conductor (tempo map, time sig, song name)
//!   Tracks 1..N = MIDI data per Notator track (preserving track names)

use crate::image::{Event, SonImage, TrackBlock, PATTERN_COUNT, TICK_ORIGIN, TRACKS_PER_PATTERN, track_slot};
use crate::types::*;

mod daw;
pub use daw::{
    export_daw_midi, export_midi_detailed, export_midi_with_options, ExportReport, ExportScope,
    ExportedTrackSummary, MidiExportOptions, TrackLayout,
};

/// Time-signature denominator code (`header[0x1E]`) -> SMF power-of-2 byte
/// (`DAT_00047628`, 12 entries).
const DENOM_TO_SMF_POW2: [u8; 12] = [2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7];

/// Control-byte (`0x00..=0x1F`) -> Atari ST extended character lookup (`DAT_0004478c`).
const TEXT_CTRL_REMAP: [u8; 32] = [
    0x00, 0x01, 0x02, 0x03, 0x04, 0x81, 0x84, 0x8E,
    0x08, 0x86, 0x0A, 0x0B, 0xB3, 0x91, 0x8F, 0xB2,
    0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17,
    0x18, 0x19, 0x94, 0x80, 0x99, 0x9A, 0x9E, 0x92,
];

/// Export one pattern to Standard MIDI File bytes matching Notator SL 3.21's
/// `File -> Save MIDI File` (`C:0x3fa64` -> `C:0x3fbd2`) byte-for-byte.
///
/// Key 3.21 behaviors:
/// - Scans **only** the 16 tracks (`0..16`) of `pattern`, including tracks with
///   at least one event (matching `C:0x2fb96`). Returns `None` if all 16 are empty.
/// - Writes **SMF Format 0** (`ntrks = 1`, no conductor track) when exactly 1
///   track has events, or **SMF Format 1** (`ntrks = count + 1`, with the exact
///   19-byte conductor track) when `>= 2` tracks have events.
/// - Uses `384` PPQN when 1/1536 mode (`params[0x32F] != 0`) is enabled, else `192`.
/// - Emits raw, unbaked track events with `FF 20 01 <ch-1>` (when `(hdr[3] & 0x1F) != 0`)
///   and `FF 01 08 <raw 8-byte name>` at tick 0, plus in-track `0x70` Tempo (`d1=1`),
///   Text (`d1=0x3C`), Lyric (`d1=0x3D`), and SysEx (`0xF0`).
pub fn export_pattern_to_midi_321(img: &SonImage, pattern: u16) -> Option<Vec<u8>> {
    if pattern >= PATTERN_COUNT {
        return None;
    }
    let base = track_slot(pattern, 0);
    let non_empty: Vec<&TrackBlock> = (0..TRACKS_PER_PATTERN)
        .filter_map(|i| img.track(base + i))
        .filter(|t| !t.events.is_empty() || !t.leading_ext.is_empty())
        .collect();
    if non_empty.is_empty() {
        return None;
    }

    let format: u16 = if non_empty.len() == 1 { 0 } else { 1 };
    let ppqn: u16 = if img.param_u8(0x32F) != 0 { 384 } else { 192 };

    let mut chunks: Vec<Vec<u8>> = Vec::with_capacity(non_empty.len() + 1);
    if format == 1 {
        chunks.push(build_conductor_track_321(img));
    }
    for track in &non_empty {
        chunks.push(build_midi_track_321(track));
    }

    Some(build_smf_file_with_format(format, ppqn, &chunks))
}

/// Build the exact 19-byte Format 1 conductor track written by `C:0x3fc46..0x3fcdc`.
fn build_conductor_track_321(img: &SonImage) -> Vec<u8> {
    let nn = img.param_u16(0x1C) as u8;
    let denom_code = img.param_u16(0x1E) as usize;
    let dd = DENOM_TO_SMF_POW2.get(denom_code).copied().unwrap_or(2);

    let tempo_l = img.param_u32(0x3F0) as i32;
    let t10 = tempo_l / 1000;
    let us: u32 = if t10 > 0 {
        (600_000_000i32 / t10) as u32
    } else {
        500_000
    };

    let data = vec![
        0x00, 0xFF, 0x58, 0x04, nn, dd, 0x18, 0x08,
        0x00, 0xFF, 0x51, 0x03,
        ((us >> 16) & 0xFF) as u8,
        ((us >> 8) & 0xFF) as u8,
        (us & 0xFF) as u8,
        0x00, 0xFF, 0x2F, 0x00,
    ];
    wrap_track_chunk(&data)
}

/// Decode a `0x70 d1=0x3C/0x3D` text/lyric event the exact way `C:0x27ed4`
/// (`C:0x21782` + `C:0x27e40`) does for MIDI export (`C:0x3fede..0x3ff5a`).
fn decode_text_321(ev: &Event) -> Vec<u8> {
    if ev.ext.len() < 2 {
        return Vec::new();
    }
    let mut raw = Vec::new();
    for i in 1..ev.ext.len() {
        if raw.len() >= 0x50 {
            break;
        }
        let (payload, count) = ev.ext_payload(i);
        let cnt = if count == 0 { 1 } else { count as usize };
        raw.extend_from_slice(&payload[..cnt.min(6)]);
    }
    if raw.is_empty() {
        return Vec::new();
    }
    // C:0x27e40: expand 0x0A escapes (dropping trailing 0x0A at end-of-text)
    // and map 0x00..=0x1F through TEXT_CTRL_REMAP.
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0usize;
    while i < raw.len() {
        let mut b = raw[i];
        i += 1;
        if b == 0x0A {
            if i < raw.len() {
                b = 0x80 | raw[i];
                i += 1;
            } else {
                break;
            }
        }
        if b <= 0x1F {
            b = TEXT_CTRL_REMAP[b as usize];
        }
        out.push(b);
    }
    out.truncate(0x7F);
    out
}

/// Build one raw track `MTrk` matching `C:0x3fce0..0x3ff88`.
fn build_midi_track_321(track: &TrackBlock) -> Vec<u8> {
    let mut data = Vec::new();

    // MIDI Channel Prefix (FF 20 01 <ch-1>) when (hdr[3] & 0x1F) != 0.
    let ch_field = track.header[0x03] & 0x1F;
    if ch_field != 0 {
        data.extend_from_slice(&[0x00, 0xFF, 0x20, 0x01, ch_field - 1]);
    }
    // Raw 8-byte track name as Meta 0x01 Text Event (FF 01 08 <8 bytes>).
    data.extend_from_slice(&[0x00, 0xFF, 0x01, 0x08]);
    data.extend_from_slice(&track.header[0x16..0x1E]);

    let mut prev_tick: u32 = 0;
    let emit_delta = |data: &mut Vec<u8>, prev: &mut u32, raw_pos: u32| {
        let out_tick = raw_pos.saturating_sub(TICK_ORIGIN);
        let delta = out_tick.saturating_sub(*prev);
        *prev = out_tick;
        data.extend_from_slice(&vlq(delta));
    };

    for ev in &track.events {
        let st = ev.status();
        if st >= 8 {
            emit_delta(&mut data, &mut prev_tick, ev.position());
            if st == 0xF {
                // SysEx F0 <vlq(3 + extra)> d1 d2 <extra & 0x7F> F7.
                let mut extra = Vec::new();
                for i in 0..ev.ext.len() {
                    let (payload, count) = ev.ext_payload(i);
                    let cnt = if count == 0 { 1 } else { count as usize };
                    for &b in &payload[..cnt.min(6)] {
                        extra.push(b & 0x7F);
                    }
                }
                data.push(0xF0);
                data.extend_from_slice(&vlq((3 + extra.len()) as u32));
                data.push(ev.data1());
                data.push(ev.data2());
                data.extend_from_slice(&extra);
                data.push(0xF7);
            } else {
                data.push((st << 4) | ev.channel());
                data.push(ev.data1());
                if st != 0xC && st != 0xD {
                    data.push(ev.data2());
                }
            }
        } else if st == 7 {
            match ev.data1() {
                1 => {
                    // Tempo event (C:0x3fe7a..0x3feda).
                    let fine_from_ext = ev.ext.first().map(|r| {
                        let w = i16::from_be_bytes([r[4], r[5]]) as i32;
                        w * 100 + ev.data2() as i32
                    }).unwrap_or(0);
                    let fine = if fine_from_ext > 0 {
                        fine_from_ext
                    } else {
                        let bpm = (((ev.channel() & 8) << 4) | (ev.data2() & 0x7F)) as i32;
                        bpm * 10_000
                    };
                    let t10 = fine / 1000;
                    if t10 > 0 {
                        let us = (600_000_000i32 / t10) as u32;
                        emit_delta(&mut data, &mut prev_tick, ev.position());
                        data.extend_from_slice(&[
                            0xFF,
                            0x51,
                            0x03,
                            ((us >> 16) & 0xFF) as u8,
                            ((us >> 8) & 0xFF) as u8,
                            (us & 0xFF) as u8,
                        ]);
                    }
                }
                0x3C | 0x3D => {
                    // Text (FF 01) or Lyric (FF 05) (C:0x3fede..0x3ff5a).
                    let text = decode_text_321(ev);
                    if !text.is_empty() {
                        emit_delta(&mut data, &mut prev_tick, ev.position());
                        let meta = if ev.data1() == 0x3D { 0x05 } else { 0x01 };
                        data.extend_from_slice(&[0xFF, meta, text.len() as u8]);
                        data.extend_from_slice(&text);
                    }
                }
                _ => {}
            }
        }
    }

    data.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);
    wrap_track_chunk(&data)
}

/// Build an SMF file with an explicit format word (0 or 1).
fn build_smf_file_with_format(format: u16, ticks_per_beat: u16, tracks: &[Vec<u8>]) -> Vec<u8> {
    let num_tracks = tracks.len() as u16;
    let total_size: usize = 14 + tracks.iter().map(|t| t.len()).sum::<usize>();
    let mut output = Vec::with_capacity(total_size);

    output.extend_from_slice(b"MThd");
    output.extend_from_slice(&[0x00, 0x00, 0x00, 0x06]);
    output.extend_from_slice(&format.to_be_bytes());
    output.extend_from_slice(&num_tracks.to_be_bytes());
    output.extend_from_slice(&ticks_per_beat.to_be_bytes());

    for track in tracks {
        output.extend_from_slice(track);
    }
    output
}

/// Export a SongData to Standard MIDI File bytes.
pub fn export_song_to_midi(song: &SongData, song_name: &str) -> Vec<u8> {
    export_smf(song, song_name, None)
}

/// Apply the player's source-indexed General MIDI routing and mixer settings
/// to the exported performance only. The .SON and its playback view are immutable.
pub fn export_mapped_song_to_midi(
    song: &SongData,
    song_name: &str,
    config: &ChannelConfig,
    program_overrides: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let len = config.channels.len();
    if !matches!(len, 16 | MIDI_SOURCES)
        || [&config.programs, &config.volumes, &config.pans].iter().any(|v| v.len() != len)
        || config.channels.iter().any(|&ch| ch >= 16)
        || program_overrides.iter().any(|&source| usize::from(source) >= len)
    {
        return Err("Expected 16 or 96 MIDI sources with destinations from 0 to 15");
    }
    let mut pinned = [false; MIDI_SOURCES];
    for &source in program_overrides {
        pinned[source as usize] = true;
    }
    Ok(export_smf(song, song_name, Some((config, pinned))))
}

fn export_smf(song: &SongData, song_name: &str, map: Option<(&ChannelConfig, [bool; MIDI_SOURCES])>) -> Vec<u8> {
    let mut flat_tracks = flatten_arrangement(song);
    let pattern = song.arrangement.is_empty().then_some(song.active_pattern_index);
    let mut track_chunks = vec![build_conductor_track(song, song_name, pattern)];
    if let Some((config, pinned)) = map {
        track_chunks.extend(apply_gm_map(&mut flat_tracks, config, &pinned));
    }

    // Data tracks — grouped by Notator track (track_index + name)
    for flat_track in &flat_tracks {
        if flat_track.events.is_empty() {
            continue;
        }
        track_chunks.push(build_midi_track(
            &flat_track.events,
            flat_track.channel,
            flat_track.port,
            &flat_track.name,
            map.is_none().then_some(&song.channel_config),
        ));
    }

    build_smf_file(song.ticks_per_beat * song.file_tick_scale.max(1) as u16, &track_chunks)
}

/// Put setup before the performance tracks, once per sounding destination.
/// If multiple drum sources share channel 10, the first one heard provides
/// its mix. An unused source on channel 10 must not reset the kit's volume.
fn apply_gm_map(
    tracks: &mut [FlatTrack],
    config: &ChannelConfig,
    pinned: &[bool; MIDI_SOURCES],
) -> Vec<Vec<u8>> {
    let mut ports = [[None; 16]; 6];
    for track in tracks {
        track.events.retain_mut(|flat| {
            let source = config.source(track.port, flat.channel);
            let dest = config.channels[source];
            // Pin the entire patch, including both bank-select bytes. As in
            // playback, keep other controller automation and unpinned banks.
            if pinned[source] && matches!(
                &flat.event,
                TrackEvent::ProgramChange(_) |
                TrackEvent::ControlChange(ControlChangeEvent { controller: 0 | 32, .. })
            ) {
                return false;
            }
            if matches!(flat.event, TrackEvent::NoteOn(_)) {
                let first = &mut ports[track.port as usize][dest as usize];
                if first.is_none_or(|(tick, _)| flat.abs_tick < tick) {
                    *first = Some((flat.abs_tick, source));
                }
            }
            flat.channel = dest;
            true
        });
    }
    ports.into_iter().enumerate().filter_map(|(port, first_note)| {
        if first_note.iter().all(Option::is_none) {
            return None;
        }
        let name = if port == 0 {
            "GM setup".to_string()
        } else {
            format!("GM setup {}", (b'A' + port as u8) as char)
        };
        let mut data = midi_track_name(&name);
        output_port(&mut data, port as u8);
        for (dest, first) in first_note.into_iter().enumerate() {
            let Some((_, src)) = first else { continue };
            let ch = dest as u8;
            // GM percussion uses the note number to choose the sound. A source
            // drum machine's program number is not a melodic GM patch.
            if ch != 9 {
                data.extend_from_slice(&[0, 0xC0 | ch, config.programs[src].min(127)]);
            }
            data.extend_from_slice(&[0, 0xB0 | ch, 7, config.volumes[src].min(127)]);
            data.extend_from_slice(&[0, 0xB0 | ch, 10, config.pans[src].min(127)]);
        }
        data.extend_from_slice(&[0, 0xFF, 0x2F, 0]);
        Some(wrap_track_chunk(&data))
    }).collect()
}

/// Export one track as it plays in its pattern (track parameters, loop and
/// ghost resolved) to a Standard MIDI File. None when the track plays
/// nothing.
pub fn export_track_to_midi(song: &SongData, pattern: usize, slot: u16, song_name: &str) -> Option<Vec<u8>> {
    let played = crate::play::pattern_tracks(song, pattern).into_iter().find(|t| t.slot == slot)?;
    if played.events.is_empty() {
        return None;
    }
    let name = if played.name.trim().is_empty() { format!("Ch {}", (played.channel & 15) + 1) } else { played.name.clone() };
    let channel = played.channel & 0x0F;
    let port = played.port;
    let events: Vec<FlatEvent> = flat_events(played, 0).collect();
    if events.is_empty() {
        return None;
    }
    let chunks = vec![
        build_conductor_track(song, song_name, Some(pattern)),
        build_midi_track(&events, channel, port, &name, Some(&song.channel_config)),
    ];
    Some(build_smf_file(song.ticks_per_beat * song.file_tick_scale.max(1) as u16, &chunks))
}

/// Keep simultaneous events in playback order for a device-oriented SMF.
/// Include the original channels, patches and full setup packets. Omit
/// synthetic initialization, click, handshake waits and mixer commands.
/// A pattern plays once. An open arrangement ends at its last finite row.
pub fn export_ports_to_midi(song: &SongData, name: &str, pattern: Option<usize>) -> Option<Vec<u8>> {
    if let Some(index) = pattern {
        if index == 0 || index >= song.patterns.len() {
            return None;
        }
    }
    let mut ports: [Vec<FlatEvent>; 6] = Default::default();
    visit_tracks(song, pattern, |played, base| {
        ports[played.port as usize].extend(flat_events(played, base));
    });
    let mut chunks = vec![build_conductor_track(song, name, pattern)];
    for (port, mut lane) in ports.into_iter().enumerate() {
        if lane.is_empty() {
            continue;
        }
        // The chain that reaches a stop marker releases keys first.
        lane.sort_by_key(|e| {
            let last = pattern.is_none() && song.stop_file_tick == Some(e.abs_tick as i32 - pickup_ticks(song) as i32)
                && e.chain >= 0 && song.stop_mask & (1 << e.chain) == 0;
            (e.abs_tick, last)
        });
        let label = format!("Port {}", (b'A' + port as u8) as char);
        chunks.push(build_midi_track(&lane, 0, port as u8, &label, None));
    }
    (chunks.len() > 1).then(|| {
        build_smf_file(song.ticks_per_beat * song.file_tick_scale.max(1) as u16, &chunks)
    })
}

struct FlatTrack {
    name: String,
    port: u8,
    channel: u8,
    events: Vec<FlatEvent>,
}

// SMF delta times are unsigned. Move an arrangement with a pickup
// forward by its complete START lead-in, including the conductor track.
fn pickup_ticks(song: &SongData) -> u32 {
    (-song.start_file_tick).max(0) as u32
}

/// Follow row, bank and slot order. Preserve ties at row boundaries.
fn visit_tracks(
    song: &SongData,
    pattern: Option<usize>,
    mut visit: impl FnMut(crate::play::PlayTrack, u32),
) {
    if let Some(index) = pattern {
        for played in crate::play::pattern_tracks(song, index) {
            visit(played, 0);
        }
        return;
    }
    for (i, entry) in song.arrangement.iter().enumerate() {
        for played in crate::play::row_tracks(song, i) {
            visit(played, (entry.file_tick_position + pickup_ticks(song) as i32).max(0) as u32);
        }
    }
}

/// Group the studio export by source slot in order of first appearance.
fn flatten_arrangement(song: &SongData) -> Vec<FlatTrack> {
    let mut tracks = Vec::new();
    let mut slots = std::collections::HashMap::new();
    let pattern = song.arrangement.is_empty().then_some(song.active_pattern_index);
    visit_tracks(song, pattern, |played, base| {
        let index = *slots.entry(played.slot).or_insert_with(|| {
            let channel = played.channel & 15;
            let name = if played.name.trim().is_empty() {
                format!("Ch {}", channel + 1)
            } else {
                played.name.clone()
            };
            tracks.push(FlatTrack { name, channel, port: played.port, events: Vec::new() });
            tracks.len() - 1
        });
        tracks[index].events.extend(flat_events(played, base));
    });
    tracks.retain(|track| !track.events.is_empty());
    for track in &mut tracks {
        track.events.sort_by_key(|e| e.abs_tick);
    }
    tracks
}

struct FlatEvent {
    abs_tick: u32,
    chain: i8,
    channel: u8,
    event: TrackEvent,
}

fn flat_events(played: crate::play::PlayTrack, base: u32) -> impl Iterator<Item = FlatEvent> {
    played.events.into_iter().enumerate().filter_map(move |(i, event)| {
        let abs_tick = base + played.file_ticks.get(i).copied().unwrap_or_else(|| event.tick());
        let (channel, event) = match event {
            TrackEvent::Hardware(HardwareEvent { tick, message: HardwareMessage::Rmg { bytes } }) => {
                TrackEvent::from_template(tick, &bytes)?
            }
            // The mixer uses pitch-wheel bytes for proprietary fader
            // commands. Replaying those on a synthesizer bends notes.
            TrackEvent::Hardware(_) => return None,
            event => (played.event_channels.get(i).copied().unwrap_or(played.channel) & 15, event),
        };
        Some(FlatEvent { abs_tick, channel, event, chain: played.chain })
    })
}

/// Port A is the SMF default. Keep existing single-port files compatible.
fn output_port(data: &mut Vec<u8>, port: u8) {
    if port != 0 {
        data.extend_from_slice(&[0, 0xff, 0x21, 1, port]);
    }
}

/// Build the conductor track (Track 0) with tempo map and time signature.
fn build_conductor_track(song: &SongData, song_name: &str, pattern: Option<usize>) -> Vec<u8> {
    let scale = song.file_tick_scale.max(1) as u32;
    let mut events: Vec<(u32, Vec<u8>)> = Vec::new(); // (abs_tick, event_data)

    // Song name meta-event (FF 03) at tick 0
    let name_bytes = song_name.as_bytes();
    let mut name_event = vec![0xFF, 0x03];
    name_event.extend_from_slice(&vlq(name_bytes.len() as u32));
    name_event.extend_from_slice(name_bytes);
    events.push((0, name_event));

    let pickup = if pattern.is_none() { pickup_ticks(song) } else { 0 };
    // Time signature meta-events (FF 58 04), one per signature change.
    for sig in &song.signatures {
        // dd is the power of two of the denominator; triplet-based beat
        // lengths have none and are written as the next finer one.
        let dd = (sig.denominator.max(1) as f32).log2().ceil() as u8;
        let tick = if sig.tick == 0 { 0 } else { sig.tick * scale + pickup };
        events.push((tick, vec![0xFF, 0x58, 0x04, sig.numerator.min(255) as u8, dd, 24, 8]));
    }

    // A single-track export is local to its pattern. Its timing is
    // independent of any other rows the arrangement happens to include.
    let local = pattern.map(|p| crate::play::pattern_tempo_map(song, p));
    let map = local.as_ref().unwrap_or(&song.tempo_map);
    let mut tempo = |tick: u32, bpm: f64| {
        let bpm = if bpm > 0.0 { bpm } else { 120.0 };
        let us = ((60_000_000.0 / bpm).round() as u32).to_be_bytes();
        events.push((tick, vec![0xFF, 0x51, 0x03, us[1], us[2], us[3]]));
    };
    if map.is_empty() {
        tempo(0, song.tempo);
    } else {
        for tc in map {
            tempo((tc.file_tick + pickup as i32).max(0) as u32, tc.bpm);
        }
    }

    // Sort by tick
    events.sort_by_key(|(tick, _)| *tick);

    // Build track data with delta times
    let mut data = Vec::new();
    let mut last_tick: u32 = 0;
    for (tick, event_data) in &events {
        let tick = *tick;
        let delta = tick.saturating_sub(last_tick);
        last_tick = tick;
        data.extend_from_slice(&vlq(delta));
        data.extend_from_slice(event_data);
    }

    // End of track
    data.extend_from_slice(&vlq(0));
    data.extend_from_slice(&[0xFF, 0x2F, 0x00]);

    wrap_track_chunk(&data)
}

fn midi_track_name(track_name: &str) -> Vec<u8> {
    let mut data = vec![0, 0xFF, 0x03];
    let name_bytes = track_name.as_bytes();
    data.extend_from_slice(&vlq(name_bytes.len() as u32));
    data.extend_from_slice(name_bytes);
    data
}

/// Build a MIDI data track. Ordinary exports retain their original per-track
/// setup and fixed channel. GM exports already have a shared setup track.
fn build_midi_track(
    events: &[FlatEvent],
    channel: u8,
    port: u8,
    track_name: &str,
    defaults: Option<&ChannelConfig>,
) -> Vec<u8> {
    let mut data = midi_track_name(track_name);
    output_port(&mut data, port);
    if let Some(config) = defaults {
        let idx = config.source(port, channel);
        if let Some(&program) = config.programs.get(idx).filter(|&&p| p > 0) {
            data.extend_from_slice(&[0, 0xC0 | channel, program & 0x7F]);
        }
        if let Some(&volume) = config.volumes.get(idx).filter(|&&v| v > 0) {
            data.extend_from_slice(&[0, 0xB0 | channel, 7, volume & 0x7F]);
        }
        if let Some(&pan) = config.pans.get(idx).filter(|&&p| p > 0) {
            data.extend_from_slice(&[0, 0xB0 | channel, 10, pan & 0x7F]);
        }
    }

    // Events with delta times
    let mut last_tick: u32 = 0;
    for flat in events {
        let ch = flat.channel;
        let delta = flat.abs_tick.saturating_sub(last_tick);
        last_tick = flat.abs_tick;

        match &flat.event {
            TrackEvent::NoteOn(e) => {
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0x90 | ch, e.note & 0x7F, e.velocity & 0x7F]);
            }
            TrackEvent::NoteOff(e) => {
                data.extend_from_slice(&vlq(delta));
                let status = if e.via_note_on { 0x90 } else { 0x80 };
                data.extend_from_slice(&[status | ch, e.note & 0x7F, e.velocity & 0x7F]);
            }
            TrackEvent::Aftertouch(e) => {
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0xA0 | ch, e.note & 0x7F, e.pressure & 0x7F]);
            }
            TrackEvent::ControlChange(e) => {
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0xB0 | ch, e.controller & 0x7F, e.value & 0x7F]);
            }
            TrackEvent::ProgramChange(e) => {
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0xC0 | ch, e.program & 0x7F]);
            }
            TrackEvent::ChannelPressure(e) => {
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0xD0 | ch, e.pressure & 0x7F]);
            }
            TrackEvent::PitchWheel(e) => {
                let midi_val = (e.value as i32 + 8192).clamp(0, 16383) as u16;
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[
                    0xE0 | ch,
                    (midi_val & 0x7F) as u8,
                    ((midi_val >> 7) & 0x7F) as u8,
                ]);
            }
            TrackEvent::Hardware(_) => unreachable!(),
            TrackEvent::SysEx(e) => {
                data.extend_from_slice(&vlq(delta));
                data.push(0xF0);
                // SysEx length (data after F0, including F7)
                let payload = if e.data.first() == Some(&0xF0) {
                    &e.data[1..]
                } else {
                    &e.data
                };
                data.extend_from_slice(&vlq(payload.len() as u32));
                data.extend_from_slice(payload);
            }
        }
    }

    // End of track
    data.extend_from_slice(&vlq(0));
    data.extend_from_slice(&[0xFF, 0x2F, 0x00]);

    wrap_track_chunk(&data)
}

/// Recover an HR-16 pattern or a single pass of a stored song, preserving
/// its trigger keys and all clock positions. No SysEx or patch selection is
/// included. Eight pad dynamics use the top of each MIDI velocity band.
pub fn export_hr16_midi(
    memory: &crate::hr16::Memory,
    is_song: bool,
    number: u8,
) -> Result<Vec<u8>, &'static str> {
    if number > 99 || memory.channel > 16 || memory.tempo < 20 {
        return Err("Invalid HR-16 export settings");
    }
    let steps = if is_song {
        &memory
            .songs
            .iter()
            .find(|s| s.number == number)
            .ok_or("HR-16 song unavailable")?
            .steps[..]
    } else {
        std::slice::from_ref(&number)
    };
    let name = if is_song { "Song" } else { "Pattern" };
    let mut data = midi_track_name(&format!("HR-16 {name} {number:02}"));
    let channel = if memory.channel == 0 {
        9
    } else {
        memory.channel - 1
    };
    let mut delay = 0;
    let mut total = 0;
    let mut tempo = 100;
    let mut last_tempo = None;
    let mut has_pattern = false;
    for &step in steps {
        if step >= 100 {
            tempo = u32::from(step - 50);
            continue;
        }
        let p = memory
            .patterns
            .iter()
            .find(|p| p.number == step)
            .ok_or("HR-16 sequence references a missing or damaged pattern")?;
        if p.clocks == 0 {
            return Err("HR-16 sequence includes a pattern without a clock length");
        }
        has_pattern = true;
        total += p.hits.len();
        if total > 200_000 {
            return Err("HR-16 MIDI exceeds 200,000 hits");
        }
        if Some(tempo) != last_tempo {
            let bpm = u64::from(memory.tempo) * u64::from(tempo);
            let micros = ((6_000_000_000 + bpm / 2) / bpm) as u32;
            data.extend(vlq(delay));
            data.extend([0xff, 0x51, 3]);
            data.extend(&micros.to_be_bytes()[1..]);
            delay = 0;
            last_tempo = Some(tempo);
        }
        if is_song {
            data.extend(vlq(delay));
            data.extend([0xff, 6, 3, b'P', b'0' + step / 10, b'0' + step % 10]);
            delay = 0;
        }
        let mut pos = 0;
        let mut hits = &p.hits[..];
        while let Some(hit) = hits.first() {
            if hit.clock < pos || hit.clock >= p.clocks {
                return Err("Invalid HR-16 timing");
            }
            delay += hit.clock - pos;
            let count = hits.iter().take_while(|h| h.clock == hit.clock).count();
            let (group, next) = hits.split_at(count);
            for h in group {
                let note = *memory
                    .triggers
                    .get(h.pad as usize)
                    .ok_or("Invalid HR-16 pad")?;
                if note > 127 || h.dynamic > 7 {
                    return Err("Invalid HR-16 hit");
                }
                data.extend(vlq(delay));
                data.extend([0x90 | channel, note, h.dynamic * 16 + 15]);
                delay = 0;
            }
            delay = 1;
            for h in group {
                data.extend(vlq(delay));
                data.extend([0x80 | channel, memory.triggers[h.pad as usize], 0]);
                delay = 0;
            }
            pos = hit.clock + 1;
            hits = next;
        }
        delay += p.clocks - pos;
    }
    if !has_pattern {
        return Err("HR-16 song is empty");
    }
    data.extend(vlq(delay));
    data.extend([0xff, 0x2f, 0]);
    Ok(build_smf_file_with_format(
        0,
        96,
        &[wrap_track_chunk(&data)],
    ))
}

/// Wrap track data in an MTrk chunk.
fn wrap_track_chunk(data: &[u8]) -> Vec<u8> {
    let mut chunk = Vec::with_capacity(8 + data.len());
    chunk.extend_from_slice(b"MTrk");
    let len = data.len() as u32;
    chunk.push(((len >> 24) & 0xFF) as u8);
    chunk.push(((len >> 16) & 0xFF) as u8);
    chunk.push(((len >> 8) & 0xFF) as u8);
    chunk.push((len & 0xFF) as u8);
    chunk.extend_from_slice(data);
    chunk
}

/// Build the complete SMF file from track chunks.
fn build_smf_file(ticks_per_beat: u16, tracks: &[Vec<u8>]) -> Vec<u8> {
    let num_tracks = tracks.len() as u16;
    let total_size: usize = 14 + tracks.iter().map(|t| t.len()).sum::<usize>();
    let mut output = Vec::with_capacity(total_size);

    // MThd header
    output.extend_from_slice(b"MThd");
    output.extend_from_slice(&[0x00, 0x00, 0x00, 0x06]); // header length
    output.extend_from_slice(&[0x00, 0x01]); // format type 1
    output.push(((num_tracks >> 8) & 0xFF) as u8);
    output.push((num_tracks & 0xFF) as u8);
    output.push(((ticks_per_beat >> 8) & 0xFF) as u8);
    output.push((ticks_per_beat & 0xFF) as u8);

    // Track chunks
    for track in tracks {
        output.extend_from_slice(track);
    }

    output
}

/// Encode a u32 value as a MIDI variable-length quantity.
fn vlq(mut value: u32) -> Vec<u8> {
    if value < 0x80 {
        return vec![value as u8];
    }
    let mut out = Vec::with_capacity(4);
    out.push((value & 0x7F) as u8);
    value >>= 7;
    while value > 0 {
        out.push(((value & 0x7F) | 0x80) as u8);
        value >>= 7;
    }
    out.reverse();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Read one data chunk and skip its track name.
    fn track_bytes(midi: &[u8], index: usize) -> &[u8] {
        let mut chunks = &midi[14..];
        for i in 0..=index {
            assert_eq!(&chunks[..4], b"MTrk");
            let size = u32::from_be_bytes(chunks[4..8].try_into().unwrap()) as usize;
            if i == index {
                let data = &chunks[8..8 + size];
                assert_eq!(&data[..3], &[0, 0xff, 3]);
                assert!(data[3] < 128);
                return &data[4 + data[3] as usize..];
            }
            chunks = &chunks[8 + size..];
        }
        unreachable!()
    }

    #[test]
    fn gm_routes_original_channels_pins_patches_and_preserves_timing() {
        let mut img = crate::file_ops::new_song();
        let slot = track_slot(1, 0);
        img.create_track(slot);
        let track = img.track_mut(slot).unwrap();
        track.header[3] = 0;
        track.events.extend([
            Event::new(0xb, 0, TICK_ORIGIN, 17, 0, 0x10),
            Event::new(0xb, 32, TICK_ORIGIN, 8, 0, 0x10),
            Event::new(0xc, 80, TICK_ORIGIN, 0, 0, 0x10),
            Event::new(0xc, 8, TICK_ORIGIN, 0, 8, 0x10),
            Event::new(9, 60, TICK_ORIGIN, 100, 0, 0x10),
            Event::new(9, 36, TICK_ORIGIN, 100, 8, 0x10),
            Event::new(9, 72, TICK_ORIGIN, 100, 9, 0x10),
            Event::new(0xb, 0, TICK_ORIGIN + 12, 42, 8, 0x10),
            Event::new(0xb, 32, TICK_ORIGIN + 18, 32, 8, 0x10),
            Event::new(0xc, 95, TICK_ORIGIN + 24, 0, 0, 0x10),
            Event::new(0xb, 0, TICK_ORIGIN + 30, 2, 9, 0x10),
            Event::new(0xb, 32, TICK_ORIGIN + 31, 7, 9, 0x10),
            Event::new(0xc, 42, TICK_ORIGIN + 36, 0, 9, 0x10),
            Event::new(0xb, 11, TICK_ORIGIN + 48, 81, 9, 0x10),
            Event::new(0xb, 64, TICK_ORIGIN + 48, 127, 0, 0x10),
            Event::new(8, 60, TICK_ORIGIN + 96, 0, 0, 0x10),
            Event::new(8, 36, TICK_ORIGIN + 96, 0, 8, 0x10),
            Event::new(8, 72, TICK_ORIGIN + 96, 0, 9, 0x10),
        ]);
        let song = crate::view::build_song_data(&img);
        let original = export_song_to_midi(&song, "Test");
        let mut mix = song.channel_config.clone();
        mix.channels.swap(8, 9);
        mix.programs[0] = 0;
        mix.volumes[0] = 0;
        mix.pans[0] = 0;
        mix.programs[9] = 41;
        mix.volumes[8] = 82;
        let midi = export_mapped_song_to_midi(&song, "Test", &mix, &[0, 8]).unwrap();
        assert_eq!(
            track_bytes(&midi, 1),
            [
                0, 0xc0, 0, 0, 0xb0, 7, 0, 0, 0xb0, 10, 0,
                0, 0xc8, 41, 0, 0xb8, 7, 100, 0, 0xb8, 10, 64,
                0, 0xb9, 7, 82, 0, 0xb9, 10, 64, 0, 0xff, 0x2f, 0,
            ]
        );
        assert_eq!(
            track_bytes(&midi, 2),
            [
                // The four suppressed setup events occupy ticks 0..=3.
                // 3.21 allows the chord on tick 3, then sends the pair
                // of controllers at 48,49 and the releases at 96,97,98.
                3, 0x90, 60, 100, 0, 0x99, 36, 100, 0, 0x98, 72, 100,
                27, 0xb8, 0, 2, 1, 0xb8, 32, 7, 5, 0xc8, 42,
                12, 0xb8, 11, 81, 1, 0xb0, 64, 127,
                47, 0x80, 60, 0, 1, 0x89, 36, 0, 1, 0x88, 72, 0,
                0, 0xff, 0x2f, 0,
            ]
        );
        assert_eq!(export_song_to_midi(&song, "Test"), original);
    }

    #[test]
    fn gm_initializes_a_shared_kit_once_from_its_first_sounding_source() {
        let mut img = crate::file_ops::new_song();
        img.track_mut(crate::image::SLOT_ARRANGE).unwrap().events.clear();
        for (track, ch, tick) in [(0, 8, 96), (1, 12, 48)] {
            let slot = track_slot(1, track);
            img.create_track(slot);
            let tr = img.track_mut(slot).unwrap();
            tr.header[3] = ch + 1;
            tr.events.push(Event::new(9, 36, TICK_ORIGIN + tick, 96, ch, 0x10));
        }
        let song = crate::view::build_song_data(&img);
        let mut mix = song.channel_config.clone();
        mix.channels[8] = 9;
        mix.channels[12] = 9;
        mix.volumes[12] = 99;
        mix.pans[12] = 51;
        let midi = export_mapped_song_to_midi(&song, "Kit", &mix, &[8, 12]).unwrap();
        assert_eq!(track_bytes(&midi, 1), [0, 0xb9, 7, 99, 0, 0xb9, 10, 51, 0, 0xff, 0x2f, 0]);
        assert_eq!(&track_bytes(&midi, 2)[..4], &[96, 0x99, 36, 96]);
        assert_eq!(&track_bytes(&midi, 3)[..4], &[48, 0x99, 36, 96]);
        mix.channels[8] = 16;
        assert!(export_mapped_song_to_midi(&song, "Kit", &mix, &[8]).is_err());
    }

    #[test]
    fn six_port_gm_edits_keep_setup_routing_and_bank_selects_independent() {
        let mut img = crate::file_ops::new_song();
        img.track_mut(crate::image::SLOT_ARRANGE).unwrap().events.clear();
        for port in 0..6u8 {
            let slot = track_slot(1, port.into());
            img.create_track(slot);
            let tr = img.track_mut(slot).unwrap();
            tr.header[3] = port << 5; // use original event channels
            tr.events.extend([
                Event::new(0xb, 0, TICK_ORIGIN, 16 + port, 15, 0x10),
                Event::new(0xc, 44 + port, TICK_ORIGIN + 4, 0, 15, 0x10),
                Event::new(9, 60 + port, TICK_ORIGIN + 8, 92, 15, 0x10),
                Event::new(8, 60 + port, TICK_ORIGIN + 24, 0, 15, 0x10),
            ]);
        }
        let song = crate::view::build_song_data(&img);
        let original = export_song_to_midi(&song, "Ports");
        let mut mix = song.channel_config.clone();
        assert_eq!(mix.programs.len(), MIDI_SOURCES);
        for (port, voices) in mix.programs.chunks(16).enumerate() {
            assert_eq!(voices[15], 44 + port as u8);
            assert_eq!(&voices[..15], &[0; 15]);
        }
        mix.channels[31] = 9;
        mix.channels[95] = 3;
        mix.programs[95] = 86;
        mix.pans[95] = 0;
        mix.volumes[31] = 80;
        let midi = export_mapped_song_to_midi(&song, "Ports", &mix, &[31, 95]).unwrap();
        for port in 0..6u8 {
            let i = usize::from(port);
            let setup = track_bytes(&midi, 1 + i);
            let track = track_bytes(&midi, 7 + i);
            let prefix: &[u8] = if port > 0 { &[0, 0xff, 0x21, 1, port] } else { &[] };
            assert!(setup.starts_with(prefix) && track.starts_with(prefix));
            let setup = &setup[prefix.len()..];
            let track = &track[prefix.len()..];
            let dest = mix.channels[i * 16 + 15];
            if port == 1 {
                assert_eq!(setup, [0, 0xb9, 7, 80, 0, 0xb9, 10, 64, 0, 0xff, 0x2f, 0]);
            } else if port == 5 {
                assert_eq!(setup, [0, 0xc3, 86, 0, 0xb3, 7, 100, 0, 0xb3, 10, 0, 0, 0xff, 0x2f, 0]);
            } else {
                assert_eq!(&setup[..3], &[0, 0xcf, 44 + port]);
                assert_eq!(&track[..7], &[0, 0xbf, 0, 16 + port, 4, 0xcf, 44 + port]);
            }
            let tick = if dest == 15 { 4 } else { 8 };
            assert_eq!(&track[track.len()-12..], &[
                tick, 0x90 | dest, 60 + port, 92, 16, 0x80 | dest, 60 + port, 0, 0, 0xff, 0x2f, 0,
            ]);
        }
        assert_eq!(export_song_to_midi(&song, "Ports"), original);
        assert!(export_mapped_song_to_midi(&song, "Bad lane", &mix, &[96]).is_err());
        mix.volumes.pop();
        assert!(export_mapped_song_to_midi(&song, "Short", &mix, &[]).is_err());
        for a in [&mut mix.channels, &mut mix.volumes, &mut mix.pans, &mut mix.programs] {
            a.truncate(16);
        }
        mix.channels[15] = 5;
        let legacy = export_mapped_song_to_midi(&song, "Shared", &mix, &[15]).unwrap();
        assert_eq!(&track_bytes(&legacy, 12)[5..9], &[8, 0x95, 65, 92]);
        assert!(export_mapped_song_to_midi(&song, "Bad lane", &mix, &[16]).is_err());
    }

    #[test]
    fn test_vlq() {
        assert_eq!(vlq(0), vec![0x00]);
        assert_eq!(vlq(0x7F), vec![0x7F]);
        assert_eq!(vlq(0x80), vec![0x81, 0x00]);
        assert_eq!(vlq(0x3FFF), vec![0xFF, 0x7F]);
        assert_eq!(vlq(0x4000), vec![0x81, 0x80, 0x00]);
    }

    #[test]
    fn test_wrap_track_chunk() {
        let data = vec![0xFF, 0x2F, 0x00]; // End of track
        let chunk = wrap_track_chunk(&data);
        assert_eq!(&chunk[0..4], b"MTrk");
        assert_eq!(chunk[4..8], [0, 0, 0, 3]); // length
        assert_eq!(&chunk[8..], &data);
    }

    #[test]
    fn test_build_smf_header() {
        let tracks = vec![vec![0x4D, 0x54, 0x72, 0x6B, 0, 0, 0, 3, 0xFF, 0x2F, 0x00]];
        let output = build_smf_file(192, &tracks);
        assert_eq!(&output[0..4], b"MThd");
        assert_eq!(&output[8..10], &[0x00, 0x01]); // Type 1
        assert_eq!(&output[10..12], &[0x00, 0x01]); // 1 track
        assert_eq!(&output[12..14], &[0x00, 0xC0]); // 192 ticks
    }
}
