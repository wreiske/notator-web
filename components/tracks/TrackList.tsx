"use client";

import { useState, useRef, useEffect, useMemo, memo } from "react";
import type { Track } from "@/lib/son-parser/types";
import { midiNoteName, portLetter } from "@/lib/notator/format";

/** Notator SL track name limit: 8 ASCII characters */
const MAX_TRACK_NAME_LENGTH = 8;

export type TrackDropAction = "move" | "swap" | "merge" | "copy";

interface TrackListProps {
  tracks: Track[];
  /** Per-channel instrument names (1-16 on Port A) from SongData */
  instrumentNames?: string[];
  mutedTracks: Set<number>;
  soloedTracks: Set<number>;
  activeTrackIndices: Set<number>;
  selectedTrackIndex: number;
  recordArmed?: boolean;
  recordingActive?: boolean;
  /** True when Flags -> 32 Tracks / Pattern is enabled */
  tracks32Enabled?: boolean;
  midiThruEnabled?: boolean;
  fileTickScale?: number;
  onToggleMute: (index: number) => void;
  onToggleSolo: (index: number) => void;
  onSelectTrack: (index: number) => void;
  onCreateTrackAtSlot?: (slotIndex: number) => void;
  onTrackContextMenu?: (index: number, x: number, y: number) => void;
  onTrackDoubleClick?: (index: number) => void;
  onRenameTrack?: (index: number, newName: string) => void;
  /** Drag-and-drop between track slot numbers (0..15 / 0..31) */
  onDropTrackSlot?: (
    srcSlot: number,
    dstSlot: number,
    action: TrackDropAction,
  ) => void;
  onToggleMidiThru?: () => void;
}

