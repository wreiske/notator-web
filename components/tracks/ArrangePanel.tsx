"use client";

import { memo, useState, useMemo } from "react";
import { Pencil, Printer, X } from "lucide-react";
import { useRowCatch } from "./useRowCatch";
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
  lastLocatorTick,
} from "@/lib/notator/format";
import { chains, launchIndex } from "@/lib/notator/arrangement";
import { formatTicksAsMs } from "@/lib/notator/mouse-ux";
import { ContextMenu } from "./ContextMenu";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

interface ArrangePanelProps {
  arrangement: ArrangementEntry[];
  rawEntries: ArrangeEntryEdit[];
  selectedChain?: number;
  onSelectChain?: (chain: number) => void;
  onOpenGroups?: () => void;
  monitorMutes?: boolean;
  patterns: Pattern[];
  signatures?: SignatureChange[];
  ticksPerMeasure: number;
  fileTickScale?: number;
  lengthTimeDisplay?: boolean;
  bpm?: number;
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
  onOpenArrangementEditor: (row?: number, chain?: number) => void;
  onUpdateRowMuteMask: (entryIndex: number, muteMask: number) => void;
  onUpdateRowMuteMaskHi?: (entryIndex: number, muteMaskHi: number) => void;
  onUpdateRowParams: (
    entryIndex: number,
    patch: { transpose?: number; upbeatTicks?: number },
  ) => void;
  onDuplicateRow: (rowIndex: number) => void;
  onInsertRow: (afterRowIndex: number) => void;
  onDeleteRow: (rowIndex: number) => void;
  onReorderRow: (fromIndex: number, toIndex: number) => void;
  onOpenArrToPatt: () => void;
  onCloseSong: () => void;
}

// Keep the live position readout independent of both potentially long tables.
export function ArrangePanel({ patternTick, fileTickScale = 1, ...props }: ArrangePanelProps) {
  const pos = formatNotatorPos(patternTick, props.signatures, fileTickScale);
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto font-mono text-[11px] select-none">
      <ArrangeWorkspace {...props} fileTickScale={fileTickScale} />
      <div className="flex items-center gap-2 bg-notator-bg px-2 pt-1 pb-2">
        <span className="w-16 text-[10px] font-bold uppercase tracking-wide text-notator-text-muted">
          Position
        </span>
        <output
          aria-label="Pattern position"
          aria-live="off"
          className="notator-lcd flex-1 rounded px-1 py-0.5 text-center text-xs font-bold whitespace-pre text-notator-cyan"
          title="Pattern position in bars, beats, sixteenths and ticks"
          id="pattern-position-display"
        >
          {pos.formatted}
        </output>
      </div>
    </div>
  );
}

