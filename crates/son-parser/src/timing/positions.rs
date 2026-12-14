//! Bounds on attack timing before a single ordinary, independent grid edit.
//! No history is implied. This does not invert note lengths, carry, a
//! previous displacement or the order of equal-time records.
use crate::image::{SonImage, TrackBlock, TICK_ORIGIN};
use crate::quantize::{quantize_grid, timing_position, F_NONE};

#[derive(Debug, Clone)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct AttackTicks {
    /// Tick returned by independent Quantize Off.
    pub off: i32,
    /// Signed file ticks from bar one. A bin may straddle the 20-bit wrap.
    pub candidates: Vec<i32>,
}

fn inverse(position: u32, memory: u8, grid: i64) -> AttackTicks {
    // C:311d2 retains floor(delta / 8) + 16. The widest independent
    // grid is 192 ticks, so its delta fits the five bits without overflow.
    let delta = (i64::from(memory) - i64::from(F_NONE)) * 8;
    let off = i64::from(position) - delta;
    let mut candidates = Vec::new();
    for extra in 0..8 {
        let tick = (off - extra) & 0xF_FFFF;
        if tick == 0xF_FFFF {
            continue;
        }
        let rounded = (tick + grid / 2) / grid * grid;
        if rounded - tick == delta + extra && timing_position(rounded) == position {
            candidates.push(tick as i32 - TICK_ORIGIN as i32);
        }
    }
    candidates.sort_unstable();
    AttackTicks {
        off: timing_position(off) as i32 - TICK_ORIGIN as i32,
        candidates,
    }
}

pub(super) fn inputs(img: &SonImage, t: &TrackBlock, index: u8) -> Option<Vec<AttackTicks>> {
    let mut grid = i64::from(quantize_grid(img, index)?);
    if grid > 192 {
        grid /= 2;
    }
    Some(
        t.events
            .iter()
            .filter(|e| e.is_note_on())
            .map(|e| inverse(e.position(), e.quant(), grid))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_rounding_matches_the_saved_field_for_every_input_near_a_grid_line() {
        for grid in [8, 12, 16, 24, 32, 48, 64, 96, 128, 192] {
            let center = i64::from(TICK_ORIGIN);
            for memory in 0..32 {
                let candidates = inverse(center as u32, memory, grid).candidates;
                let expected = (-grid..=grid)
                    .filter(|&p| {
                        let snapped = (center + p + grid / 2) / grid * grid;
                        snapped == center && (128 - p) >> 3 == i64::from(memory)
                    })
                    .map(|p| p as i32)
                    .collect::<Vec<_>>();
                assert_eq!(candidates, expected);
                assert!(inverse(center as u32 + 1, memory, grid)
                    .candidates
                    .is_empty());
            }
        }
    }

    #[test]
    fn last_tick_is_usable_but_end_marker_is_not_an_attack() {
        let start = -(TICK_ORIGIN as i32);
        let end = start + 0xF_FFFE;
        let ticks = inverse(0, 16, 8);
        assert_eq!(ticks.off, start);
        assert_eq!(ticks.candidates, [start, end - 2, end - 1, end]);
        assert_eq!(
            inverse(0, 15, 8).candidates,
            [start + 1, start + 2, start + 3]
        );
    }
}
