"use client";

import { useState } from "react";

/** The sequencer counts all sixteen passes even when a layer is silent.
 * Choosing a layer is separate from deleting it. */
export function CycleLayers({
  state,
  onDelete,
}: {
  state: number;
  onDelete: (index: number) => void;
}) {
  const [pick, setPick] = useState<number | null>(null);
  if (state < 0)
    return (
      <p className="text-[10px] text-notator-text-dim">
        Original channels · layers unavailable
      </p>
    );
  const index = state & 15;
  const mask = state >>> 4;
  const names = Array.from({ length: 16 }, (_, i) => i);
  const occupied = names.filter((i) => mask & (1 << i));
  const active = pick != null && occupied.includes(pick) ? pick : null;
  return (
    <div className="space-y-1.5 rounded border border-notator-border bg-notator-panel p-1.5 text-[10px] text-notator-text">
      <div className="flex items-center justify-between gap-1 tabular-nums">
        <strong aria-live="polite">Layer {index + 1} of 16</strong>
        <span className="text-notator-text-dim">{occupied.length} used</span>
      </div>
      <div aria-hidden className="flex h-2 gap-px overflow-hidden rounded-sm">
        {names.map((i) => (
          <span
            key={i}
            className={`flex-1 ${i === index ? "bg-notator-red" : occupied.includes(i) ? "bg-notator-cyan" : "bg-notator-border"}`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        <select
          aria-label="Choose a layer to remove"
          disabled={!occupied.length}
          value={active ?? ""}
          onChange={(e) =>
            setPick(e.target.value === "" ? null : Number(e.target.value))
          }
          className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-1 py-1 text-notator-text"
        >
          <option value="">{occupied.length ? "Choose…" : "Empty"}</option>
          {occupied.map((i) => (
            <option key={i} value={i}>
              Layer {i + 1}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={active === null}
          className="notator-btn border-notator-border px-1 py-1 font-semibold disabled:opacity-50"
          onClick={() => {
            if (active !== null) {
              onDelete(active);
              setPick(null);
            }
          }}
          title="Remove only the chosen layer. The loop keeps playing."
        >
          Remove
        </button>
      </div>
      <p className="leading-snug text-notator-text-dim">
        Undo clears this layer and steps back one.
      </p>
    </div>
  );
}