const ArrangeWorkspace = memo(function ArrangeWorkspace({
  arrangement,
  rawEntries,
  selectedChain,
  onSelectChain,
  onOpenGroups,
  monitorMutes,
  fileTickScale = 1,
  lengthTimeDisplay = false,
  bpm = 120,
  patterns,
  signatures,
  ticksPerMeasure,
  arrangeMode,
  currentArrangementIndex,
  activePatternIndex,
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
}: Omit<ArrangePanelProps, "patternTick">) {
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

  const { listRef, activeRowRef } = useRowCatch(
    catchEnabled && viewTab === "arrange" ? currentArrangementIndex : -1,
  );

  // A playback row can also contain patterns continuing from earlier bars.
  const [localChain, setLocalChain] = useState<number>();
  const chain = onSelectChain ? selectedChain : localChain;
  const setChain = onSelectChain ?? setLocalChain;
  const selectedRow = arrangement[currentArrangementIndex];
  const entryIndex = launchIndex(rawEntries, selectedRow, chain);
  const entry = rawEntries[entryIndex];
  const monitor = monitorMutes ? selectedRow?.chains?.find(c => c.chain === entry?.chain) : undefined;
  const currentMuteMask = monitor?.muteMask ?? entry?.muteMask ?? 0;
  const currentMuteMaskHi = entry?.muteMaskHi ?? 0;
  const currentTranspose = entry?.transpose ?? 0;
  const currentUpbeat = entry?.upbeatTicks ?? 0;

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

  const effectivePatLen =
    patternLengthOverride !== null ? patternLengthOverride : patternLengthTicks;
  const barTicks =
    signatureAtTick(signatures, 0).barTicks || ticksPerMeasure || 768;
  const displayedBars = effectivePatLen <= 0 ? "0" : String(effectivePatLen / barTicks);

  const commitPatternLength = () => {
    setEditingLen(false);
    const trimmed = lenDraft.trim().toLowerCase();
    if (trimmed === displayedBars) return;
    if (!trimmed || trimmed === "auto") {
      onSetPatternLength(null);
      return;
    }
    if (trimmed === "0" || trimmed === "no limit" || trimmed === "inf") {
      onSetPatternLength(0);
      return;
    }
    const bars = Number(trimmed);
    const ticks = Math.round(bars * barTicks);
    if (Number.isSafeInteger(ticks) && ticks > 0) {
      onSetPatternLength(ticks);
    }
  };

  const handlePrintArrangeList = () => {
    const lines = [
      "NOTATOR SL 3.21 — ARRANGE LIST",
      "Bar     | Pat | Chain A   | Chain B   | Chain C   | Chain D   | Name",
      "--------+-----+-----------+-----------+-----------+-----------+---------",
      ...arrangement.map((row) => {
        const bar = String(row.bar).padStart(7);
        const pat = String(row.patternIndex).padStart(3);
        const cols = (["a", "b", "c", "d"] as const)
          .map((c) => String(row.columns[c] || "-").padEnd(9))
          .join(" | ");
        return `${bar} | ${pat} | ${cols} | ${row.name || ""}`;
      }),
    ];
    const text = lines.join("\n");
    const win = typeof window !== "undefined" ? window.open("", "_blank", "width=760,height=620") : null;
    if (win) {
      const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      win.document.write(
        `<!doctype html><html><head><title>Arrange List</title><style>body{font-family:ui-monospace,monospace;padding:24px;color:#111}pre{font-size:12px;line-height:1.5}</style></head><body><pre>${esc}</pre></body></html>`,
      );
      win.document.close();
      win.focus();
      win.print();
      return;
    }
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ARRANGE_LIST.TXT";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      {/* Header: Mode switcher & Quick tools */}
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-notator-border bg-notator-surface px-1 py-1">
        <SegmentedControl
          ariaLabel="Arrange or Pattern view"
          className="[&_button]:px-1"
          value={viewTab}
          onChange={setViewTab}
          options={[
            { value: "arrange", label: "Arrange", id: "tab-arrange-list" },
            { value: "patterns", label: "Patterns", id: "tab-pattern-list" },
          ]}
        />

        <div className="flex items-center gap-0.5">
          {viewTab === "arrange" && (
            <>
              <button
                type="button"
                onClick={() => onInsertRow(currentArrangementIndex)}
                className="size-6 rounded border border-notator-border bg-notator-bg text-sm font-bold text-notator-cyan hover:border-notator-accent"
                aria-label="Insert arrangement row"
                title="Insert Arrange row"
                id="btn-insert-arrange-row"
              >
                +
              </button>
              <button
                type="button"
                onClick={handlePrintArrangeList}
                disabled={arrangement.length === 0}
                className="size-6 rounded border border-notator-border bg-notator-bg text-sm text-notator-text-muted hover:border-notator-accent hover:text-notator-text disabled:opacity-40"
                aria-label="Print Arrange List"
                title="Print Arrange List A"
                id="btn-print-arrange-list"
              >
                <Printer className="mx-auto" size={13} aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => onOpenArrangementEditor(currentArrangementIndex, chain)}
                className="size-6 rounded border border-notator-border bg-notator-bg text-sm text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
                aria-label="Edit arrangement"
                title="Graphic Arrange (K)"
                id="btn-open-arrange-editor"
              >
                <Pencil className="mx-auto" size={13} aria-hidden />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onCloseSong}
            className="size-6 rounded text-xs text-notator-text-muted hover:bg-notator-red/10 hover:text-notator-red"
            aria-label="Close song"
            title="Close song and load another"
            id="load-another-btn"
          >
            <X className="mx-auto" size={16} aria-hidden />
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
        <div ref={listRef} className="arrange-list min-h-24 flex-1 overflow-y-auto overscroll-contain">
          {arrangement.length > 0 ? (
            <table aria-label="Arrangement" className="w-full table-fixed border-collapse font-mono text-xs">
              <thead className="sticky top-0 z-10 bg-notator-surface-active text-[10px] font-bold uppercase tracking-wide text-notator-text">
                <tr className="border-b border-notator-border">
                  <th className="w-8 py-1 text-right">Bar</th>
                  <th className="px-1.5 py-1 text-left">Arrange</th>
                  <th className="w-4 py-1 text-center">a</th>
                  <th className="w-4 py-1 text-center">b</th>
                  <th className="w-4 py-1 text-center">c</th>
                  <th className="w-4 py-1 text-center">d</th>
                  <th className="w-6 py-1 text-center" aria-label="Row menu" />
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
                      aria-current={isCurrent ? "step" : undefined}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setRowMenu({
                          x: e.clientX,
                          y: e.clientY,
                          rowIndex: idx,
                        });
                      }}
                      className={`group h-7 cursor-pointer pointer-coarse:h-10 ${
                        dragIndex === idx ? "notator-dragging" : ""
                      } ${dropIndex === idx ? "notator-drop-target" : ""} ${
                        isCurrent
                          ? "bg-notator-highlight text-white [&_td]:text-white"
                          : isSamePat
                            ? "bg-notator-surface text-notator-cyan hover:bg-notator-surface-hover"
                            : "text-notator-text hover:bg-notator-surface-hover"
                      }`}
                      id={`arrange-row-${idx}`}
                    >
                      <td className="text-right tabular-nums text-notator-text-muted">
                        {entry.bar}
                      </td>
                      <td className="px-1.5 font-bold">
                        <button
                          type="button"
                          className="block min-h-6 w-full truncate text-left hover:underline"
                          aria-label={`Jump to bar ${entry.bar}, ${entry.name || "pattern " + entry.patternIndex}`}
                          title={`Bar ${entry.bar} · ${entry.name || "Pattern " + entry.patternIndex}`}
                        >
                          {entry.name || (entry.patternIndex ? `P${entry.patternIndex}` : "Stop")}
                        </button>
                      </td>
                      {(["a", "b", "c", "d"] as const).map((chain) => (
                        <td key={chain} className="border-l border-dotted border-notator-border text-center text-[11px] tabular-nums text-notator-text-muted">
                          {entry.columns[chain] || ""}
                        </td>
                      ))}
                      <td className="text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            setRowMenu({ x: r.right, y: r.bottom, rowIndex: idx });
                          }}
                          className="row-actions size-6 rounded text-sm hover:bg-notator-surface-active hover:text-notator-text"
                          aria-haspopup="menu"
                          aria-expanded={rowMenu?.rowIndex === idx}
                          aria-label={`Actions for Arrange bar ${entry.bar}`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-[10px] text-notator-text-muted">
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
        <div className="flex min-h-32 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-notator-border/40 px-2 py-1 text-[10px] text-notator-text-muted">
            <span>Active: P{activePatternIndex}</span>
            <button
              type="button"
              onClick={() => setShowAllPatterns((v) => !v)}
              className="min-h-6 text-notator-cyan hover:underline"
              id="btn-toggle-all-patterns"
            >
              {showAllPatterns ? "Used Only" : `All (${patterns.length})`}
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            <table className="w-full table-fixed border-collapse font-mono text-xs" aria-label="Patterns">
              <thead className="sticky top-0 bg-notator-surface-active text-[10px] font-bold uppercase tracking-wide text-notator-text">
                <tr className="border-b border-notator-border">
                  <th className="w-8 px-2 py-1 text-right">#</th>
                  <th className="px-2 py-1 text-left">Pattern</th>
                  <th className="w-10 px-2 py-1 text-right" aria-label="Tracks">Trk</th>
                  <th className="w-7" aria-label="Rename" />
                </tr>
              </thead>
              <tbody className="divide-y divide-notator-border/20">
                {visiblePatterns.map((pat) => {
                  const isActive = pat.index === activePatternIndex;
                  const isRenaming = renamingPat === pat.index;
                  const rename = () => {
                    if (isRenaming) return;
                    setRenamingPat(pat.index);
                    setPatNameDraft(pat.name || "");
                  };
                  return (
                    <tr
                      key={pat.index}
                      onClick={() => onSelectPattern(pat.index)}
                      onDoubleClick={rename}
                      aria-current={isActive ? "true" : undefined}
                      className={`group h-7 cursor-pointer pointer-coarse:h-10 ${
                        isActive
                          ? "bg-notator-highlight text-white [&_td]:text-white"
                          : "text-notator-text hover:bg-notator-surface-hover"
                      }`}
                      id={`pattern-row-${pat.index}`}
                    >
                      <td className="px-2 py-1 text-right tabular-nums text-notator-text-muted">
                        {pat.index}
                      </td>
                      <td className="px-2 font-bold">
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            aria-label={`Rename pattern ${pat.index}`}
                            maxLength={8}
                            value={patNameDraft}
                            onChange={(e) =>
                              setPatNameDraft(e.target.value.slice(0, 8))
                            }
                            onBlur={() => {
                              setRenamingPat(null);
                              if (patNameDraft.trim() && patNameDraft.trim() !== pat.name) {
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
                          <button
                            type="button"
                            className="block min-h-6 w-full truncate text-left hover:underline"
                            aria-label={`Select pattern ${pat.index}, ${pat.name}`}
                          >
                            {pat.name || `Pattern ${pat.index}`}
                          </button>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums text-notator-text-muted">
                        {pat.tracks.length || ""}
                      </td>
                      <td>
                        <button
                          type="button"
                          aria-label={`Rename pattern ${pat.index}`}
                          className="size-6 rounded opacity-60 hover:bg-notator-surface-active hover:text-notator-text group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            rename();
                          }}
                        >
                          <Pencil className="mx-auto" size={13} aria-hidden />
                        </button>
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
      {selectedRow && entry && viewTab === "arrange" && (
        <div className="border-t border-notator-border bg-notator-surface/60 px-2 py-1.5 text-[10px]">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-bold uppercase tracking-wider text-notator-text-muted">
              {onOpenGroups ? (
                <button type="button" onClick={onOpenGroups} aria-label={`Groups · ${chains[entry.chain]} · Open mute groups`}
                  className="h-6 rounded text-notator-cyan hover:underline" title="Open mute groups">
                  Groups · {chains[entry.chain]}
                </button>
              ) : <>Mute · {chains[entry.chain]}</>}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={catchEnabled}
                onClick={() => setCatchEnabled((v) => !v)}
                className={`h-6 rounded border px-1.5 text-[10px] font-bold ${
                  catchEnabled
                    ? "border-notator-accent bg-notator-highlight text-white"
                    : "border-notator-border text-notator-text-muted"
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
                className="size-6 rounded border border-notator-border bg-notator-bg text-sm text-notator-text-muted hover:text-notator-text disabled:opacity-30"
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
                className="size-6 rounded border border-notator-border bg-notator-bg text-sm text-notator-text-muted hover:text-notator-text disabled:opacity-30"
                aria-label="Next Arrange row"
              >
                ↓
              </button>
            </div>
          </div>

          {selectedRow.chains.length > 1 && (
            <div className="mb-1.5 flex gap-1">
              {selectedRow.chains.map((c) => (
                <button key={c.chain} type="button"
                  aria-label={`Edit chain ${chains[c.chain]} pattern ${c.pattern}`}
                  aria-pressed={entry.chain === c.chain}
                  onClick={() => setChain(c.chain)}
                  className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg py-1 text-notator-text-muted aria-pressed:border-notator-accent aria-pressed:text-notator-accent">
                  {chains[c.chain]} {c.pattern}
                </button>
              ))}
            </div>
          )}
          <div className="mb-1.5 grid grid-cols-8 gap-0.5">
            {Array.from({ length: tracks32Enabled && onUpdateRowMuteMaskHi ? 32 : 16 }, (_, i) => {
              const mask = i < 16 ? currentMuteMask : currentMuteMaskHi;
              const update = i < 16 ? onUpdateRowMuteMask : onUpdateRowMuteMaskHi;
              const bit = 1 << (i % 16);
              const muted = (mask & bit) !== 0;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={monitorMutes}
                  aria-pressed={muted}
                  aria-label={`Mute track ${i + 1} at bar ${selectedRow.bar}`}
                  onClick={() => update?.(entryIndex, mask ^ bit)}
                  className={`h-6 rounded-sm border text-center text-[11px] font-bold tabular-nums pointer-coarse:h-8 ${
                    muted
                      ? "border-notator-red bg-notator-red text-notator-bg"
                      : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
                  }`}
                  title={`Track ${i + 1} · ${muted ? "Muted in this row" : "Active in this row"}`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>

          {/* Key by row so a draft cannot spill into the next playing row. */}
          <div key={`${entryIndex}:${currentArrangementIndex}`} className="grid grid-cols-2 gap-1">
            <RowParameter
              label="Upbeat"
              title="Upbeat (+) or cut (−) in ticks"
              value={currentUpbeat}
              min={-lastLocatorTick(fileTickScale)}
              max={7680 / fileTickScale}
              step={1 / fileTickScale}
              onCommit={(upbeatTicks) => onUpdateRowParams(entryIndex, { upbeatTicks })}
            />
            <RowParameter
              label="Transp"
              title="Transpose in semitones"
              value={currentTranspose}
              min={-63}
              max={64}
              onCommit={(transpose) => onUpdateRowParams(entryIndex, { transpose })}
            />
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-notator-border-bright bg-notator-bg px-2 pt-2">
        <div className="flex w-16 items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wide text-notator-text-muted">
            Length
          </span>
          {patternLengthOverride !== null && (
            <button
              type="button"
              onClick={() => onSetPatternLength(null)}
              className="size-6 text-sm text-notator-cyan hover:underline"
              aria-label="Reset pattern length to auto"
              title="Reset to automatic pattern length"
            >
              ↺
            </button>
          )}
        </div>
        {editingLen ? (
          <input
            type="text"
            autoFocus
            value={lenDraft}
            aria-label="Pattern length in bars, 0 for no limit"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setLenDraft(e.target.value)}
            onBlur={commitPatternLength}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setEditingLen(false);
              e.stopPropagation();
            }}
            placeholder="Bars or auto"
            className="min-w-0 flex-1 rounded border border-notator-accent bg-notator-panel px-1 py-0.5 text-center text-xs font-bold text-notator-text"
            id="pattern-length-input"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setLenDraft(displayedBars);
              setEditingLen(true);
            }}
            className="notator-lcd flex-1 rounded px-1 py-0.5 text-center text-xs font-bold text-notator-text hover:border-notator-accent"
            title="Edit pattern length in bars (0 = no limit, auto = original length)"
            aria-label={`Pattern length ${formatPatternLength(effectivePatLen, signatures)}. Edit length in bars`}
            id="pattern-length-display"
          >
            {lengthTimeDisplay && effectivePatLen > 0
              ? `${formatPatternLength(effectivePatLen, signatures)} (${formatTicksAsMs(effectivePatLen * fileTickScale, bpm, fileTickScale > 1)})`
              : formatPatternLength(effectivePatLen, signatures)}
          </button>
        )}
      </div>

      {/* Right-click context menu for Arrange rows */}
      {rowMenu && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          label="Arrange row actions"
          onClose={() => setRowMenu(null)}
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
              onOpenArrangementEditor(rowMenu.rowIndex, chain);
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
        </ContextMenu>
      )}
    </>
  );
});

// A document edit reloads playback. Buffer the number while typing, including
// an initial minus sign, then commit one change on blur or Enter.
function RowParameter({
  label,
  title,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: {
  label: string;
  title: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (n: number) => void;
}) {
  return (
    <label title={title} className="flex items-center justify-between gap-1 rounded border border-notator-border bg-notator-bg px-1 py-0.5 focus-within:border-notator-accent">
      <span className="text-[10px] uppercase text-notator-text-muted">{label}</span>
      <input
        key={value}
        type="number"
        aria-label={title}
        defaultValue={value}
        min={min}
        max={max}
        step={step}
        onBlur={(e) => {
          const raw = e.currentTarget.valueAsNumber;
          const next = Number.isFinite(raw) ? Math.max(min, Math.min(max, Math.round(raw / step) * step)) : value;
          e.currentTarget.value = String(next);
          if (next !== value) onCommit(next);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.value = String(value);
          if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-right text-[11px] font-bold tabular-nums text-notator-text [&::-webkit-inner-spin-button]:appearance-none"
      />
    </label>
  );
}
