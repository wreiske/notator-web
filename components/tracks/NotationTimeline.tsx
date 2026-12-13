"use client";

import { useState, useRef, useEffect, useCallback, useDeferredValue, useMemo } from "react";
import { Maximize2 } from "lucide-react";
import type {
  GlobalScoreParams,
  SignatureChange,
  Track,
  TrackScoreMetadata,
} from "@/lib/son-parser/types";
import { extractRawNotes, type StaffMode } from "@/lib/score/engraver";
import { formatNotatorPos, signatureAtTick } from "@/lib/notator/format";
import { ScoreView, type ScoreTheme } from "@/components/score/ScoreView";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useCanvasColors } from "./useCanvasColors";

interface NotationTimelineProps {
  tracks: Track[];
  signatures?: SignatureChange[];
  ticksPerMeasure: number;
  ticksPerBeat: number;
  totalTicks: number;
  currentTick: number;
  selectedTrackIndex: number;
  selectedTrackSlot: number;
  isPlaying: boolean;
  fileTickScale?: number;
  arrangeTranspose?: number;
  graphics?: GlobalScoreParams;
  typography?: import("@/lib/score/typography").ScoreTypography;
  trackMetaBySlot?: Record<number, TrackScoreMetadata>;
  onSeek?: (tick: number) => void;
  onAuditionNote?: (pitch: number, velocity: number) => void;
  onOpenFullScore?: () => void;
}

interface ParsedNote {
  note: number;
  startTick: number;
  endTick: number;
  velocity: number;
  trackIndex: number;
}

const MATRIX_HEIGHT = 128;
const PADDING_X = 12;
const PADDING_Y = 12;

/**
 * Docked bottom panel combining:
 * 1. Real Engraved Music Score (`𝄞 Score`, default!) with Grand/Treble/Bass/Drums staves
 * 2. Classic Matrix / Piano-Roll overview (`▤ Matrix`) for quick multi-track scrubbing
 * A Full Score button opens the full-screen score editor.
 */
