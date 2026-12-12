//! What the program actually sends when it plays: arrangement rows and
//! patterns expanded into plain event lists.
//!
//! This is the single place where chains, track loops, mutes, transposes and
//! delays are applied. The browser's playback engine and the MIDI exporter
//! both consume its output.

#[cfg(feature = "wasm")]
use serde::Serialize;

use crate::image::*;
use crate::options::{P_OPTION_FLAGS};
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
    prior_ticks: i64,
    transpose: i8,
    close_at_end: bool,
) -> (Vec<TrackEvent>, Vec<u8>) {
    let mut out = Vec::new();
    let mut out_ch = Vec::new();
    if track.played.is_empty() && track.lead_in.is_empty() {
        return (out, out_ch);
    }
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
        if rel < 0 && !matches!(ev, TrackEvent::NoteOn(_) | TrackEvent::NoteOff(_)) {
            return;
        }
        let ev = transposed(ev, transpose, ch, off_mask);
        match &ev {
            TrackEvent::NoteOn(n) => open.push((n.note, ch)),
            TrackEvent::NoteOff(n) => {
                if let Some(i) = open.iter().position(|&(k, c)| k == n.note && c == ch) {
                    open.swap_remove(i);
                }
            }
            _ => {}
        }
        if rel >= 0 {
            out.push(ev.with_tick(rel as u32));
            out_ch.push(ch);
        }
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
        // A row can start halfway through a sounding track. At the first
        // loop/track end, account for still-held notes from preceding rows
        // of this chain without replaying them. Earlier loops ended cleanly.
        let wraps = lp > 0 && base + lp <= len;
        let from = if wraps || close_at_end { -prior_ticks } else { 0 };
        for (idx, ev) in track.lead_in.iter().enumerate() {
            let before = ev.tick() as i64;
            let rel = match cycle {
                0 => base - before,
                _ if before <= keep => base,
                _ => continue,
            };
            if (from..len).contains(&rel) {
                let ch = track.lead_in_channels.get(idx).copied().unwrap_or(track.channel);
                emit(ev, ch, off_mask, rel, transpose, &mut open, &mut out, &mut out_ch);
            }
        }
        let first = track.played.partition_point(|e| e.tick() as i64 + base < from);
        for (idx, ev) in track.played.iter().enumerate().skip(first) {
            let t = ev.tick() as i64;
            if t + base >= len || (lp > 0 && t >= lp) {
                break;
            }
            let rel = t + base;
            let ch = track.played_channels.get(idx).copied().unwrap_or(track.channel);
            emit(ev, ch, off_mask, rel, transpose, &mut open, &mut out, &mut out_ch);
        }
        if lp == 0 {
            break;
        }
        if wraps {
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
        let prior = entry.tick_position.saturating_sub(chain.start_tick) as i64;
        let continuation = next
            .filter(|n| n.tick_position == entry.tick_position + entry.length_ticks)
            .and_then(|n| n.chains.iter().find(|c| {
                (c.chain, c.pattern, c.start_tick) == (chain.chain, chain.pattern, chain.start_tick)
            }));
        let push_pattern_half = |pattern: &Pattern,
                                 pat_num: u8,
                                 index_offset: usize,
                                 mute_mask: u16,
                                 out: &mut Vec<PlayTrack>| {
            let continues = continuation.is_some_and(|c| index_offset == 0 || c.upper_active);
            for (i, track) in pattern.tracks.iter().enumerate() {
                if track.params.muted || mute_mask >> track.track_index & 1 != 0 {
                    continue;
                }
                // Pass raw chain.transpose into expand_track so per-event Disable
                // Arrange Transpose (`N:0x14b22`) and unconditional 0xA0 Poly
                // Pressure transpose (`N:0x14ab6`) match Notator SL 3.21.
                let transpose = chain.transpose;
                let offset = chain.offset_ticks as i64 - track_delay(song, track);
                let (events, event_channels) =
                    expand_track(song, track, offset, len, prior, transpose, !continues);
                out.push(PlayTrack {
                    slot: track.slot,
                    channel: track.channel,
                    name: track.name.clone(),
                    pattern: pat_num,
                    index_in_pattern: index_offset + i,
                    chain: chain.chain as i8,
                    offset_ticks: chain.offset_ticks,
                    continues,
                    events,
                    event_channels,
                });
            }
        };
        push_pattern_half(pattern, chain.pattern, 0, chain.mute_mask, &mut out);
        // 32-Track / Pattern mode (`hdr 0x32B bit 0`, `N:0x16b5e`): chains A..C
        // with `pattern <= 98` also play `patterns[P + 1]` as tracks 17..32 using
        // `ext3[4..5]` (`chain.mute_mask_hi`) while they own bank `chain + 1`.
        if song.tracks_32_mode && chain.upper_active && chain.chain <= 2 && chain.pattern <= 98 {
            if let Some(upper_pat) = song.patterns.get(chain.pattern as usize + 1) {
                push_pattern_half(upper_pat, chain.pattern + 1, 16, chain.mute_mask_hi, &mut out);
            }
        }
    }
    out
}

