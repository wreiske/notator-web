import type { PrintPageLayout, ScoreRepeatScope } from "@/lib/son-parser/types";
import {
  tickInMeasureToX,
  type TickAnchor,
  type EngravedItem,
  type EngravedMeasure,
  type EngravedTrackScore,
} from "./engraver";
import {
  minimumDistance,
  printBar,
  printSignWidth,
  type SignMetrics,
  PRINT_METRICS,
  type PrintBar,
  type PrintMetrics,
  type PrintSurface,
} from "./print-spacing";
import { fitFirstBar, barSection, stalledBeat } from "./bar-wrap";
import { staffLayout } from "./staff-layout";
import { staffAt, type StaffChange } from "./notation";

export const PAPER = {
  a4: { width: 794, height: 1123, name: "A4" },
  letter: { width: 816, height: 1056, name: "Letter" },
};
export type PaperSize = keyof typeof PAPER;
export const LABEL_WIDTH = 68;

export interface ScoreSystem {
  index: number;
  scores: EngravedTrackScore[];
  firstTick: number;
  endTick: number;
  x: number;
  y: number;
  scale: number;
  labels: number;
  /** First position after the system clefs and keys, in printer dots. */
  leadingDots: number;
  final: boolean;
  /** Optional non-musical print mark, relative to the system in SVG units. */
  legacyEndBracket?: { left: number; right: number };
  /** Last tie runs into the extra column outside the saved print range. */
  legacyEndTie?: boolean;
  /** Number of bars past the edge on a coarser-than-bar print grid. */
  legacyOverflow?: number;
  /** The opening beat cannot advance at the original printer width. */
  legacyNarrow?: boolean;
  /** A head past the right edge can still raise the bracket. */
  bracketItems?: EngravedItem[];
}

export interface ScorePage {
  number: number;
  systems: ScoreSystem[];
  header: boolean;
  numberAlign: "left" | "right" | "center" | null;
  left: number;
  right: number;
  width: number;
  height: number;
}

/** The left limit is always used. With the right limit disabled the
 * original continues from that position through the remaining material. */
export function scoreRange(layout?: PrintPageLayout | null, fileTickScale = 1) {
  if (!layout) return;
  // The signed limits at 3E0/3E4 count native file ticks. In 1/1536 mode
  // a four-quarter pickup runs from -1536 to 0 (two ticks per view tick).
  const scale = Math.max(1, fileTickScale);
  const start = Math.max(-7680, layout.rangeStart) / scale;
  const end = layout.rangeEnd / scale;
  if (layout.flag3e8 && end > start) return { start, end };
  if (start) return { start };
}

export function printedBarNumber(
  bar: number,
  first: boolean,
  layout?: PrintPageLayout | null,
) {
  if (layout?.barNumbersOn === false) return null;
  const step = layout?.barNumberStep ?? 1;
  const number = bar + (layout?.barNumberOffset ?? 0);
  return (step ? number % step === 0 : first) ? number : null;
}

type SystemStart = "score" | "page" | "line";

// Page Preview applies a repeated sign to every part of the system.
// "First Stave" starts each sheet. "First Page" starts the whole score.
function repeat(scope: ScoreRepeatScope, start: SystemStart) {
  return (
    scope === "allStaves" ||
    (scope === "firstStave" && start !== "line") ||
    (scope === "firstPage" && start === "score")
  );
}

function initialChange(
  changes: StaffChange[],
  tick: number,
  start: SystemStart,
  layout?: PrintPageLayout | null,
): StaffChange {
  const state = staffAt(changes, tick);
  // Actual changes in the music still apply with header repetition off.
  const atChange = state.tick === tick;
  return {
    ...state,
    tick,
    // On a fresh system the signature stands on its own. Cancellation
    // naturals apply when both keys appear on the same system.
    previousKey: 0,
    changeKey:
      (atChange && state.writtenKey) ||
      repeat(layout?.printKey ?? "allStaves", start),
    changeClef:
      (atChange && state.writtenClef) ||
      repeat(layout?.printClef ?? "allStaves", start),
  };
}

function withSignature(
  m: EngravedMeasure,
  start: SystemStart,
  layout?: PrintPageLayout | null,
) {
  return (
    (m.showTimeSig && m.startTick > 0 && m.index > 0) ||
    repeat(layout?.printSignature ?? "firstPage", start)
  );
}

interface PlacedBar {
  width: number;
  contentStartX: number;
  meterStartX?: number;
  tickAnchors: TickAnchor[];
}

