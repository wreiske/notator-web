//! One scheduler for a pattern, an Arrange bank and its tempo track.
//! Internal arithmetic stays in signed file ticks, including partial rows.
use super::{transposed, PlayTrack};
use crate::types::*;

const WRAP_KEEP: i64 = super::WRAP_KEEP as i64;

#[derive(Clone, Copy)]
struct Window {
    scale: i64,
    len: i64,
    prior: i64,
    offset: i64,
    transpose: i8,
    continues: bool,
    final_pass: bool,
    // From START on a negative bar boundary the Atari begins processing
    // at the following interrupt. There is no such gap at bar one.
    skip_launch: bool,
}

impl Window {
    fn offset(self, track: &Track) -> i64 {
        self.offset - track.params.delay as i64
    }

    /// Visit repetitions of a single marker. A clip may already be in the
    /// middle of a loop. Include earlier rows when reconstructing mute state.
    fn repeats(self, track: &Track, tick: i64, prior: i64, mut emit: impl FnMut(i64)) {
        let len = track.timing.loop_len as i64;
        let first = tick - self.offset(track);
        if len == 0 || (tick < -WRAP_KEEP) {
            if (-prior..self.len).contains(&first) {
                emit(first);
            }
            return;
        }
        if tick >= len {
            return;
        }
        if tick < 0 && (-prior..self.len).contains(&first) {
            emit(first);
        }
        let base = tick.max(0) - self.offset(track);
        // Only the last occurrence before the window can affect the
        // initial mute state. Do not walk every pass since playback began.
        let mut n = ((-prior - base + len - 1) / len)
            .max((-1 - base).div_euclid(len))
            .max(i64::from(tick < 0));
        while base + n * len < self.len {
            emit(base + n * len);
            n += 1;
        }
    }
}

#[derive(Default)]
struct Mutes {
    initial: bool,
    changes: Vec<(i64, bool)>,
}

impl Mutes {
    fn at(&self, t: i64) -> bool {
        let n = self.changes.partition_point(|&(tick, _)| tick <= t);
        if n == 0 {
            self.initial
        } else {
            self.changes[n - 1].1
        }
    }
}

/// P_USER 3/4 addresses a 1-based physical track within a 16-track bank.
/// A change survives other chains' row boundaries and is reset by a new
/// P_PATT on this chain. A file-header mute is independent of that mask.
fn bank_mutes(pattern: &Pattern, w: Window, mut mask: u16) -> [Mutes; 16] {
    let mut lanes = std::array::from_fn(|i| Mutes {
        initial: mask & (1 << i) != 0,
        changes: Vec::new(),
    });
    let mut commands = Vec::new();
    for source in pattern.tracks.iter().filter(|t| !t.params.muted) {
        for &(tick, target, mute) in &source.timing.mutes {
            w.repeats(source, tick as i64, w.prior, |t| {
                commands.push((t, source.track_index, target, mute));
            });
        }
    }
    commands.sort_by_key(|&(t, source, ..)| (t, source));
    for (t, source, target, mute) in commands {
        if mask & (1 << source) != 0 || (mask & (1 << target) != 0) == mute {
            continue;
        }
        mask ^= 1 << target;
        lanes[target as usize].changes.push((t, mute));
    }
    lanes
}

impl PlayTrack {
    fn send(&mut self, event: TrackEvent, channel: u8, time: i64, scale: i64) {
        if time < 0 {
            return;
        }
        self.events.push(event.with_tick((time / scale) as u32));
        self.event_channels.push(channel);
        if scale > 1 {
            self.file_ticks.push(time as u32);
        }
    }
}

/// Locate on stored ticks, then restart the interrupt queue. Otherwise
/// a PC or dump written before a cut can leak into the new pattern. There
/// is nothing to allocate for a launch outside a busy interval.
#[derive(Default)]
struct Launch {
    first: usize,
    ticks: Vec<i32>,
}

