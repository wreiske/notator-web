//! File menu operations and partial file formats matching Notator SL 3.21.
//!
//! Covers:
//! - Creation / reset: [`new_song`] (`C:0x13bb2`), [`new_pattern`] (`C:0x15416`),
//!   [`new_arrange`] (`C:0x14a40` / `C:0x20fa8`).
//! - Raw arrangement files (`.ARR`): [`save_arr`] (`C:0x18be2`),
//!   [`load_arr`] (`C:0x18bb2`).
//! - Raw single-track sequence files (`.SEQ`): [`save_seq`] (`C:0x1921a`),
//!   [`load_seq`] (`C:0x19400`).
//! - Printer adaptations (`.PRT`): [`load_prt`], [`save_prt`] (`C:0x18e0c`).
//! - Packed 16-track pattern files (`.PAT`): [`save_pat`] (`C:0x1902e`),
//!   [`load_pat`] (`C:0x18ece`).
//!
//! See `docs/re/11-file-ops-midi.md` for full byte-level reverse-engineering notes.

use std::fmt;

use crate::functions::copy::{delete_track, repack_ext_record};
use crate::image::*;
use crate::upgrade::SETUP_321;

/// Errors returned by partial file save/load operations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileOpError {
    /// Target or source slot is empty / has no tracks to save.
    EmptySlot,
    /// Target or source slot/pattern index is invalid or protected (e.g., Pattern 0).
    InvalidSlot,
    /// Input buffer is too small to hold a track header and end mark.
    TooSmall,
    /// Input bytes do not conform to the expected Notator SL 3.21 format.
    InvalidFormat(&'static str),
}

impl fmt::Display for FileOpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FileOpError::EmptySlot => write!(f, "slot or pattern is empty"),
            FileOpError::InvalidSlot => write!(f, "invalid or protected slot/pattern"),
            FileOpError::TooSmall => write!(f, "file too small for Notator track block"),
            FileOpError::InvalidFormat(msg) => write!(f, "invalid format: {msg}"),
        }
    }
}

impl std::error::Error for FileOpError {}

/// Report returned by [`load_pat`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct LoadPatReport {
    /// Destination slots that were unpacked from the `.PAT` file.
    pub loaded_slots: Vec<u16>,
    /// Destination slots that were skipped because they were already occupied
    /// (Notator SL 3.21 never overwrites existing tracks on Load Pattern).
    pub skipped_occupied: Vec<u16>,
}

/// Default Pattern 0 track names copied from resource string `"P0"` (`C:0x43b11`)
/// into slots `0x11..=0x1c` during `New Song` (`C:0x13c0e..0x13c48`).
const PAT0_NAMES: [[u8; 8]; 16] = [
    *b"        ",
    *b"********",
    *b"  THIS  ",
    *b"PATTERN ",
    *b" SERVES ",
    *b"  AS    ",
    *b" MODEL  ",
    *b"FOR THE ",
    *b"  16    ",
    *b"CHANNELS",
    *b" AND AS ",
    *b"STOPMARK",
    *b"********",
    *b"        ",
    *b"        ",
    *b"        ",
];

/// Default 44-byte track header created by `C:0x144de` + `C:0x185f2` during `New Song`.
pub(crate) fn default_track_header(channel: u8, name: &[u8; 8]) -> [u8; TRACK_HEADER_LEN] {
    let mut h = [0u8; TRACK_HEADER_LEN];
    h[0x02] = TRACK_HEADER_LEN as u8;
    h[0x03] = channel;
    h[0x04] = 0x0A;
    h[0x16..0x1E].copy_from_slice(name);
    h[0x20..0x2C].copy_from_slice(&[
        0x9C, 0x22, 0x20, 0x39, 0x38, 0x00, 0x80, 0x21, 0x00, 0x00, 0x02, 0x23,
    ]);
    h
}