/// The tracks of one pattern played on its own from its start, for the
/// pattern's whole length. Muted tracks are included with no events so that
/// positions match the pattern's track list.
///
/// In 32-Track mode (`hdr 0x32B bit 0`, `N:0x168a0`), patterns `0..=98` also
/// include `patterns[pattern + 1]` as tracks `16..31` (slots `(P+2)*16..+15`).
pub fn pattern_tracks(song: &SongData, pattern: usize) -> Vec<PlayTrack> {
    let Some(pat) = song.patterns.get(pattern) else { return Vec::new() };
    let upper = if song.tracks_32_mode && pattern <= 98 {
        song.patterns.get(pattern + 1)
    } else {
        None
    };
    let len = pat
        .total_ticks
        .max(upper.map_or(0, |u| u.total_ticks)) as i64;
    let mut out: Vec<PlayTrack> = pat
        .tracks
        .iter()
        .enumerate()
        .map(|(index_in_pattern, track)| {
            let (events, event_channels) = if track.params.muted {
                (Vec::new(), Vec::new())
            } else {
                expand_track(song, track, -track_delay(song, track), len, 0, 0, true)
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
        .collect();
    if let Some(up) = upper {
        for (i, track) in up.tracks.iter().enumerate() {
            let (events, event_channels) = if track.params.muted {
                (Vec::new(), Vec::new())
            } else {
                expand_track(song, track, -track_delay(song, track), len, 0, 0, true)
            };
            out.push(PlayTrack {
                slot: track.slot,
                channel: track.channel,
                name: track.name.clone(),
                pattern: (pattern + 1) as u8,
                index_in_pattern: 16 + i,
                chain: -1,
                offset_ticks: 0,
                continues: false,
                events,
                event_channels,
            });
        }
    }
    out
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
    if track.tempo_events.is_empty() {
        return;
    }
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
            if song.tracks_32_mode && chain.upper_active && chain.chain <= 2 && chain.pattern <= 98 {
                if let Some(upper_pat) = song.patterns.get(chain.pattern as usize + 1) {
                    for track in &upper_pat.tracks {
                        if track.params.muted || chain.mute_mask_hi >> track.track_index & 1 != 0 {
                            continue;
                        }
                        let offset = chain.offset_ticks as i64 - track_delay(song, track);
                        place_tempo(track, offset, entry.length_ticks as i64, entry.tick_position, &mut map);
                    }
                }
            }
        }
    }
    tidy(map)
}

/// Tempo over time when pattern `pattern` plays on its own.
pub fn pattern_tempo_map(song: &SongData, pattern: usize) -> Vec<TempoChange> {
    let mut map = vec![TempoChange { tick: 0, bpm: song.tempo }];
    if let Some(pat) = song.patterns.get(pattern) {
        let upper = if song.tracks_32_mode && pattern <= 98 {
            song.patterns.get(pattern + 1)
        } else {
            None
        };
        let len = pat.total_ticks.max(upper.map_or(0, |u| u.total_ticks)) as i64;
        for track in pat.tracks.iter().filter(|t| !t.params.muted) {
            place_tempo(track, -track_delay(song, track), len, 0, &mut map);
        }
        if let Some(up) = upper {
            for track in up.tracks.iter().filter(|t| !t.params.muted) {
                place_tempo(track, -track_delay(song, track), len, 0, &mut map);
            }
        }
    }
    tidy(map)
}

// ── Cycle Precedence & Locate Chasing (`N:0x15eb6`, `N:0x16c64`, `N:0x19214`) ──

/// Minimum Cycle span in file ticks (`N:0x15eb8`: `(right - left) > 0xA0`).
pub const MIN_CYCLE_SPAN_FILE_TICKS: u32 = 0xA1;

/// Exact `NOTATOR.PRG` Cycle wrap check (`N:0x15eb6..0x15f68`).
///
/// Runs BEFORE event dispatch at `current_raw_tick`: if `CYCLE` (`hdr 0x328`) is
/// ON, `current_raw_tick == right_locator` (stored at `hdr 0x3B0`), and
/// `right_locator - left_locator > 0xA0`, returns `Some(left_locator)` — winning
/// over any `P_PATT 0` STOP entry at that exact tick!
pub fn cycle_wraps_at(img: &SonImage, current_raw_tick: u32) -> Option<u32> {
    if img.param_u8(crate::edit::P_CYCLE) == 0 {
        return None;
    }
    let left = img.param_u32(crate::edit::P_LEFT_LOCATOR);
    let right = img.param_u32(crate::edit::P_RIGHT_LOCATOR);
    if current_raw_tick == right && right.saturating_sub(left) >= MIN_CYCLE_SPAN_FILE_TICKS {
        Some(left)
    } else {
        None
    }
}

/// Kind of chased MIDI event emitted by [`locate_chase`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum ChaseEventKind {
    ProgramChange,
    VolumeCc7,
    RmgControl,
    RmgSwitch,
}

