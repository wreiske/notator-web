import type { paperSize } from "./paper-check";

/** PDF page commands in millimetres, laid out from the top left. The
 * calibration chart only uses the stock name and dimensions we supply. */
export function printerTestMarks({
  name,
  width,
  height,
}: ReturnType<typeof paperSize>) {
  const unit = 72 / 25.4;
  const pt = (value: number) => (value * unit).toFixed(5);
  const y = (v: number) => pt(height - v);
  const marks: string[] = [];
  const xy = (a: number, b: number) => pt(a) + " " + y(b);
  function line(
    a: number,
    b: number,
    c: number,
    d: number,
    weight = 0.2,
    gray = 0,
  ) {
    marks.push(
      gray + " G " + pt(weight) + " w " + xy(a, b) + " m " + xy(c, d) + " l S",
    );
  }
  function text(
    a: number,
    b: number,
    size: number,
    str: string,
    bold = false,
    rotate = false,
  ) {
    const content = str.replace(/[()\\]/g, "\\$&");
    marks.push(
      "0 g BT /" +
        (bold ? "Bold" : "Regular") +
        " " +
        size +
        " Tf " +
        (rotate ? "0 1 -1 0 " : "1 0 0 1 ") +
        xy(a, b) +
        " Tm (" +
        content +
        ") Tj ET",
    );
  }
  const cx = width / 2,
    cy = height / 2;
  const x = cx - 50,
    top = cy - 50,
    base = cy + 50,
    left = cx - 74;
  // A ladder at each edge lets the player check the physical printable
  // area. These are the only marks deliberately close to the paper edge.
  for (let mm = 1; mm <= 20; mm++) {
    const major = mm % 5 === 0;
    const len = major ? 6 : 2.5;
    for (const v of [mm, height - mm]) {
      line(cx - len, v, cx + len, v, major ? 0.32 : 0.16);
      if (major) text(cx + 8, v + 0.85, 7, "" + mm);
    }
    for (const u of [mm, width - mm]) {
      line(u, cy - len, u, cy + len, major ? 0.32 : 0.16);
      if (major) text(u - 0.9, cy + 10, 7, "" + mm);
    }
  }
  // A centred block fits even on the 210 mm side of landscape A4.
  text(left, top - 28, 10, "NOTATOR ONLINE", true);
  text(cx + 30, top - 28, 9, name + "   /   " + width + " x " + height + " mm");
  line(left, top - 25, cx + 74, top - 25, 0.3);
  text(left, top - 15, 21, "Check the printed size", true);
  text(
    left,
    top - 9,
    10,
    "Print at 100% or Actual size. Turn off any Fit or Shrink option.",
  );
  for (const h of [top, base]) {
    line(x - 3, h, x + 103, h, 0.25);
    for (let i = 1; i < 100; i++) {
      const len = i % 10 === 0 ? 4 : i % 5 === 0 ? 2.5 : 1.25;
      line(
        x + i,
        h,
        x + i,
        h + (h === top ? len : -len),
        i % 5 === 0 ? 0.24 : 0.13,
      );
    }
  }
  for (const a of [x, x + 100]) {
    line(a, top - 3, a, base + 3, 0.25);
    for (let i = 1; i < 100; i++) {
      const len = i % 10 === 0 ? 4 : i % 5 === 0 ? 2.5 : 1.25;
      line(
        a,
        top + i,
        a + (a === x ? len : -len),
        top + i,
        i % 5 === 0 ? 0.24 : 0.13,
      );
    }
  }
  for (let mm = 10; mm < 100; mm += 10) {
    text(x + mm - 1.6, top + 8, 8, "" + mm);
    text(x + 5.5, top + mm + 1, 8, "" + mm);
  }
  text(cx - 7, base - 7, 11, "100 mm", true);
  text(x + 94, cy + 7, 11, "100 mm", true, true);
  line(cx - 4, cy, cx + 4, cy, 0.28);
  line(cx, cy - 4, cx, cy + 4, 0.28);
  text(cx - 19.6, cy - 13, 12, "Measure both sides", true);
  text(cx - 26.3, cy + 13, 9, "Use the center of each corner cross.");
  text(cx - 26.3, cy + 18, 9, "Each small division is one millimetre.");
  text(left, base + 15, 10, "Width", true);
  line(left + 14, base + 15.4, left + 35, base + 15.4);
  text(left + 37, base + 15, 10, "mm");
  text(cx - 25, base + 15, 10, "Height", true);
  line(cx - 10, base + 15.4, cx + 11, base + 15.4);
  text(cx + 13, base + 15, 10, "mm");
  text(cx + 25, base + 15, 10, "Margin", true);
  line(cx + 40, base + 15.4, cx + 61, base + 15.4);
  text(cx + 63, base + 15, 10, "mm");
  line(left, base + 20, cx + 74, base + 20, 0.2, 0.55);
  text(
    left,
    base + 26,
    9,
    "For the margin, check all four edges. Use the largest distance to the first complete mark.",
  );
  text(
    left,
    base + 31,
    9,
    "Enter the measurements in IMG / PDF under Check printed size. Keep the same printer settings.",
  );
  return marks.join("\n");
}
