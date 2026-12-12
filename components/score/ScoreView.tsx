"use client";

import {
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  type MouseEvent,
  type ReactElement,
} from "react";
import type {
  PrintPageLayout,
  SignatureChange,
  Track,
  TrackScoreMetadata,
} from "@/lib/son-parser/types";
import {
  BASS_FLAT_POS,
  BASS_SHARP_POS,
  TREBLE_FLAT_POS,
  TREBLE_SHARP_POS,
  alignEngravedTracks,
  beamLevelForDuration,
  engraveTrack,
  scoreXToTick,
  staffPosToMidiPitch,
  tickToScoreX,
  tickInMeasureToX,
  type AccidentalKind,
  type EngravedChord,
  type EngravedRest,
  type EngravedTrackScore,
  type ScoreOptions,
  type StaffId,
} from "@/lib/score/engraver";
import { CLEFS, cancelledFifths, changeWidth, staffAt, type StaffChange } from "@/lib/score/notation";
import { LABEL_WIDTH, paginateScore, type ScoreSystem, type PaperSize } from "@/lib/score/pages";
import { snapDisplay, snapTuplet } from "@/lib/score/rhythm";
import { NoteheadGlyph } from "./NoteheadGlyph";
import { midiNoteName } from "@/lib/notator/format";
import { useTheme } from "@/components/ui/ThemeSwitcher";

export type ScoreTheme = "auto" | "blueprint" | "atari" | "paper";

export type ScoreTool =
  | "select"
  | "erase"
  | "note-whole"
  | "note-half"
  | "note-quarter"
  | "note-eighth"
  | "note-sixteenth"
  | "note-thirtysecond"
  | "note-sixtyfourth"
  | "rest-quarter"
  | "sym-text"
  | "sym-lyrics"
  | "sym-chord"
  | "sym-dynamics"
  | "sym-slur"
  | "sym-cresc"
  | "sym-decresc"
  | "sym-ending"
  | "sym-trill"
  | "sym-accent";

export interface ScoreViewProps {
  /** One or more tracks to engrave (1 = Single Track, >1 = Multi-Track Full Score) */
  tracks: Track[];
  signatures?: SignatureChange[];
  totalTicks: number;
  ticksPerMeasure: number;
  currentTick: number;
  isPlaying: boolean;
  options: ScoreOptions;
  theme?: ScoreTheme;
  zoom?: number;
  catchPlayhead?: boolean;
  /** Compact height mode for docked bottom panel */
  compact?: boolean;
  /** Per-track .SON Staff Style + SUP16.RSC Single-Note Attributes keyed by track.trackIndex */
  trackMetaBySlot?: Record<number, TrackScoreMetadata>;
  /** .SON Print/Page Layout settings (Header 0x3E0..0x3F7 + Slot 6) */
  printLayout?: PrintPageLayout | null;
  /** Multi-system paginated sheet music mode (`Page Mode`) */
  pageMode?: boolean;
  paper?: PaperSize;
  /** Produce self-contained static sheet output without transport overlays. */
  output?: boolean;
  /** Song title shown in Page Mode sheet header */
  songTitle?: string;
  /** Active interactive editing tool (default "select") */
  activeTool?: ScoreTool;
  /** Ref forwarded to SVG element for Export SVG / Print */
  svgExportRef?: React.RefObject<SVGSVGElement | null>;
  onSeek?: (tick: number) => void;
  onAuditionNote?: (pitch: number, velocity: number) => void;
  voice?:number;
  onPlaceNote?: (tick: number, pitch: number, trackSlot: number, velocity: number, voice?:number) => void;
  onInspectNote?: (trackSlot: number, eventIndex: number) => void;
  onDeleteNote?: (tick: number, pitch: number, trackSlot: number, eventIndex?: number) => void;
  onPlaceSymbol?: (tick: number, trackSlot: number, tool: ScoreTool) => void;
  onDeleteSymbol?: (symbolIndex: number, trackSlot: number) => void;
}

// Score ticks are always normalized to 192 per quarter note. Bucket the
// sounding overlay separately from the static engraving so seeking and
// playback only visit noteheads in the current beat.
const TICKS_PER_QUARTER = 192;
interface Highlight {
  start: number;
  end: number;
  x: number;
  y: number;
  shape: ReactElement;
  id: string;
}

const STEP_PX = 4.5; // Half-space (distance between adjacent line and space)
const LINE_GAP = STEP_PX * 2; // 9px between staff lines
const STAFF_HEIGHT = LINE_GAP * 4; // 36px for 5 lines
const GRAND_GAP = 48; // Vertical space between Treble bottom line and Bass top line
const TRACK_LABEL_W = LABEL_WIDTH;
const TOP_PAD = 38;
const BOTTOM_PAD = 34;

const DYNAMICS_LABELS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];
const ACCENT_GLYPHS = [">", ".", "—", "^", "sfz", "𝄐"];

const THEME_PALETTE: Record<
  Exclude<ScoreTheme, "auto">,
  {
    bg: string;
    ink: string;
    staffLine: string;
    barLine: string;
    muted: string;
    accent: string;
    playhead: string;
    selectBg: string;
    symbol: string;
    chord: string;
    lyric: string;
  }
> = {
  blueprint: {
    bg: "#070b26",
    ink: "#eef2ff",
    staffLine: "#3b54aa",
    barLine: "#5a7ae0",
    muted: "#8ea4e0",
    accent: "#44ddff",
    playhead: "#ff5566",
    selectBg: "rgba(68, 136, 255, 0.25)",
    symbol: "#ffbb44",
    chord: "#44ddff",
    lyric: "#a6e3c2",
  },
  atari: {
    bg: "#ffffff",
    ink: "#000000",
    staffLine: "#222222",
    barLine: "#000000",
    muted: "#444444",
    accent: "#1d4ed8",
    playhead: "#dc2626",
    selectBg: "rgba(29, 78, 216, 0.14)",
    symbol: "#111111",
    chord: "#000000",
    lyric: "#111111",
  },
  paper: {
    bg: "#fbf9f1",
    ink: "#17171c",
    staffLine: "#47443d",
    barLine: "#23211d",
    muted: "#6b665c",
    accent: "#2563eb",
    playhead: "#dc2626",
    selectBg: "rgba(37, 99, 235, 0.15)",
    symbol: "#1e3a8a",
    chord: "#0f172a",
    lyric: "#334155",
  },
};

// ─── Vector Music Glyphs (Pure SVG Paths — Zero Font Fallback Issues) ───────

function TrebleClefGlyph({
  x,
  bottomLineY,
  color,
}: {
  x: number;
  bottomLineY: number;
  color: string;
}) {
  // Anchored so the G4 spiral centers squarely on bottomLineY - 2*STEP_PX (line 2)
  const gLineY = bottomLineY - LINE_GAP;
  return (
    <g
      transform={`translate(${x}, ${gLineY}) scale(0.95)`}
      fill="none"
      stroke={color}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Main G-clef S-curve & lower spiral */}
      <path
        d="M 1 20 C -5 22, -7 16, -3 14 C 0 13, 2 16, 0 18 M 1 20 L 2 -27 C 2 -32, 7 -32, 8 -26 C 9 -18, -7 -10, -7 1 C -7 9, 1 12, 7 8 C 12 4, 11 -4, 4 -5 C -2 -6, -5 -1, -2 4 C 0 6, 3 5, 4 3"
        strokeWidth="1.95"
      />
      <circle cx="-2.5" cy="17.2" r="2.1" fill={color} stroke="none" />
    </g>
  );
}

function BassClefGlyph({
  x,
  bottomLineY,
  color,
}: {
  x: number;
  bottomLineY: number;
  color: string;
}) {
  // F3 line is 4th line from bottom: bottomLineY - 3 * LINE_GAP
  const fLineY = bottomLineY - 3 * LINE_GAP;
  return (
    <g transform={`translate(${x}, ${fLineY})`} fill={color} stroke={color}>
      <circle cx="-4" cy="0" r="3" stroke="none" />
      <path
        d="M -4 -1 C -3 -8, 8 -8, 8 1 C 8 9, 1 15, -6 19"
        fill="none"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="13.5" cy="-4" r="1.75" stroke="none" />
      <circle cx="13.5" cy="4.5" r="1.75" stroke="none" />
    </g>
  );
}

