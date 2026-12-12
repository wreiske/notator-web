import type { ScoreCaption } from "@/lib/score/typography";
import type { MouseEvent } from "react";

export function ScoreText({
  caption: c,
  left,
  top,
  bottom,
  color,
  onClick,
}: {
  caption: ScoreCaption;
  left: number;
  top: number;
  bottom: number;
  color: string;
  onClick: (ev: MouseEvent) => void;
}) {
  const x = left + c.x,
    y = (c.lower ? bottom : top) + c.y;
  if (c.glyphs) {
    return (
      <g
        data-font-slot={c.slot}
        role="img"
        aria-label={c.text}
        transform={`translate(${x} ${y}) scale(${c.scaleX} ${c.scale})`}
        onClick={onClick}
        fill={color}
      >
        <title>{c.text}</title>
        {c.glyphs.map((g, i) =>
          g.path ? (
            <path key={i} transform={`translate(${g.x} 0)`} d={g.path} />
          ) : null,
        )}
      </g>
    );
  }
  return (
    <text
      data-font-slot={c.slot}
      x={x}
      y={y}
      fill={color}
      fontSize={c.size}
      fontFamily={c.family}
      fontWeight={c.weight}
      xmlSpace="preserve"
      textLength={c.width}
      lengthAdjust="spacingAndGlyphs"
      onClick={onClick}
    >
      {c.chord ? (
        <>
          <tspan>{c.chord.root}</tspan>
          {c.chord.above && (
            <tspan dy={-c.size * 0.45} fontSize={c.size * 0.68}>
              {c.chord.above}
            </tspan>
          )}
          {c.chord.below && (
            <tspan
              dx={-c.chord.above.length * c.size * 0.36}
              dy={c.size * (c.chord.above ? 0.51 : 0.06)}
              fontSize={c.size * 0.68}
            >
              {c.chord.below}
            </tspan>
          )}
        </>
      ) : (
        c.text
      )}
    </text>
  );
}
