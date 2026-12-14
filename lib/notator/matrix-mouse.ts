import type { MatrixNote, SignatureChange } from "@/lib/son-parser/types";
import {
  barAt,
  matrixStep,
  matrixZoom,
  stroke,
  type Attack,
  type MatrixPoint,
  type MatrixStroke,
} from "./event-graphics";
import { FIRST_TICK, LAST_TICK } from "./event-list";

export type MatrixStamp = Pick<
  MatrixNote,
  "velocity" | "length" | "channel" | "index"
>;
export type MatrixCursor = { point: MatrixPoint; tick: number; top: number };
export type MatrixView = {
  top: number;
  scale: number;
  step: number;
  signatures: SignatureChange[];
  notes: readonly Attack[];
};
export type MatrixBrush = {
  stamp: MatrixStamp;
  edit: MatrixStroke;
  placed?: MatrixNote;
  view?: MatrixView;
};

function pageOrigin(
  tick: number,
  step: number,
  scale: number,
  signatures: SignatureChange[],
) {
  const bar = barAt(signatures, scale, tick);
  const beats = Math.max(
    0,
    Math.ceil((tick - bar.start - 142 * step) / bar.beat),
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
) {
  const { first, top, zoom } = state;
  const step = matrixStep(matrixZoom[zoom]);
  if (code === "KeyA" && shift) {
    return { ...state, first: first >= 60 ? first : Math.min(60, first + 12) };
  }
  if (code === "IntlBackslash" || code === "KeyZ") {
    const z = Math.max(
      0,
      Math.min(matrixZoom.length - 1, zoom + (shift ? 1 : -1)),
    );
    return {
      ...state,
      zoom: z,
      top: pageOrigin(top, matrixStep(matrixZoom[z]), scale, signatures),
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
  const target = shift ? next : pageOrigin(next, step, scale, signatures);
  return { ...state, top: Math.max(FIRST_TICK, Math.min(LAST_TICK, target)) };
}

// 8 MHz monochrome display. The input clock is independent of the
// browser display rate. These are estimates of GEM's sampling times
// (C:36b1e, C:3d5e8), measured in frames on the three-note test track.
const ms = (frames: number) =>
  Math.round((frames * 501 * 224 * 1000) / 8021247);
export function repeatDelay(
  scale: number,
  sampled: boolean,
  control: boolean,
  lifted = false,
) {
  const high = scale === 2;
  if (control) return ms(high ? 50.25 : 47);
  if (sampled) return ms(high ? 38.5 : 36);
  return ms(high ? 50.75 : lifted ? 47.5 : 47);
}

// Placing and lifting take different paths. Redrawing additional gates
// costs more. Bound the estimate outside the measured density range.
export function repeatInterval(
  scale: number,
  control: boolean,
  { edit, placed }: MatrixBrush,
) {
  const delta = edit.notes.length - edit.erase.length - (placed ? 1 : 0);
  const redraw = delta > 0 ? 4 : Math.max(-2, delta) * 0.6;
  if (control)
    return ms((scale === 2 ? 27.65 : 25.9) + (placed ? 0.6 : 0) + redraw);
  return ms((scale === 2 ? 25.7 : 24.1) + (placed ? -0.55 : 0) + redraw);
}

// After a deletion 3.21 moves the event cursor past the removed gate.
// C:3db9a tests two margins on the 142-row grid. C:3dcf0 resets the top to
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
  function check(n: MatrixNote) {
    if (n.fileTick >= end) next = Math.min(next, n.fileTick);
    last = Math.max(last, n.fileTick);
  }
  const erased = new Set(edit.erase);
  for (const n of view.notes) if (!erased.has(n.index)) check(n);
  for (const n of edit.notes) check(n);
  const tick = Number.isFinite(next) ? next : last;
  const span = 142 * step;
  if (!Number.isFinite(tick) || (tick + 17 >= top && tick + 32 < top + span))
    return view;
  const origin = pageOrigin(tick, step, scale, signatures);
  return { ...view, top: Math.min(LAST_TICK, Math.max(FIRST_TICK, origin)) };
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
    n.key === point.key &&
    n.fileTick <= tick &&
    tick < n.fileTick + Math.max(1, n.length ?? 0);
  const lifted = edit.notes.find(
    (n) => under(n) || (n.key === point.key && n.fileTick === point.fileTick),
  );
  if (lifted) {
    const { channel, velocity, length, copyFrom } = lifted;
    const changed = { ...edit, notes: edit.notes.filter((n) => n !== lifted) };
    return {
      stamp: { channel, velocity, length, index: copyFrom },
      edit: changed,
      view: afterLift(view, changed, lifted),
    };
  }
  const hit = view?.notes.find(
    (n) => under(n) && !edit.erase.includes(n.index),
  );
  if (hit) {
    const changed = { ...edit, erase: [...edit.erase, hit.index] };
    return { stamp: hit, edit: changed, view: afterLift(view, changed, hit) };
  }
  const { channel, velocity, length, index } = stamp;
  const placed = { ...point, channel, velocity, length, copyFrom: index };
  return {
    stamp,
    placed,
    edit: { ...edit, notes: [...edit.notes, placed] },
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
  // quick click. The second operation reverses the first at the snapped row.
  const first = hit
    ? liftInitial(hit, view)
    : sampleRightButton({ stamp, edit: stroke(), view }, cursor);
  return control ? sampleRightButton(first, cursor) : first;
}

function liftInitial(hit: Attack, view?: MatrixView) {
  const edit = { ...stroke(), erase: [hit.index] };
  return { stamp: hit, edit, view: afterLift(view, edit, hit) };
}

export function velocityDrag(enabled: boolean, alt: boolean, atari: boolean) {
  return enabled || (alt && !atari);
}
