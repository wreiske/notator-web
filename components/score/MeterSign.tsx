/** Scalable figures for the score. Coordinates use one 26 x 38 em per
 * figure. Both rows share an axis, even when only one needs two digits. */
const figures = [
  "M13 0C4 0 0 9 0 19S4 38 13 38S26 29 26 19S22 0 13 0ZM13 2C18 2 19 9 19 19S18 36 13 36S7 29 7 19S8 2 13 2Z",
  "M16 0H17V30Q17 36 26 36V38H3V36Q11 36 11 30V13H5V12Q13 8 16 0Z",
  "M0 37C0 30 18 22 18 11C18 5 15 2 11 2Q6 2 5 5C10 5 10 13 5 13C-4 13 0 0 12 0C20 0 26 5 26 12C26 20 13 23 6 31C15 25 19 33 22 32Q24 32 26 28L27 29Q25 38 20 38C16 38 15 34 10 34Q6 34 2 38H0Z",
  "M10 17C16 17 18 14 18 9C18 5 15 2 11 2Q6 2 5 5C10 6 10 13 5 13C-4 13 0 0 12 0C20 0 26 4 26 10Q26 15 18 18Q27 20 27 27C27 34 21 38 12 38C-1 38 -4 25 5 25C10 25 10 32 5 33Q7 36 12 36C16 36 19 33 19 27C19 22 16 19 10 19Z",
  "M11 0H25Q17 7 4 24H14V16L20 9V24H27V26H20V31Q20 36 28 36V38H4V36Q14 36 14 31V26H0L9 15Z",
  "M3 0Q13 4 25 0Q21 11 5 7L4 17C16 12 26 16 26 26C26 34 19 38 11 38Q1 38 -1 29H1Q4 36 11 36C16 36 19 33 19 26C19 18 14 15 4 20H1Z",
  "M7 18Q10 15 15 15C23 15 26 20 26 26C26 34 20 38 13 38C4 38 0 30 0 19C0 6 7 0 15 0C27 0 28 12 21 11C17 11 19 2 14 2Q7 2 7 18ZM7 24Q7 36 13 36Q19 36 19 26Q19 17 13 17C9 17 7 19 7 24Z",
  "M0 9Q2 -4 12 2Q20 6 22 0H24C22 8 13 14 13 28Q13 36 18 36V38H3V36Q7 36 7 29C7 19 16 12 19 7Q16 9 9 6Q3 4 1 10Z",
  "M8 18C-4 11 0 0 13 0C26 0 31 10 19 17C33 25 25 38 13 38C0 38 -6 25 8 18ZM17 16C24 12 23 2 13 2C4 2 2 10 17 16ZM10 20C2 24 2 36 13 36C23 36 26 27 10 20Z",
];
// Nine uses an inverted six.

const sizes: Record<
  number,
  {
    offset: number;
    advance: number;
    width: number;
    height: number;
    top: number;
  }
> = {
  20: { offset: 26, advance: 25, width: 26, height: 37, top: 2 },
  12: { offset: 16, advance: 16, width: 14, height: 19, top: 3 },
  6: { offset: 9, advance: 8, width: 9, height: 10, top: 2 },
  4: { offset: 6.5, advance: 6, width: 5.5, height: 7, top: 1 },
  2: { offset: 3.5, advance: 2, width: 2.5, height: 4, top: 0.5 },
  9: { offset: 0, advance: 12, width: 11, height: 16, top: 1 },
};
export function MeterSign({
  x,
  top,
  numerator,
  denominator,
  step,
  color,
  common,
}: {
  x: number;
  top: number;
  numerator: number;
  denominator: number;
  step: number;
  color: string;
  common?: boolean;
}) {
  const s = step || 9;
  const metrics = sizes[s] ?? sizes[9];
  const { offset, advance, width, height } = metrics;
  const stroke = s === 4 ? 0.7 : 0;
  const row = (n: number, y: number) => {
    const text = String(n);
    return Array.from(text, (c, i) => {
      const digit = Number(c);
      const bearing =
        s === 20
          ? digit === 4
            ? -1
            : digit === 1 || text.length === 2
              ? 1
              : 0
          : 0;
      const center = offset + advance * (i - (text.length - 1) / 2) + bearing;
      const h = digit === 4 && s >= 12 ? height + 1 : height;
      return (
        <g
          key={i}
          transform={`translate(${center} ${y + metrics.top}) scale(${width / 26} ${h / 38}) translate(-13 0)`}
        >
          <path
            d={figures[digit === 9 ? 6 : digit]}
            fillRule="evenodd"
            strokeWidth={stroke}
            strokeLinejoin="round"
            stroke={stroke ? color : undefined}
            transform={digit === 9 ? "rotate(180 13 19)" : undefined}
          />
        </g>
      );
    });
  };
  const label = `${numerator}/${denominator}`;
  return (
    <g
      data-meter={label}
      aria-label={
        common ? (denominator === 2 ? "Cut time" : "Common time") : label
      }
      role="img"
      transform={`translate(${x} ${top}) scale(${9 / s})`}
      fill={color}
    >
      {common ? (
        <g
          transform={`translate(${offset + (s === 20 ? 5 : 0)} ${s * 2 + (s === 9 ? 0 : 0.5)}) scale(${s / 20})`}
        >
          <path
            d="M14 4Q10 19 0 19C-18 19 -21 -19 0 -19C14 -19 18 -4 9 -4C3 -4 6 -14 3 -16C-9 -21 -12 17 0 17Q9 17 12 4Z"
            stroke={s < 8 ? color : undefined}
            strokeWidth={stroke + 1}
          />
          {denominator === 2 && (
            <path
              d="M0 -25V25"
              fill="none"
              stroke={color}
              strokeWidth={Math.max(2, 20 / s)}
            />
          )}
        </g>
      ) : (
        <>
          {row(numerator, 0)}
          {row(denominator, 2 * s)}
        </>
      )}
    </g>
  );
}
