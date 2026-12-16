//! App-facing song data: the shape the web player and MIDI exporter consume.
//!
//! These types are a *view* built from a [`crate::image::SonImage`] by
//! [`crate::view::build_song_data`]. Ticks are relative to the start of
//! bar 1 and normalised to 192 per quarter note. With the `wasm` feature the
//! types serialise to camelCase JSON matching `lib/son-parser/types.ts`.

#[cfg(feature = "wasm")]
use serde::Serialize;

use crate::song::TrackParams;

/// A tempo change at an absolute song position.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TempoChange {
    /// Whole view ticks, retained for consumers displaying bar positions.
    pub tick: u32,
    /// Signed on a source track because a change can precede bar 1.
    pub file_tick: i32,
    pub bpm: f64,
}

impl TempoChange {
    pub(crate) fn new(file_tick: i32, scale: u32, bpm: f64) -> Self {
        Self { tick: file_tick.max(0) as u32 / scale.max(1), file_tick, bpm }
    }
}

/// Top-level song data for playback and the UI.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SongData {
    pub human_touch_sync: bool,
    /// Indexed once with the rest of the playback view.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub reference: Option<crate::timecode::Reference>,
    /// Alesis HR-16 pattern memory and scheduled selections.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub hr16: Option<crate::hr16::Setup>,
    /// Kawai K1 Single and Multi patches, plus scheduled selections.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub kawai_k1: Option<crate::kawai_k1::Setup>,
    /// Roland U-20/U-220 sound, timbre and rhythm banks.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub roland_u20: Option<crate::roland_u20::Setup>,
    /// Roland GS Sound Canvas patch, controller and drum map assignments.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub sound_canvas: Option<crate::sound_canvas::Setup>,
    /// Korg M1 bank contents and the scheduled messages that select them.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub korg_m1: Option<crate::korg_m1::Setup>,
    /// Tracks of the active pattern.
    pub tracks: Vec<Track>,
    /// Patterns 0..=highest used; `patterns[n]` is pattern number n.
    pub patterns: Vec<Pattern>,
    pub active_pattern_index: usize,
    pub arrangement: Vec<ArrangementEntry>,
    /// Bar boundary where START begins in Arrange mode. A partial bar
    /// before the first P_PATT is heard as silence with clock and click.
    pub start_tick: u32,
    /// Signed file position of START, including any silence before a pickup.
    pub start_file_tick: i32,
    /// An explicit P_PATT 0 ends playback at this view tick. Otherwise
    /// the last visible row is an estimate of a useful listening window.
    pub stop_tick: Option<u32>,
    /// 3.21 transport bounds, independent of a saved arrangement Stop.
    pub atari_stop: crate::play::AtariStop,
    pub stop_file_tick: Option<i32>,
    /// Chains replaced on the stopping tick do not get the final interrupt.
    pub stop_mask: u8,
    pub ticks_per_beat: u16,
    pub ticks_per_measure: u16,
    pub total_ticks: u32,
    /// Names of channels 1-16 on port A.
    pub instrument_names: Vec<String>,
    /// Channel labels on each of the six output ports, A through F.
    pub port_instrument_names: Vec<Vec<String>>,
    pub tempo: f64,
    pub channel_config: ChannelConfig,
    pub header_config: HeaderConfig,
    pub track_groups: TrackGroupMapping,
    pub tempo_map: Vec<TempoChange>,
    /// Time signature numerator and denominator.
    pub time_signature: (u16, u16),
    /// File ticks per view tick: 1, or 2 for songs in 1/1536 resolution.
    /// Tick-valued track parameters (delay) are in file ticks.
    pub file_tick_scale: u8,
    /// Cycle, click, count-in and locators as stored in the song.
    pub transport: crate::edit::Transport,
    /// Time signatures in order; the first starts at tick 0.
    pub signatures: Vec<crate::edit::SignatureChange>,
    /// Dominant melodic key signature `(sharps_flats: -7..=7, minor)` inferred from track staff styles.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub key_signature: Option<(i8, bool)>,
    /// True when `.SON` header `0x324` (`ARRANGE` switch) is ON.
    pub arrange_mode: bool,
    /// Arrange cursor used by Pattern mode. This is runtime selection,
    /// including the chain from a previous row when still playing.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub pattern_mute_source: (usize, Option<u8>),
    /// True when `.SON` header `0x32B` bit 0 (`32 Track/Pattern`) is ON.
    pub tracks_32_mode: bool,
    /// True when `.SON` header `0x32B` bit 5 (`TRUE Program` locate chase) is ON.
    pub true_program: bool,
    /// True when `.SON` header `0x32B` bit 6 (`TRUE Volume` CC7 locate chase) is ON.
    pub true_volume: bool,
    /// Target for a swap with Undo Slot 2, including an empty previous track.
    pub undo_slot: u16,
    /// An independent physical track is available in Undo slot 2.
    pub has_saved_take: bool,
    /// Things in this file the library does not handle yet.
    pub warnings: Vec<String>,
}

