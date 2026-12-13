import type { EngravedChord } from "./engraver";

export interface BeamSlope {
  factor: number;
  minimum: number;
  maximum: number;
}

type Stack = Pick<EngravedChord, "notes" | "x">;

/** All heads in a stack are sorted bottom to top. Equal extremes about
 * the middle line take a down stem, regardless of the inner voices. */
export function beamDirection(chords: readonly Stack[]): 1 | -1 {
  let low = Infinity,
    high = -Infinity;
  for (const { notes } of chords) {
    low = Math.min(low, notes[0].staffPos);
    high = Math.max(high, notes[notes.length - 1].staffPos);
  }
  return low + high < 8 ? 1 : -1;
}

// Staff sizes are independent of the selected printer. The pen is also
// independent of the inter-beam distance and the weight of the stroke.
const strokes = {
  2: { unit: 2, weight: 1, gap: 1, pen: 1 },
  4: { unit: 6, weight: 3, gap: 4, pen: 1 },
  6: { unit: 8, weight: 3, gap: 4, pen: 1 },
  12: { unit: 16, weight: 6, gap: 8, pen: 1 },
  20: { unit: 25, weight: 8, gap: 13, pen: 2 },
};

/**
 * Vertical dot coordinates from the top staff line. Use the final
 * (justified) x positions in drawing units. Screen previews use a virtual
 * twelve-dot staff. See tools/oracle/beams321.cjs and 321.md.
 */
export function beamLine(
  chords: readonly Stack[],
  dir: 1 | -1,
  levels: number,
  slope: BeamSlope,
  step = 12,
  margin = 2,
  dotsPerX = step / 9,
) {
  const { unit, weight, gap, pen } =
    strokes[step as keyof typeof strokes] ?? strokes[12];
  const half = step / 2;
  const last = chords.length - 1;
  const pitch = ({ notes }: Stack) =>
    notes[dir > 0 ? notes.length - 1 : 0].staffPos - 4;
  const first = pitch(chords[0]);
  let outer = -Infinity;
  for (const chord of chords) outer = Math.max(outer, dir * pitch(chord));
  const limit = -6 + Math.floor(levels / 2);

  // The minimum suppresses shallow slopes. The maximum bounds the
  // *scaled* interval, in quarter steps per gap between attacks.
  const interval = pitch(chords[last]) - first;
  const cap = last * slope.maximum;
  const rise =
    Math.abs(interval) < last * slope.minimum
      ? 0
      : Math.max(-cap, Math.min(cap, interval * slope.factor));
  const dy = Math.trunc((-rise * half) / 4) || 0;
  let height = (dy ? dir * first : Math.max(outer, limit)) + levels + 6;
  if (levels > 1) height &= ~1;
  let top = step * 2 - dir * height * half - (dir < 0 ? weight - pen : 0);
  if (!dy) {
    if (height & 1) top += dir * (half - weight + pen);
  } else {
    // Clearance is measured from the left of the head to the first
    // stem (including its offset for up beams). Each chord is projected
    // separately, in signed integer half-spaces, before lifting the group.
    const offset = (c: Stack) => Math.round((c.x - chords[0].x) * dotsPerX);
    const width = Math.max(1, offset(chords[last]));
    let lift = Math.max(0, limit - outer);
    for (const chord of chords) {
      const x = offset(chord) - (dir > 0 ? unit : 0);
      const projected = first - Math.trunc((dy * x) / (width * half));
      lift = Math.max(lift, dir * (pitch(chord) - projected));
    }
    top -= dir * (lift * half + margin * (levels - 1));
  }
  return {
    top,
    end: top + dy,
    weight,
    spacing: dir * (gap + (dy ? margin : 0)),
  };
}
