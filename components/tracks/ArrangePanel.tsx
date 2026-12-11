"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import type {
  ArrangeEntryEdit,
  ArrangementEntry,
  Pattern,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  formatNotatorPos,
  formatPatternLength,
  signatureAtTick,
} from "@/lib/notator/format";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

interface ArrangePanelProps {
  arrangement: ArrangementEntry[];
  rawEntries: ArrangeEntryEdit[];
  patterns: Pattern[];
  signatures?: SignatureChange[];
  ticksPerMeasure: number;
  fileTickScale?: number;
  arrangeMode: boolean;
  currentArrangementIndex: number;
  activePatternIndex: number;
  /** Live tick inside active lead pattern */
  patternTick: number;
  /** Active pattern length in ticks (0 = no limit) */
  patternLengthTicks: number;
  /** User override for Pattern LENGTH (null = auto, 0 = no limit, >0 = ticks) */
  patternLengthOverride: number | null;
  /** True when Flags -> 32 Tracks / Pattern is enabled */
  tracks32Enabled?: boolean;
  onToggleArrangeMode: () => void;
  onJumpArrangement: (rowIndex: number) => void;
  onSelectPattern: (patternIndex: number) => void;
  onRenamePattern: (patternIndex: number, name: string) => void;
  onSetPatternLength: (ticks: number | null) => void;
  onOpenArrangementEditor: () => void;
  onUpdateRowMuteMask: (rowIndex: number, muteMask: number) => void;
  onUpdateRowMuteMaskHi?: (rowIndex: number, muteMaskHi: number) => void;
  onUpdateRowParams: (
    rowIndex: number,
    patch: { transpose?: number; upbeatTicks?: number },
  ) => void;
  onDuplicateRow: (rowIndex: number) => void;
  onInsertRow: (afterRowIndex: number) => void;
  onDeleteRow: (rowIndex: number) => void;
  onReorderRow: (fromIndex: number, toIndex: number) => void;
  onOpenArrToPatt: () => void;
  onCloseSong: () => void;
}

