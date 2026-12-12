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
    width < 128 ||
    height < 128 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 16_000_000 ||
    width > 6 * height ||
    height > 6 * width
  ) {
    throw new Error(
      "This printer size is outside the supported page range. Choose another profile.",
    );
  }
  // Match print preview for paper sheets. Use the driver's actual aspect
  // ratio for custom sizes, with space for the title, staff and footer.
  const factor = Math.max(96 / printer.dpi, 340 / width, 264 / height);
  const page =
    mode === "paper"
      ? sheet
      : { width: width * factor, height: height * factor };
  return { printer, page };
}

export type ImageProfile = ReturnType<typeof imageProfile>;

/** Composite against white, then pack left to right, including partial bytes.
 * Retain antialiased stems and hairlines when rendering at screen resolution. */
export function packMonochrome(
  rgba: Uint8ClampedArray,
  width: number,
  dpi: ImgPrinter["dpi"],
) {
  if (width <= 0 || !Number.isInteger(width) || rgba.length % (4 * width) !== 0)
    throw new Error("Incomplete IMG scanline.");
  const stride = Math.ceil(width / 8);
  const rows = rgba.length / (4 * width);
  const result = new Uint8Array(stride * rows);
  const cut = (dpi === 72 ? 45 : dpi === 180 ? 83 : 102) * 256 * 255;
  for (let row = 0, p = 0; row < rows; row++) {
    for (let x = 0; x < width; x++, p += 4) {
      const luma = 77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2];
      if ((255 * 256 - luma) * rgba[p + 3] >= cut)
        result[row * stride + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return result;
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
