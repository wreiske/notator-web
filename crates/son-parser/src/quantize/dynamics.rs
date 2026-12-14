//! One pass of Dynamic on the displayed attacks. Only a static template
//! permits an independent velocity calculation for every note.
use super::{user_groove_source, Event, SonImage, TrackBlock, UserWalk};

impl UserWalk {
    pub(super) fn dynamic_at(&mut self, tick: i64, events: &[Event]) -> Option<i64> {
        if tick > self.next {
            self.advance(tick, tick, events);
        }
        // C:31e2e takes the later accent on a tie. The range is exclusive.
        let dp = (tick - self.prev).abs();
        let dn = (self.next - tick).abs();
        let (dist, tv) = if dn > dp {
            (dp, self.prev_vel)
        } else {
            (dn, self.next_vel)
        };
        (dist < self.range).then_some(tv)
    }
}

/// The template accent is signed, relative to 64. The signed division
/// truncates toward zero *before* adding the centre value back.
pub(super) fn blend(input: u8, tv: i64, amount: i64) -> u8 {
    let vel = ((input as i64 - 64) * (15 - amount) + amount * tv) / 15 + 64;
    vel.clamp(1, 127) as u8
}

fn inverse(tv: i64, amount: i64) -> [(u8, u8); 128] {
    // The multiplier is nonnegative. Every preimage is contiguous, even
    // across centre and at full replacement. Zero is never an attack.
    let mut bounds = [(0, 0); 128];
    for input in 1..=127 {
        let pair = &mut bounds[blend(input, tv, amount) as usize];
        if pair.0 == 0 {
            pair.0 = input;
        }
        pair.1 = input;
    }
    bounds
}

/// The preview has already loaded the draft template into `image`.
/// Read the unmodified target as an observed *output* of one earlier pass.
pub(crate) fn velocity_inputs(
    image: &SonImage,
    slot: u16,
    groove: u8,
    observed: &TrackBlock,
) -> Option<Vec<(u8, u8)>> {
    let i = groove as usize - 1;
    let (source, amount) = user_groove_source(image, i);
    if source == slot
        || observed
            .events
            .windows(2)
            .any(|p| p[0].position() > p[1].position())
    {
        return None;
    }
    let mut w = UserWalk::new(image, i, slot);
    let mut curves = std::collections::HashMap::new();
    let mut inputs = Vec::new();
    for e in observed.events.iter().filter(|e| e.is_note_on()) {
        let v = e.data2();
        let pair = match w.dynamic_at(i64::from(e.position()), &[]) {
            Some(tv) => curves.entry(tv).or_insert_with(|| inverse(tv, amount))[v as usize],
            None => (v, v),
        };
        inputs.push(pair);
    }
    Some(inputs)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_accent_and_strength_partitions_the_inputs_without_holes() {
        for amount in 0..=15 {
            for accent in -63..=63 {
                let ranges = inverse(accent, amount);
                let mut next = 1;
                for (output, (low, high)) in ranges.into_iter().enumerate() {
                    if low == 0 {
                        assert_eq!(high, 0);
                        continue;
                    }
                    assert_eq!(low, next);
                    for input in low..=high {
                        assert_eq!(blend(input, accent, amount) as usize, output);
                    }
                    next = high + 1;
                }
                assert_eq!(next, 128);
            }
        }
    }
}
