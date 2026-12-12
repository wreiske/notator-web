//! What Notator SL 3.21 does to a song when it loads it, so that a song
//! written by an older version can be brought to the form 3.21 saves.
//!
//! Two routines run on load: `post_load_fixups` (`C:0x185f2`, see
//! docs/re/01-file-layout.md section 5) and the header refresh `C:0x13fa4`
//! (docs/re/02-header-fields.md section 4). Applying [`upgrade`] to a file
//! gives what 3.21 writes when that file is loaded and saved again, apart
//! from the fields the program stamps on every save.

use crate::image::*;

/// Size of the setup block (slot 7) written by 3.16 and 3.21.
pub const SETUP_SIZE: usize = 0x39EE;
/// Size of the setup block written by older programs (version 1).
const SETUP_SIZE_V1: usize = 0x1EAA;
const HDR: usize = TRACK_HEADER_LEN;

/// What [`upgrade`] changed.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct UpgradeReport {
    /// The file was changed at all.
    pub changed: bool,
    /// Setup block size before (0 if there was none).
    pub setup_size_before: usize,
    /// Setup block version byte before (0 if there was none).
    pub setup_version_before: u8,
    /// Steps that did something, by the letters of the write-up.
    pub steps: Vec<String>,
}

fn be16(b: &[u8], o: usize) -> i16 {
    i16::from_be_bytes([b[o], b[o + 1]])
}

fn setup_mut(img: &mut SonImage) -> Option<&mut Vec<u8>> {
    let i = img.block_index(SLOT_SETUP)?;
    match &mut img.blocks[i].data {
        BlockData::Raw(r) if r.len() >= HDR + 6 => Some(r),
        _ => None,
    }
}

/// Insert `n` zero bytes before a raw block's end mark.
fn grow(raw: &mut Vec<u8>, to: usize) {
    if raw.len() < to {
        let at = raw.len() - 6;
        raw.splice(at..at, std::iter::repeat_n(0u8, to - raw.len()));
    }
}

/// A legacy conversion also reinitializes the labels on ports B through D.
/// Let the editor ask before overwriting a musician's instrument names.
pub fn upgrade_resets_channel_names(img: &SonImage) -> bool {
    img.blocks.iter().any(|block| {
        matches!(&block.data, BlockData::Track(t) if t.header[2] == LEGACY_TRACK_HEADER_LEN as u8)
    }) && (1..=3).any(|port| {
        (1..=16).any(|ch| !matches!(img.channel_name(port, ch).as_str(), "" | "* ExPort"))
    })
}

