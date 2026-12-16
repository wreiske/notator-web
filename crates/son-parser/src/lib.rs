//! Notator SL `.SON` reader, editor and writer.
//!
//! - [`image`]: lossless container model; parse and byte-identical write.
//! - [`song`]: decoded song parameters, track parameters, notes, arrangement.
//! - [`view`]: the app-facing [`types::SongData`] and applying edits made in it.
//! - [`edit`]: event list, loops, track copies, arrangement, transport.
//! - [`play`]: arrangement rows and patterns expanded into what is sent.
//! - [`quantize`]: track quantize and groove with the program's undo memory.
//! - [`midi_export`]: Standard MIDI File export.
//!
//! Build with `--features wasm` for the browser bindings in [`wasm`].

pub mod adaptive;
pub mod arrange;
pub mod batch;
pub mod disk;
pub mod edit;
pub mod event_editor;
pub mod file_ops;
pub mod functions;
pub mod gdos;
pub mod gem_img;
pub mod gm_map;
pub mod printer_page;
pub mod groove_template;
pub mod image;
pub mod device;
pub mod hr16;
pub mod hyper;
pub mod kawai_k1;
pub mod key_macros;
pub mod memories;
pub mod roland_u20;
pub mod sound_canvas;
pub mod korg_m1;
pub mod midi_export;
pub mod midi_import;
pub mod options;
pub mod play;
pub mod quantize;
pub mod record;
pub mod saved_take;
pub mod rmg;
pub mod roll;
pub mod articulation;
pub mod score;
pub mod score_format;
pub mod score_layout;
pub mod score_staff;
pub mod song;
pub mod sysex;
pub mod tempo;
pub mod timecode;
pub mod transform;
pub mod ltc;
pub mod timing;
pub mod types;
pub mod upgrade;
pub mod view;

#[cfg(feature = "wasm")]
pub mod wasm;

pub use image::{ImageError, SonImage};
use types::{ParseError, SongData};

/// Parse a `.SON` file and return the app-facing song data.
pub fn parse_song_data(data: &[u8]) -> Result<SongData, ParseError> {
    Ok(view::build_song_data(&SonImage::parse(data)?))
}

/// Export song data to Standard MIDI File bytes.
pub fn export_to_midi(song: &SongData, name: &str) -> Vec<u8> {
    midi_export::export_song_to_midi(song, name)
}

/// Export song data to a DAW/Reason-ready Standard MIDI File using smart GM mapping,
/// full arrangement/loop expansion, markers, key/time signatures, and clean note pairing.
pub fn export_daw_midi(song: &SongData, name: &str) -> Vec<u8> {
    midi_export::export_daw_midi(song, name)
}