/// Default bar-1 Pattern 1 Arrange event (`C:0x2145c`), given the owning Slot 3's
/// header bytes `0x2A..0x2C` which `trap #8 0x21`'s `bcc` off-by-one leaves in `ext[2][4..6]`.
pub(crate) fn default_arrange_event(hdr_tail: [u8; 2]) -> Event {
    Event {
        lead: [0x01, 0x30, 0x1E, 0x00, 0x7E, 0x00],
        ext: vec![
            [0x80, 0x00, 0x1E, 0x00, 0x00, 0x00],
            [0xF0, 0xE1, 0x74, 0x74, 0xE5, 0x72], // "patter" (count 6)
            [0xEE, 0xBA, 0x20, 0x00, hdr_tail[0], hdr_tail[1]], // "n: " (count 4) + trap 0x21 word
        ],
    }
}

/// Create a fresh Notator SL 3.21 song (`New Song`, `C:0x13bb2` + `trap #8 0x0d` +
/// `C:0x185f2` + `C:0x13fa4`).
///
/// Produces a 23,292-byte (`0x5AFC`) `.SON` image written by Notator SL 3.21
/// immediately after `File -> New Song` followed by `Save Song`:
/// - Default `0x400`-byte parameter header (120.0000 BPM, 4/4, 768 ticks/bar,
///   65 port labels, 8 locator pairs, refresh defaults at `0x40`/`0x5A`/`0x330..0x36F`/`0x3E4..0x3EB`).
/// - Slot 0 template, Pattern 0 (16 channel-model tracks `0x10..0x1F`),
///   Slot 3 Arrange (bar-1 Pattern 1), Slot 7 Setup (`0x39EE` bytes), and Slot 1 sentinel.
/// - Slot 15 (signature track) is not allocated.
pub fn new_song() -> SonImage {
    let mut params = vec![0u8; PARAMS_LEN];

    let set_u16 = |p: &mut [u8], off: usize, v: u16| {
        p[off..off + 2].copy_from_slice(&v.to_be_bytes());
    };
    let set_u32 = |p: &mut [u8], off: usize, v: u32| {
        p[off..off + 4].copy_from_slice(&v.to_be_bytes());
    };

    set_u16(&mut params, 0x00, MAGIC);
    // New documents inherit the factory AUTOLOAD save metadata. The SL
    // loader silently falls back to a blank document if these are zero.
    // Leave the old session's RAM pointer out and preserve imported headers.
    const TEMPLATE: &[u8] = include_bytes!("../tests/fixtures/AUTOLOAD.SON");
    params[2..4].copy_from_slice(&TEMPLATE[2..4]);
    params[0x3DC..0x3E0].copy_from_slice(&TEMPLATE[0x3DC..0x3E0]);
    set_u16(&mut params, 0x04, SLOT_COUNT as u16);
    set_u16(&mut params, 0x06, 120);
    for off in [0x10, 0x12, 0x14, 0x16] {
        set_u16(&mut params, off, 5);
    }
    set_u16(&mut params, 0x1A, 0x00FF);
    set_u16(&mut params, 0x1C, 4);
    set_u16(&mut params, 0x1E, 0);
    set_u16(&mut params, 0x20, 4);
    set_u16(&mut params, 0x22, 0x0300);
    set_u16(&mut params, 0x40, 50);
    set_u16(&mut params, 0x5A, 0x3315);

    // 65 x 9-byte port labels at 0x64..0x2AD (C:0x1447c).
    params[0x64..0x64 + 9].copy_from_slice(b"original\0");
    for i in 1..17 {
        let off = 0x64 + i * 9;
        params[off..off + 9].copy_from_slice(b"        \0");
    }
    for i in 17..65 {
        let off = 0x64 + i * 9;
        params[off..off + 9].copy_from_slice(b"* ExPort\0");
    }

    params[0x326] = 1; // active pattern 1
    params[0x329] = 1;
    params[0x32C] = 7;
    params[0x32D] = 24;

    // Header refresh defaults (C:0x13fa4).
    for i in 0..16 {
        params[0x330 + i] = i as u8;
        params[0x340 + i] = 99;
        params[0x350 + i] = 0x30;
        params[0x360 + i] = 100;
    }

    // Transport position (bar 1) & 8 locator pairs.
    set_u32(&mut params, 0x384, TICK_ORIGIN);
    set_u32(&mut params, 0x388, 0x0000_1DF0);
    set_u32(&mut params, 0x3B0, 0x0000_29EF);
    for i in 0..8u32 {
        set_u32(&mut params, 0x38C + (i as usize) * 4, 0x0000_1DF0 + i * 0x0C00);
        set_u32(&mut params, 0x3B4 + (i as usize) * 4, 0x0000_29EF + i * 0x0C00);
    }

    set_u32(&mut params, 0x3E4, 0x0000_0C00);
    set_u32(&mut params, 0x3E8, 0x0100_0F04); // includes C:0x2b274 Print Key seeding
    set_u32(&mut params, 0x3F0, 1_200_000); // 120.0000 BPM
    params[0x3F6] = 1;
    params[0x3F7] = 3;

    let mut blocks = Vec::with_capacity(20);

    // Slot 0 template (populated via C:0x13c04 + C:0x185f2).
    let slot0_hdr = default_track_header(1, b"        ");
    blocks.push(Block {
        slot: SLOT_EMPTY,
        data: BlockData::Track(TrackBlock::empty(slot0_hdr)),
    });

    // Pattern 0: 16 channel-model tracks (slots 0x10..=0x1F).
    for i in 0..16u16 {
        let hdr = default_track_header((i + 1) as u8, &PAT0_NAMES[i as usize]);
        blocks.push(Block {
            slot: SLOT_FIRST_TRACK + i,
            data: BlockData::Track(TrackBlock::empty(hdr)),
        });
    }

    // Slot 3 (Arrange): allocated before Slot 0 -> Slot 1 copy, then updated by C:0x185f2.
    let mut arr_hdr = [0u8; TRACK_HEADER_LEN];
    arr_hdr[0x02] = TRACK_HEADER_LEN as u8;
    arr_hdr[0x27] = 0x21;
    arr_hdr[0x2A] = 0x02;
    arr_hdr[0x2B] = 0x23;
    let mut arr = TrackBlock::empty(arr_hdr);
    arr.events.push(default_arrange_event([0x00, 0x00]));
    blocks.push(Block {
        slot: SLOT_ARRANGE,
        data: BlockData::Track(arr),
    });

    // Slot 7 (Setup): exact 0x39EE-byte 3.21 default block.
    blocks.push(Block {
        slot: SLOT_SETUP,
        data: BlockData::Raw(SETUP_321.to_vec()),
    });

    // Slot 1 (Sentinel / Scratch).
    blocks.push(Block {
        slot: SLOT_SENTINEL,
        data: BlockData::Track(TrackBlock::empty(slot0_hdr)),
    });

    SonImage { params, blocks }
}

