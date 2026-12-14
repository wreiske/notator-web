//! Loop 10: SysEx Editor, Bulk Dump Handshakes (`P_USER 120, 125..=127`),
//! Notator 3.21 Manufacturer ID Table (`C:0x2a022`), and Standard Synth Checksum Helpers.

#[cfg(feature = "wasm")]
use serde::{Deserialize, Serialize};

use crate::image::*;
use crate::record::{pack_midi_to_event, unpack_event_to_midi};

pub mod recovery;

/// Decoded SysEx packet from a `0xF0` lead record + extension records (`N:0x18b8c`).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SysExMessage {
    /// Raw file tick of the `0xF0` lead record.
    pub tick: u32,
    /// Payload bytes EXCLUDING leading `0xF0` and trailing `0xF7` (all `< 0x80`).
    pub data: Vec<u8>,
    /// True if finalized by `ext[3] & 0x80` (or single lead record).
    pub has_eox: bool,
    /// Nonstandard storage can be meaningful even when the wire bytes agree.
    #[cfg_attr(feature = "wasm", serde(default, skip_serializing_if = "Option::is_none"))]
    pub storage: Option<PacketStorage>,
    /// Manufacturer name from Notator SL 3.21's lookup table (`C:0x2a022`), if known.
    pub manufacturer: Option<String>,
}

/// Summarize unusual packing without copying padding bytes into the payload.
/// Extension numbers here start at one, matching the editor.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize), serde(rename_all = "camelCase"))]
pub struct PacketStorage {
    pub records: usize,
    pub early_markers: usize,
    pub short_blocks: usize,
    pub masked: usize,
    pub padding: usize,
    pub invalid: Option<(usize, u8)>,
}

fn packet_storage(ev: &Event, has_eox: bool) -> Option<PacketStorage> {
    let mut info = PacketStorage { records: ev.ext.len(), ..Default::default() };
    for i in 0..info.records {
        let (payload, n) = ev.ext_payload(i);
        if !(1..=6).contains(&n) {
            info.invalid.get_or_insert((i + 1, n));
            continue;
        }
        if i + 1 < info.records {
            info.early_markers += usize::from(payload[3] & 128 != 0);
            info.short_blocks += usize::from(n < 6);
        }
        info.masked += usize::from(n >= 3 && payload[2] & 128 != 0);
        info.padding += payload[usize::from(n)..].iter().filter(|b| **b & 127 != 0).count();
    }
    (!has_eox || info.invalid.is_some() || info.early_markers + info.short_blocks + info.masked + info.padding > 0)
        .then_some(info)
}

fn valid_counts(ev: &Event) -> bool {
    (0..ev.ext.len()).all(|i| (1..=6).contains(&ev.ext_payload(i).1))
}

/// A bad length in a continuation must not turn the remainder into an
/// independent MIDI message. Keep that track's dump available for editing.
pub(crate) fn valid_dump(t: &TrackBlock) -> bool {
    t.events.iter().all(|ev| ev.status() != 15 || valid_counts(ev))
}

/// Bulk-dump handshake / wait primitives (`P_USER 120, 125, 126, 127`, `N:0x14336..0x14912`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase"))]
pub enum SysExHandshake {
    /// `P_USER 120` (`"ignore Bytes"`, `N:0x14546`): discard next `count` (`0..=255`) ST MIDI-IN bytes
    /// while still decrementing WaitBytes counter `0x1a16c`.
    IgnoreBytes { count: u8 },
    /// `P_USER 125` (`N:0x14480`): standalone wait for incoming `0xF7` EOX on any MIDI-IN port
    /// (N:14488 clears the low seven bits before N:145be merges bit 7).
    WaitEox { timeout_units: u8 },
    /// `P_USER 126` (`"E&WaitBytes&E"`, `N:0x1489c`): mid-SysEx wait for `count` (`0..=127`) ST MIDI-IN bytes
    /// WITHOUT emitting `0xF7`/`0xF0` (next `0xF0` event continues the SAME SysEx stream!).
    WaitBytesContinue { count: u8 },
    /// `P_USER 127` (`"Wait Bytes"`, `N:0x1488e`): emit `0xF7`, wait for `count` (`0..=127`) ST MIDI-IN bytes,
    /// then emit fresh `0xF0` for the next SysEx packet.
    WaitBytesRestart { count: u8 },
}

