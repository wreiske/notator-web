//! Extract One Channel, Demix All Channels and Mixdown 16 Tracks from
//! Notator SL 3.21's Functions menu (`CREATOR.RSC`, `C:`; engine traps in
//! `NOTATOR.PRG`, `N:`).
//!
//! Unlike the functions in the parent module, Extract and Demix edit the
//! source track in place (no undo copy) and write the extracted events into
//! new tracks the way the engine fills its scratch block: the old sentinel
//! becomes the new track and a fresh sentinel is appended (trap 0x2b appends
//! a record to the scratch block, trap 0x0b commits it).

use super::{compact, mark_deleted, place_loop_marker, resort};
use crate::image::*;

/// `C:0x1a8ee`: the slot owns a block of its own (it may hold no events).
pub(crate) fn occupied(img: &SonImage, slot: u16) -> bool {
    slot != SLOT_EMPTY && img.block_index(slot).is_some()
}

/// The Extract worker (`C:0x2d4d2(src, dst, channel)`), `channel` 0..=15.
///
/// Nothing happens unless `src` holds a block with events and `dst` has no
/// block. Every lead event with status 8..=0xE on `channel` is appended,
/// with its extension records, to the scratch block (trap 0x2b) and marked
/// deleted in `src` (trap 0x23). The scratch is committed as `dst`
/// (trap 0x0b): a new block at the end of the heap. Its header is `src`'s
/// (`C:0x313d6` copies bytes 0..0x16 and 0x1F..0x2C) with the name
/// `*EXTRACT` and a terminating NUL in byte 0x1E (strcpy of `C:0x46705`), and
/// CHANNEL = `(src CHANNEL & 0xE0) + channel + 1`. Then `src` is compacted in
/// place (trap 0x22), with no undo copy, and the loop marker of `dst` is
/// placed (`C:0x2fb70`). When no event matched, trap 0x0b refuses the empty
/// scratch block and no track is created (`src` is still compacted).
/// Returns whether `dst` was created.
fn extract_worker(img: &mut SonImage, src: u16, dst: u16, channel: u8) -> bool {
    if !occupied(img, src) || occupied(img, dst) {
        return false;
    }
    let Some(s) = img.track(src) else {
        return false;
    };
    if s.events.is_empty() {
        return false;
    }
    let mut s = s.clone();
    let mut moved = Vec::new();
    for e in &mut s.events {
        let st = e.status();
        if (8..=0xE).contains(&st) && e.channel() == channel {
            moved.push(e.clone());
            mark_deleted(e);
        }
    }
    // Trap 0x0b refuses an empty scratch block: no track is created.
    let created = !moved.is_empty();
    if created {
        let mut header = s.header;
        header[0x16..0x1E].copy_from_slice(b"*EXTRACT");
        header[0x1E] = 0;
        header[3] = (s.header[3] & 0xE0).wrapping_add(channel + 1);
        img.create_track(dst);
        let d = img.track_mut(dst).expect("just created");
        d.header = header;
        d.events = moved;
    }
    compact(&mut s);
    *img.track_mut(src).expect("checked above") = s;
    place_loop_marker(img, dst);
    created
}

/// Extract One Channel (`C:0x2db96`): move the events of MIDI channel
/// `channel` (1..=16, as in the dialog) from track `src` into the empty slot
/// `dst`. The dialog (`C:0x339e6`, defaults: the selected track and its
/// CHANNEL, 1 if that is 0 or above 16) supplies the three values; `src ==
/// dst` is refused. See [`extract_worker`] for the rules. Returns false if
/// nothing was done.
pub fn extract_channel(img: &mut SonImage, src: u16, dst: u16, channel: u8) -> bool {
    if src == dst || !(1..=16).contains(&channel) {
        return false;
    }
    extract_worker(img, src, dst, channel - 1)
}

