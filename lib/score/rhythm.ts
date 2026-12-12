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

export function snapTuplet(tick: number, g: TupletSpan): number {
  return boundary(
    g,
    Math.max(0, Math.min(g.count, Math.round((tick - g.start) / unit(g)))),
  );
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
  return Math.max(0, nearest);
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
  for (const span of [384, 192, 96, 48, 24]) {
    const step = span / 3;
    if (step < triplet || (fixedGrid && step !== triplet)) continue;
    const tolerance = Math.max(1, step / 5);
    let slot = -1,
      hits = 0,
      conflicts = false,
      dupleError = 0,
      tripleError = 0;
    const found: TupletSpan[] = [];
    const finish = () => {
      if (slot < 0 || !hits) return;
      // Prefer a larger triplet when all three subdivisions fit. For the
      // finest mixed grid, compare both readings of the entire group. This
      // also handles performances faster than either display resolution.
      if (
        !fixedGrid &&
        (step === triplet ? tripleError >= dupleError : conflicts || hits !== 3)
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
      const base = Math.max(0, Math.floor(tick / span) * span);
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
    const spans = tupletSpans(list, grids);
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
          const i = Math.min(
            group.count - 1,
            Math.round((n.start - group.start) / unit(group)),
          );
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
      const beat =
        meter?.denominator === 8 && meter.numerator % 3 === 0 ? 288 : 192;
      const origin = meter?.tick ?? 0;
      const boundaryTick =
        n.group?.end ??
        origin + (Math.floor((n.start - origin) / beat) + 1) * beat;
      if (inter && !n.group && n.end - n.start >= 192) {
        // Long notes played just short of a standard or dotted duration.
        const held = n.end - n.start;
        const full = [288, 384, 576, 768].find(
          (x) => x > held && x - held <= Math.min(24, Math.min(...grids)),
        );
        if (full && n.start + full <= next) n.end = n.start + full;
      }
      const target = Math.min(next, boundaryTick);
      if (
        inter &&
        n.end < target &&
        (next <= boundaryTick ||
          target - n.end <= Math.max(48, n.end - n.start))
      ) {
        n.end = target;
      } else if (
        style?.showRests &&
        next <= boundaryTick &&
        n.end < next &&
        n.end - n.start >= (next - n.start) / 2
      ) {
        n.end = next;
      }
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
  bar?: { startTick: number; numerator: number; denominator: number },
): RhythmAtom[] {
  const result: RhythmAtom[] = [];
  let cursor = start;
  let index = spanIndex(spans, start);
  while (cursor < end) {
    const g = spans[index];
    if (g && g.start <= cursor) {
      const nominal = (g.end - g.start) / 2 ** Math.floor(Math.log2(g.count));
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
        const count = g.fixedGrid ? 1 : 2 ** Math.floor(Math.log2(left));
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
      continue;
    }
    const stop = Math.min(end, g?.start ?? Infinity);
    let left = stop - cursor;
    // Split rests at the next stronger beat instead of crossing it with
    // a misleading dot. Ordinary notes may sustain across the same beat.
    const compound = bar?.denominator === 8 && bar.numerator % 3 === 0;
    const beat = compound ? 288 : 192;
    const offset = (cursor - (bar?.startTick ?? 0)) % beat;
    if (rest && (offset || compound)) {
      const strong = [192, 96, 48, 24, 12].find((x) => offset % x === 0) ?? 12;
      left = Math.min(left, strong, beat - offset);
    }
    const exponent = Math.min(6, Math.max(0, Math.ceil(Math.log2(768 / left))));
    const whole = 768 >> exponent;
    const dotted = whole >= 24 && left >= whole * 1.5;
    const ticks = Math.min(left, dotted ? whole * 1.5 : whole);
    result.push({ ticks, type: NAMES[exponent], dotted, triplet: false });
    cursor += ticks;
  }
  return result;
}
