import type { ImgPrinter, PagePrinter } from "@/lib/son-parser/types";
import type { InkComparison } from "./print-compare";
import { PAPER, type PaperSize } from "./pages";

export const IMG_PROFILES = {
  img72: { width: 424, height: 280, dpi: 72, pixelWord: 97 },
  img180: { width: 1064, height: 710, dpi: 180, pixelWord: 0xff8d },
  img300: { width: 1064, height: 1770, dpi: 300, pixelWord: 85 },
} as const satisfies Record<string, ImgPrinter>;

export type ImgMode = "paper" | "loaded" | "device" | keyof typeof IMG_PROFILES;

function deviceProfile({ width, height, dpi, pitch }: PagePrinter): ImgPrinter {
  const [horizontal, vertical] = pitch ?? [dpi, dpi];
  return {
    width,
    height,
    dpi,
    pitch: [horizontal, vertical],
    pixelWord: Math.round(25400 / horizontal),
    pixelHeight: Math.round(25400 / vertical),
  };
}

export function imageProfile(
  mode: ImgMode,
  paper: PaperSize,
  dpi: ImgPrinter["dpi"],
  loaded?: ImgPrinter,
  device?: PagePrinter,
  legacyHead = false,
) {
  const sheet = PAPER[paper];
  const printer: ImgPrinter | undefined =
    mode === "paper"
      ? {
          width: Math.round((paper === "a4" ? 210 / 25.4 : 8.5) * dpi),
          height: Math.round((paper === "a4" ? 297 / 25.4 : 11) * dpi),
          dpi,
          pixelWord: Math.round(25400 / dpi),
        }
      : mode === "loaded"
        ? loaded
        : mode === "device"
          ? device && deviceProfile(device)
          : IMG_PROFILES[mode];
  if (!printer) throw new Error("Choose an available IMG printer.");
  const { width, height } = printer;
  if (
    width < 64 ||
    height < 128 ||
    width > 8192 ||
    height > 8192 ||
    width * height > (mode === "device" ? 24_000_000 : 16_000_000)
  ) {
    throw new Error(
      "This printer size is outside the supported page range. Choose another profile.",
    );
  }
  // Work in actual printer dots for legacy page geometry.
  const page =
    mode === "paper"
      ? sheet
      : {
          width,
          height,
          dpi: printer.dpi,
          ...(mode === "device" && device && { bandRows: device.bandRows }),
        };
  const draft =
    mode === "device" && legacyHead && device?.draft
      ? { ...device.draft, bandRows: device.bandRows }
      : undefined;
  const feed =
    mode === "device" && legacyHead && device?.feedRows
      ? { width, height, rows: device.bandRows, advance: device.feedRows }
      : undefined;
  const output = feed
    ? {
        ...printer,
        height:
          height -
          Math.floor((height - 1) / feed.rows) * (feed.rows - feed.advance),
      }
    : printer;
  return {
    printer: output,
    grid: printer,
    page,
    paper: mode === "paper" ? paper : undefined,
    draft,
    feed,
  };
}

export type ImageProfile = ReturnType<typeof imageProfile>;

/** The SMM804 driver sets ESC 1. The first wire of each band then
 * overprints the last wire of the previous band. Preserve both dots. */
export function applyPrinterFeed(
  bitmap: Uint8Array,
  feed?: ImageProfile["feed"],
): Uint8Array {
  if (!feed) return bitmap;
  const { width, height, rows, advance } = feed;
  const stride = Math.ceil(width / 8);
  if (rows !== 8 || advance !== 7 || bitmap.length !== stride * height) {
    throw new Error("Unexpected page size for this printer feed.");
  }
  const page = new Uint8Array(
    stride * (height - Math.floor((height - 1) / rows)),
  );
  for (let y = 0; y < height; y++) {
    const dest = (y - Math.floor(y / rows)) * stride;
    for (let x = 0; x < stride; x++) page[dest + x] |= bitmap[y * stride + x];
  }
  return page;
}

/** Finish a fresh one-bit page in place. Original captures are never processed.
 * F:2d120 scans *physical* columns for the last nonzero word in each
 * interlace pass, before F:2d18a pairs logical dots with a C000 mask.
 * This can drop ink on the right of the page. Only used by explicit request.
 */
