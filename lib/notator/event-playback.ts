import type {
  EventInfo,
  EventSnapshot,
  SongData,
  Track,
} from "@/lib/son-parser/types";

/** All boundaries are signed, exact file ticks. zero is the song time at
 * which this instance of the track plays source tick zero (including delay). */
export interface EventWindow {
  start: number;
  end: number;
  zero: number;
  chain: number;
}
export interface EventTimeline {
  windows: EventWindow[];
  arranged?: boolean;
  scale: number;
  loop: number;
  opened: number;
  edge?: number;
  chain?: number;
  choices?: Map<number, EventWindow[]>;
}

export function eventTimeline(
  song: SongData,
  track: Pick<Track, "trackIndex"> & { params: Pick<Track["params"], "delay"> },
  {
    fileTickScale: scale,
    loopFileTicks: loop,
    timing,
  }: Pick<EventSnapshot, "fileTickScale" | "loopFileTicks" | "timing">,
  arranged: boolean,
  opened: number,
  duration: (row: number) => number,
): EventTimeline {
  const windows: EventWindow[] = [];
  const versions = new Map<number, EventWindow[]>([[-1, windows]]);
  const delay = track.params.delay || 0;
  let conflict = false;
  function add(index: number, frame: EventWindow) {
    const timeline = versions.get(index) ?? [];
    const previous = timeline.at(-1);
    if (
      previous &&
      previous.chain === frame.chain &&
      previous.zero === frame.zero &&
      previous.end === frame.start
    )
      previous.end = frame.end;
    else if (frame.end > frame.start) timeline.push({ ...frame });
    versions.set(index, timeline);
  }
  if (!arranged) {
    windows.push({
      start: 0,
      end: duration(-1) * scale,
      zero: delay,
      chain: 0,
    });
  } else {
    // The selected pattern may continue on a secondary chain while a
    // different one takes over the main track list.
    song.arrangement.forEach((row, i) => {
      const parts = row.chains.filter(
        (c) =>
          c.pattern === song.activePatternIndex &&
          (track.trackIndex < 16 || c.upperActive),
      );
      if (!parts.length) return;
      if (parts.length > 1) conflict = true;
      const start =
        row.fileTickPosition ?? Math.round(row.tickPosition * scale);
      const until = start + duration(i) * scale;
      parts.forEach((part, order) => {
        const zero =
          start -
          (part.offsetFileTicks ?? Math.round(part.offsetTicks * scale)) +
          delay;
        // SL processes the other chains once on the explicit stop tick.
        const last =
          until === song.stopFileTick &&
          !((song.stopMask ?? 0) & (1 << part.chain));
        const frame = {
          start,
          end: last ? until + 1 : until,
          zero,
          chain: part.chain,
        };
        add(part.chain, frame);
        if (!order) add(-1, frame);
      });
    });
  }
  return {
    windows,
    scale,
    loop,
    edge: timing?.edge ?? loop,
    opened: opened * scale,
    ...(arranged ? { arranged } : {}),
    ...(conflict ? { choices: versions, chain: -1 } : {}),
  };
}

/** With concurrent copies of a pattern, auto follows the lead chain.
 * Selecting another chain changes only the monitor, never the song. */
export function eventChain(t: EventTimeline, chain: number) {
  const windows = t.choices?.get(chain);
  return windows ? { ...t, windows, chain } : t;
}

function at(windows: EventWindow[], tick: number) {
  let lo = 0,
    hi = windows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (windows[mid].start <= tick) lo = mid + 1;
    else hi = mid;
  }
  const frame = windows[lo - 1];
  if (frame && tick < frame.end) return frame;
}

/** The global column is relative to the chosen occurrence at song time.
 * Preserve file ticks for editing, even during a repeated or delayed pass.
 * In a gap, use the instance opened in E, as for Cue. */