/// One step in a track's SysEx bulk dump sequence.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "wasm", serde(tag = "step", rename_all = "camelCase", rename_all_fields = "camelCase"))]
pub enum BulkDumpStep {
    Packet {
        event_index: usize,
        message: SysExMessage,
    },
    Handshake {
        event_index: usize,
        tick: u32,
        handshake: SysExHandshake,
        /// Only present when E displays an eighth bit that N:148ae drops.
        #[cfg_attr(feature = "wasm", serde(default, skip_serializing_if = "Option::is_none"))]
        stored_value: Option<u8>,
    },
}

/// Unpack a `0xF0` [`Event`] into a [`SysExMessage`] (`N:0x14832..0x14910`).
pub fn unpack_sysex_event(ev: &Event) -> Option<SysExMessage> {
    if ev.status() != 0x0F {
        return None;
    }
    let full = unpack_event_to_midi(ev)?;
    let data = if full.len() >= 2 && full[0] == 0xF0 && *full.last()? == 0xF7 {
        full[1..full.len() - 1].to_vec()
    } else {
        full
    };
    let has_eox = ev.ext.is_empty() || ev.ext.last().is_some_and(|r| r[3] & 0x80 != 0);
    let manufacturer = data
        .first()
        .and_then(|&id| notator_manufacturer_name(id))
        .map(str::to_string);
    Some(SysExMessage {
        tick: ev.position(),
        data,
        has_eox,
        storage: packet_storage(ev, has_eox),
        manufacturer,
    })
}

/// Pack payload bytes (with or without `0xF0`/`0xF7` framing) into a Notator SL 3.21 `0xF0` [`Event`]
/// (`N:0x18b8c` — requires `>= 2` payload bytes, sets `ext[3] |= 0x80` on final extension record).
pub fn pack_sysex_event(tick: u32, payload_or_framed: &[u8]) -> Option<Event> {
    let mut framed = Vec::with_capacity(payload_or_framed.len() + 2);
    if payload_or_framed.first() != Some(&0xF0) {
        framed.push(0xF0);
    }
    framed.extend_from_slice(payload_or_framed);
    if framed.last() != Some(&0xF7) {
        framed.push(0xF7);
    }
    if framed.len() < 4 || framed[1..framed.len() - 1].iter().any(|&b| b > 127) {
        return None;
    }
    pack_midi_to_event(&framed, tick)
}

/// Match an event list data-byte edit even when the bulk editor supplied
/// the entire frame. N:18bce decodes each count separately. N:14904 masks
/// the top bits on output, so preserve those bits and any unused bytes.
pub fn update_sysex_event(old: &mut Event, payload_or_framed: &[u8]) -> bool {
    if old.status() != 15 {
        return false;
    }
    let Some(new) = pack_sysex_event(old.position(), payload_or_framed) else {
        return false;
    };
    let bytes = payload_or_framed.strip_prefix(&[0xf0]).unwrap_or(payload_or_framed);
    let data = bytes.strip_suffix(&[0xf7]).unwrap_or(bytes);
    old.set_data1(new.data1());
    old.set_data2(new.data2());
    let len = (0..old.ext.len()).map(|i| usize::from(old.ext_payload(i).1)).sum::<usize>();
    if len + 2 != data.len() || !valid_counts(old) {
        old.ext = new.ext;
        return true;
    }
    let mut offset = 2;
    for i in 0..old.ext.len() {
        let n = usize::from(old.ext_payload(i).1);
        for (stored, value) in old.ext[i].iter_mut().zip(&data[offset..offset + n]) {
            *stored = (*stored & 128) | *value;
        }
        offset += n;
    }
    true
}