/// Clear one 16-track pattern half-page (`File -> New Pattern`, `C:0x15416`).
///
/// Mirrors Notator SL 3.21's exact behavior:
/// - Rejects Pattern 0 (`C:0x15470`) and out-of-range pattern numbers.
/// - Even in 32-track mode, clears **only** the 16 tracks of the selected half-page:
///   when `upper_half` is true (`active_track >= 16`) and `pattern < 99`, clears
///   `pattern + 1` (`C:0x101c2`); otherwise clears `pattern`.
/// - Loops downward (`track 15` down to `0`) deleting each track with Undo
///   (`trap #8 0x19`), so `SLOT_UNDO` holds the lowest-numbered non-empty track
///   cleared and `header[0x24]` records its slot number.
/// - Preserves the pattern name in Slot 7.
///
/// Returns the number of tracks deleted (`0` if Pattern 0, invalid, or already empty).
pub fn new_pattern(img: &mut SonImage, pattern: u16, upper_half: bool) -> usize {
    if pattern == 0 || pattern >= PATTERN_COUNT {
        return 0;
    }
    let eff_pat = if upper_half && pattern < PATTERN_COUNT - 1 {
        pattern + 1
    } else {
        pattern
    };
    let start = track_slot(eff_pat, 0);
    let mut deleted = 0usize;
    for slot in (start..start + TRACKS_PER_PATTERN).rev() {
        if delete_track(img, slot) {
            deleted += 1;
        }
    }
    deleted
}

