import type {
  AccidentalKind,
  EngravedTrackScore,
  TickAnchor,
} from "./engraver";
import {
  cancelledFifths,
  changeWidth,
  staffAt,
  type StaffChange,
} from "./notation";
import type { ImgPrinter } from "@/lib/son-parser/types";
import { captionFont, printerTier } from "./typography";

export type PrintSurface = {
  width: number;
  height: number;
  dpi?: ImgPrinter["dpi"];
  /** Complete vertical pass of the selected parallel printer. */
  bandRows?: number;
  /** Reproduce 3.21's stray end bracket or tie on eligible IMG pages only. */
  legacyEndBracket?: boolean;
  /** Rectangle overrides for the off-page third stem, left to right within each band. */
  legacyBracketStrips?: readonly (0 | 1 | -1)[];
  /** Reproduce 3.21's overflow on very short slur continuations. */
  legacySlurs?: boolean;
  /** Optional first-sheet rendering when 3.21 repeats an incomplete beat. */
  legacyNarrow?: boolean;
  /** Let the original reduction routine discard strokes in small GDOS text. */
  legacyFontReduction?: boolean;
};

// One unit is the minimum extra column size used by the selected printer.
// The vertical staff pitch, margin multiplier and pen width are independent.
export const PRINT_METRICS = {
  72: {
    unit: 8,
    scale: 6 / 9,
    clef: 28,
    keyStep: 7,
    accidental: 9,
    margin: 1,
    pen: 1,
  },
  180: {
    unit: 16,
    scale: 12 / 9,
    clef: 61,
    keyStep: 14,
    accidental: 18,
    margin: 2,
    pen: 2,
  },
  300: {
    unit: 25,
    scale: 20 / 9,
    clef: 94,
    keyStep: 22,
    accidental: 29,
    margin: 3,
    pen: 3,
  },
} as const;
export interface PrintMetrics {
  unit: number;
  scale: number;
  clef: number;
  keyStep: number;
  accidental: number;
  pen: number;
  margin: number;
}

export type SignMetrics = Pick<
  PrintMetrics,
  "unit" | "clef" | "keyStep" | "accidental"
>;

/** F:27146..27246. An opening key is fixed before justification.
 * Later changes reserve one extra column, plus a separator between
 * cancellation naturals and the new signature. */
export function printSignWidth(
  change: StaffChange,
  metrics: SignMetrics,
  opening: boolean,
) {
  const clef = change.changeClef ? metrics.clef : 0;
  if (!change.changeKey) return clef;
  const count = Math.abs(change.keyFifths);
  const natural = cancelledFifths(change);
  const gap = opening ? 0 : natural && count ? 2 : 1;
  const key = (count + natural + gap) * metrics.keyStep;
  return (
    clef + key + (opening && key && !clef ? Math.floor(metrics.unit / 2) : 0)
  );
}

/** First ink column of each vertical stroke, in printer dots. A
 * signature inside the line is placed back from the following beat,
 * including a half-step gap after any cancellation naturals. */
export function printedKeyStrokes(
  change: StaffChange,
  metrics: SignMetrics,
  opening: boolean,
  noteLeft: number,
) {
  const { keyStep: step } = metrics;
  const count = cancelledFifths(change);
  const base = opening ? 0 : noteLeft - printSignWidth(change, metrics, false);
  const start =
    base +
    (change.changeClef
      ? metrics.clef
      : opening
        ? Math.floor(metrics.unit / 2)
        : 0);
  const sharp = change.keyFifths > 0;
  // The IMG glyphs have distinct side bearings at each size.
  const natural = step === 22 ? 2 : step === 14 ? -1 : 0;
  const bearing = step <= 7 ? 0 : sharp ? -2 : 1;
  return {
    step,
    natural: start + natural,
    key: start + count * step + (count ? Math.floor(step / 2) : 0) + bearing,
    pen: step === 22 ? 2 : 1,
  };
}