/// One MIDI message emitted by Notator SL 3.21's Locate Chase flush (`N:0x19214`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ChasedMidiEvent {
    /// MIDI output port (`0..=5` = Ports A..F).
    pub port: u8,
    /// 0-based MIDI channel (`0..=15`).
    pub channel: u8,
    /// Raw MIDI bytes (length `len`, 2 or 3).
    pub bytes: Vec<u8>,
    pub kind: ChaseEventKind,
}

/// Full result of Notator SL 3.21 Locate Chasing (`N:0x16e7c` + `N:0x19214`).
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ChaseResult {
    /// MIDI messages flushed in exact Notator order: RMG controls, then
    /// descending `(port << 4) | ch` `95..=0` (Program Change gated by `hdr 0x32B bit 5`
    /// TRUE Program, CC 7 Volume gated by `hdr 0x32B bit 6` TRUE Volume), then RMG switches.
    pub events: Vec<ChasedMidiEvent>,
    /// Last chased `P_USER 1` absolute tempo strictly `< target` (if any).
    /// Note: `P_USER 2` relative tempo is NOT chased (`N:0x190b4`).
    pub tempo_bpm: Option<f64>,
    /// Effective chain mute masks after Arrange `P_PATT` + chased `P_USER 3/4` mute/demute.
    pub chain_mutes: [u16; 4],
    /// True if any chain's final active `P_PATT < target` is Pattern 0 (`N:0x16a92`).
    pub stopped_by_pat0: bool,
}

struct ChaseState {
    pc: [Option<u8>; 96],
    cc7: [Option<u8>; 96],
    rmg_ctrl: [[Option<u8>; 96]; 8], // P_USER 5..=12
    /// 64-entry RMG `P_FLAG`/`P_LEVEL` state table (`1..=64`, `N:0x11574..0x1162a`):
    /// `(flag_byte, level_byte)`, initialized to `(0x03, 0x00)` (bit 1 = clean, bit 0 = untouched).
    rmg_state: [(u8, u8); 65],
    tempo_bpm: Option<f64>,
    chain_mutes: [u16; 4],
}

