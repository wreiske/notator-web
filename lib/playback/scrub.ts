import type { ArrangementEntry, PlayTrack } from "@/lib/son-parser/types";

export interface ScrubAttack {
  tick: number;
  slot: number;
  port: number;
  channel: number;
  note: number;
  velocity: number;
}

/** Crossing a boundary sounds the attack once in either direction. Skip
 * distant notes after a large pointer jump. Never replay controller traffic
 * or dumps when a musician is auditioning the bar ruler. */
export function scrubNotes(
  rows: ArrangementEntry[],
  read: (row: number) => PlayTrack[],
  from: number,
  to: number,
  audible: (slot: number) => boolean,
): ScrubAttack[] {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
  const backwards = from > to;
  const start = backwards ? Math.min(from, to + 96) : Math.max(from, to - 96);
  const low = Math.min(start, to),
    high = Math.max(start, to);
  const out: ScrubAttack[] = [];
  let i = rows.findLastIndex((e) => e.tickPosition <= low);
  for (i = Math.max(0, i); i < rows.length; i++) {
    const row = rows[i],
      base = row.tickPosition;
    if (base > high) break;
    if (base + row.lengthTicks <= low) continue;
    for (const track of read(i)) {
      if (!audible(track.slot)) continue;
      const events = track.events;
      let a = 0,
        b = events.length;
      while (a < b) {
        const mid = (a + b) >>> 1;
        if (base + events[mid].tick < low) a = mid + 1;
        else b = mid;
      }
      for (let j = a; j < events.length; j++) {
        const e = events[j],
          tick = base + e.tick;
        if (tick > high) break;
        if (
          (start !== to && tick === start) ||
          e.type !== "note_on" ||
          !e.velocity
        )
          continue;
        out.push({
          tick,
          slot: track.slot,
          port: track.port ?? 0,
          channel: track.eventChannels?.[j] ?? track.channel,
          note: e.note,
          velocity: e.velocity,
        });
      }
    }
  }
  return out.sort((a, b) => (backwards ? b.tick - a.tick : a.tick - b.tick));
}
