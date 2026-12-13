import type {
  EditedNote,
  RollNote,
  RollSnapshot,
  SongData,
  Track,
  TrackEvent,
} from "../son-parser/types";
import { trackInputTarget } from "./track-selection";

export interface EditorNote {
  id: number;
  eventIndex?: number;
  copyFrom?: number;
  channel?: number;
  releaseVelocity?: number;
  viaNoteOn?: boolean;
  openEnd?: boolean;
  note: number;
  velocity: number;
  startTick: number;
  endTick: number;
}

/** Focus the busiest visible register when a short grid cannot show every
 * pitch. A single high cymbal or low pickup should not displace the part. */
export function rollCenterPitch(notes: readonly Pick<EditorNote, "note">[], rows: number) {
  if (!notes.length) return 66;
  const hits = new Uint32Array(128);
  let low = 127, high = 0;
  for (const { note } of notes) {
    hits[note]++;
    low = Math.min(low, note);
    high = Math.max(high, note);
  }
  const midpoint = (low + high) / 2;
  const span = Math.max(1, Math.floor(rows));
  if (span > high - low) return midpoint;
  let count = 0, best = -1, center = midpoint;
  for (let top = low; top <= high; top++) {
    count += hits[top];
    if (top - span >= low) count -= hits[top - span];
    if (top - low + 1 < span) continue;
    const candidate = top - (span - 1) / 2;
    if (count > best || (count === best && Math.abs(candidate - midpoint) < Math.abs(center - midpoint))) {
      best = count;
      center = candidate;
    }
  }
  return center;
}

/** Pin the actual file slot. The compact track list may change every row. */
export function pianoRollTarget(
  song: SongData,
  track: Track,
  rowIndex: number,
  patternLength?: number | null,
) {
  const pattern = song.activePatternIndex;
  const target = trackInputTarget(song, pattern, track.trackIndex);
  if (!target || target.source?.slot !== track.slot) return null;
  const row = song.arrangement[rowIndex];
  const chain = row?.chains.find((c) => c.pattern === pattern);
  const length = row
    ? row.lengthTicks || row.length * song.ticksPerMeasure
    : patternLength || song.totalTicks;
  const delay =
    (track.params.delay || 0) / Math.max(1, song.fileTickScale || 1);
  return {
    track,
    pattern,
    filePattern: target.pattern,
    fileTrack: target.track,
    rowIndex,
    base: row?.tickPosition ?? 0,
    length: length || 4 * song.ticksPerMeasure,
    // A continued chain can start a row halfway through a loop. Positive
    // delay shifts a note later. Track delay is in file ticks, not view ticks.
    offset: (chain?.offsetTicks ?? 0) - delay,
    rowMuted: !!(
      chain &&
      (track.trackIndex >= 16 ? (chain.muteMaskHi ?? 0) : chain.muteMask) &
        (1 << target.track)
    ),
  };
}

export type PianoRollTarget = NonNullable<
  ReturnType<typeof pianoRollTarget>
> & {
  roll: RollSnapshot;
};

export function rollNotes(roll: RollSnapshot, length: number): EditorNote[] {
  const scale = roll.fileTickScale;
  return roll.notes.map((n, i) => ({
    id: i + 1,
    eventIndex: n.eventIndex,
    channel: n.channel,
    note: n.key,
    velocity: n.velocity,
    viaNoteOn: n.viaNoteOn,
    releaseVelocity: n.releaseVelocity,
    openEnd: n.endFileTick == null,
    startTick: n.startFileTick / scale,
    endTick:
      n.endFileTick == null
        ? Math.max((n.startFileTick + 1) / scale, length)
        : n.endFileTick / scale,
  }));
}

export function rollEdits(notes: EditorNote[], roll: RollSnapshot): RollNote[] {
  const scale = roll.fileTickScale;
  return notes.map((n) => ({
    eventIndex: n.eventIndex,
    copyFrom: n.copyFrom,
    startFileTick: Math.round(n.startTick * scale),
    endFileTick: n.openEnd ? undefined : Math.round(n.endTick * scale),
    key: n.note,
    velocity: n.velocity,
    channel: n.channel ?? roll.defaultChannel,
    viaNoteOn: n.viaNoteOn ?? true,
    releaseVelocity: n.releaseVelocity ?? 0,
  }));
}

