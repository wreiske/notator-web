"use client";

import type { BufferState } from "@/lib/playback/buffer";

export interface BufferControl {
  enabled: boolean;
  state: BufferState;
  playing: boolean;
  slots: number[];
  slot: number;
  pattern: number;
  onSelect: (slot: number) => void;
  onChange: (enabled: boolean) => void;
  onKeep: () => void;
}

export function BufferRecording({
  enabled,
  state,
  playing,
  slots,
  slot,
  pattern,
  onSelect,
  onChange,
  onKeep,
}: BufferControl) {
  const available = state !== "empty" && playing && enabled;
  const selected = slots.includes(slot);
  return (
    <div className="space-y-1.5 border-b border-notator-border/60 px-2 py-1.5">
      <label
        className="flex cursor-pointer items-center gap-1.5 text-notator-text-muted"
        title="Temporarily remember MIDI during playback. Stop, seek and Cycle restart clear it."
      >
        <input
          className="accent-notator-accent"
          type="checkbox"
          checked={enabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        Buffer recording
      </label>
      {enabled && (
        <div className="leading-snug text-notator-text-muted" role="status">
          {!available
            ? "Play MIDI or Shift + A–K during playback. Shift + Enter keeps your take before Stop."
            : state === "recent"
              ? "Buffer full. Only the most recent events remain."
              : "Take ready. Keep it before Stop or the next loop."}
        </div>
      )}
      {available &&
        (slots.length ? (
          <div className="flex flex-wrap items-center gap-1">
            <select
              value={selected ? slot : ""}
              className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-1 py-1 text-notator-text"
              aria-label={`Empty destination in pattern ${pattern}`}
              onChange={(e) => onSelect(Number(e.target.value))}
              onKeyDown={(e) => {
                if (
                  selected &&
                  e.shiftKey &&
                  e.key === "Enter" &&
                  !e.ctrlKey &&
                  !e.altKey &&
                  !e.metaKey
                ) {
                  e.preventDefault();
                  if (!e.repeat) onKeep();
                }
              }}
            >
              {!selected && (
                <option disabled value="">
                  Empty track…
                </option>
              )}
              {slots.map((i) => (
                <option key={i} value={i}>
                  Track {i + 1}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="notator-btn rounded border-notator-accent/60 bg-notator-accent/10 px-2 py-1 text-notator-accent hover:bg-notator-accent/20 disabled:opacity-50"
              onClick={onKeep}
              disabled={!selected}
              aria-keyshortcuts="Shift+Enter"
              title="Keep MIDI on the selected empty track and stop playback (Shift+Enter)"
            >
              Keep take
            </button>
          </div>
        ) : (
          <p className="text-notator-text">No empty tracks in this pattern.</p>
        ))}
    </div>
  );
}
