//! Reconstruct the final event scan from a measured Timer A schedule.
//! Use file ticks throughout. No channel data or dispatch results needed.
use super::{atari_stop, cycle_timing};
use crate::image::SonImage;
use crate::tempo::BPM100_1536_DUAL_STEP;

/// Ordinals count timer carries after Start (N:175c6), beginning at one.
/// This input is external to .SON, like the physical timing of a mouse.
#[derive(Debug, Default)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub struct InterruptSchedule {
    /// Nested carries during scanning (1), deferred writes (2), or the
    /// final guard before (3) or after (4) sampling the live clock.
    pub busy: Vec<(u32, u8)>,
    /// (Carries before a display check, further carries during that check).
    pub polls: Vec<(u32, u32)>,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct InterruptEnding {
    /// First event scan starts from the restored position.
    pub start_tick: u32,
    /// The interrupt clock when Play clears, including deferred writes.
    pub live_tick: u32,
    /// Last file tick at which events can have been scanned, inclusive.
    pub last_tick: u32,
    pub display_stop: bool,
}

/// Given the interrupt schedule for a constant-tempo internal Start, find
/// the hardware limit. A P_PATT 0, Cycle or manual Stop can still win.
pub fn interrupt_ending(
    img: &SonImage,
    schedule: &InterruptSchedule,
) -> Result<InterruptEnding, &'static str> {
    let scale = img.ticks_per_quarter() / 192;
    let limit = atari_stop(img);
    let transport = img.transport();
    let left = transport.left_locator * scale + u32::from(transport.left_half_tick);
    let start = if transport.cycle {
        cycle_timing(img, left, 0).start
    } else {
        0
    };
    let bpm100 = (img.tempo_bpm() * 100.0 + 1e-8) as u16;
    let step = if scale == 2 && bpm100 > BPM100_1536_DUAL_STEP {
        2
    } else {
        1
    };
    resolve(
        schedule,
        start,
        step,
        limit.poll_after * scale,
        limit.last_tick * scale,
    )
}

fn resolve(
    schedule: &InterruptSchedule,
    start: u32,
    step: u32,
    poll_after: u32,
    limit: u32,
) -> Result<InterruptEnding, &'static str> {
    if start >= limit {
        return Err("Start must precede the timer limit");
    }
    // N:15b22 advances even inside an earlier interrupt. N:16410 tests
    // the live clock only when that outer interrupt has finished.
    let mut finish = (limit - start).div_ceil(step);
    let mut previous = 0;
    let mut already_read = false;
    for &(ordinal, phase) in &schedule.busy {
        if ordinal <= previous || !(1..=4).contains(&phase) {
            return Err("Nested carries must be ordered and identify an interrupt phase");
        }
        if ordinal - previous > 1 {
            already_read = false;
        }
        // N:163fc releases the scan before N:16402 takes the guard.
        // A fresh scan during that guard processes events but skips
        // its own limit test. After N:1640c the sampled position is
        // frozen. Wait for a fresh unguarded service to observe the cut.
        already_read |= phase == 4;
        if finish == ordinal && already_read {
            finish = finish.checked_add(1).ok_or("Timer out of range")?;
        } else if finish.checked_add(1) == Some(ordinal) {
            // If the outer interrupt has *already* reached the limit,
            // a carry between N:16410 and N:16418 can still complete
            // another scan. Return to the pending Stop, no extra carry.
            finish = ordinal;
        }
        previous = ordinal;
    }

    let mut display_stop = false;
    previous = 0;
    for &(at, elapsed) in &schedule.polls {
        let end = at
            .checked_add(elapsed)
            .ok_or("Display check out of range")?;
        if at < previous {
            return Err("Overlapping display checks");
        }
        previous = end;
        // C:1b66e uses a strict comparison. Requests pass through GEM
        // and can be interrupted before they reach the player.
        if end < finish && start.saturating_add(at.saturating_mul(step)) > poll_after {
            finish = end;
            display_stop = true;
        }
    }

    // N:15e14 loops back after each event scan through N:15ffe. Once
    // N:16074 has started writing the queue it cannot scan another tick
    // in this interrupt, even when the live clock continues to advance.
    let mut scanned = finish;
    for &(ordinal, phase) in schedule.busy.iter().rev() {
        if ordinal > scanned {
            continue;
        }
        if ordinal != scanned || phase != 2 {
            break;
        }
        scanned -= 1;
    }
    let tick = |n: u32| {
        n.checked_mul(step)
            .and_then(|v| v.checked_add(start))
            .ok_or("Timer out of range")
    };
    Ok(InterruptEnding {
        start_tick: start,
        live_tick: tick(finish)?,
        last_tick: tick(scanned)?,
        display_stop,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_scan_and_flush_on_either_side_of_the_limit() {
        let mut s = InterruptSchedule {
            busy: vec![(1, 1), (2, 2), (208, 1), (209, 1), (210, 2), (211, 2)],
            polls: vec![],
        };
        let end = resolve(&s, 0, 2, 360, 416).unwrap();
        assert_eq!((end.last_tick, end.live_tick), (418, 422));
        s.busy[2].1 = 2;
        s.busy[3].1 = 2;
        let end = resolve(&s, 0, 2, 360, 416).unwrap();
        assert_eq!((end.last_tick, end.live_tick), (414, 422));
        assert!(!end.display_stop);
    }

    #[test]
    fn another_scan_can_run_inside_the_final_guard() {
        let mut s = InterruptSchedule {
            busy: vec![(209, 1), (210, 2), (211, 3), (212, 3)],
            polls: vec![],
        };
        let end = resolve(&s, 0, 2, 360, 416).unwrap();
        assert_eq!((end.live_tick, end.last_tick), (424, 424));
        s.busy = vec![(208, 4), (209, 1), (210, 2)];
        let end = resolve(&s, 0, 2, 360, 416).unwrap();
        assert_eq!((end.live_tick, end.last_tick), (422, 422));
        s.busy = vec![(222, 4), (225, 4)];
        let end = resolve(&s, 0, 1, 210, 224).unwrap();
        assert_eq!((end.live_tick, end.last_tick), (225, 225));
        s.busy.push((226, 2));
        let end = resolve(&s, 0, 1, 210, 224).unwrap();
        assert_eq!((end.live_tick, end.last_tick), (226, 225));
    }

    #[test]
    fn display_poll_at_the_threshold_is_too_early() {
        let mut s = InterruptSchedule {
            busy: vec![(182, 2)],
            polls: vec![(180, 0), (182, 2)],
        };
        let end = resolve(&s, 100, 2, 460, 516).unwrap();
        assert!(end.display_stop);
        assert_eq!((end.live_tick, end.last_tick), (468, 468));
        s.polls[1].1 = 26;
        assert!(!resolve(&s, 100, 2, 460, 516).unwrap().display_stop);
    }

    #[test]
    fn malformed_inputs_fail_before_playback() {
        for busy in [vec![(0, 1)], vec![(1, 2), (1, 1)], vec![(1, 5)]] {
            let s = InterruptSchedule {
                busy,
                polls: vec![],
            };
            assert!(resolve(&s, 0, 1, 200, 300).is_err());
        }
        for polls in [vec![(15, 3), (17, 1)], vec![(1, u32::MAX)]] {
            let s = InterruptSchedule {
                busy: vec![],
                polls,
            };
            assert!(resolve(&s, 0, 1, 200, 300).is_err());
        }
    }
}
