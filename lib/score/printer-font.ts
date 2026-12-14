import type { GdosFont } from "@/lib/son-parser/types";

export function glyphIndex(font: GdosFont, char: string) {
  return char === " " ? 32 - font.first : font.characters.indexOf(char);
}

// Notator requests an integer top (height above baseline), not a
// floating-point scale. The printer accumulates 16 fractional
// bits, rounding exact halves down. Doubling has a separate
// baseline adjustment.
export function printerFace(font: GdosFont, ratio: number) {
  const top = Math.max(1, Math.floor(font.baseline * ratio));
  const factor = font.baseline
    ? Math.floor((top * 65536) / font.baseline)
    : 65536;
  const size = (n: number) => Math.floor((n * factor + 32767) / 65536);
  return {
    size,
    top: font.baseline ? top : 0,
    bottom: size(Math.min(font.bottom, font.height)),
    baseline: factor === 131072 ? 2 : 1,
    height: size(font.height),
    thick: size(Math.min(font.thicken, 16)),
    under: size(Math.min(font.underline, 16)),
    left: size(Math.min(font.leftOffset, font.height)),
    right: size(Math.min(font.rightOffset, font.height)),
  };
}

export function printerExtent(
  font: GdosFont,
  ratio: number,
  width: number,
  count: number,
  effects: number,
) {
  const f = printerFace(font, ratio);
  return (
    f.size(width) +
    (effects & 1 && !font.monospaced ? count * f.thick : 0) +
    (effects & 4 ? f.left + f.right : 0) +
    (effects & 16 ? 2 * count : 0)
  );
}

/** Recreate a run on the printer's one-bit grid. For reduced faces
 * 3.21 advances an entire output dot for each blank input dot, but
 * shrinks ink. That can clip the right end of letters. Opt in only.
 * Cap both raster work and path size for user-supplied GDOS files. */
export function printerGlyphs(
  font: GdosFont,
  text: string,
  ratio: number,
  effects: number,
  pen: number,
  origin: number,
  legacyReduction: boolean,
) {
  const f = printerFace(font, ratio);
  const outline = !!(effects & 16);
  const bold = effects & 1 ? f.thick : 0;
  const light = !!(effects & 2);
  let advance = 0,
    x = 0,
    work = 0,
    path = "";
  const h = f.height;
  const slant = new Int16Array(h);
  if (effects & 4) {
    let offset = -f.left;
    for (let i = h - 1; i >= 0; i--) {
      slant[i] = offset;
      offset += (font.skew >> ((h - 1 - i) % 16)) & 1;
    }
  }
  const top = -f.top - f.baseline;
  const run = (x: number, y: number, width: number, height = 1) => {
    path += "M" + x + " " + y + "h" + width + "v" + height + "h-" + width + "z";
  };
  for (const char of text) {
    const idx = glyphIndex(font, char);
    if (idx < 0 || idx >= font.advances.length) return;
    const start = font.offsets[idx],
      end = font.offsets[idx + 1];
    const w = f.size(advance + end - start) - f.size(advance);
    if (
      (work += (w + bold + 2) * (h + 2) + (end - start) * font.height) > 1000000
    )
      return;
    const stride = w + bold + 2;
    const dots = new Uint8Array(stride * (h + 2));
    for (let row = 0; row < font.height; row++) {
      const y = f.size(row),
        bottom = f.size(row + 1);
      if (y === bottom) continue;
      let pos = 0,
        p = advance;
      for (let bit = start; bit < end && pos < w; bit++) {
        const black = !!(
          font.pixels[row * font.stride + (bit >> 3)] &
          (128 >> (bit & 7))
        );
        let next = pos + 1;
        if (black || ratio >= 1 || !legacyReduction) {
          next = pos + f.size(p + 1) - f.size(p);
          p++;
        }
        if (black && next > pos) {
          for (let j = y; j < bottom; j++) {
            const at = (j + 1) * stride + 1;
            dots.fill(1, at + pos, at + Math.min(next, w) + bold);
          }
        }
        pos = next;
      }
    }
    const pad = outline ? 1 : 0;
    for (let j = -pad; j < h + pad; j++) {
      const y = top + j;
      const shift = slant[Math.max(0, Math.min(h - 1, j))] ?? 0;
      let from: number | undefined;
      for (let i = -pad; i <= w + bold + pad; i++) {
        const a = (j + 1) * stride + i + 1;
        let ink = false;
        if (i < w + bold + pad) {
          ink = !!dots[a];
          if (outline) {
            ink =
              !ink &&
              !!(
                dots[a - 1] ||
                dots[a + 1] ||
                dots[a - stride - 1] ||
                dots[a - stride] ||
                dots[a - stride + 1] ||
                dots[a + stride - 1] ||
                dots[a + stride] ||
                dots[a + stride + 1]
              );
          }
          if (ink && light)
            ink = !!(font.lighten & (1 << ((origin + x + i + shift + y) & 15)));
        }
        if (ink && from === undefined) from = i;
        if (!ink && from !== undefined) {
          run(x + from + shift, y, i - from);
          from = undefined;
        }
      }
      if (path.length > 750000) return;
    }
    const next = advance + font.advances[idx];
    x +=
      f.size(next) - f.size(advance) + (font.monospaced ? 0 : bold) + 2 * pad;
    advance = next;
  }
  const width = printerExtent(
    font,
    ratio,
    advance,
    Array.from(text).length,
    effects,
  );
  if (effects & 8 && f.under) {
    // Underlining covers the actual advance. The italic side bearings
    // contribute to centering and the outer box only.
    const left = -(effects & 4 ? f.left : 0) - (outline ? 1 : 0);
    const y = f.under + 1 - f.baseline - (outline ? 1 : 0);
    if (light) {
      if (x * f.under > 30000) return;
      for (let i = left; i <= left + x; i++)
        for (let r = 0; r < f.under; r++)
          if (font.lighten & (1 << ((origin + i + y + r) & 15)))
            run(i, y + r, 1);
    } else run(left, y, x + 1, f.under);
  }
  if (effects & 64) {
    const boxTop = top - 1 - pen - (outline ? 2 : 0);
    const boxBottom = f.bottom - f.baseline + pen;
    run(-pen, boxTop, width + pen * 2 + 1, pen);
    run(-pen, boxBottom - pen + 1, width + pen * 2 + 1, pen);
    run(-pen, boxTop, pen, boxBottom - boxTop + 1);
    run(width + 1, boxTop, pen, boxBottom - boxTop + 1);
  }
  return path;
}
