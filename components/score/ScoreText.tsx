import { markAnchor, type MarkGrid } from "@/lib/score/mark-layout";
import type { EngravedSymbol } from "@/lib/score/engraver";
import { ChordTitle, PrinterRun, chordSign } from "./PrinterLetters";
import type { ScoreCaption, CaptionFace } from "@/lib/score/typography";
import { PRINT_METRICS } from "@/lib/score/print-spacing";
import {
  printerGlyphs,
  printerFace,
  type PrinterGlyphOptions,
} from "@/lib/score/printer-font";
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
      data-missing-font={c.chordFonts ? undefined : c.missing}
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
      {c.chordFonts ? (
        <ScreenChord c={c} x={x} y={y} />
      ) : c.glyphs ? (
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
  const length = c.native.width;
  const line = grid.lineWidth ?? 0;
  // F:24894..24940. Margin anchors deliberately ignore the head offset.
  const first =
    c.chord || s.textPosition === 4
      ? a.x
      : s.textPosition === 1
        ? 0
        : s.textPosition === 2
          ? line - 2 * PRINT_METRICS[grid.dpi].pen - length
          : s.textPosition === 3
            ? Math.floor(line / 2) - Math.floor(length / 2)
            : a.x + Math.floor(a.unit / 2) - Math.floor(length / 2);
  const baseline = y + 12 * k;
  // Alternate light strokes on the device grid, including the
  // one-dot screen-tier phase shift.
  const phase =
    first +
    Math.round(top * a.scale + a.y) +
    baseline +
    (grid.dpi === 72 ? 1 : 0);
  const alignedOutline =
    !c.chord && s.textPosition !== 1 && s.textPosition !== 4;
  const pageX = (grid.systemX ?? 0) + first;
  const systemY =
    (grid.pageTop ?? 0) + Math.round(top * a.scale + a.y) + baseline;
  const glyphOptions: PrinterGlyphOptions = {
    pageX,
    systemY,
    stripAdvance: grid.stripAdvance,
    band: grid.band,
    alignedOutline,
  };
  return (
    <g
      role="img"
      aria-labelledby={titleId}
      onClick={onClick}
      color={color}
      fill="currentColor"
      transform={`translate(${first / a.scale} ${top + a.y / a.scale}) scale(${1 / a.scale})`}
    >
      <title id={titleId}>{c.text}</title>
      {c.chordFonts ? (
        <PrintedChord
          caption={c}
          grid={grid}
          top={y}
          k={k}
          pageX={pageX}
          systemY={(grid.pageTop ?? 0) + Math.round(top * a.scale + a.y)}
        />
      ) : c.chord ? (
        <ChordTitle chord={c.chord} top={y} k={k} step={a.step} printer />
      ) : (
        <PrinterTextRun
          text={c.text}
          face={c}
          grid={grid}
          y={baseline}
          effects={c.effects}
          phase={phase}
          glyphOptions={glyphOptions}
        />
      )}
    </g>
  );
}

function ScreenLetters({
  text,
  face,
  x,
  y,
}: {
  text: string;
  face: CaptionFace;
  x: number;
  y: number;
}) {
  if (!text) return null;
  return (
    <g
      fill="currentColor"
      data-font-slot={face.slot}
      data-missing-font={face.missing}
      transform={`translate(${x} ${y})`}
    >
      {face.glyphs ? (
        <g transform={`scale(${face.scale})`}>
          {face.glyphs.map((g, i) => (
            <path key={i} transform={`translate(${g.x} 0)`} d={g.path} />
          ))}
        </g>
      ) : (
        <text
          fontSize={face.size}
          fontFamily={face.family}
          fontWeight={face.weight}
          textLength={face.width}
          lengthAdjust="spacingAndGlyphs"
        >
          {text}
        </text>
      )}
    </g>
  );
}

function ScreenChord({ c, x, y }: { c: ScoreCaption; x: number; y: number }) {
  const chord = c.chord!,
    f = c.chordFonts!;
  const accidental = chord.root.match(/[♯♭]$/)?.[0];
  const width = f.root.width + (accidental ? f.root.size * 0.7 : 0);
  return (
    <g
      transform={`translate(${x} ${y}) scale(${c.scaleX} 1)`}
      role="img"
      aria-label={c.text}
    >
      <ScreenLetters
        text={accidental ? chord.root.slice(0, -1) : chord.root}
        face={f.root}
        x={0}
        y={0}
      />
      {accidental && (
        <text fill="currentColor" x={f.root.width} fontSize={f.root.size}>
          {accidental}
        </text>
      )}
      <ScreenLetters
        text={chord.above}
        face={f.above}
        x={width}
        y={-Math.max(f.above.size, f.root.size - f.above.size)}
      />
      <ScreenLetters text={chord.below} face={f.below} x={width} y={0} />
    </g>
  );
}

function PrintedChord({
  caption: c,
  grid,
  top,
  k,
  pageX,
  systemY,
}: {
  caption: ScoreCaption;
  grid: MarkGrid;
  top: number;
  k: number;
  pageX: number;
  systemY: number;
}) {
  const chord = c.chord!,
    f = c.chordFonts!;
  const pen = PRINT_METRICS[grid.dpi].pen;
  const sign = chordSign(chord.root, grid.step, k, pen);
  const x = f.root.native.width;
  const extra = sign ? sign.length - 8 * k : 0;
  const baseline = top + 12 * k;
  const cellHeight = (face: CaptionFace) => {
    const n = face.native;
    if (face.face) {
      const v = printerFace(face.face, n.scale);
      return v.top + v.bottom + v.baseline;
    }
    return n.scale * (face.slot === 1 ? 16 : face.slot === 2 ? 8 : 6);
  };
  const above = cellHeight(f.above);
  const run = (text: string, face: CaptionFace, rx: number, ry: number) => (
    <PrinterTextRun
      text={text}
      face={face}
      x={rx}
      y={ry}
      grid={grid}
      glyphOptions={{
        pageX: pageX + rx,
        systemY: systemY + ry,
        stripAdvance: grid.stripAdvance,
        band: grid.band,
      }}
    />
  );
  return (
    <>
      {run(sign?.letter ?? chord.root, f.root, 0, baseline)}
      {sign && <g transform={`translate(${x - 8 * k} ${top})`}>{sign.shape}</g>}
      {run(
        chord.above,
        f.above,
        x + extra,
        baseline - Math.max(above, cellHeight(f.root) - above),
      )}
      {run(chord.below, f.below, x + extra, baseline)}
    </>
  );
}

function PrinterTextRun({
  text,
  face,
  grid,
  x = 0,
  y,
  effects = 0,
  phase = 0,
  glyphOptions,
}: {
  text: string;
  face: CaptionFace;
  grid: MarkGrid;
  x?: number;
  y: number;
  effects?: number;
  phase?: number;
  glyphOptions?: PrinterGlyphOptions;
}) {
  if (!text) return null;
  const n = face.native;
  const reduced = face.face && n.scale < 1;
  const path =
    face.face &&
    (effects || n.scale !== 1) &&
    (!reduced || grid.legacyFontReduction || effects)
      ? printerGlyphs(
          face.face,
          text,
          n.scale,
          effects,
          PRINT_METRICS[grid.dpi].pen,
          phase,
          !!grid.legacyFontReduction,
          glyphOptions,
        )
      : undefined;
  return (
    <g
      transform={`translate(${x} ${y})`}
      data-font-slot={face.slot}
      data-missing-font={face.missing}
      data-reduced-font={reduced ? "available" : undefined}
    >
      {path !== undefined ? (
        <path d={path} />
      ) : face.glyphs ? (
        <g transform={`translate(0 ${-n.scale}) scale(${n.scale})`}>
          {face.glyphs.map((g, i) =>
            g.path ? (
              <path key={i} transform={`translate(${g.x} 0)`} d={g.path} />
            ) : null,
          )}
        </g>
      ) : (
        <PrinterRun
          text={text}
          width={n.cell}
          height={n.height}
          top={-n.height}
          style={effects}
        />
      )}
    </g>
  );
}