impl Launch {
    fn at(queue: &[Deferred], cut: i64) -> Self {
        let mut result = Self::default();
        let i = queue.partition_point(|e| i64::from(e.due) < cut);
        if queue.get(i).is_none_or(|e| i64::from(e.written) >= cut) {
            return result;
        }
        let mut previous = cut as i32 - 1;
        let mut old = queue[i].due;
        for item in &queue[i..] {
            // The first record which did not have to wait is absent from
            // this sparse queue. A gap means the backlog already cleared.
            if item.written > old {
                break;
            }
            old = item.due;
            if i64::from(item.written) >= cut {
                previous = item.written.max(previous + i32::from(!item.immediate));
                if previous == old { break; }
            }
            if let Some(index) = item.output {
                if result.ticks.is_empty() { result.first = index; }
                if result.first + result.ticks.len() != index { break; }
                result.ticks.push(previous);
            }
        }
        result
    }

    fn due(&self, index: usize, normal: i32) -> i32 {
        self.ticks.get(index.wrapping_sub(self.first)).copied().unwrap_or(normal)
    }
}

// Projecting through the same interrupt queue avoids approximating a
// linked track's pitch, delay, loop boundary or mute in the web editor.
enum Output<'a> {
    Events(&'a mut PlayTrack),
    Keys(&'a mut std::collections::BTreeMap<(u8, u8), (u32, bool)>),
}

struct Voice<'a> {
    w: Window,
    source: &'a Track,
    out: Output<'a>,
    muted: bool,
    changes: &'a [(i64, bool)],
    held: Vec<(u8, u8)>,
}

