"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { SignatureChange, Track } from "@/lib/son-parser/types";
import type { StaffMode } from "@/lib/score/engraver";
import { ScoreView, type ScoreTheme } from "@/components/score/ScoreView";

interface NotationTimelineProps {
  tracks: Track[];
  signatures?: SignatureChange[];
  ticksPerMeasure: number;
  ticksPerBeat: number;
  totalTicks: number;
  currentTick: number;
  selectedTrackIndex: number;
  isPlaying: boolean;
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
 * Plus a one-click `⤢ Full Score` button launching the full-screen Score Editor.
 */
export function NotationTimeline({
  tracks,
  signatures,
  ticksPerMeasure,
  ticksPerBeat,
  totalTicks,
  currentTick,
  selectedTrackIndex,
  isPlaying,
  onSeek,
  onAuditionNote,
  onOpenFullScore,
}: NotationTimelineProps) {
  const [viewMode, setViewMode] = useState<"score" | "matrix">("score");
  const [staffMode, setStaffMode] = useState<StaffMode>("auto");
  const [displayQuantize, setDisplayQuantize] = useState<number>(48);
  const [scoreTheme, setScoreTheme] = useState<ScoreTheme>("blueprint");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedTrack = tracks[selectedTrackIndex] ?? tracks[0] ?? null;

  // Matrix canvas notes (only computed when Matrix tab is active)
  const { notes, minNote, maxNote } = useMemo(() => {
    if (viewMode !== "matrix") {
      return { notes: [] as ParsedNote[], minNote: 48, maxNote: 84 };
    }
    const result: ParsedNote[] = [];
    let min = 127;
    let max = 0;

    tracks.forEach((track, trackIdx) => {
      const openNotes = new Map<number, { startTick: number; velocity: number }>();
      for (const event of track.events) {
        if (event.type === "note_on" && event.velocity > 0) {
          openNotes.set(event.note, {
            startTick: event.tick,
            velocity: event.velocity,
          });
          if (event.note < min) min = event.note;
          if (event.note > max) max = event.note;
        } else if (
          event.type === "note_off" ||
          (event.type === "note_on" && event.velocity === 0)
        ) {
          const open = openNotes.get(event.note);
          if (open) {
            result.push({
              note: event.note,
              startTick: open.startTick,
              endTick: Math.max(event.tick, open.startTick + 24),
              velocity: open.velocity,
              trackIndex: trackIdx,
            });
            openNotes.delete(event.note);
          }
        }
      }
      for (const [note, open] of openNotes) {
        result.push({
          note,
          startTick: open.startTick,
          endTick: Math.min(open.startTick + ticksPerBeat, totalTicks),
          velocity: open.velocity,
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
  }, [tracks, ticksPerBeat, totalTicks, viewMode]);

  const drawMatrix = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = MATRIX_HEIGHT;

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = "#060922";
    ctx.fillRect(0, 0, width, height);

    const drawWidth = width - PADDING_X * 2;
    const drawHeight = height - PADDING_Y * 2;
    const safeTotalTicks = Math.max(totalTicks, ticksPerMeasure);

    const tickToX = (t: number) => PADDING_X + (t / safeTotalTicks) * drawWidth;
    const noteRange = Math.max(12, maxNote - minNote);
    const noteToY = (n: number) =>
      PADDING_Y + (1 - (n - minNote) / noteRange) * drawHeight;

    const totalBars = Math.ceil(safeTotalTicks / ticksPerMeasure);
    const labelStep = Math.max(1, Math.ceil(totalBars / 16));
    ctx.font = "9px 'IBM Plex Mono', monospace";
    for (let bar = 0; bar <= totalBars; bar++) {
      const x = tickToX(bar * ticksPerMeasure);
      ctx.strokeStyle = "rgba(68, 102, 204, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, PADDING_Y);
      ctx.lineTo(x, height - PADDING_Y);
      ctx.stroke();

      if (bar < totalBars && bar % labelStep === 0) {
        ctx.fillStyle = "#6678aa";
        ctx.fillText(String(bar + 1), x + 2, 10);
      }
    }

    const noteH = Math.max(2, Math.min(5, drawHeight / noteRange));
    for (const n of notes) {
      if (n.trackIndex === selectedTrackIndex) continue;
      const x = tickToX(n.startTick);
      const w = Math.max(2, tickToX(n.endTick) - x);
      const y = noteToY(n.note) - noteH / 2;
      ctx.fillStyle = "rgba(80, 120, 220, 0.35)";
      ctx.fillRect(x, y, w, noteH);
    }
    for (const n of notes) {
      if (n.trackIndex !== selectedTrackIndex) continue;
      const x = tickToX(n.startTick);
      const w = Math.max(3, tickToX(n.endTick) - x);
      const y = noteToY(n.note) - noteH / 2;
      const alpha = 0.55 + (n.velocity / 127) * 0.45;
      ctx.fillStyle = `rgba(68, 221, 255, ${alpha})`;
      ctx.fillRect(x, y, w, noteH + 1);
    }

    const playX = tickToX(currentTick);
    ctx.strokeStyle = "#ff5566";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();
    ctx.restore();
  }, [
    notes,
    minNote,
    maxNote,
    totalTicks,
    ticksPerMeasure,
    currentTick,
    selectedTrackIndex,
  ]);

  useEffect(() => {
    if (viewMode === "matrix") drawMatrix();
  }, [drawMatrix, viewMode]);

  useEffect(() => {
    if (viewMode !== "matrix") return;
    const onResize = () => drawMatrix();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [drawMatrix, viewMode]);

  const handleMatrixClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const drawWidth = rect.width - PADDING_X * 2;
    const fraction = Math.max(0, Math.min(1, (clickX - PADDING_X) / drawWidth));
    onSeek(Math.floor(fraction * Math.max(totalTicks, ticksPerMeasure)));
  };

  return (
    <div className="flex flex-col font-mono" id="docked-score-panel">
      {/* Compact Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[10px]">
        <div className="flex items-center gap-2">
          {/* Score vs Matrix tabs */}
          <div className="flex rounded border border-notator-border bg-notator-bg p-0.5 text-[9px]">
            <button
              type="button"
              aria-pressed={viewMode === "score"}
              onClick={() => setViewMode("score")}
              className={`rounded px-2 py-0.5 font-bold ${
                viewMode === "score"
                  ? "bg-notator-highlight text-white"
                  : "text-notator-text-dim hover:text-notator-text"
              }`}
              id="tab-docked-score"
            >
              𝄞 Score
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "matrix"}
              onClick={() => setViewMode("matrix")}
              className={`rounded px-2 py-0.5 font-bold ${
                viewMode === "matrix"
                  ? "bg-notator-highlight text-white"
                  : "text-notator-text-dim hover:text-notator-text"
              }`}
              id="tab-docked-matrix"
            >
              ▤ Matrix
            </button>
          </div>

          <span className="truncate text-notator-text-muted">
            {selectedTrack
              ? `T${selectedTrack.trackIndex + 1}: ${selectedTrack.name || `Track ${selectedTrack.trackIndex + 1}`}`
              : "No track"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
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
                <option value={192}>1/4</option>
                <option value={96}>1/8</option>
                <option value={64}>1/12</option>
                <option value={48}>1/16</option>
                <option value={24}>1/32</option>
              </select>
              <select
                value={scoreTheme}
                onChange={(e) => setScoreTheme(e.target.value as ScoreTheme)}
                className="notator-piano-roll-select"
                aria-label="Docked score theme"
              >
                <option value="blueprint">Blue</option>
                <option value="atari">Atari B/W</option>
                <option value="paper">Paper</option>
              </select>
            </>
          )}
          {onOpenFullScore && (
            <button
              type="button"
              onClick={onOpenFullScore}
              className="notator-btn rounded border-notator-accent bg-notator-accent/15 px-2 py-0.5 text-[9px] text-notator-accent hover:bg-notator-accent hover:text-white"
              id="btn-expand-full-score"
            >
              ⤢ Full Score
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {viewMode === "score" ? (
        <ScoreView
          tracks={selectedTrack ? [selectedTrack] : []}
          signatures={signatures}
          totalTicks={totalTicks}
          ticksPerMeasure={ticksPerMeasure}
          currentTick={currentTick}
          isPlaying={isPlaying}
          options={{
            staffMode,
            displayQuantize,
            keyFifths: null,
          }}
          theme={scoreTheme}
          zoom={0.95}
          compact
          onSeek={onSeek}
          onAuditionNote={onAuditionNote}
        />
      ) : (
        <div
          ref={containerRef}
          className="relative w-full"
          style={{ height: MATRIX_HEIGHT }}
        >
          <canvas
            ref={canvasRef}
            onClick={handleMatrixClick}
            className="block h-full w-full cursor-pointer"
            id="notation-timeline-canvas"
          />
        </div>
      )}
    </div>
  );
}
