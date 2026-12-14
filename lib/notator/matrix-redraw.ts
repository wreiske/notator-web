import type { MatrixBrush, MatrixCursor, MatrixView } from "./matrix-mouse";

export const matrixHeight = {
  min: 0,
  normal: 144,
  max: 256,
  step: 16,
} as const;

// 8 MHz monochrome display. The input clock is independent of the
// browser display rate. These are estimates of GEM's sampling times
// (C:36b1e, C:3d5e8), measured in frames on the three-note test track.
export const matrixMilliseconds = (frames: number) =>
  Math.round((frames * 501 * 224 * 1000) / 8021247);

export function firstAt(rows: readonly { fileTick: number }[], tick: number) {
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].fileTick < tick) low = mid + 1;
    else high = mid;
  }
  return low;
}

function listSize(view: MatrixView) {
  return view.notes.length + (view.other?.length ?? 0) / 2;
}

// C:18078 reads the length counted at C:18116. GEM uses thousandths
// with a special minimum thumb. C:41118 skips wind_set(WF_VSLSIZE)
// if a change of length leaves the rounded thumb size alone.
function scrollThumb(lines: number, records: number) {
  const size = Math.floor((1000 * lines) / Math.max(1, records - 1));
  return size < 16 ? -1 : Math.min(1000, size);
}

// The slider position has its own GEM call, independent of the size.
// C:180c6 limits the position from below. C:41122 pins a full thumb.
function slide(capacity: number, records: number, index: number) {
  if (scrollThumb(capacity, records) === 1000) return 0;
  return Math.max(1, Math.floor((1000 * index) / Math.max(1, records - 1)));
}

function firstIndex(rows: readonly { index: number }[], index: number) {
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].index < index) low = mid + 1;
    else high = mid;
  }
  return low;
}

// C:1fc0e opens a gap, then N:1551c compares adjacent events. Among
// simultaneous notes a higher key can move past lower keys. A controller
// can stop that walk. This is only for timing. Rust orders the saved data.
function placementIndex(view: MatrixView, tick: number, key: number) {
  const events = view.events;
  if (!events)
    return firstAt(view.notes, tick) * 2 + firstAt(view.other ?? [], tick);
  let i = firstAt(events, tick);
  const end = Math.min(events.length, i + 384);
  while (
    i < end &&
    events[i].fileTick === tick &&
    (events[i].status === 9 || events[i].status === 4) &&
    events[i].data1 < key
  )
    i++;
  return i;
}

const bounded = (count: number) => Math.max(0, Math.min(768, count));
type Action = "first" | "second" | "repeat";

/** Measure the work on BOTH sides of C:3d5e8. Hit testing, sorting
 * and finding the release use the previous page. C:3e0d4 draws the
 * new page after a lift. Ctrl can do both before the first auto-repeat.
 * The counts can be checked directly with ORACLE_MATRIX_INPUT=redraw. */