impl Voice<'_> {
    fn release(&mut self, t: i64) {
        let out = match &mut self.out {
            Output::Events(out) => out,
            Output::Keys(keys) => {
                keys.clear();
                return;
            }
        };
        // N:14db8 rotates each channel by 16 before marking the
        // bitset. N:14cb6..14ce4 scans it from the top down. Preserve
        // both releases if two channels alias the same ST bit.
        self.held.sort_by_key(|&(key, ch)| (key as u16 + (ch as u16) * 16) & 127);
        for (note, ch) in self.held.drain(..).rev() {
            let off = NoteOffEvent {
                tick: 0,
                note,
                velocity: 0,
                via_note_on: true,
                forced: true,
            };
            out.send(TrackEvent::NoteOff(off), ch, t, self.w.scale);
        }
    }

    fn advance(&mut self, time: i64) {
        while let Some((&(t, mute), rest)) = self.changes.split_first() {
            if t > time {
                break;
            }
            if mute {
                // N:14572 ends sounding keys at the mute, including when
                // the next stored note-off will be suppressed.
                self.release(t);
            }
            self.muted = mute;
            self.changes = rest;
        }
    }

    fn event(&mut self, event: &TrackEvent, channel: u8, time: i64) {
        self.advance(time);
        if self.w.skip_launch && time == -self.w.prior {
            return;
        }
        if self.muted
            || (time < 0 && !matches!(event, TrackEvent::NoteOn(_) | TrackEvent::NoteOff(_)))
        {
            return;
        }
        let event = transposed(
            event,
            self.w.transpose,
            channel,
            self.source.arrange_transpose_off_mask,
        );
        let out = match &mut self.out {
            Output::Events(out) => out,
            Output::Keys(keys) => {
                match event {
                    TrackEvent::NoteOn(e) => {
                        let state = keys.entry((channel, e.note)).or_default();
                        state.0 += 1;
                        state.1 = true;
                    }
                    TrackEvent::NoteOff(e) => {
                        if let Some(state) = keys.get_mut(&(channel, e.note)) {
                            state.0 = state.0.saturating_sub(1);
                            state.1 = false;
                        }
                    }
                    _ => {}
                }
                return;
            }
        };
        match &event {
            TrackEvent::NoteOn(e) => {
                // The ST keeps a key bit per track/channel, not an attack
                // count. Stored duplicate attacks and releases still play.
                if !self.held.contains(&(e.note, channel)) {
                    self.held.push((e.note, channel));
                }
            }
            TrackEvent::NoteOff(e) => self.held.retain(|&k| k != (e.note, channel)),
            _ => {}
        }
        out.send(event, channel, time, self.w.scale);
    }

    fn expand(&mut self) {
        let w = self.w;
        let track = self.source;
        let pos = &track.timing;
        if pos.main.is_empty() && pos.lead_in.is_empty() {
            return;
        }
        // An explicit stop replaces one bank before the next interrupt.
        // Other banks get a final turn on that tick before the global flush.
        let limit = w.len + i64::from(w.final_pass);
        let lp = pos.loop_len as i64;
        let offset = w.offset(track);
        let cut = offset - w.prior + i64::from(w.skip_launch);
        let main = Launch::at(&pos.delayed, cut);
        let lead = Launch::at(&pos.delayed_lead, cut);
        let edge = pos.loop_edge as i64;
        // When the flag falls on a window boundary, its releases belong
        // to the new window, interleaved with the other tracks there.
        let mut cycle = if lp > 0 { (offset - (edge - lp) - 1).max(0) / lp } else { 0 };
        loop {
            let base = cycle * lp - offset;
            let earliest = if cycle == 0 {
                pos.lead_in.first().copied().unwrap_or(0) as i64
            } else {
                0
            };
            if base + earliest >= limit {
                break;
            }
            let wraps = lp > 0 && (base + edge < w.len || (!w.continues && base + edge == w.len));
            let from = if wraps || !w.continues || !self.changes.is_empty() || matches!(self.out, Output::Keys(_)) {
                -w.prior
            } else {
                0
            };
            for (idx, &tick) in pos.lead_in.iter().enumerate() {
                let t = if cycle == 0 {
                    base + i64::from(lead.due(idx, tick))
                } else {
                    let repeat = pos.repeated_lead[idx];
                    if repeat < 0 {
                        continue;
                    }
                    base + repeat as i64
                };
                if (from..limit).contains(&t) {
                    self.event(&track.lead_in[idx], track.lead_in_channels[idx], t);
                }
            }
            let ticks = if cycle == 0 { &pos.main } else { &pos.repeated };
            let first = ticks.partition_point(|&tick| (tick as i64) + base < from);
            for (idx, &tick) in ticks.iter().enumerate().skip(first) {
                let tick = if cycle == 0 { main.due(idx, tick) } else { tick };
                let t = base + tick as i64;
                if t >= limit || (lp > 0 && tick as i64 >= edge) {
                    break;
                }
                self.event(&track.played[idx], track.played_channels[idx], t);
            }
            if lp == 0 {
                break;
            }
            if wraps {
                self.advance(base + edge);
                self.release(base + edge);
            }
            cycle += 1;
        }
        self.advance(w.len);
        if !w.continues {
            self.release(w.len);
        }
    }
}

/// The same traversal drives playback, tempo and MIDI export. A bank is a
/// physical group of 16 tracks, including the upper half of a 32-track row.
struct Bank<'a> {
    pattern: &'a Pattern,
    chain: i8,
    upper: bool,
    mask: u16,
    w: Window,
}

