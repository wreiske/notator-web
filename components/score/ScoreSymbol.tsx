import { musicGlyph } from "./MusicGlyph";
import {
  markRect,
  compoundMark,
  barSign,
  type CompoundMark,
  type MarkGrid,
} from "@/lib/score/mark-layout";
import { ChordTitle, numerals } from "./PrinterLetters";
import { useId } from "react";
import { spanInk, spanStrokes } from "@/lib/score/spans";
import { printerStrip } from "@/lib/score/img";
import type { MouseEvent } from "react";
import type { EngravedSymbol, EngravedTrackScore } from "@/lib/score/engraver";
import { placeSigns } from "@/lib/score/articulation";
import { emptyGrid, setFret, stringName, strings } from "@/lib/score/guitar";
import { chordFields, LINES, MARKINGS, TEMPO_UNITS } from "@/lib/score/symbols";

const step = 4.5;
const staff = 8 * step;
const dot = (x: number, y: number, r = 1.7) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);

type MarkOf<K extends CompoundMark["kind"]> = Extract<
  CompoundMark,
  { kind: K }
>;
function tempo(value: number, kind: number, m: MarkOf<"tempo">) {
  const { pitch, head, k } = m;
  // Normal note width, one blank, equals and another blank. Reserve
  // tens even for single digit tempos. A dot doesn't move the figures.
  const text = String(value).padStart(2, " ");
  const flag = kind === 4 || kind === 5;
  const stem = 3 * pitch;
  const pen = pitch === 20 ? 2 : 1;
  const half = kind === 2 || kind === 3;
  return (
    <g fill="currentColor" stroke="none">
      <path
        transform={`translate(0 0.5) scale(${head / 16} ${(pitch - 1) / 11})`}
        fillRule="evenodd"
        d={
          "M0 0C1 -6 15 -8 16 -3S7 7 2 5Q-1 4 0 0Z" +
          (half ? "M2 2C2 -1 14 -6 14 -3S2 6 2 2Z" : "")
        }
      />
      <rect x={head} y={-stem} width={pen} height={stem + 1} />
      {flag && (
        <path
          transform={`translate(${head} ${-stem - (pitch === 12 ? 7 : pitch === 6 ? 3 : 5)}) scale(${pitch / 12})`}
          d="M0 0C3 8 19 16 9 30C15 14 5 15 0 9Z"
        />
      )}
      {kind % 2 === 1 && dot(head + Math.floor(head / 2) + 0.5, 0.5, pitch / 6)}
      <g transform={`translate(${2 * head} ${1 - 12 * k}) scale(${k})`}>
        <path d="M1 2h6v2H1ZM1 6h6v2H1Z" />
        {Array.from(text, (digit, i) => (
          <path
            key={i}
            fillRule="evenodd"
            transform={`translate(${16 + i * 8} 0)`}
            d={numerals[digit]}
          />
        ))}
      </g>
    </g>
  );
}

// The nut and five frets are six units apart. Keep coordinate conversion
// local to the grid so a zoomed score and a scaled page hit the same slot.
type FretEdit = (next: number[]) => void;
function guitar(
  s: EngravedSymbol,
  m: MarkOf<"guitar">,
  printer: boolean,
  onFret?: FretEdit,
) {
  const grid = s.fingering ?? emptyGrid;
  const chord = chordFields(s.text, s.value, s.chordRoot);
  const { k, open, title } = m;
  const strip = open / k - 15;
  const edit = (event: MouseEvent<SVGRectElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix || !onFret) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    const string = Math.floor((p.x + 18) / 6);
    const fret = p.y < -15 ? 0 : 1 + Math.floor((p.y + 15) / 6);
    if (string < 0 || string >= 6 || fret > 5) return;
    event.stopPropagation();
    onFret(setFret(grid, string, fret));
  };
  return (
    <g>
      <ChordTitle
        chord={chord}
        top={title}
        k={k}
        step={m.step}
        printer={printer}
      />
      <g
        transform={`translate(${15 * k + 0.5} ${15 * k + 0.5}) scale(${k})`}
        strokeWidth={1 / k}
        strokeLinecap="square"
      >
        {grid.map((v, i) => (
          <g
            key={i}
            transform={`translate(${i * 6 - 15} 0)`}
            data-string={i}
            data-finger={v}
          >
            <path d="M0 -15V21" />
            {v === 1 ? (
              <circle cy={strip} r={2} strokeWidth={1.42} />
            ) : v === 2 ? (
              <path
                transform={`translate(0 ${strip})`}
                d="M-2 -2L2 2M2 -2L-2 2"
                strokeWidth={1.1}
                strokeLinecap="round"
              />
            ) : v >= 3 ? (
              dot(0, (v - 3) * 6 - 12 + 1 / k, k === 1 ? 2.45 : 2.68)
            ) : null}
          </g>
        ))}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path key={i} d={`M-15 ${i * 6 - 15 + 1 / k}H15`} />
        ))}
        <path d="M-15 -15H15" />
        {onFret && (
          <rect
            x={-18}
            y={strip - 3}
            width={36}
            height={18 - strip}
            fill="transparent"
            stroke="none"
            cursor="crosshair"
            onClick={edit}
          >
            <title>
              Click a fret to toggle it. Click above the nut to cycle open,
              muted or blank. Select the chord name to edit the whole grid.
            </title>
          </rect>
        )}
      </g>
    </g>
  );
}