function PercussionClefGlyph({
  x,
  bottomLineY,
  color,
}: {
  x: number;
  bottomLineY: number;
  color: string;
}) {
  const midY = bottomLineY - 2 * LINE_GAP;
  return (
    <g fill={color}>
      <rect x={x - 4} y={midY - LINE_GAP} width="3" height={LINE_GAP * 2} />
      <rect x={x + 2} y={midY - LINE_GAP} width="3" height={LINE_GAP * 2} />
    </g>
  );
}

function PianoBraceGlyph({
  x,
  topY,
  bottomY,
  color,
}: {
  x: number;
  topY: number;
  bottomY: number;
  color: string;
}) {
  const midY = (topY + bottomY) / 2;
  const h = bottomY - topY;
  return (
    <path
      d={`M ${x} ${topY} C ${x - 11} ${topY + h * 0.14}, ${x - 2} ${midY - h * 0.12}, ${x - 11} ${midY} C ${x - 2} ${midY + h * 0.12}, ${x - 11} ${bottomY - h * 0.14}, ${x} ${bottomY}`}
      fill="none"
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="round"
    />
  );
}

function StaffSigns({ change, x, bottom, color, drums = false }: {
  change: StaffChange; x: number; bottom: number; color: string; drums?: boolean;
}) {
  const { clef, changeClef, changeKey, keyFifths, previousKey } = change;
  const def = CLEFS[clef & 7];
  const center = x + 14;
  const keyX = x + (changeClef ? 30 : 0) + 4;
  const cancelled = cancelledFifths(change);
  const pos = (key: number, index: number) => {
    const positions = def.family === "F"
      ? key > 0 ? BASS_SHARP_POS : BASS_FLAT_POS
      : key > 0 ? TREBLE_SHARP_POS : TREBLE_FLAT_POS;
    let value = positions[index] ?? 4;
    if (def.family === "C") {
      value += 2 - def.bottom;
      while (value > 9) value -= 7;
    }
    return bottom - value * STEP_PX;
  };
  return (
    <g fill={color} data-clef={changeClef ? clef : undefined} data-key={changeKey ? keyFifths : undefined}>
      {changeClef && (drums
        ? <PercussionClefGlyph x={center} bottomLineY={bottom} color={color} />
        : def.family === "G"
          ? <TrebleClefGlyph x={center} bottomLineY={bottom} color={color} />
          : def.family === "F"
            ? <BassClefGlyph x={center} bottomLineY={bottom} color={color} />
            : <g transform={`translate(${center}, ${bottom + def.bottom * STEP_PX})`}>
                <rect x="-10" y="-17" width="3.8" height="34" />
                <rect x="-4" y="-17" width="1.5" height="34" />
                {[1, -1].map(dir => <path key={dir} transform={`scale(1 ${dir})`}
                  d="M-2 0 1 -6 Q1 -2 4 -2 C10 -2 9 -16 4 -16 Q1 -16 2 -12 C-4 -9 -4 -18 4 -18 C16 -18 14 0 4 0 Q2 0 1 -1Z"
                />)}
              </g>
      )}
      {changeClef && !drums && def.octave !== 0 && <text
        x={center} y={def.octave === 1 ? bottom - STAFF_HEIGHT - 8 : bottom + 17}
        textAnchor="middle" fontFamily="serif" fontSize="10" fontWeight="bold"
      >8</text>}
      {changeKey && !drums && <>
        {Array.from({ length: cancelled }, (_, i) => (
          <AccidentalGlyph key={`cancel-${i}`} kind="natural" x={keyX + i * 9}
            y={pos(previousKey, Math.abs(previousKey) - cancelled + i)} color={color} />
        ))}
        {Array.from({ length: Math.abs(keyFifths) }, (_, i) => (
          <AccidentalGlyph key={i} kind={keyFifths > 0 ? "sharp" : "flat"} x={keyX + (i + cancelled) * 9}
            y={pos(keyFifths, i)} color={color} />
        ))}
      </>}
    </g>
  );
}

function AccidentalGlyph({
  kind,
  x,
  y,
  color,
  courtesy = false,
}: {
  kind: AccidentalKind;
  x: number;
  y: number;
  color: string;
  courtesy?: boolean;
}) {
  if (!kind) return null;
  const body =
    kind === "sharp" ? (
      <g stroke={color} strokeLinecap="round">
        <line x1="-2.3" y1="-7.5" x2="-2.3" y2="8.5" strokeWidth="1.2" />
        <line x1="2.3" y1="-8.5" x2="2.3" y2="7.5" strokeWidth="1.2" />
        <line x1="-5" y1="-1.5" x2="5" y2="-3.7" strokeWidth="2.1" />
        <line x1="-5" y1="3.7" x2="5" y2="1.5" strokeWidth="2.1" />
      </g>
    ) : kind === "flat" ? (
      <g stroke={color} fill="none">
        <line x1="-2.5" y1="-11" x2="-2.5" y2="4.5" strokeWidth="1.35" />
        <path
          d="M -2.5 -0.5 C 3.5 -3.5, 4.5 2.5, -2.5 5"
          strokeWidth="1.75"
        />
      </g>
    ) : kind === "doubleSharp" ? (
      <g stroke={color} fill={color} strokeWidth="1.35">
        <line x1="-4.2" y1="-4.2" x2="4.2" y2="4.2" />
        <line x1="-4.2" y1="4.2" x2="4.2" y2="-4.2" />
        <rect x="-4.8" y="-4.8" width="2.2" height="2.2" stroke="none" />
        <rect x="2.6" y="-4.8" width="2.2" height="2.2" stroke="none" />
        <rect x="-4.8" y="2.6" width="2.2" height="2.2" stroke="none" />
        <rect x="2.6" y="2.6" width="2.2" height="2.2" stroke="none" />
      </g>
    ) : kind === "doubleFlat" ? (
      <g stroke={color} fill="none">
        <line x1="-5.2" y1="-11" x2="-5.2" y2="4.5" strokeWidth="1.25" />
        <path
          d="M -5.2 -0.5 C -0.4 -3.2, 0.2 2.2, -5.2 4.8"
          strokeWidth="1.5"
        />
        <line x1="0.8" y1="-11" x2="0.8" y2="4.5" strokeWidth="1.25" />
        <path
          d="M 0.8 -0.5 C 5.6 -3.2, 6.2 2.2, 0.8 4.8"
          strokeWidth="1.5"
        />
      </g>
    ) : (
      <g stroke={color} strokeLinecap="square">
        <line x1="-2.5" y1="-9" x2="-2.5" y2="3.5" strokeWidth="1.25" />
        <line x1="2.5" y1="-3.5" x2="2.5" y2="9" strokeWidth="1.25" />
        <line x1="-2.5" y1="-2" x2="2.5" y2="-3.4" strokeWidth="1.9" />
        <line x1="-2.5" y1="3.4" x2="2.5" y2="2" strokeWidth="1.9" />
      </g>
    );

  return (
    <g transform={`translate(${x}, ${y})`}>
      {body}
      {courtesy && (
        <g fill="none" stroke={color} strokeWidth="0.95" opacity="0.85">
          <path d="M -7 -7 Q -9.5 0, -7 7" />
          <path d="M 7 -7 Q 9.5 0, 7 7" />
        </g>
      )}
    </g>
  );
}

