//! What the program actually sends when it plays: arrangement rows and
//! patterns expanded into plain event lists.
//!
//! This is the single place where chains, track loops, mutes, transposes and
//! delays are applied. The browser's playback engine and the MIDI exporter
//! both consume its output.

#[cfg(feature = "wasm")]
use serde::Serialize;

use crate::types::*;
use crate::view::shift_key;

/// One track's part in an arrangement row or a pattern, ready to send.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PlayTrack {
    /// Slot of the track in the file.
    pub slot: u16,
    /// MIDI channel, 0-15.
    pub channel: u8,
    pub name: String,
    /// Pattern number the track belongs to.
    pub pattern: u8,
    /// Position of the track in its pattern's track list.
    pub index_in_pattern: usize,
    /// Arrangement chain (0 = a .. 3 = d), or -1 when a pattern plays alone.
    pub chain: i8,
    /// Pattern tick that falls on tick 0 of `events`.
    pub offset_ticks: i32,
    /// True when the next row carries this chain on with the same pattern,
    /// so notes still sounding at the end are not ended here.
    pub continues: bool,
    /// Events with ticks relative to the start of the row or pattern. Notes
    /// ended at the very end carry a note-off at tick == length.
    pub events: Vec<TrackEvent>,
    /// Output MIDI channel (`0..=15`) for each event in `events` (preserves
    /// per-event channels on `channel == 0` / original-channel tracks).
    pub event_channels: Vec<u8>,
}

/// A track's DELAY in view ticks. The parameter is in file ticks, which are
/// twice as fine in 1/1536 songs.
fn track_delay(song: &SongData, track: &Track) -> i64 {
    track.params.delay as i64 / song.file_tick_scale.max(1) as i64
}

/// Apply Arrange transpose matching `N:0x14b22` and `N:0x14ab6`:
/// - `NoteOn` / `NoteOff`: skipped if bit `out_ch` is set in `off_mask` (`hdr 0x042 + 4*port`).
/// - `Aftertouch` (`0xA0` Poly Pressure): ALWAYS transposed regardless of `off_mask` (`N:0x14ab6`).
fn transposed(ev: &TrackEvent, semitones: i8, out_ch: u8, off_mask: u16) -> TrackEvent {
    let mut ev = ev.clone();
    if semitones != 0 {
        let allow_note = (off_mask >> (out_ch & 0x0F)) & 1 == 0;
        match &mut ev {
            TrackEvent::NoteOn(e) if allow_note => e.note = shift_key(e.note, semitones),
            TrackEvent::NoteOff(e) if allow_note => e.note = shift_key(e.note, semitones),
            TrackEvent::Aftertouch(e) => e.note = shift_key(e.note, semitones),
            _ => {}
        }
    }
    ev
}

/// When a looped track wraps, the engine resumes 16 file ticks before bar 1
/// (N:0x16a4e), so events that close to bar 1 sound again on every pass.
const WRAP_KEEP_FILE_TICKS: i64 = 16;

