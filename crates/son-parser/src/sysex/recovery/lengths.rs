//! Joint recovery of missing three-bit counts. An extension can contribute
//! any prefix of one to six bytes, never an arbitrary subsequence. Work in
//! *transmitted* bytes, stripping the marker as N:14904 does.
use super::{Damage, Event};
use crate::sysex::{decode_sysex_handshake, SysExHandshake};

const DT1_MAX: usize = 136; // 138 bytes including F0 and F7
const K1_MAX: usize = 7 + 32 * 88;

#[derive(Clone, Copy)]
enum Format {
    Dt1,
    K1 { width: usize, bank: bool },
}

impl Format {
    fn bounds(self) -> (usize, usize) {
        match self {
            Self::Dt1 => (9, DT1_MAX),
            Self::K1 { width, bank } => {
                let target = 7 + width * if bank { 32 } else { 1 };
                (target, target)
            }
        }
    }

    fn byte(self, pos: usize, b: u8, step: &mut Step) -> bool {
        match self {
            Self::Dt1 => match pos {
                0 => b == 0x41,
                1 => b <= 31,
                2 => matches!(b, 0x16 | 0x2b | 0x42),
                3 => b == 0x12,
                _ => {
                    step.delta += u32::from(b);
                    true
                }
            },
            Self::K1 { width, bank } => match pos {
                0 => b == 0x40,
                1 => b <= 15,
                2 => b == if bank { 0x21 } else { 0x20 },
                3 => b == 0,
                4 => b == 3,
                5 => b <= 1,
                6 => b <= 95 && (b < 64) == (width == 88) && (!bank || b % 32 == 0),
                _ => {
                    if (pos - 7) % width == width - 1 {
                        // Require (0xa5 + sum - checksum) mod 128 = 0 at
                        // *every* patch boundary. This also resets the sum
                        // for the next patch, even inside the same extension.
                        step.delta += 0xa5 - u32::from(b);
                        step.allowed &= 1u128.rotate_right(step.delta);
                    } else {
                        step.delta += u32::from(b);
                    }
                    true
                }
            },
        }
    }
}

// Mask of incoming sums which pass any intervening checksums, and rotation
// needed to advance those sums from the start of this part to its end.
#[derive(Clone, Copy)]
struct Step {
    allowed: u128,
    delta: u32,
}

struct Part {
    data: [u8; 6],
    min: usize,
    max: usize,
    damage: Option<usize>,
}

fn parts(events: &[Event], damage_count: usize, limit: usize) -> Option<Vec<Part>> {
    let mut items = Vec::new();
    let mut damaged = 0;
    let mut min = 0;
    for (pos, event) in events.iter().enumerate() {
        if pos % 2 != 0 {
            if !matches!(
                decode_sysex_handshake(event),
                Some(SysExHandshake::WaitBytesContinue { .. })
            ) {
                return None;
            }
            continue;
        }
        if event.status() != 15 || event.ext.is_empty() {
            return None;
        }
        items.push(Part {
            data: [event.data1() & 127, event.data2() & 127, 0, 0, 0, 0],
            min: 2,
            max: 2,
            damage: None,
        });
        min += 2;
        for i in 0..event.ext.len() {
            let (data, count) = event.ext_payload(i);
            if (data[3] & 128 != 0) != (i + 1 == event.ext.len()) {
                return None;
            }
            let (lo, hi, damage) = if (1..=6).contains(&count) {
                (count as usize, count as usize, None)
            } else {
                damaged += 1;
                (1, 6, Some(damaged - 1))
            };
            min += lo;
            if min > limit {
                return None;
            }
            items.push(Part {
                data: data.map(|b| b & 127),
                min: lo,
                max: hi,
                damage,
            });
        }
    }
    (events.len() % 2 == 1 && damage_count == damaged).then_some(items)
}

// Each bit is a possible sum modulo 128. Each row is the set of reachable
// sums at each byte position. Leave out positions which could never reach
// the end of this frame, even by choosing the longest/shortest suffix.
struct Row {
    start: usize,
    sums: Vec<u128>,
}

