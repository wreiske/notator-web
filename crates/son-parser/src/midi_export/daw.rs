//! DAW/Reason-ready Standard MIDI File (SMF Type 1) exporter.
//!
//! Exports arrangements, patterns, loops, ghosts, velocity shaping, lead-in setup,
//! time signatures, key signatures, tempo maps, markers, lyrics, and smart GM
//! channel/program mappings cleanly without hanging notes, orphan releases, or
//! spurious CC7=100/CC10=64 overrides.

use super::{build_smf_file, midi_track_name, output_port, pickup_ticks, vlq, wrap_track_chunk};
use crate::gm_map::{
    build_gm_plan, gm_instrument_name, is_placeholder_arrange_name, GmExportPlan, GmMappingMode,
    GM_DRUM_CHANNEL,
};
use crate::types::*;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

#[cfg(feature = "wasm")]
use serde::Serialize;

/// What portion of the `.SON` file to include in the DAW MIDI export.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ExportScope {
    /// Smart selection: uses the arrangement when populated (or `arrange_mode` is ON),
    /// otherwise sequences all populated patterns in order (or the active pattern if only one).
    #[default]
    Auto,
    /// Export the arrangement as scheduled (falling back to active pattern only if empty).
    Arrangement,
    /// Export a single 1-based pattern (`1..=99`).
    Pattern(usize),
    /// Sequence all populated patterns `1..=99` back-to-back with section markers.
    AllPatterns,
}

/// How exported events are organized into SMF tracks (`MTrk` chunks).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TrackLayout {
    /// One SMF track per `(port, destination_channel)` with track name, instrument name,
    /// channel prefix (`FF 20`), port prefix (`FF 21`), and pinned GM program. Best for DAWs/Reason.
    #[default]
    ByChannel,
    /// One SMF track per Notator source track slot (ordered by first appearance).
    BySlot,
    /// One SMF track per physical MIDI port A..F.
    ByPort,
}

/// Configuration for [`export_midi_with_options`] and [`export_midi_detailed`].
#[derive(Debug, Clone)]
pub struct MidiExportOptions {
    pub scope: ExportScope,
    pub layout: TrackLayout,
    pub gm_mapping: GmMappingMode,
    /// Optional explicit user routing/mix map (`ChannelConfig`, pinned source indices).
    pub custom_map: Option<(ChannelConfig, Vec<u8>)>,
    /// Number of loop repetitions to render for unarranged patterns or open-ended final
    /// arrangement rows (`1..=64`, default `1`).
    pub open_loop_repeats: u32,
    /// Enforce clean DAW-friendly note pairing (zero-length nudges, overlap cleanup,
    /// orphan release pruning, unterminated note-off closure, sustain pedal reset).
    pub sanitize_notes: bool,
    /// Emit `FF 06` section markers on Track 0 at arrangement/pattern boundaries.
    pub include_markers: bool,
    /// Emit Notator `0x70 d1=0x3C/0x3D` Text (`FF 01`) and Lyric (`FF 05`) events.
    pub include_text_and_lyrics: bool,
    /// Emit `FF 59 02 <sf> <mi>` Key Signature on Track 0 when known.
    pub include_key_signature: bool,
    /// Include SysEx dumps (`F0 ... F7`). Defaults to `false` for DAW exports.
    pub include_sysex: bool,
    /// Keep channels that carry only PC/CC setup events and no notes.
    pub include_setup_only_channels: bool,
    /// Chase pre-bar-1 `lead_in` setup (Bank, PC, Vol, Pan, Expression, Reverb/Chorus, PitchWheel, SysEx)
    /// to tick 0 when not already played by a negative upbeat or track delay.
    pub chase_lead_in_setup: bool,
    /// Emit `FF 20 01 <ch>` MIDI Channel Prefix on single-channel tracks.
    pub emit_channel_prefix: bool,
    /// Emit `FF 04` Instrument Name meta events on data tracks.
    pub emit_instrument_names: bool,
}

impl Default for MidiExportOptions {
    fn default() -> Self {
        Self::daw()
    }
}

impl MidiExportOptions {
    /// Default configuration tuned for DAWs such as Reason, Logic, Cubase, Reaper, and Ableton.
    pub fn daw() -> Self {
        Self {
            scope: ExportScope::Auto,
            layout: TrackLayout::ByChannel,
            gm_mapping: GmMappingMode::Auto,
            custom_map: None,
            open_loop_repeats: 1,
            sanitize_notes: true,
            include_markers: true,
            include_text_and_lyrics: true,
            include_key_signature: true,
            include_sysex: false,
            include_setup_only_channels: false,
            chase_lead_in_setup: true,
            emit_channel_prefix: true,
            emit_instrument_names: true,
        }
    }

    /// Studio/hardware-oriented configuration preserving SysEx, setup-only channels,
    /// and slot structure without overwriting explicit non-GM patches.
    pub fn studio() -> Self {
        Self {
            scope: ExportScope::Auto,
            layout: TrackLayout::BySlot,
            gm_mapping: GmMappingMode::PreserveExplicit,
            custom_map: None,
            open_loop_repeats: 1,
            sanitize_notes: true,
            include_markers: true,
            include_text_and_lyrics: true,
            include_key_signature: true,
            include_sysex: true,
            include_setup_only_channels: true,
            chase_lead_in_setup: true,
            emit_channel_prefix: true,
            emit_instrument_names: true,
        }
    }
}

/// Summary of one exported MIDI data track (`MTrk` 1..N).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct ExportedTrackSummary {
    pub name: String,
    pub instrument: Option<String>,
    pub port: u8,
    pub channel: Option<u8>,
    pub program: Option<u8>,
    pub is_drum: bool,
    pub notes: usize,
    pub controllers: usize,
    pub sysex: usize,
}

/// Complete export result including SMF bytes and diagnostic statistics.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct ExportReport {
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub bytes: Vec<u8>,
    pub ppqn: u16,
    pub track_count: usize,
    pub note_count: usize,
    pub total_ticks: u32,
    pub scope_used: String,
    pub markers: usize,
    pub tempo_changes: usize,
    pub hanging_notes_fixed: usize,
    pub orphan_offs_dropped: usize,
    pub overlaps_resolved: usize,
    pub tracks: Vec<ExportedTrackSummary>,
}

/// Export a `.SON` song into a DAW/Reason-ready Standard MIDI File with default options.
pub fn export_daw_midi(song: &SongData, song_name: &str) -> Vec<u8> {
    export_midi_detailed(song, song_name, &MidiExportOptions::daw()).bytes
}

