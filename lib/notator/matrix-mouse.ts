import type {
  EventEdit,
  EventInfo,
  MatrixNote,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  barAt,
  matrixDrag,
  matrixStep,
  matrixZoom,
  stroke,
  type MatrixAxis,
  type Attack,
  type MatrixPoint,
  type MatrixStroke,
} from "./event-graphics";
import { firstAt, matrixHeight, matrixMilliseconds as ms } from "./matrix-redraw";
export { matrixHeight, repeatDelay, repeatInterval } from "./matrix-redraw";
import { FIRST_TICK, LAST_TICK } from "./event-list";

export type MatrixStamp = Pick<
  MatrixNote,
  "velocity" | "length" | "channel" | "index"
>;
// Carry only the three values stored by the Matrix into a subsequent
// edit. The old event index belongs to another revision and may now
// identify an unrelated event or the end of the track.
export function nextStamp(
  stamp: MatrixStamp | undefined,
): MatrixStamp | undefined {
  if (stamp?.length == null) return;
  const { channel, length, velocity } = stamp;
  return { channel, length, velocity };
}

// Only a newly deposited note opens a gap at the 3.21 edit cursor.
// A gate without its release needs the ordinary paired edit path.
export function stampCommand(edit: MatrixStroke, focus: number): EventEdit {
  if (
    !edit.notes.length ||
    edit.notes.some((n) => n.index != null || n.copyFrom != null)
  )
    return edit;
  return {
    ...edit,
    kind: "atariStamp",
    cursor: Math.max(0, edit.cursor ?? edit.erase.at(-1) ?? focus),
  };
}
export type MatrixCursor = { point: MatrixPoint; tick: number; top: number };
export type MatrixView = {
  first?: number;
  top: number;
  scale: number;
  step: number;
  rows?: number;
  signatures: SignatureChange[];
  notes: readonly Attack[];
  events?: readonly EventInfo[];
  /** Visible event rows apart from the pitched gates. */
  other?: readonly EventInfo[];
  /** Raw six-byte records before the track sentinel, including extensions. */
  records?: number;
  cursor?: number;
};
export type MatrixBrush = {
  stamp: MatrixStamp;
  edit: MatrixStroke;
  placed?: MatrixNote;
  /** A lift may move the scrollbar while the button is still down. */
  lifted?: MatrixNote;
  previous?: MatrixView;
  /** Ctrl dispatches twice. Keep the first action until the first delay. */
  firstAction?: MatrixBrush;
  view?: MatrixView;
};

/** C:3e47e. The program searches in track order. Each hit region spans
 * a full key column, with two extra rows at either end of the gate.
 * Start and length are converted to whole rows independently. */
function handleAt(
  note: MatrixNote,
  key: number,
  tick: number,
  top: number,
  step: number,
) {
  if (note.key !== key || note.fileTick < top - 768) return;
  const row = Math.trunc((tick - top) / step);
  const start = Math.trunc((note.fileTick - top) / step) - 2;
  const height = Math.trunc((note.length ?? step * 4) / step) + 4;
  const end = start + height;
  if (row < start || row > end) return;
  return note.length != null && row >= end - Math.min(16, height >> 2)
    ? "length"
    : "body";
}

export function matrixGrab(
  notes: readonly Attack[],
  key: number,
  tick: number,
  top: number,
  step: number,
) {
  for (const note of notes) {
    const handle = handleAt(note, key, tick, top, step);
    if (handle) return { note, handle };
  }
}

export type MatrixMotion = {
  x: number;
  y: number;
  axis?: MatrixAxis;
  note: Attack;
};

/** C:3d7a0–3d87e. Decide pitch before time. Movement of three pixels
 * or less cannot start a move. Holding both buttons reopens both axes
 * on each poll. Time is always measured from the initial click. */
export function mouseMotion(
  previous: MatrixMotion,
  source: Attack,
  initialY: number,
  x: number,
  y: number,
  buttons: number,
  first: number,
  top: number,
  step: number,
  snap: number,
): MatrixMotion {
  let { axis, note } = previous;
  let lastX = previous.x,
    lastY = previous.y;
  const dy = y - initialY;
  if (axis === "length" || axis === "velocity")
    return {
      axis,
      x,
      y,
      note: { ...source, ...matrixDrag(source, axis, dy, step, snap) },
    };
  const both = (buttons & 3) === 3;
  if (both) axis = undefined;
  if (axis !== "time" && Math.abs(x - lastX) > (axis ? 0 : 3)) {
    lastX = x;
    const key = first + Math.floor(x / 8);
    if (key > 0 && key < first + 62 && x >= 0 && key <= 127)
      note = { ...note, key };
    if (!both) axis = "pitch";
  }
  if (axis !== "pitch" && Math.abs(y - lastY) > (axis ? 0 : 3)) {
    lastY = y;
    const unit = Math.max(1, snap);
    const offset = source.fileTick - top + dy * step + Math.floor(unit / 4);
    const fileTick = top + offset - (offset % unit);
    note = {
      ...note,
      fileTick: Math.min(LAST_TICK, Math.max(FIRST_TICK, fileTick)),
    };
    if (!both) axis = "time";
  }
  return { x: lastX, y: lastY, note, axis };
}