function guitarName(s: EngravedSymbol) {
  const { root, above, below } = chordFields(s.text, s.value, s.chordRoot);
  return (
    root +
    above +
    below +
    " guitar grid, " +
    (s.fingering ?? emptyGrid)
      .map((v, i) => strings[i] + " " + stringName(v))
      .join(", ")
  );
}

/** A P_USER 75 is graphic only and never creates a sounding note. */
function graphicNote(s: EngravedSymbol, m: MarkOf<"grace">) {
  const { head: h, rise, tail, ledger, right, step } = m;
  const pen = step === 20 ? 2 : 1;
  const ledge = Math.max(1, Math.floor(h / 4));
  const half =
    h === 2 ? 1 : h === 6 ? (step === 4 ? 1.9 : 2.4) : h === 8 ? 2.8 : 5.6;
  const sign = s.alteration ?? 0;
  const shift = h === 16 ? -19 : h === 8 ? -8 : h === 6 ? -7 : -3;
  return (
    <g strokeWidth={pen}>
      {ledger.map((y, i) => (
        <path key={i} d={`M${-ledge + 0.5} ${y + 0.5}H${h + ledge + 0.5}`} />
      ))}
      {sign < 0 ? (
        <path
          transform={`translate(${h === 16 ? -12 : shift * 0.8 + 0.5} 0) scale(${half / 3})`}
          strokeWidth={1.3}
          fill="currentColor"
          fillRule="evenodd"
          d="M0 -9V5 Q9 -5 3 -4 Q1 -4 0 -2 M1 2V0 Q4 -5 4 -1 Q3 1 1 2Z"
        />
      ) : (
        sign > 0 && (
          <path
            transform={`translate(${shift + 0.5} 0) scale(${Math.abs(shift) / 9} ${half / 3})`}
            strokeWidth={1.25}
            d="M2 -8V10 M6 -10V8 M0 -2L8 -5M0 -1L8 -4M0 4L8 1M0 5L8 2"
          />
        )
      )}
      <ellipse
        cx={h / 2 + 0.5}
        cy={0.5}
        rx={h / 2 + (h >= 16 ? 0 : 0.55)}
        ry={half}
        transform={`rotate(-17 ${h / 2} 0)`}
        fill="currentColor"
        stroke="none"
      />
      <g transform={`translate(${h + pen / 2} 0)`}>
        <rect
          x={-pen / 2}
          width={pen}
          y={-rise}
          height={rise}
          fill="currentColor"
          stroke="none"
        />
        <g
          transform={`translate(0 ${-rise + pen / 2}) scale(${h / 8} ${rise / 21})`}
          strokeWidth={1}
        >
          <path fill="currentColor" d="M0 2C0 5 9 8 4 14C8 7 1 8 0 5Z" />
          <path d="M-4 11L4 3" />
        </g>
        <path
          d={`M1 ${tail * 0.7}Q${(right - h) / 2} ${tail * 1.2} ${right - h - pen} ${tail * 0.7}`}
        />
      </g>
    </g>
  );
}

