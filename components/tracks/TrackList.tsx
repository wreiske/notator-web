"use client";

import { createContext, useContext, useState, useRef, useEffect, useMemo, memo } from "react";
import type { Track } from "@/lib/son-parser/types";
import { midiNoteName, portLetter } from "@/lib/notator/format";
import { ContextMenu } from "./ContextMenu";
import { useRowCatch } from "./useRowCatch";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Pencil, Piano, ListMusic } from "lucide-react";
import { ScoreIcon } from "@/components/score/ClefSign";

/** Notator SL track name limit: 8 ASCII characters */
const MAX_TRACK_NAME_LENGTH = 8;

// All rows must expose the same number of cells at every container width.
// Each new column leaves room for the full eight-character track name.
const notesColumn = "hidden @min-[364px]:table-cell";
const instrumentColumn = "hidden @min-[456px]:table-cell";
const rangeColumn = "hidden @min-[546px]:table-cell";

export type TrackDropAction = "move" | "swap" | "merge" | "copy";

interface TrackListProps {
  tracks: Track[];
  /** Per-channel instrument names (1-16 on Port A) from SongData */
  instrumentNames?: string[];
  portLabels?: string[][];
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
  onOpenEvents?: (index: number) => void;
  onRenameTrack?: (index: number, newName: string) => void;
  /** Drag-and-drop between track slot numbers (0..15 / 0..31) */
  onDropTrackSlot?: (
    srcSlot: number,
    dstSlot: number,
    action: TrackDropAction,
  ) => void;
  onToggleMidiThru?: () => void;
}

// Only the status column consumes activity. A MIDI burst shouldn't have to
// reconcile the whole table or flash the selection on every note.
const ActivityContext = createContext<ReadonlySet<number>>(new Set());

function TrackStatus({
  index,
  record,
  muted,
  fileMuted,
  solo,
  ghost,
}: {
  index: number;
  record: boolean;
  muted: boolean;
  fileMuted: boolean;
  solo: boolean;
  ghost: boolean;
}) {
  const playing = useContext(ActivityContext).has(index);
  const [label, color] = record
    ? ["Record target", "bg-notator-red"]
    : fileMuted
      ? ["File mute is on in Track Parameters", "text-notator-red"]
      : muted
        ? ["Muted", "border border-notator-red"]
        : playing
          ? ["Playing", "bg-notator-green"]
          : solo
            ? ["Solo", "bg-notator-amber"]
            : ghost
              ? ["Ghost track", "bg-notator-cyan/50"]
              : ["Ready", "bg-notator-text-muted/30"];

  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className={`inline-block w-4 align-middle font-bold ${fileMuted && !record ? "text-[11px]" : "h-2 rounded-[1px]"} ${color}`}
    >
      {fileMuted && !record ? "F" : null}
    </span>
  );
}

export function TrackList({ activeTrackIndices, ...props }: TrackListProps) {
  return (
    <ActivityContext.Provider value={activeTrackIndices}>
      <TrackGrid {...props} />
    </ActivityContext.Provider>
  );
}

