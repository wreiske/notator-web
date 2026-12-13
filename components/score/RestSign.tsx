import { beamLevelForDuration, type EngravedRest } from "@/lib/score/engraver";

// Distances are measured in dots from the optical center of the note
// column. The small staves have their own side bearings and flag spacing.
interface RestMetrics {
  block: [
    left: number,
    width: number,
    height: number,
    centeredLeft: number,
    ledger: number,
  ];
  quarter: [left: number, top: number, width: number, height: number];
  flags: [
    top: number,
    inset: number,
    width: number,
    radius: number,
    line: number,
  ];
  offsets: number[];
}
const metrics: Record<number, RestMetrics> = {
  20: {
    block: [-10, 26, 10, -29, 38],
    quarter: [-5, 13, 18, 58],
    flags: [2, 2, 26, 5.5, 2],
    offsets: [-12, -12, -12, -16],
  },
  12: {
    block: [-6, 18, 7, -18, 30],
    quarter: [-6, 6, 13, 37],
    flags: [2, 2, 17, 3.8, 1.8],
    offsets: [-7, -7, -7, 0],
  },
  6: {
    block: [-1, 7, 3, -7, 13],
    quarter: [-1, 3, 5, 18],
    flags: [1, 1, 8, 2, 1],
    offsets: [0, -2, -3, -5],
  },
  4: {
    block: [0, 5, 2, -4, 9],
    quarter: [-2, 2, 4, 13],
    flags: [1, 1, 5, 1.3, 1],
    offsets: [-2, -4, -3, -3],
  },
  2: {
    block: [1, 3, 1, 0, 5],
    quarter: [-1, 1, 3, 7],
    flags: [1, 0, 3, 0.8, 0.7],
    offsets: [-3, -2, -3, -3],
  },
  9: {
    block: [-5, 10, 4.5, -5, 16],
    quarter: [-4, 4, 9, 28],
    flags: [1.5, 1, 12, 2.5, 1.2],
    offsets: [-6, -8, -10, -12],
  },
};
export function RestSign({
  rest,
  x,
  top,
  step,
  color,
}: {
  rest: EngravedRest;
  x: number;
  top: number;
  step: number;
  color: string;
}) {
  const s = step || 9;
  const spec = metrics[s] ?? metrics[9];
  const shift = rest.staffPosOffset ?? 0;
  const whole = rest.durationType === "whole" || rest.wholeBar;
  const anchor = (whole ? 1 : 2) * s;
  // A bar rest hangs from the fourth line. Its position has already
  // been centered between the initial column and the closing rule.
  const [offset, w, h, centered, ledger] = spec.block;
  const left = rest.wholeBar ? centered : offset;
  const line = anchor - (shift * s) / 2;
  const outside = line < 0 || line > 4 * s;
  const [qx, qy, qw, qh] = spec.quarter;
  const n = Math.min(4, Math.max(1, beamLevelForDuration(rest.durationType)));
  const [up, inset, width, r, lineWidth] = spec.flags;
  const base = spec.offsets[n - 1];
  const firstY = up + (n < 3 ? s : 0);
  const flagX = base + ((n - 1) * s) / 2;
  const flagY = firstY + (n - 1) * s;
  const foot =
    flagY + (s === 20 ? (n < 3 ? 32 : 36) : 2 * s - up + (s <= 6 ? 1 : 0));
  const right = flagX + width - lineWidth / 2;
  return (
    <g
      data-rest={rest.wholeBar ? "bar" : rest.durationType}
      transform={`translate(${x} ${top - 4.5 * shift}) scale(${9 / s})`}
      fill={color}
    >
      {whole || rest.durationType === "half" ? (
        <>
          <rect
            x={left}
            y={anchor - (whole ? 0 : h)}
            width={w}
            height={h + (whole && s !== 12 ? 1 : 0)}
          />
          {outside && (
            <rect
              x={left - (ledger - w) / 2}
              y={anchor}
              width={ledger}
              height={1}
            />
          )}
        </>
      ) : rest.durationType === "quarter" ? (
        <path
          transform={`translate(${qx} ${qy}) scale(${qw / 18} ${qh / 58})`}
          stroke={s <= 6 ? color : undefined}
          strokeWidth={1.2}
          d="M1 0L18 17L7 28L18 44C4 35 5 47 16 57L15 58C-5 46 -2 32 12 37L1 24C10 15 7 10 0 1Z"
        />
      ) : (
        <g>
          {Array.from({ length: n }, (_, i) => (
            <g
              key={i}
              transform={`translate(${flagX - (i * s) / 2} ${firstY + i * s})`}
            >
              <circle cx={r} cy={r} r={r} />
              <path
                d={`M${r} ${r} Q${width / 2} ${r * 2.8} ${width - inset} ${r * 0.45}`}
                stroke={color}
                fill="none"
                strokeWidth={lineWidth * 0.85}
              />
            </g>
          ))}
          <line
            x1={right}
            y1={firstY}
            x2={right - (foot - firstY) * 0.5}
            y2={foot}
            stroke={color}
            strokeWidth={lineWidth}
          />
        </g>
      )}
      {Array.from({ length: rest.dots ?? Number(rest.dotted) }, (_, i) => (
        <circle key={i} cx={s * (1 + (i * 2) / 3)} cy={s * 1.65} r={s * 0.18} />
      ))}
    </g>
  );
}
