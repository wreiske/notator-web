//! Lossless container model of a Notator SL `.SON` file.
//!
//! A `.SON` file is a raw image of Notator's song heap (see
//! `docs/re/01-file-layout.md`):
//!
//! ```text
//! 0x0000  0x0400  parameter header (words 0x00-0x5F, bytes 0x60-0x378, longs 0x37C-0x3FF)
//! 0x0400  0x1940  slot table: 0x650 big-endian u32 offsets from file start
//! 0x1D40  ...     heap: blocks back to back, slot 0 first, slot 1 (sentinel) last
//! ```
//!
//! [`SonImage::parse`] splits a file into its blocks and [`SonImage::to_bytes`]
//! rebuilds it. Nothing is copied through as an opaque whole-file blob: the
//! slot table and every track block are regenerated from the model, so an
//! edited image is as well-formed as an untouched one, and an untouched image
//! serialises to exactly the bytes it was parsed from.

use std::fmt;

/// Size of the parameter header.
pub const PARAMS_LEN: usize = 0x400;
/// Number of entries in the slot table.
pub const SLOT_COUNT: usize = 0x650;
/// File offset of the slot table.
pub const SLOT_TABLE_OFFSET: usize = 0x400;
/// File offset of the first heap block (always slot 0).
pub const HEAP_START: usize = SLOT_TABLE_OFFSET + SLOT_COUNT * 4; // 0x1D40
/// Size of a track block header.
pub const TRACK_HEADER_LEN: usize = 0x2C;
/// Original track layout before the notation display fields were introduced.
pub const LEGACY_TRACK_HEADER_LEN: usize = 0x20;
/// C:0x1456e fills these fields after C:0x18b96 clears the inserted bytes.
pub(crate) const LEGACY_DISPLAY: [u8; TRACK_HEADER_LEN - LEGACY_TRACK_HEADER_LEN] =
    [0x9C, 0x22, 0x20, 0x39, 0x38, 0, 0x80, 0, 0, 0, 0, 0];
const MIN_LEGACY_IMAGE: usize = HEAP_START + 2 * (LEGACY_TRACK_HEADER_LEN + RECORD_LEN);
/// Size of one event record.
pub const RECORD_LEN: usize = 6;
/// Size of an empty track block (header + end mark record).
pub const EMPTY_BLOCK_LEN: usize = TRACK_HEADER_LEN + RECORD_LEN; // 0x32
/// File magic at offset 0.
pub const MAGIC: u16 = 0x3B9E;
/// Tick position of the start of bar 1.
pub const TICK_ORIGIN: u32 = 0x1E00;

/// Shared empty block; every unused slot points here.
pub const SLOT_EMPTY: u16 = 0;
/// End sentinel / scratch block; always the last block in the file.
pub const SLOT_SENTINEL: u16 = 1;
/// Undo buffer.
pub const SLOT_UNDO: u16 = 2;
/// Arrangement list.
pub const SLOT_ARRANGE: u16 = 3;
/// Tempo/reference track (`*.REF`).
pub const SLOT_REF: u16 = 5;
/// Printer adaptation blob (`*.PRT`).
pub const SLOT_PRINTER: u16 = 6;
/// Setup / notation blob.
pub const SLOT_SETUP: u16 = 7;
/// Signature track.
pub const SLOT_SIGNATURE: u16 = 15;
/// First pattern-track slot.
pub const SLOT_FIRST_TRACK: u16 = 16;
/// Tracks per pattern.
pub const TRACKS_PER_PATTERN: u16 = 16;
/// Number of patterns addressable through the slot table.
pub const PATTERN_COUNT: u16 = (SLOT_COUNT as u16 - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN; // 100

/// Slot index of track `track` (0-15) in pattern `pattern` (0-based).
pub fn track_slot(pattern: u16, track: u16) -> u16 {
    SLOT_FIRST_TRACK + pattern * TRACKS_PER_PATTERN + track
}

/// Why a file could not be parsed as a `.SON` image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImageError {
    TooSmall { size: usize },
    BadMagic { got: u16 },
    /// A slot offset lies outside `[0x1D40, file length)`.
    SlotOutOfRange { slot: u16, offset: u32 },
    /// Slot 0 is not the first heap block.
    EmptySlotMisplaced { offset: u32 },
}

