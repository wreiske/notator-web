"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { Music2, Pause, Play, Repeat, SkipForward, Square, Star } from "lucide-react";
import Link from "next/link";
import { ScoreIcon } from "@/components/score/ClefSign";
import { DEMO_FILES } from "@/lib/notator/demos";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { NotatorMark } from "@/components/ui/NotatorMark";
import type { ClockState } from "@/lib/playback/midi-clock";
import type { EndingMode, PlaybackState } from "@/lib/playback/engine";
import type {
  PlayAlgorithm,
  SendMidiCommandName,
  SignatureChange,
  SongFlags,
  TempoChange,
  UnitorLearnMode,
} from "@/lib/son-parser/types";
import {
  formatNotatorPos,
  formatSmpte,
  formatTimeSignature,
  tickToSeconds,
} from "@/lib/notator/format";
import { MenuBar, type MenuDefinition } from "@/components/ui/MenuBar";
import { CommandMenu } from "@/components/ui/CommandMenu";
import type { TimingKey } from "@/lib/notator/timing";
import { AboutDialog } from "@/components/ui/AboutDialog";
import { NativeDialog } from "@/components/ui/NativeDialog";

export type TrackFunction =
  | "length-quantize"
  | "length-quantize-min"
  | "length-min"
  | "length-max"
  | "length-fixed"
  | "length-add"
  | "length-subtract"
  | "humanize"
  | "double-speed"
  | "half-speed"
  | "delete-short-notes"
  | "force-legato"
  | "overlap-correction"
  | "cut-inside-locators"
  | "cut-outside-locators"
  | "reverse-inside-locators"
  | "cut-and-move-pattern"
  | "insert-and-move-pattern"
  | "extract-channel"
  | "demix-channels"
  | "mixdown"
  | "check-duplicated"
  | "delete-keep-events"
  | "transform"
  | "normalize"
  | "extract-one-line"
  | "extract-all-lines"
  | "lines-to-channels";

interface TransportBarProps {
  state: PlaybackState;
  /** Song-absolute tick (or pattern tick in Pattern mode) */
  songTick: number;
  signatures?: SignatureChange[];
  timeSignature?: [number, number];
  tempoMap?: TempoChange[];
  baseTempo?: number;
  totalTicks: number;
  tempo: number;
  songName: string;
  fileTickScale?: number;
  smpteFps?: number;
  timecodeAt?: (tick: number, seconds: number) => { text:string; reference:boolean } | undefined;
  arrangeMode: boolean;
  loopEnabled: boolean;
  endingMode?: EndingMode | "saved";
  onCycleEnding?: () => void;
  classicCycle?: boolean;
  onToggleCycleTiming?: () => void;
  autoBuffer?: boolean;
  onToggleBuffer?: () => void;
  atariTiming?: boolean;
  atariClick?: boolean;
  onToggleClickSound?: () => void;
  dinTiming?: boolean;
  onToggleDin?: () => void;
  runningStatus?: boolean;
  onToggleRunningStatus?: () => void;
  onToggleClockRate?: () => void;
  cycleEnabled: boolean;
  autodropEnabled: boolean;
  clickEnabled: boolean;
  recordingActive?: boolean;
  recordArmed?: boolean;
  hasUndo?: boolean;
  hasNotepad?: boolean;
  songFlags?: SongFlags | null;
  hasSong?: boolean;
  // Transport
  onSeek?: (tick: number) => void;
  onCloseSong?: () => void;
  onStart: () => void;
  onCont: () => void;
  onStop: () => void;
  onTempoChange: (bpm: number) => void;
  onToggleArrangeMode: () => void;
  onToggleLoop: () => void;
  onToggleCycle: () => void;
  onToggleAutodrop: () => void;
  onToggleClick: () => void;
  onUndoTrack?: () => void;
  onCompareUndo?: () => void;
  onCompareBackup?: () => void;
  // File operations
  onNewSong?: () => void;
  onLoadFileClick?: () => void;
  onDemoLoad?: (path: string, name: string) => void;
  onSaveSon?: () => void;
  onSaveToDrive?: () => void;
  onUpgradeSon?: () => void;
  onImportMidi?: () => void;
  onExportMidi?: () => void;
  onExportDawMidi?: () => void;
  onExportPortsMidi?: () => void;
  onExportPatternMidi321?: () => void;
  onLoadArr?: () => void;
  onSaveArr?: () => void;
  onLoadPat?: () => void;
  onSavePat?: () => void;
  onLoadSeq?: () => void;
  onSaveSeq?: () => void;
  onNewPattern?: () => void;
  onNewArrange?: () => void;
  // MIDI
  midiThruEnabled?: boolean;
  midiOutputName?: string | null;
  sppEnabled?: boolean;
  onToggleSpp?: () => void;
  activeSenseNoBreak?: boolean;
  onToggleActiveSenseNoBreak?: () => void;
  startPlus96?: boolean;
  onToggleStartPlus96?: () => void;
  continuePlus96?: boolean;
  onToggleContinuePlus96?: () => void;
  onOpenUnitorLearn?: (mode: UnitorLearnMode) => void;
  onSendMidiCommand?: (cmd: SendMidiCommandName) => void;
  onToggleMidiThru?: () => void;
  onMidiPanic?: () => void;
  onOpenMidiSettings?: () => void;
  onOpenStudioCheck?: () => void;
  onOpenChannelMap?: () => void;
  onAutoMap?: () => void;
  // Editors & Dialogs
  onOpenScoreEditor?: () => void;
  onOpenPianoRoll?: () => void;
  onOpenEventList?: () => void;
  onOpenMatrix?: () => void;
  onOpenArrangement?: () => void;
  onOpenParameterMode?: () => void;
  onOpenPatternOverview?: () => void;
  onOpenSignatureChanges?: () => void;
  mappedDrumMode?: boolean;
  onToggleMappedDrumMode?: () => void;
  midiOutAudition?: boolean;
  onToggleMidiOutAudition?: () => void;
  noteDisplay?: boolean;
  onToggleNoteDisplay?: () => void;
  chordAudition?: boolean;
  onToggleChordAudition?: () => void;
  barCycle?: boolean;
  onToggleBarCycle?: () => void;
  onOpenSongSettings?: () => void;
  onRenamePattern?: () => void;
  onOpenProcessData?: (tab?: "data" | "attrs") => void;
  onOpenNotepad?: () => void;
  onOpenMacros?: () => void;
  onOpenFittime?: () => void;
  onOpenMaps?: (tab?: "universal" | "drum") => void;
  onOpenCopyTools?: (
    tab?: "track" | "segment" | "multi" | "pattern" | "arrange" | "arr2pat",
  ) => void;
  onOpenTempoSync?: (tab?: "ref" | "transform" | "tap" | "tape" | "touch") => void;
  tapeActive?: boolean;
  onOpenRmgHyper?: (tab?: "rmg" | "hyper" | "loadSetup") => void;
  onOpenSysexEditor?: () => void;
  onOpenScoreLayout?: (tab?: "print" | "printer" | "staff" | "fonts" | "notes") => void;
  onOpenMidiOptions?: (
    tab?: "thru" | "outputFilter" | "softLink" | "flags" | "transpose" | "meaning",
  ) => void;
  onOpenGrooveDesign?: (tab?: "user" | "adaptive" | "quantize" | "preset") => void;
  onOpenMidiMixer?: () => void;
  syncMode?: "internal" | "midiClock" | "tap" | "mtc";
  clockState?: ClockState;
  onToggleSyncMode?: (clockMenu?: boolean) => void;
  // Flags
  noPushNear1?: boolean;
  onToggleNoPushNear1?: () => void;
  arrPattCouple?: boolean;
  onToggleArrPattCouple?: () => void;
  screenRecord?: boolean;
  onToggleScreenRecord?: () => void;
  positionInMs?: boolean;
  onTogglePositionInMs?: () => void;
  positionInFrames?: boolean;
  onTogglePositionInFrames?: () => void;
  playAlgorithm?: PlayAlgorithm;
  onTogglePlayAlgorithm?: () => void;
  mouseAsSlider?: boolean;
  onToggleMouseAsSlider?: () => void;
  dynamicMouse?: boolean;
  onToggleDynamicMouse?: () => void;
  swapMouseButtons?: boolean;
  onToggleSwapMouseButtons?: () => void;
  onToggleHiRes1536?: () => void;
  onToggleDelayInMs?: () => void;
  onToggleTracks32?: () => void;
  // Quantize & Functions
  quantizeMode?: number;
  onQuantizeMode?: (mode: number) => void;
  onTimingKey?: (key: TimingKey) => void;
  onTrackFunction?: (kind: TrackFunction) => void;
}

