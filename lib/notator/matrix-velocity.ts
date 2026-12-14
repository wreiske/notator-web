import type { Attack } from "./event-graphics";

export interface VelocityCursor {
  index: number;
  active: boolean;
  direction: -1 | 1;
}

export function velocityCursor(index: number): VelocityCursor {
  return { index, active: false, direction: 1 };
}

/** One dispatch of the VELOC branch at C:3d68c. Selecting an event and
 * selecting its velocity column each consume a dispatch. Keep the
 * original note as the baseline so a return to its velocity is a no-op.
 * A Ctrl press here is a confirmed button reset (C:37796), never hover. */
export function sampleVelocity(
  cursor: VelocityCursor,
  changes: Map<number, Attack>,
  note: Attack | undefined,
  buttons: number,
  reset: boolean,
): Attack | undefined {
  if (!note) return;
  const { index } = note;
  if (index !== cursor.index) {
    cursor.index = index;
    return;
  }
  if (!cursor.active) {
    cursor.active = true;
    return;
  }
  if (!(buttons & 3) && !reset) return;
  const before = changes.get(index)?.velocity ?? note.velocity;
  const both = (buttons & 3) === 3;
  if (!both && !reset) cursor.direction = buttons & 1 ? 1 : -1;
  const delta = cursor.direction * (both ? 10 : 1);
  const velocity = reset ? 1 : Math.max(1, Math.min(127, before + delta));
  if (velocity === before) return;
  const changed = { ...note, velocity };
  // The last touched note owns the readout and becomes the edit cursor.
  changes.delete(index);
  if (velocity !== note.velocity) changes.set(index, changed);
  return changed;
}

// GEM's first dispatch after switching modes waits for a redraw. Later
// presses reach the value sooner. At 71 Hz, left repeats approximately
// every 1.2 to 1.3 frames, right every 1.5 to 1.7 frames.
export function velocityDelay(scale: number, active: boolean, buttons: number) {
  const frames = (active ? 8 : 21) + (buttons === 2 ? 4.5 : 0);
  return Math.round((frames * (scale === 2 ? 1.1 : 1) * 1000) / 71);
}

export function velocityInterval(scale: number, buttons: number) {
  return buttons === 2 ? (scale === 2 ? 23 : 21) : scale === 2 ? 19 : 17;
}
