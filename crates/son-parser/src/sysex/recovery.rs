//! Offline lengths for damaged SysEx blocks. N:18bce reads three bits per
//! extension, independently of the marker. Never run a damaged count through
//! the original transmitter. The guesses here are a preservation aid only.
mod capture;
mod lengths;

use super::{atari_dump_plan, roland_checksum, transmission, valid_dump, AtariDumpAction};
use crate::image::*;
use crate::roll::revision;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub enum Source {
    Undo,
    Backup,
    Checksum,
    Capture,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Block {
    pub event_index: usize,
    /// Numbered from one, like the packet storage warning.
    pub block: usize,
    pub stored: u8,
    pub choices: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Report {
    pub source: Source,
    pub revision: String,
    pub invalid: usize,
    pub ambiguous: usize,
    pub unmatched: usize,
    pub examples: Vec<Block>,
}

struct Damage {
    event: usize,
    index: usize,
    stored: u8,
    mask: u8,
}

impl Damage {
    fn set(&self, track: &mut TrackBlock, count: u8) {
        let e = &mut track.events[self.event];
        let (payload, _) = e.ext_payload(self.index);
        e.ext[self.index] = Event::pack_ext(payload, count);
    }
}

/// Require identical event storage, including every flag and unused byte,
/// except the three bits at each bad count. Never import another song's data.
fn matches(track: &TrackBlock, saved: &TrackBlock) -> bool {
    saved.params().ghost_of == 0
        && track.events.len() == saved.events.len()
        && valid_dump(saved)
        && track.events.iter().zip(&saved.events).all(|(a, b)| {
            if a.lead != b.lead || a.ext.len() != b.ext.len() {
                return false;
            }
            if a.status() != 15 {
                return a.ext == b.ext;
            }
            (0..a.ext.len()).all(|i| {
                let (payload, count) = a.ext_payload(i);
                a.ext[i] == b.ext[i]
                    || (!(1..=6).contains(&count)
                        && Event::pack_ext(payload, b.ext_payload(i).1) == b.ext[i])
            })
        })
}

fn dt1(data: &[u8]) -> bool {
    // Same strict frame domain as the editor's Check Roland DT1.
    matches!(
        data,
        [0xf0, 0x41, 0..=31, 0x16 | 0x2b | 0x42, 0x12, .., 0xf7]
    ) && (11..=138).contains(&data.len())
        && roland_checksum(&data[5..data.len() - 2]) == data[data.len() - 2]
}

fn trial(track: &mut TrackBlock, first: usize, last: usize, bad: &mut [Damage]) {
    if bad.is_empty() {
        return;
    }
    lengths::solve(&track.events[first..=last], bad);
    if bad.iter().any(|d| d.mask.count_ones() != 1) {
        return;
    }
    // Always run a unique proposed solution through the real packet builder.
    // Do not export counts based on the search alone.
    for item in bad.iter() {
        item.set(track, item.mask.trailing_zeros() as u8);
    }
    let events = &track.events[first..=last];
    let verified = transmission(events, 0).is_some_and(|(packet, n)| {
        n == events.len() && (dt1(&packet.data) || crate::kawai_k1::decode(&packet.data).is_ok())
    });
    for item in bad {
        item.set(track, item.stored);
        if !verified {
            item.mask = 0;
        }
    }
}

fn infer(track: &mut TrackBlock, changes: &mut [Damage]) {
    let mut start = None;
    for step in atari_dump_plan(track) {
        if let AtariDumpAction::Payload {
            start: fresh,
            end,
            short,
        } = step.action
        {
            let last = step.event_index;
            if fresh {
                start = Some(last);
            }
            if short {
                start = None;
            } else if end {
                if let Some(first) = start.take() {
                    let lo = changes.partition_point(|d| d.event < first);
                    let hi = changes.partition_point(|d| d.event <= last);
                    trial(track, first, last, &mut changes[lo..hi]);
                }
            }
        }
    }
}

enum Reference<'a> {
    Backup(&'a SonImage),
    Capture(&'a [u8]),
    Auto,
}

fn candidate(
    img: &SonImage,
    slot: u16,
    input: Reference<'_>,
) -> Result<(Report, TrackBlock), &'static str> {
    if !(track_slot(1, 0)..SLOT_COUNT as u16).contains(&slot) {
        return Err("Select a track in patterns 1 to 99.");
    }
    let original = img
        .track(slot)
        .filter(|t| t.params().ghost_of == 0)
        .ok_or("Select the original track containing the packets.")?;
    let mut changes = Vec::new();
    for (event, e) in original
        .events
        .iter()
        .enumerate()
        .filter(|(_, e)| e.status() == 15)
    {
        for index in 0..e.ext.len() {
            let stored = e.ext_payload(index).1;
            if !(1..=6).contains(&stored) {
                if changes.len() == 4096 && matches!(input, Reference::Auto) {
                    return Err(
                        "More than 4,096 damaged blocks. Choose a matching capture or song backup.",
                    );
                }
                if changes.len() == 65_536 {
                    return Err(
                        "More than 65,536 damaged blocks. Check the source file before continuing.",
                    );
                }
                changes.push(Damage {
                    event,
                    index,
                    stored,
                    mask: 0,
                });
            }
        }
    }
    if changes.is_empty() {
        return Err("The track has no invalid SysEx byte counts.");
    }
    let mut track = original.clone();
    let (source, reference) = if let Reference::Capture(bytes) = input {
        capture::infer(original, &mut changes, bytes)?;
        (Source::Capture, None)
    } else if let Reference::Backup(other) = input {
        if other.ticks_per_quarter() != img.ticks_per_quarter() {
            return Err("Choose a backup with the same file resolution (192 or 384 PPQN).");
        }
        let saved = other.track(slot).filter(|t| matches(original, t))
            .ok_or("Choose a backup with the same events in this track and valid lengths. Only damaged count bits may differ.")?;
        (Source::Backup, Some(saved))
    } else if let Some(saved) = img
        .track(SLOT_UNDO)
        .filter(|t| img.param_u16(0x24) == slot && matches(original, t))
    {
        (Source::Undo, Some(saved))
    } else {
        (Source::Checksum, None)
    };
    if let Some(saved) = reference {
        for item in &mut changes {
            item.mask = 1 << saved.events[item.event].ext_payload(item.index).1;
        }
    } else if source == Source::Checksum {
        infer(&mut track, &mut changes);
    }
    let (mut unmatched, mut ambiguous) = (0, 0);
    let mut examples = Vec::new();
    for item in &changes {
        match item.mask.count_ones() {
            0 => unmatched += 1,
            1 => item.set(&mut track, item.mask.trailing_zeros() as u8),
            _ => ambiguous += 1,
        }
        if examples.len() < 16 {
            examples.push(Block {
                event_index: item.event,
                block: item.index + 1,
                stored: item.stored,
                choices: (1..=6).filter(|&n| item.mask & (1 << n) != 0).collect(),
            });
        }
    }
    if let Reference::Capture(bytes) = input {
        if unmatched + ambiguous == 0 {
            capture::verify(&track, bytes)?;
        }
    }
    let revision = format!(
        "{source:?}-{}-{}",
        revision(img, slot, original),
        revision(img, slot, &track)
    );
    let report = Report {
        source,
        revision,
        invalid: changes.len(),
        ambiguous,
        unmatched,
        examples,
    };
    Ok((report, track))
}

pub fn inspect(
    img: &SonImage,
    slot: u16,
    backup: Option<&SonImage>,
) -> Result<Report, &'static str> {
    candidate(img, slot, backup.map_or(Reference::Auto, Reference::Backup))
        .map(|(report, _)| report)
}

/// Fit counts to an entire local wire capture. Expects SysEx only,
/// including F0 and F7 but without interleaved real-time bytes.
pub fn inspect_capture(img: &SonImage, slot: u16, bytes: &[u8]) -> Result<Report, &'static str> {
    candidate(img, slot, Reference::Capture(bytes)).map(|(report, _)| report)
}

