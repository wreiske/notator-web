"use client";

import "./faders.css";
import { Launch } from "@/components/site/Launch";
import "./key-macros.css";
import "./workstation.css";
import "./editors.css";
import { ArrowLeft, ChevronDown, ChevronRight, Pencil } from "lucide-react";
import type { KeyWindow } from "@/components/dialogs/KeyboardMacrosDialog";
import type { MemoryBank, MemoryCommand } from "@/lib/notator/memory-keys";
import type { PerformanceMemories } from "@/lib/son-parser/wasm-adapter";
import { useKeyCommands } from "@/components/transport/useKeyCommands";
import type { MacroPlan } from "@/lib/notator/atari-keys";

import {
  useState,
  useSyncExternalStore,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  Suspense,
  type ChangeEvent,
} from "react";
import { PlaybackDisplay, followPlayback } from "@/components/transport/PlaybackDisplay";
import { TapeBar } from "@/components/dialogs/TapeSync";
import type {TouchRoute} from "@/lib/midi/human-touch";
import { TapeInput } from "@/lib/midi/ltc";
import { triggerDownload } from "@/lib/notator/download";
import { useSearchParams } from "next/navigation";
import type { SongChoice } from "@/components/files/OpenSongDialog";
import { PlayerStart } from "@/components/ui/PlayerStart";
import { PlayerNotice, type Notice } from "@/components/ui/PlayerNotice";
import "./start.css";
import {
  TransportBar,
  type TrackFunction,
} from "@/components/transport/TransportBar";
import { TransportControlsPanel } from "@/components/transport/TransportControlsPanel";
import {
  MemoizedTrackList as TrackList,
  type TrackDropAction,
} from "@/components/tracks/TrackList";
import { TrackContextMenu } from "@/components/tracks/TrackContextMenu";
import { ArrangePanel } from "@/components/tracks/ArrangePanel";
import { adaptiveIssues, initialTiming, panelTiming, recalledTiming, rememberTiming, type TimingKey } from "@/lib/notator/timing";
import { appendTake, pianoRollTarget, type PianoRollTarget } from "@/lib/notator/piano-roll";
import { NotationTimeline } from "@/components/tracks/NotationTimeline";
import { useScoreDock } from "@/components/tracks/useScoreDock";
import { ScoreView } from "@/components/score/ScoreView";
import { usePanelLayout, WorkstationPanel } from "@/components/tracks/WorkstationPanel";
import { printScore, printSingleTracks, type PrintFromLayout } from "@/components/score/score-output";
import { MouseUxProvider } from "@/lib/ui/mouse-ux-context";
import { computeBarCycleLocators } from "@/lib/notator/bar-cycle";
import { formatNotatorPos } from "@/lib/notator/format";
import { historyNotice, type TransformTarget } from "@/lib/notator/transform";
import { processTarget, type ProcessTab } from "@/lib/notator/processing";
import type { CopyTab } from "@/components/dialogs/CopyToolsDialog";
import type { TempoSyncTab } from "@/components/dialogs/TempoSyncDialog";
import type { RmgHyperTab } from "@/components/dialogs/RmgHyperDialog";
import type { ScoreLayoutTab } from "@/components/dialogs/ScoreLayoutDialog";
import type { MidiOptionsTab } from "@/components/dialogs/MidiOptionsDialog";
import type { GrooveDesignTab } from "@/components/dialogs/GrooveDesignDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  PromptConfirmDialog,
  type PromptRequest,
} from "@/components/ui/PromptConfirmDialog";
import {
  livePlaybackSource,
  newSonDocument,
  openSonDocument,
  type SonDocument,
} from "@/lib/son-parser/wasm-adapter";
import type {
  ArrangeEntryEdit,
  ArrangementSnapshot,
  ArrangementWrite,
  EditedNote,
  RollNote,
  TimingEdit,
  TimingScope,
  TransformHistory,
  EventEdit,
  EventSnapshot,
  GdosFont,
  PlayAlgorithm,
  PrintPageLayout,
  SongData,
  SongFlags,
  Track,
  TrackParams,
  TrackScoreMetadata,
  StaffChange,
  UnitorLearnMode,
} from "@/lib/son-parser/types";
import type { ClockState } from "@/lib/playback/midi-clock";
import { yieldToBrowser } from "@/lib/playback/yield";
import {
  PlaybackEngine,
  songSyncMode,
  type SongChange,
  type PlaybackState,
  type EndingMode,
  type RecordMode,
  type SyncMode,
} from "@/lib/playback/engine";
import { jumpSteps } from "@/lib/playback/setup-jump";
import { watchTrackEdit } from "@/lib/playback/track-edit";
import { eventChain, eventCueTick, eventSourceTick, eventTimeline, type EventTimeline } from "@/lib/notator/event-playback";
import type { EventPlayback } from "@/components/tracks/EventTransport";
import { changePickup, insertRow, launchIndex, removeRow, swapRows } from "@/lib/notator/arrangement";
import { TrackParamsEditor } from "@/components/tracks/TrackParamsEditor";
import { recordingBackend } from "@/lib/playback/recording";
import { emptySlots, monitorPerformance, recoverPerformance, reportPerformance, type BufferState } from "@/lib/playback/buffer";
import { tempoTap } from "@/lib/midi/tempo-tap";
import type { MidiInputMessage } from "@/lib/midi/midi-manager";
import { keyRemote, remoteDisplayQueue, type RemoteCommand, type RemoteSource } from "@/lib/midi/key-remote";
import { downloadMidi } from "@/lib/midi/midi-file-export";
import { useAuth } from "@/lib/auth/AuthContext";
import { LoginModal } from "@/components/auth/LoginModal";
import { UserMenu } from "@/components/auth/UserMenu";
import { getInstrumentName } from "@/lib/midi/gm-instruments";
import { portInstrument } from "@/lib/midi/auto-map";
import { sourceIndex } from "@/lib/midi/source";
import { GM_KIT, localVoice, mappedChannels, type ChannelMap } from "@/lib/midi/channel-map";
import {
  readOpenMapMode,
  saveOpenMapMode,
  suggestOpeningMap,
  type OpeningMap,
  type OpenMapMode,
} from "@/lib/midi/opening-map";
import { AutoMapPrompt } from "@/components/tracks/AutoMapPrompt";
import { downloadPublicSong, downloadUserFile, downloadSharedFile, getToken, uploadFile } from "@/lib/auth/api";
import { CloudSession, type DriveRole } from "@/lib/cloud/session";
import { CloudBar, SaveCopy } from "@/components/cloud/CloudBar";
import { useMidi } from "@/lib/midi/use-midi";
import { getMidiManager } from "@/lib/midi/midi-manager";
import { lastLocatorTick, midiNoteName, portLetter } from "@/lib/notator/format";

import { DEMO_FILES } from "@/lib/notator/demos";
import { buildPatternTracksView, trackInputTarget, trackSelection } from "@/lib/notator/track-selection";

import { QWERTY_MIDI, StepMonitor } from "@/lib/notator/step-input";
import type { StepHost, StepPort } from "@/components/tracks/StepInputBar";
import { sourceToEntry } from "@/lib/notator/piano-roll";

import { deferDialog } from "@/components/ui/deferDialog";

const KeyboardMacrosDialog = deferDialog(() => import("@/components/dialogs/KeyboardMacrosDialog").then(m => m.KeyboardMacrosDialog));
const SongMemoriesDialog = deferDialog(() => import("@/components/dialogs/SongMemoriesDialog").then(m => m.SongMemoriesDialog));
const OpenSongDialog = deferDialog(() => import("@/components/files/OpenSongDialog").then(m => m.OpenSongDialog));
const PianoRollEditor = deferDialog(() => import("@/components/tracks/PianoRollEditor").then(m => m.PianoRollEditor));
const ScoreEditorModal = deferDialog(() => import("@/components/score/ScoreEditorModal").then(m => m.ScoreEditorModal));
const NotepadDialog = deferDialog(() => import("@/components/dialogs/NotepadDialog").then(m => m.NotepadDialog));
const TransformDialog = deferDialog(() => import("@/components/dialogs/TransformDialog").then(m => m.TransformDialog));
const ProcessDataDialog = deferDialog(() => import("@/components/dialogs/ProcessDataDialog").then(m => m.ProcessDataDialog));
const FittimeDialog = deferDialog(() => import("@/components/dialogs/FittimeDialog").then(m => m.FittimeDialog));
const MapsDialog = deferDialog(() => import("@/components/dialogs/MapsDialog").then(m => m.MapsDialog));
const CopyToolsDialog = deferDialog(() => import("@/components/dialogs/CopyToolsDialog").then(m => m.CopyToolsDialog));
const TempoSyncDialog = deferDialog(() => import("@/components/dialogs/TempoSyncDialog").then(m => m.TempoSyncDialog));
const RmgHyperDialog = deferDialog(() => import("@/components/dialogs/RmgHyperDialog").then(m => m.RmgHyperDialog));
const SysexEditorDialog = deferDialog(() => import("@/components/dialogs/SysexEditorDialog").then(m => m.SysexEditorDialog));
const ScoreLayoutDialog = deferDialog(() => import("@/components/dialogs/ScoreLayoutDialog").then(m => m.ScoreLayoutDialog));
const MidiOptionsDialog = deferDialog(() => import("@/components/dialogs/MidiOptionsDialog").then(m => m.MidiOptionsDialog));
const GrooveDesignDialog = deferDialog(() => import("@/components/dialogs/GrooveDesignDialog").then(m => m.GrooveDesignDialog));
const SavedTakeDialog = deferDialog(() => import("@/components/dialogs/SavedTakeDialog").then(m => m.SavedTakeDialog));
const MidiMixerDialog = deferDialog(() => import("@/components/dialogs/MidiMixerDialog").then(m => m.MidiMixerDialog));
const EventListEditor = deferDialog(() => import("@/components/tracks/EventListEditor").then(m => m.EventListEditor));
const ArrangementEditor = deferDialog(() => import("@/components/tracks/ArrangementEditor").then(m => m.ArrangementEditor));
const SongSettingsDialog = deferDialog(() => import("@/components/tracks/SongSettingsDialog").then(m => m.SongSettingsDialog));
const PublishModal = deferDialog(() => import("@/components/songs/PublishModal").then(m => m.PublishModal));
const ChannelMapEditor = deferDialog(() => import("@/components/tracks/ChannelMapEditor").then(m => m.ChannelMapEditor));
const MidiSettingsPanel = deferDialog(() => import("@/components/midi/MidiSettingsPanel").then(m => m.MidiSettingsPanel));
const StudioCheck = deferDialog(() => import("@/components/dialogs/StudioCheck").then(m => m.StudioCheck));
const PatternOverviewDialog = deferDialog(() => import("@/components/dialogs/PatternOverviewDialog").then(m => m.PatternOverviewDialog));
const ParameterModeDialog = deferDialog(() => import("@/components/dialogs/ParameterModeDialog").then(m => m.ParameterModeDialog));
const SignatureChangesDialog = deferDialog(() => import("@/components/dialogs/SignatureChangesDialog").then(m => m.SignatureChangesDialog));

function resolveTrackTarget(
  basePattern: number,
  virtualTrackIndex: number,
): { pattern: number; track: number } {
  if (virtualTrackIndex >= 16) {
    return {
      pattern: Math.min(99, basePattern + 1),
      track: virtualTrackIndex - 16,
    };
  }
  return { pattern: basePattern, track: virtualTrackIndex };
}

function patternTicks(song: SongData, index: number): number {
  const lower = song.patterns.find(p => p.index === index)?.totalTicks ?? 0;
  const upper = song.tracks32Mode
    ? song.patterns.find(p => p.index === index + 1)?.totalTicks ?? 0
    : 0;
  return Math.max(lower, upper) || 4 * (song.ticksPerMeasure || 768);
}

const LiveTransport = followPlayback(TransportBar, "songTick", "song");
const LiveArrange = followPlayback(ArrangePanel, "patternTick", "pattern");
const LiveTracks = followPlayback(TrackList, "activeTrackIndices", "active");
const LiveTimeline = followPlayback(NotationTimeline, "currentTick", "pattern");
const LiveScore = followPlayback(ScoreEditorModal, "currentTick", "pattern");
const LivePianoRoll = followPlayback(PianoRollEditor, "currentTick", "entry");
const LiveTempo = followPlayback(TempoSyncDialog, "currentTick", "song");
const LiveMixer = followPlayback(MidiMixerDialog, "currentTick", "pattern");