/// Reset the Arrangement (`File -> New Arrange`, `C:0x14a40` -> `trap #8 0x19(3)` +
/// `C:0x20fa8`).
///
/// - Moves the previous Slot 3 into Undo (`SLOT_UNDO`) and sets `header[0x24] = 3`
///   if Slot 3 existed.
/// - Allocates a fresh Slot 3 from Slot 0's header template and inserts a single
///   bar-1 Pattern 1 entry (replicating `trap #8 0x21`'s `hdr[0x2A..0x2C]` tail word).
/// - Leaves `header[0x324]` (Arrange mode on/off) untouched.
pub fn new_arrange(img: &mut SonImage) -> bool {
    let _ = delete_track(img, SLOT_ARRANGE);
    let slot0_hdr = match img.block_index(SLOT_EMPTY).map(|i| &img.blocks[i].data) {
        Some(BlockData::Track(t)) => t.header,
        _ => return false,
    };
    if !img.create_track(SLOT_ARRANGE) {
        return false;
    }
    if let Some(arr) = img.track_mut(SLOT_ARRANGE) {
        arr.header = slot0_hdr;
        arr.header[0x02] = TRACK_HEADER_LEN as u8;
        let tail = [arr.header[0x2A], arr.header[0x2B]];
        arr.events.push(default_arrange_event(tail));
        true
    } else {
        false
    }
}

/// Serialize a single `TrackBlock` up through its 6-byte end mark (`C:0x1838e`),
/// forcing `hdr[2] = 0x2C` (`C:0x195f0`).
fn serialize_raw_slot(track: &TrackBlock) -> Vec<u8> {
    let mut out = Vec::with_capacity(
        TRACK_HEADER_LEN
            + RECORD_LEN * (track.leading_ext.len() + track.events.iter().map(Event::record_count).sum::<usize>() + 1),
    );
    let mut hdr = track.header;
    hdr[2] = TRACK_HEADER_LEN as u8;
    out.extend_from_slice(&hdr);
    for r in &track.leading_ext {
        out.extend_from_slice(r);
    }
    for ev in &track.events {
        out.extend_from_slice(&ev.lead);
        for r in &ev.ext {
            out.extend_from_slice(r);
        }
    }
    out.extend_from_slice(&track.end_mark);
    out
}

/// Parse a raw `.ARR` / `.SEQ` slot payload as `C:0x19422` + `C:0x18a5e` +
/// `C:0x1815e` do:
/// - Upgrades legacy `0x20`-byte headers to `0x2C` by inserting 12 zero bytes at `+0x20`
///   and applying `C:0x1456e` display defaults (`hdr[0x20..0x27]`).
/// - Zeroes out-of-range ghost pointers (`hdr[0x14..0x16]` outside `0..0x650`).
/// - Zeroes word `hdr[0x1E..0x20]` (`C:0x1ab52(0x1E, 1, 0)` writes 16-bit word).
/// - Scans 6-byte records until the first end mark (`is_end_mark`), silently dropping
///   any trailing bytes past the sentinel (`C:0x1815e`).
fn parse_raw_slot(data: &[u8]) -> Result<TrackBlock, FileOpError> {
    if data.len() < 0x20 + RECORD_LEN {
        return Err(FileOpError::TooSmall);
    }
    let upgraded: Vec<u8>;
    let raw: &[u8] = if data[2] == 0x20 {
        let mut buf = Vec::with_capacity(data.len() + 12);
        buf.extend_from_slice(&data[..0x20]);
        buf.extend_from_slice(&LEGACY_DISPLAY);
        buf.extend_from_slice(&data[0x20..]);
        buf[2] = TRACK_HEADER_LEN as u8;
        upgraded = buf;
        &upgraded
    } else if data[2] == TRACK_HEADER_LEN as u8 {
        if data.len() < EMPTY_BLOCK_LEN {
            return Err(FileOpError::TooSmall);
        }
        data
    } else {
        return Err(FileOpError::InvalidFormat("unexpected track header length byte"));
    };

    let mut header = [0u8; TRACK_HEADER_LEN];
    header.copy_from_slice(&raw[..TRACK_HEADER_LEN]);
    header[0x1E] = 0;
    header[0x1F] = 0;
    let ghost = i16::from_be_bytes([header[0x14], header[0x15]]);
    if !(0..SLOT_COUNT as i16).contains(&ghost) {
        header[0x14] = 0;
        header[0x15] = 0;
    }

    let mut leading_ext = Vec::new();
    let mut events: Vec<Event> = Vec::new();
    let mut pos = TRACK_HEADER_LEN;
    let mut end_mark: Option<Record> = None;
    while pos + RECORD_LEN <= raw.len() {
        let mut rec = [0u8; RECORD_LEN];
        rec.copy_from_slice(&raw[pos..pos + RECORD_LEN]);
        pos += RECORD_LEN;
        if is_end_mark(&rec) {
            end_mark = Some(rec);
            break;
        }
        if is_extension(&rec) {
            match events.last_mut() {
                Some(ev) => ev.ext.push(rec),
                None => leading_ext.push(rec),
            }
        } else {
            events.push(Event { lead: rec, ext: Vec::new() });
        }
    }
    let end_mark = end_mark.unwrap_or([0x7F, 0xFF, 0xFF, 0xFF, 0, 0]);
    Ok(TrackBlock {
        header,
        leading_ext,
        events,
        end_mark,
        trailer: Vec::new(),
    })
}

