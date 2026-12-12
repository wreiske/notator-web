import type { StaffState } from "./notation";

const natural = [0, 2, 4, 5, 7, 9, 11];
const mod12 = (n: number) => ((n % 12) + 12) % 12;

// Each step away from C respells one more pitch class. In a minor
// signature Notator uses the row two places toward the sharp side.
// See tools/oracle/pitch-probes.cjs for all 30 rows.
const cMajor = [0, 1, 0, -1, 0, 0, 1, 0, -1, 0, -1, 0];
const sharpOrder = [8, 3, 10, 5, 0, 7, 2, 9, 4, 11, 6, 1];
const flatOrder = [1, 6, 11, 4, 9, 2, 7, 0, 5, 10, 3];
const tables = Array.from({ length: 24 }, (_, i) => {
  const steps = i - 11;
  const row = cMajor.slice();
  const order = steps < 0 ? flatOrder : sharpOrder;
  const direction = Math.sign(steps);
  const singles = steps < 0 ? 4 : 5;
  for (let j = 0; j < Math.abs(steps); j++) {
    const pc = order[j];
    row[pc] = j < singles ? direction : 2 * direction;
  }
  return row;
});

type PitchKey = Pick<StaffState, "keyFifths" | "minor">;

/** Adjust the written octave as well as the letter for B sharp, C flat
 * and double accidentals. This never mutates the sounding key. */
export function spellPitch(
  midi: number,
  state: PitchKey,
  shift?: number | null,
  chord = false,
) {
  const pc = mod12(midi);
  // H moves seven steps toward flats. Shift-H moves seven toward
  // sharps. This is relative to the key, even for a natural note.
  const offset = state.keyFifths + (state.minor ? 2 : 0) + 7 * (shift ?? 0);
  const row = chord
    ? Math.max(-4, Math.min(5, offset))
    : Math.max(-11, Math.min(12, offset));
  const alter = (tables[row + 11] ?? cMajor)[pc];
  const written = midi - alter;
  const letter = natural.indexOf(mod12(written));
  return {
    letter,
    alter,
    diatonicStep: (Math.floor(written / 12) - 5) * 7 + letter,
  };
}

/** Chord case and transposition affect the label alone. Keep the stored
 * root in the symbol for edit identity, undo and moves between staves. */
export function displayRoot(value: number, state: StaffState, code = 0) {
  if ((value & 15) > 11) return "";
  const { letter, alter } = spellPitch(
    (value & 15) + state.transpose,
    state,
    code > 0 && code <= 5 ? code - 3 : null,
    true,
  );
  const root = "CDEFGAB"[letter];
  return (
    (value & 16 ? root.toLowerCase() : root) +
    (alter < 0 ? "♭" : alter > 0 ? "♯" : "")
  );
}

export const spellingChoices = ["Automatic", "−2", "−1", "0", "+1", "+2"];

/** 3.21 uses a fresh automatic spelling when stepping through zero.
 * Byte 3 is a valid stored choice from the note attribute dialog. */
export function nextSpelling(code: number, delta: -1 | 0 | 1) {
  if (!delta) return 0;
  const current = code >= 1 && code <= 5 ? code : 3;
  const next = Math.max(1, Math.min(5, current + delta));
  return next === 3 ? 0 : next;
}

export function spellingKey(
  e: Pick<
    KeyboardEvent,
    | "altKey"
    | "metaKey"
    | "ctrlKey"
    | "shiftKey"
    | "key"
    | "code"
    | "isComposing"
    | "defaultPrevented"
    | "repeat"
  >,
) {
  if (
    e.defaultPrevented ||
    e.isComposing ||
    e.repeat ||
    e.metaKey ||
    e.ctrlKey ||
    (e.code !== "KeyH" && e.key.toLowerCase() !== "h")
  )
    return;
  return e.altKey ? 0 : e.shiftKey ? 1 : -1;
}