pub(crate) fn handshake_value(ev: &Event) -> u8 {
    ev.data2() | ((ev.channel() & 8) << 4)
}

/// Decode a `P_USER 120, 125, 126, 127` bulk-dump handshake event (`N:0x14336..0x1489c`).
pub fn decode_sysex_handshake(ev: &Event) -> Option<SysExHandshake> {
    if ev.status() != 0x7 {
        return None;
    }
    let val8 = handshake_value(ev);
    match ev.data1() {
        120 => Some(SysExHandshake::IgnoreBytes { count: val8 }),
        125 => Some(SysExHandshake::WaitEox { timeout_units: val8 }),
        126 => Some(SysExHandshake::WaitBytesContinue { count: ev.data2() & 0x7F }),
        127 => Some(SysExHandshake::WaitBytesRestart { count: ev.data2() & 0x7F }),
        _ => None,
    }
}

/// Encode a [`SysExHandshake`] into a 6-byte Notator `P_USER` [`Event`].
pub fn encode_sysex_handshake(tick: u32, h: SysExHandshake) -> Event {
    let t = tick.min(0x000F_FFFE);
    match h {
        SysExHandshake::IgnoreBytes { count } => {
            let ch = if count & 0x80 != 0 { 0x08 } else { 0 };
            Event::new(0x7, 120, t, count & 0x7F, ch, 0x10)
        }
        SysExHandshake::WaitEox { timeout_units } => {
            let ch = if timeout_units & 0x80 != 0 { 0x08 } else { 0 };
            Event::new(0x7, 125, t, timeout_units & 0x7F, ch, 0x10)
        }
        SysExHandshake::WaitBytesContinue { count } => {
            Event::new(0x7, 126, t, count & 0x7F, 0, 0x10)
        }
        SysExHandshake::WaitBytesRestart { count } => {
            Event::new(0x7, 127, t, count & 0x7F, 0, 0x10)
        }
    }
}

/// Extract all SysEx packets and bulk-dump handshake steps from a track.
pub fn extract_bulk_dump(t: &TrackBlock) -> Vec<BulkDumpStep> {
    let mut out = Vec::new();
    for (idx, ev) in t.events.iter().enumerate() {
        if let Some(message) = unpack_sysex_event(ev) {
            out.push(BulkDumpStep::Packet {
                event_index: idx,
                message,
            });
        } else if let Some(handshake) = decode_sysex_handshake(ev) {
            out.push(BulkDumpStep::Handshake {
                event_index: idx,
                tick: ev.position(),
                handshake,
                stored_value: (ev.data1() >= 126 && ev.channel() & 8 != 0)
                    .then(|| handshake_value(ev)),
            });
        }
    }
    out
}

