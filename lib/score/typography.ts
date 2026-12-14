import { chordFields } from "./symbols";
import { glyphIndex, printerExtent } from "./printer-font";
import type {
  FontScale,
  GdosFont,
  PrinterType,
  ImgPrinter,
  ScoreFonts,
  ScoreFontStyles,
} from "@/lib/son-parser/types";
import type { EngravedTrackScore } from "./engraver";

export interface ScoreTypography {
  fonts?: ScoreFonts | null;
  styles?: ScoreFontStyles | null;
  local: Record<string, GdosFont>;
}
export interface Glyph {
  advance: number;
  path: string;
}
export interface CaptionFace {
  native: { width: number; scale: number; cell: number; height: number };
  face?: GdosFont;
  missing?: string;
  size: number;
  family: string;
  weight: number;
  width: number;
  slot: number;
  glyphs?: { x: number; path: string }[];
  scale: number;
}
export type ChordFonts = Record<"root" | "above" | "below", CaptionFace>;
export interface ScoreCaption extends CaptionFace {
  chord?: ReturnType<typeof chordFields>;
  chordFonts?: ChordFonts;
  effects?: number;
  text: string;
  scaleX: number;
  x: number;
  y: number;
  lower: boolean;
}

const SCALE: Record<FontScale, number> = {
  scale1To1: 1,
  scale2To1: 2,
  scale1To2: 0.5,
  scale2To3: 2 / 3,
  scale3To2: 1.5,
};
const cache = new WeakMap<GdosFont, Map<string, Glyph>>();

