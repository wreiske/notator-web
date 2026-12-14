//! Fit invalid extension lengths to an independent recording of the
//! complete track. Never take a replacement data byte from that recording.
use super::{atari_dump_plan, AtariDumpAction, Damage, Event, TrackBlock};

const MISMATCH: &str = "The capture must contain all SysEx messages from this track in order. Check for a missing, extra or changed byte.";
const INCOMPLETE: &str = "This track has incomplete SysEx framing. Use a matching song backup.";

/// A fixed run of bytes ends at the first (mandatory) byte of a damaged
/// block. Between that run and the next we can take 0..5 more bytes.
struct Gap {
    end: usize,
    more: [u8; 5],
}

/// Reachable extra-byte counts, bounded by the remaining capacity.
/// Each bit records one incoming edge (the selected length 1..6).
struct Row {
    lo: usize,
    incoming: Vec<u8>,
}

impl Row {
    fn new(used: usize, total: usize, extra: usize) -> Self {
        let lo = extra.saturating_sub(5 * (total - used));
        let hi = extra.min(5 * used);
        Self {
            lo,
            incoming: vec![0; hi - lo + 1],
        }
    }

    /// Prune the row against the fixed run. For long repetitive data
    /// scan the window once with KMP, including overlapping matches.
    fn retain(&mut self, literal: &[u8], bytes: &[u8]) {
        let width = self.incoming.len();
        let window = &bytes[self.lo..self.lo + width - 1 + literal.len()];
        if width <= 16 || literal.len() <= 32 {
            for (i, mask) in self.incoming.iter_mut().enumerate() {
                if *mask != 0 && !window[i..].starts_with(literal) {
                    *mask = 0;
                }
            }
            return;
        }
        let mut prefix = vec![0; literal.len()];
        let mut k = 0;
        for i in 1..literal.len() {
            while k != 0 && literal[k] != literal[i] {
                k = prefix[k - 1];
            }
            k += usize::from(literal[k] == literal[i]);
            prefix[i] = k;
        }
        k = 0;
        for (i, &byte) in window.iter().enumerate() {
            while k != 0 && literal[k] != byte {
                k = prefix[k - 1];
            }
            k += usize::from(literal[k] == byte);
            if k == literal.len() {
                k = prefix[k - 1];
            } else if i + 1 >= literal.len() {
                self.incoming[i + 1 - literal.len()] = 0;
            }
        }
    }
}

fn solve(
    body: &[u8],
    fixed: &[u8],
    gaps: &[Gap],
    bad: &mut [Damage],
    budget: &mut usize,
) -> Result<(), &'static str> {
    let extra = body.len().checked_sub(fixed.len()).ok_or(MISMATCH)?;
    if gaps.len() != bad.len() || extra > 5 * gaps.len() {
        return Err(MISMATCH);
    }
    let tail = gaps.last().map_or(0, |g| g.end);
    if body[tail + extra..] != fixed[tail..] {
        return Err(MISMATCH);
    }
    if gaps.is_empty() {
        return Ok(());
    }
    // Bound time as well as memory across multiple messages. A full Korg
    // M1 bank has over 5,500 extensions but few possible byte positions
    // per row. Highly ambiguous data can have thousands per row.
    for used in 0..=gaps.len() {
        let width = 1 + extra.min(5 * used) - extra.saturating_sub(5 * (gaps.len() - used));
        *budget = budget
            .checked_sub(width)
            .ok_or("Too many possible lengths to compare. Choose a matching song backup.")?;
    }
    let mut rows = Vec::with_capacity(gaps.len() + 1);
    let mut row = Row::new(0, gaps.len(), extra);
    row.incoming[0] = 1;
    let mut start = 0;
    for (i, gap) in gaps.iter().enumerate() {
        row.retain(&fixed[start..gap.end], &body[start..]);
        let mut next = Row::new(i + 1, gaps.len(), extra);
        for (offset, &reachable) in row.incoming.iter().enumerate() {
            if reachable == 0 {
                continue;
            }
            let used = row.lo + offset;
            for n in 0..=5.min(extra - used) {
                if n > 0 && body[gap.end + used + n - 1] != gap.more[n - 1] {
                    break;
                }
                if used + n >= next.lo {
                    next.incoming[used + n - next.lo] |= 1 << (n + 1);
                }
            }
        }
        if next.incoming.iter().all(|v| *v == 0) {
            return Err(MISMATCH);
        }
        rows.push(row);
        row = next;
        start = gap.end;
    }
    // The final row has one state, the exact length of this capture.
    // A feasible prefix counts only if a complete suffix also uses it.
    let mut reaches_end = vec![true];
    for (change, prev) in bad.iter_mut().rev().zip(rows.into_iter().rev()) {
        let mut earlier = vec![false; prev.incoming.len()];
        for (j, &live) in reaches_end.iter().enumerate() {
            if !live {
                continue;
            }
            let mut mask = row.incoming[j];
            change.mask |= mask;
            while mask != 0 {
                let n = mask.trailing_zeros() as usize - 1;
                earlier[row.lo + j - n - prev.lo] = true;
                mask &= mask - 1;
            }
        }
        reaches_end = earlier;
        row = prev;
    }
    Ok(())
}

fn message(
    events: &[Event],
    body: &[u8],
    bad: &mut [Damage],
    budget: &mut usize,
) -> Result<(), &'static str> {
    let mut fixed = Vec::new();
    let mut gaps = Vec::new();
    for event in events.iter().filter(|e| e.status() == 15) {
        fixed.extend([event.data1() & 127, event.data2() & 127]);
        for index in 0..event.ext.len() {
            let (data, n) = event.ext_payload(index);
            let data = data.map(|byte| byte & 127);
            if (1..=6).contains(&n) {
                fixed.extend_from_slice(&data[..usize::from(n)]);
            } else {
                fixed.push(data[0]);
                gaps.push(Gap {
                    end: fixed.len(),
                    more: data[1..].try_into().unwrap(),
                });
            }
            if fixed.len() > body.len() {
                return Err(MISMATCH);
            }
        }
    }
    solve(body, &fixed, &gaps, bad, budget)
}