/** C:20138–20144 and C:1e248. From the first row below the horizontal
 * rule the next list line starts nine display pixels down or eight up.
 * At this step, a new list line takes sixteen rows out of the Matrix. */
export function resizeMatrix(rows: number, delta: number) {
  const { min, max, step } = matrixHeight;
  const lines = Math.floor((Math.round(delta) + 7) / step);
  return Math.min(max, Math.max(min, rows - lines * step));
}

function pageOrigin(
  tick: number,
  step: number,
  scale: number,
  signatures: SignatureChange[],
  rows: number,
) {
  const bar = barAt(signatures, scale, tick);
  const beats = Math.max(
    0,
    Math.ceil((tick - bar.start - Math.max(0, rows - 2) * step) / bar.beat),
  );
  return Math.round(bar.start + beats * bar.beat);
}

/** C:3d8c2. Scan 96 is the ISO key next to left Shift. 99 and 100
 * are the two keypad parentheses, also mapped to Page Up/Down in Hatari.
 * Keep the web aliases available on a laptop keyboard. */
export function matrixNavigation(
  state: { top: number; first: number; zoom: number },
  code: string,
  shift: boolean,
  scale: number,
  signatures: SignatureChange[],
  rows: number = matrixHeight.normal,
) {
  const { first, top, zoom } = state;
  const step = matrixStep(matrixZoom[zoom]);
  // C:22d7e feeds the sign of the mouse increment directly into the
  // octave branch. Plain A is already consumed by the Arrange switch.
  if (code === "Lowest" || (code === "KeyA" && shift)) {
    const move = shift ? (first < 60 ? 12 : 0) : (first >= 12 ? -12 : 0);
    return { ...state, first: Math.min(66, first + move) };
  }
  if (code === "IntlBackslash" || code === "KeyZ") {
    const z = Math.max(
      0,
      Math.min(matrixZoom.length - 1, zoom + (shift ? 1 : -1)),
    );
    return {
      ...state,
      zoom: z,
      top: pageOrigin(top, matrixStep(matrixZoom[z]), scale, signatures, rows),
    };
  }
  const back = code === "NumpadParenLeft" || code === "PageUp";
  if (
    !back &&
    code !== "NumpadParenRight" &&
    code !== "PageDown" &&
    code !== "KeyC"
  )
    return;
  const bar = barAt(signatures, scale, top);
  const next =
    top + (back ? -1 : 1) * (shift ? 16 * step : bar.end - bar.start);
  const target = shift ? next : pageOrigin(next, step, scale, signatures, rows);
  return { ...state, top: Math.max(FIRST_TICK, Math.min(LAST_TICK, target)) };
}

export type MatrixFieldName = "lowest" | "zoom";

// C:22d90. Estimate the first repeat separately. At low magnification
// drawing a page takes longer, even on an almost empty track.
export function matrixFieldRepeat(
  field: MatrixFieldName,
  increase: boolean,
  zoom = 4,
  scale = 1,
) {
  const hi = scale === 2;
  if (field === "lowest") {
    return increase
      ? { delay: ms(hi ? 12.7 : 11.85), interval: ms(hi ? 6.52 : 6.33) }
      : { delay: ms(hi ? 17.73 : 16.4), interval: ms(hi ? 6.38 : 6.17) };
  }
  const next = Math.max(0, zoom + (increase ? 1 : -1));
  const interval = hi
    ? [5, 4.32, 4][next] ?? 3.52
    : [5.95, 4.55, 3.93][next] ?? 3.23;
  const delay = increase ? (hi ? 9.74 : 9.15) : (hi ? 15.23 : 14.05);
  return { delay: ms(delay), interval: ms(interval) };
}