/// Number of source addresses on ports A through F.
pub const MIDI_SOURCES: usize = 6 * 16;

/// Independent defaults for each output, indexed by port * 16 + channel.
/// Destinations remain 0..15 on that port. The .SON header has no such
/// table. Initial patches come from each source's first Program event.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize, serde::Deserialize))]
pub struct ChannelConfig {
    pub channels: Vec<u8>,
    pub programs: Vec<u8>,
    pub volumes: Vec<u8>,
    pub pans: Vec<u8>,
}

impl ChannelConfig {
    pub(crate) fn source(&self, port: u8, channel: u8) -> usize {
        // Accept legacy 16-channel maps shared across all six ports.
        let base = if self.channels.len() == MIDI_SOURCES { usize::from(port.min(5)) * 16 } else { 0 };
        base + usize::from(channel & 15)
    }
}

/// Transport settings shown in the UI.
#[derive(Debug, Clone, Default)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct HeaderConfig {
    pub quantize_value: u16,
    pub loop_enabled: bool,
    pub auto_quantize: bool,
    pub flags_byte: u8,
    pub click_track: bool,
    pub metronome_prescale: u8,
    pub precount_bars: u8,
    pub active_track_mask: u16,
    pub display_mode: u8,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct TrackGroupMapping {
    pub groups: Vec<u8>,
}

/// Event-type filters of a track (header +1).
#[derive(Debug, Clone, Default, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TrackFilters {
    /// Header +0 bit 1 (`N:0x1466a`): drop events whose channel != track channel.
    #[cfg_attr(feature = "wasm", serde(default))]
    pub channel_filter: bool,
    pub note_filter: bool,
    pub aftertouch_filter: bool,
    pub cc_filter: bool,
    pub program_filter: bool,
    pub channel_pressure_filter: bool,
    pub pitch_wheel_filter: bool,
    pub sysex_filter: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TrackConfig {
    pub filters: TrackFilters,
    /// 0 = events keep their own channel, 1-16 = forced channel.
    pub midi_channel: u8,
    /// 0 = port A .. 5 = port F.
    pub midi_port: u8,
    pub note_range_low: u8,
    pub note_range_high: u8,
}

