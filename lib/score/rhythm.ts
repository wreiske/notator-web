import type {
  SignatureChange,
  StemDirection,
  TrackStaffStyle,
} from "@/lib/son-parser/types";
import type { RawScoreNote, NoteDurationType } from "./engraver";

export interface TupletSpan {
  start: number;
  end: number;
  count: number;
  dir: StemDirection;
  explicit: boolean;
  /** Fixed triplet display writes each subdivision, tying long notes. */
  fixedGrid?: boolean;
}

export interface WrittenNote extends RawScoreNote {
  playStart: number;
  playEnd: number;
  group?: TupletSpan;
}

export interface RhythmAtom {
  ticks: number;
  type: NoteDurationType;
  dotted: boolean;
  dots?: number;
  triplet: boolean;
  group?: TupletSpan;
}

const NAMES: NoteDurationType[] = [
  "whole",
  "half",
  "quarter",
  "eighth",
  "sixteenth",
  "thirtysecond",
  "sixtyfourth",
  "128th",
  "256th",
  "512th",
];

const unit = (g: TupletSpan) => (g.end - g.start) / g.count;
const boundary = (g: TupletSpan, i: number) =>
  g.start + Math.round(i * unit(g));

// F:2212E..22164. Each printed column takes attacks strictly before
// its start plus half the rounded subdivision (integer arithmetic).
// The midpoint can be an earlier tick than ideal fractional division.
function tupletSlot(tick: number, g: TupletSpan) {
  if (!g.explicit || unit(g) < 2) {
    return Math.max(
      0,
      Math.min(g.count, Math.round((tick - g.start) / unit(g))),
    );
  }
  const window = Math.floor(Math.round(unit(g)) / 2);
  let lo = 0,
    hi = g.count;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (tick < boundary(g, i) + window) hi = i;
    else lo = i + 1;
  }
  return lo;
}

export function snapTuplet(tick: number, g: TupletSpan): number {
  return boundary(g, tupletSlot(tick, g));
}

export function snapDisplay(tick: number, grids: readonly number[]): number {
  let nearest = tick,
    best = Infinity;
  for (const grid of grids) {
    if (grid <= 0) continue;
    const candidate = Math.round(tick / grid) * grid;
    const error = Math.abs(tick - candidate);
    if (error < best) {
      nearest = candidate;
      best = error;
    }
  }
  return nearest;
}

/** Index of the first span whose exclusive end lies after tick. */
function spanIndex(spans: TupletSpan[], tick: number): number {
  let lo = 0,
    hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].end <= tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** E5 belongs to the first note (or user rest) of the entire time interval.
 * Keep group boundaries integral even when a quintuplet has 38.4 tick steps. */
function tupletSpans(notes: RawScoreNote[], grids: number[]): TupletSpan[] {
  const explicit: TupletSpan[] = [];
  for (const n of notes) {
    const a = n.attrs;
    if (!a?.ntupletEnabled || a.ntupletCount < 2) continue;
    const length = 768 >> Math.min(6, a.ntupletBaseDur);
    const start = Math.round(n.start);
    const previous = explicit.at(-1);
    if (previous && previous.end > start) continue;
    explicit.push({
      start,
      end: start + length,
      count: a.ntupletCount,
      dir: a.ntupletDir,
      explicit: true,
    });
  }

  // FORMAT on the main page uses the combined grid. The staff dialog
  // additionally offers straight-only and triplet-only formats.
  const triplet = grids.find((step) => [128, 64, 32, 16, 8].includes(step));
  if (!triplet) return explicit;
  const detected: TupletSpan[] = [];
  const fixedGrid = grids.length === 1;
  const straight = (triplet * 3) / 2;
  for (const span of [768, 384, 192, 96, 48, 24]) {
    const step = span / 3;
    if (step < triplet || (fixedGrid && step !== triplet)) continue;
    const tolerance = Math.max(1, step / 5);
    let slot = -Infinity,
      hits = 0,
      conflicts = false,
      dupleError = 0,
      tripleError = 0;
    const found: TupletSpan[] = [];
    const finish = () => {
      if (!hits) return;
      // Prefer a larger triplet when all three subdivisions fit. For the
      // finest mixed grid, compare both readings of the entire group. This
      // also handles performances faster than either display resolution.
      if (
        !fixedGrid &&
        (hits !== 3 ||
          (step === triplet ? tripleError >= dupleError : conflicts))
      )
        return;
      const end = slot + span;
      const occupied = (list: TupletSpan[]) =>
        (list[spanIndex(list, slot)]?.start ?? Infinity) < end;
      if (occupied(explicit) || occupied(detected)) return;
      found.push({
        start: slot,
        end,
        count: 3,
        dir: "auto",
        explicit: false,
        fixedGrid,
      });
    };
    let previous = -Infinity;
    for (const note of notes) {
      if (note.attrs?.independentNote || note.start === previous) continue;
      previous = note.start;
      const tick = fixedGrid
        ? Math.round(note.start / step) * step
        : note.start;
      const base = Math.floor(tick / span) * span;
      if (base !== slot) {
        finish();
        slot = base;
        hits = 0;
        conflicts = false;
        dupleError = tripleError = 0;
      }
      const relative = tick - base;
      const index = Math.round(relative / step);
      const miss = relative - index * step;
      if (Math.abs(miss) > tolerance) conflicts = true;
      if (index === 1 || index === 2) hits |= 1 << (index - 1);
      dupleError +=
        (relative - Math.round(relative / straight) * straight) ** 2;
      tripleError += miss ** 2;
    }
    finish();
    for (const span of found) detected.push(span);
    detected.sort((a, b) => a.start - b.start);
  }
  return [...explicit, ...detected].sort((a, b) => a.start - b.start);
}