// After a deletion 3.21 moves the event cursor past the removed gate.
// C:3db9a tests two margins inside the grid. C:3dcf0 resets the top to
// a bar and then advances by beats until the new cursor fits on the page.
function afterLift(
  view: MatrixView | undefined,
  edit: MatrixStroke,
  note: MatrixNote,
) {
  if (!view) return;
  const end = note.fileTick + (note.length ?? 0);
  const { top, step, scale, signatures } = view;
  let next = Infinity;
  let last = -Infinity;
  let cursor: number | undefined;
  function check(n: Pick<MatrixNote, "fileTick" | "index">) {
    if (n.fileTick >= end && n.fileTick < next) {
      next = n.fileTick;
      cursor = n.index;
    }
    // C:1faa0–1fabc backs up one visible row from the sentinel.
    // On a final chord this is the LAST attack at that time.
    if (n.fileTick > last ||
        (n.fileTick === last && (n.index ?? -1) > (cursor ?? -1))) {
      last = n.fileTick;
      if (!Number.isFinite(next)) cursor = n.index;
    }
  }
  const erased = new Set(edit.erase);
  for (const n of view.notes) if (!erased.has(n.index)) check(n);
  for (const n of edit.notes) check(n);
  // The event cursor can land on a controller, program or other
  // non-note row. A later row on another page changes the origin
  // for the very next dispatch of a held button.
  if (view.other?.length) {
    const i = firstAt(view.other, end);
    check(view.other[Math.min(i, view.other.length - 1)]);
  }
  const tick = Number.isFinite(next) ? next : last;
  const rows = view.rows ?? matrixHeight.normal;
  const span = (rows - 2) * step;
  if (!Number.isFinite(tick) || (tick + 17 >= top && tick + 32 < top + span))
    return { ...view, cursor };
  const origin = pageOrigin(tick, step, scale, signatures, rows);
  return { ...view, cursor, top: Math.min(LAST_TICK, Math.max(FIRST_TICK, origin)) };
}

/** Hit-test the unsnapped row, then place at the snapped position. The
 * current stroke can pass over several originals and its own fresh notes.
 * Retain only the net change for a single Rust edit and Undo. */
export function sampleRightButton(
  { stamp, edit, view }: MatrixBrush,
  cursor: MatrixCursor,
): MatrixBrush {
  const offset = view ? view.top - cursor.top : 0;
  const tick = cursor.tick + offset;
  const point = {
    key: cursor.point.key,
    fileTick: Math.max(
      FIRST_TICK,
      Math.min(LAST_TICK, cursor.point.fileTick + offset),
    ),
  };
  const under = (n: MatrixNote) =>
    view
      ? !!handleAt(n, point.key, tick, view.top, view.step)
      : n.key === point.key &&
        n.fileTick <= tick &&
        tick < n.fileTick + Math.max(1, n.length ?? 0);
  // C:3d5e8 performs a new hit test before snapping. On a coarse
  // grid, the snapped start can be more than two rows below the mouse.
  // A second press there adds another note at the same position.
  const lifted = edit.notes.find(
    (n) =>
      under(n) ||
      (!view && n.key === point.key && n.fileTick === point.fileTick),
  );
  if (lifted) {
    const { channel, velocity, length, copyFrom } = lifted;
    const changed = { ...edit, notes: edit.notes.filter((n) => n !== lifted) };
    return {
      stamp: { channel, velocity, length, index: copyFrom },
      edit: changed,
      previous: view,
      lifted,
      view: afterLift(view, changed, lifted),
    };
  }
  const hit = view?.notes.find(
    (n) => under(n) && !edit.erase.includes(n.index),
  );
  if (hit) {
    const changed = { ...edit, erase: [...edit.erase, hit.index] };
    return { stamp: hit, edit: changed, previous: view, lifted: hit, view: afterLift(view, changed, hit) };
  }
  const { channel, velocity, length, index } = stamp;
  // C:3d642 creates a fresh note using just these three fields. An
  // explicit note-off on the source stays there. The new gate ends in
  // Note On with zero velocity. Direct drawing can clone the whole pair.
  const placed = {
    ...point,
    channel,
    velocity,
    length,
    copyFrom: view && length != null ? undefined : index,
  };
  return {
    stamp,
    placed,
    edit: {
      ...edit,
      ...(!edit.notes.length && view?.cursor != null ? { cursor: view.cursor } : {}),
      notes: [...edit.notes, placed],
    },
    view,
  };
}

export function pressRightButton(
  cursor: MatrixCursor,
  stamp: MatrixStamp,
  hit: Attack | undefined,
  control: boolean,
  view?: MatrixView,
): MatrixBrush {
  // Control dispatches twice at the initial pointer position, even for a
  // quick click. The second operation tests the same unsnapped row.
  const first = hit
    ? liftInitial(hit, view)
    : sampleRightButton({ stamp, edit: stroke(), view }, cursor);
  return control ? { ...sampleRightButton(first, cursor), firstAction: first } : first;
}

function liftInitial(hit: Attack, view?: MatrixView) {
  const edit = { ...stroke(), erase: [hit.index] };
  return { stamp: hit, edit, previous: view, lifted: hit, view: afterLift(view, edit, hit) };
}

export function velocityDrag(enabled: boolean, alt: boolean, atari: boolean) {
  return enabled || (alt && !atari);
}