/// A track of a pattern.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct Track {
    pub name: String,
    /// An unterminated slot. The intact prefix is playable but read-only.
    pub recovered: bool,
    /// Effective MIDI channel, 0-15.
    pub channel: u8,
    /// Position within the pattern, 0-15.
    pub track_index: u8,
    /// Slot in the file's slot table.
    pub slot: u16,
    pub track_config: Option<TrackConfig>,
    /// Length of the track's loop in ticks (position of its loop marker);
    /// 0 = the track plays once. Events at or after this point never sound.
    pub loop_ticks: u32,
    /// False when the song disables arrangement transpose for this track's
    /// effective channel (header 0x42, one channel mask per port).
    pub arrange_transpose: bool,
    /// Full 16-bit Disable Arrange Transpose mask for this track's port
    /// (`hdr 0x042 + 4 * port`, `N:0x17b62`) used per-event during playback.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub arrange_transpose_off_mask: u16,
    /// `events` as the program plays them: the track's event filters, channel
    /// filter, note range, transpose, compress and velocity applied. Mute,
    /// delay and loop are not applied here; see [`crate::view::row_events`].
    pub played: Vec<TrackEvent>,
    /// The editor uses whole view ticks. The scheduler keeps the original
    /// positions so odd 1/1536 ticks and negative delays survive playback.
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub(crate) timing: PlaybackTiming,
    /// Final output channel (0..=15) for each event in `played` (`N:0x1464c`).
    pub played_channels: Vec<u8>,
    /// Playback parameters from the track header (not applied to `events`).
    /// Played events stored before bar 1 of the pattern, in order; `tick` is
    /// the distance before bar 1. They sound only when the pattern starts
    /// early enough (an arrangement entry with an upbeat, or a track delay).
    pub lead_in: Vec<TrackEvent>,
    /// Final output channel (0..=15) for each event in `lead_in` (`N:0x1464c`).
    pub lead_in_channels: Vec<u8>,
    pub params: TrackParams,
    pub events: Vec<TrackEvent>,
    /// Tempo events of the track, at pattern ticks.
    pub tempo_events: Vec<TempoChange>,
    /// Score symbols (text, lyrics, chords, dynamics, slurs, lines).
    pub symbols: Vec<crate::edit::Symbol>,
}

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct Pattern {
    /// Pattern number, 0-99 (0 is the stop pattern).
    pub index: usize,
    pub name: String,
    pub tracks: Vec<Track>,
    pub total_ticks: u32,
}

/// Pattern numbers playing in chains a-d (0 = stopped).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct ArrangementColumns {
    pub a: u8,
    pub b: u8,
    pub c: u8,
    pub d: u8,
}

/// A pattern sounding in one chain during an arrangement row.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ChainPlay {
    /// 0 = chain a .. 3 = chain d.
    pub chain: u8,
    /// Pattern number.
    pub pattern: u8,
    /// Song tick of the entry that started this chain. Other chains may
    /// split it into several rows without restarting the playing tracks.
    pub start_tick: u32,
    pub start_file_tick: i32,
    /// Pattern tick that falls on the start of the row: 0 if the pattern
    /// starts with this row, positive if the chain has been playing it since
    /// an earlier row, negative while an upbeat is still running.
    pub offset_ticks: i32,
    pub offset_file_ticks: i32,
    /// Bit n set = track n+1 of the pattern is muted in this entry.
    pub mute_mask: u16,
    /// Tracks 17..32 mute mask in 32-track mode (`ext3[4..5]`, `N:0x16b20`).
    pub mute_mask_hi: u16,
    /// True when 32-track mode is active and this chain (`0..=2`, `pattern <= 98`)
    /// still owns its upper bank (`chain + 1`) for tracks 17..32 (`N:0x16b5e`).
    pub upper_active: bool,
    /// Transpose of the entry in semitones.
    pub transpose: i8,
}

/// One row of the arrangement: everything that starts at one position.
#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ArrangementEntry {
    /// Number of the pattern the player follows for this row.
    pub pattern_index: usize,
    /// 1-based bar number.
    pub bar: u32,
    /// Length in bars (rounded up).
    pub length: u32,
    pub tick_position: u32,
    pub length_ticks: u32,
    /// Unrounded row start and duration in 192 or 384 PPQN file ticks.
    /// The older whole-tick fields clamp before bar 1. Use this signed
    /// value for playback and editing.
    pub file_tick_position: i32,
    pub file_length_ticks: u32,
    pub name: String,
    pub columns: ArrangementColumns,
    /// Every chain sounding during this row, chain a first.
    pub chains: Vec<ChainPlay>,
}