/// Bring a song to the form Notator SL 3.21 gives it on load.
pub fn upgrade(img: &mut SonImage) -> UpgradeReport {
    let before = img.clone();
    let mut rep = UpgradeReport::default();
    if let Some(r) = img.blob(SLOT_SETUP) {
        rep.setup_size_before = r.len();
        rep.setup_version_before = r.get(HDR + 0xFF).copied().unwrap_or(0);
    }
    let step = |s: &str, rep: &mut UpgradeReport| rep.steps.push(s.to_string());

    // (a) printer block of an old .PRT (C:0x2b0fc).
    if let Some(i) = img.block_index(SLOT_PRINTER) {
        if let BlockData::Raw(r) = &mut img.blocks[i].data {
            if r.len() > HDR + 0x190 && r[HDR + 9] == 0 {
                r[HDR + 9] = 1;
                // Open 0x92 bytes at body+0xFC; a memmove leaves the old
                // bytes in the gap, most of which are then overwritten.
                let at = HDR + 0xFC;
                let gap: Vec<u8> = r[at..at + 0x92].to_vec();
                r.splice(at..at, gap);
                for b in &mut r[HDR + 0x10A..HDR + 0x16A] {
                    *b = 0xFF;
                }
                for b in &mut r[HDR + 0x16A..HDR + 0x190] {
                    *b = 0;
                }
                step("a", &mut rep);
            }
        }
    }

    // (c) tempo long from the old word.
    if (img.param_u32(0x3F0) as i32) < 250_000 {
        img.set_param_u32(0x3F0, img.param_u16(6) as u32 * 10_000);
        step("c", &mut rep);
    }

    // (d) no setup block: create it with the program's defaults. The
    // template already holds the result of (e) to (j) on the new block;
    // only the parts of (i) outside the block remain.
    let created = img.block_index(SLOT_SETUP).is_none();
    if created {
        create_setup(img);
        step("d", &mut rep);
    }

    if let Some(r) = setup_mut(img) {
        // (e), (f) grow the block with zeros before its end mark.
        if r.len() < SETUP_SIZE_V1 {
            grow(r, SETUP_SIZE_V1);
            r[HDR + 0xFF] = 1;
            r[HDR + 0x1B11..HDR + 0x1B11 + 0x1A].copy_from_slice(&SETUP_V1_TEXT);
            step("e", &mut rep);
        }
        if r.len() < SETUP_SIZE {
            grow(r, SETUP_SIZE);
            step("f", &mut rep);
        }
        let b = &mut r[HDR..];
        // (g)
        if (b[0xFF] as i8) < 3 {
            b[0xFF] = 3;
            step("g", &mut rep);
        }
        if be16(b, 0x1288) < 6 {
            b[0x1288..0x128A].copy_from_slice(&0x13u16.to_be_bytes());
            b[0x128E..0x1290].copy_from_slice(&0x64u16.to_be_bytes());
            step("g2", &mut rep);
        }
        // (h) default tables.
        if staff_defaults(b) {
            step("h1", &mut rep);
        }
        if b[0x283C + 0x3B] == 0 {
            b[0x283C..0x283C + 8 * 0x3C].copy_from_slice(adaptive_defaults());
            step("h2", &mut rep);
        }
        if b[0x283B] == 0 {
            b[0x283B] = 2;
            for (o, v) in [(0x27B0, 1), (0x27B1, 1), (0x27B2, 1), (0x27B4, 2), (0x27B5, 2), (0x27B6, 3), (0x27B7, 1), (0x27B8, 1), (0x2810, 1), (0x2811, 1), (0x2813, 1), (0x2814, 1), (0x2826, 0x1E), (0x2827, 0xF), (0x2836, 1), (0x2837, 2)] {
                b[o] = v;
            }
            step("h3", &mut rep);
        }
        // (i)
        let i_step = (b[0xFF] as i8) < 0x1F || created;
        if i_step {
            b[0xFF] = 0x1F;
            b[0x1283] = 3;
        }
        // (j)
        if b[0x1310] == 0 {
            for k in (0..0x800).step_by(16) {
                b[0x1310 + k] = 0xF0;
                b[0x131F + k] = 0x7F;
                if k >= 0x400 {
                    b[0x131E + k] = 0x80;
                }
            }
            step("j", &mut rep);
        }
        if i_step {
            img.set_param_u8(0x3F6, 1);
            img.set_param_u8(0x3F7, 3);
            // Every slot whose block has a 0x2C header; empty slots point at
            // slot 0's block, so slot 0 is included.
            for h in track_headers(img) {
                if h[0x20] & 0x40 == 0 {
                    h[0x2B] &= 0x7F;
                }
            }
            step("i", &mut rep);
        }
    }

    // (k) C:0x18a5e expands old tracks, including the shared empty model.
    // N:0x165d4 rebuilds the scratch header from that model. The display
    // defaults have already been applied in memory by TrackBlock::parse.
    let mut converted = false;
    for block in &mut img.blocks {
        if let BlockData::Track(track) = &mut block.data {
            if track.header[2] == LEGACY_TRACK_HEADER_LEN as u8 {
                track.header[2] = TRACK_HEADER_LEN as u8;
                converted = true;
            }
        }
    }
    if converted {
        if let Some(Block {
            data: BlockData::Track(template),
            ..
        }) = img.blocks.first()
        {
            let header = template.header;
            if let Some(sentinel) = img.track_mut(SLOT_SENTINEL) {
                sentinel.header = header;
            }
        }
        // C:0x18a36 runs the ExPort initialization only on conversion.
        // This is an explicit upgrade. A normal open/save retains user names.
        img.set_param_u8(0x32c, 7);
        img.set_param_u8(0x32d, 0x18);
        for i in 17..=64 {
            let start = 0x64 + i * 9;
            img.params[start..start + 9].copy_from_slice(b"* ExPort\0");
        }
        step("legacy track headers", &mut rep);
    }
    // An out-of-range word at block+0x14 becomes 0.
    for blk in img.blocks.iter_mut() {
        let h: &mut [u8] = match &mut blk.data {
            BlockData::Track(t) => &mut t.header,
            BlockData::Raw(r) if r.len() >= HDR => &mut r[..HDR],
            _ => continue,
        };
        if !(0..0x650).contains(&be16(h, 0x14)) {
            h[0x14] = 0;
            h[0x15] = 0;
        }
    }

    // Font path (C:0x3b790 via C:0x3ee9c): when it differs from the
    // previous song's, a stored path is cut back to its last '\'.
    if let Some(r) = setup_mut(img) {
        let path = &mut r[HDR + 0x2650..HDR + 0x2650 + 0x40];
        let len = path.iter().position(|&c| c == 0).unwrap_or(path.len());
        if len > 0 {
            if let Some(slash) = path[..len].iter().rposition(|&c| c == b'\\') {
                if slash + 1 < len {
                    path[slash + 1..len].fill(0);
                    step("font path", &mut rep);
                }
            }
        }
    }

    header_refresh(img);

    rep.changed = *img != before;
    if rep.changed && rep.steps.is_empty() {
        rep.steps.push("header".into());
    }
    rep
}

/// Headers of the blocks the program treats as tracks in its slot loops
/// (header byte 2 = 0x2C), including blocks too damaged to decode; not the
/// sentinel, which the loops (slots 2..0x64F) do not reach.
fn track_headers(img: &mut SonImage) -> impl Iterator<Item = &mut [u8]> {
    img.blocks.iter_mut().filter(|b| b.slot != SLOT_SENTINEL).filter_map(|b| {
        let h: &mut [u8] = match &mut b.data {
            BlockData::Track(t) => &mut t.header,
            BlockData::Raw(r) if r.len() >= HDR => &mut r[..HDR],
            _ => return None,
        };
        (h[2] == HDR as u8).then_some(h)
    })
}

