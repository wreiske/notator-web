"use client";

/**
 * Event list: every event of a track (notes, controllers, program changes,
 * pitch bends, pseudo events), editable field by field like Notator's event
 * editor. Built on shared NativeDialog + SegmentedControl + CommitInput.
 */

import { useMemo, useState } from "react";
import type { EventChange, EventInfo } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput, CommitTextInput } from "@/components/ui/CommitInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { midiNoteName } from "@/lib/notator/format";

interface EventListEditorProps {
  trackName: string;
  drumNames?:string[];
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

const FILTERS: { key: string; label: string; test: (e: EventInfo) => boolean }[] = [
  { key: "0", label: "All", test: () => true },
  { key: "1", label: "Notes", test: (e) => e.status === 8 || e.status === 9 },
  { key: "2", label: "Control", test: (e) => e.status === 11 },
  { key: "3", label: "Program", test: (e) => e.status === 12 },
  { key: "4", label: "Pitch / Press", test: (e) => [10, 13, 14].includes(e.status) },
  { key: "5", label: "Other", test: (e) => e.status < 8 || e.status === 15 },
];

const INSERTABLE = [
  { status: 11, label: "Control" },
  { status: 12, label: "Program" },
  { status: 14, label: "Pitch Wheel" },
  { status: 13, label: "Channel Pressure" },
  { status: 10, label: "Poly Pressure" },
];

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

const TEXT_SUBTYPES = [59, 60, 61];
const PAGE = 200;

export function EventListEditor({
  trackName,
  drumNames,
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
  const [newStatus, setNewStatus] = useState(11);
  const [symbolText, setSymbolText] = useState("");
  const newSymbol = newStatus < 0 ? SYMBOLS[-1 - newStatus] : null;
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
    <NativeDialog
      open
      onClose={onClose}
      title={`Event List — ${trackName}`}
      subtitle={`${events.length} events`}
      widthClass="w-[820px]"
      bodyClassName="p-0 flex flex-col"
      id="event-list-dialog"
      closeButtonId="event-list-close"
      footer={
        <div className="flex w-full flex-wrap items-center gap-2 text-[10px]">
          <label htmlFor="event-insert-kind" className="text-notator-text-muted">INSERT</label>
          <select
            className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-notator-text"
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
              className="w-28 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-notator-text"
              value={symbolText}
              onChange={(e) => setSymbolText(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              id="event-insert-text"
            />
          )}
          <span className="text-notator-text-dim">BAR</span>
          <CommitNumberInput
            value={newBar}
            min={1}
            max={999}
            width={48}
            ariaLabel="Insert at bar"
            onCommit={setNewBar}
          />
          <button
            type="button"
            className="notator-btn rounded border-notator-accent bg-notator-accent/15 px-2.5 py-1 text-notator-accent hover:bg-notator-highlight hover:text-white disabled:opacity-30"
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
          <button
            type="button"
            onClick={onClose}
            className="notator-btn ml-auto rounded border-notator-border bg-notator-bg px-3 py-1 text-notator-text-dim"
          >
            Done
          </button>
        </div>
      }
    >
      {/* Filter bar + Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-notator-border bg-notator-surface/60 px-3 py-2">
        <SegmentedControl
          ariaLabel="Event type filter"
          value={String(filter)}
          onChange={(v) => {
            setFilter(Number(v));
            setPage(0);
          }}
          options={FILTERS.map((f) => ({ value: f.key, label: f.label }))}
        />
        <span className="flex items-center gap-1 text-[10px] text-notator-text-dim">
          <button
            type="button"
            className="notator-btn rounded border-notator-border px-2 py-0.5 disabled:opacity-30"
            disabled={current === 0}
            aria-label="Previous page"
            onClick={() => setPage(current - 1)}
          >
            ◀
          </button>
          <span className="tabular-nums">
            {current + 1}/{pages}
          </span>
          <button
            type="button"
            className="notator-btn rounded border-notator-border px-2 py-0.5 disabled:opacity-30"
            disabled={current >= pages - 1}
            aria-label="Next page"
            onClick={() => setPage(current + 1)}
          >
            ▶
          </button>
        </span>
      </div>

      {/* Scrollable table */}
      <div
        className="flex-1 overflow-x-auto"
        role="region"
        aria-label="Track events table"
        tabIndex={0}
      >
        <table className="w-full min-w-[600px] text-[10px]" id="event-list-table">
          <thead className="sticky top-0 bg-notator-surface text-left text-notator-text-dim">
            <tr className="border-b border-notator-border">
              <th className="px-2 py-1.5">POSITION</th>
              <th className="px-2 py-1.5">TICK</th>
              <th className="px-2 py-1.5">EVENT</th>
              <th className="px-2 py-1.5">CH</th>
              <th className="px-2 py-1.5">ONE</th>
              <th className="px-2 py-1.5">TWO</th>
              <th className="px-2 py-1.5">INFO</th>
              <th className="px-2 py-1.5" />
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
                  <CommitNumberInput
                    value={e.tick}
                    min={0}
                    max={1040000}
                    width={64}
                    disabled={!e.editable || e.note}
                    ariaLabel={`Event ${e.index} tick`}
                    onCommit={(tick) => onUpdate(e.index, { tick })}
                  />
                </td>
                <td className="px-2 py-0.5 font-bold text-notator-accent">
                  {e.kind}
                </td>
                <td className="px-2 py-0.5">
                  <CommitNumberInput
                    value={e.channel + 1}
                    min={1}
                    max={16}
                    width={38}
                    disabled={!e.editable || e.note || e.status === 7}
                    ariaLabel={`Event ${e.index} channel`}
                    onCommit={(v) => onUpdate(e.index, { channel: v - 1 })}
                  />
                </td>
                <td className="px-2 py-0.5">
                  <CommitNumberInput
                    value={e.data1}
                    min={0}
                    max={127}
                    width={44}
                    disabled={!e.editable || e.note || e.status === 7}
                    ariaLabel={`Event ${e.index} data1`}
                    onCommit={(data1) => onUpdate(e.index, { data1 })}
                  />
                </td>
                <td className="px-2 py-0.5">
                  <CommitNumberInput
                    value={e.data2}
                    min={e.note ? 1 : 0}
                    max={127}
                    width={44}
                    disabled={
                      !e.editable ||
                      (e.note && (e.status === 8 || e.data2 === 0))
                    }
                    ariaLabel={`Event ${e.index} data2`}
                    onCommit={(data2) => onUpdate(e.index, { data2 })}
                  />
                </td>
                <td className="px-2 py-0.5 text-notator-text-dim">
                  {e.status === 7 && TEXT_SUBTYPES.includes(e.data1) ? (
                    <CommitTextInput
                      value={e.text ?? ""}
                      maxLength={80}
                      className="min-w-[120px] w-full"
                      ariaLabel={`Event ${e.index} symbol text`}
                      onCommit={(text) => onSymbolText(e.index, text)}
                    />
                  ) : (
                    (e.text ??
                    (e.status === 8 || e.status === 9 || e.status === 10
                      ? drumNames?.[e.data1]?.trim()||midiNoteName(e.data1)
                      : e.extRecords > 0
                        ? `+${e.extRecords} records`
                        : ""))
                  )}
                </td>
                <td className="px-2 py-0.5 text-right">
                  <button
                    type="button"
                    className="px-1 text-notator-red disabled:opacity-30"
                    disabled={e.status === 4 || e.note}
                    title={
                      e.note
                        ? "Notes are edited in the Piano Roll / Score Editor"
                        : "Delete event"
                    }
                    aria-label={`Delete event ${e.index}`}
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
                  className="px-2 py-6 text-center text-notator-text-dim"
                >
                  No events match this filter
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </NativeDialog>
  );
}
