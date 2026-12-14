//! Track QUANTIZE and GROOVE, as the program applies them.
//!
//! Both are edits, not playback effects: setting the parameter moves the
//! stored note positions and records a limited displacement in the 5-bit
//! memory of each record. Turning correction off can lose timing information
//! (docs/re/06-quantize-groove.md). The engine never reads the two
//! header bytes.

use crate::image::*;

mod dynamics;
pub(crate) use dynamics::velocity_inputs;

/// Header offsets of the two parameters.
pub(crate) const H_QUANTIZE: usize = 4;
pub(crate) const H_GROOVE: usize = 8;
/// QUANTIZE value for reading the stored offsets on a one-tick grid.
pub const QUANTIZE_OFF: u8 = 10;
/// Memory value of a note that is not displaced.
pub(crate) const F_NONE: u8 = 0x10;

/// How a quantize treats the events. The program keeps this as a global
/// setting (Functions menu), not in the song; Musical Quantize II is its
/// default.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub enum QuantizeMode {
    /// Each note-on to the nearest grid line; the note-off follows.
    MusicalI = 0,
    /// As I, but a note that was moved pulls the rounding of the next one
    /// the same way, so a lagging phrase stays together.
    MusicalII = 1,
    /// As II, but only notes within the song's capture RANGE of a grid
    /// line move, and only by its STRENGTH (header 0x32D / 0x32E).
    Capture = 2,
    /// Note-ons and note-offs are each rounded on their own.
    OnAndOff = 3,
    /// Note-ons only; note-offs stay, so lengths change.
    On = 4,
    /// Every event is rounded on its own, controllers included.
    All = 5,
}

impl QuantizeMode {
    pub fn from_index(i: u8) -> Option<Self> {
        Some(match i {
            0 => Self::MusicalI,
            1 => Self::MusicalII,
            2 => Self::Capture,
            3 => Self::OnAndOff,
            4 => Self::On,
            5 => Self::All,
            _ => return None,
        })
    }
}

/// Grid in file ticks for QUANTIZE values 0-10 (1/4 .. 1/96, off).
pub fn quantize_grid(img: &SonImage, index: u8) -> Option<u32> {
    const DIV: [u32; 10] = [4, 6, 8, 12, 16, 24, 32, 48, 64, 96];
    match index {
        0..=9 => Some(img.ticks_per_quarter() * 4 / DIV[index as usize]),
        10 => Some(1),
        _ => None,
    }
}

pub(crate) fn set_quant(ev: &mut Event, f: u8) {
    let w = (u16::from_be_bytes([ev.lead[4], ev.lead[5]]) & !0x01F0) | ((f as u16 & 0x1F) << 4);
    ev.lead[4..6].copy_from_slice(&w.to_be_bytes());
}

/// Index of the note-off that ends the note-on at `on`, by the engine's
/// rule (N:15292): scanning forward over events of the same key and
/// channel, each further note-on opens a level and each note-off closes
/// one; the note ends where its own level closes.
pub(crate) fn note_off_of(events: &[Event], on: usize) -> Option<usize> {
    let (key, ch) = (events[on].data1(), events[on].channel());
    let mut depth = 1;
    for (j, ev) in events.iter().enumerate().skip(on + 1) {
        if ev.data1() != key || ev.channel() != ch {
            continue;
        }
        if ev.is_note_on() {
            depth += 1;
        } else if ev.is_note_off() {
            depth -= 1;
            if depth == 0 {
                return Some(j);
            }
        }
    }
    None
}

/// Move an event back by its stored displacement (C:31100). `linked`:
/// the note-off shares the note-on's displacement (modes 0-2, grooves);
/// otherwise it carries its own.
pub(crate) fn dequantize(events: &mut [Event], at: usize, off: Option<usize>, linked: bool) -> i64 {
    let mut d = ((events[at].quant() as i64) << 3) - 0x80;
    let pos = events[at].position() as i64;
    if let Some(j) = off {
        let d_off = if linked {
            d += events[j].quant() as i64 - F_NONE as i64;
            d
        } else {
            ((events[j].quant() as i64) << 3) - 0x80
        };
        let orig_on = pos - d;
        let mut off_pos = events[j].position() as i64 - d_off;
        if orig_on >= off_pos {
            off_pos = orig_on + 1;
        }
        events[j].set_position(timing_position(off_pos));
        set_quant(&mut events[j], F_NONE);
    }
    events[at].set_position(timing_position(pos - d));
    set_quant(&mut events[at], F_NONE);
    pos - d
}