/// Commit a loaded `TrackBlock` into `target_slot` with `C:0x19422` + `trap #8 0x0b`
/// semantics:
/// Because `C:0x19422` sets `heap_end = (slot1 + file_size) & !1 >= slot1 + 0x32`,
/// `trap #8 0x0b` commits even a 0-event block, moving any existing occupant of
/// `target_slot` to `SLOT_UNDO` (`header[0x24] = target_slot`) and placing `block`
/// immediately before `SLOT_SENTINEL`.
fn commit_loaded_slot(img: &mut SonImage, target_slot: u16, block: TrackBlock) -> bool {
    let _ = delete_track(img, target_slot);
    let at = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
    img.blocks.insert(at, Block { slot: target_slot, data: BlockData::Track(block) });
    true
}

/// Save the song's Arrangement (Slot 3) as raw `.ARR` bytes (`C:0x18be2`).
pub fn save_arr(img: &SonImage) -> Result<Vec<u8>, FileOpError> {
    let Some(arr) = img.track(SLOT_ARRANGE) else {
        return Err(FileOpError::EmptySlot);
    };
    Ok(serialize_raw_slot(arr))
}

/// Load a raw `.ARR` file into Slot 3 (`C:0x18bb2` -> `C:0x19422(3)` + `C:0x1815e` +
/// `C:0x182d8`).
///
/// Validates that every Arrange entry has status `3` (`P_PATT`) with exactly 3
/// continuation records (`C:0x182d8`). If invalid entries are present:
/// - When `repair == true`, strips malformed entries/leading extensions (matching
///   clicking OK on the repair dialog + `trap #8 0x22(3)`).
/// - When `repair == false`, returns `Err(FileOpError::InvalidFormat(...))` without
///   modifying `img`.
///
/// Moves the previous Slot 3 to Undo (`SLOT_UNDO`, `header[0x24] = 3`) and
/// installs the loaded arrangement (including 0-event / all-repaired blocks).
pub fn load_arr(img: &mut SonImage, data: &[u8], repair: bool) -> Result<bool, FileOpError> {
    let mut blk = parse_raw_slot(data)?;
    let valid = blk.leading_ext.is_empty()
        && blk.events.iter().all(|e| e.status() == 3 && e.ext.len() == 3);
    if !valid {
        if repair {
            blk.leading_ext.clear();
            blk.events.retain(|e| e.status() == 3 && e.ext.len() == 3);
        } else {
            return Err(FileOpError::InvalidFormat("illegal Arrange record structure"));
        }
    }
    Ok(commit_loaded_slot(img, SLOT_ARRANGE, blk))
}

/// Save a single track slot as raw `.SEQ` bytes (`C:0x1921a`).
///
/// Fails with [`FileOpError::EmptySlot`] if `slot` is empty or not a track block.
pub fn save_seq(img: &SonImage, slot: u16) -> Result<Vec<u8>, FileOpError> {
    if slot < 2 || slot as usize >= SLOT_COUNT {
        return Err(FileOpError::InvalidSlot);
    }
    let Some(track) = img.track(slot) else {
        return Err(FileOpError::EmptySlot);
    };
    Ok(serialize_raw_slot(track))
}