function arpeggio(m: MarkOf<"arpeggio">) {
  const { width, step, repeats, left } = m;
  // Each staff space adds one wave, drawn with a fine upstroke.
  if (step === 2)
    return (
      <path
        fill="currentColor"
        stroke="none"
        d={"M2 0" + "h1v1h1v1h-1v-1h-1v1".repeat(repeats) + "Z"}
      />
    );
  const pen = step === 20 ? 2 : 1;
  const tip = Math.floor((width - pen) / 2);
  const edge =
    step >= 12 ? `h${pen}v1h-${pen}Zm1 1h${pen}v1h-${pen}Z` : "h1v1h-1Z";
  // The broad descending stroke curls back into the next thin lead.
  // Keep the entire run in two paths, including for long arpeggios.
  const wave =
    step === 6
      ? "l.67 .4l-.68 .6l-.32 -.32l.66 -.43Z"
      : "c0.27 0.18 0.67 0.27 0.67 0.42c0 0.23 -0.76 0.36 -0.56 0.58c-0.2 -0.07 -0.44 -0.2 -0.44 -0.3c0 -0.16 0.79 -0.36 0.33 -0.7Z";
  return (
    <g transform={`translate(${left} 0)`} fill="currentColor" stroke="none">
      <path
        transform={`scale(${width} ${step})`}
        shapeRendering={step === 6 ? "crispEdges" : undefined}
        d={Array.from({ length: repeats }, (_, i) => `M.33 ${i}${wave}`).join(
          "",
        )}
      />
      <path
        d={Array.from(
          { length: repeats + 1 },
          (_, i) => `M${tip} ${i * step}${edge}`,
        ).join("")}
      />
    </g>
  );
}

