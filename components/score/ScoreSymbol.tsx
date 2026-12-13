import { musicGlyph } from "./MusicGlyph";
import { markRect, type MarkGrid } from "@/lib/score/mark-layout";
import { useId } from "react";
import { spanInk, spanStrokes } from "@/lib/score/spans";
import { printerStrip } from "@/lib/score/img";
import type { MouseEvent, ReactNode } from "react";
import type { EngravedSymbol, EngravedTrackScore } from "@/lib/score/engraver";
import { placeSigns } from "@/lib/score/articulation";
import { emptyGrid, setFret, stringName, strings } from "@/lib/score/guitar";
import { chordFields, LINES, MARKINGS } from "@/lib/score/symbols";

const step = 4.5;
const staff = 8 * step;
const dot = (x: number, y: number, r = 1.7) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);
function tempo(value: number, kind: number) {
  return (
    <g>
      <ellipse
        rx={5}
        ry={3.5}
        transform="rotate(-20)"
        fill={kind & 2 ? "none" : "currentColor"}
      />
      <path d="M4 -1V-19" />
      {kind >= 4 && (
        <path
          d="M4 -20 C5 -13 15 -12 10 -4 C11 -11 5 -10 4 -14Z"
          fill="currentColor"
        />
      )}
      {kind % 2 !== 0 && dot(9, 0, 1.4)}
      <text
        x={14}
        y={4}
        fontSize={14}
        fontFamily="serif"
        fontWeight={600}
        fill="currentColor"
        stroke="none"
      >
        = {value}
      </text>
    </g>
  );
}

// The nut and five frets are six units apart. Keep coordinate conversion
// local to the grid so a zoomed score and a scaled page hit the same slot.
type FretEdit = (next: number[]) => void;
function guitar(s: EngravedSymbol, onFret?: FretEdit) {
  const grid = s.fingering ?? emptyGrid;
  const { root, above, below } = chordFields(s.text, s.value, s.chordRoot);
  const rootWidth = Math.min(25, 8 * root.length);
  const quality = Math.min(28, Math.max(above.length, below.length) * 5);
  const start = -(rootWidth + quality) / 2;
  const edit = (event: MouseEvent<SVGRectElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix || !onFret) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const string = Math.floor((p.x + 18) / 6);
    const fret = p.y < -15 ? 0 : 1 + Math.floor((p.y + 15) / 6);
    if (string < 0 || string >= 6 || fret > 5) return;
    event.stopPropagation();
    onFret(setFret(grid, string, fret));
  };
  return (
    <g strokeWidth={0.8}>
      <g fontFamily="sans-serif" stroke="none" fill="currentColor">
        <text x={start} y={-27} fontSize={12} fontWeight="bold" textLength={rootWidth} lengthAdjust="spacingAndGlyphs">{root}</text>
        {above && <text x={start+rootWidth} y={-33} fontSize={8} textLength={Math.min(28,above.length*5)} lengthAdjust="spacingAndGlyphs">{above}</text>}
        {below && <text x={start+rootWidth} y={-25} fontSize={8} textLength={Math.min(28,below.length*5)} lengthAdjust="spacingAndGlyphs">{below}</text>}
      </g>
      {grid.map((v,i) => (
        <g key={i} transform={`translate(${i*6-15} 0)`} data-string={i} data-finger={v}>
          <line y1={-15} y2={19} />
          {v===1 ? <circle cy={-20} r={2.1} strokeWidth={1.1} /> :
            v===2 ? <path d="M-2 -22l4 4m0 -4l-4 4" strokeWidth={1.2} /> :
            v>=3 ? dot(0, (v-3)*6-12, 2.55) : null}
        </g>
      ))}
      {Array.from({length:6},(_,i)=>(
        <line key={i} x1={-15} x2={15} y1={i*6-15} y2={i*6-15} strokeWidth={i?0.8:2}/>
      ))}
      {onFret && <rect x={-18} y={-24} width={36} height={39} fill="transparent" stroke="none" cursor="crosshair" onClick={edit}>
        <title>Click a fret to toggle it. Click above the nut to cycle open, muted or blank. Select the chord name to edit the whole grid.</title>
      </rect>}
    </g>
  );
}

function guitarName(s: EngravedSymbol) {
  const { root, above, below } = chordFields(s.text, s.value, s.chordRoot);
  return root + above + below + " guitar grid, " + (s.fingering ?? emptyGrid)
    .map((v, i) => strings[i] + " " + stringName(v)).join(", ");
}