// CREATOR does the arithmetic in a signed long, then writes the low
// twenty bits. A displacement before absolute tick zero wraps to the
// far end of the file. Never emit 0xFFFFF, which would truncate the track.
pub(crate) fn timing_position(tick: i64) -> u32 {
    ((tick as u32) & 0xF_FFFF).min(0xF_FFFE)
}

/// Move an event to `new`, remembering the displacement (C:311be). With
/// `linked` a note's note-off follows so the length is kept; otherwise it
/// is only kept from preceding the note-on. Returns the displacement.
pub(crate) fn set_position(events: &mut [Event], at: usize, off: Option<usize>, new: i64, fix: u8, linked: bool) -> i64 {
    set_position_from(events, at, off, events[at].position() as i64, new, fix, linked)
}

pub(crate) fn set_position_from(events: &mut [Event], at: usize, off: Option<usize>, previous: i64, new: i64, fix: u8, linked: bool) -> i64 {
    let delta = new - previous;
    let f = (delta + 0x80) >> 3;
    events[at].set_position(timing_position(new));
    set_quant(&mut events[at], (f & 0x1F) as u8);
    if let Some(j) = off {
        if linked {
            set_quant(&mut events[j], ((delta - (f << 3) - 0x70) & 0x1F) as u8);
            let mut off_pos = events[j].position() as i64 + delta;
            if new >= off_pos && new < 0xF_FF00 {
                match fix {
                    2 => off_pos = new + 0x20,
                    3 => off_pos = new + 1,
                    _ => {}
                }
            }
            events[j].set_position(timing_position(off_pos));
        } else if new > events[j].position() as i64 {
            events[j].set_position(timing_position(new));
        }
    }
    delta
}

/// The engine's quantize sort (`trap #8` fn `0x30`, `N:0x15494` -> `N:0x1551c`
/// with `D5` bits 31 and 29).
///
/// Walks the event stream with the exact cursor backtrack of `N:0x15520`..`0x155ac`:
/// * stops at the first event with `position >= 0xFFFFE`;
/// * swaps adjacent events `(p, e)` when `p.position() > e.position()`, or on
///   equal positions when `p.lead[0] > e.lead[0]` and `e` is a note or `P_FLAG`;
/// * when neither event has extensions and they share key and channel:
///   - if `p` is a note-off and `e` is a note-on (`N:0x1561c`), `p` stays in
///     front with `p.position := e.position`, keeping the earlier note ended
///     where the later one starts instead of re-pairing;
///   - if both are note-offs (`N:0x1564c`), their 5-bit quantize memories `f`
///     are exchanged so each stays with its LIFO partner.
pub(crate) fn resort(t: &mut TrackBlock) {
    resort_tracking(t, &mut [])
}

/// Preserve source IDs for the preview through every swap, including
/// reordered releases of overlapping notes. Empty outside previews.
pub(crate) fn resort_tracking(t: &mut TrackBlock, ids: &mut [usize]) {
    debug_assert!(ids.is_empty() || ids.len() == t.events.len());
    let off = |e: &Event| e.status() == 8 || (e.status() == 9 && e.lead[4] & 0xFE == 0);
    let on = |e: &Event| e.status() == 9 && e.lead[4] & 0xFE != 0;
    let ev = &mut t.events;
    if ev.len() < 2 || ev[0].position() >= 0xF_FFFE {
        return;
    }
    let mut k = 0usize;
    while k + 1 < ev.len() {
        let p_pos = ev[k].position();
        if p_pos >= 0xF_FFFE {
            break;
        }
        let e_pos = ev[k + 1].position();
        if e_pos >= 0xF_FFFE {
            break;
        }
        let later = p_pos > e_pos;
        let tie = p_pos == e_pos
            && ev[k].lead[0] > ev[k + 1].lead[0]
            && matches!(ev[k + 1].status(), 9 | 4);
        if !(later || tie) {
            k += 1;
            continue;
        }
        let same = ev[k].ext.is_empty()
            && ev[k + 1].ext.is_empty()
            && ev[k].lead[0] == ev[k + 1].lead[0]
            && ev[k].channel() == ev[k + 1].channel();
        if same && off(&ev[k]) && on(&ev[k + 1]) {
            // N:0x1561c: clamp note-off to note-on's position and keep it first.
            ev[k].set_position(e_pos);
        } else {
            ev.swap(k, k + 1);
            if !ids.is_empty() {
                ids.swap(k, k + 1);
            }
            if same && off(&ev[k]) && off(&ev[k + 1]) {
                let (fe, fp) = (ev[k].quant(), ev[k + 1].quant());
                set_quant(&mut ev[k], fp);
                set_quant(&mut ev[k + 1], fe);
            }
        }
        k = k.saturating_sub(1);
    }
}

