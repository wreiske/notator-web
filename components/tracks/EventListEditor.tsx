"use client";

import { StepInputBar, type StepHost } from "@/components/tracks/StepInputBar";

import { useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import type {
  EventEdit,
  EventSnapshot,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  eventPosition,
  filterEvents,
  filters,
  FIRST_TICK,
  LAST_TICK,
  type Filter,
} from "@/lib/notator/event-list";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput } from "@/components/ui/CommitInput";
import { EventComposer, EventFields } from "./EventFields";

interface EventListEditorProps {
  stepHost?: StepHost;
  trackName: string;
  drumNames?: string[];
  snapshot: EventSnapshot;
  signatures: SignatureChange[];
  cursor: number;
  onApply: (edit: EventEdit) => { snapshot: EventSnapshot; index: number };
  onReload: () => void;
  onClose: () => void;
}

const PAGE = 100;
const button =
  "notator-btn inline-flex items-center justify-center gap-1.5 rounded px-2 py-1 text-[11px] disabled:opacity-35";
const select =
  "min-h-7 rounded border border-notator-border bg-notator-bg px-2 py-1 text-[11px] text-notator-text";

export function EventListEditor({
  stepHost,
  trackName,
  drumNames,
  snapshot,
  signatures,
  cursor,
  onApply,
  onReload,
  onClose,
}: EventListEditorProps) {
  const { events, fileTickScale: scale } = snapshot;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [channel, setChannel] = useState(-1);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [delta, setDelta] = useState(192 * scale);
  const [inserting, setInserting] = useState(false);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () =>
      filterEvents(
        events,
        filter,
        query,
        channel,
        scale,
        signatures,
        drumNames,
      ),
    [events, filter, query, channel, scale, signatures, drumNames],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = shown.slice(current * PAGE, (current + 1) * PAGE);
  const movable = rows.filter((e) => e.movable);
  const all = !!movable.length && movable.every((e) => selected.has(e.index));
  const selection = Array.from(selected);
  const startTick = selection.length
    ? events[selection[0]]?.fileTick
    : events[focus]?.fileTick;
  const toggle = (indices: number[], include: boolean) => {
    const next = new Set(selected);
    for (const i of indices)
      if (include) next.add(i);
      else next.delete(i);
    setSelected(next);
  };
  const jump = (n = 0) => {
    setPage(n);
    if (list.current) list.current.scrollTop = 0;
  };
  const reset = () => {
    setSelected(new Set());
    setFocus(-1);
    jump();
  };
  const clearFilters = () => {
    setQuery("");
    setFilter("All");
    setChannel(-1);
    reset();
  };
  function edit(command: EventEdit) {
    try {
      const { snapshot: next, index } = onApply(command);
      setError("");
      if (snapshot.revision === next.revision) return;
      setSelected(new Set());
      setFocus(index);
      const moved =
        command.kind === "shift" ||
        command.kind === "insert" ||
        (command.kind === "set" && command.field === "fileTick");
      if (index >= 0 && moved) {
        const filtered = filterEvents(
          next.events,
          filter,
          query,
          channel,
          scale,
          signatures,
          drumNames,
        );
        const pos = filtered.findIndex((e) => e.index === index);
        if (pos < 0) {
          clearFilters();
          setFocus(index);
        }
        setPage(Math.floor((pos < 0 ? index : pos) / PAGE));
        requestAnimationFrame(() =>
          list.current
            ?.querySelector(`[data-event="${index}"]`)
            ?.scrollIntoView({ block: "nearest" }),
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The edit could not be applied.",
      );
    }
  }
  return (
    <NativeDialog
      open
      onClose={onClose}
      title={`Events · ${trackName}`}
      subtitle={`${events.length.toLocaleString()} events · ${192 * scale} ticks per quarter`}
      widthClass="w-[1000px]"
      bodyClassName="p-0 flex flex-col"
      id="event-list-dialog"
      closeButtonId="event-list-close"
      footer={
        <>
          {stepHost && !inserting && <StepInputBar host={{...stepHost, update:(state,note)=>{
            if (note) {
              setSelected(new Set());
              setFocus(-1);
            }
            stepHost.update(state,note);
          }}} tick={startTick} compact/>}
          {inserting && (
            <EventComposer
              scale={scale}
              at={Math.min(LAST_TICK, startTick ?? Math.round(cursor * scale))}
              signatures={signatures}
              onEdit={edit}
            />
          )}
          <div className="flex w-full flex-wrap items-center gap-2">
            <button
              type="button"
              className={button + " border-notator-accent text-notator-accent"}
              aria-expanded={inserting}
              onClick={() => setInserting(!inserting)}
            >
              <Plus size={14} />
              {inserting ? "Hide insert" : "Insert event"}
            </button>
            <button
              type="button"
              className={button}
              onClick={() => edit({ kind: "undo" })}
              disabled={!snapshot.canUndo}
              title="Swap this track with Notator Undo"
            >
              <Undo2 size={14} />
              Undo / Redo
            </button>
            <span className="hidden text-[10px] text-notator-text-muted lg:inline">
              Tick 0 starts bar 1. Moving a note keeps its length.
            </span>
            <button
              type="button"
              className={button + " ml-auto"}
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-notator-border bg-notator-surface/60 px-3 py-2">
        <label className="relative min-w-32 flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute top-2 left-2 text-notator-text-muted"
          />
          <input
            type="search"
            aria-label="Search events"
            className={select + " w-full pl-7"}
            placeholder="Find key, controller, position or text"
            value={query}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
          />
        </label>
        <select
          aria-label="Event type filter"
          className={select}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as Filter);
            reset();
          }}
        >
          {filters.map((f) => (
            <option key={f} value={f}>
              {f === "All" ? "All events" : f}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by source channel"
          className={select}
          value={channel}
          onChange={(e) => {
            setChannel(Number(e.target.value));
            reset();
          }}
        >
          <option value={-1}>All channels</option>
          {Array.from({ length: 16 }, (_, i) => (
            <option key={i} value={i}>
              Ch {i + 1}
            </option>
          ))}
        </select>
        <span className="tabular-nums text-notator-text-dim">
          {shown.length.toLocaleString()} shown
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous page"
              className={button}
              disabled={!current}
              onClick={() => jump(current - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="tabular-nums">
              {current + 1} / {pages}
            </span>
            <button
              type="button"
              aria-label="Next page"
              className={button}
              disabled={current + 1 >= pages}
              onClick={() => jump(current + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
      {selection.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-notator-border bg-notator-accent/5 px-3 py-2">
          <span className="font-semibold text-notator-accent">
            {selection.length} selected
          </span>
          <label>
            Shift{" "}
            <CommitNumberInput
              value={delta}
              min={FIRST_TICK - LAST_TICK}
              max={LAST_TICK - FIRST_TICK}
              width={76}
              ariaLabel="Shift by file ticks"
              onCommit={setDelta}
            />{" "}
            ticks
          </label>
          <button
            type="button"
            className={button}
            disabled={!delta}
            onClick={() =>
              edit({ kind: "shift", copy: false, delta, indices: selection })
            }
          >
            Move
          </button>
          <button
            type="button"
            className={button}
            onClick={() =>
              edit({ kind: "shift", copy: true, delta, indices: selection })
            }
          >
            <Copy size={12} />
            Copy
          </button>
          <button
            type="button"
            className={button + " text-notator-red"}
            onClick={() => edit({ kind: "delete", indices: selection })}
          >
            <Trash2 size={12} />
            Delete
          </button>
          <span className="text-[10px] text-notator-text-dim">
            Paired notes include both ends.
          </span>
          <button
            type="button"
            className={button + " ml-auto"}
            onClick={() => setSelected(new Set())}
          >
            Clear
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-notator-border px-3 py-2 text-notator-red"
        >
          {error}
          <button
            type="button"
            className={button}
            onClick={() => {
              onReload();
              setError("");
              reset();
            }}
          >
            Reload events
          </button>
        </div>
      )}
      <div
        className="min-h-24 max-h-[58dvh] flex-1 overflow-auto overscroll-contain"
        ref={list}
      >
        <table
          className="w-full min-w-[765px] text-left text-[11px] tabular-nums"
          id="event-list-table"
        >
          <thead className="sticky top-0 z-10 bg-notator-surface text-[10px] text-notator-text-dim">
            <tr>
              <th className="w-7 px-2 py-2">
                <input
                  type="checkbox"
                  aria-label="Select editable events on this page"
                  checked={all}
                  disabled={!movable.length}
                  onChange={(e) =>
                    toggle(
                      movable.map((v) => v.index),
                      e.target.checked,
                    )
                  }
                />
              </th>
              {[
                "Position",
                "File tick",
                "Event",
                "Ch",
                "Key / No.",
                "Value",
                "Details",
                "",
              ].map((h, i) => (
                <th key={i} className="px-2 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr
                key={e.index}
                data-event={e.index}
                className={`border-t border-notator-border/50 ${selected.has(e.index) ? "bg-notator-accent/10" : focus === e.index ? "bg-notator-cyan/5" : "hover:bg-notator-surface-hover"}`}
              >
                <td className="px-2">
                  <input
                    type="checkbox"
                    aria-label={`Select event ${e.index}`}
                    disabled={!e.movable}
                    checked={selected.has(e.index)}
                    onChange={(v) => toggle([e.index], v.target.checked)}
                  />
                </td>
                <td className="whitespace-nowrap px-2 text-notator-text-dim">
                  {eventPosition(e.fileTick, scale, signatures)}
                </td>
                <td className="px-2">
                  <CommitNumberInput
                    width={76}
                    min={FIRST_TICK}
                    max={LAST_TICK}
                    value={e.fileTick}
                    disabled={!e.movable}
                    ariaLabel={`Event ${e.index} file tick`}
                    onCommit={(value) =>
                      edit({
                        kind: "set",
                        index: e.index,
                        field: "fileTick",
                        value,
                      })
                    }
                  />
                </td>
                <td
                  className={`whitespace-nowrap px-2 font-semibold ${e.commandValue != null ? "text-notator-amber" : e.note ? "text-notator-accent" : "text-notator-text"}`}
                >
                  {e.kind}
                </td>
                <EventFields
                  event={e}
                  partner={e.partner == null ? undefined : events[e.partner]}
                  drumNames={drumNames}
                  onEdit={edit}
                />
                <td className="px-2 text-right">
                  <button
                    type="button"
                    title={
                      !e.movable
                        ? "Use the dedicated editor"
                        : e.partner != null
                          ? "Delete the note and its release"
                          : "Delete event"
                    }
                    aria-label={`Delete event ${e.index}`}
                    disabled={!e.movable}
                    className="rounded p-1.5 text-notator-text-muted hover:enabled:text-notator-red disabled:opacity-25"
                    onClick={() => edit({ kind: "delete", indices: [e.index] })}
                  >
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td
                  colSpan={9}
                  className="px-3 py-8 text-center text-notator-text-dim"
                >
                  {events.length ? (
                    <>
                      No matching events.{" "}
                      <button
                        type="button"
                        className="text-notator-accent underline"
                        onClick={clearFilters}
                      >
                        Reset filters
                      </button>
                    </>
                  ) : (
                    "No events yet. Choose Insert event to begin."
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </NativeDialog>
  );
}
