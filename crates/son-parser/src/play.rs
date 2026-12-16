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
    /// Output port A..F, including when the notes come from a ghost.
    pub port: u8,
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
    pub offset_file_ticks: i32,
    /// True when the next row carries this chain on with the same pattern,
    /// so notes still sounding at the end are not ended here.
    pub continues: bool,
    /// Events with ticks relative to the start of the row or pattern. Notes
    /// ended at the very end carry a note-off at tick == length.
    pub events: Vec<TrackEvent>,
    /// Output MIDI channel (`0..=15`) for each event in `events` (preserves
    /// per-event channels on `channel == 0` / original-channel tracks).
    pub event_channels: Vec<u8>,
    /// Exact row-relative times for 384 PPQN songs. Empty for 192 PPQN.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Vec::is_empty"))]
    pub file_ticks: Vec<u32>,
}

/// Records in the last 16 file ticks of a pickup can be read on wrap.
pub(crate) const WRAP_KEEP: i32 = 16;

mod interrupt;
pub use interrupt::{interrupt_ending, InterruptEnding, InterruptSchedule};
mod schedule;
pub(crate) use schedule::{
    opening_lead_in_setup, pattern_symbols_for_len, pattern_tempo_map_for_len,
    pattern_tracks_for_len, recording_track, row_symbols_for_len, row_tempo_map_for_len,
    row_tracks_for_len, setup_timeline, ProjectedSymbol,
};
pub use schedule::{
    held_before, open_pattern_tracks, open_row_tracks, open_tempo_map, pattern_tempo_map,
    pattern_tracks, row_tracks, tempo_map, HeldKey,
};

/// A single event emitted by [`merge_tracks`] across multiple tracks with resolved dispatch order.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ScheduledEvent {
    pub tick: u32,
    pub original_tick: u32,
    pub track_index: usize,
    pub slot: u16,
    pub port: u8,
    pub channel: u8,
    pub event: TrackEvent,
}

/// Merge expanded [`PlayTrack`] streams into a single timeline honoring Notator SL 3.21's
/// `Play Algorithm` (`CR3 0x87`, `N:0x17c1c..0x17c50`, `N:0x1A07A`).
///
/// - `OldTrackByTrack`: drains every due event from track `i` at tick `T` before advancing to `i + 1`.
/// - `NewInterleaved`: keeps consecutive Note Ons (`vel > 0`) and `Hardware` (`P_USER`) events
///   together on track `i` at tick `T`, and yields to later tracks (`i + 1..`) whenever a track's
///   next same-tick event is a non-NoteOn event (`ControlChange`, `ProgramChange`, `PitchWheel`,
///   pressure, `SysEx`, or `NoteOff`), deferring that event to `T + 1`.
pub fn merge_tracks(tracks: &[PlayTrack], algo: crate::options::PlayAlgorithm) -> Vec<ScheduledEvent> {
    let total: usize = tracks.iter().map(|t| t.events.len()).sum();
    let mut out = Vec::with_capacity(total);
    let mut cursors = vec![0usize; tracks.len()];
    let mut next_ticks: Vec<Option<u32>> = tracks
        .iter()
        .map(|t| t.events.first().map(TrackEvent::tick))
        .collect();

    loop {
        let Some(min_tick) = next_ticks.iter().flatten().copied().min() else {
            break;
        };
        for (ti, track) in tracks.iter().enumerate() {
            while next_ticks[ti].is_some_and(|nt| nt <= min_tick) {
                let idx = cursors[ti];
                let ev = &track.events[idx];
                let channel = track
                    .event_channels
                    .get(idx)
                    .copied()
                    .unwrap_or(track.channel);
                let orig_tick = ev.tick();
                out.push(ScheduledEvent {
                    tick: min_tick,
                    original_tick: orig_tick,
                    track_index: ti,
                    slot: track.slot,
                    port: track.port,
                    channel,
                    event: ev.clone().with_tick(min_tick),
                });
                cursors[ti] = idx + 1;
                if let Some(next_ev) = track.events.get(idx + 1) {
                    let raw_next = next_ev.tick().max(min_tick);
                    let stay_same_tick = match algo {
                        crate::options::PlayAlgorithm::OldTrackByTrack => true,
                        crate::options::PlayAlgorithm::NewInterleaved => matches!(
                            next_ev,
                            TrackEvent::NoteOn(n) if n.velocity > 0
                        ) || matches!(next_ev, TrackEvent::Hardware(_)),
                    };
                    if raw_next > min_tick || stay_same_tick {
                        next_ticks[ti] = Some(raw_next);
                    } else {
                        next_ticks[ti] = Some(min_tick.saturating_add(1));
                        break;
                    }
                } else {
                    next_ticks[ti] = None;
                }
            }
        }
    }
    out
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

/// Sort tempo changes and keep the last one at each tick: a tempo event at
/// bar 1 overrides the song tempo, as it does when the program plays it.
fn tidy(mut map: Vec<TempoChange>) -> Vec<TempoChange> {
    map.sort_by_key(|t| t.file_tick);
    map.reverse();
    map.dedup_by_key(|t| t.file_tick);
    map.reverse();
    map
}

/// Even without P_PATT 0 the original transport has a finite range.
/// Both limits are relative to bar one in 192 PPQN display ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct AtariStop {
    /// C:1b66e requests Stop when the foreground poll reads more than this.
    pub poll_after: u32,
    /// N:16410 clears Play at or beyond this position. The triggering
    /// tick's clock and events can already have reached the output.
    pub last_tick: u32,
}

