import metrics from "./mark-metrics.json";
import type { EngravedSymbol } from "./engraver";
import type { ImgPrinter } from "@/lib/son-parser/types";
type Mark = Pick<EngravedSymbol, "value" | "subtype" | "xOffset" | "yOffset">;

export interface MarkGrid {
  step: number;
  unit: number;
  column: number;
  lineWidth?: number;
  legacyFontReduction?: boolean;
  stripAdvance?: number;
  band?: number;
  systemX?: number;
  pageTop?: number;
  dpi: ImgPrinter["dpi"];
}

const frameTable: Record<string, (number[] | null)[]> = metrics;

/** A head's left edge anchors the symbol. A staff's size controls its
 * glyph even when a larger part supplies the shared width of the column. */
export function markAnchor(s: Mark, x: number, grid?: MarkGrid) {
  const step = grid?.step ?? 12,
    scale = step / 9,
    unit = grid?.unit ?? 16;
  return {
    scale,
    step,
    unit,
    x:
      Math.floor(x * scale - (grid?.column ?? 16) / 2 + 1e-6) +
      Math.floor(((s.xOffset ?? 0) * unit) / 4),
    y: ((s.yOffset ?? 0) * step) / 2,
  };
}

/** Ink rectangles measured by tools/oracle/marks-img321.cjs. Sizes 2
 * and 4 can use different fonts even for the same nominal sign.
 * Null entries have no ink in the partbox variant on the reference sheet. */
export function markRect(s: Mark, x = 0, grid?: MarkGrid) {
  const a = markAnchor(s, x, grid);
  const frame = frameTable[a.step + "-" + s.subtype]?.[s.value];
  if (!frame) return null;
  const [left, top, width, height] = frame;
  return {
    x: (a.x + left) / a.scale,
    y: (a.y + top) / a.scale,
    width: width / a.scale,
    height: height / a.scale,
  };
}

/** Physical size for parts made of several pieces. Music signs use the
 * current staff. The tempo beat and guitar grid use the printer's normal
 * font, even on an enlarged or cue-sized staff. Return the ink limits in
 * the same coordinate space used for drawing and selecting the symbol. */
export function compoundMark(
  s: Mark & Pick<EngravedSymbol, "staffPos">,
  x = 0,
  grid?: MarkGrid,
) {
  if (![58, 73, 74, 75].includes(s.subtype)) return;
  const a = markAnchor(s, x, grid);
  const dpi = grid?.dpi ?? 180;
  const k = dpi === 72 ? 1 : 2;
  switch (s.subtype) {
    case 58: {
      const open = dpi === 72 ? -6 : dpi === 180 ? -13 : -23;
      const title = dpi === 72 ? -26 : dpi === 180 ? -54 : -70;
      return {
        ...a,
        kind: "guitar" as const,
        k,
        open,
        title,
        left: -3 * k,
        right: 33 * k,
        top: title - 2 * a.step,
        bottom: 36 * k + 1,
      };
    }
    case 73: {
      const repeats = Math.max(1, Math.min(255, s.value));
      const width =
        a.step === 20
          ? 11
          : a.step === 12
            ? 6
            : a.step === 6
              ? 5
              : a.step === 4
                ? 3
                : 2;
      const left = a.step === 2 ? 2 : a.step === 4 ? 1 : 0;
      return {
        ...a,
        kind: "arpeggio" as const,
        repeats,
        width,
        left,
        right: left + width,
        top: 0,
        bottom: a.step * repeats + (a.step >= 12 ? 2 : a.step === 2 ? 0 : 1),
      };
    }
    case 74: {
      const pitch = dpi === 72 ? 6 : dpi === 180 ? 12 : 20;
      const head = dpi === 72 ? 8 : dpi === 180 ? 16 : 25;
      return {
        ...a,
        kind: "tempo" as const,
        pitch,
        head,
        k,
        left: 0,
        right: 2 * head + (s.value >= 100 ? 40 : 32) * k,
        top: -3 * pitch - (k === 1 ? 2 : 5),
        bottom: pitch / 2,
      };
    }
    default: {
      const step = a.step;
      const pos = s.staffPos ?? 4;
      const head = step === 20 ? 16 : step === 12 ? 8 : step === 2 ? 2 : 6;
      const rise = step === 20 ? 42 : step === 12 ? 21 : step === 2 ? 5 : 13;
      // The short slur belongs to the page font. Its gap changes
      // independently of the smaller note and its ledger lines.
      const gap = dpi === 72 ? 0 : dpi === 180 ? 1 : 4;
      const tail =
        step === 20
          ? dpi === 300
            ? 20
            : dpi === 180
              ? 17
              : 15
          : step === 12
            ? 10 + gap
            : step === 2
              ? 3
              : step === 4
                ? 5 + gap
                : 6 + gap;
      const right = step === 20 ? 40 : step === 12 ? 20 : step === 2 ? 5 : 15;
      const outside = pos < 0 ? -pos : pos - 8;
      const lines = Math.max(0, Math.min(64, Math.floor(outside / 2)));
      const dir = pos < 0 ? 1 : -1;
      const ledger = Array.from(
        { length: lines },
        (_, i) => dir * (i + 1 - outside / 2) * step,
      );
      // A graphic grace note has pitch instead of a signed Y parameter.
      return {
        ...a,
        kind: "grace" as const,
        y: ((8 - pos) * step) / 2,
        head,
        rise,
        tail,
        ledger,
        left: -head - 3,
        right,
        top: Math.min(-rise, ...ledger),
        bottom: Math.max(tail, ...ledger.map((y) => y + 2)),
      };
    }
  }
}
export type CompoundMark = NonNullable<ReturnType<typeof compoundMark>>;

/** Multirests and slash repeats sit between the first note column and
 * the closing rule. Calculate after justification since the column
 * advance is floored separately, even for a single condensed measure. */
export function barSign(x: number, end?: number, grid?: MarkGrid) {
  if (!grid || end == null)
    return {
      x,
      scale: 4 / 3,
      step: 12,
      k: 2,
      title: -31,
      pen: 1,
      halfWidth: 24,
      weight: 7,
    };
  const { step, unit, dpi } = grid,
    scale = step / 9;
  const head = Math.floor(x * scale - grid.column / 2 + 1e-6);
  const edge = Math.round(end * scale);
  const center = head + Math.floor((edge - head) / 2) - unit;
  const k = dpi === 72 ? 1 : 2;
  const title = dpi === 72 ? -15 : dpi === 180 ? -31 : -33;
  const pen = step === 20 ? 2 : 1;
  const halfWidth = Math.min(32, step * 2);
  const weight =
    step === 20 ? 13 : step === 12 ? 7 : step === 6 ? 5 : step === 4 ? 3 : 1;
  return { x: center / scale, scale, step, k, title, pen, halfWidth, weight };
}