pub fn export(
    img: &SonImage,
    slot: u16,
    backup: Option<&SonImage>,
    expected: &str,
) -> Result<Vec<u8>, &'static str> {
    copy(
        img,
        slot,
        backup.map_or(Reference::Auto, Reference::Backup),
        expected,
    )
}

pub fn export_capture(
    img: &SonImage,
    slot: u16,
    bytes: &[u8],
    expected: &str,
) -> Result<Vec<u8>, &'static str> {
    copy(img, slot, Reference::Capture(bytes), expected)
}

fn copy(
    img: &SonImage,
    slot: u16,
    input: Reference<'_>,
    expected: &str,
) -> Result<Vec<u8>, &'static str> {
    let (report, track) = candidate(img, slot, input)?;
    if report.revision != expected {
        return Err("The track or its proposed lengths changed. Check the blocks again.");
    }
    if report.unmatched + report.ambiguous != 0 || !valid_dump(&track) {
        return Err("Each damaged block needs exactly one length. Try a compatible backup.");
    }
    let mut copy = img.clone();
    *copy.track_mut(slot).ok_or("Track unavailable.")? = track;
    let bytes = copy.to_bytes();
    if SonImage::parse(&bytes).as_ref() != Ok(&copy) {
        return Err("Could not verify the exported copy.");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sysex::{encode_sysex_handshake, pack_sysex_event, SysExHandshake};

    const TRACK: u16 = 32;

    fn setup() -> SonImage {
        let mut img = crate::file_ops::new_song();
        assert!(img.create_track(TRACK));
        let event =
            pack_sysex_event(TICK_ORIGIN, &[0x41, 16, 0x42, 0x12, 64, 0, 127, 0, 65]).unwrap();
        img.track_mut(TRACK).unwrap().events.push(event);
        img
    }

    fn count(img: &mut SonImage, event: usize, index: usize, value: u8) {
        Damage {
            event,
            index,
            stored: 0,
            mask: 0,
        }
        .set(img.track_mut(TRACK).unwrap(), value)
    }

    #[test]
    fn only_counts_change_in_an_independent_copy() {
        let correct = setup();
        for stored in [0, 7] {
            let mut img = correct.clone();
            count(&mut img, 0, 0, stored);
            let before = img.to_bytes();
            let r = inspect(&img, TRACK, None).unwrap();
            assert_eq!(r.source, Source::Checksum);
            assert_eq!(r.examples[0].choices, [6]);
            assert_eq!(
                export(&img, TRACK, None, &r.revision).unwrap(),
                correct.to_bytes()
            );
            assert_eq!(before, img.to_bytes());
            assert!(export(&img, TRACK, Some(&correct), &r.revision).is_err());
            img.track_mut(TRACK).unwrap().set_name("TEST");
            assert!(export(&img, TRACK, None, &r.revision).is_err());
        }
    }

    #[test]
    fn ambiguous_padding_needs_a_verified_reference() {
        let correct = setup();
        let mut img = correct.clone();
        count(&mut img, 0, 1, 7);
        let r = inspect(&img, TRACK, None).unwrap();
        assert_eq!(r.ambiguous, 1);
        assert_eq!(r.examples[0].choices, [1, 2, 3, 4, 5, 6]);
        assert!(export(&img, TRACK, None, &r.revision).is_err());
        let b = inspect(&img, TRACK, Some(&correct)).unwrap();
        assert_eq!(b.source, Source::Backup);
        assert_eq!(
            export(&img, TRACK, Some(&correct), &b.revision).unwrap(),
            correct.to_bytes()
        );
        let mut changed = correct.clone();
        count(&mut changed, 0, 1, 3);
        assert!(export(&img, TRACK, Some(&changed), &b.revision).is_err());
        for k in 0..6 {
            let mut other = correct.clone();
            other.track_mut(TRACK).unwrap().events[0].ext[1][k] ^= 1;
            assert!(inspect(&img, TRACK, Some(&other)).is_err());
        }
        let mut other = correct.clone();
        other.track_mut(TRACK).unwrap().events[0].ext[0][3] ^= 128;
        assert!(inspect(&img, TRACK, Some(&other)).is_err());
        assert!(inspect(&img, TRACK, Some(&img)).is_err());
        assert!(inspect(&img, 0, None).is_err());
        assert!(inspect(&correct, TRACK, None).is_err());
    }

    #[test]
    fn all_134_counts_can_be_forced_by_the_longest_frame() {
        // The header straddles the first two one-byte extensions. Any
        // additional byte, even zero padding, exceeds the DT1 size limit.
        for total in [133, 134, 135] {
            let mut img = setup();
            let e = &mut img.track_mut(TRACK).unwrap().events[0];
            e.ext = (0..total)
                .map(|i| {
                    let first = match i {
                        0 => 0x42,
                        1 => 0x12,
                        _ => 0,
                    };
                    Event::pack_ext([first, 0, 0, if i + 1 == total { 128 } else { 0 }, 0, 0], 1)
                })
                .collect();
            let saved = img.to_bytes();
            for i in 0..total {
                count(&mut img, 0, i, if i % 2 == 0 { 0 } else { 7 });
            }
            let r = inspect(&img, TRACK, None).unwrap();
            assert_eq!(r.invalid, total);
            assert_eq!(r.examples.len(), 16);
            match total {
                133 => {
                    assert_eq!(r.ambiguous, 132);
                    assert_eq!(r.examples[0].choices, [1]);
                    assert_eq!(r.examples[1].choices, [1, 2]);
                }
                134 => {
                    assert_eq!(r.unmatched + r.ambiguous, 0);
                    assert_eq!(export(&img, TRACK, None, &r.revision).unwrap(), saved);
                    continue;
                }
                _ => assert_eq!(r.unmatched, 135),
            }
            assert!(export(&img, TRACK, None, &r.revision).is_err());
        }
    }

    #[test]
    fn split_header_and_twenty_missing_lengths_with_nonzero_sums() {
        // P_USER 126 continues after the model byte. The checksum is in a
        // final intact block. Omitting even one byte loses 1..100 from a
        // sum of 128, so exactly one joint solution should survive.
        let mut img = setup();
        let mut tail = vec![0x12];
        tail.extend([1; 121]);
        tail.push(7);
        let t = img.track_mut(TRACK).unwrap();
        t.events = vec![
            pack_sysex_event(TICK_ORIGIN, &[0x41, 0, 0x16]).unwrap(),
            encode_sysex_handshake(TICK_ORIGIN, SysExHandshake::WaitBytesContinue { count: 2 }),
            pack_sysex_event(TICK_ORIGIN, &tail).unwrap(),
        ];
        let expected = img.to_bytes();
        count(&mut img, 0, 0, 0);
        for i in 0..20 {
            count(&mut img, 2, i, 7);
        }
        let r = inspect(&img, TRACK, None).unwrap();
        assert_eq!(r.invalid, 21);
        assert_eq!(r.examples[0].choices, [1]);
        assert_eq!(r.examples[1].choices, [6]);
        assert_eq!(export(&img, TRACK, None, &r.revision).unwrap(), expected);
        img.track_mut(TRACK).unwrap().events[1] =
            encode_sysex_handshake(TICK_ORIGIN, SysExHandshake::WaitBytesRestart { count: 2 });
        assert_eq!(inspect(&img, TRACK, None).unwrap().unmatched, 21);
    }

    fn k1(base: u8, bank: bool) -> Vec<u8> {
        let mut data = vec![0x40, 15, if bank { 0x21 } else { 0x20 }, 0, 3, 1, base];
        let width = if base < 64 { 88 } else { 76 };
        for i in 0..if bank { 32 } else { 1 } {
            data.push(i);
            data.extend(vec![0; width - 2]);
            data.push(0x25 + i);
        }
        data
    }

    #[test]
    fn k1_single_multi_and_each_bank_check_the_checksum_inside_each_patch() {
        for (base, bank) in [(31, false), (95, false), (0, true), (32, true), (64, true)] {
            let data = k1(base, bank);
            let mut img = setup();
            let event = &mut img.track_mut(TRACK).unwrap().events[0];
            *event = pack_sysex_event(TICK_ORIGIN, &data).unwrap();
            let last = event.ext.len() - 1;
            let expected = img.to_bytes();
            // Leave the final (short) extension intact. Only full-width
            // assignments can reach this patch size.
            for i in 0..last {
                count(&mut img, 0, i, 0);
            }
            let report = inspect(&img, TRACK, None).unwrap();
            assert_eq!(report.invalid, last);
            assert_eq!(
                export(&img, TRACK, None, &report.revision).unwrap(),
                expected
            );
        }
    }

    #[test]
    fn k1_rejects_compensating_errors_bad_addresses_and_invalid_programs() {
        let mut bad_checks = k1(0, true);
        bad_checks[7 + 87] += 1;
        bad_checks[7 + 2 * 88 - 1] -= 1;
        let mut bad_level = k1(0, false);
        bad_level[7 + 10] = 101;
        *bad_level.last_mut().unwrap() = (0x25 + 101) & 127;
        let mut bad_address = k1(0, true);
        bad_address[6] = 1;
        let mut bad_channel = k1(70, false);
        bad_channel[1] = 16;
        for data in [bad_checks, bad_level, bad_address, bad_channel] {
            let mut img = setup();
            img.track_mut(TRACK).unwrap().events[0] = pack_sysex_event(TICK_ORIGIN, &data).unwrap();
            count(&mut img, 0, 1, 7);
            let r = inspect(&img, TRACK, None).unwrap();
            assert_eq!(r.unmatched, 1);
            assert!(export(&img, TRACK, None, &r.revision).is_err());
        }
    }

    #[test]
    fn only_an_exact_undo_for_this_slot_has_priority() {
        let mut img = setup();
        assert!(img.create_track(SLOT_UNDO));
        *img.track_mut(SLOT_UNDO).unwrap() = img.track(TRACK).unwrap().clone();
        img.set_param_u16(0x24, TRACK + 1);
        count(&mut img, 0, 1, 7);
        assert_eq!(inspect(&img, TRACK, None).unwrap().source, Source::Checksum);
        img.set_param_u16(0x24, TRACK);
        let r = inspect(&img, TRACK, None).unwrap();
        assert_eq!(r.source, Source::Undo);
        assert_eq!(r.examples[0].choices, [1]);
        let copy = SonImage::parse(&export(&img, TRACK, None, &r.revision).unwrap()).unwrap();
        assert_eq!(
            copy.track(TRACK).unwrap().events,
            copy.track(SLOT_UNDO).unwrap().events
        );
        img.track_mut(SLOT_UNDO).unwrap().events[0].set_position(12);
        assert!(export(&img, TRACK, None, &r.revision).is_err());
        assert_eq!(inspect(&img, TRACK, None).unwrap().source, Source::Checksum);
    }

    #[test]
    fn missing_marker_bad_checksum_or_incomplete_wait_is_never_a_solution() {
        for i in 0..6 {
            let mut img = setup();
            let t = img.track_mut(TRACK).unwrap();
            match i {
                0 => t.events[0].ext[1][3] &= 127,
                1 => t.events[0].ext[0][3] |= 128,
                2 => t.events[0].ext[1][0] ^= 1,
                3 => t.events.push(encode_sysex_handshake(
                    TICK_ORIGIN,
                    SysExHandshake::WaitBytesContinue { count: 1 },
                )),
                4 => t.events[0].set_data2(32),
                _ => t.events[0].set_data1(0x7d),
            }
            let backup = img.clone();
            count(&mut img, 0, 0, 0);
            let r = inspect(&img, TRACK, None).unwrap();
            assert_eq!(r.unmatched, 1);
            assert!(export(&img, TRACK, None, &r.revision).is_err());
            let b = inspect(&img, TRACK, Some(&backup)).unwrap();
            assert_eq!(
                export(&img, TRACK, Some(&backup), &b.revision).unwrap(),
                backup.to_bytes()
            );
        }
    }
}
