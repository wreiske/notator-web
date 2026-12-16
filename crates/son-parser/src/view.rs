//! Builds the app-facing [`SongData`] from a [`SonImage`], and applies edits
//! made in that view back to the image.
//!
//! View ticks are relative to the start of bar 1 and always 192 per quarter
//! note; the image stores raw positions (origin 0x1E00, doubled when the
//! song's 1/1536 flag is set).

use crate::image::*;
use crate::song::Note;
use crate::types::*;
use std::collections::HashMap;

/// View ticks per quarter note.
pub const VIEW_TPQ: u32 = 192;

fn scale(img: &SonImage) -> u32 {
    img.ticks_per_quarter() / VIEW_TPQ
}

/// Raw position -> view tick. Positions before bar 1 clamp to 0.
pub fn to_view_tick(img: &SonImage, position: u32) -> u32 {
    position.saturating_sub(TICK_ORIGIN) / scale(img)
}

/// Score positions include the pickup. An odd tick immediately before
/// the downbeat belongs to the preceding view tick even at 384 PPQN.
pub fn score_tick(img: &SonImage, position: u32) -> i32 {
    (position as i32 - TICK_ORIGIN as i32).div_euclid(scale(img) as i32)
}

/// View tick -> raw position.
pub fn to_raw_position(img: &SonImage, tick: u32) -> u32 {
    tick.saturating_mul(scale(img)).saturating_add(TICK_ORIGIN).min(0x000F_FFFE)
}

/// The MIDI channel (0-15) a track plays on: the forced channel if the track
/// has one, else the channel most of its events carry, else its index.
pub fn effective_channel(t: &TrackBlock, track_index: u8) -> u8 {
    let forced = t.header[3] & 0x1F;
    if (1..=16).contains(&forced) {
        return forced - 1;
    }
    let mut counts = [0u32; 16];
    for ev in t.events.iter().filter(|e| e.status() >= 8) {
        counts[ev.channel() as usize] += 1;
    }
    match counts.iter().enumerate().max_by_key(|&(i, &c)| (c, std::cmp::Reverse(i))) {
        Some((ch, &c)) if c > 0 => ch as u8,
        _ => track_index & 0x0F,
    }
}

/// Which events of a block to turn into view events.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    /// Events at or after bar 1.
    Main,
    /// Events stored before bar 1; `tick` is the distance before bar 1.
    LeadIn,
}

fn hardware_message(img: &SonImage, ev: &Event) -> Option<HardwareMessage> {
    use crate::rmg::MidiMixerEvent;
    Some(match (ev.status(), ev.data1()) {
        (4 | 6, _) => {
            let event = MidiMixerEvent::from_event(ev)?;
            match event {
                MidiMixerEvent::Level { index: 1..=64, .. }
                | MidiMixerEvent::Flag { index: 1..=64, flag_type: 6, .. } => HardwareMessage::Mixer { event },
                _ => return None,
            }
        }
        (7, sub @ 5..=12) => {
            let bytes = crate::play::eval_rmg_template(
                img.blob(SLOT_SETUP)?, (sub - 5) as usize, ev.channel() as usize, ev.data2(),
            )?;
            HardwareMessage::Rmg { bytes }
        }
        (7, 21..=25) => HardwareMessage::Touch { write: crate::tempo::touch_write(ev)? },
        (7, sub @ 31..=34) if ev.data2() <= 99 => HardwareMessage::PatternSwitch {
            column: (sub - 21) & 3,
            pattern: ev.data2(),
        },
        (7, 50) => HardwareMessage::SongSelect { song: ev.data2() },
        (7, 100) => HardwareMessage::MidiByte { value: ev.data2() | ((ev.channel() & 8) << 4) },
        (7, 101) => HardwareMessage::ClockSwitch { enabled: ev.data2() != 0 },
        (7, 120 | 125..=127) => HardwareMessage::Handshake { handshake: crate::sysex::decode_sysex_handshake(ev)? },
        // P_USER 56 (Repeat) and 16..=20 are confirmed playback no-ops in NOTATOR.PRG (N:0x142ce..0x1435c).
        _ => return None,
    })
}

/// A silent record (text, rest, flag, etc.) still occupies a position in
/// the ST's per-track interrupt queue. Keep it until timing is resolved.
struct Pending {
    index: usize,
    payload: Option<TrackEvent>,
    channel: u8,
    tick: i32,
    immediate: bool,
}

impl Pending {
    fn due(&self, previous: i32) -> i32 {
        // N:17c10..17c48. Only a positive note-on or a pseudo-event
        // (P_USER or status 3) may share the preceding interrupt.
        self.tick.max(previous + i32::from(!self.immediate))
    }
}

fn view_events_with_channels(img: &SonImage, t: &TrackBlock, part: Part) -> Vec<Pending> {
    let mut out = Vec::new();
    let mut consumed = 0;
    let mut chain = crate::sysex::RestartChain::default();
    let skip_dump = !crate::sysex::valid_dump(t);
    for (index, ev) in t.events.iter().enumerate() {
        if index < consumed { continue; }
        if skip_dump && (ev.status() == 15 || crate::sysex::decode_sysex_handshake(ev).is_some()) {
            continue;
        }
        let restart = chain.start(index);
        let at = restart.unwrap_or_else(|| ev.position());
        let early = at < TICK_ORIGIN;
        let tick = match part {
            Part::Main if early => {
                // A logical transmission may cross the pickup boundary.
                if ev.status() == 15 {
                    if let Some((_, n)) = crate::sysex::transmission(&t.events[index..], 0) {
                        consumed = index + n;
                        chain.after(&t.events, consumed - 1, at);
                    }
                }
                continue;
            }
            Part::Main => to_view_tick(img, at),
            Part::LeadIn if !early => continue,
            Part::LeadIn => (TICK_ORIGIN - at).div_ceil(scale(img)),
        };
        let mut record = Pending {
            index,
            payload: None,
            channel: ev.channel(),
            tick: at as i32 - TICK_ORIGIN as i32,
            immediate: restart.is_some() || matches!(ev.status(), 3 | 7) || (ev.status() == 9 && ev.data2() != 0),
        };
        let mut e = match ev.status() {
            kind @ 8..=14 => TrackEvent::channel_message(tick, kind, ev.data1(), ev.data2()),
            0xF => {
                let Some((packet, n)) = crate::sysex::transmission(&t.events[index..], tick) else { continue };
                consumed = index + n;
                chain.after(&t.events, consumed - 1, at);
                TrackEvent::SysEx(packet)
            }
            _ => {
                let Some(message) = hardware_message(img, ev) else {
                    out.push(record);
                    continue;
                };
                TrackEvent::Hardware(HardwareEvent { tick, message })
            }
        };
        if let TrackEvent::ProgramChange(p) = &mut e {
            p.comment = crate::edit::event_comment(ev);
        }
        record.payload = Some(e);
        out.push(record);
    }
    // Clamping pre-roll events to 0 keeps order; hi-res halving keeps order.
    out
}

