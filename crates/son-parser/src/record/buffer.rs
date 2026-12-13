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
/// stream to grow the player indefinitely. Each record has no extensions.
pub const BUFFER_LIMIT: usize = 16_384;

#[derive(Debug, Default)]
pub struct RecordingBuffer {
    events: VecDeque<Event>,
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

    /// Call on Stop, a discontinuous seek or the *audible* Cycle boundary.
    pub fn clear(&mut self) {
        self.events.clear();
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
            // Unarmed recovery is for channel music only. In particular
            // never place a dump, channel mode or P_USER command in a take.
            if !(8..=14).contains(&event.status())
                || !event.ext.is_empty()
                || (event.status() == 11 && event.data1() >= 120)
            {
                continue;
            }
            if self.events.len() == BUFFER_LIMIT {
                self.events.pop_front();
                self.truncated = true;
            }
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
        take.upper_bank = upper;
        take.editing = true;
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
        self.truncated = false;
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
