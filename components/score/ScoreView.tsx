"use client";

import {
  useId,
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
  NoteMark,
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
  drumKeyAt,
  scoreXToTick,
  firstColumnTick,
  staffPosToMidiPitch,
  tickToScoreX,
  tickInMeasureToX,
  type AccidentalKind,
  type EngravedChord,
  type EngravedSymbol,
  type EngravedTrackScore,
  type ScoreOptions,
  type StaffId,
} from "@/lib/score/engraver";
import { CLEFS, cancelledFifths, changeWidth, staffAt, type StaffChange } from "@/lib/score/notation";
import { StaffGrip, type ChangeStaff } from "./StaffControls";
import { ScoreLineControls, type EditFormat } from "./ScoreLineControls";
import { STAFF_EMPTY, staffDrawing, staffLayout } from "@/lib/score/staff-layout";
import { beamLine } from "@/lib/score/beams";
import { augmentationDot, ledgerColumns, ledgerWidth, miniatureMetrics, unbeamedStem } from "@/lib/score/stems";
import { tieSide } from "@/lib/score/spans";
import { BeamNumber, PrintedEndBracket, TupletBracket } from "./TupletSign";
import { NoteTie } from "./NoteTie";
import { PrintedAccidental } from "./PrintedAccidental";
import { RestSign } from "./RestSign";
import { ClefSign } from "./ClefSign";
import { MeterSign } from "./MeterSign";
import { PRINT_METRICS, printedAccidental, printedKeyStrokes, type PrintSurface } from "@/lib/score/print-spacing";
import { printerTiles } from "@/lib/score/img";
import { LABEL_WIDTH, paginateScore, printedBarNumber, type ScoreSystem, type PaperSize } from "@/lib/score/pages";
import { snapDisplay, snapTuplet } from "@/lib/score/rhythm";
import { layoutCaptions, printerTier } from "@/lib/score/typography";
import { spellingKey } from "@/lib/score/pitch";
import { ScoreSymbol, ScoreSpan, Barline, symbolPadding } from "./ScoreSymbol";
import { PrintedText, ScoreText } from "./ScoreText";
import { nameOfMark, placeSigns } from "@/lib/score/articulation";
import { NoteMarkGlyph } from "./NoteMarkGlyph";
import { NoteheadGlyph } from "./NoteheadGlyph";
import { midiNoteName } from "@/lib/notator/format";
import { useTheme } from "@/components/ui/ThemeSwitcher";

export type ScoreTheme = "auto" | "blueprint" | "atari" | "paper";

export type ScoreTool =
  | "select"
  | "erase"
  | "attach"
  | "note-whole"
  | "note-half"
  | "note-quarter"
  | "note-eighth"
  | "note-sixteenth"
  | "note-thirtysecond"
  | "note-sixtyfourth"
  | "rest-quarter"
  | "sym-text" | "sym-chord" | "sym-lyrics" | "sym-mark" | "sym-meter";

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
  /** A single read-only staff registered to a Hyper Edit bar, in CSS pixels. */
  hyperBar?: { left: number; width: number };
  /** Per-track .SON Staff Style + SUP16.RSC Single-Note Attributes keyed by track.trackIndex */
  trackMetaBySlot?: Record<number, TrackScoreMetadata>;
  /** .SON Print/Page Layout settings (Header 0x3E0..0x3F7 + Slot 6) */
  printLayout?: PrintPageLayout | null;
  /** Multi-system paginated sheet music mode (`Page Mode`) */
  pageMode?: boolean;
  onFormat?: EditFormat;
  onStaff?: ChangeStaff;
  paper?: PaperSize;
  imagePage?: PrintSurface;
  /** Produce self-contained static sheet output without transport overlays. */
  output?: boolean;
  /** Song title shown in Page Mode sheet header */
  songTitle?: string;
  /** Active interactive editing tool (default "select") */
  activeTool?: ScoreTool;
  /** No explicit sign means place the current partbox selection. */
  onMark?: (trackSlot: number, events: number[], sign?: NoteMark) => void;
  /** Ref forwarded to SVG element for Export SVG / Print */
  svgExportRef?: React.RefObject<SVGSVGElement | null>;
  onSeek?: (tick: number) => void;
  onAuditionNote?: (pitch: number, velocity: number) => void;
  voice?:number;
  drumKey?:number;
  onPlaceNote?: (tick: number, pitch: number, trackSlot: number, velocity: number, voice?:number) => void;
  onInspectNote?: (trackSlot: number, eventIndex: number) => void;
  onDeleteNote?: (tick: number, pitch: number, trackSlot: number, eventIndex?: number) => void;
  onPlaceSymbol?: (tick: number, trackSlot: number, tool: ScoreTool, lower: boolean, pitch:number) => void;
  onDeleteSymbol?: (symbol: EngravedSymbol, trackSlot: number) => void;
  onRespell?: (trackSlot: number, eventIndex: number, delta: -1 | 0 | 1) => void;
  onFingering?: (symbol: EngravedSymbol, trackSlot: number, grid: number[]) => void;
  onInspectSymbol?: (symbol: EngravedSymbol, trackSlot: number) => void;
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
  factor: number;
  id: string;
}

const STEP_PX = 4.5; // Half-space (distance between adjacent line and space)
const LINE_GAP = STEP_PX * 2; // 9px between staff lines
const STAFF_HEIGHT = LINE_GAP * 4; // 36px for 5 lines
const GRAND_GAP = 48; // Vertical space between Treble bottom line and Bass top line
const TRACK_LABEL_W = LABEL_WIDTH;
const TOP_PAD = 38;
const BOTTOM_PAD = 34;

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