const QUANTIZE_MODES = [
  "Musical Quantize I",
  "Musical Quantize II",
  "Capture Quantize",
  "Note On & Off Quantize",
  "Note On Quantize",
  "Quantize All",
];

const TRACK_FUNCTIONS: [string, TrackFunction][] = [
  ["Length Quantize…", "length-quantize"],
  ["Length Quantize, Minimum…", "length-quantize-min"],
  ["Minimum Length…", "length-min"],
  ["Maximum Length…", "length-max"],
  ["Fixed Length…", "length-fixed"],
  ["Add Length…", "length-add"],
  ["Subtract Length…", "length-subtract"],
  ["Humanize…", "humanize"],
];

const EDIT_FUNCTIONS: [string, TrackFunction][] = [
  ["Delete Short Notes…", "delete-short-notes"],
  ["Double Speed", "double-speed"],
  ["Half Speed", "half-speed"],
  ["Overlap Correction…", "overlap-correction"],
  ["Force Legato", "force-legato"],
  ["Cut Inside Locators", "cut-inside-locators"],
  ["Cut Outside Locators", "cut-outside-locators"],
  ["Reverse Inside Locators", "reverse-inside-locators"],
  ["Cut & Move Pattern", "cut-and-move-pattern"],
  ["Insert & Move Pattern", "insert-and-move-pattern"],
  ["Extract One Channel…", "extract-channel"],
  ["Demix All Channels…", "demix-channels"],
  ["Mixdown 16 Tracks", "mixdown"],
  ["Check: Duplicated", "check-duplicated"],
  ["Delete/Keep Events…", "delete-keep-events"],
  ["Transform…", "transform"],
];

const FPS_TABLE = [24, 25, 29.97, 30, 30];