/// Read-only description of the original transmitter. Never send this
/// directly to a port: N:14868 can leave a message open and N:148a4
/// can emit an extra F7. Live output uses complete transmissions below.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase"))]
pub enum AtariDumpAction {
    Payload { start: bool, end: bool, short: bool },
    Bytes { count: u8, restart: bool, trailing_eox: bool, reads_end: bool },
    Eox { budget: u8 },
    Ignore { count: u8 },
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct AtariDumpStep {
    pub event_index: usize,
    /// File position at which the transmitter enters this step. A positive
    /// reply wait can delay the actual write without advancing this cursor.
    pub tick: u32,
    pub action: AtariDumpAction,
    /// N:148dc can treat the terminator itself as a short packet. Keep
    /// these two bytes on the read-only comparison side of the API.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub end_data: Option<[u8; 2]>,
}

/// Trace framing and read-ahead from the unfiltered six-byte records.
/// A regular MIDI event breaks adjacency even if the dump editor hides it.
pub fn atari_dump_plan(t: &TrackBlock) -> Vec<AtariDumpStep> {
    use AtariDumpAction as Action;
    use SysExHandshake as Wait;
    let mut steps = Vec::new();
    let mut resume = None;
    for (i, ev) in t.events.iter().enumerate() {
        if ev.status() == 15 {
            let (tick, start) = resume.take().unwrap_or((ev.position(), true));
            let short = ev.ext.is_empty();
            // N:14862 tests the extension bit before looking ahead.
            let wait = if short { None } else {
                t.events.get(i + 1).and_then(decode_sysex_handshake)
            };
            let restart = matches!(wait, Some(Wait::WaitBytesRestart { .. }));
            let end = !short && !matches!(wait, Some(Wait::WaitBytesContinue { .. }));
            steps.push(AtariDumpStep {
                event_index: i, tick, action: Action::Payload { start, end, short },
                end_data: None,
            });
            if let Some(Wait::WaitBytesContinue { count } | Wait::WaitBytesRestart { count }) = wait {
                let next = t.events.get(i + 2).is_some_and(|e| e.status() == 15);
                // N:148dc tests just the status nibble. The usual 7FFFFFFF
                // terminator can be misread as two data bytes. Only the
                // offline check sees these. Never append them to a stream.
                let reads_end = i + 2 == t.events.len() && t.end_mark[1] >> 4 == 15;
                steps.push(AtariDumpStep {
                    event_index: i + 1, tick,
                    action: Action::Bytes { count, restart, trailing_eox: !next && !reads_end, reads_end },
                    end_data: reads_end.then_some([t.end_mark[0] & 0x7f, t.end_mark[4] >> 1]),
                });
                if next {
                    resume = Some((tick, restart));
                }
            }
        } else if let Some(h) = decode_sysex_handshake(ev) {
            let action = match h {
                Wait::WaitEox { timeout_units } => Action::Eox { budget: timeout_units & 128 },
                Wait::IgnoreBytes { count } => Action::Ignore { count },
                // N:14352 simply returns for a standalone 126 or 127.
                _ if steps.last().is_some_and(|step| step.event_index == i) => continue,
                _ => Action::Skipped,
            };
            steps.push(AtariDumpStep { event_index: i, tick: ev.position(), action, end_data: None });
        }
    }
    steps
}

/// The original transmitter reads ahead across P_USER 126 and the
/// immediately following packet without writing F7 or a second F0.
/// Keep the offsets for a duplex byte stream. A message-only transport
/// can still send a joined packet when every wait is zero.
pub fn transmission(events: &[Event], tick: u32) -> Option<(crate::types::SysExEvent, usize)> {
    let mut data = unpack_event_to_midi(events.first().filter(|ev| ev.status() == 15 && valid_counts(ev))?)?;
    let mut waits = Vec::new();
    let mut n = 1;
    while let [pause, next, ..] = &events[n..] {
        let Some(SysExHandshake::WaitBytesContinue { count }) = decode_sysex_handshake(pause) else {
            break;
        };
        if next.status() != 15 {
            break;
        }
        if !valid_counts(next) {
            return None;
        }
        let part = unpack_event_to_midi(next)?;
        data.pop(); // previous F7
        waits.push((data.len(), count));
        data.extend_from_slice(&part[1..]); // skip next F0
        n += 2;
    }
    Some((crate::types::SysExEvent { tick, data, waits }, n))
}

/// N:14862..1489a looks past the final extension for P_USER 127.
/// It closes this packet, waits for the reply and immediately starts
/// the next packet without consulting either later file position.
/// Keep the two messages separate so Web MIDI can send complete frames.
#[derive(Default)]
pub(crate) struct RestartChain {
    next: Option<(usize, u32)>,
}

impl RestartChain {
    /// The wait and the packet after it both run at the original start.
    pub fn start(&self, index: usize) -> Option<u32> {
        self.next.filter(|&(wait, _)| index == wait || index == wait + 1).map(|(_, at)| at)
    }