// F:10510 builds a table of divisors against the 768-tick whole note.
// The alignment of an off-beat start decides the shorter candidate.
function alignmentAt(tick: number) {
  let a = 768,
    b = Math.abs(Math.floor(tick)) % 768;
  while (b) [a, b] = [b, a % b];
  return a;
}
function pulseAt(tick: number, grid: number) {
  const a = alignmentAt(tick);
  return a % 3 ? grid : a;
}

/** F:20312..2035E. A multiple of three in eighths or sixteenths
 * uses a dotted pulse. Other denominators keep the 192-tick pulse. */
export function scorePulse(meter?: { numerator: number; denominator: number }) {
  if (meter && meter.numerator % 3 === 0) {
    if (meter.denominator === 8) return 288;
    if (meter.denominator === 16) return 144;
  }
  return 192;
}

/** Quantize for engraving only. The audio/highlight clock and source event
 * identity always refer to the pre-display performance. */
export function notateRhythm(
  notes: RawScoreNote[],
  grids: number[],
  style: TrackStaffStyle | null,
  signatures: readonly SignatureChange[] = [],
): WrittenNote[] {
  const ordinary = grids.length > 1 ? [Math.max(...grids)] : grids;
  const voices = new Map<number, RawScoreNote[]>();
  const poly = style?.voices[0].enabled;
  for (const n of notes) {
    const voice = poly
      ? (n.channel ?? 0)
      : style?.splitEnabled && n.pitch <= style.splitPointMidi
        ? 2
        : 0;
    const list = voices.get(voice) ?? [];
    list.push(n);
    voices.set(voice, list);
  }
  const result: WrittenNote[] = [];
  for (const list of voices.values()) {
    // Implicit triplets are beat-local. Consecutive 1/6 downbeats,
    // for example, are not three subdivisions of a single half note.
    let meter = 0;
    const spans = tupletSpans(list, grids).filter(g => {
      if (g.explicit) return true;
      while (meter + 1 < signatures.length && signatures[meter + 1].tick <= g.start) meter++;
      const sig = signatures[meter];
      if (!sig || ![6, 12, 24, 48].includes(sig.denominator) || !(sig.barTicks > 0)) return true;
      const start = sig.tick + Math.floor((g.start - sig.tick) / sig.barTicks) * sig.barTicks;
      return g.end <= start + sig.barTicks;
    });
    const written = list
      .map((n): WrittenNote => {
        const independent = n.attrs?.independentNote;
        const rounded = Math.round(n.start);
        const tick = grids.length === 1 ? snapDisplay(rounded, grids) : rounded;
        const native = spans[spanIndex(spans, rounded)];
        const nearest = spans[spanIndex(spans, tick)];
        const group =
          native?.explicit && native.start <= rounded
            ? native
            : !independent &&
                nearest &&
                !nearest.explicit &&
                nearest.start <= tick
              ? nearest
              : undefined;
        let start: number, end: number;
        if (group && !group.fixedGrid) {
          const i = Math.min(group.count - 1, tupletSlot(n.start, group));
          const length = Math.max(
            1,
            Math.round((n.end - n.start) / unit(group)),
          );
          start = boundary(group, i);
          end =
            i + length > group.count && n.end > group.end + unit(group) / 2
              ? Math.max(group.end, snapDisplay(n.end, grids))
              : boundary(group, Math.min(group.count, i + length));
        } else if (group?.fixedGrid) {
          // Quantizing the duration independently can move an already
          // aligned release past a bar line when the attack rounds up.
          start = snapDisplay(n.start, ordinary);
          end = Math.max(start + unit(group), snapDisplay(n.end, ordinary));
        } else if (independent) {
          start = Math.round(n.start);
          end = Math.max(start + 1, Math.round(n.end));
        } else {
          start = snapDisplay(n.start, ordinary);
          end =
            start +
            Math.max(
              Math.min(...ordinary),
              snapDisplay(n.end - n.start, ordinary),
            );
        }
        return {
          ...n,
          start,
          end: Math.max(start + 1, end),
          group,
          playStart: n.start,
          playEnd: n.soundEnd ?? n.end,
        };
      })
      .sort((a, b) => a.start - b.start);

    // Rest Correction closes short gaps to a following note. INTER also
    // interprets very short attacks when a beat/tuplet subdivision is clear.
    let next = Infinity;
    let signature = signatures.length - 1;
    for (let i = written.length - 1; i >= 0; i--) {
      const n = written[i];
      if (written[i + 1]?.start > n.start) next = written[i + 1].start;
      // MIDI Meaning can multiply a pre-existing gate past the next
      // onset. Never introduce a false tie there or across the barline.
      if (n.soundEnd != null && n.playEnd <= next && !n.attrs?.independentNote)
        n.end = Math.min(n.end, next);
      if (
        n.attrs?.independentNote ||
        n.attrs?.disableInterpretation ||
        n.userRest
      )
        continue;
      const inter = style?.interpretation;
      while (signature >= 0 && signatures[signature].tick > n.start)
        signature--;
      const meter = signatures[signature];
      const beat = scorePulse(meter);
      const origin = meter?.tick ?? 0;
      const boundaryTick =
        n.group?.end ??
        origin + (Math.floor((n.start - origin) / beat) + 1) * beat;
      const grid = Math.min(...ordinary);
      if (inter && !n.group) {
        // F:22f4c..23090. Before the next beat the choices are the
        // subdivision at the attack and that beat. On longer holds round
        // to a beat, preferring the earlier end on an exact half-beat.
        if (n.end < boundaryTick) {
          const shorter = n.start + pulseAt(n.start - origin, grid);
          n.end =
            boundaryTick - n.end < Math.abs(shorter - n.end)
              ? boundaryTick
              : shorter;
        } else {
          const bar = Math.max(beat, meter?.barTicks ?? 768);
          const barEnd =
            origin + (Math.floor((n.start - origin) / bar) + 1) * bar;
          if (n.end < barEnd + beat / 2) {
            n.end =
              boundaryTick +
              Math.ceil((n.end - boundaryTick) / beat - 0.5) * beat;
          }
        }
        n.end = Math.min(n.end, next);
      } else if (inter && n.group && n.end < boundaryTick) {
        n.end = Math.min(next, boundaryTick);
      }
      // REST is independent of the voice's rest-visibility bit.
      // F:288c4..28938 sets the tolerance to two binary subdivisions
      // (three triplet subdivisions). F:23096..230ee closes the gap.
      const tolerance = n.group ? unit(n.group) * 3 : grid * 2;
      if (style?.showRests && next > n.end && next - n.end <= tolerance)
        n.end = next;
    }
    for (const n of written) result.push(n);
  }
  return result.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Spell exact measured time as one or more written durations. A group
 * of 5 over a quarter has five sixteenth heads and lasts one quarter. */
export function rhythmAtoms(
  start: number,
  end: number,
  spans: TupletSpan[],
  rest: boolean,
  bar?: {
    startTick: number;
    originTick?: number;
    numerator: number;
    denominator: number;
    columnStep?: number;
  },
  previousColumn = 0,
  manualRest = false,
): RhythmAtom[] {
  const result: RhythmAtom[] = [];
  let cursor = start;
  let previous = previousColumn;
  let index = spanIndex(spans, start);
  while (cursor < end) {
    const g = spans[index];
    if (g && g.start <= cursor) {
      // F:25290..252F0 chooses the flags after rounding the duration
      // of a subdivision. For example, 48 / 14 rounds to three ticks.
      const rounded = Math.max(1, Math.round(unit(g)));
      const nominal = g.explicit
        ? 768 / 2 ** Math.floor(Math.log2(768 / rounded))
        : (g.end - g.start) / 2 ** Math.floor(Math.log2(g.count));
      let slot = Math.max(0, Math.round((cursor - g.start) / unit(g)));
      const finish = Math.min(
        g.count,
        Math.max(
          slot + 1,
          Math.round((Math.min(end, g.end) - g.start) / unit(g)),
        ),
      );
      while (slot < finish && cursor < end) {
        const left = finish - slot;
        // Gaps in an explicit group use its subdivisions. A placed rest
        // can occupy multiple subdivisions as one written value.
        const count =
          g.fixedGrid || (g.explicit && rest && !manualRest)
            ? 1
            : 2 ** Math.floor(Math.log2(left));
        const dotted = count > 1 && left === count * 1.5;
        slot += dotted ? count * 1.5 : count;
        const next = Math.min(end, slot === finish ? g.end : boundary(g, slot));
        const type =
          NAMES[
            Math.min(
              NAMES.length - 1,
              Math.max(0, Math.round(Math.log2(768 / (nominal * count)))),
            )
          ];
        if (next > cursor)
          result.push({
            ticks: next - cursor,
            type,
            dotted,
            triplet: g.count === 3,
            group: g,
          });
        cursor = next;
      }
      index++;
      previous = 0;
      continue;
    }
    const stop = Math.min(end, g?.start ?? Infinity);
    const left = stop - cursor;
    const beat = scorePulse(bar);
    const origin = bar?.originTick ?? bar?.startTick ?? 0;
    const elapsed = cursor - origin;
    const offset = ((elapsed % beat) + beat) % beat;
    const compound = beat !== 192;
    let limit = left;
    // F:20D60..20ED4. Choose the columns first. The next column can
    // become a dot or the start of another tied head.
    if (
      compound &&
      left > beat - offset &&
      previous > beat &&
      left >= previous / 2
    ) {
      // This applies even if the previous column ended a note and
      // this one starts its following rest (F:20D74..20DA6).
      limit = previous / 2;
    } else if (rest) {
      // Rests align to the largest available division. At beat two of
      // 4/4 the available 576 ticks take a quarter then a half rest.
      const alignment = compound ? offset : elapsed;
      const strong =
        [768, 384, 192, 96, 48, 24, 12].find((x) => alignment % x === 0) ?? 12;
      limit = Math.min(limit, strong, compound ? beat - offset : Infinity);
    } else if (compound && left > beat - offset) {
      if (offset) limit = beat - offset;
      else limit = Math.floor(left / beat) * ((beat * 2) / 3);
    } else if (bar && offset) {
      limit = Math.min(limit, 192, beat - offset);
    }
    let exponent = Math.min(
      6,
      Math.max(0, Math.ceil(Math.log2(768 / limit))),
    );
    let ticks = Math.min(768 >> exponent, limit);
    // F:20e06..20f18. On a rule that cuts through a display
    // subdivision, finish the whole cell. The next column starts at
    // that position, even on the other side of the rule. A divisor
    // outside the binary pulse table advances by one grid step.
    const step = bar?.columnStep;
    if (step && !g && !manualRest) {
      const alignment = alignmentAt(elapsed);
      ticks = alignment % 3 ? step : rest || !offset ? alignment : beat;
      const available = offset && !rest ? Math.min(left, beat - offset) : left;
      while (ticks > available && ticks > 3 * step) ticks /= 2;
      if (ticks > available) ticks = step;
      const value = Math.min(ticks, 768 * bar.numerator / bar.denominator);
      exponent = Math.min(NAMES.length - 1, Math.max(0, Math.floor(Math.log2(768 / value))));
    }
    // F:209DE..20A78. At a pulse the previous value must span at
    // least one pulse. Keep the midpoint of a bar clear of short dots.
    const length = bar ? (768 * bar.numerator) / bar.denominator : 0;
    const last = result.at(-1);
    if (
      last &&
      !rest &&
      (!step || ticks % 3 === 0) &&
      ticks * 2 === previous &&
      (!bar ||
        ((offset || previous >= beat) &&
          (elapsed * 2 !== length || ticks * 4 >= length)))
    ) {
      last.ticks += ticks;
      last.dots = (last.dots ?? 0) + 1;
      last.dotted = true;
    } else {
      result.push({
        ticks,
        type: NAMES[exponent],
        dotted: false,
        dots: 0,
        triplet: !!step && ticks % 3 !== 0,
      });
    }
    previous = ticks;
    cursor += ticks;
  }
  return result;
}
