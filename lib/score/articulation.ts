import type {
  MidiMeaning,
  NoteMark,
  NoteMarkKind,
  SingleNoteAttributes,
} from "@/lib/son-parser/types";
import { spellingChoices } from "./pitch";
import type { EngravedChord } from "./engraver";

// Indices follow the note extensions. An independent P_USER 67 has
// a different variant ordering and never applies MIDI Meaning.
export const labels: Record<NoteMarkKind, readonly string[]> = {
  spelling: spellingChoices,
  accent: [
    "No accent",
    "Accent",
    "Inverted marcato",
    "Marcato",
    "Wedge",
    "Tenuto above",
    "Up bow",
    "Down bow",
    "Open",
    "Stopped",
  ],
  gate: ["No gate mark", "Staccato", "Staccatissimo", "Tenuto"],
  fermata: ["No fermata", "Fermata above", "Fermata below"],
  hand: ["No handgrip", "Round handgrip", "Square handgrip"],
};
export function nameOfMark({ kind, value }: NoteMark) {
  return labels[kind][value] ?? "Stored sign " + value;
}
export function markEffect(mark: NoteMark, meaning?: MidiMeaning | null) {
  if (!meaning || !(meaning.flags & 1)) return "Notation only";
  if (mark.kind === "accent") {
    const v = meaning.velocityOffsets[mark.value - 1];
    if (v != null)
      return meaning.flags & 2
        ? "Velocity " + Math.max(1, v)
        : "Velocity " + (v >= 0 ? "+" : "") + v;
  }
  if (mark.kind === "gate" && mark.value <= 2 && mark.value > 0) {
    const shift = meaning.gateValues[mark.value - 1];
    if (shift) return "Length ÷ " + (1 << Math.min(shift, 4));
  }
  return "Notation only";
}
function code(a: SingleNoteAttributes, k: NoteMarkKind) {
  if (k === "spelling")
    return a.enharmonicShift == null ? 0 : a.enharmonicShift + 3;
  if (k === "accent") return a.velArticulation;
  if (k === "gate") return a.gateArticulation;
  return ((k === "hand" ? a.e3Hi : a.e2Hi) ?? 0) >>> 6;
}

export interface PlacedMark extends NoteMark {
  /** Position relative to the top staff line. */
  y: number;
  events: number[];
}

const order: NoteMarkKind[] = ["gate", "accent", "hand", "fermata"];
/** Each family is drawn once per chord. Keep the source events for
 * removal even when the same sign is attached to several chord members. */
export function placeSigns(chord: EngravedChord, step: number): PlacedMark[] {
  if (!chord.notes.some((n) => n.signs)) return [];
  const low = chord.notes[0].staffPos,
    high = chord.notes[chord.notes.length - 1].staffPos;
  const top = (8 - high) * step,
    bottom = (8 - low) * step;
  const up = chord.stemDir === 1;
  const stem =
    chord.hideStem || chord.durationType === "whole" ? 0 : step * 6.5;
  let above = Math.min(-16, top - 10 - (up ? stem : 0)),
    below = Math.max(step * 8 + 16, bottom + 10 + (up ? 0 : stem));
  const out: PlacedMark[] = [];
  for (const kind of order) {
    const first = chord.notes.find((n) => n.signs && code(n.signs, kind));
    if (!first?.signs) continue;
    const value = code(first.signs, kind);
    const events = chord.notes
      .filter(
        (n) =>
          n.sourceEvent != null && n.signs && code(n.signs, kind) === value,
      )
      .map((n) => n.sourceEvent!);
    let y: number;
    if (kind === "gate") {
      // Center dots in a space if the adjacent half-step is a line.
      let p = up ? low - 2 : high + 2;
      if (p >= 0 && p <= 8 && p % 2 === 0) p += up ? -1 : 1;
      y = (8 - p) * step;
      above = Math.min(above, y - 13);
      below = Math.max(below, y + 13);
    } else if (kind === "fermata" && value === 2) {
      y = below;
    } else {
      y = above;
      above -= 14;
    }
    out.push({ kind, value, y, events });
  }
  return out;
}
