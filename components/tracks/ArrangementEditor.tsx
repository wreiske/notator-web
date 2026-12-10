"use client";

/**
 * Arrangement editor: the song's list of pattern entries on chains a-d,
 * with each entry's transpose, track mutes and name, as in Notator's
 * arrange mode.
 */

import { useState } from "react";
import type { ArrangeEntryEdit } from "@/lib/son-parser/types";

interface ArrangementEditorProps {
  entries: ArrangeEntryEdit[];
  ticksPerMeasure: number;
  onUpdate: (index: number, entry: ArrangeEntryEdit) => void;
  onInsert: (entry: ArrangeEntryEdit) => void;
  onDelete: (index: number) => void;
  onClose: () => void;
}

const CHAINS = ["a", "b", "c", "d"];

function Field({
  value,
  min,
  max,
  width = 44,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  width?: number;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right tabular-nums text-notator-text"
      style={{ width }}
      value={draft ?? value}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        const v = Math.max(min, Math.min(max, Math.round(Number(draft))));
        setDraft(null);
        if (Number.isFinite(v) && v !== value) onCommit(v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

export function ArrangementEditor({
  entries,
  ticksPerMeasure,
  onUpdate,
  onInsert,
  onDelete,
  onClose,
}: ArrangementEditorProps) {
  const lastTick = entries.reduce((m, e) => Math.max(m, e.tick), 0);

  return (
    <div className="notator-dialog-overlay" onClick={onClose} id="arrangement-overlay">
      <div
        className="notator-channel-map-dialog"
        style={{ width: 860 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="notator-dialog-titlebar">
          <span className="flex-1 font-bold tracking-wider">
            Arrangement ({entries.length} entries)
          </span>
          <button className="notator-dialog-close" onClick={onClose} id="arrangement-close">
            ✕
          </button>
        </div>

        <div className="channel-map-scroll" style={{ maxHeight: "65vh" }}>
          <table className="w-full text-[10px]" id="arrangement-table">
            <thead>
              <tr className="text-left text-notator-text-dim">
                <th className="px-2 py-1">BAR</th>
                <th className="px-2 py-1">CHAIN</th>
                <th className="px-2 py-1">PATTERN</th>
                <th className="px-2 py-1">NAME</th>
                <th className="px-2 py-1">TRANSP</th>
                <th className="px-2 py-1">MUTED TRACKS 1–16</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr
                  key={`${i}:${e.tick}:${e.chain}`}
                  className="border-t border-notator-border/40 hover:bg-notator-surface-hover"
                >
                  <td className="px-2 py-0.5">
                    <Field
                      value={Math.floor(e.tick / ticksPerMeasure) + 1}
                      min={1}
                      max={1300}
                      onCommit={(bar) =>
                        onUpdate(i, {
                          ...e,
                          tick: (bar - 1) * ticksPerMeasure + (e.tick % ticksPerMeasure),
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-0.5">
                    <select
                      className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
                      value={e.chain}
                      onChange={(ev) => onUpdate(i, { ...e, chain: Number(ev.target.value) })}
                    >
                      {CHAINS.map((c, n) => (
                        <option key={c} value={n}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-0.5">
                    <Field
                      value={e.pattern}
                      min={0}
                      max={99}
                      onCommit={(pattern) => onUpdate(i, { ...e, pattern })}
                    />
                    {e.pattern === 0 && (
                      <span className="ml-1 text-notator-text-dim">stop</span>
                    )}
                  </td>
                  <td className="px-2 py-0.5">
                    <input
                      className="w-24 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
                      defaultValue={e.name.trimEnd()}
                      maxLength={9}
                      onBlur={(ev) => {
                        if (ev.target.value !== e.name.trimEnd())
                          onUpdate(i, { ...e, name: ev.target.value });
                      }}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") (ev.target as HTMLInputElement).blur();
                        ev.stopPropagation();
                      }}
                    />
                  </td>
                  <td className="px-2 py-0.5">
                    <Field
                      value={e.transpose}
                      min={-63}
                      max={64}
                      onCommit={(transpose) => onUpdate(i, { ...e, transpose })}
                    />
                  </td>
                  <td className="px-2 py-0.5">
                    <div className="flex gap-px">
                      {Array.from({ length: 16 }, (_, t) => {
                        const muted = ((e.muteMask >> t) & 1) === 1;
                        return (
                          <button
                            key={t}
                            title={`Track ${t + 1}${muted ? " (muted)" : ""}`}
                            onClick={() => onUpdate(i, { ...e, muteMask: e.muteMask ^ (1 << t) })}
                            className={`h-4 w-4 border text-[8px] leading-none ${
                              muted
                                ? "border-notator-red bg-notator-red/30 text-notator-red"
                                : "border-notator-border text-notator-text-dim"
                            }`}
                          >
                            {t + 1}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-2 py-0.5 text-right">
                    <button
                      className="text-notator-red"
                      title="Delete entry"
                      onClick={() => onDelete(i)}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center gap-2 border-t border-notator-border px-3 py-2 text-[10px]">
          <button
            className="notator-btn rounded border-notator-accent px-2 py-1 text-notator-accent"
            id="arrangement-add"
            onClick={() =>
              onInsert({
                pattern: 1,
                tick:
                  entries.length === 0
                    ? 0
                    : (Math.floor(lastTick / ticksPerMeasure) + 4) * ticksPerMeasure,
                chain: 0,
                transpose: 0,
                muteMask: 0,
                upbeatTicks: 0,
                name: "",
              })
            }
          >
            Add entry
          </button>
          <span className="text-notator-text-dim">
            An entry plays until the next entry on the same chain. Pattern 0 stops the chain.
          </span>
        </div>
      </div>
    </div>
  );
}
