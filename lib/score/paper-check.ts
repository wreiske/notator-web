/** All coordinates are millimetres from the top left of the sheet.
 * The source image always stays in the original printer's dot grid. */
export const paperStocks = {
  a4: { name: "A4", width: 210, height: 297 },
  letter: { name: "US Letter", width: 215.9, height: 279.4 },
  legal: { name: "US Legal", width: 215.9, height: 355.6 },
  a3: { name: "A3", width: 297, height: 420 },
  a2: { name: "A2", width: 420, height: 594 },
  tabloid: { name: "Tabloid", width: 279.4, height: 431.8 },
} as const;

export type Stock = keyof typeof paperStocks;
export type TargetPaper = { stock: Stock; landscape: boolean };
export type PaperSetup = TargetPaper & {
  /** Actual measurements of the 100 mm square. */
  across: number;
  down: number;
  /** Desired shifts in printed mm from the centred position. */
  right: number;
  lower: number;
  /** Clear space required from each paper edge in the PDF. */
  margin: number;
};

export function paperSize({ stock, landscape }: TargetPaper) {
  if (!Object.hasOwn(paperStocks, stock) || typeof landscape !== "boolean")
    throw new Error("Choose a paper size and orientation.");
  const { name, width, height } = paperStocks[stock];
  return {
    name,
    width: landscape ? height : width,
    height: landscape ? width : height,
  };
}

export function placeOnPaper(
  source: { mmWidth: number; mmHeight: number },
  setup: PaperSetup,
) {
  const paper = paperSize(setup);
  const { across, down, right, lower, margin } = setup;
  if (
    !Number.isFinite(across) ||
    !Number.isFinite(down) ||
    across < 1 ||
    down < 1 ||
    across > paper.width ||
    down > paper.height
  )
    throw new Error("Enter both measured lengths in mm within the sheet.");
  if (
    !Number.isFinite(right) ||
    !Number.isFinite(lower) ||
    Math.abs(right) > paper.width ||
    Math.abs(lower) > paper.height
  )
    throw new Error("Enter a shift within the paper size.");
  if (
    !Number.isFinite(margin) ||
    margin < 0 ||
    margin * 2 >= Math.min(paper.width, paper.height)
  )
    throw new Error("Keep a clear edge smaller than half the short side.");
  const scaleX = 100 / across,
    scaleY = 100 / down;
  const width = source.mmWidth * scaleX,
    height = source.mmHeight * scaleY;
  const x = (paper.width - width) / 2 + right * scaleX;
  const y = (paper.height - height) / 2 + lower * scaleY;
  return { paper, width, height, x, y, margin, scaleX, scaleY };
}

export type Placement = ReturnType<typeof placeOnPaper>;

/** Use actual ink edges, ignoring the unused low bits of a partial byte.
 * A blank margin can extend off the sheet without losing music. */
export function inkBounds(
  bits: Uint8Array,
  { width, height }: { width: number; height: number },
) {
  const stride = Math.ceil(width / 8);
  if (bits.length !== stride * height)
    throw new Error("Incomplete score bitmap.");
  const mask = 0xff << ((8 - (width & 7)) & 7);
  let left = width,
    right = 0,
    top = height,
    bottom = 0;
  for (let y = 0, row = 0; y < height; y++, row += stride) {
    let start = 0,
      end = stride - 1;
    while (start < end && !bits[row + start]) start++;
    let first = bits[row + start];
    if (start === end) first &= mask;
    if (!first) continue;
    let last = bits[row + end] & mask;
    while (!last) last = bits[row + --end];
    left = Math.min(left, start * 8 + Math.clz32(first) - 24);
    right = Math.max(right, (end + 1) * 8 - Math.log2(last & -last));
    top = Math.min(y, top);
    bottom = y + 1;
  }
  if (!bottom) return null;
  return {
    left: left / width,
    right: right / width,
    top: top / height,
    bottom: bottom / height,
  };
}

export type InkBounds = ReturnType<typeof inkBounds>;

export function checkPlacement(p: Placement, ink: InkBounds) {
  if (!ink) return { clearance: undefined, warning: undefined };
  const edges = [
    ["left", p.x + p.width * ink.left],
    ["right", p.paper.width - p.x - p.width * ink.right],
    ["top", p.y + p.height * ink.top],
    ["bottom", p.paper.height - p.y - p.height * ink.bottom],
  ] as const;
  const [side, clearance] = edges.reduce((a, b) => (a[1] <= b[1] ? a : b));
  const missing = p.margin - clearance;
  const amount = (Math.ceil(missing * 10) / 10).toFixed(1);
  const warning =
    missing > 1e-6
      ? "The " +
        side +
        " edge needs " +
        amount +
        " mm more space. Shift the score or choose larger paper."
      : undefined;
  return { clearance, warning };
}
