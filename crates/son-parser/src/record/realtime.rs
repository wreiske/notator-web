//! The two input slots in MIDI Input Handling (N:1112a..114da).
//! The track Transform command has a different arithmetic path. There is
//! no duration, time selection, random number or position ramp in this ISR.

use crate::functions::events::{engine_filter, transform_set, Result16, SetMode, TransformSet};
use crate::image::{Event, SonImage};
use crate::options::{read_universal_map, InputPortConfig};

#[derive(Debug, Clone)]
pub(super) struct Stage {
    model: TransformSet,
    map: Option<[u8; 128]>,
}

impl Stage {
    pub(super) fn pair(img: &SonImage, port: InputPortConfig) -> [Option<Self>; 2] {
        // The first slot is the low byte of the word. Other bits select
        // independent options and do not extend the set number.
        [port.param3, port.param2].map(|byte| {
            let index = (byte >> 2) & 15;
            if !(1..=10).contains(&index) {
                return None;
            }
            let model = transform_set(img, index as usize)?;
            let map = if model.op_map {
                read_universal_map(img, model.map as usize)
            } else {
                None
            };
            Some(Self { model, map })
        })
    }

    fn process(&self, mut v: i16) -> i16 {
        let m = &self.model;
        if m.op_mul {
            // Two separate signed DIVS, truncated toward zero. Overflow
            // leaves the original low word for the next word operation.
            let div = |n: i32| i16::try_from(n / 100).unwrap_or(n as i16);
            v = div(v as i32 * div(m.mul) as i32);
        }
        if m.op_add {
            v = v.wrapping_add(m.add);
        }
        if let Some(map) = &self.map {
            v = map[(v as u16).min(127) as usize] as i16;
        }
        v
    }

    fn convert(&self, src: &Event) -> Event {
        let m = &self.model;
        let mut event = src.clone();
        let mut fields = [src.channel() as i16, src.data1() as i16, src.data2() as i16];
        if let Some(v) = fields.get_mut(m.process.wrapping_sub(1) as usize) {
            *v = self.process(*v);
        }
        let result = |item: Result16, original: u8| match item {
            Result16::Value(v) => v,
            Result16::Field(n @ -4..=-2) => fields[(-2 - n) as usize],
            _ => original as i16,
        };
        if m.status_cond && (src.status() != 8 || m.status == 0x80) {
            event.set_status(m.result_status >> 4);
        }
        event.set_channel(result(m.result_channel, src.channel()) as u8 & 15);
        event.set_data1(result(m.result_data1, src.data1()).clamp(0, 127) as u8);
        if m.result_data2 != Result16::Keep {
            let value = result(m.result_data2, src.data2());
            let data2 = match event.status() {
                9 if src.status() <= 9 && src.data2() == 0 => 0,
                9 if src.data2() != 0 => value.clamp(1, 127) as u8,
                7 if value >= 0 && !(5..=12).contains(&event.data1()) => {
                    let value = value.min(255);
                    event.set_channel((value as u8 & 128) >> 4);
                    value as u8 & 127
                }
                _ => value.clamp(0, 127) as u8,
            };
            event.set_data2(data2);
        }
        event
    }

    /// Primary is passed to the next slot. Copies and automatic note-offs
    /// are enqueued after it and bypass subsequent transformations.
    pub(super) fn apply(&self, primary: &mut Event, extra: &mut Vec<Event>) -> bool {
        let m = &self.model;
        if !engine_filter(
            &m.raw,
            primary.status() << 4,
            primary.channel(),
            primary.data1(),
            primary.data2(),
        ) {
            return true;
        }
        if m.mode == SetMode::Delete {
            return false;
        }
        // A channel input cannot synthesize a valid system-exclusive block.
        if m.status_cond && m.result_status >= 0xf0 {
            return true;
        }
        let mut out = self.convert(primary);
        if m.mode == SetMode::Copy {
            extra.push(out);
        } else {
            let release = m.auto_note_off && primary.status() > 9 && out.is_note_on();
            if release {
                *primary = out.clone();
                out.set_data2(0);
                extra.push(out);
            } else {
                *primary = out;
            }
        }
        true
    }
}