/// In these batch edits the event order and pairings stay fixed until
/// resort(). A single LIFO pass covers dense nested notes and missing releases.
pub(crate) fn paired_releases(t: &TrackBlock) -> Vec<Option<usize>> {
    let mut map = vec![None; t.events.len()];
    for n in t.notes() {
        // N:152ec returns the position. Zero is also the failure code
        // that C:3114e and C:31220 test after a match.
        map[n.on_index] = n.off_index.filter(|&j| t.events[j].position() != 0);
    }
    map
}

/// Set a track's QUANTIZE (0-9 = 1/4 .. 1/96, 10 = off, which reads back
/// the saved offsets; 11-18 = the song's Adaptive Groove sets, see
/// [`crate::adaptive`]). Clears the track's groove, as the program does.
/// False for missing tracks and for songs without adaptive sets.
pub fn quantize_track(img: &mut SonImage, slot: u16, index: u8, mode: QuantizeMode) -> bool {
    quantize_track_tracking(img, slot, index, mode, &mut [])
}

pub(crate) fn quantize_track_tracking(img: &mut SonImage, slot: u16, index: u8, mode: QuantizeMode, ids: &mut [usize]) -> bool {
    if index > QUANTIZE_OFF {
        return crate::adaptive::adaptive_tracking(img, slot, index, ids).is_some();
    }
    let Some(grid) = quantize_grid(img, index).map(|g| g as i64) else { return false };
    let range = img.param_u8(P_CAPTURE_RANGE) as i64;
    let weak = img.param_u8(P_CAPTURE_WEAK) as i64;
    let Some(t) = img.track_mut(slot) else { return false };
    apply_quantize(t, index, grid, mode, range, weak, ids);
    true
}

/// Run the actual switch-off path on an isolated track. A unit grid
/// always has zero error and zero carry, including in Capture mode.
pub(crate) fn trial_off(t: &mut TrackBlock, mode: QuantizeMode, ids: &mut [usize]) {
    apply_quantize(t, QUANTIZE_OFF, 1, mode, 0, 0, ids);
}

/// Test the saved grid on one Off result using the file's Capture settings.
/// Comparing an isolated track keeps both live and Undo takes unchanged.
pub(crate) fn trial_grid(img: &SonImage, off: &TrackBlock, saved: &TrackBlock, mode: QuantizeMode) -> bool {
    let index = saved.header[H_QUANTIZE];
    let Some(grid) = quantize_grid(img, index) else { return false };
    let mut t = off.clone();
    apply_quantize(&mut t, index, i64::from(grid), mode,
        i64::from(img.param_u8(P_CAPTURE_RANGE)), i64::from(img.param_u8(P_CAPTURE_WEAK)), &mut []);
    t == *saved
}

fn apply_quantize(t: &mut TrackBlock, index: u8, mut grid: i64, mode: QuantizeMode,
                  range: i64, weak: i64, ids: &mut [usize]) {
    let old = t.header[H_QUANTIZE];
    if index != QUANTIZE_OFF {
        t.header[H_GROOVE] = 0;
    }
    t.header[H_QUANTIZE] = index;
    let fix = if old == QUANTIZE_OFF && index != QUANTIZE_OFF { 3 } else { 2 };
    if grid > 0xC0 {
        grid /= 2;
    }
    // Coarse grids fall back from II to I: the displacement memory could
    // not hold a carried move.
    let mode = if mode == QuantizeMode::MusicalII && grid >= 0x80 { QuantizeMode::MusicalI } else { mode };
    let linked = (mode as u8) < 3;
    let (half, quarter) = (grid / 2, grid / 4);
    let pairs = paired_releases(t);
    let mut carry = 0i64;
    let mut end = t.events.len();
    for (i, off) in pairs.into_iter().enumerate() {
        if i >= end {
            break;
        }
        let ev = &t.events[i];
        let visit = match mode {
            QuantizeMode::All => true,
            // C:30cb6..30cce checks the initial status nibble directly.
            // Only subsequent items use C:28564's velocity-aware mask.
            _ if i == 0 => ev.status() == 9,
            QuantizeMode::OnAndOff => ev.is_note_on() || ev.is_note_off(),
            _ => ev.is_note_on(),
        };
        if !visit {
            continue;
        }
        let pos = dequantize(&mut t.events, i, off, linked);
        // C:31182 lifts an independent release to at least attack + 1.
        // At the final file tick this writes the track terminator. C:30cfc
        // then stops at that release. Keep it on the last safe tick, out
        // of the later grid rounding and same-key offset exchanges.
        let off = match off {
            Some(j) if !linked && pos == 0xF_FFFE && t.events[j].position() == 0xF_FFFE => {
                end = end.min(j);
                None
            }
            _ => off,
        };
        let mut new = (pos + half + carry) / grid * grid;
        if mode == QuantizeMode::Capture {
            let d = new - pos;
            if d.abs() <= range {
                if weak != 0 {
                    new -= d * weak / 100;
                }
                carry += set_position_from(&mut t.events, i, off, pos, new, fix, linked);
            }
        } else {
            carry += set_position_from(&mut t.events, i, off, pos, new, fix, linked);
            if mode != QuantizeMode::MusicalII {
                carry = 0;
            }
        }
        carry = (carry / 2).clamp(-quarter, quarter);
    }
    resort_tracking(t, ids);
}

