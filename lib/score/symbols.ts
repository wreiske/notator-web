import type {
  NotationSymbol,
  ScoreSymbolEdit,
  Track,
  TrackScoreMetadata,
  SignatureChange,
} from "@/lib/son-parser/types";
import { signatureAtTick } from "@/lib/notator/format";

// Positions in the 3.21 partbox. Reserved values intentionally stay blank.
export const DYNAMICS = [
  "ppp",
  "ppp",
  "pp",
  "p",
  "mp",
  "mf",
  "f",
  "ff",
  "fff",
  "sfz",
  "fp",
  "fz",
  "sf",
];
export const SEGNO = [
  "Coda",
  "Coda",
  "Segno",
  "D.S.",
  "D.C.",
  "Large coda",
  "Large segno",
];
export const ORNAMENTS = [
  "Turn",
  "Turn",
  "Barred turn",
  "Mordent",
  "Lower mordent",
  "Trill",
  "One stroke",
  "Two strokes",
  "Three strokes",
];
export const ACCENTS = [
  "",
  "Accent",
  "Inverted marcato",
  "Marcato",
  "Wedge",
  "Tenuto",
  "Up bow",
  "Down bow",
  "Open",
  "Stopped",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "Fermata",
  "Inverted fermata",
  "Staccato dot",
  "Short wedge",
  "Short tenuto",
  "Dash",
  "Large dot",
  "Square",
];
export const LINES = [
  "Crescendo",
  "Decrescendo",
  "Line",
  "Ending",
  "Open arrow",
  "Solid arrow",
  "Line 7",
  "Line 8",
];
export const TEMPO_UNITS = [
  "Quarter",
  "Dotted quarter",
  "Half",
  "Dotted half",
  "Eighth",
  "Dotted eighth",
];
export const BARLINES = [
  "Hidden",
  "Double",
  "End repeat",
  "",
  "Start repeat",
  "",
  "End and start",
  "",
  "Final",
];
export const ROOTS = [
  "C",
  "C♯",
  "D",
  "E♭",
  "E",
  "F",
  "F♯",
  "G",
  "A♭",
  "A",
  "B♭",
  "B",
];
export const MARKINGS: Record<number, string[]> = {
  56: BARLINES,
  62: DYNAMICS,
  63: SEGNO,
  66: ORNAMENTS,
  67: ACCENTS,
  68: ["", "One bar", "Two bars"],
};

export function barAt(tick: number, signatures?: SignatureChange[]) {
  const meter = signatureAtTick(signatures, tick);
  const length = Math.max(1, meter.barTicks);
  return meter.tick + Math.floor((tick - meter.tick) / length) * length;
}

/** Store root and case in data2. The two remaining fields sit above
 * and below the baseline, exactly as in the original chord dialog. */
