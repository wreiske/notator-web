"use client";

import { useState } from "react";
import { CycleLayers } from "./CycleLayers";
import type { SignatureChange } from "@/lib/son-parser/types";
import { formatNotatorPos, parseNotatorPos } from "@/lib/notator/format";

interface TransportControlsPanelProps {
  /** Song-absolute tick in Arrange mode, or pattern tick in Pattern mode */
  getSongTick: () => number;
  signatures?: SignatureChange[];
  fileTickScale?: number;
  leftLocator: number;
  rightLocator: number;
  cycleEnabled: boolean;
  autodropEnabled: boolean;
  recordArmed: boolean;
  punchActive: boolean;
  recordingActive: boolean;
  recordingLayers?: number;
  onDeleteLayer?: (index:number) => void;
  cycleReplace?: boolean;
  onChangeCycleReplace?: (replace:boolean) => void;
  recordMode?: "overdub" | "fresh" | "tempo";
  countInBars?: number;
  countInBeatsRemaining?: number;
  stepInputActive?: boolean;
  stepInputTicks?: number;
  hasUndo: boolean;
  undoLabel?: string;
  playbackState: "stopped" | "playing" | "paused";
  // Callbacks
  onSetLeftLocator: (tick: number) => void;
  onSetRightLocator: (tick: number) => void;
  onGotoLocator: (tick: number) => void;
  onToggleCycle: () => void;
  onToggleAutodrop: () => void;
  onDrop: () => void;
  onUndo: () => void;
  onTogglePunch: () => void;
  onToggleRecord: () => void;
  onChangeRecordMode?: (mode: "overdub" | "fresh" | "tempo") => void;
  onChangeCountInBars?: (bars: number) => void;
  onToggleStepInput?: () => void;
  onChangeStepTicks?: (ticks: number) => void;
  onStepInputRest?: () => void;
  onStepBars: (delta: number) => void;
  onStepBeats: (delta: number) => void;
  onStart: () => void;
  onCont: () => void;
  onStop: () => void;
}

