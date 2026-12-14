import { useId } from "react";
// Upright numerals for small raster repeat labels. Each cell is eight
// columns wide. Keep non-numeric labels as editable Unicode strings.
export const numerals: Record<string, string> = {
  "0": "M1 2h1V0h4v2h1v8H6v2H2v-2H1ZM3 2v8h2V2Z",
  "1": "M3 0h2v10h2v2H1v-2h2V4H2V2h1Z",
  "2": "M1 0h6v6H5v2H3v2h4v2H1V6h2V4h2V2H1Z",
  "3": "M1 0h6v5H6v1h1v6H1v-2h4V7H3V5h2V2H1Z",
  "4": "M1 0h2v6h2V0h2v12H5V8H1Z",
  "5": "M1 0h6v2H3v2h4v8H1v-2h4V6H1Z",
  "6": "M1 0h6v2H3v2h4v8H1ZM3 6v4h2V6Z",
  "7": "M1 0h6v6H6v2H5v4H3V7h1V5h1V2H1Z",
  "8": "M1 0h6v12H1ZM3 2v3h2V2ZM3 7v3h2V7Z",
  "9": "M1 0h6v12H1v-2h4V8H1ZM3 2v4h2V2Z",
  ".": "M3 8h2v4H3Z",
  " ": "",
};

// Upright lettering for the built-in printer cells. These are our own
// vector outlines. Imported GDOS rasters take priority when available.
const letters: Record<string, string> = {
  ...numerals,
  A: "M1 3L3 0H5L7 3V12H5V8H3V12H1ZM3 6H5V3L4 2L3 3Z",
  B: "M1 0H6L7 1V5L6 6L7 7V11L6 12H1ZM3 2V5H5V2ZM3 7V10H5V7Z",
  C: "M2 0H6L7 1V4H5V2H3V10H5V8H7V11L6 12H2L1 11V1Z",
  D: "M1 0H5L7 2V10L5 12H1ZM3 2V10H4L5 9V3L4 2Z",
  E: "M1 0H7V2H3V5H6V7H3V10H7V12H1Z",
  F: "M1 0H7V2H3V5H6V7H3V12H1Z",
  G: "M2 0H6L7 1V4H5V2H3V10H5V7H4V5H7V11L6 12H2L1 11V1Z",
  H: "M1 0H3V5H5V0H7V12H5V7H3V12H1Z",
  I: "M1 0H7V2H5V10H7V12H1V10H3V2H1Z",
  J: "M2 0H7V11L6 12H2L1 11V8H3V10H5V2H2Z",
  K: "M1 0H3V5L5 0H7L5 6L7 12H5L3 7V12H1Z",
  L: "M1 0H3V10H7V12H1Z",
  M: "M0 0H2L4 5L6 0H8V12H6V5L4 9L2 5V12H0Z",
  N: "M1 0H3L5 6V0H7V12H5L3 6V12H1Z",
  O: numerals["0"],
  P: "M1 0H6L7 1V6L6 7H3V12H1ZM3 2V5H5V2Z",
  Q: "M2 0H6L7 1V10L8 12H6L5 11L4 12H2L1 11V1ZM3 2V10H4L3 8H5V2Z",
  R: "M1 0H6L7 1V6L5 7L7 12H5L3 7V12H1ZM3 2V5H5V2Z",
  S: "M2 0H6L7 1V3H5V2H3V5H6L7 6V11L6 12H2L1 11V9H3V10H5V7H2L1 6V1Z",
  T: "M1 0H7V2H5V12H3V2H1Z",
  U: "M1 0H3V10H5V0H7V11L6 12H2L1 11Z",
  V: "M1 0H3V7L4 10L5 7V0H7V7L5 12H3L1 7Z",
  W: "M0 0H2V9L4 5L6 9V0H8V10L6 12H5L4 9L3 12H2L0 10Z",
  X: "M1 0H3L4 4L5 0H7L5 6L7 12H5L4 8L3 12H1L3 6Z",
  Y: "M1 0H3L4 5L5 0H7L5 7V12H3V7Z",
  Z: "M1 0H7V2L3 10H7V12H1V10L5 2H1Z",
  a: "M2 3H6L7 4V12H2L1 11V7L2 6H5V5H2ZM3 8V10H5V8Z",
  b: "M1 0H3V3H6L7 4V11L6 12H1ZM3 5V10H5V5Z",
  c: "M2 3H6L7 4V6H5V5H3V10H5V9H7V11L6 12H2L1 11V4Z",
  d: "M5 0H7V12H2L1 11V4L2 3H5ZM3 5V10H5V5Z",
  e: "M2 3H6L7 4V8H3V10H7V11L6 12H2L1 11V4ZM3 5V6.5H5V5Z",
  f: "M4 0H7V2H5V4H7V6H5V12H3V6H1V4H3V1Z",
  g: "M2 3H7V13L6 14H1V12H5V11H2L1 10V4ZM3 5V9H5V5Z",
  h: "M1 0H3V3H6L7 4V12H5V5H3V12H1Z",
  i: "M3 0H5V2H3ZM2 3H5V10H6V12H2V10H3V5H2Z",
  j: "M4 0H6V2H4ZM3 3H6V13L5 14H1V12H4V5H3Z",
  k: "M1 0H3V7L5 3H7L5 7L7 12H5L3 8V12H1Z",
  l: "M2 0H5V10H6V12H2V10H3V2H2Z",
  m: "M0 3H3L4 4L5 3H7L8 4V12H6V5H5V10H3V5H2V12H0Z",
  n: "M1 3H6L7 4V12H5V5H3V12H1Z",
  o: "M2 3H6L7 4V11L6 12H2L1 11V4ZM3 5V10H5V5Z",
  p: "M1 3H6L7 4V11L6 12H3V14H1ZM3 5V10H5V5Z",
  q: "M2 3H7V14H5V12H2L1 11V4ZM3 5V10H5V5Z",
  r: "M1 3H3V4L4 3H7V6H5V5L3 6V12H1Z",
  s: "M2 3H7V5H3V6L7 8V11L6 12H1V10H5V9L1 7V4Z",
  t: "M3 1H5V3H7V5H5V10H7V12H4L3 11V5H1V3H3Z",
  u: "M1 3H3V10H5V3H7V12H2L1 11Z",
  v: "M1 3H3V8L4 10L5 8V3H7V8L5 12H3L1 8Z",
  w: "M0 3H2V9L4 6L6 9V3H8V10L6 12L4 10L2 12L0 10Z",
  x: "M1 3H3L4 6L5 3H7L5 7L7 12H5L4 9L3 12H1L3 7Z",
  y: "M1 3H3V9H5V3H7V13L6 14H1V12H5V11H2L1 10Z",
  z: "M1 3H7V5L3 10H7V12H1V10L5 5H1Z",
  "-": "M1 6H7V8H1Z",
  ",": "M3 10H5V13L2 14V13L3 12Z",
  "'": "M3 0H5V3L3 5Z",
  "!": "M3 0H5V8H3ZM3 10H5V12H3Z",
  "?": "M1 3V1L2 0H6L7 1V5L5 7V8H3V6L5 4V2H3V3ZM3 10H5V12H3Z",
  "+": "M3 3H5V6H8V8H5V11H3V8H0V6H3Z",
  "/": "M6 0H8L2 12H0Z",
};