/// Demix All Channels (`C:0x2daa6`): split track `slot` into the 16 tracks
/// of its pattern, channel *n* (0-based) going to track *n*.
///
/// For each *n* in order, except the source's own track (whose channel stays
/// where it is): if track *n* has a block, the program asks (`C:0x3379a`,
/// alert `C:0x46755`); `skip_occupied` is the answer: true (button 1) skips
/// that track, false stops Demix there. Otherwise the Extract worker
/// ([`extract_worker`]) moves channel *n* into a new track *n* (none is
/// created for a channel without events). After each *n* the
/// loop marker of track *n* is placed (`C:0x2fb70`), including the source
/// track and skipped tracks. Returns false if `slot` has no block.
pub fn demix_channels(img: &mut SonImage, slot: u16, skip_occupied: bool) -> bool {
    if slot < SLOT_FIRST_TRACK || !occupied(img, slot) {
        return false;
    }
    let base =
        SLOT_FIRST_TRACK + (slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN * TRACKS_PER_PATTERN;
    for n in 0..TRACKS_PER_PATTERN {
        let dst = base + n;
        if dst as usize >= SLOT_COUNT {
            break;
        }
        if dst != slot {
            if occupied(img, dst) {
                if !skip_occupied {
                    return true;
                }
            } else {
                extract_worker(img, slot, dst, n as u8);
            }
        }
        place_loop_marker(img, dst);
    }
    true
}

/// Status byte as the program unpacks it: status nibble and channel.
fn status_byte(e: &Event) -> u8 {
    (e.lead[1] & 0xF0) | (e.lead[5] & 0x0F)
}

/// Trap 0x1d (`N:0x15292`): the note-off that ends a note-on at `on`,
/// searched among the following lead records for `key` on `channel` (taken
/// from the unpacked event, which may differ from the record). Note-ons
/// (status 9, velocity ≠ 0) of the same key and channel nest. A note-off is
/// status 8, or status 9 with velocity 0.
fn find_off(ev: &[Event], on: usize, key: u8, channel: u8) -> Option<usize> {
    let mut depth = 1;
    for (j, e) in ev.iter().enumerate().skip(on + 1) {
        if e.data1() != key {
            continue;
        }
        let s = status_byte(e);
        if s == 0x90 | channel && e.data2() != 0 {
            depth += 1;
            continue;
        }
        if s == 0x90 | channel || s == 0x80 | channel {
            depth -= 1;
            if depth == 0 {
                return Some(j);
            }
        }
    }
    None
}

/// One pass of `C:0x22ef2` over the note-ons (status nibble 9 in byte 1,
/// velocity ≠ 0) with a key in 1..=126; returns the highest such key seen
/// before the pass. With `shift`, the key is moved by it and brought back
/// into 1..=126 in octave steps, and the note-off found by trap 0x1d (with
/// the key before the move) gets the same key.
fn transpose_pass(ev: &mut [Event], shift: Option<i16>) -> i16 {
    let mut max = 0;
    for i in 0..ev.len() {
        let e = &ev[i];
        if e.lead[1] & 0xF0 != 0x90 || e.data2() == 0 {
            continue;
        }
        let k = e.lead[0] as i16;
        if k == 0 || k >= 0x7F {
            continue;
        }
        max = max.max(k);
        let Some(d) = shift else { continue };
        let mut n = k + d;
        while n >= 0x7F {
            n -= 12;
        }
        while n <= 0 {
            n += 12;
        }
        if let Some(j) = find_off(ev, i, k as u8, e.channel()) {
            if ev[j].position() > 0 {
                ev[j].set_data1(n as u8);
            }
        }
        ev[i].lead[0] = n as u8;
    }
    max
}

/// What [`normalize`] writes into the events, from a track's playback
/// parameters (`C:0x1a1ac`).
struct Normal {
    /// Channel 0..=15 for CHANNEL ≠ 0 ("original").
    channel: Option<u8>,
    transpose: i16,
    velocity: i16,
    compress: i16,
    /// LOWEST..=HIGHEST, for HIGHEST ≠ 0.
    range: Option<(i16, i16)>,
    delay: i64,
}

/// `C:0x2f14a`: apply the parameters to the unpacked event at `i`
/// (`status`, `data1` as unpacked; the record still holds the old values).
fn apply_normal(ev: &mut [Event], i: usize, n: &Normal) {
    let e = &ev[i];
    let kind = status_byte(e) & 0xF0;
    let mut status = status_byte(e);
    let key = e.data1();
    let mut vel = e.data2() as i16;
    let mut pos = e.position() as i64;
    if n.delay != 0 {
        pos = (pos + n.delay).clamp(0, 0xFFFF0);
    }
    if let Some(c) = n.channel {
        status = kind | c;
    }
    if let Some((lo, hi)) = n.range {
        let k = key as i16;
        if ((kind == 0x90 && vel != 0) || kind == 0xA0) && (k < lo || k > hi) {
            // C:0x2f78c: a note-on takes its note-off along, searched with
            // the channel already changed.
            if kind == 0x90 {
                if let Some(j) = find_off(ev, i, key, status & 0x0F) {
                    mark_deleted(&mut ev[j]);
                }
            }
            mark_deleted(&mut ev[i]);
            return;
        }
    }
    let ok = vel != 0 && key != 0 && key < 0x7F;
    if n.compress != 0 && kind == 0x90 && ok {
        // C:0x2f24a
        vel = match n.compress {
            -2 => vel * 4 - 0xC0,
            -1 => vel * 2 - 0x40,
            1 => (vel >> 1) + 0x20,
            2 => (vel >> 2) + 0x30,
            3 => (vel >> 3) + 0x38,
            4 => 0x40,
            _ => vel,
        }
        .clamp(1, 0x7F);
    }
    if n.velocity != 0 && (kind == 0x80 || kind == 0x90) && ok {
        vel = (vel + n.velocity).clamp(1, 0x7F);
    }
    let f = ev[i].quant();
    let ext = std::mem::take(&mut ev[i].ext);
    ev[i] = Event::new(status >> 4, key, pos as u32, vel as u8, status & 0x0F, f);
    ev[i].ext = ext;
}

/// `C:0x19f0e(slot, other)` with `C:0x2ed00`: write the playback parameters
/// of track `slot` that differ from track `other`'s into its events, then
/// reset them in the header.
///
/// Compared (and, when different, applied and reset): CHANNEL (byte 3,
/// reset to its port bits), TRANSPOSE (5), VELOCITY (6), COMPRESS (7) and
/// DELAY (word 0x10); LOWEST/HIGHEST (9, 0xA) are applied when HIGHEST ≠ 0
/// and always reset to 0. Header values are read as signed bytes.
///
/// For a track with events (`C:0x2ed00`, in place): TRANSPOSE runs first as
/// three passes of `C:0x22ef2` (find the highest key *m*, move all keys by
/// `126 - m`, then by `TRANSPOSE - (126 - m)`, each time wrapping into
/// 1..=126 by octaves). Then each lead record in order:
/// * status 0xF*n* with data 0x43 (a Yamaha SysEx): velocity :=
///   `(velocity & 0x70) + c`, where `c` is the channel last set by this
///   routine (`stale`, also when CHANNEL is not applied now);
/// * status 0xA0..0xEF: [`apply_normal`];
/// * a note-on: [`apply_normal`] to it, then to its note-off (trap 0x1d with
///   the note-on's original key and channel).
///
/// Other events (orphan note-offs, pseudo events) are left alone. Finally
/// the track is compacted (trap 0x22) and sorted (trap 0x1e), even when
/// nothing was applied.
///
/// Checked against 3.21 for CHANNEL, TRANSPOSE, VELOCITY, COMPRESS (1, -1)
/// and DELAY. LOWEST/HIGHEST (0 in every corpus song), the other COMPRESS
/// values and the SysEx rule follow the code but were not met in a check.
fn normalize(img: &mut SonImage, slot: u16, other: u16, stale: &mut u8) {
    let Some(oh) = img.track(other).map(|t| t.header) else {
        return;
    };
    let Some(t) = img.track_mut(slot) else {
        return;
    };
    let h = t.header;
    let sb = |b: u8| b as i8 as i16;
    let ch = h[3] & 0x1F;
    let ch_flag = ch != 0 && h[3] != oh[3];
    let t_flag = h[5] != oh[5];
    let v_flag = h[6] != oh[6];
    let c_flag = h[7] != oh[7];
    let d_flag = h[0x10..0x12] != oh[0x10..0x12];
    let delay = i16::from_be_bytes([h[0x10], h[0x11]]) as i64;
    let n = Normal {
        channel: ch_flag.then(|| (ch - 1) & 0x0F),
        transpose: if t_flag { sb(h[5]) } else { 0 },
        velocity: if v_flag { sb(h[6]) } else { 0 },
        compress: if c_flag { sb(h[7]) } else { 0 },
        range: (h[0xA] != 0).then_some((sb(h[9]), sb(h[0xA]))),
        delay: if d_flag { delay } else { 0 },
    };
    if !t.events.is_empty() {
        if let Some(c) = n.channel {
            *stale = c;
        }
        let ev = &mut t.events;
        if n.transpose != 0 {
            let m = transpose_pass(ev, None);
            let d = 0x7E - m;
            transpose_pass(ev, Some(d));
            transpose_pass(ev, Some(n.transpose - d));
        }
        let mut i = 0;
        while i < ev.len() {
            let e = &ev[i];
            let s = status_byte(e);
            match s & 0xF0 {
                0xF0 => {
                    if e.data1() == 0x43 {
                        let v = (e.data2() & 0x70) + *stale;
                        ev[i].set_data2(v);
                    }
                }
                0xA0..=0xE0 => apply_normal(ev, i, &n),
                0x90 if e.data2() != 0 => {
                    let (key, channel) = (e.data1(), e.channel());
                    apply_normal(ev, i, &n);
                    if let Some(j) = find_off(ev, i, key, channel) {
                        apply_normal(ev, j, &n);
                    }
                }
                _ => {}
            }
            i += 1;
        }
        compact(t);
        resort(t);
    }
    let h = &mut t.header;
    if ch_flag {
        h[3] &= 0xE0;
    }
    for (flag, at) in [(t_flag, 5), (v_flag, 6), (c_flag, 7)] {
        if flag {
            h[at] = 0;
        }
    }
    h[9] = 0;
    h[0xA] = 0;
    if d_flag {
        h[0x10] = 0;
        h[0x11] = 0;
    }
}

/// Trap 0x2c (`N:0x154ec` → `N:0x153ba`) from the first record: the leading
/// run that does not go back in position is kept; the rest is sorted with
/// the engine sort ([`resort`]) and the two are merged by position alone,
/// the first run first on equal positions. A track without a step back is
/// sorted with [`resort`] as a whole.
pub(crate) fn sort_merged(t: &mut TrackBlock) {
    let ev = &t.events;
    let Some(k) = (1..ev.len()).find(|&i| ev[i].position() < ev[i - 1].position()) else {
        resort(t);
        return;
    };
    // N:1546A / N:15482 end a two-run merge with 000FFFFF. An
    // already ordered track never takes this path. The word beyond
    // the marker carries stale memory and is not written by the ST.
    t.end_mark[..4].copy_from_slice(&[0, 0x0F, 0xFF, 0xFF]);
    let mut run2 = TrackBlock {
        events: t.events.split_off(k),
        ..TrackBlock::empty(t.header)
    };
    resort(&mut run2);
    let run1 = std::mem::take(&mut t.events);
    let (mut a, mut b) = (
        run1.into_iter().peekable(),
        run2.events.into_iter().peekable(),
    );
    loop {
        let take_a = match (a.peek(), b.peek()) {
            (Some(x), Some(y)) => y.position() >= x.position(),
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => break,
        };
        let e = if take_a { a.next() } else { b.next() };
        t.events.push(e.expect("peeked"));
    }
}

/// `C:0x2ea8a(src, dst, 1)`: merge track `src` into track `dst`.
///
/// 1. Both tracks are normalized against each other ([`normalize`]), `src`
///    first.
/// 2. The loop marker of `src` (first P_FLAG 0) is deleted and `src`
///    compacted (`C:0x2fbd8(src, 0)`).
/// 3. The records of `src`, then those of `dst`, are copied to the scratch
///    block (trap 0x24) and committed as `dst` (trap 0x0b: the old `dst`
///    becomes the undo slot 2, the new block goes to the end of the heap).
///    An empty scratch block is not committed.
/// 4. The new track is sorted ([`sort_merged`]).
/// 5. Its header is copied from slot 2 (`C:0x313d6`: bytes 0..0x16 and
///    0x1F..0x2C; then the name with strcpy, up to and including a NUL).
/// 6. It is marked `*MERGED*` ([`mark_name`]; the undo copy is not marked).
/// 7. `src` becomes the undo slot (`flags = 0x0001`, Mixdown -> `trap 0x19`:
///    old undo block deleted, header word `0x24 := src`), or is deleted
///    permanently (`flags = 0x0081`, Copy menu Merge -> `trap 0x28`: undo slot
///    2 keeps old `dst` and header word `0x24 = dst`), leaving `src` without a
///    block.
pub(crate) fn merge_tracks_with_flags(
    img: &mut SonImage,
    src: u16,
    dst: u16,
    permanent_delete_src: bool,
    stale: &mut u8,
) {
    if img.track(src).is_none() || img.track(dst).is_none() {
        return;
    }
    normalize(img, src, dst, stale);
    normalize(img, dst, src, stale);
    if let Some(t) = img.track_mut(src) {
        if !t.events.is_empty() {
            if let Some(i) = t
                .events
                .iter()
                .position(|e| status_byte(e) == 0x40 && e.data1() == 0)
            {
                mark_deleted(&mut t.events[i]);
            }
            compact(t);
        }
    }
    let (Some(s), Some(d)) = (img.track(src), img.track(dst)) else {
        return;
    };
    let mut events: Vec<Event> = Vec::new();
    let mut leading = Vec::new();
    for t in [s, d] {
        match events.last_mut() {
            Some(e) => e.ext.extend_from_slice(&t.leading_ext),
            None => leading.extend_from_slice(&t.leading_ext),
        }
        events.extend(t.events.iter().cloned());
    }
    if !events.is_empty() || !leading.is_empty() {
        // Trap 0x0b into an occupied slot. The scratch block (the old
        // sentinel) keeps its header until step 5.
        let scratch = img.track(SLOT_SENTINEL).map_or(d.header, |t| t.header);
        let mut t = TrackBlock::empty(scratch);
        t.leading_ext = leading;
        t.events = events;
        super::commit_track_unmarked(img, dst, t);
    }
    // A free slot 2 points at slot 0, the empty-track template.
    let template = img.block_index(SLOT_EMPTY).and_then(|i| match &img.blocks[i].data {
        BlockData::Track(t) => Some(t.header),
        BlockData::Raw(r) if r.len() >= TRACK_HEADER_LEN => {
            let mut h = [0u8; TRACK_HEADER_LEN];
            h.copy_from_slice(&r[..TRACK_HEADER_LEN]);
            Some(h)
        }
        BlockData::Raw(_) => None,
    });
    let from = img.track(SLOT_UNDO).map(|t| t.header).or(template);
    if let (Some(from), Some(t)) = (from, img.track_mut(dst)) {
        sort_merged(t);
        t.header[..0x16].copy_from_slice(&from[..0x16]);
        t.header[0x1F..].copy_from_slice(&from[0x1F..]);
        // strcpy of the name: up to and including the first NUL.
        let end = from[0x16..]
            .iter()
            .position(|&b| b == 0)
            .map_or(TRACK_HEADER_LEN, |i| 0x16 + i + 1);
        t.header[0x16..end].copy_from_slice(&from[0x16..end]);
    }
    super::mark_name_occupied(img, dst, b"*MERGED*");
    if src != SLOT_SENTINEL && src != SLOT_UNDO {
        if permanent_delete_src {
            // Trap 0x28 (`N:0x150d2`): delete src permanently without touching undo slot 2.
            img.delete_block(src);
        } else {
            // Trap 0x19 (`N:0x1505c`): src becomes the undo slot.
            img.delete_block(SLOT_UNDO);
            if let Some(i) = img.block_index(src) {
                img.blocks[i].slot = SLOT_UNDO;
                img.set_param_u16(0x24, src);
            }
        }
    }
}

fn merge_tracks(img: &mut SonImage, src: u16, dst: u16, stale: &mut u8) {
    merge_tracks_with_flags(img, src, dst, false, stale);
}

/// Mixdown 16 Tracks (`C:0x2e9c8(1)`): merge the tracks of the pattern of
/// `slot` into its lowest track that has a block.
///
/// After the confirmation (`C:0x3379a`, alert `C:0x467a3`), the program
/// walks from track 15 down: the "upper" track starts at 15; for each lower
/// track 14..0, if both have blocks the upper one is merged into the lower
/// one ([`merge_tracks`]) and the lower one becomes the upper one; if the
/// upper one has no block, the next lower track becomes the upper one.
/// Blocks without events count as tracks. Returns false for a slot outside
/// the patterns.
pub fn mixdown(img: &mut SonImage, slot: u16) -> bool {
    if !(SLOT_FIRST_TRACK..SLOT_COUNT as u16).contains(&slot) {
        return false;
    }
    let base =
        SLOT_FIRST_TRACK + (slot - SLOT_FIRST_TRACK) / TRACKS_PER_PATTERN * TRACKS_PER_PATTERN;
    let mut upper = base + 15;
    let mut stale = 0;
    for lower in (base..base + 15).rev() {
        if occupied(img, upper) && occupied(img, lower) {
            merge_tracks(img, upper, lower, &mut stale);
            upper = lower;
        } else if !occupied(img, upper) {
            upper -= 1;
        }
    }
    true
}
