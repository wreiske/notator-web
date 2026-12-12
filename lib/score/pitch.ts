import type { StaffState } from "./notation";

const natural = [0, 2, 4, 5, 7, 9, 11];
const mod12 = (n: number) => ((n % 12) + 12) % 12;

// Each step away from C respells one more pitch class. In a minor
// signature Notator uses the row two places toward the sharp side.
// See tools/oracle/pitch-probes.cjs for all 30 rows.
const cMajor = [0, 1, 0, -1, 0, 0, 1, 0, -1, 0, -1, 0];
const sharpOrder = [8, 3, 10, 5, 0, 7, 2, 9, 4];
const flatOrder = [1, 6, 11, 4, 9, 2, 7];
const tables = Array.from({ length: 17 }, (_, i) => {
  const steps = i - 7;
  const row = cMajor.slice();
  const order = steps < 0 ? flatOrder : sharpOrder;
  const direction = Math.sign(steps);
  for (let j = 0; j < Math.abs(steps); j++) {
    const pc = order[j];
    row[pc] = natural.includes(mod12(pc - direction)) ? direction : 2 * direction;
  }
  return row;
});

type PitchKey = Pick<StaffState, "keyFifths" | "minor">;

/** Adjust the written octave as well as the letter for B sharp, C flat
 * and double accidentals. This never mutates the sounding key. */
export function spellPitch(
  midi: number,
  state: PitchKey,
  explicitAlter?: number | null,
  chord = false,
) {
  const pc = mod12(midi);
  const offset = 7 + state.keyFifths + (state.minor ? 2 : 0);
  // The chord dialog stops before the double-accidental rows.
  const row = chord
    ? Math.max(3, Math.min(12, offset))
    : Math.max(0, Math.min(16, offset));
  const forced =
    explicitAlter != null &&
    Math.abs(explicitAlter) <= 2 &&
    natural.includes(mod12(pc - explicitAlter));
  const alter = forced ? explicitAlter : (tables[row] ?? cMajor)[pc];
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
export function displayRoot(value: number, state: StaffState) {
  if ((value & 15) > 11) return "";
  const { letter, alter } = spellPitch(
    (value & 15) + state.transpose,
    state,
    null,
    true,
  );
  const root = "CDEFGAB"[letter];
  return (
    (value & 16 ? root.toLowerCase() : root) +
    (alter < 0 ? "♭" : alter > 0 ? "♯" : "")
  );
}