fn loop_interrupt(main: &[Pending], loop_len: i32) -> i32 {
    // The loop flag itself consumes one interrupt after all the events
    // before it. The next pass is still anchored at the stored loop point.
    let mut loop_edge = loop_len;
    if loop_len > 0 {
        let mut last = i32::MIN;
        for e in main.iter().take_while(|e| e.tick < loop_len) {
            last = e.due(last);
        }
        loop_edge = loop_len.max(last + 1);
    }
    loop_edge
}

/// Give the editor the same interrupt order as playback. Store only the
/// exceptions to raw file positions. Both visible and silent records occupy
/// the queue, including one slot per complete logical SysEx transmission.
pub(crate) fn cursor_timing(
    img: &SonImage,
    block: &TrackBlock,
    length: u32,
) -> crate::event_editor::CursorTiming {
    let mut main = view_events_with_channels(img, block, Part::Main);
    let mut early = view_events_with_channels(img, block, Part::LeadIn);
    main.sort_by_key(|ev| ev.tick);
    early.sort_by_key(|ev| ev.tick);
    let edge = loop_interrupt(&main, length as i32);
    let mut repeated = edge - length as i32;
    let mut shifts = Vec::new();
    for records in [&early, &main] {
        let mut first = i32::MIN;
        for ev in records {
            if length != 0 && ev.tick >= length as i32 {
                break;
            }
            first = ev.due(first);
            let next = if length != 0 && ev.tick >= -crate::play::WRAP_KEEP {
                repeated = ev.due(repeated);
                repeated
            } else {
                ev.tick
            };
            let stored = block.events[ev.index].position() as i32 - TICK_ORIGIN as i32;
            if first != stored || next != stored {
                shifts.push((ev.index, first, next));
            }
        }
    }
    crate::event_editor::CursorTiming { edge: edge as u32, shifts }
}

