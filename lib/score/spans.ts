import type { EngravedSymbol } from "./engraver";

type Dot = [number, number];
type Mark = Pick<
  EngravedSymbol,
  | "subtype"
  | "parameters"
  | "value"
  | "xOffset"
  | "yOffset"
  | "tick"
  | "endTick"
>;
export interface SpanGrid {
  /** Notehead left edges in printer dots, before local symbol offsets. */
  left: number;
  right: number;
  /** First column after the repeated clef and key, for continuations. */
  leading: number;
  start: number;
  end: number;
  /** Distance between staff lines and the width of one head. */
  step: number;
  unit: number;
  heavy: boolean;
  weight: number;
  tickScale?: number;
  /** Optional signed word projection for original IMG output only. */
  legacySlurs?: boolean;
}

const { abs, floor, max, min, trunc } = Math;
const word = (n: number) => (n << 16) >> 16;

/** FTN 13630. Work at the original device resolution. Both divisions in
 * the quadratic are significant, particularly for short, shallow curves. */
function slur(
  x: number,
  y: number,
  x2: number,
  y2: number,
  through: number,
  stride: number,
  weight: number,
  narrow = false,
) {
  // FTN 13666, 1367e and 137dc..13886. Sums and differences use
  // words even though the multiplies and divides use long registers.
  const w = narrow ? word : (n: number) => n;
  const dx = w(x2 - x),
    dy = w(y2 - y);
  const bend = w(2 * through - y - y2),
    den = w(abs(dx) + abs(dy) + 1) || 1;
  const cx = w(floor(w(x + x2) / 2) - trunc((bend * dy) / den));
  const cy = w(floor(w(y + y2) / 2) + trunc((bend * dx) / den));
  const n = max(5, min(33, 1 + min(floor(abs(dx) / 2), abs(cy - y))));
  const axis = (a: number, c: number, b: number, i: number) =>
    w(
      a + trunc((2 * i * w(c - a) + trunc((i * i * w(b - 2 * c + a)) / n)) / n),
    );
  const points: Dot[] = Array.from({ length: n + 1 }, (_, i) => [
    axis(x, cx, x2, i),
    axis(y, cy, y2, i),
  ]);
  const passes = max(1, min(weight * stride, floor(n / (2 * stride))));
  const shiftX = abs(dx) < abs(dy) ? (x < cx ? -1 : 1) : 0;
  const shiftY = shiftX ? 0 : y < cy ? -1 : 1;
  // Each pass shortens both ends and moves the interior one pen dot.
  return Array.from({ length: passes }, (_, k) => {
    const pad = k * stride;
    return points.slice(pad, n + 1 - pad).map(([px, py], i): Dot => {
      const shift = k > 0 && (i === 0 || i === n - 2 * pad) ? k - 1 : k;
      return [px + shiftX * shift, py + shiftY * shift];
    });
  });
}

/** F:24FF8..25158. Note ties start one half-space from the head.
 * The 72 dpi driver steps both ends towards the middle (F:29E62).
 * The others draw a pair of one-dot slurs, independent of slur weight. */
export function tieStrokes(
  width: number,
  step: number,
  side: 1 | -1,
  lowResolution: boolean,
): Dot[][] {
  if (width <= 0) return [];
  const y = (side * step) / 2;
  if (lowResolution) {
    const points: Dot[] = [];
    const end = Math.min(640, width);
    let left = 0,
      stride = 1,
      remaining = end;
    for (let i = 1; i <= remaining; i++) {
      left += stride;
      points.push([left, y + i * side]);
      remaining -= i * 2;
      stride = i;
    }
    return [
      [
        ...points,
        ...points
          .slice()
          .reverse()
          .map(([x, py]): Dot => [end - x, py]),
      ],
    ];
  }
  const through = side * Math.min(step * 2, step + Math.trunc(width / 10));
  return [0, 1].flatMap((pass) =>
    slur(0, y + pass, width, y + pass, through + pass, 1, 0),
  );
}

/** Keep outer voices on opposite sides. In an odd stack the center
 * tie goes away from the stem, unless the file supplies a direction. */
export function tieSide(
  index: number,
  count: number,
  stem: 1 | -1,
  override?: number,
): 1 | -1 {
  if (override) return override & 1 ? -1 : 1;
  return (index + 1) * 2 <= count + (stem === 1 ? 1 : 0) ? 1 : -1;
}