/** Recompute all visual anchors, including crossing hairpins, text,
 * crescendos and input hit targets. Every staff shares the same columns. */
function placeScore(
  score: EngravedTrackScore,
  first: number,
  placed: PlacedBar[],
  from: number,
  to: number,
  start: SystemStart,
  nativeSheet: boolean,
  layout?: PrintPageLayout | null,
): EngravedTrackScore {
  const slice = score.measures.slice(first, first + placed.length);
  if (from || to) slice[0] = barSection(slice[0], from, to, score.staffIds);
  const startTick = slice[0].startTick;
  const last = slice[slice.length - 1];
  const endTick = last.startTick + last.lengthTicks;
  const signs = { ...score.signs };
  for (const id of score.staffIds) {
    signs[id] = [
      initialChange(signs[id], startTick, start, layout),
      ...signs[id].filter((s) => s.tick > startTick && s.tick < endTick),
    ];
  }
  let x = 0;
  const measures = slice.map((m, i) => {
    const next = {
      ...m,
      x,
      ...placed[i],
      staves: { ...m.staves },
      showTimeSig: i === 0 ? withSignature(m, start, layout) : m.showTimeSig,
    };
    for (const id of score.staffIds) {
      const staff = m.staves[id];
      next.staves[id] = {
        ...staff,
        items: staff.items.map((it) => ({
          ...it,
          x:
            it.kind === "rest" && it.wholeBar
              ? (next.contentStartX + next.width - 12) / 2
              : tickInMeasureToX(next, it.tickInMeasure),
        })),
      };
    }
    next.symbols = m.symbols.map((sym) => ({
      ...sym,
      xInMeasure: tickInMeasureToX(next, sym.tick - m.startTick),
    }));
    x += next.width;
    return next;
  });
  const spanningSymbols = score.spanningSymbols
    // In Page Preview a mark at the next downbeat can reach left
    // from the sentinel column into the current strip.
    .filter(
      (s) =>
        s.endTick > startTick &&
        (s.tick < endTick ||
          (nativeSheet && s.tick === endTick && (s.xOffset ?? 0) < 0)),
    )
    .map((s) => {
      const measureIndex = Math.min(
        measures.length - 1,
        Math.max(0, s.measureIndex - first),
      );
      const endMeasureIndex = Math.min(
        measures.length - 1,
        s.endMeasureIndex - first,
      );
      const a = measures[measureIndex],
        b = measures[endMeasureIndex];
      return {
        ...s,
        measureIndex,
        endMeasureIndex,
        xInMeasure:
          s.tick < startTick
            ? a.contentStartX - 5
            : tickInMeasureToX(a, s.tick - a.startTick),
        endXInEndMeasure:
          s.endTick >= endTick
            ? b.width - 2
            : tickInMeasureToX(b, s.endTick - b.startTick),
      };
    });
  return { ...score, signs, measures, spanningSymbols, totalWidth: x };
}

interface LineMeasure extends PrintBar {
  prefix: number;
  fixedWidth: number;
}

function barPrefix(
  scores: EngravedTrackScore[],
  initial: EngravedMeasure,
  first: boolean,
  start: SystemStart,
  metrics: PrintMetrics,
  parts?: SignMetrics[],
  layout?: PrintPageLayout | null,
) {
  let prefix = 0,
    fixedWidth = 0;
  for (const [i, score] of scores.entries()) {
    const sig = first
      ? withSignature(initial, start, layout)
      : initial.showTimeSig;
    for (const id of score.staffIds) {
      const change = first
        ? initialChange(score.signs[id], initial.startTick, start, layout)
        : staffAt(score.signs[id], initial.startTick);
      const changed = first || change.tick === initial.startTick;
      const signs = changed
        ? printSignWidth(change, parts?.[i] ?? metrics, first)
        : 0;
      if (first) fixedWidth = Math.max(fixedWidth, signs);
      prefix = Math.max(prefix, signs + (sig ? 3 * metrics.unit : 0));
    }
  }
  return { prefix, fixedWidth };
}

/** F:2607e–26384. On a fresh part print, an off-grid whole rest just beyond
 * the last fixed bar advances the implicit triplet twice (preview, print).
 * Its start is still in screen pixels. Reconstruct an opening line
 * without adding a tuplet to the music. */
