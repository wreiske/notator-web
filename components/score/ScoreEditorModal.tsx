"use client";

import { StepInputBar, type StepHost } from "@/components/tracks/StepInputBar";
import { ScoreIcon } from "./ClefSign";

import { useState, useCallback, useImperativeHandle, useMemo, type Ref } from "react";
import type {
  EditedNote,
  NewScoreSymbol,
  ScoreSymbolEdit,
  ScoreFormatEdit,
  StaffChange,
  GlobalScoreParams,
  MidiMeaning,
  NoteMark,
  NoteMarkTarget,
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
import { nextSpelling } from "@/lib/score/pitch";
import { barAt, parseChord, identifySymbol } from "@/lib/score/symbols";
import { defaultMark, MarkPalette, SymbolInspector, TextStyleFields, type SymbolSelection } from "./ScoreSymbolControls";
import { downloadScore, printScore, printSingleTracks, type PrintFromLayout, type ScoreOutput } from "./score-output";
import { ScoreImageDialog } from "./ScoreImageDialog";
import { StaffControls, type ChangeStaff } from "./StaffControls";
import { changeStaff } from "@/lib/score/staff-edit";
import { scoreParts } from "@/lib/score/staff-layout";
import { scoreRange, type PaperSize } from "@/lib/score/pages";
import { useTheme } from "@/components/ui/ThemeSwitcher";
import { AttachedPalette } from "./NoteMarkGlyph";
import { ScoreEventPane } from "./ScoreEventPane";
import { formatNotatorPos, METER_GROUPS, meterWarning } from "@/lib/notator/format";
import { NativeDialog, useEditorDialog } from "@/components/ui/NativeDialog";
import { isScoreShortcut } from "./shortcuts";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

interface ScoreEditorModalProps {
  stepHost?: StepHost;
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
  printerDriver?: Uint8Array;
  printRef?: Ref<PrintFromLayout>;
  graphics?: GlobalScoreParams;
  typography?: import("@/lib/score/typography").ScoreTypography;
  onSelectTrack: (index: number) => void;
  onSeek: (tick: number) => void;
  onStart: () => void;
  onCont: () => void;
  onStop: () => void;
  onAuditionNote: (pitch: number, velocity: number) => void;
  onInsertNote: (trackSlot: number, note: EditedNote, written?: boolean) => void;
  onDeleteNote: (trackSlot: number, tick: number, pitch: number, eventIndex?: number) => void;
  onInsertSymbol: (trackSlot:number, symbol:NewScoreSymbol, written?:boolean)=>boolean;
  onStaffChange?: (changes: StaffChange[])=>void;
  onUndoStaff?: ()=>void;
  onFormat?: (trackSlot:number, revision:string, edit:ScoreFormatEdit)=>void;
  onEditSymbol: (trackSlot:number, patch:ScoreSymbolEdit)=>boolean;
  previewMeter?: (n: number, d: number) => SignatureChange[] | null;
  onChangeMeter: (tick:number,n:number,d:number)=>boolean;
  onOpenScoreLayout?: () => void;
  meaning?: MidiMeaning | null;
  onMarkNotes?: (slot: number, notes: NoteMarkTarget[], mark: NoteMark) => boolean;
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

export function ScoreEditorModal({
  stepHost,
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
  printerDriver,
  printRef,
  graphics, typography,
  onSelectTrack,
  onSeek,
  onStart,
  onCont,
  onStop,
  onAuditionNote,
  onInsertNote,
  onFormat,
  onStaffChange,
  onUndoStaff,
  onDeleteNote,
  onInsertSymbol,
  onEditSymbol,
  previewMeter,
  onChangeMeter,
  onOpenScoreLayout,
  onInspectNote,
  onMarkNotes,
  meaning,
  onClose,
}: ScoreEditorModalProps) {
  const [scope, setScope] = useState<"single" | "full">("single");
  const [music, setMusic] = useState<"written" | "playback">("written");
  const written = music === "written";
  const [layoutMode, setLayoutMode] = useState<"scroll" | "page">("scroll");
  const [staffMode, setStaffMode] = useState<StaffMode>("auto");
  const [displayQuantize, setDisplayQuantize] = useState<ScoreOptions["displayQuantize"]>(0);
  const [keyFifths, setKeyFifths] = useState<number | null>(null);
  const [theme, setTheme] = useState<ScoreTheme>("auto");
  const [zoom, setZoom] = useState<number>(1.05);
  const [catchPlayhead, setCatchPlayhead] = useState(true);
  const [showEventSplit, setShowEventSplit] = useState(false);

  // Palette tool state
  const [sign, setSign] = useState<NoteMark>({kind:"accent",value:1});
  const [activeTool, setActiveTool] = useState<ScoreTool>("select");
  const [drumKey,setDrumKey]=useState<number|undefined>();
  const [voice, setVoice] = useState<number>(0);
  const [dottedNote, setDottedNote] = useState(false);
  const [mark,setMark]=useState(()=>defaultMark(62));
  const [selection,setSelection]=useState<SymbolSelection|null>(null);
  const [meter,setMeter]=useState([3,4]);
  const openingWarning = useMemo(() => {
    if (activeTool !== "sym-meter" || !meter[0] || !previewMeter || !signatures?.length) return "";
    if (meter[0] === signatures[0].numerator && meter[1] === signatures[0].denominator) return "";
    return meterWarning(signatures, previewMeter(meter[0], meter[1]), meter[0], meter[1]);
  }, [meter, activeTool, previewMeter, signatures]);
  const [entryError,setEntryError]=useState("");
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [showOptions, setShowOptions] = useState(false);

  // Inline text prompt dialog for TEXT / LYRICS / CHORD symbols
  const [textPrompt, setTextPrompt] = useState<{
    subtype: number;
    fontStyle?: number;
    textPosition?: number;
    label: string;
    tick: number;
    trackSlot: number;
    channel: number;
    insert: ScoreEditorModalProps["onInsertSymbol"];
  } | null>(null);
  const [promptDraft, setPromptDraft] = useState("");

  const { resolvedTheme } = useTheme();
  const [pageChoice, setPageChoice] = useState<PaperSize|"printer">("printer");
  const printer = printLayout?.imgPrinter;
  const imagePage = pageChoice === "printer" ? printer : undefined;
  const paper = pageChoice === "letter" ? "letter" as const : "a4" as const;
  const [useLimits, setUseLimits] = useState(false);
  const [outputError, setOutputError] = useState("");
  const [imgJob, setImgJob] = useState<{score:ScoreOutput; name:string; printerDriver?:Uint8Array} | null>(null);
  const savedRange = useMemo(()=>scoreRange(printLayout,fileTickScale),[printLayout,fileTickScale]);

  const dialog = useEditorDialog(() => {
    if (showOptions || mobileToolsOpen) {
      const toggle = document.getElementById(showOptions ? "score-options-toggle" : "btn-mobile-score-tools");
      setShowOptions(false);
      setMobileToolsOpen(false);
      toggle?.focus();
      // A rotation can leave an expanded panel with its toggle hidden.
      if (toggle === document.activeElement) return;
    }
    onClose();
  }, (e) => {
    if (e.shiftKey || !isScoreShortcut(e.nativeEvent)) return;
    if (e.code === "KeyU") {
      e.preventDefault();
      setScope(current => current === "single" ? "full" : "single");
    } else if (e.code === "KeyP") {
      e.preventDefault();
      setLayoutMode(current => current === "page" ? "scroll" : "page");
    }
  });

  const activeTrack = tracks[selectedTrackIndex] ?? null;
  const activeMeta = activeTrack && trackMetaBySlot?.[activeTrack.trackIndex];
  const displayedTracks = useMemo(() => {
    if (scope === "full") {
      if (written) return scoreParts(tracks, trackMetaBySlot);
      const nonEmpty = tracks.filter((t) => t.events.length > 0 || t.symbols.length > 0);
      return nonEmpty.length > 0 ? nonEmpty : tracks.slice(0, 4);
    }
    return activeTrack ? [activeTrack] : [];
  }, [scope, tracks, activeTrack, written, trackMetaBySlot]);

  const editStaff=useCallback<ChangeStaff>((slot,gesture)=>{
    if(!trackMetaBySlot||!onStaffChange)return;
    try{
      onStaffChange(changeStaff(displayedTracks,trackMetaBySlot,slot,gesture));
      setEntryError("");
    }catch(err){
      setEntryError(err instanceof Error?err.message:"Could not move the staff.");
    }
  },[trackMetaBySlot,onStaffChange,displayedTracks]);
  const activePart=displayedTracks.findIndex(t=>t.trackIndex===activeTrack?.trackIndex);
  const options: ScoreOptions = useMemo(
    () => ({
      staffMode,
      displayQuantize,
      keyFifths,
      fileTickScale,
      arrangeTranspose,
      graphics, typography, written, fullScore:scope==="full",
      range: layoutMode === "page" && useLimits ? savedRange : undefined,
    }),
    [written, scope, staffMode, displayQuantize, keyFifths, fileTickScale, arrangeTranspose, graphics, typography, layoutMode, useLimits, savedRange],
  );

  const handlePlaceNote = (tick: number, pitch: number, trackSlot: number, velocity: number, voice?:number) => {
    const baseDur = DURATION_TICKS[activeTool] ?? 192;
    const dur = dottedNote ? Math.round(baseDur * 1.5) : baseDur;
    onInsertNote(trackSlot, {
      start: tick,
      end: tick + dur,
      key: pitch,
      velocity,
      voice,
    }, written);
  };

  const handlePlaceSymbol = (tick:number,slot:number,tool:ScoreTool,lower:boolean,pitch:number) => {
    setEntryError("");
    const channel=lower?1:0;
    if(tool==="sym-meter"){
      if(tick<0){
        setEntryError("Set the opening meter at bar one. It also applies to pickup measures.");
        return;
      }
      const bar=barAt(tick,signatures);
      if(!onChangeMeter(bar,meter[0],meter[1])){
        setEntryError(bar?"Choose a later bar without overlapping another meter change.":"Use a nonzero meter at bar one.");
      }
      return;
    }
    if(tool==="sym-mark"){
      const staffChange=mark.subtype===80 || mark.subtype===82;
      const bar=[56,68,69].includes(mark.subtype);
      const next={...mark,
        tick:bar?barAt(tick,signatures):tick,
        value:mark.subtype===75?pitch:mark.value,
        channel:bar||staffChange||mark.subtype===60||mark.subtype===61?0:channel,
        subtype:mark.subtype+(staffChange&&lower?1:0)};
      if(!onInsertSymbol(slot,next,written))setEntryError("Could not place the mark. Check the track, length and text.");
      return;
    }
    setPromptDraft("");
    const [subtype,label]=tool==="sym-chord"?[59,"Chord"]:tool==="sym-lyrics"?[61,"Lyric syllable"]:[60,"Score text"];
    setTextPrompt({subtype,label,tick,trackSlot:slot,channel,textPosition:subtype===60?4:0,insert:onInsertSymbol});
  };
  const insertCaption=()=>{
    if(!textPrompt || !promptDraft.trim())return;
    const {subtype,tick,trackSlot,channel,insert,fontStyle,textPosition}=textPrompt;
    const caption=subtype===59?parseChord(promptDraft):{text:promptDraft.trim(),value:0,fontStyle,textPosition};
    if(!caption){setEntryError("Enter a chord starting with A through G.");return;}
    const symbol={subtype,tick,channel:subtype===59?channel:0,...caption,yOffset:subtype===61?12:-10};
    if(!insert(trackSlot,symbol,written)){
      setEntryError("Check the text. The file holds up to 80 encoded Atari ST bytes per label.");
      return;
    }
    setTextPrompt(null);
    setEntryError("");
  };

  const outputProps = {
    tracks:displayedTracks, signatures, totalTicks, ticksPerMeasure, trackMetaBySlot,
    options, printLayout, songTitle:songName, paper, imagePage,
    theme:theme === "auto" ? resolvedTheme==="light" ? "atari" as const : "blueprint" as const : theme,
  };
  useImperativeHandle(printRef,()=> (layout, global) => {
    printScore({...outputProps,printLayout:layout,imagePage:pageChoice==="printer"?layout.imgPrinter:undefined,options:{...options,graphics:global ?? graphics}});
  });

  const exportName = `${songName||"score"}_${scope==="full"?"full":activeTrack?.name||"score"}`;
  const makeOutput = (format:"print"|"svg"|"singleTracks") => {
    setOutputError("");
    try {
      if(format==="print") printScore(outputProps, useLimits);
      else if(format==="singleTracks") printSingleTracks(outputProps, tracks, useLimits);
      else downloadScore(outputProps, layoutMode==="page", exportName);
    } catch(err) {
      setOutputError(err instanceof Error ? err.message : "Unable to prepare the score.");
    }
  };

  const toolBtn = (tool: ScoreTool, icon: string, label: string) => (
    <button
      key={tool}
      type="button"
      aria-pressed={activeTool === tool}
      onClick={() => {setActiveTool(tool);setEntryError("");}}
      className={`flex items-center gap-1.5 rounded border px-2 py-1 text-left text-[10px] font-bold transition-colors ${
        activeTool === tool
          ? "border-notator-accent bg-notator-highlight text-white"
          : "border-notator-border bg-notator-bg text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
      }`}
      id={`score-tool-${tool}`}
    >
      <span className="w-4 text-center text-xs">{icon}</span>
      <span className="min-w-0 whitespace-normal text-left">{label}</span>
    </button>
  );

  return (
    <dialog
      {...dialog}
      className="fixed inset-0 flex h-dvh max-h-none w-full max-w-none flex-col overflow-hidden overscroll-contain border-0 bg-notator-bg-deep p-0 font-mono text-notator-text"
      aria-label="Notator SL 3.21 Music Score Editor"
      id="score-editor-modal"
    >
      {imgJob && <ScoreImageDialog {...imgJob} allTracks={tracks} close={()=>setImgJob(null)} />}
      {selection&&<SymbolInspector selection={selection} scale={fileTickScale} onClose={()=>setSelection(null)}/>}
      {/* Text / Lyrics / Chord symbol prompt */}
      <NativeDialog
        open={!!textPrompt}
        onClose={() => {setTextPrompt(null);setEntryError("");}}
        title={`Insert ${textPrompt?.label ?? "Symbol"}`}
        widthClass="w-[380px]"
        id="score-symbol-text-dialog"
        footer={
          <>
            <button
              type="button"
              onClick={() => {setTextPrompt(null);setEntryError("");}}
              className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!promptDraft.trim()}
              onClick={insertCaption}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
            >
              Insert
            </button>
          </>
        }
      >
        <div className="space-y-2">
          <p className="text-[10px] text-notator-text-muted">
            {textPrompt?.subtype===59 ? "Enter a chord like Am7 or F#maj7. Use Am|7 to stack the upper and lower fields.":"Use up to 80 encoded Atari ST bytes."}
          </p>
          <input
            type="text"
            autoFocus
            maxLength={80}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) insertCaption();
              e.stopPropagation();
            }}
            placeholder={textPrompt?.label}
            aria-label={textPrompt?.label}
            className="w-full rounded border border-notator-border-bright bg-notator-bg px-2 py-1.5 text-xs text-notator-text outline-none"
          />
          {textPrompt && textPrompt.subtype !== 59 && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <TextStyleFields mark={textPrompt} update={patch=>setTextPrompt({...textPrompt,...patch})}/>
            </div>
          )}
          {entryError&&<p role="alert" className="text-xs text-notator-amber">{entryError}</p>}
        </div>
      </NativeDialog>
      {!textPrompt && entryError && <div role="alert" className="flex items-center justify-center gap-2 bg-notator-panel p-2 text-xs text-notator-amber">
        {entryError}
        <button type="button" className="underline" onClick={()=>setEntryError("")}>Dismiss</button>
      </div>}

      {/* Top Toolbar — compact 2-row layout on mobile, single row on desktop */}
      <div
        role="toolbar"
        data-dialog-focus
        tabIndex={-1}
        aria-label="Score editor controls"
        className="score-toolbar flex flex-col gap-1 border-b border-notator-border-bright bg-notator-surface px-2.5 py-1.5 text-[10px]"
      >
        {/* Row 1: Title, Track, Transport & Close */}
        <div className="score-main-tools flex flex-wrap items-center gap-1.5">
          <span className="shrink-0 font-bold tracking-wider text-notator-accent">
            <ScoreIcon /> SCORE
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
            onClick={() => { setShowOptions(false); setMobileToolsOpen((v) => !v); }}
            className={`notator-btn shrink-0 rounded px-2 py-0.5 text-[9px] md:hidden ${
              mobileToolsOpen
                ? "border-notator-accent bg-notator-highlight text-white"
                : "border-notator-border bg-notator-bg text-notator-text-muted"
            }`}
            id="btn-mobile-score-tools"
          >
            ✎ Tools
          </button>

          {stepHost && !textPrompt && !selection && <StepInputBar host={stepHost} compact />}
          <div className="flex-1" />

          <div className="score-transport flex shrink-0 items-center gap-1">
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
              className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-accent hover:border-notator-accent"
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

        <div className="score-views">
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

          <button type="button" id="score-options-toggle" aria-expanded={showOptions}
            aria-controls="score-options" title="Display, staff, zoom and export options"
            onClick={() => { setMobileToolsOpen(false); setShowOptions(v => !v); }}>
            More {showOptions ? "▴" : "▾"}
          </button>
          <div id="score-options" data-expanded={showOptions}>
          {onStaffChange && activePart>=0 && <StaffControls
            slot={activeTrack.trackIndex} style={activeMeta?.staffStyle} first={activePart===0}
            apply={editStaff} undo={displayedTracks.some(t=>trackMetaBySlot?.[t.trackIndex]?.canUndo)?onUndoStaff:undefined}/>}
          <label className="inline-flex items-center gap-1 whitespace-nowrap text-notator-text-muted" title="Written shows the saved events. Playback includes loops, delay, transpose and note filters.">
            Show
            <select className="notator-piano-roll-select shrink-0" aria-label="Score content"
              value={music} onChange={e=>setMusic(e.target.value as typeof music)}>
              <option value="written">Written</option>
              <option value="playback">Playback</option>
            </select>
          </label>
          <select className="notator-piano-roll-select shrink-0" aria-label="Paper size"
            value={imagePage?"printer":paper} onChange={e=>{
              setPageChoice(e.target.value as typeof pageChoice);
              setLayoutMode("page");
            }}>
            {printer && <option value="printer">IMG {printer.dpi} dpi · {printer.width}×{printer.height}</option>}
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
          {activeMeta?.drumMap && scope==="single" && activeTool.startsWith("note-") && (
            <select className="notator-piano-roll-select max-w-44 shrink-0" aria-label="Drum key to enter"
              value={drumKey??""} onChange={e=>setDrumKey(e.target.value===""?undefined:Number(e.target.value))}>
              <option value="">Drum at pointer</option>
              {activeMeta.drumMap.names.map((name,key)=>key>0 && key<127 && <option key={key} value={key}>
                {key} · {name.trim()||"Drum"} · V{1+((activeMeta.drumMap!.attr[key]>>4)&3)}
              </option>)}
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
            value={String(displayQuantize)}
            onChange={(e) => {
              const [a,b] = e.target.value.split(",").map(Number);
              setDisplayQuantize(b ? [a,b] : a);
            }}
            className="notator-piano-roll-select shrink-0"
            aria-label="Display quantize"
            id="score-display-quantize"
          >
            <option value={0}>Track format</option>
            <option value={192}>Q 1/4</option>
            <option value="192,128">Q 1/4 + 1/6</option>
            <option value={128}>Q 1/6</option>
            <option value={96}>Q 1/8</option>
            <option value="96,64">Q 1/8 + 1/12</option>
            <option value={64}>Q 1/12</option>
            <option value={48}>Q 1/16</option>
            <option value="48,32">Q 1/16 + 1/24</option>
            <option value={32}>Q 1/24</option>
            <option value={24}>Q 1/32</option>
            <option value="24,16">Q 1/32 + 1/48</option>
            <option value={16}>Q 1/48</option>
            <option value={12}>Q 1/64</option>
            <option value="12,8">Q 1/64 + 1/96</option>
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
            id="btn-export-score-img"
            title="Preview a monochrome Atari GEM image or save a PDF at print size"
            onClick={()=>setImgJob({name:exportName, printerDriver, score:{...outputProps, options:{...options, range:useLimits?savedRange:undefined}}})}
            className="notator-btn shrink-0 rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
          >
            IMG / PDF…
          </button>
          <button
            type="button"
            id="btn-print-score"
            onClick={()=>makeOutput("print")}
            className="notator-btn shrink-0 rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
          >
            PRINT
          </button>
          <button
            type="button"
            id="btn-print-single-tracks"
            title="Print all populated tracks sequentially as single-track parts (CR3 Tree 5)"
            onClick={()=>makeOutput("singleTracks")}
            className="notator-btn shrink-0 rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-text"
          >
            SINGLE TRACKS
          </button>
          </div>
        </div>
      </div>

      {/* Main Split Body: Desktop Left Palette / Mobile Collapsible Bottom Dock + Full-Width Score Canvas */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Classic Notator SL 3.21 Left Partbox / Symbol Palette (desktop sidebar; mobile collapsible drawer) */}
        <aside
          className={`${
            mobileToolsOpen ? "flex max-h-48 border-b" : "hidden"
          } w-full flex-shrink-0 flex-col gap-2 overflow-y-auto border-notator-border-bright bg-notator-panel p-2 md:flex md:max-h-none ${activeTool==="sym-mark" && mark.subtype===58 ? "md:w-56":"md:w-40"} md:border-r md:border-b-0`}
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
            {onMarkNotes && toolBtn("attach", ">", "Note signs")}
            {onMarkNotes && activeTool === "attach" && <AttachedPalette mark={sign} set={setSign} meaning={meaning}/>}
            {toolBtn("sym-text", "T", "TEXT")}
            {toolBtn("sym-lyrics", "L", "LYRICS")}
            {toolBtn("sym-chord", "C", "CHORD")}
            {toolBtn("sym-mark","ƒ","Markings")}
            {activeTool==="sym-mark"&&<MarkPalette mark={mark} set={setMark} activate={()=>setActiveTool("sym-mark")}/>}
            {toolBtn("sym-meter","¾","Meter")}
            {activeTool==="sym-meter"&&<div className="col-span-full grid grid-cols-2 gap-1 text-[10px]">
              <select aria-label="Beats per bar" value={meter[0]} onChange={e=>setMeter([Number(e.target.value),meter[1]])}>
                <option value={0}>Remove</option>
                {Array.from({length:99},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}
              </select>
              <select aria-label="Meter denominator" value={meter[1]} onChange={e=>setMeter([meter[0],Number(e.target.value)])}>
                {METER_GROUPS.map(group => <optgroup key={group.label} label={group.label}>
                  {group.values.map(d => <option key={d} value={d}>/ {d}</option>)}
                </optgroup>)}
              </select>
              <span className="col-span-full leading-relaxed text-notator-text-muted">Click a bar to change the meter for all parts.</span>
              {openingWarning && <span className="col-span-full text-notator-red" role="alert">If you edit the opening meter, {openingWarning.charAt(0).toLowerCase()+openingWarning.slice(1)}</span>}
            </div>}
          </div>
        </aside>

        {/* Right Score Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {showEventSplit && activeTrack && (
            <ScoreEventPane key={activeTrack.slot} track={activeTrack} meta={activeMeta}
              signatures={signatures} scale={fileTickScale} onSeek={onSeek}
              onNote={index=>onInspectNote?.(activeTrack.trackIndex,index)}
              onMark={symbol=>setSelection({symbol,apply:patch=>onEditSymbol(activeTrack.trackIndex,patch)})}/>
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
              onFormat={onFormat}
              onStaff={onStaffChange&&staffMode==="auto"?editStaff:undefined}
              songTitle={songName}
              activeTool={activeTool}
              paper={paper}
              imagePage={layoutMode==="page"?imagePage:undefined}
              onSeek={onSeek}
              onAuditionNote={onAuditionNote}
              voice={voice} drumKey={activeMeta?.drumMap&&scope==="single"?drumKey:undefined}
              onPlaceNote={handlePlaceNote}
              onInspectNote={onInspectNote}
              onMark={(slot, ids, mark) => {
                const selected=new Set(ids);
                const notes=trackMetaBySlot?.[slot]?.notes.filter(n=>selected.has(n.eventIndex));
                if(!notes?.length || notes.length!==selected.size || !onMarkNotes?.(slot,notes,mark??sign)){
                  setEntryError("Could not attach this sign. Check the selected notes and any overlapping releases.");
                  return;
                }
                setEntryError("");
              }}
              onDeleteNote={(tick, pitch, slot, eventIndex) =>
                onDeleteNote(slot, tick, pitch, eventIndex)
              }
              onPlaceSymbol={handlePlaceSymbol}
              onDeleteSymbol={(sym,slot)=>{
                if(!onEditSymbol(slot,{...identifySymbol(sym),delete:true}))setEntryError("This mark changed. Select it again.");
              }}
              onRespell={onMarkNotes ? (slot,event,delta)=>{
                const note=trackMetaBySlot?.[slot]?.notes.find(n=>n.eventIndex===event);
                if(!note){setEntryError("Select the note again in the updated score.");return;}
                const current=note.attrs.enharmonicShift==null?0:note.attrs.enharmonicShift+3;
                const value=nextSpelling(current,delta);
                if(value!==current)setEntryError(onMarkNotes(slot,[note],{kind:"spelling",value})?"":"Could not change the spelling. Select the note again.");
              }:undefined}
              onFingering={(sym,slot,fingering)=>{
                setEntryError(onEditSymbol(slot,{...identifySymbol(sym),fingering})?"":"This grid changed. Select it again.");
              }}
              onInspectSymbol={(symbol,slot)=>setSelection({symbol,apply:patch=>onEditSymbol(slot,patch)})}
            />
          </div>

          {/* Bottom hint strip */}
          <div className="safe-pb flex items-center justify-between gap-3 border-t border-notator-border bg-notator-surface px-3 py-1.5 text-[10px] text-notator-text-dim">
            <span className="min-w-0">
              {outputError ? <span role="alert" className="text-notator-red">{outputError}</span> : activeTool === "select"
                ? <>Tap staff to seek<span className="hidden md:inline"> · Select a note, then H / Shift-H to respell · Alt-H for automatic</span></>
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
    </dialog>
  );
}
