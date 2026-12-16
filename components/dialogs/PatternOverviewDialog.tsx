"use client";

import { useMemo } from "react";
import type { PatternOverviewEntry } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface PatternOverviewDialogProps {
  open: boolean;
  doc: SonDocument;
  activePatternIndex: number;
  onSelectPattern: (patternIndex: number) => void;
  onClose: () => void;
}

const CHAIN_LETTERS = ["A", "B", "C", "D"] as const;

/**
 * Notator SL 3.21 `Options -> Pattern Overview` (`CR3 0x96`, `SUP16 Tree 24`,
 * `C:0x3acf6`): 5×20 grid of patterns 1..99 showing populated patterns in high
 * contrast (`BLACK: NOT EMPTY`) and Arrange Chain A–D membership badges.
 * Left-click selects & closes; right-click or Shift+click previews without closing.
 */
export function PatternOverviewDialog({
  open,
  doc,
  activePatternIndex,
  onSelectPattern,
  onClose,
}: PatternOverviewDialogProps) {
  const entries = useMemo<PatternOverviewEntry[]>(() => {
    if (!open) return [];
    try {
      return doc.patternOverview();
    } catch {
      return [];
    }
  }, [open, doc]);

  const nonEmptyCount = entries.filter((e) => e.nonEmpty).length;
  const arrangedCount = entries.filter((e) => e.arrangeChains !== 0).length;

  // Classic 5 columns × 20 rows (1–20, 21–40, 41–60, 61–80, 81–99).
  const columns = useMemo(
    () =>
      Array.from({ length: 5 }, (_, c) =>
        entries.slice(c * 20, Math.min(99, (c + 1) * 20)),
      ),
    [entries],
  );

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Pattern Overview (1–99)"
      subtitle="Click a pattern to switch and close. Right-click or Shift-click to inspect without closing."
      widthClass="w-[95vw] max-w-4xl"
      id="pattern-overview-dialog"
      footer={
        <>
          <span className="mr-auto text-[10px] text-notator-text-dim tabular-nums">
            {nonEmptyCount} / 99 populated · {arrangedCount} in Arrange
          </span>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
        {columns.map((col, cIdx) => (
          <div key={cIdx} className="space-y-0.5">
            {col.map((entry) => {
              const isActive = entry.pattern === activePatternIndex;
              return (
                <button
                  key={entry.pattern}
                  type="button"
                  id={`pattern-overview-${entry.pattern}`}
                  onClick={(e) => {
                    onSelectPattern(entry.pattern);
                    if (!e.shiftKey) onClose();
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSelectPattern(entry.pattern);
                  }}
                  className={`flex w-full items-center justify-between gap-1 rounded border px-1.5 py-0.5 text-left font-mono text-[10px] transition-colors ${
                    isActive
                      ? "border-notator-accent ring-1 ring-notator-accent bg-notator-accent text-white font-bold"
                      : entry.nonEmpty
                        ? "border-notator-border-bright bg-notator-text text-notator-bg hover:opacity-90 font-semibold"
                        : "border-notator-border/40 bg-notator-bg/60 text-notator-text-dim hover:border-notator-border hover:text-notator-text"
                  }`}
                  title={`Pattern ${entry.pattern}${entry.name ? ` (${entry.name})` : ""} · ${entry.trackCount} track(s)`}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    <span className="w-4 shrink-0 text-right tabular-nums">
                      {entry.pattern}
                    </span>
                    <span className="truncate">
                      {entry.name || (entry.nonEmpty ? `${entry.trackCount}t` : "—")}
                    </span>
                  </span>
                  {entry.arrangeChains !== 0 && (
                    <span className="flex shrink-0 gap-0.5 text-[8px] font-bold">
                      {CHAIN_LETTERS.map((letter, bit) =>
                        (entry.arrangeChains >> bit) & 1 ? (
                          <span
                            key={letter}
                            className={`rounded px-0.5 ${
                              isActive
                                ? "bg-white/25 text-white"
                                : entry.nonEmpty
                                  ? "bg-notator-bg/25 text-notator-bg"
                                  : "bg-notator-cyan/20 text-notator-cyan"
                            }`}
                          >
                            {letter}
                          </span>
                        ) : null,
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </NativeDialog>
  );
}
