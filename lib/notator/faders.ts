import type {
  Fader,
  FaderMove,
  FaderTrack,
  RmgTemplate,
} from "@/lib/son-parser/types";
import { ccNames } from "./event-list";

export type Assignment = Pick<Fader, "status" | "number">;
export const channels = Array.from({ length: 16 }, (_, i) => i);
export const faderLimit = 65536;

export function faderTitle({ status, number }: Assignment) {
  switch (status) {
    case 7:
      return number < 9
        ? `Fader bank ${number - 4}`
        : `Knob bank ${number - 8}`;
    case 10:
      return `Key pressure ${number}`;
    case 11:
      return ccNames[number] ?? `Control ${number}`;
    case 12:
      return "Program";
    case 13:
      return "Channel pressure";
    case 14:
      return "Pitch bend";
  }
}

export function matchesControl(a: Assignment, b: Assignment) {
  return a.status === b.status && a.number === b.number;
}

export function initialPosition(a: Assignment): number {
  if (a.status === 7 && a.number >= 9) return 0;
  if (a.status === 14 || (a.status === 11 && [8, 10].includes(a.number)))
    return 64;
  if (a.status === 11 && ![7, 11].includes(a.number)) return 0;
  return 127;
}

export function faderRange(template?: RmgTemplate) {
  if (!template) return [0, 127] as const;
  if (template.switchMode) return [0, 1] as const;
  const a = template.minOrOff & 127,
    b = template.maxOrOn & 127;
  return [Math.min(a, b), Math.max(a, b)] as const;
}

export function faderValue(raw: number, template?: RmgTemplate) {
  const [min, max] = faderRange(template);
  return Math.max(min, Math.min(max, Math.round(raw)));
}

// Send the primary first, then its linked peers in channel order. A
// clipped peer keeps the same starting position throughout the drag.
export function linkedPositions(
  initial: number[],
  channel: number,
  value: number,
  mask: number,
  templates?: RmgTemplate[],
) {
  const next = faderValue(value, templates?.[channel]);
  const updates: [number, number][] = [[channel, next]];
  if (mask & (1 << channel))
    for (const peer of channels)
      if (peer !== channel && mask & (1 << peer)) {
        updates.push([
          peer,
          faderValue(
            initial[peer] + next - initial[channel],
            templates?.[peer],
          ),
        ]);
      }
  return updates;
}

export function snapshotValues(values: number[], mask: number) {
  return channels.map((c) => (mask & (1 << c) ? values[c] : null));
}

export function recallValues(
  values: (number | null)[],
  templates?: RmgTemplate[],
) {
  const updates: [number, number][] = [];
  values.forEach((v, c) => {
    if (v != null) updates.push([c, faderValue(v, templates?.[c])]);
  });
  return updates;
}

/** Index once on a track change. Reading a frame never scans the song
 * or emits MIDI. When a loop wraps, retain the previous pass's last
 * value until the first controller for this pass is reached. */
export function controlHistory(track: FaderTrack | null, control: Assignment) {
  const byChannel = channels.map(() => [] as FaderMove[]);
  for (const m of track?.moves ?? []) {
    if (matchesControl(m.fader, control)) byChannel[m.fader.channel].push(m);
  }
  for (const lane of byChannel) lane.sort((a, b) => a.fileTick - b.fileTick);
  return byChannel;
}

export function lastMove(lane: FaderMove[], at: number) {
  let a = 0,
    b = lane.length;
  while (a < b) {
    const mid = (a + b) >>> 1;
    if (lane[mid].fileTick <= at) a = mid + 1;
    else b = mid;
  }
  return lane[a - 1] as FaderMove | undefined;
}

export function faderMessageError(e: unknown) {
  return e instanceof Error ? e.message : "The faders could not be saved.";
}