function legacyEndBracket(
  scores: EngravedTrackScore[],
  distance: number,
  metrics: PrintMetrics,
) {
  const [part] = scores;
  const [bar] = part.measures;
  const ticks = bar.lengthTicks;
  const grid = bar.columnStep;
  const bars = part.measures.length;
  if (
    scores.length !== 1 || part.staffIds.length !== 1 ||
    bars > 2 || bar.startTick !== 0 || !grid || grid % 3 !== 0 ||
    ticks < grid || ticks % 3 === 0 || (3 * ticks) % grid !== 0 ||
    ((part.staffStyle?.raw25 ?? 0) & 3) || part.singleLine
  ) return;
  for (const m of part.measures) {
    const items = m.staves[part.staffIds[0]].items;
    if (m.columnStep !== grid || m.lengthTicks !== ticks || m.clippedEnd ||
      !items.length || items.some((i) => i.group || (i.kind === "rest" && i.wholeBar))) return;
  }
  const items = part.measures[bars - 1].staves[part.staffIds[0]].items;

  // The editor starts 64 pixels into the 640-pixel screen. Its first
  // fully aligned blank bar starts at 3 * ticks. Until then, silence is
  // walked one grid column at a time. A final dot has no right bearing.
  const screen = PRINT_METRICS[72];
  const u = screen.unit;
  const prefix = barPrefix(scores, bar, true, "score", screen).prefix;
  const width = part.measures.reduce(
    (sum, _, i) => sum + printBar(scores, i, distance, screen).width, 0,
  );
  const gap = minimumDistance(grid, distance, u);
  const cells = (3 * ticks) / grid;
  const remaining = cells - Math.ceil((bars * ticks) / grid);
  const secondRule = bars < 2 && Math.ceil((2 * ticks) / grid) + 1 < cells ? gap : 0;
  const x = prefix + width + (items.at(-1)?.dots ? u : remaining <= 1 ? 0 : gap) +
    remaining * Math.max(2 * u, u + gap) + secondRule;
  const blank = Math.max(3 * u, 2 * u + minimumDistance(ticks, distance, u));
  // F:27494 checks the right bearing against 559 on the 640-wide
  // editor. The following whole silence can lie past the visible area.
  const last = x >= 640 - 64 ? -1 : Math.max(0, Math.ceil((559 - 2 * u - x) / blank));
  const left = last < 0 ? 0 : x + last * blank + Math.floor((blank + u) / 2);

  // The other endpoint uses the actual printer's pitch. Center the
  // number on the unclipped span, even if the right hook is off paper.
  const { unit, scale } = metrics;
  const rest = Math.floor((unit + minimumDistance(ticks, distance, unit)) / 2);
  return { left: left / scale, right: part.totalWidth + (rest + unit) / scale };
}

/** In the final print column 3.21 can still connect the last head to
 * the off-paper sentinel. Keep the extra stroke out of musical ties. */
function legacyEndTie(scores: EngravedTrackScore[]) {
  const [part] = scores;
  const last = part.measures.at(-1)!;
  const step = last.columnStep;
  if (scores.length !== 1 || part.staffIds.length !== 1 || !step ||
      step > last.lengthTicks || last.clippedEnd || part.singleLine) return false;
  const items = last.staves[part.staffIds[0]].items;
  const it = items.at(-1);
  if (it?.kind !== "chord" || it.notes.length !== 1 || it.group ||
      it.tickInMeasure + it.durationTicks !== last.lengthTicks) return false;
  const [head] = it.notes;
  if (head.tiedToNext || head.isLoopRepeat) return false;
  const before = items.at(-2);
  if (it.triplet) {
    return head.tiedFromPrev && before?.kind === "chord" && !before.triplet;
  }
  // F:22efc calculates an end relative to the new bar at the original
  // gate length. It can fall outside the part even when the release
  // was stored at exactly the final rule.
  const end = last.startTick + last.lengthTicks;
  if (head.playEndTick !== end || last.startTick % step === 0) return false;
  const start = Math.round(head.sourceTick / step) * step;
  const gate = head.playEndTick - head.sourceTick;
  return Math.round((start + gate - last.startTick) / step) * step > last.lengthTicks;
}