export function ArrangePanel({
  arrangement,
  rawEntries,
  patterns,
  signatures,
  ticksPerMeasure,
  fileTickScale = 1,
  arrangeMode,
  currentArrangementIndex,
  activePatternIndex,
  patternTick,
  patternLengthTicks,
  patternLengthOverride,
  tracks32Enabled = false,
  onToggleArrangeMode,
  onJumpArrangement,
  onSelectPattern,
  onRenamePattern,
  onSetPatternLength,
  onOpenArrangementEditor,
  onUpdateRowMuteMask,
  onUpdateRowMuteMaskHi,
  onUpdateRowParams,
  onDuplicateRow,
  onInsertRow,
  onDeleteRow,
  onReorderRow,
  onOpenArrToPatt,
  onCloseSong,
}: ArrangePanelProps) {
  const defaultTab: "arrange" | "patterns" =
    arrangeMode && arrangement.length > 0 ? "arrange" : "patterns";
  const [tabOverride, setTabOverride] = useState<{
    modeKey: string;
    tab: "arrange" | "patterns";
  } | null>(null);
  const modeKey = `${arrangeMode}:${arrangement.length > 0}`;
  const viewTab =
    tabOverride && tabOverride.modeKey === modeKey
      ? tabOverride.tab
      : defaultTab;
  const setViewTab = (tab: "arrange" | "patterns") =>
    setTabOverride({ modeKey, tab });
  const [catchEnabled, setCatchEnabled] = useState(true);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [rowMenu, setRowMenu] = useState<{
    x: number;
    y: number;
    rowIndex: number;
  } | null>(null);
  const [editingLen, setEditingLen] = useState(false);
  const [lenDraft, setLenDraft] = useState("");
  const [renamingPat, setRenamingPat] = useState<number | null>(null);
  const [patNameDraft, setPatNameDraft] = useState("");
  const [showAllPatterns, setShowAllPatterns] = useState(false);

  const activeRowRef = useRef<HTMLTableRowElement>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);

  // CATCH: auto-scroll active Arrange row into view
  useEffect(() => {
    if (catchEnabled && viewTab === "arrange") {
      activeRowRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [currentArrangementIndex, catchEnabled, viewTab]);

  // Close Arrange row context menu on outside click or Escape
  useEffect(() => {
    if (!rowMenu) return;
    const onDown = (e: MouseEvent) => {
      if (
        rowMenuRef.current &&
        !rowMenuRef.current.contains(e.target as Node)
      ) {
        setRowMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRowMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [rowMenu]);

  // Selected arrangement entry & its lead chain raw data (for MUTE strip, UP BEAT, TRANSPOSE)
  const selectedRow = arrangement[currentArrangementIndex] ?? null;
  const leadChain = useMemo(() => {
    if (!selectedRow) return null;
    return (
      selectedRow.chains?.find((c) => c.pattern === selectedRow.patternIndex) ??
      selectedRow.chains?.[0] ??
      null
    );
  }, [selectedRow]);

  const rawLeadEntry = useMemo(() => {
    if (!selectedRow || !rawEntries.length) return null;
    return (
      rawEntries.find(
        (e) =>
          e.tick === selectedRow.tickPosition &&
          e.pattern === selectedRow.patternIndex,
      ) ??
      rawEntries.find((e) => e.tick === selectedRow.tickPosition) ??
      null
    );
  }, [selectedRow, rawEntries]);

  const currentMuteMask = rawLeadEntry?.muteMask ?? leadChain?.muteMask ?? 0;
  const currentMuteMaskHi =
    rawLeadEntry?.muteMaskHi ?? leadChain?.muteMaskHi ?? 0;
  const currentTranspose =
    rawLeadEntry?.transpose ?? leadChain?.transpose ?? 0;
  const currentUpbeat = rawLeadEntry?.upbeatTicks ?? 0;

  // Patterns to list (populated + active, or 1..99 when expanded)
  const visiblePatterns = useMemo(() => {
    if (showAllPatterns) return patterns;
    const populated = patterns.filter(
      (p) =>
        p.index === activePatternIndex ||
        p.tracks.length > 0 ||
        (p.name && p.name !== `Pattern ${p.index}`),
    );
    return populated.length > 0 ? populated : patterns.slice(0, 16);
  }, [patterns, showAllPatterns, activePatternIndex]);

  const patPos = formatNotatorPos(patternTick, signatures, fileTickScale);
  const effectivePatLen =
    patternLengthOverride !== null ? patternLengthOverride : patternLengthTicks;
  const barTicks =
    signatureAtTick(signatures, 0).barTicks || ticksPerMeasure || 768;

  const commitPatternLength = () => {
    setEditingLen(false);
    const trimmed = lenDraft.trim().toLowerCase();
    if (!trimmed || trimmed === "auto") {
      onSetPatternLength(null);
      return;
    }
    if (trimmed === "0" || trimmed.startsWith("no") || trimmed === "inf") {
      onSetPatternLength(0);
      return;
    }
    const bars = parseFloat(trimmed);
    if (Number.isFinite(bars) && bars > 0) {
      onSetPatternLength(Math.round(bars * barTicks));
    }
  };

  return (
    <div className="flex h-full flex-col font-mono text-[11px] select-none">
      {/* Header: Mode switcher & Quick tools */}
      <div className="flex items-center justify-between gap-1 border-b border-notator-border bg-notator-surface px-2 py-1">
        <SegmentedControl
          ariaLabel="Arrange or Pattern view"
          value={viewTab}
          onChange={setViewTab}
          options={[
            { value: "arrange", label: "ARRANGE", id: "tab-arrange-list" },
            { value: "patterns", label: "PATTERNS", id: "tab-pattern-list" },
          ]}
        />

        <div className="flex items-center gap-1">
          {viewTab === "arrange" && (
            <>
              <button
                type="button"
                onClick={() => onInsertRow(currentArrangementIndex)}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[9px] font-bold text-notator-accent hover:border-notator-accent"
                title="Insert Arrange row"
                id="btn-insert-arrange-row"
              >
                +
              </button>
              <button
                type="button"
                onClick={onOpenArrangementEditor}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
                title="Open full Arrangement Editor"
                id="btn-open-arrange-editor"
              >
                ✎
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onCloseSong}
            className="rounded px-1 py-0.5 text-[10px] text-notator-text-dim hover:text-notator-red"
            title="Close song and load another"
            id="load-another-btn"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Mode banner when viewing Arrange while ARRANGE -- is off */}
      {viewTab === "arrange" && !arrangeMode && arrangement.length > 0 && (
        <div className="flex items-center justify-between border-b border-notator-amber/30 bg-notator-amber/10 px-2 py-1 text-[9px] text-notator-amber">
          <span>Pattern Mode active</span>
          <button
            type="button"
            onClick={onToggleArrangeMode}
            className="rounded border border-notator-amber/60 px-1.5 py-0.5 font-bold hover:bg-notator-amber/20"
          >
            Turn ARRANGE ON
          </button>
        </div>
      )}

      {/* ─── VIEW 1: ARRANGE TABLE ─── */}
      {viewTab === "arrange" ? (
        <div className="flex-1 overflow-y-auto">
          {arrangement.length > 0 ? (
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead className="sticky top-0 z-10 bg-notator-panel text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
                <tr className="border-b border-notator-border">
                  <th className="w-8 px-1.5 py-1 text-right">Bar</th>
                  <th className="px-1.5 py-1 text-left">Arrange</th>
                  <th className="w-4 py-1 text-center">a</th>
                  <th className="w-4 py-1 text-center">b</th>
                  <th className="w-4 py-1 text-center">c</th>
                  <th className="w-4 py-1 text-center">d</th>
                  <th className="w-5 py-1 text-center" aria-label="Row menu" />
                </tr>
              </thead>
              <tbody className="divide-y divide-notator-border/20">
                {arrangement.map((entry, idx) => {
                  const isCurrent = idx === currentArrangementIndex;
                  const isSamePat = entry.patternIndex === activePatternIndex;
                  return (
                    <tr
                      key={`${idx}-${entry.bar}-${entry.patternIndex}`}
                      ref={isCurrent ? activeRowRef : undefined}
                      draggable
                      onDragStart={(e) => {
                        setDragIndex(idx);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(idx));
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null && dragIndex !== idx) {
                          setDropIndex(idx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dropIndex === idx) setDropIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null && dragIndex !== idx) {
                          onReorderRow(dragIndex, idx);
                        }
                        setDragIndex(null);
                        setDropIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDropIndex(null);
                      }}
                      onClick={() => onJumpArrangement(idx)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onJumpArrangement(idx);
                        setRowMenu({
                          x: e.clientX,
                          y: e.clientY,
                          rowIndex: idx,
                        });
                      }}
                      className={`group cursor-pointer transition-colors ${
                        dragIndex === idx ? "notator-dragging" : ""
                      } ${dropIndex === idx ? "notator-drop-target" : ""} ${
                        isCurrent
                          ? "bg-notator-highlight text-white"
                          : isSamePat
                            ? "bg-notator-surface-active text-notator-accent"
                            : "text-notator-text hover:bg-notator-surface-hover"
                      }`}
                      id={`arrange-row-${idx}`}
                    >
                      <td className="px-1.5 py-1 text-right tabular-nums text-notator-text-muted">
                        {entry.bar}
                      </td>
                      <td className="max-w-[100px] truncate px-1.5 py-1 font-bold">
                        {entry.name}
                      </td>
                      <td className="py-1 text-center text-[10px] tabular-nums opacity-80">
                        {entry.columns.a || ""}
                      </td>
                      <td className="py-1 text-center text-[10px] tabular-nums opacity-80">
                        {entry.columns.b || ""}
                      </td>
                      <td className="py-1 text-center text-[10px] tabular-nums opacity-80">
                        {entry.columns.c || ""}
                      </td>
                      <td className="py-1 text-center text-[10px] tabular-nums opacity-80">
                        {entry.columns.d || ""}
                      </td>
                      <td className="py-1 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            onJumpArrangement(idx);
                            setRowMenu({ x: r.right, y: r.bottom, rowIndex: idx });
                          }}
                          className="px-0.5 text-[10px] opacity-40 hover:opacity-100"
                          aria-label={`Actions for Arrange bar ${entry.bar}`}
                        >
                          ⋮
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-[10px] text-notator-text-dim">
              <p>No arrangement entries yet.</p>
              <button
                type="button"
                onClick={() => onInsertRow(-1)}
                className="notator-btn rounded border-notator-accent bg-notator-accent/15 px-3 py-1 text-[10px] text-notator-accent"
              >
                + Add Pattern {activePatternIndex} at Bar 1
              </button>
            </div>
          )}
        </div>
      ) : (
        /* ─── VIEW 2: PATTERN SWITCHER (Pattern Mode) ─── */
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-notator-border/40 px-2 py-1 text-[9px] text-notator-text-dim">
            <span>Active: P{activePatternIndex}</span>
            <button
              type="button"
              onClick={() => setShowAllPatterns((v) => !v)}
              className="text-notator-accent hover:underline"
              id="btn-toggle-all-patterns"
            >
              {showAllPatterns ? "Used Only" : `All (${patterns.length})`}
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead className="sticky top-0 bg-notator-panel text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
                <tr className="border-b border-notator-border">
                  <th className="w-8 px-2 py-1 text-right">#</th>
                  <th className="px-2 py-1 text-left">Pattern</th>
                  <th className="w-10 px-2 py-1 text-right">Trk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-notator-border/20">
                {visiblePatterns.map((pat) => {
                  const isActive = pat.index === activePatternIndex;
                  const isRenaming = renamingPat === pat.index;
                  return (
                    <tr
                      key={pat.index}
                      onClick={() => onSelectPattern(pat.index)}
                      onDoubleClick={() => {
                        setRenamingPat(pat.index);
                        setPatNameDraft(pat.name || "");
                      }}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? "bg-notator-highlight text-white"
                          : "text-notator-text hover:bg-notator-surface-hover"
                      }`}
                      id={`pattern-row-${pat.index}`}
                    >
                      <td className="px-2 py-1 text-right tabular-nums text-notator-text-muted">
                        {pat.index}
                      </td>
                      <td className="px-2 py-1 font-bold">
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            maxLength={8}
                            value={patNameDraft}
                            onChange={(e) =>
                              setPatNameDraft(e.target.value.slice(0, 8))
                            }
                            onBlur={() => {
                              setRenamingPat(null);
                              if (patNameDraft.trim()) {
                                onRenamePattern(pat.index, patNameDraft.trim());
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                (e.target as HTMLInputElement).blur();
                              } else if (e.key === "Escape") {
                                setRenamingPat(null);
                              }
                              e.stopPropagation();
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="w-full rounded border border-notator-accent bg-notator-bg px-1 text-[11px] text-notator-text outline-none"
                          />
                        ) : (
                          <span className="truncate block">
                            {pat.name || `Pattern ${pat.index}`}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums text-notator-text-dim">
                        {pat.tracks.length || ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── ARRANGE ROW MUTE STRIP & QUICK CONTROLS (Notator bottom-left) ─── */}
      {selectedRow && viewTab === "arrange" && (
        <div className="border-t border-notator-border bg-notator-surface/60 px-2 py-1.5 text-[9px]">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-bold uppercase tracking-wider text-notator-text-dim">
              Row Mute (1–16)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={catchEnabled}
                onClick={() => setCatchEnabled((v) => !v)}
                className={`rounded border px-1.5 py-0.5 text-[8px] font-bold ${
                  catchEnabled
                    ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                    : "border-notator-border text-notator-text-dim"
                }`}
                title="CATCH — Auto-scroll to playing Arrange row"
                id="btn-arrange-catch"
              >
                CATCH
              </button>
              <button
                type="button"
                disabled={currentArrangementIndex <= 0}
                onClick={() =>
                  onJumpArrangement(Math.max(0, currentArrangementIndex - 1))
                }
                className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[9px] text-notator-text-muted hover:text-white disabled:opacity-30"
                aria-label="Previous Arrange row"
              >
                ↑
              </button>
              <button
                type="button"
                disabled={currentArrangementIndex >= arrangement.length - 1}
                onClick={() =>
                  onJumpArrangement(
                    Math.min(
                      arrangement.length - 1,
                      currentArrangementIndex + 1,
                    ),
                  )
                }
                className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[9px] text-notator-text-muted hover:text-white disabled:opacity-30"
                aria-label="Next Arrange row"
              >
                ↓
              </button>
            </div>
          </div>

          {/* 16 clickable per-row mute flags */}
          <div className="grid grid-cols-8 gap-0.5 mb-1.5">
            {Array.from({ length: 16 }, (_, t) => {
              const muted = ((currentMuteMask >> t) & 1) !== 0;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={muted}
                  onClick={() =>
                    onUpdateRowMuteMask(
                      currentArrangementIndex,
                      currentMuteMask ^ (1 << t),
                    )
                  }
                  className={`rounded border py-0.5 text-center text-[8px] font-bold tabular-nums transition-colors ${
                    muted
                      ? "border-notator-red bg-notator-red/25 text-notator-red"
                      : "border-notator-border/60 bg-notator-bg text-notator-text-dim hover:border-notator-accent hover:text-notator-text"
                  }`}
                  title={`Track ${t + 1}: ${muted ? "Muted in this Arrange row" : "Active"}`}
                >
                  {t + 1}
                </button>
              );
            })}
          </div>

          {/* Tracks 17–32 mute flags when 32-Track Mode is active */}
          {tracks32Enabled && onUpdateRowMuteMaskHi && (
            <div className="mb-1.5">
              <div className="mb-0.5 text-[8px] font-bold uppercase text-notator-cyan">
                Tracks 17–32 Mute (Upper Bank)
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {Array.from({ length: 16 }, (_, t) => {
                  const muted = ((currentMuteMaskHi >> t) & 1) !== 0;
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={muted}
                      onClick={() =>
                        onUpdateRowMuteMaskHi(
                          currentArrangementIndex,
                          currentMuteMaskHi ^ (1 << t),
                        )
                      }
                      className={`rounded border py-0.5 text-center text-[8px] font-bold tabular-nums transition-colors ${
                        muted
                          ? "border-notator-red bg-notator-red/25 text-notator-red"
                          : "border-notator-border/60 bg-notator-bg text-notator-text-dim hover:border-notator-cyan hover:text-notator-text"
                      }`}
                      title={`Track ${t + 17}: ${muted ? "Muted in this Arrange row" : "Active"}`}
                    >
                      {t + 17}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* UP BEAT- & TRANSPOSE for selected row */}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center justify-between rounded border border-notator-border/60 bg-notator-bg px-1.5 py-0.5">
              <span className="text-[8px] text-notator-text-dim">UPBEAT</span>
              <input
                type="number"
                value={currentUpbeat}
                min={0}
                max={3072}
                step={48}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v) && v >= 0) {
                    onUpdateRowParams(currentArrangementIndex, {
                      upbeatTicks: v,
                    });
                  }
                }}
                onKeyDown={(e) => e.stopPropagation()}
                className="w-11 bg-transparent text-right text-[10px] font-bold tabular-nums text-notator-text outline-none"
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/60 bg-notator-bg px-1.5 py-0.5">
              <span className="text-[8px] text-notator-text-dim">TRANSP</span>
              <input
                type="number"
                value={currentTranspose}
                min={-48}
                max={48}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v)) {
                    onUpdateRowParams(currentArrangementIndex, {
                      transpose: Math.max(-48, Math.min(48, v)),
                    });
                  }
                }}
                onKeyDown={(e) => e.stopPropagation()}
                className="w-10 bg-transparent text-right text-[10px] font-bold tabular-nums text-notator-accent outline-none"
              />
            </label>
          </div>
        </div>
      )}

      {/* ─── AUTHENTIC NOTATOR PATTERN LENGTH & PATTERN POSITION ─── */}
      <div className="border-t-2 border-notator-border-bright bg-notator-bg px-2.5 py-2 text-[10px]">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
            Pattern LENGTH
          </span>
          {patternLengthOverride !== null && (
            <button
              type="button"
              onClick={() => onSetPatternLength(null)}
              className="text-[8px] text-notator-accent hover:underline"
              title="Reset to automatic pattern length"
            >
              AUTO
            </button>
          )}
        </div>
        {editingLen ? (
          <input
            type="text"
            autoFocus
            value={lenDraft}
            onChange={(e) => setLenDraft(e.target.value)}
            onBlur={commitPatternLength}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitPatternLength();
              if (e.key === "Escape") setEditingLen(false);
              e.stopPropagation();
            }}
            placeholder="bars (or 0 = no limit)"
            className="mb-2 w-full rounded border border-notator-accent bg-notator-panel px-1.5 py-0.5 text-center text-xs font-bold text-notator-text outline-none"
            id="pattern-length-input"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setLenDraft(
                effectivePatLen <= 0
                  ? "0"
                  : String(Math.round((effectivePatLen / barTicks) * 100) / 100),
              );
              setEditingLen(true);
            }}
            className="notator-lcd mb-2 w-full rounded px-2 py-0.5 text-center text-xs font-bold text-notator-text hover:border-notator-accent"
            title="Click to edit Pattern LENGTH in bars (0 = no limit)"
            id="pattern-length-display"
          >
            {formatPatternLength(effectivePatLen, signatures)}
          </button>
        )}

        <div className="mb-0.5 text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
          Pattern POSITION
        </div>
        <div
          className="notator-lcd rounded px-2 py-0.5 text-center text-xs font-bold tracking-wider text-notator-accent"
          id="pattern-position-display"
        >
          <span className="whitespace-pre">{patPos.formatted}</span>
        </div>
      </div>

      {/* Right-click context menu for Arrange rows */}
      {rowMenu && (
        <div
          ref={rowMenuRef}
          role="menu"
          className="notator-context-menu"
          style={{
            left: Math.min(
              rowMenu.x,
              (typeof window !== "undefined" ? window.innerWidth : 1200) - 210,
            ),
            top: Math.min(
              rowMenu.y,
              (typeof window !== "undefined" ? window.innerHeight : 800) - 240,
            ),
          }}
        >
          <div className="notator-context-menu-header">
            Arrange Bar {arrangement[rowMenu.rowIndex]?.bar ?? ""}
          </div>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onJumpArrangement(rowMenu.rowIndex);
              setRowMenu(null);
            }}
          >
            Jump to Row
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onOpenArrangementEditor();
              setRowMenu(null);
            }}
          >
            Edit Arrangement…
          </button>
          <div className="notator-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onDuplicateRow(rowMenu.rowIndex);
              setRowMenu(null);
            }}
          >
            Duplicate Row
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onInsertRow(rowMenu.rowIndex);
              setRowMenu(null);
            }}
          >
            Insert Row Below
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onOpenArrToPatt();
              setRowMenu(null);
            }}
          >
            Arrange → Pattern…
          </button>
          <div className="notator-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item text-notator-red"
            onClick={() => {
              onDeleteRow(rowMenu.rowIndex);
              setRowMenu(null);
            }}
          >
            Delete Row
          </button>
        </div>
      )}
    </div>
  );
}
