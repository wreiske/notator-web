"use client";

import { useState, useImperativeHandle, useMemo, useEffect, type Ref } from "react";
import type {
  EditedNote,
  GlobalScoreParams,
  PrintPageLayout,
  SignatureChange,
  Track,
  TrackScoreMetadata,
} from "@/lib/son-parser/types";
import type { ScoreOptions, StaffMode } from "@/lib/score/engraver";
import {
  ScoreView,
  type ScoreTheme,
  type ScoreTool,
} from "@/components/score/ScoreView";
import { downloadScore, printScore, type PrintFromLayout } from "./score-output";
import { scoreRange, type PaperSize } from "@/lib/score/pages";
import { useTheme } from "@/components/ui/ThemeSwitcher";
import { formatNotatorPos, midiNoteName } from "@/lib/notator/format";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

interface ScoreEditorModalProps {
  tracks: Track[];
  selectedTrackIndex: number;
  selectedTrackSlot: number;
  signatures?: SignatureChange[];
  totalTicks: number;
  ticksPerMeasure: number;
  currentTick: number;
  isPlaying: boolean;
  songName: string;
  fileTickScale?: number;
  arrangeTranspose?: number;
  trackMetaBySlot?: Record<number, TrackScoreMetadata>;
  printLayout?: PrintPageLayout | null;
  printRef?: Ref<PrintFromLayout>;
  graphics?: GlobalScoreParams;
  typography?: import("@/lib/score/typography").ScoreTypography;
  onSelectTrack: (index: number) => void;
  onSeek: (tick: number) => void;
  onStart: () => void;
  onCont: () => void;
  onStop: () => void;
  onAuditionNote: (pitch: number, velocity: number) => void;
  onInsertNote: (trackSlot: number, note: EditedNote) => void;
  onDeleteNote: (trackSlot: number, tick: number, pitch: number, eventIndex?: number) => void;
  onInsertSymbol: (
    trackSlot: number,
    sym: {
      subtype: number;
      tick: number;
      value: number;
      text: string | null;
      lengthTicks: number;
      kind: number;
    },
  ) => void;
  onDeleteSymbol: (trackSlot: number, symbolIndex: number) => void;
  onOpenScoreLayout?: () => void;
  onInspectNote?: (trackSlot: number, eventIndex: number) => void;
  onClose: () => void;
}

const DURATION_TICKS: Record<string, number> = {
  "note-whole": 768,
  "note-half": 384,
  "note-quarter": 192,
  "note-eighth": 96,
  "note-sixteenth": 48,
  "note-thirtysecond": 24,
  "note-sixtyfourth": 12,
  "rest-quarter": 192,
};

const KEY_OPTIONS: [string, number | null][] = [
  ["Auto Key", null],
  ["C / Am (0)", 0],
  ["G / Em (1♯)", 1],
  ["D / Bm (2♯)", 2],
  ["A / F♯m (3♯)", 3],
  ["E / C♯m (4♯)", 4],
  ["B / G♯m (5♯)", 5],
  ["F♯ / D♯m (6♯)", 6],
  ["C♯ / A♯m (7♯)", 7],
  ["F / Dm (1♭)", -1],
  ["B♭ / Gm (2♭)", -2],
  ["E♭ / Cm (3♭)", -3],
  ["A♭ / Fm (4♭)", -4],
  ["D♭ / B♭m (5♭)", -5],
  ["G♭ / E♭m (6♭)", -6],
  ["C♭ / A♭m (7♭)", -7],
];

const DYNAMICS_LIST = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];