/// Evaluate one 16-byte RMG template (`N:0x1418a`) from Slot 7 raw bytes at
/// `0x133C + ctrl_idx * 0x100 + ch * 16`. Returns `None` if template byte 0 is `0`.
fn eval_rmg_template(slot7_raw: &[u8], ctrl_idx: usize, ch: usize, val: u8) -> Option<Vec<u8>> {
    let base = 0x133C + ctrl_idx * 0x100 + (ch & 0x0F) * 16;
    let tmpl = slot7_raw.get(base..base + 16)?;
    let b0 = tmpl[0];
    if b0 == 0 {
        return None;
    }
    let mut out = Vec::with_capacity(16);
    out.push(b0);
    let sysex_end = b0 == 0xF0;
    for &b in &tmpl[1..14] {
        match b {
            0 => continue,
            1 => {
                let mut v = val & 0x7F;
                if tmpl[14] & 0x80 != 0 {
                    v = if v == 0 { tmpl[14] & 0x7F } else { tmpl[15] };
                }
                out.push(v);
            }
            _ => out.push(b.wrapping_sub(2)),
        }
    }
    if sysex_end {
        out.push(0xF7);
    }
    Some(out)
}

fn abs_tempo_from_p_user_1(ev: &Event) -> Option<f64> {
    if ev.status() != 7 || ev.data1() != 1 {
        return None;
    }
    let value = ev.data2() as u32 + if ev.channel() & 8 != 0 { 128 } else { 0 };
    if let Some(ext) = ev.ext.first() {
        let precise = u16::from_be_bytes([ext[4], ext[5]]);
        if precise >= 2500 {
            let sub = if ext[0] == 0xC0 && value < 100 {
                value as f64 / 10_000.0
            } else {
                0.0
            };
            return Some(precise as f64 / 100.0 + sub);
        }
    }
    (value > 0).then_some(value as f64)
}

