//! Browser bindings.
//!
//! [`SonDocument`] holds a parsed file. The UI reads it with `songData()`,
//! edits it through the methods here and gets file bytes back from
//! `toBytes()`. Patterns are addressed by number (0-99), tracks 0-15.

use crate::image::*;
use crate::ltc;
use crate::options;
use crate::record;
use crate::rmg;
use crate::score_layout;
use crate::sysex;
use crate::tempo;
use crate::timecode;
use crate::types::SongData;
use crate::view::{self, EditedNote};
use crate::{edit, file_ops, hyper, midi_export, midi_import, play, score};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

/// Convert a track delay in file ticks to tenths of a millisecond (`0.1 ms`
/// units) exactly as Notator SL 3.21's `Delay in ms` UI displays it (`C:0x38a4a`).
#[wasm_bindgen(js_name = delayTicksToTenthsMs)]
pub fn delay_ticks_to_tenths_ms_wasm(ticks: i16, bpm_100: u16, hi_res_1536: bool) -> i32 {
    options::delay_ticks_to_tenths_ms(ticks, bpm_100, hi_res_1536)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsNotepad {
    lines: Vec<String>,
    auto_open: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsDrumMap {
    out_note: Vec<u8>,
    attr: Vec<u8>,
    global_flags: u8,
    names: Vec<String>,
}

fn map_op(op: u8) -> Result<options::MapEditOp, JsError> {
    use options::MapEditOp::*;
    match op {
        0 => Ok(Invert),
        1 => Ok(Reverse),
        2 => Ok(Initialize),
        3 => Ok(Smooth),
        4 => Ok(SmoothPreserveExtrema),
        _ => Err(err("unknown map edit op")),
    }
}

impl From<&options::DrumMap> for JsDrumMap {
    fn from(dm: &options::DrumMap) -> Self {
        Self {
            out_note: dm.out_note.to_vec(),
            attr: dm.attr.to_vec(),
            global_flags: dm.global_flags,
            names: (0u8..128).map(|n| dm.note_name(n)).collect(),
        }
    }
}

/// The browser positions the playhead at the next insertion point, in
/// 192-tpq view ticks. The engine stores the previous chord in file ticks.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsStepInput {
    active: bool,
    cursor_tick: u32,
    cursor_file_tick: i32,
    step_file_ticks: u32,
    gate_file_ticks: u32,
    step_ticks: u32,
    gate_ticks: u32,
    pending_rest_ticks: i32,
    held_chord_count: u16,
    suppress_next_advance: bool,
}

impl JsStepInput {
    fn from_state(img: &SonImage, st: &record::StepInputState) -> Self {
        let sc = (img.ticks_per_quarter() / view::VIEW_TPQ).max(1);
        let cursor = if st.held_chord_count > 0 { st.cursor_tick } else { st.next_step_tick() };
        Self {
            active: st.active,
            cursor_tick: view::to_view_tick(img, cursor),
            cursor_file_tick: cursor as i32 - TICK_ORIGIN as i32,
            step_file_ticks: record::step_advance(st.gate_len, st.display_grid, st.hi_res_1536),
            gate_file_ticks: st.gate_len,
            step_ticks: record::step_advance(st.gate_len, st.display_grid, st.hi_res_1536) / sc,
            gate_ticks: st.gate_len / sc,
            pending_rest_ticks: st.pending_rest_ticks / sc as i32,
            held_chord_count: st.held_chord_count,
            suppress_next_advance: st.suppress_next_advance,
        }
    }
}

fn to_js<T: serde::Serialize>(v: &T) -> Result<JsValue, JsError> {
    serde_wasm_bindgen::to_value(v).map_err(|e| JsError::new(&e.to_string()))
}

/// Read-only FAT12 catalog. Directory-less material requires explicit opt-in.
#[wasm_bindgen]
pub struct AtariDisk {
    catalog: crate::disk::DiskCatalog,
}

#[wasm_bindgen]
impl AtariDisk {
    #[wasm_bindgen(constructor)]
    pub fn new(data: &[u8], recover: bool) -> Result<Self, JsError> {
        Ok(Self { catalog: crate::disk::scan(data, recover).map_err(JsError::new)? })
    }

    pub fn entries(&self) -> Result<JsValue, JsError> {
        to_js(&self.catalog)
    }

    #[wasm_bindgen(js_name = songBytes)]
    pub fn song_bytes(&self, index: usize) -> Result<Vec<u8>, JsError> {
        let entry = self.catalog.songs.get(index).ok_or_else(|| err("No song at this disk index."))?;
        Ok(entry.bytes.clone())
    }
}

/// Encode a monochrome page, packed MSB first with byte-aligned rows.
#[wasm_bindgen(js_name = encodeGemImg)]
pub fn encode_gem_img(
    pixels: &[u8],
    width: u16,
    height: u16,
    pixel_word: u16,
) -> Result<Vec<u8>, JsError> {
    crate::gem_img::encode(pixels, width, height, pixel_word).map_err(JsError::new)
}

/// Return packed pixels after checking the header and each run in the page.
#[wasm_bindgen(js_name = decodeGemImg)]
pub fn decode_gem_img(data: &[u8]) -> Result<Vec<u8>, JsError> {
    crate::gem_img::decode(data).map(|page| page.pixels).map_err(JsError::new)
}

/// Compare a single captured Atari print job using its local .PRT file.
#[wasm_bindgen(js_name = decodePrinterPage)]
pub fn decode_printer_page(driver: &[u8], data: &[u8]) -> Result<Vec<u8>, JsError> {
    crate::printer_page::decode(driver, data).map_err(JsError::new)
}

/// Transfer individual bitmaps without converting dots to JS numbers.
#[wasm_bindgen(js_name = decodePrinterJob)]
pub fn decode_printer_job(driver: &[u8], data: &[u8]) -> Result<js_sys::Array, JsError> {
    let pages = crate::printer_page::decode_job(driver, data).map_err(JsError::new)?;
    let result = js_sys::Array::new();
    for page in pages {
        result.push(&js_sys::Uint8Array::from(page.as_slice()));
    }
    Ok(result)
}

/// Decode a browser-selected GDOS font. Font data is kept separate from the song.
#[wasm_bindgen(js_name = parseGdosFont)]
pub fn parse_gdos_font(data: &[u8], notator_order: Option<bool>) -> Result<JsValue, JsError> {
    let font = if notator_order.unwrap_or(false) {
        crate::gdos::BitmapFont::parse_notator(data)
    } else {
        crate::gdos::BitmapFont::parse(data)
    };
    to_js(&font.map_err(JsError::new)?)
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

/// Export a .SON file to a DAW/Reason-ready Standard MIDI File.
#[wasm_bindgen]
pub fn export_daw_midi_wasm(data: &[u8], song_name: &str) -> Result<Vec<u8>, JsError> {
    let song = crate::parse_song_data(data).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(crate::export_daw_midi(&song, song_name))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct JsDawMidiExportOptions {
    scope: Option<String>,
    pattern: Option<usize>,
    layout: Option<String>,
    gm_mapping: Option<crate::gm_map::GmMappingMode>,
    open_loop_repeats: Option<u32>,
    sanitize_notes: Option<bool>,
    include_markers: Option<bool>,
    include_text_and_lyrics: Option<bool>,
    include_key_signature: Option<bool>,
    include_sysex: Option<bool>,
    include_setup_only_channels: Option<bool>,
    chase_lead_in_setup: Option<bool>,
    emit_channel_prefix: Option<bool>,
    emit_instrument_names: Option<bool>,
}

impl JsDawMidiExportOptions {
    fn into_export_options(
        self,
        custom_map: Option<(crate::types::ChannelConfig, Vec<u8>)>,
    ) -> Result<midi_export::MidiExportOptions, JsError> {
        let mut opts = midi_export::MidiExportOptions::daw();
        opts.custom_map = custom_map;
        if let Some(p) = self.pattern {
            if !(1..=99).contains(&p) {
                return Err(err("Pattern must be between 1 and 99"));
            }
            opts.scope = midi_export::ExportScope::Pattern(p);
        } else if let Some(scope) = self.scope.as_deref() {
            opts.scope = match scope {
                "auto" => midi_export::ExportScope::Auto,
                "arrange" | "arrangement" => midi_export::ExportScope::Arrangement,
                "allPatterns" | "all-patterns" => midi_export::ExportScope::AllPatterns,
                _ => return Err(err("Unknown MIDI export scope")),
            };
        }
        if let Some(layout) = self.layout.as_deref() {
            opts.layout = match layout {
                "channel" | "byChannel" => midi_export::TrackLayout::ByChannel,
                "slot" | "bySlot" => midi_export::TrackLayout::BySlot,
                "port" | "byPort" => midi_export::TrackLayout::ByPort,
                _ => return Err(err("Unknown MIDI track layout")),
            };
        }
        if let Some(gm) = self.gm_mapping {
            opts.gm_mapping = gm;
        }
        if let Some(r) = self.open_loop_repeats {
            opts.open_loop_repeats = r.clamp(1, 64);
        }
        if let Some(v) = self.sanitize_notes { opts.sanitize_notes = v; }
        if let Some(v) = self.include_markers { opts.include_markers = v; }
        if let Some(v) = self.include_text_and_lyrics { opts.include_text_and_lyrics = v; }
        if let Some(v) = self.include_key_signature { opts.include_key_signature = v; }
        if let Some(v) = self.include_sysex { opts.include_sysex = v; }
        if let Some(v) = self.include_setup_only_channels { opts.include_setup_only_channels = v; }
        if let Some(v) = self.chase_lead_in_setup { opts.chase_lead_in_setup = v; }
        if let Some(v) = self.emit_channel_prefix { opts.emit_channel_prefix = v; }
        if let Some(v) = self.emit_instrument_names { opts.emit_instrument_names = v; }
        Ok(opts)
    }
}

fn parse_optional_custom_map(
    config: JsValue,
    program_overrides: &[u8],
) -> Result<Option<(crate::types::ChannelConfig, Vec<u8>)>, JsError> {
    if config.is_undefined() || config.is_null() {
        return Ok(None);
    }
    let cfg: crate::types::ChannelConfig = from_js(config)?;
    Ok(Some((cfg, program_overrides.to_vec())))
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
    /// Last projection sent by playerUpdate. Ordinary readers pay no cache cost.
    displayed: Vec<Vec<crate::types::Track>>,
    display_scale: u8,
    through_pattern: u16,
    pattern_mute_source: (usize, Option<u8>),
    /// A copied track (header and events).
    clipboard: Option<TrackBlock>,
    /// Active real-time recording session (Slot 1 buffer).
    rec_session: Option<record::RecordSession>,
    /// Unarmed playback only. Never serialised with the document.
    buffer: record::RecordingBuffer,
    /// Live MIDI input filter / Thru processor (voice 0x43).
    thru_proc: Option<record::LiveThruProcessor>,
    live_latch: [u8; 3],
    /// Step-Time Input state machine (Event/Matrix/Score `IN` mode).
    step_input: Option<record::StepInputState>,
    /// Tempo Interpreter / Tap Tempo runtime state (`N:0x10d4a`).
    tap_state: Option<tempo::TempoInterpreterState>,
    mtc: timecode::Reader,
    ltc: ltc::Reader,
    triggers: tempo::AudioTriggers,
    transforms: crate::transform::TransformSession,
    staves: crate::score_staff::Session,
}

#[wasm_bindgen(js_name = formatTimecode)]
pub fn format_timecode(code:u8, sf:u32, precise:bool) -> String {
    timecode::format(options::SmpteFps::from_code(code), sf, precise)
}

#[wasm_bindgen(js_name = parseTimecode)]
pub fn parse_timecode(code: u8, label: &str) -> i32 {
    timecode::parse(options::SmpteFps::from_code(code), label).map_or(-1, |v| v as i32)
}

#[wasm_bindgen(js_name = ltcSamples)]
pub fn ltc_samples(code: u8, frames: u32, rate: u32) -> f64 {
    ltc::sample_count(options::SmpteFps::from_code(code), frames, rate) as f64
}

#[wasm_bindgen(js_name = ltcPcm)]
pub fn ltc_pcm(code: u8, first: u32, rate: u32, offset: u32, count: u32) -> Result<Vec<i16>, JsError> {
    ltc::stripe(options::SmpteFps::from_code(code), first, rate, offset, count)
        .ok_or_else(|| err("Invalid sample rate or block size for LTC"))
}

/// MTC Full Frame SysEx packet (`F0 7F <dev> 01 01 hh mm ss ff F7`, `timecode::full_frame`).
#[wasm_bindgen(js_name = mtcFullFrame)]
pub fn mtc_full_frame_wasm(fps_code: u8, frame: u32, device: u8) -> Vec<u8> {
    timecode::full_frame(options::SmpteFps::from_code(fps_code), frame, device).to_vec()
}

/// MTC 8-nibble Quarter Frame sequence (`[[0xF1, nn]; 8]`, `timecode::quarter_frames`).
#[wasm_bindgen(js_name = mtcQuarterFrames)]
pub fn mtc_quarter_frames_wasm(fps_code: u8, frame: u32) -> Result<JsValue, JsError> {
    to_js(&timecode::quarter_frames(options::SmpteFps::from_code(fps_code), frame))
}

/// Lookup one value in a 128-byte Universal Map (`options::apply_universal_map`).
#[wasm_bindgen(js_name = applyUniversalMap)]
pub fn apply_universal_map_wasm(values: &[u8], val: u8) -> Result<u8, JsError> {
    let map: [u8; 128] = values
        .try_into()
        .map_err(|_| err("universal map must contain exactly 128 bytes"))?;
    Ok(options::apply_universal_map(&map, val))
}

/// Exact `NOTATOR.FTN` `F:0x2ab3b` / `F:0x00df84` Graphic Tempo (`P_USER 74`) BPM calculation.
#[wasm_bindgen(js_name = graphicTempoBpm)]
pub fn graphic_tempo_bpm_wasm(variant: u8, song_bpm_100: u32) -> u8 {
    score::graphic_tempo_bpm(variant, song_bpm_100)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Reading {
    fps_code: u8,
    frame: u32,
    direction: i8,
    step: u8,
    edge: Option<u32>,
    speed: f64,
    window: Option<timecode::Window>,
    issue: Option<&'static str>,
}

fn err(msg: &str) -> JsError {
    JsError::new(msg)
}

fn optional_backup(data: &[u8]) -> Result<Option<SonImage>, JsError> {
    if data.is_empty() {
        return Ok(None);
    }
    SonImage::parse(data).map(Some).map_err(|e| JsError::new(&e.to_string()))
}

fn strip_undefined(v: JsValue) -> JsValue {
    if v.is_null() || v.is_undefined() || !v.is_object() {
        return v;
    }
    if js_sys::Array::is_array(&v) {
        let arr = js_sys::Array::from(&v);
        let out = js_sys::Array::new_with_length(arr.length());
        for i in 0..arr.length() {
            out.set(i, strip_undefined(arr.get(i)));
        }
        return out.into();
    }
    let proto = js_sys::Object::get_prototype_of(&v);
    let plain_proto = js_sys::Object::get_prototype_of(&js_sys::Object::new());
    if proto != plain_proto && !proto.is_null() {
        return v;
    }
    let obj = js_sys::Object::from(v);
    let out = js_sys::Object::new();
    let entries = js_sys::Object::entries(&obj);
    for i in 0..entries.length() {
        let pair = js_sys::Array::from(&entries.get(i));
        let key = pair.get(0);
        let val = pair.get(1);
        if !val.is_undefined() {
            let _ = js_sys::Reflect::set(&out, &key, &strip_undefined(val));
        }
    }
    out.into()
}

fn from_js<T: serde::de::DeserializeOwned>(v: JsValue) -> Result<T, JsError> {
    serde_wasm_bindgen::from_value(strip_undefined(v)).map_err(|e| JsError::new(&e.to_string()))
}

use crate::edit::ArrangeEdit;

#[wasm_bindgen]
impl SonDocument {
    /// Parse `.SON` bytes.
    #[wasm_bindgen(constructor)]
    pub fn new(data: &[u8]) -> Result<SonDocument, JsError> {
        let image = SonImage::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(SonDocument {
            image,
            song: None,
            displayed: Vec::new(),
            display_scale: 0,
            through_pattern: 1,
            pattern_mute_source: (0, None),
            clipboard: None,
            rec_session: None,
            buffer: Default::default(),
            thru_proc: None,
            live_latch: [0; 3],
            step_input: None,
            tap_state: None,
            mtc: timecode::Reader::default(),
            ltc: ltc::Reader::default(),
            triggers: tempo::AudioTriggers::default(),
            transforms: Default::default(),
            staves: Default::default(),
        })
    }

    /// Create a fresh Notator SL 3.21 song (`File -> New Song`, `C:0x13bb2`).
    #[wasm_bindgen(js_name = newSong)]
    pub fn new_song() -> SonDocument {
        SonDocument {
            image: file_ops::new_song(),
            song: None,
            displayed: Vec::new(),
            display_scale: 0,
            through_pattern: 1,
            pattern_mute_source: (0, None),
            clipboard: None,
            rec_session: None,
            buffer: Default::default(),
            thru_proc: None,
            live_latch: [0; 3],
            step_input: None,
            tap_state: None,
            mtc: timecode::Reader::default(),
            ltc: ltc::Reader::default(),
            triggers: tempo::AudioTriggers::default(),
            transforms: Default::default(),
            staves: Default::default(),
        }
    }

    fn song(&mut self) -> &SongData {
        if self.song.is_none() {
            let mut view = view::build_through(&self.image, self.through_pattern);
            view.pattern_mute_source = self.pattern_mute_source;
            if let Some(take) = &self.rec_session { take.monitor_mute_groups(&mut view); }
            self.song = Some(view);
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

    /// Send all global state, the occupied slots in order and only the
    /// tracks that differ from the last successful player update. Compare
    /// the complete projected track, including ghosts and global effects.
    /// songData remains an independent full read for every other consumer.
    #[wasm_bindgen(js_name = playerUpdate)]
    pub fn player_update(&mut self, reset: bool) -> Result<JsValue, JsError> {
        let mut patch = self.song().clone();
        // This is a second copy of the active pattern in a full read.
        patch.tracks.clear();
        let reset = reset || self.display_scale != patch.file_tick_scale;
        let mut current = Vec::with_capacity(patch.patterns.len());
        let mut slots = Vec::with_capacity(patch.patterns.len());
        for pattern in &mut patch.patterns {
            let tracks = std::mem::take(&mut pattern.tracks);
            let previous = self.displayed.get(pattern.index);
            slots.push(tracks.iter().map(|t| t.slot).collect::<Vec<_>>());
            for (i, track) in tracks.iter().enumerate() {
                if reset || previous.and_then(|p| p.get(i)) != Some(track) {
                    pattern.tracks.push(track.clone());
                }
            }
            current.push(tracks);
        }
        let result = to_js(&(&patch, slots))?;
        self.display_scale = patch.file_tick_scale;
        self.displayed = current;
        Ok(result)
    }

    /// Serialise to `.SON` bytes.
    #[wasm_bindgen(js_name = toBytes)]
    pub fn to_bytes(&self) -> Vec<u8> {
        self.image.to_bytes()
    }

    /// Independent local copy containing only a damaged track's readable MIDI prefix.
    #[wasm_bindgen(js_name = repairedTrackCopy)]
    pub fn repaired_track_copy(&self, pattern: u16, track: u16) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        self.image.repaired_track_copy(slot)
            .ok_or_else(|| err("This track has no recoverable MIDI prefix."))
    }

    /// What arrangement row `row` plays: an array of PlayTrack objects.
    #[wasm_bindgen(js_name = rowTracks)]
    pub fn row_tracks(&mut self, row: usize) -> Result<JsValue, JsError> {
        to_js(&play::row_tracks(self.song(), row))
    }

    /// State just before the first unqueued tick after a live note edit.
    #[wasm_bindgen(js_name = heldBefore)]
    pub fn held_before(
        &mut self,
        row: Option<usize>,
        pattern: usize,
        file_tick: u32,
        source_slot: u16,
    ) -> Result<JsValue, JsError> {
        to_js(&play::held_before(self.song(), row, pattern, file_tick, source_slot))
    }

    /// A bounded continuation of the final Arrange entry, in file ticks.
    #[wasm_bindgen(js_name = openRowTracks)]
    pub fn open_row_tracks(&mut self, from: u32, length: u32) -> Result<JsValue, JsError> {
        let tracks = play::open_row_tracks(self.song(), from, length).map_err(JsError::new)?;
        to_js(&tracks)
    }

    /// A bounded clip of a running pattern, in file ticks.
    #[wasm_bindgen(js_name = openPatternTracks)]
    pub fn open_pattern_tracks(
        &mut self,
        pattern: usize,
        from: u32,
        length: u32,
    ) -> Result<JsValue, JsError> {
        let tracks = play::open_pattern_tracks(self.song(), pattern, from, length)
            .map_err(JsError::new)?;
        to_js(&tracks)
    }

    /// Tempo changes from the same bounded banks as openRowTracks and openPatternTracks.
    #[wasm_bindgen(js_name = openTempoMap)]
    pub fn open_tempo_map(
        &mut self,
        pattern: Option<usize>,
        from: u32,
        length: u32,
    ) -> Result<JsValue, JsError> {
        let changes = play::open_tempo_map(self.song(), pattern, from, length)
            .map_err(JsError::new)?;
        to_js(&changes)
    }

    /// What pattern `pattern` plays on its own: an array of PlayTrack objects.
    #[wasm_bindgen(js_name = patternTracks)]
    pub fn pattern_tracks(&mut self, pattern: usize) -> Result<JsValue, JsError> {
        to_js(&play::pattern_tracks(self.song(), pattern))
    }

    /// Merge all tracks of `pattern` into one timeline using Notator's `PlayAlgorithm`
    /// (`"newInterleaved"` or `"oldTrackByTrack"`, `N:0x17c1c..0x17c50`).
    #[wasm_bindgen(js_name = mergePatternTracks)]
    pub fn merge_pattern_tracks(&mut self, pattern: usize, algo: JsValue) -> Result<JsValue, JsError> {
        let algo: options::PlayAlgorithm = from_js(algo)?;
        let tracks = play::pattern_tracks(self.song(), pattern);
        to_js(&play::merge_tracks(&tracks, algo))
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
    /// and `pans` override the per-source defaults. Accept 96 entries,
    /// legacy 16-entry maps shared across all ports or empty slices.
    #[wasm_bindgen(js_name = exportMidi)]
    pub fn export_midi(&mut self, name: &str, programs: &[u8], volumes: &[u8], pans: &[u8]) -> Vec<u8> {
        let mut song = self.song().clone();
        for (dst, src) in [
            (&mut song.channel_config.programs, programs),
            (&mut song.channel_config.volumes, volumes),
            (&mut song.channel_config.pans, pans),
        ] {
            let count = if src.len() == 16 { dst.len() } else { src.len() };
            for (d, s) in dst.iter_mut().zip(src.iter().cycle().take(count)) {
                *d = (*s).min(127);
            }
        }
        crate::export_to_midi(&song, name)
    }

    /// Export with General MIDI routing, mixer defaults and pinned source
    /// programs. This leaves both the source file and cached song unchanged.
    #[wasm_bindgen(js_name = exportMappedMidi)]
    pub fn export_mapped_midi(
        &mut self,
        name: &str,
        config: JsValue,
        program_overrides: &[u8],
    ) -> Result<Vec<u8>, JsError> {
        let config: crate::types::ChannelConfig = from_js(config)?;
        // A mixer-only edit still needs GM setup to preserve zero volume
        // and hard-left pan. Keep ordinary exports byte-compatible otherwise.
        let original = &self.song().channel_config;
        if program_overrides.is_empty()
            && config.channels == original.channels
            && config.volumes == original.volumes
            && config.pans == original.pans
        {
            if config.programs == original.programs {
                return Ok(crate::export_to_midi(self.song(), name));
            }
            return Ok(self.export_midi(name, &config.programs, &config.volumes, &config.pans));
        }
        midi_export::export_mapped_song_to_midi(self.song(), name, &config, program_overrides)
            .map_err(err)
    }

    /// Export a DAW/Reason-ready Standard MIDI File with full arrangement/loop
    /// expansion, markers, key/time signatures, note sanitization, and smart GM mapping.
    #[wasm_bindgen(js_name = exportDawMidi)]
    pub fn export_daw_midi(
        &mut self,
        name: &str,
        config: JsValue,
        program_overrides: &[u8],
        options: JsValue,
    ) -> Result<Vec<u8>, JsError> {
        let custom_map = parse_optional_custom_map(config, program_overrides)?;
        let js_opts: JsDawMidiExportOptions = if options.is_undefined() || options.is_null() {
            JsDawMidiExportOptions::default()
        } else {
            from_js(options)?
        };
        let opts = js_opts.into_export_options(custom_map)?;
        Ok(midi_export::export_midi_with_options(self.song(), name, &opts))
    }

    /// Export a DAW/Reason-ready Standard MIDI File and return diagnostics + byte array.
    #[wasm_bindgen(js_name = exportDawMidiReport)]
    pub fn export_daw_midi_report(
        &mut self,
        name: &str,
        config: JsValue,
        program_overrides: &[u8],
        options: JsValue,
    ) -> Result<JsValue, JsError> {
        let custom_map = parse_optional_custom_map(config, program_overrides)?;
        let js_opts: JsDawMidiExportOptions = if options.is_undefined() || options.is_null() {
            JsDawMidiExportOptions::default()
        } else {
            from_js(options)?
        };
        let opts = js_opts.into_export_options(custom_map)?;
        let report = midi_export::export_midi_detailed(self.song(), name, &opts);
        let obj = to_js(&report)?;
        let bytes = js_sys::Uint8Array::from(report.bytes.as_slice());
        js_sys::Reflect::set(&obj, &JsValue::from_str("bytes"), &bytes)
            .map_err(|e| JsError::new(&format!("{e:?}")))?;
        Ok(obj)
    }

    /// One ordered Standard MIDI File track per device port. Pattern zero
    /// selects the arrangement. An empty song has no exportable data.
    #[wasm_bindgen(js_name = exportPortsMidi)]
    pub fn export_ports_midi(&mut self, name: &str, pattern: u16) -> Vec<u8> {
        midi_export::export_ports_to_midi(self.song(), name, (pattern != 0).then_some(pattern as usize))
            .unwrap_or_default()
    }

    /// One HR-16 pattern or song, using the original trigger assignments.
    #[wasm_bindgen(js_name = exportHr16Midi)]
    pub fn export_hr16_midi(&mut self, index: usize, slot: u16, song: bool, number: u8) -> Result<Vec<u8>, JsError> {
        let bank = self.song().hr16.as_ref().and_then(|s| s.banks.get(index))
            .filter(|b| b.slot == slot).ok_or_else(|| JsError::new("HR-16 bank unavailable"))?;
        midi_export::export_hr16_midi(&bank.memory, song, number).map_err(JsError::new)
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

    /// Identify changes to everything except the notes of one track.
    #[wasm_bindgen(js_name = nonNoteRevision)]
    pub fn non_note_revision(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        to_js(&crate::roll::non_note_revision(&self.image, slot))
    }

    /// Source event indices and signed file ticks tied to a single track revision.
    #[wasm_bindgen(js_name = eventSnapshot)]
    pub fn event_snapshot(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let snapshot = crate::event_editor::snapshot(&self.image, slot)
            .ok_or_else(|| err("Missing track or broken source link."))?;
        to_js(&snapshot)
    }

    #[wasm_bindgen(js_name = applyEventEdit)]
    pub fn apply_event_edit(
        &mut self,
        pattern: u16,
        track: u16,
        source_slot: u16,
        revision: &str,
        edit: JsValue,
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let at = crate::event_editor::apply(&mut self.image, slot, source_slot, revision, from_js(edit)?)
            .map_err(JsError::new)?;
        self.song = None;
        Ok(at.map_or(-1, |i| i as i32))
    }

    /// Editable pairs in exact file ticks, resolving a linked track to its owner.
    #[wasm_bindgen(js_name = pianoRoll)]
    pub fn piano_roll(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        to_js(&crate::roll::snapshot(&self.image, slot).ok_or_else(|| err("Missing track or broken source link."))?)
    }

    #[wasm_bindgen(js_name = applyPianoRoll)]
    pub fn apply_piano_roll(
        &mut self, pattern: u16, track: u16, source: u16, revision: &str, notes: JsValue,
    ) -> Result<Vec<u32>, JsError> {
        let slot = self.slot(pattern, track)?;
        // No patch semantics here. Missing and undefined both mean None.
        let notes: Vec<crate::roll::RollNote> =
            serde_wasm_bindgen::from_value(notes).map_err(|e| err(&e.to_string()))?;
        let r = crate::roll::apply(&mut self.image, slot, source, revision, &notes).map_err(err)?;
        if r.changed + r.deleted + r.inserted > 0 {
            self.song = None;
        }
        Ok(vec![r.kept as u32, r.changed as u32, r.deleted as u32, r.inserted as u32])
    }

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
        if self.image.track(slot).is_some_and(|t| t.params().ghost_of != 0) {
            return Err(err("this is a ghost track: edit the track it copies"));
        }
        let r = edit::with_optional_track(&mut self.image, slot, |img, slot| view::apply_notes(img, slot, &edited))
            .ok_or_else(|| err("track cannot be edited"))?;
        self.song = None;
        Ok(vec![r.kept as u32, r.changed as u32, r.deleted as u32, r.inserted as u32])
    }

    /// Change fields of one event: `change` is `{tick?, data1?, data2?,
    /// channel?}`. Returns the event's new index.
    #[wasm_bindgen(js_name = updateEvent)]
    pub fn update_event(&mut self, pattern: u16, track: u16, index: usize, change: JsValue) -> Result<usize, JsError> {
        let slot = self.slot(pattern, track)?;
        let change: edit::EventChange = from_js(change)?;
        self.song = None;
        edit::with_track_undo(&mut self.image, slot, |img, slot| edit::update_event(img, slot, index, change))
            .ok_or_else(|| err("this event cannot be edited"))
    }

    /// Insert a plain event (status 7 or 10-14). Returns its index.
    #[allow(clippy::too_many_arguments)]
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
        self.song = None;
        edit::with_optional_track(&mut self.image, slot, |img, slot| {
            edit::insert_event(img, slot, status, tick, data1, data2, channel)
        })
            .ok_or_else(|| err("this kind of event cannot be inserted"))
    }

    /// Delete one event.
    #[wasm_bindgen(js_name = deleteEvent)]
    pub fn delete_event(&mut self, pattern: u16, track: u16, index: usize) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, slot, |img, slot| {
            edit::delete_event(img, slot, index).then_some(())
        }).is_some())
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
        if p.event_filter != old.event_filter {
            p.event_filter = options::normalize_event_filter(p.event_filter);
        }
        p.loop_len = old.loop_len;
        // Quantize and groove move notes: `quantizeTrack` / `grooveTrack`.
        p.quantize = old.quantize;
        p.groove = old.groove;
        t.set_params(&p);
        Ok(())
    }

    /// Preview on a scratch image, or apply only the reviewed result.
    #[wasm_bindgen(js_name = timingEdit)]
    pub fn timing_edit(
        &mut self, pattern: u16, track: u16, command: JsValue, revision: Option<String>,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let cmd: crate::timing::TimingEdit = from_js(command)?;
        let report = crate::timing::timing_edit(&mut self.image, slot, &cmd, revision.as_deref()).map_err(err)?;
        if revision.is_some() {
            self.song = None;
        }
        to_js(&report)
    }

    #[wasm_bindgen(js_name = dynamicInputCopy)]
    pub fn dynamic_input_copy(
        &self, pattern: u16, track: u16, command: JsValue, revision: &str,
    ) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        let cmd: crate::timing::TimingEdit = from_js(command)?;
        crate::timing::dynamic_input_copy(&self.image, slot, &cmd, revision).map_err(err)
    }

    /// Preview or atomically apply a track-panel timing gesture.
    #[wasm_bindgen(js_name = patternTiming)]
    pub fn pattern_timing(
        &mut self, pattern: u16, track: u16, scope: JsValue, command: JsValue, revision: Option<String>,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let scope = from_js(scope)?;
        let cmd = from_js(command)?;
        let report = crate::timing::pattern_timing(
            &mut self.image, slot, scope, &cmd, revision.as_deref(), &mut self.transforms,
        ).map_err(err)?;
        if revision.is_some() { self.song = None; }
        to_js(&report)
    }

    /// Set a track's QUANTIZE: 0-9 = 1/4, 1/6, 1/8, 1/12, 1/16, 1/24, 1/32,
    /// 1/48, 1/64, 1/96; 10 = off (reads the saved offsets in this mode).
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
        let changed = {
            let img = &mut self.image;
            match name {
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
                // Loop 1-5 additions:
                "undo" => undo_track(img).is_some(),
                "normalize" => process::normalize_track(img, slot, None),
                "delete-track-undo" => copy::delete_track(img, slot),
                "extract-one-line" => {
                    let prio = if arg != 0 { lines::LinePriority::High } else { lines::LinePriority::Low };
                    lines::extract_one_line(img, slot, prio).is_some()
                }
                "extract-all-lines" => {
                    let prio = if arg != 0 { lines::LinePriority::High } else { lines::LinePriority::Low };
                    !lines::extract_all_lines(img, slot, prio).is_empty()
                }
                "lines-to-channels" => {
                    let prio = if arg != 0 { lines::LinePriority::High } else { lines::LinePriority::Low };
                    lines::lines_to_channels(img, slot, prio)
                }
                _ => return Err(JsError::new(&format!("unknown track function {name}"))),
            }
        };
        if changed {
            self.song = None;
        }
        Ok(changed)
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

    #[wasm_bindgen(js_name = upgradeResetsChannelNames)]
    pub fn upgrade_resets_channel_names(&self) -> bool {
        crate::upgrade::upgrade_resets_channel_names(&self.image)
    }

    /// Bring the song to the form Notator SL 3.21 gives it on load (setup
    /// block, header defaults, track header flags). Returns what changed.
    #[wasm_bindgen(js_name = upgradeTo321)]
    pub fn upgrade_to_321(&mut self) -> Result<JsValue, JsError> {
        self.song = None;
        to_js(&crate::upgrade::upgrade(&mut self.image))
    }

    /// Change the meter at a later bar line, or remove it with numerator 0.
    #[wasm_bindgen(js_name = changeMeter)]
    pub fn change_meter(&mut self, tick: u32, numerator: u8, denominator: u16) -> bool {
        self.song = None;
        edit::change_meter(&mut self.image, tick, numerator, denominator)
    }

    /// Apply a single gesture, including Shift-M and two-part spacing.
    #[wasm_bindgen(js_name = applyStaffChanges)]
    pub fn apply_staff_changes(&mut self, changes:JsValue) -> Result<bool,JsError> {
        if self.rec_session.is_some() { return Err(err("Finish recording before moving staves.")); }
        let edits: Vec<crate::score_staff::Change>=from_js(changes)?;
        let changed=self.staves.apply(&mut self.image,&edits).map_err(err)?;
        if changed {self.song=None;}
        Ok(changed)
    }

    /// Update a page's independent part or full-score line lengths (P_USER 84/85).
    #[wasm_bindgen(js_name = applyScoreFormat)]
    pub fn apply_score_format(&mut self, pattern: u16, track: u16, revision: &str, edit: JsValue) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        if self.rec_session.is_some() { return Err(err("Finish recording before formatting the page.")); }
        let cmd = from_js(edit)?;
        if matches!(cmd, crate::score_format::Edit::Undo)
            && crate::roll::source(&self.image,slot).is_some_and(|(_,_,r)|r==revision)
            && self.staves.swap(&mut self.image,Some(slot)).is_some() {
            self.song=None;
            return Ok(true);
        }
        let changed = crate::score_format::apply(&mut self.image, slot, revision, cmd).map_err(err)?;
        if changed { self.song = None; }
        Ok(changed)
    }

    /// Place a symbol at the displayed position of a score, including loops.
    #[wasm_bindgen(js_name = placeScoreSymbol)]
    pub fn place_score_symbol(&mut self, pattern: u16, track: u16, symbol: JsValue, written: Option<bool>) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let s: crate::score::NewSymbol = from_js(symbol)?;
        let result = crate::score::place_notation_symbol(&mut self.image, slot, &s, written.unwrap_or(false));
        if result.is_some() {
            self.song = None;
        }
        Ok(result.map_or(-1, |i| i as i32))
    }

    /// Edit or erase a pinned symbol in one undoable transaction.
    #[wasm_bindgen(js_name = editScoreSymbol)]
    pub fn edit_score_symbol(&mut self, pattern: u16, track: u16, change: JsValue) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let change: crate::score::SymbolEdit = from_js(change)?;
        let result = crate::score::edit_symbol(&mut self.image, slot, &change);
        if result.is_some() {
            self.song = None;
        }
        Ok(result.map_or(-1, |i| i as i32))
    }

    /// Create a score symbol (P_USER subtype 56, 58-75, 80-85) at view tick `tick`.
    /// `value` is the lead data2 (variant, chord root, size, curvature),
    /// `kind` the line kind (0-7: 0=Crescendo, 1=Decrescendo, 2=Line,
    /// 3=Repeat Ending, 4/5=Open/Solid Arrow, 6/7=Line) or Graphic Tempo variant.
    /// Returns the event index, or -1 if it cannot be made.
    #[wasm_bindgen(js_name = addSymbol)]
    #[allow(clippy::too_many_arguments)]
    pub fn add_symbol(&mut self, pattern: u16, track: u16, subtype: u8, tick: i32, value: u8, channel: u8, text: Option<String>, length_ticks: u32, kind: u8) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        let s = crate::score::NewSymbol {
            subtype,
            tick,
            value,
            channel,
            text,
            length_ticks,
            kind,
            ..Default::default()
        };
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(-1) };
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::insert_symbol(img, src, &s)
        }).map_or(-1, |i| i as i32))
    }

    /// Replace a Text, Chord or Lyrics text (or a Repeat Ending label) with
    /// the program's dialog rule; empty text deletes the symbol.
    #[wasm_bindgen(js_name = setSymbolText)]
    pub fn set_symbol_text(&mut self, pattern: u16, track: u16, index: usize, text: &str) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(false) };
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::set_symbol_text(img, src, index, text).then_some(())
        }).is_some())
    }

    /// Change a symbol's value (variant, chord root 0-11, size ...).
    #[wasm_bindgen(js_name = setSymbolValue)]
    pub fn set_symbol_value(&mut self, pattern: u16, track: u16, index: usize, value: u8) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(false) };
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::set_symbol_value(img, src, index, value).then_some(())
        }).is_some())
    }

    /// Move a symbol to view tick `tick`. Returns its new index or -1.
    #[wasm_bindgen(js_name = moveSymbol)]
    pub fn move_symbol(&mut self, pattern: u16, track: u16, index: usize, tick: u32) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(-1) };
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::move_symbol(img, src, index, tick)
        }).map_or(-1, |i| i as i32))
    }

    /// Delete a score symbol.
    #[wasm_bindgen(js_name = deleteSymbol)]
    pub fn delete_symbol(&mut self, pattern: u16, track: u16, index: usize) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(false) };
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::delete_symbol(img, src, index).then_some(())
        }).is_some())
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

    /// Physical arrangement entries, edit revision and Undo ownership.
    #[wasm_bindgen(js_name = arrangementSnapshot)]
    pub fn arrangement_snapshot(&self) -> Result<JsValue, JsError> {
        to_js(&crate::arrange::snapshot(&self.image))
    }

    /// Apply one gesture against the original entry indices before sorting.
    #[wasm_bindgen(js_name = applyArrangement)]
    pub fn apply_arrangement(&mut self, revision: &str, writes: JsValue) -> Result<JsValue, JsError> {
        let result = crate::arrange::apply(&mut self.image, revision, from_js(writes)?).map_err(err)?;
        self.song = None;
        to_js(&result)
    }

    #[wasm_bindgen(js_name = undoArrangement)]
    pub fn undo_arrangement(&mut self, revision: &str) -> Result<(), JsError> {
        crate::arrange::undo(&mut self.image, revision).map_err(err)?;
        self.song = None;
        Ok(())
    }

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

    /// Preview the resnapped meter changes while the song settings are open.
    #[wasm_bindgen(js_name = previewTimeSignature)]
    pub fn preview_time_signature(&self, numerator: u16, denominator: u16) -> Result<JsValue, JsError> {
        to_js(&self.image.preview_time_signature(numerator, denominator))
    }

    /// Set the time signature using the original beat table.
    #[wasm_bindgen(js_name = setTimeSignature)]
    pub fn set_time_signature(&mut self, numerator: u16, denominator: u16) -> bool {
        self.song = None;
        self.image.set_time_signature(numerator, denominator)
    }

    /// Make an unused pattern addressable without writing to the file.
    #[wasm_bindgen(js_name = inspectPattern)]
    pub fn inspect_pattern(&mut self, pattern: u16) -> Result<bool, JsError> {
        if pattern >= PATTERN_COUNT { return Err(err("Choose a pattern from 0 to 99.")); }
        let upper = self.image.param_u8(edit::P_OPTION_FLAGS) & 1 != 0 && pattern > 0;
        let last = (pattern + u16::from(upper)).min(PATTERN_COUNT - 1);
        let visible = self.song().patterns.len() > last as usize;
        self.through_pattern = self.through_pattern.max(last);
        if visible { return Ok(false); }
        self.song = None;
        Ok(true)
    }

    /// Like the Arrange cursor, this does not alter serialised song data.
    #[wasm_bindgen(js_name = patternMuteSource)]
    pub fn pattern_mute_source(&mut self, row: usize, chain: Option<u8>) {
        self.pattern_mute_source = (row, chain.filter(|c| *c <= 3));
        if let Some(song) = &mut self.song {
            song.pattern_mute_source = self.pattern_mute_source;
        }
    }

    #[wasm_bindgen(js_name = performanceMemories)]
    pub fn performance_memories(&self) -> Result<JsValue, JsError> {
        to_js(&self.image.performance_memories())
    }

    #[wasm_bindgen(js_name = locatorMemory)]
    pub fn locator_memory(&mut self, key: usize, store: bool) -> Result<JsValue, JsError> {
        let range = self.image.locator_memory(key, store).map_err(err)?;
        if !store { self.song = None; }
        to_js(&range)
    }

    #[wasm_bindgen(js_name = muteGroup)]
    pub fn mute_group(&mut self, key: usize, store: bool, index: usize, revision: &str) -> Result<bool, JsError> {
        let changed = self.image.mute_group(key, store, index, revision).map_err(err)?;
        if changed && !store { self.song = None; }
        Ok(changed)
    }

    /// Set cycle, click, count-in and locators from a Transport object.
    #[wasm_bindgen(js_name = setTransport)]
    pub fn set_transport(&mut self, transport: JsValue) -> Result<(), JsError> {
        let t: edit::Transport = from_js(transport)?;
        self.song = None;
        self.image.set_transport(&t);
        Ok(())
    }

    /// Channel labels in wire order. Missing rows cannot be named.
    #[wasm_bindgen(js_name = channelNames)]
    pub fn channel_names(&self, port: u8) -> Result<JsValue, JsError> {
        let labels: Vec<_> = (1..=16)
            .map(|ch| self.image.channel_name_field(port, ch).map(crate::options::decode_atari_st))
            .collect();
        to_js(&labels)
    }

    /// Name a MIDI channel (1-16) on a port (A-F).
    #[wasm_bindgen(js_name = setChannelName)]
    pub fn set_channel_name(&mut self, port: u8, channel: u8, name: &str) -> bool {
        let ok = self.image.set_channel_name(port, channel, name);
        if ok { self.song = None; }
        ok
    }

    // ── Loop 1: Undo & Multi-Track Transform ────────────────────────────

    /// Input Handling is also available on an empty song.
    #[wasm_bindgen(js_name = liveTransformNames)]
    pub fn live_transform_names(&self) -> Result<JsValue, JsError> {
        let names = (1..=10).map(|i| {
            crate::functions::events::transform_set(&self.image, i)
                .map(|m| crate::transform::set_name(&m)).unwrap_or_default()
        }).collect::<Vec<_>>();
        to_js(&names)
    }

    /// Read the 11 sets without opening the original destructive mode selector.
    #[wasm_bindgen(js_name = transformBank)]
    pub fn transform_bank(&self, pattern:u16, track:u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern,track)?;
        to_js(&crate::transform::bank(&self.image,slot).map_err(err)?)
    }

    #[wasm_bindgen(js_name = transformEdit)]
    pub fn transform_edit(&mut self, pattern:u16, track:u16, change:JsValue, revision:Option<String>) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern,track)?;
        if self.rec_session.is_some() {
            return Err(err("Finish recording before editing Transform sets."));
        }
        let op:crate::transform::TransformEdit=from_js(change)?;
        let result=self.transforms.edit(&mut self.image,slot,&op,revision.as_deref()).map_err(err)?;
        if revision.is_some() && (result.stored || !result.tracks.is_empty()) {
            self.song = None;
        }
        to_js(&result)
    }

    #[wasm_bindgen(js_name = transformHistory)]
    pub fn transform_history(&self) -> Result<JsValue, JsError> {
        to_js(&self.transforms.history(&self.image))
    }

    #[wasm_bindgen(js_name = undoTransform)]
    pub fn undo_transform(&mut self) -> bool {
        if self.rec_session.is_some() || self.transforms.swap(&mut self.image).is_none() {
            return false;
        }
        self.song=None;
        true
    }

    /// Inspect both physical tracks without disturbing any Undo history.
    #[wasm_bindgen(js_name = savedTake)]
    pub fn saved_take(&self) -> Result<JsValue, JsError> {
        to_js(&crate::saved_take::compare(&self.image))
    }

    /// Swap only in a verified, independent download.
    #[wasm_bindgen(js_name = savedTakeCopy)]
    pub fn saved_take_copy(&self, expected: &str) -> Result<Vec<u8>, JsError> {
        crate::saved_take::export(&self.image, expected).map_err(err)
    }

    /// Copy exact event timing from the Undo slot, keeping the current routing and other settings.
    #[wasm_bindgen(js_name = savedTimingCopy)]
    pub fn saved_timing_copy(&self, expected: &str) -> Result<Vec<u8>, JsError> {
        crate::saved_take::export_timing(&self.image, None, expected).map_err(err)
    }

    #[wasm_bindgen(js_name = savedDynamicsCopy)]
    pub fn saved_dynamics_copy(&self, expected: &str) -> Result<Vec<u8>, JsError> {
        crate::saved_take::export_dynamics(&self.image, None, expected).map_err(err)
    }

    /// Compare one physical slot across two songs, without loading the other song.
    #[wasm_bindgen(js_name = compareBackup)]
    pub fn compare_backup(&self, pattern: u16, track: u16, data: &[u8]) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let other = SonImage::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
        to_js(&crate::saved_take::compare_backup(&self.image, slot, &other).map_err(err)?)
    }

    /// Recheck both versions before producing a separate file.
    #[wasm_bindgen(js_name = backupTimingCopy)]
    pub fn backup_timing_copy(
        &self, pattern: u16, track: u16, data: &[u8], expected: &str,
    ) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        let other = SonImage::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
        crate::saved_take::export_timing(&self.image, Some((slot, &other)), expected).map_err(err)
    }

    #[wasm_bindgen(js_name = backupDynamicsCopy)]
    pub fn backup_dynamics_copy(
        &self, pattern: u16, track: u16, data: &[u8], expected: &str,
    ) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        let other = SonImage::parse(data).map_err(|e| JsError::new(&e.to_string()))?;
        crate::saved_take::export_dynamics(&self.image, Some((slot, &other)), expected).map_err(err)
    }

    /// Notator 3.21 Track Undo (`0x8E`): swaps Undo slot 2 back into the track
    /// recorded in header word `0x24`. Returns the restored slot, or -1 if none.
    #[wasm_bindgen(js_name = undoTrack)]
    pub fn undo_track(&mut self) -> i32 {
        self.song = None;
        self.staves.swap(&mut self.image,None).or_else(||crate::functions::undo_track(&mut self.image)).map_or(-1,i32::from)
    }

    /// Multi-Track Transform (`C:0x3284a`): apply stored transform set `set_index`
    /// (`0..11`) across patterns matching `opts`. Returns number of tracks processed.
    #[wasm_bindgen(js_name = transformMulti)]
    pub fn transform_multi(
        &mut self,
        ref_pattern: u16,
        ref_track: u16,
        set_index: usize,
        opts: JsValue,
    ) -> Result<usize, JsError> {
        let ref_slot = self.slot(ref_pattern, ref_track)?;
        let opts: crate::functions::events::MultiTransformOptions = from_js(opts)?;
        let set = crate::functions::events::transform_set(&self.image, set_index)
            .ok_or_else(|| err("invalid transform set index"))?;
        self.song = None;
        Ok(crate::functions::events::transform_multi(&mut self.image, ref_slot, &set, opts))
    }

    // ── Loop 2: Copy Menu (0xB1-0xB6) & Arr-to-Patt ─────────────────────

    /// Track Copy (`0xB1`): `on_occupied` = `0` Cancel, `1` Exchange, `2` Merge.
    #[wasm_bindgen(js_name = copyTrack321)]
    pub fn copy_track_321(
        &mut self,
        src_pattern: u16,
        src_track: u16,
        dst_pattern: u16,
        dst_track: u16,
        on_occupied: u8,
    ) -> Result<bool, JsError> {
        use crate::functions::copy::{copy_track, OccupiedAction};
        let src = self.slot(src_pattern, src_track)?;
        let dst = self.slot(dst_pattern, dst_track)?;
        let action = match on_occupied {
            0 => OccupiedAction::Cancel,
            1 => OccupiedAction::Exchange,
            2 => OccupiedAction::Merge,
            _ => return Err(err("unknown occupied action")),
        };
        self.song = None;
        Ok(copy_track(&mut self.image, src, dst, action))
    }

    /// Exchange (swap) two tracks in place (`C:0x1a99e`).
    #[wasm_bindgen(js_name = swapTracks)]
    pub fn swap_tracks(
        &mut self,
        src_pattern: u16,
        src_track: u16,
        dst_pattern: u16,
        dst_track: u16,
    ) -> Result<bool, JsError> {
        let src = self.slot(src_pattern, src_track)?;
        let dst = self.slot(dst_pattern, dst_track)?;
        self.song = None;
        Ok(crate::functions::copy::swap_tracks(&mut self.image, src, dst))
    }

    /// Merge `src` track into `dst` track (`C:0x2ea8a`).
    #[wasm_bindgen(js_name = mergeTracks)]
    pub fn merge_tracks(
        &mut self,
        src_pattern: u16,
        src_track: u16,
        dst_pattern: u16,
        dst_track: u16,
    ) -> Result<bool, JsError> {
        let src = self.slot(src_pattern, src_track)?;
        let dst = self.slot(dst_pattern, dst_track)?;
        self.song = None;
        Ok(crate::functions::copy::merge_tracks(&mut self.image, src, dst))
    }

    /// Delete a track with Notator 3.21 Undo (`trap #8 0x19` + `*Undo*  `).
    #[wasm_bindgen(js_name = deleteTrackWithUndo)]
    pub fn delete_track_with_undo(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::functions::copy::delete_track(&mut self.image, slot))
    }

    /// Delete a track permanently without touching Undo (`trap #8 0x28`).
    #[wasm_bindgen(js_name = deleteTrackPermanent)]
    pub fn delete_track_permanent(&mut self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(crate::functions::copy::delete_track_permanent(&mut self.image, slot))
    }

    /// Segment Copy (`0xB2`, `C:0x2e4ca`).
    #[wasm_bindgen(js_name = segmentCopy)]
    pub fn segment_copy(
        &mut self,
        src_pattern: u16,
        src_track: u16,
        dst_pattern: u16,
        dst_track: u16,
        opts: JsValue,
    ) -> Result<bool, JsError> {
        let src = self.slot(src_pattern, src_track)?;
        let dst = self.slot(dst_pattern, dst_track)?;
        let opts: crate::functions::copy::SegmentCopyOptions = from_js(opts)?;
        self.song = None;
        Ok(crate::functions::copy::segment_copy(&mut self.image, src, dst, opts))
    }

    /// Multi-Track Segment Copy (`0xB3`): returns number of tracks copied.
    #[wasm_bindgen(js_name = multiSegmentCopy)]
    pub fn multi_segment_copy(
        &mut self,
        src_pattern: u16,
        dst_pattern: u16,
        exclude_mask: u16,
        opts: JsValue,
    ) -> Result<usize, JsError> {
        let opts: crate::functions::copy::SegmentCopyOptions = from_js(opts)?;
        if src_pattern == 0
            || dst_pattern == 0
            || src_pattern >= PATTERN_COUNT
            || dst_pattern >= PATTERN_COUNT
        {
            return Ok(0);
        }
        let n = crate::functions::copy::multi_segment_copy(
            &mut self.image,
            src_pattern as u8,
            dst_pattern as u8,
            exclude_mask,
            opts,
        );
        if n > 0 {
            self.song = None;
        }
        Ok(n)
    }

    /// Arrange Copy (`0xB5`).
    #[wasm_bindgen(js_name = arrangeCopy)]
    pub fn arrange_copy(&mut self, opts: JsValue) -> Result<bool, JsError> {
        let opts: crate::functions::copy::SegmentCopyOptions = from_js(opts)?;
        let changed = crate::functions::copy::arrange_copy(&mut self.image, opts);
        if changed {
            self.song = None;
        }
        Ok(changed)
    }

    /// Pattern Copy (`0xB4`, `C:0x2dcd6`).
    #[wasm_bindgen(js_name = copyPattern)]
    pub fn copy_pattern(
        &mut self,
        src_pattern: u16,
        dst_pattern: u16,
        tracks_32: bool,
        abort_on_conflict: bool,
    ) -> bool {
        use crate::functions::copy::PatternConflict;
        if src_pattern == 0
            || dst_pattern == 0
            || src_pattern >= PATTERN_COUNT
            || dst_pattern >= PATTERN_COUNT
        {
            return false;
        }
        let conflict = if abort_on_conflict {
            PatternConflict::Abort
        } else {
            PatternConflict::Skip
        };
        let changed = crate::functions::copy::copy_pattern(
            &mut self.image,
            src_pattern as u8,
            dst_pattern as u8,
            tracks_32,
            conflict,
        );
        if changed {
            self.song = None;
        }
        changed
    }

    /// Arr-to-Patt (`0xB6`, `C:0x324d0`): returns number of tracks flattened.
    #[wasm_bindgen(js_name = arrToPatt)]
    pub fn arr_to_patt(&mut self, opts: JsValue) -> Result<usize, JsError> {
        let opts: crate::functions::copy::ArrToPattOptions = from_js(opts)?;
        self.song = None;
        Ok(crate::functions::copy::arr_to_patt(&mut self.image, opts))
    }

    // ── Loop 3: File Operations (.ARR/.SEQ/.PAT) & 3.21 MIDI I/O ────────

    /// Clear one 16-track pattern half-page (`File -> New Pattern`, `C:0x15416`).
    #[wasm_bindgen(js_name = newPattern)]
    pub fn new_pattern(&mut self, pattern: u16, upper_half: bool) -> usize {
        self.song = None;
        file_ops::new_pattern(&mut self.image, pattern, upper_half)
    }

    /// Reset the Arrangement (`File -> New Arrange`, `C:0x14a40`).
    #[wasm_bindgen(js_name = newArrange)]
    pub fn new_arrange(&mut self) -> bool {
        self.song = None;
        file_ops::new_arrange(&mut self.image)
    }

    /// Save the Arrangement (Slot 3) as raw `.ARR` bytes (`C:0x18be2`).
    #[wasm_bindgen(js_name = saveArr)]
    pub fn save_arr(&self) -> Result<Vec<u8>, JsError> {
        file_ops::save_arr(&self.image).map_err(|e| JsError::new(&e.to_string()))
    }

    /// Load a `.ARR` file into Slot 3 (`C:0x18bb2`).
    #[wasm_bindgen(js_name = loadArr)]
    pub fn load_arr(&mut self, data: &[u8], repair: bool) -> Result<bool, JsError> {
        let ok = file_ops::load_arr(&mut self.image, data, repair)
            .map_err(|e| JsError::new(&e.to_string()))?;
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Save a single track as raw `.SEQ` bytes (`C:0x1921a`).
    #[wasm_bindgen(js_name = saveSeq)]
    pub fn save_seq(&self, pattern: u16, track: u16) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        file_ops::save_seq(&self.image, slot).map_err(|e| JsError::new(&e.to_string()))
    }

    /// Load a `.SEQ` file into a pattern track (`C:0x19400`).
    #[wasm_bindgen(js_name = loadSeq)]
    pub fn load_seq(&mut self, pattern: u16, track: u16, data: &[u8]) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let ok = file_ops::load_seq(&mut self.image, slot, data)
            .map_err(|e| JsError::new(&e.to_string()))?;
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Read the current adaptation or preview a draft without changing Undo.
    #[wasm_bindgen(js_name = savePrt)]
    pub fn save_prt(&self, layout: JsValue) -> Result<Vec<u8>, JsError> {
        let mut draft;
        let image = if layout.is_null() || layout.is_undefined() {
            &self.image
        } else {
            let layout: score_layout::PrintPageLayout = from_js(layout)?;
            draft = self.image.clone();
            layout.write_to_image(&mut draft);
            &draft
        };
        file_ops::save_prt(image).map_err(|e| JsError::new(&e.to_string()))
    }

    #[wasm_bindgen(js_name = loadPrt)]
    pub fn load_prt(&mut self, data: &[u8]) -> Result<(), JsError> {
        file_ops::load_prt(&mut self.image, data).map_err(|e| JsError::new(&e.to_string()))?;
        self.song = None;
        Ok(())
    }

    /// Save a 16-track pattern as packed `.PAT` bytes (`C:0x1902e`).
    #[wasm_bindgen(js_name = savePat)]
    pub fn save_pat(&self, pattern: u16) -> Result<Vec<u8>, JsError> {
        file_ops::save_pat(&self.image, pattern).map_err(|e| JsError::new(&e.to_string()))
    }

    /// Load a `.PAT` file into `pattern` (`C:0x18ece`). Returns a `LoadPatReport`.
    #[wasm_bindgen(js_name = loadPat)]
    pub fn load_pat(
        &mut self,
        pattern: u16,
        data: &[u8],
        file_stem: Option<String>,
    ) -> Result<JsValue, JsError> {
        let report = file_ops::load_pat(&mut self.image, pattern, data, file_stem.as_deref())
            .map_err(|e| JsError::new(&e.to_string()))?;
        self.song = None;
        to_js(&report)
    }

    /// Import a Standard MIDI File (`.MID`, Format 0/1) into `pattern` matching 3.21 (`C:0x3f328`).
    #[wasm_bindgen(js_name = importMidi)]
    pub fn import_midi(&mut self, pattern: u16, smf: &[u8]) -> Result<JsValue, JsError> {
        let report = midi_import::import_midi(&mut self.image, pattern, smf)
            .map_err(|e| JsError::new(&e.to_string()))?;
        self.song = None;
        to_js(&report)
    }

    /// Export one pattern to Standard MIDI File bytes matching Notator SL 3.21 (`C:0x3ea8c`).
    #[wasm_bindgen(js_name = exportPatternMidi321)]
    pub fn export_pattern_midi_321(&self, pattern: u16) -> Result<Vec<u8>, JsError> {
        midi_export::export_pattern_to_midi_321(&self.image, pattern)
            .ok_or_else(|| err("pattern is empty or out of range"))
    }

    // ── Loop 4: Process Data, Normalize, Note Attributes & Lines ────────

    /// Review changes to the physical track, then apply with the matching revision.
    #[wasm_bindgen(js_name = batchEdit)]
    pub fn batch_edit(
        &mut self, pattern: u16, track: u16, command: JsValue, revision: Option<String>,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let cmd: crate::batch::BatchEdit = from_js(command)?;
        let report = crate::batch::batch_edit(&mut self.image, slot, &cmd, revision.as_deref()).map_err(err)?;
        if revision.is_some() && report.changed {
            self.song = None;
        }
        to_js(&report)
    }

    /// `Functions -> Process Data` (`C:0x1a0e4`).
    #[wasm_bindgen(js_name = processData)]
    pub fn process_data(&mut self, pattern: u16, track: u16, params: JsValue) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let params: crate::functions::process::ProcessDataParams = from_js(params)?;
        self.song = None;
        Ok(crate::functions::process::process_data(&mut self.image, slot, &params))
    }

    /// `Functions -> Normalize` (`C:0x19f0e`), optionally against a second track's header.
    #[wasm_bindgen(js_name = normalizeTrack)]
    pub fn normalize_track(
        &mut self,
        pattern: u16,
        track: u16,
        against_pattern: Option<u16>,
        against_track: Option<u16>,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let against = match (against_pattern, against_track) {
            (Some(p), Some(t)) => Some(self.slot(p, t)?),
            (None, None) => None,
            _ => return Err(err("specify both againstPattern and againstTrack, or neither")),
        };
        self.song = None;
        Ok(crate::functions::process::normalize_track(&mut self.image, slot, against))
    }

    /// `Functions -> Process Note Attributes` (`C:0x3b092`).
    #[wasm_bindgen(js_name = processNoteAttributes)]
    pub fn process_note_attributes(
        &mut self,
        pattern: u16,
        track: u16,
        params: JsValue,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let params: crate::functions::process::NoteAttrParams = from_js(params)?;
        self.song = None;
        Ok(crate::functions::process::process_note_attributes(&mut self.image, slot, &params))
    }

    /// `Lines -> Extract One Line` (`0x43`): returns destination slot, or -1 if none.
    #[wasm_bindgen(js_name = extractOneLine)]
    pub fn extract_one_line(&mut self, pattern: u16, track: u16, high_priority: bool) -> Result<i32, JsError> {
        use crate::functions::lines::{extract_one_line, LinePriority};
        let slot = self.slot(pattern, track)?;
        let prio = if high_priority { LinePriority::High } else { LinePriority::Low };
        self.song = None;
        Ok(extract_one_line(&mut self.image, slot, prio).map_or(-1, |s| s as i32))
    }

    /// `Lines -> Extract All Lines` (`0x44`): returns destination slots created.
    #[wasm_bindgen(js_name = extractAllLines)]
    pub fn extract_all_lines(&mut self, pattern: u16, track: u16, high_priority: bool) -> Result<Vec<u16>, JsError> {
        use crate::functions::lines::{extract_all_lines, LinePriority};
        let slot = self.slot(pattern, track)?;
        let prio = if high_priority { LinePriority::High } else { LinePriority::Low };
        self.song = None;
        Ok(extract_all_lines(&mut self.image, slot, prio))
    }

    /// `Lines -> Lines to Channels` (`0x45`).
    #[wasm_bindgen(js_name = linesToChannels)]
    pub fn lines_to_channels(&mut self, pattern: u16, track: u16, high_priority: bool) -> Result<bool, JsError> {
        use crate::functions::lines::{lines_to_channels, LinePriority};
        let slot = self.slot(pattern, track)?;
        let prio = if high_priority { LinePriority::High } else { LinePriority::Low };
        self.song = None;
        Ok(lines_to_channels(&mut self.image, slot, prio))
    }

    // ── Loop 5: Options, Maps, Notepad, Drum Map, Flags, 1/1536, Fittime ─

    /// Read Slot 7 Notepad (`{ lines: string[16], autoOpen: boolean }`), or null if no Slot 7.
    pub fn notepad(&self) -> Result<JsValue, JsError> {
        let Some(np) = options::Notepad::from_image(&self.image) else {
            return Ok(JsValue::NULL);
        };
        let lines = (0..options::NOTEPAD_LINES)
            .map(|i| np.line_text(i).unwrap_or_default())
            .collect();
        to_js(&JsNotepad {
            lines,
            auto_open: np.auto_open(),
        })
    }

    /// Write up to 16 lines to Slot 7 Notepad (Atari ST encoding, zero-filled).
    #[wasm_bindgen(js_name = setNotepad)]
    pub fn set_notepad(&mut self, lines: JsValue) -> Result<bool, JsError> {
        let lines: Vec<String> = from_js(lines)?;
        let mut np = options::Notepad::default();
        for (i, line) in lines.iter().take(options::NOTEPAD_LINES).enumerate() {
            np.set_line(i, line);
        }
        self.song = None;
        Ok(np.write_to_image(&mut self.image))
    }

    /// Read Universal Map `map_index` (`0..=4`; `4` is shared with Drum Map `out_note`).
    #[wasm_bindgen(js_name = universalMap)]
    pub fn universal_map(&self, map_index: usize) -> Result<JsValue, JsError> {
        let Some(map) = options::read_universal_map(&self.image, map_index) else {
            return Ok(JsValue::NULL);
        };
        to_js(&map.to_vec())
    }

    /// Write 128-byte Universal Map `map_index` (`0..=4`).
    #[wasm_bindgen(js_name = setUniversalMap)]
    pub fn set_universal_map(&mut self, map_index: usize, values: &[u8]) -> Result<bool, JsError> {
        let map: [u8; 128] = values
            .try_into()
            .map_err(|_| err("universal map must contain exactly 128 bytes"))?;
        self.song = None;
        Ok(options::write_universal_map(&mut self.image, map_index, &map))
    }

    /// Apply one of Notator 3.21's 5 Universal Map edits (`C:0x2b920`):
    /// `0=Invert`, `1=Reverse`, `2=Initialize`, `3=Smooth`, `4=SmoothPreserveExtrema`.
    #[wasm_bindgen(js_name = editUniversalMap)]
    pub fn edit_universal_map(&mut self, map_index: usize, op: u8) -> Result<bool, JsError> {
        let op = map_op(op)?;
        self.song = None;
        Ok(options::edit_song_universal_map(&mut self.image, map_index, op))
    }

    /// Calculate a preview with the same 3.21 routine, without writing
    /// to the shared Universal Map / Drum Map storage.
    #[wasm_bindgen(js_name = previewUniversalMap)]
    pub fn preview_universal_map(&self, values: &[u8], op: u8) -> Result<Vec<u8>, JsError> {
        let mut map: [u8; 128] = values
            .try_into()
            .map_err(|_| err("universal map must contain exactly 128 bytes"))?;
        options::edit_universal_map(&mut map, map_op(op)?);
        Ok(map.to_vec())
    }

    /// Read Slot 7 Drum Map (`+0x0B58..0x0E57`), or null if no Slot 7.
    #[wasm_bindgen(js_name = drumMap)]
    pub fn drum_map(&self) -> Result<JsValue, JsError> {
        let Some(dm) = options::DrumMap::from_image(&self.image) else {
            return Ok(JsValue::NULL);
        };
        to_js(&JsDrumMap::from(&dm))
    }

    /// Write Slot 7 Drum Map (`outNote[128]`, `attr[127]`, `globalFlags`, `names[128]`).
    #[wasm_bindgen(js_name = setDrumMap)]
    pub fn set_drum_map(&mut self, map: JsValue) -> Result<bool, JsError> {
        let js: JsDrumMap = from_js(map)?;
        let out_note: [u8; 128] = js
            .out_note
            .try_into()
            .map_err(|_| err("drumMap.outNote must have 128 entries"))?;
        let attr: [u8; 127] = js
            .attr
            .try_into()
            .map_err(|_| err("drumMap.attr must have 127 entries"))?;
        if js.names.len() != 128 {
            return Err(err("drumMap.names must have 128 entries"));
        }
        let Some(mut dm) = options::DrumMap::from_image(&self.image) else { return Ok(false) };
        dm.attr = attr;
        dm.out_note = out_note;
        dm.global_flags = js.global_flags;
        for (i, name) in js.names.iter().enumerate() {
            // Keep untouched padding, Atari characters and non-printing bytes.
            if *name != dm.note_name(i as u8) {
                if name.chars().count() > 4 {
                    return Err(err("drum names are limited to four Atari ST characters"));
                }
                if !name.chars().all(|c| options::char_to_atari_st_byte(c).is_some()) {
                    return Err(err("use Atari ST characters in drum names"));
                }
                dm.set_note_name(i as u8, name);
            }
        }
        self.song = None;
        Ok(dm.write_to_image(&mut self.image))
    }

    /// Read Slot 7 MIDI Meaning table (`+0x2826..+0x283B`), or null if no Slot 7.
    #[wasm_bindgen(js_name = midiMeaning)]
    pub fn midi_meaning(&self) -> Result<JsValue, JsError> {
        match options::MidiMeaning::from_image(&self.image) {
            Some(mm) => to_js(&mm),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write Slot 7 MIDI Meaning table.
    #[wasm_bindgen(js_name = setMidiMeaning)]
    pub fn set_midi_meaning(&mut self, mm: JsValue) -> Result<bool, JsError> {
        let mm: options::MidiMeaning = from_js(mm)?;
        self.song = None;
        Ok(mm.write_to_image(&mut self.image))
    }

    /// Read MIDI Input Handling (3 ports + SysEx Thru), or null if no Slot 7.
    #[wasm_bindgen(js_name = inputHandling)]
    pub fn input_handling(&self) -> Result<JsValue, JsError> {
        match options::InputHandling::from_image(&self.image) {
            Some(ih) => to_js(&ih),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write MIDI Input Handling (mirroring bit 0 from bit 1 per `C:0x13754`).
    #[wasm_bindgen(js_name = setInputHandling)]
    pub fn set_input_handling(&mut self, ih: JsValue) -> Result<bool, JsError> {
        let ih: options::InputHandling = from_js(ih)?;
        self.song = None;
        Ok(ih.write_to_image(&mut self.image))
    }

    /// Read Soft Link event filter & SysEx Thru (`hdr 0x05C..0x05F`, `C:0x3c8a2`).
    #[wasm_bindgen(js_name = softLink)]
    pub fn soft_link(&self) -> Result<JsValue, JsError> {
        to_js(&options::read_soft_link(&self.image))
    }

    /// Write Soft Link event filter & SysEx Thru (`hdr 0x05D bit 0`, `0x05E`).
    #[wasm_bindgen(js_name = setSoftLink)]
    pub fn set_soft_link(&mut self, settings: JsValue) -> Result<(), JsError> {
        let s: options::SoftLinkSettings = from_js(settings)?;
        self.song = None;
        options::write_soft_link(&mut self.image, s);
        Ok(())
    }

    /// 99-pattern occupancy & Arrange chain grid (`Options -> Pattern Overview`, `C:0x3acf6`).
    #[wasm_bindgen(js_name = patternOverview)]
    pub fn pattern_overview(&self) -> Result<JsValue, JsError> {
        to_js(&view::pattern_overview(&self.image))
    }

    /// Read Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
    #[wasm_bindgen(js_name = syncOffset)]
    pub fn sync_offset(&self) -> Option<u32> {
        tempo::read_sync_offset(&self.image)
    }

    /// Write Sync Offset (`u32` subframes, `Slot 7 +0x1278..+0x127B`).
    #[wasm_bindgen(js_name = setSyncOffset)]
    pub fn set_sync_offset(&mut self, subframes: u32) -> bool {
        let ok = tempo::write_sync_offset(&mut self.image, subframes);
        if ok {
            self.song = None;
        }
        ok
    }

    /// Read song-level Options/Flags (`hdr 0x325, 0x329..0x32F, 0x375` + `slot7 + 0x1282`).
    #[wasm_bindgen(js_name = songFlags)]
    pub fn song_flags(&self) -> Result<JsValue, JsError> {
        to_js(&options::SongFlags::from_image(&self.image))
    }

    /// Write song-level Options/Flags (use `setHiRes1536` to scale song ticks).
    #[wasm_bindgen(js_name = setSongFlags)]
    pub fn set_song_flags(&mut self, flags: JsValue) -> Result<(), JsError> {
        let flags: options::SongFlags = from_js(flags)?;
        self.song = None;
        flags.write_to_image(&mut self.image);
        Ok(())
    }

    /// Read Global Score Parameters (`hdr 0x040, 0x05A..0x05F, 0x376, 0x3E4..0x3EB`).
    #[wasm_bindgen(js_name = globalScoreParams)]
    pub fn global_score_params(&self) -> Result<JsValue, JsError> {
        to_js(&options::GlobalScoreParams::from_image(&self.image))
    }

    /// Write Global Score Parameters.
    #[wasm_bindgen(js_name = setGlobalScoreParams)]
    pub fn set_global_score_params(&mut self, params: JsValue) -> Result<(), JsError> {
        let params: options::GlobalScoreParams = from_js(params)?;
        self.song = None;
        params.write_to_image(&mut self.image);
        Ok(())
    }

    /// Read Track Display/Score Parameters (`trk_hdr + 0x0B, +0x1F..=0x2B`).
    #[wasm_bindgen(js_name = trackDisplayParams)]
    pub fn track_display_params(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        match self.image.track(slot) {
            Some(t) => to_js(&options::TrackDisplayParams::from_track(t)),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write Track Display/Score Parameters (enforcing `0x78->0x70` voice & `-96..=96` transpose clamps).
    #[wasm_bindgen(js_name = setTrackDisplayParams)]
    pub fn set_track_display_params(
        &mut self,
        pattern: u16,
        track: u16,
        params: JsValue,
    ) -> Result<bool, JsError> {
        let params: options::TrackDisplayParams = from_js(params)?;
        let slot = self.slot(pattern, track)?;
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(false);
        };
        params.write_to_track(t);
        self.song = None;
        Ok(true)
    }

    /// Read 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
    #[wasm_bindgen(js_name = arrangeTransposeDisabledMask)]
    pub fn arrange_transpose_disabled_mask(&self, port: u8) -> u16 {
        options::arrange_transpose_disabled_mask(&self.image, port)
    }

    /// Write 16-bit Disable Arrange Transpose channel mask for MIDI `port` (`0..=5` = A..F).
    #[wasm_bindgen(js_name = setArrangeTransposeDisabledMask)]
    pub fn set_arrange_transpose_disabled_mask(&mut self, port: u8, mask: u16) {
        self.song = None;
        options::set_arrange_transpose_disabled_mask(&mut self.image, port, mask);
    }

    /// Set `.SON` header `0x324` (`ARRANGE` switch: ON vs Pattern mode).
    #[wasm_bindgen(js_name = setArrangeMode)]
    pub fn set_arrange_mode(&mut self, enabled: bool) {
        self.image.params[0x324] = enabled as u8;
        self.song = None;
    }

    /// Convert the entire song between `1/768` and `1/1536` resolution (`C:0x159ba`).
    /// Returns false if enabling was aborted due to event position overflow (`>= 0x7FFFD`).
    #[wasm_bindgen(js_name = setHiRes1536)]
    pub fn set_hi_res_1536(&mut self, enable: bool) -> bool {
        let ok = options::set_hi_res_1536(&mut self.image, enable);
        if ok {
            self.buffer.clear();
            self.song = None;
        }
        ok
    }

    /// Read SMPTE frame rate code from Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
    #[wasm_bindgen(js_name = smpteFps)]
    pub fn smpte_fps(&self) -> u8 {
        options::SmpteFps::from_image(&self.image) as u8
    }

    /// Write SMPTE frame rate code to Slot 5 (`0=24`, `1=25`, `2=30-drop`, `3=30`).
    #[wasm_bindgen(js_name = setSmpteFps)]
    pub fn set_smpte_fps(&mut self, code: u8) -> Result<bool, JsError> {
        if code > 3 {
            return Err(err("unknown SMPTE fps code"));
        }
        let ok = options::SmpteFps::from_code(code).write_to_image(&mut self.image);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Fittime Mode 1 (`C:0x2c83c`): recompute `endTick` from `startTick`, `smpteSubframes`, `tempo10000`.
    #[wasm_bindgen(js_name = fittimeComputeEndTick)]
    pub fn fittime_compute_end_tick(&self, state: JsValue, code: Option<u8>) -> Result<JsValue, JsError> {
        let mut st: options::FittimeState = from_js(state)?;
        let fps = code.map(options::SmpteFps::from_code)
            .unwrap_or_else(|| options::SmpteFps::from_image(&self.image));
        let hi_res = options::SongFlags::from_image(&self.image).hi_res_1536;
        st.compute_end_tick(fps, hi_res);
        to_js(&st)
    }

    /// Fittime Mode 2 (`C:0x2c892`): recompute `tempo10000` into `[250000, 2500000]`.
    #[wasm_bindgen(js_name = fittimeComputeTempo)]
    pub fn fittime_compute_tempo(
        &self,
        state: JsValue,
        edited_smpte: bool,
        code: Option<u8>,
    ) -> Result<JsValue, JsError> {
        let mut st: options::FittimeState = from_js(state)?;
        let fps = code.map(options::SmpteFps::from_code)
            .unwrap_or_else(|| options::SmpteFps::from_image(&self.image));
        let hi_res = options::SongFlags::from_image(&self.image).hi_res_1536;
        let bar = self.image.ticks_per_bar() as i32;
        st.compute_tempo(fps, hi_res, bar, edited_smpte);
        to_js(&st)
    }

    /// Fittime Commit `obj 0x0B` (`C:0x2c9f2`): insert `P_USER 1` tempo event and advance `[startTick, endTick]`.
    #[wasm_bindgen(js_name = fittimeInsertTempoEvent)]
    pub fn fittime_insert_tempo_event(
        &mut self,
        state: JsValue,
        pattern: u16,
        track: u16,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let mut st: options::FittimeState = from_js(state)?;
        let editable = self.image.block_index(slot).is_none() || edit::source_slot(&self.image,slot)==Some(slot);
        if !editable || !(250_000..=2_500_000).contains(&st.tempo_10000)
            || st.start_tick < -(TICK_ORIGIN as i32) || st.start_tick > (record::MAX_EVENT_TICK-TICK_ORIGIN) as i32
            || st.end_tick <= st.start_tick {
            return Ok(JsValue::NULL);
        }
        if edit::with_optional_track(&mut self.image, slot, |img, dest| st.insert_tempo_event(img,dest).then_some(())).is_some() {
            self.song = None;
            to_js(&st)
        } else {
            Ok(JsValue::NULL)
        }
    }

    /// Fittime Commit `obj 0x0C` (`C:0x2caca`): write `tempo10000` to `hdr 0x3F0`.
    #[wasm_bindgen(js_name = fittimeSetSongTempo)]
    pub fn fittime_set_song_tempo(&mut self, state: JsValue) -> Result<(), JsError> {
        let st: options::FittimeState = from_js(state)?;
        self.song = None;
        st.set_song_tempo(&mut self.image);
        Ok(())
    }

    // ── Loop 7: Locate Chasing, Cycle, Real-Time Recording, Live Thru & Step Input ──

    /// Exact Notator SL 3.21 Locate Chasing (`N:0x16e7c`, `N:0x16c64`, `N:0x19214`).
    #[wasm_bindgen(js_name = locateChase)]
    pub fn locate_chase(
        &self,
        target_view_tick: f64,
        arrange_mode: bool,
        active_pattern: u8,
        silent: bool,
    ) -> Result<JsValue, JsError> {
        let target = self.raw_time(target_view_tick);
        let res = play::locate_chase_raw(&self.image, target, arrange_mode, active_pattern, silent);
        to_js(&res)
    }

    /// Signed view positions can include half ticks and count-in pickups.
    fn raw_time(&self, view_tick: f64) -> u32 {
        let scale = f64::from(self.image.ticks_per_quarter() / 192);
        (f64::from(TICK_ORIGIN) + (view_tick * scale).round())
            .clamp(0., f64::from(record::MAX_EVENT_TICK)) as u32
    }

    fn view_time(&self, position: u32) -> f64 {
        (f64::from(position) - f64::from(TICK_ORIGIN)) / f64::from(self.image.ticks_per_quarter() / 192)
    }

    /// Last event and live clock at the timer limit for recorded interrupt inputs.
    #[wasm_bindgen(js_name = interruptEnding)]
    pub fn interrupt_ending(&self, schedule: JsValue) -> Result<JsValue, JsError> {
        to_js(&play::interrupt_ending(&self.image, &from_js(schedule)?).map_err(err)?)
    }

    /// Atari interrupt timing for a pair of displayed locators in file ticks.
    #[wasm_bindgen(js_name = cycleTiming)]
    pub fn cycle_timing(&self, left: u32, right: u32) -> Result<JsValue, JsError> {
        to_js(&play::cycle_timing(&self.image, left, right))
    }

    /// Probe the displayed right locator. Its stored value is earlier by
    /// the pre-roll and one file tick. Return the displayed left or -1.
    #[wasm_bindgen(js_name = cycleWrapsAt)]
    pub fn cycle_wraps_at(&self, current_view_tick: f64) -> f64 {
        let pre = 0x10 * (self.image.ticks_per_quarter() / 192);
        let raw = self.raw_time(current_view_tick).saturating_sub(pre + 1);
        match play::cycle_wraps_at(&self.image, raw) {
            Some(left) => self.view_time(left.saturating_add(pre)),
            None => -1.,
        }
    }

    /// Transport start tick in view ticks with optional Count-In (`C:0x17ad4`).
    #[wasm_bindgen(js_name = recordStartTick)]
    pub fn record_start_tick(
        &self,
        use_count_in: bool,
        arrange_mode: bool,
        current_view_tick: f64,
    ) -> f64 {
        let cur_raw = self.raw_time(current_view_tick);
        self.view_time(record::record_start_tick(&self.image, use_count_in, arrange_mode, cur_raw))
    }

    /// Start a real-time recording session (`mode`: `"fresh"` | `"overdub"` | `"punch"` | `"tempo"`).
    #[wasm_bindgen(js_name = recordStart)]
    pub fn record_start(
        &mut self,
        mode: &str,
        pattern: u16,
        track: u16,
        channelize: bool,
        arrange_transpose: i8,
        quantize_mode: Option<u8>,
    ) -> Result<(), JsError> {
        let timing = crate::quantize::QuantizeMode::from_index(quantize_mode.unwrap_or(1))
            .ok_or_else(|| err("unknown recording quantize mode"))?;
        let rec_mode = match mode {
            "fresh" | "replace" => record::RecordMode::FreshOrReplace,
            "overdub" | "merge" => record::RecordMode::Overdub,
            "punch" | "punchReplace" => record::RecordMode::PunchReplace,
            "tempo" | "tempoTrack" => record::RecordMode::TempoTrack,
            _ => return Err(err("unknown record mode")),
        };
        let slot = if rec_mode == record::RecordMode::TempoTrack {
            SLOT_REF
        } else {
            self.slot(pattern, track)?
        };
        let mut thru = record::LiveThruProcessor::from_image_and_track(&self.image, slot);
        thru.channelize = channelize;
        thru.arrange_transpose = arrange_transpose;
        self.buffer.clear();
        self.thru_proc = Some(thru);
        if self.rec_session.is_some() { self.song = None; }
        let mut session = record::RecordSession::start(&self.image, rec_mode, slot);
        session.quantize_mode = timing;
        self.rec_session = Some(session);
        Ok(())
    }

    /// The operator may change the Functions setting during a live take.
    #[wasm_bindgen(js_name = recordQuantizeMode)]
    pub fn record_quantize_mode(&mut self, mode: u8) -> Result<(), JsError> {
        let timing = crate::quantize::QuantizeMode::from_index(mode)
            .ok_or_else(|| err("unknown recording quantize mode"))?;
        if let Some(take) = &mut self.rec_session {
            take.quantize_mode = timing;
        }
        Ok(())
    }

    /// Pinned web editor. Its timeline is already relative to the target
    /// track, even when recording on a continuation row or an upbeat.
    #[wasm_bindgen(js_name = recordInPattern)]
    pub fn record_in_pattern(
        &mut self,
        cycle: bool,
        left: f64,
        release: f64,
        transpose: i8,
    ) -> Result<(), JsError> {
        let left = self.raw_time(left);
        let release = self.raw_time(release);
        let Some(sess) = &mut self.rec_session else {
            return Err(err("no active recording session"));
        };
        sess.edit_in_pattern(cycle, left, release, transpose);
        if let Some(thru) = &mut self.thru_proc {
            thru.arrange_transpose = transpose;
        }
        Ok(())
    }

    /// For a single offline comparison boundary. The player never sets this clock.
    #[wasm_bindgen(js_name = recordAtariBoundaryClock)]
    pub fn record_atari_boundary_clock(&mut self, ticks: &[f64], before_poll: bool) -> Result<(), JsError> {
        if ticks.len() > 128 || ticks.iter().any(|v| !v.is_finite()) {
            return Err(err("Expected at most 128 finite release times."));
        }
        let raw: Vec<_> = ticks.iter().map(|&v| self.raw_time(v)).collect();
        let take = self.rec_session.as_mut().ok_or_else(|| err("Start a take first."))?;
        take.atari_boundary_clock(&raw, before_poll);
        Ok(())
    }

    /// Ingest a live MIDI message during recording (timestamp in signed view ticks relative to Bar 1,
    /// allowing negative Count-In / Bar-1 anticipation ticks!).
    #[wasm_bindgen(js_name = recordIngestMidi)]
    pub fn record_ingest_midi(
        &mut self,
        input_port: u8,
        view_tick: f64,
        bytes: &[u8],
    ) -> Result<JsValue, JsError> {
        let raw_tick = self.raw_time(view_tick);
        let msg = record::IncomingMidi {
            input_port,
            tick: raw_tick,
            bytes: bytes.to_vec(),
        };
        let (Some(sess), Some(thru)) = (&mut self.rec_session, &mut self.thru_proc) else {
            return Err(err("no active recording session"));
        };
        thru.live_latch = self.live_latch;
        let res = sess.ingest_midi(&msg, thru);
        self.live_latch = thru.live_latch;
        to_js(&res)
    }

    #[wasm_bindgen(js_name = recordTempo)]
    pub fn record_tempo(&mut self, view_tick: f64, bpm: f64) -> bool {
        let tick = self.raw_time(view_tick);
        self.rec_session.as_mut().is_some_and(|s| {
            bpm.is_finite() && s.capture_tempo(tick, (bpm * 10000.).round() as u32)
        })
    }

    #[wasm_bindgen(js_name = recordTrigger)]
    pub fn record_trigger(&mut self, view_tick: f64) -> bool {
        let at = self.raw_time(view_tick);
        let Some(cfg) = tempo::read_tempo_interpreter(&self.image) else {return false};
        self.rec_session.as_mut().is_some_and(|s| s.capture_trigger(at, &cfg))
    }

    #[wasm_bindgen(js_name = recordGroupRecall)]
    pub fn record_group_recall(&mut self, view_tick: f64, key: usize, index: usize, revision: &str) -> Result<u16, JsError> {
        let tick = self.raw_time(view_tick);
        let take = self.rec_session.as_mut().ok_or_else(|| err("Start a take first."))?;
        let changed = take.recall_mute_group(&self.image, tick, key, index, revision).map_err(err)?;
        if let Some(song) = &mut self.song { take.monitor_mute_groups(song); }
        Ok(changed)
    }

    #[wasm_bindgen(js_name = recordMuteGroup)]
    pub fn record_mute_group(&mut self, view_tick: f64, before: u16, after: u16) -> u16 {
        let tick = self.raw_time(view_tick);
        self.rec_session.as_mut().map_or(0, |s| s.capture_mute_group(tick, before, after))
    }

    #[wasm_bindgen(js_name = recordMute)]
    pub fn record_mute(&mut self, view_tick: f64, target_slot: u16, muted: bool) -> bool {
        let tick = self.raw_time(view_tick);
        self.rec_session.as_mut().is_some_and(|s| s.capture_mute(tick, target_slot, muted))
    }

    /// Notify active recording session of target-track playback notes (`N:0x19ffc`) for punch-in clipping.
    #[wasm_bindgen(js_name = recordNotePlayback)]
    pub fn record_note_playback(&mut self, is_on: bool, pitch: u8, ch: u8) {
        if let Some(sess) = &mut self.rec_session {
            sess.note_playback_state(is_on, pitch, ch);
        }
    }

    /// Trigger manual or Autodrop Punch-In (`N:0x145ca(1)`). Returns MIDI NoteOffs to send.
    #[wasm_bindgen(js_name = recordPunchIn)]
    pub fn record_punch_in(&mut self, view_tick: f64) -> Result<JsValue, JsError> {
        let raw_tick = self.raw_time(view_tick);
        let Some(sess) = &mut self.rec_session else {
            return Err(err("no active recording session"));
        };
        let offs = sess.on_punch_in(raw_tick);
        to_js(&offs)
    }

    /// Trigger manual or Autodrop Punch-Out (`N:0x145ca(0)`). Returns MIDI NoteOffs to send.
    #[wasm_bindgen(js_name = recordPunchOut)]
    pub fn record_punch_out(&mut self, view_tick: f64) -> Result<JsValue, JsError> {
        let raw_tick = self.raw_time(view_tick);
        let Some(sess) = &mut self.rec_session else {
            return Err(err("no active recording session"));
        };
        let offs = sess.on_punch_out(raw_tick);
        to_js(&offs)
    }

    #[wasm_bindgen(js_name = recordCycleReplace)]
    pub fn record_cycle_replace(&mut self, replace: bool) {
        if let Some(s) = &mut self.rec_session {
            s.cycle_replace = replace;
        }
    }

    #[wasm_bindgen(js_name = recordThinEvents)]
    pub fn record_thin_events(&mut self, enabled: bool) {
        if let Some(take) = &mut self.rec_session {
            take.thin_events = enabled;
        }
    }

    /// Enable/disable `Flags -> No Push near 1` (`0x1DDD..=0x1DFF -> 0x1E00`) on the active take.
    #[wasm_bindgen(js_name = recordSetNoPushNear1)]
    pub fn record_set_no_push_near1(&mut self, enabled: bool) {
        if let Some(take) = &mut self.rec_session {
            take.bar1_snap_enabled = enabled;
        }
    }

    /// Enable/disable `Flags -> No Push near 1` on buffer recovery (`Shift+Return`).
    #[wasm_bindgen(js_name = bufferSetNoPushNear1)]
    pub fn buffer_set_no_push_near1(&mut self, enabled: bool) {
        self.buffer.bar1_snap_disabled = !enabled;
    }

    /// Low nibble is zero-based layer, upper sixteen bits are the mask.
    /// This query runs on input and must not allocate a new object per byte.
    #[wasm_bindgen(js_name = recordLayerState)]
    pub fn record_layer_state(&self) -> i32 {
        self.rec_session.as_ref().and_then(|s| s.cycle_layers())
            .map_or(-1, |(index, mask)| (i32::from(mask) << 4) | i32::from(index))
    }

    #[wasm_bindgen(js_name = recordDeleteLayer)]
    pub fn record_delete_layer(&mut self, layer: Option<u8>) -> Result<JsValue, JsError> {
        let offs = self.rec_session.as_mut().and_then(|s| s.delete_layer(layer))
            .ok_or_else(|| err("This recording does not have numbered layers."))?;
        to_js(&offs)
    }

    /// Audition the temporary take only. Positions are local to the
    /// selected track, and output times are relative to the requested start.
    #[wasm_bindgen(js_name = recordPreview)]
    pub fn record_preview(&self, from: f64, through: f64) -> Result<JsValue, JsError> {
        let track = self.rec_session.as_ref().and_then(|session| {
            session.preview(&self.image, self.raw_time(from), self.raw_time(through))
        });
        to_js(&track)
    }

    /// Sample the visible position independently from the scheduling window.
    #[wasm_bindgen(js_name = recordObservePosition)]
    pub fn record_observe_position(&mut self, view_tick: f64) -> u8 {
        if !view_tick.is_finite() { return 0; }
        let tick = self.raw_time(view_tick);
        self.rec_session.as_mut()
            .map_or(0, |s| s.observe_position(&mut self.image, tick) as u8)
    }

    /// Handle Cycle wrap during recording (`N:0x15ee2`).
    /// Returns `{ rewindViewTick, noteOffs }`.
    #[wasm_bindgen(js_name = recordCycleWrap)]
    pub fn record_cycle_wrap(&mut self) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct CycleWrapOut {
            rewind_view_tick: f64,
            note_offs: Vec<record::ThruOutput>,
        }
        let Some(sess) = &mut self.rec_session else {
            return Err(err("no active recording session"));
        };
        let (rewind_raw, note_offs) = sess.on_cycle_wrap(&self.image);
        let rewind_view_tick = self.view_time(rewind_raw);
        to_js(&CycleWrapOut {
            rewind_view_tick,
            note_offs,
        })
    }

    /// Commit active recording session into the `.SON` image (`C:0x2d672` + `C:0x3062e`).
    #[wasm_bindgen(js_name = recordCommit)]
    pub fn record_commit(&mut self) -> Result<JsValue, JsError> {
        let Some(sess) = self.rec_session.take() else {
            return Err(err("no active recording session"));
        };
        self.thru_proc = None;
        let res = sess.commit(&mut self.image);
        self.song = None;
        to_js(&res)
    }

    /// Cancel an active recording session without mutating the song.
    #[wasm_bindgen(js_name = recordCancel)]
    pub fn record_cancel(&mut self) {
        if self.rec_session.take().is_some() { self.song = None; }
        self.thru_proc = None;
    }

    #[wasm_bindgen(js_name = bufferSize)]
    pub fn buffer_size(&self) -> usize { self.buffer.len() }

    #[wasm_bindgen(js_name = bufferTruncated)]
    pub fn buffer_truncated(&self) -> bool { self.buffer.truncated() }

    #[wasm_bindgen(js_name = bufferPacketCount)]
    pub fn buffer_packet_count(&self) -> usize { self.buffer.packet_count() }

    #[wasm_bindgen(js_name = bufferIncludeSysEx)]
    pub fn buffer_include_sysex(&mut self, enabled: bool) {
        self.buffer.include_sysex(enabled);
    }

    #[wasm_bindgen(js_name = bufferClear)]
    pub fn buffer_clear(&mut self) { self.buffer.clear(); }

    fn buffer_available(&self) -> bool {
        self.rec_session.is_none() && !self.step_input.as_ref().is_some_and(|st| st.active)
    }

    #[wasm_bindgen(js_name = bufferRecover)]
    pub fn buffer_recover(
        &mut self, pattern: u16, track: u16, release: f64, upper: bool, thin: Option<bool>,
    ) -> Result<JsValue, JsError> {
        if !self.buffer_available() || !release.is_finite() {
            return Err(err("Recovery needs ordinary playback without Record or Step Input."));
        }
        let slot = self.slot(pattern, track)?;
        let tick = self.raw_time(release);
        self.buffer.thin_events = thin.unwrap_or(false);
        let take = self.buffer.recover_on_bank(&mut self.image, slot, tick, upper).map_err(err)?;
        self.song = None;
        to_js(&take)
    }

    /// Process live MIDI input through Notator's Input Filter & MIDI Thru (`N:0x149dc`)
    /// for monitoring while stopped or playing.
    #[wasm_bindgen(js_name = thruProcessMidi)]
    pub fn thru_process_midi(
        &mut self,
        pattern: u16,
        track: u16,
        input_port: u8,
        bytes: &[u8],
        arrange_transpose: i8,
        buffer_tick: Option<f64>,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let mut proc = record::LiveThruProcessor::from_image_and_track(&self.image, slot);
        proc.arrange_transpose = arrange_transpose;
        let at = buffer_tick.filter(|t| t.is_finite() && self.buffer_available());
        let msg = record::IncomingMidi {
            input_port,
            tick: at.map_or(TICK_ORIGIN, |tick| self.raw_time(tick)),
            bytes: bytes.to_vec(),
        };
        proc.live_latch = self.live_latch;
        let result = if at.is_some() {
            self.buffer.monitor(&msg, &mut proc)
        } else {
            proc.process_group(&msg).1
        };
        self.live_latch = proc.live_latch;
        to_js(&result)
    }

    /// Pin a step session to a reviewed source without changing the document.
    #[wasm_bindgen(js_name = stepInputArm)]
    pub fn step_input_arm(
        &mut self, pattern: u16, track: u16, file_tick: i32, revision: &str,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let mut st = record::StepInputState::from_image(&self.image);
        st.arm(&self.image, slot, file_tick, revision).map_err(err)?;
        st.set_step_duration(96, 100);
        self.buffer.clear();
        self.step_input = Some(st);
        self.step_input_state()
    }

    /// Project into an unsaved editor draft. No document mutation.
    #[wasm_bindgen(js_name = stepInputProject)]
    pub fn step_input_project(&mut self, status: u8, velocity: u8) -> Result<JsValue, JsError> {
        let st = self.step_input.as_mut().ok_or_else(|| err("Start Step Input first."))?;
        let pos = st.project(status, velocity).map_err(err)?.map(|(start, end)| {
            (start as i32 - TICK_ORIGIN as i32, end as i32 - TICK_ORIGIN as i32)
        });
        to_js(&pos)
    }

    /// Initialize / configure Step-Time Input (`C:0x1d256`).
    #[wasm_bindgen(js_name = stepInputConfigure)]
    pub fn step_input_configure(
        &mut self,
        active: bool,
        nominal_view_ticks: u32,
        gate_percent: u8,
        cursor_view_tick: i32,
    ) -> Result<JsValue, JsError> {
        if active {
            self.buffer.clear();
        }
        if !active || cursor_view_tick >= 0 {
            self.step_input = None;
        }
        let st = self.step_input.get_or_insert_with(|| record::StepInputState::from_image(&self.image));
        st.active = active;
        if nominal_view_ticks > 0 {
            st.set_step_duration(nominal_view_ticks, gate_percent);
        }
        if cursor_view_tick >= 0 {
            st.cursor_tick = view::to_raw_position(&self.image, cursor_view_tick as u32);
            st.suppress_next_advance = true;
            st.pending_rest_ticks = 0;
            st.held_chord_count = 0;
        }
        to_js(&JsStepInput::from_state(&self.image, st))
    }

    /// Step-Time Input `TAB` rest (`C:0x207fe`): returns the cursor in view ticks.
    #[wasm_bindgen(js_name = stepInputInsertRest)]
    pub fn step_input_insert_rest(&mut self) -> u32 {
        let st = self
            .step_input
            .get_or_insert_with(|| record::StepInputState::from_image(&self.image));
        st.insert_rest();
        JsStepInput::from_state(&self.image, st).cursor_tick
    }

    /// Feed a MIDI NoteOn / NoteOff to Step-Time Input (`C:0x1d32c`, `C:0x1fc0e`).
    /// Returns the cursor in view ticks, advancing on NoteOff.
    #[wasm_bindgen(js_name = stepInputMidi)]
    pub fn step_input_midi(
        &mut self,
        pattern: u16,
        track: u16,
        status: u8,
        data1: u8,
        data2: u8,
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let st = self
            .step_input
            .get_or_insert_with(|| record::StepInputState::from_image(&self.image));
        if st.insert(&mut self.image, slot, status, data1, data2).map_err(err)?.is_some() {
            self.song = None;
        }
        Ok(JsStepInput::from_state(&self.image, st).cursor_tick as i32)
    }

    /// Current Step-Time Input state snapshot.
    #[wasm_bindgen(js_name = stepInputState)]
    pub fn step_input_state(&mut self) -> Result<JsValue, JsError> {
        let st = self
            .step_input
            .get_or_insert_with(|| record::StepInputState::from_image(&self.image));
        to_js(&JsStepInput::from_state(&self.image, st))
    }

    // ── Loop 8: Tempo / Reference Track (`Slot 5`), `.REF`, Tempo Ops & Tap Tempo ──

    /// Read Slot 5 Reference Track (`{ header, events }`), or `null` if unallocated.
    #[wasm_bindgen(js_name = refTrack)]
    pub fn ref_track(&self) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsRefTrack {
            header: tempo::RefTrackHeader,
            events: Vec<tempo::TempoEvent>,
        }
        match tempo::read_ref_track(&self.image) {
            Some((header, events)) => to_js(&JsRefTrack { header, events }),
            None => Ok(JsValue::NULL),
        }
    }

    /// Save Slot 5 Reference Track to raw `.REF` bytes (`C:0x18ca2`).
    #[wasm_bindgen(js_name = saveRef)]
    pub fn save_ref(&self) -> Result<Vec<u8>, JsError> {
        tempo::save_ref(&self.image).map_err(|e| err(&e.to_string()))
    }

    /// Load raw `.REF` bytes into Slot 5 (`C:0x18c86`, saves old Slot 5 to Undo).
    #[wasm_bindgen(js_name = loadRef)]
    pub fn load_ref(&mut self, bytes: &[u8]) -> Result<JsValue, JsError> {
        let hdr = tempo::load_ref(&mut self.image, bytes).map_err(|e| err(&e.to_string()))?;
        self.song = None;
        to_js(&hdr)
    }

    /// Create Fixed-Tempo Reference Track in Slot 5 (`C:0x3ce14(copy=0)`).
    #[wasm_bindgen(js_name = createFixedRef)]
    pub fn create_fixed_ref(
        &mut self,
        start_view_tick: f64,
        end_view_tick: f64,
        tempo_10000: u32,
        start_smpte: u32,
        fps_code: u8,
    ) -> usize {
        let start_raw = self.raw_time(start_view_tick);
        let end_raw = self.raw_time(end_view_tick);
        let fps = options::SmpteFps::from_code(fps_code);
        let n = tempo::create_fixed_ref(&mut self.image, start_raw, end_raw, tempo_10000, start_smpte, fps);
        self.song = None;
        n
    }

    /// Copy `P_USER 1` tempo events from `(pattern, track)` into Slot 5 (`C:0x3ce14(copy!=0)`).
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(js_name = copyTrackTempoToRef)]
    pub fn copy_track_tempo_to_ref(
        &mut self,
        pattern: u16,
        track: u16,
        start_view_tick: f64,
        end_view_tick: f64,
        initial_tempo_10000: u32,
        start_smpte: u32,
        fps_code: u8,
    ) -> Result<usize, JsError> {
        let slot = self.slot(pattern, track)?;
        let start_raw = self.raw_time(start_view_tick);
        let end_raw = self.raw_time(end_view_tick);
        let fps = options::SmpteFps::from_code(fps_code);
        let n = tempo::copy_track_tempo_to_ref(
            &mut self.image,
            slot,
            start_raw,
            end_raw,
            initial_tempo_10000,
            start_smpte,
            fps,
        );
        self.song = None;
        Ok(n)
    }

    /// Shift Slot 5 SMPTE anchors in-place by signed `deltaSubframes` (`C:0x2c382`).
    #[wasm_bindgen(js_name = shiftRefSmpte)]
    pub fn shift_ref_smpte(&mut self, delta_subframes: i32) -> bool {
        let ok = edit::with_track_undo(&mut self.image, SLOT_REF, |img,_|
            tempo::shift_ref_smpte(img,delta_subframes).then_some(())).is_some();
        if ok {
            self.song = None;
        }
        ok
    }

    /// Shift Slot 5 event ticks in-place by signed `deltaViewTicks` (`N:0x1582c`).
    #[wasm_bindgen(js_name = shiftRefTicks)]
    pub fn shift_ref_ticks(&mut self, delta_view_ticks: f64) -> bool {
        let sc = (self.image.ticks_per_quarter() / 192).max(1) as i32;
        let delta = (delta_view_ticks * f64::from(sc)).round() as i32;
        let ok = edit::with_track_undo(&mut self.image, SLOT_REF, |img,_|
            tempo::shift_ref_ticks(img, delta).then_some(())).is_some();
        if ok {
            self.song = None;
        }
        ok
    }

    /// Delete Slot 5 to `SLOT_UNDO` (`N:0x1505c`).
    #[wasm_bindgen(js_name = deleteRefTrack)]
    pub fn delete_ref_track(&mut self) -> bool {
        let ok = tempo::delete_ref_track(&mut self.image);
        if ok {
            self.song = None;
        }
        ok
    }

    /// Smooth, thin jitter, recalculate BPM100, and resample Slot 5 (`C:0x3d0a6`).
    #[wasm_bindgen(js_name = smoothAndRebuildRef)]
    pub fn smooth_and_rebuild_ref(&mut self) -> i32 {
        match tempo::smooth_and_rebuild_ref(&mut self.image) {
            Some(thinned) => {
                self.song = None;
                thinned as i32
            }
            None => -1,
        }
    }

    /// Convert view tick -> SMPTE subframes via Slot 5 (`C:0x39b48`), or `-1` if unavailable.
    #[wasm_bindgen(js_name = tickToSmpte)]
    pub fn tick_to_smpte(&mut self, view_tick: f64) -> i32 {
        let raw = self.raw_time(view_tick);
        let sf = if let Some(r) = &self.song().reference {
            r.at_tick(raw)
        } else {
            tempo::tick_to_smpte(&self.image, raw)
        };
        sf.map(|v| v as i32).unwrap_or(-1)
    }

    /// Convert SMPTE subframes -> view tick via Slot 5, retaining half ticks.
    #[wasm_bindgen(js_name = smpteToTick)]
    pub fn smpte_to_tick(&self, smpte_subframes: u32, snap_to_frame: bool) -> f64 {
        self.reference_tick(smpte_subframes, snap_to_frame).unwrap_or(-1.)
    }

    /// Distinguish a valid pickup at tick -1 from a missing lookup.
    #[wasm_bindgen(js_name = referenceTick)]
    pub fn reference_tick(&self, smpte_subframes: u32, snap_to_frame: bool) -> Option<f64> {
        tempo::smpte_to_tick(&self.image, smpte_subframes, snap_to_frame)
            .map(|raw| self.view_time(raw))
    }

    #[wasm_bindgen(js_name = clearMtc)]
    pub fn clear_mtc(&mut self) { self.mtc.clear(); }

    /// Complete frames received from the selected sync interface.
    /// Only issue a playback window if the reference is monotone and
    /// matches the incoming standard. Full Frame and reverse are locates.
    #[wasm_bindgen(js_name = readMtc)]
    pub fn read_mtc(&mut self, bytes: &[u8], timestamp_ms: f64) -> Result<JsValue, JsError> {
        let Some(p) = self.mtc.feed(bytes, timestamp_ms) else {
            return Ok(JsValue::NULL);
        };
        to_js(&self.timecode_reading(p, None, 1.))
    }

    #[wasm_bindgen(js_name = clearLtc)]
    pub fn clear_ltc(&mut self) { self.ltc.clear(); }

    #[wasm_bindgen(js_name = readLtcEdges)]
    pub fn read_ltc_edges(&mut self, edges: &[u32], rate: u32) -> Result<JsValue, JsError> {
        let fps = self.song().reference.as_ref().map(|r| r.fps)
            .unwrap_or_else(|| options::SmpteFps::from_image(&self.image));
        let mut packets = Vec::new();
        for &edge in edges {
            if let Some(r) = self.ltc.edge(fps, rate, edge) {
                packets.push(self.timecode_reading(r.position, Some(r.edge), r.speed));
            }
        }
        to_js(&packets)
    }

    fn timecode_reading(&mut self, p: timecode::Position, edge: Option<u32>, speed: f64) -> Reading {
        let step = if edge.is_some() { 1 } else { 2 };
        let reference = self.song().reference.as_ref();
        let mut window = reference.and_then(|r| r.locate_span(p, step));
        if let Some(w) = window.as_mut() {
            w.bpm *= speed;
            w.delay /= speed;
            w.seconds /= speed;
            w.end_phase /= speed;
        }
        let issue = match reference {
            None => Some("reference"),
            Some(r) if r.fps != p.fps => Some("rate"),
            Some(_) if window.is_none() => Some("range"),
            _ => None,
        };
        Reading { fps_code: p.fps as u8, frame:p.frame, direction:p.direction, step, edge, speed, window, issue }
    }

    #[wasm_bindgen(js_name = hasTimecode)]
    pub fn has_timecode(&mut self) -> bool { self.song().reference.is_some() }

    /// Locate within Slot 5 Reference track at `(fpsCode, frame, direction)` (`timecode::Reference::locate`).
    #[wasm_bindgen(js_name = timecodeLocate)]
    pub fn timecode_locate(&mut self, fps_code: u8, frame: u32, direction: i8) -> Result<JsValue, JsError> {
        let pos = timecode::Position {
            fps: options::SmpteFps::from_code(fps_code),
            frame,
            direction,
        };
        match self.song().reference.as_ref().and_then(|r| r.locate(pos)) {
            Some(w) => to_js(&w),
            None => Ok(JsValue::NULL),
        }
    }

    /// Commit captured Unitor Learn Mode (`"smpteTap" | "smpteMidi" | "smpteIntern"`)
    /// anchors into Slot 5 (`N:0x18510`, `C:0x2d672 -> C:0x3d0a6`).
    #[wasm_bindgen(js_name = commitUnitorLearn)]
    pub fn commit_unitor_learn(
        &mut self,
        mode: JsValue,
        fps_code: u8,
        anchors: JsValue,
    ) -> Result<usize, JsError> {
        let mode: tempo::UnitorLearnMode = from_js(mode)?;
        let anchors: Vec<tempo::UnitorLearnAnchor> = from_js(anchors)?;
        self.song = None;
        Ok(tempo::commit_unitor_learn(
            &mut self.image,
            mode,
            options::SmpteFps::from_code(fps_code),
            &anchors,
        ))
    }

    /// Read/write `.SON` header `0x008` (`SyncDELAY` in ticks, `-999..=9999`).
    #[wasm_bindgen(js_name = syncDelay)]
    pub fn sync_delay(&self) -> i16 {
        options::read_sync_delay(&self.image)
    }

    #[wasm_bindgen(js_name = setSyncDelay)]
    pub fn set_sync_delay(&mut self, ticks: i16) {
        options::write_sync_delay(&mut self.image, ticks);
        self.song = None;
    }

    /// Transform `P_USER 1` tempo events on a track (or `pattern == 0xFFFF` for Slot 5) (`C:0x33040`).
    #[wasm_bindgen(js_name = transformTempoEvents)]
    pub fn transform_tempo_events(
        &mut self,
        pattern: u16,
        track: u16,
        start_view_tick: f64,
        end_view_tick: f64,
        op: JsValue,
    ) -> Result<usize, JsError> {
        let slot = if pattern == 0xFFFF {
            SLOT_REF
        } else {
            self.slot(pattern, track)?
        };
        let op: tempo::TempoTransformOp = from_js(op)?;
        let s_raw = self.raw_time(start_view_tick);
        let e_raw = self.raw_time(end_view_tick);
        if slot != SLOT_REF && edit::source_slot(&self.image,slot)!=Some(slot) {
            return Ok(0);
        }
        let n = edit::with_track_undo(&mut self.image, slot, |img,slot|
            Some(tempo::transform_tempo_events(img, slot, s_raw, e_raw, op))).unwrap_or(0);
        if n > 0 {
            self.song = None;
        }
        Ok(n)
    }

    /// Read 32-byte Tempo Interpreter config from Slot 7 (`+0x1258`).
    #[wasm_bindgen(js_name = tempoInterpreter)]
    pub fn tempo_interpreter(&self) -> Result<JsValue, JsError> {
        match tempo::read_tempo_interpreter(&self.image) {
            Some(cfg) => to_js(&cfg),
            None => Ok(JsValue::NULL),
        }
    }

    /// Compute the Atari dialog's three dependent parameters together.
    /// The finest step is one file tick, even in 1536 mode.
    #[wasm_bindgen(js_name = tapStepConfig)]
    pub fn tap_step_config(&self, index: u8) -> Result<JsValue, JsError> {
        let mut cfg = tempo::TempoInterpreterConfig::default();
        cfg.apply_step_index(index, self.image.ticks_per_quarter() > 192);
        to_js(&cfg)
    }

    /// The hardware input filter precedes the interrupt-level tap detector.
    /// MIDI remote commands are interpreted later, in the main loop.
    #[wasm_bindgen(js_name = acceptsTempoTap)]
    pub fn accepts_tempo_tap(&self, input_port: u8, status: u8, key: u8, velocity: u8) -> bool {
        if input_port > 2 || key > 127 ||
            options::SongFlags::from_image(&self.image).display_sync_mode != 255
        {
            return false;
        }
        tempo::read_tempo_interpreter(&self.image).is_some_and(|cfg| {
            cfg.tap_step_ticks > 0 && cfg.accepts_tap(status, velocity)
        }) && !options::InputHandling::from_image(&self.image)
            .is_some_and(|i| i.ports[input_port as usize].drops_midi(status, key))
    }

    /// Write 32-byte Tempo Interpreter config to Slot 7 (`+0x1258`).
    #[wasm_bindgen(js_name = setTempoInterpreter)]
    pub fn set_tempo_interpreter(&mut self, cfg: JsValue) -> Result<bool, JsError> {
        let mut c: tempo::TempoInterpreterConfig = from_js(cfg)?;
        if let Some(existing) = tempo::read_tempo_interpreter(&self.image) {
            c.raw = existing.raw;
        }
        let ok = tempo::write_tempo_interpreter(&mut self.image, &c);
        if ok {
            self.tap_state = None;
            self.song = None;
        }
        Ok(ok)
    }

    /// Process one live Tap Tempo tap (`N:0x10d4a..0x10fa4`). `timestampMs` is monotonic ms.
    #[wasm_bindgen(js_name = tapTempo)]
    pub fn tap_tempo(&mut self, timestamp_ms: f64, cur_view_tick: f64, playing: bool) -> Result<JsValue, JsError> {
        let cfg = tempo::read_tempo_interpreter(&self.image)
            .filter(|c| c.tap_step_ticks != 0).unwrap_or_else(|| {
                let mut c = tempo::TempoInterpreterConfig::default();
                c.apply_step_index(0, self.image.ticks_per_quarter() > 192);
                c
            });
        let cur_raw = self.raw_time(cur_view_tick);
        let hi_res = self.image.ticks_per_quarter() > 192;
        let song_bpm100 = (self.image.tempo_bpm() * 100.0).round() as u16;
        let st = self
            .tap_state
            .get_or_insert_with(|| tempo::TempoInterpreterState::new(song_bpm100));
        st.playing = playing;
        let hz_200 = (timestamp_ms.max(0.0) / 5.0).round() as u32;
        let res = st.on_tap(&cfg, hz_200, cur_raw, song_bpm100, hi_res);
        // The caller decides whether to change the global tempo, write a
        // P_USER command in the ongoing take or audition without saving.
        to_js(&res)
    }

    #[wasm_bindgen(js_name = resetAudioTrigger)]
    pub fn reset_audio_trigger(&mut self) { self.triggers = tempo::AudioTriggers::default(); }

    #[wasm_bindgen(js_name = audioTrigger)]
    pub fn audio_trigger(&mut self, ms: f64) -> u8 {
        if !ms.is_finite() || ms < 0. { return 0; }
        let Some(cfg)=tempo::read_tempo_interpreter(&self.image) else {return 0};
        self.triggers.accept(&cfg,
            options::SongFlags::from_image(&self.image).display_sync_mode == 255,
            (ms / 5.).round() as u64 as u32)
    }

    /// Reset Tap Tempo runtime state.
    #[wasm_bindgen(js_name = tapTempoReset)]
    pub fn tap_tempo_reset(&mut self) {
        self.reset_audio_trigger();
        self.tap_state = None;
    }

    // ── Loop 9: Score Page Layout, Fonts, Staff Styles, Single-Note Attrs & Symbol Offsets ──

    /// Read Slot 7 Score Fonts (`+0x2650..+0x27AF`), or `null` if no Slot 7.
    #[wasm_bindgen(js_name = scoreFonts)]
    pub fn score_fonts(&self) -> Result<JsValue, JsError> {
        match score_layout::ScoreFonts::from_image(&self.image) {
            Some(f) => to_js(&f),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write Slot 7 Score Fonts (`+0x2650..+0x27AF`).
    #[wasm_bindgen(js_name = setScoreFonts)]
    pub fn set_score_fonts(&mut self, fonts: JsValue) -> Result<bool, JsError> {
        let f: score_layout::ScoreFonts = from_js(fonts)?;
        let ok = f.write_to_image(&mut self.image);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Read Slot 7 Score Font Styles (`+0x27B0..+0x2825`), or `null` if no Slot 7.
    #[wasm_bindgen(js_name = scoreFontStyles)]
    pub fn score_font_styles(&self) -> Result<JsValue, JsError> {
        match score_layout::ScoreFontStyles::from_image(&self.image) {
            Some(s) => to_js(&s),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write Slot 7 Score Font Styles (`+0x27B0..+0x2825`).
    #[wasm_bindgen(js_name = setScoreFontStyles)]
    pub fn set_score_font_styles(&mut self, styles: JsValue) -> Result<bool, JsError> {
        let mut s: score_layout::ScoreFontStyles = from_js(styles)?;
        if let Some(existing) = score_layout::ScoreFontStyles::from_image(&self.image) {
            if s.reserved == [0u8; 12] {
                s.reserved = existing.reserved;
            }
        }
        let ok = s.write_to_image(&mut self.image);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Read Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
    #[wasm_bindgen(js_name = printPageLayout)]
    pub fn print_page_layout(&self) -> Result<JsValue, JsError> {
        to_js(&score_layout::PrintPageLayout::from_image(&self.image))
    }

    /// Write Score Print / Page Layout (`hdr 0x3E0..0x3F7` + `Slot 6 +0xC8`).
    #[wasm_bindgen(js_name = setPrintPageLayout)]
    pub fn set_print_page_layout(&mut self, layout: JsValue) -> Result<(), JsError> {
        let l: score_layout::PrintPageLayout = from_js(layout)?;
        l.write_to_image(&mut self.image);
        self.song = None;
        Ok(())
    }

    /// Read full Slot 6 Printer Adaptation (`CR3 Tree 3`, pin geometry & ESC/P byte sequences).
    #[wasm_bindgen(js_name = printerAdaptation)]
    pub fn printer_adaptation(&self) -> Result<JsValue, JsError> {
        to_js(&score_layout::PrinterAdaptation::from_image(&self.image))
    }

    /// Write full Slot 6 Printer Adaptation (`CR3 Tree 3`).
    #[wasm_bindgen(js_name = setPrinterAdaptation)]
    pub fn set_printer_adaptation(&mut self, adaptation: JsValue) -> Result<(), JsError> {
        let adapt: score_layout::PrinterAdaptation = from_js(adaptation)?;
        adapt.write_to_image(&mut self.image);
        self.song = None;
        Ok(())
    }

    /// Read/write `.SON` header `0x03C` (Score inter-system spacing) & `0x03E` (top margin).
    #[wasm_bindgen(js_name = scoreVerticalSpacing)]
    pub fn score_vertical_spacing(&self) -> Result<JsValue, JsError> {
        let (system_distance, top_margin) = options::read_score_vertical_spacing(&self.image);
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Spacing {
            system_distance: i16,
            top_margin: i16,
        }
        to_js(&Spacing { system_distance, top_margin })
    }

    #[wasm_bindgen(js_name = setScoreVerticalSpacing)]
    pub fn set_score_vertical_spacing(&mut self, system_distance: i16, top_margin: i16) {
        options::write_score_vertical_spacing(&mut self.image, system_distance, top_margin);
        self.song = None;
    }

    /// Read per-track Hyper Edit view state (`trk_hdr +0x0C`).
    #[wasm_bindgen(js_name = trackHyperState)]
    pub fn track_hyper_state(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        to_js(&hyper::read_track_hyper_state(&self.image, slot))
    }

    /// Write per-track Hyper Edit view state (`trk_hdr +0x0C`, `enabled` + `setIndex`).
    #[wasm_bindgen(js_name = setTrackHyperState)]
    pub fn set_track_hyper_state(
        &mut self,
        pattern: u16,
        track: u16,
        state: JsValue,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let st: hyper::HyperTrackState = from_js(state)?;
        let ok = hyper::write_track_hyper_state(&mut self.image, slot, st);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Insert a Score Lyric using NOTATOR.FTN's native 99-char packing (`F:0x4346..0x4688`).
    #[wasm_bindgen(js_name = insertLyricFtn)]
    pub fn insert_lyric_ftn(
        &mut self,
        pattern: u16,
        track: u16,
        file_tick: i32,
        y_offset: i8,
        font_style: u8,
        text: &str,
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(score::insert_lyric_ftn(&mut self.image, slot, file_tick, y_offset, font_style, text)
            .map_or(-1, |idx| idx as i32))
    }

    /// Read `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
    #[wasm_bindgen(js_name = trackDrumMapEnabled)]
    pub fn track_drum_map_enabled(&self, pattern: u16, track: u16) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        Ok(self.image.track(slot).is_some_and(options::track_drum_map_enabled))
    }

    /// Toggle `trk_hdr +0x0B` bit 7 (`Mapped Drum Mode`).
    #[wasm_bindgen(js_name = setTrackDrumMapEnabled)]
    pub fn set_track_drum_map_enabled(
        &mut self,
        pattern: u16,
        track: u16,
        enabled: bool,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(false);
        };
        options::set_track_drum_map_enabled(t, enabled);
        self.song = None;
        Ok(true)
    }

    /// Read decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
    #[wasm_bindgen(js_name = trackStaffStyle)]
    pub fn track_staff_style(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        match self.image.track(slot) {
            Some(t) => to_js(&score_layout::TrackStaffStyle::from_track(t)),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write decoded Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`).
    #[wasm_bindgen(js_name = setTrackStaffStyle)]
    pub fn set_track_staff_style(
        &mut self,
        pattern: u16,
        track: u16,
        style: JsValue,
    ) -> Result<bool, JsError> {
        let st: score_layout::TrackStaffStyle = from_js(style)?;
        let slot = self.slot(pattern, track)?;
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, slot, |img, slot| {
            st.write_to_track(img.track_mut(slot)?);
            Some(())
        }).is_some())
    }

    /// Read Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
    #[wasm_bindgen(js_name = noteAttributes)]
    pub fn note_attributes(
        &self,
        pattern: u16,
        track: u16,
        event_index: usize,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(ev) = edit::source_slot(&self.image, slot).and_then(|s| self.image.track(s)).and_then(|t| t.events.get(event_index)) else {
            return Ok(JsValue::NULL);
        };
        if !ev.is_note_on() {
            return Ok(JsValue::NULL);
        }
        to_js(&score_layout::SingleNoteAttributes::from_note_event(ev))
    }

    /// Write Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0]`) for event `eventIndex`.
    #[wasm_bindgen(js_name = setNoteAttributes)]
    pub fn set_note_attributes(
        &mut self,
        pattern: u16,
        track: u16,
        event_index: usize,
        attrs: JsValue,
    ) -> Result<bool, JsError> {
        let e2 = js_sys::Reflect::has(&attrs, &"e2Hi".into()).unwrap_or(false);
        let e3 = js_sys::Reflect::has(&attrs, &"e3Hi".into()).unwrap_or(false);
        let mut a: score_layout::SingleNoteAttributes = from_js(attrs)?;
        let slot = self.slot(pattern, track)?;
        // Older clients did not expose the fermata or handgrip bits.
        if !e2 || !e3 {
            let Some(event) = edit::source_slot(&self.image, slot)
                .and_then(|src| self.image.track(src))
                .and_then(|track| track.events.get(event_index)) else {return Ok(false)};
            let old = score_layout::SingleNoteAttributes::from_note_event(event);
            if !e2 {a.e2_hi = old.e2_hi;}
            if !e3 {a.e3_hi = old.e3_hi;}
        }
        let ok = crate::articulation::edit_attributes(&mut self.image, slot, event_index, a);
        if ok { self.song = None; }
        Ok(ok)
    }

    /// Attach or remove one sign on the selected source notes in a single undo.
    #[wasm_bindgen(js_name = markNotes)]
    pub fn mark_notes(
        &mut self, pattern: u16, track: u16, targets: JsValue, mark: JsValue,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let notes: Vec<crate::articulation::Target> = from_js(targets)?;
        let ok = crate::articulation::mark_notes(&mut self.image, slot, &notes, from_js(mark)?);
        if ok { self.song = None; }
        Ok(ok)
    }

    /// Update a score symbol's graphic `(xOffset, yOffset)` (`-64..=+63`, centered on `0x40`).
    #[wasm_bindgen(js_name = setSymbolOffset)]
    pub fn set_symbol_offset(
        &mut self,
        pattern: u16,
        track: u16,
        index: usize,
        x_offset: i8,
        y_offset: i8,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(false) };
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::set_symbol_offset(img, src, index, x_offset, y_offset).then_some(())
        }).is_some())
    }

    /// Set the Slot 7 style for Text or Lyrics (`0..=15`). Chords use global styles.
    #[wasm_bindgen(js_name = setSymbolFontStyle)]
    pub fn set_symbol_font_style(
        &mut self,
        pattern: u16,
        track: u16,
        index: usize,
        font_style: u8,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(src) = edit::source_slot(&self.image, slot) else { return Ok(false) };
        self.song = None;
        Ok(edit::with_track_undo(&mut self.image, src, |img, src| {
            crate::score::set_symbol_font_style(img, src, index, font_style).then_some(())
        }).is_some())
    }

    // ── Loop 10: RMG, MIDI Mixer, Hyper Edit, Load Setup & SysEx Editor ─────

    /// Read keyboard and pointer commands without executing them.
    #[wasm_bindgen(js_name = keyMacros)]
    pub fn key_macros(&self) -> Result<JsValue, JsError> {
        to_js(&crate::key_macros::key_macros(&self.image).map_err(err)?)
    }

    #[wasm_bindgen(js_name = nameParts)]
    pub fn name_parts(&mut self, changes: JsValue) -> Result<(), JsError> {
        if !self.buffer_available() {
            return Err(err("Finish recording or step input before naming tracks."));
        }
        let changes: Vec<crate::key_macros::NameChange> = from_js(changes)?;
        crate::key_macros::name_parts(&mut self.image, &changes).map_err(err)?;
        self.song = None;
        Ok(())
    }

    #[wasm_bindgen(js_name = recordKeys)]
    pub fn record_keys(&mut self, revision: &str, trigger: JsValue, keys: JsValue) -> Result<JsValue, JsError> {
        if !self.buffer_available() {
            return Err(err("Finish recording or step input before changing shortcuts."));
        }
        let trigger = from_js(trigger)?;
        let keys: Vec<crate::key_macros::Key> = from_js(keys)?;
        let bank = crate::key_macros::record_keys(&mut self.image, revision, trigger, &keys).map_err(err)?;
        self.song = None;
        to_js(&bank)
    }

    #[wasm_bindgen(js_name = faderTrack)]
    pub fn fader_track(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        to_js(&record::faders::fader_track(&self.image, slot).map_err(err)?)
    }

    #[wasm_bindgen(js_name = faderMessage)]
    pub fn fader_message(&self, movement: JsValue) -> Result<JsValue, JsError> {
        let m: record::faders::FaderMove = from_js(movement)?;
        match m.message(&self.image) {
            Some(bytes) => to_js(&bytes),
            None => Ok(JsValue::NULL),
        }
    }

    #[wasm_bindgen(js_name = recordFaders)]
    pub fn record_faders(&mut self, pattern: u16, track: u16, edit: JsValue) -> Result<JsValue, JsError> {
        if !self.buffer_available() {
            return Err(err("Finish recording or step input before writing faders."));
        }
        let slot = self.slot(pattern, track)?;
        let result = record::faders::record_faders(&mut self.image, slot, from_js(edit)?).map_err(err)?;
        if result.recorded + result.removed > 0 { self.song = None; }
        to_js(&result)
    }

    /// Read RMG configuration (8 banks × 16 templates + 16 snapshots) from Slot 7, or `null`.
    #[wasm_bindgen(js_name = rmgConfig)]
    pub fn rmg_config(&self) -> Result<JsValue, JsError> {
        match rmg::RmgConfig::from_image(&self.image) {
            Some(cfg) => to_js(&cfg),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write RMG configuration to Slot 7 (preserving untouched raw metadata bytes).
    #[wasm_bindgen(js_name = setRmgConfig)]
    pub fn set_rmg_config(&mut self, cfg: JsValue) -> Result<bool, JsError> {
        let mut c: rmg::RmgConfig = from_js(cfg)?;
        if let Some(existing) = rmg::RmgConfig::from_image(&self.image) {
            for (dst, src) in c.banks.iter_mut().zip(existing.banks.iter()) {
                dst.raw_meta = src.raw_meta;
            }
        }
        let ok = c.write_to_image(&mut self.image);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Evaluate RMG template at `(bank 0..7, channel 0..15)` with `value` (`0..127`),
    /// returning emitted MIDI/SysEx bytes or `null` if disabled (`N:0x1418a`).
    #[wasm_bindgen(js_name = rmgEvaluate)]
    pub fn rmg_evaluate(&self, bank: usize, channel: usize, value: u8) -> Result<JsValue, JsError> {
        let Some(cfg) = rmg::RmgConfig::from_image(&self.image) else {
            return Ok(JsValue::NULL);
        };
        let Some(tmpl) = cfg.banks.get(bank).and_then(|b| b.templates.get(channel)) else {
            return Ok(JsValue::NULL);
        };
        match tmpl.evaluate(value) {
            Some(bytes) => to_js(&bytes),
            None => Ok(JsValue::NULL),
        }
    }

    /// Two-pass RMG MIDI Learn (`C:0x1cb9a`): derives an `RmgTemplate` from two captured messages.
    #[wasm_bindgen(js_name = rmgMidiLearn)]
    pub fn rmg_midi_learn(&self, pass1: &[u8], pass2: &[u8]) -> Result<JsValue, JsError> {
        match rmg::RmgTemplate::from_midi_learn(pass1, pass2) {
            Some(tmpl) => to_js(&tmpl),
            None => Ok(JsValue::NULL),
        }
    }

    /// Read all 8 Hyper Edit Sets from Slot 7 (`+0x1E10..+0x264F`), or `null`.
    #[wasm_bindgen(js_name = hyperSets)]
    pub fn hyper_sets(&self) -> Result<JsValue, JsError> {
        match rmg::HyperSet::from_image(&self.image) {
            Some(sets) => to_js(&sets),
            None => Ok(JsValue::NULL),
        }
    }

    /// Write up to 8 Hyper Edit Sets to Slot 7 (preserving untouched header pad bytes).
    #[wasm_bindgen(js_name = setHyperSets)]
    pub fn set_hyper_sets(&mut self, sets: JsValue) -> Result<bool, JsError> {
        let mut s: Vec<rmg::HyperSet> = from_js(sets)?;
        if let Some(existing) = rmg::HyperSet::from_image(&self.image) {
            for (dst, src) in s.iter_mut().zip(existing.iter()) {
                dst.raw_header_pad = src.raw_header_pad;
            }
        }
        let ok = rmg::HyperSet::write_all_to_image(&s, &mut self.image);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    #[wasm_bindgen(js_name = hyperSnapshot)]
    pub fn hyper_snapshot(&self, pattern: u16, track: u16, set: usize) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(snapshot) = crate::hyper::snapshot(&self.image, slot, set) else {
            return Ok(JsValue::NULL);
        };
        to_js(&snapshot)
    }

    #[wasm_bindgen(js_name = previewHyperEdit)]
    pub fn preview_hyper_edit(
        &self,
        pattern: u16,
        track: u16,
        set: usize,
        revision: &str,
        edit: JsValue,
    ) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let preview = crate::hyper::preview(&self.image, slot, set, revision, from_js(edit)?)
            .map_err(JsError::new)?;
        to_js(&preview)
    }

    #[wasm_bindgen(js_name = applyHyperEdit)]
    pub fn apply_hyper_edit(
        &mut self,
        pattern: u16,
        track: u16,
        set: usize,
        revision: &str,
        edit: JsValue,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let changed = crate::hyper::apply(&mut self.image, slot, set, revision, from_js(edit)?)
            .map_err(JsError::new)?;
        if changed {
            self.song = None;
        }
        Ok(changed)
    }

    /// Draw or update a Hyper Edit event in `(pattern, track)` using Slot 7 `setIndex` (`0..7`)
    /// and `laneIndex` (`0..15`) at `viewTick` (`C:0x2476c`, `C:0x24af6`, `C:0x24f92`).
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(js_name = hyperDrawEvent)]
    pub fn hyper_draw_event(
        &mut self,
        pattern: u16,
        track: u16,
        set_index: usize,
        lane_index: usize,
        view_tick: u32,
        value: u8,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(sets) = rmg::HyperSet::from_image(&self.image) else {
            return Ok(false);
        };
        let Some(set) = sets.get(set_index) else {
            return Ok(false);
        };
        let raw_tick = view::to_raw_position(&self.image, view_tick);
        let ok = crate::edit::with_optional_track(&mut self.image, slot, |img, slot| {
            rmg::hyper_draw_event(img, slot, set, lane_index, raw_tick, value).then_some(())
        }).is_some();
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Vertically offset all events matching Hyper Edit `(setIndex, laneIndex)` (`C:0x24a52`).
    #[wasm_bindgen(js_name = hyperOffsetLane)]
    pub fn hyper_offset_lane(
        &mut self,
        pattern: u16,
        track: u16,
        set_index: usize,
        lane_index: usize,
        delta: i16,
    ) -> Result<usize, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(sets) = rmg::HyperSet::from_image(&self.image) else {
            return Ok(0);
        };
        let Some(set) = sets.get(set_index) else {
            return Ok(0);
        };
        let n = crate::edit::with_track_undo(&mut self.image, slot, |img, slot| {
            Some(rmg::hyper_offset_lane(img, slot, set, lane_index, delta))
        }).unwrap_or_default();
        if n > 0 {
            self.song = None;
        }
        Ok(n)
    }

    /// `File -> Load Setup` (`C:0x17cfc`): selectively copy setup sections from another `.SON` file.
    #[wasm_bindgen(js_name = loadSetupFromBytes)]
    pub fn load_setup_from_bytes(&mut self, src_son: &[u8], flags: JsValue) -> Result<bool, JsError> {
        let src = SonImage::parse(src_son).map_err(|e| JsError::new(&e.to_string()))?;
        let flags: rmg::LoadSetupFlags = from_js(flags)?;
        let ok = rmg::load_setup_from(&mut self.image, &src, flags);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Check stored counts against Undo, a song backup or the complete SysEx
    /// bytes of this track. The reference stays outside the open document.
    #[wasm_bindgen(js_name = packetRecovery)]
    pub fn packet_recovery(&self, pattern: u16, track: u16, data: &[u8], capture: bool) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        if capture {
            return to_js(&sysex::recovery::inspect_capture(&self.image, slot, data).map_err(err)?);
        }
        let backup = optional_backup(data)?;
        to_js(&sysex::recovery::inspect(&self.image, slot, backup.as_ref()).map_err(err)?)
    }

    #[wasm_bindgen(js_name = packetRecoveryCopy)]
    pub fn packet_recovery_copy(
        &self, pattern: u16, track: u16, expected: &str, data: &[u8], capture: bool,
    ) -> Result<Vec<u8>, JsError> {
        let slot = self.slot(pattern, track)?;
        if capture {
            return sysex::recovery::export_capture(&self.image, slot, data, expected).map_err(err);
        }
        let backup = optional_backup(data)?;
        sysex::recovery::export(&self.image, slot, backup.as_ref(), expected).map_err(err)
    }

    /// Extract all SysEx packets and `P_USER 120/125/126/127` bulk-dump handshakes from a track
    /// (with 0-based `viewTick`, consistent with `addSysexPacket` and `reassembleSysexStreams`).
    #[wasm_bindgen(js_name = extractBulkDump)]
    pub fn extract_bulk_dump(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let steps: Vec<sysex::BulkDumpStep> = match self.image.track(slot) {
            Some(t) => sysex::extract_bulk_dump(t)
                .into_iter()
                .map(|mut step| {
                    match &mut step {
                        sysex::BulkDumpStep::Packet { message, .. } => {
                            message.tick = view::to_view_tick(&self.image, message.tick);
                        }
                        sysex::BulkDumpStep::Handshake { tick, .. } => {
                            *tick = view::to_view_tick(&self.image, *tick);
                        }
                    }
                    step
                })
                .collect(),
            None => Vec::new(),
        };
        to_js(&steps)
    }

    /// Insert a SysEx packet (`0xF0..0xF7` or unframed payload, >= 2 data bytes) at `viewTick`.
    #[wasm_bindgen(js_name = addSysexPacket)]
    pub fn add_sysex_packet(
        &mut self,
        pattern: u16,
        track: u16,
        view_tick: u32,
        bytes: &[u8],
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let raw_tick = view::to_raw_position(&self.image, view_tick);
        let Some(ev) = sysex::pack_sysex_event(raw_tick, bytes) else {
            return Ok(-1);
        };
        if self.image.block_index(slot).is_none() {
            self.image.create_track(slot);
        }
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(-1);
        };
        let idx = t.insert_event(ev);
        self.song = None;
        Ok(idx as i32)
    }

    /// Replace an existing `0xF0` SysEx event at `eventIndex` with new payload bytes.
    #[wasm_bindgen(js_name = updateSysexPacket)]
    pub fn update_sysex_packet(
        &mut self,
        pattern: u16,
        track: u16,
        event_index: usize,
        bytes: &[u8],
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(false);
        };
        let Some(old) = t.events.get_mut(event_index) else {
            return Ok(false);
        };
        if !sysex::update_sysex_event(old, bytes) {
            return Ok(false);
        }
        self.song = None;
        Ok(true)
    }

    /// Insert a `P_USER 120/125/126/127` SysEx bulk-dump handshake event at `viewTick`.
    #[wasm_bindgen(js_name = addSysexHandshake)]
    pub fn add_sysex_handshake(
        &mut self,
        pattern: u16,
        track: u16,
        view_tick: u32,
        handshake: JsValue,
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let h: sysex::SysExHandshake = from_js(handshake)?;
        let raw_tick = view::to_raw_position(&self.image, view_tick);
        let ev = sysex::encode_sysex_handshake(raw_tick, h);
        if self.image.block_index(slot).is_none() {
            self.image.create_track(slot);
        }
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(-1);
        };
        let idx = t.insert_event(ev);
        self.song = None;
        Ok(idx as i32)
    }

    /// Read-only framing and wait metadata in the 3.21 dispatch order.
    #[wasm_bindgen(js_name = atariDumpPlan)]
    pub fn atari_dump_plan(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        let mut steps = self.image.track(slot).map(sysex::atari_dump_plan).unwrap_or_default();
        for step in &mut steps {
            step.tick = view::to_view_tick(&self.image, step.tick);
        }
        to_js(&steps)
    }

    /// Reassemble logical SysEx streams across `P_USER 126` (`WaitBytesContinue`) splits.
    #[wasm_bindgen(js_name = reassembleSysexStreams)]
    pub fn reassemble_sysex_streams(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsStream {
            tick: u32,
            bytes: Vec<u8>,
            event_index: usize,
            last_event_index: usize,
            waits: Vec<(usize, u8)>,
        }
        let slot = self.slot(pattern, track)?;
        let out: Vec<JsStream> = match self.image.track(slot) {
            Some(t) => sysex::transmissions(t)
                .map(|(event_index, message, last_event_index)| JsStream {
                    tick: view::to_view_tick(&self.image, message.tick),
                    bytes: message.data,
                    waits: message.waits,
                    event_index,
                    last_event_index,
                })
                .collect(),
            None => Vec::new(),
        };
        to_js(&out)
    }

    /// Local 3.21 transmission estimate. Does not open a port or change the song.
    #[wasm_bindgen(js_name = sysexTiming)]
    pub fn sysex_timing(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        let slot = self.slot(pattern, track)?;
        to_js(&self.image.track(slot).map(|t| sysex::setup_timing(&self.image, t)))
    }

    #[wasm_bindgen(js_name = openingTiming)]
    pub fn opening_timing(&self, entries: JsValue, scan_events: usize) -> Result<JsValue, JsError> {
        #[derive(serde::Deserialize)]
        struct Transfer {
            tick: u32,
            bytes: u32,
            #[serde(default)]
            between: u32,
        }
        let transfers: Vec<Transfer> = from_js(entries)?;
        let (packets, between): (Vec<_>, Vec<_>) = transfers
            .into_iter()
            .map(|t| (sysex::OpeningPacket { tick: t.tick, bytes: t.bytes }, t.between))
            .unzip();
        to_js(&sysex::opening_timing_with_traffic(&self.image, &packets, &between, scan_events))
    }

    // ── Loop 12: Batch Score Engraver Metadata, Groove Design & MIDI Mixer ──

    #[wasm_bindgen(js_name = deleteScoreNote)]
    pub fn delete_score_note(
        &mut self, pattern: u16, track: u16, index: usize, tick: i32, key: u8,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let changed = edit::delete_score_note(&mut self.image, slot, index, tick, key);
        if changed {
            self.song = None;
        }
        Ok(changed)
    }

    #[wasm_bindgen(js_name = insertScoreNote)]
    pub fn insert_score_note(
        &mut self, pattern: u16, track: u16, note: JsValue, transpose: i8, written: Option<bool>,
    ) -> Result<bool, JsError> {
        let slot = self.slot(pattern, track)?;
        let changed = edit::place_notation_note(&mut self.image, slot, from_js(note)?, transpose, written.unwrap_or(false));
        if changed {
            self.song = None;
        }
        Ok(changed)
    }

    /// Batch read a track's Staff Style (`CR3.RSC` tree 9) + every NoteOn's channel and
    /// `SingleNoteAttributes` (`SUP16.RSC` tree 30), automatically following Ghost Tracks.
    #[wasm_bindgen(js_name = trackScoreMetadata)]
    pub fn track_score_metadata(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsScoreNoteMeta {
            event_index: usize,
            file_tick: i32,
            end_file_tick: Option<i32>,
            written_end_file_tick: Option<i32>,
            played: Option<(u8, u8, u8)>,
            tick: i32,
            pitch: u8,
            velocity: u8,
            channel: u8,
            attrs: score_layout::SingleNoteAttributes,
        }
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsTrackScoreMeta {
            revision: Option<String>,
            style_revision: Option<String>,
            can_undo: bool,
            loop_file_ticks: u32,
            repeats: Vec<edit::Symbol>,
            drum_map: Option<JsDrumMap>,
            display_grids: Vec<u16>,
            active_voices: Vec<u8>,
            staff_style: Option<score_layout::TrackStaffStyle>,
            notes: Vec<JsScoreNoteMeta>,
        }
        let slot = self.slot(pattern, track)?;
        let source = crate::roll::source(&self.image, slot);
        let can_undo = self.staves.can_swap(&self.image,slot) || source.as_ref().is_some_and(|(s, _, _)| *s == self.image.param_u16(0x24));
        let revision = source.map(|(_, _, r)| r);
        let Some(t) = self.image.track(slot) else {
            return to_js(&JsTrackScoreMeta { revision, style_revision: None, can_undo, drum_map: None, repeats: Vec::new(), staff_style: None, notes: Vec::new(), loop_file_ticks: 0, display_grids: Vec::new(), active_voices: Vec::new() });
        };
        let style = score_layout::TrackStaffStyle::from_track(t);
        let display_grids = style.display_grids(&self.image);
        let ghost = t.params().ghost_of;
        let src = if ghost != 0 && ghost != slot {
            self.image.track(ghost).unwrap_or(t)
        } else {
            t
        };
        let mut notes = Vec::new();
        let params = t.params();
        let meaning = options::MidiMeaning::from_image(&self.image).unwrap_or_default();
        for note in src.notes() {
            let file_tick = note.start as i32 - TICK_ORIGIN as i32;
            let ev = &src.events[note.on_index];
            let attrs = score_layout::SingleNoteAttributes::from_note_event(ev);
            let written_end_file_tick = note.end.and_then(|end| {
                let ticks = end.checked_sub(note.start)?;
                let written = meaning.written_ticks(ticks, &attrs);
                (ticks != written).then_some(file_tick + written as i32)
            });
            notes.push(JsScoreNoteMeta {
                written_end_file_tick,
                event_index: note.on_index,
                file_tick,
                end_file_tick: note.end.map(|end| end as i32 - TICK_ORIGIN as i32),
                played: view::played_note(&params, &note),
                tick: view::score_tick(&self.image, ev.position()),
                pitch: ev.data1() & 0x7F,
                velocity: ev.data2() & 0x7F,
                channel: ev.channel() & 0x0F,
                attrs,
            });
        }
        let repeats = self.image.track(SLOT_SIGNATURE).map(|t| {
            edit::symbols(&self.image, t).into_iter().filter(|s| s.subtype == crate::score::REPEAT).collect()
        }).unwrap_or_default();
        to_js(&JsTrackScoreMeta {
            style_revision: if ghost==0 || ghost==slot {revision.clone()} else {Some(crate::roll::revision(&self.image,slot,t))},
            revision,
            can_undo,
            repeats,
            drum_map: if style.drum_staff {
                options::DrumMap::from_image(&self.image).as_ref().map(JsDrumMap::from)
            } else { None },
            staff_style: Some(style),
            notes,
            loop_file_ticks: view::file_loop_ticks(src),
            display_grids,
            active_voices: style.active_voices(),
        })
    }

    /// Read all 16 User Grooves (`0x330..0x36F`).
    #[wasm_bindgen(js_name = userGrooves)]
    pub fn user_grooves(&self) -> Result<JsValue, JsError> {
        to_js(&crate::quantize::read_user_grooves(&self.image))
    }

    /// Inspect a draft template before applying it or taking it to an ST.
    #[wasm_bindgen(js_name = grooveTemplateRisk)]
    pub fn groove_template_risk(&self, entry: JsValue) -> Result<JsValue, JsError> {
        to_js(&crate::groove_template::check(&self.image, from_js(entry)?))
    }

    /// Return a separate .SON. No editor state or undo slot changes.
    #[wasm_bindgen(js_name = cleanGrooveCopy)]
    pub fn clean_groove_copy(&self, index: usize, entry: JsValue) -> Result<Vec<u8>, JsError> {
        crate::groove_template::clean_copy(&self.image, index, from_js(entry)?).map_err(err)
    }

    /// Write one User Groove (`index` in `0..16`).
    #[wasm_bindgen(js_name = setUserGroove)]
    pub fn set_user_groove(&mut self, index: usize, entry: JsValue) -> Result<bool, JsError> {
        let e: crate::quantize::UserGrooveEntry = from_js(entry)?;
        let ok = crate::quantize::write_user_groove(&mut self.image, index, &e);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// Read all 8 Adaptive Groove sets (`Slot 7 +0x2868`), or `null` if Slot 7 is absent.
    #[wasm_bindgen(js_name = adaptiveGrooveSets)]
    pub fn adaptive_groove_sets(&self) -> Result<JsValue, JsError> {
        let sets: Vec<crate::adaptive::AdaptiveGrooveSet> = (0..8)
            .filter_map(|i| crate::adaptive::read_adaptive_groove_set(&self.image, i))
            .collect();
        if sets.is_empty() {
            return Ok(JsValue::NULL);
        }
        to_js(&sets)
    }

    /// Write one Adaptive Groove set (`setIndex` in `0..8`) into `Slot 7 +0x2868`.
    #[wasm_bindgen(js_name = setAdaptiveGrooveSet)]
    pub fn set_adaptive_groove_set(&mut self, set_index: usize, set: JsValue) -> Result<bool, JsError> {
        let s: crate::adaptive::AdaptiveGrooveSet = from_js(set)?;
        let ok = crate::adaptive::write_adaptive_groove_set(&mut self.image, set_index, &s);
        if ok {
            self.song = None;
        }
        Ok(ok)
    }

    /// List all MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation events in `(pattern, track)`.
    #[wasm_bindgen(js_name = midiMixerEvents)]
    pub fn midi_mixer_events(&self, pattern: u16, track: u16) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsMixerEv {
            event_index: usize,
            tick: u32,
            event: rmg::MidiMixerEvent,
        }
        let slot = self.slot(pattern, track)?;
        let out: Vec<JsMixerEv> = match self.image.track(slot) {
            Some(t) => t
                .events
                .iter()
                .enumerate()
                .filter_map(|(i, ev)| {
                    let m = rmg::MidiMixerEvent::from_event(ev)?;
                    Some(JsMixerEv {
                        event_index: i,
                        tick: view::to_view_tick(&self.image, ev.position()),
                        event: m,
                    })
                })
                .collect(),
            None => Vec::new(),
        };
        to_js(&out)
    }

    /// Insert a MIDI Mixer (`P_FLAG` / `P_LEVEL`) automation event at `viewTick` (saves Undo).
    #[wasm_bindgen(js_name = addMidiMixerEvent)]
    pub fn add_midi_mixer_event(
        &mut self,
        pattern: u16,
        track: u16,
        view_tick: u32,
        event: JsValue,
    ) -> Result<i32, JsError> {
        let slot = self.slot(pattern, track)?;
        let m: rmg::MidiMixerEvent = from_js(event)?;
        let raw_tick = view::to_raw_position(&self.image, view_tick);
        if self.image.block_index(slot).is_none() {
            self.image.create_track(slot);
        } else {
            crate::functions::snapshot_undo(&mut self.image, slot);
        }
        let Some(t) = self.image.track_mut(slot) else {
            return Ok(-1);
        };
        let idx = t.insert_event(m.to_event(raw_tick));
        self.song = None;
        Ok(idx as i32)
    }
}

/// Convert a Notator `MidiMixerEvent` (`P_FLAG`/`P_LEVEL`) into exact 3-byte hardware Pitch Bend (`N:0x115f0`).
#[wasm_bindgen(js_name = midiMixerToPitchBend)]
pub fn midi_mixer_to_pitch_bend_wasm(
    event: JsValue,
    muted: bool,
    restored_level: Option<u8>,
) -> Result<JsValue, JsError> {
    let m: rmg::MidiMixerEvent = from_js(event)?;
    match m.to_pitch_bend_hardware(muted, restored_level) {
        Some(bytes) => to_js(&bytes.to_vec()),
        None => Ok(JsValue::NULL),
    }
}

/// Exact Notator SL 3.21 MIDI Manufacturer ID lookup (`C:0x2a022`).
#[wasm_bindgen(js_name = sysexManufacturerName)]
pub fn sysex_manufacturer_name_wasm(id: u8) -> Option<String> {
    sysex::notator_manufacturer_name(id).map(str::to_string)
}

/// Standard 7-bit 2's-complement Roland / Yamaha SysEx checksum.
#[wasm_bindgen(js_name = rolandChecksum)]
pub fn roland_checksum_wasm(bytes: &[u8]) -> u8 {
    sysex::roland_checksum(bytes)
}

/// Standard 7-bit XOR SysEx checksum.
#[wasm_bindgen(js_name = xorChecksum)]
pub fn xor_checksum_wasm(bytes: &[u8]) -> u8 {
    sysex::xor_checksum(bytes)
}

/// Yamaha 7-bit 2's-complement SysEx checksum.
#[wasm_bindgen(js_name = yamahaChecksum)]
pub fn yamaha_checksum_wasm(bytes: &[u8]) -> u8 {
    sysex::yamaha_checksum(bytes)
}

/// Exact 16-channel MIDI packet list for `MIDI -> SEND TO MIDI` (`N:0x18d64..0x18d82`).
#[wasm_bindgen(js_name = sendMidiCommandBytes)]
pub fn send_midi_command_bytes_wasm(command: &str) -> Result<JsValue, JsError> {
    let cmd = match command {
        "resetControls" => options::SendMidiCommand::ResetControls,
        "omniOffPoly" => options::SendMidiCommand::OmniOffPoly,
        "omniOnPoly" => options::SendMidiCommand::OmniOnPoly,
        "maxVolume" => options::SendMidiCommand::MaxVolume,
        _ => return Err(err("unknown SEND TO MIDI command")),
    };
    to_js(&options::send_midi_command_messages(cmd))
}