/// Only records delayed by an earlier interrupt need to be reconsidered
/// if a cut starts inside a busy group. Include silent or filtered records.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Deferred {
    pub written: i32,
    pub due: i32,
    pub immediate: bool,
    pub output: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct PlaybackTiming {
    pub delayed: Vec<Deferred>,
    pub delayed_lead: Vec<Deferred>,
    pub main: Vec<i32>,
    pub lead_in: Vec<i32>,
    pub loop_len: i32,
    /// Actual P_FLAG interrupt relative to loop start. Concurrent
    /// releases can occupy interrupts beyond the nominal wrap point.
    pub loop_edge: i32,
    /// File ticks for subsequent passes, adjusted for P_FLAG processing.
    pub repeated: Vec<i32>,
    pub repeated_lead: Vec<i32>,
    /// File tick, target track (0..15), mute on/off.
    pub mutes: Vec<(i32, u8, bool)>,
}

impl Track {
    /// Exact signed positions after interrupt scheduling, parallel to
    /// `lead_in` then `played`. Excludes track delay and arrangement offsets.
    pub fn playback_file_ticks(&self) -> impl Iterator<Item = i32> + '_ {
        self.timing.lead_in.iter().chain(&self.timing.main).copied()
    }
}

/// These messages belong to the device, not to the internal GM voices.
/// Keep mixer commands symbolic until dispatch because a mute or restore can
/// depend on another track's fader earlier in the stream.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(tag = "kind", rename_all = "camelCase"))]
pub enum HardwareMessage {
    Touch { write: crate::tempo::TouchWrite },
    Rmg { bytes: Vec<u8> },
    Mixer { event: crate::rmg::MidiMixerEvent },
    Handshake { handshake: crate::sysex::SysExHandshake },
    SongSelect { song: u8 },
    /// P_USER 100. Channel bit 3 supplies the high bit of the byte.
    MidiByte { value: u8 },
    /// P_USER 101 changes the automatic MIDI clock after this tick.
    ClockSwitch { enabled: bool },
    /// P_USER 31..34 switches arrangement column C(2), D(3), A(0), B(1) to `pattern` (0 = stop).
    PatternSwitch { column: u8, pattern: u8 },
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct HardwareEvent {
    pub tick: u32,
    pub message: HardwareMessage,
}

/// Playable MIDI events.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(tag = "type"))]
pub enum TrackEvent {
    #[cfg_attr(feature = "wasm", serde(rename = "note_on"))]
    NoteOn(NoteOnEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "note_off"))]
    NoteOff(NoteOffEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "aftertouch"))]
    Aftertouch(AftertouchEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "control_change"))]
    ControlChange(ControlChangeEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "program_change"))]
    ProgramChange(ProgramChangeEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "channel_pressure"))]
    ChannelPressure(ChannelPressureEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "pitch_wheel"))]
    PitchWheel(PitchWheelEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "sysex"))]
    SysEx(SysExEvent),
    #[cfg_attr(feature = "wasm", serde(rename = "hardware"))]
    Hardware(HardwareEvent),
}

impl TrackEvent {
    pub(crate) fn channel_message(tick: u32, kind: u8, a: u8, b: u8) -> Self {
        match kind {
            8 => TrackEvent::NoteOff(NoteOffEvent { tick, note: a, velocity: b, via_note_on: false, forced: false }),
            9 if b == 0 => TrackEvent::NoteOff(NoteOffEvent { tick, note: a, velocity: 0, via_note_on: true, forced: false }),
            9 => TrackEvent::NoteOn(NoteOnEvent { tick, note: a, velocity: b }),
            0xA => TrackEvent::Aftertouch(AftertouchEvent { tick, note: a, pressure: b }),
            0xB => TrackEvent::ControlChange(ControlChangeEvent { tick, controller: a, value: b }),
            0xC => TrackEvent::ProgramChange(ProgramChangeEvent { tick, program: a, comment: None }),
            0xD => TrackEvent::ChannelPressure(ChannelPressureEvent { tick, pressure: a }),
            0xE => TrackEvent::PitchWheel(PitchWheelEvent {
                tick,
                value: (((b as i16) << 7) | a as i16) - 8192,
            }),
            _ => unreachable!("expected a MIDI channel message"),
        }
    }

