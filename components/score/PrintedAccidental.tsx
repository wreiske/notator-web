import type { AccidentalKind } from "@/lib/score/engraver";

// Printer dots, relative to the first stem at the written pitch. A small
// staff uses its own line weights and shoulders rather than a scaled font.
const sizes = {
  20: {
    pen: 2,
    sharp: [9, -28, 32, -33, 29, -5, 16, -12, -18, 8, 21],
    natural: [11, -29, 17, -18, 28, -13, -18, 8, 21],
    flat: [13, -34, 11, 12],
    cross: [-3, -8, 16],
  },
  12: {
    pen: 1,
    sharp: [7, -17, 20, -20, 18, -3, 11, -6, -11, 5, 13],
    natural: [7, -19, 12, -11, 18, -7, -11, 5, 14],
    flat: [9, -23, 8, 9],
    cross: [-3, -5, 11],
  },
  6: {
    pen: 1,
    sharp: [3, -7, 9, -8, 7, -1, 5, -3, -6, 3, 7],
    natural: [4, -8, 6, -5, 9, -3, -5, 3, 7],
    flat: [5, -9, 5, 4],
    cross: [-2, -3, 7],
  },
  4: {
    pen: 1,
    sharp: [2, -4, 6, -5, 4, -1, 4, -2, -4, 2, 4],
    natural: [2, -6, 4, -3, 6, -2, -3, 2, 4],
    flat: [4, -7, 4, 3],
    cross: [-1, -1, 3],
  },
  2: {
    pen: 1,
    sharp: [1, -2, 3, -3, 2, 0, 2, -2, -2, 1, 3],
    natural: [1, -3, 2, -2, 3, -1, -2, 1, 3],
    flat: [2, -4, 2, 1],
    cross: [0, -1, 2],
  },
} as const;

export function PrintedAccidental({
  kind,
  x,
  y,
  step,
  color,
}: {
  kind: NonNullable<AccidentalKind>;
  x: number;
  y: number;
  step: number;
  color: string;
}) {
  const spec = sizes[step as keyof typeof sizes] ?? sizes[12];
  const { pen } = spec;
  let shape;
  if (kind === "sharp" || kind === "natural") {
    const [space, top, bottom, top2, bottom2] =
      kind === "sharp" ? spec.sharp : spec.natural;
    const [left, right, a, b, weight, dy] =
      kind === "sharp"
        ? spec.sharp.slice(5)
        : [0, space + pen, ...spec.natural.slice(5)];
    const cross = (delta: number) =>
      `M${left} ${a + delta}L${right} ${b + delta}v${weight}L${left} ${a + delta + weight}Z`;
    shape = (
      <>
        <rect y={top} width={pen} height={bottom - top} />
        <rect x={space} y={top2} width={pen} height={bottom2 - top2} />
        <path d={cross(0) + cross(dy)} />
      </>
    );
  } else if (kind === "doubleSharp") {
    const [dx, dy, size] = spec.cross;
    shape = (
      <path
        transform={`translate(${dx} ${dy}) scale(${size / 16})`}
        d="M0 0H6V3L8 6L10 3V0H16V6H13L10 8L13 10H16V16H10V13L8 10L6 13V16H0V10H3L6 8L3 6H0Z"
      />
    );
  } else {
    const [width, top, bottom, spacing] = spec.flat;
    const bowl = `M0 -2 Q1 -13 8 -13 C19 -13 14 -1 0 11 V8 C9 0 10 -8 5 -7 Q2 -7 0 -2Z`;
    shape = (
      kind === "doubleFlat"
        ? [step === 12 ? -5 : -spacing, step === 12 ? 4 : 0]
        : [0]
    ).map((dx) => (
      <g key={dx} transform={`translate(${dx} 0)`}>
        <rect y={top} width={pen} height={bottom - top} />
        <path
          transform={`scale(${width / 14} ${(bottom - top) / 45})`}
          d={bowl}
        />
      </g>
    ));
  }
  return (
    <g
      transform={`translate(${x} ${y}) scale(${9 / step})`}
      shapeRendering="crispEdges"
      data-accidental={kind}
      fill={color}
    >
      {shape}
    </g>
  );
}