impl Bank<'_> {
    fn visit(&self, mut visit: impl FnMut(usize, &Track, &Mutes)) {
        let lanes = bank_mutes(self.pattern, self.w, self.mask);
        for (i, track) in self.pattern.tracks.iter().enumerate() {
            visit(i, track, &lanes[track.track_index as usize]);
        }
    }

    fn play(&self, out: &mut Vec<PlayTrack>) {
        self.visit(|i, track, lane| {
            let silent = track.params.muted || (lane.initial && lane.changes.is_empty());
            if silent && self.chain >= 0 {
                return;
            }
            let mut played = PlayTrack {
                slot: track.slot,
                port: track.params.port.min(5),
                channel: track.channel,
                name: track.name.clone(),
                pattern: self.pattern.index as u8,
                index_in_pattern: if self.upper { 16 + i } else { i },
                chain: self.chain,
                offset_ticks: (self.w.offset / self.w.scale) as i32,
                offset_file_ticks: self.w.offset as i32,
                continues: self.w.continues,
                events: Vec::new(),
                event_channels: Vec::new(),
                file_ticks: Vec::new(),
            };
            if !silent {
                Voice {
                    w: self.w,
                    source: track,
                    out: Output::Events(&mut played),
                    muted: lane.initial,
                    changes: &lane.changes,
                    held: Vec::new(),
                }
                .expand();
            }
            out.push(played);
        });
    }

    fn tempo(&self, start: i32, out: &mut Vec<TempoChange>) {
        self.visit(|_, track, lane| {
            if track.params.muted {
                return;
            }
            for ev in &track.tempo_events {
                self.w.repeats(track, ev.file_tick as i64, 0, |rel| {
                    if !lane.at(rel) {
                        out.push(TempoChange::new(
                            (start as i64 + rel) as i32, self.w.scale as u32, ev.bpm,
                        ));
                    }
                });
            }
        });
    }

    fn symbols(&self, base: i32, out: &mut Vec<ProjectedSymbol>) {
        self.visit(|_, track, lane| {
            if track.params.muted {
                return;
            }
            for sym in &track.symbols {
                if !matches!(sym.subtype, 0x3C | 0x3D) {
                    continue;
                }
                let Some(text) = sym.text.as_deref().filter(|t| !t.is_empty()) else {
                    continue;
                };
                self.w.repeats(track, sym.file_tick as i64, 0, |rel| {
                    if rel >= 0 && !lane.at(rel) {
                        out.push(ProjectedSymbol {
                            file_tick: (base as i64 + rel).max(0) as u32,
                            port: track.params.port.min(5),
                            channel: track.channel & 15,
                            slot: track.slot,
                            is_lyric: sym.subtype == 0x3D,
                            text: text.to_string(),
                        });
                    }
                });
            }
        });
    }
}