impl fmt::Display for ImageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ImageError::TooSmall { size } => write!(
                f,
                "file is {size} bytes; a .SON file is at least {} bytes",
                MIN_LEGACY_IMAGE
            ),
            ImageError::BadMagic { got } => {
                write!(f, "bad magic 0x{got:04X}, expected 0x{MAGIC:04X}")
            }
            ImageError::SlotOutOfRange { slot, offset } => {
                write!(f, "slot {slot} points outside the file (0x{offset:X})")
            }
            ImageError::EmptySlotMisplaced { offset } => write!(
                f,
                "slot 0 is at 0x{offset:X}, expected 0x{HEAP_START:X}"
            ),
        }
    }
}

impl std::error::Error for ImageError {}

/// One 6-byte record.
pub type Record = [u8; RECORD_LEN];

/// True if `rec` is an end mark: `(long & 0x800FFFFF) == 0x000FFFFF`.
pub fn is_end_mark(rec: &[u8]) -> bool {
    let l = u32::from_be_bytes([rec[0], rec[1], rec[2], rec[3]]);
    l & 0x800F_FFFF == 0x000F_FFFF
}

/// True if `rec` is an extension record (bit 31 set).
pub fn is_extension(rec: &[u8]) -> bool {
    rec[0] & 0x80 != 0
}

/// An event: one lead record plus the extension records that travel with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub lead: Record,
    pub ext: Vec<Record>,
}

impl Event {
    /// Build a lead record from decoded fields.
    ///
    /// `quant` is the 5-bit quantize-displacement memory; `0x10` means
    /// "not displaced" and is what the program writes on insert.
    pub fn new(status: u8, data1: u8, position: u32, data2: u8, channel: u8, quant: u8) -> Self {
        let long = ((data1 as u32 & 0x7F) << 24)
            | ((status as u32 & 0x0F) << 20)
            | (position & 0x000F_FFFF);
        let word = ((data2 as u16 & 0x7F) << 9) | ((quant as u16 & 0x1F) << 4) | (channel as u16 & 0x0F);
        let l = long.to_be_bytes();
        let w = word.to_be_bytes();
        Event {
            lead: [l[0], l[1], l[2], l[3], w[0], w[1]],
            ext: Vec::new(),
        }
    }

    /// Status nibble (8 = note off, 9 = note, 0xB = control, 7 = P_USER, ...).
    pub fn status(&self) -> u8 {
        self.lead[1] >> 4
    }
    /// First data byte: key, controller number, program, P_USER subtype.
    pub fn data1(&self) -> u8 {
        self.lead[0] & 0x7F
    }
    /// Raw 20-bit tick position (origin [`TICK_ORIGIN`]).
    pub fn position(&self) -> u32 {
        u32::from_be_bytes([self.lead[0], self.lead[1], self.lead[2], self.lead[3]]) & 0x000F_FFFF
    }
    /// Second data byte: velocity, controller value.
    pub fn data2(&self) -> u8 {
        self.lead[4] >> 1
    }
    /// Channel nibble (0-15). Has other meanings for pseudo events.
    pub fn channel(&self) -> u8 {
        self.lead[5] & 0x0F
    }
    /// 5-bit quantize-displacement memory.
    pub fn quant(&self) -> u8 {
        ((u16::from_be_bytes([self.lead[4], self.lead[5]]) >> 4) & 0x1F) as u8
    }

    pub fn set_position(&mut self, position: u32) {
        let long = (u32::from_be_bytes([self.lead[0], self.lead[1], self.lead[2], self.lead[3]])
            & 0xFFF0_0000)
            | (position & 0x000F_FFFF);
        self.lead[..4].copy_from_slice(&long.to_be_bytes());
    }
    pub fn set_data1(&mut self, v: u8) {
        self.lead[0] = (self.lead[0] & 0x80) | (v & 0x7F);
    }
    pub fn set_data2(&mut self, v: u8) {
        self.lead[4] = (self.lead[4] & 0x01) | ((v & 0x7F) << 1);
    }
    pub fn set_channel(&mut self, ch: u8) {
        self.lead[5] = (self.lead[5] & 0xF0) | (ch & 0x0F);
    }
    pub fn set_status(&mut self, status: u8) {
        self.lead[1] = (self.lead[1] & 0x0F) | ((status & 0x0F) << 4);
    }