export function eventGlobalOffset(t: EventTimeline, songTick: number) {
  if (!t.arranged) return 0;
  const now = songTick * t.scale;
  const playing = at(t.windows, now);
  const frame = playing ?? at(t.windows, t.opened) ?? t.windows[0];
  if (!frame) return 0;
  const source = (playing ? now : t.opened) - frame.zero;
  return frame.zero + cycle(t, Math.max(0, source)) * t.loop;
}

/** The selected track may be absent now. Do not follow another pattern's cursor. */
export function eventSourceTick(timeline: EventTimeline, songTick: number) {
  const tick = songTick * timeline.scale;
  const frame = at(timeline.windows, tick);
  if (!frame) return null;
  const source = tick - frame.zero;
  return source - cycle(timeline, source) * timeline.loop;
}

function cycle(t: EventTimeline, source: number) {
  return t.loop > 0
    ? Math.max(0, Math.floor((source - (t.edge ?? t.loop)) / t.loop) + 1)
    : 0;
}

/** Resolve a cue in the current pass, falling back to the original occurrence
 * once the arrangement has moved away. A pickup only occurs on the first pass. */
export function eventCueTick(
  t: EventTimeline,
  songTick: number,
  source: number,
) {
  const { windows, loop, scale, opened } = t;
  const now = songTick * scale;
  const playing = at(windows, now);
  const frame = playing ?? at(windows, opened) ?? windows[0];
  if (!frame || (loop > 0 && source >= loop)) return null;
  let song = frame.zero + source;
  if (loop > 0 && source >= 0) {
    const first = Math.max(0, Math.ceil((frame.start - song) / loop));
    const last = Math.ceil((frame.end - song) / loop) - 1;
    if (first > last) return null;
    const pass = cycle(t, (playing ? now : opened) - frame.zero);
    song += Math.min(last, Math.max(first, pass)) * loop;
  }
  return song < frame.start || song >= frame.end ? null : song / scale;
}

/** Use the first visible event at a given tick and retain the file order
 * for chords. No sort or scan in the frame callback. */
export function catchPositions(
  visible: EventInfo[],
  loop: number,
  shifts?: Map<number, number>,
) {
  const seen = new Set<number>();
  const positions: { tick: number; row: number }[] = [];
  visible.forEach((e, row) => {
    const tick = shifts?.get(e.index) ?? e.fileTick;
    if ((loop > 0 && e.fileTick >= loop) || seen.has(tick)) return;
    seen.add(tick);
    positions.push({ tick, row });
  });
  return positions.sort((a, b) => a.tick - b.tick);
}

/** In SL the cursor remains on the preceding event right up to the next
 * attack, including when L is pressed again at the stopped counter. */
export function catchRow(
  positions: ReturnType<typeof catchPositions>,
  fileTick: number | null,
) {
  if (fileTick == null || !positions.length) return -1;
  let lo = 0,
    hi = positions.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (positions[mid].tick <= fileTick) lo = mid + 1;
    else hi = mid;
  }
  return positions[Math.max(0, lo - 1)].row;
}

export function eventQueues(
  visible: EventInfo[],
  snapshot: Pick<EventSnapshot, "timing" | "loopFileTicks">,
) {
  const { timing, loopFileTicks: loop } = snapshot;
  const a = new Map<number, number>(),
    b = new Map<number, number>();
  for (const [index, first, next] of timing?.shifts ?? []) {
    a.set(index, first);
    b.set(index, next);
  }
  const initial = catchPositions(visible, loop, a);
  const repeated = loop
    ? catchPositions(visible, loop, b).filter((row) => row.tick >= 0)
    : initial;
  return { initial, repeated };
}
export function followEvent(
  t: EventTimeline,
  songTick: number,
  positions: ReturnType<typeof eventQueues>,
) {
  const absolute = songTick * t.scale;
  const frame = at(t.windows, absolute);
  if (!frame) return -1;
  const source = absolute - frame.zero;
  const pass = cycle(t, source);
  const pos = pass ? positions.repeated : positions.initial;
  return catchRow(pos, source - pass * t.loop);
}
