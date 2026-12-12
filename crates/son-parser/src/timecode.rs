//! MIDI Time Code, in the 80-subframe units used by Notator Slot 5.
//! A MIDI timecode interface can stand in for the Unitor LTC reader.
//! No assumptions about the host's clock or MIDI output device live here.

use crate::image::{SonImage, TICK_ORIGIN};
use crate::options::SmpteFps;
use crate::tempo::{read_ref_track, smpte_interp_tick, smpte_rate, TempoEvent};

pub const SUBFRAMES: u32 = 80;

fn nominal(fps: SmpteFps) -> u32 {
    match fps {
        SmpteFps::Fps24 => 24,
        SmpteFps::Fps25 => 25,
        _ => 30,
    }
}

/// Length of one real frame. The Atari's integer interpolation still
/// uses the nominal rate, including for 30-drop.
pub fn frame_seconds(fps: SmpteFps) -> f64 {
    if fps == SmpteFps::Fps30Drop {
        1001. / 30000.
    } else {
        1. / f64::from(nominal(fps))
    }
}

pub fn day(fps: SmpteFps) -> u32 {
    if fps == SmpteFps::Fps30Drop {
        17_982 * 144
    } else {
        nominal(fps) * 86_400
    }
}

/// Convert the four MTC time fields to a physical frame number.
/// In drop-frame, labels 00 and 01 do not exist at the start of a
/// minute except at multiples of ten. Audio and video stay continuous.
pub fn frames(fps: SmpteFps, [h, m, s, f]: [u8; 4]) -> Option<u32> {
    let rate = nominal(fps);
    if h >= 24 || m >= 60 || s >= 60 || u32::from(f) >= rate {
        return None;
    }
    let min = u32::from(h) * 60 + u32::from(m);
    let mut count = (min * 60 + u32::from(s)) * rate + u32::from(f);
    if fps == SmpteFps::Fps30Drop {
        if min % 10 != 0 && s == 0 && f < 2 {
            return None;
        }
        count -= 2 * (min - min / 10);
    }
    Some(count)
}

pub fn label(fps: SmpteFps, frame: u32) -> [u8; 4] {
    let mut count = frame % day(fps);
    let rate = nominal(fps);
    if fps == SmpteFps::Fps30Drop {
        count += 18 * (count / 17982) + 2 * ((count % 17982).saturating_sub(2) / 1798);
    }
    let seconds = count / rate;
    [
        (seconds / 3600) as u8,
        ((seconds / 60) % 60) as u8,
        (seconds % 60) as u8,
        (count % rate) as u8,
    ]
}

pub fn format(fps: SmpteFps, sf: u32, precise: bool) -> String {
    let [h, m, s, f] = label(fps, sf / SUBFRAMES);
    let sep = if fps == SmpteFps::Fps30Drop { ';' } else { ':' };
    let mut text = format!("{h:02}:{m:02}:{s:02}{sep}{f:02}");
    if precise {
        text.push_str(&format!(".{:02}", sf % SUBFRAMES));
    }
    text
}

/// HH:MM:SS:FF or HH:MM:SS:FF.sf, with a semicolon before frames
/// for drop-frame input. A bare integer is a count of subframes.
pub fn parse(fps: SmpteFps, text: &str) -> Option<u32> {
    let value = text.trim();
    if value.bytes().all(|b| b.is_ascii_digit()) {
        return value
            .parse::<u32>()
            .ok()
            .filter(|&n| n < day(fps) * SUBFRAMES);
    }
    let (time, part) = value.split_once('.').unwrap_or((value, "0"));
    let mut fields = time.splitn(3, ':');
    let number = |s: &str| {
        (s.len() <= 2 && s.bytes().all(|b| b.is_ascii_digit()))
            .then(|| s.parse::<u8>().ok())
            .flatten()
    };
    let h = number(fields.next()?)?;
    let m = number(fields.next()?)?;
    let last = fields.next()?;
    let (s, f) = if fps == SmpteFps::Fps30Drop {
        last.split_once([':', ';'])?
    } else {
        last.split_once(':')?
    };
    let sub = u32::from(number(part)?);
    if sub >= SUBFRAMES {
        return None;
    }
    Some(frames(fps, [h, m, number(s)?, number(f)?])? * SUBFRAMES + sub)
}