export function NotationTimeline({
  tracks,
  signatures,
  ticksPerMeasure,
  ticksPerBeat,
  totalTicks,
  currentTick,
  selectedTrackIndex,
  selectedTrackSlot,
  isPlaying,
  fileTickScale = 1,
  arrangeTranspose = 0,
  graphics, typography,
  trackMetaBySlot,
  onSeek,
  onAuditionNote,
  onOpenFullScore,
}: NotationTimelineProps) {
  const [viewMode, setViewMode] = useState<"score" | "matrix">("score");
  const [staffMode, setStaffMode] = useState<StaffMode>("auto");
  const [displayQuantize, setDisplayQuantize] = useState<number>(0);
  const [scoreTheme, setScoreTheme] = useState<ScoreTheme>("auto");
  const colors = useCanvasColors();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedTrack = tracks[selectedTrackIndex] ?? null;
  // ScoreView caches the engraving by input identity. Keep those inputs
  // stable while only the live pattern position changes.
  const scoreTracks = useMemo(
    () => (selectedTrack ? [selectedTrack] : []),
    [selectedTrack],
  );
  const scoreOptions = useMemo(
    () => ({ staffMode, displayQuantize, keyFifths: null, fileTickScale, arrangeTranspose, graphics, typography }),
    [staffMode, displayQuantize, fileTickScale, arrangeTranspose, graphics, typography],
  );
  // A repeated drum part can have thousands of SVG elements. Paint the
  // selection first when browsing, then engrave one consistent snapshot.
  // Never defer live pattern changes, the cursor, or the playback engine.
  const score = useMemo(() => ({
    tracks: scoreTracks, options: scoreOptions, signatures, totalTicks,
    ticksPerMeasure, trackMetaBySlot, theme: scoreTheme,
  }), [scoreTracks, scoreOptions, signatures, totalTicks, ticksPerMeasure, trackMetaBySlot, scoreTheme]);
  const deferred = useDeferredValue(isPlaying || viewMode !== "score" ? null : score);
  const visibleScore = !isPlaying && deferred?.tracks.length ? deferred : score;
  const updating = visibleScore !== score;
  const matrixTicks = Math.max(1, totalTicks || ticksPerMeasure || 768);
  const cursorTick = Math.max(0, Math.min(matrixTicks, currentTick));

  // Matrix canvas notes (only computed when Matrix tab is active)
  const { notes, minNote, maxNote } = useMemo(() => {
    if (viewMode !== "matrix") {
      return { notes: [] as ParsedNote[], minNote: 48, maxNote: 84 };
    }
    const result: ParsedNote[] = [];
    let min = 127;
    let max = 0;

    tracks.forEach((track, trackIdx) => {
      const raw = extractRawNotes(
        track,
        track.trackIndex,
        totalTicks,
        fileTickScale,
        arrangeTranspose,
        trackMetaBySlot?.[track.trackIndex],
      );
      for (const n of raw) {
        if (n.pitch < min) min = n.pitch;
        if (n.pitch > max) max = n.pitch;
        result.push({
          note: n.pitch,
          startTick: n.start,
          endTick: Math.max(n.end, n.start + 24),
          velocity: n.velocity,
          trackIndex: trackIdx,
        });
      }
    });

    if (min > max) {
      min = 48;
      max = 84;
    } else {
      min = Math.max(0, min - 3);
      max = Math.min(127, max + 3);
    }
    return { notes: result, minNote: min, maxNote: max };
  }, [tracks, totalTicks, fileTickScale, arrangeTranspose, viewMode, trackMetaBySlot]);

  const drawMatrix = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= PADDING_X * 2 || height <= PADDING_Y * 2) return;

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, width, height);

    const drawWidth = width - PADDING_X * 2;
    const drawHeight = height - PADDING_Y * 2;
    const tickToX = (t: number) => PADDING_X + (t / matrixTicks) * drawWidth;
    const noteRange = Math.max(12, maxNote - minNote);
    const noteToY = (n: number) =>
      PADDING_Y + (1 - (n - minNote) / noteRange) * drawHeight;

    // Skip sub-pixel barlines on long arrangements and realign on meter changes.
    const meters = signatures?.length
      ? signatures
      : [{ tick: 0, bar: 0, barTicks: ticksPerMeasure }];
    let nextLabelX = 0;
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.strokeStyle = colors.grid;
    ctx.fillStyle = colors.label;
    for (const [index, meter] of meters.entries()) {
      const end = Math.min(matrixTicks, meters[index + 1]?.tick ?? matrixTicks);
      const barTicks = Math.max(1, meter.barTicks || 768);
      const step = Math.max(1, Math.ceil((matrixTicks * 6) / (drawWidth * barTicks)));
      for (let bar = 0; meter.tick + bar * barTicks < end; bar += step) {
        const x = Math.round(tickToX(meter.tick + bar * barTicks)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, PADDING_Y);
        ctx.lineTo(x, height - PADDING_Y);
        ctx.stroke();
        if (x >= nextLabelX && x + 20 < width) {
          ctx.fillText(String(meter.bar + bar + 1), x + 2, 10);
          nextLabelX = x + 40;
        }
      }
    }

    const noteH = Math.max(2, Math.min(5, drawHeight / noteRange));
    for (const n of notes) {
      if (n.trackIndex === selectedTrackIndex) continue;
      const x = tickToX(n.startTick);
      const w = Math.max(2, tickToX(n.endTick) - x);
      const y = noteToY(n.note) - noteH / 2;
      ctx.fillStyle = colors.otherTrack;
      ctx.fillRect(x, y, w, noteH);
    }
    for (const n of notes) {
      if (n.trackIndex !== selectedTrackIndex) continue;
      const x = tickToX(n.startTick);
      const w = Math.max(3, tickToX(n.endTick) - x);
      const y = noteToY(n.note) - noteH / 2;
      ctx.globalAlpha = 0.7 + (n.velocity / 127) * 0.3;
      ctx.fillStyle = colors.active;
      ctx.fillRect(x, y, w, noteH + 1);
    }

    ctx.restore();
  }, [
    colors,
    notes,
    minNote,
    maxNote,
    matrixTicks,
    signatures,
    ticksPerMeasure,
    selectedTrackIndex,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (viewMode !== "matrix" || !container) return;
    const observer = new ResizeObserver(drawMatrix);
    observer.observe(container);
    return () => observer.disconnect();
  }, [drawMatrix, viewMode]);

  const handleMatrixClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const drawWidth = Math.max(1, rect.width - PADDING_X * 2);
    const fraction = Math.max(0, Math.min(1, (clickX - PADDING_X) / drawWidth));
    onSeek(Math.floor(fraction * matrixTicks));
  };

  const handleMatrixKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    const meter = signatureAtTick(signatures, cursorTick);
    const bar = signatures?.length ? meter.barTicks : ticksPerMeasure || 768;
    const beat = signatures?.length ? bar / Math.max(1, meter.numerator) : ticksPerBeat || 192;
    let next: number;
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowDown":
        next = cursorTick - (e.shiftKey ? bar : beat);
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = cursorTick + (e.shiftKey ? bar : beat);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = matrixTicks;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    onSeek(Math.max(0, Math.min(matrixTicks, Math.round(next))));
  };

  return (
    <div className="flex flex-col font-mono" id="docked-score-panel">
      {/* Compact Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <SegmentedControl
            ariaLabel="Bottom panel view"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "score", label: "Score", id: "tab-docked-score" },
              { value: "matrix", label: "Matrix", id: "tab-docked-matrix" },
            ]}
          />

          <span className="score-track-label truncate font-bold text-notator-cyan">
            {selectedTrack
              ? `T${selectedTrack.trackIndex + 1}: ${selectedTrack.name || `Track ${selectedTrack.trackIndex + 1}`}`
              : `T${selectedTrackSlot + 1}: Empty in this pattern`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {viewMode === "matrix" && onSeek && (
            <span className="hidden text-notator-text-muted sm:inline">
              Tap or click to seek · ← → beat · Shift + ← → bar
            </span>
          )}
          {viewMode === "score" && (
            <>
              <select
                value={staffMode}
                onChange={(e) => setStaffMode(e.target.value as StaffMode)}
                className="notator-piano-roll-select"
                aria-label="Docked score staff mode"
              >
                <option value="auto">Auto Staff</option>
                <option value="grand">Grand</option>
                <option value="treble">Treble</option>
                <option value="bass">Bass</option>
                <option value="drums">Drums</option>
              </select>
              <select
                value={displayQuantize}
                onChange={(e) => setDisplayQuantize(Number(e.target.value))}
                className="notator-piano-roll-select"
                aria-label="Docked score quantize"
              >
                <option value={0}>Track format</option>
                <option value={192}>1/4</option>
                <option value={128}>1/6</option>
                <option value={96}>1/8</option>
                <option value={64}>1/12</option>
                <option value={48}>1/16</option>
                <option value={32}>1/24</option>
                <option value={24}>1/32</option>
                <option value={16}>1/48</option>
                <option value={12}>1/64</option>
                <option value={8}>1/96</option>
              </select>
              <span className="hidden shrink-0 sm:inline-flex">
                <select
                  value={scoreTheme}
                  onChange={(e) => setScoreTheme(e.target.value as ScoreTheme)}
                  className="notator-piano-roll-select"
                  aria-label="Docked score theme"
                >
                  <option value="auto">Match app</option>
                  <option value="blueprint">Blue</option>
                  <option value="atari">Atari B/W</option>
                  <option value="paper">Paper</option>
                </select>
              </span>
            </>
          )}
          {onOpenFullScore && (
            <button
              type="button"
              onClick={onOpenFullScore}
              aria-label="Full Score"
              title="Open full score"
              className="notator-btn inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border-notator-accent bg-notator-accent/15 px-2 py-0.5 text-[10px] text-notator-text hover:bg-notator-highlight hover:text-white"
              id="btn-expand-full-score"
            >
              <Maximize2 size={13} aria-hidden />
              <span>Full Score</span>
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {viewMode === "score" && !selectedTrack ? (
        <div className="grid h-[142px] place-items-center px-4 text-center font-sans text-sm text-notator-text-dim">
          Track {selectedTrackSlot + 1} will appear here when it returns.
        </div>
      ) : viewMode === "score" ? (
        <div aria-busy={updating} inert={updating}>
          <ScoreView
            {...visibleScore}
            currentTick={currentTick}
            isPlaying={isPlaying}
            zoom={0.95}
            compact
            onSeek={onSeek}
            onAuditionNote={onAuditionNote}
          />
        </div>
      ) : (
        <div
          ref={containerRef}
          className="relative w-full overflow-hidden"
          style={{ height: MATRIX_HEIGHT }}
        >
          <canvas
            ref={canvasRef}
            onClick={handleMatrixClick}
            onKeyDown={handleMatrixKey}
            role={onSeek ? "slider" : "img"}
            aria-label="Pattern position in matrix"
            aria-valuemin={onSeek ? 0 : undefined}
            aria-valuemax={onSeek ? matrixTicks : undefined}
            aria-valuenow={onSeek ? cursorTick : undefined}
            aria-valuetext={onSeek ? formatNotatorPos(cursorTick, signatures, fileTickScale).compact : undefined}
            tabIndex={onSeek ? 0 : undefined}
            className="block h-full w-full cursor-crosshair focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-notator-cyan"
            id="notation-timeline-canvas"
          />
          {/* Move only the cursor at playback rate, keeping the note canvas intact. */}
          <div aria-hidden className="pointer-events-none absolute inset-y-0" style={{ insetInline: PADDING_X }}>
            <div className="h-full border-l-2 border-notator-red" style={{ transform: `translateX(${(cursorTick / matrixTicks) * 100}%)` }} />
          </div>
        </div>
      )}
    </div>
  );
}