function PlayerContent() {
  const [display] = useState(() => new PlaybackDisplay());
  const { isAuthenticated, isLoading: checkingLogin, user } = useAuth();
  const searchParams = useSearchParams();

  // The open .SON file. `song` is a view of it, rebuilt after every edit.
  const docRef = useRef<SonDocument | null>(null);
  const previewMeter = useCallback((n: number, d: number) =>
    docRef.current?.previewTimeSignature(n, d) ?? null, []);
  const [tape] = useState(()=>new TapeInput());
  const tapeActive = useSyncExternalStore(tape.subscribe,tape.listeningToTape,tape.listeningToTape);
  const [touchRoute,setTouchRoute] = useState<TouchRoute|null>(null);
  const [dirty, setDirty] = useState(false);
  const [song, setSong] = useState<SongData | null>(null);
  const [songName, setSongName] = useState("");
  const [songBuffer, setSongBuffer] = useState<ArrayBuffer | null>(null);
  const [songFileName, setSongFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<Notice | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);

  // Document metadata cached on load/refresh
  const [selectedChain, setSelectedChain] = useState<number>();
  const [memoryBank, setMemoryBank] = useState<MemoryBank>();
  const [memories, setMemories] = useState<PerformanceMemories>();
  const [rawArrangement, setRawArrangement] = useState<ArrangementSnapshot | null>(null);
  const [songFlags, setSongFlags] = useState<SongFlags | null>(null);
  const [smpteFps, setSmpteFps] = useState(1);
  const [hasNotepad, setHasNotepad] = useState(false);

  // Auth / Community / Settings modals
  const [showLogin, setShowLogin] = useState<false | "login" | "share">(false);
  const [showPublish, setShowPublish] = useState(false);
  const privateSave = useRef<{ open: () => void }>(null);
  const openPrivateSave = useCallback(() => privateSave.current?.open(), []);
  const [sourceFileId,setSourceFileId]=useState<string>();
  const [cloud, setCloud] = useState<CloudSession | null>(null);
  const cloudRef = useRef<CloudSession | null>(null);
  const [communitySource,setCommunitySource]=useState(false);
  const [channelMapDialog, setChannelMapDialog] = useState<
    "manual" | "auto" | { step: "prompt" | "review"; plan: OpeningMap; mode: OpenMapMode } | null
  >(null);
  const [channelMap, setChannelMap] = useState<ChannelMap | null>(null);
  const [showMidiSettings, setShowMidiSettings] = useState(false);
  const [showStudioCheck, setShowStudioCheck] = useState(false);

  // Playback & Transport state
  const [playbackState, setPlaybackState] = useState<PlaybackState>("stopped");
  const [tempo, setTempo] = useState(120);
  const [arrangeMode, setArrangeMode] = useState(false);
  const [clickEnabled, setClickEnabled] = useState(false);
  const [patternLengthOverride, setPatternLengthOverride] = useState<
    number | null
  >(null);

  // Recording, Sync & Step-Time Input state
  const [recordArmed, setRecordArmed] = useState(false);
  const [punchActive, setPunchActive] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingLayers, setRecordingLayers] = useState(-1);
  const [bufferEnabled, setBufferEnabled] = useState(true);
  const [bufferState, setBufferState] = useState<BufferState>("empty");
  const [bufferSysEx, setBufferSysEx] = useState(false);
  const [bufferPackets, setBufferPackets] = useState(0);
  const [bufferThin, setBufferThin] = useState(false);
  const [cycleReplace, setCycleReplace] = useState(false);
  const [punchCycleReplace, setPunchCycleReplace] = useState(true);
  const [thinEvents, setThinEvents] = useState(false);
  const thinEventsRef = useRef(false);
  const [noPushNear1, setNoPushNear1] = useState(true);
  const noPushNear1Ref = useRef(true);
  const [arrPattCouple, setArrPattCouple] = useState(true);
  const [screenRecord, setScreenRecord] = useState(true);
  const screenRecordRef = useRef(true);
  const [positionInFrames, setPositionInFrames] = useState(false);
  const [sppEnabled, setSppEnabled] = useState(true);
  const [midiOutAudition, setMidiOutAudition] = useState(true);
  const [startPlus96, setStartPlus96] = useState(false);
  const [continuePlus96, setContinuePlus96] = useState(false);
  const [playAlgorithm, setPlayAlgorithm] = useState<PlayAlgorithm>("newInterleaved");
  const [mouseAsSlider, setMouseAsSlider] = useState(false);
  const [barCycle, setBarCycle] = useState(false);
  const [unitorLearnMode, setUnitorLearnMode] = useState<UnitorLearnMode | null>(null);
  const noteDisplay = ((songFlags?.slot7Flags1282 ?? 0) & 0x02) === 0;
  const chordAudition = ((songFlags?.slot7Flags1282 ?? 0) & 0x04) === 0;
  const dynamicMouse = ((songFlags?.slot7Flags1282 ?? 0) & 0x20) === 0;
  const swapMouseButtons = !!songFlags?.swapMouseButtons;
  const activeSenseNoBreak = !!songFlags?.suppressActiveSensing;
  const [recordMode, setRecordMode] = useState<RecordMode>("overdub");
  const [countInBars, setCountInBars] = useState(0);
  const [countInBeatsRemaining, setCountInBeatsRemaining] = useState(0);
  const syncMode: SyncMode = songSyncMode(songFlags?.displaySyncMode);
  const [clockState, setClockState] = useState<ClockState>("internal");
  const [masterTempo, setMasterTempo] = useState(120);
  const [stepInputActive, setStepInputActive] = useState(false);
  const [stepMonitor] = useState(() => new StepMonitor());
  const stepPortRef = useRef<StepPort | null>(null);
  const eventMidiRef = useRef<{
    pattern: number;
    track: number;
    send: (bytes: Uint8Array | number[]) => void;
  } | null>(null);
  const stepInputActiveRef = useRef(false);
  const songFlagsRef = useRef<SongFlags | null>(null);

  // Track mute/solo/activity (slot-based)
  const [mutedSlots, setMutedSlots] = useState<Set<number>>(new Set());
  const [soloedSlots, setSoloedSlots] = useState<Set<number>>(new Set());

  const [activePatternIndex, setActivePatternIndex] = useState(0);
  const [currentArrangementIndex, setCurrentArrangementIndex] = useState(0);
  const [quantizeMode, setQuantizeMode] = useState(1);
  const quantizeModeRef = useRef(1);
  const changeQuantizeMode = useCallback((mode: number) => {
    docRef.current?.recordQuantizeMode(mode);
    quantizeModeRef.current = mode;
    setQuantizeMode(mode);
  }, []);
  const timingMemory = useRef(initialTiming());
  const [groupHistory, setGroupHistory] = useState<TransformHistory>();
  const [preferredTrackSlot, setPreferredTrackSlot] = useState<number | null>(null);
  const { slot: selectedTrackSlot, index: selectedTrackIndex } = trackSelection(
    song?.tracks ?? [], preferredTrackSlot,
  );
  const selectTrack = useCallback((index: number) => {
    const track = song?.tracks[index];
    if (track) setPreferredTrackSlot(track.trackIndex);
  }, [song?.tracks]);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [atariTiming, setAtariTiming] = useState(true);
  const [atariClick, setAtariClick] = useState(false);
  const [autoBuffer, setAutoBuffer] = useState(true);
  const [dinTiming, setDinTiming] = useState<"direct" | "full" | "running">("direct");
  const [classicCycle, setClassicCycle] = useState(false);
  const [endingMode, setEndingMode] = useState<EndingMode>("auto");
  const dock = useScoreDock();
  const panelLayout = usePanelLayout();
  const desktopPanes = panelLayout === "desktop";

  // Locator state (song-absolute in Arrange mode, pattern-relative in Pattern mode)
  const [leftLocator, setLeftLocator] = useState(0);
  const [rightLocator, setRightLocator] = useState(0);
  const [cycleEnabled, setCycleEnabled] = useState(false);
  const [autodropEnabled, setAutodropEnabled] = useState(false);

  // Mobile panel navigation
  const [activePanel, setActivePanel] = useState<
    "arrange" | "tracks" | "info" | "transport"
  >("tracks");

  // Context menu & editors
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    trackIndex: number;
  } | null>(null);
  const [trackClipboard, setTrackClipboard] = useState(false);
  const [eventList, setEventList] = useState<{
    displayedPattern: number;
    pattern: number;
    track: number;
    drumNames?: string[];
    name: string;
    snapshot: EventSnapshot;
    matrix: boolean;
    timeline: EventTimeline;
    pinned: Track;
  } | null>(null);
  const [arrangeDialog, setArrangeDialog] = useState<{ selected: number } | null>(null);
  const [showSongSettings, setShowSongSettings] = useState(false);
  const [showScoreEditor, setShowScoreEditor] = useState(false);
  const [keyWindow, setKeyWindow] = useState<KeyWindow | null>(null);
  const [showNotepad, setShowNotepad] = useState(false);
  const [showFittime, setShowFittime] = useState(false);
  const [processDialog, setProcessDialog] = useState<TransformTarget | null>(null);
  const [mapsDialog, setMapsDialog] = useState<"universal" | "drum" | null>(
    null,
  );
  const [copyDialog, setCopyDialog] = useState<CopyTab | null>(null);
  const [tempoSyncDialog, setTempoSyncDialog] = useState<TempoSyncTab | null>(
    null,
  );
  const [rmgHyperDialog, setRmgHyperDialog] = useState<{
    tab: RmgHyperTab;
    timeline: EventTimeline;
    displayedTrack: number;
    displayedPattern: number;
    pattern: number;
    track: number;
    cursor: number;
  } | null>(null);
  const [showSysexEditor, setShowSysexEditor] = useState(false);
  const [scoreFontFiles,setScoreFontFiles] = useState<Record<string,GdosFont>>({});
  const scorePrintRef = useRef<PrintFromLayout | null>(null);
  const [scoreLayoutDialog, setScoreLayoutDialog] =
    useState<{ tab: ScoreLayoutTab; pattern: number; track: number; event?: number } | null>(null);
  const openScoreLayout = (tab: ScoreLayoutTab = "print", slot = selectedTrackSlot, event?: number) =>
    setScoreLayoutDialog({ tab, ...resolveTrackTarget(activePatternIndex, slot), event });
  const [midiOptionsDialog, setMidiOptionsDialog] =
    useState<MidiOptionsTab | null>(null);
  const [remotePolling, setRemotePolling] = useState(false);
  const clearRemoteRef = useRef<(() => void) | null>(null);
  const [grooveDesignDialog, setGrooveDesignDialog] =
    useState<{ tab: GrooveDesignTab; pattern: number; track: number; mode?: number; index?: number; scope?: TimingScope } | null>(null);
  const [showMidiMixer, setShowMidiMixer] = useState(false);
  const [showPatternOverview, setShowPatternOverview] = useState(false);
  const [showParameterMode, setShowParameterMode] = useState(false);
  const [showSignatureChanges, setShowSignatureChanges] = useState(false);
  const [takeDialog, setTakeDialog] = useState<"undo" | { pattern: number; track: number } | null>(null);
  const openSavedTake = useCallback(() => setTakeDialog("undo"), []);
  const [promptRequest, setPromptRequest] = useState<PromptRequest | null>(
    null,
  );

  // Only the MIDI learn dialog needs a React update for each input event.
  const midi = useMidi(!!rmgHyperDialog);

  // Piano roll editor state
  const [editor, setEditor] = useState<PianoRollTarget | null>(null);
  const [editorError, setEditorError] = useState("");
  const previewRequest = useRef(0);
  const [editorLoopEnabled, setEditorLoopEnabled] = useState(false);
  const [editorLoopStart, setEditorLoopStart] = useState(-1);
  const [editorLoopEnd, setEditorLoopEnd] = useState(-1);

  // Refs
  const engineRef = useRef<PlaybackEngine | null>(null);
  // Import guides can open the full picker, including .BON and .ST files.
  // A specific song, share or library link always takes precedence.
  const [showSongPicker, setShowSongPicker] = useState(
    () => searchParams.get("open") === "1" &&
      !["file", "song", "demo", "shared"].some(key => searchParams.has(key)),
  );
  const [pickerError, setPickerError] = useState<string | null>(null);
  const auxFileInputRef = useRef<HTMLInputElement>(null);
  const auxImportKindRef = useRef<"mid" | "arr" | "pat" | "seq">("mid");
  const songRef = useRef<SongData | null>(null);
  const transportRef = useRef<SongData["transport"] | null>(null);
  const loadId = useRef(0);
  const activePatternRef = useRef(0);
  const selectedTrackSlotRef = useRef(0);
  const heldQwertyNotesRef = useRef<Map<string, {
    note: number; ch: number; buffered?: boolean;
  }>>(new Map());

  const clearBuffer = useCallback(() => {
    docRef.current?.bufferClear();
    setBufferState("empty");
    setBufferPackets(0);
    for (const [key, held] of heldQwertyNotesRef.current) {
      if (!held.buffered) continue;
      heldQwertyNotesRef.current.delete(key);
      engineRef.current?.getSynth().noteOff(held.ch, held.note);
    }
  }, []);

  const reportBuffer = useCallback((state: BufferState, packets: number) => {
    setBufferState(state);
    setBufferPackets(packets);
  }, []);
  const allowBufferSysEx = bufferEnabled && midi.initialized && midi.sysexEnabled && !communitySource && !cloud;
  const changeBufferSysEx = useCallback((include: boolean) => {
    const doc = docRef.current;
    if (doc) {
      doc.bufferIncludeSysEx(include);
      reportPerformance(doc, reportBuffer);
    }
    setBufferSysEx(include);
  }, [reportBuffer]);
  useEffect(() => {
    if (bufferSysEx && !allowBufferSysEx) changeBufferSysEx(false);
  }, [allowBufferSysEx, bufferSysEx, changeBufferSysEx]);

  // Editors can hold unsaved drafts. Never rebind them to a newer document.
  const modalEditing = !!(loadingFile || showSongPicker || showStudioCheck || memoryBank ||
    stepInputActive || editor !== null || contextMenu || eventList ||
    arrangeDialog || showSongSettings || showScoreEditor || showNotepad || keyWindow ||
    showFittime || processDialog || mapsDialog || copyDialog || tempoSyncDialog ||
    rmgHyperDialog || showSysexEditor || scoreLayoutDialog || midiOptionsDialog ||
    grooveDesignDialog || takeDialog || showMidiMixer || showPatternOverview ||
    showParameterMode || showSignatureChanges || promptRequest || showPublish || channelMapDialog);
  const tracking = recordingActive || recordArmed || punchActive;
  const editing = modalEditing || tracking;
  useEffect(() => {
    // A newer revision must not silently replace a live unsaved riff.
    cloud?.block(editing || bufferState !== "empty");
  }, [cloud, editing, bufferState]);

  const listenForTake = bufferEnabled && !editing;
  useEffect(() => {
    if (!listenForTake) clearBuffer();
  }, [listenForTake, clearBuffer]);

  useEffect(() => {
    songRef.current = song;
  }, [song]);
  useEffect(() => {
    activePatternRef.current = activePatternIndex;
  }, [activePatternIndex]);
  useEffect(() => {
    selectedTrackSlotRef.current = selectedTrackSlot;
  }, [selectedTrackSlot]);
  useEffect(() => {
    songFlagsRef.current = songFlags;
  }, [songFlags]);

  const showNotice = useCallback((message: string) => setStatusNotice({ message }), []);
  const dismissNotice = useCallback(() => setStatusNotice(null), []);

  useEffect(()=>{
    const stop = () => tape.stop();
    window.addEventListener("pagehide",stop);
    return ()=>{ window.removeEventListener("pagehide",stop); stop(); };
  },[tape]);

  useEffect(()=>{
    if (!tape.active()) return;
    const doc=docRef.current;
    const cfg=doc?.tempoInterpreter();
    const allowed=tape.listeningToTape()
      ? syncMode==="mtc" && doc?.hasTimecode()
      : cfg?.audioTriggerAlways || (syncMode==="tap" && cfg?.ctrlFlag);
    if (editor || stepInputActive || !tape.owns(doc) || !allowed) tape.stop();
  },[editor,stepInputActive,syncMode,tape,song]);

  const startTape = useCallback((device:string,channel:number)=>{
    const doc=docRef.current;
    const engine=engineRef.current;
    if (!engine || !doc || editor || stepInputActive || !doc.hasTimecode()) return;
    const current=()=>doc===docRef.current && engine===engineRef.current && engine.getSyncMode()==="mtc";
    void tape.listen(doc,device,channel,current,
      (packet,ms)=>{void engine.onTimecode(packet,ms);},
      ()=>{
        if (!current()) return;
        if (engine.getClockState()==="locked" || engine.getClockState()==="waiting") engine.pause();
        doc.clearMtc();
      });
  },[editor,stepInputActive,tape]);

  const syncDocMeta = useCallback((doc: SonDocument) => {
    setRawArrangement(doc.arrangementSnapshot());
    setMemories(doc.performanceMemories());
    setGroupHistory(doc.transformHistory());
    const flags = doc.songFlags();
    setSongFlags(flags);
    songFlagsRef.current = flags;
    if (engineRef.current?.getSyncMode() !== songSyncMode(flags.displaySyncMode)) doc.clearMtc();
    engineRef.current?.setSyncMode(songSyncMode(flags.displaySyncMode));
    setSmpteFps(doc.smpteFps());
    const np = doc.notepad();
    setHasNotepad(
      !!(np && np.lines.some((line) => line.trim().length > 0)),
    );
  }, []);

  const captureEdit = useCallback(() => {
    const doc = docRef.current;
    if (!doc) return;
    const bytes = doc.toBytes().slice().buffer;
    setSongBuffer(bytes);
    setDirty(true);
    cloudRef.current?.edit(bytes);
  }, []);

  // Re-read the document after an edit and hand the result to the UI and engine.
  const refreshFromDocument = useCallback(
    (patternIndex: number, keepDirty: boolean = true, change: SongChange = "music") => {
      const doc = docRef.current;
      if (!doc) return;
      const data = doc.playerSong();
      const flags = doc.songFlags();
      const pattern =
        data.patterns.find((p) => p.index === patternIndex) ?? data.patterns[0];
      const combinedTracks = buildPatternTracksView(
        data,
        pattern.index,
        flags.tracks32PerPattern,
      );
      const next: SongData = {
        ...data,
        tracks: combinedTracks,
        totalTicks: patternTicks(data, pattern.index),
        activePatternIndex: pattern.index,
      };
      transportRef.current = next.transport;
      setSong(next);
      syncDocMeta(doc);
      if (change === "music") setTempo(next.tempo);
      engineRef.current?.refreshSong(next, change);
      if (keepDirty) captureEdit();
      else setSongBuffer(doc.toBytes().slice().buffer);
      return next;
    },
    [syncDocMeta, captureEdit],
  );

  // Initialize playback engine
  useEffect(() => {
    const engine = new PlaybackEngine();
    engine.setAtariTiming(true);
    engine.setPlayAlgorithm("newInterleaved");
    const visibility = () => engine.setBackgroundPlayback(document.hidden);
    visibility();
    document.addEventListener("visibilitychange", visibility);
    engine.setCallbacks({
      onError: setError,
      onDeviceNotice: showNotice,
      onTouchRoute: setTouchRoute,
      onStateChange: (state: PlaybackState) => {
        setPlaybackState(state);
        if (state !== "playing") {
          display.clear();
          docRef.current?.tapTempoReset();
        }
      },
      onPositionChange: display.position,
      onTrackEvent: display.pulse,
      onPatternChange: (patternIndex: number) => {
        setActivePatternIndex(patternIndex);
        if (patternIndex !== activePatternRef.current) setContextMenu(null);
        display.clear();
        setSong((prev) => {
          if (!prev || prev.activePatternIndex === patternIndex) return prev;
          const pattern = prev.patterns.find((p) => p.index === patternIndex);
          if (!pattern) return prev;
          const tracks32 = !!prev.tracks32Mode;
          return {
            ...prev,
            tracks: buildPatternTracksView(prev, patternIndex, tracks32),
            totalTicks: patternTicks(prev, patternIndex),
            activePatternIndex: patternIndex,
          };
        });
      },
      onArrangementChange: (arrangementIndex: number, patternIndex: number) => {
        setCurrentArrangementIndex(arrangementIndex);
        setActivePatternIndex(patternIndex);
      },
      onArrangeModeChange: (enabled: boolean) => {
        setArrangeMode(enabled);
      },
      onRecordingStateChange: setRecordingActive,
      onRecordingLayers: setRecordingLayers,
      onBufferReset: clearBuffer,
      onRecordArmsChange: (record, punch) => {
        setRecordArmed(record);
        setPunchActive(punch);
      },
      onCountInChange: (beatsRemaining: number) => {
        setCountInBeatsRemaining(beatsRemaining);
      },
      onClockStateChange: setClockState,
      onExternalTempoChange: setMasterTempo,
      onRecordedTake: (takeNotes: EditedNote[], patIdx: number) => {
        const doc = docRef.current;
        const curSong = songRef.current;
        if (!doc || !curSong || takeNotes.length === 0) return;
        const targetSlot = selectedTrackSlotRef.current;
        const target = trackInputTarget(curSong, patIdx, targetSlot);
        if (!target) return;
        try {
          const roll = doc.pianoRoll(target.pattern, target.track);
          doc.applyPianoRoll(target.pattern, target.track, roll, appendTake(roll, takeNotes));
          refreshFromDocument(patIdx);
          showNotice(
            `Recorded ${takeNotes.length} note${takeNotes.length === 1 ? "" : "s"} into Track ${targetSlot + 1}`,
          );
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Failed to commit recording",
          );
        }
      },
    });
    engineRef.current = engine;
    const midiManager = getMidiManager();
    engine.setRecordingBackend(recordingBackend({
      doc: () => docRef.current,
      song: () => songRef.current,
      selected: () => selectedTrackSlotRef.current,
      quantizeMode: () => quantizeModeRef.current,
      thinEvents: () => thinEventsRef.current,
      noPushNear1: () => noPushNear1Ref.current,
      screenRecord: () => screenRecordRef.current,
      output: packet => { engine.liveMessage(packet.bytes, packet.port); },
      refresh: refreshFromDocument,
      notice: showNotice,
      error: setError,
    }));
    const onPanic = () => engine.panic();
    midiManager.on("panic", onPanic);
    return () => {
      engine.setCallbacks({});
      cloudRef.current?.dispose();
      document.removeEventListener("visibilitychange", visibility);
      midiManager.off("panic", onPanic);
      engine.destroy();
      display.dispose();
      engineRef.current = null;
      docRef.current?.close();
      docRef.current = null;
    };
  }, [refreshFromDocument, showNotice, display, clearBuffer]);

  useEffect(() => {
    engineRef.current?.setPlaybackBuffer(autoBuffer ? "auto" : "live");
    engineRef.current?.setDinTiming(dinTiming !== "direct", dinTiming === "running");
  }, [autoBuffer, dinTiming, refreshFromDocument, showNotice, display]);

  // Wire selected MIDI output, 6-port routing, MIDI Clock TX, and Locate Chase to engine
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const manager = getMidiManager();
    engine.setMidiOutput(manager.getMidiOutputForEngine(), (port) =>
      manager.getMidiOutputForPort(port),
    );
    engine.setMidiClockTransport({
      sendRealtime: (b, ts) => manager.sendRealtime(b, ts, transportRef.current?.midiTiming?.clockPort),
      sendSpp: (s, ts) => manager.sendSpp(s, ts, transportRef.current?.midiTiming?.clockPort),
    });
    engine.setLocateChaseProvider((tick, isArr, pat) => {
      const doc = docRef.current;
      if (!doc) return null;
      return doc.locateChase(tick, isArr, pat, false);
    });
  }, [
    midi.selectedOutputId,
    midi.outputs,
    midi.portOutputIds,
    midi.initialized,
    refreshFromDocument,
    showNotice,
  ]);

  // Sync MIDI Clock TX flag from songFlags
  useEffect(() => {
    engineRef.current?.setMidiClockEnabled(!(songFlags?.midiClockTxOff ?? false));
  }, [songFlags]);

  const applyChannelMap = useCallback((map: ChannelMap, mode?: OpenMapMode) => {
    engineRef.current?.applyChannelConfig(
      map.config, map.drums, map.overrides, map.useProfiles ? map.profiles : [],
    );
    setChannelMap(map);
    setChannelMapDialog(null);
    const count = mappedChannels(map).length;
    if (mode && mode !== readOpenMapMode() && !saveOpenMapMode(mode)) {
      showNotice("Map applied. This browser couldn’t save your preference.");
    } else {
      showNotice(count
        ? `GM map applied to ${count} channel${count === 1 ? "" : "s"} · MIDI Map to change`
        : "Channel settings applied");
    }
  }, [showNotice]);

  // Open an already-created SonDocument into app state
  const mountDocument = useCallback(
    (doc: SonDocument, data: SongData, fileName: string, initialBytes?: ArrayBuffer) => {
      const flags = doc.songFlags();
      const previous = docRef.current;
      if (previous) {
        engineRef.current?.unloadSong();
        heldQwertyNotesRef.current.clear();
      }
      setActivePanel("tracks");
      setScoreFontFiles({});
      setBufferSysEx(false);
      setBufferPackets(0);
      docRef.current = doc;
      transportRef.current = data.transport;
      setChannelMap(null);
      setChannelMapDialog(null);
      setGrooveDesignDialog(null);
      setTakeDialog(null);
      setProcessDialog(null);
      setDirty(false);
      setError(null);
      setTrackClipboard(false);
      setRmgHyperDialog(null);
      setKeyWindow(null);
      setStatusNotice(null);
      setSelectedChain(undefined);
      setMemoryBank(undefined);
      setEventList(null);
      setArrangeDialog(null);
      setPatternLengthOverride(null);
      setRecordArmed(false);
      setPunchActive(false);
      setRecordingActive(false);
      stepPortRef.current?.close();

      const initialTracks = buildPatternTracksView(
        data,
        data.activePatternIndex,
        flags.tracks32PerPattern,
      );
      setSong({ ...data, tracks: initialTracks, totalTicks: patternTicks(data, data.activePatternIndex) });
      syncDocMeta(doc);
      setSongName(fileName.replace(/\.son$/i, ""));
      setSongBuffer(
        initialBytes ? initialBytes.slice(0) : doc.toBytes().slice().buffer,
      );
      setSongFileName(fileName);
      setMutedSlots(new Set());
      setSoloedSlots(new Set());
      setActivePatternIndex(data.activePatternIndex);
      setCurrentArrangementIndex(0);
      setPreferredTrackSlot(null);
      setTempo(data.tempo);

      const initialArrange =
        data.arrangeMode !== undefined
          ? data.arrangeMode
          : data.arrangement.length > 0;
      setArrangeMode(initialArrange);

      const t = data.transport;
      // CYCLE and track loops are independent of whole-song repeat.
      setLoopEnabled(false);
      setEndingMode("auto");
      setClassicCycle(!!t?.cycle);
      setCycleEnabled(!!t?.cycle);
      setAutodropEnabled(!!t?.autodrop);
      setClickEnabled(!!t?.playClick);
      setLeftLocator(t?.leftLocator ?? 0);
      setRightLocator(t?.rightLocator ?? 0);
      const ciTicks = t?.countInTicks ?? 0;
      const ciBars =
        ciTicks > 0 ? Math.max(1, Math.round(ciTicks / (data.ticksPerMeasure || 768))) : 0;
      setCountInBars(ciBars);
      setCountInBeatsRemaining(0);

      if (engineRef.current) {
        engineRef.current.loadSong(data, livePlaybackSource(() => docRef.current));
        engineRef.current.setTempo(data.tempo);
        engineRef.current.setLoop(false);
        engineRef.current.setClickEnabled(!!t?.playClick);
      }
      previous?.close();

      if (!initialArrange && !initialTracks.length) {
        const first = data.patterns.find(p => p.index > 1 && p.tracks.length);
        if (first) showNotice(`Pattern 1 is empty. Select Pattern ${first.index} to hear the first tracks.`);
      }
      if (data.warnings.length > 0) {
        setError(data.warnings.join(" "));
      }
      const np = doc.notepad();
      if (np?.autoOpen && np.lines.some((l) => l.trim().length > 0)) {
        setStatusNotice({ message: "Song notes available", notepad: true });
      }

      // Run once per successful file open, never on a pattern change, edit,
      // or incoming cloud revision. A blank document has no source bytes.
      const mode = readOpenMapMode();
      if (initialBytes && mode !== "original") {
        let plan: OpeningMap | null = null;
        try {
          plan = suggestOpeningMap(data);
        } catch {
          // Optional patch detection must not prevent playback of a readable song.
          showNotice("Couldn’t check instrument matches. Using the original sounds.");
        }
        if (plan) {
          if (mode === "auto") applyChannelMap(plan.map);
          else setChannelMapDialog({ step: "prompt", plan, mode });
        }
      }
    },
    [syncDocMeta, showNotice, applyChannelMap],
  );

  const attachDrive = useCallback((source?: {
    id: string; filename: string; revision: number; role: DriveRole; token: string;
  }) => {
    cloudRef.current?.dispose();
    const file = source ? new CloudSession(
      source.id, source.filename, source.revision, source.role, source.token, {
        onSaved: () => setDirty(false),
        onRevoked: () => {
          setSourceFileId(undefined);
          setShowPublish(false);
          engineRef.current?.pause();
        },
        async apply(buffer, stillCurrent) {
          const doc = await openSonDocument(buffer);
          const old = docRef.current;
          const engine = engineRef.current;
          if (!stillCurrent() || !old || !engine) {
            doc.close();
            return false;
          }
          try {
            const data = doc.songData();
            if (!data.patterns.length) throw Error("This revision has no playable patterns.");
            clearBuffer();
            docRef.current = doc;
            refreshFromDocument(activePatternRef.current, false);
            const t = data.transport;
            setTrackClipboard(false);
            setLeftLocator(t.leftLocator);
            setRightLocator(t.rightLocator);
            setCycleEnabled(t.cycle);
            setClickEnabled(t.playClick);
            setAutodropEnabled(t.autodrop);
            setCountInBars(Math.round(t.countInTicks / (data.ticksPerMeasure || 768)));
            engine.setLocators(t.leftLocator, t.rightLocator);
            engine.setCycle(t.cycle);
            engine.setClickEnabled(t.playClick);
            engine.setAutodropEnabled(t.autodrop);
            engine.setCountInTicks(t.countInTicks);
            engine.setArrangeMode(data.arrangeMode ?? !!data.arrangement.length);
          } catch (err) {
            docRef.current = old;
            doc.close();
            throw err;
          }
          old.close();
          setProcessDialog(null);
          setDirty(false);
          showNotice("Loaded the latest saved revision.");
          return true;
        },
      },
    ) : null;
    cloudRef.current = file;
    setCloud(file);
    setSourceFileId(source?.role === "owner" ? source.id : undefined);
  }, [refreshFromDocument, showNotice, clearBuffer]);

  const saveCopy = useCallback(async (filename: string) => {
    const token = getToken();
    const doc = docRef.current;
    if (!doc || !token) throw Error("Sign in to save this song.");
    const bytes = doc.toBytes().slice();
    const {file} = await uploadFile(new File([bytes.buffer], filename), undefined, null);
    if (getToken() !== token || docRef.current !== doc || !engineRef.current) return;
    attachDrive({ id:file.id, filename:file.filename, role:"owner", revision:1, token });
    engineRef.current.setAllowSongSysEx(false);
    setCommunitySource(true);
    setSongName(file.filename.replace(/\.son$/i,""));
    setSongFileName(file.filename);
    window.history.replaceState(null,"","/player?file="+encodeURIComponent(file.id));
    const current = doc.toBytes();
    if (current.length !== bytes.length || current.some((n,i) => n !== bytes[i])) captureEdit();
    else setDirty(false);
    showNotice("Saved to My Files. Future edits save automatically.");
  },[attachDrive,captureEdit,showNotice]);

  // Only the latest request may replace the current document. A slower
  // download must never reopen a song after Close or another selection.
  const openSong = useCallback(
    async (
      read?: () => Promise<{ buffer: ArrayBuffer; filename: string; revision?: number; role?: DriveRole }>,
      source?: { fileId?: string; shared?: boolean; picker?: boolean; drive?: string; upload?: File; localCopy?: boolean },
    ) => {
      const id = ++loadId.current;
      const needsLogin = !!(source?.fileId || source?.upload);
      const token = needsLogin ? getToken() : null;
      const current = () => id === loadId.current && !!engineRef.current;
      const checkAccount = () => {
        if (needsLogin && (!token || getToken() !== token)) {
          throw Error("The signed-in account changed. Reopen the song.");
        }
      };
      setPickerError(null);
      setError(null);
      setLoadingFile(true);
      let pending: SonDocument | undefined;
      try {
        checkAccount();
        const file = await read?.();
        if (!current()) return;
        if (source?.fileId && (!file?.role || !file.revision)) {
          throw Error("Could not verify this file’s revision. Reload to try again.");
        }
        pending = file ? await openSonDocument(file.buffer) : await newSonDocument();
        if (!current()) return;
        checkAccount();

        // Converting the first Rust snapshot and starting the audio engine
        // can each occupy a frame on their own. Recheck the selection and
        // account after yielding, before uploading or replacing the song.
        const data = pending.playerSong();
        if (file) {
          await yieldToBrowser();
          if (!current()) return;
          checkAccount();
        }

        // Parse before uploading. The validated bytes become revision one
        // and the same document remains open for subsequent cloud saves.
        let driveFile = source?.fileId && file?.role && file.revision && token
          ? { id: source.fileId, filename: file.filename, revision: file.revision, role: file.role, token }
          : undefined;
        if (source?.upload && token) {
          const { file: saved } = await uploadFile(source.upload);
          if (!current()) return;
          checkAccount();
          driveFile = { id: saved.id, filename: saved.filename, revision: saved.revision, role: "owner", token };
        }

        const shared = !!(source?.shared || driveFile);
        engineRef.current?.setAllowSongSysEx(!shared);
        mountDocument(pending, data, file?.filename ?? "UNTITLED.SON", file?.buffer);
        pending = undefined;
        if (source?.picker && driveFile) {
          const query = new URLSearchParams({ file: driveFile.id });
          if (source.drive && driveFile.role !== "owner") query.set("drive", source.drive);
          window.history.replaceState(null, "", "/player?" + query);
        } else if ((source?.localCopy || (!shared && (source?.picker || cloudRef.current))) && window.location.search) {
          window.history.replaceState(null, "", "/player");
        }
        attachDrive(driveFile);
        if (source?.localCopy) setDirty(true);
        setShowSongPicker(false);
        setCommunitySource(shared);
        setShowPublish(false);
        if (!file) showNotice("Created new Notator SL 3.21 song");
      } catch (err) {
        if (id === loadId.current) {
          const message = err instanceof Error ? err.message : "Failed to open song";
          if (source?.picker) setPickerError(message);
          else setError(message);
        }
      } finally {
        if (pending && pending !== docRef.current) pending.close();
        if (id === loadId.current) setLoadingFile(false);
      }
    },
    [mountDocument, showNotice, attachDrive],
  );

  const handleFileLoad = useCallback(
    (buffer: ArrayBuffer, filename: string) => openSong(async () => ({ buffer, filename })),
    [openSong],
  );
  const handleNewSong = useCallback(() => openSong(), [openSong]);
  const handleDemoLoad = useCallback(
    (path: string, filename: string) =>
      openSong(async () => {
        const response = await fetch(path);
        if (!response.ok) throw new Error(`Failed to fetch demo file: ${filename}`);
        return { buffer: await response.arrayBuffer(), filename };
      }),
    [openSong],
  );

  // Auto-load file from query params
  const openedQuery = useRef<string | null>(null);
  useEffect(() => {
    const query = searchParams.toString();
    if (openedQuery.current === query) return;
    if (!song && searchParams.has("file") && (checkingLogin || !isAuthenticated)) return;
    openedQuery.current = query;
    const fileId = searchParams.get("file");
    const songId = searchParams.get("song");
    const shared = searchParams.get("shared");
    const demo = DEMO_FILES.find(d => d.id === searchParams.get("demo"));

    if (song) return;
    if (fileId) {
      void openSong(() => downloadUserFile(fileId),{fileId});
    } else if (songId) {
      void openSong(() => downloadPublicSong(songId),{shared:true});
    } else if (demo) {
      void handleDemoLoad(demo.path, demo.name);
    } else if (shared) {
      void openSong(()=>downloadSharedFile(shared),{shared:true});
    }
  }, [searchParams, song, openSong, handleDemoLoad, checkingLogin, isAuthenticated]);

  const handleLoadFileClick = useCallback(() => {
    setPickerError(null);
    setShowSongPicker(true);
  }, []);

  // Run an edit on the document, then refresh UI & engine
  const editDocument = useCallback(
    (edit: (doc: SonDocument) => void, target?: { pattern: number; track: number }) => {
      const doc = docRef.current;
      if (!doc) return;
      const change = target && watchTrackEdit(doc, target.pattern, target.track);
      try {
        edit(doc);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return;
      }
      refreshFromDocument(activePatternRef.current, true, change?.());
    },
    [refreshFromDocument],
  );

  const runTiming = useCallback((
    pattern: number, track: number, command: (doc: SonDocument) => TimingEdit,
    fromKey = false,
  ) => {
    editDocument((doc) => {
      const cmd = command(doc);
      if (cmd.kind === "adaptive") {
        const warning = adaptiveIssues(cmd.set, doc.userGrooves(), (songRef.current?.fileTickScale ?? 1) * 192);
        if (warning) throw Error(warning);
      }
      const edit = (revision?: string) =>
        cmd.kind === "dynamic" || cmd.kind === "fix"
          ? doc.timingEdit(pattern, track, cmd, revision)
          : doc.patternTiming(pattern, track, "track", cmd, revision);
      const preview = edit();
      edit(preview.revision);
      rememberTiming(timingMemory.current, cmd);
      if (fromKey) {
        const label = cmd.kind === "fix" ? "Fixed timing" : cmd.kind === "dynamic" ? "Dynamic" :
          cmd.kind === "groove" ? "Groove" : cmd.kind === "adaptive" ? "Adaptive" : "Quantize";
        const count = preview.fixed ?? preview.changes.length;
        showNotice(`${label} · P${pattern} T${track + 1} · ${count} event${count === 1 ? "" : "s"} changed`);
      }
    }, { pattern, track });
  }, [editDocument, showNotice]);

  const applyTrackTiming = (
    pattern: number, track: number, kind: "quantize" | "groove", index: number, scope: TimingScope,
  ) => {
    if (scope !== "track") {
      const tab = kind === "groove" ? (index > 0 ? "user" : "preset") : index > 10 ? "adaptive" : "quantize";
      setGrooveDesignDialog({ pattern, track, tab, index, scope });
      return;
    }
    runTiming(pattern, track, doc => panelTiming(doc, kind, index, quantizeMode));
  };

  const handleTimingKey = useCallback((key: TimingKey) => {
    const target = trackInputTarget(songRef.current, activePatternRef.current, selectedTrackSlotRef.current);
    const params = target?.source?.params;
    if (!target || !params) {
      showNotice("Select an occupied track first.");
      return;
    }
    runTiming(target.pattern, target.track,
      doc => recalledTiming(doc, timingMemory.current, key, quantizeMode, params), true);
  }, [quantizeMode, runTiming, showNotice]);

  // Auxiliary file import (.MID, .ARR, .PAT, .SEQ)
  const triggerAuxImport = useCallback(
    (kind: "mid" | "arr" | "pat" | "seq", accept: string) => {
      auxImportKindRef.current = kind;
      if (auxFileInputRef.current) {
        auxFileInputRef.current.accept = accept;
        auxFileInputRef.current.click();
      }
    },
    [],
  );

  const handleAuxFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || !docRef.current) return;
      const kind = auxImportKindRef.current;
      const reader = new FileReader();
      reader.onload = () => {
        if (!(reader.result instanceof ArrayBuffer) || !docRef.current) return;
        const bytes = new Uint8Array(reader.result);
        const stem = file.name.replace(/\.[^.]+$/, "").slice(0, 8);
        editDocument((doc) => {
          if (kind === "mid") {
            const rep = doc.importMidi(activePatternRef.current, bytes);
            showNotice(
              `Imported SMF format ${rep.format} (${rep.importedSlots.length} track(s))`,
            );
          } else if (kind === "arr") {
            if (!doc.loadArr(bytes, true)) {
              setError("Invalid .ARR file");
            } else {
              showNotice(`Loaded arrangement ${file.name}`);
            }
          } else if (kind === "pat") {
            const rep = doc.loadPat(activePatternRef.current, bytes, stem);
            showNotice(
              `Loaded .PAT (${rep.loadedSlots.length} tracks, ${rep.skippedOccupied.length} skipped)`,
            );
          } else if (kind === "seq") {
            const slot = selectedTrackSlotRef.current;
            const target = trackInputTarget(songRef.current, activePatternRef.current, slot);
            if (!target) {
              setError("Select a track in the current pattern before importing.");
              return;
            }
            if (!doc.loadSeq(target.pattern, target.track, bytes)) {
              setError("Invalid .SEQ track file");
            } else {
              showNotice(`Loaded .SEQ into Track ${slot + 1}`);
            }
          }
        });
      };
      reader.readAsArrayBuffer(file);
      e.target.value = "";
    },
    [editDocument, showNotice],
  );

  // ─── Transport & Mode Controls ──────────────────────────────────────

  const handleStart = useCallback(() => {
    const file = cloudRef.current;
    const player = engineRef.current;
    void player?.start().then(() => {
      if (file === cloudRef.current && player.getState() === "playing") file?.transport("play");
    });
  }, []);
  const handleCont = useCallback(() => {
    const file = cloudRef.current;
    const player = engineRef.current;
    void player?.cont().then(() => {
      if (file === cloudRef.current) file?.transport(player.getState() === "playing" ? "play" : "pause");
    });
  }, []);
  const handleStop = useCallback(() => {
    clearRemoteRef.current?.();
    docRef.current?.tapTempoReset();
    engineRef.current?.stop(false);
    const noBreak = Boolean(songFlagsRef.current?.suppressActiveSensing);
    if (songFlagsRef.current?.midiResetOnStop) {
      getMidiManager().sendMidiCommand("resetControls", { suppressActiveSensing: noBreak });
    }
    getMidiManager().sendActiveSenseStop(noBreak);
    cloudRef.current?.transport("stop");
  }, []);
  const keepBuffer = useCallback(() => {
    const engine = engineRef.current;
    const doc = docRef.current;
    const data = songRef.current;
    if (!engine || !doc || !data || !listenForTake) return;
    const slot = selectedTrackSlotRef.current;
    try {
      if (!allowBufferSysEx && doc.bufferPacketCount()) changeBufferSysEx(false);
      const result = recoverPerformance(engine, doc, data, slot, bufferThin);
      handleStop();
      setPreferredTrackSlot(slot);
      refreshFromDocument(result.pattern);
      const packets = result.packets ? ` including ${result.packets} SysEx packet${result.packets === 1 ? "" : "s"}` : "";
      const thinned = result.thinnedEvents ? ` 3.21 thinning removed ${result.thinnedEvents}.` : "";
      const count = result.eventsWritten;
      showNotice(`Kept ${count} ${result.recent ? "recent " : ""}MIDI event${count === 1 ? "" : "s"}${packets} on Track ${slot + 1}.${thinned} Undo removes this take.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Could not recover the take.");
    }
  }, [handleStop, listenForTake, refreshFromDocument, showNotice, allowBufferSysEx, changeBufferSysEx, bufferThin]);

  const handleSeekPattern = useCallback((patTick: number) => {
    engineRef.current?.seekPatternTick(patTick);
    cloudRef.current?.transport("seek");
  }, []);
  const handleSeekSong = useCallback((absTick: number) => {
    engineRef.current?.seekSongTick(absTick);
    cloudRef.current?.transport("seek");
  }, []);
  const handleStepBars = useCallback((delta: number) => {
    engineRef.current?.stepBars(delta);
    cloudRef.current?.transport("seek");
  }, []);
  const handleStepBeats = useCallback((delta: number) => {
    engineRef.current?.stepBeats(delta);
    cloudRef.current?.transport("seek");
  }, []);

  const handleTempoChange = useCallback((bpm: number) => {
    const state = engineRef.current?.getClockState();
    if (state === "locked" || state === "waiting") return;
    const clamped = Math.max(25, Math.min(250, bpm));
    setTempo(clamped);
    const engine = engineRef.current;
    if (engine?.isRecordingActive()) {
      engine.recordTempo(clamped);
      engine.setTempo(clamped);
      return;
    }
    if (docRef.current) {
      docRef.current.setTempo(clamped);
      captureEdit();
    }
    engineRef.current?.setTempo(clamped);
  }, [captureEdit]);

  const handleTempoTap = useCallback((message?: MidiInputMessage, remote = false,
    audio?: {timestamp:number;actions:number}) => {
    const doc = docRef.current;
    const engine = engineRef.current;
    if (!doc || !engine) return;
    return tempoTap(doc, engine, {
      current: () => docRef.current,
      tempo(bpm, save) {
        setTempo(bpm);
        if (save && !message && !audio) {
          doc.setTempo(bpm);
          captureEdit();
        }
      },
      started: () => cloudRef.current?.transport("play"),
      error: setError,
    }, message, remote,audio);
  }, [captureEdit]);

  const startTriggers=useCallback((device:string,channel:number,db:number)=>{
    const doc=docRef.current;
    const engine=engineRef.current;
    if (!engine || !doc || editor || stepInputActive) return;
    void tape.triggers(doc,device,channel,
      ()=>docRef.current===doc && engineRef.current===engine,
      db,(timestamp,actions)=>handleTempoTap(undefined,false,{timestamp,actions}));
  },[tape,handleTempoTap,editor,stepInputActive]);

  const handleToggleArrangeMode = useCallback(() => {
    const next = !arrangeMode;
    setArrangeMode(next);
    if (docRef.current) {
      if (!next) docRef.current.patternMuteSource(currentArrangementIndex, selectedChain);
      docRef.current.setArrangeMode(next);
      captureEdit();
    }
    engineRef.current?.setArrangeMode(next);
  }, [arrangeMode, captureEdit, currentArrangementIndex, selectedChain]);

  const lateStop = Boolean(arrangeMode && song?.arrangement.length && song.atariStop &&
    song.stopTick != null && song.stopTick > song.atariStop.lastTick);
  const handleCycleEnding = useCallback(() => {
    const next = lateStop
      ? (endingMode === "atari" ? "auto" : "atari")
      : ({ auto: "untilStop", untilStop: "finite", finite: "atari", atari: "auto" } as const)[endingMode];
    setEndingMode(next);
    engineRef.current?.setEndingMode(next);
    showNotice({
      auto: lateStop ? "Play through to the saved Stop marker." : "Follow track loops until you press Stop.",
      untilStop: "Keep the clock running until you press Stop.",
      atari: "Stop at the 3.21 timer limit. The Atari screen could request Stop a little earlier.",
      finite: "Stop after one pass, including the final track loops.",
    }[next]);
  }, [endingMode, lateStop, showNotice]);

  const handleToggleLoop = useCallback(() => {
    const next = !loopEnabled;
    setLoopEnabled(next);
    engineRef.current?.setLoop(next);
  }, [loopEnabled]);

  const persistTransport = useCallback(
    (patch: Partial<SongData["transport"]>) => {
      const doc = docRef.current;
      const cur = transportRef.current;
      if (!doc || !cur) return;
      const transport = { ...cur, ...patch };
      doc.setTransport(transport);
      transportRef.current = transport;
      setSong(prev => prev ? { ...prev, transport } : prev);
      captureEdit();
    },
    [captureEdit],
  );

  const handleToggleBuffer = useCallback(() => {
    setAutoBuffer(!autoBuffer);
    showNotice(autoBuffer ? "Live buffer for faster tempo changes."
      : "Automatic buffering protects synth playback during busy frames and tab changes.");
  }, [autoBuffer, showNotice]);

  const handleToggleDin = useCallback(() => {
    const enable = dinTiming === "direct";
    engineRef.current?.setDinTiming(enable);
    setDinTiming(enable ? "full" : "direct");
    showNotice(enable ? "DIN cable pacing reserves time for every byte. Recording and external sync stay direct."
      : "MIDI outputs use direct timestamps.");
  }, [dinTiming, showNotice]);

  const handleToggleRunningStatus = useCallback(() => {
    if (dinTiming === "direct") return;
    const enable = dinTiming === "full";
    engineRef.current?.setDinTiming(true, enable);
    setDinTiming(enable ? "running" : "full");
    showNotice(enable ? "Timing assumes your adapter uses running status. Web MIDI still sends complete messages."
      : "DIN cable pacing reserves time for every byte.");
  }, [dinTiming, showNotice]);

  const handleToggleClockRate = useCallback(() => {
    engineRef.current?.setAtariTiming(!atariTiming);
    setAtariTiming(!atariTiming);
    showNotice(atariTiming ? "Internal clock follows exact BPM."
      : "Internal clock follows the Atari ST timer rate.");
  }, [atariTiming, showNotice]);

  const handleToggleCycleTiming = useCallback(() => {
    const next = !classicCycle;
    setClassicCycle(next);
    engineRef.current?.setClassicCycle(next);
    const minLength = 162 / (songRef.current?.fileTickScale || 1);
    showNotice(!next ? "Cycle repeats the exact range between locators."
      : rightLocator - leftLocator < minLength
        ? `Notator 3.21 starts here but only repeats ranges of at least ${minLength} ticks.`
        : "Notator 3.21 repositions to a sixteenth and cuts held notes before the right locator.");
  }, [classicCycle, leftLocator, rightLocator, showNotice]);

  const handleToggleCycle = useCallback(() => {
    const next = !cycleEnabled;
    setCycleEnabled(next);
    engineRef.current?.setCycle(next);
    persistTransport({ cycle: next });
  }, [cycleEnabled, persistTransport]);

  const handleToggleAutodrop = useCallback(() => {
    const next = !autodropEnabled;
    setAutodropEnabled(next);
    engineRef.current?.setAutodropEnabled(next);
    persistTransport({ autodrop: next });
  }, [autodropEnabled, persistTransport]);

  const handleToggleClickSound = useCallback(() => {
    const enabled = !atariClick;
    setAtariClick(enabled);
    engineRef.current?.setAtariClick(enabled);
    showNotice(enabled ? "Atari ST click on every beat, alongside any MIDI Click."
      : "Accented click when no MIDI Click output is connected.");
  }, [atariClick, showNotice]);

  const handleToggleClick = useCallback(() => {
    const next = !clickEnabled;
    setClickEnabled(next);
    engineRef.current?.setClickEnabled(next);
    persistTransport({ playClick: next });
  }, [clickEnabled, persistTransport]);

  const setLocator = useCallback(
    (side: "left" | "right", tick: number) => {
      const scale = songRef.current?.fileTickScale || 1;
      const position = Math.round(tick * scale) / scale;
      if (!Number.isFinite(position) || position < 0 || position > lastLocatorTick(scale)) {
        setError("This position is outside the song’s locator range.");
        return;
      }
      const left = side === "left" ? position : leftLocator;
      const right = side === "right" ? position : rightLocator;
      if (left >= right) {
        setError("The right locator must be later than the left locator.");
        return;
      }
      setLeftLocator(left);
      setRightLocator(right);
      engineRef.current?.setLocators(left, right);
      persistTransport({ leftLocator: left, rightLocator: right });
    },
    [leftLocator, rightLocator, persistTransport],
  );

  const toggleSlot7FlagBit = useCallback(
    (bit: number, label: string, enabledWhenClear = true) => {
      editDocument((doc) => {
        const flags = doc.songFlags();
        const cur = flags.slot7Flags1282 ?? 0;
        const nextBits = cur ^ bit;
        doc.setSongFlags({ ...flags, slot7Flags1282: nextBits });
        const on = enabledWhenClear ? (nextBits & bit) === 0 : (nextBits & bit) !== 0;
        showNotice(`${label} ${on ? "enabled" : "disabled"}.`);
      });
    },
    [editDocument, showNotice],
  );

  const applyBarCycleAtTick = useCallback(
    (fileTick: number) => {
      const curSong = songRef.current;
      if (!curSong) return;
      const playTick =
        engineRef.current?.getState() === "playing"
          ? engineRef.current.getSongTick()
          : undefined;
      const loc = computeBarCycleLocators(
        fileTick,
        curSong.fileTickScale || 1,
        curSong.signatures,
        playTick,
      );
      if (!loc) return;
      setLeftLocator(loc.left);
      setRightLocator(loc.right);
      engineRef.current?.setLocators(loc.left, loc.right);
      persistTransport({ leftLocator: loc.left, rightLocator: loc.right });
    },
    [persistTransport],
  );

  const handleSetPatternLength = useCallback((ticks: number | null) => {
    setPatternLengthOverride(ticks);
    engineRef.current?.setPatternLengthTicks(ticks);
  }, []);

  const timecodeAt = useCallback((tick: number, elapsed: number) => {
    const doc = docRef.current;
    if (!doc) return;
    const rate = doc.smpteFps();
    const sf = doc.hasTimecode() ? doc.tickToSmpte(tick) : -1;
    if (sf >= 0) return { text:doc.formatTimecode(rate, sf), reference:true };
    if (rate === 2) return { text:doc.formatTimecode(2, elapsed*30000*80/1001), reference:false };
  }, []);

  const handleToggleSyncMode = useCallback((clockMenu = false) => {
    const doc = docRef.current;
    if (!doc) return;
    const external = clockMenu ? syncMode !== "midiClock" : syncMode === "internal";
    doc.tapTempoReset();
    doc.setSongFlags({ ...doc.songFlags(), displaySyncMode: external ? 1 : 0 });
    syncDocMeta(doc);
    captureEdit();
    showNotice(external
      ? "Waiting for MIDI Start or Continue on ST In. Press Start here to play locally."
      : "Using the internal clock.");
  }, [syncMode, syncDocMeta, captureEdit, showNotice]);

  const handleChangeRecordMode = useCallback((mode: RecordMode) => {
    setRecordMode(mode);
    engineRef.current?.setRecordMode(mode);
  }, []);

  const handleChangeCountInBars = useCallback(
    (bars: number) => {
      const barTicks = songRef.current?.ticksPerMeasure || 768;
      const maxBars = Math.floor(0x7fff / (barTicks * (songRef.current?.fileTickScale || 1)));
      const count = Math.max(0, Math.min(maxBars, Math.round(bars)));
      setCountInBars(count);
      const ticks = count * barTicks;
      engineRef.current?.setCountInTicks(ticks);
      persistTransport({ countInTicks: ticks });
    },
    [persistTransport],
  );

  const handleToggleRecord = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.isRecordingActive()) {
      engine.setRecordArmed(false);
      return;
    }
    engine.setRecordArmed(!engine.getRecordArmed());
    if (engine.getRecordArmed()) void engine.initSynth();
  }, []);

  const handleTogglePunch = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const track = trackInputTarget(songRef.current, activePatternRef.current, selectedTrackSlotRef.current);
    const next = !engine.getPunchActive();
    engine.setPunchActive(next, !track?.source);
    if (next) void engine.initSynth();
  }, []);

  const handleDrop = useCallback((timestamp?: number) => {
    const engine = engineRef.current;
    if (engine?.toggleDrop(typeof timestamp === "number" ? timestamp : undefined)) void engine.initSynth();
  }, []);

  const handleDeleteLayer = useCallback((index?: number) => {
    if (!engineRef.current?.deleteRecordingLayer(index)) {
      showNotice("Numbered layers require Cycle and a fixed output channel.");
      return;
    }
    showNotice(index == null ? "Stepped back one recording layer." : `Removed layer ${index + 1} from the take.`);
  }, [showNotice]);

  const handleStaffChange = useCallback((changes: StaffChange[]) => {
    const doc = docRef.current;
    if (!doc) throw Error("This score is closed.");
    if (doc.applyStaffChanges(changes)) refreshFromDocument(activePatternRef.current, true, "notation");
  },[refreshFromDocument]);

  const handleUndoTrack = useCallback(() => {
    if (engineRef.current?.isRecordingActive()) {
      handleDeleteLayer();
      return;
    }
    const doc = docRef.current;
    if (!doc) return;
    stepPortRef.current?.close();
    const group = doc.transformHistory();
    if (group && doc.undoTransform()) {
      refreshFromDocument(activePatternRef.current, true, group.noteSlots ? { notes: group.noteSlots } : "music");
      showNotice(historyNotice(group));
      return;
    }
    const slot = songRef.current?.undoSlot;
    const change = slot != null && slot >= 16 && slot < 1616
      ? watchTrackEdit(doc, (slot >> 4) - 1, slot & 15) : undefined;
    const restored = doc.undoTrack();
    if (restored < 0) {
      showNotice("Nothing in Notator Undo Slot 2");
      return;
    }
    refreshFromDocument(activePatternRef.current, true, slot === restored ? change?.() : "music");
    showNotice(`Undo swapped track slot ${restored}`);
  }, [refreshFromDocument, showNotice, handleDeleteLayer]);

  const handleSendRawMidi = useCallback(
    (bytes: number[], port = 0): boolean => {
      if ((cloudRef.current || communitySource) && bytes[0] === 0xf0) return false;
      return engineRef.current?.liveMessage(bytes, port) ?? false;
    },
    [communitySource],
  );

  // Save .SON
  const handleSaveSon = useCallback(() => {
    const doc = docRef.current;
    if (!doc) return;
    const bytes = doc.toBytes();
    const base = (songFileName || songName || "SONG").replace(/\.son$/i, "");
    triggerDownload(bytes, `${base}.SON`);
    setSongBuffer(bytes.slice().buffer);
    if (!cloudRef.current) setDirty(false);
    showNotice(`Downloaded ${base}.SON`);
  }, [songFileName, songName, showNotice]);

  // Export MIDI
  const handleExportMidi = useCallback(() => {
    const doc = docRef.current;
    if (!song || !doc) return;
    const midiData = doc.exportMidi(
      songName || "",
      channelMap?.config ?? song.channelConfig,
      channelMap ? [...channelMap.overrides] : undefined,
    );
    const filename = (songName || "export").replace(/\s+/g, "_") + ".mid";
    downloadMidi(midiData, filename);
  }, [song, songName, channelMap]);

  const handleExportDawMidi = useCallback(() => {
    const doc = docRef.current;
    if (!song || !doc) return;
    const hasCustomMix = Boolean(
      channelMap &&
        (channelMap.overrides.size > 0 ||
          channelMap.config.channels.some((c, i) => c !== song.channelConfig.channels[i]) ||
          channelMap.config.volumes.some((v, i) => v !== song.channelConfig.volumes[i]) ||
          channelMap.config.pans.some((p, i) => p !== song.channelConfig.pans[i])),
    );
    const report = doc.exportDawMidiReport(
      songName || "",
      hasCustomMix ? channelMap?.config : undefined,
      hasCustomMix && channelMap ? [...channelMap.overrides] : undefined,
    );
    const filename = (songName || "export").replace(/\s+/g, "_") + "_daw.mid";
    downloadMidi(report.bytes, filename);
    const dataTracks = Math.max(0, report.trackCount - 1);
    showNotice(
      `Exported ${filename}: ${dataTracks} track(s), ${report.noteCount} notes (${report.ppqn} PPQN).`,
    );
  }, [song, songName, channelMap, showNotice]);

  const handleExportPortsMidi = useCallback(() => {
    const doc = docRef.current;
    if (!song || !doc) return;
    const pattern = arrangeMode && song.arrangement.length ? 0 : activePatternRef.current;
    const base = (songName || "export").replace(/\s+/g, "_");
    const bytes = doc.exportPortsMidi(songName || "", pattern);
    if (!bytes.length) {
      showNotice("No playable MIDI messages in this selection.");
      return;
    }
    downloadMidi(bytes, `${base}${pattern ? `_P${pattern}` : ""}_ports.mid`);
    showNotice("Exported original channels and SysEx, one track per port. Device handshakes and mixer commands stay in the .SON.");
  }, [arrangeMode, song, songName, showNotice]);

  const handleExportPatternMidi321 = useCallback(() => {
    const doc = docRef.current;
    if (!doc) return;
    const bytes = doc.exportPatternMidi321(activePatternRef.current);
    const base = (songName || "pattern").replace(/\s+/g, "_");
    downloadMidi(bytes, `${base}_P${activePatternRef.current}.mid`);
  }, [songName]);

  const openTiming = useCallback((tab: GrooveDesignTab = "user") => {
    const target = trackInputTarget(songRef.current, activePatternRef.current, selectedTrackSlotRef.current);
    if (!target || !docRef.current) return;
    setGrooveDesignDialog({ tab, pattern: target.pattern, track: target.track });
  }, []);

  const openProcess = useCallback((tab: ProcessTab | "transform" | "delete-keep-events", index?: number, quickGrid = false) => {
    const data = songRef.current;
    const engine = engineRef.current;
    const track = index == null
      ? data?.tracks.find((t) => t.trackIndex === selectedTrackSlotRef.current)
      : data?.tracks[index];
    if (!data || !track || !docRef.current) {
      showNotice("Select a track first.");
      return;
    }
    if (engine?.isRecordingActive()) {
      showNotice("Finish recording before processing the track.");
      return;
    }
    const isTransform = tab === "transform" || tab === "delete-keep-events";
    const target = processTarget(data, track, engine?.isUsingArrangement() ? currentArrangementIndex : -1,
      leftLocator, rightLocator, isTransform ? "data" : tab);
    if (!target) {
      showNotice("Choose an intact source track to process.");
      return;
    }
    if (quickGrid) target.quickGrid = track.params.quantize < 10 ? track.params.quantize : 4;
    setContextMenu(null);
    setProcessDialog(isTransform ? { ...target, transform: tab } : target);
  }, [currentArrangementIndex, leftLocator, rightLocator, showNotice]);

  const openArrange = useCallback((row = currentArrangementIndex, chain?: number) => {
    const origin = docRef.current?.arrangementSnapshot();
    if (!origin) return;
    setRawArrangement(origin);
    const selected = launchIndex(origin.entries, songRef.current?.arrangement[row], chain);
    setArrangeDialog({ selected: Math.max(0, selected) });
  }, [currentArrangementIndex]);

  const offerRecovery = useCallback((track: Track) => {
    const doc = docRef.current;
    if (!doc || !track.recovered) return;
    const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
    const base = (songFileName || songName || "SONG").replace(/\.(son|bon)$/i, "");
    const filename = `${base}-repaired.SON`;
    const repair = (open: boolean) => {
      if (doc !== docRef.current || engineRef.current?.isRecordingActive()) {
        showNotice("Reopen recovery options after recording or changing songs.");
        return;
      }
      try {
        const bytes = doc.repairedTrackCopy(target.pattern, target.track);
        if (open) {
          void openSong(async () => ({ buffer: bytes.slice().buffer, filename }), {
            shared: communitySource || !!cloudRef.current,
            localCopy: true,
          });
        } else {
          triggerDownload(bytes, filename);
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "Could not make an editable copy.");
      }
    };

    setPromptRequest({
      title: "Make an editable copy?",
      message: `Track ${track.trackIndex + 1} has a damaged ending. The copy keeps its readable MIDI events up to the first damaged or unsupported record. The rest of that track is left out.\n\nOther tracks stay intact. Your original stays unchanged and the copy stays on this device.`,
      confirmLabel: "Download copy",
      onConfirm: () => repair(false),
      secondaryLabel: "Open copy",
      onSecondary: dirty || recordingActive || recordArmed || punchActive ? undefined : () => repair(true),
    });
  }, [activePatternIndex, communitySource, dirty, openSong, punchActive, recordArmed,
    recordingActive, showNotice, songFileName, songName]);

  const openRmg = useCallback((tab: RmgHyperTab = "rmg") => {
    const active = activePatternRef.current;
    const slot = selectedTrackSlotRef.current;
    const data = songRef.current;
    const doc = docRef.current;
    const engine = engineRef.current;
    const target = trackInputTarget(data, active, slot);
    if (!target || !data || !doc || !engine) return;
    if (target.source?.recovered) return offerRecovery(target.source);
    try {
      const snapshot = doc.eventSnapshot(target.pattern, target.track);
      const timeline = eventTimeline(
        { ...data, activePatternIndex: active },
        { trackIndex: slot, params: { delay: target.source?.params.delay ?? 0 } },
        snapshot, engine.isUsingArrangement(), engine.getSongTick(), row => engine.eventDuration(row),
      );
      setRmgHyperDialog({
        tab, timeline, displayedPattern: active, displayedTrack: slot,
        pattern: target.pattern, track: target.track,
        cursor: engine.getPatternTick(),
      });
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not open this track.");
    }
  }, [offerRecovery, showNotice]);

  const handleOpenEventList = useCallback(
    (trackIndex: number, matrix = false) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      const engine = engineRef.current;
      if (!song || !track || !doc || !engine) return;
      if (track.recovered) return offerRecovery(track);
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      try {
        const snapshot = doc.eventSnapshot(target.pattern, target.track);
        const name = track.name || `Track ${track.trackIndex + 1}`;
        setEventList({
          ...target,
          displayedPattern: activePatternIndex,
          matrix,
          pinned: track,
          timeline: eventTimeline(song, track, snapshot, engine.isUsingArrangement(),
            engine.getSongTick(), row => engine.eventDuration(row)),
          name: track.params.ghostOf ? `${name} · linked source` : name,
          drumNames: doc.trackStaffStyle(target.pattern, target.track)?.drumStaff
            ? doc.drumMap()?.names : undefined,
          snapshot,
        });
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "Could not open the event list.");
      }
    },
    [song, activePatternIndex, showNotice, offerRecovery],
  );

  // Global keyboard shortcuts (Notator transport + Undo + Save + QWERTY recording)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editor !== null) return;
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.isComposing || target.isContentEditable ||
          target.closest('input, textarea, select, dialog, [role="dialog"], [role="menu"]')) return;
      if (e.key === "Enter" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (!editing && bufferEnabled) {
          e.preventDefault();
          if (!e.repeat) keepBuffer();
        }
        return;
      }
      if ((e.key === "Enter" || e.code === "Space") &&
          target.closest('button, a, [role="button"], [role="tab"]')) return;
      if (e.repeat && !["[", "]"].includes(e.key)) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveSon();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndoTrack();
        return;
      }

      if (e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === "KeyT" && docRef.current) {
        e.preventDefault();
        openProcess("transform");
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyG" && docRef.current && !editing) {
        e.preventDefault();
        openTiming("user");
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyA" && docRef.current) {
        e.preventDefault();
        openTiming("adaptive");
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // Step Input handles its own keyboard while its panel is active.
      if (stepInputActive) return;
      if (!e.shiftKey && !editing && docRef.current && ["KeyQ", "KeyG", "KeyV", "KeyF"].includes(e.code)) {
        e.preventDefault();
        handleTimingKey(e.code.slice(-1).toLowerCase() as TimingKey);
        return;
      }
      if (e.code === "KeyE" && !e.shiftKey && !editing && docRef.current && selectedTrackIndex >= 0) {
        e.preventDefault();
        handleOpenEventList(selectedTrackIndex);
        return;
      }
      if (e.code === "KeyK" && !e.shiftKey && !recordArmed && !punchActive && docRef.current) {
        e.preventDefault();
        openArrange();
        return;
      }
      if ((e.code === "KeyJ" || e.code === "KeyM") && !e.shiftKey && !e.altKey &&
          !e.metaKey && !e.ctrlKey && !editing && docRef.current) {
        e.preventDefault();
        openRmg(e.code === "KeyM" ? "rmg" : "hyper");
        return;
      }
      if (e.code === "KeyX" && !e.shiftKey && !editing && docRef.current) {
        e.preventDefault();
        setShowParameterMode(true);
        return;
      }
      const lower = e.key.toLowerCase();
      const buffered = e.shiftKey && listenForTake && playbackState === "playing";
      if (
        (recordArmed || punchActive || buffered) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        QWERTY_MIDI[lower] !== undefined
      ) {
        if (e.repeat) return;
        e.preventDefault();
        const note = QWERTY_MIDI[lower];
        const engine = engineRef.current;
        if (!engine) return;
        const target = trackInputTarget(songRef.current, activePatternRef.current, selectedTrackSlotRef.current);
        if (!target) return;
        const ch = target.source?.channel ?? 0;
        if (heldQwertyNotesRef.current.has(lower)) return;
        // Reading the MIDI timestamp can consume a pending loop reset.
        // Do that before adding this pass's first key to the held map.
        if (buffered) {
          if (engine.getState() !== "playing") return;
          bufferKey(0x90 | (ch & 15), note, 100, e.timeStamp);
        }
        const held = { note, ch, buffered };
        heldQwertyNotesRef.current.set(lower, held);
        engine.initSynth().then((ready) => {
          if (ready && heldQwertyNotesRef.current.get(lower) === held)
            engine.getSynth().noteOn(ch, note, 100);
        });
        if (!buffered) engine.recordIncomingNoteOn(note, 100, ch);
        return;
      }

      const engine = engineRef.current;
      if (!engine || !songRef.current) return;

      if (e.code === "Space") {
        e.preventDefault();
        if (
          (recordArmed || punchActive) &&
          engine.getState() === "playing"
        ) {
          handleDrop();
        } else {
          handleCont();
        }
      } else if (!e.shiftKey && (e.code === "Numpad0" ||
          (e.key === "0" && (e.code !== "Digit0" || recordArmed || punchActive)))) {
        e.preventDefault();
        handleStart();
      } else if (e.key === "." || e.code === "NumpadDecimal") {
        e.preventDefault();
        handleCont();
      } else if (e.key === "Enter" || e.code === "NumpadEnter") {
        e.preventDefault();
        handleStop();
      } else if (e.key === "*" || e.code === "NumpadMultiply") {
        e.preventDefault();
        handleToggleRecord();
      } else if (e.key === "/" || e.code === "NumpadDivide") {
        e.preventDefault();
        handleTogglePunch();
      } else if (e.key === "[") {
        e.preventDefault();
        handleStepBars(-1);
      } else if (e.key === "]") {
        e.preventDefault();
        handleStepBars(1);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();
      const held = heldQwertyNotesRef.current.get(lower);
      if (!held) return;
      heldQwertyNotesRef.current.delete(lower);
      const engine = engineRef.current;
      if (!engine) return;
      const { note, ch } = held;
      engine.getSynth().noteOff(ch, note);
      if (held.buffered) bufferKey(0x80 | (ch & 15), note, 0, e.timeStamp);
      else engine.recordIncomingNoteOff(note, ch);
    };

    const bufferKey = (status: number, note: number, velocity: number, at: number) => {
      const engine = engineRef.current, doc = docRef.current, data = songRef.current;
      if (engine && doc && data && listenForTake)
        monitorPerformance(engine, doc, data, activePatternRef.current, selectedTrackSlotRef.current,
          [status, note, velocity], 0, at, false, true, reportBuffer);
    };
    const releaseKeys = () => {
      const engine = engineRef.current;
      for (const [key, held] of heldQwertyNotesRef.current) {
        heldQwertyNotesRef.current.delete(key);
        engine?.getSynth().noteOff(held.ch, held.note);
        if (held.buffered) bufferKey(0x80 | (held.ch & 15), held.note, 0, performance.now());
        else engine?.recordIncomingNoteOff(held.note, held.ch);
      }
    };

    window.addEventListener("blur", releaseKeys);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseKeys);
    };
  }, [
    editor,
    editing,
    keepBuffer,
    bufferEnabled,
    listenForTake,
    reportBuffer,
    playbackState,
    selectedTrackIndex,
    handleOpenEventList,
    openRmg,
    handleTimingKey,
    openTiming,
    openProcess,
    openArrange,
    recordArmed,
    punchActive,
    stepInputActive,
    handleSaveSon,
    handleCont, handleStart, handleStop, handleStepBars,
    handleUndoTrack,
    handleDrop,
    handleToggleRecord,
    handleTogglePunch,

  ]);

  // Wire hardware Web MIDI input into External Clock Slave, MIDI Remote, Step-In, Live Thru & Slot-1 Recording
  useEffect(() => {
    const manager = getMidiManager();
    const runRemote = (action: RemoteCommand, timestamp?: number) => {
      const engine = engineRef.current;
      const data = songRef.current;
      if (!engine || !data || editor || stepInputActiveRef.current) return;
      switch (action) {
        case "Start": return handleStart();
        case "Stop": return handleStop();
        case "Record":
          // C:17fee routes this to Record (fresh) with count-in and Start.
          if (engine.getState() === "playing" || engine.isRecordingActive()) engine.stop(true);
          engine.setRecordMode("fresh");
          setRecordMode("fresh");
          engine.setRecordArmed(true);
          if (engine.getSyncMode() !== "internal") {
            docRef.current?.tapTempoReset();
            void engine.initSynth();
            return;
          }
          return handleStart();
        case "Punch": return handleTogglePunch();
        case "Continue": return handleCont();
        case "Rewind": return handleStepBars(-1);
        case "Forward": return handleStepBars(1);
        case "Cycle": return handleToggleCycle();
        case "Drop": return handleDrop(timestamp);
        case "Next track":
        case "Previous track": {
          const last = data.tracks32Mode && activePatternRef.current < 99 ? 31 : 15;
          const slot = Math.min(last, Math.max(0, selectedTrackSlotRef.current +
            (action === "Next track" ? 1 : -1)));
          selectedTrackSlotRef.current = slot;
          setPreferredTrackSlot(slot);
        }
      }
    };
    let queuedDoc = docRef.current;
    const queue = remotePolling ? remoteDisplayQueue(command => {
      if (docRef.current === queuedDoc && songFlagsRef.current?.midiRemoteControl &&
          !stepPortRef.current && !eventMidiRef.current) runRemote(command);
    }) : null;
    clearRemoteRef.current = queue?.clear ?? null;
    if (queue) document.addEventListener("visibilitychange", queue.clear);
    const detach = manager.setInputConsumer(msg => {
      const engine = engineRef.current;
      const status = msg.data[0];
      const entry = eventMidiRef.current;
      if (entry && status >= 0x80 && status < 0xf0 && !stepPortRef.current &&
          engine && !engine.isRecordingActive() && engine.getState() !== "playing") {
        // While learning, channel data belongs to the selected event. Keep
        // it off Key Remote and both Thru paths. Sync uses its own route.
        try {
          const routed = docRef.current?.thruProcessMidi(entry.pattern, entry.track, msg.port ?? 0, msg.data, 0);
          if (routed?.recordable) {
            for (const bytes of routed.transformed ?? [msg.data]) entry.send(bytes);
          }
        } catch {
          showNotice("Select a valid track for MIDI In.");
        }
        return true;
      }
      if (engine?.getSyncMode() === "mtc" && !msg.port &&
          (status === 0xf1 || (status === 0xf0 && msg.data.length === 10 &&
            msg.data[1] === 0x7f && msg.data[3] === 1 && msg.data[4] === 1))) {
        // Keep sync packets off both Thru paths and the recorded performance.
        if (!editor && !stepInputActiveRef.current && !tape.listeningToTape()) {
          const reading = docRef.current?.readMtc(msg.data, msg.timestamp);
          if (reading) void engine.onTimecode(reading, msg.timestamp);
        }
        return true;
      }
      if (engine?.receiveDeviceReply(msg.data, msg.port ?? 0, msg.timestamp)) return true;
      const flags = songFlagsRef.current;
      const doc = docRef.current;
      if (!engine || !doc || !flags || stepPortRef.current) return false;
      let command: RemoteCommand | undefined;
      let source: RemoteSource = "key";
      const consumed = keyRemote(doc, flags, msg, (action, from) => {
        command = action;
        source = from;
      });
      if (!editor && !stepInputActiveRef.current && engine.getSyncMode() === "tap" &&
          (msg.data[0] >> 4) === 9 && msg.data[2] > 0 && (!consumed || command === "Stop")) {
        handleTempoTap(msg, consumed);
      }
      if (command) {
        if (queue && !document.hidden) {
          if (doc !== queuedDoc) queue.clear();
          queuedDoc = doc;
          queue.press(command, source);
        } else runRemote(command, msg.timestamp);
      }
      return consumed;
    });
    const handleMidiIn = (...args: unknown[]) => {
      const msg = args[0] as import("@/lib/midi/midi-manager").MidiInputMessage;
      const engine = engineRef.current;
      const doc = docRef.current;
      if (!engine || !msg.data || msg.data.length === 0) return;

      const status = msg.data[0];

      const step = stepPortRef.current;
      if (step && doc) {
        // The step panel owns notes even in the event editor and the
        // piano roll. Apply the input filter regardless of raw Thru.
        if (status >= 0x80 && status < 0xf0) {
          try {
            const input = doc.thruProcessMidi(step.pattern, step.track, msg.port ?? 0, msg.data, engine.getArrangeTranspose());
            if (!manager.midiThruEnabled && !editor) {
              for (const out of input.thru) {
                if (engine.liveMessage(out.bytes, out.port)) stepMonitor.observe(out.port, out.bytes);
              }
            }
            if (input.recordable) {
              for (const bytes of input.transformed ?? [msg.data]) {
                if (bytes.length >= 3 && (bytes[0] >> 4) <= 9) step.send(bytes[0], bytes[1], bytes[2]);
              }
            }
          } catch {
            step.close();
            showNotice("Step Input stopped because its track is unavailable.");
          }
        }
        return;
      }
      if (editor) return;

      // 1. External MIDI Clock Slave (0xF8/0xFA/0xFB/0xFC) & Song Position Pointer (0xF2)
      if (
        status === 0xf8 ||
        status === 0xfa ||
        status === 0xfb ||
        status === 0xfc
      ) {
        if (!msg.port) engine.onExternalMidiRealtime(status, msg.timestamp);
        return;
      }
      if (status === 0xf2 && msg.data.length >= 3) {
        if (!msg.port) engine.onExternalMidiSpp((msg.data[2] << 7) | msg.data[1]);
        return;
      }

      // 2. A take owns its MIDI monitoring target, even after the
      // visible row or selection changes. Raw Thru has its own route.
      if (!stepInputActiveRef.current && engine.recordIncomingMidi(
        msg.data, msg.port ?? 0, msg.timestamp, !manager.midiThruEnabled,
      )) return;

      // 3. A single filter/Transform pass for the monitor and the
      // unarmed buffer. Raw Thru owns its own output, never replay it.
      const data = songRef.current;
      if (doc && data) {
        try {
          monitorPerformance(engine, doc, data, activePatternRef.current, selectedTrackSlotRef.current,
            msg.data, msg.port ?? 0, msg.timestamp, !manager.midiThruEnabled,
            listenForTake && !stepInputActiveRef.current, reportBuffer);
        } catch {
          // The target can disappear when a song is closed.
        }
      }
    };
    manager.on("midiMessage", handleMidiIn);
    return () => {
      manager.off("midiMessage", handleMidiIn);
      if (queue) {
        document.removeEventListener("visibilitychange", queue.clear);
        queue.clear();
      }
      clearRemoteRef.current = null;
      detach();
    };
  }, [refreshFromDocument, handleToggleCycle, handleCont, handleStart, handleStop, handleStepBars,
    handleTogglePunch, handleDrop, handleTempoTap, editor, tape, showNotice, stepMonitor, listenForTake, remotePolling, reportBuffer]);

  // ─── Pattern & Arrangement Actions ──────────────────────────────────

  const handlePatternChange = useCallback(
    (patternIndex: number) => {
      if (!song) return;
      const pattern = song.patterns.find((p) => p.index === patternIndex);
      if (!pattern) return;
      if (engineRef.current?.getArrangeMode()) {
        docRef.current?.patternMuteSource(currentArrangementIndex, selectedChain);
        docRef.current?.setArrangeMode(false);
        captureEdit();
      }
      engineRef.current?.setCurrentPattern(patternIndex);
    },
    [song, captureEdit, currentArrangementIndex, selectedChain],
  );

  const handleArrangementJump = useCallback((arrangementIndex: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!engine.getArrangeMode()) {
      setArrangeMode(true);
      docRef.current?.setArrangeMode(true);
      captureEdit();
      engine.setArrangeMode(true);
    }
    engine.jumpToArrangementEntry(arrangementIndex);
    cloudRef.current?.transport("seek");
  }, [captureEdit]);

  // One action updates the physical .ARR records in a single transaction,
  // even for simultaneous launches and repeated patterns on parallel chains.
  const editArrangement = useCallback((revision: string, writes?: ArrangementWrite[]) => {
    const doc = docRef.current;
    if (!doc) throw Error("The song has closed.");
    const mutes = writes?.length && writes.every(w => {
      if (w.copy || w.index == null || !w.entry) return false;
      const current = rawArrangement?.entries[w.index], value = w.entry;
      return rawArrangement?.revision === revision && current &&
        current.pattern === value.pattern && current.tick === value.tick && current.chain === value.chain &&
        current.name === value.name && current.transpose === value.transpose && current.upbeatTicks === value.upbeatTicks;
    });
    const indices = writes ? doc.applyArrangement(revision, writes) : [];
    if (!writes) doc.undoArrangement(revision);
    const next = doc.arrangementSnapshot();
    if (next.revision !== revision) refreshFromDocument(activePatternRef.current, true, mutes ? "mutes" : "music");
    return { next, indices };
  }, [rawArrangement, refreshFromDocument]);

  const editRows = useCallback((make: (entries: ArrangeEntryEdit[]) => ArrangementWrite[]) => {
    if (!rawArrangement) return;
    try {
      const writes = make(rawArrangement.entries);
      if (writes.length) editArrangement(rawArrangement.revision, writes);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [rawArrangement, editArrangement]);

  const handleUpdateRowParams = useCallback((index: number, patch: Partial<ArrangeEntryEdit>) => {
    editRows(entries => {
      const e = entries[index];
      if (!e) return [];
      const entry = patch.upbeatTicks === undefined ? { ...e, ...patch } : changePickup(e, patch.upbeatTicks);
      return [{ index, entry }];
    });
  }, [editRows]);

  const handleUpdateRowMuteMask = useCallback((index: number, muteMask: number) =>
    handleUpdateRowParams(index, { muteMask }), [handleUpdateRowParams]);

  const handleUpdateRowMuteMaskHi = useCallback((index: number, muteMaskHi: number) =>
    handleUpdateRowParams(index, { muteMaskHi }), [handleUpdateRowParams]);

  const handleDuplicateRow = useCallback((rowIndex: number) => {
    const row = songRef.current?.arrangement[rowIndex];
    if (row) editRows(entries => insertRow(entries, row.tickPosition + row.lengthTicks, row.lengthTicks, row.tickPosition));
  }, [editRows]);

  const handleInsertRow = useCallback((after: number) => {
    const song = songRef.current;
    if (!song) return;
    const row = song.arrangement[after];
    const tick = row ? row.tickPosition + row.lengthTicks : 0;
    const pattern = activePatternRef.current || 1;
    const name = song.patterns.find(p => p.index === pattern)?.name || `Pat ${pattern}`;
    editRows(entries => insertRow(entries, tick, row?.lengthTicks || song.ticksPerMeasure || 768, {
      tick, pattern, name: name.slice(0, 9), chain: 0, transpose: 0, muteMask: 0, upbeatTicks: 0,
    }));
  }, [editRows]);

  const handleDeleteRow = useCallback((rowIndex: number) => {
    const row = songRef.current?.arrangement[rowIndex];
    if (row) editRows(entries => removeRow(entries, row));
  }, [editRows]);

  const handleReorderRow = useCallback((from: number, to: number) => {
    const a = songRef.current?.arrangement[from], b = songRef.current?.arrangement[to];
    if (a && b) editRows(entries => swapRows(entries, a.tickPosition, b.tickPosition));
  }, [editRows]);

  // ─── Track Operations ───────────────────────────────────────────────

  const slotOf = useCallback(
    (index: number): number | null => song?.tracks[index]?.slot ?? null,
    [song],
  );

  // Both the workstation and the piano roll control the same file slots.
  const toggleMix = useCallback((slot: number, kind: "mute" | "solo") => {
    const engine = engineRef.current;
    if (!engine) return;
    if (kind === "mute") engine.toggleMute(slot);
    else engine.toggleSolo(slot);
    const update = kind === "mute" ? setMutedSlots : setSoloedSlots;
    update(prev => {
      const next = new Set(prev);
      if (!next.delete(slot)) next.add(slot);
      return next;
    });
  }, []);

  const handleToggleMute = useCallback((index: number) => {
    const slot = slotOf(index);
    if (slot !== null) toggleMix(slot, "mute");
  }, [slotOf, toggleMix]);

  const handleToggleSolo = useCallback((index: number) => {
    const slot = slotOf(index);
    if (slot !== null) toggleMix(slot, "solo");
  }, [slotOf, toggleMix]);

  const mutedTracks = useMemo(
    () =>
      new Set(
        (song?.tracks ?? []).flatMap((t, i) =>
          mutedSlots.has(t.slot) ? [i] : [],
        ),
      ),
    [song, mutedSlots],
  );
  const soloedTracks = useMemo(
    () =>
      new Set(
        (song?.tracks ?? []).flatMap((t, i) =>
          soloedSlots.has(t.slot) ? [i] : [],
        ),
      ),
    [song, soloedSlots],
  );

  const handleCreateTrackAtSlot = useCallback(
    (slotIndex: number) => {
      const doc = docRef.current;
      if (!doc) return;
      const target = trackInputTarget(songRef.current, activePatternRef.current, slotIndex);
      if (!target) return;
      editDocument((d) => {
        if (d.createTrack(target.pattern, target.track)) {
          setPreferredTrackSlot(slotIndex);
          showNotice(`Created Track ${slotIndex + 1}`);
        }
      });
    },
    [editDocument, showNotice],
  );

  const handleDropTrackSlot = useCallback(
    (srcSlot: number, dstSlot: number, action: TrackDropAction) => {
      const s = resolveTrackTarget(activePatternRef.current, srcSlot);
      const d = resolveTrackTarget(activePatternRef.current, dstSlot);
      editDocument((doc) => {
        if (action === "swap") {
          doc.swapTracks(s.pattern, s.track, d.pattern, d.track);
          showNotice(`Swapped Track ${srcSlot + 1} ⇄ Track ${dstSlot + 1}`);
        } else if (action === "merge") {
          doc.mergeTracks(s.pattern, s.track, d.pattern, d.track);
          showNotice(`Merged Track ${srcSlot + 1} → Track ${dstSlot + 1}`);
        } else if (action === "copy") {
          doc.copyTrack321(s.pattern, s.track, d.pattern, d.track, 1);
          showNotice(`Copied Track ${srcSlot + 1} → Track ${dstSlot + 1}`);
        } else if (action === "move") {
          if (doc.copyTrack321(s.pattern, s.track, d.pattern, d.track, 0)) {
            doc.deleteTrackWithUndo(s.pattern, s.track);
            showNotice(`Moved Track ${srcSlot + 1} → Track ${dstSlot + 1}`);
          }
        }
      });
    },
    [editDocument, showNotice],
  );

  const handleTrackContextMenu = useCallback(
    (trackIndex: number, x: number, y: number) => {
      setContextMenu({ x, y, trackIndex });
    },
    [],
  );

  const handleOpenEditor = useCallback((index: number) => {
    const engine = engineRef.current;
    const track = song?.tracks[index];
    if (!engine || !song || !track) return;
    if (engine.isRecordingActive()) {
      showNotice("Finish recording before editing the track.");
      return;
    }
    if (track.recovered) return offerRecovery(track);
    const target = pianoRollTarget(
      song, track, engine.isUsingArrangement() ? currentArrangementIndex : -1,
      engine.getPatternLengthOverride(),
    );
    const doc = docRef.current;
    if (!target || !doc) return;
    let roll;
    try {
      roll = doc.pianoRoll(target.filePattern, target.fileTrack);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Could not open this track.");
      return;
    }
    setContextMenu(null);
    setPreferredTrackSlot(track.trackIndex);
    setEditorLoopEnabled(false);
    setEditorLoopStart(-1);
    setEditorLoopEnd(-1);
    setEditorError("");
    stepPortRef.current?.close();
    engine.beginEditor(target.length);
    setEditor({
      ...target, roll,
      track: { ...target.track, loopTicks: roll.loopFileTicks / roll.fileTickScale },
    });
  }, [song, currentArrangementIndex, showNotice, offerRecovery]);

  const handleCloseEditor = useCallback(() => {
    previewRequest.current++;
    engineRef.current?.endEditor();
    setEditor(null);
  }, []);

  const handleSaveEditor = useCallback((notes: RollNote[]) => {
    const doc = docRef.current;
    if (!doc || !editor) return;
    try {
      const { filePattern, fileTrack, track } = editor;
      const target = trackInputTarget(songRef.current, editor.pattern, track.trackIndex);
      if (target?.source?.slot !== track.slot) throw Error("The original track is no longer available.");
      const result = doc.applyPianoRoll(filePattern, fileTrack, editor.roll, notes);
      if (result.changed || result.inserted || result.deleted) {
        refreshFromDocument(activePatternRef.current);
      }
      handleCloseEditor();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "Could not save track");
    }
  }, [editor, handleCloseEditor, refreshFromDocument]);

  const playEditor = useCallback(async (draft?: RollNote[]) => {
    const engine = engineRef.current;
    const doc = docRef.current;
    if (!engine || !doc || !editor) return;
    const request = ++previewRequest.current;
    setEditorError("");
    try {
      // Audition edits through Rust, including the original event filters,
      // loop marker, channel routing, delay and arrangement transposition.
      if (draft) {
        const copy = await openSonDocument(doc.toBytes().slice().buffer);
        try {
          if (request !== previewRequest.current || doc !== docRef.current) return;
          copy.applyPianoRoll(editor.filePattern, editor.fileTrack, editor.roll, draft);
          engine.prepareEditorPlayback(editor.rowIndex < 0
            ? copy.patternTracks(editor.pattern)
            : copy.rowTracks(editor.rowIndex));
        } finally {
          copy.close();
        }
      } else {
        engine.prepareEditorPlayback();
      }
      const {start, end} = engine.getLoopRegion();
      const tick = engine.getCurrentTick();
      if (start >= 0 && (tick < start || tick >= end)) engine.seekTo(start);
      else if (tick >= editor.length) engine.seekTo(0);
      await engine.play();
    } catch (err) {
      if (request === previewRequest.current) {
        setEditorError(err instanceof Error ? err.message : "Could not preview this track.");
      }
    }
  }, [editor]);

  const updateEditorLoop = useCallback((enabled: boolean, start: number, end: number) => {
    if (!editor) return;
    setEditorLoopEnabled(enabled);
    setEditorLoopStart(start);
    setEditorLoopEnd(end);
    engineRef.current?.setLoopRegion(
      enabled ? Math.max(0, start) : -1,
      enabled ? (end > 0 ? Math.min(end, editor.length) : editor.length) : -1,
    );
  }, [editor]);

  const activePreviewsRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const handlePreviewNote = useCallback(
    (note: number, velocity: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      const synth = engine.getSynth();
      engine.initSynth().then(() => {
        const channel =
          editor?.track.channel ?? song?.tracks[selectedTrackIndex]?.channel ?? 0;
        const key = channel * 128 + note;
        const existingTimer = activePreviewsRef.current.get(key);
        if (existingTimer) {
          clearTimeout(existingTimer);
          synth.noteOff(channel, note);
        }
        synth.noteOn(channel, note, velocity);
        const timer = setTimeout(() => {
          synth.noteOff(channel, note);
          activePreviewsRef.current.delete(key);
        }, 250);
        activePreviewsRef.current.set(key, timer);
      });
    },
    [song, editor, selectedTrackIndex],
  );

  // Wire MIDI input to piano roll note preview
  useEffect(() => {
    if (editor === null) return;
    const manager = getMidiManager();
    const handleMidiInput = (...args: unknown[]) => {
      const msg = args[0] as import("@/lib/midi/midi-manager").MidiInputMessage;
      if (
        msg.type === "note_on" &&
        msg.note !== undefined &&
        msg.velocity !== undefined &&
        msg.velocity > 0
      ) {
        handlePreviewNote(msg.note, msg.velocity);
      }
    };
    manager.on("midiMessage", handleMidiInput);
    return () => {
      manager.off("midiMessage", handleMidiInput);
    };
  }, [editor, handlePreviewNote]);

  const handleExportTrackMidi = useCallback(
    (trackIndex: number) => {
      const doc = docRef.current;
      const track = song?.tracks[trackIndex];
      if (!song || !doc || !track) return;
      const trackLabel = track.name || `Track ${trackIndex + 1}`;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      const midiData = doc.exportTrackMidi(
        target.pattern,
        target.track,
        songName || "",
      );
      if (midiData.length === 0) {
        setError("This track plays nothing, so there is nothing to export");
        return;
      }
      const filename = `${(songName || "export").replace(/\s+/g, "_")}_${trackLabel.replace(/\s+/g, "_")}.mid`;
      downloadMidi(midiData, filename);
    },
    [song, songName, activePatternIndex],
  );

  const handleSaveSeq = useCallback(
    (trackIndex?: number) => {
      const doc = docRef.current;
      const tracks = songRef.current?.tracks;
      const track = trackIndex === undefined
        ? tracks?.find((t) => t.trackIndex === selectedTrackSlotRef.current)
        : tracks?.[trackIndex];
      if (!doc || !track) return;
      const target = resolveTrackTarget(activePatternRef.current, track.trackIndex);
      const bytes = doc.saveSeq(target.pattern, target.track);
      const label = (track.name || `T${track.trackIndex + 1}`).replace(
        /\s+/g,
        "_",
      );
      triggerDownload(bytes, `${label}.SEQ`);
    },
    [],
  );

  const handleUpgradeSon = useCallback(() => {
    if (
      docRef.current?.upgradeResetsChannelNames() &&
      !window.confirm(
        "Upgrading this older song to 3.21 resets the instrument names on MIDI ports B, C and D to * ExPort. Continue?",
      )
    ) return;
    editDocument((doc) => {
      const report = doc.upgradeTo321();
      showNotice(
        report.changed
          ? `Upgraded to 3.21 (${report.steps.join(", ")})`
          : "Song is already in Notator SL 3.21 format",
      );
    });
  }, [editDocument, showNotice]);

  const handleCopyTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      setTrackClipboard(
        doc.copyTrackToClipboard(target.pattern, target.track),
      );
      showNotice(`Copied Track ${track.trackIndex + 1} to clipboard`);
    },
    [song, activePatternIndex, showNotice],
  );

  const handlePasteTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!track || !trackClipboard) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      editDocument((doc) => {
        doc.pasteTrack(target.pattern, target.track);
      });
    },
    [song, trackClipboard, activePatternIndex, editDocument],
  );

  const handleDeleteTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!song || !track) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      editDocument((doc) => {
        doc.deleteTrackWithUndo(target.pattern, target.track);
      });
      showNotice(`Deleted Track ${track.trackIndex + 1} (UNDO available)`);
      if (trackIndex === selectedTrackIndex) setPreferredTrackSlot(null);
    },
    [song, selectedTrackIndex, activePatternIndex, editDocument, showNotice],
  );

  const handleCutTrack = useCallback(
    (trackIndex: number) => {
      handleCopyTrack(trackIndex);
      handleDeleteTrack(trackIndex);
    },
    [handleCopyTrack, handleDeleteTrack],
  );

  const handleDuplicateTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      editDocument((doc) => {
        const copy = doc.copyTrackToPattern(
          target.pattern,
          target.track,
          target.pattern,
        );
        if (copy < 0)
          setError(`Pattern ${target.pattern} has no free track`);
      });
    },
    [song, activePatternIndex, editDocument],
  );

  const handleParamsChange = useCallback(
    (trackIndex: number, params: TrackParams) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      editDocument((doc) =>
        doc.setTrackParams(target.pattern, target.track, params),
      );
    },
    [song, activePatternIndex, editDocument],
  );

  const handleLoopChange = useCallback(
    (trackIndex: number, beats: number) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      editDocument((doc) => {
        doc.setTrackLoop(target.pattern, target.track, beats);
      });
    },
    [song, activePatternIndex, editDocument],
  );

  // A note edit can move the last audible interrupt and change both
  // the loop edge and the computed length of an otherwise open row.
  const updateEventSnapshot = useCallback((snapshot: EventSnapshot, data?: SongData, opened?: number) => {
    const engine = engineRef.current;
    if (!eventList || !engine) return;
    const previous = eventList.timeline;
    const timeline = data ? eventTimeline(
      { ...data, activePatternIndex: eventList.displayedPattern }, eventList.pinned, snapshot,
      engine.isUsingArrangement(), opened ?? previous.opened / previous.scale, row => engine.eventDuration(row),
    ) : { ...previous, edge: snapshot.timing.edge, loop: snapshot.loopFileTicks };
    setEventList({ ...eventList, snapshot, timeline: eventChain(timeline, previous.chain ?? -1) });
  }, [eventList]);

  const editEvents = useCallback(
    (edit: EventEdit) => {
      const doc = docRef.current;
      if (!doc || !eventList) throw new Error("This track has closed.");
      const { pattern, track, snapshot: before } = eventList;
      stepPortRef.current?.close();
      const change = edit.kind === "comment" ? () => "notation" as const : watchTrackEdit(doc, pattern, track);
      const index = doc.applyEventEdit(pattern, track, before, edit);
      const snapshot = doc.eventSnapshot(pattern, track);
      if (snapshot.revision !== before.revision) {
        updateEventSnapshot(snapshot, refreshFromDocument(activePatternRef.current, true, change()));
      }
      return { snapshot, index };
    },
    [eventList, refreshFromDocument, updateEventSnapshot],
  );

  const reloadEvents = useCallback((data?: SongData) => {
    const doc = docRef.current;
    if (!doc || !eventList) return;
    try {
      updateEventSnapshot(doc.eventSnapshot(eventList.pattern, eventList.track), data);
    } catch {
      setEventList(null);
      showNotice("The event source is no longer available.");
    }
  }, [eventList, showNotice, updateEventSnapshot]);

  const handleRenameTrack = useCallback(
    (trackIndex: number, newName: string) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      doc.renameTrack(target.pattern, target.track, newName);
      refreshFromDocument(activePatternIndex, true, "notation");
    },
    [song, activePatternIndex, refreshFromDocument],
  );

  const handleRenamePatternInline = useCallback(
    (patternIndex: number, name: string) => {
      editDocument((doc) => {
        if (!doc.renamePattern(patternIndex, name.slice(0, 8))) {
          setError("This song has no setup block to hold pattern names");
        }
      });
    },
    [editDocument],
  );

  const handleMoveToPattern = useCallback(
    (trackIndex: number, targetPatternIndex: number) => {
      if (!song) return;
      const track = song.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      const target = resolveTrackTarget(activePatternIndex, track.trackIndex);
      const moved = doc.moveTrackToPattern(
        target.pattern,
        target.track,
        targetPatternIndex,
      );
      if (moved < 0) {
        setError(`Pattern ${targetPatternIndex} has no free track`);
        return;
      }
      refreshFromDocument(activePatternIndex);
      if (trackIndex === selectedTrackIndex) setPreferredTrackSlot(null);
    },
    [song, activePatternIndex, selectedTrackIndex, refreshFromDocument],
  );

  // Unified track function runner (Functions + Quantize + Context Menu)
  const runTrackFunction = useCallback(
    (kind: TrackFunction, overrideTrackIdx?: number) => {
      if (
        kind === "cut-and-move-pattern" ||
        kind === "insert-and-move-pattern"
      ) {
        editDocument((doc) => {
          doc.trackFunction(activePatternRef.current, 0, kind);
        });
        return;
      }
      const tracks = songRef.current?.tracks;
      const track = overrideTrackIdx === undefined
        ? tracks?.find((t) => t.trackIndex === selectedTrackSlotRef.current)
        : tracks?.[overrideTrackIdx];
      if (!track) {
        setError("Select a track first");
        return;
      }
      const target = resolveTrackTarget(
        activePatternRef.current,
        track.trackIndex,
      );
      const pattern = target.pattern;
      const slot = target.track;
      const displayTrackNum = track.trackIndex + 1;

      if (kind === "normalize") {
        openProcess("normalize", overrideTrackIdx);
        return;
      }
      if (kind === "extract-one-line") {
        editDocument((doc) => {
          const dst = doc.extractOneLine(pattern, slot, false);
          showNotice(
            dst >= 0
              ? `Extracted voice line into slot ${dst}`
              : "No polyphonic voice line to extract",
          );
        });
        return;
      }
      if (kind === "extract-all-lines") {
        editDocument((doc) => {
          const slots = doc.extractAllLines(pattern, slot, false);
          showNotice(`Extracted ${slots.length} voice line(s)`);
        });
        return;
      }
      if (kind === "lines-to-channels") {
        editDocument((doc) => {
          if (doc.linesToChannels(pattern, slot, false)) {
            showNotice(`Assigned polyphonic lines to channels on Track ${displayTrackNum}`);
          }
        });
        return;
      }

      const simple = [
        "double-speed",
        "half-speed",
        "force-legato",
        "cut-inside-locators",
        "cut-outside-locators",
        "reverse-inside-locators",
        "mixdown",
        "check-duplicated",
      ];
      if (simple.includes(kind)) {
        editDocument((doc) => {
          doc.trackFunction(pattern, slot, kind);
        });
        return;
      }
      if (kind === "delete-short-notes") {
        setPromptRequest({
          title: "Delete Short Notes",
          message:
            "Remove notes shorter than this duration in ticks (192 = quarter note, 48 = sixteenth).",
          fields: [
            {
              key: "ticks",
              label: "Minimum Length (ticks)",
              type: "number",
              defaultValue: "12",
              min: 1,
              max: 7680,
            },
          ],
          confirmLabel: "Delete Notes",
          onConfirm: ({ ticks }) => {
            const val = Number(ticks);
            if (!Number.isFinite(val) || val < 1) return;
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, Math.round(val));
            });
          },
        });
        return;
      }
      if (kind === "delete-keep-events" || kind === "transform") {
        openProcess(kind, overrideTrackIdx);
        return;
      }
      if (kind === "extract-channel") {
        setPromptRequest({
          title: "Extract One MIDI Channel",
          message:
            "Move all events on a MIDI channel into an empty track slot in this pattern.",
          fields: [
            {
              key: "ch",
              label: "MIDI Channel (1–16)",
              type: "number",
              defaultValue: "1",
              min: 1,
              max: 16,
            },
            {
              key: "dst",
              label: "Destination Empty Track (1–16)",
              type: "number",
              defaultValue: "16",
              min: 1,
              max: 16,
            },
          ],
          confirmLabel: "Extract",
          onConfirm: ({ ch: chStr, dst: dstStr }) => {
            const ch = Number(chStr);
            const dst = Number(dstStr);
            if (
              !Number.isInteger(ch) ||
              ch < 1 ||
              ch > 16 ||
              !Number.isInteger(dst) ||
              dst < 1 ||
              dst > 16
            )
              return;
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, ((dst - 1) << 8) | ch);
            });
          },
        });
        return;
      }
      if (kind === "demix-channels") {
        setPromptRequest({
          title: "Demix All MIDI Channels",
          message:
            "Channel n moves to Track n of this pattern.\nHow should occupied track slots be handled?",
          confirmLabel: "Skip Occupied",
          secondaryLabel: "Stop on Occupied",
          onConfirm: () => {
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, 1);
            });
          },
          onSecondary: () => {
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, 0);
            });
          },
        });
        return;
      }
      if (kind === "overlap-correction") {
        setPromptRequest({
          title: "Overlap Correction",
          message:
            "What should happen to notes that start at the exact same tick as the previous note of the same pitch?",
          confirmLabel: "Delete Duplicates",
          secondaryLabel: "Keep Both",
          onConfirm: () => {
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, 1);
            });
          },
          onSecondary: () => {
            editDocument((doc) => {
              doc.trackFunction(pattern, slot, kind, 0);
            });
          },
        });
        return;
      }
      const ops = [
        "length-quantize",
        "length-quantize-min",
        "length-min",
        "length-max",
        "length-fixed",
        "length-add",
        "length-subtract",
      ];
      if (kind === "humanize") {
        setGrooveDesignDialog({ tab: "quantize", pattern, track: slot, mode: 6 });
        return;
      }
      setPromptRequest({
        title: "Adjust Note Length",
        message: "Duration in view ticks (192 = quarter note, 96 = eighth, 48 = sixteenth).",
        fields: [
          {
            key: "ticks",
            label: "Length (ticks)",
            type: "number",
            defaultValue: "48",
            min: 1,
            max: 7680,
          },
        ],
        confirmLabel: "Apply",
        onConfirm: ({ ticks: ticksStr }) => {
          const ticks = Number(ticksStr);
          if (!Number.isFinite(ticks) || ticks < 1) return;
          editDocument((doc) => {
            doc.lengthTrack(pattern, slot, ops.indexOf(kind), Math.round(ticks));
          });
        },
      });
    },
    [editDocument, openProcess, showNotice],
  );

  const openArrangeCopy = useCallback(() => setCopyDialog("arr2pat"), []);
  const closeSong = useCallback(() => {
    setGrooveDesignDialog(null);
    setTakeDialog(null);
    setProcessDialog(null);
    loadId.current++;
    setShowSongPicker(false);
    attachDrive();
    setCommunitySource(false);
    setShowPublish(false);
    setLoadingFile(false);
    if (window.location.search) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    engineRef.current?.unloadSong();
    heldQwertyNotesRef.current.clear();
    setRecordArmed(false);
    setPunchActive(false);
    setRecordingActive(false);
    stepPortRef.current?.close();
    transportRef.current = null;
    setChannelMap(null);
    setChannelMapDialog(null);
    previewRequest.current++;
    setEditor(null);
    docRef.current?.close();
    docRef.current = null;
    setSong(null);
    setSongBuffer(null);
    setSongName("");
    setDirty(false);
    setError(null);
    setStatusNotice(null);
  }, [attachDrive]);

  useEffect(() => {
    if (cloud && !checkingLogin && cloud.token !== getToken()) {
      // Do not retain a signed-out user's private drive in a new session.
      closeSong();
    }
  }, [checkingLogin, cloud, user, closeSong]);
  const confirmReplace = useCallback((action: () => void) => {
    if (!dirty && !recordingActive) return action();
    setPromptRequest({
      title: "Discard unsaved changes?",
      message: "You’ll lose unsaved edits and any recording in progress.",
      danger: true,
      confirmLabel: "Discard changes",
      onConfirm: action,
    });
  }, [dirty, recordingActive]);
  const requestClose = useCallback(() => confirmReplace(closeSong), [confirmReplace, closeSong]);

  useEffect(() => {
    if (!dirty && !recordingActive) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    // Next.js navigates between pages without firing beforeunload.
    const warnLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link || link.hasAttribute("download") || link.getAttribute("target") === "_blank" ||
          event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!window.confirm("Leave this song and discard unsaved changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", warnLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", warnLink, true);
    };
  }, [dirty, recordingActive]);

  // Keep source channels intact for track editing. The same applied kit
  // choices drive the grid, automatic score staff and preview synth.
  const displayTracks = useMemo(() => {
    const tracks = song?.tracks ?? [];
    return channelMap ? tracks.map(track => ({
      ...track, isDrum: localVoice(channelMap, track.channel, track.params?.port ?? 0)?.drum
        ?? channelMap.drums.has(sourceIndex(track.channel, track.params?.port ?? 0, channelMap.config.programs.length)),
    })) : tracks;
  }, [song?.tracks, channelMap]);
  const soundLabels = useMemo(() => {
    if (!song) return [];
    return Array.from({ length: 6 }, (_, port) =>
      Array.from({ length: 16 }, (_, ch) => {
        const local = channelMap && localVoice(channelMap, ch, port);
        if (local) return local.name;
        const config = channelMap?.config ?? song.channelConfig;
        const source = sourceIndex(ch, port, config.programs.length);
        const drum = channelMap ? channelMap.drums.has(source) : ch === GM_KIT;
        const name = portInstrument(song, port, ch);
        if (name && !channelMap?.overrides.has(source)) return name;
        if (drum) return "Standard Kit";
        return getInstrumentName(config.programs[source]);
      }));
  }, [song, channelMap]);

  function openEventTools(tab: "rmg" | "hyper") {
    if (!eventList) return;
    setRmgHyperDialog({
      tab, timeline: eventList.timeline,
      displayedPattern: eventList.displayedPattern,
      displayedTrack: eventList.pinned.trackIndex,
      pattern: eventList.pattern, track: eventList.track,
      cursor: (eventSourceTick(eventList.timeline, display.snapshot().song) ?? 0) / eventList.snapshot.fileTickScale,
    });
    setEventList(null);
  }

  const keyboardContext = {
    slot: eventList?.pinned.trackIndex ?? selectedTrackSlot,
    tracks: song?.tracks32Mode && activePatternIndex < 99 ? 32 : 16,
  };
  function navigate(slot: number) {
    selectedTrackSlotRef.current = slot;
    setPreferredTrackSlot(slot);
  }
  function requestName(patternName: boolean) {
    const pattern = activePatternRef.current;
    const slot = selectedTrackSlotRef.current;
    const data = songRef.current;
    const target = trackInputTarget(data, pattern, slot);
    if (!data || !target) return;
    if (!patternName && target.source?.recovered) return offerRecovery(target.source);
    const title = patternName ? "Name pattern " + pattern : "Name track " + (slot + 1);
    const original = patternName ? data.patterns.find(p => p.index === pattern)?.name : target.source?.name;
    setPromptRequest({
      title, message: !patternName && !target.source ? "Saving creates an empty track." : "Up to eight characters.",
      fields: [{ key: "name", label: "Name", type: "text", maxLength: 8, defaultValue: original ?? "" }],
      confirmLabel: "Save name",
      onConfirm: ({name}) => {
        if (name.trimEnd() === original) return;
        try {
          docRef.current?.nameParts([patternName ? {pattern, name}
            : {pattern: target.pattern, track: target.track, name}]);
          refreshFromDocument(activePatternRef.current, true, "notation");
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "Unable to save this name.");
        }
      },
    });
  }

  function runKeys(plan: MacroPlan) {
    const data = songRef.current;
    const pattern = activePatternRef.current;
    if (!data || !docRef.current) return;
    // From Events, the original track may already be off the screen. Use
    // its pinned timeline for E M and J, just as the Hyper button does.
    if (eventList && plan.slot === eventList.pinned.trackIndex &&
        !plan.changes.length && !plan.solo.length && !plan.cycle &&
        (plan.open === "rmg" || plan.open === "hyper")) {
      return openEventTools(plan.open);
    }
    if (eventList && eventList.displayedPattern !== pattern) {
      return showNotice("Return to the original pattern before running this shortcut.");
    }
    const target = trackInputTarget(data, pattern, plan.slot);
    if (!target) return showNotice("The destination track is unavailable.");
    if (plan.open && plan.open !== "rmg" && !target.source)
      return showNotice("Select a nonempty track to open this window.");
    if (plan.open && target.source?.recovered)
      return showNotice("Recover this track before opening its editor.");
    const solo = plan.solo.map(slot => trackInputTarget(data, pattern, slot)?.source?.slot);
    if (solo.includes(undefined)) return showNotice("Solo needs a recorded track.");
    const index = data.tracks.findIndex(t => t.trackIndex === plan.slot);
    if (plan.open && index < 0 && plan.open !== "rmg")
      return showNotice("This track is no longer available.");
    if (plan.changes.length) {
      const names = [];
      for (const change of plan.changes) {
        const item = trackInputTarget(data, pattern, change.slot);
        if (!item || (!change.pattern && item.source?.recovered))
          return showNotice("One of the tracks cannot be named.");
        names.push(change.pattern ? {pattern, name:change.name} :
          {pattern:item.pattern, track:item.track, name:change.name});
      }
      try {
        docRef.current.nameParts(names);
        refreshFromDocument(pattern, true, "notation");
        showNotice(names.length === 1 ? "Named “" + names[0].name + "”." : "Saved " + names.length + " names.");
      } catch (error) {
        showNotice(error instanceof Error ? error.message : "Unable to apply the names.");
        return;
      }
    }
    if (eventList) setEventList(null);
    navigate(plan.slot);
    for (const slot of solo) if (slot !== undefined) toggleMix(slot, "solo");
    if (plan.cycle) handleToggleCycle();
    if (plan.open === "rmg" || plan.open === "hyper") openRmg(plan.open);
    else if (plan.open === "events" || plan.open === "matrix") handleOpenEventList(index, plan.open === "matrix");
    else if (plan.open === "normalize") openProcess("normalize", index);
  }
  // Use the same launch as the Arrange mute strip, even if another
  // chain started on this row and our pattern began earlier.
  const memoryRow = song?.arrangement[currentArrangementIndex];
  const memoryIndex = launchIndex(rawArrangement?.entries ?? [], memoryRow, selectedChain);
  const memoryEntry = rawArrangement?.entries[memoryIndex];
  const memoryChain = memoryRow?.chains?.find(c => c.chain === memoryEntry?.chain);
  const monitorEntry = tracking && memoryChain && memoryEntry
    ? { ...memoryEntry, muteMask: memoryChain.muteMask }
    : memoryEntry;
  const locatorBlock = clockState === "locked" || clockState === "waiting"
    ? "Switch to the internal clock to jump to a saved range." : undefined;
  function applyMemory({ bank, key, store }: MemoryCommand) {
    const d = docRef.current, engine = engineRef.current;
    if (!d || !engine || !song) throw Error("Open a song first.");
    if (store && tracking) throw Error("Finish recording before storing memories.");
    if (bank === "locators") {
      if (tracking) throw Error("Finish recording before changing locators.");
      if (!store && locatorBlock) throw Error(locatorBlock);
      const { left, right } = d.locatorMemory(key, store);
      if (store) {
        setMemories(d.performanceMemories());
        captureEdit();
        return "Stored both locators in F" + key + ".";
      }
      const transport = { ...song.transport, leftLocator: left, rightLocator: right };
      transportRef.current = transport;
      setSong(prior => prior ? { ...prior, transport } : prior);
      setLeftLocator(left);
      setRightLocator(right);
      engine.setLocators(left, right, true);
      cloudRef.current?.transport("seek");
      if (song.transport.leftLocator !== left || song.transport.rightLocator !== right) captureEdit();
      return "Recalled F" + key + " and jumped to the left locator.";
    }

    if (!rawArrangement || !memoryEntry) throw Error("Select a pattern on the Arrange track first.");
    const name = "Alt+F" + key;
    const { revision } = rawArrangement;
    if (tracking) {
      if (!recordingActive || recordMode === "tempo") throw Error("Start a MIDI take or finish recording first.");
      const mask = engine.recordGroupRecall(key, memoryIndex, revision);
      // Read only the monitor. The recording backend owns the single
      // persistent edit when the player commits the take.
      const data = d.playerSong();
      const next = { ...song, arrangement: data.arrangement, tempoMap: data.tempoMap };
      setSong(next);
      engine.refreshSong(next, "mutes");
      return mask ? "Recorded changes from " + name + "." : "No changes on tracks 1–15.";
    }
    const changed = d.muteGroup(key, store, memoryIndex, revision);
    if (changed && store) {
      setMemories(d.performanceMemories());
      captureEdit();
    } else if (changed) {
      refreshFromDocument(activePatternRef.current, true, "mutes");
    }
    return (store ? "Stored " : "Recalled ") + name + " · Pattern " + memoryEntry.pattern + ".";
  }
  function inspectPattern(index: number | null) {
    if (index === null) { handleStart(); return; }
    const d = docRef.current, engine = engineRef.current;
    if (!song || !d || !engine) return;
    let data = song;
    if (d.inspectPattern(index) || !song.patterns[index]) {
      data = { ...song, patterns: d.playerSong().patterns };
      engine.refreshSong(data, "notation");
      setSong(data);
    }
    if (!engine.getArrangeMode()) {
      if (index !== activePatternIndex) engine.setCurrentPattern(index);
      return;
    }
    // PATTERN can be inspected independently of the playing Arrange row.
    // A new launch will resume following the actual arrangement.
    setContextMenu(null);
    setActivePatternIndex(index);
    setSong({
      ...data, activePatternIndex: index, totalTicks: patternTicks(data, index),
      tracks: buildPatternTracksView(data, index, !!data.tracks32Mode),
    });
    display.clear();
  }
  const selectMuteChain = useCallback((chain: number) => {
    setSelectedChain(chain);
    if (!arrangeMode && songRef.current) {
      docRef.current?.patternMuteSource(currentArrangementIndex, chain);
      engineRef.current?.refreshSong(songRef.current, "mutes");
    }
  }, [arrangeMode, currentArrangementIndex]);
  const keyCommands = useKeyCommands({
    doc: () => docRef.current,
    arrange: clockState === "locked" || clockState === "waiting" ? undefined : handleToggleArrangeMode,
    main: !editing && !!song && !showMidiSettings && !showLogin,
    liveGroups: !modalEditing && recordingActive && !!song && !showMidiSettings && !showLogin,
    memory: command => {
      try { showNotice(applyMemory(command)); }
      catch (err) { showNotice(err instanceof Error ? err.message : String(err)); }
    },
    playingBuffer: listenForTake && playbackState === "playing",
    pattern: inspectPattern,
    context: keyboardContext, run: runKeys, rename: requestName,
    select: navigate, open: setKeyWindow, toggle: solo => {
      if (!solo) handleToggleCycle();
      else if (selectedTrackIndex >= 0) handleToggleSolo(selectedTrackIndex);
    },
  });

  // Selected track summary
  const selectedTrack: Track | null = song?.tracks[selectedTrackIndex] ?? null;
  const selectedDestination = channelMap && selectedTrack
    ? channelMap.config.channels[sourceIndex(selectedTrack.channel, selectedTrack.params.port ?? 0, channelMap.config.channels.length)]
    : undefined;
  const selectedTrackTarget = trackInputTarget(
    song,
    activePatternIndex,
    selectedTrackSlot,
  );

  // Batch `.SON` Staff Style + SUP16.RSC Single-Note Attributes & PrintPageLayout for the SVG Score Engraver
  const { trackMetaBySlot, printLayout, printerDriver, scoreGraphics, scoreTypography, scoreMeaning } = useMemo(() => {
    const doc = docRef.current;
    const map: Record<number, TrackScoreMetadata> = {};
    let layout: PrintPageLayout | null = null;
    let printerDriver: Uint8Array | undefined;
    if (doc && song) {
      for (const tr of song.tracks) {
        const tgt = resolveTrackTarget(activePatternIndex, tr.trackIndex);
        try {
          map[tr.trackIndex] = doc.trackScoreMetadata(tgt.pattern, tgt.track);
        } catch {
          // Non-fatal
        }
      }
      try {
        layout = doc.printPageLayout();
      } catch {
        layout = null;
      }
      // Freeze the same .PRT as the preview. A later song edit or cloud
      // revision must never reinterpret a job for an already open sheet.
      if (layout?.pagePrinter?.canCompare) {
        try { printerDriver = doc.savePrt(); }
        catch { /* Keep the printable grid for a nonstandard slot. */ }
      }
    }
    return { trackMetaBySlot: map, printLayout: layout, printerDriver, scoreMeaning:doc?.midiMeaning(), scoreGraphics:doc?.globalScoreParams(),
      scoreTypography:{fonts:doc?.scoreFonts(),styles:doc?.scoreFontStyles(),local:scoreFontFiles} };
  }, [song, activePatternIndex,scoreFontFiles]);
  const { noteCount, minNote, maxNote } = useMemo(() => {
    let noteCount = 0, minNote = 127, maxNote = 0;
    for (const event of selectedTrack?.events ?? []) {
      if (event.type !== "note_on" || !event.velocity) continue;
      noteCount++;
      minNote = Math.min(minNote, event.note);
      maxNote = Math.max(maxNote, event.note);
    }
    return { noteCount, minNote, maxNote };
  }, [selectedTrack]);

  // Total song ticks (entire arrangement span in Arrange mode, active pattern in Pattern mode)
  const songTotalTicks = useMemo(() => {
    if (!song) return 0;
    if (arrangeMode && song.arrangement.length > 0) {
      const last = song.arrangement[song.arrangement.length - 1];
      return last.tickPosition + (last.lengthTicks || song.ticksPerMeasure);
    }
    return patternLengthOverride !== null && patternLengthOverride > 0
      ? patternLengthOverride
      : song.totalTicks;
  }, [song, arrangeMode, patternLengthOverride]);

  // Active score span & Arrange row transpose so looped/extended Arrange rows match playback 1:1
  const { scoreTotalTicks, activeArrangeTranspose } = useMemo(() => {
    if (!song) return { scoreTotalTicks: 0, activeArrangeTranspose: 0 };
    if (arrangeMode && song.arrangement.length > 0) {
      const row = song.arrangement[currentArrangementIndex];
      const leadChain = row?.chains?.find(
        (c) => c.pattern === activePatternIndex,
      );
      const rowSpan = row
        ? Math.max(0, leadChain?.offsetTicks ?? 0) +
          (row.lengthTicks || song.ticksPerMeasure)
        : 0;
      return {
        scoreTotalTicks: Math.max(song.totalTicks, rowSpan),
        activeArrangeTranspose: leadChain?.transpose ?? 0,
      };
    }
    const patLen =
      patternLengthOverride !== null && patternLengthOverride > 0
        ? patternLengthOverride
        : song.totalTicks;
    return { scoreTotalTicks: patLen, activeArrangeTranspose: 0 };
  }, [
    song,
    arrangeMode,
    currentArrangementIndex,
    activePatternIndex,
    patternLengthOverride,
  ]);

  // Keep a single Step Input owner. A change of editor, document, or
  // physical track disconnects the old target before accepting more notes.
  const stepScope = editor ? "roll" : eventList ? "events" : showScoreEditor ? "score" : "transport";
  const stepTarget = editor ? { pattern: editor.filePattern, track: editor.fileTrack } : eventList ?? selectedTrackTarget;
  const stepHost: StepHost | undefined = song && stepTarget && !(
    showSongPicker || memoryBank || showSongSettings || showNotepad || mapsDialog || scoreLayoutDialog ||
    processDialog || arrangeDialog || copyDialog || midiOptionsDialog || grooveDesignDialog || takeDialog ||
    rmgHyperDialog || showSysexEditor || showMidiMixer || showPatternOverview || showParameterMode ||
    showSignatureChanges || showFittime || tempoSyncDialog ||
    promptRequest || showPublish || showLogin || channelMapDialog || loadingFile
  ) ? {
    identity: `${loadId.current}/${stepScope}/${stepTarget.pattern}/${stepTarget.track}`,
    blocked: playbackState === "playing" || recordingActive || recordArmed || punchActive,
    open: (tick) => {
      const doc = docRef.current;
      const engine = engineRef.current;
      if (!doc || !engine || engine.isRecordingActive() || engine.getState() === "playing")
        throw new Error("Stop recording and playback before using Step Input.");
      const { pattern, track } = stepTarget;
      const source = song.patterns.find(p=>p.index===pattern)?.tracks.find(t=>t.trackIndex===track);
      if (source?.recovered) throw new Error("Open a repaired copy of this track first.");
      const scale = song.fileTickScale || 1;
      const revision = editor?.roll.revision ?? eventList?.snapshot.revision;
      void engine.initSynth();
      return {doc, pattern, track, scale, revision, draft:!!editor,
        channel: editor?.roll.defaultChannel ?? source?.channel ?? 0,
        tick: tick ?? (eventList ? Math.round(eventSourceTick(eventList.timeline, engine.getSongTick()) ?? 0)
          : Math.round(engine.getPatternTick() * scale))};
    },
    connect: (port) => {
      if (!port) stepMonitor.release((bytes, output) => engineRef.current?.liveMessage(bytes, output));
      stepPortRef.current = port;
      stepInputActiveRef.current = !!port;
      setStepInputActive(!!port);
    },
    audition: eventList ? (note, velocity) => {
      const {slot, params, channel} = eventList.pinned;
      void engineRef.current?.previewEvent(slot, params.port, channel, note, velocity);
    } : handlePreviewNote,
    update: (state, note) => {
      const engine = engineRef.current;
      const cursor = state.cursorFileTick / (song.fileTickScale || 1);
      if (editor) {
        const tick = sourceToEntry(cursor, engine?.getCurrentTick() ?? 0, editor);
        if (tick != null) engine?.seekTo(tick);
      } else {
        if (note) {
          const updated = refreshFromDocument(activePatternRef.current);
          if (eventList) reloadEvents(updated);
        }
        if (state.heldChordCount === 0 && engine) {
          if (eventList) {
            const tick = eventCueTick(eventList.timeline, engine.getSongTick(), state.cursorFileTick);
            if (tick != null) engine.seekSongTick(tick, false);
          } else engine.seekPatternTick(cursor);
        }
      }
    },
  } : undefined;
  const eventPlayback: EventPlayback | undefined = eventList ? {
    display,
    timeline: eventList.timeline,
    selectChain: chain => setEventList(prev => prev && ({ ...prev, timeline: eventChain(prev.timeline, chain) })),
    arrange: {
      enabled: arrangeMode,
      toggle: () => {
        const engine = engineRef.current;
        const data = songRef.current;
        if (!engine || !data) return;
        // The transport may have moved to a different Arrange row while
        // the list stayed pinned. Pattern playback must use the open part.
        if (engine.getArrangeMode()) {
          handlePatternChange(eventList.displayedPattern);
        } else handleToggleArrangeMode();
        updateEventSnapshot(eventList.snapshot, data, engine.getSongTick());
      },
    },
    playing: playbackState === "playing",
    blocked: recordingActive || recordArmed || punchActive || clockState === "locked" || clockState === "waiting",
    muted: mutedSlots.has(eventList.pinned.slot),
    soloed: soloedSlots.has(eventList.pinned.slot),
    toggleMute: () => toggleMix(eventList.pinned.slot, "mute"),
    toggleSolo: () => toggleMix(eventList.pinned.slot, "solo"),
    start: handleStart,
    cont: handleCont,
    stop: handleStop,
    cue: (tick, held) => {
      const file = cloudRef.current;
      const cue = engineRef.current?.cueEvent(tick, held);
      if (!cue) return;
      void cue.ready.then(started => {
        if (started && file === cloudRef.current) file?.transport("play");
      });
      return {
        slide: cue.slide,
        release() {
          if (cue.release() && file === cloudRef.current) file?.transport("pause");
        },
      };
    },
    preview: event => {
      if (!midiOutAudition || event.status !== 9 || !event.data2) return;
      const {slot, params} = eventList.pinned;
      const voice = eventList.snapshot.preview.find(([i]) => i === event.index);
      if (voice) void engineRef.current?.previewEvent(slot, params.port, voice[3], voice[1], voice[2]);
    },
  } : undefined;
  const eventCursor = eventList ?
    (eventSourceTick(eventList.timeline, display.snapshot().song) ?? 0) / eventList.snapshot.fileTickScale : 0;
  const songPicker = showSongPicker && (
    <OpenSongDialog
      key={user?.id ?? "guest"}
      initialDrive={cloud ? searchParams.get("drive") ?? undefined : undefined}
      busy={loadingFile}
      error={pickerError}
      onClose={() => setShowSongPicker(false)}
      onChoose={(choice: SongChoice) => {
        const account = getToken();
        confirmReplace(() => {
          if ((choice.kind === "library" || choice.upload) && account !== getToken()) {
            setPickerError("The signed-in account changed. Choose the song again.");
            return;
          }
          if (choice.kind === "library") {
            const { id, user_id } = choice.file;
            void openSong(() => downloadUserFile(id), { picker: true, fileId: id, drive: user_id });
          } else {
            const { file, upload } = choice;
            void openSong(
              async () => ({ buffer: await file.arrayBuffer(), filename: file.name }),
              { picker: true, upload: upload ? file : undefined },
            );
          }
        });
      }}
    />
  );

  if (loadingFile && !song && !showSongPicker) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-notator-bg-deep">
        <div className="animate-pulse space-y-4 text-center">
          <div className="mx-auto size-6 animate-spin rounded-full border-2 border-notator-accent border-r-transparent" />
          <p className="text-sm text-notator-text-muted">Loading song…</p>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // Empty / Load Song Landing View
  // ═══════════════════════════════════════════════════════════════
  if (!song) {
    return (
      <div className="flex min-h-full flex-col bg-notator-bg-deep">
        {songPicker}
        <TransportBar
          state={playbackState}
          songTick={0}
          totalTicks={0}
          tempo={tempo}
          songName=""
          arrangeMode={false}
          loopEnabled={loopEnabled}
          cycleEnabled={false}
          autodropEnabled={false}
          clickEnabled={false}
          hasSong={false}
          onStart={handleStart}
          onCont={handleCont}
          onStop={handleStop}
          onTempoChange={handleTempoChange}
          onToggleArrangeMode={handleToggleArrangeMode}
          onToggleLoop={handleToggleLoop}
          onToggleCycle={handleToggleCycle}
          onToggleAutodrop={handleToggleAutodrop}
          onToggleClick={handleToggleClick}
          onNewSong={handleNewSong}
          onLoadFileClick={handleLoadFileClick}
          onDemoLoad={handleDemoLoad}
          midiThruEnabled={midi.midiThruEnabled}
          midiOutputName={
            midi.selectedOutputId
              ? (midi.outputs.find((d) => d.id === midi.selectedOutputId)
                  ?.name ?? null)
              : null
          }
          onToggleMidiThru={midi.toggleMidiThru}
          onMidiPanic={midi.panic}
          onOpenMidiSettings={() => setShowMidiSettings(true)}
        />
        <PlayerStart onNew={handleNewSong} onFileLoad={handleFileLoad} onError={setError}
          onPicker={handleLoadFileClick} onDemo={handleDemoLoad}>
          {searchParams.has("file") && !checkingLogin && !isAuthenticated && (
            <div className="my-4 rounded border border-notator-border bg-notator-panel p-4 text-sm">
              <button className="font-semibold text-notator-green" onClick={()=>setShowLogin("login")}>
                Sign in to open this private song →
              </button>
              <LoginModal isOpen={!!showLogin} onClose={()=>setShowLogin(false)} />
            </div>
          )}
          {error && (
            <div role="alert" className="mt-4 rounded border border-notator-red/40 bg-notator-red/10 p-3 text-sm text-notator-red">
              {error}
            </div>
          )}
        </PlayerStart>
        {showMidiSettings && (
          <MidiSettingsPanel
            midi={midi}
            onClose={() => setShowMidiSettings(false)}
          />
        )}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // Main 4-Column Authentic Notator SL 3.21 Workstation
  //  Col 1: Arrange / Pattern + MUTE strip + Pattern LENGTH/POS
  //  Col 2: 16-Track Grid (drag-and-drop, context menu, LEDs)
  //  Col 3: Track Params + SCORE / EDIT / DO QUANT / MUTE / SOLO
  //  Col 4: Locators, AUTODROP/CYCLE, DROP/UNDO, PUNCH/REC, STOP/START/CONT
  // ═══════════════════════════════════════════════════════════════
  return (
    <MouseUxProvider value={{ mouseAsSlider, dynamicMouse, swapMouseButtons }}>
    <div data-layout={panelLayout} className="workstation flex min-h-0 flex-1 flex-col overflow-hidden bg-notator-bg-deep">
      {songPicker}
      <input
        ref={auxFileInputRef}
        type="file"
        className="hidden"
        onChange={handleAuxFileChange}
      />

      {/* Top GEM Menu Bar + Authentic LCD Status & Transport Strip */}
      <LiveTransport
        display={display}
        state={playbackState}
        onSeek={handleSeekSong}
        onCloseSong={requestClose}
        signatures={song.signatures}
        timeSignature={song.timeSignature}
        tempoMap={song.tempoMap}
        baseTempo={song.tempo}
        totalTicks={songTotalTicks}
        tempo={clockState === "locked" ? masterTempo : tempo}
        songName={dirty ? `${songName} *` : songName}
        fileTickScale={song.fileTickScale}
        smpteFps={smpteFps}
        timecodeAt={timecodeAt}
        arrangeMode={arrangeMode}
        loopEnabled={loopEnabled}
        endingMode={lateStop
          ? (endingMode === "atari" ? "atari" : "saved")
          : (arrangeMode && song.arrangement.length ? song.stopTick == null : patternLengthOverride == null)
            ? endingMode : undefined}
        onCycleEnding={handleCycleEnding}
        classicCycle={classicCycle}
        atariTiming={atariTiming}
        atariClick={atariClick}
        onToggleClickSound={handleToggleClickSound}
        dinTiming={dinTiming !== "direct"}
        onToggleDin={handleToggleDin}
        runningStatus={dinTiming === "running"}
        onToggleRunningStatus={handleToggleRunningStatus}
        autoBuffer={autoBuffer}
        onToggleBuffer={handleToggleBuffer}
        onToggleClockRate={countInBeatsRemaining ? undefined : handleToggleClockRate}
        onToggleCycleTiming={handleToggleCycleTiming}
        cycleEnabled={cycleEnabled}
        autodropEnabled={autodropEnabled}
        clickEnabled={clickEnabled}
        recordingActive={recordingActive}
        recordArmed={recordArmed}
        hasUndo={!!groupHistory || (song.undoSlot ?? 0) > 0}
        hasNotepad={hasNotepad}
        songFlags={songFlags}
        hasSong
        onStart={handleStart}
        onCont={handleCont}
        onStop={handleStop}
        onTempoChange={handleTempoChange}
        onToggleArrangeMode={handleToggleArrangeMode}
        onToggleLoop={handleToggleLoop}
        onToggleCycle={handleToggleCycle}
        onToggleAutodrop={handleToggleAutodrop}
        onToggleClick={handleToggleClick}
        onUndoTrack={handleUndoTrack}
        onCompareUndo={song.hasSavedTake && !tracking ? openSavedTake : undefined}
        onCompareBackup={selectedTrack && selectedTrackTarget?.source && !tracking &&
          !selectedTrackTarget.source.recovered && !selectedTrackTarget.source.params.ghostOf
          ? () => setTakeDialog({ pattern: selectedTrackTarget.pattern, track: selectedTrackTarget.track })
          : undefined}
        onNewSong={() => confirmReplace(handleNewSong)}
        onLoadFileClick={handleLoadFileClick}
        onDemoLoad={(path, name) => confirmReplace(() => handleDemoLoad(path, name))}
        onSaveSon={handleSaveSon}
        onSaveToDrive={!cloud && isAuthenticated ? openPrivateSave : undefined}
        onUpgradeSon={handleUpgradeSon}
        onImportMidi={() => triggerAuxImport("mid", ".mid,.MID,.midi")}
        onExportMidi={handleExportMidi}
        onExportDawMidi={handleExportDawMidi}
        onExportPortsMidi={handleExportPortsMidi}
        onExportPatternMidi321={handleExportPatternMidi321}
        onLoadArr={() => triggerAuxImport("arr", ".arr,.ARR")}
        onSaveArr={() => {
          if (!docRef.current) return;
          triggerDownload(
            docRef.current.saveArr(),
            `${(songName || "SONG").replace(/\s+/g, "_")}.ARR`,
          );
        }}
        onLoadPat={() => triggerAuxImport("pat", ".pat,.PAT")}
        onSavePat={() => {
          if (!docRef.current) return;
          triggerDownload(
            docRef.current.savePat(activePatternIndex),
            `${(songName || "SONG").replace(/\s+/g, "_")}_P${activePatternIndex}.PAT`,
          );
        }}
        onLoadSeq={() => triggerAuxImport("seq", ".seq,.SEQ")}
        onSaveSeq={() => handleSaveSeq()}
        onNewPattern={() => {
          setPromptRequest({
            title: "Clear Pattern",
            message: `Clear all tracks in Pattern ${activePatternIndex}?`,
            confirmLabel: "Clear Pattern",
            danger: true,
            onConfirm: () => {
              editDocument((doc) => {
                doc.newPattern(activePatternIndex, false);
              });
            },
          });
        }}
        onNewArrange={() => {
          setPromptRequest({
            title: "Clear Arrangement",
            message: "Remove all entries from the song's Arrangement list?",
            confirmLabel: "Clear Arrange",
            danger: true,
            onConfirm: () => {
              editDocument((doc) => {
                doc.newArrange();
              });
            },
          });
        }}
        midiThruEnabled={midi.midiThruEnabled}
        midiOutputName={
          midi.selectedOutputId
            ? (midi.outputs.find((d) => d.id === midi.selectedOutputId)?.name ??
              null)
            : null
        }
        onToggleMidiThru={midi.toggleMidiThru}
        onMidiPanic={midi.panic}
        sppEnabled={sppEnabled}
        onToggleSpp={() => {
          const next = !sppEnabled;
          setSppEnabled(next);
          engineRef.current?.setPositionPointerEnabled(next);
          showNotice(next ? "Position Pointer (0xF2) enabled." : "Position Pointer (0xF2) disabled.");
        }}
        onSendMidiCommand={(cmd) => {
          const sent = midi.sendMidiCommand(cmd, { suppressActiveSensing: activeSenseNoBreak });
          const names: Record<typeof cmd, string> = {
            omniOnPoly: "Omni On / Poly (1)",
            omniOffPoly: "Omni Off / Poly (3)",
            maxVolume: "Maximum Volume (CC7=127)",
            resetControls: "Reset Controls",
          };
          showNotice(
            sent > 0
              ? `Sent ${names[cmd]} to ${sent} MIDI output${sent === 1 ? "" : "s"}.`
              : `No external MIDI output connected for ${names[cmd]}.`,
          );
        }}
        onOpenMidiSettings={() => setShowMidiSettings(true)}
        onOpenChannelMap={() => setChannelMapDialog("manual")}
        onAutoMap={() => setChannelMapDialog("auto")}
        onOpenScoreEditor={() => setShowScoreEditor(true)}
        onOpenPianoRoll={() => handleOpenEditor(selectedTrackIndex)}
        onOpenEventList={() => handleOpenEventList(selectedTrackIndex)}
        onOpenMatrix={() => handleOpenEventList(selectedTrackIndex, true)}
        onOpenArrangement={() => openArrange()}
        onOpenParameterMode={() => setShowParameterMode(true)}
        onOpenPatternOverview={() => setShowPatternOverview(true)}
        onOpenSignatureChanges={() => setShowSignatureChanges(true)}
        mappedDrumMode={!!(docRef.current && selectedTrackTarget && docRef.current.trackDrumMapEnabled(selectedTrackTarget.pattern, selectedTrackTarget.track))}
        onToggleMappedDrumMode={() => {
          if (!selectedTrackTarget) return;
          editDocument((doc) => {
            const cur = doc.trackDrumMapEnabled(selectedTrackTarget.pattern, selectedTrackTarget.track);
            doc.setTrackDrumMapEnabled(selectedTrackTarget.pattern, selectedTrackTarget.track, !cur);
            showNotice(!cur ? "Mapped Drum Mode enabled for track." : "Mapped Drum Mode disabled for track.");
          });
        }}
        midiOutAudition={midiOutAudition}
        onToggleMidiOutAudition={() => setMidiOutAudition((v) => !v)}
        noteDisplay={noteDisplay}
        onToggleNoteDisplay={() => toggleSlot7FlagBit(0x02, "NOTE Display (N)")}
        chordAudition={chordAudition}
        onToggleChordAudition={() => toggleSlot7FlagBit(0x04, "Chord Audition")}
        barCycle={barCycle}
        onToggleBarCycle={() => setBarCycle((v) => !v)}
        activeSenseNoBreak={activeSenseNoBreak}
        onToggleActiveSenseNoBreak={() => {
          editDocument((doc) => {
            const flags = doc.songFlags();
            const next = !flags.suppressActiveSensing;
            doc.setSongFlags({ ...flags, suppressActiveSensing: next });
            showNotice(
              next
                ? "Active-Sense NoBreak enabled (0xFE suppressed)."
                : "Active-Sense NoBreak disabled.",
            );
          });
        }}
        startPlus96={startPlus96}
        onToggleStartPlus96={() => {
          const next = !startPlus96;
          setStartPlus96(next);
          engineRef.current?.setStartPlus96(next);
          showNotice(next ? "Start +1/96 pre-credit enabled." : "Start +1/96 disabled.");
        }}
        continuePlus96={continuePlus96}
        onToggleContinuePlus96={() => {
          const next = !continuePlus96;
          setContinuePlus96(next);
          engineRef.current?.setContinuePlus96(next);
          showNotice(next ? "Continue +1/96 pre-credit enabled." : "Continue +1/96 disabled.");
        }}
        onOpenUnitorLearn={(mode) => {
          setUnitorLearnMode(mode);
          setTempoSyncDialog("ref");
        }}
        playAlgorithm={playAlgorithm}
        onTogglePlayAlgorithm={() => {
          const next: PlayAlgorithm =
            playAlgorithm === "newInterleaved" ? "oldTrackByTrack" : "newInterleaved";
          setPlayAlgorithm(next);
          engineRef.current?.setPlayAlgorithm(next);
          showNotice(
            next === "oldTrackByTrack"
              ? "Play Algorithm: Old (track-by-track)"
              : "Play Algorithm: New (interleaved)",
          );
        }}
        mouseAsSlider={mouseAsSlider}
        onToggleMouseAsSlider={() => setMouseAsSlider((v) => !v)}
        dynamicMouse={dynamicMouse}
        onToggleDynamicMouse={() => toggleSlot7FlagBit(0x20, "Dynamic Mouse")}
        swapMouseButtons={swapMouseButtons}
        onToggleSwapMouseButtons={() => {
          editDocument((doc) => {
            const flags = doc.songFlags();
            const next = !flags.swapMouseButtons;
            doc.setSongFlags({ ...flags, swapMouseButtons: next });
            showNotice(next ? "Mouse buttons swapped." : "Normal mouse buttons.");
          });
        }}
        onOpenSongSettings={() => setShowSongSettings(true)}
        onOpenProcessData={(tab) => openProcess(tab ?? "data")}
        onOpenNotepad={() => setShowNotepad(true)}
        onOpenMacros={editing ? undefined : () => setKeyWindow({events:false,record:false})}
        onOpenFittime={() => setShowFittime(true)}
        onOpenMaps={(tab) => setMapsDialog(tab ?? "universal")}
        onOpenCopyTools={(tab) => setCopyDialog(tab ?? "track")}
        onOpenTempoSync={(tab) => setTempoSyncDialog(tab ?? "ref")}
        onOpenRmgHyper={selectedTrackTarget ? openRmg : undefined}
        onOpenSysexEditor={() => setShowSysexEditor(true)}
        onOpenScoreLayout={(tab) => openScoreLayout(tab)}
        onOpenMidiOptions={(tab) => setMidiOptionsDialog(tab ?? "thru")}
        onOpenStudioCheck={() => setShowStudioCheck(true)}
        onOpenGrooveDesign={openTiming}
        onOpenMidiMixer={() => setShowMidiMixer(true)}
        syncMode={syncMode}
        tapeActive={tapeActive}
        clockState={clockState}
        onToggleSyncMode={handleToggleSyncMode}
        noPushNear1={noPushNear1}
        onToggleNoPushNear1={() => {
          const next = !noPushNear1;
          noPushNear1Ref.current = next;
          setNoPushNear1(next);
          docRef.current?.recordSetNoPushNear1(next);
          docRef.current?.bufferSetNoPushNear1(next);
          showNotice(next ? "No Push near 1 enabled." : "No Push near 1 disabled.");
        }}
        arrPattCouple={arrPattCouple}
        onToggleArrPattCouple={() => {
          const next = !arrPattCouple;
          setArrPattCouple(next);
          engineRef.current?.setArrPattCouple(next);
          showNotice(next ? "Arrange/Pattern coupling enabled." : "Arrange/Pattern coupling disabled.");
        }}
        screenRecord={screenRecord}
        onToggleScreenRecord={() => {
          const next = !screenRecord;
          screenRecordRef.current = next;
          setScreenRecord(next);
          showNotice(next ? "Screen Record enabled." : "Screen Record disabled.");
        }}
        positionInMs={!!songFlags?.lengthTimeDisplay}
        onTogglePositionInMs={() => {
          editDocument((doc) => {
            const flags = doc.songFlags();
            doc.setSongFlags({
              ...flags,
              lengthTimeDisplay: !flags.lengthTimeDisplay,
            });
          });
        }}
        positionInFrames={positionInFrames}
        onTogglePositionInFrames={() => setPositionInFrames((v) => !v)}
        onRenamePattern={() => {
          const current =
            song.patterns.find((p) => p.index === activePatternIndex)?.name ??
            `Pattern ${activePatternIndex}`;
          setPromptRequest({
            title: `Rename Pattern ${activePatternIndex}`,
            message: "Pattern names in .SON files hold up to 8 characters.",
            fields: [
              {
                key: "name",
                label: "Pattern Name",
                type: "text",
                defaultValue: current.slice(0, 8),
                maxLength: 8,
              },
            ],
            confirmLabel: "Rename",
            onConfirm: ({ name }) => {
              if (name?.trim()) {
                handleRenamePatternInline(activePatternIndex, name.trim());
              }
            },
          });
        }}
        onToggleHiRes1536={() => {
          const cur = (song.fileTickScale ?? 1) > 1;
          editDocument((doc) => {
            if (!doc.setHiRes1536(!cur)) {
              setError("Cannot enable 1/1536: song length would overflow");
            } else {
              showNotice(
                !cur ? "Switched to 1/1536 Hi-Res ticks" : "Switched to 1/768 ticks",
              );
            }
          });
        }}
        onToggleDelayInMs={() => {
          editDocument((doc) => {
            const flags = doc.songFlags();
            doc.setSongFlags({
              ...flags,
              delayInMsDisplay: !flags.delayInMsDisplay,
            });
          });
        }}
        onToggleTracks32={() => {
          editDocument((doc) => {
            const flags = doc.songFlags();
            doc.setSongFlags({
              ...flags,
              tracks32PerPattern: !flags.tracks32PerPattern,
            });
          });
        }}
        quantizeMode={quantizeMode}
        onQuantizeMode={changeQuantizeMode}
        onTimingKey={editing ? undefined : handleTimingKey}
        onTrackFunction={(kind) => runTrackFunction(kind)}
      />

      {cloud ? (
        <CloudBar key={cloud.id} file={cloud} drive={searchParams.get("drive")} engine={engineRef} song={song} busy={editing}
          onCopy={saveCopy} download={handleSaveSon} />
      ) : (isAuthenticated || checkingLogin) && (
        <div aria-busy={checkingLogin} className="save-copy-bar flex items-center gap-3 border-b border-notator-border bg-notator-panel px-2.5 py-1 font-sans text-[11px]">
          <SaveCopy ref={privateSave} name={songFileName} onCopy={saveCopy} disabled={checkingLogin} />
          <span className="text-notator-text-muted">Save a private copy<span className="hidden sm:inline"> to enable autosave and revision history</span>.</span>
        </div>
      )}

      <TapeBar input={tape} onOpen={()=>setTempoSyncDialog(tape.listeningToTape()?"tape":"touch")}/>

      <div className="workspace-frame">
      <div className="lg:hidden">
        <SegmentedControl
          variant="bar"
          ariaLabel="Workstation panels"
          orientation={panelLayout === "rail" ? "vertical" : "horizontal"}
          value={activePanel}
          onChange={setActivePanel}
          options={[
            { value: "arrange", label: "Arrange", id: "panel-tab-arrange" },
            { value: "tracks", label: "Tracks", id: "panel-tab-tracks" },
            { value: "info", label: "Params", id: "panel-tab-info" },
            { value: "transport", label: "Controls", id: "panel-tab-transport" },
          ]}
        />
      </div>

      {/* 4-Column Workstation Body + Docked Score */}
      <main ref={dock.measure} data-panel={activePanel} data-score-only={dock.visible && dock.compact}
        className="studio-workspace flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="studio-panes flex min-h-0 flex-1 overflow-hidden">
        {/* ─── COL 1: ARRANGE / PATTERN PANEL ─── */}
        <aside
          className={`w-full flex-shrink-0 flex-col border-r border-notator-border-bright bg-notator-panel lg:flex lg:w-52 xl:w-64 ${
            activePanel === "arrange" ? "flex" : "hidden"
          }`}
        >
          <WorkstationPanel visible={desktopPanes || activePanel === "arrange"}>
          <LiveArrange
            display={display}
            arrangement={song.arrangement}
            rawEntries={rawArrangement?.entries ?? []}
            selectedChain={selectedChain}
            onSelectChain={selectMuteChain}
            onOpenGroups={() => setMemoryBank("groups")}
            monitorMutes={tracking}
            patterns={song.patterns}
            signatures={song.signatures}
            ticksPerMeasure={song.ticksPerMeasure}
            fileTickScale={song.fileTickScale}
            lengthTimeDisplay={!!songFlags?.lengthTimeDisplay}
            bpm={tempo}
            arrangeMode={arrangeMode}
            currentArrangementIndex={currentArrangementIndex}
            activePatternIndex={activePatternIndex}
            patternLengthTicks={song.totalTicks}
            patternLengthOverride={patternLengthOverride}
            tracks32Enabled={!!songFlags?.tracks32PerPattern}
            onToggleArrangeMode={handleToggleArrangeMode}
            onJumpArrangement={handleArrangementJump}
            onSelectPattern={handlePatternChange}
            onRenamePattern={handleRenamePatternInline}
            onSetPatternLength={handleSetPatternLength}
            onOpenArrangementEditor={openArrange}
            onUpdateRowMuteMask={handleUpdateRowMuteMask}
            onUpdateRowMuteMaskHi={handleUpdateRowMuteMaskHi}
            onUpdateRowParams={handleUpdateRowParams}
            onDuplicateRow={handleDuplicateRow}
            onInsertRow={handleInsertRow}
            onDeleteRow={handleDeleteRow}
            onReorderRow={handleReorderRow}
            onOpenArrToPatt={openArrangeCopy}
            onCloseSong={requestClose}
          />
          </WorkstationPanel>
        </aside>

        {/* ─── COL 2: 16-TRACK GRID ─── */}
        <section
          aria-label="Track Grid"
          className={`@container min-w-0 flex-1 flex-col overflow-hidden lg:flex ${
            activePanel === "tracks" ? "flex" : "hidden"
          }`}
        >
          {/* Status bar */}
          <div className="track-actions flex items-center gap-1.5 border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[10px]">
            <span className="min-w-0 truncate font-bold text-notator-accent">
              P{activePatternIndex}:{" "}
              {song.patterns.find((p) => p.index === activePatternIndex)
                ?.name || `Pattern ${activePatternIndex}`}
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-pressed={dock.visible}
                title="Show or hide the score and matrix"
                onClick={dock.toggle}
                className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border px-2 py-0.5 text-[9px] font-bold ${
                  dock.visible
                    ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                    : "border-notator-border bg-notator-bg text-notator-text-dim"
                }`}
                id="toggle-timeline-btn"
              >
                {dock.compact ? (
                  dock.visible ? <><ArrowLeft size={12} aria-hidden /> Tracks</> : "Score"
                ) : (
                  <>{dock.visible ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />} Dock</>
                )}
              </button>
              {(!cloud || sourceFileId) && <button
                  type="button"
                  onClick={() => isAuthenticated ? setShowPublish(true) : setShowLogin("share")}
                  disabled={!!cloud && dirty}
                  title={cloud && dirty ? "Wait for your changes to save before sharing." : "Share this song"}
                  className="notator-btn shrink-0 whitespace-nowrap rounded border-notator-green/50 px-2 py-0.5 text-[9px] text-notator-green hover:border-notator-green hover:bg-notator-green/10"
                  id="publish-song-btn"
                >
                  Share
                </button>}
              <button
                type="button"
                id="auto-map-btn"
                onClick={() => setChannelMapDialog("auto")}
                title="Suggest GM sounds from device setup and track names"
                className="notator-btn hidden shrink-0 whitespace-nowrap rounded border-notator-green/50 px-2 py-0.5 text-[9px] text-notator-green hover:bg-notator-green/10 @min-[480px]:block"
              >
                Auto Map
              </button>
              <button
                type="button"
                title="Choose General MIDI sounds or auto-map by track name"
                onClick={() => setChannelMapDialog("manual")}
                className="notator-btn shrink-0 whitespace-nowrap rounded border-notator-accent/50 px-2 py-0.5 text-[9px] text-notator-accent hover:border-notator-accent hover:bg-notator-accent/10"
                id="channel-map-btn"
              >
                MIDI Map{channelMap && mappedChannels(channelMap).length ? ` · ${mappedChannels(channelMap).length}` : ""}
              </button>
              <UserMenu onLoginClick={() => setShowLogin("login")} />
            </span>
          </div>

          <div className="track-content min-h-0 flex-1 overflow-hidden p-1.5">
            <WorkstationPanel visible={desktopPanes || activePanel === "tracks"}>
            <LiveTracks
              display={display}
              tracks={displayTracks}
              portLabels={soundLabels}
              mutedTracks={mutedTracks}
              soloedTracks={soloedTracks}
              selectedTrackIndex={selectedTrackIndex}
              recordArmed={recordArmed}
              recordingActive={recordingActive}
              tracks32Enabled={!!songFlags?.tracks32PerPattern}
              midiThruEnabled={midi.midiThruEnabled}
              fileTickScale={song.fileTickScale}
              onToggleMute={handleToggleMute}
              onToggleSolo={handleToggleSolo}
              onSelectTrack={selectTrack}
              onCreateTrackAtSlot={handleCreateTrackAtSlot}
              onTrackContextMenu={handleTrackContextMenu}
              onTrackDoubleClick={handleOpenEditor}
              onOpenEvents={handleOpenEventList}
              onRenameTrack={handleRenameTrack}
              onDropTrackSlot={handleDropTrackSlot}
              onToggleMidiThru={midi.toggleMidiThru}
            />
            </WorkstationPanel>
          </div>
        </section>

        {/* ─── COL 3: TRACK PARAMETERS ─── */}
        <aside
          className={`w-full flex-shrink-0 flex-col border-l border-notator-border-bright bg-notator-panel lg:flex lg:w-44 xl:w-52 ${
            activePanel === "info" ? "flex" : "hidden"
          }`}
        >
          <WorkstationPanel visible={desktopPanes || activePanel === "info"}>
          <div className="flex items-center justify-between border-b border-notator-border bg-notator-surface px-2.5 py-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-notator-text">
              Track {selectedTrack ? selectedTrack.trackIndex + 1 : "—"}
            </span>
            {selectedTrack && (
              <span className="truncate text-[10px] font-bold text-notator-accent">
                {selectedTrack.name || "---"}
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            {selectedTrack && selectedTrackTarget ? (
              <div className="text-[11px]">
                {/* Port / Channel link */}
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center justify-between px-2.5 py-1 text-[10px] hover:bg-notator-surface-hover"
                  onClick={() => setChannelMapDialog("manual")}
                  title="Click to open MIDI Channel Map"
                  id="track-info-channel-link"
                >
                  <span className="text-notator-text-dim">MIDI OUT</span>
                  <span className="font-bold tabular-nums text-notator-accent hover:underline">
                    {portLetter(selectedTrack.params.port ?? 0)}{" "}
                    {selectedTrack.params.channel === 0
                      ? "* (orig)"
                      : (selectedTrack.channel % 16) + 1}
                    {selectedDestination !== undefined && selectedTrack.params.channel !== 0 &&
                      selectedDestination !== selectedTrack.channel &&
                      ` → GM ${selectedDestination + 1}`}
                    <Pencil className="ml-1 inline-block align-middle text-notator-text-dim" size={11} aria-hidden />
                  </span>
                </button>

                <TrackParamsEditor
                  key={`${activePatternIndex}:${selectedTrack.trackIndex}`}
                  params={selectedTrack.params}
                  loopBeats={selectedTrack.params.loopLen}
                  tempo={tempo}
                  hiRes1536={(song.fileTickScale ?? 1) > 1}
                  delayInMs={!!songFlags?.delayInMsDisplay}
                  isMuted={mutedTracks.has(selectedTrackIndex)}
                  isSoloed={soloedTracks.has(selectedTrackIndex)}
                  disabled={selectedTrack.params.ghostOf !== 0}
                  onChange={(params) =>
                    handleParamsChange(selectedTrackIndex, params)
                  }
                  onLoopChange={(beats) =>
                    handleLoopChange(selectedTrackIndex, beats)
                  }
                  onQuantize={(index, scope) => applyTrackTiming(selectedTrackTarget.pattern, selectedTrackTarget.track, "quantize", index, scope)}
                  onGroove={(index, scope) => applyTrackTiming(selectedTrackTarget.pattern, selectedTrackTarget.track, "groove", index, scope)}
                  onOpenScore={() => setShowScoreEditor(true)}
                  onOpenPianoRoll={() => handleOpenEditor(selectedTrackIndex)}
                  onOpenEventList={() =>
                    handleOpenEventList(selectedTrackIndex)
                  }
                  onDoQuantize={() =>
                    openProcess("data", selectedTrackIndex, true)
                  }
                  onToggleMute={() => handleToggleMute(selectedTrackIndex)}
                  onToggleSolo={() => handleToggleSolo(selectedTrackIndex)}
                  onOpenOutputFilter={() => setMidiOptionsDialog("outputFilter")}
                />

                {/* Compact Track Stats */}
                <div className="border-t border-notator-border px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-notator-text-dim">
                  Stats
                </div>
                {[
                  ...(selectedTrack.params.ghostOf
                    ? [
                        {
                          label: "GHOST OF",
                          value: `P${Math.floor(selectedTrack.params.ghostOf / 16) - 1} T${(selectedTrack.params.ghostOf % 16) + 1}`,
                        },
                      ]
                    : []),
                  { label: "NOTES", value: String(noteCount) },
                  {
                    label: "RANGE",
                    value:
                      noteCount > 0
                        ? `${midiNoteName(minNote)}-${midiNoteName(maxNote)}`
                        : "---",
                  },
                  {
                    label: "SYMBOLS",
                    value: String(selectedTrack.symbols.length),
                  },
                  {
                    label: "EVENTS",
                    value: String(selectedTrack.events.length),
                  },
                ].map(({ label, value }) => (
                  <div
                    key={label}
                    className="flex items-center justify-between border-t border-notator-border/30 px-2.5 py-0.5 text-[10px]"
                  >
                    <span className="text-notator-text-dim">{label}</span>
                    <span className="font-bold tabular-nums text-notator-text">
                      {value}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 text-[11px] text-notator-text-dim">
                Choose a slot in Tracks to create or select a track.
              </div>
            )}
          </div>
          </WorkstationPanel>
        </aside>

        {/* ─── COL 4: TRANSPORT CONTROLS ─── */}
        <aside
          className={`w-full flex-shrink-0 flex-col border-l border-notator-border-bright bg-notator-panel lg:flex lg:w-40 xl:w-48 ${
            activePanel === "transport" ? "flex" : "hidden"
          }`}
        >
          <WorkstationPanel visible={desktopPanes || activePanel === "transport"}>
          <div className="border-b border-notator-border bg-notator-surface px-2.5 py-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
              Transport
            </span>
          </div>
          <div className="transport-panel min-h-0 flex-1 overflow-y-auto">
            <TransportControlsPanel
              onOpenMemories={() => setMemoryBank(tracking ? "groups" : "locators")}
              getSongTick={() => engineRef.current?.getSongTick() ?? 0}
              signatures={song.signatures}
              fileTickScale={song.fileTickScale}
              leftLocator={leftLocator}
              rightLocator={rightLocator}
              cycleEnabled={cycleEnabled}
              autodropEnabled={autodropEnabled}
              recordArmed={recordArmed}
              punchActive={punchActive}
              recordingActive={recordingActive}
              recordMode={recordMode}
              recordingLayers={recordingLayers}
              buffer={stepInputActive ? undefined : {
                enabled: bufferEnabled,
                playing: playbackState === "playing",
                state: bufferState,
                includeSysEx: bufferSysEx,
                packets: bufferPackets,
                onChangeSysEx: allowBufferSysEx ? changeBufferSysEx : undefined,
                thin: bufferThin,
                onChangeThin: setBufferThin,
                slot: selectedTrackSlot,
                slots: bufferState === "empty" ? [] : emptySlots(song, activePatternIndex),
                pattern: activePatternIndex,
                onSelect: slot => {
                  selectedTrackSlotRef.current = slot;
                  setPreferredTrackSlot(slot);
                },
                onChange: enabled => {
                  if (!enabled) clearBuffer();
                  setBufferEnabled(enabled);
                },
                onKeep: keepBuffer,
              }}
              onDeleteLayer={handleDeleteLayer}
              cycleReplace={punchActive ? punchCycleReplace : cycleReplace}
              thinEvents={thinEvents}
              onChangeThinEvents={enabled => {
                thinEventsRef.current = enabled;
                docRef.current?.recordThinEvents(enabled);
                setThinEvents(enabled);
              }}
              onChangeCycleReplace={replace => {
                engineRef.current?.setCycleReplace(replace, punchActive ? "punch" : "record");
                if (punchActive) setPunchCycleReplace(replace);
                else setCycleReplace(replace);
              }}
              countInBars={countInBars}
              countInBeatsRemaining={countInBeatsRemaining}
              stepHost={stepScope==="transport" ? stepHost : undefined}
              hasUndo={recordingActive ? recordingLayers >= 0 : !!groupHistory || (song.undoSlot ?? 0) > 0}
              undoLabel={
                recordingActive ? "Step back one layer"
                : groupHistory ? `${groupHistory.redo ? "Redo" : "Undo"} ${groupHistory.timing ? "timing" : "Transform"}`
                : song.undoSlot ? `Restore Slot ${song.undoSlot}` : undefined
              }
              playbackState={playbackState}
              onSetLeftLocator={(tick) => setLocator("left", tick)}
              onSetRightLocator={(tick) => setLocator("right", tick)}
              onGotoLocator={handleSeekSong}
              onToggleCycle={handleToggleCycle}
              onToggleAutodrop={handleToggleAutodrop}
              onDrop={handleDrop}
              onUndo={handleUndoTrack}
              onTogglePunch={handleTogglePunch}
              onToggleRecord={handleToggleRecord}
              onChangeRecordMode={handleChangeRecordMode}
              onChangeCountInBars={handleChangeCountInBars}
              onStepBars={handleStepBars}
              onStepBeats={handleStepBeats}
              onStart={handleStart}
              onCont={handleCont}
              onStop={handleStop}
            />
          </div>
          </WorkstationPanel>
        </aside>
      </div>

      {/* ─── BOTTOM PANEL: SCORE / NOTATION TIMELINE ─── */}
      {dock.visible && (
        <div className={`score-dock flex-shrink-0 border-t border-notator-border-bright bg-notator-bg ${activePanel !== "tracks" ? "hidden lg:block" : ""}`}>
          <WorkstationPanel visible={desktopPanes || activePanel === "tracks"}>
          <LiveTimeline
            display={display}
            tracks={displayTracks}
            signatures={song.signatures}
            ticksPerMeasure={song.ticksPerMeasure}
            ticksPerBeat={song.ticksPerBeat}
            totalTicks={scoreTotalTicks}
            selectedTrackIndex={selectedTrackIndex}
            selectedTrackSlot={selectedTrackSlot}
            isPlaying={playbackState === "playing"}
            fileTickScale={song.fileTickScale}
            arrangeTranspose={activeArrangeTranspose}
            trackMetaBySlot={trackMetaBySlot}
            graphics={scoreGraphics} typography={scoreTypography}
            onSeek={handleSeekPattern}
            onAuditionNote={handlePreviewNote}
            onOpenFullScore={() => setShowScoreEditor(true)}
          />
          </WorkstationPanel>
        </div>
      )}
      </main>
      </div>

      {/* Status Notice & Error Bar */}
      {statusNotice && (
        <PlayerNotice
          key={statusNotice.notepad ? "notes" : "status"}
          notice={statusNotice}
          dismiss={dismissNotice}
          openNotepad={() => setShowNotepad(true)}
        />
      )}
      {error && (
        <div
          role="alert"
          className="flex max-h-[28dvh] flex-none items-start justify-between gap-3 overflow-auto border-t border-notator-red/40 bg-notator-red/10 px-4 py-1 text-xs text-notator-red"
        >
          <span className="my-auto [overflow-wrap:anywhere]">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="my-auto min-h-8 font-semibold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Accessible Track Context Menu */}
      {contextMenu && song.tracks[contextMenu.trackIndex] && (
        <TrackContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          trackIndex={contextMenu.trackIndex}
          trackSlotNum={song.tracks[contextMenu.trackIndex].trackIndex + 1}
          trackName={
            song.tracks[contextMenu.trackIndex]?.name ||
            `Track ${song.tracks[contextMenu.trackIndex].trackIndex + 1}`
          }
          isMuted={mutedTracks.has(contextMenu.trackIndex)}
          isSoloed={soloedTracks.has(contextMenu.trackIndex)}
          patterns={song.patterns.map((p) => ({
            index: p.index,
            name: p.name || `Pattern ${p.index}`,
          }))}
          activePatternIndex={activePatternIndex}
          hasClipboard={trackClipboard}
          onOpenScore={() => {
            selectTrack(contextMenu.trackIndex);
            setShowScoreEditor(true);
          }}
          onEdit={() => handleOpenEditor(contextMenu.trackIndex)}
          onOpenEventList={() => handleOpenEventList(contextMenu.trackIndex)}
          onNormalize={() =>
            runTrackFunction("normalize", contextMenu.trackIndex)
          }
          onOpenProcessData={() => {
            selectTrack(contextMenu.trackIndex);
            openProcess("data", contextMenu.trackIndex);
          }}
          onDoubleSpeed={() =>
            runTrackFunction("double-speed", contextMenu.trackIndex)
          }
          onHalfSpeed={() =>
            runTrackFunction("half-speed", contextMenu.trackIndex)
          }
          onForceLegato={() =>
            runTrackFunction("force-legato", contextMenu.trackIndex)
          }
          onExtractOneLine={() =>
            runTrackFunction("extract-one-line", contextMenu.trackIndex)
          }
          onExtractAllLines={() =>
            runTrackFunction("extract-all-lines", contextMenu.trackIndex)
          }
          onLinesToChannels={() =>
            runTrackFunction("lines-to-channels", contextMenu.trackIndex)
          }
          onExportMidi={() => handleExportTrackMidi(contextMenu.trackIndex)}
          onSaveSeq={() => handleSaveSeq(contextMenu.trackIndex)}
          onToggleMute={() => handleToggleMute(contextMenu.trackIndex)}
          onToggleSolo={() => handleToggleSolo(contextMenu.trackIndex)}
          onCopy={() => handleCopyTrack(contextMenu.trackIndex)}
          onCut={() => handleCutTrack(contextMenu.trackIndex)}
          onPaste={() => handlePasteTrack(contextMenu.trackIndex)}
          onDelete={() => handleDeleteTrack(contextMenu.trackIndex)}
          onDuplicate={() => handleDuplicateTrack(contextMenu.trackIndex)}
          onMoveToPattern={(patIdx) =>
            handleMoveToPattern(contextMenu.trackIndex, patIdx)
          }
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Full-Screen Music Score Editor */}
      {showScoreEditor && (
        <LiveScore
          stepHost={stepHost}
          display={display}
          tracks={displayTracks}
          selectedTrackIndex={selectedTrackIndex}
          selectedTrackSlot={selectedTrackSlot}
          signatures={song.signatures}
          totalTicks={scoreTotalTicks}
          ticksPerMeasure={song.ticksPerMeasure}
          isPlaying={playbackState === "playing"}
          songName={songName}
          fileTickScale={song.fileTickScale}
          arrangeTranspose={activeArrangeTranspose}
          trackMetaBySlot={trackMetaBySlot}
          printLayout={printLayout}
          printerDriver={printerDriver}
          graphics={scoreGraphics} typography={scoreTypography}
          printRef={scorePrintRef}
          onSelectTrack={selectTrack}
          onSeek={handleSeekPattern}
          onStart={handleStart}
          onCont={handleCont}
          onStop={handleStop}
          onAuditionNote={handlePreviewNote}
          onInsertNote={(trackSlot, newNote, written) => {
            const tgt = resolveTrackTarget(activePatternIndex, trackSlot);
            editDocument((doc) => {
              if (!doc.insertScoreNote(tgt.pattern, tgt.track, newNote, activeArrangeTranspose, written)) {
                throw new Error("Could not insert a note at this position.");
              }
            }, tgt);
          }}
          onDeleteNote={(trackSlot, tick, pitch, eventIndex) => {
            const tgt = resolveTrackTarget(activePatternIndex, trackSlot);
            editDocument((doc) => {
              if (eventIndex == null || !doc.deleteScoreNote(tgt.pattern, tgt.track, eventIndex, tick, pitch)) {
                throw new Error("This note has changed. Select it again in the updated score.");
              }
            }, tgt);
          }}
          onStaffChange={handleStaffChange}
          onUndoStaff={handleUndoTrack}
          onFormat={(trackSlot, revision, edit) => {
            const tgt = resolveTrackTarget(activePatternIndex, trackSlot);
            const doc = docRef.current;
            if (!doc) throw Error("This score is closed.");
            if (doc.applyScoreFormat(tgt.pattern, tgt.track, revision, edit)) {
              // Slot 2 can also contain a musical edit.
              refreshFromDocument(activePatternRef.current, true, edit.kind === "undo" ? "music" : "notation");
            }
          }}
          onInsertSymbol={(trackSlot, sym, written) => {
            const tgt = resolveTrackTarget(activePatternIndex, trackSlot);
            const doc=docRef.current;
            if (!doc || doc.placeScoreSymbol(tgt.pattern,tgt.track,sym,written)<0) return false;
            refreshFromDocument(activePatternRef.current);
            return true;
          }}
          onEditSymbol={(trackSlot, change) => {
            const tgt = resolveTrackTarget(activePatternIndex, trackSlot);
            const doc=docRef.current;
            if (!doc || doc.editScoreSymbol(tgt.pattern,tgt.track,change)<0) return false;
            refreshFromDocument(activePatternRef.current);
            return true;
          }}
          previewMeter={previewMeter}
          onChangeMeter={(tick,n,d)=>{
            const doc=docRef.current;
            if(!doc || !(tick===0 ? doc.setTimeSignature(n,d) : doc.changeMeter(tick,n,d)))return false;
            const updated = refreshFromDocument(activePatternRef.current);
            if (updated && tick === 0) {
              engineRef.current?.setCountInTicks(updated.transport.countInTicks);
              setCountInBars(Math.round(updated.transport.countInTicks / updated.ticksPerMeasure));
            }
            return true;
          }}
          onOpenScoreLayout={() => openScoreLayout("staff")}
          meaning={scoreMeaning}
          onMarkNotes={(slot, notes, mark) => {
            const tgt = resolveTrackTarget(activePatternIndex,slot);
            const doc=docRef.current;
            if (!doc) return false;
            const change = watchTrackEdit(doc, tgt.pattern, tgt.track);
            if (!doc.markNotes(tgt.pattern,tgt.track,notes,mark)) return false;
            refreshFromDocument(activePatternRef.current, true, mark.kind === "spelling" ? "notation" : change());
            return true;
          }}
          onInspectNote={(slot, event) => openScoreLayout("notes", slot, event)}
          onClose={() => setShowScoreEditor(false)}
        />
      )}

      {/* Piano Roll Editor */}
      {editor && (
        <LivePianoRoll
          stepHost={stepHost}
          display={display}
          target={editor}
          sound={soundLabels[editor.track.params.port ?? 0]?.[editor.track.channel]}
          error={editorError}
          ticksPerBeat={song.ticksPerBeat}
          ticksPerMeasure={song.ticksPerMeasure}
          isPlaying={playbackState === "playing"}
          loopEnabled={editorLoopEnabled}
          loopStart={editorLoopStart}
          loopEnd={editorLoopEnd}
          onSave={handleSaveEditor}
          onClose={handleCloseEditor}
          onPreviewNote={handlePreviewNote}
          onSeek={(t) => engineRef.current?.seekTo(t)}
          onPlay={playEditor}
          onPause={() => engineRef.current?.pause()}
          onStop={() => {
            previewRequest.current++;
            engineRef.current?.stopEditor();
          }}
          onToggleLoop={() => updateEditorLoop(!editorLoopEnabled, editorLoopStart, editorLoopEnd)}
          onSetLoopRegion={(s, e) => updateEditorLoop(editorLoopEnabled, s, e)}
          isMuted={mutedSlots.has(editor.track.slot)}
          onToggleMute={() => toggleMix(editor.track.slot, "mute")}
          isSoloed={soloedSlots.has(editor.track.slot)}
          onToggleSolo={() => toggleMix(editor.track.slot, "solo")}
        />
      )}

      {/* Auth & Publish Modals */}
      <LoginModal isOpen={!!showLogin} onClose={() => setShowLogin(false)} onSuccess={() => { if(showLogin==="share")setShowPublish(true); }} />
      {showPublish && isAuthenticated && <PublishModal
        isOpen
        fileId={sourceFileId}
        onClose={() => setShowPublish(false)}
        songBuffer={songBuffer}
        songFileName={songFileName}
      />}

      {/* Event List */}
      {eventList && (
        <EventListEditor
          key={[loadId.current, eventList.pattern, eventList.track].join("/")}
          stepHost={stepHost}
          midiIn={stepHost && !stepHost.blocked ? {
            connected: midi.inputs.some(input => input.state === "connected" && midi.portInputIds.includes(input.id)),
            connect: send => {
              eventMidiRef.current = send ? {pattern:eventList.pattern,track:eventList.track,send} : null;
            },
          } : undefined}
          stepActive={stepInputActive}
          initialMatrix={eventList.matrix}
          trackName={eventList.name}
          drumNames={eventList.drumNames}
          snapshot={eventList.snapshot}
          signatures={song.signatures ?? []}
          playback={eventPlayback}
          cursor={eventCursor}
          onApply={editEvents}
          onReload={reloadEvents}
          onHyper={() => openEventTools("hyper")}
          noteDisplay={noteDisplay}
          onToggleNoteDisplay={() => toggleSlot7FlagBit(0x02, "NOTE Display (N)")}
          chordAudition={chordAudition}
          onToggleChordAudition={() => toggleSlot7FlagBit(0x04, "Chord Audition")}
          barCycle={barCycle}
          onToggleBarCycle={() => setBarCycle((v) => !v)}
          onUpdateBarCycleRange={applyBarCycleAtTick}
          midiOutAudition={midiOutAudition}
          lengthTimeDisplay={!!songFlags?.lengthTimeDisplay}
          positionInFrames={positionInFrames}
          fps={[24, 25, 30, 30][smpteFps] ?? 25}
          bpm={tempo}
          hiRes1536={(song.fileTickScale ?? 1) > 1}
          scoreSplitNode={
            <ScoreView
              tracks={[
                song.patterns
                  .find((p) => p.index === eventList.pattern)
                  ?.tracks.find((t) => t.trackIndex === eventList.track) ?? eventList.pinned,
              ]}
              signatures={song.signatures}
              totalTicks={scoreTotalTicks}
              ticksPerMeasure={song.ticksPerMeasure}
              currentTick={display.snapshot().pattern}
              isPlaying={playbackState === "playing"}
              compact
              options={{
                staffMode: "auto",
                displayQuantize: 0,
                keyFifths: null,
                fileTickScale: song.fileTickScale,
                arrangeTranspose: activeArrangeTranspose,
                graphics: scoreGraphics,
                typography: scoreTypography,
              }}
              trackMetaBySlot={trackMetaBySlot}
              onSeek={handleSeekPattern}
              onAuditionNote={handlePreviewNote}
            />
          }
          onCommand={keyWindow || recordingActive || recordArmed || punchActive ? undefined : keyCommands.eventCommand}
          onClose={() => setEventList(null)}
        />
      )}

      {/* Arrangement Editor */}
      {arrangeDialog && rawArrangement && (
        <ArrangementEditor
          snapshot={rawArrangement}
          initialIndex={arrangeDialog.selected}
          signatures={song.signatures ?? []}
          display={display}
          playing={playbackState === "playing"}
          range={[leftLocator, rightLocator]}
          onWrite={editArrangement}
          onLocate={setLocator}
          onScrub={(from, to) => void engineRef.current?.scrubArrangement(from, to)}
          onSeek={(tick, preview) => {
            if (!arrangeMode) handleToggleArrangeMode();
            if (preview) engineRef.current?.seekSongTick(tick, false);
            else handleSeekSong(tick);
          }}
          onCont={() => {
            if (!arrangeMode) handleToggleArrangeMode();
            handleCont();
          }}
          onStop={handleStop}
          onClose={() => setArrangeDialog(null)}
        />
      )}

      {/* Song Settings */}
      {showSongSettings && (
        <SongSettingsDialog
          signatures={song.signatures}
          fileTickScale={song.fileTickScale}
          timeSignature={song.timeSignature}
          transport={song.transport}
          ticksPerMeasure={song.ticksPerMeasure}
          previewMeter={previewMeter}
          onApply={(signature, transport, barTicks) => {
            editDocument((doc) => {
              const changed = signature[0] !== song.timeSignature[0] || signature[1] !== song.timeSignature[1];
              if (changed && !doc.setTimeSignature(signature[0], signature[1])) {
                setError(
                  "Time signature not changed: the song format cannot store that value",
                );
              }
              doc.setTransport(transport);
            });
            setCycleEnabled(transport.cycle);
            setAutodropEnabled(transport.autodrop);
            setClickEnabled(transport.playClick);
            setLeftLocator(transport.leftLocator);
            setRightLocator(transport.rightLocator);
            engineRef.current?.setCycle(transport.cycle);
            engineRef.current?.setAutodropEnabled(transport.autodrop);
            engineRef.current?.setCountInTicks(transport.countInTicks);
            setCountInBars(Math.round(transport.countInTicks / barTicks));
            engineRef.current?.setClickEnabled(transport.playClick);
            engineRef.current?.setLocators(
              transport.leftLocator,
              transport.rightLocator,
            );
            setShowSongSettings(false);
          }}
          onClose={() => setShowSongSettings(false)}
        />
      )}

      {/* Channel Map Editor */}
      {channelMapDialog && typeof channelMapDialog === "object" && channelMapDialog.step === "prompt" ? (
        <AutoMapPrompt
          songName={songName}
          originalPrograms={song.channelConfig.programs}
          plan={channelMapDialog.plan}
          onClose={() => setChannelMapDialog(null)}
          onReview={(mode) => setChannelMapDialog({ ...channelMapDialog, step: "review", mode })}
          onApply={(mode) => applyChannelMap(channelMapDialog.plan.map, mode)}
        />
      ) : channelMapDialog && (
        <ChannelMapEditor
          song={song}
          initialPort={selectedTrack?.params.port}
          outputIds={midi.portOutputIds.map(override => {
            const id = override ?? midi.selectedOutputId;
            return midi.outputs.some(out => out.id === id && out.state === "connected") ? id : null;
          })}
          exportHr16={(index, slot, sequence, number) => {
            const doc = docRef.current;
            if (!doc) throw new Error("Reopen the song before exporting a kit.");
            return doc.exportHr16Midi(index, slot, sequence, number);
          }}
          current={channelMap}
          review={typeof channelMapDialog === "object" ? channelMapDialog : undefined}
          startWithSuggestions={channelMapDialog === "auto"}
          sharedSource={communitySource}
          onApply={applyChannelMap}
          onClose={() => setChannelMapDialog(null)}
        />
      )}

      {/* MIDI Settings Panel */}
      {showMidiSettings && (
        <MidiSettingsPanel
          midi={midi}
          onClose={() => setShowMidiSettings(false)}
        />
      )}

      {/* Power-Tool Native <dialog> Modals */}
      {showStudioCheck && engineRef.current && (
        <StudioCheck
          engine={engineRef.current}
          song={song}
          doc={docRef.current}
          atariEnd={endingMode === "atari"}
          allowEnding={!loopEnabled && atariTiming && (arrangeMode || patternLengthOverride == null)}
          onEnding={(ending) => {
            engineRef.current?.setEndingMode("atari", ending);
            setEndingMode("atari");
            setShowStudioCheck(false);
            showNotice(ending ? "Using this recording’s final event tick for Atari limit." : "Using the fixed Atari limit.");
          }}
          midi={midi}
          tape={tape}
          busy={tracking || stepInputActive || clockState === "locked" || clockState === "waiting"}
          state={playbackState}
          onSettings={() => {
            setShowStudioCheck(false);
            setShowMidiSettings(true);
          }}
          onClose={() => setShowStudioCheck(false)}
        />
      )}
      {showNotepad && (
        <NotepadDialog
          open
          initialData={docRef.current?.notepad() ?? null}
          onSave={(lines) =>
            editDocument((doc) => {
              if (!doc.setNotepad(lines)) {
                setError(
                  "This song has no setup block to store Notepad (run File → Upgrade to 3.21 Format first)",
                );
              } else {
                showNotice("Saved Notepad into .SON");
              }
            })
          }
          onClose={() => setShowNotepad(false)}
        />
      )}

      {processDialog?.transform && docRef.current && (
        <TransformDialog
          doc={docRef.current}
          target={processDialog}
          onApply={(report) => {
            setProcessDialog(null);
            refreshFromDocument(activePatternRef.current);
            const count = report.tracks.length;
            const summary = [
              count ? `Updated ${count} ${count === 1 ? "track" : "tracks"}` : "",
              report.stored ? "Stored the Transform set" : "",
            ].filter(Boolean).join(". ");
            showNotice(`${summary}. Undo restores the full change.`);
          }}
          onClose={() => setProcessDialog(null)}
        />
      )}

      {processDialog && !processDialog.transform && docRef.current && (
        <ProcessDataDialog
          doc={docRef.current}
          target={processDialog}
          onApply={(report, change) => {
            setProcessDialog(null);
            refreshFromDocument(activePatternRef.current, true, change);
            showNotice(`Updated P${Math.floor(report.sourceSlot / 16) - 1} · T${report.sourceSlot % 16 + 1}. Track Undo is available.`);
          }}
          onClose={() => setProcessDialog(null)}
        />
      )}

      {showFittime && (
        <FittimeDialog
          open
          initialTempo={tempo}
          leftLocator={leftLocator}
          rightLocator={rightLocator}
          smpteFps={smpteFps}
          fileTickScale={song.fileTickScale || 1}
          onComputeEndTick={(st,code) =>
            docRef.current?.fittimeComputeEndTick(st,code) ?? st
          }
          onComputeTempo={(st, editedSmpte,code) =>
            docRef.current?.fittimeComputeTempo(st, editedSmpte,code) ?? st
          }
          onInsertTempoEvent={(st) => {
            if (!docRef.current || !selectedTrackTarget) return null;
            const res = docRef.current.fittimeInsertTempoEvent(
              st,
              selectedTrackTarget.pattern,
              selectedTrackTarget.track,
            );
            if (res) refreshFromDocument(activePatternIndex);
            return res;
          }}
          onSetSongTempo={(st) => {
            editDocument((doc) => {
              doc.fittimeSetSongTempo(st);
            });
            const nextBpm = st.tempo10000 / 10000;
            setTempo(nextBpm);
            engineRef.current?.setTempo(nextBpm);
          }}
          onClose={() => setShowFittime(false)}
        />
      )}

      {mapsDialog && docRef.current && (
        <MapsDialog
          open
          initialTab={mapsDialog}
          doc={docRef.current}
          onApplied={()=>{
            refreshFromDocument(activePatternRef.current);
            showNotice("Saved the maps to this song.");
          }}
          onClose={() => setMapsDialog(null)}
        />
      )}

      {copyDialog && selectedTrackTarget && (
        <CopyToolsDialog
          open
          initialTab={copyDialog}
          activePatternIndex={selectedTrackTarget.pattern}
          selectedTrackSlot={selectedTrackTarget.track}
          leftLocator={leftLocator}
          rightLocator={rightLocator}
          ticksPerMeasure={song.ticksPerMeasure}
          onTrackOp={(op, sPat, sTrk, dPat, dTrk) =>
            editDocument((doc) => {
              if (op === "copy") doc.copyTrack321(sPat, sTrk, dPat, dTrk, 1);
              else if (op === "swap") doc.swapTracks(sPat, sTrk, dPat, dTrk);
              else doc.mergeTracks(sPat, sTrk, dPat, dTrk);
              showNotice(
                `${op.toUpperCase()}: P${sPat} T${sTrk + 1} → P${dPat} T${dTrk + 1}`,
              );
            })
          }
          onSegmentCopy={(sPat, sTrk, dPat, dTrk, opts, allTracks, excludeMask) =>
            editDocument((doc) => {
              if (allTracks) {
                const count = doc.multiSegmentCopy(sPat, dPat, excludeMask, opts);
                showNotice(`Multi-Segment copied ${count} track(s)`);
              } else {
                doc.segmentCopy(sPat, sTrk, dPat, dTrk, opts);
                showNotice("Segment copied");
              }
            })
          }
          onPatternCopy={(sPat, dPat, t32, abort) =>
            editDocument((doc) => {
              if (!doc.copyPattern(sPat, dPat, t32, abort)) {
                setError("Pattern copy aborted (destination occupied)");
              } else {
                showNotice(`Copied Pattern ${sPat} → Pattern ${dPat}`);
              }
            })
          }
          onArrangeCopy={(opts) =>
            editDocument((doc) => {
              doc.arrangeCopy(opts);
              showNotice("Copied Arrange segment");
            })
          }
          onArrToPatt={(opts) =>
            editDocument((doc) => {
              const count = doc.arrToPatt(opts);
              showNotice(
                `Arr → Patt created ${count} track(s) in Pattern ${opts.dstPat}`,
              );
            })
          }
          onClose={() => setCopyDialog(null)}
        />
      )}

      {tempoSyncDialog && docRef.current && selectedTrackTarget && (
        <LiveTempo
          display={display}
          open
          doc={docRef.current}
          song={song}
          patternIndex={selectedTrackTarget.pattern}
          selectedTrack={selectedTrackTarget.track}
          smpteFps={smpteFps}
          leftLocator={leftLocator}
          rightLocator={rightLocator}
          isPlaying={playbackState === "playing"}
          initialTab={tempoSyncDialog}
          initialLearnMode={unitorLearnMode}
          tape={tape}
          onTape={startTape}
          touch={{
            ports:Array.from({length:6},(_,port)=>getMidiManager().getMidiOutputForPort(port)),
            output:touchRoute,
            connect:route=>engineRef.current?.setTouchRoute(route) ?? false,
            listen:startTriggers,
          }}
          onDocumentMutated={() => refreshFromDocument(activePatternIndex)}
          onTap={() => handleTempoTap()}
          onSeek={handleSeekSong}
          onClose={() => {
            setTempoSyncDialog(null);
            setUnitorLearnMode(null);
          }}
        />
      )}

      {memoryBank && memories && (
        <SongMemoriesDialog
          initial={memoryBank} memories={memories} entry={monitorEntry}
          pattern={activePatternIndex}
          signatures={song.signatures} scale={song.fileTickScale || 1}
          locators={{left:leftLocator,right:rightLocator}} upper={!!song.tracks32Mode}
          blocked={locatorBlock} recording={tracking}
          onUse={applyMemory} onClose={() => setMemoryBank(undefined)}
        />
      )}

      {keyWindow && docRef.current && (
        <KeyboardMacrosDialog
          doc={docRef.current} context={keyboardContext} initial={keyWindow}
          bindings={keyCommands.bindings} onUpgrade={handleUpgradeSon}
          onChange={() => refreshFromDocument(activePatternRef.current, true, "notation")}
          onClose={() => setKeyWindow(null)}
        />
      )}
      {rmgHyperDialog && docRef.current && (
        <RmgHyperDialog
          open
          doc={docRef.current}
          song={song}
          patternIndex={rmgHyperDialog.pattern}
          selectedTrack={rmgHyperDialog.track}
          initialTab={rmgHyperDialog.tab}
          quantizeMode={quantizeMode}
          playback={{
            display, timeline: rmgHyperDialog.timeline,
            pattern: rmgHyperDialog.displayedPattern, track: rmgHyperDialog.displayedTrack,
            playing: playbackState === "playing",
            blocked: recordingActive || recordArmed || punchActive || stepInputActive ||
              clockState === "locked" || clockState === "waiting",
            start: handleStart, cont: handleCont, stop: handleStop,
            paused: playbackState === "paused",
            programOverrides: channelMap?.overrides,
            sourceCount: channelMap?.config.channels.length,
            undo: handleUndoTrack,
            songTick: () => engineRef.current?.getSongTick() ?? display.snapshot().song,
            selectChain: chain => setRmgHyperDialog(prev => prev && ({
              ...prev, timeline: eventChain(prev.timeline, chain),
            })),
          }}
          cursor={rmgHyperDialog.cursor}
          onUpgrade={handleUpgradeSon}
          lastMidiMessage={midi.lastInputMessage}
          onSendMidi={handleSendRawMidi}
          onDocumentMutated={(change) => refreshFromDocument(activePatternRef.current, true, change)}
          onClose={() => setRmgHyperDialog(null)}
        />
      )}

      {showSysexEditor && docRef.current && selectedTrackTarget && (
        <SysexEditorDialog
          open
          doc={docRef.current}
          song={song}
          patternIndex={selectedTrackTarget.pattern}
          selectedTrack={selectedTrackTarget.track}
          local={!communitySource && !cloud}
          sysexEnabled={midi.sysexEnabled}
          onEnableSysex={midi.toggleSysex}
          onPause={() => engineRef.current?.pause()}
          onCheckJump={() => engineRef.current?.inspectSetupJump(
            selectedTrackTarget.pattern, selectedTrackTarget.track,
          ) ?? { reason: "The player is still loading." }}
          onPlayJump={async (plan, signal) => {
            const player = engineRef.current;
            if (!player || cloudRef.current || communitySource) throw new Error("Open a local song first.");
            await player.start(false, plan, signal);
            if (signal.aborted) return;
            if (player.getState() !== "playing") throw new Error("Playback did not start. Check the audio output.");
            const skipped = jumpSteps(plan).reduce((sum, step) => sum + step.attacks, 0);
            showNotice(`Atari setup replay · ${skipped} note starts skipped on this pass.`);
          }}
          onSendDump={(port, commands, status) =>
            engineRef.current?.sendDump(port, commands, status) ?? (() => {})
          }
          onDocumentMutated={() => refreshFromDocument(activePatternIndex)}
          onClose={() => setShowSysexEditor(false)}
        />
      )}

      {scoreLayoutDialog && docRef.current && (
        <ScoreLayoutDialog
          open
          doc={docRef.current}
          song={song}
          patternIndex={scoreLayoutDialog.pattern}
          selectedTrack={scoreLayoutDialog.track}
          initialTab={scoreLayoutDialog.tab}
          initialEvent={scoreLayoutDialog.event}
          localFonts={scoreFontFiles}
          onFontLoaded={(filename,font)=>setScoreFontFiles(current=>({...current,[filename]:font}))}
          onPrint={(layout, graphics)=>{
            if (scorePrintRef.current) return scorePrintRef.current(layout,graphics);
            const tr = displayTracks[selectedTrackIndex];
            if (!tr) throw new Error("Select a track before printing.");
            printScore({tracks:[tr],options:{staffMode:"auto",displayQuantize:0,keyFifths:null,written:true,
              fileTickScale:song.fileTickScale,arrangeTranspose:activeArrangeTranspose,graphics,typography:scoreTypography},
              signatures:song.signatures, ticksPerMeasure:song.ticksPerMeasure, totalTicks:scoreTotalTicks,
              trackMetaBySlot, printLayout:layout, songTitle:songName});
          }}
          onPrintSingleTracks={(layout, graphics) => {
            printSingleTracks(
              {
                tracks: displayTracks,
                options: {
                  staffMode: "auto",
                  displayQuantize: 0,
                  keyFifths: null,
                  written: true,
                  fileTickScale: song.fileTickScale,
                  arrangeTranspose: activeArrangeTranspose,
                  graphics,
                  typography: scoreTypography,
                },
                signatures: song.signatures,
                ticksPerMeasure: song.ticksPerMeasure,
                totalTicks: scoreTotalTicks,
                trackMetaBySlot,
                printLayout: layout,
                songTitle: songName,
              },
              displayTracks,
            );
          }}
          onDocumentMutated={(change) => refreshFromDocument(activePatternIndex,true,change)}
          onClose={() => setScoreLayoutDialog(null)}
        />
      )}

      {midiOptionsDialog && docRef.current && (
        <MidiOptionsDialog
          open
          doc={docRef.current}
          initialTab={midiOptionsDialog}
          activePatternIndex={activePatternIndex}
          selectedTrackIndex={selectedTrackIndex}
          tracks={song.tracks}
          remotePolling={remotePolling}
          onRemotePollingChange={setRemotePolling}
          onDocumentMutated={() => refreshFromDocument(activePatternIndex)}
          onClose={() => setMidiOptionsDialog(null)}
        />
      )}

      {showPatternOverview && docRef.current && (
        <PatternOverviewDialog
          open
          doc={docRef.current}
          activePatternIndex={activePatternIndex}
          onSelectPattern={handlePatternChange}
          onClose={() => setShowPatternOverview(false)}
        />
      )}

      {showParameterMode && (
        <ParameterModeDialog
          open
          patternIndex={activePatternIndex}
          patternName={song.patterns.find((p) => p.index === activePatternIndex)?.name || ""}
          tracks={song.tracks}
          mutedTracks={mutedTracks}
          soloedTracks={soloedTracks}
          delayInMs={!!songFlags?.delayInMsDisplay}
          onChangeParams={handleParamsChange}
          onLoopChange={handleLoopChange}
          onRenameTrack={handleRenameTrack}
          onToggleMute={handleToggleMute}
          onToggleSolo={handleToggleSolo}
          onQuantize={(idx, qIdx, scope) => {
            const tr = song.tracks[idx];
            if (!tr) return;
            const target = resolveTrackTarget(activePatternIndex, tr.trackIndex);
            applyTrackTiming(target.pattern, target.track, "quantize", qIdx, scope);
          }}
          onGroove={(idx, gVal, scope) => {
            const tr = song.tracks[idx];
            if (!tr) return;
            const target = resolveTrackTarget(activePatternIndex, tr.trackIndex);
            applyTrackTiming(target.pattern, target.track, "groove", gVal, scope);
          }}
          onOpenOutputFilter={(idx) => {
            selectTrack(idx);
            setShowParameterMode(false);
            setMidiOptionsDialog("outputFilter");
          }}
          onClose={() => setShowParameterMode(false)}
        />
      )}

      {showSignatureChanges && docRef.current && (
        <SignatureChangesDialog
          open
          signatures={song.signatures ?? []}
          ticksPerMeasure={song.ticksPerMeasure || 768}
          onChangeMeter={(tick, n, d) => {
            const doc = docRef.current;
            if (!doc) return false;
            const ok = tick === 0 ? doc.setTimeSignature(n, d) : doc.changeMeter(tick, n, d);
            if (ok) refreshFromDocument(activePatternIndex);
            return ok;
          }}
          onClose={() => setShowSignatureChanges(false)}
        />
      )}

      {takeDialog && docRef.current && (
        <SavedTakeDialog
          backupTarget={takeDialog === "undo" ? undefined : takeDialog}
          doc={docRef.current}
          filename={songFileName || songName || "SONG"}
          tempo={tempo}
          onClose={() => setTakeDialog(null)}
        />
      )}
      {grooveDesignDialog && docRef.current && (
        <GrooveDesignDialog
          open
          filename={songFileName || songName || "SONG"}
          doc={docRef.current}
          song={song}
          patternIndex={grooveDesignDialog.pattern}
          selectedTrack={grooveDesignDialog.track}
          tempo={tempo}
          initialMode={grooveDesignDialog.mode ?? quantizeMode}
          onQuantizeMode={changeQuantizeMode}
          initialTab={grooveDesignDialog.tab}
          initialIndex={grooveDesignDialog.index}
          initialScope={grooveDesignDialog.scope}
          audition={{
            playing: playbackState === "playing",
            positionLabel: formatNotatorPos(
              display.snapshot().pattern,
              song.signatures,
              song.fileTickScale || 1,
            ).formatted,
            cycleEnabled,
            canRecall: !!docRef.current?.transformHistory(),
            onStart: handleStart,
            onCont: handleCont,
            onStop: handleStop,
            onToggleCycle: handleToggleCycle,
            onRecall: handleUndoTrack,
          }}
          onApplied={(cmd) => rememberTiming(timingMemory.current, cmd)}
          onDocumentMutated={(change) => refreshFromDocument(activePatternRef.current, true, change)}
          onClose={() => setGrooveDesignDialog(null)}
        />
      )}

      {showMidiMixer && docRef.current && selectedTrackTarget && (
        <LiveMixer
          display={display}
          open
          doc={docRef.current}
          patternIndex={selectedTrackTarget.pattern}
          selectedTrack={selectedTrackTarget.track}
          onSendMidi={bytes => midi.sendRaw(bytes, 0)}
          onDocumentMutated={() => refreshFromDocument(activePatternIndex)}
          onClose={() => setShowMidiMixer(false)}
        />
      )}

      {/* Shared Prompt / Confirm Native Dialog */}
      <PromptConfirmDialog
        request={promptRequest}
        onClose={() => setPromptRequest(null)}
      />
    </div>
    </MouseUxProvider>
  );
}

export default function PlayerPage() {
  return (
    <Suspense fallback={<Launch page="player" />}>
      <PlayerContent />
    </Suspense>
  );
}