/// Song header: Capture Quantize range in ticks, and 100 - strength %.
pub(crate) const P_CAPTURE_RANGE: usize = 0x32D;
pub(crate) const P_CAPTURE_WEAK: usize = 0x32E;

/// The Functions-menu length operations on the notes of a track.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LengthOp {
    /// Round each length to a multiple of the value.
    Quantize,
    /// Round, but never shorter than the value.
    QuantizeMin,
    /// At least the value.
    Minimum,
    /// At most the value.
    Maximum,
    /// Exactly the value.
    Fixed,
    Add,
    Subtract,
}

/// Change note lengths (C:3100a). `value` is in file ticks. Note-offs
/// moved this way forget their quantize displacement, as in the program.
pub fn length_track(img: &mut SonImage, slot: u16, op: LengthOp, value: u32) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    let v = value.max(1) as i64;
    for note in t.notes() {
        let (on, off) = (note.on_index, note.off_index);
        let Some(off) = off else { continue };
        let start = t.events[on].position() as i64;
        let mut len = t.events[off].position() as i64 - start;
        if matches!(op, LengthOp::Quantize | LengthOp::QuantizeMin) {
            len = (len + v / 2) / v * v;
        }
        match op {
            LengthOp::QuantizeMin | LengthOp::Minimum => len = len.max(v),
            LengthOp::Maximum => len = len.min(v),
            LengthOp::Fixed => len = v,
            LengthOp::Add => len += v,
            LengthOp::Subtract => len -= v,
            LengthOp::Quantize => {}
        }
        if len <= 0 {
            len = 1;
        }
        t.events[off].set_position((start + len).clamp(0, 0xF_FFFE) as u32);
        set_quant(&mut t.events[off], F_NONE);
    }
    resort(t);
    true
}

/// Humanize: displace every note-on at random by up to `amount` / 2 ticks
/// either way (C:30bfc mode 9). The program calls XBIOS 17. Accept a
/// seed so a take can use the same sequence as a reference Atari run.
pub fn humanize_track(img: &mut SonImage, slot: u16, amount: u32, seed: u32) -> bool {
    humanize_track_tracking(img, slot, amount, seed, &mut [])
}

pub(crate) fn humanize_track_tracking(img: &mut SonImage, slot: u16, amount: u32, seed: u32, ids: &mut [usize]) -> bool {
    let Some(t) = img.track_mut(slot) else { return false };
    let amount = amount.min(100) as i64;
    let mut state = seed;
    // Mode 9 bypasses the initial status test entirely (C:30cb6).
    // The first record consumes a random number even on a controller.
    for (on, off) in paired_releases(t).into_iter().enumerate() {
        if on > 0 && !t.events[on].is_note_on() { continue; }
        let r = (crate::functions::events::tos_random_next(&mut state) & 0x7FFF) as i64;
        let pos = t.events[on].position() as i64;
        set_position(&mut t.events, on, off, pos + amount * r / 0x7FFF - amount / 2, 2, true);
    }
    resort_tracking(t, ids);
    true
}

/// Names of the built-in grooves, GROOVE values -1 .. -18.
pub const GROOVE_NAMES: [&str; 18] = [
    "16 A", "16 B", "16 C", "16 D", "16 E", "16 F", "8 A", "8 B", "8 C", "8 D", "8 E", "8 F", "8-12", "1216", "five", "sept",
    "nine", "Free",
];

