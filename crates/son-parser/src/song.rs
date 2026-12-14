//! Decoded views over a [`SonImage`]: song parameters, track parameters,
//! notes and the arrangement list.
//!
//! Everything here reads from, and writes back into, the raw bytes held by the
//! image, so decoding never loses information and an edit changes only the
//! bits that belong to the edited field. Field locations are documented in
//! `docs/re/02-header-fields.md` and `docs/re/03-tracks-events.md`.

use crate::image::*;

/// A note editor knows which release ends a positive-length note. Preserve
/// that pairing when placing it on the next attack at the same tick. A raw
/// event insertion or file import still follows the original event order.
/// Deliberate same-tick notes keep their own release after the attack.
pub(crate) fn insert_note_event(events: &mut Vec<Event>, ev: Event, ends_earlier: bool) {
    insert_note_at_cursor(events, ev, ends_earlier, None)
}

pub(crate) fn insert_note_at_cursor(
    events: &mut Vec<Event>,
    ev: Event,
    ends_earlier: bool,
    gap: Option<usize>,
) {
    let pos = ev.position();
    let mut i = events.len();
    while i > 0 && events[i - 1].position() > pos {
        i -= 1;
    }
    let end = i;
    // C:1fc0e opens the pair at the cursor. N:1551c can swap equal
    // positions only if the *second* record is a note (9) or P_FLAG.
    // Coming from the left, an existing CC or explicit Off stays on
    // the right of the gap. A new zero-length release must still
    // follow its own attack.
    if let Some(gap) = gap.filter(|_| ev.is_note_on() || ends_earlier) {
        while i > gap && events[i - 1].position() == pos {
            i -= 1;
        }
        while i < end && matches!(events[i].status(), 9 | 4) && ev.lead[0] > events[i].lead[0] {
            i += 1;
        }
    }
    if ev.status() == 9 {
        while i > 0 && events[i - 1].position() == pos && events[i - 1].lead[0] > ev.lead[0] {
            i -= 1;
        }
    }
    if ends_earlier {
        debug_assert!(ev.is_note_off());
        i = i.min(before_attack(&events[..end], &ev));
    } else if gap.is_some() && ev.is_note_on() {
        // A fresh attack must not steal a previous key's release at
        // this tick. Preserve the existing note pair on a re-strike.
        if let Some(at) = events[i..end].iter().rposition(|other| {
            other.is_note_off() && other.channel() == ev.channel() && other.data1() == ev.data1()
        }) {
            i += at + 1;
        }
    }
    events.insert(i, ev);
}

fn before_attack(events: &[Event], ev: &Event) -> usize {
    let mut at = events.len();
    for (j, other) in events.iter().enumerate().rev() {
        if other.position() != ev.position() {
            break;
        }
        if other.is_note_on() && other.data1() == ev.data1() && other.channel() == ev.channel() {
            at = j;
        }
    }
    at
}

/// Keep a pitch or channel change in place, including its order relative
/// to other releases, controllers and chord tones. Only move a release
/// if the change puts it behind a new attack of its own channel and key.
#[derive(Default)]
pub(crate) struct Revoicing {
    affected: std::collections::HashSet<(u32, u8, u8)>,
    prior: std::collections::HashSet<usize>,
}

impl Revoicing {
    pub fn change(&mut self, old: &Note, key: u8, channel: u8) {
        if old.key != key || old.channel != channel {
            self.affected.insert((old.start, key, channel));
            if let Some(end) = old.end {
                self.affected.insert((end, key, channel));
            }
        }
    }

    pub fn prepare<'a>(&mut self, originals: impl Iterator<Item = &'a Note>) {
        if !self.affected.is_empty() {
            self.prior.extend(originals.filter_map(|n| {
                n.off_index.filter(|_| n.end.is_some_and(|end| end > n.start))
            }));
        }
    }

    pub fn append(&self, events: &mut Vec<Event>, i: usize, ev: Event) {
        if !self.prior.is_empty() && ev.is_note_off() && self.prior.contains(&i)
            && self.affected.contains(&(ev.position(), ev.data1(), ev.channel()))
        {
            let at = before_attack(events, &ev);
            events.insert(at, ev);
        } else {
            events.push(ev);
        }
    }
}

// ── song parameters ────────────────────────────────────────────────────────

