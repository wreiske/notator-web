import { markAnchor, type MarkGrid } from "@/lib/score/mark-layout";
import type { EngravedSymbol } from "@/lib/score/engraver";
import { ChordTitle, PrinterRun } from "./PrinterLetters";
import type { ScoreCaption } from "@/lib/score/typography";
import { useId, type MouseEvent } from "react";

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
  const style = c.effects ?? 0;
  const outline = !!(style & 16);
  const bold = !!(style & 1);
  const italic = !!(style & 4);
  return (
    <g
      data-font-slot={c.slot}
      onClick={onClick}
      color={color}
      opacity={style & 2 ? 0.64 : 1}
    >
      {style & 64 ? (
        <rect
          x={x - 2}
          y={y - c.size}
          width={c.width + 4}
          height={c.size * 1.3}
          rx={1.5}
          stroke={color}
          fill="none"
        />
      ) : null}
      {c.glyphs ? (
        <g role="img" aria-label={c.text} transform={`translate(${x} ${y})`}>
          <title>{c.text}</title>
          <g
            transform={`scale(${c.scaleX} ${c.scale})${italic ? " skewX(-15)" : ""}`}
            stroke={outline || bold ? color : "none"}
            strokeWidth={0.8}
            fill={outline ? "none" : color}
          >
            {c.glyphs.map((g, i) =>
              g.path ? (
                <path key={i} transform={`translate(${g.x} 0)`} d={g.path} />
              ) : null,
            )}
          </g>
          {style & 8 ? <path stroke={color} d={`M0 2H${c.width}`} /> : null}
        </g>
      ) : (
        <text
          x={x}
          y={y}
          fill={outline ? "none" : color}
          stroke={outline ? color : "none"}
          strokeWidth={outline ? 0.7 : undefined}
          fontSize={c.size}
          fontFamily={c.family}
          fontWeight={bold ? 700 : c.weight}
          fontStyle={italic ? "italic" : undefined}
          textDecoration={style & 8 ? "underline" : undefined}
          xmlSpace="preserve"
          textLength={c.width}
          lengthAdjust="spacingAndGlyphs"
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
      )}
    </g>
  );
}

/** Native IMG sheets honor the exact coordinates. The screen view's
 * collision avoidance must never pull a syllable off its assigned note. */
export function PrintedText({
  caption: c,
  sym: s,
  x,
  top,
  grid,
  color,
  onClick,
}: {
  caption: ScoreCaption;
  sym: EngravedSymbol;
  x: number;
  top: number;
  grid: MarkGrid;
  color: string;
  onClick: (ev: MouseEvent) => void;
}) {
  const titleId = useId();
  const a = markAnchor(s, x, grid);
  const k = grid.dpi === 72 ? 1 : 2;
  const y = grid.dpi === 72 ? 3 : grid.dpi === 180 ? 5 : 19;
  const small = (s.value & 128) !== 0;
  const height = small ? 5 : k * 12;
  const width = small ? 6 : 8 * k;
  const length = Array.from(c.text).length * width;
  const first = Math.floor((a.unit - length) / 2);
  const baseline = y + 12 * k;
  return (
    <g
      role="img"
      aria-labelledby={titleId}
      data-font-slot={c.slot}
      onClick={onClick}
      color={color}
      fill="currentColor"
      transform={`translate(${a.x / a.scale} ${top + a.y / a.scale}) scale(${1 / a.scale})`}
    >
      <title id={titleId}>{c.text}</title>
      {c.glyphs && c.native ? (
        <g
          transform={`translate(${c.chord ? 0 : Math.floor((a.unit - c.native.width) / 2)} ${baseline}) scale(${c.native.scale})`}
        >
          {c.glyphs.map((g, i) =>
            g.path ? (
              <path key={i} transform={`translate(${g.x} 0)`} d={g.path} />
            ) : null,
          )}
        </g>
      ) : c.chord ? (
        <ChordTitle chord={c.chord} top={y} k={k} step={a.step} printer />
      ) : (
        <PrinterRun
          text={c.text}
          x={first}
          top={baseline - height}
          width={width}
          height={height}
          style={s.value}
        />
      )}
    </g>
  );
}