/// Grid points of built-in grooves 1..=17 at 192 ticks/quarter.
fn builtin_points(n: usize) -> (i64, Vec<i64>) {
    let offs: &[i64] = match n {
        1..=6 => return (192, vec![0, 44 + 4 * n as i64, 96, 140 + 4 * n as i64]),
        7..=12 => return (192, vec![0, 96 + 8 * (n as i64 - 7)]),
        13 => &[64, 96, 128],
        14 => &[48, 64, 96, 128, 144],
        15 => &[38, 77, 115, 154],
        16 => &[27, 55, 82, 110, 137, 165],
        17 => &[21, 43, 64, 85, 107, 128, 149, 170],
        _ => unreachable!("Free has a resolution-dependent point count"),
    };
    (192, std::iter::once(0).chain(offs.iter().copied()).collect())
}

/// The grid of a built-in groove: offsets repeating every `cycle` ticks.
pub(crate) struct Grid {
    cycle: i64,
    points: Vec<i64>,
    prev: i64,
    next: i64,
}

impl Grid {
    pub(crate) fn builtin(index: usize, scale: i64) -> Self {
        if index == 18 {
            // Free (C:31d92..31dbc) scales the bounds and then increments
            // by one file tick. At 384 PPQN even *and odd* ticks are legal.
            let points = std::iter::once(0).chain(48 * scale..=64 * scale).collect();
            return Self { cycle: 96 * scale, points, prev: 0, next: 0 };
        }
        let (cycle, points) = builtin_points(index.clamp(1, 17));
        Self { cycle: cycle * scale, points: points.into_iter().map(|p| p * scale).collect(), prev: 0, next: 0 }
    }

    /// C:32118 only advances. Quantize memory and carry can bring the
    /// next note *back* across one or more points, especially with Free.
    /// In that case the engine keeps the previous pair, even for chords.
    pub(crate) fn around(&mut self, p: i64) -> (i64, i64) {
        if p > self.next {
            // The cycle boundary belongs to the previous interval. Skip
            // whole cycles without scanning through a long silent intro.
            let base = (p - 1) / self.cycle * self.cycle;
            let i = self.points.partition_point(|&x| base + x < p);
            self.prev = base + self.points[i - 1];
            self.next = base + self.points.get(i).copied().unwrap_or(self.cycle);
        }
        (self.prev, self.next)
    }
}

/// The grid of a user groove: the program walks the template track's
/// note-ons as notes need them (C:31c6c init, C:321b4 walk; see
/// docs/re/07-adaptive-groove.md section 9). The walk keeps state: it only
/// moves on when a note lies past `next`, and past the last template note
/// only `next` changes, so the last note is never a target for later notes.
#[derive(Clone)]
pub(crate) struct UserWalk {
    // Reuse the index for each Adaptive trial. A groove can point at the
    // track being modified. C:321b4 then reads any edits made so far.
    tpl: std::rc::Rc<[GroovePoint]>,
    live: bool,
    tcur: usize,
    base: i64,
    pub(crate) prev: i64,
    pub(crate) next: i64,
    pub(crate) prev_vel: i64,
    pub(crate) next_vel: i64,
    /// Song RANGE byte of the groove, sign-extended.
    pub(crate) range: i64,
}

#[derive(Clone, Copy)]
struct GroovePoint {
    index: usize,
    tick: u32,
    velocity: u8, // zero for a loop
    extension: bool,
}

impl UserWalk {
    /// Start the walk for user groove `i` (0-15).
    pub(crate) fn new(img: &SonImage, i: usize, target: u16) -> Self {
        let (tslot, _) = user_groove_source(img, i);
        let mut tpl = Vec::new();
        for (index, e) in img
            .track(tslot)
            .into_iter()
            .flat_map(|t| &t.events)
            .enumerate()
        {
            let mut point = GroovePoint {
                index,
                tick: e.position(),
                velocity: 0,
                extension: false,
            };
            if e.is_note_on() {
                point.velocity = e.data2();
                tpl.push(point);
            } else if tpl.is_empty() {
                continue;
            } else if e.status() == 4 && e.data1() == 0 {
                tpl.push(point);
                break;
            }
            // C:321d6 reads six bytes at a time, including extensions.
            // N:18f48 unpacks the first two payload bytes as status/data1
            // and leaves the last decoded position in place.
            if e.ext.iter().any(crate::groove_template::looks_like_loop) {
                tpl.push(GroovePoint {
                    velocity: 0,
                    extension: true,
                    ..point
                });
            }
        }
        let range = img.param_u8(P_GROOVE_RANGE + i) as i8 as i64;
        // A missing template gives no grid.
        let mut w = UserWalk {
            tpl: tpl.into(),
            live: target == tslot,
            tcur: 0,
            base: 0,
            prev: 0,
            next: 0xF_FFFE,
            prev_vel: 0,
            next_vel: 0,
            range,
        };
        w.start(&[]);
        w
    }