function RestGlyph({
  rest,
  x,
  bottomLineY,
  color,
}: {
  rest: EngravedRest;
  x: number;
  bottomLineY: number;
  color: string;
}) {
  const vShift = -(rest.staffPosOffset ?? 0) * STEP_PX;
  const line4Y = bottomLineY - 3 * LINE_GAP + vShift; // 4th line from bottom
  const line3Y = bottomLineY - 2 * LINE_GAP + vShift; // middle line

  return (
    <g>
      {rest.durationType === "whole" || rest.wholeBar ? (
        <rect x={x - 5.5} y={line4Y} width="11" height="4.5" fill={color} />
      ) : rest.durationType === "half" ? (
        <rect
          x={x - 5.5}
          y={line3Y - 4.5}
          width="11"
          height="4.5"
          fill={color}
        />
      ) : rest.durationType === "quarter" ? (
        <path
          d={`M ${x - 2} ${line4Y - 2} L ${x + 3.5} ${line4Y + 5} L ${x - 2.5} ${line3Y + 3} L ${x + 3} ${line3Y + 10} C ${x - 1} ${line3Y + 9}, ${x - 3} ${line3Y + 13}, ${x + 1} ${line3Y + 16}`}
          fill="none"
          stroke={color}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <g>
          {Array.from({length: beamLevelForDuration(rest.durationType)}, (_, level) => (
            <g key={level} transform={`translate(${level * -1.7} ${level * 6})`}>
              <circle cx={x - 2.2} cy={line3Y - 4} r="2.2" fill={color} />
              <path
                d={`M ${x - 2} ${line3Y - 3} Q ${x + 1} ${line3Y - 1}, ${x + 3} ${line3Y - 6} l -3.3 12`}
                fill="none" stroke={color} strokeWidth="1.5"
              />
            </g>
          ))}
        </g>
      )}
      {rest.dotted && (
        <circle cx={x + 9} cy={line3Y - 3} r="1.7" fill={color} />
      )}
    </g>
  );
}

function FlagGlyph({
  x,
  tipY,
  stemDir,
  count,
  color,
}: {
  x: number;
  tipY: number;
  stemDir: 1 | -1;
  count: number;
  color: string;
}) {
  return (
    <g fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
      {Array.from({ length: count }, (_, i) => {
        const dy = i * 5.2 * stemDir;
        if (stemDir === 1) {
          return (
            <path
              key={i}
              d={`M ${x} ${tipY + dy} C ${x + 7} ${tipY + dy + 4}, ${x + 8} ${tipY + dy + 11}, ${x + 4} ${tipY + dy + 15}`}
            />
          );
        }
        return (
          <path
            key={i}
            d={`M ${x} ${tipY + dy} C ${x + 7} ${tipY + dy - 4}, ${x + 8} ${tipY + dy - 11}, ${x + 4} ${tipY + dy - 15}`}
          />
        );
      })}
    </g>
  );
}

// ─── Component ──────────────────────────────────────────────────────────────