export function ScoreEditorModal({
  tracks,
  selectedTrackIndex,
  selectedTrackSlot,
  signatures,
  totalTicks,
  ticksPerMeasure,
  currentTick,
  isPlaying,
  songName,
  fileTickScale = 1,
  arrangeTranspose = 0,
  trackMetaBySlot,
  printLayout,
  printRef,
  graphics, typography,
  onSelectTrack,
  onSeek,
  onStart,
  onCont,
  onStop,
  onAuditionNote,
  onInsertNote,
  onDeleteNote,
  onInsertSymbol,
  onDeleteSymbol,
  onOpenScoreLayout,
  onInspectNote,
  onClose,
}: ScoreEditorModalProps) {
  const [scope, setScope] = useState<"single" | "full">("single");
  const [layoutMode, setLayoutMode] = useState<"scroll" | "page">("scroll");
  const [staffMode, setStaffMode] = useState<StaffMode>("auto");
  const [displayQuantize, setDisplayQuantize] = useState<number>(0);
  const [keyFifths, setKeyFifths] = useState<number | null>(null);
  const [theme, setTheme] = useState<ScoreTheme>("auto");
  const [zoom, setZoom] = useState<number>(1.05);
  const [catchPlayhead, setCatchPlayhead] = useState(true);
  const [showEventSplit, setShowEventSplit] = useState(false);

  // Palette tool state
  const [activeTool, setActiveTool] = useState<ScoreTool>("select");
  const [voice, setVoice] = useState<number>(0);
  const [dottedNote, setDottedNote] = useState(false);
  const [dynamicLevel, setDynamicLevel] = useState(4); // mf
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  // Inline text prompt dialog for TEXT / LYRICS / CHORD symbols
  const [textPrompt, setTextPrompt] = useState<{
    subtype: number;
    label: string;
    tick: number;
    trackSlot: number;
  } | null>(null);
  const [promptDraft, setPromptDraft] = useState("");

  const { resolvedTheme } = useTheme();
  const [paper, setPaper] = useState<PaperSize>("a4");
  const [useLimits, setUseLimits] = useState(false);
  const [outputError, setOutputError] = useState("");
  const savedRange = useMemo(()=>scoreRange(printLayout),[printLayout]);

  // Close on Escape (unless textPrompt is open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !textPrompt && !e.defaultPrevented && !(e.target instanceof HTMLSelectElement)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, textPrompt]);

  const activeTrack = tracks[selectedTrackIndex] ?? null;
  const activeMeta = activeTrack && trackMetaBySlot?.[activeTrack.trackIndex];
  const displayedTracks = useMemo(() => {
    if (scope === "full") {
      const nonEmpty = tracks.filter((t) => t.events.length > 0);
      return nonEmpty.length > 0 ? nonEmpty : tracks.slice(0, 4);
    }
    return activeTrack ? [activeTrack] : [];
  }, [scope, tracks, activeTrack]);

  const options: ScoreOptions = useMemo(
    () => ({
      staffMode,
      displayQuantize,
      keyFifths,
      fileTickScale,
      arrangeTranspose,
      graphics, typography,
      range: layoutMode === "page" && useLimits ? savedRange : undefined,
    }),
    [staffMode, displayQuantize, keyFifths, fileTickScale, arrangeTranspose, graphics, typography, layoutMode, useLimits, savedRange],
  );

  // Compact event list for the classic Notator split pane
  const splitEvents = useMemo(() => {
    if (!activeTrack || !showEventSplit) return [];
    const list: { tick: number; type: string; detail: string }[] = [];
    for (const ev of activeTrack.events) {
      if (ev.type === "note_on" && ev.velocity > 0) {
        list.push({
          tick: ev.tick,
          type: "NOTE",
          detail: `${midiNoteName(ev.note)}  vel ${ev.velocity}`,
        });
      }
    }
    for (const sym of activeTrack.symbols) {
      list.push({
        tick: sym.tick,
        type: sym.kind.toUpperCase(),
        detail: sym.text || `val=${sym.value}`,
      });
    }
    return list.sort((a, b) => a.tick - b.tick).slice(0, 400);
  }, [activeTrack, showEventSplit]);

  const handlePlaceNote = (tick: number, pitch: number, trackSlot: number, velocity: number, voice?:number) => {
    const baseDur = DURATION_TICKS[activeTool] ?? 192;
    const dur = dottedNote ? Math.round(baseDur * 1.5) : baseDur;
    onInsertNote(trackSlot, {
      start: tick,
      end: tick + dur,
      key: pitch,
      velocity,
      voice,
    });
  };

  const handlePlaceSymbol = (
    tick: number,
    trackSlot: number,
    tool: ScoreTool,
  ) => {
    if (tool === "sym-text") {
      setPromptDraft("");
      setTextPrompt({ subtype: 60, label: "Score Text", tick, trackSlot });
      return;
    }
    if (tool === "sym-lyrics") {
      setPromptDraft("");
      setTextPrompt({ subtype: 61, label: "Lyric Syllable", tick, trackSlot });
      return;
    }
    if (tool === "sym-chord") {
      setPromptDraft("");
      setTextPrompt({
        subtype: 59,
        label: "Chord Symbol (e.g. Cmaj7)",
        tick,
        trackSlot,
      });
      return;
    }
    if (tool === "sym-dynamics") {
      onInsertSymbol(trackSlot, {
        subtype: 62,
        tick,
        value: dynamicLevel,
        text: null,
        lengthTicks: 0,
        kind: 0,
      });
      return;
    }
    if (tool === "sym-slur") {
      onInsertSymbol(trackSlot, {
        subtype: 64,
        tick,
        value: 0,
        text: null,
        lengthTicks: 384,
        kind: 0,
      });
      return;
    }
    if (tool === "sym-cresc") {
      onInsertSymbol(trackSlot, {
        subtype: 65,
        tick,
        value: 0,
        text: null,
        lengthTicks: 384,
        kind: 0,
      });
      return;
    }
    if (tool === "sym-decresc") {
      onInsertSymbol(trackSlot, {
        subtype: 65,
        tick,
        value: 0,
        text: null,
        lengthTicks: 384,
        kind: 1,
      });
      return;
    }
    if (tool === "sym-ending") {
      onInsertSymbol(trackSlot, {
        subtype: 65,
        tick,
        value: 0,
        text: null,
        lengthTicks: ticksPerMeasure,
        kind: 3,
      });
      return;
    }
    if (tool === "sym-trill") {
      onInsertSymbol(trackSlot, {
        subtype: 66,
        tick,
        value: 0,
        text: null,
        lengthTicks: 192,
        kind: 0,
      });
      return;
    }
    if (tool === "sym-accent") {
      onInsertSymbol(trackSlot, {
        subtype: 67,
        tick,
        value: 0,
        text: null,
        lengthTicks: 0,
        kind: 0,
      });
    }
  };

  const outputProps = {
    tracks:displayedTracks, signatures, totalTicks, ticksPerMeasure, trackMetaBySlot,
    options, printLayout, songTitle:songName, paper,
    theme:theme === "auto" ? resolvedTheme==="light" ? "atari" as const : "blueprint" as const : theme,
  };
  useImperativeHandle(printRef,()=> (layout, global) => {
    printScore({...outputProps,printLayout:layout,options:{...options,graphics:global ?? graphics}});
  });

  const makeOutput = (format:"print"|"svg") => {
    setOutputError("");
    try {
      if(format==="print") printScore(outputProps, useLimits);
      else downloadScore(outputProps, layoutMode==="page", `${songName||"score"}_${scope==="full"?"full":activeTrack?.name||"score"}`);
    } catch(err) {
      setOutputError(err instanceof Error ? err.message : "Unable to prepare the score.");
    }
  };

  const toolBtn = (tool: ScoreTool, icon: string, label: string) => (
    <button
      key={tool}
      type="button"
      aria-pressed={activeTool === tool}
      onClick={() => setActiveTool(tool)}
      className={`flex items-center gap-1.5 rounded border px-2 py-1 text-left text-[10px] font-bold transition-colors ${
        activeTool === tool
          ? "border-notator-accent bg-notator-highlight text-white"
          : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
      }`}
      id={`score-tool-${tool}`}
    >
      <span className="w-4 text-center text-xs">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-notator-bg-deep font-mono text-notator-text"
      role="dialog"
      aria-modal="true"
      aria-label="Notator SL 3.21 Music Score Editor"
      id="score-editor-modal"
    >
      {/* Text / Lyrics / Chord symbol prompt */}
      <NativeDialog
        open={!!textPrompt}
        onClose={() => setTextPrompt(null)}
        title={`Insert ${textPrompt?.label ?? "Symbol"}`}
        widthClass="w-[380px]"
        id="score-symbol-text-dialog"
        footer={
          <>
            <button
              type="button"
              onClick={() => setTextPrompt(null)}
              className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (textPrompt && promptDraft.trim()) {
                  onInsertSymbol(textPrompt.trackSlot, {
                    subtype: textPrompt.subtype,
                    tick: textPrompt.tick,
                    value: 0,
                    text: promptDraft.trim().slice(0, 80),
                    lengthTicks: 0,
                    kind: 0,
                  });
                }
                setTextPrompt(null);
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
            >
              Insert
            </button>
          </>
        }
      >
        <div className="space-y-2">
          <p className="text-[10px] text-notator-text-muted">
            Plain ASCII text (max 80 characters, saved losslessly in the `.SON`
            track):
          </p>
          <input
            type="text"
            autoFocus
            maxLength={80}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && textPrompt && promptDraft.trim()) {
                onInsertSymbol(textPrompt.trackSlot, {
                  subtype: textPrompt.subtype,
                  tick: textPrompt.tick,
                  value: 0,
                  text: promptDraft.trim().slice(0, 80),
                  lengthTicks: 0,
                  kind: 0,
                });
                setTextPrompt(null);
              }
              e.stopPropagation();
            }}
            placeholder={textPrompt?.label}
            className="w-full rounded border border-notator-border-bright bg-notator-bg px-2 py-1.5 text-xs text-notator-text outline-none"
          />
        </div>
      </NativeDialog>

      {/* Top Toolbar — compact 2-row layout on mobile, single row on desktop */}
      <div
        role="toolbar"
        aria-label="Score editor controls"
        className="flex flex-col gap-1 border-b-2 border-notator-border-bright bg-notator-surface px-2.5 py-1.5 text-[10px]"
      >
        {/* Row 1: Title, Track, Transport & Close */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="shrink-0 font-bold tracking-wider text-notator-accent">
            𝄞 SCORE
          </span>

          <select
            value={selectedTrackIndex}
            onChange={(e) => onSelectTrack(Number(e.target.value))}
            className="notator-piano-roll-select min-w-0 max-w-[135px] truncate sm:max-w-[32vw]"
            aria-label="Active score track"
            id="score-track-select"
          >
            {!activeTrack && (
              <option value={-1} disabled>
                T{selectedTrackSlot + 1}: Empty in this pattern
              </option>
            )}
            {tracks.map((t, i) => (
              <option key={t.slot} value={i}>
                T{t.trackIndex + 1}: {t.name || `Track ${t.trackIndex + 1}`}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={mobileToolsOpen}
            onClick={() => setMobileToolsOpen((v) => !v)}
            className={`notator-btn shrink-0 rounded px-2 py-0.5 text-[9px] md:hidden ${
              mobileToolsOpen
                ? "border-notator-accent bg-notator-highlight text-white"
                : "border-notator-border bg-notator-bg text-notator-text-muted"
            }`}
            id="btn-mobile-score-tools"
          >
            ✎ Tools
          </button>

          <div className="flex-1" />

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onStop}
              className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-red hover:border-notator-red"
            >
              STOP
            </button>
            <button
              type="button"
              onClick={onStart}
              className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-green hover:border-notator-green"
            >
              START
            </button>
            <button
              type="button"
              onClick={onCont}
              className="notator-btn hidden rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-accent hover:border-notator-accent sm:inline-block"
            >
              {isPlaying ? "PAUSE" : "CONT"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="notator-btn rounded border-notator-red/70 bg-notator-red/15 px-2.5 py-0.5 text-[9px] text-notator-red hover:bg-notator-red hover:text-notator-text-inverse"
              id="btn-close-score-editor"
            >
              ✕ CLOSE
            </button>
          </div>
        </div>

        {/* Row 2: Single-row horizontally scrollable view/engraving controls */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <SegmentedControl
            ariaLabel="Score scope"
            value={scope}
            onChange={setScope}
            options={[
              { value: "single", label: "Single" },
              { value: "full", label: "Full Score" },
            ]}
          />

          <SegmentedControl
            ariaLabel="Score layout mode"
            value={layoutMode}
            onChange={setLayoutMode}
            options={[
              { value: "scroll", label: "Scroll", id: "score-mode-scroll" },
              { value: "page", label: "Page", id: "score-mode-page" },
            ]}
          />

          <select className="notator-piano-roll-select shrink-0" aria-label="Paper size"
            value={paper} onChange={e=>setPaper(e.target.value as PaperSize)}>
            <option value="a4">A4</option>
            <option value="letter">US Letter</option>
          </select>
          {savedRange && (
            <select className="notator-piano-roll-select shrink-0" aria-label="Pages and print range"
              value={useLimits?"saved":"all"} onChange={e=>{
                setUseLimits(e.target.value==="saved");
                setLayoutMode("page");
              }}>
              <option value="all">All bars</option>
              <option value="saved">Saved ticks {savedRange.start}–{savedRange.end??"end"}</option>
            </select>
          )}
          {activeMeta && activeMeta.activeVoices.length>0 && (
            <select className="notator-piano-roll-select shrink-0" aria-label="Score entry voice"
              value={activeMeta.activeVoices.includes(voice)?voice:0} onChange={e=>setVoice(Number(e.target.value))}>
              {activeMeta.activeVoices.map(v=><option key={v} value={v}>
                Voice {v+1} · Ch {(activeMeta.staffStyle?.voices[v].channel??0)+1}
              </option>)}
            </select>
          )}
          <select
            value={staffMode}
            onChange={(e) => setStaffMode(e.target.value as StaffMode)}
            className="notator-piano-roll-select shrink-0"
            aria-label="Staff clef mode"
            id="score-staff-mode"
          >
            <option value="auto">Staff: Auto</option>
            <option value="grand">Grand (Piano)</option>
            <option value="treble">Treble Clef</option>
            <option value="bass">Bass Clef</option>
            <option value="drums">Percussion</option>
          </select>

          <select
            value={displayQuantize}
            onChange={(e) => setDisplayQuantize(Number(e.target.value))}
            className="notator-piano-roll-select shrink-0"
            aria-label="Display quantize"
            id="score-display-quantize"
          >
            <option value={0}>Track format</option>
            <option value={192}>Q 1/4</option>
            <option value={128}>Q 1/6</option>
            <option value={96}>Q 1/8</option>
            <option value={64}>Q 1/12</option>
            <option value={48}>Q 1/16</option>
            <option value={32}>Q 1/24</option>
            <option value={24}>Q 1/32</option>
            <option value={16}>Q 1/48</option>
            <option value={12}>Q 1/64</option>
            <option value={8}>Q 1/96</option>
          </select>

          <select
            value={keyFifths === null ? "auto" : String(keyFifths)}
            onChange={(e) =>
              setKeyFifths(
                e.target.value === "auto" ? null : Number(e.target.value),
              )
            }
            className="notator-piano-roll-select shrink-0"
            aria-label="Key signature"
            id="score-key-sig"
          >
            {KEY_OPTIONS.map(([label, val]) => (
              <option key={label} value={val === null ? "auto" : String(val)}>
                {label}
              </option>
            ))}
          </select>

          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as ScoreTheme)}
            className="notator-piano-roll-select shrink-0"
            aria-label="Score visual theme"
            id="score-theme-select"
          >
            <option value="auto">Match app</option>
            <option value="atari">Atari ST (B/W)</option>
            <option value="paper">Sheet Paper</option>
            <option value="blueprint">Notator Blue</option>
          </select>

          <div className="flex shrink-0 items-center gap-1 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5">
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))
              }
              className="px-1 hover:text-notator-accent"
              aria-label="Zoom out"
            >
              −
            </button>
            <span className="w-8 text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(1.8, +(z + 0.15).toFixed(2)))
              }
              className="px-1 hover:text-notator-accent"
              aria-label="Zoom in"
            >
              +
            </button>
          </div>

          <button
            type="button"
            aria-pressed={showEventSplit}
            onClick={() => setShowEventSplit((v) => !v)}
            className={`notator-btn shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[9px] ${
              showEventSplit
                ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                : "border-notator-border bg-notator-bg text-notator-text-dim"
            }`}
            title="Show Notator split Event List above score"
          >
            SPLIT EVENTS
          </button>

          <button
            type="button"
            aria-pressed={catchPlayhead}
            onClick={() => setCatchPlayhead((v) => !v)}
            className={`notator-btn shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[9px] ${
              catchPlayhead
                ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                : "border-notator-border bg-notator-bg text-notator-text-dim"
            }`}
          >
            CATCH
          </button>

          {onOpenScoreLayout && (
            <button
              type="button"
              id="btn-score-open-layout"
              onClick={onOpenScoreLayout}
              className="notator-btn shrink-0 whitespace-nowrap rounded border-notator-cyan/60 bg-notator-cyan/10 px-2 py-0.5 text-[9px] text-notator-cyan hover:bg-notator-cyan/20"
              title="Open Notator Score Print Layout, 4-Voice Staff Style, Fonts & Single-Note Attributes"
            >
              LAYOUT / STAFF…
            </button>
          )}

          <button
            type="button"
            title={layoutMode==="page"?"Save every page in a single SVG":"Save the entire scrolling score as SVG"}
            onClick={()=>makeOutput("svg")}
            className="notator-btn shrink-0 rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
            id="btn-export-score-svg"
          >
            SVG
          </button>
          <button
            type="button"
            id="btn-print-score"
            onClick={()=>makeOutput("print")}
            className="notator-btn shrink-0 rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
          >
            PRINT
          </button>
        </div>
      </div>

      {/* Main Split Body: Desktop Left Palette / Mobile Collapsible Bottom Dock + Full-Width Score Canvas */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Classic Notator SL 3.21 Left Partbox / Symbol Palette (desktop sidebar; mobile collapsible drawer) */}
        <aside
          className={`${
            mobileToolsOpen ? "flex max-h-48 border-b" : "hidden"
          } w-full flex-shrink-0 flex-col gap-2 overflow-y-auto border-notator-border-bright bg-notator-panel p-2 md:flex md:max-h-none md:w-40 md:border-r md:border-b-0`}
        >
          <div className="text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
            Pointer
          </div>
          <div className="grid grid-cols-2 gap-1 md:grid-cols-1">
            {toolBtn("select", "↖", "Select / Seek")}
            {toolBtn("erase", "✕", "Erase Note/Sym")}
          </div>

          <div className="border-t border-notator-border pt-2 text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
            Insert Notes
          </div>
          <div className="grid grid-cols-2 gap-1 md:grid-cols-1">
            {toolBtn("note-whole", "o", "Whole (1/1)")}
            {toolBtn("note-half", "d", "Half (1/2)")}
            {toolBtn("note-quarter", "♩", "Quarter (1/4)")}
            {toolBtn("note-eighth", "♪", "Eighth (1/8)")}
            {toolBtn("note-sixteenth", "♬", "16th (1/16)")}
            {toolBtn("note-thirtysecond", "32", "32nd (1/32)")}
            {toolBtn("note-sixtyfourth", "64", "64th (1/64)")}
            {toolBtn("rest-quarter", "𝄽", "Quarter rest (1/4)")}
            <button
              type="button"
              aria-pressed={dottedNote}
              onClick={() => setDottedNote((v) => !v)}
              className={`col-span-2 rounded border px-2 py-1 text-[10px] font-bold md:col-span-1 ${
                dottedNote
                  ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                  : "border-notator-border bg-notator-bg text-notator-text-dim"
              }`}
            >
              • Dotted {dottedNote ? "ON" : "OFF"}
            </button>
          </div>

          <div className="border-t border-notator-border pt-2 text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
            Score Symbols
          </div>
          <div className="grid grid-cols-2 gap-1 md:grid-cols-1">
            {toolBtn("sym-text", "T", "TEXT")}
            {toolBtn("sym-lyrics", "L", "LYRICS")}
            {toolBtn("sym-chord", "C", "CHORD")}
            {toolBtn("sym-dynamics", "f", `DYN (${DYNAMICS_LIST[dynamicLevel]})`)}
            {activeTool === "sym-dynamics" && (
              <div className="col-span-2 grid grid-cols-4 gap-0.5 pt-0.5 md:col-span-1">
                {DYNAMICS_LIST.map((lbl, idx) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setDynamicLevel(idx)}
                    className={`rounded border py-0.5 text-[9px] font-bold italic ${
                      dynamicLevel === idx
                        ? "border-notator-accent bg-notator-highlight text-white"
                        : "border-notator-border bg-notator-bg text-notator-text-dim"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
            {toolBtn("sym-slur", "⌒", "Slur")}
            {toolBtn("sym-cresc", "<", "Crescendo")}
            {toolBtn("sym-decresc", ">", "Decrescendo")}
            {toolBtn("sym-ending", "1.", "1st Ending")}
            {toolBtn("sym-trill", "tr", "Trill")}
            {toolBtn("sym-accent", ">", "Accent")}
          </div>
        </aside>

        {/* Right Score Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Optional Split Event Pane (matching Atari Notator 3.21!) */}
          {showEventSplit && activeTrack && (
            <div className="h-36 flex-shrink-0 overflow-y-auto border-b-2 border-notator-border-bright bg-notator-panel px-2 py-1 text-[10px]">
              <div className="mb-1 flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
                <span>
                  Events &amp; Symbols — {activeTrack.name || `Track ${activeTrack.trackIndex + 1}`}
                </span>
                <span>{splitEvents.length} shown</span>
              </div>
              <table className="w-full border-collapse">
                <tbody className="divide-y divide-notator-border/20">
                  {splitEvents.map((ev, i) => (
                    <tr
                      key={i}
                      onClick={() => onSeek(ev.tick)}
                      className="cursor-pointer hover:bg-notator-surface-hover"
                    >
                      <td className="w-28 py-0.5 tabular-nums text-notator-text-muted">
                        {formatNotatorPos(ev.tick, signatures).formatted}
                      </td>
                      <td className="w-20 py-0.5 font-bold text-notator-accent">
                        {ev.type}
                      </td>
                      <td className="py-0.5 text-notator-text">{ev.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Engraved Music Score Canvas */}
          <div className="flex-1 overflow-auto bg-notator-bg">
            <ScoreView
              tracks={displayedTracks}
              signatures={signatures}
              totalTicks={totalTicks}
              ticksPerMeasure={ticksPerMeasure}
              currentTick={currentTick}
              isPlaying={isPlaying}
              options={options}
              theme={theme}
              zoom={zoom}
              catchPlayhead={catchPlayhead}
              trackMetaBySlot={trackMetaBySlot}
              printLayout={printLayout}
              pageMode={layoutMode === "page"}
              songTitle={songName}
              activeTool={activeTool}
              paper={paper}
              onSeek={onSeek}
              onAuditionNote={onAuditionNote}
              voice={voice}
              onPlaceNote={handlePlaceNote}
              onInspectNote={onInspectNote}
              onDeleteNote={(tick, pitch, slot, eventIndex) =>
                onDeleteNote(slot, tick, pitch, eventIndex)
              }
              onPlaceSymbol={handlePlaceSymbol}
              onDeleteSymbol={(symIdx, slot) => onDeleteSymbol(slot, symIdx)}
            />
          </div>

          {/* Bottom hint strip */}
          <div className="safe-pb flex items-center justify-between gap-3 border-t border-notator-border bg-notator-surface px-3 py-1.5 text-[10px] text-notator-text-dim">
            <span className="min-w-0 truncate">
              {outputError ? <span role="alert" className="text-red-500">{outputError}</span> : activeTool === "select"
                ? "Click staff to seek · Click notehead to audition"
                : activeTool === "erase"
                  ? "Click any notehead or symbol to erase"
                  : activeTool === "rest-quarter"
                    ? "Tap to place a rest · Move vertically to set its height"
                  : activeTool.startsWith("note-")
                    ? "Tap staff to insert note at pitch & beat"
                    : "Tap staff to place score symbol"}
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-notator-text-muted">
              Pos: {formatNotatorPos(currentTick, signatures).compact}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