/** A P_USER 75 is graphic only and never creates a sounding note. */
function graphicNote(s: EngravedSymbol) {
  const y = -(s.staffPos ?? 4) * step + staff / 2;
  const lines = Math.min(
    18,
    Math.floor((Math.abs(y) - staff / 2) / (step * 2)),
  );
  return (
    <g transform={`translate(-7 ${y})`}>
      {Array.from({ length: Math.max(0, lines) }, (_, i) => {
        const dy = Math.sign(y) * (staff / 2 + (i + 1) * step * 2) - y;
        return <path key={i} d={`M-7 ${dy}H7`} />;
      })}
      {s.alteration !== 0 && (
        <text x={-12} y={3} fontSize={12} fill="currentColor" stroke="none">
          {s.alteration === -1 ? "♭" : "♯"}
        </text>
      )}
      <ellipse rx={4} ry={2.5} fill="currentColor" transform="rotate(-20)" />
      <path d="M3 0V-19L8 -15Q12 -12 8 -7 M-1 -6L8 -14 M2 5 Q7 10 13 5" />
    </g>
  );
}

function barMark(s: EngravedSymbol) {
  if (s.subtype === 68)
    return (
      <g>
        {dot(-8, -5)}
        {dot(8, 5)}
        <path
          d={s.value === 2 ? "M-10 9L4 -9 M-4 9L10 -9" : "M-7 9L7 -9"}
          strokeWidth={3.6}
        />
      </g>
    );
  return (
    <g>
      <path d="M-22 0H22" strokeWidth={6} />
      <path d="M-22 -8V8 M22 -8V8" />
      <text
        fill="currentColor"
        textAnchor="middle"
        stroke="none"
        fontSize={16}
        fontFamily="Georgia, serif"
        fontWeight={700}
        y={-24}
      >
        {s.value}
      </text>
    </g>
  );
}

type Click = (ev: MouseEvent) => void;
export function ScoreSymbol({
  sym: s,
  x,
  y,
  color,
  onClick,
  onFret,
  printer,
}: {
  printer?: MarkGrid;
  onFret?: FretEdit;
  sym: EngravedSymbol;
  x: number;
  y: number;
  color: string;
  onClick: Click;
}) {
  const v = s.value;
  const frame=markRect(s,x,printer);
  if(frame){
    const glyph=musicGlyph(s.subtype,v);
    if(!glyph)return null;
    const [dx,dy,w,h]=glyph.viewBox.split(" ").map(Number);
    const description=MARKINGS[s.subtype]?.[v]||s.kind;
    return <g
      role="img" aria-label={description} data-mark={s.subtype} data-variant={v}
      transform={`translate(${frame.x} ${frame.y+y})`}
      color={color} fill="currentColor" stroke="none" onClick={onClick}>
      <title>{description}</title>
      <rect x={Math.min(0,(frame.width-16)/2)} y={Math.min(0,(frame.height-16)/2)}
        width={Math.max(frame.width,16)} height={Math.max(frame.height,16)} fill="transparent"/>
      <g transform={`scale(${frame.width/w} ${frame.height/h}) translate(${-dx} ${-dy})`}>{glyph.body}</g>
    </g>;
  }
  let body: ReactNode;
  switch (s.subtype) {
    case 58:
      body = guitar(s, onFret);
      break;
    case 68:
    case 69:
      body = barMark(s);
      break;
    case 73:
      body = (
        <path
          d={"M0 0" + "l-2 3 4 3 -2 3".repeat(Math.max(1, Math.min(32, v)))}
          strokeWidth={1.6}
        />
      );
      break;
    case 74:
      body = tempo(v, s.parameters?.[2] ?? 0);
      break;
    case 75:
      body = graphicNote(s);
      break;
    default:
      return null;
  }
  if (!body) return null;
  const dx = (s.xOffset ?? 0) * step;
  const dy=s.yOffset?s.yOffset*step:s.subtype===58?-13*step:s.subtype===74?-35:0;
  const description = s.subtype === 58 ? guitarName(s) : MARKINGS[s.subtype]?.[v] || s.kind;
  return (
    <g
      role="img"
      aria-label={description}
      data-mark={s.subtype}
      data-variant={v}
      transform={`translate(${x + dx} ${y + staff / 2 + dy})`}
      color={color}
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      fill="none"
      onClick={onClick}
    >
      <title>{description}</title>
      <rect
        x={s.subtype === 58 ? -18 : -10}
        y={s.subtype === 58 ? -42 : -10}
        width={s.subtype === 58 ? 36 : 20}
        height={s.subtype === 58 ? 62 : 20}
        stroke="none"
        fill="transparent"
      />
      {body}
    </g>
  );
}

