import type { TrackEvent } from "@/lib/son-parser/types";

/** 3.21 updates the live layer independently of the old part under an overdub.
 * A relocate releases this layer's held notes before resetting the cursor. */
export type CycleUpdate = "retime" | "relocate";
interface Projection {
  events: TrackEvent[];
  nextEventIndex: number;
}

/** N:16da8 latches the next due tick. Timing edits in place leave it
 * alone. N:16128 repositions a reordered list, but the scheduler can
 * still be asleep until the old deadline. Never move dispatched data.
 * Mutates only the newly projected layer. */
export function updateCycleCursor(
  previous: Projection,
  next: Projection,
  update: CycleUpdate,
) {
  const old = previous.events[previous.nextEventIndex];
  if (!old) {
    next.nextEventIndex = next.events.length;
    return;
  }
  if (update === "retime") next.nextEventIndex = previous.nextEventIndex;
  const index = next.nextEventIndex;
  const pending = next.events[index];
  if (!pending) return;
  const tick =
    update === "relocate" ? Math.max(old.tick, pending.tick) : old.tick;
  // The first item can hold up following notes. Preserve source order
  // when several events become due together.
  pending.tick = tick;
  for (
    let i = index + 1;
    i < next.events.length && next.events[i].tick < tick;
    i++
  )
    next.events[i].tick = tick;
}