export function spanStrokes(s: Mark, g: SpanGrid) {
  const kind = (s.parameters?.[5] ?? 0) & 127,
    curve = s.subtype === 64;
  const carry = s.tick < g.start;
  // F:1ff2a scans surviving spans at the first tick plus 96 file ticks.
  const from = carry ? g.start + 96 / (g.tickScale ?? 1) : s.tick;
  if (carry && ((!curve && kind >= 2) || s.endTick <= from)) return null;
  const half = g.step / 2,
    quarter = (a: number) => trunc((a * g.unit) / 4);
  const y = (s.yOffset ?? 0) * half;
  const x = carry
    ? g.leading
    : (s.tick === g.end ? g.right : g.left) +
      floor(((s.xOffset ?? 0) * g.unit) / 4);
  const through = s.endTick > g.end;
  const remaining = max(1 / (g.tickScale ?? 1), s.endTick - from);
  // Project the full shape past the break before clipping. Replacing its
  // endpoints with the margins makes a new peak or a closed wedge there.
  const x2 = through
    ? g.right +
      (from < g.end
        ? trunc(((g.right - x) * (s.endTick - g.end)) / (g.end - from))
        : 0)
    : g.right + quarter(((s.parameters?.[4] ?? 64) & 127) - 64);
  const elapsed = from - s.tick;
  const value = s.value & 127;
  const paths: Dot[][] = [];
  let solid: Dot[] | undefined;
  let wraps = false;
  if (curve) {
    // F:2008e..200b0 passes the projected start to FTN as a word.
    const projected = x - trunc(((x2 - x) * elapsed) / remaining);
    wraps = carry && word(projected) !== projected;
    const narrow = !!g.legacySlurs && wraps;
    const start = narrow ? word(projected) : projected;
    const end = y - ((s.parameters?.[5] ?? 64) - 64) * half;
    paths.push(
      ...slur(
        start,
        y,
        x2,
        end,
        y - (value - 64) * half,
        g.heavy ? 2 : 1,
        g.weight,
        narrow,
      ),
    );
  } else {
    const height = trunc(((value - (kind < 2 ? 0 : 64)) * half) / 2);
    if (kind === 3) {
      paths.push([
        [x, y - height],
        [x, y],
        [x2, y],
      ]);
      if (g.heavy)
        paths.push([
          [x + 1, y - height],
          [x + 1, y + 1],
          [x2, y + 1],
        ]);
    } else {
      const spread =
        kind === 0 && carry
          ? trunc((height * elapsed) / (remaining + elapsed))
          : 0;
      const a = kind === 1 ? x2 : x,
        b = kind === 1 ? x : x2;
      const dx = b - a,
        dy = -height + trunc(spread / 2);
      const sx =
        g.heavy && abs(dx) < abs(height - (spread - trunc(spread / 2))) ? 1 : 0;
      const sy = g.heavy && !sx ? 1 : 0;
      for (let pass = 0; pass <= (g.heavy ? 1 : 0); pass++) {
        const ox = sx * pass,
          oy = sy * pass;
        paths.push([
          [a + ox, y + oy - trunc(spread / 2)],
          [b + ox, y + oy - height],
        ]);
        if (kind < 2)
          paths.push([
            [a + ox, y + oy + spread - trunc(spread / 2)],
            [b + ox, y + oy + height],
          ]);
      }
      if (kind === 4 || kind === 5) {
        const scale = trunc((3 * half) / 2),
          div = max(8, abs(dx) + abs(dy));
        const u = dx * scale,
          v = dy * scale;
        const tip = (tx: number, ty: number): Dot[] => [
          [tx + trunc((v - 2 * u) / div), ty - trunc((2 * v + u) / div)],
          [tx, ty],
          [tx - trunc((v + 2 * u) / div), ty + trunc((u - 2 * v) / div)],
        ];
        const arrow = tip(b + sx, y - height + sy);
        if (kind === 5) solid = arrow;
        else {
          paths.push(arrow);
          if (g.heavy)
            paths.push(
              tip(
                b + sx - (abs(dy) >= abs(dx) ? 1 : 0),
                y - height + sy - (abs(dy) < abs(dx) ? 1 : 0),
              ),
            );
        }
      }
    }
  }
  return { paths, solid, x, y, carry, through, wraps };
}

