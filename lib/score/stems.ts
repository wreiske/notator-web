/** Unbeamed stem and flag geometry, expressed in staff spaces. Line 3
 * is position 4, with the bottom line at 0. The end nearest the tip
 * controls a chord's extension above or below the staff. */
export function unbeamedStem(
  position: number,
  direction: 1 | -1,
  flags: number,
  step: number,
) {
  const plain = Math.max(7, direction * (4 - position)) / 2;
  // Different print sizes use different flag shoulders. The innermost
  // flag always starts at the same distance from the head. Each extra
  // flag sits one staff space farther along the stem.
  const inset =
    step === 20
      ? direction === 1
        ? 6
        : 7
      : step === 6 || step === 2
        ? 1
        : step === 4
          ? 2
          : 0;
  const recess = step ? inset / step : 0;
  return {
    height: plain + (flags > 1 ? flags - 1 - recess : 0),
    flagOffset: flags === 1 ? recess : 0,
  };
}

/** Inclusive horizontal rule centered under the note. Odd-width
 * noteheads at the largest staff size add one dot to the right. */
export function ledgerWidth(step: number) {
  switch (step) {
    case 20:
      return 38;
    case 12:
      return 25;
    case 6:
      return 13;
    case 4:
      return 9;
    default:
      return 5;
  }
}

/** Dot centers, radii and repeat distance measured from the center
 * of a notehead in each 3.21 staff size. Coordinates are printer dots. */
export function augmentationDot(step: number) {
  switch (step) {
    case 20:
      return { x: 25, y: 0.5, radius: 2.5, pitch: 12 };
    case 12:
      return { x: 17, y: 1, radius: 2, pitch: 8 };
    case 6:
      return { x: 8, y: 0, radius: 1.1, pitch: 4 };
    case 4:
      return { x: 6.5, y: 0.5, radius: 0.55, pitch: 3 };
    default:
      return { x: 4.5, y: 0.5, radius: 0.55, pitch: 1 };
  }
}

/** Ledger lines start in the normal head column. Extend through the
 * second column only if an offset head still needs this ledger. */
export function ledgerColumns(
  chord: Pick<
    import("./engraver").EngravedChord,
    "stemDir" | "hasSeconds" | "notes"
  >,
  position: number,
) {
  const home = chord.hasSeconds && chord.stemDir === -1 ? 1 : 0;
  if (
    chord.hasSeconds &&
    chord.notes.some(
      (head) =>
        head.chordOffset !== home &&
        (position < 4 ? head.staffPos <= position : head.staffPos >= position),
    )
  )
    return [0, 1] as const;
  return [home, home] as const;
}