    /// True for a note-on (status 9 with non-zero velocity).
    pub fn is_note_on(&self) -> bool {
        self.status() == 9 && self.data2() != 0
    }
    /// True for a note-off (status 8, or status 9 with velocity 0).
    pub fn is_note_off(&self) -> bool {
        self.status() == 8 || (self.status() == 9 && self.data2() == 0)
    }

    /// Number of 6-byte records this event occupies.
    pub fn record_count(&self) -> usize {
        1 + self.ext.len()
    }

    /// Payload of extension record `i` as (bytes, count): bytes 0, 1, 4, 5 are
    /// 7-bit, bytes 2, 3 are 8-bit, and the three stolen top bits form `count`.
    pub fn ext_payload(&self, i: usize) -> ([u8; 6], u8) {
        let r = self.ext[i];
        let count = ((r[1] >> 7) << 2) | ((r[4] >> 7) << 1) | (r[5] >> 7);
        ([r[0] & 0x7F, r[1] & 0x7F, r[2], r[3], r[4] & 0x7F, r[5] & 0x7F], count)
    }

    /// Pack an extension record from a 6-byte payload and a 3-bit count.
    pub fn pack_ext(payload: [u8; 6], count: u8) -> Record {
        [
            0x80 | (payload[0] & 0x7F),
            (payload[1] & 0x7F) | ((count & 4) << 5),
            payload[2],
            payload[3],
            (payload[4] & 0x7F) | ((count & 2) << 6),
            (payload[5] & 0x7F) | ((count & 1) << 7),
        ]
    }
}

/// A track block with display defaults for a 32-byte source header. Keep
/// the stored length byte so reading and saving an old song is lossless.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackBlock {
    pub header: [u8; TRACK_HEADER_LEN],
    /// Extension records that precede the first lead record. Never produced by
    /// the program; kept so damaged files survive a round trip.
    pub leading_ext: Vec<Record>,
    pub events: Vec<Event>,
    /// The end-mark record. The long is `7FFFFFFF` or `000FFFFF`; the last two
    /// bytes are never written by the program and hold stale memory.
    pub end_mark: Record,
    /// Bytes between the end mark and the next block (import artefacts,
    /// orphaned blocks). Empty in the normal case.
    pub trailer: Vec<u8>,
}

impl TrackBlock {
    /// A new empty track with the given header and a `7FFFFFFF 0000` end mark.
    pub fn empty(header: [u8; TRACK_HEADER_LEN]) -> Self {
        TrackBlock {
            header,
            leading_ext: Vec::new(),
            events: Vec::new(),
            end_mark: [0x7F, 0xFF, 0xFF, 0xFF, 0, 0],
            trailer: Vec::new(),
        }
    }

