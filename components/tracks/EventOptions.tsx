"use client";

import { useState } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import {
  eventTypes,
  eventType,
  type EventType,
  type EventFilter,
} from "@/lib/notator/event-list";
import type { EventInfo } from "@/lib/son-parser/types";

const button = "notator-btn rounded px-3 py-1.5 text-xs";
const primary = button + " text-notator-cyan";

export function EventComment({
  event,
  position,
  close,
  save,
}: {
  event: EventInfo;
  position: string;
  close: () => void;
  save: (text: string) => void;
}) {
  const [text, setText] = useState(event.comment ?? "");
  const [error, setError] = useState("");
  function commit(value: string) {
    try {
      save(value);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The comment could not be saved.",
      );
    }
  }
  return (
    <NativeDialog
      open
      onClose={close}
      title="Event comment"
      subtitle={event.kind + " · " + position}
      onKeyDown={(e) => e.stopPropagation()}
      widthClass="w-[460px]"
      id="event-comment"
      footer={
        <>
          {event.comment && (
            <button
              className={button + " mr-auto"}
              type="button"
              onClick={() => commit("")}
            >
              Remove comment
            </button>
          )}
          <button type="button" className={button} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            className={primary}
            form="event-comment-form"
            disabled={!text.trim()}
          >
            Save comment
          </button>
        </>
      }
    >
      <form
        id="event-comment-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) commit(text);
        }}
      >
        <label className="block space-y-1.5 text-xs">
          <span>Comment</span>
          <input
            data-dialog-focus
            type="text"
            className="block w-full rounded border border-notator-border bg-notator-bg px-2 py-2 text-notator-text"
            aria-describedby="event-comment-hint"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError("");
            }}
            maxLength={80}
            placeholder={
              event.status === 12
                ? "e.g. Funk bass 3"
                : "Add a label to this event"
            }
          />
        </label>
        <p
          id="event-comment-hint"
          className="mt-2 leading-relaxed text-notator-text-muted"
        >
          Saved in the song with this event. Up to 80 encoded Atari bytes. Hide
          comments to edit the MIDI values.
        </p>
        {error && (
          <p role="alert" className="mt-2 text-notator-red">
            {error}
          </p>
        )}
      </form>
    </NativeDialog>
  );
}

const groups: Record<string, EventType[]> = {
  All: [...eventTypes],
  Notes: ["Note on", "Note off"],
  Controllers: ["Control"],
  Program: ["Program"],
  "Pressure / Bend": ["Channel pressure", "Poly pressure", "Pitch bend"],
  Commands: ["Commands"],
  Score: ["Score"],
  Other: ["SysEx", "Loop", "Other"],
};

interface DisplayOptions {
  filter: EventFilter;
  releases: boolean;
  comments: boolean;
  global: boolean;
}

export function EventDisplay({
  events,
  arranged,
  value,
  close,
  save,
}: {
  events: EventInfo[];
  arranged: boolean;
  value: DisplayOptions;
  close: () => void;
  save: (next: DisplayOptions) => void;
}) {
  const [types, setTypes] = useState(() => {
    const f = value.filter;
    const t = new Set(typeof f === "string" ? groups[f] : f);
    if (!value.releases) t.delete("Note off");
    return t;
  });
  const [comments, showComments] = useState(value.comments);
  const [global, showGlobal] = useState(value.global);
  const [counts] = useState(() => {
    const byType = new Map<EventType, number>();
    for (const e of events) {
      const k = eventType(e);
      byType.set(k, 1 + (byType.get(k) ?? 0));
    }
    return byType;
  });
  function finish() {
    const releases = types.has("Note off");
    const all = types.size === eventTypes.length - Number(!releases);
    save({ filter: all ? "All" : types, releases, comments, global });
  }
  return (
    <NativeDialog
      open
      title="Event list display"
      subtitle="Hidden events still play"
      id="event-display"
      onKeyDown={(e) => e.stopPropagation()}
      onClose={close}
      widthClass="w-[460px]"
      footer={
        <>
          <button className={button} type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className={primary}
            onClick={finish}
            disabled={!types.size}
          >
            Apply
          </button>
        </>
      }
    >
      <div className="flex items-center gap-1.5">
        <span className="mr-auto font-semibold">Show events</span>
        <button
          type="button"
          data-dialog-focus
          className={button}
          onClick={() => setTypes(new Set(eventTypes))}
        >
          All
        </button>
        <button
          type="button"
          className={button}
          onClick={() => setTypes(new Set())}
        >
          None
        </button>
      </div>
      <div className="my-2 grid grid-cols-2 gap-x-3">
        {eventTypes.map((k) => (
          <label key={k} className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              checked={types.has(k)}
              onChange={(e) => {
                const next = new Set(types);
                if (e.target.checked) next.add(k);
                else next.delete(k);
                setTypes(next);
              }}
            />
            {k}
            <span className="ml-auto text-notator-text-muted tabular-nums">
              {(counts.get(k) ?? 0).toLocaleString()}
            </span>
          </label>
        ))}
      </div>
      <div className="space-y-2 border-t border-notator-border pt-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={comments}
            onChange={(e) => showComments(e.target.checked)}
          />
          Show comments instead of MIDI values
        </label>
        {arranged && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={global}
              onChange={(e) => showGlobal(e.target.checked)}
            />
            Show global positions in the song
          </label>
        )}
        {arranged && global && (
          <p className="text-notator-text-muted">
            File ticks stay relative to the source track. Changing a source
            event affects every occurrence.
          </p>
        )}
      </div>
    </NativeDialog>
  );
}
