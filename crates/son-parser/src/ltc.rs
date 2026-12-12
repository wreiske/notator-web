//! SMPTE longitudinal timecode. No audio transport is owned by the decoder.
//! The audio thread can discard the signal immediately after edge detection.

use crate::options::SmpteFps;
use crate::timecode::{day, frame_seconds, frames, label, Position};

const MASK: u128 = (1u128 << 80) - 1;
// On wire 0011 1111 1111 1101. Store the first transmitted bit at bit 0.
const SYNC: u128 = 0xbffc;

fn word(fps: SmpteFps, frame: u32) -> u128 {
    let [h, m, s, f] = label(fps, frame);
    let mut result = SYNC << 64;
    for (i, value) in [f, s, m, h].into_iter().enumerate() {
        let bits = u128::from(value % 10) | (u128::from(value / 10) << 8);
        result |= bits << (i * 16);
    }
    if fps == SmpteFps::Fps30Drop {
        result |= 1 << 10;
    }
    // Phase correction makes the count of zero bits even. Each frame
    // starts with the same polarity, so any sample can be rendered alone.
    if result.count_ones() % 2 != 0 {
        result |= 1 << if fps == SmpteFps::Fps25 { 59 } else { 27 };
    }
    result
}

fn frame_label(fps: SmpteFps, bits: u128) -> Option<u32> {
    if bits >> 64 != SYNC || (bits & (1 << 10) != 0) != (fps == SmpteFps::Fps30Drop) {
        return None;
    }
    let mut fields = [0u8; 4];
    for (i, mask) in [3u128, 7, 7, 3].into_iter().enumerate() {
        let v = bits >> (16 * i);
        let units = (v & 15) as u8;
        if units > 9 {
            return None;
        }
        fields[3 - i] = 10 * (((v >> 8) & mask) as u8) + units;
    }
    frames(fps, fields)
}

fn ratio(fps: SmpteFps) -> (u64, u64) {
    match fps {
        SmpteFps::Fps24 => (24, 1),
        SmpteFps::Fps25 => (25, 1),
        SmpteFps::Fps30Drop => (30000, 1001),
        SmpteFps::Fps30 => (30, 1),
    }
}

/// Exact sample count, rounded up once, including at 30000/1001 fps.
pub fn sample_count(fps: SmpteFps, frames: u32, sample_rate: u32) -> u64 {
    let (num, den) = ratio(fps);
    (u64::from(frames)
        .saturating_mul(u64::from(sample_rate))
        .saturating_mul(den))
    .div_ceil(num)
}

/// Generate a bounded block of mono 16-bit PCM. Sample index is relative
/// to the start of the WAV, independent of block size. 1/8 full scale and
/// a short ramp at transitions reduce clicks and overshoot on the line.
pub fn stripe(
    fps: SmpteFps,
    first_frame: u32,
    sample_rate: u32,
    offset: u32,
    count: u32,
) -> Option<Vec<i16>> {
    if !(16000..=192000).contains(&sample_rate) || count > sample_rate * 4 {
        return None;
    }
    let (num, den) = ratio(fps);
    let divisor = u64::from(sample_rate) * den;
    let frequency = num * 160;
    let rise = frequency * u64::from(sample_rate) / 25000;
    let mut frame = u64::MAX;
    let mut bits = 0;
    let mut pcm = Vec::with_capacity(count as usize);
    for idx in u64::from(offset)..u64::from(offset) + u64::from(count) {
        let t = idx * frequency;
        let half = t / divisor;
        if frame != half / 160 {
            frame = half / 160;
            bits = word(
                fps,
                ((u64::from(first_frame) + frame) % u64::from(day(fps))) as u32,
            );
        }
        let bit = half % 160 / 2;
        let one = bits >> bit & 1 == 1;
        let second = half & 1 == 1;
        let before = (bits & ((1u128 << bit) - 1)).count_ones();
        let positive = ((bit as u32 + before) & 1 == 0) ^ (second && one);
        let mut level = 4096;
        if !second || one {
            let progress = t % divisor;
            if progress < rise {
                level = (8192 * progress / rise) as i32 - 4096;
            }
        }
        pcm.push(if positive {
            level as i16
        } else {
            -level as i16
        });
    }
    Some(pcm)
}

#[derive(Debug, Clone, Copy)]
pub struct Reading {
    pub position: Position,
    pub edge: u32,
    pub speed: f64,
}

#[derive(Debug, Clone, Default)]
pub struct Reader {
    last_edge: Option<u32>,
    pending: bool,
    buffer: u128,
    count: u8,
    previous: Option<(u32, i8, u32)>,
    speed: f64,
    config: Option<(SmpteFps, u32)>,
}

impl Reader {
    pub fn clear(&mut self) {
        *self = Self::default();
    }
    /// Supply the sample index of each transition (either polarity).
    /// A one has two half-bit intervals, a zero has one full interval.
    /// Require two adjacent valid labels before engaging the transport.
    pub fn edge(&mut self, fps: SmpteFps, sample_rate: u32, edge: u32) -> Option<Reading> {
        if !(16000..=192000).contains(&sample_rate) {
            self.clear();
            return None;
        }
        if self.config != Some((fps, sample_rate)) {
            self.clear();
            self.config = Some((fps, sample_rate));
        }
        let delta = edge.wrapping_sub(self.last_edge.replace(edge)?);
        let nominal = frame_seconds(fps) * f64::from(sample_rate);
        let width =
            f64::from(delta) * 160. / nominal * if self.speed > 0. { self.speed } else { 1. };
        let bit = if (0.55..1.48).contains(&width) {
            self.pending = !self.pending;
            if self.pending {
                return None;
            }
            true
        } else if (1.48..2.64).contains(&width) {
            self.pending = false;
            false
        } else {
            self.pending = false;
            self.count = 0;
            self.previous = None;
            self.speed = 1.;
            return None;
        };
        self.buffer = (self.buffer >> 1) | ((bit as u128) << 79);
        self.count = (self.count + 1).min(80);
        if self.count != 80 {
            return None;
        }
        let (bits, direction) = if self.buffer >> 64 == SYNC {
            (self.buffer, 1i8)
        } else if self.buffer & 0xffff == 0x3ffd {
            ((self.buffer.reverse_bits() >> 48) & MASK, -1)
        } else {
            return None;
        };
        let frame = frame_label(fps, bits)?;
        let (prev, dir, at) = self.previous.replace((frame, direction, edge))?;
        let span = edge.wrapping_sub(at);
        let speed = nominal / f64::from(span);
        let total = day(fps);
        let next = |f: u32| {
            if direction > 0 {
                (f + 1) % total
            } else {
                (f + total - 1) % total
            }
        };
        if dir != direction || next(prev) != frame || !(0.8..=1.2).contains(&speed) {
            return None;
        }
        self.speed = speed;
        // A complete LTC word ends on the leading edge of the next word.
        Some(Reading {
            position: Position {
                fps,
                frame: next(frame),
                direction,
            },
            edge,
            speed,
        })
    }
}
