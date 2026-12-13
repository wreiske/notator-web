import type {
  EventEdit,
  EventInfo,
  MatrixNote,
  SignatureChange,
} from "@/lib/son-parser/types";
import { FIRST_TICK, LAST_TICK } from "./event-list";
import { signatureAtTick } from "./format";

export const matrixZoom = [16, 32, 48, 64, 96, 128, 192, 256, 384, 768];
export const matrixSnap = [4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 384];
export type MatrixStroke = Extract<EventEdit, { kind: "matrix" }>;
export type MatrixPoint = { key: number; fileTick: number };
export type Attack = MatrixNote & { index: number };

export function attack(e?: EventInfo): e is EventInfo & { status: 9 } {
  return e?.status === 9 && e.data2 > 0;
}
export function matrixSource(
  events: EventInfo[],
  index: number,
): Attack | undefined {
  let item = events[index];
  if (item?.note && !attack(item) && item.partner != null)
    item = events[item.partner];
  if (!attack(item)) return;
  const end = item.partner == null ? undefined : events[item.partner]?.fileTick;
  if (end != null && end < item.fileTick) return;
  return {
    index: item.index,
    fileTick: item.fileTick,
    key: item.data1,
    velocity: item.data2,
    channel: item.channel,
    length: end != null ? end - item.fileTick : undefined,
  };
}
export function stampDefaults(scale: number, channel: number) {
  return { velocity: 80, length: 95 * scale, channel };
}

// The Matrix zoom counts rows in a 768-tick whole note, even in a 1536
// file. Graphic beams instead use a constant 96 columns per musical whole.
export function matrixStep(zoom: number) {
  return 768 / zoom;
}
export function snapTick(tick: number, unit: number) {
  return Math.floor(tick / Math.max(1, unit)) * Math.max(1, unit);
}
export function matrixPoint(
  left: number,
  top: number,
  x: number,
  y: number,
  zoom: number,
  snap: number,
) {
  return {
    key: Math.min(127, Math.max(0, left + Math.floor(x / 8))),
    fileTick: Math.max(
      FIRST_TICK,
      Math.min(
        LAST_TICK,
        snapTick(top + Math.floor(y) * matrixStep(zoom), snap),
      ),
    ),
  };
}
export function barAt(
  signatures: SignatureChange[],
  scale: number,
  tick: number,
) {
  const sig = signatureAtTick(signatures, tick / scale);
  const barTicks = Math.max(1, Math.round(sig.barTicks * scale));
  const beat = barTicks / Math.max(1, sig.numerator);
  const number = Math.floor((tick - Math.round(sig.tick * scale)) / barTicks);
  const start = Math.round(sig.tick * scale) + number * barTicks;
  return {
    bar: sig.bar + number + 1,
    start,
    end: start + barTicks,
    beat,
    count: sig.numerator,
    barTicks,
  };
}

export function matrixLines(
  signatures: SignatureChange[],
  scale: number,
  start: number,
  span: number,
  snap: number,
) {
  const step = Math.max(1, snap);
  const lines: { tick: number; label?: string; beat?: boolean }[] = [];
  const end = Math.min(LAST_TICK, start + span);
  for (let at = start; at <= end;) {
    const bar = barAt(signatures, scale, at);
    const marks = new Map<number, { label?: string; beat?: boolean }>();
    for (
      let t = snapTick(at, step);
      t < Math.min(end + 1, bar.end);
      t += step
    ) {
      if (t >= at) marks.set(t, {});
    }
    for (let n = 0; n < bar.count; n++) {
      const tick = Math.round(bar.start + n * bar.beat);
      if (tick >= at && tick <= end)
        marks.set(tick, {
          beat: true,
          label: n
            ? undefined
            : bar.bar < 1
              ? "−" + (1 - bar.bar)
              : String(bar.bar),
        });
    }
    for (const [tick, mark] of marks) lines.push({ tick, ...mark });
    at = bar.end;
  }
  return lines.sort((a, b) => a.tick - b.tick);
}

