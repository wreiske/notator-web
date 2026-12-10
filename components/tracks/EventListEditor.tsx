"use client";

/**
 * Event list: every event of a track (notes, controllers, program changes,
 * pitch bends, pseudo events), editable field by field like Notator's event
 * editor. Edits go straight to the document through the callbacks.
 */

import { useMemo, useState } from "react";
import type { EventChange, EventInfo } from "@/lib/son-parser/types";

interface EventListEditorProps {
  trackName: string;
  events: EventInfo[];
  ticksPerBeat: number;
  ticksPerMeasure: number;
  onUpdate: (index: number, change: EventChange) => void;
  onInsert: (
    status: number,
    tick: number,
    data1: number,
    data2: number,
    channel: number,
  ) => void;
  onDelete: (index: number) => void;
  /** Create a score symbol (P_USER 58-75). */
  onInsertSymbol: (symbol: NewSymbolInput) => void;
  /** Replace a symbol's text; empty text deletes Text, Chord and Lyrics. */
  onSymbolText: (index: number, text: string) => void;
  onClose: () => void;
}

export interface NewSymbolInput {
  subtype: number;
  tick: number;
  value: number;
  text: string | null;
  lengthTicks: number;
  kind: number;
}

const FILTERS: { label: string; test: (e: EventInfo) => boolean }[] = [
  { label: "All", test: () => true },
  { label: "Notes", test: (e) => e.status === 8 || e.status === 9 },
  { label: "Control", test: (e) => e.status === 11 },
  { label: "Program", test: (e) => e.status === 12 },
  { label: "Pitch / Pressure", test: (e) => [10, 13, 14].includes(e.status) },
  { label: "Other", test: (e) => e.status < 8 || e.status === 15 },
];

const INSERTABLE = [
  { status: 11, label: "Control" },
  { status: 12, label: "Program" },
  { status: 14, label: "Pitch Wheel" },
  { status: 13, label: "Channel Pressure" },
  { status: 10, label: "Poly Pressure" },
];

/** Score symbols that can be created without the score, as in Notator's
 *  event list. Slurs and lines get a one-bar length. */
const SYMBOLS: {
  label: string;
  subtype: number;
  value: number;
  kind?: number;
  text?: boolean;
  line?: boolean;
}[] = [
  { label: "Text", subtype: 60, value: 0, text: true },
  { label: "Lyrics", subtype: 61, value: 0, text: true },
  { label: "Chord", subtype: 59, value: 0, text: true },
  { label: "Dynamics", subtype: 62, value: 0 },
  { label: "Trill", subtype: 66, value: 0 },
  { label: "Accent", subtype: 67, value: 0x16 },
  { label: "Slur", subtype: 64, value: 0x38, line: true },
  { label: "Crescendo", subtype: 65, value: 0x40, kind: 1, line: true },
  { label: "Decrescendo", subtype: 65, value: 0x40, kind: 2, line: true },
  {
    label: "Repeat Ending",
    subtype: 65,
    value: 0x40,
    kind: 3,
    line: true,
    text: true,
  },
  { label: "Repeat Bar", subtype: 68, value: 1 },
];
/** Subtypes whose text is edited in the INFO column. */
const TEXT_SUBTYPES = [59, 60, 61];

