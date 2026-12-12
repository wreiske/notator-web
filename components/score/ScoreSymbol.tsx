import type { MouseEvent, ReactNode } from "react";
import type { EngravedSymbol, EngravedTrackScore } from "@/lib/score/engraver";
import { placeSigns } from "@/lib/score/articulation";
import { emptyGrid, setFret, stringName, strings } from "@/lib/score/guitar";
import { chordFields, DYNAMICS, MARKINGS } from "@/lib/score/symbols";

const step = 4.5;
const staff = 8 * step;
const dot = (x: number, y: number, r = 1.7) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);
const italic = (text: string, size = 17) => (
  <text
    y={5}
    fill="currentColor"
    stroke="none"
    fontSize={size}
    fontFamily="Georgia, serif"
    textAnchor="middle"
    fontStyle="italic"
    fontWeight={700}
  >
    {text}
  </text>
);

function accent(v: number) {
  if (v === 0 || v === 19 || v === 23)
    return dot(0, 0, v === 23 ? 3 : v === 19 ? 1.2 : 1.9);
  if (v === 1) return <path d="M-7 -4 L7 0 -7 4" />;
  if (v === 2 || v === 3 || v === 6)
    return (
      <path
        d="M-4 -5 L0 5 4 -5"
        transform={v === 3 ? "rotate(180)" : undefined}
        strokeWidth={v === 6 ? 2 : 1.4}
      />
    );
  if (v === 4 || v === 20)
    return (
      <path
        d="M-2.5 -4 L0 4 2.5 -4Z"
        fill="currentColor"
        transform={v === 20 ? "scale(.7)" : undefined}
      />
    );
  if (v === 5 || v === 21 || v === 22)
    return (
      <path
        d={v === 5 ? "M-7 0H7" : "M-5 0H5"}
        strokeWidth={v === 22 ? 2.4 : 1.5}
      />
    );
  if (v === 7) return <path d="M-4 5V-4H4V5 M-4 -2H4" strokeWidth="1.8" />;
  if (v === 8) return <circle r={3.4} />;
  if (v >= 9 && v <= 16) return <path d="M-4 0H4 M0 -4V4" />;
  if (v === 17 || v === 18)
    return (
      <g transform={v === 18 ? "rotate(180)" : undefined}>
        <path d="M-9 2 C-8 -10 8 -10 9 2" strokeWidth={2} />
        {dot(0, 0)}
      </g>
    );
  if (v === 24) return <rect x={-4} y={-4} width={8} height={8} />;
  return null;
}

function direction(v: number) {
  if (v === 3 || v === 4) return italic(v === 3 ? "D.S." : "D.C.", 14);
  if (v === 2 || v === 6)
    return (
      <g transform={v === 6 ? "scale(1.5)" : undefined}>
        <path d="M1 -10C-12 -10 10 8 0 10 M-7 9L7 -9" strokeWidth={2} />
        {dot(-6, -4, 1.4)}
        {dot(6, 4, 1.4)}
      </g>
    );
  if (v === 0 || v === 1 || v === 5)
    return (
      <g transform={v === 5 ? "scale(1.6)" : undefined}>
        <ellipse rx={6} ry={9} strokeWidth="1.8" />
        {v === 1 && <ellipse rx={3.5} ry={8} />}
        <path d="M0 -13V13M-10 0H10" />
      </g>
    );
  return null;
}