    pub fn after(&mut self, events: &[Event], last: usize, at: u32) {
        self.next = match &events[last..] {
            [lead, wait, next, ..] if !lead.ext.is_empty() && next.status() == 15
                && matches!(decode_sysex_handshake(wait), Some(SysExHandshake::WaitBytesRestart { .. })) =>
                    Some((last + 1, at)),
            _ => None,
        };
    }
}

pub fn transmissions(t: &TrackBlock) -> impl Iterator<Item = (usize, crate::types::SysExEvent, usize)> + '_ {
    let mut i = if valid_dump(t) { 0 } else { t.events.len() };
    std::iter::from_fn(move || {
        while let Some(event) = t.events.get(i) {
            let start = i;
            if let Some((packet, n)) = transmission(&t.events[i..], event.position()) {
                i += n;
                return Some((start, packet, i - 1));
            }
            i += 1;
        }
        None
    })
}

/// Each entry contains the file tick and complete F0..F7 bytes.
pub fn reassemble_sysex_streams(t: &TrackBlock) -> Vec<(u32, Vec<u8>)> {
    transmissions(t).map(|(_, msg, _)| (msg.tick, msg.data)).collect()
}

/// N:15bc8..15bf0 compares the live and processed clocks in *file*
/// ticks, including at 384 PPQN. This is independent of the separate
/// blocked-interrupt watchdog at N:15bbe.
pub const RELOCATE_LAG: u32 = 0x600;

/// N:11ba2..11bc4 wraps at 512 and leaves one byte free. Long F0..F7
/// intervals in the 3.21 monochrome STE traces average 0.32064 ms/byte.
const TX_CAPACITY: usize = 511;
const ST_BYTE_MS: f64 = 0.32064;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum SetupRisk {
    Low,
    NearLimit,
    Likely,
    WaitForReply,
}

/// N:15b56 counts timer entries until the scan completes. At 3,000
/// N:15c06 requests Stop even if N:15be8 already requested a locate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum SetupWatchdog {
    Possible,
    Likely,
}

/// Read-only estimate for an isolated track played from the pattern
/// start on the built-in MIDI port. No driver or hardware is involved.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct SetupTiming {
    pub bytes: usize,
    pub din_ms: f64,
    pub bpm: f64,
    pub ppqn: u32,
    pub lag_limit: u32,
    pub peak_lag: Option<u32>,
    pub risk: SetupRisk,
    /// Estimated MIDI Song Position in sixteenths for a single opening
    /// dump well beyond the limit. Normal playback never skips notes.
    pub song_position: Option<u16>,
    pub watchdog: Option<SetupWatchdog>,
}

fn lag_risk(peak: u32) -> SetupRisk {
    // The branch is deterministic but the timer phase at F7 can vary.
    if peak.abs_diff(RELOCATE_LAG) <= 8 {
        SetupRisk::NearLimit
    } else if peak >= RELOCATE_LAG {
        SetupRisk::Likely
    } else {
        SetupRisk::Low
    }
}

/// 3.21 Timer A, N:17276..172da. The live position is reset partway
/// through START, but the interrupt count runs from the beginning.
/// Keep in sync with atariTickRate and stStartTiming in lib/playback.
struct SetupQueue {
    bpm100: u16,
    ppqn: u32,
    ticks_per_ms: f64,
    carries_per_ms: f64,
    reset_ms: f64,
    ready_ms: f64,
}

impl SetupQueue {
    fn new(img: &SonImage) -> Self {
        use crate::tempo::{BPM100_MAX, BPM100_MIN};
        let bpm100 = ((img.tempo_bpm() * 100.0 + 1e-8) as u16).clamp(BPM100_MIN, BPM100_MAX);
        let ppqn = img.ticks_per_quarter();
        let twice = ppqn == 384 && bpm100 <= crate::tempo::BPM100_1536_DUAL_STEP;
        let multiplier = if twice { 2 } else { 1 };
        let increment = u32::from(bpm100) * multiplier * 0x3aaa / 10_000;
        let carries_per_ms = (2_457.6 / (16.0 * 110.0)) * (f64::from(increment) / 65536.0);
        let carries = (10.35 * carries_per_ms).floor();
        let reset_ms = (carries / carries_per_ms - 0.2).max(0.0);
        Self {
            bpm100,
            ppqn,
            ticks_per_ms: carries_per_ms * f64::from(ppqn / 192 / multiplier),
            carries_per_ms,
            reset_ms,
            ready_ms: 13.6 + 0.19 * carries + 2.95 - reset_ms,
        }
    }

