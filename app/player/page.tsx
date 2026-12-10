"use client";

import {
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  Suspense,
  type ChangeEvent,
} from "react";
import { useSearchParams } from "next/navigation";
import { FileDropZone } from "@/components/ui/FileDropZone";
import { TransportBar } from "@/components/transport/TransportBar";
import { TransportControlsPanel } from "@/components/transport/TransportControlsPanel";
import { MemoizedTrackList as TrackList } from "@/components/tracks/TrackList";
import { TrackContextMenu } from "@/components/tracks/TrackContextMenu";
import { PianoRollEditor } from "@/components/tracks/PianoRollEditor";
import { NotationTimeline } from "@/components/tracks/NotationTimeline";
import { openSonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type {
  SongData,
  EditedNote,
  Track,
  TrackEvent as SonTrackEvent,
} from "@/lib/son-parser/types";
import { PlaybackEngine } from "@/lib/playback/engine";
import { EventListEditor } from "@/components/tracks/EventListEditor";
import { ArrangementEditor } from "@/components/tracks/ArrangementEditor";
import { SongSettingsDialog } from "@/components/tracks/SongSettingsDialog";
import { TrackParamsEditor } from "@/components/tracks/TrackParamsEditor";
import type {
  ArrangeEntryEdit,
  EventInfo,
  TrackParams,
} from "@/lib/son-parser/types";
import type { PlaybackState } from "@/lib/playback/engine";
import { downloadMidi } from "@/lib/midi/midi-file-export";
import { useAuth } from "@/lib/auth/AuthContext";
import { LoginModal } from "@/components/auth/LoginModal";
import { UserMenu } from "@/components/auth/UserMenu";
import { PublishModal } from "@/components/songs/PublishModal";
import { ChannelMapEditor } from "@/components/tracks/ChannelMapEditor";
import { downloadUserFile } from "@/lib/auth/api";
import { useMidi } from "@/lib/midi/use-midi";
import { getMidiManager } from "@/lib/midi/midi-manager";
import { MidiSettingsPanel } from "@/components/midi/MidiSettingsPanel";

/** Demo .SON files bundled from the /st directory */
const DEMO_FILES = [
  { name: "ALEXA'S.SON", path: "/demos/ALEXA'S.SON", desc: "Alexa's song" },
  { name: "AUTOLOAD.SON", path: "/demos/AUTOLOAD.SON", desc: "Autoload" },
  { name: "EXAMPLE.SON", path: "/demos/EXAMPLE.SON", desc: "Tutorial" },
  { name: "DRUMMAP.SON", path: "/demos/DRUMMAP.SON", desc: "Drum map" },
  { name: "POLYPHON.SON", path: "/demos/POLYPHON.SON", desc: "Polyphonic" },
  { name: "N_TUPLET.SON", path: "/demos/N_TUPLET.SON", desc: "N-tuplet" },
];

/** Map MIDI note number to name */
function midiNoteName(note: number): string {
  const names = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  return `${names[note % 12]}${Math.floor(note / 12) - 1}`;
}

function PlayerContent() {
  const { isAuthenticated } = useAuth();
  const searchParams = useSearchParams();

  // The open .SON file. `song` is a view of it, rebuilt after every edit.
  const docRef = useRef<SonDocument | null>(null);
  const [dirty, setDirty] = useState(false);
  const [song, setSong] = useState<SongData | null>(null);
  const [songName, setSongName] = useState("");
  const [songBuffer, setSongBuffer] = useState<ArrayBuffer | null>(null);
  const [songFileName, setSongFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);

  // Auth / Community UI state
  const [showLogin, setShowLogin] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [showChannelMap, setShowChannelMap] = useState(false);
  const [showMidiSettings, setShowMidiSettings] = useState(false);
  const [drumChannels, setDrumChannels] = useState<Set<number>>(new Set([9]));

  // MIDI state
  const midi = useMidi();

  // Playback state
  const [playbackState, setPlaybackState] = useState<PlaybackState>("stopped");
  const [currentTick, setCurrentTick] = useState(0);
  const [tempo, setTempo] = useState(120);

  // Track state
  // Mute and solo belong to a track (its file slot), as in the program, so
  // they follow the track from pattern to pattern and across chains.
  const [mutedSlots, setMutedSlots] = useState<Set<number>>(new Set());
  const [soloedSlots, setSoloedSlots] = useState<Set<number>>(new Set());
  const [activeTrackIndices, setActiveTrackIndices] = useState<Set<number>>(
    new Set(),
  );

  // ── Performance: high-frequency refs (avoid React re-renders) ──
  // The engine fires onPositionChange every 25ms. Instead of calling
  // setState each time (which re-renders the entire 1300-line component),
  // we write to refs and update React state at a throttled rate.
  const tickRef = useRef(0);
  const activeTracksRef = useRef<Set<number>>(new Set());
  const activeTrackTimers = useRef<Map<number, number>>(new Map());
  const rafIdRef = useRef(0);
  const lastDisplayUpdateRef = useRef(0);
  const [activePatternIndex, setActivePatternIndex] = useState(0);
  const [currentArrangementIndex, setCurrentArrangementIndex] = useState(0);
  // How QUANTIZE rounds; the program's default is Musical Quantize II.
  const [quantizeMode, setQuantizeMode] = useState(1);
  const [selectedTrackIndex, setSelectedTrackIndex] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [showTimeline, setShowTimeline] = useState(true);

  // Locator state (tick positions) — from original Notator right panel
  const [leftLocator, setLeftLocator] = useState(0);
  const [rightLocator, setRightLocator] = useState(0);
  const [cycleEnabled, setCycleEnabled] = useState(false);
  const [autodropEnabled, setAutodropEnabled] = useState(false);

  // Mobile panel navigation
  const [activePanel, setActivePanel] = useState<
    "arrange" | "tracks" | "info" | "transport"
  >("tracks");

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    trackIndex: number;
  } | null>(null);
  const [trackClipboard, setTrackClipboard] = useState(false);
  // Event list, arrangement and song settings dialogs
  const [eventList, setEventList] = useState<{
    track: number;
    name: string;
    events: EventInfo[];
  } | null>(null);
  const [arrangeEntries, setArrangeEntries] = useState<
    ArrangeEntryEdit[] | null
  >(null);
  const [showSongSettings, setShowSongSettings] = useState(false);

  // Piano roll editor state
  const [editingTrackIndex, setEditingTrackIndex] = useState<number | null>(
    null,
  );
  const [editorPlaybackState, setEditorPlaybackState] = useState<
    "stopped" | "playing" | "paused"
  >("stopped");
  const editorTickRef = useRef(0);
  const [editorCurrentTick, setEditorCurrentTick] = useState(0);
  const [editorLoopEnabled, setEditorLoopEnabled] = useState(false);
  const [editorLoopStart, setEditorLoopStart] = useState(-1);
  const [editorLoopEnd, setEditorLoopEnd] = useState(-1);
  const [editorSoloed, setEditorSoloed] = useState(false);

  // Refs
  const engineRef = useRef<PlaybackEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── rAF display loop: reads refs and updates React state at ~15fps ──
  useEffect(() => {
    let running = true;
    const DISPLAY_INTERVAL_MS = 66; // ~15fps for transport text

    const displayLoop = () => {
      if (!running) return;
      const now = performance.now();
      if (now - lastDisplayUpdateRef.current >= DISPLAY_INTERVAL_MS) {
        lastDisplayUpdateRef.current = now;
        const t = tickRef.current;
        setCurrentTick(t);
        setEditorCurrentTick(t);

        // Sync active track indices to React state for TrackList highlighting
        setActiveTrackIndices((prev) => {
          // Only update if the set actually changed
          const ref = activeTracksRef.current;
          if (prev.size === ref.size && [...prev].every((v) => ref.has(v))) {
            return prev; // same — skip re-render
          }
          return new Set(ref);
        });
      }
      rafIdRef.current = requestAnimationFrame(displayLoop);
    };
    rafIdRef.current = requestAnimationFrame(displayLoop);

    return () => {
      running = false;
      cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  // Initialize engine
  useEffect(() => {
    const engine = new PlaybackEngine();
    engine.setCallbacks({
      onStateChange: (state: PlaybackState) => {
        setPlaybackState(state);
        // Keep editor state in sync
        if (state === "stopped") setEditorPlaybackState("stopped");
        else if (state === "playing") setEditorPlaybackState("playing");
        else if (state === "paused") setEditorPlaybackState("paused");
      },
      onPositionChange: (tick: number) => {
        // HOT PATH — write to ref only, NO React setState here.
        // The rAF display loop reads this ref at ~15fps.
        tickRef.current = tick;
        editorTickRef.current = tick;
      },
      onTrackEvent: (trackIndex: number) => {
        // HOT PATH — mutate ref in-place, no React setState.
        // Direct DOM update for track row highlighting.
        activeTracksRef.current.add(trackIndex);

        // Schedule removal after 100ms via lightweight timer
        const prev = activeTrackTimers.current.get(trackIndex);
        if (prev) clearTimeout(prev);
        activeTrackTimers.current.set(
          trackIndex,
          window.setTimeout(() => {
            activeTracksRef.current.delete(trackIndex);
            activeTrackTimers.current.delete(trackIndex);
          }, 100),
        );
      },
      onPatternChange: (patternIndex: number) => {
        setActivePatternIndex(patternIndex);
        setSelectedTrackIndex(0);
        activeTracksRef.current.clear();
        setActiveTrackIndices(new Set());
        // Update the displayed song to show the new pattern's tracks
        setSong((prev) => {
          if (!prev) return prev;
          const pattern = prev.patterns.find((p) => p.index === patternIndex);
          if (!pattern) return prev;
          return {
            ...prev,
            tracks: pattern.tracks,
            totalTicks: pattern.totalTicks,
            activePatternIndex: patternIndex,
          };
        });
      },
      onArrangementChange: (arrangementIndex: number, patternIndex: number) => {
        setCurrentArrangementIndex(arrangementIndex);
        setActivePatternIndex(patternIndex);
      },
    });
    engineRef.current = engine;
    // Capture ref value before cleanup (React hooks lint rule)
    const timers = activeTrackTimers.current;
    return () => {
      engine.destroy();
      // Clear all active track timers
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
    };
  }, []);

  // Wire selected MIDI output to the PlaybackEngine
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const manager = getMidiManager();
    const midiOut = manager.getMidiOutputForEngine();
    engine.setMidiOutput(midiOut);
  }, [midi.selectedOutputId, midi.initialized]);

  // Global keyboard shortcuts (spacebar play/pause, etc.)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if piano roll editor is open (it has its own handler)
      if (editingTrackIndex !== null) return;
      // Don't intercept if user is typing in an input/textarea
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        const engine = engineRef.current;
        if (!engine) return;
        const state = engine.getState();
        if (state === "playing") {
          engine.pause();
        } else {
          engine.play();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editingTrackIndex]);

  // Load a .SON file
  const handleFileLoad = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      try {
        setError(null);
        const doc = await openSonDocument(buffer);
        // Closed below, once the engine has let go of it.
        const previous = docRef.current;
        docRef.current = doc;
        setDirty(false);
        setTrackClipboard(false);
        setEventList(null);
        setArrangeEntries(null);
        const parsed = { songData: doc.songData() };
        setSong(parsed.songData);
        setSongName(fileName.replace(/\.son$/i, ""));
        setSongBuffer(buffer.slice(0)); // Store a copy for publishing
        setSongFileName(fileName);
        setMutedSlots(new Set());
        setSoloedSlots(new Set());
        setActiveTrackIndices(new Set());
        setActivePatternIndex(parsed.songData.activePatternIndex);
        setCurrentArrangementIndex(0);
        setSelectedTrackIndex(0);

        if (engineRef.current) {
          engineRef.current.loadSong(parsed.songData, doc);
          engineRef.current.setTempo(parsed.songData.tempo);
        }
        previous?.close();
        setTempo(parsed.songData.tempo);
        if (parsed.songData.warnings.length > 0) {
          setError(parsed.songData.warnings.join(" "));
        }

        // Apply loop setting from SON file header
        const fileLoop = parsed.songData.headerConfig.loopEnabled;
        setLoopEnabled(fileLoop);
        engineRef.current?.setLoop(fileLoop);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to parse .SON file",
        );
        setSong(null);
      }
    },
    [],
  );

  // ── Auto-load file from query params ──
  useEffect(() => {
    const fileId = searchParams.get("file");
    const source = searchParams.get("source");

    if (fileId && !song && !loadingFile) {
      // Load user's file by ID
      setLoadingFile(true);
      downloadUserFile(fileId)
        .then(({ buffer, filename }) => {
          handleFileLoad(buffer, filename);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : "Failed to load file");
        })
        .finally(() => setLoadingFile(false));
    } else if (source === "shared" && !song && !loadingFile) {
      // Load shared file from sessionStorage
      const base64 = sessionStorage.getItem("notator_shared_file");
      const filename =
        sessionStorage.getItem("notator_shared_filename") || "Shared.SON";
      if (base64) {
        try {
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          handleFileLoad(bytes.buffer, filename);
          sessionStorage.removeItem("notator_shared_file");
          sessionStorage.removeItem("notator_shared_filename");
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Failed to load shared file",
          );
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Load a demo file
  const handleDemoLoad = useCallback(
    async (path: string, name: string) => {
      try {
        setError(null);
        const response = await fetch(path);
        if (!response.ok) throw new Error(`Failed to fetch demo file: ${name}`);
        const buffer = await response.arrayBuffer();
        handleFileLoad(buffer, name);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load demo file",
        );
      }
    },
    [handleFileLoad],
  );

  // File menu: trigger hidden file input (or native dialog in Electron)
  const handleLoadFileClick = useCallback(() => {
    // Use native Electron file dialog when available
    if (window.electronAPI?.isElectron) {
      window.electronAPI.openFileDialog().then((result) => {
        if (result) {
          handleFileLoad(result.buffer, result.filename);
        }
      });
      return;
    }
    fileInputRef.current?.click();
  }, [handleFileLoad]);

  // File menu: handle selected file
  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          handleFileLoad(reader.result, file.name);
        }
      };
      reader.readAsArrayBuffer(file);
      // Reset so the same file can be re-selected
      e.target.value = "";
    },
    [handleFileLoad],
  );

  // Transport controls
  const handlePlay = useCallback(() => engineRef.current?.play(), []);
  const handlePause = useCallback(() => engineRef.current?.pause(), []);
  const handleStop = useCallback(() => engineRef.current?.stop(), []);
  const handleSeek = useCallback((tick: number) => {
    engineRef.current?.seekTo(tick);
    tickRef.current = tick;
  }, []);
  const handleTempoChange = useCallback((bpm: number) => {
    setTempo(bpm);
    if (docRef.current) {
      docRef.current.setTempo(bpm);
      setDirty(true);
    }
    engineRef.current?.setTempo(bpm);
  }, []);

  // Toggle loop mode
  const handleToggleLoop = useCallback(() => {
    setLoopEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setLoop(next);
      return next;
    });
  }, []);

  // Toggle cycle mode (loop between locators)
  const handleToggleCycle = useCallback(() => {
    setCycleEnabled((prev) => {
      const next = !prev;
      if (next && rightLocator > leftLocator) {
        engineRef.current?.setLoop(true);
        engineRef.current?.setLoopRegion(leftLocator, rightLocator);
        setLoopEnabled(true);
      } else if (!next) {
        engineRef.current?.setLoopRegion(-1, -1);
      }
      return next;
    });
  }, [leftLocator, rightLocator]);

  // Toggle autodrop
  const handleToggleAutodrop = useCallback(() => {
    setAutodropEnabled((prev) => !prev);
  }, []);

  // Set left locator and update loop region if cycle is active
  const handleSetLeftLocator = useCallback(
    (tick: number) => {
      setLeftLocator(tick);
      if (cycleEnabled && rightLocator > tick) {
        engineRef.current?.setLoopRegion(tick, rightLocator);
      }
    },
    [cycleEnabled, rightLocator],
  );

  // Set right locator and update loop region if cycle is active
  const handleSetRightLocator = useCallback(
    (tick: number) => {
      setRightLocator(tick);
      if (cycleEnabled && tick > leftLocator) {
        engineRef.current?.setLoopRegion(leftLocator, tick);
      }
    },
    [cycleEnabled, leftLocator],
  );

  const songRef = useRef<SongData | null>(null);
  useEffect(() => {
    songRef.current = song;
  }, [song]);
  const arrangementIndexRef = useRef(0);
  useEffect(() => {
    arrangementIndexRef.current = currentArrangementIndex;
  }, [currentArrangementIndex]);

  // Re-read the document after an edit and hand the result to the UI and
  // the playback engine. The channel map is app state, so it is kept.
  const refreshFromDocument = useCallback((patternIndex: number) => {
    const doc = docRef.current;
    if (!doc) return;
    const data = doc.songData();
    const pattern = data.patterns[patternIndex] ?? data.patterns[0];
    // One object for both the UI and the engine. The channel map is app
    // state (the file has none), so the user's version is carried over.
    const next: SongData = {
      ...data,
      tracks: pattern.tracks,
      totalTicks: pattern.totalTicks,
      activePatternIndex: pattern.index,
      channelConfig: songRef.current?.channelConfig ?? data.channelConfig,
    };
    setSong(next);
    // Publishing and sharing use the buffer, so keep it in step with edits.
    setSongBuffer(doc.toBytes().slice().buffer);
    const engine = engineRef.current;
    if (engine) {
      engine.loadSong(next, doc);
      engine.setTempo(data.tempo);
      // loadSong rewinds to the first arrangement row; go back to where we were.
      const row = arrangementIndexRef.current;
      if (data.arrangement[row]?.patternIndex === pattern.index) {
        engine.jumpToArrangementEntry(row);
      } else {
        engine.setCurrentPattern(pattern.index);
      }
    }
    setDirty(true);
  }, []);

  // Save the song as a .SON file
  const handleSaveSon = useCallback(() => {
    const doc = docRef.current;
    if (!doc) return;
    const bytes = doc.toBytes();
    const base = (songFileName || songName || "SONG").replace(/\.son$/i, "");
    const blob = new Blob([bytes.slice().buffer], {
      type: "application/octet-stream",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.SON`;
    a.click();
    URL.revokeObjectURL(url);
    setSongBuffer(bytes.slice().buffer);
    setDirty(false);
  }, [songFileName, songName]);

  // Cmd/Ctrl+S saves the .SON file
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveSon();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSaveSon]);

  // Export as MIDI
  const handleExportMidi = useCallback(() => {
    const doc = docRef.current;
    if (!song || !doc) return;
    const midiData = doc.exportMidi(songName || "", song.channelConfig);
    const filename = (songName || "export").replace(/\s+/g, "_") + ".mid";
    downloadMidi(midiData, filename);
  }, [song, songName]);

  // Switch active pattern (from pattern list fallback)
  const handlePatternChange = useCallback(
    (patternIndex: number) => {
      if (!song || patternIndex < 0 || patternIndex >= song.patterns.length)
        return;

      // Use the engine's setCurrentPattern to properly switch without full stop/reload
      engineRef.current?.setCurrentPattern(patternIndex);

      // Update UI state
      const pattern = song.patterns[patternIndex];
      setSong((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: pattern.tracks,
          totalTicks: pattern.totalTicks,
          activePatternIndex: patternIndex,
        };
      });
      setActivePatternIndex(patternIndex);
      setSelectedTrackIndex(0);
      setActiveTrackIndices(new Set());
    },
    [song],
  );

  // Jump to a specific arrangement entry
  const handleArrangementJump = useCallback((arrangementIndex: number) => {
    if (!engineRef.current) return;
    engineRef.current.jumpToArrangementEntry(arrangementIndex);
  }, []);

  // Track controls
  const slotOf = useCallback(
    (index: number): number | null => song?.tracks[index]?.slot ?? null,
    [song],
  );

  const handleToggleMute = useCallback(
    (index: number) => {
      const slot = slotOf(index);
      if (slot === null) return;
      engineRef.current?.toggleMute(slot);
      setMutedSlots((prev) => {
        const next = new Set(prev);
        if (next.has(slot)) next.delete(slot);
        else next.add(slot);
        return next;
      });
    },
    [slotOf],
  );

  const handleToggleSolo = useCallback(
    (index: number) => {
      const slot = slotOf(index);
      if (slot === null) return;
      engineRef.current?.toggleSolo(slot);
      setSoloedSlots((prev) => {
        const next = new Set(prev);
        if (next.has(slot)) next.delete(slot);
        else next.add(slot);
        return next;
      });
    },
    [slotOf],
  );

  // Rows of the shown pattern that are muted / soloed.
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

  // Context menu trigger
  const handleTrackContextMenu = useCallback(
    (trackIndex: number, x: number, y: number) => {
      setContextMenu({ x, y, trackIndex });
    },
    [],
  );

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Open piano roll editor
  const handleOpenEditor = useCallback((trackIndex: number) => {
    setContextMenu(null);
    setEditingTrackIndex(trackIndex);
  }, []);

  // Save edited track from piano roll
  const handleSaveEditor = useCallback(
    (trackIndex: number, _events: SonTrackEvent[], notes: EditedNote[]) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (track && doc) {
        try {
          doc.setTrackNotes(activePatternIndex, track.trackIndex, notes);
          refreshFromDocument(activePatternIndex);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save track");
        }
      }
      setEditingTrackIndex(null);
    },
    [song, activePatternIndex, refreshFromDocument],
  );

  const handleCloseEditor = useCallback(() => {
    // Stop any editor playback
    const engine = engineRef.current;
    if (engine && editorPlaybackState !== "stopped") {
      engine.stop();
      engine.setLoopRegion(-1, -1);
    }
    setEditorPlaybackState("stopped");
    setEditorCurrentTick(0);
    setEditorLoopEnabled(false);
    setEditorLoopStart(-1);
    setEditorLoopEnd(-1);
    // Un-solo the track if it was soloed
    if (editorSoloed && editingTrackIndex !== null) {
      const slot = slotOf(editingTrackIndex);
      if (slot !== null) engineRef.current?.toggleSolo(slot);
    }
    setEditorSoloed(false);
    setEditingTrackIndex(null);
  }, [editorPlaybackState, editorSoloed, editingTrackIndex, slotOf]);

  // Editor note preview (supports chord: multiple notes at once)
  const activePreviewsRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const handlePreviewNote = useCallback(
    (note: number, velocity: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      const synth = engine.getSynth();
      engine.initSynth().then(() => {
        const channel = song?.tracks[editingTrackIndex ?? 0]?.channel ?? 0;

        // If this note is already previewing, stop it first
        const existingTimer = activePreviewsRef.current.get(note);
        if (existingTimer) {
          clearTimeout(existingTimer);
          synth.noteOff(channel, note);
        }

        synth.noteOn(channel, note, velocity);

        // Auto-stop after 250ms
        const timer = setTimeout(() => {
          synth.noteOff(channel, note);
          activePreviewsRef.current.delete(note);
        }, 250);
        activePreviewsRef.current.set(note, timer);
      });
    },
    [song, editingTrackIndex],
  );

  // Wire MIDI input to piano roll note preview
  useEffect(() => {
    if (editingTrackIndex === null) return;

    const manager = getMidiManager();
    const handleMidiInput = (...args: unknown[]) => {
      const msg = args[0] as import("@/lib/midi/midi-manager").MidiInputMessage;
      if (
        msg.type === "note_on" &&
        msg.note !== undefined &&
        msg.velocity !== undefined
      ) {
        handlePreviewNote(msg.note, msg.velocity);
      }
    };

    manager.on("midiMessage", handleMidiInput);
    return () => {
      manager.off("midiMessage", handleMidiInput);
    };
  }, [editingTrackIndex, handlePreviewNote]);

  // Editor playback controls
  const handleEditorPlay = useCallback(() => {
    engineRef.current?.play();
    setEditorPlaybackState("playing");
  }, []);

  const handleEditorPause = useCallback(() => {
    engineRef.current?.pause();
    setEditorPlaybackState("paused");
  }, []);

  const handleEditorStop = useCallback(() => {
    engineRef.current?.stop();
    setEditorPlaybackState("stopped");
    setEditorCurrentTick(0);
  }, []);

  const handleEditorSeek = useCallback((tick: number) => {
    engineRef.current?.seekTo(tick);
    // Set tickRef AFTER seekTo — seekTo clamps to pattern length via
    // onPositionChange, but the piano roll may display a wider range.
    // This prevents the rAF loop from snapping the cursor back.
    tickRef.current = tick;
    setEditorCurrentTick(tick);
  }, []);

  const handleEditorToggleLoop = useCallback(() => {
    setEditorLoopEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setLoop(next);
      return next;
    });
  }, []);

  const handleEditorSetLoopRegion = useCallback(
    (start: number, end: number) => {
      setEditorLoopStart(start);
      setEditorLoopEnd(end);
      engineRef.current?.setLoopRegion(start, end);
    },
    [],
  );

  const handleEditorToggleSolo = useCallback(() => {
    if (editingTrackIndex === null) return;
    const slot = slotOf(editingTrackIndex);
    if (slot === null) return;
    engineRef.current?.toggleSolo(slot);
    setEditorSoloed((prev) => !prev);
  }, [editingTrackIndex, slotOf]);

  // Export single track as MIDI
  const handleExportTrackMidi = useCallback(
    (trackIndex: number) => {
      const doc = docRef.current;
      const track = song?.tracks[trackIndex];
      if (!song || !doc || !track) return;
      const trackLabel = track.name || `Track ${trackIndex + 1}`;
      const midiData = doc.exportTrackMidi(
        activePatternIndex,
        track.trackIndex,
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

  // Run an edit on the document, then refresh the UI and the engine.
  const editDocument = useCallback(
    (edit: (doc: NonNullable<typeof docRef.current>) => void) => {
      const doc = docRef.current;
      if (!doc) return;
      try {
        edit(doc);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      refreshFromDocument(activePatternIndex);
    },
    [activePatternIndex, refreshFromDocument],
  );

  // Bring an older song to the form Notator SL 3.21 gives it on load
  const handleUpgradeSon = useCallback(() => {
    editDocument((doc) => {
      const report = doc.upgradeTo321();
      setError(
        report.changed
          ? null
          : "This song is already in Notator SL 3.21 format",
      );
      if (report.changed) setDirty(true);
    });
  }, [editDocument]);

  // Copy track to clipboard
  const handleCopyTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      setTrackClipboard(
        doc.copyTrackToClipboard(activePatternIndex, track.trackIndex),
      );
    },
    [song, activePatternIndex],
  );

  // Paste clipboard track onto target
  const handlePasteTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!track || !trackClipboard) return;
      editDocument((doc) => {
        doc.pasteTrack(activePatternIndex, track.trackIndex);
      });
    },
    [song, trackClipboard, activePatternIndex, editDocument],
  );

  // Delete track
  const handleDeleteTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!song || !track) return;
      editDocument((doc) => {
        doc.deleteTrack(activePatternIndex, track.trackIndex);
      });
      if (selectedTrackIndex >= song.tracks.length - 1) {
        setSelectedTrackIndex(Math.max(0, song.tracks.length - 2));
      }
    },
    [song, selectedTrackIndex, activePatternIndex, editDocument],
  );

  // Cut track (copy + delete)
  const handleCutTrack = useCallback(
    (trackIndex: number) => {
      handleCopyTrack(trackIndex);
      handleDeleteTrack(trackIndex);
    },
    [handleCopyTrack, handleDeleteTrack],
  );

  // Duplicate track into the pattern's first free track
  const handleDuplicateTrack = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      editDocument((doc) => {
        const copy = doc.copyTrackToPattern(
          activePatternIndex,
          track.trackIndex,
          activePatternIndex,
        );
        if (copy < 0)
          setError(`Pattern ${activePatternIndex} has no free track`);
      });
    },
    [song, activePatternIndex, editDocument],
  );

  // Track parameter box
  const handleParamsChange = useCallback(
    (trackIndex: number, params: TrackParams) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      editDocument((doc) =>
        doc.setTrackParams(activePatternIndex, track.trackIndex, params),
      );
    },
    [song, activePatternIndex, editDocument],
  );
  const handleLoopChange = useCallback(
    (trackIndex: number, beats: number) => {
      const track = song?.tracks[trackIndex];
      if (!track) return;
      editDocument((doc) => {
        doc.setTrackLoop(activePatternIndex, track.trackIndex, beats);
      });
    },
    [song, activePatternIndex, editDocument],
  );

  // Event list
  const handleOpenEventList = useCallback(
    (trackIndex: number) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      setEventList({
        track: track.trackIndex,
        name: track.name || `Track ${track.trackIndex + 1}`,
        events: doc.eventList(activePatternIndex, track.trackIndex),
      });
    },
    [song, activePatternIndex],
  );
  const editEvents = useCallback(
    (
      edit: (doc: NonNullable<typeof docRef.current>, track: number) => void,
    ) => {
      if (!eventList) return;
      const track = eventList.track;
      editDocument((doc) => edit(doc, track));
      const doc = docRef.current;
      if (doc) {
        setEventList({
          ...eventList,
          events: doc.eventList(activePatternIndex, track),
        });
      }
    },
    [eventList, activePatternIndex, editDocument],
  );

  // Arrangement
  const editArrangement = useCallback(
    (edit: (doc: NonNullable<typeof docRef.current>) => void) => {
      editDocument(edit);
      if (docRef.current) setArrangeEntries(docRef.current.arrangeEntries());
    },
    [editDocument],
  );

  // Rename track (8 char max enforced by TrackList)
  const handleRenameTrack = useCallback(
    (trackIndex: number, newName: string) => {
      const track = song?.tracks[trackIndex];
      const doc = docRef.current;
      if (!track || !doc) return;
      doc.renameTrack(activePatternIndex, track.trackIndex, newName);
      refreshFromDocument(activePatternIndex);
    },
    [song, activePatternIndex, refreshFromDocument],
  );

  // Move track to another pattern
  const handleMoveToPattern = useCallback(
    (trackIndex: number, targetPatternIndex: number) => {
      if (!song) return;
      const track = song.tracks[trackIndex];
      if (!track) return;

      const doc = docRef.current;
      if (!doc) return;
      const moved = doc.moveTrackToPattern(
        activePatternIndex,
        track.trackIndex,
        targetPatternIndex,
      );
      if (moved < 0) {
        setError(`Pattern ${targetPatternIndex} has no free track`);
        return;
      }
      refreshFromDocument(activePatternIndex);

      // Adjust selected track index if needed
      if (selectedTrackIndex >= song.tracks.length - 1) {
        setSelectedTrackIndex(Math.max(0, song.tracks.length - 2));
      }
    },
    [song, activePatternIndex, selectedTrackIndex, refreshFromDocument],
  );

  // Get selected track info
  const selectedTrack: Track | null = song?.tracks[selectedTrackIndex] ?? null;
  const noteOns =
    selectedTrack?.events.filter((e) => e.type === "note_on") ?? [];
  const noteOffs =
    selectedTrack?.events.filter((e) => e.type === "note_off") ?? [];
  const notes = noteOns.map((e) => (e as { note: number }).note);
  const minNote = notes.length ? Math.min(...notes) : 0;
  const maxNote = notes.length ? Math.max(...notes) : 0;

  // ═══════════════════════════════════════════════════════════════
  // Loading file from query param
  // ═══════════════════════════════════════════════════════════════
  if (loadingFile) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-notator-bg-deep">
        <div className="animate-pulse space-y-4 text-center">
          <span className="text-5xl">🎵</span>
          <p className="text-sm text-notator-text-muted">Loading song…</p>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // Loading state — show file upload
  // ═══════════════════════════════════════════════════════════════
  if (!song) {
    return (
      <div className="flex min-h-screen flex-col bg-notator-bg-deep">
        {/* Hidden file input for File > Load menu item */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".son,.SON"
          className="hidden"
          onChange={handleFileInputChange}
        />
        <TransportBar
          state={playbackState}
          currentTick={0}
          totalTicks={0}
          tempo={tempo}
          songName=""
          ticksPerMeasure={768}
          loopEnabled={loopEnabled}
          onPlay={handlePlay}
          onPause={handlePause}
          onStop={handleStop}
          onTempoChange={handleTempoChange}
          onToggleLoop={handleToggleLoop}
          onLoadFileClick={handleLoadFileClick}
          onDemoLoad={handleDemoLoad}
          onExportMidi={undefined}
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
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
          <div className="space-y-8">
            <div>
              <h1 className="mb-2 text-2xl font-bold text-notator-text">
                Load a Song
              </h1>
              <p className="mb-6 text-notator-text-muted">
                Open a Notator SL / Creator .SON file to begin playback
              </p>
              <FileDropZone onFileLoad={handleFileLoad} />
            </div>
            <div>
              <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-notator-text-dim">
                Or try a demo
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {DEMO_FILES.map(({ name, path, desc }) => (
                  <button
                    key={name}
                    onClick={() => handleDemoLoad(path, name)}
                    className="group rounded-lg border border-notator-border bg-notator-surface p-4 text-left transition-all hover:border-notator-accent/50 hover:bg-notator-surface-hover"
                    id={`demo-${name.replace(/\./g, "-")}`}
                  >
                    <div className="mb-1 text-sm font-medium text-notator-text group-hover:text-notator-accent">
                      {name}
                    </div>
                    <div className="text-xs text-notator-text-dim">{desc}</div>
                  </button>
                ))}
              </div>
            </div>
            {error && (
              <div className="rounded-lg border border-notator-red/30 bg-notator-red/10 p-4 text-sm text-notator-red">
                {error}
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // Main 3-panel layout (like the original Notator SL)
  //
  //  ┌─────────────┬────────────────────────┬──────────────┐
  //  │  ARRANGE    │  16-TRACK GRID         │  TRACK INFO  │
  //  │  (patterns) │  (name, status, ch)    │  (details)   │
  //  └─────────────┴────────────────────────┴──────────────┘
  // ═══════════════════════════════════════════════════════════════
  return (
    <div className="flex min-h-screen flex-col bg-notator-bg-deep">
      {/* Hidden file input for File > Load menu item */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".son,.SON"
        className="hidden"
        onChange={handleFileInputChange}
      />
      {/* Transport Bar (top) */}
      <TransportBar
        state={playbackState}
        currentTick={currentTick}
        rowTick={song.arrangement[currentArrangementIndex]?.tickPosition ?? 0}
        signatures={song.signatures}
        totalTicks={song.totalTicks}
        tempo={tempo}
        songName={dirty ? `${songName} *` : songName}
        ticksPerMeasure={song.ticksPerMeasure}
        loopEnabled={loopEnabled}
        onPlay={handlePlay}
        onPause={handlePause}
        onStop={handleStop}
        onTempoChange={handleTempoChange}
        onToggleLoop={handleToggleLoop}
        onLoadFileClick={handleLoadFileClick}
        onDemoLoad={handleDemoLoad}
        onExportMidi={handleExportMidi}
        onSaveSon={handleSaveSon}
        onUpgradeSon={song ? handleUpgradeSon : undefined}
        midiThruEnabled={midi.midiThruEnabled}
        midiOutputName={
          midi.selectedOutputId
            ? (midi.outputs.find((d) => d.id === midi.selectedOutputId)?.name ??
              null)
            : null
        }
        onToggleMidiThru={midi.toggleMidiThru}
        onMidiPanic={midi.panic}
        onOpenEventList={() => handleOpenEventList(selectedTrackIndex)}
        onOpenArrangement={() =>
          setArrangeEntries(docRef.current?.arrangeEntries() ?? [])
        }
        onOpenSongSettings={() => setShowSongSettings(true)}
        quantizeMode={quantizeMode}
        onQuantizeMode={setQuantizeMode}
        onTrackFunction={(kind) => {
          if (
            kind === "cut-and-move-pattern" ||
            kind === "insert-and-move-pattern"
          ) {
            // Every track of the pattern, between the locators.
            editDocument((doc) => {
              doc.trackFunction(activePatternIndex, 0, kind);
            });
            return;
          }
          const track = selectedTrack;
          if (!track) {
            setError("Select a track first");
            return;
          }
          const run = (fn: (doc: SonDocument) => void) => editDocument(fn);
          const pattern = activePatternIndex;
          const index = track.trackIndex;
          const simple = [
            "double-speed",
            "half-speed",
            "force-legato",
            "cut-inside-locators",
            "cut-outside-locators",
            "reverse-inside-locators",
          ];
          if (simple.includes(kind)) {
            run((doc) => {
              doc.trackFunction(pattern, index, kind);
            });
            return;
          }
          if (kind === "delete-short-notes") {
            const answer = window.prompt(
              "Delete notes shorter than (ticks, 192 = quarter note)",
              "12",
            );
            const ticks = Number(answer);
            if (answer === null || !Number.isFinite(ticks) || ticks < 1) return;
            run((doc) => {
              doc.trackFunction(pattern, index, kind, Math.round(ticks));
            });
            return;
          }
          if (kind === "delete-keep-events" || kind === "transform") {
            // The sets live in the song; this picks which one is current.
            const n = Number(window.prompt("Use which transform set (1-11)?", "1"));
            if (!Number.isInteger(n) || n < 1 || n > 11) return;
            run((doc) => {
              doc.trackFunction(pattern, index, kind, n - 1);
            });
            return;
          }
          if (kind === "mixdown" || kind === "check-duplicated") {
            run((doc) => {
              doc.trackFunction(pattern, index, kind);
            });
            return;
          }
          if (kind === "extract-channel") {
            const ch = Number(window.prompt("Extract which MIDI channel (1-16)?", "1"));
            if (!Number.isInteger(ch) || ch < 1 || ch > 16) return;
            const dst = Number(
              window.prompt("Into which empty track of this pattern (1-16)?", "16"),
            );
            if (!Number.isInteger(dst) || dst < 1 || dst > 16) return;
            run((doc) => {
              doc.trackFunction(pattern, index, kind, ((dst - 1) << 8) | ch);
            });
            return;
          }
          if (kind === "demix-channels") {
            const skip = window.confirm(
              "Channel n goes to track n of this pattern.\n" +
                "If a track is already in use: OK = skip it, Cancel = stop there",
            );
            run((doc) => {
              doc.trackFunction(pattern, index, kind, skip ? 1 : 0);
            });
            return;
          }
          if (kind === "overlap-correction") {
            const del = window.confirm(
              "Delete notes that start together with the previous note?\n" +
                "OK = delete them, Cancel = keep them",
            );
            run((doc) => {
              doc.trackFunction(pattern, index, kind, del ? 1 : 0);
            });
            return;
          }
          if (kind === "dynamic") {
            const g = track.params.groove;
            const groove = g > 127 ? g - 256 : g;
            if (groove < 1 || groove > 16) {
              setError("Dynamic needs a user groove (1-16) on the track");
              return;
            }
            run((doc) => {
              doc.dynamicTrack(activePatternIndex, track.trackIndex, groove);
            });
            return;
          }
          const answer = window.prompt(
            kind === "humanize"
              ? "Humanize: amount 1-100 (ticks of random shift)"
              : "Length in ticks (192 = quarter note, 48 = sixteenth)",
            kind === "humanize" ? "12" : "48",
          );
          const ticks = Number(answer);
          if (answer === null || !Number.isFinite(ticks) || ticks < 1) return;
          const ops = [
            "length-quantize",
            "length-quantize-min",
            "length-min",
            "length-max",
            "length-fixed",
            "length-add",
            "length-subtract",
          ];
          run((doc) => {
            if (kind === "humanize") {
              doc.humanizeTrack(activePatternIndex, track.trackIndex, ticks);
            } else {
              doc.lengthTrack(
                activePatternIndex,
                track.trackIndex,
                ops.indexOf(kind),
                Math.round(ticks),
              );
            }
          });
        }}
        onRenamePattern={() => {
          const current =
            song.patterns[activePatternIndex]?.name ??
            `Pattern ${activePatternIndex}`;
          const name = window.prompt(
            `Name of pattern ${activePatternIndex} (8 characters)`,
            current,
          );
          if (name === null) return;
          editDocument((doc) => {
            if (!doc.renamePattern(activePatternIndex, name.slice(0, 8))) {
              setError("This song has no setup block to hold pattern names");
            }
          });
        }}
        onOpenMidiSettings={() => setShowMidiSettings(true)}
      />

      {/* Mobile panel tabs — visible only below sm */}
      <div className="flex border-b border-notator-border bg-notator-surface sm:hidden">
        {(
          [
            { key: "arrange", label: "📋 Arrange" },
            { key: "tracks", label: "🎵 Tracks" },
            { key: "info", label: "ℹ️ Info" },
            { key: "transport", label: "🎛️ Controls" },
          ] as const
        ).map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setActivePanel(key)}
            className={`flex-1 px-3 py-2.5 text-xs font-bold transition-colors ${
              activePanel === key
                ? "border-b-2 border-notator-accent bg-notator-surface-active text-notator-accent"
                : "text-notator-text-dim hover:text-notator-text"
            }`}
            id={`panel-tab-${key}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 3-Panel body */}
      <div className="flex flex-1 overflow-hidden">
        {/* ─── LEFT PANEL: ARRANGE (Arrangement List) ─── */}
        <aside
          className={`flex w-full flex-shrink-0 flex-col border-r border-notator-border-bright bg-notator-panel sm:flex sm:w-72 ${
            activePanel === "arrange" ? "flex" : "hidden"
          }`}
        >
          {/* Panel header */}
          <div className="flex items-center justify-end border-b border-notator-border px-3 py-1.5">
            <button
              onClick={() => {
                engineRef.current?.stop();
                setSong(null);
                setSongName("");
              }}
              className="text-[10px] text-notator-text-dim hover:text-notator-accent"
              id="load-another-btn"
            >
              ✕
            </button>
          </div>

          {/* Arrangement list */}
          <div className="flex-1 overflow-y-auto">
            <table className="w-full font-mono text-[11px]">
              <thead className="sticky top-0 bg-notator-panel text-[10px] font-bold uppercase tracking-widest text-notator-text-dim">
                <tr className="border-b border-notator-border">
                  <th className="w-8 px-2 py-1 text-right font-bold">Bar</th>
                  <th className="px-2 py-1 text-left font-bold">Arrange</th>
                  <th className="w-5 py-1 text-center font-bold">a</th>
                  <th className="w-5 py-1 text-center font-bold">b</th>
                  <th className="w-5 py-1 text-center font-bold">c</th>
                  <th className="w-5 py-1 text-center font-bold">d</th>
                </tr>
              </thead>
              <tbody>
                {song.arrangement.length > 0
                  ? song.arrangement.map((entry, idx) => (
                      <tr
                        key={idx}
                        onClick={() => handleArrangementJump(idx)}
                        className={`cursor-pointer transition-colors ${
                          idx === currentArrangementIndex
                            ? "bg-notator-highlight text-white"
                            : entry.patternIndex === activePatternIndex
                              ? "bg-notator-surface-active text-notator-accent"
                              : "text-notator-text hover:bg-notator-surface-hover"
                        }`}
                        id={`arrange-row-${idx}`}
                      >
                        <td className="w-8 px-2 py-2.5 text-right text-notator-text-muted sm:py-1.5">
                          {entry.bar}
                        </td>
                        <td className="px-2 py-2.5 font-bold sm:py-1.5">
                          {entry.name}
                        </td>
                        <td className="w-5 py-2.5 text-center text-notator-text-dim sm:py-1.5">
                          {entry.columns.a || ""}
                        </td>
                        <td className="w-5 py-2.5 text-center text-notator-text-dim sm:py-1.5">
                          {entry.columns.b || ""}
                        </td>
                        <td className="w-5 py-2.5 text-center text-notator-text-dim sm:py-1.5">
                          {entry.columns.c || ""}
                        </td>
                        <td className="w-5 py-2.5 text-center text-notator-text-dim sm:py-1.5">
                          {entry.columns.d || ""}
                        </td>
                      </tr>
                    ))
                  : /* Fallback: show patterns directly if no arrangement */
                    song.patterns.map((pat, idx) => (
                      <tr
                        key={idx}
                        onClick={() => handlePatternChange(idx)}
                        className={`cursor-pointer transition-colors ${
                          idx === activePatternIndex
                            ? "bg-notator-highlight text-white"
                            : "text-notator-text hover:bg-notator-surface-hover"
                        }`}
                        id={`pattern-row-${idx}`}
                      >
                        <td className="w-8 px-2 py-2.5 text-right text-notator-text-muted sm:py-1.5">
                          {idx}
                        </td>
                        <td className="px-2 py-2.5 font-bold sm:py-1.5">
                          {pat.name}
                        </td>
                        <td className="w-6 px-2 py-2.5 text-right text-notator-text-dim sm:py-1.5">
                          {pat.tracks.length}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>

          {/* Bottom info */}
          <div className="border-t border-notator-border px-3 py-2 text-[10px] text-notator-text-dim">
            <div className="flex justify-between">
              <span>Patterns</span>
              <span className="text-notator-text-muted">
                {song.patterns.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Entries</span>
              <span className="text-notator-text-muted">
                {song.arrangement.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Bars</span>
              <span className="text-notator-text-muted">
                {song.arrangement.length > 0
                  ? song.arrangement[song.arrangement.length - 1].bar +
                    song.arrangement[song.arrangement.length - 1].length -
                    1
                  : Math.ceil(song.totalTicks / song.ticksPerMeasure)}
              </span>
            </div>
          </div>
        </aside>

        {/* ─── CENTER PANEL: TRACK GRID ─── */}
        <main
          className={`flex flex-1 flex-col overflow-hidden sm:flex ${
            activePanel === "tracks" ? "flex" : "hidden"
          }`}
        >
          {/* Status bar */}
          <div className="flex items-center gap-2 border-b border-notator-border bg-notator-surface px-3 py-1 text-[10px] sm:gap-3">
            <span className="hidden font-bold uppercase tracking-widest text-notator-text-dim sm:inline">
              Status
            </span>
            <span className="truncate font-bold text-notator-text">
              {songName}
            </span>
            <span className="hidden text-notator-text-dim sm:inline">
              {song.tracks.length} tracks
            </span>
            <span className="hidden text-notator-text-dim sm:inline">·</span>
            <span className="text-notator-accent">
              {song.patterns.find((p) => p.index === activePatternIndex)
                ?.name || `P${activePatternIndex}`}
            </span>
            <span className="ml-auto flex items-center gap-2">
              <button
                onClick={() => setShowTimeline((v) => !v)}
                className={`rounded px-2 py-0.5 text-[9px] font-bold ${
                  showTimeline
                    ? "bg-notator-accent/20 text-notator-accent"
                    : "bg-notator-bg/50 text-notator-text-dim"
                }`}
                id="toggle-timeline-btn"
              >
                {showTimeline ? "▼ SCORE" : "▶ SCORE"}
              </button>
              {song && isAuthenticated && (
                <button
                  onClick={() => setShowPublish(true)}
                  className="notator-btn rounded border-notator-green/50 px-2 py-0.5 text-[9px] text-notator-green transition-colors hover:border-notator-green hover:bg-notator-green/10"
                  id="publish-song-btn"
                >
                  🌍 Share
                </button>
              )}
              <button
                onClick={() => setShowChannelMap(true)}
                className="notator-btn rounded border-notator-accent/50 px-2 py-0.5 text-[9px] text-notator-accent transition-colors hover:border-notator-accent hover:bg-notator-accent/10"
                id="channel-map-btn"
              >
                🎹 MIDI Map
              </button>
              <UserMenu onLoginClick={() => setShowLogin(true)} />
            </span>
          </div>

          {/* Track grid */}
          <div className="flex-1 overflow-y-auto p-1 sm:p-2">
            <TrackList
              tracks={song.tracks}
              mutedTracks={mutedTracks}
              soloedTracks={soloedTracks}
              activeTrackIndices={activeTrackIndices}
              selectedTrackIndex={selectedTrackIndex}
              onToggleMute={handleToggleMute}
              onToggleSolo={handleToggleSolo}
              onSelectTrack={setSelectedTrackIndex}
              onTrackContextMenu={handleTrackContextMenu}
              onTrackDoubleClick={handleOpenEditor}
              onRenameTrack={handleRenameTrack}
            />
          </div>
        </main>

        {/* ─── RIGHT PANEL: TRACK INFO ─── */}
        <aside
          className={`flex w-full flex-shrink-0 flex-col border-l border-notator-border-bright bg-notator-panel sm:flex sm:w-48 ${
            activePanel === "info" ? "flex" : "hidden"
          }`}
        >
          {/* Panel header */}
          <div className="border-b border-notator-border px-3 py-1.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim">
              Track: {selectedTrackIndex + 1}
            </span>
          </div>

          {/* Track details */}
          <div className="flex-1 overflow-y-auto">
            {selectedTrack ? (
              <div className="space-y-0 text-[11px]">
                {/* Track properties — styled like the original's right panel */}
                {[{ label: "NAME", value: selectedTrack.name || "---" }].map(
                  ({ label, value }) => (
                    <div
                      key={label}
                      className="flex items-center justify-between border-b border-notator-border/30 px-3 py-1.5"
                    >
                      <span className="text-notator-text-dim">{label}</span>
                      <span className="font-bold tabular-nums text-notator-text">
                        {value}
                      </span>
                    </div>
                  ),
                )}

                {/* CHANNEL — clickable to open MIDI Map */}
                <div
                  className="flex cursor-pointer items-center justify-between border-b border-notator-border/30 px-3 py-1.5 transition-colors hover:bg-notator-surface-hover"
                  onClick={() => setShowChannelMap(true)}
                  title="Click to open MIDI Channel Map"
                  id="track-info-channel-link"
                >
                  <span className="text-notator-text-dim">CHANNEL</span>
                  <span className="font-bold tabular-nums text-notator-accent hover:underline">
                    {`${String.fromCharCode(65 + Math.floor(selectedTrack.channel / 16))} ${(selectedTrack.channel % 16) + 1}`}
                    <span className="ml-1 text-[9px] text-notator-text-dim">
                      ✎
                    </span>
                  </span>
                </div>

                <TrackParamsEditor
                  key={`${activePatternIndex}:${selectedTrack.trackIndex}`}
                  params={selectedTrack.params}
                  loopBeats={selectedTrack.params.loopLen}
                  disabled={selectedTrack.params.ghostOf !== 0}
                  onChange={(params) =>
                    handleParamsChange(selectedTrackIndex, params)
                  }
                  onLoopChange={(beats) =>
                    handleLoopChange(selectedTrackIndex, beats)
                  }
                  onQuantize={(index) =>
                    editDocument((doc) => {
                      const done = doc.quantizeTrack(
                        activePatternIndex,
                        selectedTrack.trackIndex,
                        index,
                        quantizeMode,
                      );
                      if (!done) {
                        setError(
                          "This song has no Adaptive Groove sets to quantize with",
                        );
                      }
                    })
                  }
                  onGroove={(groove) =>
                    editDocument((doc) => {
                      doc.grooveTrack(
                        activePatternIndex,
                        selectedTrack.trackIndex,
                        groove,
                      );
                    })
                  }
                />
                <div className="border-t border-notator-border/50 px-3 py-1.5">
                  <button
                    className="notator-btn w-full rounded border-notator-border px-2 py-1 text-[10px] text-notator-text-dim hover:text-notator-text"
                    onClick={() => handleOpenEventList(selectedTrackIndex)}
                    id="open-event-list"
                  >
                    Event List…
                  </button>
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
                  { label: "NOTES", value: String(noteOns.length) },
                  {
                    label: "RANGE",
                    value:
                      notes.length > 0
                        ? `${midiNoteName(minNote)}-${midiNoteName(maxNote)}`
                        : "---",
                  },
                  {
                    label: "VELOCITY",
                    value:
                      notes.length > 0
                        ? `${Math.min(...noteOns.map((e) => (e as { velocity: number }).velocity))}-${Math.max(...noteOns.map((e) => (e as { velocity: number }).velocity))}`
                        : "---",
                  },
                  {
                    label: "EVENTS",
                    value: String(selectedTrack.events.length),
                  },
                  { label: "NOTE ON", value: String(noteOns.length) },
                  { label: "NOTE OFF", value: String(noteOffs.length) },
                ].map(({ label, value }) => (
                  <div
                    key={label}
                    className="flex items-center justify-between border-b border-notator-border/30 px-3 py-1.5"
                  >
                    <span className="text-notator-text-dim">{label}</span>
                    <span className="font-bold tabular-nums text-notator-text">
                      {value}
                    </span>
                  </div>
                ))}

                {/* Track config details (MIDI port, filters, note range) */}
                {selectedTrack.trackConfig && (
                  <>
                    <div className="border-t border-notator-border px-3 py-1.5">
                      <span className="text-[9px] font-bold uppercase tracking-widest text-notator-text-dim">
                        Config
                      </span>
                    </div>
                    {[
                      {
                        label: "PORT",
                        value:
                          selectedTrack.trackConfig.midiPort > 0
                            ? String(selectedTrack.trackConfig.midiPort)
                            : "---",
                      },
                      {
                        label: "NOTE FILT",
                        value: `${selectedTrack.trackConfig.noteRangeLow || "---"}-${selectedTrack.trackConfig.noteRangeHigh || "---"}`,
                      },
                    ].map(({ label, value }) => (
                      <div
                        key={label}
                        className="flex items-center justify-between border-b border-notator-border/30 px-3 py-1"
                      >
                        <span className="text-notator-text-dim text-[10px]">
                          {label}
                        </span>
                        <span className="font-bold tabular-nums text-notator-text text-[10px]">
                          {value}
                        </span>
                      </div>
                    ))}
                    {/* Event type filters */}
                    <div className="px-3 py-1">
                      <div className="flex flex-wrap gap-1">
                        {(
                          [
                            [
                              "NOTE",
                              !selectedTrack.trackConfig.filters.noteFilter,
                            ],
                            [
                              "AT",
                              !selectedTrack.trackConfig.filters
                                .aftertouchFilter,
                            ],
                            ["CC", !selectedTrack.trackConfig.filters.ccFilter],
                            [
                              "PC",
                              !selectedTrack.trackConfig.filters.programFilter,
                            ],
                            [
                              "CP",
                              !selectedTrack.trackConfig.filters
                                .channelPressureFilter,
                            ],
                            [
                              "PW",
                              !selectedTrack.trackConfig.filters
                                .pitchWheelFilter,
                            ],
                            [
                              "SX",
                              !selectedTrack.trackConfig.filters.sysexFilter,
                            ],
                          ] as [string, boolean][]
                        ).map(([label, enabled]) => (
                          <span
                            key={label}
                            className={`rounded px-1 py-0.5 text-[8px] font-bold ${
                              enabled
                                ? "bg-notator-accent/20 text-notator-accent"
                                : "bg-notator-bg/50 text-notator-text-dim line-through"
                            }`}
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* Mute / Solo controls */}
                <div className="border-t border-notator-border px-3 py-3">
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleToggleMute(selectedTrackIndex)}
                      className={`notator-btn flex-1 rounded px-2 py-1.5 text-[10px] ${
                        mutedTracks.has(selectedTrackIndex)
                          ? "border-notator-red bg-notator-red/20 text-notator-red"
                          : "border-notator-border text-notator-text-dim hover:text-notator-text"
                      }`}
                      id="detail-mute"
                    >
                      MUTE
                    </button>
                    <button
                      onClick={() => handleToggleSolo(selectedTrackIndex)}
                      className={`notator-btn flex-1 rounded px-2 py-1.5 text-[10px] ${
                        soloedTracks.has(selectedTrackIndex)
                          ? "border-notator-amber bg-notator-amber/20 text-notator-amber"
                          : "border-notator-border text-notator-text-dim hover:text-notator-text"
                      }`}
                      id="detail-solo"
                    >
                      SOLO
                    </button>
                  </div>
                </div>

                {/* Channel config overview — clickable to open MIDI Map */}
                <div
                  className="cursor-pointer border-t border-notator-border px-3 py-1.5 transition-colors hover:bg-notator-surface-hover"
                  onClick={() => setShowChannelMap(true)}
                  title="Click to edit MIDI Channel Map"
                  id="channel-config-header-link"
                >
                  <span className="text-[9px] font-bold uppercase tracking-widest text-notator-accent">
                    Channel {(selectedTrack.channel % 16) + 1}
                    <span className="ml-1 text-notator-text-dim">✎</span>
                  </span>
                </div>
                {[
                  {
                    label: "PROGRAM",
                    value:
                      song.channelConfig.programs[
                        selectedTrack.channel % 16
                      ] !== undefined
                        ? String(
                            song.channelConfig.programs[
                              selectedTrack.channel % 16
                            ],
                          )
                        : "---",
                  },
                  {
                    label: "VOLUME",
                    value:
                      song.channelConfig.volumes[selectedTrack.channel % 16] !==
                      undefined
                        ? String(
                            song.channelConfig.volumes[
                              selectedTrack.channel % 16
                            ],
                          )
                        : "---",
                  },
                  {
                    label: "PAN",
                    value:
                      song.channelConfig.pans[selectedTrack.channel % 16] !==
                      undefined
                        ? String(
                            song.channelConfig.pans[selectedTrack.channel % 16],
                          )
                        : "---",
                  },
                ].map(({ label, value }) => (
                  <div
                    key={label}
                    className="flex items-center justify-between border-b border-notator-border/30 px-3 py-1"
                  >
                    <span className="text-notator-text-dim text-[10px]">
                      {label}
                    </span>
                    <span className="font-bold tabular-nums text-notator-text text-[10px]">
                      {value}
                    </span>
                  </div>
                ))}

                {/* Song config (from extended header) */}
                <div className="border-t border-notator-border px-3 py-1.5">
                  <span className="text-[9px] font-bold uppercase tracking-widest text-notator-text-dim">
                    Song Config
                  </span>
                </div>
                {[
                  {
                    label: "QUANTIZE",
                    value: String(
                      song.headerConfig.quantizeValue || song.ticksPerMeasure,
                    ),
                  },
                  {
                    label: "LOOP",
                    value: song.headerConfig.loopEnabled ? "ON" : "OFF",
                  },
                  {
                    label: "CLICK",
                    value: song.headerConfig.clickTrack ? "ON" : "OFF",
                  },
                  {
                    label: "PRECOUNT",
                    value:
                      song.headerConfig.precountBars > 0
                        ? String(song.headerConfig.precountBars)
                        : "---",
                  },
                  {
                    label: "GROUP",
                    value: (() => {
                      const g = song.trackGroups.groups[selectedTrackIndex];
                      return g !== undefined && g > 0 ? String(g) : "---";
                    })(),
                  },
                ].map(({ label, value }) => (
                  <div
                    key={label}
                    className="flex items-center justify-between border-b border-notator-border/30 px-3 py-1"
                  >
                    <span className="text-notator-text-dim text-[10px]">
                      {label}
                    </span>
                    <span className="font-bold tabular-nums text-notator-text text-[10px]">
                      {value}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 text-[11px] text-notator-text-dim">
                No track selected
              </div>
            )}
          </div>
        </aside>

        {/* ─── 4TH COLUMN: TRANSPORT CONTROLS (original Notator right panel) ─── */}
        <aside
          className={`flex w-full flex-shrink-0 flex-col border-l border-notator-border-bright bg-notator-panel lg:flex lg:w-44 ${
            activePanel === "transport" ? "flex" : "hidden"
          }`}
        >
          <div className="border-b border-notator-border px-3 py-1.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim">
              Controls
            </span>
          </div>
          <div className="flex-1 overflow-y-auto">
            <TransportControlsPanel
              currentTick={currentTick}
              ticksPerMeasure={song.ticksPerMeasure}
              ticksPerBeat={song.ticksPerBeat}
              totalTicks={song.totalTicks}
              leftLocator={leftLocator}
              rightLocator={rightLocator}
              cycleEnabled={cycleEnabled}
              autodropEnabled={autodropEnabled}
              playbackState={playbackState}
              selectedTrackIndex={selectedTrackIndex}
              onSetLeftLocator={handleSetLeftLocator}
              onSetRightLocator={handleSetRightLocator}
              onToggleCycle={handleToggleCycle}
              onToggleAutodrop={handleToggleAutodrop}
              onSeek={handleSeek}
              onPlay={handlePlay}
              onPause={handlePause}
              onStop={handleStop}
              onEdit={handleOpenEditor}
            />
          </div>
        </aside>
      </div>

      {/* ─── BOTTOM PANEL: NOTATION TIMELINE ─── */}
      {showTimeline && (
        <div className="border-t border-notator-border-bright bg-notator-bg">
          <NotationTimeline
            tracks={song.tracks}
            ticksPerMeasure={song.ticksPerMeasure}
            ticksPerBeat={song.ticksPerBeat}
            totalTicks={song.totalTicks}
            currentTick={currentTick}
            selectedTrackIndex={selectedTrackIndex}
            isPlaying={playbackState === "playing"}
            onSeek={handleSeek}
          />
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="border-t border-notator-red/30 bg-notator-red/10 px-4 py-2 text-sm text-notator-red">
          {error}
        </div>
      )}

      {/* Track Context Menu */}
      {contextMenu && (
        <TrackContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          trackIndex={contextMenu.trackIndex}
          trackName={
            song.tracks[contextMenu.trackIndex]?.name ||
            `Track ${contextMenu.trackIndex + 1}`
          }
          isMuted={mutedTracks.has(contextMenu.trackIndex)}
          isSoloed={soloedTracks.has(contextMenu.trackIndex)}
          patterns={song.patterns.map((p, i) => ({
            index: i,
            name: p.name || `Pattern ${i + 1}`,
          }))}
          activePatternIndex={activePatternIndex}
          hasClipboard={trackClipboard}
          onEdit={() => handleOpenEditor(contextMenu.trackIndex)}
          onExportMidi={() => handleExportTrackMidi(contextMenu.trackIndex)}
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
          onClose={handleCloseContextMenu}
        />
      )}

      {/* Piano Roll Editor */}
      {editingTrackIndex !== null && song.tracks[editingTrackIndex] && (
        <PianoRollEditor
          track={song.tracks[editingTrackIndex]}
          trackIndex={editingTrackIndex}
          ticksPerBeat={song.ticksPerBeat}
          ticksPerMeasure={song.ticksPerMeasure}
          totalTicks={song.totalTicks}
          currentTick={editorCurrentTick}
          isPlaying={editorPlaybackState === "playing"}
          loopEnabled={editorLoopEnabled}
          loopStart={editorLoopStart}
          loopEnd={editorLoopEnd}
          onSave={handleSaveEditor}
          onClose={handleCloseEditor}
          onPreviewNote={handlePreviewNote}
          onSeek={handleEditorSeek}
          onPlay={handleEditorPlay}
          onPause={handleEditorPause}
          onStop={handleEditorStop}
          onToggleLoop={handleEditorToggleLoop}
          onSetLoopRegion={handleEditorSetLoopRegion}
          isSoloed={editorSoloed}
          onToggleSolo={handleEditorToggleSolo}
        />
      )}

      {/* Auth & Publish Modals */}
      <LoginModal isOpen={showLogin} onClose={() => setShowLogin(false)} />
      <PublishModal
        isOpen={showPublish}
        onClose={() => setShowPublish(false)}
        songBuffer={songBuffer}
        songFileName={songFileName}
      />

      {/* Event List */}
      {eventList && song && (
        <EventListEditor
          trackName={eventList.name}
          events={eventList.events}
          ticksPerBeat={song.ticksPerBeat}
          ticksPerMeasure={song.ticksPerMeasure}
          onUpdate={(index, change) =>
            editEvents((doc, track) => {
              doc.updateEvent(activePatternIndex, track, index, change);
            })
          }
          onInsert={(status, tick, data1, data2, channel) =>
            editEvents((doc, track) => {
              doc.insertEvent(
                activePatternIndex,
                track,
                status,
                tick,
                data1,
                data2,
                channel,
              );
            })
          }
          onDelete={(index) =>
            editEvents((doc, track) => {
              doc.deleteEvent(activePatternIndex, track, index);
            })
          }
          onInsertSymbol={(sym) =>
            editEvents((doc, track) => {
              const at = doc.addSymbol(
                activePatternIndex,
                track,
                sym.subtype,
                sym.tick,
                sym.value,
                0,
                sym.text,
                sym.lengthTicks,
                sym.kind,
              );
              if (at < 0)
                setError(
                  "That symbol cannot be stored (text must be plain ASCII, at most 80 characters)",
                );
            })
          }
          onSymbolText={(index, text) =>
            editEvents((doc, track) => {
              if (!doc.setSymbolText(activePatternIndex, track, index, text))
                setError(
                  "Symbol text must be plain ASCII, at most 80 characters",
                );
            })
          }
          onClose={() => setEventList(null)}
        />
      )}

      {/* Arrangement */}
      {arrangeEntries && song && (
        <ArrangementEditor
          entries={arrangeEntries}
          ticksPerMeasure={song.ticksPerMeasure}
          onUpdate={(index, entry) =>
            editArrangement((doc) => {
              doc.updateArrangeEntry(index, entry);
            })
          }
          onInsert={(entry) =>
            editArrangement((doc) => {
              doc.insertArrangeEntry(entry);
            })
          }
          onDelete={(index) =>
            editArrangement((doc) => {
              doc.deleteArrangeEntry(index);
            })
          }
          onClose={() => setArrangeEntries(null)}
        />
      )}

      {/* Song Settings */}
      {showSongSettings && song && (
        <SongSettingsDialog
          timeSignature={song.timeSignature}
          transport={song.transport}
          ticksPerMeasure={song.ticksPerMeasure}
          onApply={(signature, transport) => {
            editDocument((doc) => {
              if (!doc.setTimeSignature(signature[0], signature[1])) {
                setError(
                  "Time signature not changed: the song format cannot store that value",
                );
              }
              doc.setTransport(transport);
            });
            setLoopEnabled(transport.cycle);
            engineRef.current?.setLoop(transport.cycle);
            setShowSongSettings(false);
          }}
          onClose={() => setShowSongSettings(false)}
        />
      )}

      {/* Channel Map Editor */}
      {showChannelMap && song && (
        <ChannelMapEditor
          channelConfig={song.channelConfig}
          instrumentNames={song.instrumentNames}
          drumChannels={drumChannels}
          onApply={(config, newDrumChannels) => {
            // Update song state with new channel config
            setSong((prev) =>
              prev
                ? {
                    ...prev,
                    channelConfig: config,
                  }
                : prev,
            );
            setDrumChannels(newDrumChannels);
            // Apply to the playback engine
            engineRef.current?.applyChannelConfig(config, newDrumChannels);
            setShowChannelMap(false);
          }}
          onClose={() => setShowChannelMap(false)}
        />
      )}

      {/* MIDI Settings Panel */}
      {showMidiSettings && (
        <MidiSettingsPanel
          midi={midi}
          onClose={() => setShowMidiSettings(false)}
        />
      )}
    </div>
  );
}

export default function PlayerPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-notator-bg-deep">
          <div className="animate-pulse text-notator-text-muted text-sm">
            Loading…
          </div>
        </div>
      }
    >
      <PlayerContent />
    </Suspense>
  );
}
