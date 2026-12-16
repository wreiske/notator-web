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

export interface PrinterGlyphOptions {
  pageX?: number;
  systemY?: number;
  stripAdvance?: number;
  band?: number;
  alignedOutline?: boolean;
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
  options?: PrinterGlyphOptions,
) {
  const f = printerFace(font, ratio);
  const outline = !!(effects & 16);
  const bold = effects & 1 ? f.thick : 0;
  const light = !!(effects & 2);
  const outlineShift = outline && options?.alignedOutline ? 1 : 0;
  const h = f.height;
  const slant = new Int16Array(h);
  let minSlant = 0,
    maxSlant = 0;
  if (effects & 4) {
    let offset = -f.left;
    for (let i = h - 1; i >= 0; i--) {
      slant[i] = offset;
      if (offset < minSlant) minSlant = offset;
      if (offset > maxSlant) maxSlant = offset;
      offset += (font.skew >> ((h - 1 - i) % 16)) & 1;
    }
  }
  const pad = outline ? 1 : 0;
  const top = -f.top - f.baseline;
  const hasSystemCoords =
    options?.pageX !== undefined && options?.systemY !== undefined;
  const pageX = options?.pageX ?? 0;
  const systemY = options?.systemY ?? 0;
  const band = options?.band ?? 0;
  const stripAdv =
    legacyReduction && options?.pageX !== undefined && (options.stripAdvance ?? 0) > 0
      ? options.stripAdvance!
      : 0;

  let path = "",
    work = 0;
  const run = (rx: number, ry: number, width: number, height = 1) => {
    path += "M" + rx + " " + ry + "h" + width + "v" + height + "h-" + width + "z";
  };

  let totalAdvance = 0;
  const chars = Array.from(text);
  for (const ch of chars) {
    const idx = glyphIndex(font, ch);
    if (idx < 0 || idx >= font.advances.length) return;
    totalAdvance += font.advances[idx];
  }
  const totalWidth = printerExtent(font, ratio, totalAdvance, chars.length, effects);

  const firstStrip = stripAdv
    ? Math.floor(Math.max(0, pageX + outlineShift + minSlant - pad) / stripAdv)
    : 0;
  const lastStrip = stripAdv
    ? Math.max(
        firstStrip,
        Math.floor(
          (pageX + outlineShift + totalWidth + maxSlant + pad) / stripAdv,
        ),
      )
    : 0;
  const multiStrip = stripAdv > 0 && lastStrip > firstStrip;

  const isLightInk = (sx: number, relY: number, bandBottom: number) => {
    if (!hasSystemCoords) {
      return !!(font.lighten & (1 << ((origin + sx + relY) & 15)));
    }
    const rowSysY = systemY + relY;
    let yBot = bandBottom;
    if (band > 0) {
      const bandIdx = Math.max(0, Math.floor(rowSysY / band));
      const bandEnd = (bandIdx + 1) * band - 1;
      if (bandEnd < yBot) yBot = bandEnd;
    }
    return !!(font.lighten & (0x8000 >> ((sx + (yBot - rowSysY)) & 15)));
  };

  const cellBottom = systemY + top + h + pad - 1;
  const leftPad = -minSlant + pad + 1;
  const rightPad = maxSlant + pad + 1;

  for (let st = firstStrip; st <= lastStrip; st++) {
    const stripL = st * stripAdv;
    const stripR = stripL + stripAdv;
    let advance = 0,
      x = 0,
      stripP = 0,
      startedInStrip = false;

    for (const char of chars) {
      const idx = glyphIndex(font, char);
      const start = font.offsets[idx],
        end = font.offsets[idx + 1];
      const srcW = end - start;
      const wGlobal = f.size(advance + srcW) - f.size(advance);
      const next = advance + font.advances[idx];
      const charDx =
        f.size(next) - f.size(advance) + (font.monospaced ? 0 : bold) + 2 * pad;

      const charLeft = pageX + x + outlineShift + minSlant - pad;
      const charRight = pageX + x + outlineShift + wGlobal + bold + maxSlant + pad;
      if (!multiStrip || (charRight > stripL && charLeft < stripR)) {
        let pInit = advance;
        let w = wGlobal;
        if (multiStrip && st > firstStrip) {
          if (!startedInStrip) {
            startedInStrip = true;
            stripP = 0;
          }
          pInit = stripP;
          w = f.size(pInit + srcW) - f.size(pInit);
          stripP += font.advances[idx];
        }
        const spanX = w + bold + leftPad + rightPad;
        if ((work += spanX * (h + 4) + srcW * font.height) > 1000000) return;
        const dots = new Uint8Array(spanX * (h + 4));
        for (let row = 0; row < font.height; row++) {
          const y = f.size(row),
            bottom = f.size(row + 1);
          if (y === bottom) continue;
          let pos = 0,
            p = pInit;
          for (let bit = start; bit < end && pos < w; bit++) {
            const black = !!(
              font.pixels[row * font.stride + (bit >> 3)] &
              (128 >> (bit & 7))
            );
            let nextPos = pos + 1;
            if (black || ratio >= 1 || !legacyReduction) {
              nextPos = pos + f.size(p + 1) - f.size(p);
              p++;
            }
            if (black && nextPos > pos) {
              const segR = Math.min(nextPos, w);
              for (let j = y; j < bottom; j++) {
                const sh = slant[j];
                const at = (j + 2) * spanX + leftPad + sh;
                // Atari VDI's direct blitter clips source runs before thickening
                // bold unless italic or outline (0x14) routes via the effects buffer.
                if (multiStrip && bold > 0 && !(effects & 20)) {
                  const baseX = pageX + x + outlineShift + sh;
                  const visL = Math.max(pos, stripL - baseX);
                  const visR = Math.min(segR, stripR - baseX);
                  if (visR > visL) {
                    dots.fill(1, at + visL, at + visR + bold);
                  }
                } else {
                  dots.fill(1, at + pos, at + segR + bold);
                }
              }
            }
            pos = nextPos;
          }
        }
        const iMin = minSlant - pad;
        const iMax = w + bold + maxSlant + pad;
        for (let j = -pad; j < h + pad; j++) {
          const y = top + j;
          let from: number | undefined;
          for (let i = iMin; i <= iMax; i++) {
            const px = x + i + outlineShift;
            const sx = pageX + px;
            const a = (j + 2) * spanX + leftPad + i;
            let ink = false;
            if (i < iMax && (!multiStrip || (sx >= stripL && sx < stripR))) {
              ink = !!dots[a];
              if (outline) {
                ink =
                  !ink &&
                  !!(
                    dots[a - 1] ||
                    dots[a + 1] ||
                    dots[a - spanX - 1] ||
                    dots[a - spanX] ||
                    dots[a - spanX + 1] ||
                    dots[a + spanX - 1] ||
                    dots[a + spanX] ||
                    dots[a + spanX + 1]
                  );
              }
              if (ink && light) {
                ink = isLightInk(hasSystemCoords ? sx : px, y, cellBottom);
              }
            }
            if (ink && from === undefined) from = i;
            if (!ink && from !== undefined) {
              run(x + from + outlineShift, y, i - from);
              from = undefined;
            }
          }
          if (path.length > 750000) return;
        }
      }
      x += charDx;
      advance = next;
    }
  }

  const endX = printerExtent(
    font,
    ratio,
    totalAdvance,
    chars.length,
    effects & ~4 & ~64,
  );
  if (effects & 8 && f.under) {
    // Underlining covers the actual advance. The italic side bearings
    // contribute to centering and the outer box only.
    const left = -(effects & 4 ? f.left : 0) - (outline ? 1 : 0) + outlineShift;
    const uSpan =
      totalWidth - (effects & 4 ? f.left + f.right : 0) - (outline ? 2 : 0) + 2 * pad;
    const right = left + Math.max(uSpan, totalWidth - (effects & 4 ? f.left + f.right : 0));
    // Note: use totalAdvance span `x` (computed identically via final x cursor)
    void endX;
    let ux = 0,
      uAdv = 0;
    for (const char of chars) {
      const idx = glyphIndex(font, char);
      const next = uAdv + font.advances[idx];
      ux +=
        f.size(next) - f.size(uAdv) + (font.monospaced ? 0 : bold) + 2 * pad;
      uAdv = next;
    }
    void right;
    const uy = f.under + 1 - f.baseline - (outline ? 1 : 0);
    if (light) {
      if (ux * f.under > 30000) return;
      const uTop = systemY + uy;
      for (let i = left; i <= left + ux; i++) {
        for (let r = 0; r < f.under; r++) {
          let on: boolean;
          if (hasSystemCoords) {
            const sx = pageX + i;
            const rowSysY = uTop + r;
            let bandStart = uTop;
            if (band > 0) {
              const bStart = Math.max(0, Math.floor(rowSysY / band)) * band;
              if (bStart > bandStart) bandStart = bStart;
            }
            const rBand = rowSysY - bandStart;
            on = !!(font.lighten & (0x8000 >> ((sx + rBand) & 15)));
          } else {
            on = !!(font.lighten & (1 << ((origin + i + uy + r) & 15)));
          }
          if (on) run(i, uy + r, 1);
        }
      }
    } else run(left, uy, ux + 1, f.under);
  }
  if (effects & 64) {
    const boxTop = top - 1 - pen - (outline ? 2 : 0);
    const boxBottom = f.bottom - f.baseline + pen;
    run(-pen, boxTop, totalWidth + pen * 2 + 1, pen);
    run(-pen, boxBottom - pen + 1, totalWidth + pen * 2 + 1, pen);
    run(-pen, boxTop, pen, boxBottom - boxTop + 1);
    run(totalWidth + 1, boxTop, pen, boxBottom - boxTop + 1);
  }
  return path;
}