/// Legacy integer tempo (BPM); only meaningful when [`P_TEMPO`] is absent.
pub const P_LEGACY_TEMPO: usize = 0x006;
/// Time signature numerator (word).
/// Six words, stride 4: per output port, the channels whose tracks ignore the
/// arrangement transpose (bit n = MIDI channel n+1).
pub const P_ARR_TRANSPOSE_OFF: usize = 0x042;
pub const P_SIG_NUMERATOR: usize = 0x01C;
/// Time signature denominator index into the same table as signature events.
pub const P_SIG_DENOMINATOR: usize = 0x01E;

/// View ticks per beat (C:436ba). In file order the display reads
/// /4, /6, /8, /12, /16, /24, /32, /48, /2. Code 8 is a half
/// note, despite the unrelated power-of-two table in the SMF writer.
pub(crate) const BEAT_TICKS: [u32; 9] = [192, 128, 96, 64, 48, 32, 24, 16, 384];

pub(crate) fn signature_code(denominator: u16) -> Option<usize> {
    BEAT_TICKS.iter().position(|beat| 768 / beat == u32::from(denominator))
}
/// Channel names: 65 entries of 9 bytes (entry 0 = "original", then
/// channel + 16 * port for ports A-D).
pub const P_CHANNEL_NAMES: usize = 0x064;
pub(crate) const S7_CHANNEL_NAMES: usize = 0x04e8;

pub(crate) fn channel_name_range(port: u8, channel: u8) -> Option<std::ops::Range<usize>> {
    if port > 5 || !(1..=16).contains(&channel) {
        return None;
    }
    let i = usize::from(port) * 16 + usize::from(channel);
    if port < 4 {
        let at = P_CHANNEL_NAMES + i * 9;
        Some(at..at + 9)
    } else {
        let at = S7_CHANNEL_NAMES + (i - 65) * 8;
        Some(at..at + 8)
    }
}

/// "1/1536 Resolution" flag (byte, bit 0): positions are stored doubled.
pub const P_HIGH_RESOLUTION: usize = 0x32F;
/// Tempo as BPM x 10000 (long). Values below 250000 mean "absent".
pub const P_TEMPO: usize = 0x3F0;

impl SonImage {
    /// Ticks per quarter note: 192, or 384 when the 1/1536 flag is set.
    pub fn ticks_per_quarter(&self) -> u32 {
        if self.param_u8(P_HIGH_RESOLUTION) & 1 != 0 {
            384
        } else {
            192
        }
    }

    /// Song tempo in BPM. Falls back to the legacy word for pre-3.x files,
    /// exactly as the loader does (`CREATOR.RSC` 0x18604).
    pub fn tempo_bpm(&self) -> f64 {
        let t = self.param_u32(P_TEMPO);
        if t >= 250_000 {
            t as f64 / 10_000.0
        } else {
            self.param_u16(P_LEGACY_TEMPO) as f64
        }
    }

    /// Set the song tempo. Both the precise long and the legacy word are
    /// written so older readers stay roughly right.
    pub fn set_tempo_bpm(&mut self, bpm: f64) {
        let v = (bpm * 10_000.0).round().clamp(250_000.0, 2_500_000.0) as u32;
        self.set_param_u32(P_TEMPO, v);
        self.set_param_u16(P_LEGACY_TEMPO, (v as f64 / 10_000.0).round() as u16);
    }

    /// Preserve unknown indices on load and report them as an unknown denominator.
    pub fn time_signature(&self) -> (u16, Option<u16>) {
        let code = usize::from(self.param_u16(P_SIG_DENOMINATOR));
        let den = BEAT_TICKS.get(code).map(|beat| (768 / beat) as u16);
        (self.param_u16(P_SIG_NUMERATOR), den)
    }

    /// Ticks in one bar of the song's main time signature.
    pub fn ticks_per_bar(&self) -> u32 {
        let (num, den) = self.time_signature();
        let whole = self.ticks_per_quarter() * 4;
        (num.max(1) as u32) * whole / den.unwrap_or(4) as u32
    }

    /// Name of MIDI channel 1..16 on port A..F. C:13014 selects the
    /// 9-byte header cells on A..D, then the packed 8-byte E/F setup
    /// fields. An unavailable port has no aliases in the header.
    pub fn channel_name(&self, port: u8, channel: u8) -> String {
        self.channel_name_field(port, channel).map(ascii).unwrap_or_default()
    }

    pub(crate) fn channel_name_field(&self, port: u8, channel: u8) -> Option<&[u8]> {
        let range = channel_name_range(port, channel)?;
        if port < 4 {
            self.params.get(range)
        } else {
            crate::rmg::slot7_body(self)?.get(range)
        }
    }