    fn read(&self, p: GroovePoint, events: &[Event]) -> (i64, i64) {
        let (tick, vel) = if self.live && !events.is_empty() {
            let e = &events[p.index];
            (e.position(), e.data2())
        } else {
            (p.tick, p.velocity)
        };
        (tick as i64, vel as i64 - 64)
    }

    pub(crate) fn start(&mut self, events: &[Event]) {
        if let Some(&first) = self.tpl.first() {
            let (pos, vel) = self.read(first, events);
            (self.prev, self.next, self.prev_vel, self.next_vel) = (pos, pos, vel, vel);
        }
    }

    /// Move the grid on until `next` is at or past `p` (C:321b4).
    pub(crate) fn advance(&mut self, p: i64, raw: i64, events: &[Event]) {
        if self.tpl.is_empty() {
            return;
        }
        let mut cursor = self.tcur;
        let mut at_entry = true;
        while p > self.next {
            cursor += 1;
            let Some(&point) = self.tpl.get(cursor) else {
                self.next = 0xF_FFFF;
                self.next_vel = 0;
                break;
            };
            let (mut pos, mut vel) = self.read(point, events);
            if point.velocity == 0 {
                // An extension immediately after the saved cursor uses
                // the engine's current position, without carry, until
                // another lead (including a loop restart) is decoded.
                let lp = if at_entry && point.extension && point.index == self.tpl[self.tcur].index
                {
                    raw
                } else {
                    pos
                };
                let len = lp - TICK_ORIGIN as i64;
                if len <= 0 {
                    // A zero loop may halt the ST. Ignore the misleading
                    // annotation and continue to the next musical point.
                    if point.extension {
                        at_entry = false;
                        continue;
                    }
                    self.next = 0xF_FFFF;
                    break;
                }
                self.base += len;
                cursor = 0;
                self.tcur = 0;
                (pos, vel) = self.read(self.tpl[0], events);
                if p > self.base + lp {
                    let x = p - p % len;
                    self.base = x - TICK_ORIGIN as i64;
                    self.prev = x - 1;
                    self.next = x - 1;
                }
            }
            at_entry = false;
            self.tcur = cursor;
            let t = pos + self.base;
            if t != self.next {
                self.prev = self.next;
                self.next = t;
                self.prev_vel = self.next_vel;
                self.next_vel = vel;
            }
        }
    }
}

/// Template track slot and DYNAMIC amount of user groove `i` (0-15), as
/// the program sees them after loading: an entry whose pattern byte is 0
/// is reset to track `i` with no dynamic (C:14172).
fn user_groove_source(img: &SonImage, i: usize) -> (u16, i64) {
    let pattern = img.param_u8(P_GROOVE_PATTERN + i) as u16;
    let b = if pattern < 1 { i as u8 } else { img.param_u8(P_GROOVE_TRACK + i) };
    (16 * pattern + (b & 15) as u16 + 16, (b >> 4) as i64)
}

/// Song header: user groove table, 16 entries each.
const P_GROOVE_TRACK: usize = 0x330;
const P_GROOVE_PATTERN: usize = 0x340;
const P_GROOVE_RANGE: usize = 0x350;
const P_GROOVE_STRENGTH: usize = 0x360;

/// One User Groove entry (`1..=16`) stored in song header `0x330..0x36F`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct UserGrooveEntry {
    /// Source pattern (`0` = unassigned, `1..=99`).
    pub pattern: u8,
    /// Source track within pattern (`0..=15`).
    pub track: u8,
    /// Dynamic velocity transfer amount (`0..=15`, stored in upper nibble of `0x330+i`).
    pub dynamic: u8,
    /// Capture range in ticks (`-128..=127`, signed byte at `0x350+i`).
    pub range: i8,
    /// Timing strength percent (`0..=100`, byte at `0x360+i`).
    pub strength: u8,
}