export function parseChord(input: string) {
  const match = /^([A-Ga-g])([#♯b♭]?)(.*)$/.exec(input.trim());
  if (!match) return null;
  const [, letter, accidental, tail] = match;
  const base = ROOTS.indexOf(letter.toUpperCase());
  const delta = /[#♯]/.test(accidental) ? 1 : /[b♭]/.test(accidental) ? -1 : 0;
  const value =
    ((base + 12 + delta) % 12) | (letter === letter.toLowerCase() ? 16 : 0);
  const quality = tail.replaceAll("♯", "#").replaceAll("♭", "b");
  const fields = quality.split("|");
  if (fields.length > 2) return null;
  const [above, below] = fields.length === 2 ? fields : ["", quality];
  return { value, text: (above.trim() || " ") + "|" + below.trim() };
}
export function chordFields(
  text: string | null,
  value: number,
  displayRoot?: string,
) {
  const stored = ROOTS[value & 15] ?? "";
  const root = displayRoot ?? (value & 16 ? stored.toLowerCase() : stored);
  const raw = text ?? "";
  const sep = raw.indexOf("|");
  if (sep === -1 && raw.trim()) return { root: raw, above: "", below: "" };
  const above = sep < 0 ? "" : raw.slice(0, sep).trim();
  const below = sep < 0 ? "" : raw.slice(sep + 1).trim();
  // Old web saves put the entire chord into C's lower field.
  if (value === 0 && !above && /^[A-G][#♯♭b]?/.test(below))
    return { root: below, above: "", below: "" };
  return { root, above, below };
}

export interface ScoreMark extends NotationSymbol {
  global?: boolean;
  /** One source event can have multiple distinct occurrences on a page. */
  instance: number;
}

export function identifySymbol(
  s: Pick<
    ScoreMark,
    | "subtype"
    | "index"
    | "value"
    | "fileTick"
    | "global"
    | "fingering"
    | "fontStyle"
    | "textPosition"
    | "parameters"
  >,
): ScoreSymbolEdit {
  return {
    index: s.index,
    subtype: s.subtype,
    originalFileTick: s.fileTick ?? 0,
    originalValue: s.value,
    ...((s.subtype === 60 || s.subtype === 61) && { originalFontStyle: s.fontStyle }),
    ...(s.subtype === 60 && { originalTextPosition: s.textPosition }),
    ...(s.fingering && { originalFingering: s.fingering }),
    ...((s.subtype === 58 || s.subtype === 59) &&
      s.parameters && { originalSpelling: s.parameters[5] & 7 }),
    global: !!s.global,
  };
}

/** Apply delay and loop positions before laying out signs or text. The
 * signature track is global and never inherits a track's transforms. */
export function scoreMarks(
  track: Track,
  meta: TrackScoreMetadata | null | undefined,
  fileScale: number,
  limit: number,
  lower = 0,
  written = false,
): ScoreMark[] {
  const out: ScoreMark[] = [];
  const scale = Math.max(1, fileScale);
  const loop = written ? 0 : Math.max(
    0,
    meta ? meta.loopFileTicks / scale : track.loopTicks || 0,
  );
  const delay = written ? 0 : (track.params?.delay ?? 0) / scale;
  for (const s of track.symbols) {
    // Page format uses absolute file ticks. A loop or a track delay must
    // never generate additional overrides or move a line break.
    if (s.subtype === 84 || s.subtype === 85) continue;
    const start = s.fileTick == null ? s.tick : s.fileTick / scale;
    if (loop && start >= loop) continue;
    const lengthTicks =
      s.lengthFileTicks == null ? s.lengthTicks : s.lengthFileTicks / scale;
    const repeats = start >= 0 && loop > 0;
    const first = repeats
      ? Math.max(0, Math.floor((lower - start - delay - lengthTicks) / loop))
      : 0;
    const end = repeats
      ? Math.ceil((Math.max(limit, loop) - start - delay) / loop)
      : 1;
    for (let cycle = first; cycle < end; cycle++) {
      const tick = start + cycle * loop + delay;
      if (tick < lower && tick + lengthTicks <= lower) continue;
      out.push({ ...s, instance: out.length, tick, lengthTicks });
    }
  }
  for (const s of meta?.repeats ?? [])
    out.push({
      ...s,
      global: true,
      instance: out.length,
      tick: s.fileTick == null ? s.tick : s.fileTick / scale,
    });
  return out.sort((a, b) => a.tick - b.tick);
}

/** Resolve a spacing command against the actual musical onsets, including
 * ones with no score symbols. A right-hand gap belongs to the next column. */
export function spacingFor(
  marks: NotationSymbol[],
  start: number,
  length: number,
  onsets: number[],
) {
  const extra = new Map<number, number>();
  let tail = 0;
  for (const s of marks) {
    if (
      s.subtype < 70 ||
      s.subtype > 72 ||
      s.tick < start ||
      s.tick >= start + length
    )
      continue;
    const tick = s.tick - start;
    const width = Math.min(s.value, 127) * 1.5;
    if (s.subtype !== 71) extra.set(tick, (extra.get(tick) ?? 0) + width);
    if (s.subtype !== 70) {
      const next = onsets.find((t) => t > tick);
      if (next != null) extra.set(next, (extra.get(next) ?? 0) + width);
      else tail += width;
    }
  }
  return { extra, tail };
}