/** Construct one cell per character. A fallback letter may use a local
 * Unicode font but can never move the rest of the line. */
export function PrinterRun({
  text,
  x = 0,
  top = 0,
  width,
  height,
  style = 0,
}: {
  text: string;
  x?: number;
  top?: number;
  width: number;
  height: number;
  style?: number;
}) {
  const id = "stipple-" + useId().replace(/[^a-zA-Z0-9-]/g, "");
  const bold = !!(style & 1),
    light = !!(style & 2),
    slant = !!(style & 4),
    underline = !!(style & 8),
    outline = !!(style & 16),
    box = !!(style & 64);
  const chars = Array.from(text);
  const length = chars.length * width;
  const sx = width / 8,
    sy = height / 12;
  const wet = height >= 20 ? 2 : 1;
  const surround = height === 5 ? 5 : 0;
  const outlinePad = outline ? (height === 12 ? 2 : 1) : 0;
  return (
    <g
      transform={`translate(${x} ${top})`}
      fill="currentColor"
      stroke="none"
      fillRule="evenodd"
    >
      {light && (
        <defs>
          <pattern id={id} patternUnits="userSpaceOnUse" width="2" height="2">
            <path d="M0 0H1V1H0ZM1 1H2V2H1Z" />
          </pattern>
        </defs>
      )}
      {box && (
        <rect
          x={-wet / 2 - surround}
          y={-4 * sy - surround * 0.5}
          width={length + 2 * wet + 2 * surround}
          height={18 * sy + surround * 0.8}
          fill="none"
          stroke="currentColor"
          strokeWidth={wet}
        />
      )}
      {underline && <rect y={13 * sy} width={length + 1} height={wet} />}
      <g
        transform={`scale(${sx} ${sy})${slant ? " translate(2 0) skewX(-26.565)" : ""}`}
        stroke={outline || bold ? "currentColor" : "none"}
        strokeWidth={outline ? 1.12 : 0.8}
        strokeLinejoin="round"
        fill={outline ? "none" : light ? `url(#${id})` : "currentColor"}
        shapeRendering={outline ? "geometricPrecision" : "crispEdges"}
      >
        {chars.map((ch, i) => {
          const d = letters[ch];
          if (d === undefined)
            return (
              <text
                key={i}
                x={i * 8}
                y={12}
                fontSize={15}
                fontFamily="monospace"
                textLength={8}
                lengthAdjust="spacingAndGlyphs"
              >
                {ch}
              </text>
            );
          if (!d) return null;
          return (
            <path
              key={i}
              transform={`translate(${8 * i + (bold ? 0.5 : 0) - outlinePad} 0) scale(${1 + outlinePad / 4} 1)`}
              d={d}
            />
          );
        })}
      </g>
    </g>
  );
}