type Strokes = NonNullable<ReturnType<typeof spanStrokes>>;
type Bounds = { left: number; right: number; top: number; bottom: number };

/** Draw only the visible part of a long line. This matters when a symbol
 * starts one tick before a page break and continues for many measures. */
export function spanInk(
  { paths, solid }: Pick<Strokes, "paths" | "solid">,
  clip: Bounds,
  tiles?: { strip: number; advance: number; origin: number },
) {
  const rows = new Map<number, number[]>();
  function dot(x: number, y: number) {
    if (x < clip.left || x > clip.right || y < clip.top || y > clip.bottom)
      return;
    let row = rows.get(y);
    if (!row) rows.set(y, (row = []));
    row.push(x);
  }
  // The previewer draws into a strip aligned to 16 dots, but moves
  // ahead by whole 32-dot words. Re-clip at each strip before stepping
  // the line. The original VDI also rounds negative slopes differently.
  const shift = (t: number) => (t <= -0.5 ? floor(t) : Math.round(t));
  function line(p: Dot, q: Dot) {
    if (!tiles) return segment(p, q, clip.left, clip.right);
    const { strip, advance, origin } = tiles;
    const first = max(clip.left, min(p[0], q[0]));
    const last = min(clip.right, max(p[0], q[0]));
    for (
      let l = floor((first + origin) / advance) * advance - origin;
      l <= last;
      l += advance
    ) {
      const lo = max(l, clip.left),
        hi = min(l + strip, clip.right);
      const left = lo,
        right = min(l + advance - 1, hi);
      let [a, b] = p,
        [c, d] = q;
      if (a < lo || a > hi) {
        const edge = max(lo, min(hi, a));
        if (a === c) continue;
        b += shift(((d - b) * (edge - a)) / (c - a));
        a = edge;
      }
      if (c < lo || c > hi) {
        const edge = max(lo, min(hi, c));
        if (c === a) continue;
        d = b + shift(((d - b) * (edge - a)) / (c - a));
        c = edge;
      }
      segment([a, b], [c, d], left, right);
    }
  }
  function segment([x, y]: Dot, [x2, y2]: Dot, left: number, right: number) {
    if (x > x2) {
      [x, x2] = [x2, x];
      [y, y2] = [y2, y];
    }
    const dx = x2 - x,
      dy = abs(y2 - y),
      sign = y2 >= y ? 1 : -1;
    if (dx >= dy) {
      const last = min(dx, right - x);
      for (let i = max(0, left - x); i <= last; i++)
        dot(x + i, y + sign * floor((i * dy + dx / 2) / (dx || 1)));
    } else {
      const last = min(dy, sign === 1 ? clip.bottom - y : y - clip.top);
      for (
        let i = max(0, sign === 1 ? clip.top - y : y - clip.bottom);
        i <= last;
        i++
      ) {
        const px = x + floor((i * dx + dy / 2) / dy);
        if (px >= left && px <= right) dot(px, y + sign * i);
      }
    }
  }
  for (const path of paths)
    for (let i = 1; i < path.length; i++) line(path[i - 1], path[i]);
  if (solid) {
    // Arrowheads are small. Include the perimeter as well as scanline fills.
    for (let j = 0; j < 3; j++) line(solid[j], solid[(j + 1) % 3]);
    const ys = solid.map((p) => p[1]);
    for (
      let y = max(clip.top, min(...ys));
      y <= min(clip.bottom, max(...ys));
      y++
    ) {
      const xs: number[] = [];
      for (let j = 0; j < 3; j++) {
        const [x1, y1] = solid[j],
          [x2, y2] = solid[(j + 1) % 3];
        if (y1 !== y2 && y >= min(y1, y2) && y <= max(y1, y2))
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
      const stop = min(clip.right, floor(max(...xs)));
      for (let x = max(clip.left, Math.ceil(min(...xs))); x <= stop; x++)
        dot(x, y);
    }
  }
  let path = "";
  for (const [y, row] of rows) {
    row.sort((a, b) => a - b);
    let x = row[0],
      tail = x;
    for (let i = 1; i <= row.length; i++) {
      if (i === row.length || row[i] > tail + 1) {
        path += `M${x} ${y}h${tail - x + 1}v1H${x}Z`;
        x = row[i];
      }
      tail = row[i];
    }
  }
  return path;
}