/// Load a raw `.SEQ` file into `target_slot` (`C:0x19400` -> `C:0x19422` + `C:0x1815e`).
///
/// Rejects Pattern 0 (`target_slot < 32`) and reserved/out-of-range slots (`C:0x14980`).
/// If the previous `target_slot` was occupied, moves the old track to Undo
/// (`SLOT_UNDO`, `header[0x24] = target_slot`) and installs the loaded block
/// (including 0-event tracks). Does not sort events.
pub fn load_seq(img: &mut SonImage, target_slot: u16, data: &[u8]) -> Result<bool, FileOpError> {
    if target_slot < SLOT_FIRST_TRACK + TRACKS_PER_PATTERN || target_slot as usize >= SLOT_COUNT {
        return Err(FileOpError::InvalidSlot);
    }
    let blk = parse_raw_slot(data)?;
    Ok(commit_loaded_slot(img, target_slot, blk))
}

const PRT_LEGACY: usize = 312;
const PRT_CURRENT: usize = 464;
const IMPORT_MARK: [u8; RECORD_LEN] = [0, 0x0F, 0xFF, 0xFF, 0, 0];

/// Load a printer adaptation. Validate before touching the undo block or
/// the current printer. The adaptation is data and never sent to a device.
pub fn load_prt(img: &mut SonImage, data: &[u8]) -> Result<(), FileOpError> {
    let version = match data.len() {
        PRT_LEGACY => 0,
        PRT_CURRENT => 1,
        _ => return Err(FileOpError::InvalidFormat("expected a 312 or 464 byte .PRT file")),
    };
    if data[2] != 0xff || data[TRACK_HEADER_LEN + 9] != version || data[TRACK_HEADER_LEN + 2] > 5 {
        return Err(FileOpError::InvalidFormat("invalid .PRT driver or version"));
    }
    let mut raw = data.to_vec();
    raw.extend_from_slice(&IMPORT_MARK);
    crate::upgrade::upgrade_printer(&mut raw);
    delete_track(img, SLOT_PRINTER);
    let at = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
    img.blocks.insert(at, Block {
        slot: SLOT_PRINTER,
        data: BlockData::Raw(raw),
    });
    Ok(())
}

/// Save the fixed-size image used by C:0x18e70. When a driver was created
/// in the editor, zero-pad its 458 bytes instead of reading the next slot.
pub fn save_prt(img: &SonImage) -> Result<Vec<u8>, FileOpError> {
    let mut raw = img.blob(SLOT_PRINTER).ok_or(FileOpError::EmptySlot)?.to_vec();
    if !matches!(raw.len(), 318 | 458 | 464 | 470)
        || !matches!(raw[2], 0x2c | 0xff)
        || raw[TRACK_HEADER_LEN + 2] > 5
        || raw[TRACK_HEADER_LEN + 9] != u8::from(raw.len() != 318)
    {
        return Err(FileOpError::InvalidFormat("invalid printer adaptation in song"));
    }
    crate::upgrade::upgrade_printer(&mut raw);
    raw.resize(PRT_CURRENT, 0);
    raw[2] = 0xff; // EXAMPLE.SON carries a regular track header on its driver.
    Ok(raw)
}

