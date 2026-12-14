import {
  beamLevelForDuration,
  type EngravedItem,
  type EngravedBeamGroup,
} from "@/lib/score/engraver";
import { numerals } from "./PrinterLetters";
import { printerTiles } from "@/lib/score/img";
import type { PrintSurface } from "@/lib/score/print-spacing";

interface Label {
  count: number;
  color: string;
  step: number;
  lowResolution: boolean;
}

function Figure({
  count,
  color,
  step,
  lowResolution,
  x,
  y,
}: Label & { x: number; y: number }) {
  if (!step)
    return (
      <text
        x={x}
        y={y + 3.5}
        textAnchor="middle"
        fontSize={10}
        fontWeight="700"
        fontStyle="italic"
        fill={color}
      >
        {count}
      </text>
    );
  const numbers = String(count);
  const pixel = 9 / step;
  const width = lowResolution ? 5 : 8;
  return (
    <g
      transform={`translate(${x - (width * numbers.length * pixel) / 2} ${y - (lowResolution ? 2 : 5) * pixel}) scale(${(pixel * width) / 8} ${pixel * (lowResolution ? 5 / 12 : 1)})`}
      fill={color}
      fillRule="evenodd"
      shapeRendering="crispEdges"
    >
      {Array.from(numbers, (digit, i) => (
        <path key={i} d={numerals[digit]} transform={`translate(${i * 8} 0)`} />
      ))}
    </g>
  );
}

// On a common beam the number follows the beam slope. Anchor a down
// number between the heads and an up number between the stems.
export function BeamNumber({
  x,
  y,
  dir,
  ...label
}: Label & { x: number; y: number; dir: 1 | -1 }) {
  const pixel = label.step ? 9 / label.step : 1;
  const offset = label.step
    ? (dir === 1
        ? label.lowResolution
          ? 4
          : 10
        : label.lowResolution
          ? 1
          : 5) * pixel
    : 9;
  return (
    <g data-tuplet={label.count} pointerEvents="none">
      <Figure {...label} x={x} y={y - dir * (4.5 + offset)} />
    </g>
  );
}

// Use the outside head or stem in the whole group for clearance, in
// half-spaces from the bottom line. A rest has no projecting stem.
export function bracketLevel(
  items: EngravedItem[],
  beams: EngravedBeamGroup[],
  dir: 1 | -1,
) {
  let outside = dir > 0 ? 8 : 0;
  for (const item of items) {
    if (item.kind !== "chord" || !item.notes.length) continue;
    const head = item.notes[dir > 0 ? item.notes.length - 1 : 0];
    let value = head.staffPos;
    if (
      !item.hideStem &&
      item.stemDir === dir &&
      item.durationType !== "whole"
    ) {
      const beam = beams[item.beamGroupId];
      if (beam)
        value =
          dir > 0
            ? Math.max(beam.startStaffPos, beam.endStaffPos)
            : Math.min(beam.startStaffPos, beam.endStaffPos);
      else
        value +=
          dir *
          (7 + Math.max(0, beamLevelForDuration(item.durationType) - 1) * 2);
    }
    if (dir * (value - outside) > 0) outside = value;
  }
  return outside + 4 * dir;
}

type BracketProps = Label & {
  left: number;
  right: number;
  top: number;
  dir: 1 | -1;
  items: EngravedItem[];
  beams: EngravedBeamGroup[];
};

/** F:219d8 skips the initializer for the first note past the print
 * limit. F:21a16 reuses a temporary word which can vary between strips.
 * Keep an automatic setting and let a reader match an existing print. */
export function PrintedEndBracket({
  page,
  origin,
  originY,
  scale,
  clipId,
  overflow,
  ...props
}: BracketProps & {
  page: PrintSurface;
  origin: number;
  originY: number;
  scale: number;
  clipId: string;
  overflow?: number;
}) {
  const last = props.items.at(-1);
  if (!page.dpi || overflow !== 1 || last?.kind !== "chord") {
    return <TupletBracket {...props} />;
  }
  const { advance, band, columns, rows } = printerTiles({
    ...page,
    dpi: page.dpi,
  });
  const start = Math.max(
    0,
    Math.floor((origin + scale * props.left) / advance),
  );
  const stop = Math.min(
    columns,
    Math.floor((origin + scale * props.right + 1) / advance) + 1,
  );
  const sides = new Map<1 | -1, number[]>();
  for (let i = 0; i < columns * rows; i++) {
    if (i % columns < start || i % columns >= stop) continue;
    const dir = page.legacyBracketStrips?.[i] || last.stemDir;
    if (!sides.has(dir)) sides.set(dir, []);
    sides.get(dir)!.push(i);
  }
  return (
    <g data-bracket-auto={last.stemDir}>
      {Array.from(sides, ([dir, strips]) => {
        const id = `${clipId}-${dir}`;
        const bracket = (
          <TupletBracket
            key={dir}
            {...props}
            dir={dir}
            items={[...props.items.slice(0, -1), { ...last, stemDir: dir }]}
          />
        );
        if (sides.size === 1) return bracket;
        return (
          <g key={dir}>
            <defs>
              <clipPath id={id}>
                {strips.map((i) => (
                  <rect
                    key={i}
                    x={((i % columns) * advance - origin) / scale}
                    width={advance / scale}
                    y={(Math.floor(i / columns) * band - originY) / scale}
                    height={band / scale}
                  />
                ))}
              </clipPath>
            </defs>
            <g clipPath={`url(#${id})`}>{bracket}</g>
          </g>
        );
      })}
    </g>
  );
}

export function TupletBracket({
  left,
  right,
  top,
  dir,
  items,
  beams,
  ...label
}: BracketProps) {
  const pixel = label.step ? 9 / label.step : 1;
  const x = label.step
    ? left + Math.floor((right - left) / pixel / 2 + 1e-6) * pixel
    : (left + right) / 2;
  const y = top + (8 - bracketLevel(items, beams, dir)) * 4.5;
  const hook = dir * 9;
  const gap =
    (label.step ? (label.lowResolution ? 4 : 6) : 6) *
    pixel *
    (label.count >= 10 ? 1.6 : 1);
  const inset = Math.min((right - left) / 2, gap);
  const offset = label.step ? pixel / 2 : 0;
  return (
    <g data-tuplet={label.count} pointerEvents="none">
      <path
        d={`M${left + offset} ${y + hook + offset}V${y + offset}H${x - inset} M${x + inset} ${y + offset}H${right + offset}V${y + hook + offset}`}
        fill="none"
        stroke={label.color}
        strokeWidth={pixel}
        strokeLinecap="square"
        shapeRendering={label.step ? "crispEdges" : undefined}
      />
      <Figure {...label} x={x} y={y} />
    </g>
  );
}