pub(crate) fn view_track(img: &SonImage, slot: u16, t: &TrackBlock) -> Track {
    let track_index = ((slot - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN) as u8;
    let p = t.params();
    // A ghost track plays another track's events with its own parameters.
    let source = match p.ghost_of {
        0 => t,
        g if g != slot => img.track(g).unwrap_or(t),
        _ => t,
    };
    let channel = effective_channel(if p.channel == 0 { source } else { t }, track_index);
    // The editor view starts at bar 1: what is stored before it is the
    // lead-in (below) and is left alone by the note editor.
    let mut main_with_ch = view_events_with_channels(img, source, Part::Main);
    let mut lead_in_with_ch = view_events_with_channels(img, source, Part::LeadIn);
    let events: Vec<TrackEvent> = main_with_ch.iter().filter_map(|e| {
        let mut raw = match e.payload.as_ref()? {
            TrackEvent::Hardware(_) => return None,
            ev => ev.clone(),
        };
        // A P_USER 127 restart can play ahead of its stored position.
        if let TrackEvent::SysEx(packet) = &mut raw {
            packet.tick = to_view_tick(img, source.events[e.index].position());
        }
        Some(raw)
    }).collect();
    // Keep the editor's file order, but make even out-of-order imports safe
    // for binary search during playback. Equal ticks retain their MIDI order.
    main_with_ch.sort_by_key(|e| e.tick);
    lead_in_with_ch.sort_by_key(|e| e.tick);
    let loop_len = file_loop_ticks(source) as i32;
    let loop_edge = loop_interrupt(&main_with_ch, loop_len);
    let mut repeat = (loop_len > 0).then_some(LoopPass {
        last: loop_edge - loop_len,
        ticks: Vec::new(),
    });
    let mut delayed_lead = Vec::new();
    let mut delayed = Vec::new();
    let (lead_in, lead_in_channels, early) = played_events(&p, &lead_in_with_ch, repeat.as_mut(), &mut delayed_lead);
    let repeated_lead = repeat.as_mut().map(|r| std::mem::take(&mut r.ticks)).unwrap_or_default();
    let (played, played_channels, main) = played_events(&p, &main_with_ch, repeat.as_mut(), &mut delayed);
    let repeated = repeat.map(|r| r.ticks).unwrap_or_default();
    // N:0x17b62: port_off = (trk_hdr[0x03] & 0xE0) >> 3 -> song_hdr[0x042 + port_off].
    let off_mask = img.param_u16(crate::song::P_ARR_TRANSPOSE_OFF + 4 * (p.port as usize).min(5));
    Track {
        name: p.name.clone(),
        channel,
        track_index,
        slot,
        recovered: img.track(slot).is_none(),
        track_config: Some(TrackConfig {
            filters: TrackFilters {
                channel_filter: p.channel_filter,
                note_filter: p.event_filter & 0x02 != 0,
                aftertouch_filter: p.event_filter & 0x04 != 0,
                cc_filter: p.event_filter & 0x08 != 0,
                program_filter: p.event_filter & 0x10 != 0,
                channel_pressure_filter: p.event_filter & 0x20 != 0,
                pitch_wheel_filter: p.event_filter & 0x40 != 0,
                sysex_filter: p.event_filter & 0x80 != 0,
            },
            midi_channel: p.channel,
            midi_port: p.port,
            note_range_low: p.lowest_note,
            note_range_high: p.highest_note,
        }),
        // P_FLAG marks the loop point; the header's loop length is the same
        // value in quarter notes.
        loop_ticks: loop_ticks(img, source),
        timing: PlaybackTiming {
            main, lead_in: early, delayed, delayed_lead, loop_len, loop_edge, repeated, repeated_lead,
            mutes: source.events.iter().filter_map(|ev| {
                if ev.status() != 7 || !matches!(ev.data1(), 3 | 4) || !(1..=16).contains(&ev.data2()) {
                    return None;
                }
                Some((ev.position() as i32 - TICK_ORIGIN as i32, ev.data2() - 1, ev.data1() == 3))
            }).collect(),
        },
        arrange_transpose: off_mask >> channel & 1 == 0,
        arrange_transpose_off_mask: off_mask,
        played,
        played_channels,
        lead_in,
        lead_in_channels,
        tempo_events: source
            .events
            .iter()
            .filter_map(|e| {
                let bpm = tempo_event_bpm(img, e)?;
                let tick = e.position() as i32 - TICK_ORIGIN as i32;
                Some(TempoChange::new(tick, scale(img), bpm))
            })
            .collect(),
        symbols: crate::edit::symbols(img, source),
        params: p,
        events,
    }
}

/// Loop length of a track in view ticks, 0 if it does not loop.
///
/// Matches `NOTATOR.PRG` (`N:0x1162e`, `N:0x114da`): runtime track looping is
/// driven purely by a `P_FLAG` index-0 event (`status == 4`, 10-bit idx == 0)
/// with `position > TICK_ORIGIN`, without gating on `trk_hdr[0x12]`.
pub fn loop_ticks(img: &SonImage, t: &TrackBlock) -> u32 {
    file_loop_ticks(t) / scale(img)
}

pub(crate) fn file_loop_ticks(t: &TrackBlock) -> u32 {
    t.events
        .iter()
        .find(|e| {
            e.status() == 4
                && e.data1() == 0
                && ((e.lead[5] >> 1) & 7) == 0
                && e.position() > TICK_ORIGIN
        })
        .map(|e| e.position() - TICK_ORIGIN)
        .unwrap_or(0)
}

/// Add a transpose to a key the way the engine does (N:0x14624): byte
/// arithmetic, and a result outside 0-127 is brought back by octaves.
pub fn shift_key(key: u8, semitones: i8) -> u8 {
    let mut k = key.wrapping_add(semitones as u8);
    while k > 127 {
        k = if semitones >= 0 { k.wrapping_sub(12) } else { k.wrapping_add(12) };
    }
    k
}

/// Velocity after the track's COMPRESS and VELOCITY parameters (N:0x14b42).
fn shape_velocity(velocity: u8, compress: i8, add: i8) -> u8 {
    let v = velocity as i32;
    let v = match compress {
        0 => v,
        4 => 64,
        c @ 1..=5 => (v >> c) + [0, 0x20, 0x30, 0x38, 0x3C, 0x3E][c as usize],
        c @ -3..=-1 => (v << -c) - [0, 0x40, 0xC0, 0xFF][-c as usize],
        _ => v,
    };
    (v + add as i32).clamp(1, 127) as u8
}

fn note_in_range(p: &crate::song::TrackParams, key: u8) -> bool {
    p.event_filter & 2 == 0 && key != 0 && key != 127
        && (p.highest_note == 0 || (p.lowest_note..=p.highest_note).contains(&key))
}

fn output_channel(p: &crate::song::TrackParams, raw: u8, bypass: bool) -> Option<u8> {
    if p.channel == 0 {
        return Some(raw & 15);
    }
    let forced = p.channel - 1;
    (bypass || !p.channel_filter || raw == forced).then_some(forced & 15)
}

/// The score needs the actual played pitch and channel alongside the
/// untransposed source note, even where several voices share one pitch.
pub fn played_note(p: &crate::song::TrackParams, note: &Note) -> Option<(u8, u8, u8)> {
    let channel = output_channel(p, note.channel, false)?;
    note_in_range(p, note.key).then(|| (
        shift_key(note.key, p.transpose),
        shape_velocity(note.velocity, p.compress, p.velocity),
        channel,
    ))
}

struct LoopPass {
    last: i32,
    ticks: Vec<i32>,
}

/// A track's events as the engine sends them (N:0x1464c, N:0x14aea ff.):
/// event-type filters, channel filter (`trk_hdr+0x00 bit 1`), note range,
/// transpose, compress and velocity. Notes on keys 0 and 127 are never sent.
/// Also returns each surviving event's final output MIDI channel (0..=15).
fn played_events(
    p: &crate::song::TrackParams,
    events: &[Pending],
    mut repeat: Option<&mut LoopPass>,
    delayed: &mut Vec<Deferred>,
) -> (Vec<TrackEvent>, Vec<u8>, Vec<i32>) {
    let filtered = |bit: u8| p.event_filter >> bit & 1 != 0;
    let in_range = |key: u8| p.highest_note == 0 || (p.lowest_note..=p.highest_note).contains(&key);
    let mut out = Vec::with_capacity(events.len());
    let mut channels = Vec::with_capacity(events.len());
    let mut ticks = Vec::with_capacity(events.len());
    let mut previous = i32::MIN;
    for event in events {
        previous = event.due(previous);
        let waiting = (previous > event.tick).then(|| {
            delayed.push(Deferred {
                written: event.tick, due: previous, immediate: event.immediate, output: None,
            });
            delayed.len() - 1
        });
        let wrapped = event.tick >= -crate::play::WRAP_KEEP;
        if let Some(pass) = &mut repeat {
            if wrapped {
                pass.last = event.due(pass.last);
            }
        }
        let Some(ev) = &event.payload else { continue };
        let mut ev = ev.clone();
        // N:0x1464c..0x1467e: channel filter applies to all channel messages (0x80..0xE0)
        // when forced channel != 0; SysEx (0xF0) bypasses N:0x1464c completely.
        let bypass_channel = matches!(ev, TrackEvent::SysEx(_) | TrackEvent::Hardware(_));
        let Some(out_ch) = output_channel(p, event.channel, bypass_channel) else { continue };
        let keep = match &mut ev {
            TrackEvent::NoteOn(e) => {
                let ok = note_in_range(p, e.note);
                e.note = shift_key(e.note, p.transpose);
                e.velocity = shape_velocity(e.velocity, p.compress, p.velocity);
                ok
            }
            TrackEvent::NoteOff(e) => {
                let ok = note_in_range(p, e.note);
                e.note = shift_key(e.note, p.transpose);
                ok
            }
            TrackEvent::Aftertouch(e) => {
                let ok = !filtered(2) && in_range(e.note);
                e.note = shift_key(e.note, p.transpose);
                ok
            }
            TrackEvent::ControlChange(_) => !filtered(3),
            TrackEvent::ProgramChange(_) => !filtered(4),
            TrackEvent::ChannelPressure(_) => !filtered(5),
            TrackEvent::PitchWheel(_) => !filtered(6),
            TrackEvent::SysEx(_) => !filtered(7),
            TrackEvent::Hardware(e) => match &e.message {
                HardwareMessage::Handshake { .. } => !filtered(7),
                HardwareMessage::Rmg { bytes } if bytes.first() == Some(&0xf0) => !filtered(7),
                _ => true,
            },
        };
        if keep {
            if let Some(i) = waiting {
                delayed[i].output = Some(out.len());
            }
            out.push(ev);
            channels.push(out_ch);
            ticks.push(previous);
            if let Some(pass) = &mut repeat {
                pass.ticks.push(if wrapped { pass.last } else { -1 });
            }
        }
    }
    (out, channels, ticks)
}

/// Legacy and precise P_USER 1 share the same limits. P_USER 2 adds to
/// the song header, never the previous event. N:1420a, N:1423c, N:172ac.
/// A relative result below 25 uses the ST timer's 120 BPM fallback.
fn tempo_event_bpm(img: &SonImage, ev: &Event) -> Option<f64> {
    use crate::tempo::{decode_relative_tempo_event, decode_tempo_event};
    if let Some(abs) = decode_tempo_event(ev) {
        return Some((abs.tempo_10000 as f64 / 10_000.0).clamp(25.0, 250.0));
    }
    let rel = decode_relative_tempo_event(ev)?;
    let bpm = img.tempo_bpm() + rel.bpm_offset as f64;
    Some(if bpm < 25.0 { 120.0 } else { bpm.min(250.0) })
}

/// Build the app-facing song data.
pub fn build_song_data(img: &SonImage) -> SongData {
    build_through(img, 1)
}

/// The UI can inspect an unused pattern without allocating a track, updating
/// the Undo buffer or changing the song. Preserve the dense pattern indices.
pub fn build_through(img: &SonImage, last: u16) -> SongData {
    // A signature track can override the header at or before bar one.
    let signatures = img.signatures();
    let opening = &signatures[0];
    let bar = opening.bar_ticks.max(1);
    let meter = (opening.numerator, opening.denominator);

    let options = img.param_u8(crate::edit::P_OPTION_FLAGS);
    let tracks_32_mode = options & 0x01 != 0;
    let true_program = options & 0x20 != 0;
    let true_volume = options & 0x40 != 0;

    // Patterns 0..=highest used, dense so that patterns[n] is pattern n.
    // Pattern 0 is the program's stop pattern.
    // The arrangement may name patterns that have no tracks; they exist too.
    // In 32-track mode, Pattern P (P <= 98) also uses Pattern P+1 for tracks 17..32.
    let entries = img.arrangement();
    let highest = img
        .used_patterns()
        .into_iter()
        .chain(entries.iter().flat_map(|e| {
            let p = e.pattern as u16;
            if tracks_32_mode && p > 0 && p < PATTERN_COUNT - 1 {
                [p, p + 1]
            } else {
                [p, p]
            }
        }))
        .max()
        .unwrap_or(1)
        .max(last)
        .clamp(1, PATTERN_COUNT - 1);
    let mut patterns: Vec<Pattern> = (0..=highest as usize)
        .map(|i| Pattern {
            index: i,
            name: img
                .pattern_name(i as u16)
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| format!("Pattern {i}")),
            tracks: Vec::new(),
            total_ticks: bar,
        })
        .collect();
    let mut slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).collect();
    slots.sort_unstable();
    let mut key_votes: HashMap<(i8, bool), usize> = HashMap::new();
    let mut warnings = Vec::new();
    for slot in slots {
        let pi = ((slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN) as usize;
        if pi >= patterns.len() { continue; }
        let recovered;
        let t = if let Some(t) = img.track(slot) {
            t
        } else {
            let Some(prefix) = img.blob(slot).and_then(TrackBlock::channel_prefix) else { continue };
            recovered = prefix;
            if warnings.len() < 4 {
                let num = (slot - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN + 1;
                warnings.push(format!(
                    "Pattern {pi}, track {num} has no end marker. Recovered {} events for playback only. The original track bytes are preserved.",
                    recovered.events.len(),
                ));
            }
            &recovered
        };
        let track = view_track(img, slot, t);
        if pi > 0 && !track.params.muted && track.channel != 9 {
            let style = crate::score_layout::TrackStaffStyle::from_track(t);
            if !style.drum_staff {
                let sf = style.upper_key.min(14) as i8 - 7;
                *key_votes.entry((sf, style.upper_minor)).or_default() += 1;
            }
        }
        // There may be a final ritardando after the last release. The
        // calculated playback window must also cover delayed tails.
        let last_stored = track.events.iter().map(TrackEvent::tick).max().unwrap_or(0);
        let last_sound = track.playback_file_ticks()
            .chain(track.tempo_events.iter().map(|e| e.file_tick))
            .max()
            .map(|t| (t + track.params.delay as i32).max(0) as u32 / scale(img))
            .unwrap_or(0);
        let last = last_stored.max(last_sound);
        let pat = &mut patterns[pi];
        pat.total_ticks = pat.total_ticks.max((last / bar + 1) * bar);
        pat.tracks.push(track);
    }

    // Arrangement rows: one per distinct start position.
    let mut positions: Vec<u32> = entries.iter().map(|e| e.position).collect();
    positions.sort_unstable();
    positions.dedup();
    let mut current = [0u8; 4];
    let sc = scale(img).max(1);
    let stop = entries.iter().filter(|e| e.pattern == 0).map(|e| e.position).min();
    let stop_mask = entries.iter().filter(|e| Some(e.position) == stop)
        .fold(0u8, |mask, e| mask | (1 << (e.chain & 3)));
    #[derive(Clone, Copy, Default)]
    struct ChainStart {
        tick: i32,
        bar_one: i64,
        mute_mask: u16,
        mute_mask_hi: u16,
        transpose: i8,
    }
    let mut started = [ChainStart::default(); 4];
    // In 32-track mode, tracks whether chain c (0..=2) currently owns bank c+1 (`N:0x16b5e`).
    let mut upper_active = [false; 4];
    #[allow(clippy::type_complexity)]
    let mut rows: Vec<(i32, [u8; 4], String, [ChainStart; 4], [bool; 4], bool)> = Vec::new();
    for &pos in &positions {
        let mut name = String::new();
        let mut is_stop = false;
        for e in entries.iter().filter(|e| e.position == pos) {
            let c = e.chain as usize & 3;
            if e.pattern == 0 {
                // N:0x16a92: Pattern 0 on ANY chain A..D halts the entire song.
                is_stop = true;
            } else {
                current[c] = e.pattern;
                // The pattern position `upbeat` plays at the entry's position.
                let upbeat = TICK_ORIGIN as i64 - e.upbeat as i64;
                let tick = pos as i32 - TICK_ORIGIN as i32;
                started[c] = ChainStart {
                    tick,
                    bar_one: tick as i64 + upbeat,
                    mute_mask: e.mute_mask,
                    mute_mask_hi: e.mute_mask_hi,
                    transpose: e.transpose,
                };
                if tracks_32_mode {
                    if c > 0 {
                        // Overwriting bank c evicts chain c-1's upper 16 tracks (`N:0x16b5e`).
                        upper_active[c - 1] = false;
                    }
                    if c <= 2 && e.pattern <= 98 {
                        upper_active[c] = true;
                        current[c + 1] = 0;
                        upper_active[c + 1] = false;
                    } else {
                        upper_active[c] = false;
                    }
                }
                if name.is_empty() {
                    name = e.name.clone();
                }
            }
        }
        if is_stop {
            current = [0; 4];
            upper_active = [false; 4];
        }
        rows.push((pos as i32 - TICK_ORIGIN as i32, current, name, started, upper_active, is_stop));
    }
    let mut arrangement = Vec::new();
    for (i, (tick, cols, name, started, upper, is_stop)) in rows.iter().enumerate() {
        if *is_stop {
            // `N:0x16a92`: Pattern 0 halts playback completely; stop emitting rows.
            break;
        }
        let Some(&lead) = cols.iter().find(|&&p| p != 0) else { continue }; // all chains stopped
        let pattern_index = lead as usize;
        let chains: Vec<ChainPlay> = (0..4)
            .filter(|&c| cols[c] != 0)
            .map(|c| ChainPlay {
                chain: c as u8,
                pattern: cols[c],
                start_tick: started[c].tick.max(0) as u32 / sc,
                start_file_tick: started[c].tick,
                offset_ticks: ((*tick as i64 - started[c].bar_one) / sc as i64) as i32,
                offset_file_ticks: (*tick as i64 - started[c].bar_one) as i32,
                mute_mask: started[c].mute_mask,
                mute_mask_hi: if upper[c] { started[c].mute_mask_hi } else { 0 },
                upper_active: upper[c],
                transpose: started[c].transpose,
            })
            .collect();
        let file_length_ticks = match rows.get(i + 1) {
            Some(next) => (next.0 - tick) as u32,
            // Last row: until the longest pattern still sounding has ended.
            None => chains
                .iter()
                .filter_map(|c| {
                    let p_lo = patterns.get(c.pattern as usize);
                    let p_hi = if c.upper_active {
                        patterns.get(c.pattern as usize + 1)
                    } else {
                        None
                    };
                    let max_ticks = p_lo
                        .filter(|p| !p.tracks.is_empty())
                        .map(|p| p.total_ticks)
                        .unwrap_or(0)
                        .max(
                            p_hi.filter(|p| !p.tracks.is_empty())
                                .map(|p| p.total_ticks)
                                .unwrap_or(0),
                        );
                    (max_ticks > 0).then(|| ((max_ticks * sc) as i64 - c.offset_file_ticks as i64).max(0) as u32)
                })
                .max()
                .unwrap_or(0)
                .max(bar * sc),
        };
        let length_ticks = file_length_ticks.div_ceil(sc);
        if length_ticks == 0 {
            continue;
        }
        arrangement.push(ArrangementEntry {
            pattern_index,
            bar: if *tick < 0 { 0 } else { crate::edit::bar_at(&signatures, *tick as u32 / sc).0 + 1 },
            length: length_ticks.div_ceil(bar),
            tick_position: (*tick).max(0) as u32 / sc,
            file_tick_position: *tick,
            file_length_ticks,
            length_ticks,
            name: name.clone(),
            columns: ArrangementColumns { a: cols[0], b: cols[1], c: cols[2], d: cols[3] },
            chains,
        });
    }

    // Slot 5 is an SMPTE reference. On internal Start it must never
    // override the tempo events in the active patterns (N:1420a).
    let tempo_map = Vec::new();
    // A1 and B1 may address completely different instruments. Use the
    // effective channel of each event, including original-channel tracks
    // and the status nibble inside a realtime MIDI generator template.
    let mut programs = vec![0; MIDI_SOURCES];
    let mut seen = [false; MIDI_SOURCES];
    for tr in patterns.iter().flat_map(|p| &p.tracks) {
        let base = usize::from(tr.params.port.min(5)) * 16;
        let setup = tr.lead_in.iter().zip(&tr.lead_in_channels);
        let main = tr.played.iter().zip(&tr.played_channels);
        for (ev, &channel) in setup.chain(main) {
            let (ch, patch) = match ev {
                TrackEvent::ProgramChange(p) => (channel, p.program),
                TrackEvent::Hardware(HardwareEvent { message: HardwareMessage::Rmg { bytes }, .. }) => {
                    let [status @ 0xc0..=0xcf, value @ 0..=127] = bytes.as_slice() else { continue };
                    (*status, *value)
                }
                _ => continue,
            };
            let src = base + usize::from(ch & 15);
            if !seen[src] {
                seen[src] = true;
                programs[src] = patch;
            }
        }
    }

    // On loading a song with ARRANGE --, 3.21 selects Pattern 1 even
    // when it is empty, irrespective of the last-edit byte at 0x326 or
    // the first P_PATT on the arrange track.
    let arrange_mode = img.param_u8(0x324) != 0;
    let active = if arrange_mode {
        arrangement.first().map_or(1, |row| row.pattern_index)
    } else {
        1
    }
    .min(patterns.len() - 1);
    let transport = img.transport();
    // Note: `hdr 0x32B bit 2` (`Delay in ms`) is purely a UI display mode
    // (`C:0x38a4a`); `trk_hdr + 0x10` is ALWAYS stored and played in file ticks.
    let tracks = patterns[active].tracks.clone();
    let total_ticks = patterns[active].total_ticks;
    // START is on the bar line at or before the first launch. In
    // particular a one-tick pickup starts a full bar before pulse zero.
    let start_file_tick = arrangement.first().map_or(0, |r| {
        if r.file_tick_position < 0 {
            let width = (signatures.first().map_or(bar, |s| s.bar_ticks).max(1) * sc) as i32;
            r.file_tick_position.div_euclid(width) * width
        } else {
            ((r.tick_position - crate::edit::bar_at(&signatures, r.tick_position).1) * sc) as i32
        }
    });
    let key_signature = key_votes
        .into_iter()
        .max_by_key(|&((sf, minor), count)| {
            (
                count,
                sf == 0 && !minor,
                std::cmp::Reverse(sf.abs()),
                !minor,
                std::cmp::Reverse(sf),
            )
        })
        .map(|(key, _)| key);

    let mut song = SongData {
        human_touch_sync: crate::tempo::read_tempo_interpreter(img).is_some_and(|c|c.human_touch_sync),
        reference: crate::timecode::Reference::read(img),
        hr16: None,
        kawai_k1: None,
        roland_u20: None,
        sound_canvas: None,
        korg_m1: None,
        tracks,
        patterns,
        active_pattern_index: active,
        start_tick: start_file_tick.max(0) as u32 / sc,
        start_file_tick,
        arrangement,
        stop_tick: stop.map(|pos| to_view_tick(img, pos)),
        atari_stop: crate::play::atari_stop(img),
        stop_file_tick: stop.map(|pos| pos as i32 - TICK_ORIGIN as i32),
        stop_mask,
        ticks_per_beat: VIEW_TPQ as u16,
        ticks_per_measure: bar as u16,
        total_ticks,
        instrument_names: (1..=16).map(|ch| img.channel_name(0, ch)).collect(),
        port_instrument_names: (0..6)
            .map(|port| (1..=16).map(|ch| img.channel_name(port, ch)).collect())
            .collect(),
        tempo: img.tempo_bpm(),
        channel_config: ChannelConfig {
            channels: (0..16).cycle().take(MIDI_SOURCES).collect(),
            programs,
            volumes: vec![100; MIDI_SOURCES],
            pans: vec![64; MIDI_SOURCES],
        },
        header_config: HeaderConfig {
            loop_enabled: transport.cycle,
            click_track: transport.play_click,
            precount_bars: (transport.count_in_ticks / bar) as u8,
            ..HeaderConfig::default()
        },
        track_groups: TrackGroupMapping { groups: vec![0; 16] },
        tempo_map,
        time_signature: meter,
        file_tick_scale: scale(img) as u8,
        transport,
        signatures,
        key_signature,
        arrange_mode,
        pattern_mute_source: (0, None),
        tracks_32_mode,
        true_program,
        true_volume,
        // Undo is a swap. A first write to a vacant track has an empty
        // Slot 2, and undoing that write leaves an empty destination.
        has_saved_take: crate::saved_take::available(img),
        undo_slot: {
            let target = img.param_u16(0x024);
            if target > SLOT_UNDO && (target as usize) < SLOT_COUNT
                && (img.block_index(SLOT_UNDO).is_some()
                    || (target >= SLOT_FIRST_TRACK + TRACKS_PER_PATTERN && img.track(target).is_some()))
            {
                target
            } else {
                0
            }
        },
        warnings,
    };
    song.tempo_map = crate::play::tempo_map(&song);
    song.hr16 = crate::hr16::inspect(&song);
    song.kawai_k1 = crate::kawai_k1::inspect(&song);
    song.roland_u20 = crate::roland_u20::inspect(&song);
    song.sound_canvas = crate::sound_canvas::inspect(&song);
    song.korg_m1 = crate::korg_m1::inspect(&song);
    song
}

/// Pair notes the way the view presents them: by key only, last in first
/// out. The view carries one channel per track, so an editor cannot tell
/// apart same-key notes on different channels; matching edits against the
/// same pairing keeps a no-op save a no-op.
fn notes_by_key(t: &TrackBlock) -> Vec<Note> {
    let mut out: Vec<Note> = Vec::new();
    let mut open: HashMap<u8, Vec<usize>> = HashMap::new();
    for (i, ev) in t.events.iter().enumerate() {
        if ev.is_note_on() {
            open.entry(ev.data1()).or_default().push(out.len());
            out.push(Note {
                start: ev.position(),
                end: None,
                key: ev.data1(),
                velocity: ev.data2(),
                channel: ev.channel(),
                on_index: i,
                off_index: None,
            });
        } else if ev.is_note_off() {
            if let Some(n) = open.get_mut(&ev.data1()).and_then(Vec::pop) {
                out[n].end = Some(ev.position());
                out[n].off_index = Some(i);
            }
        }
    }
    out
}

/// A note as an editor hands it back: view ticks, no identity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct EditedNote {
    pub start: u32,
    pub end: u32,
    pub key: u8,
    pub velocity: u8,
}