/// Save one 16-track pattern as packed `.PAT` bytes (`C:0x1902e` -> `C:0x1903c` +
/// `C:0x31b5a`).
///
/// Always packs **only** tracks `0..16` of `pattern` (never tracks 17..32 in 32-track
/// mode). Occupied 0-event tracks (such as ghost tracks) are included. Fails with
/// [`FileOpError::EmptySlot`] if all 16 tracks are empty.
pub fn save_pat(img: &SonImage, pattern: u16) -> Result<Vec<u8>, FileOpError> {
    if pattern >= PATTERN_COUNT {
        return Err(FileOpError::InvalidSlot);
    }
    let outer_hdr = match img.block_index(SLOT_EMPTY).map(|i| &img.blocks[i].data) {
        Some(BlockData::Track(t)) => {
            let mut h = t.header;
            h[2] = TRACK_HEADER_LEN as u8;
            h
        }
        _ => default_track_header(1, b"        "),
    };

    let mut out = Vec::new();
    out.extend_from_slice(&outer_hdr);

    let mut packed_count = 0usize;
    let base = track_slot(pattern, 0);
    for idx in 0..TRACKS_PER_PATTERN {
        let Some(src) = img.track(base + idx) else {
            continue;
        };
        packed_count += 1;

        // Record 0: track delimiter (status=0, d1=0x45, tick=0x0FFFFE, d2=idx).
        let delim = Event::new(0, 0x45, 0x000F_FFFE, idx as u8, 0, 0x10).lead;
        out.extend_from_slice(&delim);

        // Record 1: spacer continuation record (ignored on load).
        out.extend_from_slice(&[0x80, 0x45, idx as u8, 0x00, 0x00, 0xF2]);

        // Records 2..9 (48 bytes): raw 44-byte track header + 4-byte tail.
        let mut hdr = src.header;
        hdr[2] = TRACK_HEADER_LEN as u8;
        out.extend_from_slice(&hdr);
        out.extend_from_slice(&[idx as u8, 0x00, 0x00, 0xF2]);

        // Records 10..: verbatim track records, repacking 0-count extensions like trap 0x2b.
        for r in &src.leading_ext {
            out.extend_from_slice(&repack_ext_record(*r));
        }
        for ev in &src.events {
            out.extend_from_slice(&ev.lead);
            for r in &ev.ext {
                out.extend_from_slice(&repack_ext_record(*r));
            }
        }
    }

    if packed_count == 0 {
        return Err(FileOpError::EmptySlot);
    }

    // Pattern end marker (tick = 0x0FFFFF, also acts as slot sentinel for C:0x1838e).
    out.extend_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]);
    Ok(out)
}