/** Left stem of a note accidental, in printer dots relative to the
 * left edge of the head. The note and signature fonts have different
 * bearings. A courtesy request forces a sign in the same column. */
export function printedAccidental(
  kind: NonNullable<AccidentalKind>,
  columns: number,
  metrics: SignMetrics,
) {
  const width = metrics.accidental;
  const bearing =
    width === 29
      ? kind === "sharp"
        ? 5
        : kind === "natural"
          ? 9
          : 8
      : width === 18
        ? kind === "sharp"
          ? 2
          : kind === "natural"
            ? 3
            : 5
        : width === 9
          ? 2
          : 1;
  return { x: bearing - columns * width, pen: width === 29 ? 2 : 1 };
}

/** F:27356..2742e, in 192-tick units. The 68000 uses the signed low word
 * of the distance product and a signed long shift after multiplication. */
export function minimumDistance(ticks: number, distance: number, unit: number) {
  const t = Math.min(768, Math.max(0, Math.trunc(ticks)));
  const d = ((distance * unit) << 16) >> 16;
  return (d * t * (1536 - t)) >> 22;
}

interface Column {
  left: number;
  right: number;
  accidental: number;
  attack: boolean;
  extension: boolean;
  openTie: boolean;
  space: number;
  signs: number;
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
  metrics: PrintMetrics,
  parts?: SignMetrics[],
  dpi?: ImgPrinter["dpi"],
  offPageSecond = false,
): PrintBar {
  const { unit, scale } = metrics;
  const advance = parts?.at(-1)?.unit ?? unit;
  const columns = new Map<number, Column>();
  const length = scores[0].measures[index].lengthTicks;
  let writtenEnd = length;
  const column = (tick: number) => {
    let c = columns.get(tick);
    if (!c) {
      c = {
        left: 0,
        right: 0,
        accidental: 0,
        attack: false,
        extension: false,
        openTie: false,
        space: 0,
        signs: 0,
      };
      columns.set(tick, c);
    }
    return c;
  };
  const bar = scores[0].measures[index];
  const step = scores.length === 1 ? bar.columnStep : undefined;
  const carry = step && bar.startTick % step;
  // F:27390..273cc resets the spacing threshold from the column
  // that reached it, rather than from the nominal barline.
  const stride = step && Math.ceil(length / step) * step;
  if (!carry) column(0);
  let tail = 0;
  let lead = unit;
  for (const [i, score] of scores.entries()) {
    const m = score.measures[index];
    tail = Math.max(tail, (m.tailSpace ?? 0) * scale);
    // F:24d10..24da2 measures the syllable with a trailing lowercase
    // "a", unless a hyphen already connects it to the next syllable.
    // Signed horizontal offsets take space from one side and give it
    // to the other. Text and chord symbols do not change the columns.
    if (dpi)
      for (const s of m.symbols ?? []) {
        // A condensed measure starts with a wider left bearing than a
        // whole-bar rest. This goes into the natural width before stretch.
        const part = (parts?.[i] ?? metrics).unit;
        if (s.subtype === 68) lead = Math.max(lead, Math.floor((3 * part) / 2));
        if (s.subtype === 69) lead = Math.max(lead, 2 * part);
        if (s.subtype !== 61 || !s.text) continue;
        const tick = s.tick - m.startTick;
        if (tick < 0 || tick >= length) continue;
        const c = column(tick);
        const run = s.text.endsWith("-") ? s.text : s.text + "a";
        const { native } = captionFont(
          run, s.fontStyle ?? 0, s.subtype, score.typography,
          printerTier(undefined, dpi), s.value,
        );
        const extent = Math.floor(native.width / 2);
        const dx = Math.trunc(((s.xOffset ?? 0) * part) / 4);
        c.left = Math.max(c.left, extent - dx);
        c.right = Math.max(c.right, extent + dx);
      }
    for (const [tick, width] of m.signWidths) {
      if (tick < 0 || tick >= length) continue;
      const c = column(tick);
      // On-screen widths include both the sign and any explicit
      // spacing command at this tick. Only replace the sign part.
      let screen = 0;
      if (tick)
        for (const id of score.staffIds) {
          const at = m.startTick + tick;
          const change = staffAt(score.signs[id], at);
          if (change.tick !== at) continue;
          screen = Math.max(screen, changeWidth(change));
          c.signs = Math.max(
            c.signs,
            printSignWidth(change, parts?.[i] ?? metrics, false),
          );
        }
      c.space = Math.max(c.space, (width - screen) * scale);
    }
    for (const id of score.staffIds) {
      for (const item of m.staves[id].items) {
        if (item.kind === "rest" && item.wholeBar) continue;
        const tick = item.tickInMeasure;
        if (tick < 0 || tick >= length) continue;
        const c = column(tick);
        if (item.kind === "chord") {
          // A rounded final release can finish a few display ticks
          // beyond an off-grid barline. Use its full column width.
          writtenEnd = Math.max(writtenEnd, tick + item.durationTicks);
          if (item.hasSeconds || offPageSecond) {
            c.right = Math.max(c.right, 2 * (parts?.[i] ?? metrics).unit);
          }
          for (const note of item.notes) {
            if (note.accidental == null) continue;
            const count = 1 + (note.accidentalDistance ?? 0);
            c.accidental = Math.max(
              c.accidental,
              count * (parts?.[i] ?? metrics).accidental,
            );
          }
        }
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
            if (next < length) column(next).extension = true;
            span /= 2;
          }
        }
      }
    }
  }
  if (!columns.size) column(0);
  const ticks = [...columns.keys()].sort((a, b) => a - b);
  const anchors: TickAnchor[] = [];
  let x = lead;
  for (const [i, tick] of ticks.entries()) {
    const c = columns.get(tick)!;
    // The first accidental needs its own column. At later beats the
    // length-dependent advance may already leave enough space.
    x += c.space + (i === 0 ? Math.max(c.accidental, c.left - unit) : 0);
    anchors.push({ tick, x: x + unit / 2 });
    const interval = (ticks[i + 1] ?? writtenEnd) - tick;
    const minimum = minimumDistance(interval, distance, unit);
    const end = bar.startTick + length;
    if (step && stride && end % step && i === ticks.length - 1 &&
        scores[0].measures[index + 1]?.columnStep === step) {
      // F:273d2..27430. An intervening rule has no leading silence
      // column when the display grid continues across it.
      const next = Math.ceil(end / step) * step;
      x += advance + (next % stride === 0 ? minimumDistance(step, distance, unit) : 0);
    } else if (scores[0].measures[index].clippedEnd && i === ticks.length - 1) {
      // An explicit cut inside a measure has no following bar column.
      // Leave at least a head and a flag for a visible last attack.
      const tie = c.openTie ? Math.ceil(unit / 2) : 0;
      x += Math.max(c.attack ? 2 * unit : unit, minimum + tie);
    } else {
      const next = columns.get(ticks[i + 1]);
      const before = Math.max(
        (next?.extension && !next.attack ? Math.floor(unit / 2) : unit) +
          (next?.signs ?? 0) + (next?.accidental ?? 0),
        next?.left ?? 0,
      );
      // The dot has half a head on the left and no right bearing,
      // unless another part attacks in the same column.
      const after = Math.max(c.extension && !c.attack ? 0 : advance, c.right);
      if (stride && stride !== length && ticks[i + 1] != null &&
          (bar.startTick + ticks[i + 1]) % stride === 0) x += minimum;
      x +=
        // Minimum spacing follows the largest staff, but the advance
        // uses the last staff size even if its note is held or absent.
        Math.max(
          advance + minimum,
          // A single short note still needs room for the flag.
          after + (ticks.length === 1 && !c.attack ? Math.ceil(unit / 2) : before),
        );
    }
  }
  const width = x + tail;
  anchors.push({ tick: length, x: width });
  return { anchors, width };
}
