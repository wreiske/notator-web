/** P_USER 58, left to right in the diagram. Fret zero is the strip
 * above the nut where a click cycles open, mute, then blank. */
export const strings = ["Low E", "A", "D", "G", "B", "High E"];
export const emptyGrid = [0, 0, 0, 0, 0, 0] as const;

export function setFret(
  grid: readonly number[] = emptyGrid,
  string: number,
  fret: number,
) {
  const next = Array.from(grid);
  const prev = next[string];
  if (
    !Number.isInteger(string) ||
    string < 0 ||
    string > 5 ||
    !Number.isInteger(fret) ||
    fret < 0 ||
    fret > 5
  )
    return next;
  if (!fret) next[string] = prev === 0 ? 1 : prev === 2 ? 0 : 2;
  else next[string] = prev === fret + 2 ? 0 : fret + 2;
  return next;
}

export function stringMark(v: number) {
  return ["–", "○", "×", "1", "2", "3", "4", "5"][v] ?? "–";
}
export function stringName(v: number) {
  return v === 0
    ? "blank"
    : v === 1
      ? "open"
      : v === 2
        ? "muted"
        : "fret " + (v - 2);
}

export const shapes = [
  { name: "C", value: 0, fingering: [2, 5, 4, 1, 3, 1] },
  { name: "D", value: 2, fingering: [2, 2, 1, 4, 5, 4] },
  { name: "Dm", value: 2, fingering: [2, 2, 1, 4, 5, 3] },
  { name: "E", value: 4, fingering: [1, 4, 4, 3, 1, 1] },
  { name: "Em", value: 4, fingering: [1, 4, 4, 1, 1, 1] },
  { name: "F", value: 5, fingering: [3, 5, 5, 4, 3, 3] },
  { name: "G", value: 7, fingering: [5, 4, 1, 1, 1, 5] },
  { name: "A", value: 9, fingering: [2, 1, 4, 4, 4, 1] },
  { name: "Am", value: 9, fingering: [2, 1, 4, 4, 3, 1] },
  { name: "B7", value: 11, fingering: [2, 4, 3, 4, 1, 4] },
];