pub fn atari_stop(img: &SonImage) -> AtariStop {
    let scale = (img.ticks_per_quarter() / 192).max(1);
    AtariStop {
        poll_after: (0xff400 - TICK_ORIGIN) / scale,
        last_tick: (0xff800 - TICK_ORIGIN) / scale,
    }
}

// ── Cycle Precedence & Locate Chasing (`N:0x15eb6`, `N:0x16c64`, `N:0x19214`) ──

/// Minimum Cycle span in file ticks (`N:0x15eb8`: `(right - left) > 0xA0`).
pub const MIN_CYCLE_SPAN_FILE_TICKS: u32 = 0xA1;

/// Positions relative to bar one, all in original file ticks. An ordinary
/// START visits the sequencer after one interrupt. A wrap visits it directly.
/// Both re-locate via 16th-note Song Position Pointer units (N:174d4..17588).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct CycleTiming {
    pub start: u32,
    pub rewind: u32,
    /// None for a cycle too short to trigger the Atari rewind interrupt.
    pub release: Option<u32>,
    /// Time between cutting the held keys and reaching the first new event.
    /// A negative value means the new pass has to catch up immediately.
    pub lead: i32,
}

/// Resolve the displayed half-open locators at the current PPQN. The
/// interrupt runs before dispatch at the *stored* right, cutting held
/// keys and sending two final clocks before the new position pointer.
pub fn cycle_timing(img: &SonImage, left: u32, right: u32) -> CycleTiming {
    let scale = img.ticks_per_quarter() / 192;
    let sixteenth = 48 * scale;
    let preroll = 16 * scale;
    let rewind = left / sixteenth * sixteenth;
    let start = left.saturating_add(1) / sixteenth * sixteenth;
    let release = (right.saturating_sub(left) > MIN_CYCLE_SPAN_FILE_TICKS)
        .then(|| right - 1 - preroll);
    let lead = preroll as i32 - (left - rewind) as i32;
    CycleTiming { start, rewind, release, lead }
}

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
pub(crate) fn eval_rmg_template(slot7_raw: &[u8], ctrl_idx: usize, ch: usize, val: u8) -> Option<Vec<u8>> {
    let base = 0x133C + ctrl_idx * 0x100 + (ch & 0x0F) * 16;
    let raw = slot7_raw.get(base..base + 16)?.try_into().ok()?;
    crate::rmg::RmgTemplate::from_bytes(raw).evaluate(val)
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
    let scale = (img.ticks_per_quarter() / 192).max(1);
    locate_chase_file(img, target_view_tick.saturating_mul(scale), arrange_mode, active_pattern, silent)
}

/// Chase strictly before a position in file ticks relative to bar 1.
pub fn locate_chase_file(
    img: &SonImage,
    target_file_tick: u32,
    arrange_mode: bool,
    active_pattern: u8,
    silent: bool,
) -> ChaseResult {
    locate_chase_raw(img, target_file_tick.saturating_add(TICK_ORIGIN), arrange_mode, active_pattern, silent)
}

/// Chase a raw source position, including locations before bar one.
pub fn locate_chase_raw(
    img: &SonImage,
    position: u32,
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

    // `N:0x16e88..0x16ea6`: saturating origin, clamped `<= 0x0FFFF0` (no even mask!).
    let target_raw = position.min(0x000F_FFF0);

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