export function TransportBar({
  state,
  songTick,
  signatures,
  timeSignature,
  tempoMap,
  baseTempo,
  totalTicks,
  tempo,
  songName,
  fileTickScale = 1,
  smpteFps = 1,
  timecodeAt,
  arrangeMode,
  loopEnabled,
  endingMode,
  onCycleEnding,
  classicCycle,
  onToggleCycleTiming,
  atariTiming,
  atariClick,
  onToggleClickSound,
  dinTiming,
  onToggleDin,
  runningStatus,
  onToggleRunningStatus,
  autoBuffer,
  onToggleBuffer,
  onToggleClockRate,
  cycleEnabled,
  autodropEnabled,
  clickEnabled,
  recordingActive = false,
  recordArmed = false,
  hasUndo = false,
  hasNotepad = false,
  songFlags,
  hasSong = false,
  onStart,
  onSeek,
  onCloseSong,
  onCont,
  onStop,
  onTempoChange,
  onToggleArrangeMode,
  onToggleLoop,
  onToggleCycle,
  onToggleAutodrop,
  onToggleClick,
  onUndoTrack,
  onCompareUndo,
  onCompareBackup,
  onNewSong,
  onLoadFileClick,
  onDemoLoad,
  onSaveSon,
  onSaveToDrive,
  onUpgradeSon,
  onImportMidi,
  onExportMidi,
  onExportDawMidi,
  onExportPortsMidi,
  onExportPatternMidi321,
  onLoadArr,
  onSaveArr,
  onLoadPat,
  onSavePat,
  onLoadSeq,
  onSaveSeq,
  onNewPattern,
  onNewArrange,
  midiThruEnabled,
  midiOutputName,
  sppEnabled = true,
  onToggleSpp,
  activeSenseNoBreak = false,
  onToggleActiveSenseNoBreak,
  startPlus96 = false,
  onToggleStartPlus96,
  continuePlus96 = false,
  onToggleContinuePlus96,
  onOpenUnitorLearn,
  onSendMidiCommand,
  onToggleMidiThru,
  onMidiPanic,
  onOpenMidiSettings,
  onOpenStudioCheck,
  onOpenChannelMap,
  onAutoMap,
  onOpenScoreEditor,
  onOpenPianoRoll,
  onOpenEventList,
  onOpenMatrix,
  onOpenArrangement,
  onOpenParameterMode,
  onOpenPatternOverview,
  onOpenSignatureChanges,
  mappedDrumMode = false,
  onToggleMappedDrumMode,
  midiOutAudition = true,
  onToggleMidiOutAudition,
  noteDisplay = false,
  onToggleNoteDisplay,
  chordAudition = true,
  onToggleChordAudition,
  barCycle = false,
  onToggleBarCycle,
  onOpenSongSettings,
  onRenamePattern,
  onOpenProcessData,
  onOpenNotepad,
  onOpenMacros,
  onOpenFittime,
  onOpenMaps,
  onOpenCopyTools,
  onOpenTempoSync,
  onOpenRmgHyper,
  onOpenSysexEditor,
  onOpenScoreLayout,
  onOpenMidiOptions,
  onOpenGrooveDesign,
  onOpenMidiMixer,
  syncMode = "internal",
  tapeActive = false,
  clockState = "internal",
  onToggleSyncMode,
  noPushNear1 = true,
  onToggleNoPushNear1,
  arrPattCouple = true,
  onToggleArrPattCouple,
  screenRecord = true,
  onToggleScreenRecord,
  positionInMs = false,
  onTogglePositionInMs,
  positionInFrames = false,
  onTogglePositionInFrames,
  playAlgorithm = "newInterleaved",
  onTogglePlayAlgorithm,
  mouseAsSlider = false,
  onToggleMouseAsSlider,
  dynamicMouse = true,
  onToggleDynamicMouse,
  swapMouseButtons = false,
  onToggleSwapMouseButtons,
  onToggleHiRes1536,
  onToggleDelayInMs,
  onToggleTracks32,
  quantizeMode,
  onQuantizeMode,
  onTimingKey,
  onTrackFunction,
}: TransportBarProps) {
  const followingClock = clockState === "locked" || clockState === "waiting";
  const tc = tapeActive ? "LTC" : "MTC";
  const clockLabel = syncMode === "tap" ? "TAP SYNC" : syncMode === "internal" ? "intern"
    : syncMode === "mtc" ? (clockState === "locked" ? tc + " LOCK" : clockState === "local" ? "LOCAL" :
      clockState === "waiting" ? tc + " WAIT" : tc)
    : clockState === "locked" ? "LOCKED"
    : clockState === "waiting" ? "WAITING"
    : clockState === "local" ? "LOCAL" : "MIDI CLK";
  const clockHelp = syncMode === "tap" ? "Following MIDI taps. Click for internal clock."
    : tapeActive ? "Listening to tape. Click for internal clock."
    : syncMode === "mtc" ? "Follow MIDI Time Code on ST In using the Sync Reference. Click for internal clock."
    : syncMode === "internal" ? "Switch to external MIDI Clock"
    : clockState === "locked" ? "Following MIDI Clock on ST In. Click for internal clock."
    : clockState === "waiting" ? "Clock stopped. Waiting for more pulses on ST In."
    : clockState === "local" ? "Playing locally until the next external Start or Continue."
    : "Ready for Start, Continue or Song Position on ST In. Start here to play locally.";
  const [aboutOpen, setAboutOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tempoDraft, setTempoDraft] = useState<string | null>(null);

  const [scrub, setScrub] = useState<number | null>(null);
  const isDragging = useRef(false);
  const displayTick = scrub ?? songTick;
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.key !== "?" || e.defaultPrevented || e.ctrlKey || e.metaKey ||
          (e.target as HTMLElement)?.closest("input, textarea, select, dialog, [role=dialog], [role=menu], [contenteditable]")) return;
      e.preventDefault();
      setShortcutsOpen(true);
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);

  const timeSigDisplay = formatTimeSignature(
    signatures,
    displayTick,
    timeSignature,
  );
  const pos = formatNotatorPos(displayTick, signatures, fileTickScale);
  const totalPos = formatNotatorPos(totalTicks, signatures, fileTickScale);
  const elapsedSecs = tickToSeconds(
    displayTick,
    tempoMap,
    baseTempo || tempo,
    tempo,
  );
  const fpsVal = FPS_TABLE[smpteFps] ?? 25;
  const code = timecodeAt?.(displayTick, elapsedSecs);
  const smpteDisplay = code?.text ?? formatSmpte(elapsedSecs, Math.round(fpsVal));

  const menus: MenuDefinition[] = useMemo(
    () => [
      {
        label: "Desk",
        items: [
          {
            label: "About Notator Online…",
            onClick: () => setAboutOpen(true),
          },
          {
            label: "Keyboard Shortcuts…",
            onClick: () => setShortcutsOpen(true),
            suffix: "?",
          },
        ],
      },
      {
        label: "File",
        items: [
          {
            label: "New Song (3.21)",
            onClick: onNewSong,
            disabled: !onNewSong,
          },
          {
            label: "Load .SON File…",
            onClick: onLoadFileClick,
          },
          {
            label: "Save .SON File…",
            onClick: onSaveSon,
            disabled: !hasSong || !onSaveSon,
            suffix: "⌘S",
          },
          ...(onSaveToDrive ? [{ label: "Save to My Files…", onClick: onSaveToDrive }] : []),
          {
            label: "Close Song",
            onClick: onCloseSong,
            disabled: !hasSong,
          },
          {
            label: "Upgrade to 3.21 Format",
            onClick: onUpgradeSon,
            disabled: !hasSong || !onUpgradeSon,
          },
          { label: "", separator: true },
          {
            label: "Import Standard MIDI (.MID)…",
            onClick: onImportMidi,
            disabled: !hasSong || !onImportMidi,
          },
          {
            label: "Export MIDI for DAW (.MID)…",
            onClick: onExportDawMidi,
            disabled: !hasSong || !onExportDawMidi,
          },
          {
            label: "Export Song as MIDI (.MID)…",
            onClick: onExportMidi,
            disabled: !hasSong || !onExportMidi,
            suffix: "⌘E",
          },
          {
            label: "Export Original MIDI by Port…",
            onClick: onExportPortsMidi,
            disabled: !hasSong || !onExportPortsMidi,
            suffix: arrangeMode ? "Arrange" : "Pattern",
          },
          {
            label: "Export Pattern 3.21 MIDI…",
            onClick: onExportPatternMidi321,
            disabled: !hasSong || !onExportPatternMidi321,
          },
          { label: "", separator: true },
          {
            label: "Load Arrange (.ARR)…",
            onClick: onLoadArr,
            disabled: !hasSong || !onLoadArr,
          },
          {
            label: "Save Arrange (.ARR)",
            onClick: onSaveArr,
            disabled: !hasSong || !onSaveArr,
          },
          {
            label: "Load Pattern (.PAT)…",
            onClick: onLoadPat,
            disabled: !hasSong || !onLoadPat,
          },
          {
            label: "Save Pattern (.PAT)",
            onClick: onSavePat,
            disabled: !hasSong || !onSavePat,
          },
          {
            label: "Load Track (.SEQ)…",
            onClick: onLoadSeq,
            disabled: !hasSong || !onLoadSeq,
          },
          {
            label: "Save Track (.SEQ)",
            onClick: onSaveSeq,
            disabled: !hasSong || !onSaveSeq,
          },
          {
            label: "Load Setup from .SON…",
            onClick: () => onOpenRmgHyper?.("loadSetup"),
            disabled: !hasSong || !onOpenRmgHyper,
          },
          {
            label: "Sync Reference (.REF)…",
            onClick: () => onOpenTempoSync?.("ref"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          { label: "", separator: true },
          {
            label: "New Pattern (Clear Active)",
            onClick: onNewPattern,
            disabled: !hasSong || !onNewPattern,
          },
          {
            label: "New Arrange (Clear)",
            onClick: onNewArrange,
            disabled: !hasSong || !onNewArrange,
          },
          { label: "", separator: true },
          ...DEMO_FILES.map((demo) => ({
            label: `Demo: ${demo.name}`,
            onClick: () => onDemoLoad?.(demo.path, demo.name),
          })),
        ],
      },
      {
        label: "Functions",
        items: [
          {
            label: "Process Data…",
            onClick: () => onOpenProcessData?.("data"),
            disabled: !hasSong || !onOpenProcessData,
          },
          {
            label: "Process Note Attributes…",
            onClick: () => onOpenProcessData?.("attrs"),
            disabled: !hasSong || !onOpenProcessData,
          },
          {
            label: "Normalize Track…",
            onClick: () => onTrackFunction?.("normalize"),
            disabled: !hasSong || !onTrackFunction,
          },
          { label: "", separator: true },
          {
            label: "Extract One Line (Voice Split)",
            onClick: () => onTrackFunction?.("extract-one-line"),
            disabled: !hasSong || !onTrackFunction,
          },
          {
            label: "Extract All Lines",
            onClick: () => onTrackFunction?.("extract-all-lines"),
            disabled: !hasSong || !onTrackFunction,
          },
          {
            label: "Lines to Channels",
            onClick: () => onTrackFunction?.("lines-to-channels"),
            disabled: !hasSong || !onTrackFunction,
          },
          { label: "", separator: true },
          ...EDIT_FUNCTIONS.map(([label, kind]) => ({
            label,
            onClick: () => onTrackFunction?.(kind),
            disabled: !hasSong || !onTrackFunction,
          })),
          { label: "", separator: true },
          {
            label: "Rename Pattern…",
            onClick: onRenamePattern,
            disabled: !hasSong || !onRenamePattern,
          },
        ],
      },
      {
        label: "Quantize",
        items: [
          {
            label: "Preview quantize & capture…",
            onClick: () => onOpenGrooveDesign?.("quantize"),
            disabled: !hasSong || !onOpenGrooveDesign,
          },
          ...([
            ["Apply last quantize", "q"],
            ["Apply last groove", "g"],
            ["Dynamic groove", "v"],
            ["Fix current timing", "f"],
          ] as const).map(([label, key]) => ({
            label,
            suffix: key.toUpperCase(),
            onClick: () => onTimingKey?.(key),
            disabled: !hasSong || !onTimingKey,
          })),
          { label: "", separator: true },
          ...QUANTIZE_MODES.map((label, mode) => ({
            label: (quantizeMode === mode ? "✓ " : "   ") + label,
            onClick: () => onQuantizeMode?.(mode),
            disabled: !hasSong || !onQuantizeMode,
          })),
          { label: "", separator: true },
          ...TRACK_FUNCTIONS.map(([label, kind]) => ({
            label,
            onClick: () => onTrackFunction?.(kind),
            disabled: !hasSong || !onTrackFunction,
          })),
          { label: "", separator: true },
          {
            label: "Groove presets…",
            onClick: () => onOpenGrooveDesign?.("preset"),
            disabled: !hasSong || !onOpenGrooveDesign,
          },
          {
            label: "Groove Design / User Grooves…",
            suffix: "Alt G",
            onClick: () => onOpenGrooveDesign?.("user"),
            disabled: !hasSong || !onOpenGrooveDesign,
          },
          {
            label: "Adaptive Groove Sets (1–8)…",
            suffix: "Alt A",
            onClick: () => onOpenGrooveDesign?.("adaptive"),
            disabled: !hasSong || !onOpenGrooveDesign,
          },
        ],
      },
      {
        label: "MIDI",
        className: "!text-notator-text-muted font-bold",
        items: [
          {
            label: midiThruEnabled ? "✓ MIDI Thru" : "   MIDI Thru",
            onClick: onToggleMidiThru,
          },
          {
            label: "All Notes Off (Panic)",
            onClick: onMidiPanic,
          },
          { label: "", separator: true },
          {
            label: "MIDI Channel Map…",
            onClick: onOpenChannelMap,
            disabled: !hasSong || !onOpenChannelMap,
          },
          {
            label: "Auto Map instruments…",
            onClick: onAutoMap,
            disabled: !hasSong || !onAutoMap,
          },
          {
            label: "Drum Map Editor…",
            onClick: () => onOpenMaps?.("drum"),
            disabled: !hasSong || !onOpenMaps,
          },
          {
            label: "RMG · Live faders…",
            suffix: "M",
            onClick: () => onOpenRmgHyper?.("rmg"),
            disabled: !hasSong || !onOpenRmgHyper,
          },
          {
            label: "MIDI Mixer Automation (64 Ch)…",
            onClick: onOpenMidiMixer,
            disabled: !hasSong || !onOpenMidiMixer,
          },
          {
            label: "SysEx Bulk Dump Editor…",
            onClick: onOpenSysexEditor,
            disabled: !hasSong || !onOpenSysexEditor,
          },
          {
            label:
              syncMode === "midiClock"
                ? "✓ Sync: External MIDI Clock"
                : "   Sync: External MIDI Clock",
            onClick: () => onToggleSyncMode?.(true),
            disabled: !hasSong || !onToggleSyncMode,
          },
          {
            label: "Human Touch…",
            onClick: () => onOpenTempoSync?.("touch"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: tapeActive ? "✓ Tape sync & LTC…" : "Tape sync & LTC…",
            onClick: () => onOpenTempoSync?.("tape"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: syncMode === "mtc" && !tapeActive ? "✓ MIDI Time Code…" : "MIDI Time Code…",
            onClick: () => onOpenTempoSync?.("ref"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: syncMode === "tap" ? "✓ Tap Sync…" : "Tap Sync…",
            onClick: () => onOpenTempoSync?.("tap"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: "MIDI Options, Thru & Chase…",
            onClick: () => onOpenMidiOptions?.("thru"),
            disabled: !hasSong || !onOpenMidiOptions,
          },
          {
            label: "Output Filter (Track)…",
            onClick: () => onOpenMidiOptions?.("outputFilter"),
            disabled: !hasSong || !onOpenMidiOptions,
          },
          ...(onToggleSpp ? [{
            label: sppEnabled ? "✓ Position Pointer (0xF2)" : "   Position Pointer (0xF2)",
            onClick: onToggleSpp,
            disabled: !hasSong,
          }] : []),
          ...(onToggleActiveSenseNoBreak ? [{
            label: activeSenseNoBreak ? "✓ Active-Sense NoBreak (0xFE)" : "   Active-Sense NoBreak (0xFE)",
            onClick: onToggleActiveSenseNoBreak,
            disabled: !hasSong,
          }] : []),
          ...(onToggleStartPlus96 ? [{
            label: startPlus96 ? "✓ Start +1/96" : "   Start +1/96",
            onClick: onToggleStartPlus96,
            disabled: !hasSong,
          }] : []),
          ...(onToggleContinuePlus96 ? [{
            label: continuePlus96 ? "✓ Continue +1/96" : "   Continue +1/96",
            onClick: onToggleContinuePlus96,
            disabled: !hasSong,
          }] : []),
          ...(onOpenUnitorLearn ? [
            { label: "", separator: true },
            {
              label: "Unitor: Learn SMPTE/Tap…",
              onClick: () => onOpenUnitorLearn("smpteTap"),
              disabled: !hasSong,
            },
            {
              label: "Unitor: Learn SMPTE/MIDI…",
              onClick: () => onOpenUnitorLearn("smpteMidi"),
              disabled: !hasSong,
            },
            {
              label: "Unitor: Learn SMPTE/intern…",
              onClick: () => onOpenUnitorLearn("smpteIntern"),
              disabled: !hasSong,
            },
          ] : []),
          ...(onSendMidiCommand ? [
            { label: "", separator: true },
            {
              label: "Send: Omni On / Poly (1)",
              onClick: () => onSendMidiCommand("omniOnPoly"),
            },
            {
              label: "Send: Omni Off / Poly (3)",
              onClick: () => onSendMidiCommand("omniOffPoly"),
            },
            {
              label: "Send: Maximum Volume",
              onClick: () => onSendMidiCommand("maxVolume"),
            },
            {
              label: "Send: Reset Controls",
              onClick: () => onSendMidiCommand("resetControls"),
            },
          ] : []),
          { label: "", separator: true },
          {
            label: "MIDI Settings & 6-Port Routing…",
            onClick: onOpenMidiSettings,
          },
          {
            label: "Studio check…",
            onClick: onOpenStudioCheck,
            disabled: !hasSong || !onOpenStudioCheck,
          },
        ],
      },
      {
        label: "Flags",
        items: [
          {
            label: arrangeMode
              ? "✓ Arrange Mode (ARRANGE ON)"
              : "   Arrange Mode (ARRANGE --)",
            onClick: onToggleArrangeMode,
            disabled: !hasSong,
          },
          {
            label: cycleEnabled ? "✓ Cycle (Locators)" : "   Cycle (Locators)",
            onClick: onToggleCycle,
            disabled: !hasSong,
          },
          ...(atariTiming !== undefined ? [{
            label: "Internal clock",
            suffix: atariTiming ? "Atari ST" : "Exact BPM",
            onClick: onToggleClockRate,
            disabled: !hasSong || !onToggleClockRate || followingClock || state === "playing",
          }] : []),
          ...(onToggleDin ? [{
            label: "MIDI output timing",
            suffix: dinTiming ? "DIN cable" : "Direct",
            onClick: onToggleDin,
            disabled: !hasSong || state === "playing" || followingClock || recordArmed,
          }] : []),
          ...(dinTiming && onToggleRunningStatus ? [{
            label: "DIN running status",
            suffix: runningStatus ? "Assume on" : "Off",
            onClick: onToggleRunningStatus,
            disabled: !hasSong || state === "playing" || followingClock || recordArmed,
          }] : []),
          ...(onToggleBuffer ? [{
            label: "Synth buffer",
            suffix: autoBuffer ? "Automatic" : "Live",
            onClick: onToggleBuffer,
          }] : []),
          ...(onToggleCycleTiming ? [{
            label: "Cycle timing",
            suffix: classicCycle ? "Notator 3.21" : "Exact locators",
            onClick: onToggleCycleTiming,
            disabled: !hasSong || followingClock,
          }] : []),
          {
            label: autodropEnabled ? "✓ Autodrop" : "   Autodrop",
            onClick: onToggleAutodrop,
            disabled: !hasSong,
          },
          {
            label: loopEnabled ? "✓ Loop Pattern/Song" : "   Loop Pattern/Song",
            onClick: onToggleLoop,
            disabled: !hasSong,
          },
          ...(endingMode ? [{
            label: "Playback end",
            suffix: { auto: "Follow track loops", untilStop: "Manual stop", atari: "Atari limit", finite: "Play once", saved: "Saved Stop" }[endingMode],
            onClick: onCycleEnding,
            disabled: loopEnabled || !onCycleEnding,
          }] : []),
          {
            label: clickEnabled ? "✓ Metronome Click" : "   Metronome Click",
            onClick: onToggleClick,
            disabled: !hasSong,
          },
          ...(onToggleClickSound ? [{
            label: "Click sound",
            suffix: atariClick ? "Atari ST" : "Accented",
            onClick: onToggleClickSound,
            disabled: !hasSong,
          }] : []),
          ...(onToggleScreenRecord ? [{
            label: screenRecord ? "✓ Screen Record" : "   Screen Record",
            onClick: onToggleScreenRecord,
            disabled: !hasSong,
          }] : []),
          ...(onToggleArrPattCouple ? [{
            label: arrPattCouple ? "✓ Arr/Patt Couple" : "   Arr/Patt Couple",
            onClick: onToggleArrPattCouple,
            disabled: !hasSong,
          }] : []),
          ...(onToggleNoPushNear1 ? [{
            label: noPushNear1 ? "✓ No Push near 1" : "   No Push near 1",
            onClick: onToggleNoPushNear1,
            disabled: !hasSong,
          }] : []),
          ...(onTogglePositionInMs ? [{
            label: positionInMs ? "✓ Position in ms" : "   Position in ms",
            onClick: onTogglePositionInMs,
            disabled: !hasSong,
          }] : []),
          ...(onTogglePositionInFrames ? [{
            label: positionInFrames ? "✓ Position in Frames" : "   Position in Frames",
            onClick: onTogglePositionInFrames,
            disabled: !hasSong,
          }] : []),
          ...(onTogglePlayAlgorithm ? [{
            label: "Play Algorithm",
            suffix: playAlgorithm === "newInterleaved" ? "New (Interleaved)" : "Old (Track-by-Track)",
            onClick: onTogglePlayAlgorithm,
            disabled: !hasSong,
          }] : []),
          ...(onToggleMouseAsSlider ? [{
            label: mouseAsSlider ? "✓ Mouse as Slider" : "   Mouse as Slider",
            onClick: onToggleMouseAsSlider,
          }] : []),
          ...(onToggleDynamicMouse ? [{
            label: dynamicMouse ? "✓ Dynamic Mouse" : "   Dynamic Mouse",
            onClick: onToggleDynamicMouse,
            disabled: !hasSong,
          }] : []),
          ...(onToggleSwapMouseButtons ? [{
            label: swapMouseButtons ? "✓ Swap Mouse Buttons" : "   Swap Mouse Buttons",
            onClick: onToggleSwapMouseButtons,
            disabled: !hasSong,
          }] : []),
          { label: "", separator: true },
          {
            label:
              songFlags?.hiRes1536 || fileTickScale > 1
                ? "✓ 1/1536 Hi-Res Ticks"
                : "   1/1536 Hi-Res Ticks",
            onClick: onToggleHiRes1536,
            disabled: !hasSong || !onToggleHiRes1536,
          },
          {
            label: songFlags?.delayInMsDisplay
              ? "✓ Delay in ms"
              : "   Delay in ms",
            onClick: onToggleDelayInMs,
            disabled: !hasSong || !onToggleDelayInMs,
          },
          {
            label: songFlags?.tracks32PerPattern
              ? "✓ 32 Tracks / Pattern"
              : "   32 Tracks / Pattern",
            onClick: onToggleTracks32,
            disabled: !hasSong || !onToggleTracks32,
          },
        ],
      },
      {
        label: "Options",
        items: [
          {
            label: "Pattern Overview (1–99)…",
            onClick: onOpenPatternOverview,
            disabled: !hasSong || !onOpenPatternOverview,
          },
          {
            label: "Soft Link Filter…",
            onClick: () => onOpenMidiOptions?.("softLink"),
            disabled: !hasSong || !onOpenMidiOptions,
          },
          { label: "", separator: true },
          {
            label: "Keyboard macros…",
            onClick: onOpenMacros,
            disabled: !hasSong || !onOpenMacros,
          },
          {
            label: hasNotepad ? "★ Notepad…" : "Notepad…",
            onClick: onOpenNotepad,
            disabled: !hasSong || !onOpenNotepad,
          },
          {
            label: "Universal Maps (0–4)…",
            onClick: () => onOpenMaps?.("universal"),
            disabled: !hasSong || !onOpenMaps,
          },
          {
            label: "Drum Map…",
            onClick: () => onOpenMaps?.("drum"),
            disabled: !hasSong || !onOpenMaps,
          },
          {
            label: "Fittime Calculator…",
            onClick: onOpenFittime,
            disabled: !hasSong || !onOpenFittime,
          },
          {
            label: "Sync Reference & Tempo Track…",
            onClick: () => onOpenTempoSync?.("ref"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: "Tap Tempo / Interpreter…",
            onClick: () => onOpenTempoSync?.("tap"),
            disabled: !hasSong || !onOpenTempoSync,
          },
          {
            label: "Score Layout, Fonts & Staff…",
            onClick: () => onOpenScoreLayout?.("print"),
            disabled: !hasSong || !onOpenScoreLayout,
          },
          {
            label: "Song & Time Sig Settings…",
            onClick: onOpenSongSettings,
            disabled: !hasSong || !onOpenSongSettings,
          },
          { label: "", separator: true },
          {
            label: !midiOutputName ? "✓ Built-in GM Synth" : "   Built-in GM Synth",
            onClick: onOpenMidiSettings,
          },
          {
            label: midiOutputName
              ? `✓ Out: ${midiOutputName}`
              : "   Web MIDI Output…",
            onClick: onOpenMidiSettings,
          },
        ],
      },
      {
        label: "Edit",
        items: [
          {
            label: "Music Score Editor…",
            onClick: onOpenScoreEditor,
            disabled: !hasSong || !onOpenScoreEditor,
            suffix: "S",
          },
          {
            label: "Piano Roll…",
            onClick: onOpenPianoRoll,
            disabled: !hasSong || !onOpenPianoRoll,
          },
          {
            label: "Matrix Editor…",
            onClick: onOpenMatrix,
            disabled: !hasSong || !onOpenMatrix,
            suffix: "E, K",
          },
          {
            label: "Event List…",
            suffix: "E",
            onClick: onOpenEventList,
            disabled: !hasSong || !onOpenEventList,
          },
          {
            label: "Hyper Edit…  J",
            onClick: () => onOpenRmgHyper?.("hyper"),
            disabled: !hasSong || !onOpenRmgHyper,
          },
          {
            label: "Graphic Arrange…  K",
            onClick: onOpenArrangement,
            disabled: !hasSong || !onOpenArrangement,
          },
          {
            label: "Parameter Mode…",
            suffix: "X",
            onClick: onOpenParameterMode,
            disabled: !hasSong || !onOpenParameterMode,
          },
          {
            label: "Signature Changes…",
            onClick: onOpenSignatureChanges,
            disabled: !hasSong || !onOpenSignatureChanges,
          },
          ...(onToggleMappedDrumMode ? [{
            label: mappedDrumMode ? "✓ Mapped Drum Mode" : "   Mapped Drum Mode",
            onClick: onToggleMappedDrumMode,
            disabled: !hasSong,
          }] : []),
          ...(onToggleMidiOutAudition ? [{
            label: midiOutAudition ? "✓ Edit: MIDI Out" : "   Edit: MIDI Out",
            onClick: onToggleMidiOutAudition,
            disabled: !hasSong,
          }] : []),
          ...(onToggleNoteDisplay ? [{
            label: noteDisplay ? "✓ NOTE Display (Split)" : "   NOTE Display (Split)",
            suffix: "N",
            onClick: onToggleNoteDisplay,
            disabled: !hasSong,
          }] : []),
          ...(onToggleChordAudition ? [{
            label: chordAudition ? "✓ Chord Audition" : "   Chord Audition",
            onClick: onToggleChordAudition,
            disabled: !hasSong,
          }] : []),
          ...(onToggleBarCycle ? [{
            label: barCycle ? "✓ Bar Cycle" : "   Bar Cycle",
            onClick: onToggleBarCycle,
            disabled: !hasSong,
          }] : []),
          { label: "", separator: true },
          {
            label: "Compare Undo track…",
            onClick: onCompareUndo,
            disabled: !hasSong || !onCompareUndo,
          },
          {
            label: "Compare backup…",
            onClick: onCompareBackup,
            disabled: !hasSong || !onCompareBackup,
          },
          {
            label: hasUndo ? "Undo Last Track Edit" : "Undo Track (Empty)",
            onClick: onUndoTrack,
            disabled: !hasSong || !onUndoTrack,
            suffix: "⌘Z",
          },
        ],
      },
      {
        label: "Copy",
        items: [
          {
            label: "Track Copy / Swap / Merge…",
            onClick: () => onOpenCopyTools?.("track"),
            disabled: !hasSong || !onOpenCopyTools,
          },
          {
            label: "Segment Copy…",
            onClick: () => onOpenCopyTools?.("segment"),
            disabled: !hasSong || !onOpenCopyTools,
          },
          {
            label: "Multi Copy (1–16 Tracks)…",
            onClick: () => onOpenCopyTools?.("multi"),
            disabled: !hasSong || !onOpenCopyTools,
          },
          {
            label: "Pattern Copy…",
            onClick: () => onOpenCopyTools?.("pattern"),
            disabled: !hasSong || !onOpenCopyTools,
          },
          {
            label: "Arrange Copy…",
            onClick: () => onOpenCopyTools?.("arrange"),
            disabled: !hasSong || !onOpenCopyTools,
          },
          { label: "", separator: true },
          {
            label: "Arrange → Pattern (Arr-to-Patt)…",
            onClick: () => onOpenCopyTools?.("arr2pat"),
            disabled: !hasSong || !onOpenCopyTools,
          },
        ],
      },
      {
        label: "Help",
        items: [
          {
            label: "Keyboard Shortcuts…",
            onClick: () => setShortcutsOpen(true),
          },
          {
            label: "Guides & tutorials ↗",
            href: "https://notator.online/guides",
          },
          {
            label: "GitHub Repository ↗",
            href: "https://github.com/wreiske/notator-web",
          },
          {
            label: "About .SON Format ↗",
            href: "https://github.com/wreiske/notator-web#-son-file-format",
          },
          { label: "", separator: true },
          {
            label: "About Notator Online…",
            onClick: () => setAboutOpen(true),
          },
        ],
      },
    ],
    [
      hasSong,
      onCloseSong,
      onNewSong,
      onLoadFileClick,
      onDemoLoad,
      onSaveSon,
      onSaveToDrive,
      onUpgradeSon,
      onImportMidi,
      onExportMidi,
      onExportDawMidi,
      onExportPortsMidi,
      onExportPatternMidi321,
      onLoadArr,
      onSaveArr,
      onLoadPat,
      onSavePat,
      onLoadSeq,
      onSaveSeq,
      onNewPattern,
      onNewArrange,
      arrangeMode,
      loopEnabled,
      endingMode,
      onCycleEnding,
      classicCycle,
      onToggleCycleTiming,
      atariTiming,
      atariClick,
      onToggleClickSound,
      dinTiming,
      onToggleDin,
      runningStatus,
      onToggleRunningStatus,
      recordArmed,
      autoBuffer,
      onToggleBuffer,
      onToggleClockRate,
      state,
      followingClock,
      cycleEnabled,
      autodropEnabled,
      clickEnabled,
      hasUndo,
      hasNotepad,
      songFlags,
      fileTickScale,
      onToggleArrangeMode,
      onToggleLoop,
      onToggleCycle,
      onToggleAutodrop,
      onToggleClick,
      onUndoTrack,
      onCompareUndo,
      onCompareBackup,
      onToggleHiRes1536,
      onToggleDelayInMs,
      onToggleTracks32,
      midiThruEnabled,
      midiOutputName,
      sppEnabled,
      onToggleSpp,
      onSendMidiCommand,
      onToggleMidiThru,
      onMidiPanic,
      onOpenMidiSettings,
      onOpenStudioCheck,
      onOpenChannelMap,
      onAutoMap,
      onOpenScoreEditor,
      onOpenPianoRoll,
      onOpenEventList,
      onOpenMatrix,
      onOpenArrangement,
      onOpenParameterMode,
      onOpenPatternOverview,
      onOpenSignatureChanges,
      mappedDrumMode,
      onToggleMappedDrumMode,
      midiOutAudition,
      onToggleMidiOutAudition,
      onOpenSongSettings,
      onRenamePattern,
      onOpenProcessData,
      onOpenNotepad,
      onOpenMacros,
      onOpenFittime,
      onOpenMaps,
      onOpenCopyTools,
      onOpenTempoSync,
      onOpenRmgHyper,
      onOpenSysexEditor,
      onOpenScoreLayout,
      onOpenMidiOptions,
      onOpenGrooveDesign,
      onOpenMidiMixer,
      syncMode,
      tapeActive,
      onToggleSyncMode,
      noPushNear1,
      onToggleNoPushNear1,
      arrPattCouple,
      onToggleArrPattCouple,
      screenRecord,
      onToggleScreenRecord,
      positionInMs,
      onTogglePositionInMs,
      positionInFrames,
      onTogglePositionInFrames,
      quantizeMode,
      onQuantizeMode,
      onTimingKey,
      onTrackFunction,
      activeSenseNoBreak,
      onToggleActiveSenseNoBreak,
      startPlus96,
      onToggleStartPlus96,
      continuePlus96,
      onToggleContinuePlus96,
      onOpenUnitorLearn,
      noteDisplay,
      onToggleNoteDisplay,
      chordAudition,
      onToggleChordAudition,
      barCycle,
      onToggleBarCycle,
      playAlgorithm,
      onTogglePlayAlgorithm,
      mouseAsSlider,
      onToggleMouseAsSlider,
      dynamicMouse,
      onToggleDynamicMouse,
      swapMouseButtons,
      onToggleSwapMouseButtons,
    ],
  );

  const commitTempo = () => {
    if (tempoDraft === null) return;
    const v = Number(tempoDraft);
    setTempoDraft(null);
    if (Number.isFinite(v) && v >= 25 && v <= 250) {
      onTempoChange(Math.round(v * 10000) / 10000);
    }
  };

  return (
    <div className="transport-bar sticky top-0 z-40 shrink-0 select-none border-b border-notator-border-bright bg-notator-panel font-mono text-notator-text">
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />

      <NativeDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        title="Notator SL 3.21 Keyboard Shortcuts"
        widthClass="w-[460px]"
        id="shortcuts-dialog"
        footer={
          <button
            type="button"
            onClick={() => setShortcutsOpen(false)}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
          >
            OK
          </button>
        }
      >
        <div className="space-y-1.5 text-[11px]">
          {[
            ["0 (or Numpad 0)", "START — Play from Left Locator / Bar 1"],
            [". (or Numpad .)", "CONT — Continue from current position / Pause"],
            ["Enter", "STOP — Stop in place (press twice to rewind)"],
            ["Space", "Play/Pause (or DROP punch-in/out while recording)"],
            ["E", "Event list and Matrix for the selected track"],
            ["J", "Hyper Edit the selected track"],
            ["M", "Live faders (RMG)"],
            ["F3–F10", "Recall both locators and jump left"],
            ["Alt + F1–F10", "Recall the Arrange mute group"],
            ["Add Shift", "Store locators or a mute group"],
            ["Alt + Space", "Record a keyboard macro"],
            ["Number row 1–99", "Inspect a pattern or play it in Pattern mode"],
            ["↑ / ↓", "Select the previous or next track"],
            ["Pad 1–9 / L Shift + Pad 0–6", "Select track 1–9 or 10–16"],
            ["Shift + Backspace", "Name or initialize the selected track"],
            ["Shift + N", "Name the current pattern"],
            ["O / C", "Toggle Solo or Cycle"],
            ["A", "Switch between Arrange and Pattern, also in the event list"],
            ["K", "Edit the arrangement"],
            ["Q / G", "Recall Quantize or Groove on this track"],
            ["V", "Apply dynamics from the current user groove"],
            ["F", "Fix the track timing"],
            ["Alt+G / Alt+A", "User Groove or Adaptive Groove"],
            ["*", "RECORD — Arm/disarm track recording"],
            ["/", "PUNCH — Toggle live punch-in recording"],
            ["[ / ]", "Step backward / forward 1 bar"],
            ["Alt+T", "Transform the selected track or a pattern range"],
            ["⌘Z / Ctrl+Z", "Undo or redo a Transform or track edit"],
            ["⌘S / Ctrl+S", "Save .SON file"],
            ["A W S E D F T G Y H U J K", "Play MIDI notes with Record armed"],
            ["Shift + A–K", "Play into the buffer during playback"],
            ["Shift + Enter", "Keep the buffer on an empty track before Stop"],
          ].map(([key, desc]) => (
            <div
              key={key}
              className="flex items-center justify-between border-b border-notator-border/40 pb-1"
            >
              <kbd className="rounded border border-notator-border-bright bg-notator-bg px-1.5 py-0.5 text-[10px] font-bold text-notator-accent">
                {key}
              </kbd>
              <span className="text-right text-notator-text-muted">{desc}</span>
            </div>
          ))}
        </div>
      </NativeDialog>

      {/* Top GEM-style Menu Bar */}
      <div className="application-bar flex items-center gap-1 border-b border-notator-border bg-notator-bg px-2 py-0.5 text-[11px]">
        {hasSong ? (
          <button type="button" className="mr-1 shrink-0" onClick={onCloseSong} aria-label="Close song and return to file picker" title="Close song">
            <NotatorMark size={22} />
          </button>
        ) : (
          <Link href="/" prefetch={false} className="mr-1 shrink-0" aria-label="Notator Online home"><NotatorMark size={24} /></Link>
        )}
        <div className="application-menus min-w-0 flex-1 overflow-hidden"><MenuBar menus={menus} /></div>
        <CommandMenu menus={menus} />
        <span className="compact-song min-w-0 flex-1 truncate font-bold" title={songName}>
          {hasSong ? songName : "Notator Online"}
        </span>
        {hasSong && (recordArmed || recordingActive) && (
          <span role="status" className="compact-recording shrink-0 font-bold text-notator-red sm:hidden">
            {recordingActive ? "● REC" : "● ARMED"}
          </span>
        )}
        {hasSong && hasNotepad && onOpenNotepad && (
          <button
            type="button"
            onClick={onOpenNotepad}
            className="compact-notepad"
            aria-label="Open song notes"
            title="Open Notepad"
          >
            Notes
          </button>
        )}
        {hasSong && (
          <button type="button" onClick={onSaveSon} className="menu-action" title="Save .SON file (Ctrl or ⌘ S)">Save</button>
        )}
        {hasSong && onSaveToDrive && (
          <button type="button" onClick={onSaveToDrive} className="save-in-header">
            Save to My Files
          </button>
        )}
        <button type="button" onClick={() => setShortcutsOpen(true)} className="menu-action" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">?</button>
        <ThemeSwitcher compact />
        <span className="ml-2 hidden shrink-0 tracking-[.2em] text-notator-text-muted lg:inline">NOTATOR SL <b className="text-notator-accent">3.21</b></span>
      </div>

      {hasSong && <>
      {/* Main Atari ST Notator LCD Status Row */}
      <div
        role="toolbar"
        aria-label="Song status and timing"
        className="timing-strip"
      >
        <div className="meter-controls">
        {/* Song name */}
        <div
          className="song-label flex min-w-0 items-center rounded px-1 py-0.5"
          title={songName}
        >
          <Music2 size={12} className="mr-1 shrink-0 text-notator-accent" aria-hidden />
          <span className="max-w-[95px] truncate text-xs font-bold text-notator-text sm:max-w-[140px]">
            {songName || "---"}
          </span>
        </div>

        {/* Authentic ARRANGE ON / -- switch */}
        <button
          type="button"
          aria-pressed={arrangeMode}
          disabled={!hasSong}
          onClick={onToggleArrangeMode}
          className={`notator-btn rounded px-2 py-0.5 text-[10px] disabled:opacity-40 ${
            arrangeMode
              ? "border-notator-highlight-bright bg-notator-highlight text-white"
              : "border-notator-border bg-notator-bg text-notator-text-dim hover:border-notator-accent hover:text-notator-text"
          }`}
          title="Toggle Arrange Mode (ARRANGE ON) vs Pattern Mode (ARRANGE --) · A"
          aria-keyshortcuts="A"
          id="btn-arrange-mode"
        >
          ARRANGE {arrangeMode ? "ON" : "--"}
        </button>

        {/* Sync & Resolution badges */}
        <div className="hidden items-center gap-1 lg:flex">
          <button
            type="button"
            disabled={!hasSong || !onToggleSyncMode}
            onClick={() => onToggleSyncMode?.()}
            aria-pressed={syncMode !== "internal"}
            aria-label={clockLabel + " · " + clockHelp}
            className={`notator-lcd w-[70px] shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
              syncMode !== "internal"
                ? "border-notator-amber text-notator-amber"
                : "text-notator-text-dim hover:text-notator-text"
            }`}
            title={clockHelp}
            id="btn-sync-mode-toggle"
          >
            {clockLabel}
          </button>
          <button
            type="button"
            disabled={!hasSong || !onToggleHiRes1536}
            onClick={onToggleHiRes1536}
            className={`notator-lcd rounded px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
              fileTickScale > 1
                ? "border-notator-cyan text-notator-cyan"
                : "text-notator-text-dim hover:text-notator-text"
            }`}
            title="Click to toggle 1/768 vs 1/1536 high-resolution ticks"
            id="btn-res-toggle"
          >
            1/{fileTickScale > 1 ? "1536" : "768"}
          </button>
        </div>

        {/* 4-decimal editable TEMPO (authentic Notator 93.0000 / 120.0000) */}
        <div className="tempo-field notator-lcd flex items-center gap-1 rounded px-1.5 py-0.5">
          <span className="hidden text-[10px] uppercase text-notator-text-muted sm:inline">
            BPM
          </span>
          <button
            type="button"
            disabled={!hasSong || followingClock}
            onClick={() => onTempoChange(Math.max(25, Math.round(tempo) - 1))}
            className="px-0.5 text-[10px] text-notator-text-dim hover:text-notator-accent disabled:opacity-30"
            aria-label="Decrease tempo"
          >
            −
          </button>
          <input
            type="text"
            inputMode="decimal"
            value={(!followingClock && tempoDraft !== null) ? tempoDraft : tempo.toFixed(4)}
            disabled={!hasSong || followingClock}
            onChange={(e) => setTempoDraft(e.target.value)}
            onBlur={commitTempo}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                setTempoDraft(null);
                (e.target as HTMLInputElement).select();
              }
              e.stopPropagation();
            }}
            className="w-[62px] bg-transparent text-center text-xs font-bold tabular-nums text-notator-accent outline-none disabled:opacity-40"
            aria-label="Tempo BPM"
            id="tempo-input"
          />
          <button
            type="button"
            disabled={!hasSong || followingClock}
            onClick={() => onTempoChange(Math.min(250, Math.round(tempo) + 1))}
            className="px-0.5 text-[10px] text-notator-text-dim hover:text-notator-accent disabled:opacity-30"
            aria-label="Increase tempo"
          >
            +
          </button>
        </div>

        {/* Exact Time Signature from song.signatures (fixes 9/8!) */}
        <button
          type="button"
          disabled={!hasSong || !onOpenSongSettings}
          onClick={onOpenSongSettings}
          className="notator-lcd rounded px-2 py-0.5 text-[10px] hover:border-notator-accent disabled:opacity-50"
          title="Active time signature — click to edit Song Settings"
          id="btn-time-sig"
        >
          <span className="text-notator-text-dim">SIG</span>{" "}
          <span className="font-bold text-notator-text">{timeSigDisplay}</span>
        </button>

        {/* CLICK Metronome toggle */}
        <button
          type="button"
          aria-pressed={clickEnabled}
          disabled={!hasSong}
          onClick={onToggleClick}
          className={`notator-btn rounded px-2 py-0.5 text-[10px] disabled:opacity-40 ${
            clickEnabled
              ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
              : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
          }`}
          title="Toggle metronome click"
          id="btn-click-toggle"
        >
          CLICK
        </button>

        </div>

        {/* SMPTE + Classic 4-column Song Position LCD */}
        <div className="time-readouts ml-auto flex shrink-0 items-center gap-1.5">
          <div
            className="notator-lcd hidden items-center gap-1 rounded px-2 py-0.5 text-[10px] xl:flex"
            title={`${code?.reference ? "Sync Reference" : "Elapsed time"} (${fpsVal} fps)`}
          >
            <span className="text-notator-text-dim">SMPTE</span>
            <span className="font-bold text-notator-cyan">{smpteDisplay}</span>
          </div>

          <div
            className="notator-lcd flex items-center gap-1.5 rounded border-notator-border-bright bg-notator-surface-active px-2.5 py-0.5"
            title={
              positionInMs
                ? "Song Position in milliseconds (h:mm:ss.ms)"
                : positionInFrames
                  ? "Song Position in SMPTE Frames"
                  : "Song Position: BAR  BEAT  16th  TICK"
            }
            id="song-position-lcd"
          >
            <span className="text-[9px] text-notator-text-dim hidden sm:inline">
              {positionInMs ? "MS" : positionInFrames ? "FRM" : "POS"}
            </span>
            <span className="whitespace-pre text-sm font-bold tracking-wider text-notator-text sm:text-base">
              {positionInMs
                ? `${Math.floor(elapsedSecs / 60)}:${String(Math.floor(elapsedSecs % 60)).padStart(2, "0")}.${String(Math.round((elapsedSecs % 1) * 1000)).padStart(3, "0")}`
                : positionInFrames
                  ? smpteDisplay
                  : pos.formatted}
            </span>
          </div>

          <div
            className="hidden items-center px-1 text-[11px] text-notator-text-muted lg:flex"
            title="Total length (BAR BEAT 16th TICK)"
          >
            <span className="whitespace-pre">/ {totalPos.compact}</span>
          </div>
        </div>
      {onSeek && totalTicks > 0 && (
        <div className="song-seek">
          <input
            className="song-scrub"
            type="range"
            min={0}
            max={totalTicks}
            step={1}
            value={Math.min(displayTick, totalTicks)}
            aria-label={arrangeMode ? "Seek in song" : "Seek in pattern"}
            aria-valuetext={`Bar ${pos.bar}, beat ${pos.beat}, sixteenth ${pos.sixteenth}, tick ${pos.subtick}`}
            title={`Position ${pos.compact} of ${totalPos.compact}`}
            style={{ backgroundSize: `${Math.min(100, 100 * displayTick / totalTicks)}% 4px, 100% 4px` }}
            onPointerDown={e => {
              isDragging.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onChange={e => {
              const tick = e.currentTarget.valueAsNumber;
              if (isDragging.current) setScrub(tick);
              else onSeek(tick);
            }}
            onPointerUp={e => {
              isDragging.current = false;
              setScrub(null);
              onSeek(e.currentTarget.valueAsNumber);
            }}
            onLostPointerCapture={() => { isDragging.current = false; setScrub(null); }}
          />
        </div>
      )}

      </div>

      {/* Bottom Quick-Access & Transport Strip */}
      <div
        role="toolbar"
        aria-label="Transport and quick editors"
        className="transport-tools flex items-center justify-between gap-2 px-2.5 pb-1.5"
      >
        {/* Left: Status LEDs & Quick Tools */}
        <div className="quick-editors flex min-w-0 items-center gap-1.5 text-[10px]">
          <button
            type="button"
            aria-pressed={!!midiThruEnabled}
            onClick={onToggleMidiThru}
            className={`hidden rounded border px-1.5 py-0.5 text-[9px] font-bold sm:inline ${
              midiThruEnabled
                ? "border-notator-accent bg-notator-accent/15 text-notator-accent"
                : "border-notator-border bg-notator-bg text-notator-text-dim"
            }`}
            title="Toggle MIDI Thru"
          >
            MIDI THRU
          </button>

          {onOpenMidiSettings && (
            <button
              type="button"
              onClick={onOpenMidiSettings}
              className="hidden max-w-36 truncate rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] text-notator-text-muted hover:text-notator-text md:inline"
              title="MIDI Output device"
            >
              {midiOutputName ?? "GM Synth"}
            </button>
          )}

          <button type="button" id="btn-loop" onClick={onToggleLoop} aria-pressed={loopEnabled}
            title="Repeat the whole arrangement or pattern"
            className={`rounded border px-2 font-bold ${loopEnabled ? "border-notator-accent bg-notator-highlight text-white" : "border-notator-border text-notator-text-muted"}`}>
            <Repeat size={12} className="mr-1 inline-block align-middle" aria-hidden />LOOP
          </button>
          {hasSong && (
            <>
              <button
                type="button"
                onClick={onOpenScoreEditor}
                className="notator-btn rounded border-notator-border-bright bg-notator-surface px-2 py-0.5 text-[9px] text-notator-text hover:border-notator-accent hover:text-notator-accent"
                title="Open full-screen Music Score Editor"
                id="toolbar-score-btn"
              >
                <ScoreIcon /> SCORE
              </button>
              <button
                type="button"
                onClick={onOpenPianoRoll}
                className="notator-btn hidden rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent sm:inline"
                title="Open Piano Roll"
                id="toolbar-piano-roll-btn"
              >
                ROLL
              </button>
              {onOpenMatrix && (
                <button
                  type="button"
                  onClick={onOpenMatrix}
                  className="notator-btn hidden rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[9px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent lg:inline"
                  title="Open Matrix with Event List (E, K)"
                  id="toolbar-matrix-btn"
                >
                  MATRIX
                </button>
              )}
              <button
                type="button"
                onClick={onOpenNotepad}
                className={`notator-btn hidden rounded px-2 py-0.5 text-[9px] md:inline ${
                  hasNotepad
                    ? "border-notator-amber/70 bg-notator-amber/15 text-notator-amber"
                    : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
                }`}
                title="Open Song Notepad"
                id="toolbar-notepad-btn"
              >
                {hasNotepad && <Star size={11} className="mr-1 inline-block align-middle" fill="currentColor" aria-hidden />}
                NOTEPAD
              </button>
            </>
          )}

          <div role="status" className="play-state flex items-center gap-1 pl-1">
            <div
              className={`h-2 w-2 rounded-full ${
                recordingActive
                  ? "animate-pulse bg-notator-red"
                  : recordArmed
                    ? "bg-notator-red/70"
                    : state === "playing"
                      ? "animate-pulse bg-notator-green"
                      : "bg-notator-text-dim"
              }`}
            />
            <span className="text-[9px] font-bold uppercase text-notator-text-dim">
              {recordingActive
                ? "REC"
                : recordArmed
                  ? "ARMED"
                  : state}
            </span>
          </div>
        </div>

        {/* Right: Authentic Notator STOP / START / CONT */}
        <div className="transport-keys flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!hasSong}
            onClick={onStop}
            className={`notator-btn min-h-[36px] rounded px-3.5 py-1 text-[11px] disabled:opacity-40 sm:min-h-0 ${
              state === "stopped"
                ? "border-notator-red bg-notator-red/20 text-notator-red"
                : "border-notator-border text-notator-text-muted hover:border-notator-red hover:text-notator-red"
            }`}
            title="STOP (Enter) — Stop in place; press again to rewind"
            id="transport-stop"
          >
            <Square size={10} fill="currentColor" aria-hidden /> Stop
          </button>

          <button
            type="button"
            disabled={!hasSong}
            onClick={onStart}
            className={`notator-btn min-h-[36px] rounded px-3.5 py-1 text-[11px] disabled:opacity-40 sm:min-h-0 ${
              state === "playing"
                ? "border-notator-green bg-notator-green/20 text-notator-green"
                : "border-notator-border text-notator-text-muted hover:border-notator-green hover:text-notator-green"
            }`}
            title="START (0) — Play from Left Locator or Bar 1"
            id="transport-start"
          >
            <Play size={11} fill="currentColor" aria-hidden /> Start
          </button>

          <button
            type="button"
            disabled={!hasSong}
            onClick={onCont}
            className={`notator-btn min-h-[36px] rounded px-3.5 py-1 text-[11px] disabled:opacity-40 sm:min-h-0 ${
              state === "paused"
                ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                : "border-notator-border text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
            }`}
            title="CONT (.) — Continue from current position / Pause"
            id="transport-cont"
          >
            {state === "playing"
              ? <><Pause size={11} fill="currentColor" aria-hidden /> Pause</>
              : <><SkipForward size={12} fill="currentColor" aria-hidden /> Cont</>}
          </button>
        </div>
      </div>
      </>}
    </div>
  );
}