    fn parse(raw: &[u8]) -> Option<Self> {
        let size = *raw.get(2)? as usize;
        if !matches!(size, LEGACY_TRACK_HEADER_LEN | TRACK_HEADER_LEN)
            || raw.len() < size + RECORD_LEN
        {
            return None;
        }
        let mut header = [0u8; TRACK_HEADER_LEN];
        header[LEGACY_TRACK_HEADER_LEN..].copy_from_slice(&LEGACY_DISPLAY);
        header[..size].copy_from_slice(&raw[..size]);
        let mut leading_ext = Vec::new();
        let mut events: Vec<Event> = Vec::new();
        let mut pos = size;
        loop {
            if pos + RECORD_LEN > raw.len() {
                return None; // ran off the block without an end mark
            }
            let mut rec = [0u8; RECORD_LEN];
            rec.copy_from_slice(&raw[pos..pos + RECORD_LEN]);
            pos += RECORD_LEN;
            if is_end_mark(&rec) {
                return Some(TrackBlock {
                    header,
                    leading_ext,
                    events,
                    end_mark: rec,
                    trailer: raw[pos..].to_vec(),
                });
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
    }

    /// Read the playable channel prefix of an occupied pattern slot whose end mark
    /// was lost. Stop at the first questionable record and never cross the
    /// next slot. No recovered byte may become a SysEx or a device command.
    /// The authoritative image keeps the exact opaque block.
    pub(crate) fn channel_prefix(raw: &[u8]) -> Option<Self> {
        let size = *raw.get(2)? as usize;
        if !matches!(size, LEGACY_TRACK_HEADER_LEN | TRACK_HEADER_LEN) || raw.len() < size {
            return None;
        }
        let mut header = [0; TRACK_HEADER_LEN];
        header[LEGACY_TRACK_HEADER_LEN..].copy_from_slice(&LEGACY_DISPLAY);
        header[..size].copy_from_slice(&raw[..size]);
        if header[3] >> 5 > 5 || header[3] & 31 > 16 || header[20..22] != [0, 0] {
            return None;
        }
        let mut track = Self::empty(header);
        let mut prev = 0;
        for record in raw[size..].chunks_exact(RECORD_LEN) {
            if is_extension(record) || is_end_mark(record) {
                break;
            }
            let event = Event { lead: record.try_into().ok()?, ext: Vec::new() };
            if !(8..=14).contains(&event.status()) || event.position() < prev {
                break;
            }
            prev = event.position();
            track.events.push(event);
        }
        (!track.events.is_empty()).then_some(track)
    }

    // Preserve a short header until an edit actually needs the new fields.
    // The pointer table and the writer must use the same length.
    fn encoded_header_len(&self) -> usize {
        if self.header[2] == LEGACY_TRACK_HEADER_LEN as u8
            && self.header[LEGACY_TRACK_HEADER_LEN..] == LEGACY_DISPLAY
        {
            LEGACY_TRACK_HEADER_LEN
        } else {
            TRACK_HEADER_LEN
        }
    }

    /// Serialised size in bytes.
    pub fn byte_len(&self) -> usize {
        self.encoded_header_len()
            + RECORD_LEN
                * (self.leading_ext.len()
                    + self.events.iter().map(Event::record_count).sum::<usize>()
                    + 1)
            + self.trailer.len()
    }

    fn write(&self, out: &mut Vec<u8>) {
        let size = self.encoded_header_len();
        let mut header = self.header;
        if header[2] == LEGACY_TRACK_HEADER_LEN as u8 {
            header[2] = size as u8;
        }
        out.extend_from_slice(&header[..size]);
        for r in &self.leading_ext {
            out.extend_from_slice(r);
        }
        for ev in &self.events {
            out.extend_from_slice(&ev.lead);
            for r in &ev.ext {
                out.extend_from_slice(r);
            }
        }
        out.extend_from_slice(&self.end_mark);
        out.extend_from_slice(&self.trailer);
    }

    /// Insert `event` where the program's own editor would leave it.
    ///
    /// The editor opens a gap and then runs the engine's insertion sort
    /// (`NOTATOR.PRG` 0x1551c): an event moves towards the front while the
    /// event before it has a later position, or the same position and a higher
    /// byte 0 when the moving event is a note or P_FLAG. Existing events keep
    /// their relative order. Returns the index the event ended up at.
    pub fn insert_event(&mut self, event: Event) -> usize {
        let mut i = self.events.len();
        while i > 0 {
            let prev = &self.events[i - 1];
            let later = prev.position() > event.position();
            let tie = prev.position() == event.position()
                && prev.lead[0] > event.lead[0]
                && matches!(event.status(), 9 | 4);
            if later || tie {
                i -= 1;
            } else {
                break;
            }
        }
        self.events.insert(i, event);
        i
    }

    /// The 8-character track name (Atari ST charset), right-trimmed.
    pub fn name(&self) -> String {
        let raw = &self.header[0x16..0x1E];
        let s: String = raw
            .iter()
            .map(|&b| crate::options::atari_st_byte_to_char(b))
            .collect();
        s.trim_end().to_string()
    }

    /// Set the track name (Atari ST charset, space padded, truncated to 8 characters).
    pub fn set_name(&mut self, name: &str) {
        let mut raw = [b' '; 8];
        crate::options::encode_atari_st(name, &mut raw, b' ');
        self.header[0x16..0x1E].copy_from_slice(&raw);
    }
}

/// Contents of a heap block.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BlockData {
    /// An event list (pattern tracks, arrangement, sentinel, ...).
    Track(TrackBlock),
    /// Anything else: the slot 6 / slot 7 blobs, and blocks too damaged to
    /// walk as an event list.
    Raw(Vec<u8>),
}

impl BlockData {
    pub fn byte_len(&self) -> usize {
        match self {
            BlockData::Track(t) => t.byte_len(),
            BlockData::Raw(r) => r.len(),
        }
    }
}

/// One block of the heap and the slot that owns it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Block {
    pub slot: u16,
    pub data: BlockData,
}