export function TrackList({
  tracks,
  instrumentNames = [],
  mutedTracks,
  soloedTracks,
  activeTrackIndices,
  selectedTrackIndex,
  recordArmed = false,
  recordingActive = false,
  tracks32Enabled = false,
  midiThruEnabled = false,
  fileTickScale = 1,
  onToggleMute,
  onToggleSolo,
  onSelectTrack,
  onCreateTrackAtSlot,
  onTrackContextMenu,
  onTrackDoubleClick,
  onRenameTrack,
  onDropTrackSlot,
  onToggleMidiThru,
}: TrackListProps) {
  const [renamingIndex, setRenamingIndex] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [showAllSlots, setShowAllSlots] = useState(true);
  const [bank, setBank] = useState<0 | 1>(0);
  const [draggingSlot, setDraggingSlot] = useState<number | null>(null);
  const [dropTargetSlot, setDropTargetSlot] = useState<number | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{
    srcSlot: number;
    dstSlot: number;
    srcName: string;
    dstName: string;
    x: number;
    y: number;
  } | null>(null);

  const renameInputRef = useRef<HTMLInputElement>(null);
  const dropPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (renamingIndex !== null && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingIndex]);

  // Dismiss drop action popover on outside click or Escape
  useEffect(() => {
    if (!pendingDrop) return;
    const onDown = (e: MouseEvent) => {
      if (
        dropPopoverRef.current &&
        !dropPopoverRef.current.contains(e.target as Node)
      ) {
        setPendingDrop(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingDrop(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pendingDrop]);

  const startRename = (index: number, currentName: string) => {
    setRenamingIndex(index);
    setRenameValue(currentName);
  };

  const commitRename = () => {
    if (renamingIndex !== null && onRenameTrack) {
      const trimmed = renameValue.trim();
      if (trimmed.length > 0) {
        onRenameTrack(renamingIndex, trimmed);
      }
    }
    setRenamingIndex(null);
    setRenameValue("");
  };

  const cancelRename = () => {
    setRenamingIndex(null);
    setRenameValue("");
  };

  // Precompute stats per array index
  const trackStats = useMemo(
    () =>
      tracks.map((track) => {
        let noteOnCount = 0;
        let minNote = 127;
        let maxNote = 0;
        for (const ev of track.events) {
          if (ev.type === "note_on") {
            noteOnCount++;
            if (ev.note < minNote) minNote = ev.note;
            if (ev.note > maxNote) maxNote = ev.note;
          }
        }
        return {
          noteOnCount,
          minNote: noteOnCount > 0 ? minNote : 0,
          maxNote: noteOnCount > 0 ? maxNote : 0,
        };
      }),
    [tracks],
  );

  // Map trackIndex (0..31) -> array index in `tracks`
  const slotToArrayIndex = useMemo(() => {
    const map = new Map<number, number>();
    tracks.forEach((t, i) => {
      map.set(t.trackIndex ?? i, i);
    });
    return map;
  }, [tracks]);

  const bankOffset = tracks32Enabled ? bank * 16 : 0;

  // Build visible row descriptors
  const rows = useMemo(() => {
    if (showAllSlots) {
      return Array.from({ length: 16 }, (_, offset) => {
        const slotIndex = bankOffset + offset;
        const arrayIndex = slotToArrayIndex.get(slotIndex);
        return {
          slotIndex,
          arrayIndex: arrayIndex ?? null,
          track: arrayIndex !== undefined ? tracks[arrayIndex] : null,
        };
      });
    }
    return tracks
      .map((track, arrayIndex) => ({
        slotIndex: track.trackIndex ?? arrayIndex,
        arrayIndex,
        track,
      }))
      .filter(
        (r) =>
          !tracks32Enabled ||
          (r.slotIndex >= bankOffset && r.slotIndex < bankOffset + 16),
      );
  }, [showAllSlots, bankOffset, slotToArrayIndex, tracks, tracks32Enabled]);

  const handleDropOnSlot = (
    e: React.DragEvent,
    dstSlot: number,
    dstTrack: Track | null,
  ) => {
    e.preventDefault();
    const srcSlot = draggingSlot;
    setDraggingSlot(null);
    setDropTargetSlot(null);
    if (srcSlot === null || srcSlot === dstSlot || !onDropTrackSlot) return;

    const srcIdx = slotToArrayIndex.get(srcSlot);
    const srcTrack = srcIdx !== undefined ? tracks[srcIdx] : null;
    if (!srcTrack) return;

    if (!dstTrack) {
      onDropTrackSlot(srcSlot, dstSlot, e.altKey ? "copy" : "move");
      return;
    }

    setPendingDrop({
      srcSlot,
      dstSlot,
      srcName: srcTrack.name || `Track ${srcSlot + 1}`,
      dstName: dstTrack.name || `Track ${dstSlot + 1}`,
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <div className="flex h-full flex-col gap-1.5 font-mono select-none">
      {/* Compact view controls bar */}
      <div className="flex items-center justify-between gap-2 text-[9px] text-notator-text-dim px-0.5">
        <div className="flex items-center gap-1.5">
          <span>
            Drag tracks to move, swap, or merge · Right-click for track menu
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {tracks32Enabled && (
            <div className="flex items-center rounded border border-notator-border bg-notator-bg p-0.5">
              <button
                type="button"
                aria-pressed={bank === 0}
                onClick={() => setBank(0)}
                className={`rounded px-1.5 py-0.5 font-bold ${
                  bank === 0
                    ? "bg-notator-highlight text-white"
                    : "text-notator-text-dim hover:text-notator-text"
                }`}
              >
                1–16
              </button>
              <button
                type="button"
                aria-pressed={bank === 1}
                onClick={() => setBank(1)}
                className={`rounded px-1.5 py-0.5 font-bold ${
                  bank === 1
                    ? "bg-notator-highlight text-white"
                    : "text-notator-text-dim hover:text-notator-text"
                }`}
              >
                17–32
              </button>
            </div>
          )}
          <button
            type="button"
            aria-pressed={showAllSlots}
            onClick={() => setShowAllSlots((v) => !v)}
            className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-bold text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
            id="btn-toggle-empty-slots"
          >
            {showAllSlots ? "16 Slots" : "Used Only"}
          </button>
        </div>
      </div>

      {/* Classic 16-Slot Track Grid */}
      <div className="flex-1 overflow-y-auto rounded border border-notator-border-bright bg-notator-surface/40">
        <table className="w-full border-collapse font-mono">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-notator-border-bright bg-notator-surface-active text-[9px] font-bold uppercase tracking-wider text-notator-text-muted">
              <th className="w-7 border-r border-notator-border/50 px-1 py-1 text-center">
                #
              </th>
              <th className="w-8 border-r border-notator-border/50 px-1 py-1 text-center">
                St
              </th>
              <th className="border-r border-notator-border/50 px-2 py-1 text-left">
                Track
              </th>
              <th className="hidden border-r border-notator-border/50 px-2 py-1 text-left md:table-cell">
                Instrument
              </th>
              <th className="w-14 border-r border-notator-border/50 px-1 py-1 text-center">
                CH
              </th>
              <th className="hidden w-12 border-r border-notator-border/50 px-1.5 py-1 text-right sm:table-cell">
                Notes
              </th>
              <th className="hidden w-20 border-r border-notator-border/50 px-1.5 py-1 text-center lg:table-cell">
                Range
              </th>
              <th className="w-7 border-r border-notator-border/50 px-0.5 py-1 text-center">
                M
              </th>
              <th className="w-7 border-r border-notator-border/50 px-0.5 py-1 text-center">
                S
              </th>
              <th className="w-6 px-0.5 py-1 text-center" aria-label="Menu" />
            </tr>
          </thead>
          <tbody className="divide-y divide-notator-border/30">
            {rows.map(({ slotIndex, arrayIndex, track }) => {
              const trackNum = slotIndex + 1;
              const isDropTarget = dropTargetSlot === slotIndex;
              const isDragging = draggingSlot === slotIndex;

              if (!track || arrayIndex === null) {
                return (
                  <tr
                    key={`slot-${slotIndex}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (draggingSlot !== null && draggingSlot !== slotIndex) {
                        setDropTargetSlot(slotIndex);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetSlot === slotIndex) setDropTargetSlot(null);
                    }}
                    onDrop={(e) => handleDropOnSlot(e, slotIndex, null)}
                    onClick={() => onCreateTrackAtSlot?.(slotIndex)}
                    className={`group cursor-pointer text-[11px] text-notator-text-dim/45 transition-colors hover:bg-notator-surface-hover/50 hover:text-notator-text-muted ${
                      isDropTarget ? "notator-drop-target" : ""
                    }`}
                    title={`Click to create Track ${trackNum}, or drop a track here`}
                    id={`track-slot-empty-${slotIndex}`}
                  >
                    <td className="border-r border-notator-border/40 px-1 py-1.5 text-center font-bold tabular-nums">
                      {trackNum}
                    </td>
                    <td className="border-r border-notator-border/40 px-1 py-1.5 text-center">
                      <span className="notator-status-pill border-notator-border/50 bg-transparent opacity-30" />
                    </td>
                    <td
                      colSpan={8}
                      className="px-2 py-1.5 text-[10px] italic text-notator-text-dim/40 group-hover:text-notator-accent/80"
                    >
                      {isDropTarget
                        ? `Drop here to move to Track ${trackNum}`
                        : `--- (click to add track ${trackNum})`}
                    </td>
                  </tr>
                );
              }

              const { noteOnCount, minNote, maxNote } = trackStats[arrayIndex];
              const isDrums = track.channel === 9;
              const isMuted = mutedTracks.has(arrayIndex) || track.params.muted;
              const isSoloed = soloedTracks.has(arrayIndex);
              const isActive = activeTrackIndices.has(arrayIndex);
              const isSelected = arrayIndex === selectedTrackIndex;
              const isRenaming = renamingIndex === arrayIndex;
              const isOriginalCh = track.params.channel === 0;
              const isRecTarget = isSelected && (recordArmed || recordingActive);
              const port = portLetter(track.params.port ?? 0);
              const instName =
                instrumentNames[track.channel % 16]?.trim() || "";
              const displayName = track.name || `Track ${trackNum}`;

              return (
                <tr
                  key={`slot-${slotIndex}`}
                  draggable={!isRenaming}
                  onDragStart={(e) => {
                    setDraggingSlot(slotIndex);
                    e.dataTransfer.effectAllowed = "copyMove";
                    e.dataTransfer.setData("text/plain", String(slotIndex));
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (draggingSlot !== null && draggingSlot !== slotIndex) {
                      setDropTargetSlot(slotIndex);
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTargetSlot === slotIndex) setDropTargetSlot(null);
                  }}
                  onDrop={(e) => handleDropOnSlot(e, slotIndex, track)}
                  onDragEnd={() => {
                    setDraggingSlot(null);
                    setDropTargetSlot(null);
                  }}
                  onClick={() => onSelectTrack(arrayIndex)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSelectTrack(arrayIndex);
                    onTrackContextMenu?.(arrayIndex, e.clientX, e.clientY);
                  }}
                  onDoubleClick={() => onTrackDoubleClick?.(arrayIndex)}
                  className={`group cursor-pointer text-[11px] transition-colors ${
                    isDragging ? "notator-dragging" : ""
                  } ${isDropTarget ? "notator-drop-target" : ""} ${
                    isSelected
                      ? "bg-notator-highlight text-white"
                      : isActive
                        ? "bg-notator-selection text-white"
                        : isMuted
                          ? "bg-notator-bg/50 text-notator-text-dim"
                          : "text-notator-text hover:bg-notator-surface-hover"
                  }`}
                  id={`track-row-${arrayIndex}`}
                >
                  {/* Track # */}
                  <td className="border-r border-notator-border/40 px-1 py-1.5 text-center font-bold tabular-nums text-notator-text-muted">
                    {trackNum}
                  </td>

                  {/* Classic Notator STATUS bar indicator */}
                  <td className="border-r border-notator-border/40 px-1 py-1.5 text-center">
                    <span
                      className={`notator-status-pill ${
                        isRecTarget
                          ? "border-notator-red bg-notator-red animate-pulse"
                          : isActive
                            ? "border-notator-green bg-notator-green shadow-[0_0_6px_rgba(68,204,136,0.9)]"
                            : isMuted
                              ? "border-notator-text-dim bg-transparent"
                              : isSoloed
                                ? "border-notator-amber bg-notator-amber"
                                : track.params.ghostOf
                                  ? "border-notator-cyan bg-notator-cyan/40"
                                  : "border-notator-accent bg-notator-accent/70"
                      }`}
                      title={
                        isRecTarget
                          ? "Record Target"
                          : isMuted
                            ? "Muted"
                            : isSoloed
                              ? "Soloed"
                              : track.params.ghostOf
                                ? "Ghost Track"
                                : isActive
                                  ? "Playing"
                                  : "Active"
                      }
                    />
                  </td>

                  {/* Track Name (8-char Atari inline rename) */}
                  <td className="max-w-[140px] border-r border-notator-border/40 px-2 py-1.5 font-bold">
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renameValue}
                        onChange={(e) =>
                          setRenameValue(
                            e.target.value.slice(0, MAX_TRACK_NAME_LENGTH),
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitRename();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            cancelRename();
                          }
                          e.stopPropagation();
                        }}
                        onBlur={commitRename}
                        onClick={(e) => e.stopPropagation()}
                        maxLength={MAX_TRACK_NAME_LENGTH}
                        className="w-full rounded border border-notator-accent bg-notator-bg px-1 py-0 font-mono text-[11px] font-bold text-notator-text outline-none"
                        id={`track-rename-input-${arrayIndex}`}
                      />
                    ) : (
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className="block cursor-text truncate hover:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTrack(arrayIndex);
                            if (onRenameTrack) {
                              startRename(arrayIndex, track.name || "");
                            }
                          }}
                          title="Click name to rename (max 8 chars)"
                        >
                          {displayName}
                        </span>
                        {track.params.ghostOf !== 0 && (
                          <span
                            className="rounded bg-notator-cyan/20 px-1 text-[8px] text-notator-cyan"
                            title="Ghost Track"
                          >
                            G
                          </span>
                        )}
                        {track.symbols.length > 0 && (
                          <span
                            className="text-[9px] text-notator-amber"
                            title={`${track.symbols.length} score symbol(s)`}
                          >
                            𝄞
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  {/* Instrument Name / Type */}
                  <td className="hidden max-w-[110px] truncate border-r border-notator-border/40 px-2 py-1.5 text-[10px] text-notator-text-muted md:table-cell">
                    {isDrums ? (
                      <span className="font-bold text-notator-amber">
                        {instName || "DRUMS"}
                      </span>
                    ) : instName ? (
                      instName
                    ) : noteOnCount > 0 ? (
                      <span className="text-notator-text-dim">NOTE</span>
                    ) : (
                      <span className="text-notator-text-dim/50">----</span>
                    )}
                  </td>

                  {/* Port & Channel (`A 1`..`F 16`, or `A *` when original channels) */}
                  <td
                    className="border-r border-notator-border/40 px-1 py-1.5 text-center tabular-nums"
                    title={
                      isOriginalCh
                        ? `Port ${port}, Original event channels (*)`
                        : `Port ${port}, MIDI Channel ${(track.channel % 16) + 1}`
                    }
                  >
                    <span className="text-notator-accent">{port}</span>
                    <span className="ml-0.5 text-notator-text-muted">
                      {isOriginalCh ? "*" : (track.channel % 16) + 1}
                    </span>
                  </td>

                  {/* Note count */}
                  <td className="hidden border-r border-notator-border/40 px-1.5 py-1.5 text-right tabular-nums text-notator-text-muted sm:table-cell">
                    {noteOnCount > 0 ? noteOnCount : ""}
                  </td>

                  {/* Pitch range */}
                  <td className="hidden border-r border-notator-border/40 px-1.5 py-1.5 text-center text-[10px] text-notator-text-dim lg:table-cell">
                    {noteOnCount > 0 && !isDrums
                      ? `${midiNoteName(minNote)}-${midiNoteName(maxNote)}`
                      : ""}
                  </td>

                  {/* Mute button */}
                  <td className="border-r border-notator-border/40 px-0.5 py-1 text-center">
                    <button
                      type="button"
                      aria-pressed={isMuted}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleMute(arrayIndex);
                      }}
                      className={`notator-btn rounded px-1 text-[10px] ${
                        isMuted
                          ? "border-notator-red bg-notator-red/20 text-notator-red"
                          : "border-transparent text-notator-text-dim hover:text-notator-text"
                      }`}
                      title={isMuted ? "Unmute" : "Mute"}
                      id={`track-mute-${arrayIndex}`}
                    >
                      M
                    </button>
                  </td>

                  {/* Solo button */}
                  <td className="border-r border-notator-border/40 px-0.5 py-1 text-center">
                    <button
                      type="button"
                      aria-pressed={isSoloed}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSolo(arrayIndex);
                      }}
                      className={`notator-btn rounded px-1 text-[10px] ${
                        isSoloed
                          ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                          : "border-transparent text-notator-text-dim hover:text-notator-text"
                      }`}
                      title={isSoloed ? "Unsolo" : "Solo"}
                      id={`track-solo-${arrayIndex}`}
                    >
                      S
                    </button>
                  </td>

                  {/* Accessible context-menu button (Modern Web Guidance) */}
                  <td className="px-0.5 py-1 text-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        onSelectTrack(arrayIndex);
                        onTrackContextMenu?.(
                          arrayIndex,
                          rect.right,
                          rect.bottom,
                        );
                      }}
                      className="rounded px-1 text-[11px] opacity-45 hover:bg-notator-surface-active hover:opacity-100"
                      aria-label={`Open actions for Track ${trackNum}`}
                      id={`track-menu-btn-${arrayIndex}`}
                    >
                      ⋮
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Authentic Notator bottom 3-LED status bar */}
      <div className="grid grid-cols-3 gap-1.5 text-[9px] font-bold">
        <button
          type="button"
          aria-pressed={midiThruEnabled}
          onClick={onToggleMidiThru}
          className={`notator-lcd rounded py-1 text-center uppercase tracking-wider transition-colors ${
            midiThruEnabled
              ? "border-notator-accent bg-notator-accent/15 text-notator-accent"
              : "text-notator-text-dim hover:text-notator-text"
          }`}
        >
          MIDI THRU: {midiThruEnabled ? "ON" : "OFF"}
        </button>
        <div
          className={`notator-lcd rounded py-1 text-center uppercase tracking-wider ${
            recordingActive
              ? "border-notator-red bg-notator-red/20 text-notator-red animate-pulse"
              : recordArmed
                ? "border-notator-red/60 text-notator-red"
                : "text-notator-text-dim"
          }`}
        >
          {recordingActive
            ? "● RECORDING"
            : recordArmed
              ? "● REC ARMED"
              : `TRACKS: ${tracks.length}/${tracks32Enabled ? 32 : 16}`}
        </div>
        <div
          className={`notator-lcd rounded py-1 text-center uppercase tracking-wider ${
            fileTickScale > 1 ? "text-notator-cyan" : "text-notator-text-dim"
          }`}
        >
          RES: 1/{fileTickScale > 1 ? "1536" : "768"}
        </div>
      </div>

      {/* Drag-and-Drop Occupied Slot Popover (Swap / Merge / Copy) */}
      {pendingDrop && onDropTrackSlot && (
        <div
          ref={dropPopoverRef}
          role="menu"
          className="notator-context-menu"
          style={{
            left: Math.min(
              pendingDrop.x,
              (typeof window !== "undefined" ? window.innerWidth : 1200) - 230,
            ),
            top: Math.min(
              pendingDrop.y,
              (typeof window !== "undefined" ? window.innerHeight : 800) - 180,
            ),
          }}
          id="track-drop-popover"
        >
          <div className="notator-context-menu-header">
            T{pendingDrop.srcSlot + 1} ({pendingDrop.srcName}) → T
            {pendingDrop.dstSlot + 1} ({pendingDrop.dstName})
          </div>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onDropTrackSlot(pendingDrop.srcSlot, pendingDrop.dstSlot, "swap");
              setPendingDrop(null);
            }}
          >
            <span className="mr-2 text-notator-cyan">⇄</span>
            Swap Tracks
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onDropTrackSlot(
                pendingDrop.srcSlot,
                pendingDrop.dstSlot,
                "merge",
              );
              setPendingDrop(null);
            }}
          >
            <span className="mr-2 text-notator-green">⊕</span>
            Merge into Track {pendingDrop.dstSlot + 1}
          </button>
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item"
            onClick={() => {
              onDropTrackSlot(pendingDrop.srcSlot, pendingDrop.dstSlot, "copy");
              setPendingDrop(null);
            }}
          >
            <span className="mr-2 text-notator-amber">⎘</span>
            Copy &amp; Exchange
          </button>
          <div className="notator-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="notator-menu-item text-notator-text-dim"
            onClick={() => setPendingDrop(null)}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

export const MemoizedTrackList = memo(TrackList);
