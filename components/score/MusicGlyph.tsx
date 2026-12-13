import type { ReactNode } from "react";
import { DYNAMICS } from "@/lib/score/symbols";

/** Outlines are drawn here in a common design grid. The print metrics
 * determine where to fit them for each of the five staff sizes. */
function box(path: string, viewBox = "0 0 100 100") {
  return { viewBox, body: <path d={path} fillRule="evenodd" /> };
}

function accent(v: number) {
  switch (v) {
    case 1:
      return box("M0 0L100 48V56L0 100V84L80 52L0 18Z");
    case 2:
    case 3:
    case 6:
      return {
        viewBox: "0 0 100 100",
        body: (
          <g transform={v === 3 ? "rotate(180 50 50)" : undefined}>
            <path d="M0 0H18L55 72L85 0H100L53 100H46Z" />
            {v === 6 && <path d="M24 0H76L67 17H33Z" />}
          </g>
        ),
      };
    case 4:
    case 20:
      return box("M0 0H100L60 100H44Z");
    case 5:
    case 21:
    case 22:
      return box("M0 0H100V100H0Z");
    case 7:
      return box("M0 100V0H100V100H87V33H13V100Z");
    case 8:
      return box("M50 0A50 50 0 1 1 49.99 0ZM50 22A28 28 0 1 1 49.99 22Z");
    case 9:
      return box("M40 0H60V40H100V60H60V100H40V60H0V40H40Z");
    case 17:
    case 18:
      return {
        viewBox: "0 0 100 100",
        body: (
          <g transform={v === 18 ? "rotate(180 50 50)" : undefined}>
            <path d="M0 100C3 -33 97 -33 100 100H95C92 12 8 12 5 100Z" />
            <ellipse cx={50} cy={80} rx={11} ry={20} />
          </g>
        ),
      };
    case 19:
    case 23:
      return {
        viewBox: "0 0 100 100",
        body: <circle cx={50} cy={50} r={50} />,
      };
    case 24:
      return box("M0 0H100V100H0ZM12 14H88V86H12Z");
  }
  return null;
}

function direction(v: number) {
  if (v === 3 || v === 4)
    return {
      viewBox: "0 0 194 100",
      body: (
        <>
          <path
            fillRule="evenodd"
            d="M0 94H11L32 7H20L22 1H58C111 1 93 99 38 99H0ZM46 7L25 93H36C73 93 93 7 54 7Z"
          />
          <circle cx={91} cy={92} r={8} />
          {v === 3 ? (
            <path d="M103 98L111 66H116C115 112 172 94 150 63L130 39C107 12 151 -10 170 6L176 1H181L173 34H167C173 -7 119 3 140 30L160 53C185 84 138 113 114 94L109 99Z" />
          ) : (
            <path d="M180 32H174C169 -25 121 20 122 72C122 105 156 96 172 61L177 64L168 99H164L162 94C130 110 98 94 107 54C115 19 150 -15 175 6L182 0H186Z" />
          )}
          <circle cx={186} cy={92} r={8} />
        </>
      ),
    };
  if (v === 2 || v === 6)
    return {
      viewBox: "0 0 100 150",
      body: (
        <>
          <path d="M69 15C66 1 20 2 32 27C42 48 94 74 94 107C94 136 58 155 35 148Q14 144 16 129A10 10 0 1 1 32 137C48 154 87 131 72 109C53 83 9 65 10 34C11 5 50 -8 73 5A10 10 0 1 1 69 15Z" />
          <path d="M0 129L95 12L100 12V19L5 136H0Z" />
          <circle cx={12} cy={77} r={9} />
          <circle cx={90} cy={70} r={10} />
        </>
      ),
    };
  if (v === 0 || v === 1 || v === 5)
    return {
      viewBox: "0 0 100 140",
      body: (
        <>
          <path
            fillRule="evenodd"
            d="M50 14C94 14 94 126 50 126C6 126 6 14 50 14ZM50 18C65 18 72 38 72 70S65 122 50 122C35 122 28 102 28 70S35 18 50 18Z"
          />
          <path d="M47 0H53V66H100V74H53V140H47V74H0V66H47Z" />
        </>
      ),
    };
  return null;
}