export function applyPrinterDraft(
  bitmap: Uint8Array,
  { printer: { width, height }, draft }: ImageProfile,
) {
  if (!draft) return bitmap;
  const { passes, trim, bandRows } = draft;
  const stride = Math.ceil(width / 8);
  if (
    passes < 1 ||
    ![8, 24].includes(bandRows / passes) ||
    width % 2 ||
    bitmap.length !== stride * height
  )
    throw new Error("Invalid printer band.");
  const physical = width / 2;
  const scan = Math.ceil(physical / 16) * 2;
  for (let band = 0; band < height; band += bandRows) {
    const bottom = Math.min(height, band + bandRows);
    for (let pass = 0; pass < passes; pass++) {
      let bytes = stride;
      if (trim) {
        let last = -1;
        for (let y = band + pass; y < bottom; y += passes) {
          for (let k = scan - 1; k > last; k--) {
            if (bitmap[y * stride + k]) {
              last = k;
              break;
            }
          }
        }
        bytes = Math.min(stride, Math.ceil((last + 1) / 2) * 4);
      }
      for (let y = band + pass; y < bottom; y += passes) {
        const start = y * stride;
        for (let i = start; i < start + bytes; i++) {
          const value = bitmap[i];
          bitmap[i] = value | ((value & 0xaa) >> 1) | ((value & 0x55) << 1);
        }
        if (bytes < stride) bitmap.fill(0, start + bytes, start + stride);
      }
    }
  }
  return bitmap;
}

// Page Preview draws in strips, rounded to 16 dots and centered in
// 512 dots (FTN 2ab64). The printer copies each strip in 32-dot words
// (2d694). A flush right border can lose one dot to the graphics clip.
// Leave A4 / Letter and the measured staff geometry alone.
function divisorFor(dpi: ImgPrinter["dpi"]) {
  return dpi === 72 ? 3 : dpi === 180 ? 6 : 10;
}

export function printerStrip(width: number, dpi: ImgPrinter["dpi"]) {
  // The original increases its divisor until the 16-dot-aligned
  // quotient fits in 448 dots. Truncation precedes alignment.
  const min = divisorFor(dpi);
  const divisor = Math.max(min, Math.floor(width / 449) + 1);
  const strip = Math.ceil(Math.floor(width / divisor) / 16) * 16;
  return { strip, advance: Math.max(16, Math.floor(strip / 32) * 32) };
}

// F:2ab00 takes the vertical divisor before the width adjustment.
// F:2d750 reserves two scanlines. Redrawing a wide or tall page can
// invoke the notation engine separately for each of these rectangles.
export function printerTiles({ width, height, dpi }: Pick<ImgPrinter, "width" | "height" | "dpi">) {
  const { advance } = printerStrip(width, dpi);
  const band = Math.max(1, Math.min(384, Math.floor(height / divisorFor(dpi))) - 2);
  return { advance, band, columns: Math.ceil(width / advance), rows: Math.ceil(height / band) };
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
  changes?: InkComparison,
  left = 0,
  columns = targetWidth,
) {
  const stride = Math.ceil(width / 8);
  const rows = rgba.length / (4 * columns);
  for (let row = 0, p = 0; row < rows; row++) {
    const y0 = Math.floor(((top + row) * height) / targetHeight);
    const y1 = Math.floor(((top + row + 1) * height) / targetHeight);
    let x0 = Math.floor((left * width) / targetWidth);
    for (let col = left; col < left + columns; col++, p += 4) {
      const x1 = Math.floor(((col + 1) * width) / targetWidth);
      let ink = 0, added = 0, missing = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const offset = y * stride + (x >> 3);
          const bit = 128 >> (x & 7);
          if (bits[offset] & bit) ink++;
          if (changes) {
            if (changes.added[offset] & bit) added++;
            if (changes.missing[offset] & bit) missing++;
          }
        }
      }
      const coverage = ink / ((y1 - y0) * (x1 - x0));
      if (added || missing) {
        // Blue for the new print, orange for the old one. Purple when
        // the fit-to-page preview combines both into one screen pixel.
        rgba[p] = added ? (missing ? 123 : 0) : 192;
        rgba[p+1] = added ? (missing ? 42 : 90) : 65;
        rgba[p+2] = added ? (missing ? 182 : 210) : 0;
      } else {
        const color = 255 - (changes ? 112 : 255) * Math.sqrt(coverage);
        rgba[p] = rgba[p + 1] = rgba[p + 2] = color;
      }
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
