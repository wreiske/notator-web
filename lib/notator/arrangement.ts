import type {
  ArrangeEntryEdit as Entry,
  ArrangementEntry,
  ArrangementWrite as Write,
  SignatureChange,
} from "@/lib/son-parser/types";
import { formatNotatorPos, parseNotatorPos, signatureAtTick } from "./format";

export const chains = ["A", "B", "C", "D"] as const;
export type Snap = "bar" | "beat" | "sixteenth" | "tick";
export type CopyFields = "mutes" | "transpose" | "upbeat" | "all";

/** Fractional bar coordinates keep equal screen distance per bar across
 * meter changes. Bar 1 is zero. Positions before it use the opening meter. */
export function arrangementGrid(signatures: SignatureChange[], scale: number) {
  const first = signatureAtTick(signatures, 0);
  const exact = (tick: number) => Math.round(tick * scale) / scale;
  const bar = (tick: number) => {
    const s = signatureAtTick(signatures, tick);
    return s.bar + (tick - s.tick) / s.barTicks;
  };
  const time = (at: number) => {
    let s = first;
    for (const m of signatures) {
      if (m.bar > at) break;
      s = m;
    }
    return exact(s.tick + (at - s.bar) * s.barTicks);
  };
  const snap = (tick: number, unit: Snap) => {
    if (unit === "tick") return exact(tick);
    const at = Math.floor(bar(tick));
    const start = time(at);
    const s = signatureAtTick(signatures, start);
    const step =
      unit === "bar"
        ? s.barTicks
        : unit === "beat"
          ? s.barTicks / Math.max(1, s.numerator)
          : 48;
    return Math.min(
      time(at + 1),
      exact(start + Math.round((tick - start) / step) * step),
    );
  };
  const format = (tick: number) => {
    if (tick >= 0) return formatNotatorPos(tick, signatures, scale).compact;
    const b = Math.floor(bar(tick));
    const at = formatNotatorPos(tick - time(b), [first], scale);
    return [b + 1, at.beat, at.sixteenth, at.subtick].join(".");
  };
  const parse = (v: string) => {
    const m = v.trim().match(/^(-?\d+)((?:[ .:]+\d+){0,3})$/);
    if (!m) return null;
    const b = Number(m[1]) - 1;
    if (!Number.isSafeInteger(b)) return null;
    if (b >= 0) return parseNotatorPos(v.trim(), signatures, scale);
    const within = parseNotatorPos("1" + m[2], [first], scale);
    return within == null ? null : time(b) + within;
  };
  return { bar, time, snap, format, parse, scale };
}
export type ArrangementGrid = ReturnType<typeof arrangementGrid>;

/** The playback row can start on B, while A keeps sounding an earlier
 * pattern. A targeted chain resolves to the same real entry across rows. */
export function launchIndex(
  entries: Entry[],
  row?: ArrangementEntry,
  target?: number,
): number {
  if (!row) return -1;
  const active =
    row.chains?.find((c) => c.chain === target) ??
    row.chains?.find((c) => c.startTick === row.tickPosition);
  if (active) {
    const i = entries.findLastIndex(
      (e) =>
        e.tick === (active.startTick ?? row.tickPosition) &&
        e.chain === active.chain &&
        e.pattern === active.pattern,
    );
    if (i >= 0) return i;
  }
  return entries.findIndex(
    (e) => e.tick === row.tickPosition && e.pattern !== 0,
  );
}

export function chainEnds(entries: Entry[]) {
  const next: (number | undefined)[] = [];
  const ends = Array<number | undefined>(entries.length);
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    ends[i] = next[e.chain];
    next[e.chain] = e.tick;
  }
  return ends;
}

export function graphicInsert(
  entries: Entry[],
  source: number,
  tick: number,
  chain: number,
  pattern?: number,
): Write {
  const base = entries[source];
  return {
    before: base ? source : undefined,
    entry: {
      tick,
      chain,
      pattern: pattern ?? base?.pattern ?? 1,
      name: "pattern:",
      transpose: 0,
      upbeatTicks: 0,
      muteMask: base?.muteMask ?? 0,
      muteMaskHi: base?.muteMaskHi,
    },
  };
}

/** The GAM snaps the pattern's bar one. The lead record stores the time
 * playback actually begins. Positive pickup plays before the downbeat. */
export function graphicMove(
  entries: Entry[],
  index: number,
  barOne: number,
  chain: number,
): Write {
  const e = entries[index];
  return { index, entry: { ...e, chain, tick: barOne - e.upbeatTicks } };
}
export function changePickup(e: Entry, upbeatTicks: number): Entry {
  return { ...e, tick: e.tick + e.upbeatTicks - upbeatTicks, upbeatTicks };
}

export function copyParameters(
  entries: Entry[],
  source: number,
  targets: number[],
  field: CopyFields,
  tracks32: boolean,
): Write[] {
  const e = entries[source];
  if (!e || !e.pattern) return [];
  const changes: Write[] = [];
  for (const index of new Set(targets)) {
    const row = entries[index];
    if (!row || !row.pattern || index === source) continue;
    const entry =
      field === "all" || field === "upbeat"
        ? changePickup(row, e.upbeatTicks)
        : { ...row };
    if (field === "all" || field === "transpose") entry.transpose = e.transpose;
    if (field === "all" || field === "mutes") {
      entry.muteMask = e.muteMask;
      if (tracks32) entry.muteMaskHi = e.muteMaskHi;
    }
    changes.push({ index, entry });
  }
  return changes;
}

