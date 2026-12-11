"use client";

import { useEffect, useRef, useState } from "react";

interface TrackContextMenuProps {
  x: number;
  y: number;
  trackIndex: number;
  trackSlotNum: number;
  trackName: string;
  isMuted: boolean;
  isSoloed: boolean;
  patterns: { index: number; name: string }[];
  activePatternIndex: number;
  hasClipboard: boolean;
  onOpenScore: () => void;
  onEdit: () => void;
  onOpenEventList: () => void;
  onNormalize: () => void;
  onOpenProcessData: () => void;
  onDoubleSpeed: () => void;
  onHalfSpeed: () => void;
  onForceLegato: () => void;
  onExtractOneLine: () => void;
  onExtractAllLines: () => void;
  onLinesToChannels: () => void;
  onExportMidi: () => void;
  onSaveSeq: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMoveToPattern: (patternIndex: number) => void;
  onClose: () => void;
}

/**
 * Accessible right-click context menu for a Notator track (`role="menu"`).
 * Follows Modern Web Guidance `context-menu`: measures actual bounds for
 * viewport clamping, focuses first menuitem on open, supports ArrowUp/ArrowDown/
 * Home/End/Escape, and closes cleanly on outside click.
 */
export function TrackContextMenu({
  x,
  y,
  trackSlotNum,
  trackName,
  isMuted,
  isSoloed,
  patterns,
  activePatternIndex,
  hasClipboard,
  onOpenScore,
  onEdit,
  onOpenEventList,
  onNormalize,
  onOpenProcessData,
  onDoubleSpeed,
  onHalfSpeed,
  onForceLegato,
  onExtractOneLine,
  onExtractAllLines,
  onLinesToChannels,
  onExportMidi,
  onSaveSeq,
  onToggleMute,
  onToggleSolo,
  onCopy,
  onCut,
  onPaste,
  onDelete,
  onDuplicate,
  onMoveToPattern,
  onClose,
}: TrackContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Measure actual rendered size and clamp within viewport
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setPos({
      left: Math.max(8, Math.min(x, vw - rect.width - 8)),
      top: Math.max(8, Math.min(y, vh - rect.height - 8)),
    });
    // Focus first interactive menu item
    const first = el.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    first?.focus();
  }, [x, y]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const el = menuRef.current;
      if (!el) return;
      const items = Array.from(
        el.querySelectorAll<HTMLButtonElement>(
          ':scope > button[role="menuitem"]:not(:disabled)',
        ),
      );
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClick);
    };
  }, [onClose]);

  const otherPatterns = patterns.filter((p) => p.index !== activePatternIndex);

  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for Track ${trackSlotNum}`}
      className="notator-context-menu max-h-[82vh] overflow-y-auto"
      style={{ left: pos.left, top: pos.top }}
      id="track-context-menu"
    >
      <div className="notator-context-menu-header">
        <span className="truncate">
          Track {trackSlotNum}: {trackName || "---"}
        </span>
      </div>

      {/* Editors */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onOpenScore)}
        id="ctx-score"
      >
        <span className="mr-2 text-notator-accent">𝄞</span>
        Open Music Score…
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onEdit)}
        id="ctx-edit"
      >
        <span className="mr-2 text-notator-accent">✎</span>
        Open Piano Roll…
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onOpenEventList)}
        id="ctx-events"
      >
        <span className="mr-2 text-notator-text-dim">≡</span>
        Event List…
      </button>

      <div className="notator-menu-separator" role="separator" />

      {/* Mute / Solo */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onToggleMute)}
        id="ctx-mute"
      >
        <span
          className={`mr-2 font-bold ${isMuted ? "text-notator-red" : "text-notator-text-dim"}`}
        >
          M
        </span>
        {isMuted ? "Unmute Track" : "Mute Track"}
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onToggleSolo)}
        id="ctx-solo"
      >
        <span
          className={`mr-2 font-bold ${isSoloed ? "text-notator-amber" : "text-notator-text-dim"}`}
        >
          S
        </span>
        {isSoloed ? "Unsolo Track" : "Solo Track"}
      </button>

      <div className="notator-menu-separator" role="separator" />

      {/* Transform / Functions */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onNormalize)}
        id="ctx-normalize"
      >
        <span className="mr-2 text-notator-cyan">✓</span>
        Normalize (Do Quantize)
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onOpenProcessData)}
        id="ctx-process"
      >
        <span className="mr-2 text-notator-text-dim">⚙</span>
        Process Data…
      </button>

      <div className="notator-submenu-container">
        <div className="notator-menu-item notator-submenu-trigger">
          <span className="mr-2 text-notator-text-dim">⚡</span>
          Quick Functions
          <span className="ml-auto pl-3 text-notator-text-dim">▸</span>
        </div>
        <div className="notator-submenu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onDoubleSpeed)}
          >
            Double Speed (2×)
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onHalfSpeed)}
          >
            Half Speed (½×)
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onForceLegato)}
          >
            Force Legato
          </button>
          <div className="notator-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onExtractOneLine)}
          >
            Extract One Line
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onExtractAllLines)}
          >
            Extract All Lines
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={run(onLinesToChannels)}
          >
            Lines to Channels
          </button>
        </div>
      </div>

      <div className="notator-menu-separator" role="separator" />

      {/* Copy / Cut / Paste / Duplicate */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onCopy)}
        id="ctx-copy"
      >
        <span className="mr-2 text-notator-text-dim">⎘</span>
        Copy Track
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onCut)}
        id="ctx-cut"
      >
        <span className="mr-2 text-notator-text-dim">✂</span>
        Cut Track
      </button>
      <button
        type="button"
        role="menuitem"
        disabled={!hasClipboard}
        className={`notator-menu-item ${!hasClipboard ? "notator-menu-item-disabled" : ""}`}
        onClick={() => {
          if (hasClipboard) run(onPaste)();
        }}
        id="ctx-paste"
      >
        <span className="mr-2 text-notator-text-dim">⎗</span>
        Paste Track
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onDuplicate)}
        id="ctx-duplicate"
      >
        <span className="mr-2 text-notator-text-dim">⊕</span>
        Duplicate Track
      </button>

      {otherPatterns.length > 0 && (
        <div className="notator-submenu-container" id="ctx-move-to-pattern">
          <div className="notator-menu-item notator-submenu-trigger">
            <span className="mr-2 text-notator-text-dim">→</span>
            Move to Pattern
            <span className="ml-auto pl-3 text-notator-text-dim">▸</span>
          </div>
          <div className="notator-submenu" role="menu">
            {otherPatterns.map((pat) => (
              <button
                key={pat.index}
                type="button"
                role="menuitem"
                className="notator-menu-item"
                onClick={run(() => onMoveToPattern(pat.index))}
                id={`ctx-move-pattern-${pat.index}`}
              >
                <span className="mr-2 text-notator-text-dim">{pat.index}</span>
                {pat.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="notator-menu-separator" role="separator" />

      {/* Export */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onExportMidi)}
        id="ctx-export-midi"
      >
        <span className="mr-2 text-notator-text-dim">↓</span>
        Export Track as MIDI
      </button>
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onSaveSeq)}
        id="ctx-save-seq"
      >
        <span className="mr-2 text-notator-text-dim">💾</span>
        Save Track (.SEQ)
      </button>

      <div className="notator-menu-separator" role="separator" />

      {/* Delete (with Undo slot backup) */}
      <button
        type="button"
        role="menuitem"
        className="notator-menu-item"
        onClick={run(onDelete)}
        id="ctx-delete"
      >
        <span className="mr-2 text-notator-red">✕</span>
        <span className="text-notator-red">Delete Track (Undoable)</span>
      </button>
    </div>
  );
}