// When a straight display step is longer than a triplet-denominator
// bar, the ST can advance into the next bar once per column. Model the
// two-column group ending in the print sentinel only for a simple part.
// Normal output always prints every bar.
function coarsePart(scores: EngravedTrackScore[], fixed: number) {
  const [part] = scores;
  const { measures, staffIds } = part;
  const ticks = measures[0].lengthTicks;
  if (scores.length !== 1 || staffIds.length !== 1 || part.singleLine ||
      measures[0].startTick !== 0 || fixed !== measures.length || fixed < 2 || fixed > 3 ||
      Math.max(...part.displayGrids) * 2 !== ticks * 3) return;
  for (const m of measures) {
    const items = m.staves[staffIds[0]].items;
    if (m.columnStep !== ticks || m.lengthTicks !== ticks || m.clippedEnd ||
        m.symbols.length || items.length !== 1 || items[0].kind !== "chord" ||
        items[0].notes.length !== 1 || items[0].notes[0].sourceTick !== m.startTick ||
        items[0].notes[0].playEndTick !== m.startTick + ticks) return;
  }
  return fixed - 2;
}

function placeBar(
  bar: LineMeasure,
  stretch: number,
  metrics: PrintMetrics,
): PlacedBar {
  const project = (x: number) =>
    (bar.fixedWidth + (bar.prefix - bar.fixedWidth + x) * stretch) /
    metrics.scale;
  const tickAnchors = bar.anchors.map(({ tick, x }) => ({
    tick,
    x: project(x),
  }));
  return {
    contentStartX: tickAnchors[0].x,
    width: project(bar.width),
    tickAnchors,
  };
}

/** F:2760c..276ba. Project each column's left edge and advance
 * independently, keeping the size of the notehead. Work in printer
 * dots and align the last column backwards from the right margin. */
function printerLine(
  row: LineMeasure[],
  extent: number,
  natural: number,
  { unit, scale }: PrintMetrics,
) {
  const rigid = row[0].fixedWidth;
  const stretch = (dots: number) =>
    Math.trunc((dots * (extent - rigid)) / (natural - rigid));
  let source = 0,
    left = 0;
  return row.map((bar, i) => {
    const final = i === row.length - 1;
    const start = source + bar.prefix;
    source = start + bar.width;
    const last = bar.anchors.length - 2;
    const half = unit / 2;
    const advance = stretch(bar.width - (bar.anchors[last].x - half));
    const at = (index: number) =>
      final && index === last
        ? extent - advance
        : rigid + stretch(start + bar.anchors[index].x - half - rigid);
    const right = at(last) + advance;
    const tickAnchors = bar.anchors.map(({ tick }, j) => ({
      tick,
      x: ((j > last ? right : at(j) + half) - left) / scale,
    }));
    // Hold the opening signs fixed across every staff. Later
    // signatures have a half-column after the preceding rule.
    const meterStartX = (i === 0 ? rigid : Math.floor(half) + Math.max(0, bar.prefix - unit * 3)) / scale;
    const width = (right - left) / scale;
    left = right;
    return { meterStartX, contentStartX: tickAnchors[0].x, width, tickAnchors };
  });
}