export function ScoreView({
  tracks,
  signatures,
  totalTicks,
  ticksPerMeasure,
  currentTick,
  isPlaying,
  options,
  theme = "auto",
  zoom = 1,
  catchPlayhead = true,
  compact = false,
  trackMetaBySlot,
  printLayout,
  pageMode = false,
  paper = "a4",
  output = false,
  songTitle,
  activeTool = "select",
  svgExportRef,
  onSeek,
  onAuditionNote,
  onPlaceNote,
  voice,
  onDeleteNote,
  onInspectNote,
  onPlaceSymbol,
  onDeleteSymbol,
}: ScoreViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const localSvgRef = useRef<SVGSVGElement | null>(null);
  const svgRef = svgExportRef ?? localSvgRef;

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [hoverGhost, setHoverGhost] = useState<{
    system?:number;
    x: number;
    y: number;
    pitch: number;
    tick: number;
    trackSlot: number;
    staff: StaffId;
  } | null>(null);

  // Resolve to literal colors so an exported SVG is self-contained.
  const { resolvedTheme } = useTheme();
  const scoreTheme = theme === "auto"
    ? resolvedTheme === "light" ? "atari" : "blueprint"
    : theme;
  const pal = THEME_PALETTE[scoreTheme];

  // Engrave all tracks and align multi-track beats, barlines, and tickAnchors identically
  const engravedTracks: EngravedTrackScore[] = useMemo(() => {
    if (tracks.length === 0) return [];
    const list = tracks.map((t) =>
      engraveTrack(
        t,
        signatures,
        totalTicks,
        ticksPerMeasure,
        options,
        trackMetaBySlot?.[t.trackIndex] ?? null,
      ),
    );
    return alignEngravedTracks(list);
  }, [tracks, signatures, totalTicks, ticksPerMeasure, options, trackMetaBySlot]);

  // Vertical layout per track (adds extra top headroom if a measure has stacked text symbols)
  const trackLayouts = useMemo(() => {
    const out: {
      score: EngravedTrackScore;
      topY: number;
      blockHeight: number;
      staffTopOffsets: Record<StaffId, number>;
    }[] = [];
    let cursorY = 8;
    for (const sc of engravedTracks) {
      const topY = cursorY;
      const isGrand = sc.resolvedMode === "grand";
      let maxTextLines = 1;
      for (const m of sc.measures) {
        const texts = m.symbols.filter((s) => s.subtype === 60 && s.text);
        if (texts.length > maxTextLines) {
          maxTextLines = Math.min(12, texts.length);
        }
      }
      const topPad = TOP_PAD + (maxTextLines - 1) * 12;
      const staffTopOffsets: Record<StaffId, number> = {
        treble: topY + topPad,
        bass: isGrand
          ? topY + topPad + STAFF_HEIGHT + GRAND_GAP
          : topY + topPad,
        drums: topY + topPad,
      };
      const blockHeight = isGrand
        ? topPad + STAFF_HEIGHT * 2 + GRAND_GAP + BOTTOM_PAD
        : topPad + STAFF_HEIGHT + BOTTOM_PAD;
      out.push({
        score: sc,
        topY,
        blockHeight,
        staffTopOffsets,
      });
      cursorY += blockHeight + (engravedTracks.length > 1 ? 14 : 0);
    }
    return out;
  }, [engravedTracks]);

  const totalSvgWidth = Math.max(
    640,
    TRACK_LABEL_W + (engravedTracks[0]?.totalWidth ?? 400) + 32,
  );
  const totalSvgHeight = Math.max(
    pageMode ? 0 : compact ? 150 : 210,
    trackLayouts.reduce(
      (max, l) => Math.max(max, l.topY + l.blockHeight + 10),
      0,
    ),
  );

  // Playhead X in SVG coordinate space
  const playheadX = useMemo(() => {
    if (engravedTracks.length === 0) return TRACK_LABEL_W + 40;
    return TRACK_LABEL_W + tickToScoreX(engravedTracks[0], currentTick);
  }, [engravedTracks, currentTick]);

  const pages = useMemo(() => pageMode
    ? paginateScore(engravedTracks, totalSvgHeight, paper, printLayout, options.graphics?.scale || 50) : [],
    [pageMode, engravedTracks, totalSvgHeight, paper, printLayout, options.graphics?.scale]);
  const activeSystem = useMemo(() => {
    if (!pageMode || output) return;
    for (const page of pages) {
      const active = page.systems.find(sys => sys.firstTick<=currentTick && currentTick<sys.endTick);
      if (active) return active;
    }
  }, [pageMode,pages,output,currentTick]);

  // Auto-scroll score container to follow playhead while playing
  useEffect(() => {
    if (!isPlaying || !catchPlayhead || !scrollRef.current) return;
    const container = scrollRef.current;
    if (pageMode) {
      if (activeSystem) {
        const system = container.querySelector(`[data-system="${activeSystem.index}"]`);
        if (system) {
          const box = system.getBoundingClientRect();
          const frame = container.getBoundingClientRect();
          if (box.top < frame.top || box.bottom > frame.bottom) {
            container.scrollTop += box.top - frame.top - 12;
          }
        }
      }
      return;
    }
    const scaledX = playheadX * zoom;
    const viewLeft = container.scrollLeft;
    const viewW = container.clientWidth;
    if (scaledX > viewLeft + viewW * 0.78 || scaledX < viewLeft + 40) {
      container.scrollLeft = Math.max(0, scaledX - viewW * 0.25);
    }
  }, [playheadX, isPlaying, catchPlayhead, zoom, pageMode, activeSystem]);

  const isInsertNoteTool = activeTool.startsWith("note-") || activeTool === "rest-quarter";
  const isInsertSymTool = activeTool.startsWith("sym-");

  // Map pointer position into SVG coordinates -> (tick, staffPos, pitch, trackSlot)
  const pointerToScore = (e: MouseEvent<SVGGraphicsElement>, system?: ScoreSystem) => {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix || trackLayouts.length === 0) return null;
    const {x:sx,y:sy} = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const relX = sx - (system?.labels ?? TRACK_LABEL_W);
    if (relX < 0) return null;

    // Pick closest track layout
    const layout =
      trackLayouts.find(
        (l) => sy >= l.topY && sy <= l.topY + l.blockHeight,
      ) ?? trackLayouts[0];

    // Pick closest staff inside track
    const score = system?.scores[trackLayouts.indexOf(layout)] ?? layout.score;
    let staff: StaffId = score.staffIds[0];
    if (score.resolvedMode === "grand") {
      const splitY =
        layout.staffTopOffsets.treble + STAFF_HEIGHT + GRAND_GAP / 2;
      staff = sy <= splitY ? "treble" : "bass";
    }
    const bottomLineY = layout.staffTopOffsets[staff] + STAFF_HEIGHT;
    const rawPos = Math.round((bottomLineY - sy) / STEP_PX);
    const staffPos = Math.max(-6, Math.min(14, rawPos));
    const snapY = bottomLineY - staffPos * STEP_PX;
    const rawTick = scoreXToTick(score, relX);
    const bar = score.measures.find(m => m.startTick <= rawTick && rawTick < m.startTick + m.lengthTicks);
    const group = bar?.staves[staff]?.items.find(it =>
      it.group && it.group.start <= rawTick && it.group.end > rawTick
    )?.group;
    const tick = group ? snapTuplet(rawTick, group) : snapDisplay(rawTick, score.displayGrids);
    const state = staffAt(score.signs[staff], tick);
    const displayPitch = staffPosToMidiPitch(staffPos, staff, state.keyFifths, state.clef);
    const pitch = Math.max(0, Math.min(127, displayPitch - (staff === "drums" ? 0 : state.transpose)));

    return {
      x: sx,
      y: snapY,
      tick,
      staffPos,
      pitch,
      staff,
      trackSlot: score.trackSlot,
    };
  };

  const handleSvgMouseMove = (e: MouseEvent<SVGGraphicsElement>, system?: ScoreSystem) => {
    if (!isInsertNoteTool && !isInsertSymTool) {
      if (hoverGhost) setHoverGhost(null);
      return;
    }
    const hit = pointerToScore(e, system);
    if (!hit) {
      setHoverGhost(null);
      return;
    }
    setHoverGhost({
      system:system?.index,
      x: hit.x,
      y: hit.y,
      pitch: hit.pitch,
      tick: hit.tick,
      trackSlot: hit.trackSlot,
      staff: hit.staff,
    });
  };

  const handleSvgClick = (e: MouseEvent<SVGGraphicsElement>, system?: ScoreSystem) => {
    const hit = pointerToScore(e, system);
    if (!hit) return;

    if (isInsertNoteTool && onPlaceNote) {
      const meta=trackMetaBySlot?.[hit.trackSlot];
      const split=meta?.staffStyle?.splitEnabled && options.staffMode!=="treble" && options.staffMode!=="bass";
      const available=meta?.activeVoices.filter(v=>!split || (v>=2)===(hit.staff==="bass")) ?? [];
      const target=voice!=null && available.includes(voice)?voice:available[0];
      if (activeTool === "rest-quarter") {
        onPlaceNote(hit.tick, 127, hit.trackSlot, 64 + Math.round((hit.staffPos - 4) / 2), target);
      } else {
        onPlaceNote(hit.tick, hit.pitch, hit.trackSlot, 100, target);
        onAuditionNote?.(hit.pitch, 100);
      }
      return;
    }
    if (isInsertSymTool && onPlaceSymbol) {
      onPlaceSymbol(hit.tick, hit.trackSlot, activeTool);
      return;
    }
    if (activeTool === "select" && onSeek) {
      onSeek(hit.tick);
    }
  };

  // The full editor supplies fresh callbacks on every frame. Let click
  // handlers read the most recently committed callbacks without invalidating
  // the entire SVG whenever the playhead moves.
  const actions = useRef({ onDeleteNote, onDeleteSymbol, onAuditionNote, onInspectNote });
  useLayoutEffect(() => {
    actions.current = { onDeleteNote, onDeleteSymbol, onAuditionNote, onInspectNote };
  }, [onDeleteNote, onDeleteSymbol, onAuditionNote, onInspectNote]);

  const systems = useMemo(() => {
    const render = (system?:ScoreSystem) => {
      const highlights = new Map<number, Highlight[]>();
      const labels = system?.labels ?? TRACK_LABEL_W;
      const notation = (
      <g>
        {/* Render each engraved track */}
        {trackLayouts.map((layout, tIdx) => {
          const { staffTopOffsets } = layout;
          const score = system?.scores[tIdx] ?? layout.score;
          const isGrand = score.resolvedMode === "grand";
          const firstTopY = staffTopOffsets[score.staffIds[0]];
          const lastBottomY =
            staffTopOffsets[score.staffIds[score.staffIds.length - 1]] +
            STAFF_HEIGHT;

          return (
            <g key={`${score.trackSlot}-${tIdx}`}>
              {/* Track Name label on left */}
              {labels === LABEL_WIDTH && <>
              <text
                x={labels - 14}
                y={(firstTopY + lastBottomY) / 2 + 4}
                textAnchor="end"
                fontSize="10"
                fontWeight="700"
                fontFamily="IBM Plex Mono, monospace"
                fill={pal.ink}
              >
                {score.trackName}
              </text>
              <text
                x={labels - 14}
                y={(firstTopY + lastBottomY) / 2 + 16}
                textAnchor="end"
                fontSize="8"
                fontFamily="IBM Plex Mono, monospace"
                fill={pal.muted}
              >
                {score.resolvedMode === "drums"
                  ? "DRUM"
                  : `CH ${score.channel + 1}`}
              </text>

              </>}
              {/* System initial barline + Piano brace for Grand Staff */}
              <line
                x1={labels}
                y1={firstTopY}
                x2={labels}
                y2={lastBottomY}
                stroke={pal.barLine}
                strokeWidth="1.6"
              />
              {isGrand && (
                <PianoBraceGlyph
                  x={labels - 2}
                  topY={firstTopY}
                  bottomY={lastBottomY}
                  color={pal.ink}
                />
              )}

              {/* Measures */}
              {score.measures.map((measure, mIdx) => {
                const mx = labels + measure.x;
                const mEndX = mx + measure.width;
                const isSystemEnd = mIdx === score.measures.length - 1;
                const isLastMeasure = isSystemEnd && (!system || system.final);

                return (
                  <g key={measure.index} data-bar={measure.barNumber} data-track={score.trackSlot}>
                    {/* Bar number above top staff (honors PrintPageLayout step & offset) */}
                    {(() => {
                      const step = printLayout ? printLayout.barNumberStep : 1;
                      const offset = printLayout
                        ? printLayout.barNumberOffset
                        : 0;
                      const displayBar = measure.barNumber + offset;
                      const showNum =
                        step > 0 &&
                        (!system || !tIdx) && (mIdx === 0 || (measure.barNumber - 1) % step === 0);
                      if (!showNum) return null;
                      return (
                        <text
                          x={mx + 4}
                          y={firstTopY - 12}
                          fontSize="9"
                          fontFamily="IBM Plex Mono, monospace"
                          fill={pal.muted}
                        >
                          {displayBar}
                        </text>
                      );
                    })()}

                    {/* 5 Staff lines per active staff */}
                    {score.staffIds.map((staffId) => {
                      const sTopY = staffTopOffsets[staffId];
                      const sBottomY = sTopY + STAFF_HEIGHT;
                      const staffData = measure.staves[staffId];
                      const changes = score.signs[staffId].filter(c =>
                        c.tick >= measure.startTick && c.tick < measure.startTick + measure.lengthTicks
                      );
                      const timeSigX = mx + measure.contentStartX - 24;

                      return (
                        <g key={staffId}>
                          {[0, 1, 2, 3, 4].map((lineIdx) => (
                            <line
                              key={lineIdx}
                              x1={mx}
                              y1={sTopY + lineIdx * LINE_GAP}
                              x2={mEndX}
                              y2={sTopY + lineIdx * LINE_GAP}
                              stroke={pal.staffLine}
                              strokeWidth="0.95"
                            />
                          ))}

                          {changes.map((change) => {
                            const rel = change.tick - measure.startTick;
                            const x = rel === 0 ? mx + 3 : mx + tickInMeasureToX(measure, rel) - changeWidth(change) - 18;
                            return <StaffSigns key={change.tick} change={change} x={x}
                              bottom={sBottomY} color={pal.ink} drums={staffId === "drums"} />;
                          })}

                          {/* Stacked Time Signature */}
                          {measure.showTimeSig && (
                            (measure.numerator === 4 && measure.denominator === 4 && options.graphics?.flag0) ||
                            (measure.numerator === 2 && measure.denominator === 2 && options.graphics?.flag1)
                            ? <g fill={pal.ink}>
                              <text x={timeSigX+4} y={sBottomY-8} fontFamily="Georgia,serif" fontSize={30} fontWeight="bold" textAnchor="middle">C</text>
                              {measure.denominator === 2 && <line x1={timeSigX+4} x2={timeSigX+4} y1={sTopY+1} y2={sBottomY-1} stroke={pal.ink} strokeWidth="1.5"/>}
                            </g>
                            :
                            <g
                              fill={pal.ink}
                              fontFamily="Georgia, serif"
                              fontWeight="700"
                              fontSize="17"
                              textAnchor="middle"
                            >
                              <text x={timeSigX + 4} y={sTopY + 15}>
                                {measure.numerator}
                              </text>
                              <text x={timeSigX + 4} y={sTopY + 33}>
                                {measure.denominator}
                              </text>
                            </g>
                          )}

                          {/* Slanted Beams */}
                          {staffData.beams.map((beam) => {
                            const chords = beam.itemIndices.map(
                              (idx) => staffData.items[idx] as EngravedChord,
                            );
                            const first = chords[0];
                            const last = chords[chords.length - 1];
                            const stemXOffset = beam.stemDir === 1 ? 4.6 : -4.6;
                            const x1 = mx + first.x + stemXOffset;
                            const x2 = mx + last.x + stemXOffset;
                            const y1 =
                              sBottomY - beam.startStaffPos * STEP_PX;
                            const y2 = sBottomY - beam.endStaffPos * STEP_PX;
                            const dx = Math.max(1, x2 - x1);

                            return (
                              <g key={beam.id}>
                                {/* Primary 8th beam */}
                                <polygon
                                  points={`${x1},${y1} ${x2},${y2} ${x2},${y2 + 4 * beam.stemDir} ${x1},${y1 + 4 * beam.stemDir}`}
                                  fill={pal.ink}
                                />
                                {/* Draw each beam level once, with a short hook for an isolated flag. */}
                                {Array.from({ length: beam.beamCount - 1 }, (_, k) =>
                                  chords.map((c, ci) => {
                                    const level = k + 2;
                                    const lvl = beamLevelForDuration(
                                      c.durationType,
                                    );
                                    if (lvl < level) return null;
                                    const cx = mx + c.x + stemXOffset;
                                    const nextC = chords[ci + 1];
                                    const prevC = chords[ci - 1];
                                    const nextHas =
                                      nextC &&
                                      beamLevelForDuration(
                                        nextC.durationType,
                                      ) >= level;
                                    const prevHas =
                                      prevC &&
                                      beamLevelForDuration(
                                        prevC.durationType,
                                      ) >= level;
                                    let sx1 = cx;
                                    let sx2 = cx;
                                    if (nextHas) {
                                      sx2 = mx + nextC.x + stemXOffset;
                                    } else if (!prevHas) {
                                      sx2 = ci === 0 ? cx + 9 : cx;
                                      sx1 = ci === 0 ? cx : cx - 9;
                                    } else {
                                      return null;
                                    }
                                    const t1 = (sx1 - x1) / dx;
                                    const t2 = (sx2 - x1) / dx;
                                    const by1 =
                                      y1 +
                                      (y2 - y1) * t1 +
                                      (level - 1) * 6.2 * beam.stemDir;
                                    const by2 =
                                      y1 +
                                      (y2 - y1) * t2 +
                                      (level - 1) * 6.2 * beam.stemDir;
                                    return (
                                      <polygon
                                        key={`sub-${k}-${ci}`}
                                        points={`${sx1},${by1} ${sx2},${by2} ${sx2},${by2 + 3.2 * beam.stemDir} ${sx1},${by1 + 3.2 * beam.stemDir}`}
                                        fill={pal.ink}
                                      />
                                    );
                                  }))}
                                {/* Stems meeting the slanted beam */}
                                {chords.map((c, ci) => {
                                  const cx = mx + c.x + stemXOffset;
                                  const t = (cx - x1) / dx;
                                  const beamY = y1 + (y2 - y1) * t;
                                  const anchorHead =
                                    beam.stemDir === 1
                                      ? c.notes[0]
                                      : c.notes[c.notes.length - 1];
                                  const headY =
                                    sBottomY - anchorHead.staffPos * STEP_PX;
                                  return (
                                    <line
                                      key={`bs-${ci}`}
                                      x1={cx}
                                      y1={headY}
                                      x2={cx}
                                      y2={beamY}
                                      stroke={pal.ink}
                                      strokeWidth="1.2"
                                    />
                                  );
                                })}
                                {/* N-Tuplet number (3, 5, 6, 7...) on beamed tuplet */}
                                {beam.tupletCount != null && (
                                  <text
                                    x={(x1 + x2) / 2}
                                    y={
                                      (y1 + y2) / 2 -
                                      (beam.stemDir === 1 ? 6 : -13)
                                    }
                                    textAnchor="middle"
                                    fontSize="9.5"
                                    fontWeight="700"
                                    fontStyle="italic"
                                    fill={pal.ink}
                                  >
                                    {beam.tupletCount}
                                  </text>
                                )}
                              </g>
                            );
                          })}

                          {/* Bracketed N-Tuplets (unbeamed or mixed-duration tuplets 2..15) */}
                          {(staffData.tuplets ?? []).map((tup, ti) => {
                            const sIt = staffData.items[tup.startItemIdx];
                            const eIt = staffData.items[tup.endItemIdx];
                            if (!sIt || !eIt) return null;
                            const tx1 = mx + sIt.x - 4;
                            const tx2 = mx + eIt.x + 6;
                            const midX = (tx1 + tx2) / 2;
                            const brY =
                              tup.dir === 1
                                ? sTopY - 14
                                : sBottomY + 18;
                            const hook = tup.dir === 1 ? 5 : -5;
                            return (
                              <g key={`tup-${ti}`}>
                                <polyline
                                  points={`${tx1},${brY + hook} ${tx1},${brY} ${midX - 7},${brY}`}
                                  fill="none"
                                  stroke={pal.ink}
                                  strokeWidth="1"
                                />
                                <polyline
                                  points={`${midX + 7},${brY} ${tx2},${brY} ${tx2},${brY + hook}`}
                                  fill="none"
                                  stroke={pal.ink}
                                  strokeWidth="1"
                                />
                                <text
                                  x={midX}
                                  y={brY + 3.2}
                                  textAnchor="middle"
                                  fontSize="9.5"
                                  fontWeight="700"
                                  fontStyle="italic"
                                  fill={pal.ink}
                                >
                                  {tup.count}
                                </text>
                              </g>
                            );
                          })}

                          {/* Chords & Rests */}
                          {staffData.items.map((item, itemIdx) => {
                            if (item.kind === "rest") {
                              return (
                                <g
                                  key={`r-${itemIdx}`}
                                  onDoubleClick={ev => {
                                    if (activeTool !== "select" || item.sourceEvent == null) return;
                                    ev.stopPropagation();
                                    actions.current.onInspectNote?.(score.trackSlot, item.sourceEvent);
                                  }}
                                  onClick={ev => {
                                    if (activeTool !== "erase" || item.sourceEvent == null) return;
                                    ev.stopPropagation();
                                    actions.current.onDeleteNote?.(item.sourceTick!, item.sourcePitch!, score.trackSlot, item.sourceEvent);
                                  }}
                                  style={item.sourceEvent != null ? {cursor:"pointer"} : undefined}
                                >
                                  <RestGlyph
                                    rest={item}
                                    x={mx + item.x}
                                    bottomLineY={sBottomY}
                                    color={item.sourceEvent != null ? pal.ink : pal.muted}
                                  />
                                </g>
                              );
                            }

                            const chord = item;
                            const cx = mx + chord.x;
                            const isOpen =
                              chord.durationType === "whole" ||
                              chord.durationType === "half";
                            const hasStem =
                              chord.durationType !== "whole" && !chord.hideStem;
                            const flagCount =
                              chord.beamGroupId < 0
                                ? beamLevelForDuration(chord.durationType)
                                : 0;

                            // Unbeamed stem coordinates
                            const lowHead = chord.notes[0];
                            const highHead =
                              chord.notes[chord.notes.length - 1];
                            const stemX =
                              cx + (chord.stemDir === 1 ? 4.6 : -4.6);
                            const stemStartY =
                              sBottomY -
                              (chord.stemDir === 1
                                ? lowHead.staffPos
                                : highHead.staffPos) *
                                STEP_PX;
                            const stemEndY =
                              sBottomY -
                              (chord.stemDir === 1
                                ? highHead.staffPos + 6.5
                                : lowHead.staffPos - 6.5) *
                                STEP_PX;

                            // Ledger lines needed for this chord
                            const ledgers: number[] = [];
                            if (lowHead.staffPos <= -2) {
                              for (let p = -2; p >= lowHead.staffPos; p -= 2) {
                                ledgers.push(p);
                              }
                            }
                            if (highHead.staffPos >= 10) {
                              for (let p = 10; p <= highHead.staffPos; p += 2) {
                                ledgers.push(p);
                              }
                            }

                            // Find next chord x for intra-measure ties
                            const nextItem = staffData.items[itemIdx + 1];
                            const nextTieX =
                              nextItem && nextItem.kind === "chord"
                                ? mx + nextItem.x - 5
                                : isSystemEnd ? mEndX - 2 : mEndX + 10;

                            return (
                              <g
                                key={`c-${itemIdx}`}
                                opacity={!system && chord.isLoopRepeat ? 0.78 : 1}
                              >
                                {/* Ledger lines */}
                                {ledgers.map((lp) => (
                                  <line
                                    key={lp}
                                    x1={cx - 8.5}
                                    y1={sBottomY - lp * STEP_PX}
                                    x2={cx + 8.5}
                                    y2={sBottomY - lp * STEP_PX}
                                    stroke={pal.staffLine}
                                    strokeWidth="1.05"
                                  />
                                ))}

                                {/* Unbeamed stem & flag */}
                                {hasStem && chord.beamGroupId < 0 && (
                                  <>
                                    <line
                                      x1={stemX}
                                      y1={stemStartY}
                                      x2={stemX}
                                      y2={stemEndY}
                                      stroke={pal.ink}
                                      strokeWidth="1.2"
                                    />
                                    {flagCount > 0 && (
                                      <FlagGlyph
                                        x={stemX}
                                        tipY={stemEndY}
                                        stemDir={chord.stemDir}
                                        count={flagCount}
                                        color={pal.ink}
                                      />
                                    )}
                                  </>
                                )}

                                {/* Individual noteheads */}
                                {chord.notes.map((head, hi) => {
                                  const hx =
                                    cx +
                                    (head.xOffsetPx ?? 0) +
                                    head.chordOffset *
                                      (chord.stemDir === 1 ? 8.5 : -8.5);
                                  const hy = sBottomY - head.staffPos * STEP_PX;
                                  const isSel = selectedNoteId === head.id;
                                  const sc = head.miniature ? 0.72 : 1;
                                  const headColor = "currentColor";
                                  const tieSide = head.tieDir === 1 ? -1 : head.tieDir === 2 ? 1 : chord.stemDir;
                                  const shape = (
                                    <>
                                      {/* Accidental (supports double-sharp, double-flat & courtesy parens) */}
                                      {head.accidental && (
                                        <AccidentalGlyph
                                          kind={head.accidental}
                                          x={hx - 12 - (hi % 2) * 7 - (head.accidentalDistance ?? 0) * 3}
                                          y={hy}
                                          color={headColor}
                                          courtesy={head.courtesyAccidental}
                                        />
                                      )}

                                      <g transform={`translate(${hx}, ${hy}) scale(${sc})`} data-head={head.headStyle}>
                                        <title>{`${midiNoteName(head.pitch)} · vel ${head.velocity} · tick ${chord.absTick}`}</title>
                                        <NoteheadGlyph
                                          style={head.headStyle}
                                          open={isOpen}
                                          whole={chord.durationType === "whole"}
                                          background={pal.bg}
                                        />
                                      </g>

                                      {/* Augmentation dot */}
                                      {chord.dotted && (
                                        <circle
                                          cx={hx + 8.5}
                                          cy={
                                            head.staffPos % 2 === 0
                                              ? hy - 2.5
                                              : hy
                                          }
                                          r="1.7"
                                          fill={headColor}
                                        />
                                      )}
                                    </>
                                  );
                                  const highlight: Highlight = {
                                    start: head.playStartTick,
                                    end: head.playEndTick,
                                    x: hx,
                                    y: hy,
                                    shape,
                                    id: head.id,
                                  };
                                  const first = Math.floor(highlight.start / TICKS_PER_QUARTER);
                                  if (!output) for (let beat = first; beat * TICKS_PER_QUARTER < highlight.end; beat++) {
                                    const bucket = highlights.get(beat);
                                    if (bucket) bucket.push(highlight);
                                    else highlights.set(beat, [highlight]);
                                  }

                                  return (
                                    <g
                                      key={head.id}
                                      color={isSel ? pal.accent : pal.ink}
                                      onDoubleClick={(ev) => {
                                        if (activeTool !== "select" || head.sourceEvent == null) return;
                                        ev.stopPropagation();
                                        actions.current.onInspectNote?.(score.trackSlot, head.sourceEvent);
                                      }}
                                      onClick={(ev) => {
                                        const { onDeleteNote, onAuditionNote } = actions.current;
                                        if (
                                          isInsertNoteTool ||
                                          isInsertSymTool
                                        ) {
                                          return;
                                        }
                                        ev.stopPropagation();
                                        if (
                                          activeTool === "erase" &&
                                          onDeleteNote
                                        ) {
                                          onDeleteNote(head.sourceTick, head.sourcePitch, score.trackSlot, head.sourceEvent);
                                          return;
                                        }
                                        setSelectedNoteId(head.id);
                                        onAuditionNote?.(
                                          head.pitch,
                                          head.velocity,
                                        );
                                      }}
                                    >
                                      {shape}
                                      {head.tiedFromPrev && chord.tickInMeasure === 0 && (
                                        <path d={`M ${mIdx===0 ? mx+measure.contentStartX-15:mx+8} ${hy+tieSide*4} Q ${hx-10} ${hy+tieSide*8}, ${hx-5} ${hy+tieSide*4}`}
                                          fill="none" stroke={pal.ink} strokeWidth="1.4" />
                                      )}
                                      {/* Curved Bezier Tie to next chord / barline */}
                                      {head.tiedToNext && (
                                        <path
                                          d={`M ${hx + 5} ${hy + tieSide * 4} Q ${(hx + 5 + nextTieX) / 2} ${hy + tieSide * 11}, ${nextTieX} ${hy + tieSide * 4}`}
                                          fill="none"
                                          stroke={pal.ink}
                                          strokeWidth="1.4"
                                        />
                                      )}
                                    </g>
                                  );
                                })}
                              </g>
                            );
                          })}
                        </g>
                      );
                    })}

                    {/* Barlines (including Repeat start/end & Final double barline) */}
                    {measure.hasRepeatStart && (
                      <g>
                        <line
                          x1={mx + 2}
                          y1={firstTopY}
                          x2={mx + 2}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="3"
                        />
                        <line
                          x1={mx + 6}
                          y1={firstTopY}
                          x2={mx + 6}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="1"
                        />
                        <circle
                          cx={mx + 10}
                          cy={firstTopY + LINE_GAP * 1.5}
                          r="1.6"
                          fill={pal.barLine}
                        />
                        <circle
                          cx={mx + 10}
                          cy={firstTopY + LINE_GAP * 2.5}
                          r="1.6"
                          fill={pal.barLine}
                        />
                      </g>
                    )}

                    {measure.hasRepeatEnd ? (
                      <g>
                        <circle
                          cx={mEndX - 10}
                          cy={firstTopY + LINE_GAP * 1.5}
                          r="1.6"
                          fill={pal.barLine}
                        />
                        <circle
                          cx={mEndX - 10}
                          cy={firstTopY + LINE_GAP * 2.5}
                          r="1.6"
                          fill={pal.barLine}
                        />
                        <line
                          x1={mEndX - 6}
                          y1={firstTopY}
                          x2={mEndX - 6}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="1"
                        />
                        <line
                          x1={mEndX - 2}
                          y1={firstTopY}
                          x2={mEndX - 2}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="3"
                        />
                      </g>
                    ) : isLastMeasure ? (
                      <g>
                        <line
                          x1={mEndX - 5}
                          y1={firstTopY}
                          x2={mEndX - 5}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="1"
                        />
                        <line
                          x1={mEndX - 1.5}
                          y1={firstTopY}
                          x2={mEndX - 1.5}
                          y2={lastBottomY}
                          stroke={pal.barLine}
                          strokeWidth="3"
                        />
                      </g>
                    ) : (
                      <line
                        x1={mEndX}
                        y1={firstTopY}
                        x2={mEndX}
                        y2={lastBottomY}
                        stroke={pal.barLine}
                        strokeWidth="1"
                      />
                    )}

                    {/* Measure-anchored .SON Score Symbols (with collision-free vertical stacking for multi-line TEXT) */}
                    {(() => {
                      const textLaneEnds: number[] = [];
                      return measure.symbols.map((sym) => {
                        const sx = mx + sym.xInMeasure + (sym.xOffsetPx ?? 0);
                        const syOff = sym.yOffsetPx ?? 0;
                        const clickSym = (ev: MouseEvent) => {
                          const { onDeleteSymbol } = actions.current;
                          if (activeTool === "erase" && onDeleteSymbol) {
                            ev.stopPropagation();
                            onDeleteSymbol(sym.index, score.trackSlot);
                          }
                        };

                        if (sym.subtype === 59 && sym.text) {
                          return (
                            <text
                              key={`sym-${sym.index}`}
                              x={sx}
                              y={firstTopY - 22 + syOff}
                              fontSize="11"
                              fontWeight="700"
                              fontFamily="system-ui, sans-serif"
                              fill={pal.chord}
                              onClick={clickSym}
                            >
                              {sym.text}
                            </text>
                          );
                        }
                        if (sym.subtype === 60 && sym.text) {
                          const estW = sym.text.length * 5.6 + 8;
                          let lane = textLaneEnds.findIndex(
                            (endX) => endX < sx - 4,
                          );
                          if (lane < 0) {
                            lane = textLaneEnds.length;
                            textLaneEnds.push(sx + estW);
                          } else {
                            textLaneEnds[lane] = sx + estW;
                          }
                          const clampedLane = Math.min(11, lane);
                          return (
                            <text
                              key={`sym-${sym.index}`}
                              x={sx}
                              y={firstTopY - 12 - clampedLane * 12 + syOff}
                              fontSize="10"
                              fontStyle="italic"
                              fontFamily="Georgia, serif"
                              fill={pal.symbol}
                              onClick={clickSym}
                            >
                              {sym.text}
                            </text>
                          );
                        }
                        if (sym.subtype === 61 && sym.text) {
                          return (
                            <text
                              key={`sym-${sym.index}`}
                              x={sx}
                              y={lastBottomY + 24 + syOff}
                              fontSize="10"
                              fontFamily="Georgia, serif"
                              fill={pal.lyric}
                              onClick={clickSym}
                            >
                              {sym.text}
                            </text>
                          );
                        }
                        if (sym.subtype === 62) {
                          const dyn =
                            DYNAMICS_LABELS[
                              sym.value % DYNAMICS_LABELS.length
                            ] ?? "mf";
                          return (
                            <text
                              key={`sym-${sym.index}`}
                              x={sx}
                              y={lastBottomY + 15 + syOff}
                              fontSize="12"
                              fontWeight="700"
                              fontStyle="italic"
                              fontFamily="Georgia, serif"
                              fill={pal.symbol}
                              onClick={clickSym}
                            >
                              {dyn}
                            </text>
                          );
                        }
                        if (sym.subtype === 67) {
                          const glyph =
                            ACCENT_GLYPHS[sym.value % ACCENT_GLYPHS.length] ??
                            ">";
                          return (
                            <text
                              key={`sym-${sym.index}`}
                              x={sx}
                              y={firstTopY - 5 + syOff}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight="700"
                              fill={pal.symbol}
                              onClick={clickSym}
                            >
                              {glyph}
                            </text>
                          );
                        }
                        return null;
                      });
                    })()}
                  </g>
                );
              })}

              {/* Subtle track loop boundary marker when looped track unrolls into later bars */}
              {!system && !output && !!score.loopTicks &&
                score.loopTicks > 0 &&
                score.loopTicks < score.totalTicks && (() => {
                  const lx = labels + tickToScoreX(score, score.loopTicks);
                  return (
                    <g pointerEvents="none" opacity={0.7}>
                      <line
                        x1={lx}
                        y1={firstTopY - 6}
                        x2={lx}
                        y2={lastBottomY + 6}
                        stroke={pal.accent}
                        strokeWidth="1.2"
                        strokeDasharray="3 2"
                      />
                      <text
                        x={lx + 3}
                        y={firstTopY - 8}
                        fontSize="7.5"
                        fontWeight="700"
                        fontFamily="IBM Plex Mono, monospace"
                        fill={pal.accent}
                      >
                        ↻ LOOP
                      </text>
                    </g>
                  );
                })()}

              {/* Spanning .SON Score Symbols (Slurs, Hairpins, Repeat Endings, Trills) */}
              {score.spanningSymbols.map((sym) => {
                const startM = score.measures[sym.measureIndex];
                const endM = score.measures[sym.endMeasureIndex] ?? startM;
                if (!startM || !endM) return null;
                const x1 = labels + startM.x + sym.xInMeasure;
                const x2 = Math.max(
                  x1 + 22,
                  labels + endM.x + sym.endXInEndMeasure,
                );
                const clickSym = (ev: MouseEvent) => {
                  const { onDeleteSymbol } = actions.current;
                  if (activeTool === "erase" && onDeleteSymbol) {
                    ev.stopPropagation();
                    onDeleteSymbol(sym.index, score.trackSlot);
                  }
                };

                if (sym.subtype === 64) {
                  // Slur Bezier arc above top staff
                  const y = firstTopY - 8;
                  return (
                    <path
                      key={`span-${sym.index}`}
                      d={`M ${x1} ${y} Q ${(x1 + x2) / 2} ${y - 14}, ${x2} ${y}`}
                      fill="none"
                      stroke={pal.symbol}
                      strokeWidth={Math.max(0.6, (options.graphics?.nibbleA ?? 3) * 0.53)}
                      onClick={clickSym}
                    />
                  );
                }
                if (sym.subtype === 65) {
                  const kindLower = sym.kind.toLowerCase();
                  if (kindLower.includes("decresc")) {
                    const y = lastBottomY + 13;
                    return (
                      <polyline
                        key={`span-${sym.index}`}
                        points={`${x1},${y - 4.5} ${x2},${y} ${x1},${y + 4.5}`}
                        fill="none"
                        stroke={pal.symbol}
                        strokeWidth="1.3"
                        onClick={clickSym}
                      />
                    );
                  }
                  if (kindLower.includes("ending")) {
                    const y = firstTopY - 22;
                    return (
                      <g key={`span-${sym.index}`} onClick={clickSym}>
                        <polyline
                          points={`${x1},${y + 9} ${x1},${y} ${x2},${y}`}
                          fill="none"
                          stroke={pal.symbol}
                          strokeWidth="1.3"
                        />
                        <text
                          x={x1 + 4}
                          y={y + 10}
                          fontSize="9"
                          fontWeight="700"
                          fill={pal.symbol}
                        >
                          {(sym.value || 0) + 1}.
                        </text>
                      </g>
                    );
                  }
                  // Default: Crescendo hairpin `<`
                  const y = lastBottomY + 13;
                  return (
                    <polyline
                      key={`span-${sym.index}`}
                      points={`${x2},${y - 4.5} ${x1},${y} ${x2},${y + 4.5}`}
                      fill="none"
                      stroke={pal.symbol}
                      strokeWidth="1.3"
                      onClick={clickSym}
                    />
                  );
                }
                if (sym.subtype === 66) {
                  // Trill
                  const y = firstTopY - 12;
                  return (
                    <g key={`span-${sym.index}`} onClick={clickSym}>
                      <text
                        x={x1}
                        y={y}
                        fontSize="10"
                        fontWeight="700"
                        fontStyle="italic"
                        fontFamily="Georgia, serif"
                        fill={pal.symbol}
                      >
                        tr
                      </text>
                      <line
                        x1={x1 + 12}
                        y1={y - 3}
                        x2={x2}
                        y2={y - 3}
                        stroke={pal.symbol}
                        strokeWidth="1.3"
                        strokeDasharray="3 2"
                      />
                    </g>
                  );
                }
                return null;
              })}
            </g>
          );
        })}
      </g>
    );
      return { notation, highlights };
    };
    return pageMode ? pages.flatMap(p=>p.systems.map(render)) : [render()];
  }, [
    trackLayouts, pages, pageMode, output, options.graphics,
    pal,
    printLayout,
    selectedNoteId,
    activeTool,
    isInsertNoteTool,
    isInsertSymTool,
  ]);

  if (engravedTracks.length === 0) {
    return (
      <div
        className="flex h-36 items-center justify-center font-mono text-xs"
        style={{ background: pal.bg, color: pal.muted }}
      >
        Select or create a track to view musical notation
      </div>
    );
  }

  const body = (system?:ScoreSystem) => {
    const {notation,highlights}=systems[system?.index ?? 0];
    const x = system ? system.labels + tickToScoreX(system.scores[0],currentTick) : playheadX;
    const active = !output && (!system || system===activeSystem);
    return (
      <>
        <rect x="0" y="0" width={system ? system.labels+system.scores[0].totalWidth+4 : totalSvgWidth}
          height={totalSvgHeight} fill={pal.bg} />
        {notation}
        {/* Keep the hit targets on the engraved notes, even during playback. */}
        {active && isPlaying && (
          <g pointerEvents="none" color={pal.playhead}>
            {highlights.get(Math.floor(currentTick / TICKS_PER_QUARTER))?.map(
              (h) => currentTick >= h.start && currentTick < h.end && (
                <g key={h.id} data-sounding="true">
                  <circle cx={h.x} cy={h.y} r={7.5} fill={pal.playhead} opacity={0.28} />
                  {h.shape}
                </g>
              ),
            )}
          </g>
        )}

        {/* Interactive Ghost Note Preview when inserting */}
        {!output && hoverGhost && hoverGhost.system===system?.index && (isInsertNoteTool || isInsertSymTool) && (
          <g pointerEvents="none" opacity={0.65}>
            <line
              x1={hoverGhost.x}
              y1={8}
              x2={hoverGhost.x}
              y2={totalSvgHeight - 8}
              stroke={pal.accent}
              strokeWidth="0.8"
              strokeDasharray="2 2"
            />
            {isInsertNoteTool && (
              <>
                <ellipse
                  cx={hoverGhost.x}
                  cy={hoverGhost.y}
                  rx="5.2"
                  ry="3.6"
                  transform={`rotate(-22 ${hoverGhost.x} ${hoverGhost.y})`}
                  fill={pal.accent}
                />
                <text
                  x={hoverGhost.x + 9}
                  y={hoverGhost.y + 3}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={pal.accent}
                >
                  {activeTool === "rest-quarter" ? "Rest" : midiNoteName(hoverGhost.pitch)}
                </text>
              </>
            )}
          </g>
        )}

        {active && <>
        <line
          x1={x}
          y1={6}
          x2={x}
          y2={totalSvgHeight - 6}
          stroke={pal.playhead}
          strokeWidth="2"
          pointerEvents="none"
        />
        <polygon
          points={`${x - 5},6 ${x + 5},6 ${x},13`}
          fill={pal.playhead}
          pointerEvents="none"
        />
        </>}
      </>
    );
  };

  if (pageMode) {
    return (
      <div ref={scrollRef} id="notator-score-pages"
        className="relative flex h-full w-full flex-col gap-6 overflow-auto p-3 sm:p-5"
        style={{background: scoreTheme==="blueprint" ? "#05081d" : "#d8d6cf"}}>
        {pages.map((page,index)=>{
          const align=page.numberAlign;
          const heading=printLayout?.flag3efBit6 ? engravedTracks[0].trackName : songTitle || "Notator Score";
          return (
            <svg key={index} data-score-page={index+1}
              xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${page.width} ${page.height}`}
              width={page.width} height={page.height} aria-label={`Score page ${page.number}`}
              ref={index===0 ? svgRef:undefined}
              className="mx-auto block shrink-0 select-none shadow-xl"
              style={output?undefined:{width:`${page.width*zoom}px`,height:"auto",maxWidth:`${Math.max(100,zoom*100)}%`}}>
              <title>{`${heading} · ${page.number}`}</title>
              <rect width={page.width} height={page.height} fill={pal.bg}/>
              {page.header && <text x={(page.left+page.right)/2} y={55} textAnchor="middle" fontFamily="Georgia,serif"
                fontSize={Math.min(22,(page.right-page.left)/Math.max(1,heading.length*0.7))} fontWeight={700} fill={pal.ink}>{heading}</text>}
              {page.systems.map(sys=>
                <g key={sys.index} data-system={sys.index} transform={`translate(${sys.x} ${sys.y}) scale(${sys.scale})`}
                  onMouseMove={e=>handleSvgMouseMove(e,sys)} onMouseLeave={()=>setHoverGhost(null)}
                  onClick={e=>handleSvgClick(e,sys)}
                  style={{cursor:isInsertNoteTool||isInsertSymTool?"crosshair":activeTool==="erase"?"not-allowed":"pointer"}}>
                  {body(sys)}
                </g>)}
              {align && <text x={align==="left"?page.left:align==="right"?page.right:page.width/2}
                y={page.height-28} fill={pal.muted} fontFamily="Georgia,serif" fontSize={14}
                textAnchor={align==="left"?"start":align==="right"?"end":"middle"}>{page.number}</text>}
            </svg>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className={`relative w-full overflow-x-auto overflow-y-auto ${
        compact ? "max-h-[155px] sm:max-h-[225px]" : "min-h-full"
      }`}
      style={{
        backgroundColor: pal.bg,
      }}
      id="notator-score-scroll"
    >
      <svg
        ref={svgRef}
        xmlns="http://www.w3.org/2000/svg"
        width={totalSvgWidth * zoom}
        height={totalSvgHeight * zoom}
        viewBox={`0 0 ${totalSvgWidth} ${totalSvgHeight}`}
        onMouseMove={handleSvgMouseMove}
        onMouseLeave={() => setHoverGhost(null)}
        onClick={handleSvgClick}
        className={`block select-none ${
          isInsertNoteTool || isInsertSymTool
            ? "cursor-crosshair"
            : activeTool === "erase"
              ? "cursor-not-allowed"
              : "cursor-pointer"
        }`}
        role="img"
        aria-label={`Music score for ${engravedTracks.map((t) => t.trackName).join(", ")}`}
        id="notator-score-svg"
      >
        {body()}
      </svg>
    </div>
  );
}
