import type { EngravedTrackScore, TickAnchor } from "./engraver";
import type { ImgPrinter } from "@/lib/son-parser/types";

export type PrintSurface = {
  width: number;
  height: number;
  dpi?: ImgPrinter["dpi"];
};

// One unit is the minimum extra column size used by the selected printer.
// The vertical staff pitch, margin multiplier and pen width are independent.
export const PRINT_METRICS = {
  72: {
    unit: 8,
    scale: 6 / 9,
    clef: 28,
    margin: 1,
    pen: 1,
  },
  180: {
    unit: 16,
    scale: 12 / 9,
    clef: 61,
    margin: 2,
    pen: 2,
  },
  300: {
    unit: 25,
    scale: 20 / 9,
    clef: 94,
    margin: 3,
    pen: 3,
  },
} as const;
export interface PrintMetrics {
  unit: number;
  scale: number;
  clef: number;
  pen: number;
  margin: number;
}

/** F:27356..2742e, in 192-tick units. The 68000 uses the signed low word
 * of the distance product and a signed long shift after multiplication. */
export function minimumDistance(ticks: number, distance: number, unit: number) {
  const t = Math.min(768, Math.max(0, Math.trunc(ticks)));
  const d = ((distance * unit) << 16) >> 16;
  return (d * t * (1536 - t)) >> 22;
}

interface Column {
  accidentals: boolean;
  attack: boolean;
  openTie: boolean;
  space: number;
}

export interface PrintBar {
  anchors: TickAnchor[];
  width: number;
}

/** Reserve one column per simultaneous attack across all voices. Use
 * printer dots here and convert to SVG units after line breaking. */
export function printBar(
  scores: EngravedTrackScore[],
  index: number,
  distance: number,
  { unit, scale }: PrintMetrics,
  advance = unit,
): PrintBar {
  const columns = new Map<number, Column>();
  const length = scores[0].measures[index].lengthTicks;
  const column = (tick: number) => {
    let c = columns.get(tick);
    if (!c) {
      c = { accidentals: false, attack: false, openTie: false, space: 0 };
      columns.set(tick, c);
    }
    return c;
  };
  column(0);
  let tail = 0;
  for (const score of scores) {
    const m = score.measures[index];
    tail = Math.max(tail, (m.tailSpace ?? 0) * scale);
    for (const [tick, width] of m.signWidths) {
      if (tick < 0 || tick >= length) continue;
      const c = column(tick);
      c.space = Math.max(c.space, width * scale);
    }
    for (const id of score.staffIds) {
      for (const item of m.staves[id].items) {
        if (item.kind === "rest" && item.wholeBar) continue;
        const tick = item.tickInMeasure;
        if (tick < 0 || tick >= length) continue;
        const c = column(tick);
        if (
          item.kind === "chord" &&
          item.notes.some((n) => n.accidental != null)
        )
          c.accidentals = true;
        c.attack = true;
        if (
          item.kind === "chord" &&
          item.durationType === "half" &&
          !item.dotted
        )
          c.openTie ||= item.notes.some((n) => n.tiedToNext);
        // The spacing pass runs before dots are combined. A sustained
        // dotted quarter still reserves the quarter and eighth columns.
        if (item.dots && !item.group) {
          let span = item.durationTicks / (2 - 2 ** -item.dots);
          let next = tick;
          for (let i = 0; i < item.dots; i++) {
            next += span;
            if (next < length) column(next);
            span /= 2;
          }
        }
      }
    }
  }
  const ticks = [...columns.keys()].sort((a, b) => a - b);
  const anchors: TickAnchor[] = [];
  let x = unit;
  for (const [i, tick] of ticks.entries()) {
    const c = columns.get(tick)!;
    x += c.space + (c.accidentals ? unit : 0);
    anchors.push({ tick, x: x + unit / 2 });
    const interval = (ticks[i + 1] ?? length) - tick;
    const minimum = minimumDistance(interval, distance, unit);
    if (scores[0].measures[index].clippedEnd && i === ticks.length - 1) {
      // An explicit cut inside a measure has no following bar column.
      // Leave at least a head and a flag for a visible last attack.
      const tie = c.openTie ? Math.ceil(unit / 2) : 0;
      x += Math.max(c.attack ? 2 * unit : unit, minimum + tie);
    } else {
      x +=
        // Minimum spacing follows the largest staff, but the advance
        // uses the last staff size even if its note is held or absent.
        advance +
        Math.max(minimum, ticks.length === 1 ? Math.ceil(unit / 2) : unit);
    }
  }
  const width = x + tail;
  anchors.push({ tick: length, x: width });
  return { anchors, width };
}