export function matrixRedraw(
  brush: MatrixBrush,
  cursor: MatrixCursor,
  control: boolean,
  action: Action,
) {
  const view = brush.view;
  if (!view) throw new Error("A Matrix redraw requires the visible page.");
  const old = brush.previous ?? view;
  const { notes, top, step, scale, events } = view;
  const other = view.other ?? [];
  const high = scale === 2;
  const rows = view.rows ?? matrixHeight.normal;
  const capacity = (matrixHeight.max - rows) / matrixHeight.step;
  const half = Math.floor(capacity / 2);
  const span = Math.max(0, rows - 2) * step;
  const end = top + span;
  const pitch = view.first ?? 36;
  const placed = !!brush.placed;
  const gate = brush.placed ?? brush.lifted;
  const tick = gate?.fileTick ?? old.top + cursor.point.fileTick - cursor.top;
  const length = gate?.length ?? 95 * scale;
  const start =
    gate?.index ?? placementIndex(old, tick, gate?.key ?? cursor.point.key);
  const at = (t: number) =>
    events ? firstAt(events, t) : 2 * firstAt(notes, t) + firstAt(other, t);
  const through = at(tick + length);
  const previous = placed ? (old.cursor ?? 0) : start;
  const count = events?.length ?? 2 * notes.length + other.length;
  const focus = placed
    ? start
    : (view.cursor ?? Math.min(through, Math.max(0, count - 1)));
  const delta =
    brush.edit.notes.length - brush.edit.erase.length - Number(placed);
  const shorter = Math.max(0, (view.records ?? count) + 2 * delta);
  const before = shorter + (placed ? 0 : 2);
  const after = shorter + (placed ? 2 : 0);
  const resize = scrollThumb(capacity, before) !== scrollThumb(capacity, after);
  const scroll =
    slide(capacity, before, previous) !== slide(capacity, after, focus);
  const preceding = firstIndex(notes, focus) + firstIndex(other, focus);
  const following = notes.length + other.length - preceding - Number(!placed);
  const left = Math.min(half, preceding);
  const right = Math.min(half, Math.max(0, following));

  // C:3e286 stops before the two reserved rows. C:3e1de asks trap
  // 8/$1d for each in-range attack. The partner index accounts for
  // every intervening release, controller and other lead record.
  const columns = new Set<number>();
  const erased = new Set(brush.edit.erase);
  let gates = 0,
    scanned = 0;
  function draw(key: number, distance: number) {
    if (key < pitch || key >= pitch + 62) return;
    gates++;
    columns.add(key);
    scanned += Math.max(1, bounded(distance));
  }
  const from = firstAt(notes, top);
  const limit = Math.min(firstAt(notes, end), from + 384);
  for (let i = from; i < limit; i++) {
    const n = notes[i];
    if (erased.has(n.index)) continue;
    draw(n.key, (events?.[n.index]?.partner ?? count) - n.index);
  }
  for (const n of brush.edit.notes.slice(-384)) {
    if (n.fileTick < top || n.fileTick >= end) continue;
    const distance =
      n === brush.placed
        ? through - start
        : at(n.fileTick + (n.length ?? length)) - at(n.fileTick);
    draw(n.key, distance + 1 + Math.max(0, delta));
  }

  // Frame estimates from the 8 MHz monochrome runs. C:3e4b2 starts
  // the hit test 768 ticks above the old page. C:3e5f8 includes the
  // last tick. A hit can stop at the matching note instead.
  const origin = at(top);
  const past = at(end);
  const hitFrom = at(old.top - 768);
  const hitEnd = placed ? at(old.top + span + 1) : start;
  const hadNotes = firstAt(notes, old.top + span) > firstAt(notes, old.top);
  const pages =
    0.0076 * bounded(hitEnd - hitFrom) +
    (high ? 0.0141 : 0.0109) * bounded(past - origin) +
    0.0046 * bounded(origin) +
    0.0015 * bounded(count - past) +
    (hadNotes ? 0.29 : 0) +
    (other.length ? 0.38 : 0) +
    (old.top !== top ? 0.14 : 0);
  const grid =
    0.06 * gates +
    0.057 * columns.size +
    (high ? 0.00363 : 0.00317) * scanned +
    (high ? 0.081 : 0.093) * Math.max(-4, Math.min(8, step - 8)) +
    (step === 6 || step === 12 ? 0.35 : 0);

  // A blank line does not require any text. C:4114c and C:41172
  // each call GEM once if the corresponding rounded value changed.
  const list =
    (placed ? 0.67 : 0.89) * left +
    0.48 * right -
    (right < half ? 0.56 : 0) -
    (right + 1 < half ? 0.25 : 0) +
    (focus >= count - 1 ? 0.15 : 0) +
    (high ? 1.78 : 1.59) * (Number(resize) + Number(scroll));
  // The insertion gap starts at the previous cursor. A lift removes
  // the release and the attack separately before moving to a list row.
  const search = placed
    ? 0.01 * (bounded(through) - bounded(previous)) +
      0.0047 * bounded(Math.abs(start - previous))
    : 0.01 * bounded(through) + 0.0134 * (bounded(through) - bounded(focus));
  const tied = events && start > 0 && events[start - 1]?.fileTick === tick;
  let base =
    (high ? 23.92 : 21.94) +
    (control ? (high ? 2.58 : 2.42) : 0) -
    (placed ? (high ? 0.86 : 0.58) : 0) -
    (tied ? 0.08 : 0);
  if (action === "first") base += control ? -3.38 : high ? 12.79 : 11.65;
  if (action === "second") base -= 2.5;
  const frames = Math.min(
    base + 80,
    Math.max(
      12,
      base +
        pages +
        grid +
        list +
        search +
        0.35 * Math.max(0, Math.min(8, delta)),
    ),
  );
  return { frames, gates, resize, scroll };
}

export function repeatDelay(
  scale: number,
  sampled: boolean,
  control: boolean,
  lifted = false,
  brush?: MatrixBrush,
  cursor?: MatrixCursor,
) {
  const high = scale === 2;
  const start = control
    ? high
      ? 50.25
      : 47
    : sampled
      ? high
        ? 38.5
        : 36
      : high
        ? 50.75
        : lifted
          ? 47.5
          : 47;
  const view = brush?.view;
  if (!view || !cursor || !brush) return matrixMilliseconds(start);
  if (listSize(view) <= 3)
    return matrixMilliseconds(
      start +
        (listSize(view) - 3) * (control ? 1 : 0.5) +
        (view.other?.length && control ? 1.4 : 0),
    );
  const first = brush.firstAction ?? brush;
  const delay = matrixRedraw(first, cursor, control, "first").frames;
  const second = brush.firstAction
    ? matrixRedraw(brush, cursor, control, "second").frames
    : 0;
  // A normal press waits through fifteen idle polls. Ctrl skips them,
  // as does the short path when a sampled gate is already available.
  const polls = control ? 0.51 : sampled ? 0.75 : high ? 12.81 : 11.81;
  return matrixMilliseconds(polls + delay + second);
}

export function repeatInterval(
  scale: number,
  control: boolean,
  brush: MatrixBrush,
  cursor?: MatrixCursor,
) {
  const { edit, placed, view } = brush;
  const delta = edit.notes.length - edit.erase.length - (placed ? 1 : 0);
  if (view && cursor && listSize(view) > 3 && listSize(view) + delta > 3)
    return matrixMilliseconds(
      matrixRedraw(brush, cursor, control, "repeat").frames,
    );
  // Short lists fit in the event pane. Only the line count changes.
  const change = delta + (view ? listSize(view) : 3) - 3;
  const redraw = change > 0 ? 4 : Math.max(-3, change) * 0.6;
  const traffic = view?.other?.length && !placed ? 1 : 0;
  if (control)
    return matrixMilliseconds(
      (scale === 2 ? 27.65 : 25.9) + (placed ? 0.6 : 0) + redraw + traffic,
    );
  return matrixMilliseconds(
    (scale === 2 ? 25.7 : 24.1) + (placed ? -0.55 : 0) + redraw + traffic,
  );
}
