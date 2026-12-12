"use client";

import { useState } from "react";
import type { FittimeState } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface FittimeDialogProps {
  open: boolean;
  initialTempo: number;
  leftLocator: number;
  rightLocator: number;
  smpteFps: number;
  fileTickScale: number;
  onComputeEndTick: (state: FittimeState, code: number) => FittimeState;
  onComputeTempo: (
    state: FittimeState,
    editedSmpte: boolean,
    code: number,
  ) => FittimeState;
  onInsertTempoEvent: (state: FittimeState) => FittimeState | null;
  onSetSongTempo: (state: FittimeState) => void;
  onClose: () => void;
}

const FPS_OPTIONS: [number, string][] = [
  [0, "24 fps (Film)"],
  [1, "25 fps (PAL / EBU)"],
  [2, "29.97 fps (Drop)"],
  [3, "30 fps (NTSC)"],
];

export function FittimeDialog({
  open,
  initialTempo,
  leftLocator,
  rightLocator,
  smpteFps,
  fileTickScale,
  onComputeEndTick,
  onComputeTempo,
  onInsertTempoEvent,
  onSetSongTempo,
  onClose,
}: FittimeDialogProps) {
  const [rate, setRate] = useState(smpteFps);
  const fpsVal = rate === 0 ? 24 : rate === 1 ? 25 : 30;
  const [state, setState] = useState<FittimeState>({
    startTick: leftLocator,
    endTick: rightLocator > leftLocator ? rightLocator : leftLocator + 768 * 4,
    smpteSubframes: fpsVal * 80 * 4,
    tempo10000: Math.round(initialTempo * 10000),
  });
  const [status, setStatus] = useState<string | null>(null);

  const validTempo = state.tempo10000 >= 250000 && state.tempo10000 <= 2500000;
  const validRange =
    state.startTick >= 0 &&
    state.endTick > state.startTick &&
    state.endTick * fileTickScale <= 0xffffe - 7680;
  const step = 1 / fileTickScale;
  const seconds = state.smpteSubframes / (fpsVal * 80);

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Options — Fittime Calculator"
      subtitle="SMPTE Film/Video Sync"
      widthClass="w-[500px]"
      id="fittime-dialog"
      footer={
        <>
          <button
            type="button"
            disabled={!validTempo || !validRange}
            onClick={() => {
              const next = onInsertTempoEvent(state);
              if (next) {
                setState(next);
                setStatus("Inserted P_USER tempo event and advanced range");
              } else {
                setStatus(
                  "Choose an editable source track in the current pattern.",
                );
              }
            }}
            className="notator-btn rounded border-notator-cyan/70 bg-notator-cyan/15 px-3 py-1 text-[10px] text-notator-cyan"
          >
            Insert Tempo Event
          </button>
          <button
            type="button"
            disabled={!validTempo}
            onClick={() => {
              onSetSongTempo(state);
              setStatus(
                `Set song tempo to ${(state.tempo10000 / 10000).toFixed(4)} BPM`,
              );
            }}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] text-white"
            id="btn-fittime-apply-tempo"
          >
            Set Song Tempo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded border border-notator-border bg-notator-surface px-2.5 py-1.5">
          <label htmlFor="fit-frame-rate" className="text-notator-text-muted">
            SMPTE Frame Rate
          </label>
          <select
            id="fit-frame-rate"
            value={rate}
            onChange={(e) => {
              const code = Number(e.target.value);
              setState({
                ...state,
                smpteSubframes: Math.round(
                  seconds * (code === 0 ? 24 : code === 1 ? 25 : 30) * 80,
                ),
              });
              setRate(code);
            }}
            className="rounded border border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] text-notator-text"
          >
            {FPS_OPTIONS.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <p className="text-[11px] text-notator-text-dim">
          The calculator uses its own frame rate. Your saved Sync Reference
          keeps its original rate.
          {rate === 2 &&
            " Fittime uses nominal 30 fps for drop-frame calculations."}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 rounded border border-notator-border/60 bg-notator-surface/50 p-2">
            <span className="text-[9px] uppercase text-notator-text-dim">
              Start Tick
            </span>
            <input
              type="number"
              min={0}
              step={step}
              value={state.startTick}
              onChange={(e) =>
                setState({ ...state, startTick: Number(e.target.value) })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-right font-bold tabular-nums text-notator-text"
            />
          </label>
          <label className="flex flex-col gap-1 rounded border border-notator-border/60 bg-notator-surface/50 p-2">
            <span className="text-[9px] uppercase text-notator-text-dim">
              End Tick
            </span>
            <input
              type="number"
              min={0}
              step={step}
              value={state.endTick}
              onChange={(e) =>
                setState({ ...state, endTick: Number(e.target.value) })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-right font-bold tabular-nums text-notator-text"
            />
          </label>
          <label className="flex flex-col gap-1 rounded border border-notator-border/60 bg-notator-surface/50 p-2">
            <span className="text-[9px] uppercase text-notator-text-dim">
              Duration (seconds)
            </span>
            <input
              type="number"
              step="0.1"
              min={0.1}
              value={Number(seconds.toFixed(3))}
              onChange={(e) =>
                setState({
                  ...state,
                  smpteSubframes: Math.max(
                    1,
                    Math.round(Number(e.target.value) * fpsVal * 80),
                  ),
                })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-right font-bold tabular-nums text-notator-cyan"
            />
          </label>
          <label className="flex flex-col gap-1 rounded border border-notator-border/60 bg-notator-surface/50 p-2">
            <span className="text-[9px] uppercase text-notator-text-dim">
              Tempo (BPM)
            </span>
            <input
              type="number"
              step="0.0001"
              min={25}
              max={250}
              value={Number((state.tempo10000 / 10000).toFixed(4))}
              onChange={(e) =>
                setState({
                  ...state,
                  tempo10000: Math.round(Number(e.target.value) * 10000),
                })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-right font-bold tabular-nums text-notator-accent"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!validRange || state.smpteSubframes < 1}
            onClick={() => {
              const res = onComputeTempo(state, true, rate);
              setState(res);
              setStatus(
                `Computed Tempo: ${(res.tempo10000 / 10000).toFixed(4)} BPM`,
              );
            }}
            className="notator-btn rounded border-notator-border-bright bg-notator-surface py-1.5 text-[10px] text-notator-text hover:border-notator-accent"
          >
            Calculate Tempo from Duration
          </button>
          <button
            type="button"
            disabled={
              !validTempo || state.startTick < 0 || state.smpteSubframes < 1
            }
            onClick={() => {
              const res = onComputeEndTick(state, rate);
              setState(res);
              setStatus(`Computed End Tick: ${res.endTick}`);
            }}
            className="notator-btn rounded border-notator-border-bright bg-notator-surface py-1.5 text-[10px] text-notator-text hover:border-notator-accent"
          >
            Calculate End Tick from Tempo
          </button>
        </div>

        {status && (
          <div className="rounded border border-notator-cyan/40 bg-notator-cyan/10 px-2.5 py-1.5 text-[10px] text-notator-cyan">
            {status}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