// Upright numerals for small raster repeat labels. Each cell is eight
// columns wide. Keep non-numeric labels as editable Unicode strings.
const numerals: Record<string, string> = {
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

type SpanPrinter = {
  step: number;
  unit: number;
  column: number;
  dpi: 72 | 180 | 300;
  width: number;
  origin: number;
  leading: number;
  height: number;
  staff: number;
};

/** A modern score draws smooth vector strokes on a virtual 180 dpi
 * grid. Only an IMG sheet applies strip clipping and single-dot ink. */
export function ScoreSpan({
  sym: s,
  left,
  right,
  top,
  color,
  onClick,
  weight,
  start,
  end,
  edge,
  leading,
  tickScale,
  printer,
}: {
  sym: EngravedSymbol;
  left: number;
  right: number;
  top: number;
  color: string;
  onClick: Click;
  weight: number;
  start: number;
  end: number;
  edge: number;
  leading: number;
  tickScale: number;
  printer?: SpanPrinter;
}) {
  const id = useId();
  const slur = s.subtype === 64;
  const kind = (s.parameters?.[5] ?? 0) & 127;
  const pitch = printer?.step ?? 12;
  const column = printer?.column ?? 16;
  const scale = pitch / 9;
  const anchor = (x: number) => Math.floor(x * scale - column / 2 + 1e-6);
  const lineEnd = Math.round(edge * scale);
  const grid = {
    left: anchor(left),
    right: s.endTick >= end ? lineEnd + (printer ? column : 0) : anchor(right),
    leading: printer?.leading ?? Math.round(leading * scale),
    start,
    end,
    tickScale,
    step: pitch,
    unit: printer?.unit ?? 16,
    heavy: printer?.dpi !== 72,
    weight,
  };
  const shape = spanStrokes(s, grid);
  if (!shape) return null;
  const { paths, solid, x, y, carry, through } = shape;
  const stroke = (path: number[][]) =>
    "M" + path.map((p) => p.join(" ")).join("L");
  const body = paths.map(stroke).join("");
  const clipped = !printer && (carry || through);
  const clipX = carry
    ? grid.leading
    : Math.min(grid.left, grid.leading, 0) - 1024;
  const clipEnd = through ? lineEnd : Math.max(grid.right, lineEnd) + 1024;
  const tiles = printer && printerStrip(printer.width, printer.dpi);
  const ink =
    printer &&
    tiles &&
    spanInk(
      shape,
      {
        left: carry ? grid.leading : -printer.origin,
        right:
          Math.ceil(printer.width / tiles.advance) * tiles.advance +
          tiles.strip -
          tiles.advance -
          printer.origin,
        top: -printer.staff,
        bottom: printer.height - printer.staff - 1,
      },
      { ...tiles, origin: printer.origin },
    );
  const labelScale = printer?.dpi === 72 ? 1 : 2;
  const label = slur ? s.kind : (LINES[kind] ?? s.kind);
  return (
    <g
      role="img"
      aria-label={label}
      data-mark={s.subtype}
      data-variant={slur ? s.value : kind}
      color={color}
      fill="none"
      transform={`translate(0 ${top}) scale(${1 / scale})`}
      onClick={onClick}
    >
      <title>{label}</title>
      {clipped && (
        <defs>
          <clipPath id={id}>
            <rect
              x={clipX}
              width={Math.max(0, clipEnd - clipX)}
              y={-4096}
              height={8192}
            />
          </clipPath>
        </defs>
      )}
      <g clipPath={clipped ? `url(#${id})` : undefined}>
        {!printer && (
          <path d={stroke(paths[0])} stroke="transparent" strokeWidth={12} />
        )}
        {printer ? (
          <path
            d={ink || undefined}
            fill="currentColor"
            shapeRendering="crispEdges"
          />
        ) : (
          <>
            <path
              d={body}
              stroke="currentColor"
              strokeWidth={1.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {solid && <path d={stroke(solid) + "Z"} fill="currentColor" />}
          </>
        )}
        {!slur &&
          kind === 3 &&
          s.text &&
          (printer && /^[0-9. ]+$/.test(s.text) ? (
            <g
              aria-label={s.text}
              fill="currentColor"
              fillRule="evenodd"
              transform={`translate(${x + Math.floor(grid.unit / 2)} ${y + pitch + (pitch === 20 ? 2 : labelScale * 2)}) scale(${labelScale})`}
            >
              <title>{s.text}</title>
              {Array.from(s.text, (digit, index) => (
                <path
                  key={index}
                  transform={`translate(${index * 8} 0)`}
                  d={numerals[digit]}
                />
              ))}
            </g>
          ) : (
            <text
              x={x + Math.floor(grid.unit / 2)}
              y={y + (printer ? pitch + labelScale * 14 : pitch * 1.55)}
              fontSize={printer ? labelScale * 16 : pitch * 1.6}
              fontFamily={printer ? "monospace" : "serif"}
              fontWeight={700}
              fill="currentColor"
            >
              {s.text}
            </text>
          ))}
      </g>
    </g>
  );
}

export function Barline({
  x,
  top,
  bottom,
  kind,
  color,
  onClick,
}: {
  x: number;
  top: number;
  bottom: number;
  kind?: number;
  color: string;
  onClick?: Click;
}) {
  const start = kind === 4 || kind === 6,
    end = kind === 2 || kind === 6;
  const double = kind === 1 || kind === 8;
  const dots = (offset: number, base: number) => (
    <>
      {dot(offset, base + 13.5)}
      {dot(offset, base + 22.5)}
    </>
  );
  const stroke = (dx: number, weight = 1) => (
    <line
      x1={dx}
      x2={dx}
      y1={0}
      y2={bottom - top}
      stroke={color}
      strokeWidth={weight}
    />
  );
  return (
    <g
      transform={`translate(${x} ${top})`}
      data-barline={kind}
      color={color}
      onClick={onClick}
    >
      {kind != null && (
        <rect
          x={-9}
          y={0}
          width={18}
          height={bottom - top}
          fill="transparent"
        />
      )}
      {kind !== 0 && stroke(0, start || end || kind === 8 ? 3 : 1)}
      {(double || end) && stroke(-4)}
      {start && stroke(4)}
      {end && dots(-8, 0)}
      {start && dots(8, 0)}
      {bottom - top > staff && end && dots(-8, bottom - top - staff)}
      {bottom - top > staff && start && dots(8, bottom - top - staff)}
    </g>
  );
}

/** Keep marks within the exported page as well as the scroll view. */
export function symbolPadding(score: EngravedTrackScore) {
  let above = 0,
    below = 0,
    upperTail = 0,
    lowerHead = 0;
  for (const m of score.measures)
    for (const s of m.symbols) {
      if ([56, 59, 60, 61].includes(s.subtype) || s.subtype >= 80) continue;
      const glyph=markRect(s);
      if (glyph) {
        const head=6-glyph.y;
        const tail=glyph.y+glyph.height-staff+6;
        const grand=score.resolvedMode==="grand";
        if(grand&&s.channel===1)lowerHead=Math.max(lowerHead,head);
        else above=Math.max(above,head);
        if(grand&&s.channel!==1)upperTail=Math.max(upperTail,tail);
        else below=Math.max(below,tail);
        continue;
      }
      if (s.subtype === 58) {
        const center = staff / 2 + (s.yOffset || -13) * step;
        const top = 45 - center;
        const bottom = 23 + center - staff;
        const grand = score.resolvedMode === "grand";
        if (grand && s.channel === 1) lowerHead = Math.max(lowerHead, top);
        else above = Math.max(above, top);
        if (grand && s.channel !== 1) upperTail = Math.max(upperTail, bottom);
        else below = Math.max(below, bottom);
        continue;
      }
      if (s.subtype === 64 || s.subtype === 65) {
        const last = score.measures[s.endMeasureIndex];
        const right = last
          ? last.x + s.endXInEndMeasure - m.x - s.xInMeasure
          : 0;
        const shape = spanStrokes(s, {
          left: 0,
          right: Math.round((right * 4) / 3),
          leading: 0,
          start: s.tick,
          end: s.endTick,
          step: 12,
          unit: 16,
          weight: 1,
          heavy: false,
        });
        if (shape) {
          const ys = [
            ...shape.paths,
            ...(shape.solid ? [shape.solid] : []),
          ].flatMap((p) => p.map(([, y]) => (y * 3) / 4));
          const up = 8 - Math.min(...ys);
          const down =
            Math.max(...ys, (shape.y * 3) / 4 + (s.text ? 20 : 0)) - staff + 8;
          const grand = score.resolvedMode === "grand";
          if (grand && s.channel === 1) lowerHead = Math.max(lowerHead, up);
          else above = Math.max(above, up);
          if (grand && s.channel !== 1) upperTail = Math.max(upperTail, down);
          else below = Math.max(below, down);
        }
        continue;
      }
      const y = (s.yOffset ?? 0) * step;
      const h = s.subtype === 73 ? 9 * Math.min(32, s.value) : 0;
      above = Math.max(above, 8 - y);
      below = Math.max(below, h + y + 6);
    }
  for (const m of score.measures) {
    for (const id of score.staffIds) {
      for (const item of m.staves[id].items) {
        if (item.kind !== "chord") continue;
        for (const { y } of placeSigns(item, step)) {
          above = Math.max(above, 10 - y);
          below = Math.max(below, y - 8 * step + 10);
        }
      }
    }
  }
  return { above, below, gap: upperTail + lowerHead + 12 };
}