/** Changing length affects later entries of that one chain, including
 * a terminal stop, without shifting parallel chains. */
export function resizeChain(
  entries: Entry[],
  index: number,
  end: number,
): Write[] {
  const e = entries[index];
  if (!e?.pattern || end <= e.tick)
    throw Error("The end must follow the start.");
  const next = entries.findIndex((r, i) => i > index && r.chain === e.chain);
  if (next < 0) throw Error("Add the next entry or a stop to set this length.");
  const delta = end - entries[next].tick;
  const changes: Write[] = [];
  if (delta)
    for (let i = next; i < entries.length; i++) {
      const item = entries[i];
      if (item.chain === e.chain)
        changes.push({ index: i, entry: { ...item, tick: item.tick + delta } });
    }
  return changes;
}

/** An exact duplicate, unlike a 3.21 Shift-drag which creates a new
 * entry for the same pattern with its masks but resets other fields. */
export function duplicateLaunch(
  entries: Entry[],
  index: number,
  fallbackEnd: number,
): Write[] {
  const e = entries[index];
  if (!e?.pattern) return [];
  const end = chainEnds(entries)[index];
  const tick = end ?? fallbackEnd;
  if (tick <= e.tick)
    throw Error("Choose a positive length before duplicating.");
  return [
    { index, entry: { ...e, tick }, copy: true },
    ...(end == null ? [] : resizeChain(entries, index, tick + (tick - e.tick))),
  ];
}

export function removeLaunch(
  entries: Entry[],
  index: number,
  close: boolean,
): Write[] {
  const e = entries[index];
  if (!e) return [];
  const changes: Write[] = [{ index }];
  if (close && e.pattern) {
    let gap: number | undefined;
    for (let i = index + 1; i < entries.length; i++) {
      const item = entries[i];
      if (item.chain !== e.chain) continue;
      gap ??= item.tick - e.tick;
      if (gap)
        changes.push({ index: i, entry: { ...item, tick: item.tick - gap } });
    }
  }
  return changes;
}

/** A compact-panel row includes every launch at that tick, never the
 * continuing patterns from earlier rows. Keep the original physical order. */
export function swapRows(entries: Entry[], a: number, b: number): Write[] {
  if (a === b) return [];
  const changes: Write[] = [];
  entries.forEach((e, index) => {
    if (e.tick === a || e.tick === b)
      changes.push({ index, entry: { ...e, tick: e.tick === a ? b : a } });
  });
  return changes;
}

export function insertRow(
  entries: Entry[],
  tick: number,
  length: number,
  body: Entry | number,
): Write[] {
  const changes: Write[] = [];
  if (!(length > 0)) throw Error("A row needs a positive length.");
  if (typeof body === "number") {
    entries.forEach((e, index) => {
      if (e.tick === body && e.pattern)
        changes.push({ index, entry: { ...e, tick }, copy: true });
    });
    if (!changes.length) throw Error("There are no launches on this row.");
  } else changes.push({ entry: { ...body, tick } });
  entries.forEach((e, index) => {
    if (e.tick >= tick)
      changes.push({ index, entry: { ...e, tick: e.tick + length } });
  });
  return changes;
}

export function removeRow(entries: Entry[], row: ArrangementEntry): Write[] {
  const changes: Write[] = [];
  entries.forEach((e, index) => {
    if (e.tick === row.tickPosition) changes.push({ index });
    else if (e.tick > row.tickPosition)
      changes.push({ index, entry: { ...e, tick: e.tick - row.lengthTicks } });
  });
  return changes;
}

export function paintMute(e: Entry, track: number, muted: boolean): Entry {
  if (!Number.isInteger(track) || track < 0 || track >= 32) return e;
  const field = track >= 16 ? "muteMaskHi" : "muteMask";
  const old = e[field] ?? 0,
    bit = 1 << (track % 16);
  return { ...e, [field]: muted ? old | bit : old & ~bit };
}

/** Follow the selected entry when a transaction affects other entries.
 * Original records remain in their relative order after the stable sort. */
export function followLaunch(
  index: number,
  changes: Write[],
  indices: (number | undefined)[],
) {
  let next = index;
  for (const [k, w] of changes.entries()) {
    if (w.index == null || w.copy) continue;
    if (w.index === index) return indices[k] ?? index;
    if (w.index < index) next--;
  }
  for (const i of indices
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b)) {
    if (i > next) break;
    next++;
  }
  return next;
}

/** Insert a bar on this chain only. If the cursor is on its stop, make
 * room immediately before the stop so the new pattern will be audible. */
export function addAfter(
  entries: Entry[],
  index: number,
  grid: ArrangementGrid,
): Write[] {
  const source = entries[index];
  const chain = source?.chain ?? 0;
  const at = source?.pattern
    ? (chainEnds(entries)[index] ??
      grid.time(Math.floor(grid.bar(source.tick)) + 4))
    : (source?.tick ?? 0);
  const length = grid.time(grid.bar(at) + 1) - at;
  const changes: Write[] = [
    graphicInsert(entries, index, at, chain, source?.pattern || 1),
  ];
  entries.forEach((e, i) => {
    if (e.chain === chain && e.tick >= at)
      changes.push({ index: i, entry: { ...e, tick: e.tick + length } });
  });
  return changes;
}