pub(super) fn infer(
    track: &TrackBlock,
    bad: &mut [Damage],
    mut capture: &[u8],
) -> Result<(), &'static str> {
    if capture.len() > 4 * 1024 * 1024 {
        return Err("Choose a capture up to 4 MiB.");
    }
    let mut first = None;
    let mut budget = 22 * 1024 * 1024;
    for step in atari_dump_plan(track) {
        match step.action {
            AtariDumpAction::Payload { short: true, .. }
            | AtariDumpAction::Bytes {
                trailing_eox: true, ..
            }
            | AtariDumpAction::Bytes {
                reads_end: true, ..
            } => return Err(INCOMPLETE),
            AtariDumpAction::Payload { start, end, .. } => {
                let last = step.event_index;
                if start && first.replace(last).is_some() {
                    return Err(INCOMPLETE);
                }
                if end {
                    let begin = first.take().ok_or(INCOMPLETE)?;
                    let data = capture.strip_prefix(&[0xf0]).ok_or(MISMATCH)?;
                    let eox = data.iter().position(|&v| v >= 128).ok_or(MISMATCH)?;
                    if data[eox] != 0xf7 {
                        return Err(MISMATCH);
                    }
                    let lo = bad.partition_point(|d| d.event < begin);
                    let hi = bad.partition_point(|d| d.event <= last);
                    message(
                        &track.events[begin..=last],
                        &data[..eox],
                        &mut bad[lo..hi],
                        &mut budget,
                    )?;
                    capture = &data[eox + 1..];
                }
            }
            _ => {}
        }
    }
    if first.is_some() {
        return Err(INCOMPLETE);
    }
    if !capture.is_empty() {
        return Err(MISMATCH);
    }
    Ok(())
}

/// Independent final check using the same packet builder as playback.
pub(super) fn verify(track: &TrackBlock, capture: &[u8]) -> Result<(), &'static str> {
    let mut bytes = capture;
    for (_, packet, _) in crate::sysex::transmissions(track) {
        bytes = bytes.strip_prefix(packet.data.as_slice()).ok_or(MISMATCH)?;
    }
    if !bytes.is_empty() {
        return Err(MISMATCH);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn blank(index: usize) -> Damage {
        Damage {
            event: 0,
            index,
            stored: 0,
            mask: 0,
        }
    }

    #[test]
    fn choices_are_exact_for_every_distinct_recording() {
        // Compare to all 6^4 interpretations. Repeated runs produce
        // legitimate ambiguous answers as well as dead-end prefixes.
        for data in [
            [[0; 6]; 4],
            [
                [3, 2, 3, 2, 3, 2],
                [3, 2, 3, 0, 3, 2],
                [3, 0, 0, 0, 0, 0],
                [0; 6],
            ],
            [[8; 6], [2; 6], [9; 6], [4; 6]],
        ] {
            let mut all: HashMap<Vec<u8>, [u8; 4]> = HashMap::new();
            for mut n in 0..6usize.pow(4) {
                let mut bytes = vec![1, 2];
                let mut masks = [0; 4];
                for (i, block) in data.iter().enumerate() {
                    let len = 1 + n % 6;
                    n /= 6;
                    bytes.extend_from_slice(&block[..len]);
                    masks[i] = 1 << len;
                }
                bytes.push(90);
                let union = all.entry(bytes).or_default();
                for i in 0..4 {
                    union[i] |= masks[i];
                }
            }
            let fixed = [1, 2, data[0][0], data[1][0], data[2][0], data[3][0], 90];
            let gaps = [0, 1, 2, 3].map(|i| Gap {
                end: i + 3,
                more: data[i][1..].try_into().unwrap(),
            });
            for (bytes, expected) in all {
                let mut bad = [0, 1, 2, 3].map(blank);
                let mut budget = 100;
                solve(&bytes, &fixed, &gaps, &mut bad, &mut budget).unwrap();
                assert_eq!(bad.map(|b| b.mask), expected);
            }
        }
    }

    #[test]
    fn fixed_run_scan_preserves_overlaps_and_unreachable_states() {
        for period in 1..8 {
            let literal: Vec<_> = (0..67).map(|i| i % period).collect();
            let original = (0..92).map(|i| i % 7).collect::<Vec<_>>();
            for off in 0..160 {
                let mut bytes: Vec<_> = (0..172).map(|i| i % period).collect();
                bytes[off] = 127;
                let mut row = Row {
                    lo: 7,
                    incoming: original.clone(),
                };
                row.retain(&literal, &bytes);
                for (i, &reachable) in original.iter().enumerate() {
                    let matches = bytes[7 + i..].starts_with(&literal);
                    assert_eq!(row.incoming[i], if matches { reachable } else { 0 });
                }
            }
        }
    }

    #[test]
    fn excessive_ambiguity_exhausts_the_shared_budget_before_allocating_rows() {
        let gaps = [
            Gap {
                end: 1,
                more: [0; 5],
            },
            Gap {
                end: 2,
                more: [0; 5],
            },
        ];
        let mut budget = 15;
        let run =
            |left: &mut usize| solve(&[0; 7], &[0; 2], &gaps, &mut [blank(0), blank(1)], left);
        run(&mut budget).unwrap();
        assert_eq!(budget, 7);
        assert!(run(&mut budget).unwrap_err().contains("Too many"));
    }
}