/// The load-time part of `C:0x13fa4` that writes the header.
fn header_refresh(img: &mut SonImage) {
    if (img.param_u8(0x340) as i8) < 1 {
        for i in 0..16 {
            img.set_param_u8(0x330 + i, i as u8);
            img.set_param_u8(0x340 + i, 99);
            img.set_param_u8(0x350 + i, 0x30);
            img.set_param_u8(0x360 + i, 100);
        }
    }
    // The score module's start-up (FTN 0x18558): a score window offset
    // below its minimum (10, FTN 0x17f42) becomes 50.
    if (img.param_u16(0x3C) as i16) < 10 {
        img.set_param_u16(0x3C, 50);
    }
    if img.param_u16(0x40) == 0 {
        img.set_param_u16(0x40, 50);
    }
    if img.param_u16(0x5A) & 0x0F00 == 0 {
        img.set_param_u16(0x5A, 0x3315);
    }
    if img.param_u32(0x3E8) & 0xFF00_0000 == 0 {
        img.set_param_u32(0x3E4, 0xC00);
        img.set_param_u32(0x3E8, 0x0100_0104);
    }
    // C:0x2b274: "Print Key" seeded from "Print Clef" once.
    let v = img.param_u8(0x3EA);
    if v & 8 == 0 {
        img.set_param_u8(0x3EA, (v & 1) | ((img.param_u8(0x3F7) << 1) & 6) | 8);
    }
}

/// `C:0x23034`: eight pages of 16 staff records at body 0x1E50 + 0x100·p,
/// headers at body 0x1E10 + 8·p. Pages are visited from 7 down to 0; the
/// first one already set ends the routine (`bne.w 0x2310c`), so the final
/// writes to page 0's records and page 1's header only happen when every
/// page was empty.
fn staff_defaults(b: &mut [u8]) -> bool {
    let before = b[0x1E10..0x2650].to_vec();
    for p in (0..8).rev() {
        let h = 0x1E10 + 8 * p;
        if b[h + 2] != 0 {
            return b[0x1E10..0x2650] != before[..];
        }
        b[h + 1] = 3;
        b[h + 2] = 8;
        b[h + 4] = 0x4C;
        for r in 0..16 {
            let o = 0x1E50 + 0x100 * p + 0x10 * r;
            b[o + 8..o + 16].copy_from_slice(&STAFF_NAME);
            b[o] = 0x60;
            b[o + 2] = 4;
            b[o + 7] = 0x10;
        }
    }
    for r in 0..16 {
        let o = 0x1E50 + 0x10 * r;
        b[o] = 0x90;
        b[o + 1] = 0x24 + r as u8;
    }
    let o = 0x1E50 + 0x100;
    b[o] = 0xB0;
    b[o + 1] = 7;
    b[o + 0x10] = 0xB0;
    b[o + 0x11] = 1;
    b[o + 0x20] = 0xD0;
    b[o + 0x30] = 0xE0;
    b[0x1E18 + 2] = 0x10;
    b[0x1E18 + 4] = 0x0C;
    b[0x1E10..0x2650] != before[..]
}

/// Create the setup block for a song without one (`C:0x18654`), and give
/// every 0x2C-header block the track header defaults set there.
///
/// 3.21 creates the same block for every such song (14 corpus songs), so it
/// is taken from a 3.21 save: the result of steps (d) to (j) on an empty
/// block. The block is made from the old sentinel, so it keeps the
/// sentinel's last word (after its end mark), and the fresh sentinel gets 0
/// there (checked on DEADNITE.SON, whose sentinel ends in 0x3580).
fn create_setup(img: &mut SonImage) {
    for h in track_headers(img) {
        h[0x27] = 0x21;
        h[0x2A] = 2;
        h[0x2B] = 0x23;
    }
    // The block is made from the sentinel, as a new track is: it goes
    // before the sentinel at the end of the heap.
    let at = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
    let mut data = SETUP_321.to_vec();
    if let Some(Block { data: BlockData::Track(t), .. }) = img.blocks.get_mut(at) {
        let n = data.len();
        data[n - 2..].copy_from_slice(&t.end_mark[4..6]);
        t.end_mark[4..6].fill(0);
    }
    img.blocks.insert(at, Block { slot: SLOT_SETUP, data: BlockData::Raw(data) });
}

/// The setup block 3.21 creates (0x39EE bytes, tail bytes zeroed).
pub(crate) static SETUP_321: &[u8; SETUP_SIZE] = include_bytes!("data/setup_321.bin");
const STAFF_NAME: [u8; 8] = *b"  Name  ";
const SETUP_V1_TEXT: [u8; 0x1A] = *b"These faders are definable";

fn adaptive_defaults() -> &'static [u8] {
    &SETUP_321[HDR + 0x283C..HDR + 0x283C + 8 * 0x3C]
}