/// Load a `.PAT` file into `pattern` (`C:0x18ece` -> `C:0x18ef8` + `C:0x318cc`).
///
/// Mirrors Notator SL 3.21's exact behavior:
/// - Always unpacks into the 16 tracks of `pattern` (`0..16`).
/// - If `file_stem` is `Some(name)` and Slot 7 is present, writes the filename
///   (up to 8 chars, stopping at `'.'`, space-padded) into Slot 7's pattern name
///   table at `0x2C + 0x100 + pattern * 8` (`C:0x18f1e..0x18f56`).
/// - Occupied destination slots are **never overwritten** (`skipped_occupied`).
/// - Unpacks both regular and 0-event (ghost) tracks; ghost pointers (`hdr[0x14]`)
///   are preserved verbatim unless out of `0..0x650` (NO ghost remapping).
/// - Does **not** touch `SLOT_UNDO` (`header[0x24]`) and does **not** sort events.
pub fn load_pat(
    img: &mut SonImage,
    pattern: u16,
    data: &[u8],
    file_stem: Option<&str>,
) -> Result<LoadPatReport, FileOpError> {
    if pattern >= PATTERN_COUNT {
        return Err(FileOpError::InvalidSlot);
    }
    if data.len() < 0x20 + RECORD_LEN {
        return Err(FileOpError::TooSmall);
    }
    // Locate record stream start (supporting legacy 0x20-byte outer header).
    let rec_start = match data[2] {
        0x2C => {
            if data.len() < EMPTY_BLOCK_LEN {
                return Err(FileOpError::TooSmall);
            }
            TRACK_HEADER_LEN
        }
        0x20 => 0x20,
        _ => return Err(FileOpError::InvalidFormat("unexpected .PAT outer header length")),
    };

    // Collect raw 6-byte records up to the first end mark.
    let mut recs: Vec<Record> = Vec::new();
    let mut pos = rec_start;
    while pos + RECORD_LEN <= data.len() {
        let mut r = [0u8; RECORD_LEN];
        r.copy_from_slice(&data[pos..pos + RECORD_LEN]);
        pos += RECORD_LEN;
        if is_end_mark(&r) {
            break;
        }
        recs.push(r);
    }

    // Update Slot 7 pattern name from filename stem (C:0x18f1e..0x18f56).
    if let Some(stem) = file_stem {
        let name_off = TRACK_HEADER_LEN + 0x100 + (pattern as usize) * 8;
        if let Some(i) = img.block_index(SLOT_SETUP) {
            if let BlockData::Raw(raw) = &mut img.blocks[i].data {
                if name_off + 8 <= raw.len() {
                    let mut field = [b' '; 8];
                    let bytes = stem.as_bytes();
                    for (dst, &b) in field.iter_mut().zip(bytes.iter()) {
                        if b == b'.' || b == 0 {
                            break;
                        }
                        *dst = b;
                    }
                    raw[name_off..name_off + 8].copy_from_slice(&field);
                }
            }
        }
    }

    let is_pat_delim = |r: &Record| -> Option<u8> {
        if is_extension(r) {
            return None;
        }
        let status = r[1] >> 4;
        let d1 = r[0] & 0x7F;
        if status == 0 && d1 == 0x45 {
            Some(r[4] >> 1)
        } else {
            None
        }
    };

    let mut report = LoadPatReport::default();
    let base = track_slot(pattern, 0);
    let mut cursor = 0usize;
    let mut unpacked_iter = 0usize;

    while cursor < recs.len() && unpacked_iter < TRACKS_PER_PATTERN as usize {
        // Seek next 0x00/0x45 delimiter (C:0x31b1e).
        let Some(idx) = is_pat_delim(&recs[cursor]) else {
            cursor += 1;
            continue;
        };
        cursor += 1;
        unpacked_iter += 1;

        let dst = base + (idx as u16);
        if dst as usize >= SLOT_COUNT {
            continue;
        }
        if img.block_index(dst).is_some() {
            report.skipped_occupied.push(dst);
            continue;
        }

        // Skip spacer continuation record + read 8 raw header records (9 records total).
        if cursor + 9 > recs.len() {
            break;
        }
        cursor += 1; // spacer
        let mut hdr = [0u8; TRACK_HEADER_LEN];
        let mut hdr_bytes = [0u8; 48];
        for k in 0..8 {
            hdr_bytes[k * 6..(k + 1) * 6].copy_from_slice(&recs[cursor + k]);
        }
        cursor += 8;
        hdr.copy_from_slice(&hdr_bytes[..TRACK_HEADER_LEN]);
        hdr[0x02] = TRACK_HEADER_LEN as u8;
        hdr[0x1E] = 0;
        let ghost = i16::from_be_bytes([hdr[0x14], hdr[0x15]]);
        if !(0..SLOT_COUNT as i16).contains(&ghost) {
            hdr[0x14] = 0;
            hdr[0x15] = 0;
        }

        // Collect all track records until next 0x00/0x45 delimiter or end.
        let mut leading_ext = Vec::new();
        let mut events: Vec<Event> = Vec::new();
        while cursor < recs.len() && is_pat_delim(&recs[cursor]).is_none() {
            let r = recs[cursor];
            cursor += 1;
            if is_extension(&r) {
                let r = repack_ext_record(r);
                match events.last_mut() {
                    Some(ev) => ev.ext.push(r),
                    None => leading_ext.push(r),
                }
            } else {
                events.push(Event { lead: r, ext: Vec::new() });
            }
        }

        let is_zero_event = events.is_empty() && leading_ext.is_empty();
        let mut blk = TrackBlock::empty(hdr);
        blk.leading_ext = leading_ext;
        blk.events = events;
        // C:0x31aac..0x31b08: zero-event (ghost) tracks are allocated via
        // C:0x313d6(1, 0) + C:0x2ec92(dst) (which initializes dst+0x16..0x1F to
        // "* New * \0") + slot0[0x14]=0 + strcpy(dst+0x16, saved_name).
        if is_zero_event {
            let saved_name = &hdr[0x16..0x1F];
            blk.header[0x16..0x1F].copy_from_slice(b"* New * \0");
            for (d, &s) in blk.header[0x16..0x1F].iter_mut().zip(saved_name.iter()) {
                *d = s;
                if s == 0 {
                    break;
                }
            }
            if let Some(s0i) = img.block_index(SLOT_EMPTY) {
                if let BlockData::Track(s0) = &mut img.blocks[s0i].data {
                    s0.header[..0x16].copy_from_slice(&hdr[..0x16]);
                    s0.header[0x14] = 0;
                    s0.header[0x15] = 0;
                    s0.header[0x1F..TRACK_HEADER_LEN]
                        .copy_from_slice(&hdr[0x1F..TRACK_HEADER_LEN]);
                }
            }
        }
        let at = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
        img.blocks.insert(at, Block { slot: dst, data: BlockData::Track(blk) });
        report.loaded_slots.push(dst);
    }

    Ok(report)
}
