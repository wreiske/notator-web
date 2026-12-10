"use client";

/** Editable track parameter box: what Notator shows left of the track list. */

import { useState } from "react";
import type { TrackParams } from "@/lib/son-parser/types";

interface TrackParamsEditorProps {
  params: TrackParams;
  /** Loop length in quarter notes, 0 = off */
  loopBeats: number;
  disabled?: boolean;
  onChange: (params: TrackParams) => void;
  onLoopChange: (beats: number) => void;
  /** Quantize the track: 0-9 = 1/4 .. 1/96, 10 = off, 11-18 = Adaptive Groove sets */
  onQuantize: (index: number) => void;
  /** Groove the track: negative = built-in, 1-16 = user, 0 = none */
  onGroove: (groove: number) => void;
}

const COMPRESS: [number, string][] = [
  [-2, "-1:4"],
  [-1, "-1:2"],
  [0, "---"],
  [1, "1:2"],
  [2, "1:4"],
  [3, "1:8"],
  [4, "fix"],
];

const QUANTIZE = ["1/4", "1/6", "1/8", "1/12", "1/16", "1/24", "1/32", "1/48", "1/64", "1/96", "off"];
const GROOVES = [
  "16 A", "16 B", "16 C", "16 D", "16 E", "16 F", "8 A", "8 B", "8 C", "8 D",
  "8 E", "8 F", "8-12", "1216", "five", "sept", "nine", "Free",
];
const selectClass =
  "rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text disabled:opacity-40";

function Num({
  id,
  value,
  min,
  max,
  disabled,
  onCommit,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="number"
      className="w-14 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px] tabular-nums text-notator-text disabled:opacity-40"
      value={draft ?? value}
      min={min}
      max={max}
      disabled={disabled}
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

export function TrackParamsEditor({
  params,
  loopBeats,
  disabled,
  onChange,
  onLoopChange,
  onQuantize,
  onGroove,
}: TrackParamsEditorProps) {
  // The header byte is unsigned; grooves below zero are the built-in ones.
  const groove = params.groove > 127 ? params.groove - 256 : params.groove;
  const row = (label: string, control: React.ReactNode) => (
    <div className="flex items-center justify-between border-t border-notator-border/50 px-3 py-1 text-[10px]">
      <span className="text-notator-text-dim">{label}</span>
      {control}
    </div>
  );
  return (
    <div id="track-params-editor">
      {row(
        "CHANNEL (0 = ORIGINAL)",
        <Num id="param-channel" value={params.channel} min={0} max={16} disabled={disabled}
          onCommit={(channel) => onChange({ ...params, channel })} />,
      )}
      {row(
        "QUANTIZE",
        <select
          id="param-quantize"
          className={selectClass}
          value={params.quantize}
          disabled={disabled}
          onChange={(e) => onQuantize(Number(e.target.value))}
        >
          {QUANTIZE.map((label, v) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
          {Array.from({ length: 8 }, (_, i) => (
            <option key={i + 11} value={i + 11}>
              Adaptive {i + 1}
            </option>
          ))}
        </select>,
      )}
      {row(
        "GROOVE",
        <select
          id="param-groove"
          className={selectClass}
          value={groove}
          disabled={disabled}
          onChange={(e) => onGroove(Number(e.target.value))}
        >
          <option value={0}>---</option>
          {GROOVES.map((label, i) => (
            <option key={label} value={-(i + 1)}>
              {label}
            </option>
          ))}
          {Array.from({ length: 16 }, (_, i) => (
            <option key={i} value={i + 1}>
              User {i + 1}
            </option>
          ))}
          {(groove < -18 || groove > 16) && (
            <option value={groove} disabled>
              {groove}
            </option>
          )}
        </select>,
      )}
      {row(
        "TRANSPOSE",
        <Num id="param-transpose" value={params.transpose} min={-96} max={96} disabled={disabled}
          onCommit={(transpose) => onChange({ ...params, transpose })} />,
      )}
      {row(
        "VELO +/-",
        <Num id="param-velocity" value={params.velocity} min={-127} max={127} disabled={disabled}
          onCommit={(velocity) => onChange({ ...params, velocity })} />,
      )}
      {row(
        "COMPRESS",
        <select
          id="param-compress"
          className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text disabled:opacity-40"
          value={params.compress}
          disabled={disabled}
          onChange={(e) => onChange({ ...params, compress: Number(e.target.value) })}
        >
          {COMPRESS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>,
      )}
      {row(
        "DELAY (TICKS)",
        <Num id="param-delay" value={params.delay} min={-768} max={768} disabled={disabled}
          onCommit={(delay) => onChange({ ...params, delay })} />,
      )}
      {row(
        "LOOP (BEATS, 0 = OFF)",
        <Num id="param-loop" value={loopBeats} min={0} max={4000} disabled={disabled}
          onCommit={onLoopChange} />,
      )}
      {row(
        "MUTED IN FILE",
        <input
          id="param-muted"
          type="checkbox"
          checked={params.muted}
          disabled={disabled}
          onChange={(e) => onChange({ ...params, muted: e.target.checked })}
        />,
      )}
    </div>
  );
}