/// Unroll one track over `len` ticks, starting `offset` ticks into the track
/// (negative: the track's bar 1 falls `-offset` ticks after the start).
///
/// As in the engine (N:0x16910, N:0x16bea), an event plays if its time is not
/// before the start; events stored before bar 1 therefore sound only when
/// the track starts early (upbeat, positive delay). Notes still sounding when
/// the track loops are ended at the loop point; notes still sounding at the
/// end are ended there when `close_at_end`.
fn expand_track(
    song: &SongData,
    track: &Track,
    offset: i64,
    len: i64,
    transpose: i8,
    close_at_end: bool,
) -> (Vec<TrackEvent>, Vec<u8>) {
    let mut out = Vec::new();
    let mut out_ch = Vec::new();
    let lp = track.loop_ticks as i64;
    let keep = WRAP_KEEP_FILE_TICKS / song.file_tick_scale.max(1) as i64;
    let mut cycle = if lp > 0 && offset > 0 { offset / lp } else { 0 };
    let mut open: Vec<(u8, u8)> = Vec::new();
    let off_mask = track.arrange_transpose_off_mask;
    #[allow(clippy::too_many_arguments)]
    fn emit(
        ev: &TrackEvent,
        ch: u8,
        off_mask: u16,
        rel: i64,
        transpose: i8,
        open: &mut Vec<(u8, u8)>,
        out: &mut Vec<TrackEvent>,
        out_ch: &mut Vec<u8>,
    ) {
        let ev = transposed(ev, transpose, ch, off_mask).with_tick(rel as u32);
        match &ev {
            TrackEvent::NoteOn(n) => open.push((n.note, ch)),
            TrackEvent::NoteOff(n) => {
                if let Some(i) = open.iter().position(|&(k, c)| k == n.note && c == ch) {
                    open.swap_remove(i);
                } else if let Some(i) = open.iter().position(|&(k, _)| k == n.note) {
                    open.swap_remove(i);
                }
            }
            _ => {}
        }
        out.push(ev);
        out_ch.push(ch);
    }
    let end_open = |open: &mut Vec<(u8, u8)>, at: i64, out: &mut Vec<TrackEvent>, out_ch: &mut Vec<u8>| {
        for (note, ch) in open.drain(..) {
            out.push(TrackEvent::NoteOff(NoteOffEvent { tick: at as u32, note }));
            out_ch.push(ch);
        }
    };
    loop {
        let base = cycle * lp - offset;
        // The first pass reaches back to the earliest event before bar 1.
        let reach = if cycle == 0 { track.lead_in.first().map_or(0, |e| e.tick() as i64) } else { 0 };
        if base - reach >= len {
            break;
        }
        for (idx, ev) in track.lead_in.iter().enumerate() {
            let before = ev.tick() as i64;
            let rel = match cycle {
                0 => base - before,
                _ if before <= keep => base.max(0),
                _ => continue,
            };
            if (0..len).contains(&rel) {
                let ch = track.lead_in_channels.get(idx).copied().unwrap_or(track.channel);
                emit(ev, ch, off_mask, rel, transpose, &mut open, &mut out, &mut out_ch);
            }
        }
        for (idx, ev) in track.played.iter().enumerate() {
            let t = ev.tick() as i64;
            if lp > 0 && t >= lp {
                break;
            }
            let rel = t + base;
            if (0..len).contains(&rel) {
                let ch = track.played_channels.get(idx).copied().unwrap_or(track.channel);
                emit(ev, ch, off_mask, rel, transpose, &mut open, &mut out, &mut out_ch);
            }
        }
        if lp == 0 {
            break;
        }
        if base + lp < len {
            end_open(&mut open, base + lp, &mut out, &mut out_ch);
        }
        cycle += 1;
    }
    if close_at_end {
        end_open(&mut open, len, &mut out, &mut out_ch);
    }
    (out, out_ch)
}

/// Every audible track of arrangement row `row`: all chains at once, track
/// loops unrolled, the entry's mute mask and transpose and each track's own
/// parameters applied. Chain a comes first.
pub fn row_tracks(song: &SongData, row: usize) -> Vec<PlayTrack> {
    let Some(entry) = song.arrangement.get(row) else { return Vec::new() };
    let next = song.arrangement.get(row + 1);
    let len = entry.length_ticks as i64;
    let mut out = Vec::new();
    for chain in &entry.chains {
        let Some(pattern) = song.patterns.get(chain.pattern as usize) else { continue };
        let continues = next.is_some_and(|n| {
            n.tick_position == entry.tick_position + entry.length_ticks
                && n.chains.iter().any(|c| {
                    (c.chain, c.pattern) == (chain.chain, chain.pattern)
                        && c.offset_ticks as i64 == chain.offset_ticks as i64 + len
                })
        });
        for (index_in_pattern, track) in pattern.tracks.iter().enumerate() {
            if track.params.muted || chain.mute_mask >> track.track_index & 1 != 0 {
                continue;
            }
            // Pass raw chain.transpose into expand_track so per-event Disable
            // Arrange Transpose (`N:0x14b22`) and unconditional 0xA0 Poly
            // Pressure transpose (`N:0x14ab6`) match Notator SL 3.21.
            let transpose = chain.transpose;
            let offset = chain.offset_ticks as i64 - track_delay(song, track);
            let (events, event_channels) = expand_track(song, track, offset, len, transpose, !continues);
            out.push(PlayTrack {
                slot: track.slot,
                channel: track.channel,
                name: track.name.clone(),
                pattern: chain.pattern,
                index_in_pattern,
                chain: chain.chain as i8,
                offset_ticks: chain.offset_ticks,
                continues,
                events,
                event_channels,
            });
        }
    }
    out
}