function LocatorBox({
  id,
  label,
  tick,
  active,
  signatures,
  fileTickScale,
  onSetCurrent,
  onGoto,
  onCommit,
}: {
  id: string;
  label: string;
  tick: number;
  active: boolean;
  signatures?: SignatureChange[];
  fileTickScale: number;
  onSetCurrent: () => void;
  onGoto: () => void;
  onCommit: (tick: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const pos = formatNotatorPos(tick, signatures, fileTickScale);
  const parsed = parseNotatorPos(draft, signatures, fileTickScale);

  const commit = () => {
    setEditing(false);
    if (parsed !== null) onCommit(parsed);
  };

  return (
    <div className="border-b border-notator-border/40">
      <div className="flex items-center justify-between px-2.5 pt-1 pb-0.5">
        <span className="text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onGoto}
            className="text-[8px] font-bold text-notator-text-dim hover:text-notator-cyan"
            title={`Jump playback to ${label}`}
            id={`goto-${id}`}
          >
            GO
          </button>
          <button
            type="button"
            onClick={onSetCurrent}
            className="text-[8px] font-bold text-notator-accent hover:text-notator-accent-hover"
            title={`Set ${label} to current position`}
            id={`set-${id}`}
          >
            SET
          </button>
        </div>
      </div>
      <div className="px-2.5 pb-1.5">
        {editing ? (
          <input
            type="text"
            autoFocus
            value={draft}
            aria-label={label + " bar.beat.16th.tick"}
            aria-invalid={parsed === null}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && parsed !== null) commit();
              if (e.key === "Escape") setEditing(false);
              e.stopPropagation();
            }}
            placeholder="bar.beat.16.tick"
            className="w-full rounded border border-notator-accent aria-invalid:border-red-500 bg-notator-bg px-1.5 py-0.5 text-center text-xs font-bold tabular-nums text-notator-text outline-none"
            id={`input-${id}`}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(pos.compact);
              setEditing(true);
            }}
            className={`notator-lcd w-full rounded px-1.5 py-1 text-center transition-colors hover:border-notator-accent ${
              active
                ? "border-notator-border-bright bg-notator-surface-active text-notator-text"
                : "text-notator-text-muted"
            }`}
            title="Click to enter BAR.BEAT.16th.TICK"
            id={`display-${id}`}
          >
            <span className="whitespace-pre text-xs font-bold tracking-wider">
              {pos.formatted}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export function TransportControlsPanel({
  getSongTick,
  signatures,
  fileTickScale = 1,
  leftLocator,
  rightLocator,
  cycleEnabled,
  autodropEnabled,
  recordArmed,
  punchActive,
  recordingActive,
  recordingLayers = -1,
  onDeleteLayer,
  cycleReplace = false,
  onChangeCycleReplace,
  recordMode = "overdub",
  countInBars = 0,
  countInBeatsRemaining = 0,
  stepInputActive = false,
  stepInputTicks = 192,
  hasUndo,
  undoLabel,
  playbackState,
  onSetLeftLocator,
  onSetRightLocator,
  onGotoLocator,
  onToggleCycle,
  onToggleAutodrop,
  onDrop,
  onUndo,
  onTogglePunch,
  onToggleRecord,
  onChangeRecordMode,
  onChangeCountInBars,
  onToggleStepInput,
  onChangeStepTicks,
  onStepInputRest,
  onStepBars,
  onStepBeats,
  onStart,
  onCont,
  onStop,
}: TransportControlsPanelProps) {
  return (
    <div
      className="font-mono text-[10px] select-none"
      role="region"
      aria-label="Notator transport controls"
    >
      {/* ── LEFT & RIGHT LOCATORS ── */}
      <LocatorBox
        id="left-locator"
        label="Left Locator"
        tick={leftLocator}
        active={cycleEnabled || autodropEnabled}
        signatures={signatures}
        fileTickScale={fileTickScale}
        onSetCurrent={() => onSetLeftLocator(getSongTick())}
        onGoto={() => onGotoLocator(leftLocator)}
        onCommit={onSetLeftLocator}
      />

      <LocatorBox
        id="right-locator"
        label="Right Locator"
        tick={rightLocator}
        active={cycleEnabled || autodropEnabled}
        signatures={signatures}
        fileTickScale={fileTickScale}
        onSetCurrent={() => onSetRightLocator(getSongTick())}
        onGoto={() => onGotoLocator(rightLocator)}
        onCommit={onSetRightLocator}
      />

      {/* ── AUTODROP / CYCLE ── */}
      <div className="grid grid-cols-2 border-b border-notator-border/40">
        <button
          type="button"
          aria-pressed={autodropEnabled}
          onClick={onToggleAutodrop}
          className={`notator-btn border-r border-notator-border/40 px-1.5 py-2 text-[9px] ${
            autodropEnabled
              ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
              : "border-transparent text-notator-text-dim hover:bg-notator-surface-hover hover:text-notator-text"
          }`}
          title="AUTODROP — Automatically punch recording in/out between Left & Right Locators"
          id="toggle-autodrop"
        >
          AUTODROP
        </button>
        <button
          type="button"
          aria-pressed={cycleEnabled}
          onClick={onToggleCycle}
          className={`notator-btn px-1.5 py-2 text-[9px] ${
            cycleEnabled
              ? "border-notator-accent bg-notator-highlight text-white"
              : "border-transparent text-notator-text-dim hover:bg-notator-surface-hover hover:text-notator-text"
          }`}
          title="CYCLE — Loop playback continuously between Left & Right Locators"
          id="toggle-cycle"
        >
          CYCLE
        </button>
      </div>

      {/* ── DROP / UNDO ── */}
      <div className="grid grid-cols-2 border-b border-notator-border/40">
        <button
          type="button"
          aria-pressed={recordingActive}
          onClick={onDrop}
          className={`notator-btn border-r border-notator-border/40 px-1.5 py-2 text-[10px] ${
            recordingActive
              ? "border-notator-red bg-notator-red/25 text-notator-red animate-pulse"
              : "border-transparent text-notator-text-muted hover:bg-notator-surface-hover hover:text-notator-text"
          }`}
          title="Drop in or out. Merge unless Punch is armed."
          id="btn-drop"
        >
          DROP
        </button>
        <button
          type="button"
          onClick={onUndo}
          disabled={recordingActive && recordingLayers < 0}
          className={`notator-btn px-1.5 py-2 text-[10px] ${
            hasUndo
              ? "border-transparent bg-notator-surface text-notator-cyan hover:bg-notator-surface-hover"
              : "border-transparent text-notator-text-dim hover:bg-notator-surface-hover hover:text-notator-text"
          }`}
          title={
            undoLabel
              ? `UNDO (⌘Z) — ${undoLabel}`
              : "UNDO (⌘Z) — Swap Notator Track Undo Slot 2"
          }
          id="btn-undo"
        >
          UNDO
        </button>
      </div>

      {/* ── PUNCH / RECORD ── */}
      <div className="grid grid-cols-2 border-b border-notator-border/40">
        <button
          type="button"
          aria-pressed={punchActive}
          onClick={onTogglePunch}
          className={`notator-btn border-r border-notator-border/40 px-1.5 py-2 text-[10px] ${
            punchActive
              ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
              : "border-transparent text-notator-text-muted hover:bg-notator-surface-hover hover:text-notator-text"
          }`}
          title="Arm replacement for the next Drop or Autodrop. Empty tracks record immediately."
          id="btn-punch"
        >
          PUNCH
        </button>
        <button
          type="button"
          aria-pressed={recordArmed}
          onClick={onToggleRecord}
          className={`notator-btn px-1.5 py-2 text-[10px] ${
            recordingActive
              ? "border-notator-red bg-notator-red text-notator-text-inverse"
              : recordArmed
                ? "border-notator-red bg-notator-red/25 text-notator-red"
                : "border-transparent text-notator-btn-record/80 hover:bg-notator-red/10 hover:text-notator-red"
          }`}
          title="RECORD (*) — Arm selected track for Web MIDI or keyboard recording"
          id="btn-record"
        >
          RECORD
        </button>
      </div>

      {/* Keyboard mini-synth hint + Rec Mode & Count-In while Record or Punch is armed */}
      {(recordArmed || punchActive || countInBeatsRemaining > 0) && (
        <div className="border-b border-notator-red/40 bg-notator-red/10 px-2 py-1.5 text-[9px] text-notator-red space-y-1">
          <div className="font-bold">
            {countInBeatsRemaining > 0
              ? `● COUNT-IN · ${countInBeatsRemaining}`
              : recordingActive
                ? "● RECORDING"
                : punchActive
                  ? autodropEnabled ? "● PUNCH · LOCATORS" : "● PUNCH · PRESS DROP"
                  : "● REC ARMED"}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {onChangeRecordMode && !punchActive && (
              <select
                id="select-record-mode"
                disabled={recordingActive || countInBeatsRemaining > 0}
                aria-label="Recording mode"
                value={recordMode}
                onChange={(e) =>
                  onChangeRecordMode(
                    e.target.value as "overdub" | "fresh" | "tempo",
                  )
                }
                className="grow rounded border border-notator-red/40 bg-notator-bg px-1 py-0.5 text-[8px] font-bold text-notator-text"
              >
                <option value="overdub">OVERDUB</option>
                <option value="fresh">FRESH</option>
                <option value="tempo">TEMPO REC</option>
              </select>
            )}
            {onChangeCountInBars && (
              <select
                id="select-count-in"
                disabled={recordingActive}
                aria-label="Count-in bars"
                value={countInBars}
                onChange={(e) => onChangeCountInBars(Number(e.target.value))}
                className="grow rounded border border-notator-red/40 bg-notator-bg px-1 py-0.5 text-[8px] font-bold text-notator-text"
              >
                <option value={0}>Pre: 0</option>
                <option value={1}>Pre: 1B</option>
                <option value={2}>Pre: 2B</option>
              </select>
            )}
          </div>
          {cycleEnabled && !punchActive && recordMode !== "tempo" && onChangeCycleReplace && (
            <label className="block space-y-1 text-[10px] text-notator-text-dim">
              <span>On each pass</span>
              <select
                aria-label="Record Cycle mode"
                disabled={recordingActive}
                className="w-full rounded border border-notator-border bg-notator-bg p-1 text-[10px] font-medium text-notator-text"
                value={cycleReplace ? "replace" : "overdub"}
                onChange={e => onChangeCycleReplace(e.target.value === "replace")}
              >
                <option value="overdub">Add a layer</option>
                <option value="replace">Replace from input</option>
              </select>
              {cycleReplace && <span className="block leading-snug">New input replaces the rest of the pass. Silence keeps it.</span>}
            </label>
          )}
          {cycleEnabled && recordingActive && recordMode !== "tempo" && onDeleteLayer &&
            <CycleLayers state={recordingLayers} onDelete={onDeleteLayer} />}
          <p className="text-[10px] leading-snug text-notator-text-dim">
            {recordMode === "tempo" ? "Tempo only on this track" : "MIDI or keys A–K"} · Stop or Drop saves the take.
          </p>
        </div>
      )}

      {/* ── STEP-TIME INPUT (`IN` — C:0x1d1ba) ── */}
      {onToggleStepInput && (
        <div className="border-b border-notator-border/40 px-2 py-1.5 space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              id="btn-step-input"
              aria-pressed={stepInputActive}
              onClick={onToggleStepInput}
              className={`notator-btn flex-1 rounded px-1.5 py-1 text-[9px] font-bold ${
                stepInputActive
                  ? "border-notator-cyan bg-notator-cyan/20 text-notator-cyan"
                  : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
              }`}
              title="Notator Step-Time Input (IN): enter notes/chords via Web MIDI or keys A–K"
            >
              {stepInputActive ? "● STEP IN" : "STEP IN"}
            </button>
            {stepInputActive && onChangeStepTicks && (
              <select
                id="select-step-ticks"
                aria-label="Step input note duration"
                value={stepInputTicks}
                onChange={(e) => onChangeStepTicks(Number(e.target.value))}
                className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[9px] text-notator-text"
              >
                <option value={384}>1/2</option>
                <option value={192}>1/4</option>
                <option value={96}>1/8</option>
                <option value={48}>1/16</option>
                <option value={24}>1/32</option>
              </select>
            )}
            {stepInputActive && onStepInputRest && (
              <button
                type="button"
                id="btn-step-rest"
                onClick={onStepInputRest}
                className="notator-btn rounded border-notator-border bg-notator-bg px-1.5 py-1 text-[9px] text-notator-amber hover:border-notator-amber"
                title="Advance step cursor by a rest (Tab)"
              >
                REST
              </button>
            )}
          </div>
          {stepInputActive && (
            <div className="text-[8px] text-notator-cyan">
              Play MIDI or A–K to step-enter; Tab = Rest.
            </div>
          )}
        </div>
      )}

      {/* ── NAVIGATION: <<< << |< >| >> ── */}
      <div className="border-b border-notator-border/40 px-2 py-1.5">
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => onStepBars(-1)}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1.5 text-[10px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            title="Rewind 1 bar ([)"
            id="nav-fast-back"
          >
            ◀◀
          </button>
          <button
            type="button"
            onClick={() => onStepBeats(-1)}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1.5 text-[10px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            title="Step back 1 beat"
            id="nav-step-back"
          >
            |◀
          </button>
          <button
            type="button"
            onClick={() => onStepBeats(1)}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1.5 text-[10px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            title="Step forward 1 beat"
            id="nav-step-forward"
          >
            ▶|
          </button>
          <button
            type="button"
            onClick={() => onStepBars(1)}
            className="notator-btn rounded border-notator-border bg-notator-bg px-1 py-1.5 text-[10px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            title="Forward 1 bar (])"
            id="nav-fast-forward"
          >
            ▶▶
          </button>
        </div>
      </div>

      {/* ── AUTHENTIC NOTATOR TRANSPORT BLOCK: STOP (tall) + START / CONT ── */}
      <div className="space-y-1.5 px-2.5 py-2">
        <button
          type="button"
          onClick={onStop}
          className={`notator-btn w-full rounded py-2.5 text-xs tracking-widest ${
            playbackState === "stopped"
              ? "border-notator-red bg-notator-red/20 text-notator-red"
              : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-red hover:text-notator-red"
          }`}
          title="STOP (Enter) — Stop in place; press again to rewind to Left Locator / Bar 1"
          id="panel-transport-stop"
        >
          STOP
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onStart}
            className={`notator-btn rounded py-2 text-[10px] ${
              playbackState === "playing"
                ? "border-notator-green bg-notator-green/20 text-notator-green"
                : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-green hover:text-notator-green"
            }`}
            title="START (0) — Start from Left Locator / Bar 1"
            id="panel-transport-start"
          >
            START
          </button>

          <button
            type="button"
            onClick={onCont}
            className={`notator-btn rounded py-2 text-[10px] ${
              playbackState === "paused"
                ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            }`}
            title="CONT (.) — Continue from current position / Pause"
            id="panel-transport-cont"
          >
            {playbackState === "playing" ? "PAUSE" : "CONT"}
          </button>
        </div>
      </div>
    </div>
  );
}