pub fn full_frame(fps: SmpteFps, frame: u32, device: u8) -> [u8; 10] {
    let [h, m, s, f] = label(fps, frame);
    [
        0xf0,
        0x7f,
        device & 127,
        1,
        1,
        h | ((fps as u8) << 5),
        m,
        s,
        f,
        0xf7,
    ]
}

pub fn quarter_frames(fps: SmpteFps, frame: u32) -> [[u8; 2]; 8] {
    let [h, m, s, f] = label(fps, frame);
    let fields = [f, s, m, h | ((fps as u8) << 5)];
    std::array::from_fn(|i| {
        [
            0xf1,
            ((i as u8) << 4) | ((fields[i / 2] >> (4 * (i % 2))) & 15),
        ]
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Position {
    pub fps: SmpteFps,
    pub frame: u32,
    /// +1 forward quarter frames, -1 reverse, 0 Full Frame locate.
    pub direction: i8,
}

#[derive(Debug, Default, Clone)]
pub struct Reader {
    nibbles: [u8; 8],
    direction: i8,
    next: u8,
    last_ms: Option<f64>,
}

impl Reader {
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// Complete messages only. Accept a contiguous 0..7 or 7..0
    /// stream. Discard stale, incomplete, interleaved-direction or
    /// malformed values and resume on the next boundary.
    pub fn feed(&mut self, bytes: &[u8], ms: f64) -> Option<Position> {
        if let [0xf0, 0x7f, device, 1, 1, hr, m, s, f, 0xf7] = *bytes {
            self.clear();
            if device > 127 || hr > 127 {
                return None;
            }
            let fps = SmpteFps::from_code(hr >> 5);
            return Some(Position {
                fps,
                frame: frames(fps, [hr & 31, m, s, f])?,
                direction: 0,
            });
        }
        let [0xf1, value] = *bytes else {
            return None;
        };
        if !ms.is_finite() || value >= 128 {
            self.clear();
            return None;
        }
        let part = value >> 4;
        if self.last_ms.is_some_and(|t| ms < t || ms - t > 100.) || part != self.next {
            self.clear();
        }
        if self.direction == 0 {
            self.direction = match part {
                0 => 1,
                7 => -1,
                _ => return None,
            };
        }
        self.nibbles[part as usize] = value & 15;
        self.last_ms = Some(ms);
        let direction = self.direction;
        if (direction > 0 && part < 7) || (direction < 0 && part > 0) {
            self.next = (part as i8 + direction) as u8;
            return None;
        }
        let [f, fh, s, sh, m, mh, h, hh] = self.nibbles;
        self.clear();
        if fh > 1 || sh > 3 || mh > 3 || hh > 7 {
            return None;
        }
        let fps = SmpteFps::from_code(hh >> 1);
        let value = frames(
            fps,
            [
                h | ((hh & 1) << 4),
                m | (mh << 4),
                s | (sh << 4),
                f | (fh << 4),
            ],
        )?;
        // RFC 4695 B.4.2. The forward series spans two frames. The
        // reverse series and Full Frame already carry the locate value.
        let frame = if direction > 0 {
            (value + 2) % day(fps)
        } else {
            value
        };
        Some(Position {
            fps,
            frame,
            direction,
        })
    }
}

/// Cached with the song view. Lookups during playback must not allocate
/// or decode the complete .REF on every incoming timecode packet.
#[derive(Debug, Clone)]
pub struct Reference {
    pub fps: SmpteFps,
    pub hi_res: bool,
    events: Vec<TempoEvent>,
}

impl Reference {
    pub fn read(image: &SonImage) -> Option<Self> {
        let (header, events) = read_ref_track(image)?;
        if events.is_empty()
            || events.iter().any(|e| e.smpte_subframes.is_none())
            || events
                .windows(2)
                .any(|w| w[0].tick >= w[1].tick || w[0].smpte_subframes >= w[1].smpte_subframes)
        {
            return None;
        }
        Some(Self {
            fps: header.fps(),
            hi_res: image.ticks_per_quarter() > 192,
            events,
        })
    }

    pub fn at_tick(&self, tick: u32) -> Option<u32> {
        let pos = self.events.partition_point(|e| e.tick <= tick);
        let anchor = self.events.get(pos.checked_sub(1)?)?;
        let sf = anchor.smpte_subframes?;
        let dt = tick - anchor.tick;
        if dt > 0x300 {
            return None;
        }
        let bpm = anchor.tempo_10000 / 100;
        if bpm == 0 {
            return Some(sf);
        }
        Some(sf.saturating_add(
            (u64::from(dt) * 50 * smpte_rate(self.fps, self.hi_res) as u64 / u64::from(bpm)) as u32,
        ))
    }

    pub fn at_time(&self, sf: u32) -> Option<(u32, u32)> {
        if sf > self.end() {
            return None;
        }
        let pos = self
            .events
            .partition_point(|e| e.smpte_subframes <= Some(sf));
        let anchor = self.events.get(pos.checked_sub(1)?)?;
        let bpm = anchor.tempo_10000 / 100;
        if !(2500..=25000).contains(&bpm) {
            return None;
        }
        let tick = smpte_interp_tick(
            anchor.tick,
            anchor.smpte_subframes?,
            bpm as u16,
            sf,
            self.fps,
            self.hi_res,
        );
        let end = self.events.get(pos).map_or(tick, |e| e.tick);
        Some((tick.min(end), bpm))
    }

    pub fn start(&self) -> u32 {
        self.events[0].smpte_subframes.unwrap_or_default()
    }
    pub fn end(&self) -> u32 {
        self.events
            .last()
            .and_then(|e| e.smpte_subframes)
            .unwrap_or_default()
    }

    pub fn locate(&self, p: Position) -> Option<Window> {
        self.locate_span(p, 2)
    }

    /// Quarter-frame groups span two frames. LTC labels span one.
    pub fn locate_span(&self, p: Position, step: u8) -> Option<Window> {
        if p.fps != self.fps || step == 0 {
            return None;
        }
        let sf = p.frame.checked_mul(SUBFRAMES)?;
        let next_sf = sf.saturating_add(u32::from(step) * SUBFRAMES).min(self.end());
        // A reference can start between two full MTC readings. Reserve
        // the first attack at its authored offset instead of skipping it.
        let from = if p.direction == 1 && sf < self.start() && next_sf > self.start() {
            self.start()
        } else {
            sf
        };
        let (tick, bpm) = self.at_time(from)?;
        let (next, _) = self.at_time(next_sf)?;
        let unit = frame_seconds(p.fps) / f64::from(SUBFRAMES);
        // An integer tick is almost always a fraction behind the packet.
        // Preserve that phase at each end of the interval. Use the packet
        // boundaries if the tempo and anchor pair disagree by over a frame.
        let phase = |t, base| {
            self.at_tick(t)
                .filter(|&x| x <= base && base - x < SUBFRAMES)
                .map_or(0., |x| f64::from(base - x) * unit)
        };
        let scale = if self.hi_res { 2. } else { 1. };
        let view = |v| (f64::from(v) - f64::from(TICK_ORIGIN)) / scale;
        Some(Window {
            tick: view(tick),
            through: view(next),
            delay: f64::from(from - sf) * unit - phase(tick, from),
            end_phase: phase(next, next_sf),
            seconds: f64::from(next_sf - sf) * unit,
            bpm: f64::from(bpm) / 100.,
        })
    }
}

#[derive(Debug, Clone, Copy)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct Window {
    pub delay: f64,
    pub end_phase: f64,
    pub tick: f64,
    pub through: f64,
    pub seconds: f64,
    pub bpm: f64,
}