export type MatrixAxis = "time" | "pitch" | "length" | "velocity";
export function axisFor(dx: number, dy: number): MatrixAxis | undefined {
  if (Math.abs(dx) >= 4) return "pitch";
  if (Math.abs(dy) >= 1) return "time";
}
export function matrixDrag(
  note: Attack,
  axis: MatrixAxis,
  delta: number,
  step: number,
  snap: number,
): MatrixNote {
  const next = { ...note };
  if (axis === "pitch")
    next.key = Math.max(0, Math.min(127, note.key + Math.round(delta / 8)));
  if (axis === "time")
    // 3.21 moves to the next cell in the final quarter of a snap interval.
    next.fileTick = snapTick(
      note.fileTick + Math.round(delta) * step + Math.floor(snap / 4),
      snap,
    );
  if (axis === "length")
    next.length = Math.max(0, (note.length ?? 0) + Math.round(delta) * step);
  if (axis === "velocity")
    next.velocity = Math.max(
      1,
      Math.min(127, note.velocity - Math.round(delta)),
    );
  return next;
}
export function stroke(...notes: MatrixNote[]): MatrixStroke {
  return { kind: "matrix", notes, erase: [] };
}

// C:36b1e–36bc6 counts mouse polls between actions. The actual delay
// depends on the time to redraw the editor. Use a steady browser cadence
// within the measured range and never replay a backlog after a slow frame.
export const matrixRepeat = { delay: 660, interval: 330 } as const;

/** A stationary right press alternates between lifting and depositing.
 * Keep at most one point, even after a long hold. Movement can continue
 * the same stroke from the visible state. */
export function rightButtonPoints(
  point: MatrixPoint,
  lift: Attack | undefined,
  replace: boolean,
  repeats = 0,
): MatrixPoint[] {
  const depositFirst = !lift || replace;
  return depositFirst !== (repeats % 2 === 1) ? [point] : [];
}

/** Right click lifts an existing note. A drag deposits it again. The last
 * sampled note supplies length, velocity and channel when drawing in space. */
export function paintNotes(
  points: MatrixPoint[],
  stamp: Pick<MatrixNote, "velocity" | "length" | "channel" | "index">,
  lift?: Attack,
  toggle = false,
): MatrixStroke {
  const result = stroke();
  if (lift) result.erase.push(lift.index);
  const source = lift ?? stamp;
  const { velocity, length, channel } = source;
  for (const point of points) {
    const prev = result.notes.at(-1);
    const next = {
      ...point,
      velocity,
      length,
      channel,
      copyFrom: source.index,
    };
    // A deliberate right-button sample inside a freshly drawn gate lifts
    // it again. Draw mode slides the gate along the key instead.
    if (toggle) {
      const i = result.notes.findIndex(
        (n) =>
          n.key === point.key &&
          point.fileTick >= n.fileTick &&
          point.fileTick < n.fileTick + Math.max(1, n.length ?? 0),
      );
      if (i !== -1) {
        result.notes.splice(i, 1);
        continue;
      }
    }
    if (
      !toggle &&
      prev &&
      prev.key === point.key &&
      Math.abs(point.fileTick - prev.fileTick) < Math.max(1, length ?? 0)
    ) {
      result.notes[result.notes.length - 1] = next;
    } else result.notes.push(next);
  }
  return result;
}

/** Graphic event rows have a fixed horizontal resolution. The hand moves by
 * a relative displacement, the length handle points at an absolute end. */
export function beamMove(
  e: EventInfo,
  delta: number,
  scale: number,
  snap: number,
): EventEdit {
  return {
    kind: "set",
    index: e.index,
    field: "fileTick",
    // These beams draw whole 1/96 columns. The snap lead is likewise
    // rounded down to a whole column before moving the event.
    value: snapTick(
      e.fileTick +
        (Math.round(delta) + Math.floor(snap / (32 * scale))) * 8 * scale,
      snap,
    ),
  };
}
export function beamGate(
  note: Attack,
  column: number,
  barStart: number,
  scale: number,
) {
  const unit = 8 * scale;
  return Math.max(
    0,
    Math.round(column) * unit - snapTick(note.fileTick - barStart, unit),
  );
}
export function beamLasso(
  events: EventInfo[],
  rows: EventInfo[],
  length: number,
) {
  const notes: MatrixNote[] = [];
  for (const row of rows) {
    if (!attack(row)) continue;
    const note = matrixSource(events, row.index);
    if (note) notes.push({ ...note, length });
  }
  return stroke(...notes);
}
