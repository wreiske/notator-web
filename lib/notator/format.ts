/**
 * Shared Notator SL 3.21 formatting & time-conversion utilities.
 *
 * View ticks are always 192 per quarter note (768 per 4/4 bar).
 * Display coordinates match Atari ST Notator SL 3.21:
 *   BAR  BEAT  16th  TICK
 * A 16th spans 48 view ticks. A beat can include a partial 16th.
 */

import {
  songPosition,
  type SignatureChange,
  type TempoChange,
} from "@/lib/son-parser/types";

/** The main selector cycles through the five ordinary beat lengths.
 * The intervening codes also load and display in Notator 3.21. */
export const METER_GROUPS = [
  { label: "Standard", values: [2, 4, 8, 16, 32] },
  { label: "Triplet", values: [6, 12, 24, 48] },
] as const;

/** A wider opening bar can make later meter changes coincide. */
export function meterWarning(
  before: SignatureChange[] | undefined,
  after: SignatureChange[] | null,
  n: number,
  d: number,
): string {
  if (!after?.length) return "";
  const removed = (before?.length ?? 0) - after.length;
  const active = after[0];
  const messages = [];
  if (active.numerator !== n || active.denominator !== d) {
    messages.push(`A later meter takes effect at bar one. Playback starts in ${active.numerator}/${active.denominator}.`);
  }
  if (removed > 0) {
    messages.push(`Aligning the meters to the new bars removes ${removed} meter ${removed === 1 ? "change" : "changes"}.`);
  }
  return messages.join(" ");
}

export interface NotatorPosition {
  /** 1-based bar number */
  bar: number;
  /** 1-based beat within bar */
  beat: number;
  /** 1-based 16th within beat */
  sixteenth: number;
  /** 1-based sub-tick within 16th (1..48 at 1/768, 1..96 at 1/1536) */
  subtick: number;
  /** Classic 4-column Notator readout e.g. "  1  1  1  1" */
  formatted: string;
  /** Compact dot format e.g. "1.1.1.1" */
  compact: string;
}

/** Return the active SignatureChange at `tick` (defaults to 4/4). */
export function signatureAtTick(
  signatures: SignatureChange[] | undefined,
  tick: number,
): SignatureChange {
  const fallback: SignatureChange = {
    tick: 0,
    bar: 0,
    numerator: 4,
    denominator: 4,
    barTicks: 768,
  };
  if (!signatures || signatures.length === 0) return fallback;
  let active = signatures[0];
  for (const s of signatures) {
    if (s.tick <= tick) active = s;
    else break;
  }
  return active;
}

/** Format time signature label e.g. "4/4", "9/8", "3/4". */
export function formatTimeSignature(
  signatures: SignatureChange[] | undefined,
  tick: number,
  fallbackTuple?: [number, number],
): string {
  if (signatures && signatures.length > 0) {
    const s = signatureAtTick(signatures, tick);
    return `${s.numerator}/${s.denominator}`;
  }
  if (fallbackTuple && fallbackTuple[0] > 0 && fallbackTuple[1] > 0) {
    return `${fallbackTuple[0]}/${fallbackTuple[1]}`;
  }
  return "4/4";
}

/** Convert absolute or relative view ticks into Notator's 4-field position. */
export function formatNotatorPos(
  tick: number,
  signatures?: SignatureChange[],
  fileTickScale: number = 1,
): NotatorPosition {
  const safeTick = Math.max(0, tick);
  const pos = songPosition(signatures, Math.floor(safeTick));
  const sixteenth = Math.floor(pos.tick / 48) + 1;
  const fraction = safeTick - Math.floor(safeTick);
  const subtick = Math.floor(((pos.tick % 48) + fraction) * Math.max(1, fileTickScale)) + 1;
  const bar = pos.bar + 1;
  const beat = pos.beat + 1;
  const formatted = `${String(bar).padStart(3, " ")} ${String(beat).padStart(2, " ")} ${String(sixteenth).padStart(2, " ")} ${String(subtick).padStart(2, " ")}`;
  const compact = `${bar}.${beat}.${sixteenth}.${subtick}`;
  return { bar, beat, sixteenth, subtick, formatted, compact };
}