/** A text field that commits on blur or Enter. */
function TextCell({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      type="text"
      maxLength={80}
      className="w-full min-w-[120px] rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

const PAGE = 200;
const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

function noteName(n: number): string {
  return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}

/** A number field that commits on blur or Enter. */
function NumCell({
  value,
  min,
  max,
  disabled,
  onCommit,
  width = 44,
}: {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (v: number) => void;
  width?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Math.max(min, Math.min(max, Math.round(Number(draft))));
    setDraft(null);
    if (Number.isFinite(v) && v !== value) onCommit(v);
  };
  return (
    <input
      type="number"
      className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right tabular-nums text-notator-text disabled:opacity-40"
      style={{ width }}
      value={draft ?? value}
      min={min}
      max={max}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

export function EventListEditor({
  trackName,
  events,
  ticksPerBeat,
  ticksPerMeasure,
  onUpdate,
  onInsert,
  onDelete,
  onInsertSymbol,
  onSymbolText,
  onClose,
}: EventListEditorProps) {
  const [filter, setFilter] = useState(0);
  const [page, setPage] = useState(0);
  // Negative values select a score symbol (-1 - index into SYMBOLS).
  const [newStatus, setNewStatus] = useState(11);
  const [symbolText, setSymbolText] = useState("");
  const newSymbol = newStatus < 0 ? SYMBOLS[-1 - newStatus] : null;
  // Notes are pairs of events and are added in the note editor.
  const [newBar, setNewBar] = useState(1);

  const shown = useMemo(
    () => events.filter(FILTERS[filter].test),
    [events, filter],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = shown.slice(current * PAGE, current * PAGE + PAGE);

  const position = (tick: number) => {
    const bar = Math.floor(tick / ticksPerMeasure);
    const rest = tick % ticksPerMeasure;
    return `${bar + 1}.${Math.floor(rest / ticksPerBeat) + 1}.${String(rest % ticksPerBeat).padStart(3, "0")}`;
  };

  return (
    <div
      className="notator-dialog-overlay"
      onClick={onClose}
      id="event-list-overlay"
    >
      <div
        className="notator-channel-map-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="notator-dialog-titlebar">
          <span className="flex-1 font-bold tracking-wider">
            Event List — {trackName} ({events.length} events)
          </span>
          <button
            className="notator-dialog-close"
            onClick={onClose}
            id="event-list-close"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-notator-border px-3 py-2 text-[10px]">
          {FILTERS.map((f, i) => (
            <button
              key={f.label}
              onClick={() => {
                setFilter(i);
                setPage(0);
              }}
              className={`notator-btn rounded px-2 py-1 ${
                i === filter
                  ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                  : "border-notator-border text-notator-text-dim"
              }`}
            >
              {f.label}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-1 text-notator-text-dim">
            <button
              className="notator-btn rounded border-notator-border px-2 py-1 disabled:opacity-30"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              ◀
            </button>
            {current + 1}/{pages}
            <button
              className="notator-btn rounded border-notator-border px-2 py-1 disabled:opacity-30"
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
            >
              ▶
            </button>
          </span>
        </div>

        <div className="channel-map-scroll" style={{ maxHeight: "60vh" }}>
          <table className="w-full text-[10px]" id="event-list-table">
            <thead>
              <tr className="text-left text-notator-text-dim">
                <th className="px-2 py-1">POSITION</th>
                <th className="px-2 py-1">TICK</th>
                <th className="px-2 py-1">EVENT</th>
                <th className="px-2 py-1">CH</th>
                <th className="px-2 py-1">ONE</th>
                <th className="px-2 py-1">TWO</th>
                <th className="px-2 py-1">INFO</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr
                  key={e.index}
                  className="border-t border-notator-border/40 hover:bg-notator-surface-hover"
                >
                  <td className="px-2 py-0.5 tabular-nums text-notator-text-dim">
                    {position(e.tick)}
                  </td>
                  <td className="px-2 py-0.5">
                    <NumCell
                      value={e.tick}
                      min={0}
                      max={1040000}
                      width={64}
                      disabled={!e.editable || e.note}
                      onCommit={(tick) => onUpdate(e.index, { tick })}
                    />
                  </td>
                  <td className="px-2 py-0.5 font-bold text-notator-accent">
                    {e.kind}
                  </td>
                  <td className="px-2 py-0.5">
                    <NumCell
                      value={e.channel + 1}
                      min={1}
                      max={16}
                      width={36}
                      disabled={!e.editable || e.note || e.status === 7}
                      onCommit={(v) => onUpdate(e.index, { channel: v - 1 })}
                    />
                  </td>
                  <td className="px-2 py-0.5">
                    <NumCell
                      value={e.data1}
                      min={0}
                      max={127}
                      disabled={!e.editable || e.note || e.status === 7}
                      onCommit={(data1) => onUpdate(e.index, { data1 })}
                    />
                  </td>
                  <td className="px-2 py-0.5">
                    <NumCell
                      value={e.data2}
                      min={e.note ? 1 : 0}
                      max={127}
                      disabled={
                        !e.editable ||
                        (e.note && (e.status === 8 || e.data2 === 0))
                      }
                      onCommit={(data2) => onUpdate(e.index, { data2 })}
                    />
                  </td>
                  <td className="px-2 py-0.5 text-notator-text-dim">
                    {e.status === 7 && TEXT_SUBTYPES.includes(e.data1) ? (
                      <TextCell
                        value={e.text ?? ""}
                        onCommit={(text) => onSymbolText(e.index, text)}
                      />
                    ) : (
                      (e.text ??
                      (e.status === 8 || e.status === 9 || e.status === 10
                        ? noteName(e.data1)
                        : e.extRecords > 0
                          ? `+${e.extRecords} records`
                          : ""))
                    )}
                  </td>
                  <td className="px-2 py-0.5 text-right">
                    <button
                      className="text-notator-red disabled:opacity-30"
                      disabled={e.status === 4 || e.note}
                      title={
                        e.note
                          ? "Notes are edited in the note editor"
                          : "Delete event"
                      }
                      onClick={() => onDelete(e.index)}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-2 py-4 text-center text-notator-text-dim"
                  >
                    No events
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center gap-2 border-t border-notator-border px-3 py-2 text-[10px]">
          <span className="text-notator-text-dim">INSERT</span>
          <select
            className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
            value={newStatus}
            onChange={(e) => setNewStatus(Number(e.target.value))}
            id="event-insert-kind"
          >
            {INSERTABLE.map((k) => (
              <option key={k.status} value={k.status}>
                {k.label}
              </option>
            ))}
            <optgroup label="Score symbols">
              {SYMBOLS.map((k, i) => (
                <option key={k.label} value={-1 - i}>
                  {k.label}
                </option>
              ))}
            </optgroup>
          </select>
          {newSymbol?.text && (
            <input
              type="text"
              maxLength={80}
              placeholder={newSymbol.subtype === 65 ? "1." : "text"}
              className="w-28 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
              value={symbolText}
              onChange={(e) => setSymbolText(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              id="event-insert-text"
            />
          )}
          <span className="text-notator-text-dim">AT BAR</span>
          <NumCell value={newBar} min={1} max={999} onCommit={setNewBar} />
          <button
            className="notator-btn rounded border-notator-accent px-2 py-1 text-notator-accent disabled:opacity-30"
            id="event-insert"
            disabled={
              !!newSymbol?.text &&
              newSymbol.subtype !== 65 &&
              symbolText.trim() === ""
            }
            onClick={() =>
              newSymbol
                ? onInsertSymbol({
                    subtype: newSymbol.subtype,
                    tick: (newBar - 1) * ticksPerMeasure,
                    value: newSymbol.value,
                    text: newSymbol.text ? symbolText : null,
                    lengthTicks: newSymbol.line ? ticksPerMeasure : 0,
                    kind: newSymbol.kind ?? 0,
                  })
                : onInsert(
                    newStatus,
                    (newBar - 1) * ticksPerMeasure,
                    newStatus === 11 ? 7 : 0,
                    newStatus === 14 ? 64 : newStatus === 12 ? 0 : 100,
                    0,
                  )
            }
          >
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
