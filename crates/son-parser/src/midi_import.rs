//! Standard MIDI File (`.MID`) importer matching Notator SL 3.21 (`C:0x3f328`).
//!
//! Mirrors Notator SL 3.21's exact SMF Format 0 / Format 1 import semantics:
//! - Rejects SMF Format >= 2 and SMPTE (negative) division.
//! - Does **not** split Format 0 tracks by channel.
//! - Places each non-empty `MTrk` into the next free slot starting at
//!   `track_slot(pattern, 0)` up to `SLOT_COUNT - 1`; empty conductor tracks
//!   (0 emitted events) do not consume a slot.
//! - Scales timestamps via unsigned truncating division:
//!   `notator_tick = (abs_smf * notator_ppqn) / file_ppqn + 0x1E00`
//!   where `notator_ppqn` is `384` in 1/1536 mode (`params[0x32F] != 0`) or `192`.
//! - Writes the first Tempo (`FF 51`) to `params[0x3F0]` (`bpm * 10000`) and
//!   subsequent tempos as in-track `0x70`/`0x78 d1=1` events (never Slot 15).
//! - Writes the first Time Signature (`FF 58`) to `params[0x1C]`/`params[0x1E]`
//!   and ignores subsequent ones (never Slot 15).
//! - Ignores Key Signature (`FF 59`) and SysEx escape (`F7`).
//! - Never touches Undo (`SLOT_UNDO`) and never sorts events.
//!
//! See `docs/re/11-file-ops-midi.md` for full reverse-engineering details.

use std::fmt;

use crate::image::*;

/// Errors returned by [`import_midi`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MidiImportError {
    /// Missing or truncated `MThd` / `MTrk` chunk.
    Truncated,
    /// SMF format is not 0 or 1 (Notator SL 3.21 rejects Format 2).
    UnsupportedFormat(u16),
    /// SMPTE timecode division (bit 15 set), which Notator SL 3.21 rejects.
    SmpteUnsupported,
    /// Target pattern index is out of range.
    InvalidPattern,
}

impl fmt::Display for MidiImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MidiImportError::Truncated => write!(f, "truncated or malformed MIDI file"),
            MidiImportError::UnsupportedFormat(fmt) => {
                write!(f, "unsupported SMF format {fmt} (only 0 and 1 supported)")
            }
            MidiImportError::SmpteUnsupported => {
                write!(f, "SMPTE timecode division is not supported by Notator 3.21")
            }
            MidiImportError::InvalidPattern => write!(f, "invalid target pattern"),
        }
    }
}

impl std::error::Error for MidiImportError {}

/// Summary of tracks imported by [`import_midi`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct MidiImportReport {
    /// SMF format (0 or 1).
    pub format: u16,
    /// Original SMF ticks per quarter note.
    pub file_ppqn: u16,
    /// Destination slots populated by the import.
    pub imported_slots: Vec<u16>,
}

/// Data byte counts per MIDI status nibble `0x8..=0xF` (`DAT_00047620`).
const MIDI_DATA_LEN: [u8; 8] = [2, 2, 2, 2, 1, 1, 2, 2];

/// Reset bytes `0x00..0x2B` of a track header the way `C:0x144de(-99, slot, 0)` does
/// (preserving byte `0x2B`, which `C:0x144de`'s `subq #1,D0; bne` loop leaves untouched).
fn reset_midi_template_header(hdr: &mut [u8; TRACK_HEADER_LEN]) {
    let preserved_2b = hdr[0x2B];
    hdr.fill(0);
    hdr[0x02] = TRACK_HEADER_LEN as u8;
    hdr[0x03] = 0;
    hdr[0x04] = 0x0A;
    hdr[0x16..0x1E].copy_from_slice(b"        ");
    hdr[0x20..0x27].copy_from_slice(&[0x9C, 0x22, 0x20, 0x39, 0x38, 0x00, 0x80]);
    hdr[0x2B] = preserved_2b;
}

/// Read a MIDI variable-length quantity from `data[*pos..end]`, returning `(value, bytes_read)`.
fn read_vlq(data: &[u8], pos: &mut usize, end: usize) -> Option<(u32, usize)> {
    let mut val = 0u32;
    let mut count = 0usize;
    while *pos < end && count < 4 {
        let b = data[*pos];
        *pos += 1;
        count += 1;
        val = (val << 7) | (b & 0x7F) as u32;
        if b & 0x80 == 0 {
            return Some((val, count));
        }
    }
    None
}