export function chordSign(
  root: string,
  step: number,
  k: number,
  pen = k === 1 ? 1 : step === 20 ? 3 : 2,
) {
  const m = /^([a-gA-G])([♯♭])$/.exec(root);
  if (!m) return;
  const sharp = m[2] === "♯";
  // F:2476a..24794. A sharp takes three additional pen widths on
  // medium and high resolution devices. The sign itself follows the staff.
  const length = 8 * k + (sharp && pen > 1 ? 11 : 8) * pen;
  const large = step === 20,
    medium = step === 12;
  const width = large ? 21 : medium ? 14 : step === 2 ? 4 : 6;
  const height = large ? 65 : medium ? 40 : step === 2 ? 11 : 19;
  const x = 8 * k + (large ? 4 : medium ? 3 : 0);
  const top = 12 * k - 1 - (large ? 55 : medium ? 36 : step === 2 ? 9 : 16);
  // Draw the two transverse strokes as filled bars so they retain
  // their weight when the page is reduced to one bit.
  const path = sharp ? (
    <path d="M5 3h2v62H5zM14 0h2v62h-2zM0 20l21-6v8L0 28zM0 42l21-6v8L0 50z" />
  ) : (
    <path
      fillRule="evenodd"
      d="M0 0H2V23C9 18 14 22 13 28Q13 34 0 46ZM2 27V41Q8 34 7 29Q7 25 2 27Z"
    />
  );
  return {
    letter: m[1],
    length,
    shape: sharp ? (
      <g
        transform={`translate(${x} ${top}) scale(${width / 21} ${height / 65})`}
      >
        {path}
      </g>
    ) : (
      <g
        transform={`translate(${8 * k + (medium || large ? 3 : 1)} ${top - (medium ? 3 : 1)}) scale(${(large ? 13 : medium ? 9 : 5) / 13} ${(large ? 46 : medium ? 32 : step === 2 ? 9 : 14) / 46})`}
      >
        {path}
      </g>
    ),
  };
}

export function ChordTitle({
  chord,
  top,
  k,
  step,
  printer,
}: {
  chord: { root: string; above: string; below: string };
  top: number;
  k: number;
  step: number;
  printer: boolean;
}) {
  const { root, above, below } = chord;
  const letter = 8 * k;
  const titleWidth = Math.min(3, root.length) * letter;
  const quality = k === 1 ? 6 : 8;
  if (printer) {
    const sign = chordSign(root, step, k);
    const x = sign?.length ?? titleWidth;
    const h = k === 1 ? 5 : 12;
    return (
      <g
        fill="currentColor"
        stroke="none"
        transform={"translate(0 " + top + ")"}
      >
        <PrinterRun
          text={sign?.letter ?? root}
          width={letter}
          height={12 * k}
        />
        {sign?.shape}
        {above && (
          <PrinterRun
            text={above}
            x={x}
            top={k === 1 ? -3 : -4}
            width={quality}
            height={h}
          />
        )}
        {below && (
          <PrinterRun
            text={below}
            x={x}
            top={12 * k - h}
            width={quality}
            height={h}
          />
        )}
      </g>
    );
  }
  return (
    <g
      stroke="none"
      fill="currentColor"
      fontFamily="sans-serif"
      fontWeight={700}
      transform={`translate(0 ${top})`}
    >
      <text
        y={12 * k}
        fontSize={16 * k}
        textLength={titleWidth}
        lengthAdjust="spacingAndGlyphs"
      >
        {root}
      </text>
      {above && (
        <text
          x={titleWidth}
          y={k === 1 ? 2 : 8}
          fontSize={k === 1 ? 7 : 16}
          textLength={quality * above.length}
          lengthAdjust="spacingAndGlyphs"
        >
          {above}
        </text>
      )}
      {below && (
        <text
          x={titleWidth}
          y={12 * k}
          fontSize={k === 1 ? 7 : 16}
          textLength={quality * below.length}
          lengthAdjust="spacingAndGlyphs"
        >
          {below}
        </text>
      )}
    </g>
  );
}
