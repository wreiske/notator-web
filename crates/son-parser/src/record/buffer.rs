//! Shift+Return (manual 7.9). Scratch memory belongs to one open
//! document. It cannot reach a file, revision or output port by itself.
use super::{
    IncomingMidi, LiveThruProcessor, RecordCommitResult, RecordMode, RecordSession,
    ThruProcessResult, MAX_EVENT_TICK,
};
use crate::image::{
    Event, SonImage, SLOT_COUNT, SLOT_FIRST_TRACK, SLOT_SENTINEL, TRACKS_PER_PATTERN,
};
use std::collections::VecDeque;

/// Retain recent performances without allowing a continuous controller
/// stream to grow the player indefinitely. Count the six-byte records
/// occupied by each event, including any extension chain.
pub const BUFFER_LIMIT: usize = 16_384;

#[derive(Debug, Default)]
pub struct RecordingBuffer {
    events: VecDeque<Event>,
    records: usize,
    packets: usize,
    include_sysex: bool,
    pub thin_events: bool,
    pub bar1_snap_disabled: bool,
    truncated: bool,
}

impl RecordingBuffer {
    pub fn len(&self) -> usize {
        self.events.len()
    }

    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    pub fn truncated(&self) -> bool {
        self.truncated
    }

    pub fn packet_count(&self) -> usize {
        self.packets
    }

    /// Off by default for every document. Revoking consent drops any
    /// pending packets without losing the performance around them.
    pub fn include_sysex(&mut self, enabled: bool) {
        self.include_sysex = enabled;
        if !enabled && self.packets != 0 {
            self.events.retain(|e| e.status() != 15);
            self.records = self.events.len();
            self.packets = 0;
        }
    }

    /// Call on Stop, a discontinuous seek or the *audible* Cycle boundary.
    pub fn clear(&mut self) {
        self.events.clear();
        self.records = 0;
        self.packets = 0;
        self.truncated = false;
    }

    /// Process monitoring and recording together. Keep post-filter,
    /// post-Transform input before output channel/transpose and do not
    /// re-run Thru when the user changes destination or recovers the take.
    pub fn monitor(
        &mut self,
        msg: &IncomingMidi,
        thru: &mut LiveThruProcessor,
    ) -> ThruProcessResult {
        let (events, result) = thru.process_group(msg);
        for event in events {
            let packet = event.status() == 15;
            if packet {
                // Never record a message made by Transform, an incomplete
                // packet or a stream containing a second status.
                if !self.include_sysex
                    || msg.bytes.len() < 4
                    || msg.bytes[0] != 0xf0
                    || msg.bytes.last() != Some(&0xf7)
                    || msg.bytes[1..msg.bytes.len() - 1].iter().any(|b| *b >= 128)
                {
                    continue;
                }
            } else if !(8..=14).contains(&event.status())
                || !event.ext.is_empty()
                || (event.status() == 11 && event.data1() >= 120)
            {
                continue;
            }
            let size = event.record_count();
            if size > BUFFER_LIMIT {
                // A single oversize packet must never displace music
                // only to leave a truncated dump behind.
                self.truncated = true;
                continue;
            }
            while self.records + size > BUFFER_LIMIT {
                let first = self.events.pop_front().expect("buffer contains records");
                self.records -= first.record_count();
                self.packets -= usize::from(first.status() == 15);
                self.truncated = true;
            }
            self.records += size;
            self.packets += usize::from(packet);
            self.events.push_back(event);
        }
        result
    }

    /// Recover to the cursor at the instant of Shift+Return. The manual
    /// requires an empty track. Enforce that rule before consuming the
    /// buffer or touching Undo, even for opaque blocks and linked tracks.
    pub fn recover(
        &mut self,
        image: &mut SonImage,
        slot: u16,
        release_tick: u32,
    ) -> Result<RecordCommitResult, &'static str> {
        self.recover_on_bank(image, slot, release_tick, false)
    }

    /// Supply a physical slot and the displayed bank of the cursor.
    pub fn recover_on_bank(
        &mut self,
        image: &mut SonImage,
        slot: u16,
        release_tick: u32,
        upper: bool,
    ) -> Result<RecordCommitResult, &'static str> {
        if self.is_empty() {
            return Err("Play some MIDI during playback before recovering a take.");
        }
        if !(SLOT_FIRST_TRACK + TRACKS_PER_PATTERN..SLOT_COUNT as u16).contains(&slot)
            || image.block_index(SLOT_SENTINEL).is_none()
            || (upper
                && (slot < SLOT_FIRST_TRACK + 2 * TRACKS_PER_PATTERN
                    || image.param_u8(crate::options::P_OPTION_FLAGS) & 1 == 0))
        {
            return Err("Select a track in an editable pattern.");
        }
        if image.block_index(slot).is_some()
            && !image.track(slot).is_some_and(|t| {
                t.params().ghost_of == 0
                    && t.events.is_empty()
                    && t.leading_ext.is_empty()
                    && t.trailer.is_empty()
            })
        {
            return Err(
                "Select an empty track and try again before Stop. Your take is still in memory.",
            );
        }
        let mut take = RecordSession::start(image, RecordMode::FreshOrReplace, slot);
        // Cycle clears the unarmed buffer. The latest pass keeps the
        // actual input channels, unlike a layered Record session.
        take.cycle = false;
        take.thin_events = self.thin_events;
        take.bar1_snap_enabled = !self.bar1_snap_disabled;
        take.upper_bank = upper;
        take.editing = true;
        // N:18262 sets the receive length to six. With a two-byte
        // payload there is no extension for N:18bb8 to mark, so N:17762
        // waits for a subsequent event. Shift+Return seals any such
        // trailing leads with the raw input flag still set. The web
        // monitor can still deliver a complete, terminated message.
        for event in self.events.iter_mut().rev() {
            if event.status() != 15 || !event.ext.is_empty() {
                break;
            }
            event.lead[5] |= 0x10;
        }
        let mut end = release_tick.min(MAX_EVENT_TICK);
        // N:14cba scans the held bitmap from the highest key down. Track
        // each attack on its original channel so overlapping notes do
        // not strand a voice or leave the editor with an unpaired attack.
        let mut held = [[0u16; 16]; 128];
        for event in self.events.drain(..) {
            end = end.max(event.position());
            let count = &mut held[usize::from(event.data1() & 127)][usize::from(event.channel())];
            if event.is_note_on() {
                *count += 1;
            } else if event.is_note_off() {
                *count = count.saturating_sub(1);
            }
            take.slot1_events.push(event);
        }
        self.clear();
        for (pitch, channels) in held.iter().enumerate().rev() {
            for (channel, count) in channels.iter().enumerate() {
                for _ in 0..*count {
                    take.slot1_events
                        .push(Event::new(9, pitch as u8, end, 0, channel as u8, 0x10));
                }
            }
        }
        Ok(take.commit(image))
    }
}