    /// Pattern numbers (0-99) that have at least one track block. Pattern 0
    /// is the program's stop pattern; the arrangement names patterns by the
    /// same numbers.
    pub fn used_patterns(&self) -> Vec<u16> {
        let mut v: Vec<u16> = self
            .blocks
            .iter()
            .filter(|b| b.slot >= SLOT_FIRST_TRACK)
            .map(|b| (b.slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN)
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    }
}

pub(crate) fn ascii(raw: &[u8]) -> String {
    crate::options::decode_atari_st(raw)
}

// ── track parameters ───────────────────────────────────────────────────────

/// Playback parameters stored in a track header. None of them is baked into
/// the events; the engine applies them at playback.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct TrackParams {
    /// Header +0 bit 0.
    pub muted: bool,
    /// Header +0 bit 1 (`N:0x1466a`): drop channel events whose stored channel
    /// differs from the track's forced channel (when `channel != 0`).
    #[cfg_attr(feature = "wasm", serde(default))]
    pub channel_filter: bool,
    /// Header +1: one bit per event type that is filtered out.
    pub event_filter: u8,
    /// 0 = events keep their own channel, 1-16 = force this channel.
    pub channel: u8,
    /// MIDI output port, 0 = A .. 5 = F.
    pub port: u8,
    /// Quantize table index (0-18).
    pub quantize: u8,
    pub transpose: i8,
    pub velocity: i8,
    pub compress: i8,
    pub groove: u8,
    pub lowest_note: u8,
    pub highest_note: u8,
    /// Delay in ticks (signed).
    pub delay: i16,
    /// Loop setting; non-zero enables the loop point event.
    pub loop_len: u16,
    /// Slot index this track is a ghost of, 0 = none.
    pub ghost_of: u16,
    pub name: String,
}

impl TrackBlock {
    pub fn params(&self) -> TrackParams {
        let h = &self.header;
        TrackParams {
            muted: h[0] & 1 != 0,
            channel_filter: h[0] & 2 != 0,
            event_filter: h[1],
            channel: h[3] & 0x1F,
            port: h[3] >> 5,
            quantize: h[4],
            transpose: h[5] as i8,
            velocity: h[6] as i8,
            compress: h[7] as i8,
            groove: h[8],
            lowest_note: h[9],
            highest_note: h[0xA],
            delay: i16::from_be_bytes([h[0x10], h[0x11]]),
            loop_len: u16::from_be_bytes([h[0x12], h[0x13]]),
            ghost_of: u16::from_be_bytes([h[0x14], h[0x15]]),
            name: self.name(),
        }
    }

    /// Write `p` into the header, touching only the bits each field owns.
    pub fn set_params(&mut self, p: &TrackParams) {
        let h = &mut self.header;
        h[0] = (h[0] & !3) | (p.muted as u8) | ((p.channel_filter as u8) << 1);
        h[1] = p.event_filter;
        h[3] = (p.channel & 0x1F) | (p.port.min(7) << 5);
        h[4] = p.quantize;
        h[5] = p.transpose as u8;
        h[6] = p.velocity as u8;
        h[7] = p.compress as u8;
        h[8] = p.groove;
        h[9] = p.lowest_note;
        h[0xA] = p.highest_note;
        h[0x10..0x12].copy_from_slice(&p.delay.to_be_bytes());
        h[0x12..0x14].copy_from_slice(&p.loop_len.to_be_bytes());
        h[0x14..0x16].copy_from_slice(&p.ghost_of.to_be_bytes());
        self.set_name(&p.name);
    }

    /// Pair note-ons with their note-offs.
    ///
    /// A note ends at the next note-off (status 8, or status 9 with velocity
    /// 0) with the same key and channel; nested notes on one key pair
    /// last-in-first-out, as the engine does. Unterminated notes have
    /// `end == None`; stray note-offs are ignored.
    pub fn notes(&self) -> Vec<Note> {
        let mut out: Vec<Note> = Vec::new();
        // Open notes per (key, channel): indices into `out`.
        let mut open: std::collections::HashMap<(u8, u8), Vec<usize>> = Default::default();
        for (i, ev) in self.events.iter().enumerate() {
            let key = (ev.data1(), ev.channel());
            if ev.is_note_on() {
                open.entry(key).or_default().push(out.len());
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
                if let Some(n) = open.get_mut(&key).and_then(Vec::pop) {
                    out[n].end = Some(ev.position());
                    out[n].off_index = Some(i);
                }
            }
        }
        out
    }

