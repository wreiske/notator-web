import { spanInk, tieStrokes } from "@/lib/score/spans";

export function NoteTie({
  x1,
  x2,
  y,
  side,
  step,
  color,
  lowResolution,
}: {
  x1: number;
  x2: number;
  y: number;
  side: 1 | -1;
  step: number;
  color: string;
  lowResolution: boolean;
}) {
  if (x2 <= x1) return null;
  if (!step) {
    const dy = 4.5 * side;
    const depth = side * Math.min(18, 9 + (x2 - x1) / 10);
    return (
      <path
        data-tie={side}
        d={`M${x1} ${y + dy} Q${(x1 + x2) / 2} ${y + 2 * depth - dy} ${x2} ${y + dy}`}
        pointerEvents="none"
        fill="none"
        stroke={color}
        strokeWidth={1.3}
      />
    );
  }
  const dot = 9 / step;
  const width = Math.round((x2 - x1) / dot);
  const paths = tieStrokes(width, step, side, lowResolution);
  // A low-resolution tie can rise much farther than a miniature
  // staff. Use the stroke bounds so long ties keep their apex.
  const reach = lowResolution
    ? step / 2 + Math.ceil(Math.sqrt(width))
    : 3 * step;
  const d = spanInk(
    { paths, solid: undefined },
    { left: 0, right: width, top: -reach, bottom: reach },
  );
  return (
    <path
      data-tie={side}
      d={d || undefined}
      transform={`translate(${x1} ${y}) scale(${dot})`}
      pointerEvents="none"
      fill={color}
      shapeRendering="crispEdges"
    />
  );
}
