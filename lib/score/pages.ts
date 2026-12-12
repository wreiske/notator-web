import type { PrintPageLayout, ScoreRepeatScope } from "@/lib/son-parser/types";
import type { EngravedMeasure, EngravedTrackScore } from "./engraver";
import { changeWidth, staffAt, type StaffChange } from "./notation";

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
  final: boolean;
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
export function scoreRange(layout?: PrintPageLayout | null) {
  if (!layout) return;
  const start = Math.max(0, layout.rangeStart);
  if (layout.flag3e8 && layout.rangeEnd > start)
    return { start, end: layout.rangeEnd };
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

function repeat(scope: ScoreRepeatScope, line: number, track: number) {
  return (
    scope === "allStaves" ||
    (scope === "firstStave" && track === 0) ||
    (scope === "firstPage" && line === 0)
  );
}

function initialChange(
  changes: StaffChange[],
  tick: number,
  position: number,
  line: number,
  layout?: PrintPageLayout | null,
): StaffChange {
  const state = staffAt(changes, tick);
  // Actual changes in the music still apply with header repetition off.
  const atChange = state.tick === tick && tick > 0;
  return {
    ...state,
    tick,
    previousKey: atChange ? state.previousKey : 0,
    changeKey:
      (atChange && state.changeKey) ||
      repeat(layout?.printKey ?? "allStaves", line, position),
    changeClef:
      (atChange && state.changeClef) ||
      repeat(layout?.printClef ?? "allStaves", line, position),
  };
}

function withSignature(
  m: EngravedMeasure,
  position: number,
  line: number,
  layout?: PrintPageLayout | null,
) {
  return (
    (m.showTimeSig && m.startTick > 0 && m.index > 0) ||
    repeat(layout?.printSignature ?? "firstPage", line, position)
  );
}

/** Change spacing between onsets, never shape or scale individual noteheads.
 * Recompute anchors and symbol endpoints as well as the visual positions. */
function placeScore(
  score: EngravedTrackScore,
  position: number,
  first: number,
  after: number,
  line: number,
  header: number,
  stretch: number,
  layout?: PrintPageLayout | null,
): EngravedTrackScore {
  const slice = score.measures.slice(first, after);
  const startTick = slice[0].startTick;
  const last = slice[slice.length - 1];
  const endTick = last.startTick + last.lengthTicks;
  const signs = { ...score.signs };
  for (const [i, id] of score.staffIds.entries()) {
    signs[id] = [
      initialChange(signs[id], startTick, position + i, line, layout),
      ...signs[id].filter((s) => s.tick > startTick && s.tick < endTick),
    ];
  }
  let x = 0;
  const convert = (i: number, rel: number) => {
    const m = slice[i];
    const pad = i === 0 ? header : m.contentStartX;
    return pad + Math.max(0, rel - m.contentStartX) * stretch;
  };
  const measures = slice.map((m, i) => {
    const staves = { ...m.staves };
    for (const id of score.staffIds) {
      const staff = m.staves[id];
      staves[id] = {
        ...staff,
        items: staff.items.map((it) => ({ ...it, x: convert(i, it.x) })),
      };
    }
    const width = convert(i, m.width);
    const result = {
      ...m,
      x,
      width,
      staves,
      contentStartX: i === 0 ? header : m.contentStartX,
      showTimeSig:
        i === 0 ? withSignature(m, position, line, layout) : m.showTimeSig,
      tickAnchors: m.tickAnchors.map((a) => ({ ...a, x: convert(i, a.x) })),
      symbols: m.symbols.map((sym) => ({
        ...sym,
        xInMeasure: convert(i, sym.xInMeasure),
      })),
    };
    x += width;
    return result;
  });
  const spanningSymbols = score.spanningSymbols
    .filter((s) => s.tick < endTick && s.endTick > startTick)
    .map((s) => {
      const measureIndex = Math.max(0, s.measureIndex - first);
      const endMeasureIndex = Math.min(
        measures.length - 1,
        s.endMeasureIndex - first,
      );
      return {
        ...s,
        measureIndex,
        endMeasureIndex,
        xInMeasure:
          s.tick < startTick ? header - 5 : convert(measureIndex, s.xInMeasure),
        endXInEndMeasure:
          s.endTick >= endTick
            ? measures[endMeasureIndex].width - 2
            : convert(endMeasureIndex, s.endXInEndMeasure),
      };
    });
  return { ...score, signs, measures, spanningSymbols, totalWidth: x };
}

export function paginateScore(
  scores: EngravedTrackScore[],
  height: number,
  paper: PaperSize | {width:number; height:number},
  layout?: PrintPageLayout | null,
  minDistance = 50,
): ScorePage[] {
  const ms = scores[0]?.measures;
  if (!ms?.length) return [];
  const page = typeof paper === 'string' ? PAPER[paper] : paper;
  const marginA = layout?.marginA ?? 0;
  const marginB = layout?.marginB ?? 0;
  const fit = Math.min(1, (page.width - 64 - 128) / Math.max(1, marginA + marginB));
  const left = 32 + marginA * fit;
  const right = page.width - 32 - marginB * fit;
  const available = right - left;
  const bottom = page.height - 54;
  const labels = layout?.flag3efBit0On === false ? 12 : LABEL_WIDTH;
  const fixed = Math.max(0, Math.min(15, layout?.barsOrSize3ef ?? 0));
  const gap = Math.max(6, Math.min(110, minDistance * 0.4));
  // The standard 50-unit minimum distance yields a 1:1 display in the
  // editor and about 80% of that size on a sheet.
  const nominal = Math.min(0.8, (bottom - 88) / height);
  const target = available / nominal - labels - 6;
  const pages: ScorePage[] = [];
  let top = 0,
    line = 0;
  for (let first = 0; first < ms.length; line++) {
    const initial = ms[first];
    let header = 22;
    for (const [t, score] of scores.entries()) {
      const sig = withSignature(initial, t, line, layout);
      for (const [i, id] of score.staffIds.entries()) {
        const change = initialChange(
          score.signs[id],
          initial.startTick,
          t + i,
          line,
          layout,
        );
        header = Math.max(header, 22 + changeWidth(change) + (sig ? 24 : 0));
      }
    }
    let after = first,
      padding = header,
      music = 0;
    while (after < ms.length) {
      const bar = ms[after];
      if (
        after > first &&
        (fixed ? after - first >= fixed : music + padding + bar.width > target)
      )
        break;
      if (after !== first) padding += bar.contentStartX;
      music += bar.width - bar.contentStartX;
      after++;
    }
    const final = after === ms.length;
    const justify = fixed > 0 || !final || layout?.flag3efBit1;
    const stretch = justify
      ? Math.max(1, (target - padding) / Math.max(1, music))
      : 1;
    const scale = Math.min(
      nominal,
      available / (labels + padding + music * stretch + 6),
    );
    if (!pages.length || top + scale * height > bottom + 1e-6) {
      const number = pages.length + 1 + (layout?.pageNumberOffset ?? 0);
      const align = layout?.pageNumAlign ?? "center";
      const header = pages.length === 0 && (layout?.flag3e9 ?? true);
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
      top = header ? 86 : 34;
    }
    const last = ms[after - 1];
    const row = scores.map((sc, t) =>
      placeScore(sc, t, first, after, line, header, stretch, layout),
    );
    pages[pages.length - 1].systems.push({
      index: line,
      scores: row,
      firstTick: initial.startTick,
      endTick: last.startTick + last.lengthTicks,
      labels,
      scale,
      x: left,
      y: top,
      final,
    });
    top += scale * height + gap;
    first = after;
  }
  return pages;
}