/** Only emit numeric path commands from validated raster bits. */
export function bitmapGlyph(font: GdosFont, char: string): Glyph | undefined {
  const existing = cache.get(font);
  if (existing?.has(char)) return existing.get(char);
  const index = glyphIndex(font, char);
  if (index < 0 || index >= font.advances.length) return;
  const x0 = font.offsets[index],
    x1 = font.offsets[index + 1];
  if (x1 === x0 && char !== " ") return;
  let path = "";
  for (let y = 0; y < font.height; y++) {
    let start = -1;
    for (let x = x0; x <= x1; x++) {
      const ink =
        x < x1 &&
        (font.pixels[y * font.stride + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
      if (ink && start < 0) start = x;
      if (!ink && start >= 0) {
        path += `M${start - x0} ${y - font.baseline}h${x - start}v1h-${x - start}z`;
        start = -1;
        if (path.length > 100_000) return;
      }
    }
  }
  const g = { path, advance: font.advances[index] };
  const store = existing ?? new Map<string, Glyph>();
  store.set(char, g);
  if (!existing) cache.set(font, store);
  return g;
}

export function printerTier(
  type?: PrinterType | null,
  dpi?: ImgPrinter["dpi"],
) {
  if (dpi) return dpi === 72 ? 0 : dpi === 180 ? 1 : 2;
  return type === "laser" || type === "single" || type === "imgFile" ? 2 : 1;
}

/** F:24558 indexes the 16 rows directly with the low four bits of the
 * event. Slot numbers within each row are one-based. F:1f532 leaves
 * empty, skipped or unavailable slots on the small built-in face. */
export function captionFont(
  text: string,
  style: number,
  kind: number,
  typography?: ScoreTypography,
  tier = 0,
  effects = 0,
): CaptionFace {
  const reference = typography?.styles?.styles[style];
  const slot =
    reference?.fontSlots[tier] ??
    (style === 0 || (style === 1 && tier) ? 1 : 3);
  const entry = slot > 3 ? typography?.fonts?.slots[slot - 1] : undefined;
  const name = entry?.active ? entry.filename.toUpperCase() : "";
  const file =
    name && typography && Object.hasOwn(typography.local, name)
      ? typography.local[name]
      : undefined;
  const ratio = reference
    ? (SCALE[reference.scales[tier]] ?? 1)
    : style === 0 && tier
      ? 2
      : 1;
  const small = slot !== 1 && slot !== 2;
  const cell = (small ? 6 : 8) * ratio;
  const height = (small ? 5 : slot === 2 ? 7 : 12) * ratio;
  const points =
    file?.points ||
    Number(name.match(/(\d{1,2})(?:SP|LS)?\.FNT$/)?.[1]) ||
    (small ? 9 : 11);
  const size = Math.min(
    48,
    Math.max(6, points * ratio * (tier > 0 && slot <= 3 ? 0.65 : 1.15)),
  );
  const serif = name.startsWith("ATTR");
  const family = serif
    ? "Georgia,serif"
    : slot <= 3
      ? "monospace"
      : "Arial,sans-serif";
  const weight = kind === 59 || slot === 2 ? 700 : 400;
  const result = {
    slot,
    missing: name || undefined,
    native: {
      width: Array.from(text).length * cell,
      scale: ratio,
      cell,
      height,
    },
    size,
    family,
    weight,
    scale: 1,
    width: Math.max(1, text.length * size * (slot <= 3 ? 0.605 : 0.59)),
  };
  if (!file) return result;
  const scale = size / file.height;
  const glyphs = [];
  let x = 0,
    work = 0;
  for (const ch of text) {
    const g = bitmapGlyph(file, ch);
    if (!g || (work += g.path.length) > 750_000) return result;
    glyphs.push({ x, path: g.path });
    x += g.advance;
  }
  return {
    ...result,
    face: file,
    scale,
    glyphs,
    missing: undefined,
    native: {
      width: printerExtent(file, ratio, x, glyphs.length, effects),
      scale: ratio,
      cell: 8 * ratio,
      height: file.height * ratio,
    },
    width: Math.max(1, x * scale),
  };
}

export function chordLabel(
  text: string | null,
  value: number,
  chordRoot?: string,
) {
  const { root, above, below } = chordFields(text, value, chordRoot);
  return root + above + below;
}

// F:246e2 selects the root separately from the two quality fields
// (F:24826, F:2487a). Sharps and flats are separate music glyphs.
function chordFonts(
  chord: ReturnType<typeof chordFields>,
  typography: ScoreTypography | undefined,
  tier: number,
): ChordFonts | undefined {
  const selectors = typography?.styles?.textStyleA;
  if (!selectors) return;
  const root = captionFont(
    chord.root.replace(/[♯♭]$/, ""),
    selectors[2],
    59,
    typography,
    tier,
  );
  const above = captionFont(chord.above, selectors[3], 59, typography, tier);
  const below = captionFont(chord.below, selectors[3], 59, typography, tier);
  if (
    root.slot === 1 &&
    root.native.scale === (tier ? 2 : 1) &&
    above.slot === (tier ? 1 : 3) &&
    above.native.scale === 1
  )
    return;
  return { root, above, below };
}

/** Place text independently on either side of the staff. Preserve the
 * signed offsets at staff-step scale. Reserve room for the next staff and
 * move only colliding labels, checking across barlines in the same system. */
export function layoutCaptions(
  score: EngravedTrackScore,
  typography?: ScoreTypography,
  tier = 0,
) {
  const labels = new Map<number, ScoreCaption>();
  let above = 0,
    below = 0;
  const pending = score.measures.flatMap((m) =>
    m.symbols.flatMap((s) => {
      if (s.subtype < 59 || s.subtype > 61) return [];
      const text =
        s.subtype === 59 ? chordLabel(s.text, s.value, s.chordRoot) : s.text;
      if (!text?.trim()) return [];
      const effects = s.subtype === 59 ? 0 : s.value;
      const chord =
        s.subtype === 59
          ? chordFields(s.text, s.value, s.chordRoot)
          : undefined;
      const parts = chord && chordFonts(chord, typography, tier);
      const f =
        parts && chord
          ? {
              ...parts.root,
              width:
                parts.root.width +
                (/[♯♭]$/.test(chord.root) ? parts.root.size * 0.7 : 0) +
                Math.max(
                  chord.above ? parts.above.width : 0,
                  chord.below ? parts.below.width : 0,
                ),
              size: Math.max(
                parts.root.size,
                (chord.above ? parts.above.size : 0) +
                  (chord.below ? parts.below.size : 0),
              ),
              scale: 1,
            }
          : captionFont(
              text,
              s.fontStyle ?? 0,
              s.subtype,
              typography,
              tier,
              effects,
            );
      const dx = (s.xOffsetPx ?? 0) * 3,
        dy = (s.yOffsetPx ?? 0) * 3;
      const lower = dy > 0 || (!dy && s.subtype === 61);
      const width = Math.min(f.width, score.totalWidth - 10);
      const note = m.x + s.xInMeasure + dx;
      const anchor =
        s.subtype === 59
          ? note
          : s.textPosition === 1
            ? 5
            : s.textPosition === 2
              ? score.totalWidth - 5 - width
              : s.textPosition === 3
                ? (score.totalWidth - width) / 2
                : s.textPosition === 4
                  ? note - 4.5
                  : note - width / 2;
      const x = Math.max(5, Math.min(score.totalWidth - 5 - width, anchor));
      // Y=0 is the middle staff line in Notator. Leave newly created text
      // with a neutral offset clear of the staff unless the user positions it.
      const y = lower
        ? Math.max(f.size + 14, dy - 13.5)
        : Math.min(-24, 22.5 + dy);
      return [
        {
          index: s.instance,
          caption: {
            ...f,
            effects,
            chord,
            chordFonts: parts,
            text,
            x,
            y,
            lower,
            width,
            scaleX: (f.scale * width) / f.width,
          },
        },
      ];
    }),
  );
  pending.sort(
    (a, b) =>
      a.caption.x - b.caption.x ||
      Math.abs(a.caption.y) - Math.abs(b.caption.y),
  );
  let active: ScoreCaption[] = [];
  for (const { index, caption: c } of pending) {
    active = active.filter((other) => other.x + other.width + 5 > c.x);
    const overlaps = active
      .filter((other) => other.lower === c.lower)
      .sort((a, b) => (c.lower ? a.y - b.y : b.y - a.y));
    for (const other of overlaps) {
      if (
        c.y + 0.25 * c.size + 2 <= other.y - other.size ||
        other.y + 0.25 * other.size + 2 <= c.y - c.size
      )
        continue;
      c.y = c.lower
        ? other.y + other.size * 0.25 + c.size + 2
        : other.y - other.size - 0.25 * c.size - 2;
    }
    if (c.lower) below = Math.max(below, c.y + c.size * 0.25 + 8);
    else above = Math.max(above, -c.y + c.size + 8);
    active.push(c);
    labels.set(index, c);
  }
  return { labels, above, below };
}
