import type { Track, TrackScoreMetadata } from "@/lib/son-parser/types";
import type { EngravedTrackScore } from "./engraver";
import { PRINT_METRICS, type PrintSurface } from "./print-spacing";

export const STAFF_BRACKET = 0x04;
export const STAFF_VOCAL = 0x08;
export const STAFF_EMPTY = 0x40;
export const STAFF_BRACE = 0x10;
export const STAFF_HIDDEN = 0x20;
export const STAFF_JOIN = 0x80;

/** Full Score uses the first visible, allocated track for Format Score.
 * A track without notes may still hold rests, a part name or line breaks.
 * Keep a hidden part accessible on its own. */
export function scoreParts(
  tracks: Track[],
  meta?: Record<number, TrackScoreMetadata>,
) {
  return tracks.filter((t) => {
    const style = meta?.[t.trackIndex]?.staffStyle;
    return (
      !t.params?.muted &&
      !((style?.raw25 ?? 0) & STAFF_HIDDEN) &&
      (style || t.events.length || t.symbols.length)
    );
  });
}

// 3.21 steps through the printer's four sizes circularly. Wrapping from
// the smallest size to a large one is intentional, e.g. code 3 at 180 dpi.
const pitches = {
  72: [6, 4, 20, 2],
  180: [12, 6, 4, 20],
  300: [20, 12, 6, 4],
} as const;

const column = {
  20: PRINT_METRICS[300],
  12: PRINT_METRICS[180],
  6: PRINT_METRICS[72],
  4: { unit: 6, clef: 18, keyStep: 5, accidental: 6 },
  2: { unit: 2, clef: 9, keyStep: 2, accidental: 3 },
};

export function staffSteps(dpi: PrintSurface["dpi"] = 180) {
  return pitches[dpi];
}

export function staffLayout(
  scores: EngravedTrackScore[],
  dpi: PrintSurface["dpi"] = 180,
) {
  const metrics = PRINT_METRICS[dpi];
  const standard = pitches[dpi][0];
  const distance = (gap: number, step: number) => Math.trunc((gap * step) / 6);
  let cursor = 0,
    offset = 0,
    brace = false,
    bracket = false;
  const parts = scores.map((score, i) => {
    const style = score.staffStyle;
    const flags = style?.raw25 ?? 0;
    const split = score.resolvedMode === "grand";
    const step = pitches[dpi][flags & 3];
    const factor = step / standard;
    const gap = distance(style?.upperGap ?? 34, step);
    cursor += gap;
    // Preserve the normal 46 drawing units above the top staff, with
    // less for small margins. Never move the original staff to make room.
    if (!i) offset = Math.max(0, cursor / metrics.scale - 46 * factor);
    const top = cursor / metrics.scale - offset;
    cursor += 4 * step;
    if (split) cursor += distance(style?.lowerGap ?? 32, step);
    const lower = split ? cursor / metrics.scale - offset : top;
    if (split) cursor += 4 * step;
    const bottom = cursor / metrics.scale - offset;
    const curl = i > 0 && !!(flags & STAFF_BRACE);
    const square = i > 0 && !!(flags & STAFF_BRACKET);
    brace ||= curl || split;
    bracket ||= square;
    return {
      factor,
      step,
      unit: column[step].unit,
      clef: column[step].clef,
      keyStep: column[step].keyStep,
      accidental: column[step].accidental,
      top,
      lower,
      bottom,
      split,
      curl,
      square,
      join: i > 0 && !!(flags & STAFF_JOIN),
    };
  });
  // The inter-system gap uses the printer's normal size even when every
  // part is miniature. Round each individual gap before adding it.
  const dots = cursor + distance(50, standard);
  const height = parts.length ? parts[parts.length - 1].bottom + 34 : 0;
  const inset =
    metrics.margin * (brace && bracket ? 12 : brace || bracket ? 8 : 0);
  const units = parts.map((p) => p.unit);
  const unit = parts.length ? Math.max(...units) : metrics.unit;
  const clef = parts.length
    ? Math.max(...parts.map((p) => p.clef))
    : metrics.clef;
  return {
    parts,
    offset,
    dots,
    height,
    inset,
    bracket,
    metrics: { ...metrics, unit, clef },
  };
}

/** Draw type and noteheads at the requested size, keeping the shared
 * barlines and beat grid in their original system coordinates. */
export function staffDrawing(
  score: EngravedTrackScore,
  factor: number,
  adjustment = 0,
): EngravedTrackScore {
  if (factor === 1 && adjustment === 0) return score;
  return {
    ...score,
    totalWidth: score.totalWidth / factor,
    measures: score.measures.map((m) => {
      const staves = { ...m.staves };
      for (const id of score.staffIds) {
        const staff = staves[id];
        staves[id] = {
          ...staff,
          items: staff.items.map((item) => ({
            ...item,
            x:
              (item.x +
                (item.kind === "rest" && item.wholeBar ? 0 : adjustment)) /
              factor,
          })),
        };
      }
      return {
        ...m,
        x: m.x / factor,
        width: m.width / factor,
        contentStartX: m.contentStartX / factor,
        meterStartX: m.meterStartX === undefined ? undefined : m.meterStartX / factor,
        staves,
        tickAnchors: m.tickAnchors.map((a) => ({ ...a, x: a.x / factor })),
        symbols: m.symbols.map((s) => ({
          ...s,
          xInMeasure: s.xInMeasure / factor,
        })),
      };
    }),
    spanningSymbols: score.spanningSymbols.map((s) => ({
      ...s,
      xInMeasure: s.xInMeasure / factor,
      endXInEndMeasure: s.endXInEndMeasure / factor,
    })),
  };
}
