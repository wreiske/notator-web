import { CLEFS } from "@/lib/score/notation";

// Staff spaces and device pixels are independent. Give each size its own
// bearings, especially for octave signs beside the scroll of a G clef.
type Box = [x: number, y: number, width: number, height: number];
interface Size {
  G: Box;
  F: Box;
  C: Box;
  above: Box;
  below: Box;
}
const slots: Record<number, Size> = {
  20: {
    G: [16, -26, 51, 134],
    F: [17, 0, 59, 68],
    C: [12, -20, 42, 80],
    above: [21, -34, 14, 22],
    below: [8, 86, 14, 22],
  },
  12: {
    G: [11, -19, 33, 85],
    F: [13, 0, 39, 42],
    C: [12, -12, 28, 48],
    above: [14, -21, 9, 14],
    below: [6, 51, 8, 14],
  },
  6: {
    G: [6, -9, 17, 43],
    F: [5, 0, 19, 21],
    C: [2, -6, 15, 24],
    above: [10, -10, 4, 7],
    below: [2, 26, 4, 7],
  },
  4: {
    G: [2, -5, 13, 29],
    F: [3, 0, 13, 16],
    C: [2, -4, 8, 16],
    above: [6, -5, 4, 5],
    below: [3, 19, 4, 5],
  },
  2: {
    G: [1, -2, 5, 14],
    F: [1, 0, 6, 7],
    C: [1, -2, 4, 8],
    above: [2, -4, 3, 4],
    below: [0, 9, 4, 4],
  },
  9: {
    G: [2.5, -12, 23, 61],
    F: [1, 0, 26, 31],
    C: [3, -9, 19, 36],
    above: [3, -15, 6, 10],
    below: [-1, 39, 6, 10],
  },
};

function frame([x, y, w, h]: Box, width: number, height: number, offsetY = 0) {
  return `translate(${x} ${y + offsetY}) scale(${w / width} ${h / height})`;
}

function TrebleGlyph() {
  return (
    <>
      <path d="M30 0 C18 8 18 22 21 40 L32 117 C35 137 11 134 14 121 L10 121 C10 139 38 138 34 116 L23 39 C21 23 23 17 32 11 C43 35 9 43 2 68 C-7 98 20 116 41 102 C59 90 51 65 33 66 C12 66 4 90 23 95 L23 94 C9 88 18 72 31 74 C48 76 47 105 28 105 C9 105 2 85 13 66 C24 48 47 34 30 0Z" />
      <circle cx="16" cy="123" r="8" />
    </>
  );
}

// Use the engraved shape on the player controls too. A supplementary
// music character can be missing or load a fallback font during layout.
export function ScoreIcon() {
  return (
    <svg aria-hidden="true" width=".72em" height="1.4em" viewBox="-4 -4 59 142"
      className="inline-block align-middle" fill="currentColor" stroke="currentColor"
      strokeWidth="4" strokeLinejoin="round">
      <TrebleGlyph />
    </svg>
  );
}

export function ClefSign({
  clef,
  x,
  top,
  step,
  dpi,
  color,
}: {
  clef: number;
  x: number;
  top: number;
  step: number;
  dpi?: number;
  color: string;
}) {
  const s = step || 9,
    size = slots[s] ?? slots[9];
  const { family, octave, bottom } = CLEFS[clef & 7];
  // On the low-resolution driver the lower octave sits closer to
  // the margin. Keep the whole figure visible at the largest size.
  let oct = octave === 1 ? size.above : size.below;
  if (octave === -1 && dpi === 72 && (s === 20 || s === 4)) {
    oct = [0, oct[1], s === 20 ? 11 : 4, oct[3]];
  }
  if (octave === -1 && s === 6 && dpi !== 72 && family === "F") {
    oct = [6, oct[1], oct[2], oct[3]];
  }
  const extra = s === 4 ? 0.65 : 0;
  const edge = extra ? color : undefined;
  return (
    <g
      transform={`translate(${x} ${top}) scale(${9 / s})`}
      fill={color}
      strokeWidth={extra}
      stroke={edge}
      strokeLinejoin="round"
    >
      {family === "G" ? (
        <g transform={frame(size.G, 51, 134)}>
          <TrebleGlyph />
        </g>
      ) : family === "F" ? (
        <g transform={frame(size.F, 59, 68)}>
          <path d="M0 67C30 60 38 37 35 20C32 0 9 -4 5 17L2 18C2 10 9 0 22 0C37 0 48 10 48 25C48 47 22 63 0 68Z" />
          <circle cx="12" cy="19" r="8.5" />
          <circle cx="56" cy="10" r="3" />
          <circle cx="56" cy="30" r="3" />
        </g>
      ) : (
        <g transform={frame(size.C, 42, 80, s * (3 + bottom / 2))}>
          <rect width="4.5" height="80" />
          <rect x="7" width="2" height="80" />
          {[1, -1].map((dir) => (
            <g key={dir} transform={`translate(0 40) scale(1 ${dir})`}>
              <path d="M9 0 Q16 -4 18 -17 Q21 -1 28 -2 C38 -3 38 -38 25 -38 Q19 -38 18 -33 L15 -33 Q17 -40 25 -40 C47 -40 49 -2 27 0 Q21 0 18 -10V0Z" />
              <circle cx="16.5" cy="-32.5" r="5.5" />
            </g>
          ))}
        </g>
      )}
      {octave !== 0 && (
        <g transform={frame(oct, 14, 22)}>
          <path
            fillRule="evenodd"
            d="M6 10C-2 6 3 0 9 0C16 0 16 6 9 10C17 15 11 22 5 22C-2 22 -2 14 6 10ZM8 9C14 7 13 2 9 2C5 2 2 5 8 9ZM7 12C1 14 0 20 5 20C10 20 12 16 7 12Z"
          />
        </g>
      )}
    </g>
  );
}
