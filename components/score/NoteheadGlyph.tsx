import type { NoteheadStyle } from "@/lib/score/notation";

/** Placed in staff space, with color inherited from the selection/playback layer. */
export function NoteheadGlyph({
  style,
  background,
  open,
  whole = false,
  printerStep,
}: {
  style: NoteheadStyle;
  background: string;
  open: boolean;
  whole?: boolean;
  printerStep?: number;
}) {
  const solid = "currentColor";
  const hollow = style.startsWith("open");
  switch (style) {
    case "x":
    case "boxedX":
    case "boldX":
    case "circledX":
      return (
        <g stroke={solid} fill="none" strokeWidth={1.3}>
          {style === "boxedX" && (
            <rect x="-4.6" y="-4.6" width="9.2" height="9.2" />
          )}
          {style === "circledX" && <circle r="5.4" />}
          <path
            d="M-4 -3.8 4 3.8M4 -3.8 -4 3.8"
            strokeWidth={style === "x" || style === "boxedX" ? 1.35 : 2.6}
          />
        </g>
      );
    case "openDiamond":
    case "diamond":
      return (
        <path
          d="M0 -4.7 5 0 0 4.7 -5 0Z"
          fill={hollow ? background : solid}
          stroke={solid}
          strokeWidth="1.4"
        />
      );
    case "openTriangle":
    case "triangle":
    case "openInverted":
    case "inverted":
      return (
        <path
          d="M0 -4.8 5.6 3 -5.6 3Z"
          transform={
            style === "inverted" || style === "openInverted"
              ? "scale(1 -1)"
              : undefined
          }
          fill={hollow ? background : solid}
          stroke={solid}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
      );
    case "slash":
      return <path d="M-4.8 1.2 4.8 -2.8V-0.4L-4.8 3Z" fill={solid} />;
    case "wideSlash":
      return <path d="M-4.5 1.5 4.5 -6.5V-1.5L-4.5 6.5Z" fill={solid} />;
    case "shaded":
      return (
        <g stroke={solid} strokeWidth="1.45" strokeLinecap="round">
          <path d="M-3 -2h0M0 -2h0M3 -2h0M-4.5 0h0M-1.5 0h0M1.5 0h0M4.5 0h0M-3 2h0M0 2h0M3 2h0" />
        </g>
      );
    default:
      if (printerStep && !open && !whole) {
        // The printer centers solid heads half a dot below their staff
        // position. A shear preserves the thickness between staff lines.
        return (
          <ellipse
            rx={printerStep <= 6 ? 4.65 : 4.72}
            ry={4.5 - 4.45 / printerStep}
            transform={`translate(0 ${4.5 / printerStep}) skewX(-16)`}
            fill={solid}
            stroke="none"
          />
        );
      }
      return (
        <ellipse
          rx={whole ? 5.8 : 5}
          ry={3.5}
          transform={whole ? undefined : "rotate(-22)"}
          fill={open ? background : solid}
          stroke={solid}
          strokeWidth={open ? 1.8 : 0.8}
        />
      );
  }
}