/// What [`apply_notes`] did to a track's notes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EditSummary {
    /// Untouched, byte for byte.
    pub kept: usize,
    /// Pitch, velocity, position or length rewritten in the existing records.
    pub changed: usize,
    pub deleted: usize,
    pub inserted: usize,
}

/// Replace the notes of a track with `edited`, changing as little as possible.
///
/// Notes that are unchanged keep their original records byte for byte
/// (including the quantize memory, channel and note attributes). Notes that
/// were edited keep their records too, with only the edited fields rewritten.
/// Notes that disappeared are deleted with their note-off; new notes are
/// inserted the way the program's editor inserts them. Every non-note event
/// is left alone. Returns `None` for a missing track or a ghost track.
pub fn apply_notes(img: &mut SonImage, slot: u16, edited: &[EditedNote]) -> Option<EditSummary> {
    let sc = scale(img);
    if edited.iter().any(|n| n.end < n.start || n.end > crate::roll::LAST_TICK / sc) {
        return None;
    }
    let track_index = ((slot.checked_sub(SLOT_FIRST_TRACK)?) % TRACKS_PER_PATTERN) as u8;
    let t = img.track(slot)?;
    if t.params().ghost_of != 0 {
        return None; // a ghost has no notes of its own; edit the track it copies
    }
    let channel = effective_channel(t, track_index);
    // Notes that start before bar 1 are not in the editor's view; they stay.
    let original: Vec<Note> = notes_by_key(t).into_iter().filter(|n| n.start >= TICK_ORIGIN).collect();
    let view = |pos: u32| pos.saturating_sub(TICK_ORIGIN) / sc;

    // Multiset of wanted notes; an unterminated original matches on start only.
    let mut wanted: HashMap<EditedNote, usize> = HashMap::new();
    for n in edited {
        *wanted.entry(*n).or_default() += 1;
    }
    let mut open_wanted: HashMap<(u32, u8, u8), usize> = HashMap::new();
    for n in edited {
        *open_wanted.entry((n.start, n.key, n.velocity)).or_default() += 1;
    }

    let mut kept = 0;
    let mut gone: Vec<&Note> = Vec::new();
    // Terminated notes first, so an unterminated one cannot take their match.
    let (closed, open): (Vec<&Note>, Vec<&Note>) = original.iter().partition(|n| n.end.is_some());
    for n in closed.into_iter().chain(open) {
        let matched = match n.end {
            Some(end) => {
                let k = EditedNote { start: view(n.start), end: view(end), key: n.key, velocity: n.velocity };
                match wanted.get_mut(&k) {
                    Some(c) if *c > 0 => {
                        *c -= 1;
                        if let Some(o) = open_wanted.get_mut(&(k.start, k.key, k.velocity)) {
                            *o = o.saturating_sub(1);
                        }
                        true
                    }
                    _ => false,
                }
            }
            None => {
                let k = (view(n.start), n.key, n.velocity);
                match open_wanted.get_mut(&k) {
                    Some(c) if *c > 0 => {
                        *c -= 1;
                        // Consume one edited note with this start, whatever its end.
                        if let Some((_, c)) = wanted
                            .iter_mut()
                            .filter(|(e, c)| **c > 0 && e.start == k.0 && e.key == k.1 && e.velocity == k.2)
                            .max_by_key(|(e, _)| e.end)
                        {
                            *c -= 1;
                        }
                        true
                    }
                    _ => false,
                }
            }
        };
        if matched {
            kept += 1;
        } else {
            gone.push(n);
        }
    }

    // What is left on both sides: originals that no longer exist as they
    // were, and edited notes with no original. Pair them up where an edit
    // plausibly turned one into the other, so the note keeps its records.
    let mut fresh: Vec<EditedNote> = Vec::new();
    // Follow the caller's order for ties, including layered notes
    // differing only in velocity. HashMap iteration made exported song
    // bytes and the choice of which note inherited an edit unstable.
    for n in edited {
        if let Some(count) = wanted.get_mut(n).filter(|c| **c != 0) {
            fresh.push(*n);
            *count -= 1;
        }
    }
    fresh.sort_by_key(|n| (n.start, n.key, n.end));
    let as_view = |n: &Note| EditedNote {
        start: view(n.start),
        end: n.end.map(view).unwrap_or(u32::MAX),
        key: n.key,
        velocity: n.velocity,
    };
    type Same = fn(&EditedNote, &EditedNote) -> bool;
    let passes: [Same; 4] = [
        |a, b| a.start == b.start && a.end == b.end && a.velocity == b.velocity, // pitch changed
        |a, b| a.key == b.key && a.start == b.start,                           // length or velocity changed
        |a, b| a.key == b.key && a.end.saturating_sub(a.start) == b.end.saturating_sub(b.start) && a.velocity == b.velocity, // moved in time
        |a, b| a.end.saturating_sub(a.start) == b.end.saturating_sub(b.start) && a.velocity == b.velocity, // moved in time and pitch
    ];
    let mut changes: Vec<(&Note, EditedNote)> = Vec::new();
    for same in passes {
        let mut i = 0;
        while i < gone.len() {
            let old = as_view(gone[i]);
            match (gone[i].end.is_some()).then(|| fresh.iter().position(|f| same(&old, f))).flatten() {
                Some(j) => changes.push((gone.remove(i), fresh.remove(j))),
                None => i += 1,
            }
        }
    }
    let (changed, deleted, inserted) = (changes.len(), gone.len(), fresh.len());

    // Changed notes: rewrite the records. They stay where they are unless
    // the note moved in time, in which case they are re-inserted in order.
    let mut remove: Vec<usize> = Vec::new();
    let mut reinsert = Vec::new();
    let mut order = crate::song::Revoicing::default();
    let t = img.track_mut(slot)?;
    for (old, new) in &changes {
        let old_view = as_view(old);
        let off_index = old.off_index?;
        let (mut on, mut off) = (t.events[old.on_index].clone(), t.events[off_index].clone());
        on.set_data1(new.key);
        on.set_data2(new.velocity.clamp(1, 127));
        off.set_data1(new.key);
        if new.start != old_view.start {
            on.set_position((new.start * sc + TICK_ORIGIN).min(0x000F_FFFD));
            // A note moved by hand is where it belongs: like the program's
            // editors, forget its quantize displacement, or a later
            // "quantize off" would move it away again.
            crate::quantize::set_quant(&mut on, 0x10);
            crate::quantize::set_quant(&mut off, 0x10);
        }
        if new.end != old_view.end {
            off.set_position((new.end.max(new.start + 1) * sc + TICK_ORIGIN).min(0x000F_FFFE));
            crate::quantize::set_quant(&mut off, 0x10);
        }
        if new.start == old_view.start && new.end == old_view.end {
            order.change(old, new.key, old.channel);
            t.events[old.on_index] = on;
            t.events[off_index] = off;
        } else {
            remove.extend([old.on_index, off_index]);
            let ends_earlier = off.position() > on.position();
            reinsert.extend([(on, false), (off, ends_earlier)]);
        }
    }
    for n in &gone {
        remove.push(n.on_index);
        remove.extend(n.off_index);
    }
    remove.sort_unstable();
    remove.dedup();
    if !remove.is_empty() || !changes.is_empty() {
        order.prepare(original.iter());
        let mut kept = Vec::with_capacity(t.events.len() - remove.len());
        let mut removed = remove.into_iter().peekable();
        for (i, event) in t.events.drain(..).enumerate() {
            if removed.next_if_eq(&i).is_none() {
                order.append(&mut kept, i, event);
            }
        }
        t.events = kept;
    }
    for (ev, ends_earlier) in reinsert {
        crate::song::insert_note_event(&mut t.events, ev, ends_earlier);
    }
    for n in fresh {
        let start = (n.start * sc + TICK_ORIGIN).min(0x000F_FFFD);
        let end = (n.end.max(n.start + 1) * sc + TICK_ORIGIN).min(0x000F_FFFE);
        t.insert_note(start, end - start, n.key, n.velocity, channel);
    }
    Some(EditSummary { kept, changed, deleted, inserted })
}

