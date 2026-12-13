import type { NotationSymbol, TrackStaffStyle } from "@/lib/son-parser/types";

// SUP16.RSC, note attributes. Confirmed in the 3.21 score editor with
// the same B played fourteen times. Only the ordinary head follows duration.
export const NOTEHEADS = [
  ["normal", "Standard"],
  ["x", "Cross"],
  ["boxedX", "Boxed cross"],
  ["openDiamond", "Open diamond"],
  ["diamond", "Filled diamond"],
  ["openTriangle", "Open triangle"],
  ["triangle", "Filled triangle"],
  ["slash", "Short slash"],
  ["boldX", "Heavy cross"],
  ["wideSlash", "Wide slash"],
  ["circledX", "Circled cross"],
  ["openInverted", "Open inverted triangle"],
  ["inverted", "Filled inverted triangle"],
  ["shaded", "Shaded (hidden in print)"],
] as const;
export type NoteheadStyle = (typeof NOTEHEADS)[number][0];

export function mapNotatorNotehead(index: number): NoteheadStyle {
  return NOTEHEADS[index]?.[0] ?? "normal";
}

// Each bottom line is a distance in diatonic steps from MIDI middle C.
// The clef is independent of whether the staff is the lower one of a pair.
export const CLEFS = [
  { label: "Bass", family: "F", bottom: -10, octave: 0 },
  { label: "Treble", family: "G", bottom: 2, octave: 0 },
  { label: "Treble 8va", family: "G", bottom: 9, octave: 1 },
  { label: "Treble 8vb", family: "G", bottom: -5, octave: -1 },
  { label: "Mezzo-soprano", family: "C", bottom: -2, octave: 0 },
  { label: "Alto", family: "C", bottom: -4, octave: 0 },
  { label: "Tenor", family: "C", bottom: -6, octave: 0 },
  { label: "Bass 8vb", family: "F", bottom: -17, octave: -1 },
] as const;

export interface StaffState {
  minor: boolean;
  clef: number;
  keyFifths: number;
  transpose: number;
}
export interface StaffChange extends StaffState {
  tick: number;
  changeClef: boolean;
  changeKey: boolean;
  previousKey: number;
  /** Distinguish actual file symbols, even at tick zero, from defaults
   * or signs repeated at the start of a staff. */
  writtenClef?: boolean;
  writtenKey?: boolean;
}

/** P_USER 80/81 and 82/83 apply at their own ticks, including mid-bar.
 * A key change uses 7 for C, matching the stored track header. */
export function staffChanges(
  symbols: readonly NotationSymbol[],
  style: TrackStaffStyle | null,
  lower: boolean,
  overrideClef: number | null,
  overrideKey: number | null,
  estimatedKey: number,
  firstTick = 0,
): StaffChange[] {
  const storedKey = lower ? style?.lowerKey : style?.upperKey;
  const first: StaffChange = {
    tick: firstTick,
    clef:
      overrideClef ??
      (lower ? style?.lowerClef : style?.upperClef) ??
      (lower ? 0 : 1),
    keyFifths:
      overrideKey ?? (storedKey == null ? estimatedKey : storedKey - 7),
    minor: !!(lower ? style?.lowerMinor : style?.upperMinor),
    transpose: (lower ? style?.lowerTranspose : style?.upperTranspose) ?? 0,
    changeClef: true,
    changeKey: true,
    previousKey: 0,
  };
  const changes: StaffChange[] = [first];
  for (const sym of symbols
    .filter((s) => s.subtype >= 80 && s.subtype <= 83)
    .sort((a, b) => a.tick - b.tick)) {
    const changeClef =
      sym.subtype === (lower ? 81 : 80) && overrideClef == null;
    const changeKey = sym.subtype === (lower ? 83 : 82) && overrideKey == null;
    if (!changeClef && !changeKey) continue;
    const prev = changes[changes.length - 1];
    const cur =
      sym.tick === prev.tick
        ? prev
        : {
            ...prev,
            tick: sym.tick,
            changeClef: false,
            changeKey: false,
            previousKey: prev.keyFifths,
            writtenKey: false,
            writtenClef: false,
          };
    if (changeClef) {
      cur.clef = sym.value & 7;
      cur.changeClef = true;
      cur.writtenClef = true;
    }
    if (changeKey) {
      cur.keyFifths = Math.min(14, sym.value & 15) - 7;
      cur.minor = !!(sym.value & 16);
      cur.changeKey = true;
      cur.writtenKey = true;
    }
    if (cur !== prev) changes.push(cur);
  }
  return changes;
}

export function staffAt(changes: StaffChange[], tick: number): StaffChange {
  let lo = 0,
    hi = changes.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (changes[mid].tick <= tick) lo = mid;
    else hi = mid;
  }
  return changes[lo];
}

export function cancelledFifths(change: StaffChange) {
  const { previousKey, keyFifths } = change;
  if (previousKey * keyFifths <= 0) return Math.abs(previousKey);
  return Math.max(0, Math.abs(previousKey) - Math.abs(keyFifths));
}

export function changeWidth(change: StaffChange) {
  return (
    (change.changeClef ? 30 : 0) +
    (change.changeKey
      ? (Math.abs(change.keyFifths) + cancelledFifths(change)) * 9 + 6
      : 0)
  );
}

// C:0x46930. The track has four bits so it can address 0 through 15.
export const DISPLAY_FORMATS = [
  "Song format",
  "1/4",
  "1/4 + 1/6",
  "1/6",
  "1/8",
  "1/8 + 1/12",
  "1/12",
  "1/16",
  "1/16 + 1/24",
  "1/24",
  "1/32",
  "1/32 + 1/48",
  "1/48",
  "1/64",
  "1/64 + 1/96",
  "1/96",
] as const;