/// Read all 16 User Groove definitions from song header `0x330..0x36F`.
pub fn read_user_grooves(img: &SonImage) -> Vec<UserGrooveEntry> {
    (0..16)
        .map(|i| {
            let pat = img.param_u8(P_GROOVE_PATTERN + i);
            let trk_dyn = img.param_u8(P_GROOVE_TRACK + i);
            UserGrooveEntry {
                pattern: pat,
                track: trk_dyn & 0x0F,
                dynamic: (trk_dyn >> 4) & 0x0F,
                range: img.param_u8(P_GROOVE_RANGE + i) as i8,
                strength: img.param_u8(P_GROOVE_STRENGTH + i),
            }
        })
        .collect()
}

/// Write one User Groove entry (`index` in `0..16`, corresponding to User Groove `1..=16`).
pub fn write_user_groove(img: &mut SonImage, index: usize, entry: &UserGrooveEntry) -> bool {
    if index >= 16 {
        return false;
    }
    let pat = entry.pattern.min(99);
    let trk_dyn = ((entry.dynamic & 0x0F) << 4) | (entry.track & 0x0F);
    img.set_param_u8(P_GROOVE_PATTERN + index, pat);
    img.set_param_u8(P_GROOVE_TRACK + index, trk_dyn);
    img.set_param_u8(P_GROOVE_RANGE + index, entry.range as u8);
    img.set_param_u8(P_GROOVE_STRENGTH + index, entry.strength.min(100));
    true
}

/// Set a track's GROOVE: -1 .. -18 built-in grooves ([`GROOVE_NAMES`]),
/// 1 .. 16 the song's user grooves (grid = the note-ons of a template
/// track), 0 = none (notes go back to the track's plain quantize). Sets
/// QUANTIZE to off, as the program does. Only positions change; velocities
/// are never touched.
pub fn groove_track(img: &mut SonImage, slot: u16, groove: i8) -> bool {
    groove_track_range(img, slot, groove, None, true, QuantizeMode::MusicalII)
}

/// Core `C:0x323ca` groove implementation supporting optional locator range
/// `[start, end)` (`track | 0x1000`, absolute ticks including `TICK_ORIGIN`),
/// optional `hdr[8]` header update (`write_groove_hdr == false` when invoked
/// from `Process Data`), and global quantize mode `*(C:0x4b856)` used when
/// `groove == 0` re-applies track quantize (`C:0x30b62`).
pub fn groove_track_range(
    img: &mut SonImage,
    slot: u16,
    groove: i8,
    range_ticks: Option<(u32, u32)>,
    write_groove_hdr: bool,
    quantize_mode: QuantizeMode,
) -> bool {
    groove_track_range_tracking(img, slot, groove, range_ticks, write_groove_hdr, quantize_mode, &mut [])
}

pub(crate) fn groove_track_range_tracking(
    img: &mut SonImage,
    slot: u16,
    groove: i8,
    range_ticks: Option<(u32, u32)>,
    write_groove_hdr: bool,
    quantize_mode: QuantizeMode,
    ids: &mut [usize],
) -> bool {
    if !(-18..=16).contains(&groove) || img.track(slot).is_none() {
        return false;
    }
    if groove == 0 {
        if range_ticks.is_some() {
            return true;
        }
        let q = img.track(slot).map_or(QUANTIZE_OFF, |t| t.header[H_QUANTIZE]);
        if write_groove_hdr {
            if let Some(t) = img.track_mut(slot) {
                t.header[H_GROOVE] = 0;
            }
        }
        return quantize_track_tracking(img, slot, q, quantize_mode, ids);
    }
    let timing = groove_map(img, groove, slot);
    let Some(t) = img.track_mut(slot) else { return false };
    if range_ticks.is_none() {
        t.header[H_QUANTIZE] = QUANTIZE_OFF;
        if write_groove_hdr {
            t.header[H_GROOVE] = groove as u8;
        }
    }
    apply_groove(t, timing, range_ticks, ids, Event::is_note_on)
}

type GrooveMap = (Option<Grid>, Option<UserWalk>, i64, i64);

fn groove_map(img: &SonImage, groove: i8, slot: u16) -> GrooveMap {
    let m = (img.ticks_per_quarter() / 192) as i64;
    // Built-in grooves: a fixed cyclic grid. User grooves: the template walk.
    if groove < 0 {
        (Some(Grid::builtin(-groove as usize, m)), None, 0x60, 100)
    } else {
        let i = groove as usize - 1;
        let w = UserWalk::new(img, i, slot);
        let range = w.range;
        (None, Some(w), range, img.param_u8(P_GROOVE_STRENGTH + i) as i64)
    }
}

