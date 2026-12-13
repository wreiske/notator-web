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
