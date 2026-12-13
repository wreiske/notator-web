import metrics from "./mark-metrics.json";
import type { EngravedSymbol } from "./engraver";
import type { ImgPrinter } from "@/lib/son-parser/types";
type Mark = Pick<EngravedSymbol, "value" | "subtype" | "xOffset" | "yOffset">;

export interface MarkGrid {
  step: number;
  unit: number;
  column: number;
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
