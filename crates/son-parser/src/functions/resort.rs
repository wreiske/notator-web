//! Fast equivalent of the trap 0x1e insertion sort, used for large edits.
//! A two-run merge can put an entire second performance behind the first
//! one. Moving each event back one slot at a time stalls the audio scheduler.
use crate::image::Event;
use std::collections::HashMap;

fn pitch(e: &Event, desc: bool) -> u8 {
    if desc {
        !e.lead[0]
    } else {
        e.lead[0]
    }
}

fn can_move(e: &Event) -> bool {
    matches!(e.status(), 9 | 4)
}

fn release(e: &Event) -> Option<u16> {
    // Quantize memories stay in arrival order across crossings of bare
    // releases with the same pitch and channel (N:155bc). A release with
    // an extension always keeps its own memory.
    (e.ext.is_empty() && (e.status() == 8 || (e.status() == 9 && e.lead[4] & 0xfe == 0)))
        .then(|| u16::from_be_bytes([e.lead[0], e.channel()]))
}

fn ties(events: &[Event], ids: &mut [usize], desc: bool) {
    if ids.len() <= 16 {
        for i in 1..ids.len() {
            let event = &events[ids[i]];
            if !can_move(event) {
                continue;
            }
            let key = pitch(event, desc);
            let mut j = i;
            while j > 0 && key < pitch(&events[ids[j - 1]], desc) {
                ids.swap(j - 1, j);
                j -= 1;
            }
        }
        return;
    }
    if ids.iter().skip(1).all(|&id| can_move(&events[id])) {
        ids.sort_by_key(|&id| pitch(&events[id], desc));
        return;
    }
    // A controller always appends. A note can pass it, so treating it
    // as an immovable partition or using an ordinary pitch sort is wrong.
    // tails[k] is the rightmost event whose ordered pitch is <= k.
    const NONE: usize = usize::MAX;
    let mut tails = [NONE; 256];
    let mut next = vec![NONE; ids.len()];
    let mut head = NONE;
    let mut last = NONE;
    for (i, &id) in ids.iter().enumerate() {
        let e = &events[id];
        let key = pitch(e, desc) as usize;
        let moving = can_move(e);
        let prev = if moving { tails[key] } else { last };
        let link = if prev == NONE {
            &mut head
        } else {
            &mut next[prev]
        };
        let successor = std::mem::replace(link, i);
        next[i] = successor;
        if successor == NONE {
            last = i;
        }
        if !moving {
            tails[key..].fill(i);
        } else {
            // Larger thresholds whose predecessor was farther right
            // keep it. These thresholds form a contiguous suffix.
            for tail in &mut tails[key..] {
                if *tail != prev {
                    break;
                }
                *tail = i;
            }
        }
    }
    let input = ids.to_vec();
    for id in ids {
        *id = input[head];
        head = next[head];
    }
}

pub(super) fn large(events: &mut [Event], desc: bool, ids: &mut [usize]) {
    if events.windows(2).all(|w| {
        let (a, b) = (&w[0], &w[1]);
        a.position() < b.position()
            || (a.position() == b.position() && (!can_move(b) || pitch(a, desc) <= pitch(b, desc)))
    }) {
        return;
    }
    let mut permutation: Vec<_> = (0..events.len()).collect();
    // Keep original arrival order until we apply the status-specific
    // tie rule. Sorting by (tick, pitch) would change MIDI ordering.
    permutation.sort_by_key(|&i| events[i].position());
    for run in permutation.chunk_by_mut(|&i, &j| events[i].position() == events[j].position()) {
        if run.len() > 1 {
            ties(events, run, desc)
        }
    }
    let mut memory = HashMap::<u16, Vec<u8>>::new();
    for e in events.iter().rev() {
        if let Some(key) = release(e) {
            memory.entry(key).or_default().push(e.quant());
        }
    }
    for &src in &permutation {
        let e = &mut events[src];
        if let Some(key) = release(e) {
            let q = memory.get_mut(&key).unwrap().pop().unwrap();
            crate::quantize::set_quant(e, q);
        }
    }
    // Move the event and the source index through the same cycles.
    for i in 0..permutation.len() {
        let mut j = i;
        while permutation[j] != i {
            let k = std::mem::replace(&mut permutation[j], j);
            events.swap(j, k);
            if !ids.is_empty() {
                ids.swap(j, k);
            }
            j = k;
        }
        permutation[j] = j;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::{TrackBlock, TRACK_HEADER_LEN};
    #[test]
    fn large_sort_preserves_track_bytes_and_ids_like_the_original_loop() {
        let mut seed = 12345u32;
        let mut rand = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed >> 10
        };
        for period in [1, 2, 8, 20, 250, 4096] {
            for desc in [true, false] {
                for batch in 0..5 {
                    let mut t = TrackBlock::empty([0; TRACK_HEADER_LEN]);
                    for j in 0..(259 + batch * 48) {
                        let status = if batch == 0 {
                            9
                        } else {
                            [4, 7, 8, 8, 9, 9, 9, 9, 11, 12, 13, 14, 15][rand() as usize % 13]
                        };
                        let mut e = Event::new(
                            status,
                            (rand() % 8 + 52) as u8,
                            rand() % period,
                            if rand() % 3 == 0 {
                                0
                            } else {
                                (rand() % 127 + 1) as u8
                            },
                            (rand() % 2) as u8,
                            (rand() % 32) as u8,
                        );
                        if j % 5 == 0 {
                            e.ext.push(Event::pack_ext([1, 2, 3, 4, 5, 6], 6))
                        }
                        t.events.push(e);
                    }
                    let mut expected = t.clone();
                    let mut original: Vec<_> = (0..t.events.len()).rev().collect();
                    let mut ids = original.clone();
                    super::super::insertion_sort(&mut expected, desc, &mut original);
                    large(&mut t.events, desc, &mut ids);
                    assert_eq!(ids, original);
                    assert_eq!(t.events, expected.events);
                }
            }
        }
    }
}