/// Copy a NUL-terminated C string into `dst` (`strcpy` semantics, matching `C:0x4239e`).
fn strcpy_into(dst: &mut [u8], src: &[u8]) {
    for (d, &s) in dst.iter_mut().zip(src.iter()) {
        *d = s;
        if s == 0 {
            break;
        }
    }
}

/// Import a Standard MIDI File (`.MID`) into `img` starting at `pattern`
/// (`C:0x3f328` -> `C:0x3f3d2` -> `C:0x3f55c`).
pub fn import_midi(
    img: &mut SonImage,
    pattern: u16,
    smf: &[u8],
) -> Result<MidiImportReport, MidiImportError> {
    if pattern >= PATTERN_COUNT {
        return Err(MidiImportError::InvalidPattern);
    }

    // Pre-scan MThd so invalid/SMPTE/Format-2 files fail before mutating `img`.
    let mut scan = 0usize;
    let mut found_mthd: Option<(u16, u16)> = None;
    while scan + 8 <= smf.len() {
        let tag = &smf[scan..scan + 4];
        let len = u32::from_be_bytes([smf[scan + 4], smf[scan + 5], smf[scan + 6], smf[scan + 7]])
            as usize;
        let body = scan + 8;
        if body.checked_add(len).is_none_or(|e| e > smf.len()) {
            break;
        }
        if tag == b"MThd" {
            if len < 6 {
                return Err(MidiImportError::Truncated);
            }
            let format = u16::from_be_bytes([smf[body], smf[body + 1]]);
            let division = i16::from_be_bytes([smf[body + 4], smf[body + 5]]);
            if division < 0 {
                return Err(MidiImportError::SmpteUnsupported);
            }
            if format > 1 {
                return Err(MidiImportError::UnsupportedFormat(format));
            }
            found_mthd = Some((format, division as u16));
            break;
        }
        scan = body + len;
    }
    let Some((format, raw_div)) = found_mthd else {
        return Err(MidiImportError::Truncated);
    };

    // Reset Slot 0 and Slot 1 template headers (C:0x3f374..0x3f386).
    let mut slot0_hdr = [0u8; TRACK_HEADER_LEN];
    if let Some(i) = img.block_index(SLOT_EMPTY) {
        if let BlockData::Track(t) = &mut img.blocks[i].data {
            reset_midi_template_header(&mut t.header);
            slot0_hdr = t.header;
        }
    }
    if let Some(i) = img.block_index(SLOT_SENTINEL) {
        if let BlockData::Track(t) = &mut img.blocks[i].data {
            reset_midi_template_header(&mut t.header);
        }
    }

    let notator_ppqn: u64 = if img.param_u8(0x32F) != 0 { 384 } else { 192 };
    let mut file_ppqn: u64 = 192;
    let mut first_tempo = true;
    let mut first_timesig = true;
    let mut next_slot = track_slot(pattern, 0);
    let mut cur_slot1_hdr = slot0_hdr;
    let mut meta_buf = [0u8; 500];
    // Shared 6-word engine unpacked event register array (`*0x4b10e`..`+10`,
    // `E[0]` = status/ext0, `E[1]` = d1/ext1, `E[2]` = d2/ext2, `E[3..5]` = ext3..5).
    // Persists across `MTrk` chunks; only `regs[0]` is reset to `0x80` per `MTrk`.
    let mut regs = [0x80u8, 0, 0, 0, 0, 0];
    let mut report = MidiImportReport {
        format,
        file_ppqn: if raw_div >= 1 { raw_div } else { 192 },
        imported_slots: Vec::new(),
    };

    let mut pos = 0usize;
    while pos + 8 <= smf.len() {
        let tag = &smf[pos..pos + 4];
        let chunk_len =
            u32::from_be_bytes([smf[pos + 4], smf[pos + 5], smf[pos + 6], smf[pos + 7]]) as usize;
        pos += 8;
        let Some(chunk_end) = pos.checked_add(chunk_len) else {
            break;
        };
        if chunk_end > smf.len() {
            break;
        }

        if tag == b"MThd" {
            if chunk_len >= 6 {
                let fmt = u16::from_be_bytes([smf[pos], smf[pos + 1]]);
                let div = i16::from_be_bytes([smf[pos + 4], smf[pos + 5]]);
                if div < 0 || fmt > 1 {
                    break;
                }
                file_ppqn = if div >= 1 { div as u64 } else { 192 };
                if fmt == 1 {
                    next_slot = track_slot(pattern, 0);
                }
            }
            pos = chunk_end;
            continue;
        }

        if tag != b"MTrk" {
            pos = chunk_end;
            continue;
        }

        // Advance to next empty slot (C:0x3f40a..0x3f420).
        while (next_slot as usize) < SLOT_COUNT && img.block_index(next_slot).is_some() {
            next_slot += 1;
        }
        if (next_slot as usize) >= SLOT_COUNT {
            break;
        }

        // Parse MTrk into Slot 1 buffer (C:0x3f55c).
        let mut unnamed = true;
        let mut name_buf = [0u8; 9];
        let mut events: Vec<Event> = Vec::new();

        let mut abs_smf: u64 = 0;
        regs[0] = 0x80;
        let mut arg_count: u8 = 2;
        let mut cpos = pos;

        while cpos < chunk_end {
            let Some((delta, _)) = read_vlq(smf, &mut cpos, chunk_end) else {
                break;
            };
            abs_smf = abs_smf.wrapping_add(delta as u64);
            let tick = (((abs_smf.wrapping_mul(notator_ppqn)) / file_ppqn) as u32)
                .wrapping_add(TICK_ORIGIN)
                & 0x000F_FFFF;

            // Inner loop handles status byte followed by data bytes on the same delta.
            while cpos < chunk_end {
                let b = smf[cpos];
                cpos += 1;

                if b < 0x80 {
                    // Channel message data byte (using current or running status in regs[0]).
                    regs[1] = b;
                    if arg_count == 2 {
                        if cpos >= chunk_end {
                            break;
                        }
                        regs[2] = smf[cpos];
                        cpos += 1;
                    }
                    events.push(Event::new(
                        regs[0] >> 4,
                        regs[1],
                        tick,
                        regs[2],
                        regs[0] & 0x0F,
                        0x10,
                    ));
                    break;
                }

                if b == 0xFF {
                    // Meta event (C:0x3f654..0x3f8d7).
                    if cpos >= chunk_end {
                        break;
                    }
                    let meta_type = smf[cpos];
                    cpos += 1;
                    let Some((raw_len, _)) = read_vlq(smf, &mut cpos, chunk_end) else {
                        break;
                    };
                    let raw_len = raw_len as usize;
                    let avail = chunk_end.saturating_sub(cpos);
                    let total_take = raw_len.min(avail);
                    let stored_len = total_take.min(500);
                    meta_buf[..stored_len].copy_from_slice(&smf[cpos..cpos + stored_len]);
                    cpos += total_take;

                    match meta_type {
                        0x20 => {
                            // MIDI Channel Prefix -> slot1.hdr[3] = ch + 1.
                            cur_slot1_hdr[0x03] = meta_buf[0].wrapping_add(1);
                        }
                        0x03 | 0x01 | 0x02 | 0x05 | 0x06 | 0x07 => {
                            if meta_type == 0x03 && !unnamed {
                                // Subsequent Track Name meta events are ignored.
                            } else {
                                let mut emit_text = true;
                                if unnamed {
                                    unnamed = false;
                                    name_buf[..8].copy_from_slice(&meta_buf[..8]);
                                    name_buf[8] = 0;
                                    if stored_len <= 8 {
                                        emit_text = false;
                                    }
                                }
                                if emit_text {
                                    let d1 = if meta_type == 0x05 { 0x3D } else { 0x3C };
                                    let mut ev = Event::new(7, d1, tick, 0, 0, 0x10);
                                    regs = [0x40, 0x4C, 0, 0, 0, 0];
                                    ev.ext.push(Event::pack_ext(regs, 6));
                                    let mut idx = 0usize;
                                    let mut chunk_pos = 0usize;
                                    while idx < stored_len {
                                        regs[chunk_pos] = meta_buf[idx];
                                        chunk_pos += 1;
                                        idx += 1;
                                        if chunk_pos >= 6 || idx == stored_len {
                                            if chunk_pos > 0 {
                                                ev.ext.push(Event::pack_ext(regs, chunk_pos as u8));
                                            }
                                            chunk_pos = 0;
                                        }
                                    }
                                    events.push(ev);
                                }
                            }
                        }
                        0x2F => {
                            // End of Track: exit MTrk loop immediately.
                            cpos = chunk_end;
                        }
                        0x51 => {
                            // Set Tempo (C:0x3f808): signed 16-bit clamp [25, 250].
                            let us = u32::from_be_bytes([0, meta_buf[0], meta_buf[1], meta_buf[2]]);
                            if let Some(raw_bpm) = 60_000_000u32.checked_div(us) {
                                let bpm = (raw_bpm as i16).clamp(25, 250) as u32;
                                if first_tempo {
                                    first_tempo = false;
                                    img.set_param_u32(0x3F0, bpm * 10_000);
                                } else {
                                    let ch = if bpm > 127 { 8 } else { 0 };
                                    regs[0] = 0x70 | ch;
                                    regs[1] = 1;
                                    regs[2] = (bpm & 0x7F) as u8;
                                    events.push(Event::new(7, 1, tick, regs[2], ch, 0x10));
                                }
                            }
                        }
                        0x58 => {
                            // Time Signature (C:0x3f88a).
                            let nn = if meta_buf[0] != 0 { meta_buf[0] } else { 4 };
                            let dd: u16 = match meta_buf[1] {
                                3 => 2,
                                4 => 4,
                                _ => 0,
                            };
                            if first_timesig {
                                first_timesig = false;
                                img.set_param_u16(0x1C, nn as u16);
                                img.set_param_u16(0x1E, dd);
                            }
                        }
                        _ => {}
                    }
                    break;
                }

                regs[0] = b;
                if b == 0xF0 {
                    // SysEx (C:0x3f8e0..0x3f972).
                    let Some((raw_len, _)) = read_vlq(smf, &mut cpos, chunk_end) else {
                        break;
                    };
                    let sysex_len = (raw_len as usize).min(chunk_end.saturating_sub(cpos));
                    if sysex_len < 3 {
                        cpos += sysex_len;
                    } else {
                        regs[1] = smf[cpos];
                        regs[2] = smf[cpos + 1];
                        cpos += 2;
                        let mut ev = Event::new(0xF, regs[1], tick, regs[2], 0, 0x10);
                        let mut rem = sysex_len - 2;
                        let mut k = 0usize;
                        while rem > 0 {
                            let sb = smf[cpos];
                            cpos += 1;
                            rem -= 1;
                            regs[k] = sb;
                            k += 1;
                            if k >= 6 || sb >= 0x80 || rem == 0 {
                                if sb >= 0x80 {
                                    k -= 1;
                                }
                                if k > 0 {
                                    ev.ext.push(Event::pack_ext(regs, k as u8));
                                }
                                k = 0;
                            }
                        }
                        events.push(ev);
                    }
                    break;
                }

                if b == 0xF7 {
                    // SysEx escape/continuation: skipped completely (C:0x3f974).
                    let Some((raw_len, _)) = read_vlq(smf, &mut cpos, chunk_end) else {
                        break;
                    };
                    let skip = (raw_len as usize).min(chunk_end.saturating_sub(cpos));
                    cpos += skip;
                    break;
                }

                // Channel status byte 0x80..0xEF: loop again to read its first data byte.
                arg_count = MIDI_DATA_LEN[((b >> 4) - 8) as usize];
            }
        }

        // Commit Slot 1 -> next_slot via trap #8 0x0b (only if >= 1 event).
        if !events.is_empty() {
            let mut blk = TrackBlock::empty(cur_slot1_hdr);
            blk.events = events;
            if unnamed {
                strcpy_into(&mut blk.header[0x16..0x1F], b"*MIDIFIL\0");
            } else {
                strcpy_into(&mut blk.header[0x16..0x1F], &name_buf);
            }
            let at = img.block_index(SLOT_SENTINEL).unwrap_or(img.blocks.len());
            img.blocks.insert(at, Block { slot: next_slot, data: BlockData::Track(blk) });
            report.imported_slots.push(next_slot);
            // trap 0x0b refreshes Slot 1 header from Slot 0 after a commit.
            cur_slot1_hdr = slot0_hdr;
        }

        pos = chunk_end;
    }

    Ok(report)
}