function StaffSigns({ change, x, bottom, color, drums = false, printed, clefOrigin, step, dpi }: {
  clefOrigin:number; step:number; dpi?:number;
  printed?: {origin:number; scale:number; strokes:ReturnType<typeof printedKeyStrokes>};
  change: StaffChange; x: number; bottom: number; color: string; drums?: boolean;
}) {
  const { clef, changeClef, changeKey, keyFifths, previousKey } = change;
  const def = CLEFS[clef & 7];
  const center = x + 14;
  const keyX = x + (changeClef ? 30 : 0) + 4;
  const cancelled = cancelledFifths(change);
  const markX = (i: number, natural: boolean) => {
    if(!printed) return keyX + (i+(natural?0:cancelled))*9;
    const {origin,scale,strokes}=printed;
    const left=(natural ? strokes.natural : strokes.key)+i*strokes.step;
    return origin + left/scale;
  };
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
    <g fill={color} data-clef={changeClef ? (drums?"percussion":clef) : undefined} data-key={changeKey ? keyFifths : undefined}>
      {changeClef && (drums
        ? <PercussionClefGlyph x={center} bottomLineY={bottom} color={color} />
        : <ClefSign clef={clef} x={clefOrigin} top={bottom-STAFF_HEIGHT} step={step} dpi={dpi} color={color} />
      )}
      {changeKey && !drums && <>
        {Array.from({ length: cancelled }, (_, i) => (
          <AccidentalGlyph key={`cancel-${i}`} kind="natural" x={markX(i,true)} step={printed && step}
            y={pos(previousKey, Math.abs(previousKey) - cancelled + i)} color={color} />
        ))}
        {Array.from({ length: Math.abs(keyFifths) }, (_, i) => (
          <AccidentalGlyph key={i} kind={keyFifths > 0 ? "sharp" : "flat"} x={markX(i,false)} step={printed && step}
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
  step = 0,
}: {
  kind: AccidentalKind;
  step?: number;
  x: number;
  y: number;
  color: string;
  courtesy?: boolean;
}) {
  if (!kind) return null;
  if (step) return <PrintedAccidental kind={kind} x={x} y={y} step={step} color={color}/>;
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

function FlagGlyph({
  x, tipY, stemDir, count, color, step, offset, size,
}: {
  x: number;
  tipY: number;
  size: number;
  stemDir: 1 | -1;
  count: number;
  color: string;
  step: number;
  offset: number;
}) {
  // A filled shoulder at the staff side tapers into a thin curved end.
  // Coordinates are in staff spaces so reduced staves retain the spacing
  // of the full-sized part.
  const path = step < 6 && step > 0
    ? "M0 0Q1.55 1.13 .66 2.22L.54 2.13Q1.28 1.21 0 .42Z"
    : stemDir === 1
      ? "M0 0Q.19 .61 .48 .94C.92 1.29 1.3 1.93 .76 2.58L.7 2.54C1.08 1.94 .99 1.42 .39 1.15Q.12 1 0 .88Z"
      : "M0 0Q.19 .56 .48 .92C.99 1.31 1.25 2.06 .83 2.5L.77 2.47C1.06 1.96 1.01 1.47 .33 1.18Q.1 1.07 0 .97Z";
  return (
    <g fill={color} transform={`translate(${x} ${tipY}) scale(${size} ${size * stemDir})`}>
      {Array.from({ length: count }, (_, i) => (
        <path key={i} d={path} transform={`translate(0 ${i+offset})`} />
      ))}
    </g>
  );
}

// ─── Component ──────────────────────────────────────────────────────────────

// A setup pattern can span hundreds of bars. The compact player needs the
// full geometry for scrolling, hit testing and playback, but only the nearby
// measures need DOM nodes. Snap to blocks so scrolling a few pixels or moving
// the playhead doesn't rebuild the SVG. Keep a full block beyond both edges.
const DOCK_BLOCK = 640;
function useDockRange(
  ref: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  width: number,
  cursor?: number,
) {
  const [view, setView] = useState(() => ({
    first: 0,
    count: Math.ceil((typeof window === "undefined" ? 1440 : window.innerWidth) / DOCK_BLOCK),
  }));
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!enabled || !pane) return;
    const update = () => {
      const count = Math.ceil(pane.clientWidth / DOCK_BLOCK);
      if (!count) return;
      const first = Math.floor(Math.max(0, pane.scrollLeft) / DOCK_BLOCK);
      setView((prev) => prev.first === first && prev.count === count ? prev : { first, count });
    };
    pane.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(pane);
    if (!observer) window.addEventListener("resize", update);
    return () => {
      pane.removeEventListener("scroll", update);
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", update);
    };
  }, [enabled, ref]);
  // A playback jump or a change to a shorter pattern can precede the
  // browser's scroll event. Cover the destination on that very frame.
  const { count } = view;
  const last = Math.max(0, Math.floor(width / DOCK_BLOCK) - count);
  let first = Math.min(view.first, last);
  if (cursor !== undefined) {
    const at = Math.floor(cursor / DOCK_BLOCK);
    if (at < first || at > first + count)
      first = Math.min(last, Math.max(0, at - Math.ceil(count / 4)));
  }
  return useMemo(() => enabled ? {
    left: Math.max(0, first - 1) * DOCK_BLOCK,
    right: (first + count + 2) * DOCK_BLOCK,
  } : null, [enabled, first, count]);
}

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
  hyperBar,
  trackMetaBySlot,
  printLayout,
  pageMode = false,
  onFormat,
  onStaff,
  paper = "a4",
  imagePage,
  output = false,
  songTitle,
  activeTool = "select",
  onMark,
  svgExportRef,
  onSeek,
  onAuditionNote,
  onPlaceNote,
  voice,
  drumKey,
  onDeleteNote,
  onInspectNote,
  onPlaceSymbol,
  onDeleteSymbol,
  onInspectSymbol,
  onFingering,
  onRespell,
}: ScoreViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const localSvgRef = useRef<SVGSVGElement | null>(null);
  const svgRef = svgExportRef ?? localSvgRef;
  const sheetId=useId().replace(/[^a-zA-Z0-9_-]/g,"");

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
        { ...options, separateBars: options.fullScore ?? tracks.length>1 },
        trackMetaBySlot?.[t.trackIndex] ?? null,
      ),
    );
    return alignEngravedTracks(list, hyperBar ? {
      origin: hyperBar.left / zoom - TRACK_LABEL_W,
      width: hyperBar.width / zoom,
    } : undefined);
  }, [tracks, signatures, totalTicks, ticksPerMeasure, options, trackMetaBySlot, hyperBar, zoom]);

  // Captions may reach above or below the staff. Retain their room across line breaks.
  const tier = pageMode ? printerTier(printLayout?.printerType, imagePage?.dpi) : 0;
  const geometry = useMemo(()=>staffLayout(engravedTracks,imagePage?.dpi),[engravedTracks,imagePage?.dpi]);
  const trackLayouts = useMemo(() => {
    const exact = pageMode && !!imagePage?.dpi;
    const smallView = compact || !!hyperBar;
    let previous = 0, tail = 0;
    const rows = engravedTracks.map((score,i)=>{
      const spec=geometry.parts[i];
      const factor=smallView ? 1 : spec.factor;
      const captions=layoutCaptions(score,options.typography,tier);
      const marks=symbolPadding(score);
      const above=Math.max(TOP_PAD,captions.above,marks.above)*factor;
      const below=Math.max(BOTTOM_PAD,captions.below,marks.below)*factor;
      // The printer follows the file exactly. On screen reserve extra
      // space for text, chord grids and signs that would hit the next part.
      const gap=i===0?spec.top:spec.top-geometry.parts[i-1].bottom;
      const top=exact ? spec.top : previous+Math.max(smallView?0:gap,above+(i?tail:8));
      const lower=exact ? spec.lower : !spec.split ? top :
        top+Math.max(smallView?0:spec.lower-spec.top,(STAFF_HEIGHT+Math.max(GRAND_GAP,marks.gap))*factor);
      const bottom=lower+STAFF_HEIGHT*factor;
      const staffTopOffsets:Record<StaffId,number>={treble:top/factor,bass:lower/factor,drums:top/factor};
      const start=i?(top+previous)/2:0;
      tail=below;
      previous=bottom;
      return {score,captions,staffTopOffsets,spec,factor,top,bottom,start,below};
    });
    return rows.map((row,i)=>({
      ...row,
      end:rows[i+1]?.start??(exact?geometry.height:row.bottom+row.below+10)
    }));
  }, [engravedTracks,options.typography,tier,geometry,pageMode,imagePage?.dpi,compact,hyperBar]);

  const totalSvgWidth = hyperBar ? (hyperBar.left + hyperBar.width) / zoom : Math.max(
    640,
    TRACK_LABEL_W + (engravedTracks[0]?.totalWidth ?? 400) + 32,
  );
  const totalSvgHeight = Math.max(
    pageMode ? 0 : compact ? 150 : 210,
    trackLayouts.at(-1)?.end ?? 0,
  );
  // Playhead X in SVG coordinate space
  const playheadX = useMemo(() => {
    if (engravedTracks.length === 0) return TRACK_LABEL_W + 40;
    return TRACK_LABEL_W + tickToScoreX(engravedTracks[0], currentTick);
  }, [engravedTracks, currentTick]);
  const isDock = compact && !output && !pageMode && !hyperBar && !svgExportRef && engravedTracks.length > 0;
  const dock = useDockRange(
    scrollRef,
    isDock,
    totalSvgWidth * zoom,
    isPlaying && catchPlayhead ? playheadX * zoom : undefined,
  );

  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const pages = useMemo(() => pageMode
    ? paginateScore(engravedTracks, totalSvgHeight, imagePage ?? paper, printLayout, options.graphics?.scale || 50) : [],
    [pageMode, engravedTracks, totalSvgHeight, imagePage, paper, printLayout, options.graphics?.scale]);
  const activeSystem = useMemo(() => {
    if (!pageMode || output) return;
    for (const page of pages) {
      const active = page.systems.find(sys => sys.firstTick<=currentTick && currentTick<sys.endTick);
      if (active) return active;
    }
  }, [pageMode,pages,output,currentTick]);

  // While stopped, a switch to a different file slot (including the same
  // track in a new pattern) or an explicit seek should reveal the playhead.
  // Keep manual browsing intact across resizes and edits of the same part.
  const dockSlot = isDock ? tracks[0]?.slot ?? tracks[0]?.trackIndex : undefined;
  const previousSlot = useRef(dockSlot);
  const previousTick = useRef(0);
  useEffect(() => {
    const moved = previousSlot.current !== dockSlot || previousTick.current !== currentTick;
    previousSlot.current = dockSlot;
    previousTick.current = currentTick;
    if (!catchPlayhead || !scrollRef.current) return;
    if (!isPlaying && (!isDock || !moved)) return;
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
    if (!isPlaying && scaledX >= viewLeft && scaledX < viewLeft + viewW) return;
    if (scaledX > viewLeft + viewW * 0.78 || scaledX < viewLeft + 40) {
      container.scrollLeft = !isPlaying && currentTick === 0 ? 0 : Math.max(0, scaledX - viewW * 0.25);
    }
  }, [playheadX, isPlaying, catchPlayhead, zoom, pageMode, activeSystem, isDock, dockSlot, currentTick]);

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
    const idx = trackLayouts.findIndex((l) => sy <= l.end);
    const at = idx === -1 ? trackLayouts.length-1 : idx;
    const layout=trackLayouts[at];
    const step=STEP_PX*layout.factor;
    const score = system?.scores[at] ?? layout.score;
    const staff:StaffId = layout.spec.split &&
      sy>(layout.top+layout.bottom)/2 ? "bass" : score.staffIds[0];
    const bottomLineY = (layout.staffTopOffsets[staff] + STAFF_HEIGHT)*layout.factor;
    const rawPos = Math.round((bottomLineY - sy) / step);
    const staffPos = Math.max(-6, Math.min(14, rawPos));
    const snapY = bottomLineY - staffPos * step;
    const rawTick = scoreXToTick(score, relX);
    const bar = score.measures.find(m => m.startTick <= rawTick && rawTick < m.startTick + m.lengthTicks);
    const group = bar?.staves[staff]?.items.find(it =>
      it.group && it.group.start <= rawTick && it.group.end > rawTick
    )?.group;
    const tick = group ? snapTuplet(rawTick, group) : snapDisplay(rawTick, score.displayGrids);
    const state = staffAt(score.signs[staff], tick);
    const meta = trackMetaBySlot?.[score.trackSlot];
    const displayPitch = staffPosToMidiPitch(staffPos, score.drumMap&&staff==="drums"?"treble":staff, state.keyFifths, state.clef);
    const raw = Math.max(0, Math.min(127, displayPitch - (staff==="drums"&&!score.drumMap?0:state.transpose)));
    const pitch = meta?.drumMap && isInsertNoteTool ? drumKey??drumKeyAt(meta,raw,voice) : raw;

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
      const mappedVoice=meta?.drumMap && activeTool!=="rest-quarter" ? (meta.drumMap.attr[hit.pitch]>>4)&3 : voice;
      const target=mappedVoice!=null && meta?.activeVoices.includes(mappedVoice)?mappedVoice:available[0];
      if (activeTool === "rest-quarter") {
        onPlaceNote(hit.tick, 127, hit.trackSlot, 64 + Math.round((hit.staffPos - 4) / 2), target);
      } else {
        onPlaceNote(hit.tick, hit.pitch, hit.trackSlot, 100, target);
        onAuditionNote?.(hit.pitch, 100);
      }
      return;
    }
    if (isInsertSymTool && onPlaceSymbol) {
      const split = trackMetaBySlot?.[hit.trackSlot]?.staffStyle?.splitEnabled || options.staffMode==="grand";
      onPlaceSymbol(hit.tick, hit.trackSlot, activeTool, !!split && hit.staff==="bass", hit.pitch);
      return;
    }
    if (activeTool === "select" && onSeek) {
      onSeek(Math.max(0, hit.tick));
    }
  };

  // The full editor supplies fresh callbacks on every frame. Let click
  // handlers read the most recently committed callbacks without invalidating
  // the entire SVG whenever the playhead moves.
  const actions = useRef({ onDeleteNote, onDeleteSymbol, onInspectSymbol, onFingering, onRespell, onAuditionNote, onInspectNote, onMark });
  useLayoutEffect(() => {
    actions.current = { onDeleteNote, onDeleteSymbol, onInspectSymbol, onFingering, onRespell, onAuditionNote, onInspectNote, onMark };
  }, [onDeleteNote, onDeleteSymbol, onInspectSymbol, onFingering, onRespell, onAuditionNote, onInspectNote, onMark]);

  const canRespell = !!onRespell && activeTool==="select" && !output;
  const editableGrids = !!onFingering && activeTool === "select" && !output;
  const systems = useMemo(() => {
    const render = (system?:ScoreSystem) => {
      const highlights = new Map<number, Highlight[]>();
      const left = system?.labels ?? TRACK_LABEL_W;
      const dpi = imagePage?.dpi;
      const metrics = dpi && PRINT_METRICS[dpi];
      const tiles =
        imagePage && dpi
          ? printerTiles({ width: imagePage.width, height: imagePage.height, dpi })
          : undefined;
      const pageTop = dpi ? Math.round(pages[0]?.systems[0]?.y ?? 0) : 0;
      const notation = (
      <g>
        {trackLayouts.map(({top,bottom,spec},index)=>{
          // Consecutive links form a single group, including the staff
          // immediately above the first checked part.
          const group=(field:"curl"|"square")=>{
            if(!spec[field] || trackLayouts[index+1]?.spec[field])return;
            let first=index-1;
            while(first>0 && trackLayouts[first].spec[field]) first--;
            return trackLayouts[first].top;
          };
          const curved=group("curl")??(spec.split&&!spec.curl&&!trackLayouts[index+1]?.spec.curl?top:undefined);
          const square=group("square");
          const inset=metrics?geometry.inset/metrics.scale:geometry.bracket?19:13;
          const start=left-inset;
          const edge=metrics?metrics.pen/metrics.scale:1.6;
          const bx=left-(metrics?Math.min(inset*0.5,8/metrics.scale):6);
          return <g key={index}>
            {index>0&&<line x1={left+edge/2} x2={left+edge/2}
              y1={trackLayouts[index-1].bottom} y2={top} stroke={pal.barLine} strokeWidth={edge}/>}
            {curved!=null&&<g data-group="brace" transform={`translate(${start+1},0) scale(${Math.max(.35,(inset-(geometry.bracket?7:2))/13)},1)`}>
              <PianoBraceGlyph x={11.5} topY={curved} bottomY={bottom} color={pal.ink}/>
            </g>}
            {square!=null&&<path data-group="bracket"
              d={`M${left-1},${square-3}Q${bx+1},${square} ${bx+1},${square+1}V${bottom-1}Q${bx+1},${bottom} ${left-1},${bottom+3}`}
              fill="none" stroke={pal.ink} strokeWidth={edge*2}/>}
          </g>;
        })}
        {trackLayouts.map((layout, tIdx) => {
          const { staffTopOffsets, factor } = layout;
          const labels=left/factor;
          const inset=metrics?(layout.spec.unit-geometry.metrics.unit)/(2*metrics.scale):0;
          const score = staffDrawing(system?.scores[tIdx] ?? layout.score,factor,inset);
          const hairline = metrics ? (layout.spec.step === 20 ? 2 : 1) / metrics.scale / factor : 0;
          const rule = metrics ? metrics.pen / metrics.scale / factor : 0;
          const stemOffset = metrics ? layout.spec.unit / (2 * metrics.scale * factor) : 4.6;
          const printStep = metrics ? layout.spec.step : 0;
          const dot = printStep ? LINE_GAP / printStep : 0;
          const stemShift = (dir: 1 | -1) => printStep === 20 ? (dir === -1 ? dot : 0) : dot / 2;
          const mini = miniatureMetrics(printStep);
          const smallStack = (chord:EngravedChord) => chord.notes.every(h=>h.miniature);
          const stemAtHead = (chord:EngravedChord) => {
            const width = smallStack(chord) ? mini.width : 1;
            const right = chord.hasSeconds || chord.stemDir > 0;
            return (right ? 2 * width - 1 : -1) * stemOffset + stemShift(chord.stemDir);
          };
          const augmentation = printStep ? augmentationDot(printStep) : null;
          const halfLedger = printStep ? ledgerWidth(printStep) * dot / 2 : 8.5;
          const captions=system || factor!==1 ? layoutCaptions(score,options.typography,tier):layout.captions;
          const isGrand = score.resolvedMode === "grand";
          const firstTopY = staffTopOffsets[score.staffIds[0]];
          const changeStaff = activeTool==="select" && !output && score.staffStyle ? onStaff : undefined;
          const markY = (sym:EngravedSymbol)=>isGrand && sym.channel===1 ? staffTopOffsets.bass:firstTopY;
          const clickMark = (sym:EngravedSymbol) => (event:MouseEvent)=>{
            if(activeTool==="erase" && actions.current.onDeleteSymbol){
              event.stopPropagation();
              actions.current.onDeleteSymbol(sym,score.trackSlot);
            } else if(activeTool==="select" && actions.current.onInspectSymbol){
              event.stopPropagation();
              actions.current.onInspectSymbol(sym,score.trackSlot);
            }
          };
          const lastBottomY =
            staffTopOffsets[score.staffIds[score.staffIds.length - 1]] +
            STAFF_HEIGHT;

          return (
            <g key={`${score.trackSlot}-${tIdx}`} data-part={score.trackSlot}
              transform={factor===1?undefined:`scale(${factor})`}>
              {imagePage?.dpi && tracks[tIdx].name && printLayout?.flag3efBit0On !== false &&
                <text data-part-name={score.trackSlot} x={6}
                  y={firstTopY - (imagePage.dpi === 180 ? 22 : 21)}
                  fontSize={imagePage.dpi === 72 ? 9 : imagePage.dpi === 180 ? 10 : 7}
                  fontFamily="monospace" fill={pal.ink}>{score.trackName}</text>}
              {/* Track Name label on left */}
              {left === LABEL_WIDTH && <>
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
              {/* Initial barline. Group signs are drawn at system size above. */}
              <line
                x1={labels + rule / 2}
                y1={firstTopY}
                x2={labels + rule / 2}
                y2={lastBottomY + hairline}
                stroke={pal.barLine}
                strokeWidth={rule || 1.6}
              />
              {changeStaff && tIdx>0&&<rect data-group-handle={score.trackSlot}
                x={labels-13/factor} y={firstTopY-3} width={14/factor} height={42} fill="transparent"
                className="cursor-pointer" onClick={e=>{
                  e.stopPropagation();
                  changeStaff(score.trackSlot,{kind:"toggle",control:"brace",all:e.shiftKey});
                }} onContextMenu={e=>{
                  e.stopPropagation();e.preventDefault();
                  changeStaff(score.trackSlot,{kind:"toggle",control:"bracket",all:e.shiftKey});
                }}>
                <title>Click for a brace, right-click for a bracket. Shift applies to all parts.</title>
              </rect>}
              {/* Measures */}
              {score.measures.map((measure, mIdx) => {
                const mx = labels + measure.x;
                const mEndX = mx + measure.width;
                // Keep neighbouring bars for cross-bar ties. Captions can
                // extend far outside their owner, so retain all marked bars.
                if (dock && !measure.symbols.length) {
                  const start = labels + (score.measures[mIdx-1]?.x ?? measure.x);
                  const end = mEndX + (score.measures[mIdx+1]?.width ?? 0);
                  if (end * factor * zoom < dock.left || start * factor * zoom > dock.right)
                    return null;
                }
                const isSystemEnd = mIdx === score.measures.length - 1;
                const isLastMeasure = isSystemEnd && (!system || system.final);

                return (
                  <g key={measure.index} data-bar={measure.barNumber} data-track={score.trackSlot}>
                    {/* Bar number above top staff (honors PrintPageLayout step & offset) */}
                    {(() => {
                      if (measure.continued || (system && tIdx)) return null;
                      const displayBar = system
                        ? printedBarNumber(measure.barNumber, mIdx === 0, printLayout)
                        : measure.barNumber;
                      if (displayBar === null) return null;
                      return (
                        <text
                          data-bar-number={displayBar}
                          x={mx + (imagePage?.dpi ? (mIdx === 0 ? (imagePage.dpi === 72 ? 55 : imagePage.dpi === 180 ? 53 : 46) : 0)
                            : system && mIdx === 0 ? Math.min(52, measure.contentStartX - 8) : 4)}
                          y={firstTopY - (imagePage?.dpi ? (imagePage.dpi === 72 ? 3 : 4) : system ? 6 : 12)}
                          textAnchor={system ? "middle" : "start"}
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
                      const meterColumn = metrics ? measure.meterStartX : undefined;
                      const meterX = mx + (meterColumn ?? measure.contentStartX - 20);

                      return (
                        <g key={staffId}>
                          {(score.singleLine?[2]:[0, 1, 2, 3, 4]).map((lineIdx) => (
                            <line
                              key={lineIdx}
                              data-staff-line={lineIdx}
                              x1={mx}
                              y1={sTopY + lineIdx * LINE_GAP + hairline / 2}
                              x2={mEndX}
                              y2={sTopY + lineIdx * LINE_GAP + hairline / 2}
                              stroke={pal.staffLine}
                              strokeWidth={hairline || 0.95}
                            />
                          ))}

                          {changes.map((change) => {
                            const rel = change.tick - measure.startTick;
                            const x = rel === 0 ? mx + (metrics ? 6 : 3) : mx + tickInMeasureToX(measure, rel) - changeWidth(change) - 18;
                            if(score.singleLine)return null;
                            const scale = metrics ? metrics.scale*factor : 1;
                            const printed = metrics && change.changeKey ? {
                              origin:mx,
                              scale,
                              strokes:printedKeyStrokes(change,layout.spec,mIdx===0&&rel===0,
                                tickInMeasureToX(measure,rel)*scale-geometry.metrics.unit/2),
                            }:undefined;
                            return <StaffSigns key={change.tick} change={change} x={x} printed={printed}
                              clefOrigin={rel===0 && metrics ? mx : x} step={printStep} dpi={dpi}
                              bottom={sBottomY} color={pal.ink} drums={score.percussionClef} />;
                          })}

                          {changeStaff && !mIdx && !score.singleLine && changes[0]?.changeClef &&
                            <StaffGrip slot={score.trackSlot} top={sTopY} x={mx+3}
                              value={isGrand&&staffId==="bass"?score.staffStyle?.lowerGap??32:score.staffStyle?.upperGap??34}
                              lower={isGrand&&staffId==="bass"} apply={changeStaff} color={pal.accent}/>}
                          {measure.showTimeSig && <MeterSign
                            numerator={measure.numerator} denominator={measure.denominator}
                            x={meterX} top={sTopY} step={meterColumn === undefined ? 0 : printStep}
                            color={pal.ink}
                            common={
                              (measure.numerator === 4 && measure.denominator === 4 && options.graphics?.flag0) ||
                              (measure.numerator === 2 && measure.denominator === 2 && options.graphics?.flag1)
                            }
                          />}

                          {/* EMPTY retains signs, captions and original column spacing. */}
                          {!((score.staffStyle?.raw25??0)&STAFF_EMPTY) && <>
                          {/* Slanted Beams */}
                          {staffData.beams.map((beam) => {
                            const chords = beam.itemIndices.map(
                              (idx) => staffData.items[idx] as EngravedChord,
                            );
                            const first = chords[0];
                            const last = chords[chords.length - 1];
                            const stemAt = (chord: EngravedChord) =>
                              mx + chord.x + stemAtHead(chord);
                            // A down stem can be one column to the right.
                            // Keep the original line through the unshifted
                            // anchors, then project each stroke onto it.
                            const axis = mx + beam.stemDir * stemOffset + stemShift(beam.stemDir);
                            const x1 = axis + first.x;
                            const x2 = axis + last.x;
                            const visible = chords.filter(c => !c.hideStem);
                            const line = beamLine(chords, beam.stemDir, beam.beamCount, beam.slope,
                              printStep || 12, metrics?.margin);
                            const pixel = dot || LINE_GAP / 12;
                            const y1 = sTopY + line.top * pixel;
                            const y2 = sTopY + line.end * pixel;
                            const dx = Math.max(pixel, x2 - x1);
                            const yAt = (x:number) => y1 + (y2 - y1) * (x - x1) / dx;
                            const weight = line.weight * pixel;
                            const edge = (hairline || 1.2) / 2;
                            const stroke = (left:number, right:number, level:number, index:number) => {
                              const offset = (level - 1) * line.spacing * pixel;
                              const endpoint = (x: number) => {
                                if (!printStep) return yAt(x) + offset;
                                const distance = Math.round((x - x1) / dot);
                                const width = Math.max(1, Math.round(dx / dot));
                                return y1 + Math.trunc((line.end - line.top) * distance / width) * dot + offset;
                              };
                              const a = endpoint(left);
                              const b = endpoint(right);
                              // The Atari fills an integer polygon (F:24ec2).
                              // A faint edge in the next 16-dot word can make
                              // a draft printer copy 32 extra dots per row.
                              return <polygon key={`${level}-${index}`}
                                shapeRendering={printStep ? "crispEdges" : undefined}
                                points={`${left-edge},${a} ${right+edge},${b} ${right+edge},${b+weight} ${left-edge},${a+weight}`}
                                fill={pal.ink} />;
                            };

                            return (
                              <g key={beam.id}>
                                {visible.length > 1 && stroke(stemAt(visible[0]), stemAt(visible[visible.length-1]), 1, 0)}
                                {/* Join consecutive strokes. Leave one short hook at an isolated flag. */}
                                {Array.from({ length: beam.beamCount - 1 }, (_, k) => {
                                  const level = k + 2;
                                  const spans = [];
                                  if (visible.length < 2) return null;
                                  for (let i = 0; i < visible.length; i++) {
                                    if (beamLevelForDuration(visible[i].durationType) < level) continue;
                                    const start = i;
                                    while (i + 1 < visible.length &&
                                      beamLevelForDuration(visible[i + 1].durationType) >= level) i++;
                                    let left = stemAt(visible[start]);
                                    let right = stemAt(visible[i]);
                                    if (start === i) {
                                      const hook = 2 * stemOffset;
                                      if (i === 0) right += hook;
                                      else left -= hook;
                                    }
                                    spans.push(stroke(left, right, level, i));
                                  }
                                  return spans;
                                })}
                                {/* Stems meeting the slanted beam */}
                                {visible.map((c, ci) => {
                                  const cx = stemAt(c);
                                  const beamY = yAt(cx) + (beam.stemDir < 0 ? weight : 0);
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
                                      strokeWidth={hairline || 1.2}
                                    />
                                  );
                                })}
                                {beam.tupletCount != null && <BeamNumber
                                  x={mx + (first.x+last.x)/2 + (beam.stemDir === 1 ? stemOffset : 0)}
                                  y={(y1+y2)/2 + (beam.stemDir < 0 ? weight - (hairline || 1) : 0)}
                                  dir={beam.stemDir} step={printStep} lowResolution={dpi===72}
                                  count={beam.tupletCount} color={pal.ink}/>}
                              </g>
                            );
                          })}

                          {/* Bracketed N-Tuplets (unbeamed or mixed-duration tuplets 2..15) */}
                          {system?.legacyEndBracket && imagePage?.legacyEndBracket && !mIdx && (
                            <PrintedEndBracket {...system.legacyEndBracket}
                              page={imagePage} origin={system.x} originY={system.y} scale={system.scale * factor}
                              clipId={`bracket-${sheetId}-${system.index}`} overflow={system.legacyOverflow}
                              items={system.bracketItems ?? []}
                              beams={[]} count={3}
                              dir={system.legacyOverflow != null && staffData.items[0]?.kind === "chord" ?
                                staffData.items[0].stemDir : -1} top={sTopY} step={printStep}
                              lowResolution={dpi===72} color={pal.ink}/>
                          )}
                          {(staffData.tuplets ?? []).map((tup, ti) => {
                            const sIt = staffData.items[tup.startItemIdx];
                            const eIt = staffData.items[tup.endItemIdx];
                            if (!sIt || !eIt) return null;
                            return <TupletBracket key={ti}
                              items={staffData.items.slice(tup.startItemIdx, tup.endItemIdx+1)}
                              beams={staffData.beams} count={tup.count} dir={tup.dir}
                              top={sTopY} left={mx+sIt.x-stemOffset} right={mx+eIt.x+stemOffset}
                              step={printStep} lowResolution={dpi===72} color={pal.ink}/>;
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
                                  <RestSign
                                    rest={item}
                                    x={mx + (printStep
                                      ? Math.floor((item.wholeBar ? (measure.contentStartX + measure.width) / 2 : item.x) / dot + 1e-5) * dot
                                      : item.x)}
                                    top={sTopY}
                                    step={printStep}
                                    color={item.sourceEvent != null || output ? pal.ink : pal.muted}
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
                            const isSmall = smallStack(chord);
                            const headStep = isSmall ? mini.step : printStep;
                            const headScale = isSmall ? mini.height : 1;
                            const stemX = cx + stemAtHead(chord);
                            const stemStartY =
                              sBottomY -
                              (chord.stemDir === 1
                                ? lowHead.staffPos
                                : highHead.staffPos) *
                                STEP_PX;
                            const stem = unbeamedStem(
                              chord.stemDir === 1 ? highHead.staffPos : lowHead.staffPos,
                              chord.stemDir, flagCount, headStep,
                            );
                            const stemHeight = 2 * stem.height * headScale;
                            const stemEndY =
                              sBottomY -
                              (chord.stemDir === 1
                                ? highHead.staffPos + stemHeight
                                : lowHead.staffPos - stemHeight) *
                                STEP_PX;

                            // Ledger lines needed for this chord
                            const ledgers: number[] = [];
                            if (lowHead.staffPos <= (score.singleLine?2:-2)) {
                              for (let p = score.singleLine?2:-2; p >= lowHead.staffPos; p -= 2) {
                                ledgers.push(p);
                              }
                            }
                            if (highHead.staffPos >= (score.singleLine?6:10)) {
                              for (let p = score.singleLine?6:10; p <= highHead.staffPos; p += 2) {
                                ledgers.push(p);
                              }
                            }

                            // A tie can continue through a rule to the next
                            // measure. Follow just this voice across the bar.
                            const bar = score.measures[mIdx+1];
                            // A rule may cut through a display column. Its
                            // continuation starts on the following grid point.
                            const firstColumn = bar ? firstColumnTick(bar) : 0;
                            const next = staffData.items[itemIdx+1];
                            const within = next?.kind==="chord" && next.voiceIndex===chord.voiceIndex ? next : undefined;
                            const across = !within && chord.notes.some(h=>h.tiedToNext)
                              ? bar?.staves[staffId]?.items.find((it):it is EngravedChord=>
                                it.kind==="chord" && it.tickInMeasure===firstColumn && it.voiceIndex===chord.voiceIndex && it.notes.some(h=>h.tiedFromPrev))
                              : undefined;
                            const target = within ?? across;
                            const dotColumn = cx + (chord.hasSeconds ? 2*stemOffset : 0);
                            const startTie = dotColumn + stemOffset;
                            const incomingX = metrics && system ? mx + system.leadingDots * dot + stemOffset*2 : mx + 2;
                            const endTie = target
                              ? (within ? mx : mEndX) + target.x - stemOffset
                              : mEndX + (isSystemEnd && metrics ? stemOffset*2 : -1);

                            return (
                              <g
                                key={`c-${itemIdx}`}
                                opacity={!system && chord.isLoopRepeat ? 0.78 : 1}
                              >
                                {/* Ledger lines */}
                                {ledgers.map((lp) => {
                                  const [from, to] = ledgerColumns(chord, lp);
                                  const y = sBottomY - lp * STEP_PX + hairline / 2;
                                  return <line key={lp}
                                    x1={cx + from * 2 * stemOffset + dot / 2 - halfLedger} y1={y}
                                    x2={cx + to * 2 * stemOffset + dot / 2 + halfLedger} y2={y}
                                    stroke={pal.staffLine} strokeWidth={hairline || 1.05}
                                  />;
                                })}

                                {/* Unbeamed stem & flag */}
                                {hasStem && chord.beamGroupId < 0 && (
                                  <>
                                    <line
                                      x1={stemX}
                                      y1={stemStartY + (chord.stemDir === 1 ? dot : 0)}
                                      x2={stemX}
                                      y2={stemEndY + (chord.stemDir === -1 ? dot : 0)}
                                      stroke={pal.ink}
                                      strokeWidth={hairline || 1.2}
                                    />
                                    {flagCount > 0 && (
                                      <FlagGlyph
                                        x={stemX}
                                        tipY={stemEndY + dot / 2}
                                        offset={stem.flagOffset}
                                        step={headStep}
                                        size={LINE_GAP * headScale}
                                        stemDir={chord.stemDir}
                                        count={flagCount}
                                        color={pal.ink}
                                      />
                                    )}
                                  </>
                                )}

                                {placeSigns(chord, STEP_PX).map(sign => (
                                  <g key={sign.kind} transform={`translate(${cx},${sTopY + sign.y})`}
                                    data-sign={sign.kind} data-variant={sign.value} color={pal.ink}
                                    onClick={ev => {
                                      if (activeTool === "erase") {
                                        ev.stopPropagation();
                                        actions.current.onMark?.(score.trackSlot, sign.events, {kind:sign.kind,value:0});
                                      } else if (activeTool === "select" && sign.events.length) {
                                        ev.stopPropagation();
                                        actions.current.onInspectNote?.(score.trackSlot, sign.events[0]);
                                      }
                                    }}>
                                    <title>{nameOfMark(sign)}</title>
                                    {!output && <rect x={-8} y={-5.4} width={16} height={10.8} fill="transparent" />}
                                    <NoteMarkGlyph mark={sign}/>
                                  </g>
                                ))}
                                {/* Individual noteheads */}
                                {chord.notes.map((head, hi) => {
                                  const sc = head.miniature ? mini.width : 1;
                                  // In mixed stacks keep the side next to the
                                  // full-sized stem attached.
                                  const miniatureSide = !isSmall && chord.stemDir > 0 ? 1 : -1;
                                  const hx = cx + (head.xOffsetPx ?? 0) +
                                    miniatureSide * (1 - sc) * stemOffset +
                                    head.chordOffset * 2 * stemOffset * (isSmall ? mini.width : 1);
                                  const hy = sBottomY - head.staffPos * STEP_PX;
                                  const columns = 1 + (head.accidentalDistance ?? 0);
                                  const mark = head.accidental && metrics
                                    ? printedAccidental(head.accidental,columns,layout.spec)
                                    : null;
                                  const markX = metrics && mark
                                    ? hx - stemOffset + mark.x/(metrics.scale * factor)
                                    : hx - 12 - (columns - 1) * 12;
                                  const isSel = selectedNoteId === head.id;
                                  const headColor = "currentColor";
                                  const side = tieSide(hi, chord.notes.length, chord.stemDir, head.tieDir);
                                  const shape = (
                                    <>
                                      {/* Accidental (supports double-sharp, double-flat & courtesy parens) */}
                                      {head.accidental && (
                                        <AccidentalGlyph
                                          kind={head.accidental}
                                          x={markX - (hi % 2) * 7}
                                          step={printStep}
                                          y={hy}
                                          color={headColor}
                                          courtesy={!metrics && head.courtesyAccidental}
                                        />
                                      )}

                                      <g transform={`translate(${hx}, ${hy}) scale(${sc * (metrics ? stemOffset / 4.8 : 1)} ${head.miniature ? mini.height : 1})`} data-head={head.headStyle}>
                                        <title>{`${score.drumMap?.names[head.sourcePitch]?.trim() || midiNoteName(head.pitch)} · vel ${head.velocity} · tick ${chord.absTick}`}</title>
                                        {(!output || head.headStyle !== "shaded") && <NoteheadGlyph
                                          style={head.headStyle}
                                          open={isOpen}
                                          printerStep={metrics ? (head.miniature ? mini.step : printStep) : undefined}
                                          whole={chord.durationType === "whole"}
                                          background={pal.bg}
                                        />}
                                      </g>

                                      {/* Augmentation dot */}
                                      {Array.from({length:chord.dots ?? Number(chord.dotted)},(_,i) =>
                                        <circle key={i} data-augmentation-dot={i+1}
                                          cx={dotColumn + (head.xOffsetPx ?? 0) + (augmentation ? (augmentation.x + i * augmentation.pitch) * dot : 8.5 + i * 6)}
                                          cy={hy + (augmentation?.y ?? 0) * dot -
                                            (head.staffPos % 2 === 0 ? STEP_PX : 0)}
                                          r={augmentation ? augmentation.radius * dot : 1.7}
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
                                    shape, factor,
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
                                      tabIndex={canRespell && head.sourceEvent!=null ? (isSel?0:-1) : undefined}
                                      aria-keyshortcuts={canRespell?"H Shift+H Alt+H":undefined}
                                      onKeyDown={canRespell ? ev=>{
                                        const delta=spellingKey(ev.nativeEvent);
                                        if(delta==null || head.sourceEvent==null) return;
                                        ev.preventDefault();
                                        ev.stopPropagation();
                                        actions.current.onRespell?.(score.trackSlot,head.sourceEvent,delta);
                                      }:undefined}
                                      onDoubleClick={(ev) => {
                                        if (activeTool !== "select" || head.sourceEvent == null) return;
                                        ev.stopPropagation();
                                        actions.current.onInspectNote?.(score.trackSlot, head.sourceEvent);
                                      }}
                                      onClick={(ev) => {
                                        const { onDeleteNote, onAuditionNote } = actions.current;
                                        if (activeTool === "attach") {
                                          ev.stopPropagation();
                                          const targets = ev.shiftKey ? chord.notes : [head];
                                          const ids = targets.flatMap(h => h.sourceEvent == null ? [] : [h.sourceEvent]);
                                          if (ids.length) actions.current.onMark?.(score.trackSlot,ids);
                                          return;
                                        }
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
                                        if(canRespell && head.sourceEvent!=null) ev.currentTarget.focus({preventScroll:true});
                                        setSelectedNoteId(head.id);
                                        onAuditionNote?.(
                                          head.pitch,
                                          head.velocity,
                                        );
                                      }}
                                    >
                                      {shape}
                                      {head.tiedFromPrev && !mIdx && chord.tickInMeasure === firstColumnTick(measure) &&
                                        <NoteTie x1={incomingX} x2={cx-stemOffset} y={hy}
                                          side={side} color={pal.ink} step={printStep} lowResolution={dpi===72}/>}
                                      {(head.tiedToNext ||
                                        (imagePage?.legacyEndBracket && system?.legacyEndTie &&
                                         isSystemEnd && itemIdx === staffData.items.length - 1)) &&
                                        <NoteTie x1={startTie} x2={endTie} y={hy}
                                          side={side} color={pal.ink} step={printStep} lowResolution={dpi===72}/>}
                                    </g>
                                  );
                                })}
                              </g>
                            );
                          })}
                          </>}
                        </g>
                      );
                    })}

                    {!measure.openEnd && layout.spec.join && tIdx>0 && <line data-joined-bar={measure.barNumber}
                      x1={mEndX+rule/2} x2={mEndX+rule/2}
                      y1={trackLayouts[tIdx-1].bottom/factor} y2={firstTopY}
                      stroke={pal.barLine} strokeWidth={rule||1.4}/>}
                    {measure.symbols.filter(s=>s.subtype===56).map(s=>
                      <Barline key={s.instance} x={s.tick===measure.startTick?mx:s.tick===measure.startTick+measure.lengthTicks?mEndX:mx+s.xInMeasure}
                        top={firstTopY} bottom={lastBottomY} kind={s.value} color={pal.barLine} onClick={clickMark(s)}/>
                    )}
                    {!measure.openEnd && !measure.symbols.some(s=>s.subtype===56 && s.tick===measure.startTick+measure.lengthTicks) &&
                      !score.measures[mIdx+1]?.symbols.some(s=>s.subtype===56 && s.tick===measure.startTick+measure.lengthTicks) &&
                      (metrics
                        ? <line x1={mEndX + rule / 2} x2={mEndX + rule / 2} y1={firstTopY} y2={lastBottomY + hairline}
                            stroke={pal.barLine} strokeWidth={rule} />
                        : <Barline x={mEndX} top={firstTopY} bottom={lastBottomY} kind={isLastMeasure?8:undefined} color={pal.barLine}/>)}
                    {!measure.openEnd && changeStaff && tIdx>0&&!measure.symbols.some(s=>s.subtype===56) &&
                      <rect data-join-handle={measure.barNumber} x={mEndX-3/factor} y={firstTopY}
                        width={6/factor} height={lastBottomY-firstTopY} fill="transparent"
                        className="cursor-pointer" onClick={e=>{
                          e.stopPropagation();
                          changeStaff(score.trackSlot,{kind:"toggle",control:"join",all:e.shiftKey});
                        }}><title>Link barlines to the part above. Shift applies to all parts.</title></rect>}
                    {measure.symbols.map(sym=>{
                      const caption = captions.labels.get(sym.instance);
                      const printer = dpi && metrics
                        ? {
                            dpi,
                            step: layout.spec.step,
                            unit: layout.spec.unit,
                            column: geometry.metrics.unit,
                            stripAdvance: tiles?.advance,
                            band: tiles?.band,
                            systemX: system ? Math.round(system.x) : 0,
                            pageTop,
                          }
                        : undefined;
                      const color=sym.subtype===59 ? pal.chord:sym.subtype===61 ? pal.lyric:pal.symbol;
                      if(caption && printer) return <PrintedText key={sym.instance} caption={caption} sym={sym}
                        x={mx+sym.xInMeasure} top={markY(sym)}
                        grid={{...printer,lineWidth:Math.round(score.totalWidth*layout.spec.step/9),legacyFontReduction:imagePage?.legacyFontReduction}}
                        color={color} onClick={clickMark(sym)}/>;
                      if(caption) return <ScoreText key={sym.instance} caption={caption}
                        left={labels} top={firstTopY} bottom={lastBottomY}
                        color={color}
                        onClick={clickMark(sym)}/>;
                      const center=!printer && (sym.subtype===68 || sym.subtype===69);
                      return <ScoreSymbol key={sym.instance} sym={sym} x={mx+(center?(measure.contentStartX+measure.width-10)/2:sym.xInMeasure)}
                        printer={printer} barEnd={mEndX}
                        onFret={editableGrids && sym.subtype === 58 ? grid=>actions.current.onFingering?.(sym,score.trackSlot,grid) : undefined}
                        y={markY(sym)} color={pal.symbol} onClick={clickMark(sym)}/>;
                    })}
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

              {score.spanningSymbols.map(sym=>{
                const from=score.measures[sym.measureIndex],to=score.measures[sym.endMeasureIndex];
                const last=score.measures.at(-1);
                if(!from||!to||!last)return null;
                return <ScoreSpan key={sym.instance} sym={sym}
                  left={labels+from.x+sym.xInMeasure} right={labels+to.x+sym.endXInEndMeasure}
                  top={markY(sym)} color={pal.symbol} onClick={clickMark(sym)}
                  weight={options.graphics?.nibbleA??3}
                  tickScale={options.fileTickScale??1}
                  leading={labels+score.measures[0].contentStartX-12}
                  edge={labels+last.x+last.width}
                  printer={metrics && dpi && imagePage && system ? {
                    legacySlurs:imagePage.legacySlurs,
                    step:layout.spec.step, unit:layout.spec.unit,column:geometry.metrics.unit,
                    dpi,width:imagePage.width,origin:Math.round(system.x),leading:system.leadingDots,
                    height:geometry.dots,staff:Math.round((markY(sym)*factor+geometry.offset)*metrics.scale)
                  } : undefined}
                  start={score.measures[0].startTick} end={last.startTick+last.lengthTicks}/>;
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
    trackLayouts, onStaff, tracks, geometry, pages, pageMode, imagePage, output, options.graphics, options.fileTickScale, options.typography, tier, dock, zoom, sheetId,
    pal,
    printLayout,
    selectedNoteId,
    activeTool,
    editableGrids,
    canRespell,
    isInsertNoteTool,
    isInsertSymTool,
  ]);

  if (engravedTracks.length === 0) {
    return (
      <div
        className="flex h-36 items-center justify-center font-mono text-xs"
        style={{ background: pal.bg, color: pal.muted }}
      >
        {options.fullScore && options.written
          ? "No visible parts. Unmute a track, show it in Staff Style, or switch to a single part."
          : "Select or create a track to view musical notation"}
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
                <g key={h.id} data-sounding="true" transform={h.factor===1?undefined:`scale(${h.factor})`}>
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
                  {activeTool === "rest-quarter" ? "Rest" : trackMetaBySlot?.[hoverGhost.trackSlot]?.drumMap?.names[hoverGhost.pitch]?.trim()||midiNoteName(hoverGhost.pitch)}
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
      <div className="flex h-full min-h-0 flex-col">
      {!output && onFormat && <ScoreLineControls
        pages={pages} meta={trackMetaBySlot?.[engravedTracks[0].trackSlot]}
        scale={options.fileTickScale??1} full={options.fullScore ?? tracks.length>1}
        selectedTick={selectedLine} onFormat={onFormat}
        select={(tick,reveal)=>{
          setSelectedLine(tick);
          if(!reveal)return;
          const sys=pages.flatMap(page=>page.systems).find(s=>s.firstTick===tick);
          const root=scrollRef.current;
          const target=sys&&root?.querySelector(`[data-system="${sys.index}"]`);
          if(root && target) root.scrollTop+=target.getBoundingClientRect().top-root.getBoundingClientRect().top-16;
        }}/>}
      <div ref={scrollRef} id="notator-score-pages"
        className="relative flex min-h-0 w-full flex-1 flex-col gap-6 overflow-auto p-3 sm:p-5"
        style={{background: scoreTheme==="blueprint" ? "#05081d" : "#d8d6cf"}}>
        {pages.map((page,index)=>{
          const align=page.numberAlign;
          const heading=printLayout?.flag3efBit6 ? engravedTracks[0].trackName : songTitle || "Notator Score";
          return (
            <svg key={index} data-score-page={index+1}
              data-legacy-end-bracket={page.systems[0]?.legacyEndBracket ? "available" : undefined}
              data-legacy-end-tie={page.systems[0]?.legacyEndTie ? "available" : undefined}
              data-legacy-overflow={page.systems[0]?.legacyOverflow}
              data-legacy-narrow={page.systems.some(s => s.legacyNarrow) ? "available" : undefined}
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
                <g key={sys.index} data-system={sys.index} data-print-scale={sys.scale} transform={`translate(${sys.x} ${sys.y}) scale(${sys.scale})`}
                  onMouseMove={e=>handleSvgMouseMove(e,sys)} onMouseLeave={()=>setHoverGhost(null)}
                  onClickCapture={onFormat?()=>setSelectedLine(sys.firstTick):undefined}
                  onClick={e=>handleSvgClick(e,sys)}
                  style={{cursor:isInsertNoteTool||isInsertSymTool?"crosshair":activeTool==="erase"?"not-allowed":"pointer"}}>
                  {!output && onFormat && selectedLine!=null && selectedLine>=sys.firstTick && selectedLine<sys.endTick &&
                    <path d={`M-5,10h3v${totalSvgHeight-20}h-3z`} fill={pal.playhead} pointerEvents="none"/>}
                  {imagePage?.dpi ? <>
                    <defs>
                      <clipPath id={`system-${sheetId}-${sys.index}`}>
                        <rect x={-sys.x/sys.scale} y={-geometry.offset}
                          width={page.width/sys.scale} height={geometry.dots/sys.scale}/>
                      </clipPath>
                    </defs>
                    <g clipPath={`url(#system-${sheetId}-${sys.index})`}>{body(sys)}</g>
                  </> : body(sys)}
                </g>)}
              {align && <text data-page-number={page.number} x={align==="left"?page.left:align==="right"?page.right:(page.left+page.right)/2}
                y={imagePage?.dpi === 72 ? 12 : imagePage?.dpi ? 25 : 20} fill={pal.muted} fontFamily="Georgia,serif"
                fontSize={imagePage?.dpi === 72 ? 9 : imagePage?.dpi ? 17 : 14}
                textAnchor={align==="left"?"start":align==="right"?"end":"middle"}>{page.number}</text>}
            </svg>
          );
        })}
      </div>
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
      id={hyperBar ? "hyper-score-scroll" : "notator-score-scroll"}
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
        id={hyperBar ? "hyper-score-svg" : "notator-score-svg"}
      >
        {body()}
      </svg>
    </div>
  );
}