/// A parsed `.SON` file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SonImage {
    /// The 0x400-byte parameter header.
    pub params: Vec<u8>,
    /// Heap blocks in file order. Order is creation order, not slot order,
    /// and cannot be derived from content; slot 0 is first, slot 1 last.
    pub blocks: Vec<Block>,
}

fn be32(d: &[u8], off: usize) -> u32 {
    u32::from_be_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]])
}

impl SonImage {
    /// Parse a `.SON` file.
    pub fn parse(data: &[u8]) -> Result<Self, ImageError> {
        if data.len() >= 2 {
            let magic = u16::from_be_bytes([data[0], data[1]]);
            if magic != MAGIC {
                return Err(ImageError::BadMagic { got: magic });
            }
        }
        if data.len() < MIN_LEGACY_IMAGE
            || (data.len() < HEAP_START + 2 * EMPTY_BLOCK_LEN
                && data[HEAP_START + 2] != LEGACY_TRACK_HEADER_LEN as u8)
        {
            return Err(ImageError::TooSmall { size: data.len() });
        }

        let empty = be32(data, SLOT_TABLE_OFFSET);
        if empty as usize != HEAP_START {
            return Err(ImageError::EmptySlotMisplaced { offset: empty });
        }

        // (offset, slot) for every occupied slot; slot 0 is occupied by definition.
        let mut used: Vec<(usize, u16)> = vec![(HEAP_START, SLOT_EMPTY)];
        for slot in 1..SLOT_COUNT {
            let off = be32(data, SLOT_TABLE_OFFSET + slot * 4);
            if off == empty {
                continue;
            }
            if (off as usize) < HEAP_START || off as usize >= data.len() {
                return Err(ImageError::SlotOutOfRange { slot: slot as u16, offset: off });
            }
            used.push((off as usize, slot as u16));
        }
        used.sort();

        let mut blocks = Vec::with_capacity(used.len());
        for (i, &(off, slot)) in used.iter().enumerate() {
            let end = used.get(i + 1).map(|n| n.0).unwrap_or(data.len());
            let raw = &data[off..end];
            let data = if slot == SLOT_PRINTER || slot == SLOT_SETUP {
                BlockData::Raw(raw.to_vec())
            } else {
                match TrackBlock::parse(raw) {
                    Some(t) => BlockData::Track(t),
                    None => BlockData::Raw(raw.to_vec()),
                }
            };
            blocks.push(Block { slot, data });
        }

        Ok(SonImage {
            params: data[..PARAMS_LEN].to_vec(),
            blocks,
        })
    }

    /// Build an independent repair using only the same channel prefix
    /// available for playback. Never modify the source, its Undo slot or
    /// other opaque blocks. Re-parse to check every block before exporting.
    pub fn repaired_track_copy(&self, slot: u16) -> Option<Vec<u8>> {
        if !(SLOT_FIRST_TRACK..SLOT_COUNT as u16).contains(&slot) {
            return None;
        }
        let track = TrackBlock::channel_prefix(self.blob(slot)?)?;
        let mut copy = self.clone();
        copy.blocks[self.block_index(slot)?].data = BlockData::Track(track);
        let bytes = copy.to_bytes();
        (Self::parse(&bytes).ok()? == copy).then_some(bytes)
    }

    /// Serialise to `.SON` bytes. The slot table is rebuilt from `blocks`.
    pub fn to_bytes(&self) -> Vec<u8> {
        let heap_len: usize = self.blocks.iter().map(|b| b.data.byte_len()).sum();
        let mut out = Vec::with_capacity(HEAP_START + heap_len);
        out.extend_from_slice(&self.params);
        out.resize(PARAMS_LEN, 0);

        let mut table = vec![HEAP_START as u32; SLOT_COUNT];
        let mut off = HEAP_START;
        for b in &self.blocks {
            table[b.slot as usize] = off as u32;
            off += b.data.byte_len();
        }
        for v in &table {
            out.extend_from_slice(&v.to_be_bytes());
        }
        for b in &self.blocks {
            match &b.data {
                BlockData::Track(t) => t.write(&mut out),
                BlockData::Raw(r) => out.extend_from_slice(r),
            }
        }
        out
    }