    fn queued_ms(&self) -> f64 {
        (self.ready_ms - TX_CAPACITY as f64 * ST_BYTE_MS).max(0.0)
    }

    fn enqueue(&mut self, tick: u32, bytes: usize) -> u32 {
        let when = f64::from(tick) / self.ticks_per_ms;
        self.ready_ms = self.ready_ms.max(when) + bytes as f64 * ST_BYTE_MS;
        ((self.queued_ms() - when).max(0.0) * self.ticks_per_ms) as u32
    }

    // N:15c7c requests a seek. N:17514 samples the timer again shortly after
    // queuing F7 at N:148ac. The median difference from the queue
    // estimate in 132 boundary probes was 1.56 ms. Round to a carry,
    // including two-tick carries above 144 BPM at 384 PPQN.
    fn locate_tick(&self) -> u32 {
        let carries = ((self.queued_ms() + 1.6) * self.carries_per_ms).round() as u32;
        let step = if self.ticks_per_ms > self.carries_per_ms { 2 } else { 1 };
        carries.saturating_mul(step)
    }

    // The watchdog counts carries even in double-step mode. The locate
    // can keep scanning after F7 is queued. Sparse passes take roughly
    // 60–90 ms. Add a conservative allowance for busy passages. This is
    // a warning margin, never added to playback or a device timestamp.
    fn watchdog(&self, scan_events: usize, start: u32) -> Option<SetupWatchdog> {
        // A later dump starts its own interrupt. Time already spent
        // playing from bar one is outside the watchdog's nesting depth.
        let elapsed = if start == 0 {
            self.reset_ms + self.queued_ms()
        } else {
            self.queued_ms() - f64::from(start) / self.ticks_per_ms
        };
        let at_queue = elapsed * self.carries_per_ms;
        let scan_ms = 90.0 + 0.14 * scan_events.saturating_sub(160) as f64;
        if at_queue >= 3000.0 + 8.0 {
            Some(SetupWatchdog::Likely)
        } else if at_queue + scan_ms * self.carries_per_ms >= 3000.0 - 8.0 {
            Some(SetupWatchdog::Possible)
        } else {
            None
        }
    }
}