fn chase_track_block(
    events_src: &TrackBlock,
    header_src: &TrackBlock,
    mut d2_rel: i64,
    active_chain: usize,
    st: &mut ChaseState,
) {
    if d2_rel <= 0 {
        return;
    }
    let hdr0 = header_src.header[0];
    let hdr1 = header_src.header[1];
    let hdr3 = header_src.header[3];
    let port = ((hdr3 >> 5) & 7).min(5) as usize;
    let forced_ch = hdr3 & 0x1F;
    let muted = hdr0 & 0x01 != 0;

    // Guard against degenerate zero-length loops in malformed files.
    let mut safety = 0usize;
    let mut i = 0usize;
    while i < events_src.events.len() && safety < 256_000 {
        safety += 1;
        let ev = &events_src.events[i];
        let pos = ev.position() as i64;
        if pos >= d2_rel {
            break;
        }
        match ev.status() {
            // P_FLAG (`N:0x114da`)
            0x4 => {
                let idx = (ev.data1() as u16) | ((((ev.lead[5] >> 1) & 0x07) as u16) << 7);
                if idx == 0 {
                    if pos > TICK_ORIGIN as i64 {
                        let loop_len = pos - TICK_ORIGIN as i64;
                        // `N:0x1152a..0x1152c` (`cmp.l D0, D2; bcs`): strictly `>` so an exact
                        // multiple of `loop_len` chases the full loop instead of wrapping to < bar 1.
                        while d2_rel > pos {
                            d2_rel -= loop_len;
                        }
                        i = 0;
                        continue;
                    }
                } else if (idx as usize) < st.rmg_state.len() {
                    let bit_num = ev.lead[4] >> 1;
                    if bit_num <= 7 {
                        let entry = &mut st.rmg_state[idx as usize];
                        // `N:0x114fe`: clear bits 0..1 (`andi.b #-4`) before applying `bit_num`.
                        entry.0 &= !0x03;
                        if (ev.lead[5] & 1) != 0 {
                            entry.0 |= 1u8 << bit_num;
                        } else {
                            entry.0 &= !(1u8 << bit_num);
                        }
                    }
                }
            }
            // P_LEVEL (`N:0x11534..0x11560`)
            0x6 => {
                let idx = (ev.data1() as u16) | ((((ev.lead[5] >> 1) & 0x07) as u16) << 7);
                if idx >= 1 && (idx as usize) < st.rmg_state.len() {
                    let entry = &mut st.rmg_state[idx as usize];
                    // `N:0x11548..0x11560`: clear flag bits 0..1 and copy `lead[5] & 1` into level LSB.
                    entry.0 &= !0x03;
                    entry.1 = (ev.lead[4] & 0xFE) | (ev.lead[5] & 0x01);
                }
            }
            // P_USER (`N:0x190b4`): skipped if trk_hdr[0] bit 0 (track mute) is set.
            0x7 if !muted => match ev.data1() {
                1 => {
                    if let Some(bpm) = abs_tempo_from_p_user_1(ev) {
                        st.tempo_bpm = Some(bpm);
                    }
                }
                3 => {
                    // `N:0x19196`: 1-based track index 1..=16; `0` is a no-op!
                    let d2 = ev.lead[4] >> 1;
                    if (1..=16).contains(&d2) {
                        st.chain_mutes[active_chain & 3] |= 1u16 << (d2 - 1);
                    }
                }
                4 => {
                    let d2 = ev.lead[4] >> 1;
                    if (1..=16).contains(&d2) {
                        st.chain_mutes[active_chain & 3] &= !(1u16 << (d2 - 1));
                    }
                }
                sub @ 5..=12 => {
                    let ch = (ev.lead[5] & 0x0F) as usize;
                    let idx = (port << 4) | ch;
                    if idx < 96 {
                        st.rmg_ctrl[(sub - 5) as usize][idx] = Some((ev.lead[4] >> 1) & 0x7F);
                    }
                }
                _ => {}
            },
            // Control Change (`N:0x1919a`): ONLY CC 7 Volume! Gated ONLY by track mute & CC filter.
            0xB if ev.data1() == 7 && !muted && (hdr1 & 0x08 == 0) => {
                let ch = if forced_ch != 0 {
                    (forced_ch.wrapping_sub(1) & 0x0F) as usize
                } else {
                    (ev.lead[5] & 0x0F) as usize
                };
                let idx = (port << 4) | ch;
                if idx < 96 {
                    st.cc7[idx] = Some((ev.lead[4] >> 1) & 0x7F);
                }
            }
            // Program Change (`N:0x191de`): Gated ONLY by track mute & PC filter.
            0xC if !muted && (hdr1 & 0x10 == 0) => {
                let ch = if forced_ch != 0 {
                    (forced_ch.wrapping_sub(1) & 0x0F) as usize
                } else {
                    (ev.lead[5] & 0x0F) as usize
                };
                let idx = (port << 4) | ch;
                if idx < 96 {
                    st.pc[idx] = Some(ev.data1() & 0x7F);
                }
            }
            _ => {}
        }
        i += 1;
    }
}

