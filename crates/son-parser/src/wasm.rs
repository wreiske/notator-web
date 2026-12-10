//! Browser bindings.
//!
//! [`SonDocument`] holds a parsed file. The UI reads it with `songData()`,
//! edits it through the methods here and gets file bytes back from
//! `toBytes()`. Patterns are addressed by number (0-99), tracks 0-15.

use crate::image::*;
use crate::types::SongData;
use crate::view::{self, EditedNote};
use crate::{edit, play};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

fn to_js<T: serde::Serialize>(v: &T) -> Result<JsValue, JsError> {
    serde_wasm_bindgen::to_value(v).map_err(|e| JsError::new(&e.to_string()))
}

/// Parse a .SON file and return the SongData as a JS object.
#[wasm_bindgen]
pub fn parse_son_wasm(data: &[u8]) -> Result<JsValue, JsError> {
    let song = crate::parse_song_data(data).map_err(|e| JsError::new(&e.to_string()))?;
    to_js(&song)
}

/// Export a .SON file to Standard MIDI File bytes.
#[wasm_bindgen]
pub fn export_midi_wasm(data: &[u8], song_name: &str) -> Result<Vec<u8>, JsError> {
    let song = crate::parse_song_data(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(crate::export_to_midi(&song, song_name))
}

#[derive(Deserialize)]
struct JsNote {
    start: u32,
    end: u32,
    key: u8,
    velocity: u8,
}

/// An open `.SON` file that can be edited and saved.
#[wasm_bindgen]
pub struct SonDocument {
    image: SonImage,
    /// View of `image`, rebuilt after an edit when next needed.
    song: Option<SongData>,
    /// A copied track (header and events).
    clipboard: Option<TrackBlock>,
}

fn err(msg: &str) -> JsError {
    JsError::new(msg)
}

fn from_js<T: serde::de::DeserializeOwned>(v: JsValue) -> Result<T, JsError> {
    serde_wasm_bindgen::from_value(v).map_err(|e| JsError::new(&e.to_string()))
}

use crate::edit::ArrangeEdit;

#[wasm_bindgen]
impl SonDocument {
    /// Parse `.SON` bytes.
    #[wasm_bindgen(constructor)]
    pub fn new(data: &[u8]) -> Result<SonDocument, JsError> {
        let image = SonImage::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(SonDocument { image, song: None, clipboard: None })
    }

    fn song(&mut self) -> &SongData {
        if self.song.is_none() {
            self.song = Some(view::build_song_data(&self.image));
        }
        self.song.as_ref().unwrap()
    }

    fn slot(&self, pattern: u16, track: u16) -> Result<u16, JsError> {
        if pattern >= PATTERN_COUNT || track >= TRACKS_PER_PATTERN {
            return Err(err("pattern or track out of range"));
        }
        Ok(track_slot(pattern, track))
    }

    fn track_mut(&mut self, pattern: u16, track: u16) -> Result<&mut TrackBlock, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        self.image.track_mut(slot).ok_or_else(|| err("no such track"))
    }

    // ── Reading ─────────────────────────────────────────────────────────

    /// The current state as a SongData object.
    #[wasm_bindgen(js_name = songData)]
    pub fn song_data(&mut self) -> Result<JsValue, JsError> {
        to_js(self.song())
    }

    /// Serialise to `.SON` bytes.
    #[wasm_bindgen(js_name = toBytes)]
    pub fn to_bytes(&self) -> Vec<u8> {
        self.image.to_bytes()
    }

    /// What arrangement row `row` plays: an array of PlayTrack objects.
    #[wasm_bindgen(js_name = rowTracks)]
    pub fn row_tracks(&mut self, row: usize) -> Result<JsValue, JsError> {
        to_js(&play::row_tracks(self.song(), row))
    }

    /// What pattern `pattern` plays on its own: an array of PlayTrack objects.
    #[wasm_bindgen(js_name = patternTracks)]
    pub fn pattern_tracks(&mut self, pattern: usize) -> Result<JsValue, JsError> {
        to_js(&play::pattern_tracks(self.song(), pattern))
    }

    /// Tempo over time when pattern `pattern` plays on its own.
    #[wasm_bindgen(js_name = patternTempoMap)]
    pub fn pattern_tempo_map(&mut self, pattern: usize) -> Result<JsValue, JsError> {
        to_js(&play::pattern_tempo_map(self.song(), pattern))
    }

    /// Rename a pattern (8 characters). False if the song has no setup block.
    #[wasm_bindgen(js_name = renamePattern)]
    pub fn rename_pattern(&mut self, pattern: u16, name: &str) -> bool {
        self.song = None;
        self.image.set_pattern_name(pattern, name)
    }

    /// Export the whole song as a Standard MIDI File. `programs`, `volumes`
    /// and `pans` (16 entries each, may be empty) override the per-channel
    /// defaults.
    #[wasm_bindgen(js_name = exportMidi)]
    pub fn export_midi(&mut self, name: &str, programs: &[u8], volumes: &[u8], pans: &[u8]) -> Vec<u8> {
        let mut song = self.song().clone();
        for (dst, src) in [
            (&mut song.channel_config.programs, programs),
            (&mut song.channel_config.volumes, volumes),
            (&mut song.channel_config.pans, pans),
        ] {
            for (d, s) in dst.iter_mut().zip(src) {
                *d = (*s).min(127);
            }
        }
        crate::export_to_midi(&song, name)
    }

    /// Standard MIDI File of one track as it plays in its pattern. Empty
    /// when the track plays nothing.
    #[wasm_bindgen(js_name = exportTrackMidi)]
    pub fn export_track_midi(&mut self, pattern: u16, track: u16, name: &str) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        Ok(crate::midi_export::export_track_to_midi(self.song(), pattern as usize, slot, name).unwrap_or_default())
    }

    /// Every event of a track (notes, controllers, pseudo events) as an
    /// array of EventInfo objects.
    #[wasm_bindgen(js_name = eventList)]
    pub fn event_list(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        to_js(&edit::event_list(&self.image, self.slot(pattern, track)?))
    }

    /// The arrangement as stored: one object per entry, all chains mixed,
    /// in file order.
    #[wasm_bindgen(js_name = arrangeEntries)]
    pub fn arrange_entries(&self) -> Result<JsValue, JsError> {
        let list: Vec<ArrangeEdit> =
            self.image.arrangement().iter().map(|e| ArrangeEdit::from_entry(&self.image, e)).collect();
        to_js(&list)
    }

    // ── Notes and events ────────────────────────────────────────────────

    /// Replace the notes of a track. `notes` is an array of
    /// `{start, end, key, velocity}` in view ticks. Creates the track if the
    /// slot is empty. Returns `[kept, changed, deleted, inserted]`.
    #[wasm_bindgen(js_name = setTrackNotes)]
    pub fn set_track_notes(&mut self, pattern: u16, track: u16, notes: JsValue) -> Result<Vec<u32>, JsError> {
        let slot = self.slot(pattern, track)?;
        let notes: Vec<JsNote> = from_js(notes)?;
        let edited: Vec<EditedNote> = notes
            .into_iter()
            .map(|n| EditedNote { start: n.start, end: n.end, key: n.key & 0x7F, velocity: n.velocity.clamp(1, 127) })
            .collect();
        match self.image.track(slot) {
            None => {
                self.image.create_track(slot);
            }
            Some(t) if t.params().ghost_of != 0 => {
                return Err(err("this is a ghost track: edit the track it copies"));
            }
            Some(_) => {}
        }
        self.song = None;
        let r = view::apply_notes(&mut self.image, slot, &edited).ok_or_else(|| err("track cannot be edited"))?;
        Ok(vec![r.kept as u32, r.changed as u32, r.deleted as u32, r.inserted as u32])
    }

    /// Change fields of one event: `change` is `{tick?, data1?, data2?,
    /// channel?}`. Returns the event's new index.
    #[wasm_bindgen(js_name = updateEvent)]
    pub fn update_event(&mut self, pattern: u16, track: u16, index: usize, change: JsValue) -> Result<usize, JsError> {
        let slot = self.slot(pattern, track)?;
        let change: edit::EventChange = from_js(change)?;
        self.song = None;
        edit::update_event(&mut self.image, slot, index, change).ok_or_else(|| err("this event cannot be edited"))
    }

    /// Insert a plain event (status 7 or 10-14). Returns its index.
    #[wasm_bindgen(js_name = insertEvent)]
    pub fn insert_event(
        &mut self,
        pattern: u16,
        track: u16,
        status: u8,
        tick: u32,
        data1: u8,
        data2: u8,
        channel: u8,
    ) -> Result<usize, JsError> {
        let slot = self.slot(pattern, track)?;
        if self.image.block_index(slot).is_none() {
            self.image.create_track(slot);
        }
        self.song = None;
        edit::insert_event(&mut self.image, slot, status, tick, data1, data2, channel)
            .ok_or_else(|| err("this kind of event cannot be inserted"))
    }

    /// Delete one event.
    #[wasm_bindgen(js_name = deleteEvent)]
    pub fn delete_event(&mut self, pattern: u16, track: u16, index: usize) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(edit::delete_event(&mut self.image, slot, index))
    }

    // ── Tracks ──────────────────────────────────────────────────────────

    /// Create an empty track. Returns false if the slot is taken.
    #[wasm_bindgen(js_name = createTrack)]
    pub fn create_track(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(self.image.create_track(slot))
    }

    /// Rename a track (8 characters).
    #[wasm_bindgen(js_name = renameTrack)]
    pub fn rename_track(&mut self, pattern: u16, track: u16, name: &str) -> Result<(), JsError> {
        self.track_mut(pattern, track)?.set_name(name);
        Ok(())
    }

    /// Set a track's playback parameters from a TrackParams object. The
    /// loop length is set with `setTrackLoop`.
    #[wasm_bindgen(js_name = setTrackParams)]
    pub fn set_track_params(&mut self, pattern: u16, track: u16, params: JsValue) -> Result<(), JsError> {
        let mut p: crate::song::TrackParams = from_js(params)?;
        let t = self.track_mut(pattern, track)?;
        let old = t.params();
        p.loop_len = old.loop_len;
        // Quantize and groove move notes: `quantizeTrack` / `grooveTrack`.
        p.quantize = old.quantize;
        p.groove = old.groove;
        t.set_params(&p);
        Ok(())
    }

    /// Set a track's QUANTIZE: 0-9 = 1/4, 1/6, 1/8, 1/12, 1/16, 1/24, 1/32,
    /// 1/48, 1/64, 1/96; 10 = off (restores the original positions).
    /// `mode`: 0 Musical Quantize I, 1 II (the program's default),
    /// 2 Capture, 3 On & Off, 4 On, 5 All. 11-18 = the song's Adaptive
    /// Groove sets 1-8 (false when the song has none).
    #[wasm_bindgen(js_name = quantizeTrack)]
    pub fn quantize_track(&mut self, pattern: u16, track: u16, index: u8, mode: u8) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let mode = crate::quantize::QuantizeMode::from_index(mode).ok_or_else(|| JsError::new("unknown quantize mode"))?;
        self.song = None;
        Ok(crate::quantize::quantize_track(&mut self.image, slot, index, mode))
    }

    /// Change note lengths. `op`: 0 quantize, 1 quantize with minimum,
    /// 2 minimum, 3 maximum, 4 fixed, 5 add, 6 subtract; `ticks` at 192 per
    /// quarter note.
    #[wasm_bindgen(js_name = lengthTrack)]
    pub fn length_track(&mut self, pattern: u16, track: u16, op: u8, ticks: u32) -> Result<bool, JsError> {
        use crate::quantize::LengthOp::*;
        let slot = self.slot(pattern, track)?;
        let op = match op {
            0 => Quantize,
            1 => QuantizeMin,
            2 => Minimum,
            3 => Maximum,
            4 => Fixed,
            5 => Add,
            6 => Subtract,
            _ => return Err(JsError::new("unknown length function")),
        };
        self.song = None;
        let scale = self.image.ticks_per_quarter() / 192;
        Ok(crate::quantize::length_track(&mut self.image, slot, op, ticks * scale))
    }

    /// Run a Functions-menu operation on a track (see [`crate::functions`]):
    /// `double-speed`, `half-speed`, `delete-short-notes` (arg = minimum
    /// length in ticks), `force-legato`, `overlap-correction` (arg 1 =
    /// delete notes that start with the previous one). The old track goes to
    /// the undo slot as in the program. Returns false when the track is empty.
    #[wasm_bindgen(js_name = trackFunction)]
    pub fn track_function(&mut self, pattern: u16, track: u16, name: &str, arg: u32) -> Result<bool, JsError> {
        use crate::functions::*;
        let slot = self.slot(pattern, track)?;
        let self_slot = |p: u16, t: u16| -> Result<u16, JsError> {
            if t >= TRACKS_PER_PATTERN {
                return Err(err("pattern or track out of range"));
            }
            Ok(track_slot(p, t))
        };
        self.song = None;
        let img = &mut self.image;
        Ok(match name {
            "double-speed" => change_speed(img, slot, true),
            "half-speed" => change_speed(img, slot, false),
            "delete-short-notes" => delete_short_notes(img, slot, arg),
            "force-legato" => force_legato(img, slot),
            "overlap-correction" => overlap_correction(img, slot, arg != 0),
            "cut-inside-locators" => locators::cut_inside_locators(img, slot),
            "cut-outside-locators" => locators::cut_outside_locators(img, slot),
            "reverse-inside-locators" => locators::reverse_inside_locators(img, slot),
            // arg = destination track << 8 | MIDI channel 1-16.
            "extract-channel" => {
                let dst = self_slot(pattern, (arg >> 8) as u16)?;
                channels::extract_channel(img, slot, dst, (arg & 0xFF) as u8)
            }
            // arg != 0: skip tracks that are already in use instead of stopping.
            "demix-channels" => channels::demix_channels(img, slot, arg != 0),
            "mixdown" => channels::mixdown(img, slot),
            "check-duplicated" => events::check_duplicated(img, slot),
            // arg = transform set 0-10 stored in the song (the dialog's current set).
            "delete-keep-events" => events::delete_keep_events(img, slot, arg as usize),
            "transform" => events::transform(img, slot, arg as usize),
            // These two act on every track of the pattern.
            "cut-and-move-pattern" => locators::cut_and_move_pattern(img, pattern),
            "insert-and-move-pattern" => locators::insert_and_move_pattern(img, pattern),
            _ => return Err(JsError::new(&format!("unknown track function {name}"))),
        })
    }

    /// Humanize: move each note at random by up to `ticks` / 2 either way.
    #[wasm_bindgen(js_name = humanizeTrack)]
    pub fn humanize_track(&mut self, pattern: u16, track: u16, ticks: u32, seed: u32) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::quantize::humanize_track(&mut self.image, slot, ticks, seed))
    }

    /// Apply a user groove's DYNAMIC to the track's velocities. Returns the
    /// number of notes changed, or -1 when `groove` is not 1-16.
    #[wasm_bindgen(js_name = dynamicTrack)]
    pub fn dynamic_track(&mut self, pattern: u16, track: u16, groove: u8) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::quantize::dynamic_track(&mut self.image, slot, groove).map_or(-1, |n| n as i32))
    }

    /// Bring the song to the form Notator SL 3.21 gives it on load (setup
    /// block, header defaults, track header flags). Returns what changed.
    #[wasm_bindgen(js_name = upgradeTo321)]
    pub fn upgrade_to_321(&mut self) -> Result<JsValue, JsError> {
        self.song = None;
        to_js(&crate::upgrade::upgrade(&mut self.image))
    }

    /// Create a score symbol (P_USER subtype 58-75) at view tick `tick`.
    /// `value` is the lead data2 (variant, chord root, size, curvature),
    /// `kind` the line kind (0-3, 3 = Repeat Ending) or Graphic Tempo
    /// variant. Returns the event index, or -1 if it cannot be made.
    #[wasm_bindgen(js_name = addSymbol)]
    #[allow(clippy::too_many_arguments)]
    pub fn add_symbol(&mut self, pattern: u16, track: u16, subtype: u8, tick: u32, value: u8, channel: u8, text: Option<String>, length_ticks: u32, kind: u8) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        let s = crate::score::NewSymbol { subtype, tick, value, channel, text, length_ticks, kind };
        Ok(crate::score::insert_symbol(&mut self.image, slot, &s).map_or(-1, |i| i as i32))
    }

    /// Replace a Text, Chord or Lyrics text (or a Repeat Ending label) with
    /// the program's dialog rule; empty text deletes the symbol.
    #[wasm_bindgen(js_name = setSymbolText)]
    pub fn set_symbol_text(&mut self, pattern: u16, track: u16, index: usize, text: &str) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::score::set_symbol_text(&mut self.image, slot, index, text))
    }

    /// Change a symbol's value (variant, chord root 0-11, size ...).
    #[wasm_bindgen(js_name = setSymbolValue)]
    pub fn set_symbol_value(&mut self, pattern: u16, track: u16, index: usize, value: u8) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::score::set_symbol_value(&mut self.image, slot, index, value))
    }

    /// Move a symbol to view tick `tick`. Returns its new index or -1.
    #[wasm_bindgen(js_name = moveSymbol)]
    pub fn move_symbol(&mut self, pattern: u16, track: u16, index: usize, tick: u32) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::score::move_symbol(&mut self.image, slot, index, tick).map_or(-1, |i| i as i32))
    }

    /// Delete a score symbol.
    #[wasm_bindgen(js_name = deleteSymbol)]
    pub fn delete_symbol(&mut self, pattern: u16, track: u16, index: usize) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::score::delete_symbol(&mut self.image, slot, index))
    }

    /// Set a track's GROOVE: -1..-18 built-in, 1..16 user grooves, 0 = none.
    #[wasm_bindgen(js_name = grooveTrack)]
    pub fn groove_track(&mut self, pattern: u16, track: u16, groove: i8) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::quantize::groove_track(&mut self.image, slot, groove))
    }

    /// Set a track's loop length in quarter notes (0 = no loop).
    #[wasm_bindgen(js_name = setTrackLoop)]
    pub fn set_track_loop(&mut self, pattern: u16, track: u16, beats: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(edit::set_track_loop(&mut self.image, slot, beats))
    }

    /// Move a track to the first free track of another pattern. Returns the
    /// new track index, or -1 if the target pattern is full.
    #[wasm_bindgen(js_name = moveTrackToPattern)]
    pub fn move_track_to_pattern(&mut self, pattern: u16, track: u16, target_pattern: u16) -> Result<i32, JsError> {
        let from = self.slot(pattern, track)?;
        let Some(to) = self.free_slot(target_pattern)? else { return Ok(-1) };
        self.song = None;
        Ok(if view::move_track(&mut self.image, from, to) { ((to - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN) as i32 } else { -1 })
    }

    /// Copy a track to the first free track of a pattern (which may be its
    /// own). Returns the new track index, or -1 if the pattern is full.
    #[wasm_bindgen(js_name = copyTrackToPattern)]
    pub fn copy_track_to_pattern(&mut self, pattern: u16, track: u16, target_pattern: u16) -> Result<i32, JsError> {
        let from = self.slot(pattern, track)?;
        let Some(to) = self.free_slot(target_pattern)? else { return Ok(-1) };
        self.song = None;
        Ok(if edit::copy_track(&mut self.image, from, to) { ((to - SLOT_FIRST_TRACK) % TRACKS_PER_PATTERN) as i32 } else { -1 })
    }

    fn free_slot(&self, pattern: u16) -> Result<Option<u16>, JsError> {
        if pattern >= PATTERN_COUNT {
            return Err(err("pattern out of range"));
        }
        Ok((0..TRACKS_PER_PATTERN).map(|t| track_slot(pattern, t)).find(|&s| self.image.block_index(s).is_none()))
    }

    /// Remember a track for `pasteTrack`. Returns false if there is none.
    #[wasm_bindgen(js_name = copyTrackToClipboard)]
    pub fn copy_track_to_clipboard(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.clipboard = self.image.track(slot).cloned();
        Ok(self.clipboard.is_some())
    }

    /// Put the remembered track into a slot, replacing what is there.
    #[wasm_bindgen(js_name = pasteTrack)]
    pub fn paste_track(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = self.clipboard.clone() else { return Ok(false) };
        if self.image.block_index(slot).is_none() && !self.image.create_track(slot) {
            return Ok(false);
        }
        self.song = None;
        let Some(dst) = self.image.track_mut(slot) else { return Ok(false) };
        dst.header = src.header;
        dst.events = src.events;
        Ok(true)
    }

    /// Delete a track.
    #[wasm_bindgen(js_name = deleteTrack)]
    pub fn delete_track(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(self.image.delete_block(slot))
    }

    // ── Arrangement ─────────────────────────────────────────────────────

    /// Add an arrangement entry (see `arrangeEntries` for the shape).
    /// Returns its index in `arrangeEntries`.
    #[wasm_bindgen(js_name = insertArrangeEntry)]
    pub fn insert_arrange_entry(&mut self, entry: JsValue) -> Result<usize, JsError> {
        let e = from_js::<ArrangeEdit>(entry)?.to_entry(&self.image, None);
        self.song = None;
        edit::arrange_insert(&mut self.image, &e).ok_or_else(|| err("the arrangement cannot be edited"))
    }

    /// Replace arrangement entry `index`. Returns its new index.
    #[wasm_bindgen(js_name = updateArrangeEntry)]
    pub fn update_arrange_entry(&mut self, index: usize, entry: JsValue) -> Result<usize, JsError> {
        let old = self.image.arrangement().get(index).cloned().ok_or_else(|| err("no such arrangement entry"))?;
        let e = from_js::<ArrangeEdit>(entry)?.to_entry(&self.image, Some(&old));
        self.song = None;
        edit::arrange_update(&mut self.image, index, &e).ok_or_else(|| err("no such arrangement entry"))
    }

    /// Remove arrangement entry `index`.
    #[wasm_bindgen(js_name = deleteArrangeEntry)]
    pub fn delete_arrange_entry(&mut self, index: usize) -> bool {
        self.song = None;
        edit::arrange_delete(&mut self.image, index)
    }

    // ── Song settings ───────────────────────────────────────────────────

    /// Set the song tempo in BPM.
    #[wasm_bindgen(js_name = setTempo)]
    pub fn set_tempo(&mut self, bpm: f64) {
        self.song = None;
        self.image.set_tempo_bpm(bpm);
    }

    /// Song tempo in BPM.
    pub fn tempo(&self) -> f64 {
        self.image.tempo_bpm()
    }

    /// Set the time signature (denominator 4, 8 or 16).
    #[wasm_bindgen(js_name = setTimeSignature)]
    pub fn set_time_signature(&mut self, numerator: u16, denominator: u16) -> bool {
        self.song = None;
        self.image.set_time_signature(numerator, denominator)
    }

    /// Set cycle, click, count-in and locators from a Transport object.
    #[wasm_bindgen(js_name = setTransport)]
    pub fn set_transport(&mut self, transport: JsValue) -> Result<(), JsError> {
        let t: edit::Transport = from_js(transport)?;
        self.song = None;
        self.image.set_transport(&t);
        Ok(())
    }

    /// Name a MIDI channel (1-16) on a port (0 = A).
    #[wasm_bindgen(js_name = setChannelName)]
    pub fn set_channel_name(&mut self, port: u8, channel: u8, name: &str) {
        self.song = None;
        self.image.set_channel_name(port, channel, name);
    }
}
