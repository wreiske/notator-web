"use client";

import type { BufferState } from "@/lib/playback/buffer";

export interface BufferControl {
  enabled: boolean;
  state: BufferState;
  includeSysEx?: boolean;
  packets?: number;
  onChangeSysEx?: (enabled: boolean) => void;
  thin?: boolean;
  onChangeThin?: (enabled: boolean) => void;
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
  includeSysEx = false,
  packets = 0,
  onChangeSysEx,
  thin = false,
  onChangeThin,
  playing,
  slots,
  slot,
  pattern,
  onSelect,
  onChange,
  onKeep,
}: BufferControl) {
  const available =
    (state === "ready" || state === "recent") && playing && enabled;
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
      {enabled && onChangeSysEx && (
        <label className="flex min-h-7 cursor-pointer items-center gap-1.5 text-notator-text">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-notator-accent"
            checked={includeSysEx}
            onChange={(e) => onChangeSysEx(e.target.checked)}
            aria-describedby={includeSysEx ? "buffer-packet-help" : undefined}
          />
          Include SysEx
        </label>
      )}
      {enabled && onChangeSysEx && includeSysEx && (
        <p
          id="buffer-packet-help"
          className="text-[10px] leading-snug text-notator-text-dim"
        >
          Thru still applies. Kept packets can change hardware on playback.
          Uncheck to discard only the packets.
        </p>
      )}
      {enabled && (
        <div className="leading-snug text-notator-text-muted" role="status">
          {state === "oversize"
            ? "Packet too large for the buffer. Use Record for a large dump."
            : !available
              ? "Play MIDI or Shift + A–K during playback. Shift + Enter keeps your take before Stop."
              : state === "recent"
                ? "Buffer full. Some events could not be kept."
                : "Take ready. Keep it before Stop or the next loop."}
          {available && packets > 0 && (
            <strong className="block pt-1 text-notator-accent">
              {packets} SysEx packet{packets === 1 ? "" : "s"} in this take
            </strong>
          )}
        </div>
      )}
      {available && onChangeThin && (
        <label className="flex min-h-7 cursor-pointer items-center gap-1.5 text-notator-text">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-notator-accent"
            checked={thin}
            onChange={(e) => onChangeThin(e.target.checked)}
            aria-describedby={thin ? "buffer-thinning-help" : undefined}
          />
          3.21 MIDI thinning
        </label>
      )}
      {available && onChangeThin && thin && (
        <p
          id="buffer-thinning-help"
          className="text-[10px] leading-snug text-notator-text-dim"
        >
          Keep the last of rapid control, pressure, program and bend changes.
        </p>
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
              {packets ? "Keep with SysEx" : "Keep take"}
            </button>
          </div>
        ) : (
          <p className="text-notator-text">No empty tracks in this pattern.</p>
        ))}
    </div>
  );
}