fn row_banks(song: &SongData, row: usize, mut visit: impl FnMut(Bank<'_>)) {
    row_banks_with_len(song, row, None, |b| visit(b));
}

fn row_banks_with_len(
    song: &SongData,
    row: usize,
    file_len_override: Option<u32>,
    mut visit: impl FnMut(Bank<'_>),
) {
    let Some(entry) = song.arrangement.get(row) else {
        return;
    };
    let scale = song.file_tick_scale.max(1) as i64;
    let len = file_len_override.unwrap_or(entry.file_length_ticks);
    let end = entry.file_tick_position + len as i32;
    for c in &entry.chains {
        let next = if file_len_override.is_some() {
            None
        } else {
            song.arrangement
                .get(row + 1)
                .filter(|n| n.file_tick_position == end)
                .and_then(|n| {
                    n.chains.iter().find(|n| {
                        (n.chain, n.pattern, n.start_file_tick) == (c.chain, c.pattern, c.start_file_tick)
                    })
                })
        };
        for upper in [false, true] {
            if upper && !(song.tracks_32_mode && c.upper_active && c.chain <= 2 && c.pattern <= 98)
            {
                continue;
            }
            let Some(pattern) = song.patterns.get(c.pattern as usize + usize::from(upper)) else {
                continue;
            };
            visit(Bank {
                pattern,
                chain: c.chain as i8,
                upper,
                mask: if upper { c.mute_mask_hi } else { c.mute_mask },
                w: Window {
                    scale,
                    len: len as i64,
                    prior: entry.file_tick_position.saturating_sub(c.start_file_tick) as i64,
                    offset: c.offset_file_ticks as i64,
                    skip_launch: c.start_file_tick < 0 && c.start_file_tick == song.start_file_tick,
                    final_pass: song.stop_file_tick == Some(end) && song.stop_mask & (1 << c.chain) == 0,
                    transpose: c.transpose,
                    continues: next.is_some_and(|c| !upper || c.upper_active),
                },
            });
        }
    }
}

fn pattern_banks(song: &SongData, index: usize, visit: impl FnMut(Bank<'_>)) {
    pattern_banks_with_len(song, index, None, false, visit);
}

fn pattern_banks_with_len(
    song: &SongData,
    index: usize,
    file_len: Option<u32>,
    ignore_arrange_mutes: bool,
    mut visit: impl FnMut(Bank<'_>),
) {
    let Some(pattern) = song.patterns.get(index) else {
        return;
    };
    let upper = if song.tracks_32_mode && index <= 98 {
        song.patterns.get(index + 1)
    } else {
        None
    };
    let scale = song.file_tick_scale.max(1) as i64;
    let len = file_len
        .map(i64::from)
        .unwrap_or_else(|| pattern.total_ticks.max(upper.map_or(0, |p| p.total_ticks)) as i64 * scale);
    let w = Window {
        scale,
        len,
        prior: 0,
        offset: 0,
        transpose: 0,
        continues: false,
        final_pass: false,
        skip_launch: false,
    };
    // With ARRANGE off, even a different PATTERN number plays
    // through the selected Arrange entry's mute words. The source
    // survives selecting another pattern with the number keys.
    let (row, chain) = song.pattern_mute_source;
    let selected = if ignore_arrange_mutes {
        None
    } else {
        song.arrangement.get(row).filter(|_| !song.arrange_mode)
            .and_then(|r| r.chains.iter().find(|c| Some(c.chain) == chain)
                .or_else(|| r.chains.iter().find(|c| c.start_file_tick == r.file_tick_position))
                .or_else(|| r.chains.first()))
    };
    visit(Bank {
        pattern,
        chain: -1,
        upper: false,
        mask: selected.map_or(0, |c| c.mute_mask),
        w,
    });
    if let Some(pattern) = upper {
        visit(Bank {
            pattern,
            chain: -1,
            upper: true,
            mask: selected.map_or(0, |c| c.mute_mask_hi),
            w,
        });
    }
}

/// All sounding banks, with entry masks, automation and loops applied.
pub fn row_tracks(song: &SongData, row: usize) -> Vec<PlayTrack> {
    let mut out = Vec::new();
    row_banks(song, row, |b| b.play(&mut out));
    out
}

/// Keys immediately before a row-relative file tick. The last two fields
/// count local voices and the ST's single held bit respectively. The first
/// four identify the chain (-1 in Pattern), physical slot, channel and key.
pub type HeldKey = (i8, u16, u8, u8, u32, bool);

/// Project only the changed source and its ghosts (slot 0 selects all).
/// A zero-length window ending here includes the prior part of a continuing
/// chain. Running loops jump to the applicable pass, even many hours in.
pub fn held_before(
    song: &SongData,
    row: Option<usize>,
    pattern: usize,
    file_tick: u32,
    source_slot: u16,
) -> Vec<HeldKey> {
    let mut out = Vec::new();
    let project = |mut bank: Bank<'_>| {
        bank.w.prior += i64::from(file_tick);
        bank.w.offset += i64::from(file_tick);
        bank.w.len = 0;
        bank.w.continues = true;
        bank.w.final_pass = false;
        bank.visit(|_, track, lane| {
            if track.params.muted || (source_slot != 0 && track.slot != source_slot
                && track.params.ghost_of != source_slot) {
                return;
            }
            let mut keys = std::collections::BTreeMap::new();
            Voice {
                w: bank.w,
                source: track,
                out: Output::Keys(&mut keys),
                muted: lane.initial,
                changes: &lane.changes,
                held: Vec::new(),
            }
            .expand();
            for ((channel, note), (voices, bit)) in keys {
                if voices > 0 {
                    out.push((bank.chain, track.slot, channel, note, voices, bit));
                }
            }
        });
    };
    match row {
        Some(index) => row_banks(song, index, project),
        None => pattern_banks(song, pattern, project),
    }
    out
}

/// A bounded window into the final row when no P_PATT 0 follows it.
/// Input and output are relative to the row start and the window start,
/// respectively, in file ticks. No implicit release at the window boundary.
pub fn open_row_tracks(
    song: &SongData,
    from_file_tick: u32,
    file_count: u32,
) -> Result<Vec<PlayTrack>, &'static str> {
    window_tracks(song, None, from_file_tick, file_count)
}

/// In ARRANGE --, one-shot tracks do not restart when a shorter loop wraps.
pub fn open_pattern_tracks(
    song: &SongData,
    pattern: usize,
    from_file_tick: u32,
    file_count: u32,
) -> Result<Vec<PlayTrack>, &'static str> {
    window_tracks(song, Some(pattern), from_file_tick, file_count)
}

fn window_banks(
    song: &SongData,
    pattern: Option<usize>,
    from: u32,
    count: u32,
    mut visit: impl FnMut(Bank<'_>),
) -> Result<(), &'static str> {
    if !(1..=6144).contains(&count) || from > i32::MAX as u32 - 0x20_0000 {
        return Err("Invalid playback window.");
    }
    let play = |mut bank: Bank<'_>| {
        bank.w.offset += from as i64;
        bank.w.prior += from as i64;
        bank.w.len = count as i64;
        bank.w.continues = true;
        visit(bank);
    };
    match pattern {
        Some(index) if index > 0 && index < song.patterns.len() => pattern_banks(song, index, play),
        Some(_) => return Err("Invalid pattern number."),
        None if song.stop_file_tick.is_some() || song.arrangement.is_empty() => {
            return Err("This arrangement has no open final row.");
        }
        None => row_banks(song, song.arrangement.len() - 1, play),
    }
    Ok(())
}