impl Row {
    fn end(&self) -> usize {
        self.start + self.sums.len()
    }

    fn empty_like(&self) -> Self {
        Self {
            start: self.start,
            sums: vec![0; self.sums.len()],
        }
    }
}

/// Visit transitions once in each direction. The header can cross a bad
/// count or a wait, so test bytes at their *candidate* positions.
fn visit(
    format: Format,
    part: &Part,
    row: &Row,
    next: std::ops::Range<usize>,
    mut edge: impl FnMut(usize, usize, usize, Step),
) {
    for (i, sums) in row.sums.iter().enumerate() {
        if *sums == 0 {
            continue;
        }
        let used = row.start + i;
        let mut step = Step {
            allowed: u128::MAX,
            delta: 0,
        };
        for (k, &b) in part.data[..part.max].iter().enumerate() {
            let len = k + 1;
            let end = used + len;
            if end >= next.end {
                break;
            }
            if !format.byte(used + k, b, &mut step) || step.allowed & sums == 0 {
                break;
            }
            if len >= part.min && end >= next.start {
                edge(i, end - next.start, len, step);
            }
        }
    }
}

pub(super) fn solve(events: &[Event], bad: &mut [Damage]) {
    let Some(first) = events.first().filter(|e| !e.ext.is_empty()) else {
        return;
    };
    match first.data1() & 127 {
        0x41 => {
            if let Some(parts) = parts(events, bad.len(), DT1_MAX) {
                solve_frame(Format::Dt1, &parts, bad);
            }
        }
        0x40 => {
            // Every permissible count transmits at least one byte, so
            // the first extension byte fixes the K1 command.
            let bank = match first.ext_payload(0).0[0] {
                0x20 => false,
                0x21 => true,
                _ => return,
            };
            if let Some(parts) = parts(events, bad.len(), if bank { K1_MAX } else { 95 }) {
                for width in [76, 88] {
                    solve_frame(Format::K1 { width, bank }, &parts, bad);
                }
            }
        }
        _ => (),
    }
}

/// Mark only counts on at least one complete solution. Each part has at
/// most six transitions per reachable position, independent of the number
/// of assignments. Exact K1 sizes usually leave only a few offsets.
fn solve_frame(format: Format, parts: &[Part], bad: &mut [Damage]) {
    let (min, max) = format.bounds();
    let mut min_left = parts.iter().map(|p| p.min).sum::<usize>();
    let mut max_left = parts.iter().map(|p| p.max).sum::<usize>();
    if max_left < min || min_left > max {
        return;
    }
    let mut rows = vec![Row {
        start: 0,
        sums: vec![1],
    }];
    for part in parts {
        min_left -= part.min;
        max_left -= part.max;
        let prev = rows.last().unwrap();
        let start = (prev.start + part.min).max(min.saturating_sub(max_left));
        let end = (prev.end() + part.max).min(max + 1 - min_left);
        if start >= end {
            return;
        }
        let mut sums = vec![0; end - start];
        visit(format, part, prev, start..end, |i, j, _, step| {
            sums[j] |= (prev.sums[i] & step.allowed).rotate_left(step.delta);
        });
        if sums.iter().all(|s| *s == 0) {
            return;
        }
        rows.push(Row { start, sums });
    }

    // Only terminal sum zero is a match, including the transmitted checksum.
    let mut good = rows.pop().unwrap();
    for sum in &mut good.sums {
        *sum &= 1;
    }
    for (part, prev) in parts.iter().zip(&rows).rev() {
        let mut before = prev.empty_like();
        visit(
            format,
            part,
            prev,
            good.start..good.end(),
            |i, j, len, step| {
                let here = prev.sums[i] & step.allowed & good.sums[j].rotate_right(step.delta);
                if here != 0 {
                    before.sums[i] |= here;
                    if let Some(index) = part.damage {
                        bad[index].mask |= 1 << len;
                    }
                }
            },
        );
        good = before;
    }
}