function ornament(v: number) {
  if (v <= 2)
    return {
      viewBox: v === 2 ? "0 0 160 96" : "0 9 160 78",
      body: (
        <>
          <path d="M37 57A11 11 0 1 1 44 76C10 94 -13 52 10 25C35 -6 59 19 80 39S121 82 142 64C162 46 145 18 129 32A10 10 0 1 1 113 22C137 -4 177 39 152 68C123 103 96 84 74 61S33 18 15 33C-1 53 18 79 37 57Z" />
          {v === 2 && <path d="M76 0H84V96H76Z" />}
        </>
      ),
    };
  if (v === 3 || v === 4)
    return {
      viewBox: v === 3 ? "0 0 210 100" : "0 3 210 91",
      body: (
        <>
          <path d="M0 65L64 3L106 43L146 3L183 43L204 22L210 28L146 94L104 54L63 94L26 57L6 74Z" />
          {v === 3 && <path d="M101 0H109V100H101Z" />}
        </>
      ),
    };
  if (v === 5)
    return {
      viewBox: "0 0 130 100",
      body: (
        <path d="M36 0H54L43 30H64L61 38H40L25 80Q20 97 44 80L47 85Q-3 119 7 80L23 38H0L3 30H26ZM60 35Q94 18 87 49Q106 19 124 31Q138 48 119 52Q108 52 108 42Q88 50 74 98H54L71 46Q74 34 60 42Z" />
      ),
    };
  if (v >= 6 && v <= 8) {
    const count = v - 5;
    return {
      viewBox: `0 0 16 ${count * 12 - 1}`,
      body: Array.from({ length: count }, (_, i) => (
        <path
          key={i}
          transform={`translate(0 ${12 * i})`}
          d="M0 5L16 0V6L0 11Z"
        />
      )),
    };
  }
  return null;
}

// Music dynamics have long ascenders and descenders. The narrower advances
// let neighbouring letters overlap without relying on installed italic fonts.
const letters: Record<string, [number, string]> = {
  p: [
    21,
    "M0 31L2 29H5L11 13Q11 9 6 15L5 14Q10 5 14 11L14 13Q23 5 25 15Q25 27 12 25L10 29H14L13 31ZM13 22Q16 27 20 19C24 9 17 9 14 18Z",
  ],
  f: [
    14,
    "M0 27Q4 32 6 21L9 12H5L6 10H10Q15 -3 21 1Q25 5 21 7Q17 8 18 3Q16 2 14 10H18L17 12H13L10 21Q6 35 0 30Q-3 28 0 27Z",
  ],
  m: [
    25,
    "M1 14Q7 6 10 11L9 14Q18 6 18 14Q29 5 27 15L24 22L29 19L29 21Q18 30 19 22L23 14Q22 10 16 17L13 25H9L13 14Q12 10 7 17L4 25H0L5 13Q4 11 2 15Z",
  ],
  s: [
    14,
    "M13 15Q11 9 7 13Q5 14 10 17C21 23 2 30 0 22Q0 19 4 20Q5 25 10 22Q12 20 6 17C0 13 10 6 15 11Q17 15 13 15Z",
  ],
  z: [16, "M1 15L4 10H18L18 12L5 22H14L18 19L16 25H0V23L13 13H4L2 16Z"],
};
function dynamics(name: string) {
  const body: ReactNode[] = [];
  let width = 0;
  for (const c of name) {
    const [advance, d] = letters[c];
    body.push(
      <path
        d={d}
        key={width}
        fillRule="evenodd"
        transform={`translate(${width} 0)`}
      />,
    );
    width += advance;
  }
  const left = name.startsWith("f") ? -1.6 : 0;
  const overhang = name.endsWith("f") ? 9.1 : name.endsWith("z") ? 2 : 4;
  return {
    viewBox: `${left} ${name.includes("f") ? 0 : 8.5} ${width + overhang - left} ${name.includes("f") ? 31.4 : 22.5}`,
    body,
  };
}

export function musicGlyph(subtype: number, v: number) {
  switch (subtype) {
    case 62:
      return DYNAMICS[v] ? dynamics(DYNAMICS[v]) : null;
    case 63:
      return direction(v);
    case 66:
      return ornament(v);
    case 67:
      return accent(v);
  }
  return null;
}
