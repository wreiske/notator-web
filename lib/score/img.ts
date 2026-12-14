import type { ImgPrinter } from "@/lib/son-parser/types";
import { PAPER, type PaperSize } from "./pages";

export const IMG_PROFILES = {
  img72: { width: 424, height: 280, dpi: 72, pixelWord: 97 },
  img180: { width: 1064, height: 710, dpi: 180, pixelWord: 0xff8d },
  img300: { width: 1064, height: 1770, dpi: 300, pixelWord: 85 },
} as const satisfies Record<string, ImgPrinter>;

export type ImgMode = "paper" | "loaded" | keyof typeof IMG_PROFILES;

export function imageProfile(
  mode: ImgMode,
  paper: PaperSize,
  dpi: ImgPrinter["dpi"],
  loaded?: ImgPrinter,
) {
  const sheet = PAPER[paper];
  const printer =
    mode === "paper"
      ? {
          width: Math.round((paper === "a4" ? 210 / 25.4 : 8.5) * dpi),
          height: Math.round((paper === "a4" ? 297 / 25.4 : 11) * dpi),
          dpi,
          pixelWord: Math.round(25400 / dpi),
        }
      : mode === "loaded"
        ? loaded
        : IMG_PROFILES[mode];
  if (!printer) throw new Error("Choose an available IMG printer.");
  const { width, height } = printer;
  if (
    width < 64 ||
    height < 128 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 16_000_000
  ) {
    throw new Error(
      "This printer size is outside the supported page range. Choose another profile.",
    );
  }
  // Work in actual printer dots for legacy page geometry.
  const page = mode === "paper" ? sheet : { width, height, dpi: printer.dpi };
  return { printer, page, paper: mode === "paper" ? paper : undefined };
}

export type ImageProfile = ReturnType<typeof imageProfile>;

// Page Preview draws in strips, rounded to 16 dots and centered in
// 512 dots (FTN 2ab64). The printer copies each strip in 32-dot words
// (2d694). A flush right border can lose one dot to the graphics clip.
// Leave A4 / Letter and the measured staff geometry alone.
export function printerStrip(width: number, dpi: ImgPrinter["dpi"]) {
  // The original increases its divisor until the 16-dot-aligned
  // quotient fits in 448 dots. Truncation precedes alignment.
  const min = dpi === 72 ? 3 : dpi === 180 ? 6 : 10;
  const divisor = Math.max(min, Math.floor(width / 449) + 1);
  const strip = Math.ceil(Math.floor(width / divisor) / 16) * 16;
  return { strip, advance: Math.max(16, Math.floor(strip / 32) * 32) };
}

export function legacyInkWidth(width: number, dpi: ImgPrinter["dpi"]) {
  const { strip } = printerStrip(width, dpi);
  return strip > 0 && strip % 32 === 0 && width % strip === 0
    ? width - 1
    : width;
}

/** Composite against white, then pack left to right, including partial bytes.
 * Retain antialiased stems and hairlines when rendering at screen resolution. */
export function packMonochrome(
  rgba: Uint8ClampedArray,
  width: number,
  dpi: ImgPrinter["dpi"],
  legacy = false,
) {
  if (width <= 0 || !Number.isInteger(width) || rgba.length % (4 * width) !== 0)
    throw new Error("Incomplete IMG scanline.");
  const stride = Math.ceil(width / 8);
  const rows = rgba.length / (4 * width);
  const result = new Uint8Array(stride * rows);
  const inkWidth = legacy ? legacyInkWidth(width, dpi) : width;
  const cut = (dpi === 72 ? 45 : dpi === 180 ? 83 : 102) * 256 * 255;
  for (let row = 0; row < rows; row++) {
    for (let x = 0, p = row * 4 * width; x < inkWidth; x++, p += 4) {
      const luma = 77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2];
      if ((255 * 256 - luma) * rgba[p + 3] >= cut)
        result[row * stride + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return result;
}

/** Draw a strip of the preview from the actual one-bit printer dots. Browser
 * minification can skip entire staff lines. Count every dot once and boost
 * light strokes at page scale. At the original size this is strictly B/W. */
export function previewRows(
  bits: Uint8Array,
  { width, height }: Pick<ImgPrinter, "width" | "height">,
  targetWidth: number,
  targetHeight: number,
  top: number,
  rgba: Uint8ClampedArray,
) {
  const stride = Math.ceil(width / 8);
  const rows = rgba.length / (4 * targetWidth);
  for (let row = 0, p = 0; row < rows; row++) {
    const y0 = Math.floor(((top + row) * height) / targetHeight);
    const y1 = Math.floor(((top + row + 1) * height) / targetHeight);
    let x0 = 0;
    for (let col = 0; col < targetWidth; col++, p += 4) {
      const x1 = Math.floor(((col + 1) * width) / targetWidth);
      let ink = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (bits[y * stride + (x >> 3)] & (128 >> (x & 7))) ink++;
        }
      }
      const coverage = ink / ((y1 - y0) * (x1 - x0));
      const color = 255 * (1 - Math.sqrt(coverage));
      rgba[p] = rgba[p + 1] = rgba[p + 2] = color;
      rgba[p + 3] = 255;
      x0 = x1;
    }
  }
}

export function imgName(title: string, index: number, count: number) {
  const name =
    title
      .normalize("NFKD")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "") || "SCORE";
  const digits =
    count > 1
      ? String(index + 1).padStart(Math.max(2, String(count).length), "0")
      : "";
  let stem = name.slice(0, 8 - digits.length) + digits;
  if (/^(PRN|AUX|NUL|CON|COM\d|LPT\d)$/.test(stem)) stem = "_" + stem;
  return stem + ".IMG";
}