fn window_tracks(
    song: &SongData,
    pattern: Option<usize>,
    from: u32,
    count: u32,
) -> Result<Vec<PlayTrack>, &'static str> {
    let mut out = Vec::new();
    window_banks(song, pattern, from, count, |bank| bank.play(&mut out))?;
    Ok(out)
}

/// Changes relative to the start of an open playback window. Absence of a
/// change means that the tempo in effect at the end of the previous window
/// survives. Pattern None addresses the open final row of an arrangement.
pub fn open_tempo_map(
    song: &SongData,
    pattern: Option<usize>,
    from: u32,
    count: u32,
) -> Result<Vec<TempoChange>, &'static str> {
    let mut out = Vec::new();
    window_banks(song, pattern, from, count, |bank| bank.tempo(0, &mut out))?;
    Ok(super::tidy(out))
}

/// One local take, using exactly the same delay, transposition, velocity,
/// channel and interrupt rules as the resulting saved track. Nothing in
/// the rest of the document needs to be rebuilt for the next pass.
pub(crate) fn recording_track(
    img: &crate::image::SonImage,
    slot: u16,
    block: &crate::image::TrackBlock,
    from: u32,
    through: u32,
    transpose: i8,
) -> Option<PlayTrack> {
    use crate::image::{SLOT_FIRST_TRACK, TICK_ORIGIN, TRACKS_PER_PATTERN};
    let scale = i64::from(img.ticks_per_quarter() / 192);
    let pattern = Pattern {
        index: usize::from((slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN),
        tracks: vec![crate::view::view_track(img, slot, block)],
        name: String::new(),
        total_ticks: 0,
    };
    let mut out = Vec::with_capacity(1);
    Bank {
        pattern: &pattern,
        chain: -1,
        upper: false,
        mask: 0,
        w: Window {
            scale,
            len: i64::from(through - from),
            prior: 0,
            offset: i64::from(from) - i64::from(TICK_ORIGIN),
            transpose,
            continues: false,
            final_pass: false,
            skip_launch: false,
        },
    }
    .play(&mut out);
    out.pop()
}

/// Keep muted tracks in the pattern view so UI indices remain stable.
pub fn pattern_tracks(song: &SongData, pattern: usize) -> Vec<PlayTrack> {
    let mut out = Vec::new();
    pattern_banks(song, pattern, |b| b.play(&mut out));
    out
}

pub fn tempo_map(song: &SongData) -> Vec<TempoChange> {
    let mut map = vec![TempoChange::new(song.start_file_tick.min(0), song.file_tick_scale as u32, song.tempo)];
    for (row, entry) in song.arrangement.iter().enumerate() {
        row_banks(song, row, |b| b.tempo(entry.file_tick_position, &mut map));
    }
    super::tidy(map)
}

pub fn pattern_tempo_map(song: &SongData, pattern: usize) -> Vec<TempoChange> {
    let mut map = vec![TempoChange::new(0, song.file_tick_scale as u32, song.tempo)];
    pattern_banks(song, pattern, |b| b.tempo(0, &mut map));
    super::tidy(map)
}

/// Project sparse setup changes onto the active arrangement without
/// expanding notes, data dumps or the full playback length. Do not infer
/// a static selection from a looped setup sequence.
pub(crate) fn setup_timeline(
    song: &SongData,
    index: &std::collections::HashMap<u16, Vec<(i32, crate::device::Change)>>,
    out: &mut Vec<crate::device::Marker>,
) -> bool {
    let mut complete = true;
    let mut remaining = 131_072usize;
    let mut append = |base: i32, bank: Bank<'_>| {
        if remaining == 0 { return; }
        bank.visit(|_, track, lane| {
            let Some(events) = index.get(&track.slot) else { return };
            if track.params.muted || (lane.initial && lane.changes.is_empty()) { return; }
            if track.timing.loop_len > 0 || events.len() > remaining {
                complete = false;
                remaining = remaining.saturating_sub(events.len());
                return;
            }
            remaining -= events.len();
            for (tick, change) in events {
                let rel = i64::from(*tick) - bank.w.offset(track);
                if !(0..bank.w.len).contains(&rel) || lane.at(rel) { continue; }
                if out.len() == 4096 { complete = false; return; }
                out.push(crate::device::Marker {
                    file_tick: base + rel as i32,
                    port: track.params.port,
                    slot: track.slot,
                    change: change.clone(),
                });
            }
        });
    };
    if song.arrange_mode && !song.arrangement.is_empty() {
        for (i, row) in song.arrangement.iter().enumerate() {
            row_banks(song, i, |b| append(row.file_tick_position, b));
        }
    } else {
        pattern_banks(song, song.active_pattern_index, |b| append(0, b));
    }
    out.sort_by_key(|m| m.file_tick);
    complete && remaining > 0
}