export function appendTake(roll: RollSnapshot, take: EditedNote[]): RollNote[] {
  const scale = roll.fileTickScale;
  return [
    ...roll.notes,
    ...take.map((n) => ({
      startFileTick: Math.round(n.start * scale),
      endFileTick: Math.round(n.end * scale),
      key: n.key,
      velocity: n.velocity,
      channel: n.channel ?? roll.defaultChannel,
      viaNoteOn: n.viaNoteOn ?? !n.releaseVelocity,
      releaseVelocity: n.releaseVelocity ?? 0,
    })),
  ];
}

/** Use the actual source event as a template even after another paste or cut. */
export function copyNotes(
  notes: EditorNote[],
  start: number,
  loop: number,
  nextId: number,
) {
  const base = notes.reduce((a, n) => Math.min(a, n.startTick), Infinity);
  return notes.map((n, i) => ({
    ...moveNote(n, start + n.startTick - base, loop),
    id: nextId + i,
    eventIndex: undefined,
    copyFrom: n.eventIndex ?? n.copyFrom,
  }));
}

/** Same-key notes are paired LIFO as in Rust view::notes_by_key. Never
 * discard attacks past P_FLAG: they can be heard again if looping is removed. */
export function resolveNotes(events: TrackEvent[], end: number): EditorNote[] {
  const notes: EditorNote[] = [];
  const pending = new Map<number, EditorNote[]>();
  for (const ev of events) {
    if (ev.type !== "note_on" && ev.type !== "note_off") continue;
    if (ev.type === "note_on" && ev.velocity > 0) {
      const note = {
        id: notes.length + 1,
        note: ev.note,
        velocity: ev.velocity,
        startTick: ev.tick,
        endTick: Math.max(ev.tick + 1, end),
      };
      notes.push(note);
      const stack = pending.get(ev.note) ?? [];
      stack.push(note);
      pending.set(ev.note, stack);
    } else {
      const note = pending.get(ev.note)?.pop();
      if (note) note.endTick = ev.tick;
    }
  }
  return notes;
}

export function toEditedNotes(notes: EditorNote[]): EditedNote[] {
  return notes.map((n) => ({
    start: n.startTick,
    end: n.endTick,
    key: n.note,
    velocity: n.velocity,
  }));
}

export function sourceTick(tick: number, loopTicks: number) {
  return loopTicks > 0
    ? ((tick % loopTicks) + loopTicks) % loopTicks
    : Math.max(0, tick);
}

/** Map a Source ruler position into the current pass, or the nearest pass
 * containing it when a row begins or ends partway through the loop. */
export function sourceToEntry(
  tick: number,
  entryTick: number,
  { length, offset, track }: PianoRollTarget,
) {
  const loop = track.loopTicks;
  if (!loop) return tick - offset;
  if (tick >= loop) return null;
  const first = Math.max(0, Math.ceil((offset - tick) / loop));
  const last = Math.ceil((length + offset - tick) / loop) - 1;
  if (last < first) return null;
  const pass = Math.floor((entryTick + offset) / loop);
  return tick + Math.max(first, Math.min(last, pass)) * loop - offset;
}

export function moveNote(note: EditorNote, tick: number, loopTicks: number) {
  const startTick = sourceTick(tick, loopTicks);
  return {
    ...note,
    startTick,
    endTick: startTick + (note.endTick - note.startTick),
  };
}

/** Each visible instance shares its source note ID. All editing and history
 * operate on the one original. Clipping belongs only to the drawing. */
export function loopInstances(
  notes: EditorNote[],
  loopTicks: number,
  length: number,
  offset = 0,
  from = 0,
  until = length,
): EditorNote[] {
  if (loopTicks <= 0) return notes;
  const visible: EditorNote[] = [];
  const first = Math.max(0, Math.floor((from + offset) / loopTicks));
  const last = Math.ceil((Math.min(until, length) + offset) / loopTicks);
  for (const note of notes) {
    if (note.startTick >= loopTicks) continue;
    for (let cycle = first; cycle < last; cycle++) {
      const base = cycle * loopTicks - offset;
      const startTick = base + note.startTick;
      if (startTick >= length || startTick >= until) break;
      const endTick = Math.min(
        length,
        base + Math.min(loopTicks, note.endTick),
      );
      if (endTick <= from && startTick < from) continue;
      visible.push({ ...note, startTick: Math.max(0, startTick), endTick });
    }
  }
  return visible;
}

export function loopHitCount(
  notes: EditorNote[],
  loop: number,
  length: number,
  offset: number,
) {
  if (!loop) return notes.length;
  let count = 0;
  for (const note of notes) {
    if (note.startTick >= loop) continue;
    const start = note.startTick - offset;
    const first = Math.max(0, Math.ceil(-start / loop));
    count += Math.max(0, Math.ceil((length - start) / loop) - first);
  }
  return count;
}
