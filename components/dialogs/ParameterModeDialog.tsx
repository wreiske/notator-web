"use client";

import type { TimingScope, Track, TrackParams } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput, CommitTextInput } from "@/components/ui/CommitInput";
import { portLetter } from "@/lib/notator/format";

interface ParameterModeDialogProps {
  open: boolean;
  patternIndex: number;
  patternName: string;
  tracks: Track[];
  mutedTracks: Set<number>;
  soloedTracks: Set<number>;
  delayInMs?: boolean;
  onChangeParams: (trackIndex: number, params: TrackParams) => void;
  onLoopChange: (trackIndex: number, beats: number) => void;
  onRenameTrack: (trackIndex: number, name: string) => void;
  onToggleMute: (trackIndex: number) => void;
  onToggleSolo: (trackIndex: number) => void;
  onQuantize: (trackIndex: number, quantizeIndex: number, scope: TimingScope) => void;
  onGroove: (trackIndex: number, groove: number, scope: TimingScope) => void;
  onOpenOutputFilter: (trackIndex: number) => void;
  onClose: () => void;
}

const QUANTIZE_LABELS = [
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

const GROOVE_LABELS = [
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

const COMPRESS_OPTIONS: [number, string][] = [
  [-2, "-1:4"],
  [-1, "-1:2"],
  [0, "---"],
  [1, "1:2"],
  [2, "1:4"],
  [3, "1:8"],
  [4, "fix"],
];

const cellSelect =
  "rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text disabled:opacity-40";

/**
 * Notator SL 3.21 `Options -> Parameter Mode` (`CR3 0x9b`, shortcut `X`):
 * full-pattern spreadsheet of all 16 (or 32) tracks' playback parameters.
 */
export function ParameterModeDialog({
  open,
  patternIndex,
  patternName,
  tracks,
  mutedTracks,
  soloedTracks,
  delayInMs = false,
  onChangeParams,
  onLoopChange,
  onRenameTrack,
  onToggleMute,
  onToggleSolo,
  onQuantize,
  onGroove,
  onOpenOutputFilter,
  onClose,
}: ParameterModeDialogProps) {
  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={`Parameter Mode — Pattern ${patternIndex}${patternName ? ` (${patternName})` : ""}`}
      subtitle="Edit playback, routing, quantize and filter parameters across all tracks in the active pattern."
      widthClass="w-[96vw] max-w-6xl"
      id="parameter-mode-dialog"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] font-bold text-white"
        >
          Done
        </button>
      }
    >
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="parameter-mode-caption"
        className="max-h-[65dvh] overflow-auto rounded border border-notator-border bg-notator-bg-deep"
      >
        <table className="w-full border-separate border-spacing-0 font-mono text-[10px] tabular-nums">
          <caption id="parameter-mode-caption" className="sr-only">
            Track parameters for Pattern {patternIndex}
          </caption>
          <thead className="sticky top-0 z-20 bg-notator-surface text-[9px] font-bold uppercase text-notator-text-muted">
            <tr>
              <th scope="col" className="sticky left-0 z-30 border-b border-r border-notator-border bg-notator-surface px-2 py-1.5 text-left">
                Track
              </th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-center">M / S</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-left">Port</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">Ch</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-center">ChF</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-left">Quant</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-left">Groove</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">Trsp</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">Vel</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-left">Comp</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">
                {delayInMs ? "Dly(t)" : "Delay"}
              </th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">Loop</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">Low</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-right">High</th>
              <th scope="col" className="border-b border-notator-border px-1.5 py-1.5 text-center">Filter</th>
            </tr>
          </thead>
          <tbody>
            {tracks.map((track, idx) => {
              const p = track.params;
              const disabled = p.ghostOf !== 0;
              const groove = p.groove > 127 ? p.groove - 256 : p.groove;
              const blockedCount = [1, 2, 3, 4, 5, 6, 7].filter(
                (b) => (p.eventFilter >> b) & 1,
              ).length;
              const isMuted = mutedTracks.has(idx);
              const isSoloed = soloedTracks.has(idx);
              return (
                <tr
                  key={track.slot}
                  className="border-b border-notator-border/40 hover:bg-notator-surface-hover"
                >
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-b border-r border-notator-border/60 bg-notator-panel px-2 py-1 text-left font-normal whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="w-5 text-right font-bold text-notator-text-dim">
                        {track.trackIndex + 1}
                      </span>
                      <CommitTextInput
                        aria-label={`Track ${track.trackIndex + 1} name`}
                        value={track.name}
                        maxLength={8}
                        disabled={disabled}
                        onCommit={(name) => onRenameTrack(idx, name)}
                        className="w-20 rounded border border-notator-border/60 bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text"
                      />
                    </div>
                  </th>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-center whitespace-nowrap">
                    <div className="inline-flex gap-0.5">
                      <button
                        type="button"
                        aria-pressed={isMuted}
                        onClick={() => onToggleMute(idx)}
                        className={`rounded border px-1 py-0.5 text-[9px] font-bold ${
                          isMuted
                            ? "border-notator-red bg-notator-red/20 text-notator-red"
                            : "border-notator-border bg-notator-bg text-notator-text-dim"
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        aria-pressed={isSoloed}
                        onClick={() => onToggleSolo(idx)}
                        className={`rounded border px-1 py-0.5 text-[9px] font-bold ${
                          isSoloed
                            ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                            : "border-notator-border bg-notator-bg text-notator-text-dim"
                        }`}
                      >
                        S
                      </button>
                    </div>
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1">
                    <select
                      aria-label={`Track ${track.trackIndex + 1} port`}
                      value={p.port ?? 0}
                      disabled={disabled}
                      onChange={(e) =>
                        onChangeParams(idx, { ...p, port: Number(e.target.value) })
                      }
                      className={cellSelect}
                    >
                      {[0, 1, 2, 3, 4, 5].map((port) => (
                        <option key={port} value={port}>
                          {portLetter(port)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} channel`}
                      value={p.channel}
                      min={0}
                      max={16}
                      width={44}
                      disabled={disabled}
                      onCommit={(channel) => onChangeParams(idx, { ...p, channel })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-center">
                    <input
                      aria-label={`Track ${track.trackIndex + 1} channel filter`}
                      type="checkbox"
                      checked={!!p.channelFilter}
                      disabled={disabled}
                      onChange={(e) =>
                        onChangeParams(idx, { ...p, channelFilter: e.target.checked })
                      }
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1">
                    <select
                      aria-label={`Track ${track.trackIndex + 1} quantize`}
                      value={p.quantize}
                      disabled={disabled}
                      onChange={(e) => onQuantize(idx, Number(e.target.value), "track")}
                      className={cellSelect}
                    >
                      {QUANTIZE_LABELS.map((lbl, v) => (
                        <option key={v} value={v}>
                          {lbl}
                        </option>
                      ))}
                      {Array.from({ length: 8 }, (_, i) => (
                        <option key={i + 11} value={i + 11}>
                          Ad{i + 1}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1">
                    <select
                      aria-label={`Track ${track.trackIndex + 1} groove`}
                      value={groove}
                      disabled={disabled}
                      onChange={(e) => onGroove(idx, Number(e.target.value), "track")}
                      className={cellSelect}
                    >
                      <option value={0}>---</option>
                      {GROOVE_LABELS.map((lbl, i) => (
                        <option key={lbl} value={-(i + 1)}>
                          {lbl}
                        </option>
                      ))}
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i} value={i + 1}>
                          U{i + 1}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} transpose`}
                      value={p.transpose}
                      min={-96}
                      max={96}
                      width={48}
                      disabled={disabled}
                      onCommit={(transpose) => onChangeParams(idx, { ...p, transpose })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} velocity`}
                      value={p.velocity}
                      min={-127}
                      max={127}
                      width={48}
                      disabled={disabled}
                      onCommit={(velocity) => onChangeParams(idx, { ...p, velocity })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1">
                    <select
                      aria-label={`Track ${track.trackIndex + 1} compression`}
                      value={p.compress}
                      disabled={disabled}
                      onChange={(e) =>
                        onChangeParams(idx, { ...p, compress: Number(e.target.value) })
                      }
                      className={cellSelect}
                    >
                      {COMPRESS_OPTIONS.map(([v, lbl]) => (
                        <option key={v} value={v}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} delay`}
                      value={p.delay}
                      min={-768}
                      max={768}
                      width={52}
                      disabled={disabled}
                      onCommit={(delay) => onChangeParams(idx, { ...p, delay })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} loop beats`}
                      value={p.loopLen}
                      min={0}
                      max={4000}
                      width={52}
                      disabled={disabled}
                      onCommit={(beats) => onLoopChange(idx, beats)}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} lowest note`}
                      value={p.lowestNote}
                      min={0}
                      max={127}
                      width={46}
                      disabled={disabled}
                      onCommit={(lowestNote) => onChangeParams(idx, { ...p, lowestNote })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-right">
                    <CommitNumberInput
                      aria-label={`Track ${track.trackIndex + 1} highest note`}
                      value={p.highestNote}
                      min={0}
                      max={127}
                      width={46}
                      disabled={disabled}
                      onCommit={(highestNote) => onChangeParams(idx, { ...p, highestNote })}
                    />
                  </td>
                  <td className="border-b border-notator-border/40 px-1.5 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => onOpenOutputFilter(idx)}
                      className={`rounded border px-1.5 py-0.5 text-[9px] ${
                        blockedCount > 0
                          ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                          : "border-notator-border bg-notator-bg text-notator-text-dim"
                      }`}
                    >
                      {blockedCount > 0 ? `${blockedCount} blk` : "All"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </NativeDialog>
  );
}
