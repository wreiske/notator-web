//! Joint recovery of missing three-bit counts. An extension can contribute
//! any prefix of one to six bytes, never an arbitrary subsequence. Work in
//! *transmitted* bytes, stripping the marker as N:14904 does.
use super::{Damage, Event};
use crate::sysex::{decode_sysex_handshake, SysExHandshake};

const MAX: usize = 136; // 138 bytes including F0 and F7
const MIN: usize = 9;

struct Part {
    data: [u8; 6],
    min: usize,
    max: usize,
    damage: Option<usize>,
}

fn parts(events: &[Event], damage_count: usize) -> Option<Vec<Part>> {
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
            if min > MAX {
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
    part: &Part,
    row: &Row,
    next: std::ops::Range<usize>,
    mut edge: impl FnMut(usize, usize, usize, u32),
) {
    for (i, sums) in row.sums.iter().enumerate() {
        if *sums == 0 {
            continue;
        }
        let used = row.start + i;
        let mut delta = 0;
        for (k, &b) in part.data[..part.max].iter().enumerate() {
            let len = k + 1;
            let end = used + len;
            if end >= next.end {
                break;
            }
            match used + k {
                0 if b != 0x41 => break,
                1 if b > 31 => break,
                2 if !matches!(b, 0x16 | 0x2b | 0x42) => break,
                3 if b != 0x12 => break,
                0..=3 => (),
                _ => delta += u32::from(b),
            }
            if len >= part.min && end >= next.start {
                edge(i, end - next.start, len, delta);
            }
        }
    }
}

/// Mark only counts on at least one complete solution. With n damaged
/// extensions this needs at most 6 × 137 transitions per part per pass,
/// independent of how many of the 6^n assignments actually work.
pub(super) fn solve(events: &[Event], bad: &mut [Damage]) {
    let Some(parts) = parts(events, bad.len()) else {
        return;
    };
    let mut min_left = parts.iter().map(|p| p.min).sum::<usize>();
    let mut max_left = parts.iter().map(|p| p.max).sum::<usize>();
    if max_left < MIN {
        return;
    }
    let mut rows = vec![Row {
        start: 0,
        sums: vec![1],
    }];
    for part in &parts {
        min_left -= part.min;
        max_left -= part.max;
        let prev = rows.last().unwrap();
        let start = (prev.start + part.min).max(MIN.saturating_sub(max_left));
        let end = (prev.end() + part.max).min(MAX + 1 - min_left);
        if start >= end {
            return;
        }
        let mut sums = vec![0; end - start];
        visit(part, prev, start..end, |i, j, _, delta| {
            sums[j] |= prev.sums[i].rotate_left(delta);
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
        visit(part, prev, good.start..good.end(), |i, j, len, delta| {
            let here = prev.sums[i] & good.sums[j].rotate_right(delta);
            if here != 0 {
                before.sums[i] |= here;
                if let Some(index) = part.damage {
                    bad[index].mask |= 1 << len;
                }
            }
        });
        good = before;
    }
}