/// Move a track block to another slot (must be a free pattern-track slot).
pub fn move_track(img: &mut SonImage, from: u16, to: u16) -> bool {
    if from < SLOT_FIRST_TRACK || to < SLOT_FIRST_TRACK || to as usize >= SLOT_COUNT {
        return false;
    }
    if img.block_index(to).is_some() {
        return false;
    }
    match img.block_index(from) {
        Some(i) => {
            img.blocks[i].slot = to;
            true
        }
        None => false,
    }
}

/// Summary row for `Options -> Pattern Overview` (`CR3 0x96`, `SUP16 Tree 24`,
/// `C:0x3acf6`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PatternOverviewEntry {
    pub pattern: u8,
    pub name: String,
    pub non_empty: bool,
    pub track_count: u8,
    /// Bitmask of Arrange chains referencing this pattern (`0x01=A, 0x02=B, 0x04=C, 0x08=D`).
    pub arrange_chains: u8,
}

/// Return the 99-pattern occupancy & Arrange usage grid (`1..=99`) matching
/// `CREATOR.RSC` `FUN_0003acf6`.
pub fn pattern_overview(img: &SonImage) -> Vec<PatternOverviewEntry> {
    let mut chains = [0u8; 100];
    for e in img.arrangement() {
        let p = e.pattern as usize;
        if (1..=99).contains(&p) {
            chains[p] |= 1u8 << (e.chain & 3);
        }
    }
    (1u8..=99)
        .map(|p| {
            let base = SLOT_FIRST_TRACK + u16::from(p) * TRACKS_PER_PATTERN;
            let track_count = (0..TRACKS_PER_PATTERN)
                .filter(|&t| img.block_index(base + t).is_some())
                .count() as u8;
            let raw_name = img
                .pattern_name(u16::from(p))
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty() && n != "Pattern:")
                .unwrap_or_default();
            PatternOverviewEntry {
                pattern: p,
                name: raw_name,
                non_empty: track_count > 0,
                track_count,
                arrange_chains: chains[p as usize],
            }
        })
        .collect()
}