#[derive(Debug, Clone)]
pub(crate) struct ProjectedSymbol {
    pub file_tick: u32,
    pub port: u8,
    pub channel: u8,
    pub slot: u16,
    pub is_lyric: bool,
    pub text: String,
}

#[derive(Debug, Clone)]
pub(crate) struct LeadInSetup {
    pub port: u8,
    pub channel: u8,
    pub slot: u16,
    pub event: TrackEvent,
}

pub(crate) fn pattern_tracks_for_len(
    song: &SongData,
    pattern: usize,
    file_len: u32,
    ignore_arrange_mutes: bool,
) -> Vec<PlayTrack> {
    let mut out = Vec::new();
    pattern_banks_with_len(song, pattern, Some(file_len), ignore_arrange_mutes, |b| b.play(&mut out));
    out
}

pub(crate) fn pattern_tempo_map_for_len(
    song: &SongData,
    pattern: usize,
    file_len: u32,
    ignore_arrange_mutes: bool,
) -> Vec<TempoChange> {
    let mut map = vec![TempoChange::new(0, song.file_tick_scale as u32, song.tempo)];
    pattern_banks_with_len(song, pattern, Some(file_len), ignore_arrange_mutes, |b| b.tempo(0, &mut map));
    super::tidy(map)
}

pub(crate) fn pattern_symbols_for_len(
    song: &SongData,
    pattern: usize,
    file_len: u32,
    ignore_arrange_mutes: bool,
) -> Vec<ProjectedSymbol> {
    let mut out = Vec::new();
    pattern_banks_with_len(song, pattern, Some(file_len), ignore_arrange_mutes, |b| b.symbols(0, &mut out));
    out
}