/// Exact Notator SL 3.21 Locate Chasing (`N:0x16e7c`, `N:0x16c64`, `N:0x1908e..0x193c7`).
///
/// Walks strictly `< target` (`target_view_tick` in 192-tpq view ticks):
/// - In Arrange mode, inspects ONLY the final active `P_PATT < target` per chain
///   in order `A -> B -> C -> D` (earlier rows are never chased, `N:0x16fae`).
/// - In Pattern mode, chases tracks `0..16` (or `0..32` in 32-track mode) of `active_pattern`.
/// - Respects `hdr 0x32B bit 5` (`TRUE Program`) and `bit 6` (`TRUE Volume`),
///   track loops (`P_FLAG 0`), ghost redirection, and track delays.
/// - Does NOT chase Pitch Bend, CC64 Sustain, Pan, SysEx, or `P_USER 2` relative tempo.
pub fn locate_chase(
    img: &SonImage,
    target_view_tick: u32,
    arrange_mode: bool,
    active_pattern: u8,
    silent: bool,
) -> ChaseResult {
    let mut st = ChaseState {
        pc: [None; 96],
        cc7: [None; 96],
        rmg_ctrl: [[None; 96]; 8],
        rmg_state: [(0x03, 0x00); 65],
        tempo_bpm: None,
        chain_mutes: [0; 4],
    };
    let mut stopped_by_pat0 = false;

    let options = img.param_u8(P_OPTION_FLAGS);
    let tracks_32_mode = options & 0x01 != 0;
    let true_program = options & 0x20 != 0;
    let true_volume = options & 0x40 != 0;

    let scale = (img.ticks_per_quarter() / 192).max(1);
    // `N:0x16e88..0x16ea6`: saturating scale + origin, clamped `<= 0x0FFFF0` (no even mask!).
    let target_raw = target_view_tick
        .saturating_mul(scale)
        .saturating_add(TICK_ORIGIN)
        .min(0x000F_FFF0);

    if arrange_mode {
        // N:0x16fae..0x1701e: keep ONLY the final active P_PATT < target_raw per chain 0..=3.
        let mut last_per_chain: [Option<crate::song::ArrangeEntry>; 4] = [None, None, None, None];
        for e in img.arrangement() {
            if e.position >= target_raw {
                break;
            }
            let c = (e.chain & 3) as usize;
            last_per_chain[c] = Some(e);
        }
        // Dispatch in strict A -> B -> C -> D order (`N:0x16fae`).
        for (c, maybe_e) in last_per_chain.into_iter().enumerate() {
            let Some(e) = maybe_e else { continue };
            if e.pattern == 0 {
                stopped_by_pat0 = true;
            }
            st.chain_mutes[c] = e.mute_mask;
            if tracks_32_mode && c <= 2 {
                st.chain_mutes[c + 1] = e.mute_mask_hi;
            }
            if silent {
                continue;
            }
            let chain_offset = e.position as i64 - e.upbeat as i64;
            let start_slot = (e.pattern as u16 + 1) * TRACKS_PER_PATTERN;
            let count = if tracks_32_mode && c <= 2 && start_slot <= 0x630 {
                32u16
            } else {
                16u16
            };
            for k in 0..count {
                let slot = start_slot + k;
                let Some(own) = img.track(slot) else { continue };
                let delay = i16::from_be_bytes([own.header[0x10], own.header[0x11]]) as i64;
                let track_offset = chain_offset + delay;
                let ghost = u16::from_be_bytes([own.header[0x14], own.header[0x15]]);
                // Arrange locate chase quirk (`N:0x16962`): A6 becomes source track's header.
                let src = if ghost != 0 && ghost != slot {
                    img.track(ghost).unwrap_or(own)
                } else {
                    own
                };
                let target_rel = target_raw as i64 - track_offset;
                let chain_idx = if k >= 16 { (c + 1).min(3) } else { c };
                chase_track_block(src, src, target_rel, chain_idx, &mut st);
            }
        }
    } else if !silent {
        let start_slot = (active_pattern as u16 + 1) * TRACKS_PER_PATTERN;
        let count = if tracks_32_mode && active_pattern <= 98 {
            32u16
        } else {
            16u16
        };
        for k in 0..count {
            let slot = start_slot + k;
            let Some(own) = img.track(slot) else { continue };
            let delay = i16::from_be_bytes([own.header[0x10], own.header[0x11]]) as i64;
            let ghost = u16::from_be_bytes([own.header[0x14], own.header[0x15]]);
            // Pattern locate chase (`N:0x16f50`): keeps ghost track's OWN header while reading source events.
            let src = if ghost != 0 && ghost != slot {
                img.track(ghost).unwrap_or(own)
            } else {
                own
            };
            let target_rel = target_raw as i64 - delay;
            chase_track_block(src, own, target_rel, if k >= 16 { 1 } else { 0 }, &mut st);
        }
    }

    // Flush (`N:0x19214..0x193c7`):
    let mut events = Vec::new();
    if !silent {
        // 1. RMG faders/knobs (`P_USER 5..=12`, `N:0x192a8..0x193c6` -> `N:0x1418a`):
        // 4 interleaved pairs `(5,6), (7,8), (9,10), (11,12)` over descending `i = 95..=0`,
        // evaluated through Slot 7's 16-byte programmable templates (`+0x133C..+0x1B3B`).
        if let Some(slot7_raw) = img.blob(SLOT_SETUP) {
            for pair in [(0usize, 1usize), (2, 3), (4, 5), (6, 7)] {
                for i in (0..96usize).rev() {
                    let port = (i >> 4) as u8;
                    let ch = (i & 0x0F) as u8;
                    for ctrl_idx in [pair.0, pair.1] {
                        if let Some(val) = st.rmg_ctrl[ctrl_idx][i] {
                            if let Some(bytes) = eval_rmg_template(slot7_raw, ctrl_idx, ch as usize, val) {
                                events.push(ChasedMidiEvent {
                                    port,
                                    channel: ch,
                                    bytes,
                                    kind: ChaseEventKind::RmgControl,
                                });
                            }
                        }
                    }
                }
            }
        }
        // 2. Program Change (`true_program`) & CC 7 Volume (`true_volume`), descending 95..=0.
        for i in (0..96usize).rev() {
            let port = (i >> 4) as u8;
            let ch = (i & 0x0F) as u8;
            if true_program {
                if let Some(prog) = st.pc[i] {
                    events.push(ChasedMidiEvent {
                        port,
                        channel: ch,
                        bytes: vec![0xC0 | ch, prog],
                        kind: ChaseEventKind::ProgramChange,
                    });
                }
            }
            if true_volume {
                if let Some(vol) = st.cc7[i] {
                    events.push(ChasedMidiEvent {
                        port,
                        channel: ch,
                        bytes: vec![0xB0 | ch, 0x07, vol],
                        kind: ChaseEventKind::VolumeCc7,
                    });
                }
            }
        }
        // 3. RMG 64-entry `P_FLAG`/`P_LEVEL` flush descending `64..=1` (`N:0x11580..0x1162a`).
        for idx in (1..=64usize).rev() {
            let (mut flag, mut level) = st.rmg_state[idx];
            // `N:0x1159c..0x115b6`: `bset #1`; if bit 1 was already set, skip when bit 0 set,
            // else clear level & bit 6 before emitting; if bit 1 was clear, emit directly.
            if (flag & 0x02) != 0 {
                if (flag & 0x01) != 0 {
                    continue;
                }
                level = 0;
                flag &= !0x40;
            }
            let m = (idx - 1) as u8;
            let ch = m & 0x0F;
            let hi = (m >> 4) & 0x03;
            let emit_115f0 = |d1: u8, d4_lo: u8| -> ChasedMidiEvent {
                let b1 = d1 | hi | ((d4_lo & 1) << 6);
                let b2 = (d4_lo >> 1) & 0x7F;
                ChasedMidiEvent {
                    port: 0,
                    channel: ch,
                    bytes: vec![0xE0 | ch, b1, b2],
                    kind: ChaseEventKind::RmgSwitch,
                }
            };
            if (flag & 0x40) != 0 {
                events.push(emit_115f0(0x10, level));
                events.push(emit_115f0(0x20, 0));
            } else {
                events.push(emit_115f0(0x00, level));
            }
        }
    }

    ChaseResult {
        events,
        tempo_bpm: st.tempo_bpm,
        chain_mutes: st.chain_mutes,
        stopped_by_pat0,
    }
}