/// One already framed packet on the active ST port. Only lengths and
/// raw file ticks are needed, never the contents of a musician's bank.
#[derive(Debug, Clone, Copy)]
#[cfg_attr(feature = "wasm", derive(Deserialize))]
pub struct OpeningPacket {
    pub tick: u32,
    pub bytes: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct OpeningTiming {
    pub packets: usize,
    pub bytes: u64,
    pub live_tick: u32,
    pub peak_lag: u32,
    pub risk: SetupRisk,
    pub song_position: Option<u16>,
    pub alternate_position: Option<u16>,
    pub watchdog: Option<SetupWatchdog>,
}

/// Estimate a burst with no intervening channel or clock traffic.
pub fn opening_timing(img: &SonImage, packets: &[OpeningPacket], scan_events: usize) -> Option<OpeningTiming> {
    opening_timing_with_traffic(img, packets, &[], scan_events)
}

/// The scan finishes every write on a file tick before it services a
/// jump. For nearby packets the notes and F8s between two writes also
/// occupy the ring. 'between[i]' is the number of bytes after packet
/// i-1 and before i. These consume time but never count as SysEx bytes.
/// A half beat bounds the estimate. At either resolution even the latest
/// packet inside this window is well before a possible relocation.
pub fn opening_timing_with_traffic(
    img: &SonImage,
    packets: &[OpeningPacket],
    between: &[u32],
    scan_events: usize,
) -> Option<OpeningTiming> {
    let mut queue = SetupQueue::new(img);
    let first = packets.first()?.tick;
    if first >= 0x100000 - TICK_ORIGIN || (!between.is_empty() && (between.len() != packets.len() || between[0] != 0)) {
        return None;
    }
    let times = first..=(first + queue.ppqn / 2).min(0x100000 - TICK_ORIGIN - 1);
    if packets.iter().any(|p| p.bytes < 3 || !times.contains(&p.tick))
        || packets.windows(2).any(|p| p[0].tick > p[1].tick)
    {
        return None;
    }
    let mut bytes = 0;
    let mut peak = 0;
    let mut count = 0;
    for (i, p) in packets.iter().enumerate() {
        // An idle cable drains while we wait for the next tick. On a
        // blocked cable the entire preceding stream is still in front.
        queue.ready_ms += f64::from(between.get(i).copied().unwrap_or(0)) * ST_BYTE_MS;
        bytes += u64::from(p.bytes);
        count += 1;
        peak = peak.max(queue.enqueue(p.tick, p.bytes as usize));
        if packets.get(i + 1).is_some_and(|next| next.tick == p.tick) {
            continue;
        }
        if lag_risk(peak) != SetupRisk::Low {
            break;
        }
    }
    let live_tick = queue.locate_tick();
    let risk = lag_risk(peak);
    let watchdog = if risk == SetupRisk::Low { None } else { queue.watchdog(scan_events, first) };
    let step = queue.ppqn / 4;
    let position = live_tick / step;
    let clear = risk == SetupRisk::Likely && watchdog.is_none() && position < 0x4000;
    // A few file ticks of interrupt phase can change the aligned
    // sixteenth. Offer both candidates inside the same eight-tick band
    // used for the lag decision. Never invent an out-of-range pointer.
    let alternate = if clear && live_tick % step <= 8 && position > 1 {
        Some((position - 1) as u16)
    } else if clear && step - live_tick % step <= 8 && position < 0x3fff {
        Some((position + 1) as u16)
    } else {
        None
    };
    Some(OpeningTiming {
        packets: count,
        bytes,
        live_tick,
        peak_lag: peak,
        risk,
        song_position: clear.then_some(position as u16),
        alternate_position: alternate,
        watchdog,
    })
}

/// Count framed bytes after joining P_USER 126 continuations. DIN time
/// is a lower bound (ten bits at 31,250 bps). Simulate queue occupancy
/// at header tempo, allowing a gap to drain earlier packets. The lag
/// estimate excludes other tracks, tempo edits, loops and device delays.
pub fn setup_timing(img: &SonImage, track: &TrackBlock) -> SetupTiming {
    let mut queue = SetupQueue::new(img);
    let waits = track.events.iter().any(|ev| match decode_sysex_handshake(ev) {
        Some(SysExHandshake::WaitEox { .. }) => true,
        Some(SysExHandshake::WaitBytesContinue { count } | SysExHandshake::WaitBytesRestart { count }) => count > 0,
        _ => false,
    });
    let mut bytes = 0;
    let mut peak = 0;
    let mut opening_only = false;
    let mut chain = RestartChain::default();
    for (index, (first, stream, last)) in transmissions(track).enumerate() {
        let at = chain.start(first).unwrap_or(stream.tick);
        chain.after(&track.events, last, at);
        opening_only = index == 0 && at == TICK_ORIGIN;
        bytes += stream.data.len();
        peak = peak.max(queue.enqueue(at.saturating_sub(TICK_ORIGIN), stream.data.len()));
    }
    let risk = if waits { SetupRisk::WaitForReply } else { lag_risk(peak) };
    let position = queue.locate_tick() / (queue.ppqn / 4);
    let watchdog = if opening_only && !waits { queue.watchdog(0, 0) } else { None };
    let clear = opening_only && risk == SetupRisk::Likely && watchdog.is_none() && position < 0x4000;
    SetupTiming {
        bytes,
        din_ms: bytes as f64 * 0.32,
        bpm: f64::from(queue.bpm100) / 100.0,
        ppqn: queue.ppqn,
        lag_limit: RELOCATE_LAG,
        peak_lag: (!waits).then_some(peak),
        risk,
        song_position: clear.then_some(position as u16),
        watchdog,
    }
}

/// Exact Notator SL 3.21 MIDI Manufacturer ID lookup table (`C:0x2a022`, `C:0x44c6a..0x44f7b`,
/// plus special-case `0x51` Fostex at `C:0x2a032`).
pub fn notator_manufacturer_name(id: u8) -> Option<&'static str> {
    match id {
        // US Manufacturers (`0x01..=0x1F`, `C:0x44c6a`)
        0x01 => Some("Sequential"),
        0x02 => Some("IDP"),
        0x03 => Some("Oct-Plateau"),
        0x04 => Some("Moog"),
        0x05 => Some("Passport"),
        0x06 => Some("Lexicon"),
        0x07 => Some("Kurzweil"),
        0x08 => Some("Fender"),
        0x09 => Some("Gulbransen"),
        0x0A => Some("AKG"),
        0x0B => Some("Voyce Music"),
        0x0C => Some("Waveframe"),
        0x0D => Some("ADA"),
        0x0E => Some("Garfield"),
        0x0F => Some("Ensoniq"),
        0x10 => Some("Oberheim"),
        0x11 => Some("Apple"),
        0x12 => Some("Grey Matter"),
        0x13 => Some("Digidesign"),
        0x14 => Some("Palm Tree"),
        0x15 => Some("JL Cooper"),
        0x16 => Some("Lowrey"),
        0x17 => Some("Adams-Smith"),
        0x18 => Some("EMU Systems"),
        0x19 => Some("Harmony"),
        0x1A => Some("ART"),
        0x1B => Some("Baldwin"),
        0x1C => Some("Eventide"),
        0x1F => Some("Clarity"),
        // European Manufacturers (`0x20..=0x30`, `C:0x44e41`)
        0x21 => Some("Siel"),
        0x22 => Some("Synthaxe"),
        0x24 => Some("Hohner"),
        0x25 => Some("Twister"),
        0x26 => Some("Solton"),
        0x27 => Some("Jellinghaus"),
        0x28 => Some("Southworth"),
        0x29 => Some("PPG"),
        0x2A => Some("JEN"),
        0x2B => Some("SSL"),
        0x2C => Some("Strueven"),
        0x2D => Some("Neve"),
        0x2F => Some("Elka"),
        0x30 => Some("Dynacord"),
        // Japanese Manufacturers (`0x40..=0x4C`, `C:0x44ede`)
        0x40 => Some("Kawai"),
        0x41 => Some("Roland"),
        0x42 => Some("Korg"),
        0x43 => Some("Yamaha"),
        0x44 => Some("Casio"),
        0x46 => Some("Kamiya"),
        0x47 => Some("Akai"),
        0x48 => Some("Japan Victor"),
        0x49 => Some("Mesosha"),
        // Special case (`C:0x2a02c`)
        0x51 => Some("Fostex"),
        _ => None,
    }
}

/// Standard 7-bit 2's-complement MIDI synth checksum (Roland / Yamaha).
/// Note: ergonomic synth utility (not a native `CREATOR.RSC` routine).
pub fn roland_checksum(address_and_data: &[u8]) -> u8 {
    let sum = address_and_data
        .iter()
        .fold(0u8, |acc, &b| acc.wrapping_add(b & 0x7F));
    (128u8.wrapping_sub(sum & 0x7F)) & 0x7F
}

/// Alias for [`roland_checksum`] (Yamaha 7-bit 2's-complement checksum uses the same formula).
pub fn yamaha_checksum(data: &[u8]) -> u8 {
    roland_checksum(data)
}

/// Standard 7-bit XOR checksum (used by e.g. Korg / Ensoniq / Kawai formats).
pub fn xor_checksum(data: &[u8]) -> u8 {
    data.iter().fold(0u8, |acc, &b| acc ^ (b & 0x7F)) & 0x7F
}