function ornament(v: number) {
  if (v === 5) return italic("tr", 18);
  if (v === 3 || v === 4)
    return (
      <path
        d={"M-11 2L-7 -3L-2 2L2 -3L7 2L11 -3" + (v === 4 ? " M0 -7V7" : "")}
        strokeWidth="1.9"
      />
    );
  if (v <= 2)
    return (
      <g transform={v === 1 ? "scale(-1 1)" : undefined}>
        <path
          d="M-6 0 C-4 -7 -16 -3 -9 3 C-2 8 5 -11 10 -2 C13 3 7 5 6 1"
          strokeWidth={1.9}
        />
        {v === 2 && <path d="M0 -8V8" />}
      </g>
    );
  if (v >= 6 && v <= 8)
    return (
      <>
        {Array.from({ length: v - 5 }, (_, i) => (
          <path
            key={i}
            d="M-6 2L6 -2"
            transform={`translate(0 ${i * 5})`}
            strokeWidth={3}
          />
        ))}
      </>
    );
  return null;
}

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
}: {
  onFret?: FretEdit;
  sym: EngravedSymbol;
  x: number;
  y: number;
  color: string;
  onClick: Click;
}) {
  const v = s.value;
  let body: ReactNode;
  switch (s.subtype) {
    case 58:
      body = guitar(s, onFret);
      break;
    case 62:
      body = DYNAMICS[v] ? italic(DYNAMICS[v], 20) : null;
      break;
    case 63:
      body = direction(v);
      break;
    case 66:
      body = ornament(v);
      break;
    case 67:
      body = accent(v);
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
  // A zero offset is the default from older versions of the web editor.
  const dy = s.yOffset
    ? s.yOffset * step
    : s.subtype === 62
      ? 37
      : s.subtype === 58 ? -13 * step : [63, 66, 67, 74].includes(s.subtype)
        ? -35
        : 0;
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

function lineHeight(s: EngravedSymbol) {
  const signed = s.value > 127 ? s.value - 256 : s.value;
  return ((signed - 64) * step) / 2;
}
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
}) {
  const kind = (s.parameters?.[5] ?? 0) & 7;
  const slur = s.subtype === 64;
  const x1 = left + (s.tick >= start ? (s.xOffset ?? 0) * step : 0);
  const x2 = Math.max(
    x1 + 2,
    right + (s.endTick <= end ? ((s.parameters?.[4] ?? 64) - 64) * step : 0),
  );
  const baseline = top + staff / 2;
  const neutral = slur || kind === 3 ? -34 : 34;
  const initial = s.yOffset ? s.yOffset * step : neutral;
  const endY = (s.parameters?.[5] ?? 64) - 64;
  const target = slur
    ? endY
      ? endY * step
      : neutral
    : initial + (kind < 2 ? 0 : lineHeight(s));
  const from = Math.max(0, (start - s.tick) / Math.max(1, s.lengthTicks));
  const to = Math.min(1, (end - s.tick) / Math.max(1, s.lengthTicks));
  const y1 = baseline + initial + (target - initial) * from;
  const y2 = baseline + initial + (target - initial) * to;
  let body;
  if (slur) {
    const h = (s.value - 64) * step * 2;
    const control = (y1 + y2) / 2 - h;
    body = (
      <path
        d={`M${x1} ${y1} Q${(x1 + x2) / 2} ${control - weight} ${x2} ${y2} Q${(x1 + x2) / 2} ${control + weight} ${x1} ${y1}Z`}
        fill={color}
        strokeWidth={0.65}
      />
    );
  } else if (kind <= 1) {
    const size = (s.value * step) / 4;
    const h1 = size * (kind === 0 ? from : 1 - from),
      h2 = size * (kind === 0 ? to : 1 - to);
    body = (
      <path
        d={`M${x1} ${y1 - h1} L${x2} ${y2 - h2} M${x1} ${y1 + h1} L${x2} ${y2 + h2}`}
      />
    );
  } else if (kind === 3) {
    body = (
      <>
        <path d={`M${x1} ${y1 + (from ? 0 : 12)}V${y1}L${x2} ${y2}`} />
        {!from && s.text && (
          <text
            x={x1 + 5}
            y={y1 + 13}
            fontSize={13}
            fontFamily="serif"
            fontWeight={700}
            fill={color}
            stroke="none"
          >
            {s.text}
          </text>
        )}
      </>
    );
  } else {
    const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    body = (
      <>
        <line x1={x1} y1={y1} x2={x2} y2={y2} />
        {to === 1 && (kind === 4 || kind === 5) && (
          <path
            transform={`translate(${x2} ${y2}) rotate(${angle})`}
            d="M-10 -5L0 0 -10 5"
            fill={kind === 5 ? color : "none"}
          />
        )}
      </>
    );
  }
  return (
    <g
      role="img"
      aria-label={s.kind}
      data-mark={s.subtype}
      data-variant={slur ? s.value : kind}
      stroke={color}
      strokeWidth={1.35}
      strokeLinecap="round"
      fill="none"
      onClick={onClick}
    >
      <title>{s.kind}</title>
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="transparent"
        strokeWidth={10}
      />
      {body}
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
  let above = 0, below = 0, upperTail = 0, lowerHead = 0;
  for (const m of score.measures)
    for (const s of m.symbols) {
      if ([56, 59, 60, 61].includes(s.subtype) || s.subtype >= 80) continue;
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
      const y = (s.yOffset ?? 0) * step;
      const kind = (s.parameters?.[5] ?? 0) & 7;
      const curve = s.subtype === 64 ? (s.value - 64) * step : 0;
      const end = s.subtype === 65 && kind >= 2 ? lineHeight(s) : 0;
      const h = s.subtype === 73 ? 9 * Math.min(32, s.value) : 0;
      above = Math.max(
        above,
        Math.max(0, curve, -end) - y + 8,
      );
      below = Math.max(below, Math.max(0, -curve, end, h) + y + 6);
    }
  for (const m of score.measures) {
    for (const id of score.staffIds) {
      for (const item of m.staves[id].items) {
        if (item.kind !== "chord") continue;
        for (const {y} of placeSigns(item, step)) {
          above = Math.max(above, 10 - y);
          below = Math.max(below, y - 8 * step + 10);
        }
      }
    }
  }
  return { above, below, gap: upperTail + lowerHead + 12 };
}