/// Export a `.SON` song to Standard MIDI File bytes using custom [`MidiExportOptions`].
pub fn export_midi_with_options(
    song: &SongData,
    song_name: &str,
    opts: &MidiExportOptions,
) -> Vec<u8> {
    export_midi_detailed(song, song_name, opts).bytes
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ResolvedScope {
    Arrangement,
    Pattern(usize),
    AllPatterns,
}

#[derive(Clone)]
enum ExportItem {
    Midi {
        event: TrackEvent,
        forced_note_off: bool,
    },
    Text {
        is_lyric: bool,
        text: String,
    },
}

#[derive(Clone)]
struct StagedEvent {
    abs_tick: u32,
    seq: usize,
    port: u8,
    source_channel: u8,
    dest_channel: u8,
    slot: u16,
    slot_name: String,
    from_lead_in: bool,
    item: ExportItem,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
enum SetupKey {
    Program,
    BankMsb,
    BankLsb,
    Cc(u8),
    PitchWheel,
}

fn setup_key(ev: &TrackEvent) -> Option<SetupKey> {
    match ev {
        TrackEvent::ProgramChange(_) => Some(SetupKey::Program),
        TrackEvent::ControlChange(cc) => match cc.controller {
            0 => Some(SetupKey::BankMsb),
            32 => Some(SetupKey::BankLsb),
            c @ (7 | 10 | 11 | 91 | 93) => Some(SetupKey::Cc(c)),
            _ => None,
        },
        TrackEvent::PitchWheel(_) => Some(SetupKey::PitchWheel),
        _ => None,
    }
}

fn is_playable_track_event(ev: &TrackEvent, include_sysex: bool) -> bool {
    match ev {
        TrackEvent::Hardware(HardwareEvent {
            message: HardwareMessage::Rmg { bytes },
            ..
        }) => {
            if bytes.first() == Some(&0xF0) {
                include_sysex
            } else {
                true
            }
        }
        TrackEvent::Hardware(_) => false,
        TrackEvent::SysEx(_) => include_sysex,
        _ => true,
    }
}

fn pattern_has_playable_data(song: &SongData, index: usize, include_sysex: bool) -> bool {
    let check_pat = |p: usize| {
        song.patterns.get(p).is_some_and(|pat| {
            pat.tracks.iter().any(|t| {
                !t.params.muted
                    && t.lead_in
                        .iter()
                        .chain(&t.played)
                        .any(|ev| is_playable_track_event(ev, include_sysex))
            })
        })
    };
    check_pat(index) || (song.tracks_32_mode && index <= 98 && check_pat(index + 1))
}

fn is_untouched_new_song_stub(song: &SongData) -> bool {
    if song.arrange_mode || song.arrangement.len() != 1 || song.stop_file_tick.is_some() {
        return false;
    }
    let row = &song.arrangement[0];
    row.file_tick_position == 0
        && row.chains.len() == 1
        && row.chains[0].chain == 0
        && row.chains[0].pattern == 1
        && row.chains[0].offset_file_ticks == 0
        && row.chains[0].transpose == 0
        && row.chains[0].mute_mask == 0
        && row.chains[0].mute_mask_hi == 0
        && is_placeholder_arrange_name(&row.name)
}

fn list_populated_patterns(song: &SongData, include_sysex: bool) -> Vec<usize> {
    let mut out = Vec::new();
    let mut p = 1usize;
    while p < song.patterns.len() {
        if pattern_has_playable_data(song, p, include_sysex) {
            out.push(p);
            if song.tracks_32_mode && p <= 98 {
                // Skip upper bank pattern so it isn't sequenced twice.
                p += 2;
                continue;
            }
        }
        p += 1;
    }
    out
}

fn resolve_scope(song: &SongData, opts: &MidiExportOptions) -> ResolvedScope {
    let populated = list_populated_patterns(song, opts.include_sysex);
    match opts.scope {
        ExportScope::Pattern(p) => {
            if p >= 1 && p < song.patterns.len() {
                ResolvedScope::Pattern(p)
            } else {
                ResolvedScope::Pattern(
                    populated
                        .first()
                        .copied()
                        .unwrap_or(song.active_pattern_index.max(1)),
                )
            }
        }
        ExportScope::Arrangement => {
            if song.arrangement.is_empty() {
                ResolvedScope::Pattern(
                    populated
                        .first()
                        .copied()
                        .unwrap_or(song.active_pattern_index.max(1)),
                )
            } else {
                ResolvedScope::Arrangement
            }
        }
        ExportScope::AllPatterns => {
            if populated.len() == 1 {
                ResolvedScope::Pattern(populated[0])
            } else {
                ResolvedScope::AllPatterns
            }
        }
        ExportScope::Auto => {
            if song.arrangement.is_empty() {
                if populated.len() > 1 {
                    return ResolvedScope::AllPatterns;
                }
                return ResolvedScope::Pattern(
                    populated
                        .first()
                        .copied()
                        .unwrap_or(song.active_pattern_index.max(1)),
                );
            }
            if is_untouched_new_song_stub(song)
                && (populated.len() > 1 || (!populated.is_empty() && !populated.contains(&1)))
            {
                return if populated.len() > 1 {
                    ResolvedScope::AllPatterns
                } else {
                    ResolvedScope::Pattern(populated[0])
                };
            }
            let arr_has_events = (0..song.arrangement.len()).any(|row| {
                crate::play::row_tracks(song, row)
                    .into_iter()
                    .any(|pt| pt.events.iter().any(|e| is_playable_track_event(e, opts.include_sysex)))
            });
            if !arr_has_events && !populated.is_empty() {
                if populated.len() > 1 {
                    ResolvedScope::AllPatterns
                } else {
                    ResolvedScope::Pattern(populated[0])
                }
            } else {
                ResolvedScope::Arrangement
            }
        }
    }
}

fn effective_pattern_file_len(
    song: &SongData,
    pattern_idx: usize,
    ignore_arrange_mutes: bool,
    open_loop_repeats: u32,
) -> u32 {
    let scale = song.file_tick_scale.max(1) as u32;
    let bar_file = (song.ticks_per_measure.max(1) as u32) * scale;
    let repeats = open_loop_repeats.clamp(1, 64);

    let (row, chain) = song.pattern_mute_source;
    let arr_masks = if ignore_arrange_mutes || song.arrange_mode {
        None
    } else {
        song.arrangement.get(row).and_then(|r| {
            r.chains
                .iter()
                .find(|c| Some(c.chain) == chain)
                .or_else(|| {
                    r.chains
                        .iter()
                        .find(|c| c.start_file_tick == r.file_tick_position)
                })
                .or_else(|| r.chains.first())
        })
    };

    let mut max_loop = 0u32;
    let mut max_oneshot_end = 0u32;

    for upper in [false, true] {
        if upper && !(song.tracks_32_mode && pattern_idx <= 98) {
            continue;
        }
        let Some(pat) = song.patterns.get(pattern_idx + usize::from(upper)) else {
            continue;
        };
        let mute_mask = arr_masks.map_or(0, |c| if upper { c.mute_mask_hi } else { c.mute_mask });
        for tr in &pat.tracks {
            if tr.params.muted || (mute_mask & (1u16 << tr.track_index)) != 0 {
                continue;
            }
            if tr.timing.loop_len > 0 {
                max_loop = max_loop.max(tr.timing.loop_len as u32);
            } else {
                let last = tr
                    .playback_file_ticks()
                    .chain(tr.tempo_events.iter().map(|e| e.file_tick))
                    .max()
                    .map(|t| (t + tr.params.delay as i32).max(0) as u32)
                    .unwrap_or(0);
                if last > 0 {
                    let bars = (last / bar_file) + 1;
                    max_oneshot_end = max_oneshot_end.max(bars * bar_file);
                }
            }
        }
    }

    let mut len = max_oneshot_end.max(max_loop).max(bar_file);
    if repeats > 1 && max_loop > 0 {
        len = len.max(max_loop.saturating_mul(repeats));
    }
    len
}

fn open_final_row_file_len(song: &SongData, open_loop_repeats: u32) -> Option<u32> {
    if song.stop_file_tick.is_some() || song.arrangement.is_empty() {
        return None;
    }
    let last_row = song.arrangement.last()?;
    let repeats = open_loop_repeats.clamp(1, 64);
    let mut max_loop = 0u32;
    let mut max_remaining = 0u32;

    for chain in &last_row.chains {
        for upper in [false, true] {
            if upper
                && !(song.tracks_32_mode
                    && chain.upper_active
                    && chain.chain <= 2
                    && chain.pattern <= 98)
            {
                continue;
            }
            let Some(pat) = song
                .patterns
                .get(chain.pattern as usize + usize::from(upper))
            else {
                continue;
            };
            let mask = if upper {
                chain.mute_mask_hi
            } else {
                chain.mute_mask
            };
            for tr in &pat.tracks {
                if tr.params.muted || (mask & (1u16 << tr.track_index)) != 0 {
                    continue;
                }
                if tr.timing.loop_len > 0 {
                    let lp = tr.timing.loop_len as u32;
                    max_loop = max_loop.max(lp);
                    let rem = (i64::from(lp) - i64::from(chain.offset_file_ticks)).max(0) as u32;
                    max_remaining = max_remaining.max(rem);
                }
            }
        }
    }

    let mut len = last_row.file_length_ticks.max(max_remaining);
    if repeats > 1 && max_loop > 0 {
        len = len.max(max_loop.saturating_mul(repeats));
    }
    Some(len)
}

fn sanitize_pattern_label(name: &str, fallback_pat: usize) -> String {
    let trimmed = name.trim();
    if is_placeholder_arrange_name(trimmed) {
        format!("Pattern {fallback_pat}")
    } else {
        trimmed.to_string()
    }
}

fn arrange_row_marker_label(song: &SongData, row: &ArrangementEntry) -> String {
    let name = row.name.trim();
    if !is_placeholder_arrange_name(name) {
        return name.to_string();
    }
    if let Some(pat) = song.patterns.get(row.pattern_index) {
        let pat_name = pat.name.trim();
        if !is_placeholder_arrange_name(pat_name) {
            return pat_name.to_string();
        }
    }
    format!("Pattern {}", row.pattern_index)
}

fn active_pattern_mutes(song: &SongData, scope: ResolvedScope) -> Option<HashMap<usize, u16>> {
    match scope {
        ResolvedScope::Arrangement if song.arrange_mode => {
            let mut masks: HashMap<usize, u16> = HashMap::new();
            let mut include = |pattern: usize, mask: u16| {
                if pattern > 0 {
                    let entry = masks.entry(pattern).or_insert(0xFFFF);
                    *entry &= mask;
                }
            };
            for row in &song.arrangement {
                if row.chains.is_empty() {
                    include(row.pattern_index, 0);
                }
                for chain in &row.chains {
                    include(chain.pattern as usize, chain.mute_mask);
                    if song.tracks_32_mode && chain.upper_active {
                        include(chain.pattern as usize + 1, chain.mute_mask_hi);
                    }
                }
            }
            Some(masks)
        }
        ResolvedScope::Pattern(p) => {
            let mut masks = HashMap::new();
            masks.insert(p, 0);
            if song.tracks_32_mode && p <= 98 {
                masks.insert(p + 1, 0);
            }
            Some(masks)
        }
        _ => None,
    }
}

fn convert_play_track(
    played: crate::play::PlayTrack,
    base_tick: u32,
    include_sysex: bool,
    plan: &GmExportPlan,
    custom_map: Option<&ChannelConfig>,
    seq: &mut usize,
    out: &mut Vec<StagedEvent>,
) {
    let port = played.port.min(5);
    let slot = played.slot;
    let slot_name = if played.name.trim().is_empty() {
        format!("Ch {}", (played.channel & 15) + 1)
    } else {
        played.name.clone()
    };

    for (i, ev) in played.events.into_iter().enumerate() {
        let abs_tick = base_tick + played.file_ticks.get(i).copied().unwrap_or_else(|| ev.tick());
        let (raw_ch, converted, forced_note_off) = match ev {
            TrackEvent::Hardware(HardwareEvent {
                tick,
                message: HardwareMessage::Rmg { bytes },
            }) => {
                let Some((ch, ev)) = TrackEvent::from_template(tick, &bytes) else {
                    continue;
                };
                if matches!(ev, TrackEvent::SysEx(_)) && !include_sysex {
                    continue;
                }
                (ch, ev, false)
            }
            TrackEvent::Hardware(_) => continue,
            TrackEvent::SysEx(s) => {
                if !include_sysex {
                    continue;
                }
                let ch = played.event_channels.get(i).copied().unwrap_or(played.channel) & 15;
                (ch, TrackEvent::SysEx(s), false)
            }
            other => {
                let forced = matches!(&other, TrackEvent::NoteOff(off) if off.forced);
                let ch = played.event_channels.get(i).copied().unwrap_or(played.channel) & 15;
                (ch, other, forced)
            }
        };

        let dest_ch = if let Some(cfg) = custom_map {
            let src = cfg.source(port, raw_ch);
            cfg.channels.get(src).copied().unwrap_or(raw_ch) & 15
        } else {
            plan.get(port, raw_ch).dest_channel & 15
        };

        let s = *seq;
        *seq += 1;
        out.push(StagedEvent {
            abs_tick,
            seq: s,
            port,
            source_channel: raw_ch & 15,
            dest_channel: dest_ch,
            slot,
            slot_name: slot_name.clone(),
            from_lead_in: false,
            item: ExportItem::Midi {
                event: converted,
                forced_note_off,
            },
        });
    }
}

fn convert_symbols(
    symbols: Vec<crate::play::ProjectedSymbol>,
    base_offset: i32,
    plan: &GmExportPlan,
    custom_map: Option<&ChannelConfig>,
    seq: &mut usize,
    out: &mut Vec<StagedEvent>,
) {
    for sym in symbols {
        let abs_tick = (sym.file_tick as i32 + base_offset).max(0) as u32;
        let port = sym.port.min(5);
        let raw_ch = sym.channel & 15;
        let dest_ch = if let Some(cfg) = custom_map {
            let src = cfg.source(port, raw_ch);
            cfg.channels.get(src).copied().unwrap_or(raw_ch) & 15
        } else {
            plan.get(port, raw_ch).dest_channel & 15
        };
        let s = *seq;
        *seq += 1;
        out.push(StagedEvent {
            abs_tick,
            seq: s,
            port,
            source_channel: raw_ch,
            dest_channel: dest_ch,
            slot: sym.slot,
            slot_name: String::new(),
            from_lead_in: false,
            item: ExportItem::Text {
                is_lyric: sym.is_lyric,
                text: sym.text,
            },
        });
    }
}

fn push_lead_in_setups(
    song: &SongData,
    pattern: Option<usize>,
    ignore_arrange_mutes: bool,
    include_sysex: bool,
    plan: &GmExportPlan,
    custom_cfg: Option<&ChannelConfig>,
    seq: &mut usize,
    staged: &mut Vec<StagedEvent>,
) {
    for setup in crate::play::opening_lead_in_setup(song, pattern, ignore_arrange_mutes) {
        if !include_sysex && matches!(setup.event, TrackEvent::SysEx(_)) {
            continue;
        }
        let raw_ch = setup.channel & 15;
        let dest_ch = if let Some(cfg) = custom_cfg {
            let src = cfg.source(setup.port, raw_ch);
            cfg.channels.get(src).copied().unwrap_or(raw_ch) & 15
        } else {
            plan.get(setup.port, raw_ch).dest_channel & 15
        };
        let s = *seq;
        *seq += 1;
        staged.push(StagedEvent {
            abs_tick: 0,
            seq: s,
            port: setup.port,
            source_channel: raw_ch,
            dest_channel: dest_ch,
            slot: setup.slot,
            slot_name: String::new(),
            from_lead_in: true,
            item: ExportItem::Midi {
                event: setup.event,
                forced_note_off: false,
            },
        });
    }
}

fn build_daw_conductor_track(
    song: &SongData,
    song_name: &str,
    tempo_changes: &[TempoChange],
    markers: &[(u32, String)],
    pickup: u32,
    song_end_tick: u32,
    opts: &MidiExportOptions,
) -> (Vec<u8>, usize, usize) {
    let scale = song.file_tick_scale.max(1) as u32;
    let mut events: Vec<(u32, u8, Vec<u8>)> = Vec::new(); // (tick, order, bytes)

    // 1. Song / Sequence Name (FF 03) at tick 0
    if !song_name.is_empty() {
        let name_bytes = song_name.as_bytes();
        let mut ev = vec![0xFF, 0x03];
        ev.extend_from_slice(&vlq(name_bytes.len() as u32));
        ev.extend_from_slice(name_bytes);
        events.push((0, 0, ev));
    }

    // 2. Time Signature meta-events (FF 58 04)
    if song.signatures.is_empty() {
        let (num, den) = song.time_signature;
        let dd = (den.max(1) as f32).log2().ceil() as u8;
        events.push((0, 1, vec![0xFF, 0x58, 0x04, num.clamp(1, 255) as u8, dd, 24, 8]));
    } else {
        for sig in &song.signatures {
            let tick = if sig.tick == 0 {
                0
            } else {
                sig.tick * scale + pickup
            };
            if song_end_tick > 0 && tick > song_end_tick && sig.tick > 0 {
                continue;
            }
            let dd = (sig.denominator.max(1) as f32).log2().ceil() as u8;
            events.push((
                tick,
                1,
                vec![0xFF, 0x58, 0x04, sig.numerator.clamp(1, 255) as u8, dd, 24, 8],
            ));
        }
    }

    // 3. Key Signature (FF 59 02 sf mi) at tick 0
    if opts.include_key_signature {
        if let Some((sf, minor)) = song.key_signature {
            events.push((0, 2, vec![0xFF, 0x59, 0x02, sf as u8, u8::from(minor)]));
        }
    }

    // 4. Tempo map (FF 51 03), deduplicated by tick (keeping last) and identical consecutive us/beat
    let mut tempo_by_tick: BTreeMap<u32, u32> = BTreeMap::new();
    if tempo_changes.is_empty() {
        let bpm = if song.tempo > 0.0 { song.tempo } else { 120.0 };
        let us = (60_000_000.0 / bpm).round() as u32;
        tempo_by_tick.insert(0, us);
    } else {
        for tc in tempo_changes {
            let tick = (tc.file_tick + pickup as i32).max(0) as u32;
            let bpm = if tc.bpm > 0.0 { tc.bpm } else { 120.0 };
            let us = (60_000_000.0 / bpm).round() as u32;
            tempo_by_tick.insert(tick, us);
        }
    }
    if !tempo_by_tick.contains_key(&0) {
        let bpm = if song.tempo > 0.0 { song.tempo } else { 120.0 };
        tempo_by_tick.insert(0, (60_000_000.0 / bpm).round() as u32);
    }
    let mut prev_us: Option<u32> = None;
    let mut tempo_count = 0usize;
    for (tick, us) in tempo_by_tick {
        if prev_us == Some(us) && tick > 0 {
            continue;
        }
        prev_us = Some(us);
        let b = us.to_be_bytes();
        events.push((tick, 3, vec![0xFF, 0x51, 0x03, b[1], b[2], b[3]]));
        tempo_count += 1;
    }

    // 5. Markers (FF 06)
    let mut marker_count = 0usize;
    if opts.include_markers {
        let mut last_marker: Option<(u32, String)> = None;
        for (tick, label) in markers {
            if label.is_empty() {
                continue;
            }
            if last_marker.as_ref().is_some_and(|(t, l)| *t == *tick && l == label) {
                continue;
            }
            last_marker = Some((*tick, label.clone()));
            let bytes = label.as_bytes();
            let mut ev = vec![0xFF, 0x06];
            ev.extend_from_slice(&vlq(bytes.len() as u32));
            ev.extend_from_slice(bytes);
            events.push((*tick, 4, ev));
            marker_count += 1;
        }
    }

    events.sort_by_key(|(tick, order, _)| (*tick, *order));

    let mut data = Vec::new();
    let mut last_tick = 0u32;
    for (tick, _, payload) in events {
        let delta = tick.saturating_sub(last_tick);
        last_tick = tick;
        data.extend_from_slice(&vlq(delta));
        data.extend_from_slice(&payload);
    }
    data.extend_from_slice(&vlq(0));
    data.extend_from_slice(&[0xFF, 0x2F, 0x00]);
    (wrap_track_chunk(&data), marker_count, tempo_count)
}

fn event_priority(item: &ExportItem) -> u8 {
    match item {
        ExportItem::Text { .. } => 0,
        ExportItem::Midi { event, .. } => match event {
            TrackEvent::SysEx(_) => 1,
            TrackEvent::ControlChange(cc) if cc.controller == 0 => 2,
            TrackEvent::ControlChange(cc) if cc.controller == 32 => 3,
            TrackEvent::ProgramChange(_) => 4,
            TrackEvent::ControlChange(_)
            | TrackEvent::PitchWheel(_)
            | TrackEvent::ChannelPressure(_)
            | TrackEvent::Aftertouch(_) => 5,
            TrackEvent::NoteOff(_) | TrackEvent::NoteOn(_) => 6,
            TrackEvent::Hardware(_) => 7,
        },
    }
}

#[derive(Default)]
struct TrackNoteCounters {
    notes: usize,
    controllers: usize,
    sysex: usize,
    hanging_fixed: usize,
    orphan_offs_dropped: usize,
    overlaps_resolved: usize,
    max_tick: u32,
}

#[derive(Default, Clone, Copy)]
struct KeyState {
    depth: u32,
    last_on_tick: u32,
}

fn push_midi_bytes(data: &mut Vec<u8>, delta: u32, ch: u8, ev: &TrackEvent) {
    match ev {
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
        TrackEvent::SysEx(e) => {
            data.extend_from_slice(&vlq(delta));
            data.push(0xF0);
            let payload = if e.data.first() == Some(&0xF0) {
                &e.data[1..]
            } else {
                &e.data
            };
            data.extend_from_slice(&vlq(payload.len() as u32));
            data.extend_from_slice(payload);
        }
        TrackEvent::Hardware(_) => {}
    }
}

fn encode_daw_track(
    track_name: &str,
    instrument_name: Option<&str>,
    port: u8,
    channel_prefix: Option<u8>,
    initial_setup: &[(u8, TrackEvent)],
    mut items: Vec<StagedEvent>,
    sanitize_notes: bool,
) -> (Vec<u8>, TrackNoteCounters) {
    let mut data = midi_track_name(track_name);
    if let Some(instr) = instrument_name.filter(|s| !s.is_empty()) {
        data.extend_from_slice(&[0, 0xFF, 0x04]);
        let bytes = instr.as_bytes();
        data.extend_from_slice(&vlq(bytes.len() as u32));
        data.extend_from_slice(bytes);
    }
    output_port(&mut data, port);
    if let Some(ch) = channel_prefix {
        data.extend_from_slice(&[0, 0xFF, 0x20, 0x01, ch & 15]);
    }

    let mut counters = TrackNoteCounters::default();
    let mut emitted_initial_pc: HashSet<(u8, u8)> = HashSet::new();
    for &(ch, ref ev) in initial_setup {
        push_midi_bytes(&mut data, 0, ch & 15, ev);
        if let TrackEvent::ProgramChange(pc) = ev {
            emitted_initial_pc.insert((ch & 15, pc.program & 0x7F));
        } else if let TrackEvent::ControlChange(_) = ev {
            counters.controllers += 1;
        }
    }

    items.sort_by_key(|e| (e.abs_tick, event_priority(&e.item), e.seq));

    let mut last_tick = 0u32;

    if !sanitize_notes {
        for ev in items {
            let delta = ev.abs_tick.saturating_sub(last_tick);
            last_tick = ev.abs_tick;
            counters.max_tick = counters.max_tick.max(ev.abs_tick);
            match &ev.item {
                ExportItem::Text { is_lyric, text } => {
                    let meta = if *is_lyric { 0x05 } else { 0x01 };
                    let bytes = text.as_bytes();
                    data.extend_from_slice(&vlq(delta));
                    data.extend_from_slice(&[0xFF, meta]);
                    data.extend_from_slice(&vlq(bytes.len() as u32));
                    data.extend_from_slice(bytes);
                }
                ExportItem::Midi { event, .. } => {
                    match event {
                        TrackEvent::NoteOn(n) if n.velocity > 0 => counters.notes += 1,
                        TrackEvent::ControlChange(_) => counters.controllers += 1,
                        TrackEvent::SysEx(_) => counters.sysex += 1,
                        _ => {}
                    }
                    push_midi_bytes(&mut data, delta, ev.dest_channel & 15, event);
                }
            }
        }
        data.extend_from_slice(&vlq(0));
        data.extend_from_slice(&[0xFF, 0x2F, 0x00]);
        return (wrap_track_chunk(&data), counters);
    }

    // Sanitized tick-by-tick encoder
    let mut key_states: BTreeMap<(u8, u8), KeyState> = BTreeMap::new();
    let mut deferred_offs: BTreeMap<u32, Vec<(u8, u8, u8)>> = BTreeMap::new();
    let mut sustain_down = [false; 16];

    let flush_deferred_until = |limit_tick: u32,
                                inclusive: bool,
                                deferred_offs: &mut BTreeMap<u32, Vec<(u8, u8, u8)>>,
                                key_states: &mut BTreeMap<(u8, u8), KeyState>,
                                data: &mut Vec<u8>,
                                last_tick: &mut u32,
                                max_tick: &mut u32| {
        let ready: Vec<u32> = deferred_offs
            .keys()
            .copied()
            .take_while(|&t| if inclusive { t <= limit_tick } else { t < limit_tick })
            .collect();
        for t in ready {
            if let Some(offs) = deferred_offs.remove(&t) {
                for (ch, key, vel) in offs {
                    let st = key_states.entry((ch, key)).or_default();
                    if st.depth > 0 {
                        st.depth -= 1;
                        if st.depth == 0 {
                            let delta = t.saturating_sub(*last_tick);
                            *last_tick = t;
                            *max_tick = (*max_tick).max(t);
                            data.extend_from_slice(&vlq(delta));
                            data.extend_from_slice(&[0x80 | ch, key, vel]);
                        }
                    }
                }
            }
        }
    };

    let mut i = 0usize;
    while i < items.len() {
        let tick = items[i].abs_tick;
        flush_deferred_until(
            tick,
            true,
            &mut deferred_offs,
            &mut key_states,
            &mut data,
            &mut last_tick,
            &mut counters.max_tick,
        );

        let mut j = i;
        while j < items.len() && items[j].abs_tick == tick {
            j += 1;
        }
        let slice = &items[i..j];
        i = j;

        // 1. Non-note events at `tick` (meta, sysex, CC0/CC32, PC, CC/PW/AT/CP)
        let mut seen_texts: HashSet<(bool, String)> = HashSet::new();
        // Group note events by (ch, key) preserving first appearance order at `tick`.
        struct NoteBucket {
            ch: u8,
            key: u8,
            offs: Vec<(u8, bool)>, // (velocity, forced)
            ons: Vec<u8>,          // velocity
        }
        let mut note_buckets: Vec<NoteBucket> = Vec::new();
        let mut bucket_index: HashMap<(u8, u8), usize> = HashMap::new();

        for ev in slice {
            let ch = ev.dest_channel & 15;
            match &ev.item {
                ExportItem::Text { is_lyric, text } => {
                    if !seen_texts.insert((*is_lyric, text.clone())) {
                        continue;
                    }
                    let meta = if *is_lyric { 0x05 } else { 0x01 };
                    let bytes = text.as_bytes();
                    let delta = tick.saturating_sub(last_tick);
                    last_tick = tick;
                    counters.max_tick = counters.max_tick.max(tick);
                    data.extend_from_slice(&vlq(delta));
                    data.extend_from_slice(&[0xFF, meta]);
                    data.extend_from_slice(&vlq(bytes.len() as u32));
                    data.extend_from_slice(bytes);
                }
                ExportItem::Midi {
                    event,
                    forced_note_off,
                } => match event {
                    TrackEvent::NoteOn(on) if on.velocity > 0 => {
                        let key = on.note & 0x7F;
                        let bi = *bucket_index.entry((ch, key)).or_insert_with(|| {
                            note_buckets.push(NoteBucket {
                                ch,
                                key,
                                offs: Vec::new(),
                                ons: Vec::new(),
                            });
                            note_buckets.len() - 1
                        });
                        note_buckets[bi].ons.push(on.velocity.clamp(1, 127));
                    }
                    TrackEvent::NoteOn(on) => {
                        let key = on.note & 0x7F;
                        let bi = *bucket_index.entry((ch, key)).or_insert_with(|| {
                            note_buckets.push(NoteBucket {
                                ch,
                                key,
                                offs: Vec::new(),
                                ons: Vec::new(),
                            });
                            note_buckets.len() - 1
                        });
                        note_buckets[bi].offs.push((0, *forced_note_off));
                    }
                    TrackEvent::NoteOff(off) => {
                        let key = off.note & 0x7F;
                        let bi = *bucket_index.entry((ch, key)).or_insert_with(|| {
                            note_buckets.push(NoteBucket {
                                ch,
                                key,
                                offs: Vec::new(),
                                ons: Vec::new(),
                            });
                            note_buckets.len() - 1
                        });
                        note_buckets[bi].offs.push((off.velocity & 0x7F, *forced_note_off));
                    }
                    TrackEvent::ProgramChange(pc) => {
                        let prog = pc.program & 0x7F;
                        if tick == 0 && emitted_initial_pc.contains(&(ch, prog)) {
                            continue;
                        }
                        let delta = tick.saturating_sub(last_tick);
                        last_tick = tick;
                        counters.max_tick = counters.max_tick.max(tick);
                        push_midi_bytes(&mut data, delta, ch, event);
                    }
                    TrackEvent::ControlChange(cc) => {
                        if cc.controller == 64 {
                            sustain_down[ch as usize] = cc.value >= 64;
                        }
                        counters.controllers += 1;
                        let delta = tick.saturating_sub(last_tick);
                        last_tick = tick;
                        counters.max_tick = counters.max_tick.max(tick);
                        push_midi_bytes(&mut data, delta, ch, event);
                    }
                    TrackEvent::SysEx(_) => {
                        counters.sysex += 1;
                        let delta = tick.saturating_sub(last_tick);
                        last_tick = tick;
                        counters.max_tick = counters.max_tick.max(tick);
                        push_midi_bytes(&mut data, delta, ch, event);
                    }
                    _ => {
                        let delta = tick.saturating_sub(last_tick);
                        last_tick = tick;
                        counters.max_tick = counters.max_tick.max(tick);
                        push_midi_bytes(&mut data, delta, ch, event);
                    }
                },
            }
        }

        // 2. Process note events at `tick` per (channel, key): NoteOffs then NoteOns
        for bucket in note_buckets {
            let st = key_states.entry((bucket.ch, bucket.key)).or_default();
            let mut off_idx = 0usize;

            if st.depth > 0 && !bucket.offs.is_empty() {
                if let Some(&(vel, _)) = bucket.offs.iter().find(|&&(_, forced)| forced) {
                    let delta = tick.saturating_sub(last_tick);
                    last_tick = tick;
                    counters.max_tick = counters.max_tick.max(tick);
                    data.extend_from_slice(&vlq(delta));
                    data.extend_from_slice(&[0x80 | bucket.ch, bucket.key, vel]);
                    st.depth = 0;
                    off_idx = bucket.offs.len();
                } else {
                    while off_idx < bucket.offs.len() && st.depth > 0 {
                        let (vel, _) = bucket.offs[off_idx];
                        off_idx += 1;
                        st.depth -= 1;
                        if st.depth == 0 {
                            let delta = tick.saturating_sub(last_tick);
                            last_tick = tick;
                            counters.max_tick = counters.max_tick.max(tick);
                            data.extend_from_slice(&vlq(delta));
                            data.extend_from_slice(&[0x80 | bucket.ch, bucket.key, vel]);
                        }
                    }
                }
            }

            if !bucket.ons.is_empty() {
                if bucket.ons.len() > 1 {
                    counters.overlaps_resolved += bucket.ons.len() - 1;
                }
                let best_vel = *bucket.ons.iter().max().unwrap();
                if st.depth > 0 {
                    // Close held note before retriggering on the same channel+key.
                    // Keep st.depth incremented so the earlier note's pending NoteOff
                    // consumes one depth level instead of prematurely cutting the new note.
                    counters.overlaps_resolved += 1;
                    let delta = tick.saturating_sub(last_tick);
                    last_tick = tick;
                    counters.max_tick = counters.max_tick.max(tick);
                    data.extend_from_slice(&vlq(delta));
                    data.extend_from_slice(&[0x80 | bucket.ch, bucket.key, 0]);
                }
                let delta = tick.saturating_sub(last_tick);
                last_tick = tick;
                counters.max_tick = counters.max_tick.max(tick);
                data.extend_from_slice(&vlq(delta));
                data.extend_from_slice(&[0x90 | bucket.ch, bucket.key, best_vel]);
                st.depth += 1;
                st.last_on_tick = tick;
                counters.notes += 1;

                // Any remaining NoteOffs at `tick` close this freshly started zero-length note at `tick + 1`.
                if off_idx < bucket.offs.len() {
                    let (vel, _) = bucket.offs[off_idx];
                    deferred_offs
                        .entry(tick + 1)
                        .or_default()
                        .push((bucket.ch, bucket.key, vel));
                    let extra_offs = bucket.offs.len() - off_idx - 1;
                    counters.orphan_offs_dropped += extra_offs;
                }
            } else if off_idx < bucket.offs.len() {
                counters.orphan_offs_dropped += bucket.offs.len() - off_idx;
            }
        }
    }

    // Flush any remaining deferred zero-length NoteOffs
    flush_deferred_until(
        u32::MAX,
        true,
        &mut deferred_offs,
        &mut key_states,
        &mut data,
        &mut last_tick,
        &mut counters.max_tick,
    );

    // Close any hanging notes that remained open at the end of the track
    let tail_base = last_tick;
    let hanging: Vec<((u8, u8), KeyState)> = key_states
        .into_iter()
        .filter(|&(_, st)| st.depth > 0)
        .collect();
    for ((ch, key), st) in hanging {
        let off_tick = tail_base.max(st.last_on_tick + 1);
        let delta = off_tick.saturating_sub(last_tick);
        last_tick = off_tick;
        counters.max_tick = counters.max_tick.max(off_tick);
        data.extend_from_slice(&vlq(delta));
        data.extend_from_slice(&[0x80 | ch, key, 0]);
        counters.hanging_fixed += 1;
    }

    // Release any sustain pedal still held down at the end of the track (at current last_tick)
    for (ch, down) in sustain_down.iter().enumerate() {
        if *down {
            counters.controllers += 1;
            data.extend_from_slice(&vlq(0));
            data.extend_from_slice(&[0xB0 | (ch as u8), 64, 0]);
        }
    }

    data.extend_from_slice(&vlq(0));
    data.extend_from_slice(&[0xFF, 0x2F, 0x00]);
    (wrap_track_chunk(&data), counters)
}

/// Export a `.SON` song into a Standard MIDI File with full structural & sanitizer diagnostics.
pub fn export_midi_detailed(
    song: &SongData,
    song_name: &str,
    opts: &MidiExportOptions,
) -> ExportReport {
    let scale = song.file_tick_scale.max(1) as u32;
    let ppqn = song.ticks_per_beat * scale as u16;
    let scope = resolve_scope(song, opts);
    let mutes_for_map = active_pattern_mutes(song, scope);
    let plan = build_gm_plan(song, mutes_for_map.as_ref(), opts.gm_mapping);

    let custom_cfg = opts
        .custom_map
        .as_ref()
        .filter(|(c, _)| matches!(c.channels.len(), 16 | MIDI_SOURCES) && c.channels.iter().all(|&ch| ch < 16))
        .map(|(c, _)| c);
    let mut pinned_custom = [false; MIDI_SOURCES];
    if let Some((cfg, overrides)) = &opts.custom_map {
        for &src in overrides {
            if usize::from(src) < cfg.channels.len() {
                pinned_custom[src as usize] = true;
            }
        }
    }

    let mut staged: Vec<StagedEvent> = Vec::new();
    let mut seq = 0usize;
    let mut tempo_changes: Vec<TempoChange> = Vec::new();
    let mut markers: Vec<(u32, String)> = Vec::new();
    let mut pickup = 0u32;
    let mut song_end_tick = 0u32;
    let scope_used;

    match scope {
        ResolvedScope::Arrangement => {
            scope_used = "arrangement".to_string();
            pickup = pickup_ticks(song);
            let open_len = open_final_row_file_len(song, opts.open_loop_repeats);
            let last_idx = song.arrangement.len().saturating_sub(1);

            for (row_idx, entry) in song.arrangement.iter().enumerate() {
                let row_base = (entry.file_tick_position + pickup as i32).max(0) as u32;
                let len_override = (row_idx == last_idx).then_some(open_len).flatten();
                let effective_len = len_override.unwrap_or(entry.file_length_ticks);
                song_end_tick = song_end_tick.max(row_base + effective_len);

                markers.push((row_base, arrange_row_marker_label(song, entry)));
                for pt in crate::play::row_tracks_for_len(song, row_idx, len_override) {
                    convert_play_track(pt, row_base, opts.include_sysex, &plan, custom_cfg, &mut seq, &mut staged);
                }
                if opts.include_text_and_lyrics {
                    let syms = crate::play::row_symbols_for_len(song, row_idx, len_override);
                    convert_symbols(syms, pickup as i32, &plan, custom_cfg, &mut seq, &mut staged);
                }
                if len_override.is_some() {
                    tempo_changes.extend(crate::play::row_tempo_map_for_len(song, row_idx, len_override));
                } else {
                    tempo_changes.extend(crate::play::row_tempo_map_for_len(song, row_idx, None));
                }
            }
            // Prepend song opening tempo at start_file_tick
            tempo_changes.insert(
                0,
                TempoChange::new(song.start_file_tick.min(0), scale, song.tempo),
            );
            if opts.chase_lead_in_setup {
                push_lead_in_setups(
                    song,
                    None,
                    false,
                    opts.include_sysex,
                    &plan,
                    custom_cfg,
                    &mut seq,
                    &mut staged,
                );
            }
        }
        ResolvedScope::Pattern(p) => {
            scope_used = format!("pattern:{p}");
            let len = effective_pattern_file_len(song, p, true, opts.open_loop_repeats);
            song_end_tick = len;
            markers.push((
                0,
                sanitize_pattern_label(
                    song.patterns.get(p).map(|pat| pat.name.as_str()).unwrap_or(""),
                    p,
                ),
            ));
            for pt in crate::play::pattern_tracks_for_len(song, p, len, true) {
                convert_play_track(pt, 0, opts.include_sysex, &plan, custom_cfg, &mut seq, &mut staged);
            }
            if opts.include_text_and_lyrics {
                let syms = crate::play::pattern_symbols_for_len(song, p, len, true);
                convert_symbols(syms, 0, &plan, custom_cfg, &mut seq, &mut staged);
            }
            tempo_changes = crate::play::pattern_tempo_map_for_len(song, p, len, true);
            if opts.chase_lead_in_setup {
                push_lead_in_setups(
                    song,
                    Some(p),
                    true,
                    opts.include_sysex,
                    &plan,
                    custom_cfg,
                    &mut seq,
                    &mut staged,
                );
            }
        }
        ResolvedScope::AllPatterns => {
            scope_used = "all-patterns".to_string();
            let populated = list_populated_patterns(song, opts.include_sysex);
            let mut cursor = 0u32;
            for (idx, p) in populated.iter().copied().enumerate() {
                let len = effective_pattern_file_len(song, p, true, opts.open_loop_repeats);
                markers.push((
                    cursor,
                    sanitize_pattern_label(
                        song.patterns.get(p).map(|pat| pat.name.as_str()).unwrap_or(""),
                        p,
                    ),
                ));
                for pt in crate::play::pattern_tracks_for_len(song, p, len, true) {
                    convert_play_track(pt, cursor, opts.include_sysex, &plan, custom_cfg, &mut seq, &mut staged);
                }
                if opts.include_text_and_lyrics {
                    let syms = crate::play::pattern_symbols_for_len(song, p, len, true);
                    convert_symbols(syms, cursor as i32, &plan, custom_cfg, &mut seq, &mut staged);
                }
                for mut tc in crate::play::pattern_tempo_map_for_len(song, p, len, true) {
                    tc.file_tick += cursor as i32;
                    tempo_changes.push(tc);
                }
                if idx == 0 && opts.chase_lead_in_setup {
                    push_lead_in_setups(
                        song,
                        Some(p),
                        true,
                        opts.include_sysex,
                        &plan,
                        custom_cfg,
                        &mut seq,
                        &mut staged,
                    );
                }
                cursor = cursor.saturating_add(len);
            }
            song_end_tick = cursor;
        }
    }

    // Separate suppressed program/bank changes & deduplicate lead-in setup at tick 0 against
    // explicit bar-1 events on the same (port, dest_channel).
    let mut explicit_tick0: HashSet<(u8, u8, SetupKey)> = HashSet::new();
    for ev in &staged {
        if ev.abs_tick != 0 || ev.from_lead_in {
            continue;
        }
        if let ExportItem::Midi { event, .. } = &ev.item {
            if let Some(k) = setup_key(event) {
                explicit_tick0.insert((ev.port, ev.dest_channel, k));
            }
        }
    }

    // Track last lead-in setup per (port, dest_channel, SetupKey) so lead-in chases to its final state
    let mut lead_in_winners: HashMap<(u8, u8, SetupKey), usize> = HashMap::new();
    for ev in &staged {
        if !ev.from_lead_in {
            continue;
        }
        if let ExportItem::Midi { event, .. } = &ev.item {
            if let Some(k) = setup_key(event) {
                lead_in_winners.insert((ev.port, ev.dest_channel, k), ev.seq);
            }
        }
    }

    staged.retain(|ev| {
        if let ExportItem::Midi { event, .. } = &ev.item {
            let is_pc_or_bank = matches!(
                event,
                TrackEvent::ProgramChange(_)
                    | TrackEvent::ControlChange(ControlChangeEvent {
                        controller: 0 | 32,
                        ..
                    })
            );
            if is_pc_or_bank {
                if let Some(cfg) = custom_cfg {
                    let src = cfg.source(ev.port, ev.source_channel);
                    if pinned_custom[src] {
                        return false;
                    }
                } else if plan.get(ev.port, ev.source_channel).suppress_source_pc {
                    return false;
                }
            }
            if ev.from_lead_in {
                if let Some(k) = setup_key(event) {
                    if explicit_tick0.contains(&(ev.port, ev.dest_channel, k)) {
                        return false;
                    }
                    if lead_in_winners.get(&(ev.port, ev.dest_channel, k)) != Some(&ev.seq) {
                        return false;
                    }
                }
            }
        }
        true
    });

    let (conductor_chunk, marker_count, tempo_count) = build_daw_conductor_track(
        song,
        song_name,
        &tempo_changes,
        &markers,
        pickup,
        song_end_tick,
        opts,
    );

    let mut chunks = vec![conductor_chunk];
    let mut track_summaries = Vec::new();
    let mut total_notes = 0usize;
    let mut total_hanging_fixed = 0usize;
    let mut total_orphan_offs_dropped = 0usize;
    let mut total_overlaps_resolved = 0usize;
    let mut total_max_tick = song_end_tick;

    match opts.layout {
        TrackLayout::ByChannel => {
            #[derive(Default)]
            struct Lane {
                events: Vec<StagedEvent>,
                has_notes: bool,
                has_sysex: bool,
                sources: BTreeSet<u8>,
            }
            let mut lanes: BTreeMap<(u8, u8), Lane> = BTreeMap::new();
            let mut sysex_lanes: BTreeMap<u8, Vec<StagedEvent>> = BTreeMap::new();

            for ev in staged {
                let lane = lanes.entry((ev.port, ev.dest_channel)).or_default();
                lane.sources.insert(ev.source_channel);
                match &ev.item {
                    ExportItem::Midi {
                        event: TrackEvent::NoteOn(n),
                        ..
                    } if n.velocity > 0 => lane.has_notes = true,
                    ExportItem::Midi {
                        event: TrackEvent::SysEx(_),
                        ..
                    } => lane.has_sysex = true,
                    _ => {}
                }
                lane.events.push(ev);
            }

            for ((port, dest_ch), lane) in lanes {
                if !lane.has_notes && !opts.include_setup_only_channels {
                    if opts.include_sysex && lane.has_sysex {
                        let sysex_events: Vec<StagedEvent> = lane
                            .events
                            .into_iter()
                            .filter(|e| {
                                matches!(
                                    e.item,
                                    ExportItem::Midi {
                                        event: TrackEvent::SysEx(_),
                                        ..
                                    }
                                )
                            })
                            .collect();
                        sysex_lanes.entry(port).or_default().extend(sysex_events);
                    }
                    continue;
                }
                // Pick primary source plan contributing to this lane (prefer the source that sent notes or matches dest_ch)
                let primary_src = lane
                    .sources
                    .iter()
                    .copied()
                    .find(|&s| plan.get(port, s).used_for_notes)
                    .or_else(|| {
                        lane.sources
                            .contains(&dest_ch)
                            .then_some(dest_ch)
                    })
                    .or_else(|| lane.sources.iter().next().copied())
                    .unwrap_or(dest_ch);
                let src_plan = plan.get(port, primary_src);

                let mut initial_setup: Vec<(u8, TrackEvent)> = Vec::new();
                let mut track_name = src_plan.track_name.clone();
                let mut instr_name = src_plan.instrument_name.clone();
                let mut report_program: Option<u8> = None;

                let mut is_drum = dest_ch == GM_DRUM_CHANNEL && src_plan.is_drum;

                if let Some(cfg) = custom_cfg {
                    let cfg_src = cfg.source(port, primary_src);
                    let prog = cfg.programs.get(cfg_src).copied().unwrap_or(0) & 0x7F;
                    if dest_ch == GM_DRUM_CHANNEL {
                        is_drum = true;
                        instr_name = Some("GM Drums".to_string());
                    } else if pinned_custom[cfg_src] {
                        initial_setup.push((
                            dest_ch,
                            TrackEvent::ProgramChange(ProgramChangeEvent {
                                tick: 0,
                                program: prog,
                                comment: None,
                            }),
                        ));
                        report_program = Some(prog);
                        instr_name = gm_instrument_name(prog).map(str::to_string);
                    }
                    // Only emit CC7/CC10 if custom_map explicitly differs from song's default channel_config
                    let def_vol = song.channel_config.volumes.get(cfg_src).copied().unwrap_or(100);
                    let cur_vol = cfg.volumes.get(cfg_src).copied().unwrap_or(def_vol);
                    if cur_vol != def_vol {
                        initial_setup.push((
                            dest_ch,
                            TrackEvent::ControlChange(ControlChangeEvent {
                                tick: 0,
                                controller: 7,
                                value: cur_vol.min(127),
                            }),
                        ));
                    }
                    let def_pan = song.channel_config.pans.get(cfg_src).copied().unwrap_or(64);
                    let cur_pan = cfg.pans.get(cfg_src).copied().unwrap_or(def_pan);
                    if cur_pan != def_pan {
                        initial_setup.push((
                            dest_ch,
                            TrackEvent::ControlChange(ControlChangeEvent {
                                tick: 0,
                                controller: 10,
                                value: cur_pan.min(127),
                            }),
                        ));
                    }
                } else if dest_ch != GM_DRUM_CHANNEL {
                    if let Some(prog) = src_plan.pin_program {
                        initial_setup.push((
                            dest_ch,
                            TrackEvent::ProgramChange(ProgramChangeEvent {
                                tick: 0,
                                program: prog & 0x7F,
                                comment: None,
                            }),
                        ));
                        report_program = Some(prog & 0x7F);
                    }
                }

                if report_program.is_none() && dest_ch != GM_DRUM_CHANNEL {
                    report_program = lane.events.iter().find_map(|ev| match &ev.item {
                        ExportItem::Midi {
                            event: TrackEvent::ProgramChange(pc),
                            ..
                        } => Some(pc.program & 0x7F),
                        _ => None,
                    });
                }

                if port > 0 && track_name.starts_with("Ch ") {
                    track_name = format!("{} {track_name}", (b'A' + port) as char);
                }

                let (chunk, c) = encode_daw_track(
                    &track_name,
                    opts.emit_instrument_names.then(|| instr_name.as_deref()).flatten(),
                    port,
                    opts.emit_channel_prefix.then_some(dest_ch),
                    &initial_setup,
                    lane.events,
                    opts.sanitize_notes,
                );
                total_notes += c.notes;
                total_hanging_fixed += c.hanging_fixed;
                total_orphan_offs_dropped += c.orphan_offs_dropped;
                total_overlaps_resolved += c.overlaps_resolved;
                total_max_tick = total_max_tick.max(c.max_tick);
                chunks.push(chunk);
                track_summaries.push(ExportedTrackSummary {
                    name: track_name,
                    instrument: instr_name,
                    port,
                    channel: Some(dest_ch),
                    program: report_program,
                    is_drum,
                    notes: c.notes,
                    controllers: c.controllers,
                    sysex: c.sysex,
                });
            }

            for (port, events) in sysex_lanes {
                if events.is_empty() {
                    continue;
                }
                let name = if port == 0 {
                    "SysEx Setup".to_string()
                } else {
                    format!("SysEx Setup {}", (b'A' + port) as char)
                };
                let (chunk, c) = encode_daw_track(
                    &name,
                    None,
                    port,
                    None,
                    &[],
                    events,
                    opts.sanitize_notes,
                );
                total_notes += c.notes;
                total_hanging_fixed += c.hanging_fixed;
                total_orphan_offs_dropped += c.orphan_offs_dropped;
                total_overlaps_resolved += c.overlaps_resolved;
                total_max_tick = total_max_tick.max(c.max_tick);
                chunks.push(chunk);
                track_summaries.push(ExportedTrackSummary {
                    name,
                    instrument: None,
                    port,
                    channel: None,
                    program: None,
                    is_drum: false,
                    notes: c.notes,
                    controllers: c.controllers,
                    sysex: c.sysex,
                });
            }
        }
        TrackLayout::BySlot => {
            struct SlotLane {
                name: String,
                port: u8,
                dest_ch: u8,
                source_ch: u8,
                events: Vec<StagedEvent>,
                has_notes: bool,
                has_sysex: bool,
            }
            let mut order: Vec<u16> = Vec::new();
            let mut by_slot: HashMap<u16, SlotLane> = HashMap::new();
            for ev in staged {
                let lane = by_slot.entry(ev.slot).or_insert_with(|| {
                    order.push(ev.slot);
                    let name = if ev.slot_name.is_empty() {
                        plan.get(ev.port, ev.source_channel).track_name.clone()
                    } else {
                        ev.slot_name.clone()
                    };
                    SlotLane {
                        name,
                        port: ev.port,
                        dest_ch: ev.dest_channel,
                        source_ch: ev.source_channel,
                        events: Vec::new(),
                        has_notes: false,
                        has_sysex: false,
                    }
                });
                match &ev.item {
                    ExportItem::Midi {
                        event: TrackEvent::NoteOn(n),
                        ..
                    } if n.velocity > 0 => lane.has_notes = true,
                    ExportItem::Midi {
                        event: TrackEvent::SysEx(_),
                        ..
                    } => lane.has_sysex = true,
                    _ => {}
                }
                lane.events.push(ev);
            }
            for slot in order {
                let Some(lane) = by_slot.remove(&slot) else { continue };
                if !lane.has_notes && !(opts.include_setup_only_channels || (opts.include_sysex && lane.has_sysex)) {
                    continue;
                }
                let src_plan = plan.get(lane.port, lane.source_ch);
                let mut initial_setup = Vec::new();
                if lane.dest_ch != GM_DRUM_CHANNEL {
                    if let Some(prog) = src_plan.pin_program {
                        initial_setup.push((
                            lane.dest_ch,
                            TrackEvent::ProgramChange(ProgramChangeEvent {
                                tick: 0,
                                program: prog,
                                comment: None,
                            }),
                        ));
                    }
                }
                let instr = src_plan.instrument_name.clone();
                let is_drum = lane.dest_ch == GM_DRUM_CHANNEL && src_plan.is_drum;
                let (chunk, c) = encode_daw_track(
                    &lane.name,
                    opts.emit_instrument_names.then(|| instr.as_deref()).flatten(),
                    lane.port,
                    opts.emit_channel_prefix.then_some(lane.dest_ch),
                    &initial_setup,
                    lane.events,
                    opts.sanitize_notes,
                );
                total_notes += c.notes;
                total_hanging_fixed += c.hanging_fixed;
                total_orphan_offs_dropped += c.orphan_offs_dropped;
                total_overlaps_resolved += c.overlaps_resolved;
                total_max_tick = total_max_tick.max(c.max_tick);
                chunks.push(chunk);
                track_summaries.push(ExportedTrackSummary {
                    name: lane.name,
                    instrument: instr,
                    port: lane.port,
                    channel: Some(lane.dest_ch),
                    program: src_plan.pin_program,
                    is_drum,
                    notes: c.notes,
                    controllers: c.controllers,
                    sysex: c.sysex,
                });
            }
        }
        TrackLayout::ByPort => {
            let mut by_port: [Vec<StagedEvent>; 6] = Default::default();
            for ev in staged {
                by_port[ev.port.min(5) as usize].push(ev);
            }
            for (port, events) in by_port.into_iter().enumerate() {
                if events.is_empty() {
                    continue;
                }
                let name = format!("Port {}", (b'A' + port as u8) as char);
                let (chunk, c) = encode_daw_track(
                    &name,
                    None,
                    port as u8,
                    None,
                    &[],
                    events,
                    opts.sanitize_notes,
                );
                total_notes += c.notes;
                total_hanging_fixed += c.hanging_fixed;
                total_orphan_offs_dropped += c.orphan_offs_dropped;
                total_overlaps_resolved += c.overlaps_resolved;
                total_max_tick = total_max_tick.max(c.max_tick);
                chunks.push(chunk);
                track_summaries.push(ExportedTrackSummary {
                    name,
                    instrument: None,
                    port: port as u8,
                    channel: None,
                    program: None,
                    is_drum: false,
                    notes: c.notes,
                    controllers: c.controllers,
                    sysex: c.sysex,
                });
            }
        }
    }

    let track_count = chunks.len();
    let bytes = build_smf_file(ppqn, &chunks);

    ExportReport {
        bytes,
        ppqn,
        track_count,
        note_count: total_notes,
        total_ticks: total_max_tick,
        scope_used,
        markers: marker_count,
        tempo_changes: tempo_count,
        hanging_notes_fixed: total_hanging_fixed,
        orphan_offs_dropped: total_orphan_offs_dropped,
        overlaps_resolved: total_overlaps_resolved,
        tracks: track_summaries,
    }
}