    /// Insert a note the way the editor does (`CREATOR.RSC` 0x1fc0e): the
    /// note-off is a status-9 event with velocity 0 at `start + length`.
    pub fn insert_note(&mut self, start: u32, length: u32, key: u8, velocity: u8, channel: u8) {
        let on = Event::new(9, key, start, velocity.clamp(1, 127), channel, 0x10);
        let off = Event::new(9, key, start + length, 0, channel, 0x10);
        insert_note_event(&mut self.events, on, false);
        insert_note_event(&mut self.events, off, length > 0);
    }

    /// Remove the note whose note-on is `events[on_index]`, together with its
    /// paired note-off. Returns `false` if that event is not a note-on.
    pub fn delete_note(&mut self, on_index: usize) -> bool {
        let Some(n) = self.notes().into_iter().find(|n| n.on_index == on_index) else {
            return false;
        };
        if let Some(off) = n.off_index {
            self.events.remove(off); // off always follows on
        }
        self.events.remove(on_index);
        true
    }
}

/// A note-on paired with its note-off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    /// Raw tick position of the note-on (origin [`TICK_ORIGIN`]).
    pub start: u32,
    /// Raw tick position of the note-off, if one was found.
    pub end: Option<u32>,
    pub key: u8,
    pub velocity: u8,
    pub channel: u8,
    /// Index of the note-on in `TrackBlock::events`.
    pub on_index: usize,
    /// Index of the note-off in `TrackBlock::events`.
    pub off_index: Option<usize>,
}

// ── arrangement ────────────────────────────────────────────────────────────

/// One arrangement entry (slot 3): a lead record and three extension records.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArrangeEntry {
    /// Pattern number. A zero on any chain stops the song.
    pub pattern: u8,
    /// Raw start position in ticks (origin [`TICK_ORIGIN`]).
    pub position: u32,
    /// Transpose in semitones.
    pub transpose: i8,
    /// Chain: 0 = a, 1 = b, 2 = c, 3 = d.
    pub chain: u8,
    /// Pattern position that plays at the entry's position, raw ticks.
    /// Normally [`TICK_ORIGIN`]; lower when the pattern starts with an upbeat.
    pub upbeat: u32,
    /// Bit n set = track n+1 muted for this entry (tracks 1..16).
    pub mute_mask: u16,
    /// Raw big-endian word at `ext3[4..5]` (`P_PATT +0x16..+0x17`): in 32-track
    /// mode (`hdr 0x32B bit 0`), bit n set = track n+17 muted for chains A..C
    /// (`N:0x16b20`, `C:0x215e8`). In 16-track mode typically `0x80D2`.
    pub mute_mask_hi: u16,
    /// Up to 9 characters.
    pub name: String,
    /// Index of the entry's lead in the slot-3 event list.
    pub event_index: usize,
}

impl SonImage {
    /// Decode the arrangement list. Entries of all four chains share one
    /// position-sorted list; an entry lasts until the next one in its chain.
    pub fn arrangement(&self) -> Vec<ArrangeEntry> {
        let Some(t) = self.track(SLOT_ARRANGE) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for (i, ev) in t.events.iter().enumerate() {
            if ev.status() != 3 || ev.ext.len() != 3 {
                continue;
            }
            let e1 = ev.ext[0];
            let upbeat = u32::from_be_bytes([e1[0], e1[1], e1[2], e1[3]]) & 0x000F_FFFF;
            // Mask bits 7 and 15 are mirrored into byte 0 bits 0 and 1; bit 7
            // of bytes 4 and 5 is ignored by both readers.
            let mut mask = u16::from_be_bytes([e1[4], e1[5]]) & 0x7F7F;
            if e1[0] & 1 != 0 {
                mask |= 0x0080;
            }
            if e1[0] & 2 != 0 {
                mask |= 0x8000;
            }
            let mut name = Vec::with_capacity(9);
            name.extend(ev.ext[1].iter().map(|b| b & 0x7F));
            name.extend(ev.ext[2][..3].iter().map(|b| b & 0x7F));
            let name_end = name.iter().position(|&b| b == 0).unwrap_or(name.len());
            let decoded_name = crate::options::decode_ext_7bit_str(&name[..name_end])
                .trim_end()
                .to_string();
            out.push(ArrangeEntry {
                pattern: ev.data1(),
                position: ev.position(),
                transpose: ev.data2() as i8 - 0x3F,
                chain: ev.channel(),
                upbeat,
                mute_mask: mask,
                mute_mask_hi: u16::from_be_bytes([ev.ext[2][4], ev.ext[2][5]]),
                name: decoded_name,
                event_index: i,
            });
        }
        out
    }
}