    /// RMG encodes the channel in the evaluated status, independent of
    /// the host track. Validate the complete frame before exporting it.
    pub(crate) fn from_template(tick: u32, bytes: &[u8]) -> Option<(u8, Self)> {
        let (&status, data) = bytes.split_first()?;
        if status == 0xf0 {
            let payload = data.strip_suffix(&[0xf7])?;
            if payload.is_empty() || payload.iter().any(|&x| x > 127) {
                return None;
            }
            return Some((0, Self::SysEx(SysExEvent { tick, data: bytes.to_vec(), waits: vec![] })));
        }
        let kind = status >> 4;
        let size = if matches!(kind, 12 | 13) { 1 } else { 2 };
        if !(8..=14).contains(&kind) || data.len() != size || data.iter().any(|&x| x > 127) {
            return None;
        }
        Some((status & 15, Self::channel_message(tick, kind, data[0], data.get(1).copied().unwrap_or(0))))
    }

    pub fn tick(&self) -> u32 {
        match self {
            TrackEvent::NoteOn(e) => e.tick,
            TrackEvent::NoteOff(e) => e.tick,
            TrackEvent::Aftertouch(e) => e.tick,
            TrackEvent::ControlChange(e) => e.tick,
            TrackEvent::ProgramChange(e) => e.tick,
            TrackEvent::ChannelPressure(e) => e.tick,
            TrackEvent::PitchWheel(e) => e.tick,
            TrackEvent::SysEx(e) => e.tick,
            TrackEvent::Hardware(e) => e.tick,
        }
    }

    fn tick_mut(&mut self) -> &mut u32 {
        match self {
            TrackEvent::NoteOn(e) => &mut e.tick,
            TrackEvent::NoteOff(e) => &mut e.tick,
            TrackEvent::Aftertouch(e) => &mut e.tick,
            TrackEvent::ControlChange(e) => &mut e.tick,
            TrackEvent::ProgramChange(e) => &mut e.tick,
            TrackEvent::ChannelPressure(e) => &mut e.tick,
            TrackEvent::PitchWheel(e) => &mut e.tick,
            TrackEvent::SysEx(e) => &mut e.tick,
            TrackEvent::Hardware(e) => &mut e.tick,
        }
    }

    /// A copy of this event at a different tick.
    pub fn with_tick(mut self, new_tick: u32) -> TrackEvent {
        *self.tick_mut() = new_tick;
        self
    }
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct NoteOnEvent {
    pub tick: u32,
    pub note: u8,
    pub velocity: u8,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct NoteOffEvent {
    pub tick: u32,
    pub note: u8,
    /// The original release velocity (0x8n) or zero for a 0x9n release.
    pub velocity: u8,
    pub via_note_on: bool,
    /// Synthesized by the held-key scan (N:14d98). Even with running
    /// status, the original sends the full three bytes for each key.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "std::ops::Not::not"))]
    pub forced: bool,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct AftertouchEvent {
    pub tick: u32,
    pub note: u8,
    pub pressure: u8,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct ControlChangeEvent {
    pub tick: u32,
    pub controller: u8,
    pub value: u8,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct ProgramChangeEvent {
    pub tick: u32,
    pub program: u8,
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct ChannelPressureEvent {
    pub tick: u32,
    pub pressure: u8,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct PitchWheelEvent {
    pub tick: u32,
    /// -8192..=8191, 0 = centre.
    pub value: i16,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
pub struct SysExEvent {
    pub tick: u32,
    /// Complete message, starting with 0xF0 and ending with 0xF7.
    pub data: Vec<u8>,
    /// (offset in the framed message, number of ST input bytes to wait for).
    /// A nonzero wait requires a link capable of sending a partial packet.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Vec::is_empty"))]
    pub waits: Vec<(usize, u8)>,
}

/// Why a file could not be loaded.
pub type ParseError = crate::image::ImageError;
