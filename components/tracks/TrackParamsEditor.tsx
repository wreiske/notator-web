"use client";

/**
 * Editable Track Parameter Box — recreates Atari ST Notator SL 3.21's
 * Track Parameters column (PORT, CHANNEL, CH FILT, QUANTIZE, GROOVE,
 * TRANSPOSE, VELOCITY, COMPRESS, LOOP, DELAY, LOWEST/HIGHEST) plus
 * iconic Notator action buttons (SCORE, EDIT, DO QUANT, EVENTS, MUTE, SOLO, DEFAULT).
 */

import { useState, useEffect, useRef } from "react";
import { timingScope } from "@/lib/notator/timing";
import { ScoreIcon } from "@/components/score/ClefSign";
import type { TrackParams, TimingScope } from "@/lib/son-parser/types";
import { delayTicksToTenthsMs } from "@/lib/son-parser/wasm-adapter";
import { midiNoteName, portLetter } from "@/lib/notator/format";
import { CommitNumberInput } from "@/components/ui/CommitInput";

interface TrackParamsEditorProps {
  params: TrackParams;
  /** Loop length in quarter notes, 0 = off */
  loopBeats: number;
  /** Current song BPM (for `Delay in ms` conversion) */
  tempo?: number;
  /** True when song runs at 1/1536 hi-res ticks */
  hiRes1536?: boolean;
  /** True when `Flags -> Delay in ms` is active */
  delayInMs?: boolean;
  isMuted?: boolean;
  isSoloed?: boolean;
  disabled?: boolean;
  onChange: (params: TrackParams) => void;
  onLoopChange: (beats: number) => void;
  /** Quantize the track: 0-9 = 1/4 .. 1/96, 10 = off, 11-18 = Adaptive Groove sets */
  onQuantize: (index: number, scope: TimingScope) => void;
  /** Groove the track: negative = built-in, 1-16 = user, 0 = none */
  onGroove: (groove: number, scope: TimingScope) => void;
  onOpenScore?: () => void;
  onOpenPianoRoll?: () => void;
  onOpenEventList?: () => void;
  onDoQuantize?: () => void;
  onToggleMute?: () => void;
  onToggleSolo?: () => void;
  onOpenOutputFilter?: () => void;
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

const QUANTIZE = [
  "1/4",
  "1/6",
  "1/8",
  "1/12",
  "1/16",
  "1/24",
  "1/32",
  "1/48",
  "1/64",
  "1/96",
  "off",
];

const GROOVES = [
  "16 A",
  "16 B",
  "16 C",
  "16 D",
  "16 E",
  "16 F",
  "8 A",
  "8 B",
  "8 C",
  "8 D",
  "8 E",
  "8 F",
  "8-12",
  "1216",
  "five",
  "sept",
  "nine",
  "Free",
];

const selectClass =
  "w-24 min-w-0 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text disabled:opacity-40";

export function TrackParamsEditor({
  params,
  loopBeats,
  tempo = 120,
  hiRes1536 = false,
  delayInMs = false,
  isMuted = false,
  isSoloed = false,
  disabled,
  onChange,
  onLoopChange,
  onQuantize,
  onGroove,
  onOpenScore,
  onOpenPianoRoll,
  onOpenEventList,
  onDoQuantize,
  onToggleMute,
  onToggleSolo,
  onOpenOutputFilter,
}: TrackParamsEditorProps) {
  const [delayMsResult, setDelayMsResult] = useState<string | null>(null);
  // Native select change events do not carry the opening modifiers.
  // Multi-track choices always lead to a review before any edits.
  const pendingScope = useRef<TimingScope>("track");
  const scopeProps = {
    title:
      "Shift for the pattern, Alt for the channel, Shift+Alt for this channel across the song",
    onPointerDown: (e: React.PointerEvent) => {
      pendingScope.current = timingScope(e);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      pendingScope.current = timingScope(e);
    },
    onBlur: () => {
      pendingScope.current = "track";
    },
  };
  function choose(value: string, action: TrackParamsEditorProps["onGroove"]) {
    const scope = pendingScope.current;
    pendingScope.current = "track";
    action(Number(value), scope);
  }
  const showDelayMs = delayInMs && params.delay !== 0;

  useEffect(() => {
    if (!showDelayMs) return;
    let active = true;
    delayTicksToTenthsMs(params.delay, Math.round(tempo * 100), hiRes1536)
      .then((tenths) => {
        if (active) setDelayMsResult(`${(tenths / 10).toFixed(1)} ms`);
      })
      .catch(() => {
        if (active) setDelayMsResult(null);
      });
    return () => {
      active = false;
    };
  }, [showDelayMs, params.delay, tempo, hiRes1536]);

  const delayMsLabel = showDelayMs ? delayMsResult : null;

  // Signed byte for built-in grooves
  const groove = params.groove > 127 ? params.groove - 256 : params.groove;

  const row = (label: string, control: React.ReactNode) => (
    <label className="flex items-center justify-between gap-1 border-t border-notator-border/40 px-2 py-0.5 text-[10px] focus-within:bg-notator-surface-hover">
      <span className="shrink-0 text-notator-text-muted">{label}</span>
      {control}
    </label>
  );

  const handleDefault = () => {
    onChange({
      ...params,
      transpose: 0,
      velocity: 0,
      compress: 0,
      delay: 0,
      lowestNote: 0,
      highestNote: 127,
      channelFilter: false,
    });
    if (loopBeats !== 0) onLoopChange(0);
  };

  return (
    <div id="track-params-editor">
      {row(
        "PORT",
        <select
          id="param-port"
          className={selectClass}
          value={params.port ?? 0}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...params, port: Number(e.target.value) })
          }
        >
          {[0, 1, 2, 3, 4, 5].map((p) => (
            <option key={p} value={p}>
              Port {portLetter(p)}
            </option>
          ))}
        </select>,
      )}

      {row(
        "CH (0 = *)",
        <CommitNumberInput
          id="param-channel"
          value={params.channel}
          min={0}
          max={16}
          disabled={disabled}
          onCommit={(channel) => onChange({ ...params, channel })}
        />,
      )}

      {row(
        "CH FILT",
        <input
          id="param-ch-filt"
          type="checkbox"
          checked={!!params.channelFilter}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...params, channelFilter: e.target.checked })
          }
        />,
      )}

      {onOpenOutputFilter &&
        row(
          "OUT FILT",
          <button
            type="button"
            id="btn-param-output-filter"
            onClick={onOpenOutputFilter}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1.5 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            title="Edit per-track MIDI Output Filter"
          >
            {params.eventFilter & 0xFE
              ? `${[1, 2, 3, 4, 5, 6, 7].filter((b) => (params.eventFilter >> b) & 1).length} blocked`
              : "All"}
          </button>,
        )}

      {row(
        "QUANTIZE",
        <select
          id="param-quantize"
          className={selectClass}
          value={params.quantize}
          disabled={disabled}
          {...scopeProps}
          onChange={(e) => choose(e.target.value, onQuantize)}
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
          {...scopeProps}
          onChange={(e) => choose(e.target.value, onGroove)}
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
        "TRANSPOS",
        <CommitNumberInput
          id="param-transpose"
          value={params.transpose}
          min={-96}
          max={96}
          disabled={disabled}
          onCommit={(transpose) => onChange({ ...params, transpose })}
        />,
      )}

      {row(
        "VELOCITY",
        <CommitNumberInput
          id="param-velocity"
          value={params.velocity}
          min={-127}
          max={127}
          disabled={disabled}
          onCommit={(velocity) => onChange({ ...params, velocity })}
        />,
      )}

      {row(
        "COMPRESS",
        <select
          id="param-compress"
          className={selectClass}
          value={params.compress}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...params, compress: Number(e.target.value) })
          }
        >
          {COMPRESS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>,
      )}

      {row(
        delayInMs ? "DELAY (ms)" : "DELAY",
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-1">
          {delayMsLabel && (
            <span className="text-[9px] text-notator-cyan tabular-nums">
              {delayMsLabel}
            </span>
          )}
          <CommitNumberInput
            id="param-delay"
            value={params.delay}
            min={-768}
            max={768}
            disabled={disabled}
            onCommit={(delay) => onChange({ ...params, delay })}
          />
        </span>,
      )}

      {row(
        "LOOP (Q)",
        <CommitNumberInput
          id="param-loop"
          value={loopBeats}
          min={0}
          max={4000}
          disabled={disabled}
          onCommit={onLoopChange}
        />,
      )}

      {row(
        `LOW (${params.lowestNote ? midiNoteName(params.lowestNote) : "---"})`,
        <CommitNumberInput
          id="param-lowest"
          value={params.lowestNote ?? 0}
          min={0}
          max={127}
          disabled={disabled}
          onCommit={(lowestNote) => onChange({ ...params, lowestNote })}
        />,
      )}

      {row(
        `HIGH (${params.highestNote && params.highestNote < 127 ? midiNoteName(params.highestNote) : "---"})`,
        <CommitNumberInput
          id="param-highest"
          value={params.highestNote ?? 127}
          min={0}
          max={127}
          disabled={disabled}
          onCommit={(highestNote) => onChange({ ...params, highestNote })}
        />,
      )}

      {row(
        "FILE MUTE",
        <input
          id="param-muted"
          type="checkbox"
          checked={params.muted}
          disabled={disabled}
          onChange={(e) => onChange({ ...params, muted: e.target.checked })}
        />,
      )}

      {/* ── ICONIC NOTATOR ACTION BUTTONS ── */}
      <div className="border-t border-notator-border px-2.5 py-2 space-y-1.5">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={onOpenScore}
            className="notator-btn rounded border-notator-highlight-bright bg-notator-highlight px-1.5 py-1.5 text-[10px] text-white hover:brightness-110"
            title="Open Music Score Editor for this track"
            id="btn-param-score"
          >
            <ScoreIcon /> SCORE
          </button>
          <button
            type="button"
            onClick={onOpenPianoRoll}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1.5 py-1.5 text-[10px] text-notator-text hover:border-notator-accent hover:text-notator-accent"
            title="Open Matrix / Piano Roll Editor"
            id="btn-edit-track"
          >
            EDIT
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={onDoQuantize}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1 text-[9px] text-notator-text-muted hover:border-notator-cyan hover:text-notator-cyan disabled:opacity-40"
            title="Do Quantize — preview a grid on the track or a range"
            id="btn-do-quantize"
          >
            DO QUANT
          </button>
          <button
            type="button"
            onClick={onOpenEventList}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
            title="Open Event List"
            id="open-event-list"
          >
            EVENTS
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            aria-pressed={isMuted}
            onClick={onToggleMute}
            className={`notator-btn rounded px-1 py-1 text-[9px] ${
              isMuted
                ? "border-notator-red bg-notator-red/20 text-notator-red"
                : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
            }`}
            id="detail-mute"
          >
            MUTE
          </button>
          <button
            type="button"
            aria-pressed={isSoloed}
            onClick={onToggleSolo}
            className={`notator-btn rounded px-1 py-1 text-[9px] ${
              isSoloed
                ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
            }`}
            id="detail-solo"
          >
            SOLO
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={handleDefault}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1 text-[9px] text-notator-text-dim hover:border-notator-accent hover:text-notator-text disabled:opacity-40"
            title="Reset Transpose/Velocity/Compress/Delay/Range/Loop to defaults"
            id="btn-param-default"
          >
            DFLT
          </button>
        </div>
      </div>
    </div>
  );
}
