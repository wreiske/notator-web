import type { ImgPrinter } from "@/lib/son-parser/types";
import { printerTiles } from "./img";

type Size = Pick<ImgPrinter, "width" | "height">;
type Direction = 1 | -1 | 0;

const counts = Uint8Array.from({ length: 256 }, (_, n) => {
  let total = 0;
  for (; n; n &= n - 1) total++;
  return total;
});

function strideFor({ width, height }: Size, ...pages: Uint8Array[]) {
  const stride = Math.ceil(width / 8);
  if (!pages.every((page) => page.length === stride * height))
    throw new Error("Both pages must use the same printer dimensions.");
  return stride;
}

function endMask(width: number) {
  return (0xff00 >> (width & 7 || 8)) & 255;
}

// Test all eight dots against the square neighborhood used in the
// full-sheet reference comparisons. Each byte has one neighbor on
// either side, with no carry from the next scanline or the row padding.
function near(
  page: Uint8Array,
  stride: number,
  last: number,
  at: number,
  radius: number,
) {
  const col = at % stride;
  let left = 0,
    middle = 0,
    right = 0;
  for (let i = at - radius * stride; i <= at + radius * stride; i += stride) {
    if (i < 0 || i >= page.length) continue;
    if (col > 0) left |= page[i - 1];
    middle |= page[i];
    if (col + 1 < stride) right |= page[i + 1];
  }
  if (col + 1 === stride) middle &= last;
  if (col + 2 === stride) right &= last;
  const slice = (left << 16) | (middle << 8) | right;
  let mask = middle;
  for (let d = 1; d <= radius; d++)
    mask |= (slice >>> (8 + d)) | (slice >>> (8 - d));
  return mask & 255;
}

export function compareInk(
  size: Size,
  rendered: Uint8Array,
  archive: Uint8Array,
  radius: number,
) {
  if (!Number.isInteger(radius) || radius < 0 || radius > 8)
    throw new Error("Choose a tolerance from zero to eight printer dots.");
  const stride = strideFor(size, rendered, archive);
  const last = endMask(size.width);
  const added = new Uint8Array(rendered.length);
  const missing = new Uint8Array(rendered.length);
  let onlyPrint = 0,
    onlyArchive = 0;
  for (let i = 0; i < rendered.length; i++) {
    const mask = (i + 1) % stride === 0 ? last : 255;
    const changed = (rendered[i] ^ archive[i]) & mask;
    if (!changed) continue;
    let a = changed & rendered[i];
    let b = changed & archive[i];
    if (radius && a) a &= ~near(archive, stride, last, i, radius);
    if (radius && b) b &= ~near(rendered, stride, last, i, radius);
    added[i] = a;
    missing[i] = b;
    onlyPrint += counts[a];
    onlyArchive += counts[b];
  }
  return { added, missing, onlyPrint, onlyArchive };
}

export type InkComparison = ReturnType<typeof compareInk>;

/** Compare the two possible bracket positions only where their
 * pixels differ. A tie leaves the natural stem alone.
 * Nothing from the reference can be inserted into a printed page. */
export function matchBracket(
  printer: Size & Pick<ImgPrinter, "dpi">,
  archive: Uint8Array,
  above: Uint8Array,
  below: Uint8Array,
): Direction[] {
  const stride = strideFor(printer, archive, above, below);
  const last = endMask(printer.width);
  const { advance, band, columns, rows } = printerTiles(printer);
  const votes = new Int32Array(rows * columns);
  for (let i = 0; i < archive.length; i++) {
    const col = i % stride;
    const mask = col + 1 === stride ? last : 255;
    const change = (above[i] ^ below[i]) & mask;
    if (!change) continue;
    // The printer advances by whole words. No byte straddles a tile.
    const tile =
      Math.floor(i / (stride * band)) * columns +
      Math.floor((col * 8) / advance);
    // A horizontal pass can cut straight across the staff. Blank paper
    // in a tile that only contains one candidate is evidence of a gap.
    const ink = near(archive, stride, last, i, 1);
    votes[tile] +=
      counts[change & (below[i] ^ ink)] - counts[change & (above[i] ^ ink)];
  }
  return Array.from(votes, (value) => (value > 0 ? 1 : value < 0 ? -1 : 0));
}