/** Format Pattern LENGTH matching Notator 3.21 (`1 0 0 0`, `3 7 0 0`, `no limit`). */
export function formatPatternLength(
  ticks: number,
  signatures?: SignatureChange[],
): string {
  if (ticks <= 0) return "no limit";
  const sig = signatureAtTick(signatures, 0);
  const barTicks = sig.barTicks || 768;
  const beatTicks = barTicks / Math.max(1, sig.numerator);
  const bars = Math.floor(ticks / barTicks);
  const rem = ticks % barTicks;
  const beats = Math.floor(rem / beatTicks);
  const remBeat = rem % beatTicks;
  const sixteenths = Math.floor(remBeat / 48);
  const sub = Math.floor(remBeat % 48);
  return `${bars} ${beats} ${sixteenths} ${sub}`;
}

/**
 * Parse a user-entered locator/position string like "3.1.1.1", "3:2:1", "3 2", or "5"
 * into view ticks (0-based from bar 1 beat 1). Returns null if invalid.
 */
export function parseNotatorPos(
  raw: string,
  signatures?: SignatureChange[],
  fileTickScale: number = 1,
): number | null {
  if (!/^\s*\d+(?:[\s.:/-]+\d+){0,3}\s*$/.test(raw)) return null;
  const parts = raw
    .trim()
    .split(/[\s.:/-]+/)
    .filter(Boolean)
    .map((p) => Number(p));
  if (parts.length === 0 || parts.some((n) => !Number.isSafeInteger(n) || n < 1)) {
    return null;
  }
  const bar1 = Math.max(1, Math.floor(parts[0]));
  const beat1 = Math.max(1, Math.floor(parts[1] ?? 1));
  const six1 = Math.max(1, Math.floor(parts[2] ?? 1));
  const sub1 = Math.max(1, Math.floor(parts[3] ?? 1));

  // Find signature covering target bar (0-based)
  const targetBar0 = bar1 - 1;
  let sig = signatureAtTick(signatures, 0);
  if (signatures && signatures.length > 0) {
    for (const s of signatures) {
      if (s.bar <= targetBar0) sig = s;
      else break;
    }
  }
  const beatTicks = sig.barTicks / Math.max(1, sig.numerator);
  const barTick = sig.tick + (targetBar0 - sig.bar) * sig.barTicks;
  const scale = Math.max(1, fileTickScale);
  const subView = (sub1 - 1) / scale;
  if (beat1 > sig.numerator || (six1 - 1) * 48 + subView >= beatTicks || subView >= 48) {
    return null;
  }
  const tick = barTick + (beat1 - 1) * beatTicks + (six1 - 1) * 48 + subView;
  return tick >= 0 && tick <= lastLocatorTick(scale) ? tick : null;
}

/** Twenty-bit file position, excluding the end marker and bar-one origin. */
export function lastLocatorTick(fileTickScale: number): number {
  return (0xffffe - 0x1e00) / fileTickScale;
}

/** Convert a song tick into elapsed seconds using the tempo map and live tempo. */
export function tickToSeconds(
  tick: number,
  tempoMap: TempoChange[] | undefined,
  baseTempo: number,
  liveTempo: number,
  ticksPerBeat: number = 192,
): number {
  if (tick <= 0) return 0;
  const scale = baseTempo > 0 ? liveTempo / baseTempo : 1;
  const map =
    tempoMap && tempoMap.length > 0 ? tempoMap : [{ tick: 0, bpm: baseTempo }];

  let secs = 0;
  let remaining = tick;
  let curBpm = (map[0]?.bpm || baseTempo) * scale;
  let curTick = map[0]?.tick ?? 0;

  for (let i = 1; i < map.length && remaining > 0; i++) {
    const seg = Math.min(remaining, Math.max(0, map[i].tick - curTick));
    if (seg > 0) {
      secs += seg / ((curBpm * ticksPerBeat) / 60);
      remaining -= seg;
    }
    curBpm = map[i].bpm * scale;
    curTick = map[i].tick;
  }

  if (remaining > 0) {
    secs += remaining / ((curBpm * ticksPerBeat) / 60);
  }
  return secs;
}

/** Format seconds into SMPTE HH:MM:SS:FF (default 25 fps PAL Atari ST). */
export function formatSmpte(seconds: number, fps: number = 25): string {
  const safe = Math.max(0, seconds);
  const totalFrames = Math.floor(safe * fps);
  const frames = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60) % 60;
  const hrs = Math.floor(totalSec / 3600);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

/** Convert MIDI note number (0..127) to note name (Notator C-2..G8, middle C = C3). */
export function midiNoteName(note: number): string {
  const names = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  const clamped = Math.max(0, Math.min(127, Math.round(note)));
  return `${names[clamped % 12]}${Math.floor(clamped / 12) - 2}`;
}

/** Port index 0..5 -> A..F */
export function portLetter(port: number): string {
  return String.fromCharCode(65 + Math.max(0, Math.min(5, port)));
}