export function paginateScore(
  scores: EngravedTrackScore[],
  height: number,
  paper: PaperSize | PrintSurface,
  layout?: PrintPageLayout | null,
  minDistance = 50,
): ScorePage[] {
  let ms = scores[0]?.measures;
  if (!ms?.length) return [];
  const page: PrintSurface = typeof paper === "string" ? PAPER[paper] : paper;
  const dpi = page.dpi;
  const staffs = staffLayout(scores, dpi);
  // F:2ab2c..2ab4a rounds each system to a whole printer band. The
  // staff steps themselves keep their original spacing.
  const band = Math.max(1, page.bandRows ?? 1);
  const systemDots = Math.ceil(staffs.dots / band) * band;
  const metrics = dpi ? staffs.metrics : PRINT_METRICS[180];
  const inset = dpi ? staffs.inset : 0;
  // Page Preview accepts a line only when its entire system, including
  // the inter-system gap, fits. E.g. 3 pairs at 180 dpi need 996 dots.
  const capacity = dpi
    ? Math.max(1, Math.floor(page.height / systemDots))
    : Infinity;
  const pad = dpi ? 0 : 32;
  const pen = dpi ? metrics.pen : 0;
  const marginA = (layout?.marginA ?? 0) * (dpi ? metrics.margin : 1);
  const marginB = (layout?.marginB ?? 0) * (dpi ? metrics.margin : 1);
  // Degenerate margins on a small custom sheet must not put music outside it.
  const fit = Math.min(
    1,
    Math.max(0, page.width - 2 * pad - pen - inset - 96) /
      Math.max(1, marginA + marginB),
  );
  const left = pad + marginA * fit + inset;
  const right = page.width - pad - pen - marginB * fit;
  const available = right - left;
  const bottom = page.height - (dpi ? 0 : 54);
  const labels = dpi ? 0 : layout?.flag3efBit0On === false ? 12 : LABEL_WIDTH;
  const perLine = Math.max(0, Math.min(15, layout?.barsOrSize3ef ?? 0));
  const topEdge = dpi
    ? staffs.offset *
      Math.min(metrics.scale, (page.height * metrics.scale) / staffs.dots)
    : 34;
  // An IMG driver does not invent a title line for a song without a
  // header. Retain the document title on modern paper layouts.
  const hasHeader = !dpi && (layout?.flag3e9 ?? true);
  const heading = hasHeader ? 52 : 0;
  const nominal = dpi
    ? metrics.scale * Math.min(1, page.height / staffs.dots)
    : Math.min(0.8, (bottom - topEdge - heading - 2) / height);
  const endPad = dpi ? 0 : 6;
  const target = (available / nominal - labels - endPad) * metrics.scale;
  const overflow = dpi ? coarsePart(scores, scores[0].lineLengths?.get(0) ?? perLine) : undefined;
  const coarse = overflow != null && page.legacyEndBracket;
  if (coarse) ms = ms.slice(0, ms.length - overflow);
  // The two final notes share a column on this grid. An interval of
  // a second reserves a head *within* the column minimum (F:27626).
  let offPageSecond = false;
  if (coarse && overflow === 1) {
    const [score] = scores;
    const positions = score.measures.slice(-2).map((m) => {
      const it = m.staves[score.staffIds[0]].items[0];
      return it.kind === "chord" ? it.notes[0].staffPos : NaN;
    });
    offPageSecond = Math.abs(positions[0] - positions[1]) === 1;
  }
  const bars = ms.map((_, i) =>
    printBar(scores, i, minDistance, metrics, dpi ? staffs.parts : undefined, dpi, i === 1 && offPageSecond),
  );
  if (coarse) {
    const bar = bars[0];
    bar.width = bar.anchors[0].x + metrics.unit / 2 +
      minimumDistance(ms[0].lengthTicks, minDistance, metrics.unit);
    bar.anchors[bar.anchors.length - 1].x = bar.width;
  }
  const pages: ScorePage[] = [];
  let top = 0,
    line = 0,
    from = 0;
  for (let first = 0; first < ms.length; line++) {
    // A saved Format Part / Format Score applies only at the current
    // starting tick. Marks inside this line cannot split it prematurely.
    const firstTick = ms[first].startTick + from;
    const fixed = scores[0].lineLengths?.get(firstTick) ?? perLine;
    const compose = (start: SystemStart) => {
      let continuation = 0;
      let legacyNarrow = false;
      let natural = 0,
        rigid = 0;
      const row: LineMeasure[] = [];
      while (first + row.length < ms.length) {
        const i = first + row.length;
        const { prefix, fixedWidth } = barPrefix(
          scores,
          from && !row.length
            ? { ...ms[i], startTick: firstTick, showTimeSig: false }
            : ms[i],
          !row.length,
          start,
          metrics,
          dpi ? staffs.parts : undefined,
          layout,
        );
        let bar = bars[i];
        if (
          !row.length &&
          (from || (!fixed && prefix + bar.width > target + 1e-6))
        ) {
          const stalled = dpi && !fixed && !first && ms[0].startTick === 0 &&
            line < capacity && scores.length === 1 && scores[0].staffIds.length === 1 &&
            ms[0].numerator === 4 && ms[0].denominator === 4 &&
            ms[0].lengthTicks === 768 && !ms[0].clippedEnd
              ? stalledBeat(bar, from, target - prefix, metrics.unit, pen) : undefined;
          legacyNarrow = !!stalled;
          const fit = (page.legacyNarrow && stalled) || fitFirstBar(
            bar,
            from,
            fixed ? Infinity : target - prefix,
            metrics.unit,
          );
          bar = fit.bar;
          continuation = fit.next;
        }
        const next = natural + prefix + bar.width;
        if (row.length && (fixed ? row.length >= fixed : next > target + 1e-6))
          break;
        natural = next;
        rigid += fixedWidth;
        row.push({ ...bar, prefix, fixedWidth });
        if (continuation) break;
      }
      const after = first + (continuation ? 0 : row.length);
      const final = after === ms.length;
      if (legacyNarrow && page.legacyNarrow) {
        // F:275b8 leaves no columns to justify. Keep the full-size
        // heads, even if one is clipped at the edge of the strip.
        const { anchors, prefix, fixedWidth } = row[0];
        const tickAnchors = anchors.map(({ tick, x }) => ({
          tick, x: (prefix + x) / metrics.scale,
        }));
        return {
          placed: [{ width: target / metrics.scale, tickAnchors,
            contentStartX: tickAnchors[0].x, meterStartX: fixedWidth / metrics.scale }],
          scale: nominal, continuation, after, final, start, legacyNarrow, leadingDots: fixedWidth,
        };
      }
      const justify = fixed > 0 || !final || layout?.flag3efBit1;
      const ratio = (target - rigid) / Math.max(1, natural - rigid);
      // The printer keeps the pitch of the staff and compresses only
      // the columns, even below half size (where compressed noteheads may
      // overlap the closing barline). Fall back to scaling the system only
      // if a bar has zero width or interior attack columns invert.
      const projected =
        dpi && (!justify || target > row[0].fixedWidth)
          ? printerLine(
              row,
              justify ? Math.round(target) : natural,
              natural,
              metrics,
            )
          : undefined;
      const stretch = justify ? Math.max(0.72, ratio) : 1;
      const placed =
        projected &&
        projected.every(
          (bar) =>
            bar.width > 0 &&
            bar.tickAnchors.every(
              ({ x }, i, a) =>
                x >= 0 && (i === 0 || i === a.length - 1 || x >= a[i - 1].x),
            ),
        )
          ? projected
          : row.map((bar) => placeBar(bar, stretch, metrics));
      const total = placed.reduce((sum, m) => sum + m.width, labels + endPad);
      const scale = Math.min(nominal, available / total);
      return {
        placed,
        scale,
        continuation,
        after,
        final,
        start,
        leadingDots: row[0].fixedWidth,
        legacyNarrow,
      };
    };
    // A printer sheet has a fixed system capacity. On modern paper,
    // a crowded row may shrink enough to fit. Recompose a row that
    // moved to another sheet so its repeated signs reserve space.
    const full = !!dpi && (pages.at(-1)?.systems.length ?? 0) >= capacity;
    let row = compose(!pages.length ? "score" : full ? "page" : "line");
    if (!dpi && pages.length && top + row.scale * height > bottom + 1e-6) {
      row = compose("page");
    }
    const { placed, scale, continuation, after, final, start } = row;
    if (start !== "line") {
      const number = pages.length + 1 + (layout?.pageNumberOffset ?? 0);
      const align = layout?.pageNumAlign ?? "center";
      const header = !pages.length && hasHeader;
      pages.push({
        number,
        systems: [],
        left,
        right,
        header,
        width: page.width,
        height: page.height,
        numberAlign:
          layout?.pageNumbersOn === false
            ? null
            : align === "leftRight"
              ? number % 2 === 1
                ? "right"
                : "left"
              : align,
      });
      top = topEdge + (header ? heading : 0);
    }
    const printed = scores.map((score) =>
      placeScore(
        score,
        first,
        placed,
        from,
        continuation,
        start,
        !!dpi,
        layout,
      ),
    );
    const last = printed[0].measures.at(-1)!;
    pages[pages.length - 1].systems.push({
      index: line,
      scores: printed,
      firstTick,
      endTick: last.startTick + last.lengthTicks,
      labels,
      leadingDots: row.leadingDots,
      legacyOverflow: overflow,
      legacyNarrow: row.legacyNarrow,
      bracketItems: coarse
        ? scores[0].measures.flatMap(m => m.staves[scores[0].staffIds[0]].items)
        : undefined,
      legacyEndBracket: coarse ? {
        left: printed[0].measures[0].contentStartX - metrics.unit / (2 * metrics.scale),
        right: printed[0].totalWidth + (metrics.unit + (overflow ? metrics.unit :
          Math.floor((metrics.unit + minimumDistance(ms[0].lengthTicks, minDistance, metrics.unit)) / 2))) / metrics.scale,
      } : dpi && !line && final && fixed === printed[0].measures.length
          ? legacyEndBracket(printed, minDistance, metrics) : undefined,
      legacyEndTie: !!dpi && !line && final && fixed === printed[0].measures.length &&
        legacyEndTie(printed),
      scale,
      x: left,
      y: top,
      final,
    });
    top += dpi ? systemDots : scale * height + 20;
    if (row.legacyNarrow && page.legacyNarrow) {
      // The next line can fit after the time signature disappears.
      // If even that line stalls, bound the reproduction to one sheet.
      if (pages[0].systems.length >= capacity) break;
      continue;
    }
    first = after;
    from = continuation;
  }
  return pages;
}