function printedBars(s: EngravedSymbol, frame: ReturnType<typeof barSign>) {
  const { step, k, title, pen, halfWidth: w, weight } = frame;
  if (s.subtype === 69) {
    const label = String(s.value);
    const left = step === 2 ? -5 : -w;
    const top = step === 2 ? 1 : step;
    const base = step === 2 ? 3 : 2 * step - Math.floor(weight / 2);
    return (
      <>
        <rect x={left} y={top} width={pen} height={3 * step - top} />
        <rect x={w - pen} y={top} width={pen} height={3 * step - top} />
        <rect x={left} y={base} width={w - left} height={weight} />
        <g
          transform={`translate(${-4 * k * label.length} ${title}) scale(${k})`}
          fillRule="evenodd"
        >
          {Array.from(label, (ch, i) => (
            <path
              key={i}
              transform={`translate(${8 * i} 0)`}
              d={numerals[ch]}
            />
          ))}
        </g>
      </>
    );
  }
  // The two-dot staff uses the same single slash for both counts.
  if (step === 2) return <path d="M-4 7L2 1H4L-2 7V8H-4Z" />;
  const two = s.value === 2;
  // Dots and slope widths follow the five music fonts. The diagonal
  // always descends one dot per row between the two inner staff lines.
  const [offset, stroke, gap, r] =
    step === 20
      ? [two ? 32 : 23, two ? 9 : 10, 15, 4]
      : step === 12
        ? [two ? 20 : 16, two ? 6 : 7, 10, 2.6]
        : step === 6
          ? [two ? 8 : 6, 4, 6, 1.6]
          : [two ? 6 : 4, 2, 4, 0.62];
  const height = 2 * step - pen;
  const slope = `M0 ${height - 1}l${height - 1} ${1 - height}h${stroke}l${1 - height} ${height - 1}v1h${-stroke}Z`;
  const right = height - 1 + stroke + (two ? gap : 0);
  const inset =
    step === 20 ? 7 : step === 12 ? 5.5 : step === 6 ? (two ? 2.5 : 1.5) : 1.5;
  return (
    <g transform={`translate(${-offset} ${step + pen})`}>
      <path d={slope} />
      {two && <path transform={`translate(${gap} 0)`} d={slope} />}
      {dot(inset, step * 0.5 - pen + 0.5, r)}
      {dot(right - inset, step * 1.5 - pen + 0.5, r)}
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
  barEnd,
  printer,
}: {
  printer?: MarkGrid;
  barEnd?: number;
  onFret?: FretEdit;
  sym: EngravedSymbol;
  x: number;
  y: number;
  color: string;
  onClick: Click;
}) {
  const v = s.value;
  const frame = markRect(s, x, printer);
  if (frame) {
    const glyph = musicGlyph(s.subtype, v);
    if (!glyph) return null;
    const [dx, dy, w, h] = glyph.viewBox.split(" ").map(Number);
    const description = MARKINGS[s.subtype]?.[v] || s.kind;
    return (
      <g
        role="img"
        aria-label={description}
        data-mark={s.subtype}
        data-variant={v}
        transform={`translate(${frame.x} ${frame.y + y})`}
        color={color}
        fill="currentColor"
        stroke="none"
        onClick={onClick}
      >
        <title>{description}</title>
        <rect
          x={Math.min(0, (frame.width - 16) / 2)}
          y={Math.min(0, (frame.height - 16) / 2)}
          width={Math.max(frame.width, 16)}
          height={Math.max(frame.height, 16)}
          fill="transparent"
        />
        <g
          transform={`scale(${frame.width / w} ${frame.height / h}) translate(${-dx} ${-dy})`}
        >
          {glyph.body}
        </g>
      </g>
    );
  }

  const mark = compoundMark(s, x, printer);
  if (mark) {
    const body =
      mark.kind === "guitar"
        ? guitar(s, mark, !!printer, onFret)
        : mark.kind === "grace"
          ? graphicNote(s, mark)
          : mark.kind === "tempo"
            ? tempo(v, s.parameters?.[2] ?? 0, mark)
            : arpeggio(mark);
    const description =
      s.subtype === 58
        ? guitarName(s)
        : s.subtype === 74
          ? `${TEMPO_UNITS[s.parameters?.[2] ?? 0] ?? "Beat"} = ${v}`
          : s.kind;
    const w = mark.right - mark.left,
      h = mark.bottom - mark.top;
    const min = mark.scale * 16;
    return (
      <g
        role="img"
        aria-label={description}
        data-mark={s.subtype}
        data-variant={v}
        transform={`translate(${mark.x / mark.scale} ${y + mark.y / mark.scale}) scale(${1 / mark.scale})`}
        color={color}
        stroke="currentColor"
        strokeLinecap="round"
        fill="none"
        onClick={onClick}
      >
        <title>{description}</title>
        <rect
          x={mark.left + Math.min(0, (w - min) / 2)}
          y={mark.top + Math.min(0, (h - min) / 2)}
          width={Math.max(min, w)}
          height={Math.max(min, h)}
          stroke="none"
          fill="transparent"
        />
        {body}
      </g>
    );
  }
  if (s.subtype !== 68 && s.subtype !== 69) return null;
  const description =
    s.subtype === 69
      ? s.value + (s.value === 1 ? " bar rest" : " bars rest")
      : (MARKINGS[68]?.[s.value] ?? s.kind);
  const bar = barSign(x, barEnd, printer);
  return (
    <g
      role="img"
      aria-label={description}
      data-mark={s.subtype}
      data-variant={v}
      transform={`translate(${bar.x} ${y}) scale(${1 / bar.scale})`}
      color={color}
      fill="currentColor"
      stroke="none"
      shapeRendering={printer ? "crispEdges" : undefined}
      onClick={onClick}
    >
      <title>{description}</title>
      <rect
        x={-bar.halfWidth}
        width={2 * bar.halfWidth}
        y={bar.step}
        height={2 * bar.step}
        fill="transparent"
      />
      {printedBars(s, bar)}
    </g>
  );
}

type SpanPrinter = {
  legacySlurs?: boolean;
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
    legacySlurs: printer?.legacySlurs,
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
      data-legacy-slur={printer && shape.wraps ? "available" : undefined}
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
      const glyph = markRect(s);
      if (glyph) {
        const head = 6 - glyph.y;
        const tail = glyph.y + glyph.height - staff + 6;
        const grand = score.resolvedMode === "grand";
        if (grand && s.channel === 1) lowerHead = Math.max(lowerHead, head);
        else above = Math.max(above, head);
        if (grand && s.channel !== 1) upperTail = Math.max(upperTail, tail);
        else below = Math.max(below, tail);
        continue;
      }
      const sign = compoundMark(s);
      if (sign) {
        const top = 6 - (sign.y + sign.top) / sign.scale;
        const bottom = (sign.y + sign.bottom) / sign.scale - staff + 6;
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

      above = Math.max(above, 8 - y);
      below = Math.max(below, y + 6);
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