/// C:2596a enables the instrument iterator C:2591e for the duration of
/// C:323ca. This also visits matching controllers and leaves the track's
/// QUANTIZE and GROOVE fields unchanged.
pub(crate) fn groove_instrument(
    img: &SonImage,
    slot: u16,
    t: &mut TrackBlock,
    groove: i8,
    matches: impl Fn(&Event) -> bool,
) -> bool {
    if !(-18..=16).contains(&groove) || groove == 0 {
        return false;
    }
    apply_groove(t, groove_map(img, groove, slot), None, &mut [], matches)
}

fn apply_groove(
    t: &mut TrackBlock,
    (mut grid, mut walk, range, strength): GrooveMap,
    range_ticks: Option<(u32, u32)>,
    ids: &mut [usize],
    matches: impl Fn(&Event) -> bool,
) -> bool {
    if strength == 0 {
        // C:3210a still runs the final sort for a zero strength.
        resort_tracking(t, ids);
        return true;
    }
    let weak = 100 - strength.min(100);
    let max_carry = (range / 2).clamp(0, 0x30);
    let mut carry = 0i64;
    for (on, off) in paired_releases(t).into_iter().enumerate() {
        if !matches(&t.events[on]) {
            continue;
        }
        if let Some((start, _)) = range_ticks {
            let raw_pos = t.events[on].position();
            if raw_pos < start {
                continue;
            }
        }
        let pos = dequantize(&mut t.events, on, off, true);
        let p = pos + carry;
        let (prev, next) = match (&mut grid, &mut walk) {
            (Some(g), _) => g.around(p),
            (None, Some(w)) => {
                if p > w.next {
                    w.advance(p, pos, &t.events);
                }
                (w.prev, w.next)
            }
            _ => unreachable!(),
        };
        let (dp, dn) = ((p - prev).abs(), (next - p).abs());
        let (mut target, dist) = if dn > dp { (prev, dp) } else { (next, dn) };
        if dist < range {
            if weak != 0 {
                target -= (target - pos) * weak / 100;
            }
            carry += set_position_from(&mut t.events, on, off, pos, target, 1, true);
        }
        carry = (carry / 2).clamp(-max_carry, max_carry);
        // C:0x320c4..0x320d2 checks range_end AFTER grooving on the post-groove position.
        if let Some((_, end)) = range_ticks {
            if t.events[on].position() >= end {
                break;
            }
        }
    }
    resort_tracking(t, ids);
    true
}

/// The "Dynamic" command for a user groove (1-16): blend each note's
/// velocity toward that of the template note it lines up with, by the
/// groove's DYNAMIC amount (0-15, high nibble of header 0x330+n).
/// Positions are not touched. Returns the number of notes changed.
pub fn dynamic_track(img: &mut SonImage, slot: u16, groove: u8) -> Option<usize> {
    dynamic_track_tracking(img, slot, groove, &mut [])
}

pub(crate) fn dynamic_track_tracking(
    img: &mut SonImage,
    slot: u16,
    groove: u8,
    ids: &mut [usize],
) -> Option<usize> {
    if !(1..=16).contains(&groove) {
        return None;
    }
    let i = groove as usize - 1;
    let (_, dyn_amount) = user_groove_source(img, i);
    let mut w = UserWalk::new(img, i, slot);
    // Dynamic is its own undoable command (C:3231e). It re-selects the
    // template and clears plain quantize without re-timing the notes.
    if !crate::functions::snapshot_undo(img, slot) {
        return None;
    }
    crate::functions::mark_name(img, slot, b"*Dynamic");
    let t = img.track_mut(slot)?;
    t.header[H_GROOVE] = groove;
    t.header[H_QUANTIZE] = QUANTIZE_OFF;

    // The groove loop with positions left alone (C:31e2e, dyn_only).
    let mut changed = 0;
    if dyn_amount == 0 {
        resort_tracking(t, ids);
        return Some(0);
    }
    for i in 0..t.events.len() {
        if !t.events[i].is_note_on() {
            continue;
        }
        let p = t.events[i].position() as i64;
        if let Some(tv) = w.dynamic_at(p, &t.events) {
            let ev = &mut t.events[i];
            let vel = dynamics::blend(ev.data2(), tv, dyn_amount);
            if vel != ev.data2() {
                ev.set_data2(vel);
                changed += 1;
            }
        }
    }
    resort_tracking(t, ids);
    Some(changed)
}