    // ── parameter header access (mirrors CREATOR.RSC 0x1a91c) ──────────────

    pub fn param_u16(&self, off: usize) -> u16 {
        u16::from_be_bytes([self.params[off], self.params[off + 1]])
    }
    pub fn set_param_u16(&mut self, off: usize, v: u16) {
        self.params[off..off + 2].copy_from_slice(&v.to_be_bytes());
    }
    pub fn param_u8(&self, off: usize) -> u8 {
        self.params[off]
    }
    pub fn set_param_u8(&mut self, off: usize, v: u8) {
        self.params[off] = v;
    }
    pub fn param_u32(&self, off: usize) -> u32 {
        be32(&self.params, off)
    }
    pub fn set_param_u32(&mut self, off: usize, v: u32) {
        self.params[off..off + 4].copy_from_slice(&v.to_be_bytes());
    }

    // ── block access ───────────────────────────────────────────────────────

    /// Index into `blocks` of the block owned by `slot`.
    pub fn block_index(&self, slot: u16) -> Option<usize> {
        self.blocks.iter().position(|b| b.slot == slot)
    }

    /// The event list in `slot`, if the slot is occupied by one.
    pub fn track(&self, slot: u16) -> Option<&TrackBlock> {
        if slot == SLOT_EMPTY {
            return None;
        }
        match &self.blocks[self.block_index(slot)?].data {
            BlockData::Track(t) => Some(t),
            BlockData::Raw(_) => None,
        }
    }

    pub fn track_mut(&mut self, slot: u16) -> Option<&mut TrackBlock> {
        if slot == SLOT_EMPTY {
            return None;
        }
        let i = self.block_index(slot)?;
        match &mut self.blocks[i].data {
            BlockData::Track(t) => Some(t),
            BlockData::Raw(_) => None,
        }
    }

    /// The raw bytes of a blob slot (6 or 7).
    pub fn blob(&self, slot: u16) -> Option<&[u8]> {
        match &self.blocks[self.block_index(slot)?].data {
            BlockData::Raw(r) => Some(r),
            BlockData::Track(_) => None,
        }
    }

    /// Create an empty track in `slot` the way the engine does
    /// (`NOTATOR.PRG` 0x1659c): the old sentinel block becomes the new track
    /// and a fresh sentinel, whose header is a copy of slot 0's, is appended.
    /// Returns `false` if the slot is already occupied or reserved.
    pub fn create_track(&mut self, slot: u16) -> bool {
        if slot < 2 || slot as usize >= SLOT_COUNT || self.block_index(slot).is_some() {
            return false;
        }
        let template = match &self.blocks[0].data {
            BlockData::Track(t) => t.header,
            BlockData::Raw(_) => return false,
        };
        let Some(si) = self.block_index(SLOT_SENTINEL) else {
            return false;
        };
        // Old sentinel -> the new track. The engine only sets header byte 2
        // and rewrites the end-mark long; everything else is left as it was.
        self.blocks[si].slot = slot;
        if let BlockData::Track(t) = &mut self.blocks[si].data {
            t.header[2] = TRACK_HEADER_LEN as u8;
            t.events.clear();
            t.leading_ext.clear();
            t.trailer.clear();
            t.end_mark[..4].copy_from_slice(&[0x7F, 0xFF, 0xFF, 0xFF]);
        }
        self.blocks.push(Block {
            slot: SLOT_SENTINEL,
            data: BlockData::Track(TrackBlock::empty(template)),
        });
        true
    }

    /// Delete the block owned by `slot` (`NOTATOR.PRG` 0x150d2). The slot
    /// becomes empty. Slots 0 and 1 cannot be deleted.
    pub fn delete_block(&mut self, slot: u16) -> bool {
        if slot < 2 {
            return false;
        }
        match self.block_index(slot) {
            Some(i) => {
                self.blocks.remove(i);
                true
            }
            None => false,
        }
    }
}