const TrackGrid = memo(function TrackGrid({
  tracks,
  instrumentNames = [],
  portLabels,
  mutedTracks,
  soloedTracks,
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
  onOpenEvents,
  onRenameTrack,
  onDropTrackSlot,
  onToggleMidiThru,
}: Omit<TrackListProps, "activeTrackIndices">) {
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

  useEffect(() => {
    if (renamingIndex !== null && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingIndex]);

  const startRename = (index: number, currentName: string) => {
    setRenamingIndex(index);
    setRenameValue(currentName);
  };

  const commitRename = () => {
    if (renamingIndex !== null && onRenameTrack) {
      const trimmed = renameValue.trim();
      if (trimmed.length > 0 && trimmed !== tracks[renamingIndex]?.name) {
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
          if (ev.type === "note_on" && ev.velocity > 0) {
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
  const selected = tracks[selectedTrackIndex];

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
  const firstEmpty = rows.find((row) => !row.track)?.slotIndex;
  const { listRef, activeRowRef } = useRowCatch(
    rows.findIndex((row) => row.arrayIndex === selectedTrackIndex),
  );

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
    <div className="track-grid @container flex h-full flex-col gap-1.5 font-mono select-none">
      {/* Compact view controls bar */}
      <div className="track-tools flex flex-wrap items-center justify-between gap-1 text-[10px] text-notator-text-muted">
        <div className="track-shortcuts" role="group" aria-label="Selected track">
          <button type="button" disabled={!selected || !onTrackDoubleClick}
            onClick={() => onTrackDoubleClick?.(selectedTrackIndex)} title="Open selected track in the piano roll">
            <Piano size={14} aria-hidden /> Piano roll
          </button>
          <button type="button" disabled={!selected || !onOpenEvents}
            onClick={() => onOpenEvents?.(selectedTrackIndex)} title="Open selected track in the event list">
            <ListMusic size={15} aria-hidden /> Events
          </button>
          <button type="button" disabled={!selected || !onRenameTrack || selected.recovered}
            aria-label="Rename selected track" title="Rename selected track"
            onClick={() => startRename(selectedTrackIndex, selected.name || "")}>
            <Pencil size={13} aria-hidden />
          </button>
        </div>
        <span className="hidden @min-[632px]:inline pointer-coarse:hidden">
          Drag to move · Double-click to edit
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {tracks32Enabled && (
            <SegmentedControl
              ariaLabel="Track bank"
              value={String(bank) as "0" | "1"}
              onChange={(v) => setBank(v === "1" ? 1 : 0)}
              options={[
                { value: "0", label: "1–16" },
                { value: "1", label: "17–32" },
              ]}
            />
          )}
          <button
            type="button"
            aria-pressed={!showAllSlots}
            title="Hide unused track slots"
            onClick={() => setShowAllSlots((v) => !v)}
            className="min-h-6 shrink-0 whitespace-nowrap rounded border border-notator-border bg-notator-bg px-2 py-0.5 font-bold text-notator-text-muted hover:border-notator-accent hover:text-notator-text aria-pressed:border-notator-accent aria-pressed:bg-notator-highlight aria-pressed:text-white"
            id="btn-toggle-empty-slots"
          >
            Used only
          </button>
        </div>
      </div>

      {/* Classic 16-Slot Track Grid */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto overscroll-contain rounded border border-notator-border-bright bg-notator-surface/40">
        <table aria-label="Pattern tracks" className="w-full min-w-[280px] table-fixed border-collapse font-mono">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-notator-border-bright bg-notator-surface-active text-[10px] font-bold uppercase tracking-wider text-notator-text">
              <th className="w-7 border-r border-notator-border/50 px-1 py-1 text-center">
                #
              </th>
              <th className="w-7 border-r border-notator-border/50 px-1 py-1 text-center" aria-label="Status" title="Track activity and record status">
                St
              </th>
              <th className="border-r border-notator-border/50 px-2 py-1 text-left">
                Track
              </th>
              <th className={`${instrumentColumn} border-r border-notator-border/50 px-2 py-1 text-left`}>
                Instrument
              </th>
              <th className="w-12 border-r border-notator-border/50 px-1 py-1 text-center">
                CH
              </th>
              <th className={`${notesColumn} w-14 border-r border-notator-border/50 px-1.5 py-1 text-right`}>
                Notes
              </th>
              <th className={`${rangeColumn} w-20 border-r border-notator-border/50 px-1.5 py-1 text-center`}>
                Range
              </th>
              <th className="w-8 border-r border-notator-border/50 px-0.5 text-center" aria-label="Mute" title="Mute">
                M
              </th>
              <th className="w-8 border-r border-notator-border/50 px-0.5 text-center" aria-label="Solo" title="Solo">
                S
              </th>
              <th className="w-7 px-0.5 text-center" aria-label="Menu" />
            </tr>
          </thead>
          <tbody className="divide-y divide-notator-border/50">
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
                    className={`group h-7 cursor-pointer text-xs text-notator-text-muted hover:bg-notator-surface-hover pointer-coarse:h-10 ${
                      isDropTarget ? "notator-drop-target" : ""
                    }`}
                    title={`Click to create Track ${trackNum}, or drop a track here`}
                    id={`track-slot-empty-${slotIndex}`}
                  >
                    <td className="border-r border-notator-border/40 text-center tabular-nums">
                      {trackNum}
                    </td>
                    <td className="border-r border-notator-border/40 text-center">
                      <span aria-hidden className="inline-block h-2 w-4 rounded-[1px] border border-notator-border/70 align-middle" />
                    </td>
                    <td colSpan={5} className="px-2 text-[11px]">
                      <button
                        className="min-h-6 w-full text-left group-hover:text-notator-cyan focus-visible:text-notator-cyan"
                        type="button"
                        disabled={!onCreateTrackAtSlot}
                        aria-label={`Add track ${trackNum}`}
                      >
                        {isDropTarget ? "Drop here" : (
                          <>
                            <span aria-hidden>+</span>
                            <span className={slotIndex === firstEmpty ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}>
                              {" "}Add track
                            </span>
                          </>
                        )}
                      </button>
                    </td>
                    <td className={notesColumn} />
                    <td className={instrumentColumn} />
                    <td className={rangeColumn} />
                  </tr>
                );
              }

              const { noteOnCount, minNote, maxNote } = trackStats[arrayIndex];
              const isDrums = track.isDrum ?? (track.channel === 9);
              const isMuted = mutedTracks.has(arrayIndex);
              const isSoloed = soloedTracks.has(arrayIndex);
              const isSelected = arrayIndex === selectedTrackIndex;
              const isRenaming = renamingIndex === arrayIndex;
              const isOriginalCh = track.params.channel === 0;
              const isRecTarget = isSelected && (recordArmed || recordingActive);
              const port = portLetter(track.params.port ?? 0);
              const instName =
                (portLabels?.[track.params.port ?? 0] ?? instrumentNames)[track.channel % 16]?.trim() || "";
              const displayName = track.name || `Track ${trackNum}`;
              const readOnly = track.recovered ? "Recovered track · Open recovery options for an editable copy" : undefined;

              return (
                <tr
                  key={`slot-${slotIndex}`}
                  ref={isSelected ? activeRowRef : undefined}
                  draggable={!isRenaming && !readOnly && !!onDropTrackSlot}
                  aria-current={isSelected ? "true" : undefined}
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
                  onDrop={(e) => readOnly ? e.preventDefault() : handleDropOnSlot(e, slotIndex, track)}
                  onDragEnd={() => {
                    setDraggingSlot(null);
                    setDropTargetSlot(null);
                  }}
                  onClick={() => onSelectTrack(arrayIndex)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSelectTrack(arrayIndex);
                    if (!readOnly) onTrackContextMenu?.(arrayIndex, e.clientX, e.clientY);
                  }}
                  onDoubleClick={(e) => {
                    if (!(e.target as HTMLElement).closest("button, input")) onTrackDoubleClick?.(arrayIndex);
                  }}
                  className={`group h-7 cursor-pointer text-xs pointer-coarse:h-10 ${
                    isDragging ? "notator-dragging" : ""
                  } ${isDropTarget ? "notator-drop-target" : ""} ${
                    isSelected
                      ? "bg-notator-highlight text-white [&_td]:text-white"
                      : isMuted || track.params.muted
                        ? "bg-notator-bg text-notator-text-muted"
                        : "text-notator-text hover:bg-notator-surface-hover"
                  }`}
                  id={`track-row-${arrayIndex}`}
                >
                  {/* Track # */}
                  <td className="border-r border-notator-border/40 text-center font-bold tabular-nums text-notator-text-muted">
                    <button
                      type="button"
                      aria-label={`Select track ${trackNum}, ${displayName}`}
                      aria-pressed={isSelected}
                      title={readOnly ?? `Select track ${trackNum} · Double-click to edit`}
                      onDoubleClick={() => onTrackDoubleClick?.(arrayIndex)}
                      className="min-h-6 w-full hover:underline"
                    >
                      {trackNum}
                    </button>
                  </td>

                  <td className="border-r border-notator-border/40 text-center">
                    <TrackStatus
                      index={arrayIndex}
                      record={isRecTarget}
                      muted={isMuted}
                      fileMuted={track.params.muted}
                      solo={isSoloed}
                      ghost={!!track.params.ghostOf}
                    />
                  </td>

                  {/* Track Name (8-char Atari inline rename) */}
                  <td className="border-r border-notator-border/40 px-2 font-bold">
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        aria-label={`Rename track ${trackNum}`}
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
                        <button
                          type="button"
                          aria-label={`${displayName} · Select track ${trackNum}`}
                          aria-pressed={isSelected}
                          className="min-h-6 flex-1 touch-manipulation truncate text-left hover:underline"
                          onDoubleClick={() => onTrackDoubleClick?.(arrayIndex)}
                          title={readOnly ?? "Select track · Double-click to edit notes"}
                        >
                          {displayName}
                        </button>
                        {readOnly && (
                          <button
                            type="button"
                            className="shrink-0 rounded border border-current px-1 py-0.5 text-[9px] hover:underline"
                            title={readOnly}
                            aria-label={`Recovery options for track ${trackNum}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onTrackDoubleClick?.(arrayIndex);
                            }}
                          >
                            Recovered
                          </button>
                        )}
                        {track.params.ghostOf !== 0 && (
                          <span
                            className={isSelected ? "rounded bg-white/20 px-1 text-[8px]" : "rounded bg-notator-cyan/20 px-1 text-[8px] text-notator-cyan"}
                            title="Ghost Track"
                          >
                            G
                          </span>
                        )}
                        {track.symbols.length > 0 && (
                          <span
                            className={isSelected ? "text-[9px]" : "text-[9px] text-notator-amber"}
                            title={`${track.symbols.length} score symbol(s)`}
                            role="img"
                            aria-label={`${track.symbols.length} score ${track.symbols.length === 1 ? "symbol" : "symbols"}`}
                          >
                            <ScoreIcon />
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  {/* Instrument Name / Type */}
                  <td title={instName} className={`${instrumentColumn} truncate border-r border-notator-border/40 px-2 text-[11px] text-notator-text-muted`}>
                    {isDrums ? (
                      <span className={isSelected ? "font-bold" : "font-bold text-notator-amber"}>
                        {instName || "DRUMS"}
                      </span>
                    ) : instName ? (
                      instName
                    ) : (
                      "—"
                    )}
                  </td>

                  {/* Port & Channel (`A 1`..`F 16`, or `A *` when original channels) */}
                  <td
                    className="border-r border-notator-border/40 px-1 text-center tabular-nums"
                    title={
                      isOriginalCh
                        ? `Port ${port}, Original event channels (*)`
                        : `Port ${port}, MIDI Channel ${(track.channel % 16) + 1}`
                    }
                  >
                    <span className={isSelected ? "text-white" : "text-notator-cyan"}>{port}</span>
                    <span className="ml-1">
                      {isOriginalCh ? "*" : (track.channel % 16) + 1}
                    </span>
                  </td>

                  {/* Note count */}
                  <td className={`${notesColumn} border-r border-notator-border/40 px-1.5 text-right tabular-nums text-notator-text-muted`}>
                    {noteOnCount > 0 ? noteOnCount : ""}
                  </td>

                  {/* Pitch range */}
                  <td className={`${rangeColumn} border-r border-notator-border/40 text-center text-[11px] text-notator-text-muted`}>
                    {noteOnCount > 0 && !isDrums
                      ? `${midiNoteName(minNote)}-${midiNoteName(maxNote)}`
                      : ""}
                  </td>

                  {/* Mute button */}
                  <td className="border-r border-notator-border/40 px-0.5 text-center">
                    <button
                      type="button"
                      aria-pressed={isMuted}
                      aria-label={`Mute track ${trackNum}, ${displayName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleMute(arrayIndex);
                      }}
                      className={`h-6 w-full rounded-sm border text-[11px] font-bold pointer-coarse:h-9 ${
                        isMuted
                          ? "border-notator-red bg-notator-red text-notator-bg"
                          : isSelected
                            ? "border-white/40 text-white hover:bg-white/20"
                            : "border-transparent text-notator-text-muted hover:border-notator-border-bright hover:text-notator-text"
                      }`}
                      title={isMuted ? "Unmute" : "Mute"}
                      id={`track-mute-${arrayIndex}`}
                    >
                      M
                    </button>
                  </td>

                  {/* Solo button */}
                  <td className="border-r border-notator-border/40 px-0.5 text-center">
                    <button
                      type="button"
                      aria-pressed={isSoloed}
                      aria-label={`Solo track ${trackNum}, ${displayName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSolo(arrayIndex);
                      }}
                      className={`h-6 w-full rounded-sm border text-[11px] font-bold pointer-coarse:h-9 ${
                        isSoloed
                          ? "border-notator-amber bg-notator-amber text-notator-bg"
                          : isSelected
                            ? "border-white/40 text-white hover:bg-white/20"
                            : "border-transparent text-notator-text-muted hover:border-notator-border-bright hover:text-notator-text"
                      }`}
                      title={isSoloed ? "Unsolo" : "Solo"}
                      id={`track-solo-${arrayIndex}`}
                    >
                      S
                    </button>
                  </td>

                  {/* Accessible context-menu button (Modern Web Guidance) */}
                  <td className="px-0.5 text-center">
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
                      aria-haspopup="menu"
                      className="row-actions h-6 w-full rounded text-sm hover:bg-notator-surface-active hover:text-notator-text pointer-coarse:h-9"
                      aria-label={`Open actions for Track ${trackNum}`}
                      id={`track-menu-btn-${arrayIndex}`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <div className="py-5 text-center text-xs text-notator-text-muted">
            No tracks in this bank.
            <button type="button" className="ml-2 text-notator-cyan underline" onClick={() => setShowAllSlots(true)}>
              Show slots
            </button>
          </div>
        )}
      </div>

      {/* Authentic Notator bottom 3-LED status bar */}
      <div className="track-stats grid grid-cols-3 gap-1 text-[10px] font-bold tabular-nums">
        <button
          type="button"
          aria-pressed={midiThruEnabled}
          onClick={onToggleMidiThru}
          className={`notator-lcd rounded py-1 text-center uppercase transition-colors ${
            midiThruEnabled
              ? "border-notator-accent bg-notator-accent/15 text-notator-accent"
              : "text-notator-text-muted hover:text-notator-text"
          }`}
        >
          MIDI THRU {midiThruEnabled ? "ON" : "OFF"}
        </button>
        <div
          className={`notator-lcd rounded py-1 text-center uppercase ${
            recordingActive
              ? "border-notator-red bg-notator-red/20 text-notator-red animate-pulse"
              : recordArmed
                ? "border-notator-red/60 text-notator-red"
                : "text-notator-text-muted"
          }`}
        >
          {recordingActive
            ? "● RECORDING"
            : recordArmed
              ? "● REC ARMED"
              : `TRACKS ${tracks.length}/${tracks32Enabled ? 32 : 16}`}
        </div>
        <div
          className={`notator-lcd rounded py-1 text-center uppercase ${
            fileTickScale > 1 ? "text-notator-cyan" : "text-notator-text-muted"
          }`}
        >
          RES 1/{fileTickScale > 1 ? "1536" : "768"}
        </div>
      </div>

      {/* Drag-and-Drop Occupied Slot Popover (Swap / Merge / Copy) */}
      {pendingDrop && onDropTrackSlot && (
        <ContextMenu
          x={pendingDrop.x}
          y={pendingDrop.y}
          label="Drop track"
          id="track-drop-popover"
          onClose={() => setPendingDrop(null)}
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
            className="notator-menu-item text-notator-text-muted"
            onClick={() => setPendingDrop(null)}
          >
            Cancel
          </button>
        </ContextMenu>
      )}
    </div>
  );
});

export const MemoizedTrackList = memo(TrackList);