pub(crate) fn row_tracks_for_len(
    song: &SongData,
    row: usize,
    file_len_override: Option<u32>,
) -> Vec<PlayTrack> {
    let mut out = Vec::new();
    row_banks_with_len(song, row, file_len_override, |b| b.play(&mut out));
    out
}

pub(crate) fn row_tempo_map_for_len(
    song: &SongData,
    row: usize,
    file_len_override: Option<u32>,
) -> Vec<TempoChange> {
    let mut map = Vec::new();
    if let Some(entry) = song.arrangement.get(row) {
        row_banks_with_len(song, row, file_len_override, |b| {
            b.tempo(entry.file_tick_position, &mut map)
        });
    }
    super::tidy(map)
}

pub(crate) fn row_symbols_for_len(
    song: &SongData,
    row: usize,
    file_len_override: Option<u32>,
) -> Vec<ProjectedSymbol> {
    let mut out = Vec::new();
    if let Some(entry) = song.arrangement.get(row) {
        row_banks_with_len(song, row, file_len_override, |b| {
            b.symbols(entry.file_tick_position, &mut out)
        });
    }
    out
}

/// Collect setup messages stored in `track.lead_in` (pre-bar-1) that were not
/// already dispatched by an upbeat or negative delay, so DAW exports can chase
/// opening bank/program/mix/SysEx state to tick 0.
pub(crate) fn opening_lead_in_setup(
    song: &SongData,
    pattern: Option<usize>,
    ignore_arrange_mutes: bool,
) -> Vec<LeadInSetup> {
    let mut out = Vec::new();
    let collect_bank = |bank: Bank<'_>, out: &mut Vec<LeadInSetup>| {
        bank.visit(|_, track, lane| {
            if track.params.muted || lane.initial {
                return;
            }
            if bank.w.offset(track) < 0 {
                // Upbeat or negative track delay already covers pre-bar-1 events in playback.
                return;
            }
            for (i, ev) in track.lead_in.iter().enumerate() {
                let (ch, ev) = match ev {
                    TrackEvent::Hardware(HardwareEvent {
                        tick,
                        message: HardwareMessage::Rmg { bytes },
                    }) => match TrackEvent::from_template(*tick, bytes) {
                        Some(pair) if !matches!(pair.1, TrackEvent::NoteOn(_) | TrackEvent::NoteOff(_)) => pair,
                        _ => continue,
                    },
                    TrackEvent::Hardware(_)
                    | TrackEvent::NoteOn(_)
                    | TrackEvent::NoteOff(_)
                    | TrackEvent::Aftertouch(_) => continue,
                    TrackEvent::ControlChange(cc)
                        if !matches!(cc.controller, 0 | 32 | 7 | 10 | 11 | 91 | 93) =>
                    {
                        continue
                    }
                    other => (
                        track.lead_in_channels.get(i).copied().unwrap_or(track.channel) & 15,
                        other.clone(),
                    ),
                };
                out.push(LeadInSetup {
                    port: track.params.port.min(5),
                    channel: ch,
                    slot: track.slot,
                    event: ev.with_tick(0),
                });
            }
        });
    };
    if let Some(p) = pattern {
        pattern_banks_with_len(song, p, None, ignore_arrange_mutes, |b| collect_bank(b, &mut out));
    } else if !song.arrangement.is_empty() {
        row_banks_with_len(song, 0, None, |b| collect_bank(b, &mut out));
    }
    out
}