/// The tracks of one pattern played on its own from its start, for the
/// pattern's whole length. Muted tracks are included with no events so that
/// positions match the pattern's track list.
pub fn pattern_tracks(song: &SongData, pattern: usize) -> Vec<PlayTrack> {
    let Some(pat) = song.patterns.get(pattern) else { return Vec::new() };
    let len = pat.total_ticks as i64;
    pat.tracks
        .iter()
        .enumerate()
        .map(|(index_in_pattern, track)| {
            let (events, event_channels) = if track.params.muted {
                (Vec::new(), Vec::new())
            } else {
                expand_track(song, track, -track_delay(song, track), len, 0, true)
            };
            PlayTrack {
                slot: track.slot,
                channel: track.channel,
                name: track.name.clone(),
                pattern: pattern as u8,
                index_in_pattern,
                chain: -1,
                offset_ticks: 0,
                continues: false,
                events,
                event_channels,
            }
        })
        .collect()
}

/// Sort tempo changes and keep the last one at each tick: a tempo event at
/// bar 1 overrides the song tempo, as it does when the program plays it.
fn tidy(mut map: Vec<TempoChange>) -> Vec<TempoChange> {
    map.sort_by_key(|t| t.tick);
    map.reverse();
    map.dedup_by_key(|t| t.tick);
    map.reverse();
    map
}

/// Place one track's tempo events over `len` ticks starting `offset` ticks
/// into the track, repeating with the track's loop.
fn place_tempo(track: &Track, offset: i64, len: i64, at: u32, out: &mut Vec<TempoChange>) {
    let lp = track.loop_ticks as i64;
    let mut cycle = if lp > 0 && offset > 0 { offset / lp } else { 0 };
    loop {
        let base = cycle * lp - offset;
        if base >= len {
            break;
        }
        for ev in &track.tempo_events {
            let t = ev.tick as i64;
            if lp > 0 && t >= lp {
                break;
            }
            let rel = t + base;
            if (0..len).contains(&rel) {
                out.push(TempoChange { tick: at + rel as u32, bpm: ev.bpm });
            }
        }
        if lp == 0 {
            break;
        }
        cycle += 1;
    }
}

/// The song's tempo over time: what `song.tempo_map` already holds (song
/// tempo, global tempo track) plus the tempo events of every pattern track
/// the arrangement plays, at the song positions where they fall.
pub fn tempo_map(song: &SongData) -> Vec<TempoChange> {
    let mut map = song.tempo_map.clone();
    for entry in &song.arrangement {
        for chain in &entry.chains {
            let Some(pattern) = song.patterns.get(chain.pattern as usize) else { continue };
            for track in &pattern.tracks {
                if track.params.muted || chain.mute_mask >> track.track_index & 1 != 0 {
                    continue;
                }
                let offset = chain.offset_ticks as i64 - track_delay(song, track);
                place_tempo(track, offset, entry.length_ticks as i64, entry.tick_position, &mut map);
            }
        }
    }
    tidy(map)
}

/// Tempo over time when pattern `pattern` plays on its own.
pub fn pattern_tempo_map(song: &SongData, pattern: usize) -> Vec<TempoChange> {
    let mut map = vec![TempoChange { tick: 0, bpm: song.tempo }];
    if let Some(pat) = song.patterns.get(pattern) {
        for track in pat.tracks.iter().filter(|t| !t.params.muted) {
            place_tempo(track, -track_delay(song, track), pat.total_ticks as i64, 0, &mut map);
        }
    }
    tidy(map)
}
