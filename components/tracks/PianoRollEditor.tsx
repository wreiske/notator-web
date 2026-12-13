"use client";

import { StepInputBar, type StepHost } from "@/components/tracks/StepInputBar";

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import {
  Eraser,
  Hand,
  MousePointer2,
  Pause,
  Pencil,
  Play,
  Repeat2,
  Square,
} from "lucide-react";
import { midiNoteName as noteName } from "@/lib/notator/format";
import { ticksToPosition } from "@/lib/son-parser/types";
import { useCanvasColors } from "./useCanvasColors";
import { RollNoteInspector } from "./RollNoteInspector";
import type { RollNote } from "@/lib/son-parser/types";
import {
  loopHitCount,
  loopInstances,
  moveNote,
  rollNotes,
  copyNotes,
  sourceTick,
  sourceToEntry,
  rollEdits,
  type PianoRollTarget,
  type EditorNote,
} from "@/lib/notator/piano-roll";

type Tool = "pointer" | "draw" | "erase" | "pan";

interface SnapOption {
  label: string;
  divisor: number; // fraction of a beat (1 = beat, 2 = 1/8, 4 = 1/16, etc.)
}

const SNAP_OPTIONS: SnapOption[] = [
  { label: "1/1", divisor: 0.25 },
  { label: "1/2", divisor: 0.5 },
  { label: "1/4", divisor: 1 },
  { label: "1/8", divisor: 2 },
  { label: "1/16", divisor: 4 },
  { label: "1/32", divisor: 8 },
  { label: "1/64", divisor: 16 },
  { label: "1/6", divisor: 1.5 },
  { label: "1/12", divisor: 3 },
  { label: "1/24", divisor: 6 },
  { label: "1/48", divisor: 12 },
  { label: "1/96", divisor: 24 },
  { label: "1 tick", divisor: 0 },
];

// ═══════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════

function isBlackKey(n: number): boolean {
  return [1, 3, 6, 8, 10].includes(n % 12);
}

// Resizing a canvas reallocates the entire backing store. Reuse it on
// horizontal scroll and whenever the notes or selection change.
function prepareCanvas(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
) {
  if (!canvas) return null;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const GUTTER_WIDTH = 52;
function clipLane(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(GUTTER_WIDTH, 0, width - GUTTER_WIDTH, height);
  ctx.clip();
}

interface PianoRollEditorProps {
  stepHost?: StepHost;
  target: PianoRollTarget;
  sound?: string;
  error?: string;
  ticksPerBeat: number;
  ticksPerMeasure: number;
  currentTick: number;
  isPlaying: boolean;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number;
  onSave: (notes: RollNote[]) => void;
  onClose: () => void;
  onPreviewNote?: (note: number, velocity: number) => void;
  onSeek?: (tick: number) => void;
  onPlay?: (draft?: RollNote[]) => void;
  onPause?: () => void;
  onStop?: () => void;
  onToggleLoop?: () => void;
  onSetLoopRegion?: (start: number, end: number) => void;
  isMuted?: boolean;
  onToggleMute?: () => void;
  isSoloed?: boolean;
  onToggleSolo?: () => void;
}

export function PianoRollEditor({
  stepHost,
  target,
  sound,
  error,
  ticksPerBeat,
  ticksPerMeasure,
  currentTick: entryTick,
  isPlaying,
  loopEnabled,
  loopStart,
  loopEnd,
  onSave,
  onClose,
  onPreviewNote,
  onSeek,
  onPlay: playDraft,
  onPause,
  onStop,
  onToggleLoop,
  onSetLoopRegion,
  isMuted = false,
  onToggleMute,
  isSoloed = false,
  onToggleSolo,
}: PianoRollEditorProps) {
  const colors = useCanvasColors();
  const { track, length: entryLength, offset } = target;
  const { roll } = target;
  const scale = roll.fileTickScale;
  const linked = roll.sourceSlot !== track.slot;
  const [editSource, setEditSource] = useState(false);
  const readOnly = linked && !editSource;
  const [clipboard, setClipboard] = useState<EditorNote[]>([]);
  const [showSource, setShowSource] = useState(false);
  const loop = showSource ? 0 : track.loopTicks;
  // Keep one editable note per file event, even when the same ID is painted
  // many times. Events beyond the loop marker are retained in Source.
  const [initialNotes] = useState(() =>
    rollNotes(roll, track.loopTicks || entryLength),
  );
  const [notes, setNotes] = useState(initialNotes);
  const editableNotes = useMemo(
    () => (loop ? notes.filter((n) => n.startTick < loop) : notes),
    [loop, notes],
  );
  const hitCount = useMemo(
    () => loopHitCount(editableNotes, loop, entryLength, offset),
    [editableNotes, loop, entryLength, offset],
  );
  const totalTicks = useMemo(
    () =>
      loop
        ? entryLength
        : notes.reduce(
            (end, n) => Math.max(end, n.endTick),
            track.loopTicks || Math.max(1, entryLength + offset),
          ),
    [entryLength, loop, notes, offset, track.loopTicks],
  );
  const currentTick = loop
    ? entryTick
    : sourceTick(entryTick + offset, track.loopTicks);
  const isDirty = notes !== initialNotes;
  const onPlay = useCallback(
    () => playDraft?.(isDirty ? rollEdits(notes, roll) : undefined),
    [isDirty, notes, playDraft, roll],
  );
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [tool, setTool] = useState<Tool>("pointer");
  const [snapIndex, setSnapIndex] = useState(3); // default 1/8
  const [mobileInspector, setMobileInspector] = useState(false);

  // ─── Undo / Redo history ──────────────────────────────────────────
  type HistoryEntry = { notes: EditorNote[]; label: string; timestamp: number };
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const MAX_HISTORY = 50;

  // Snapshot current notes before a mutation
  const pushHistory = useCallback(
    (label: string) => {
      setUndoStack((prev) => {
        const entry: HistoryEntry = {
          notes,
          label,
          timestamp: Date.now(),
        };
        const next = [...prev, entry];
        if (next.length > MAX_HISTORY) next.shift();
        return next;
      });
      setRedoStack([]); // clear redo on new action
    },
    [notes],
  );

  const undo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = [...undoStack];
    const entry = prev.pop()!;
    setUndoStack(prev);
    // Push current state to redo
    setRedoStack((r) => [
      ...r,
      {
        notes,
        label: entry.label,
        timestamp: Date.now(),
      },
    ]);
    setNotes(entry.notes);
    setSelectedIds(new Set());
  }, [undoStack, notes]);

  const redo = useCallback(() => {
    if (redoStack.length === 0) return;
    const prev = [...redoStack];
    const entry = prev.pop()!;
    setRedoStack(prev);
    // Push current state to undo
    setUndoStack((u) => [
      ...u,
      {
        notes,
        label: entry.label,
        timestamp: Date.now(),
      },
    ]);
    setNotes(entry.notes);
    setSelectedIds(new Set());
  }, [redoStack, notes]);

  const dragStarted = useRef(false);
  // Drag state
  const [dragState, setDragState] = useState<{
    type: "move" | "resize";
    noteId: number;
    startMouseX: number;
    startMouseY: number;
    origNote: EditorNote;
    origSelectedNotes: Map<number, EditorNote>;
  } | null>(null);

  // Marquee selection state
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);

  // Velocity drawing state
  const [velDraw, setVelDraw] = useState<{
    active: boolean;
    mouseY: number; // canvas-local Y for guide line
    mouseX: number; // canvas-local X for tooltip positioning
  }>({ active: false, mouseY: -1, mouseX: -1 });

  // Canvas refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const velocityCanvasRef = useRef<HTMLCanvasElement>(null);
  const rulerCanvasRef = useRef<HTMLCanvasElement>(null);
  const hScrollRef = useRef<HTMLDivElement>(null);
  const lastPreviewNoteRef = useRef<number>(-1);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Performance: overlay canvases for cursor (avoids full redraw) ──
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const velOverlayRef = useRef<HTMLCanvasElement>(null);
  const rulerOverlayRef = useRef<HTMLCanvasElement>(null);
  const cursorRafRef = useRef(0);
  const currentTickRef = useRef(currentTick);
  currentTickRef.current = currentTick;

  // ─── Layout constants ─────────────────────────────────────────────
  const NOTE_HEIGHT = 14;
  const [zoom, setZoom] = useState<number | null>(null);
  const RULER_HEIGHT = 28;
  const TOTAL_NOTES = 128;
  const snapTicks = SNAP_OPTIONS[snapIndex].divisor
    ? ticksPerBeat / SNAP_OPTIONS[snapIndex].divisor
    : 1 / scale;

  // Only the spacer spans the whole song. All three lanes share the
  // visible grid width, excluding the vertical scrollbar on desktop.
  const canvasHeight = TOTAL_NOTES * NOTE_HEIGHT;
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewport, setViewport] = useState({
    width: GUTTER_WIDTH,
    scrollbar: 0,
    velocityHeight: 100,
  });
  const { velocityHeight } = viewport;
  const pan = useRef<{x: number; y: number; left: number; top: number} | null>(null);
  const canvasWidth = viewport.width;
  // Start with the repeats in view. Keep long parts scrollable so the
  // smallest subdivisions still have enough room for pointer interaction.
  const fitted = Math.max(
    16,
    Math.min(
      52,
      ((canvasWidth - GUTTER_WIDTH - 8) * ticksPerBeat) / entryLength,
    ),
  );
  const pixelsPerBeat = zoom ?? (loop ? fitted : 40);
  const extent = loop
    ? entryLength
    : (Math.ceil(totalTicks / ticksPerMeasure) + 2) * ticksPerMeasure;
  const musicWidth = Math.ceil(
    GUTTER_WIDTH + (extent / ticksPerBeat) * pixelsPerBeat + 6,
  );

  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    canvasRef.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    const grid = containerRef.current;
    if (!grid) return;
    let previousHeight = grid.clientHeight;
    const measure = () => {
      const width = grid.clientWidth;
      // Keep the same pitches under the centre of the view through rotation,
      // opening step input and resizing the velocity lane.
      if (previousHeight && grid.clientHeight && previousHeight !== grid.clientHeight) {
        grid.scrollTop += (previousHeight - grid.clientHeight) / 2;
      }
      previousHeight = grid.clientHeight;
      const height = grid.parentElement?.clientHeight ?? 500;
      const velocityHeight = Math.max(44, Math.min(100, Math.round(height * 0.2)));
      const scrollbar = grid.offsetWidth - width;
      setViewport(old => old.width === width && old.scrollbar === scrollbar && old.velocityHeight === velocityHeight
        ? old : { width, scrollbar, velocityHeight });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    if (grid.parentElement) observer.observe(grid.parentElement);
    measure();
    return () => observer.disconnect();
  }, []);

  // ─── Note range for auto-scroll ───────────────────────────────────
  const { minNote, maxNote } = useMemo(() => {
    if (editableNotes.length === 0) return { minNote: 48, maxNote: 84 };
    let mn = 127,
      mx = 0;
    for (const n of editableNotes) {
      if (n.note < mn) mn = n.note;
      if (n.note > mx) mx = n.note;
    }
    return { minNote: mn, maxNote: mx };
  }, [editableNotes]);

  // Selected note for inspector
  const selectedNote = useMemo(() => {
    if (selectedIds.size !== 1) return null;
    const id = selectedIds.values().next().value;
    return notes.find((n) => n.id === id) ?? null;
  }, [notes, selectedIds]);

  const overlapping = useMemo(() => {
    if (!selectedNote) return [];
    return editableNotes.filter(
      (n) =>
        n.note === selectedNote.note &&
        (n.startTick === selectedNote.startTick ||
          (n.startTick < selectedNote.endTick &&
            n.endTick > selectedNote.startTick)),
    );
  }, [selectedNote, editableNotes]);

  // ─── Coordinate helpers ───────────────────────────────────────────
  const tickToX = useCallback(
    (tick: number) =>
      GUTTER_WIDTH + (tick / ticksPerBeat) * pixelsPerBeat - scrollLeft,
    [ticksPerBeat, scrollLeft, pixelsPerBeat],
  );
  const xToTick = useCallback(
    (x: number) =>
      ((x - GUTTER_WIDTH + scrollLeft) / pixelsPerBeat) * ticksPerBeat,
    [ticksPerBeat, scrollLeft, pixelsPerBeat],
  );
  const noteWidth = useCallback(
    (n: EditorNote) =>
      Math.max(5, ((n.endTick - n.startTick) * pixelsPerBeat) / ticksPerBeat),
    [pixelsPerBeat, ticksPerBeat],
  );
  const noteToY = useCallback((note: number) => (127 - note) * NOTE_HEIGHT, []);
  const yToNote = useCallback(
    (y: number) => 127 - Math.floor(y / NOTE_HEIGHT),
    [],
  );
  const snapToGrid = useCallback(
    (tick: number) => Math.round(tick / snapTicks) * snapTicks,
    [snapTicks],
  );
  const visibleStartTick = xToTick(GUTTER_WIDTH);
  const visibleEndTick = xToTick(canvasWidth);
  const firstBeat = Math.floor(visibleStartTick / ticksPerBeat);
  const lastBeat = Math.min(
    Math.floor(visibleEndTick / ticksPerBeat),
    loop ? Math.ceil(entryLength / ticksPerBeat) - 1 : Infinity,
  );

  const nextIdRef = useRef(initialNotes.length + 1);
  // MIDI can deliver several chords before React renders the first one.
  const stepDraft = useRef(notes);
  useLayoutEffect(() => { stepDraft.current = notes; }, [notes]);
  const visibleNotes = useMemo(() => {
    const from = Math.max(0, visibleStartTick - ticksPerBeat);
    const until = visibleEndTick + ticksPerBeat;
    return loop
      ? loopInstances(editableNotes, loop, entryLength, offset, from, until)
      : editableNotes.filter((n) => n.startTick < until && n.endTick >= from);
  }, [
    editableNotes,
    loop,
    entryLength,
    offset,
    visibleStartTick,
    visibleEndTick,
    ticksPerBeat,
  ]);

  // Align cycle marks across ruler, notes and velocities. Skip stripes if
  // individual cycles would be too narrow to distinguish at this scale.
  const drawCycles = useCallback(
    (ctx: CanvasRenderingContext2D, height: number) => {
      if (!track.loopTicks) return;
      const endX = tickToX(loop ? entryLength : track.loopTicks);
      ctx.fillStyle = colors.bar + "24";
      ctx.fillRect(endX, 0, Math.max(0, canvasWidth - endX), height);
      ctx.fillStyle = colors.loop;
      ctx.fillRect(endX, 0, 1.5, height);
      if (!loop || (loop * pixelsPerBeat) / ticksPerBeat < 6) return;
      const first = Math.max(0, Math.floor((visibleStartTick + offset) / loop));
      for (
        let i = first;
        i * loop - offset < Math.min(entryLength, visibleEndTick);
        i++
      ) {
        const x = tickToX(i * loop - offset);
        const right = Math.min(endX, tickToX((i + 1) * loop - offset));
        if (i % 2) {
          ctx.fillStyle = colors.accent + "10";
          ctx.fillRect(x, 0, right - x, height);
        }
        ctx.fillStyle = colors.accent + "88";
        ctx.fillRect(x, 0, 1, height);
        if (height === RULER_HEIGHT) ctx.fillRect(x, 0, right - x - 2, 2);
      }
    },
    [
      track.loopTicks,
      loop,
      entryLength,
      offset,
      tickToX,
      canvasWidth,
      colors,
      ticksPerBeat,
      visibleStartTick,
      visibleEndTick,
      pixelsPerBeat,
    ],
  );

  // ─── Canvas drawing ───────────────────────────────────────────────
  const draw = useCallback(() => {
    const ctx = prepareCanvas(canvasRef.current, canvasWidth, canvasHeight);
    if (!ctx) return;

    // Background
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const pitches = new Set(visibleNotes.map((n) => n.note));

    // ─── Piano key gutter ─────────────────────────────────────────
    for (let n = 127; n >= 0; n--) {
      const y = noteToY(n);
      const black = isBlackKey(n);
      ctx.fillStyle = black ? colors.blackKey : colors.key;
      ctx.fillRect(0, y, GUTTER_WIDTH - 1, NOTE_HEIGHT);

      // Note labels at every C and selected octave boundaries
      if (n % 12 === 0 || pitches.has(n)) {
        ctx.fillStyle = pitches.has(n) ? colors.accent : colors.label;
        ctx.font = "bold 9px 'IBM Plex Mono', monospace";
        ctx.fillText(noteName(n), 4, y + NOTE_HEIGHT - 3);
      }

      // Row background (alternating)
      if (black) {
        ctx.fillStyle = colors.blackLane;
        ctx.fillRect(GUTTER_WIDTH, y, canvasWidth - GUTTER_WIDTH, NOTE_HEIGHT);
      }

      // Horizontal grid lines
      ctx.strokeStyle = n % 12 === 0 ? colors.grid : colors.subgrid;
      ctx.beginPath();
      ctx.moveTo(GUTTER_WIDTH, y + NOTE_HEIGHT);
      ctx.lineTo(canvasWidth, y + NOTE_HEIGHT);
      ctx.stroke();
    }

    // Gutter separator
    ctx.strokeStyle = colors.bar;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(GUTTER_WIDTH - 0.5, 0);
    ctx.lineTo(GUTTER_WIDTH - 0.5, canvasHeight);
    ctx.stroke();

    clipLane(ctx, canvasWidth, canvasHeight);
    // ─── Beat/bar grid ────────────────────────────────────────────
    const beatsPerMeasure = ticksPerMeasure / ticksPerBeat;

    for (let b = firstBeat; b <= lastBeat; b++) {
      const tick = b * ticksPerBeat;
      const x = tickToX(tick);
      if (x > canvasWidth) break;

      const isBar = b % beatsPerMeasure === 0;
      ctx.strokeStyle = isBar ? colors.bar : colors.grid;
      ctx.lineWidth = isBar ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvasHeight);
      ctx.stroke();

      // Bar numbers
      if (isBar) {
        ctx.fillStyle = colors.label;
        ctx.font = "9px 'IBM Plex Mono', monospace";
        ctx.fillText(String(b / beatsPerMeasure + 1), x + 3, 12);
      }
    }
    ctx.lineWidth = 1;

    // ─── Sub-beat grid (snap lines) ───────────────────────────────
    if (
      snapTicks < ticksPerBeat &&
      (snapTicks * pixelsPerBeat) / ticksPerBeat >= 3
    ) {
      // Triplets can cross beat boundaries. Draw the actual snap positions.
      ctx.strokeStyle = colors.subgrid;
      ctx.lineWidth = 0.5;
      const shift = loop ? offset : 0;
      for (
        let tick =
          Math.ceil((visibleStartTick + shift) / snapTicks) * snapTicks - shift;
        tick <= Math.min(visibleEndTick, totalTicks);
        tick += snapTicks
      ) {
        if (tick % ticksPerBeat === 0) continue;
        const x = tickToX(tick);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvasHeight);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }

    drawCycles(ctx, canvasHeight);

    // ─── Note rectangles ──────────────────────────────────────────
    // NOTE: Active note highlights and cursor are drawn on the overlay canvas
    // via rAF (see drawCursorOverlay). They are NOT drawn here.

    // Second pass: draw note bodies
    for (const n of visibleNotes) {
      const y = noteToY(n.note) + 1;
      const x = tickToX(n.startTick);
      const w = noteWidth(n);
      const isSelected = selectedIds.has(n.id);

      // Keep note names readable even at full velocity.
      const repeated = loop > 0 && n.startTick + offset >= loop;
      const velocity = n.velocity / 127;
      ctx.fillStyle = isSelected
        ? colors.selection
        : repeated
          ? `hsl(220 58% ${32 + 14 * velocity}%)`
          : `hsl(${342 + 18 * velocity} 62% ${32 + 14 * velocity}%)`;
      ctx.strokeStyle = isSelected
        ? colors.selectionEdge
        : repeated
          ? colors.accent
          : colors.playhead;
      ctx.lineWidth = isSelected ? 1.5 : 1;

      // Note body
      const radius = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, NOTE_HEIGHT - 2, radius);
      ctx.fill();
      ctx.stroke();

      // Note name inside (if wide enough)
      if (w > 28) {
        ctx.fillStyle = isSelected ? "#000" : "#fff";
        ctx.font = "bold 8px 'IBM Plex Mono', monospace";
        ctx.fillText(noteName(n.note), x + 3, y + NOTE_HEIGHT - 5);
      }

      // Resize handle (right edge)
      ctx.fillStyle = isSelected ? "#fff8" : "#fff3";
      if (w >= 9) ctx.fillRect(x + w - 4, y + 2, 3, NOTE_HEIGHT - 6);

      ctx.lineWidth = 1;
    }

    // Marquee selection rectangle overlay
    if (marquee) {
      const mx = Math.min(marquee.startX, marquee.endX);
      const my = Math.min(marquee.startY, marquee.endY);
      const mw = Math.abs(marquee.endX - marquee.startX);
      const mh = Math.abs(marquee.endY - marquee.startY);

      ctx.fillStyle = colors.accent + "24";
      ctx.fillRect(mx, my, mw, mh);

      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(mx, my, mw, mh);
      ctx.setLineDash([]);
    }

    ctx.restore();
    // NOTE: Playback cursor is drawn on the overlay canvas via rAF.
  }, [
    colors,
    visibleNotes,
    selectedIds,
    canvasWidth,
    canvasHeight,
    ticksPerMeasure,
    ticksPerBeat,
    firstBeat,
    lastBeat,
    snapTicks,
    pixelsPerBeat,
    totalTicks,
    visibleStartTick,
    visibleEndTick,
    tickToX,
    noteToY,
    noteWidth,
    marquee,
    drawCycles,
    loop,
    offset,
  ]);

  // ─── Velocity lane drawing ────────────────────────────────────────
  const drawVelocity = useCallback(() => {
    const ctx = prepareCanvas(
      velocityCanvasRef.current,
      canvasWidth,
      velocityHeight,
    );
    if (!ctx) return;

    const PAD = 4; // top/bottom padding inside velocity lane
    const drawH = velocityHeight - PAD * 2; // usable drawing height

    ctx.fillStyle = colors.panel;
    ctx.fillRect(0, 0, canvasWidth, velocityHeight);

    // Label
    ctx.fillStyle = colors.label;
    ctx.font = "8px 'IBM Plex Mono', monospace";
    ctx.fillText("VEL", 24, 10);

    // Separator
    ctx.strokeStyle = colors.bar;
    ctx.beginPath();
    ctx.moveTo(GUTTER_WIDTH - 0.5, 0);
    ctx.lineTo(GUTTER_WIDTH - 0.5, velocityHeight);
    ctx.stroke();

    // Horizontal guide lines at 32, 64, 96, 127
    const guideLevels = [32, 64, 96, 127];
    for (const level of guideLevels) {
      const gy = velocityHeight - PAD - (level / 127) * drawH;
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 0.5;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(GUTTER_WIDTH, gy);
      ctx.lineTo(canvasWidth, gy);
      ctx.stroke();
      ctx.setLineDash([]);
      // Guide label in gutter
      ctx.fillStyle = colors.label;
      ctx.font = "7px 'IBM Plex Mono', monospace";
      ctx.fillText(String(level), 4, gy + 3);
    }
    ctx.lineWidth = 1;

    clipLane(ctx, canvasWidth, velocityHeight);
    drawCycles(ctx, velocityHeight);
    // Velocity bars
    const BAR_W = 6;
    for (const n of visibleNotes) {
      const x = tickToX(n.startTick);
      const barH = (n.velocity / 127) * drawH;
      const isSelected = selectedIds.has(n.id);

      // Velocity color gradient: low=blue, mid=green, high=orange/red
      let barColor: string;
      if (isSelected) {
        barColor = colors.selection;
      } else {
        const v = n.velocity / 127;
        barColor =
          v < 0.4 ? colors.accent : v < 0.75 ? colors.loop : colors.playhead;
      }

      ctx.fillStyle = barColor;
      ctx.fillRect(x - BAR_W / 2, velocityHeight - PAD - barH, BAR_W, barH);

      // Velocity value label on top of bar (if selected)
      if (isSelected) {
        ctx.fillStyle = colors.selectionEdge;
        ctx.font = "bold 7px 'IBM Plex Mono', monospace";
        ctx.textAlign = "center";
        ctx.fillText(String(n.velocity), x, velocityHeight - PAD - barH - 3);
        ctx.textAlign = "left";
      }
    }

    // Velocity draw guide line (horizontal line at mouse Y)
    if (velDraw.mouseY >= 0) {
      const gy = velDraw.mouseY;
      ctx.strokeStyle = colors.selectionEdge;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(GUTTER_WIDTH, gy);
      ctx.lineTo(canvasWidth, gy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Compute velocity from Y for tooltip
      const velFromY = Math.round(
        Math.max(
          0,
          Math.min(127, ((velocityHeight - PAD - gy) / drawH) * 127),
        ),
      );
      // Tooltip near mouse
      ctx.fillStyle = colors.bg;
      ctx.fillRect(velDraw.mouseX + 10, gy - 10, 32, 16);
      ctx.strokeStyle = colors.selectionEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(velDraw.mouseX + 10, gy - 10, 32, 16);
      ctx.fillStyle = colors.selectionEdge;
      ctx.font = "bold 9px 'IBM Plex Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(String(velFromY), velDraw.mouseX + 26, gy + 2);
      ctx.textAlign = "left";
      ctx.lineWidth = 1;
    }

    ctx.restore();
    // NOTE: Playback cursor in velocity lane drawn on overlay via rAF.
  }, [
    colors,
    drawCycles,
    visibleNotes,
    selectedIds,
    canvasWidth,
    tickToX,
    velDraw,
    velocityHeight,
  ]);

  // ─── Note preview ─────────────────────────────────────────────────
  const previewNote = useCallback(
    (notePitch: number, velocity: number = 100) => {
      if (!onPreviewNote) return;
      // Avoid re-triggering the same note repeatedly during drag
      if (notePitch === lastPreviewNoteRef.current) return;
      lastPreviewNoteRef.current = notePitch;

      onPreviewNote(notePitch, velocity);

      // Auto-release after 200ms
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      previewTimerRef.current = setTimeout(() => {
        lastPreviewNoteRef.current = -1;
      }, 200);
    },
    [onPreviewNote],
  );

  // ─── Ruler drawing ────────────────────────────────────────────────
  const drawRuler = useCallback(() => {
    const ctx = prepareCanvas(
      rulerCanvasRef.current,
      canvasWidth,
      RULER_HEIGHT,
    );
    if (!ctx) return;

    // Background
    ctx.fillStyle = colors.panel;
    ctx.fillRect(0, 0, canvasWidth, RULER_HEIGHT);

    // Gutter area
    ctx.fillStyle = colors.key;
    ctx.fillRect(0, 0, GUTTER_WIDTH, RULER_HEIGHT);

    clipLane(ctx, canvasWidth, RULER_HEIGHT);
    drawCycles(ctx, RULER_HEIGHT);
    // Loop region highlight
    if (loopEnabled && !showSource) {
      const shift = loop ? 0 : offset;
      const x1 = tickToX(Math.max(0, loopStart) + shift);
      const x2 = tickToX((loopEnd > 0 ? loopEnd : entryLength) + shift);
      ctx.fillStyle = colors.loop + "24";
      ctx.fillRect(x1, 0, x2 - x1, RULER_HEIGHT);

      // Loop markers
      ctx.fillStyle = colors.loop;
      ctx.fillRect(x1 - 1, 0, 3, RULER_HEIGHT);
      ctx.fillRect(x2 - 1, 0, 3, RULER_HEIGHT);

      // Loop flags
      ctx.font = "bold 8px 'IBM Plex Mono', monospace";
      ctx.fillStyle = colors.loop;
      ctx.fillText("L", x1 + 4, 10);
      ctx.fillText("R", x2 - 10, 10);
    }

    // Beat/bar ticks
    const beatsPerMeasure = ticksPerMeasure / ticksPerBeat;

    for (let b = firstBeat; b <= lastBeat; b++) {
      const tick = b * ticksPerBeat;
      const x = tickToX(tick);
      if (x > canvasWidth) break;

      const isBar = b % beatsPerMeasure === 0;
      ctx.strokeStyle = isBar ? colors.bar : colors.grid;
      ctx.lineWidth = isBar ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 0 : RULER_HEIGHT - 6);
      ctx.lineTo(x, RULER_HEIGHT);
      ctx.stroke();

      if (isBar) {
        ctx.fillStyle = colors.label;
        ctx.font = "bold 9px 'IBM Plex Mono', monospace";
        ctx.fillText(String(b / beatsPerMeasure + 1), x + 3, RULER_HEIGHT - 6);
      }
    }
    ctx.lineWidth = 1;

    ctx.restore();
    // NOTE: Playback cursor in ruler drawn on overlay via rAF.
  }, [
    colors,
    canvasWidth,
    ticksPerMeasure,
    ticksPerBeat,
    firstBeat,
    lastBeat,
    loopEnabled,
    loopStart,
    loopEnd,
    tickToX,
    drawCycles,
    loop,
    offset,
    showSource,
    entryLength,
  ]);

  // Redraw on changes
  useLayoutEffect(() => {
    draw();
  }, [draw]);
  useLayoutEffect(() => {
    drawVelocity();
  }, [drawVelocity]);
  useLayoutEffect(() => {
    drawRuler();
  }, [drawRuler]);

  // ── Performance: lightweight cursor overlay via rAF ──────────────
  // Draws ONLY the playback cursor line and active note highlights
  // on transparent overlay canvases. Runs at display refresh rate
  // without causing React re-renders or expensive full canvas redraws.
  useLayoutEffect(() => {
    let running = true;
    let lastTick = NaN;
    let lastRatio = 0;

    const drawOverlays = () => {
      if (!running) return;
      cursorRafRef.current = requestAnimationFrame(drawOverlays);
      const tick = currentTickRef.current;
      const dpr = window.devicePixelRatio || 1;
      if (tick === lastTick && dpr === lastRatio) return;
      lastTick = tick;
      lastRatio = dpr;
      // ── Main grid overlay (cursor + active note glow) ──
      const overlay = overlayCanvasRef.current;
      if (overlay) {
        const ctx = prepareCanvas(overlay, canvasWidth, canvasHeight);
        if (ctx) {
          ctx.clearRect(0, 0, canvasWidth, canvasHeight);
          clipLane(ctx, canvasWidth, canvasHeight);

          if (tick > 0) {
            // Active note row highlights
            if (isPlaying) {
              for (const n of visibleNotes) {
                if (tick >= n.startTick && tick < n.endTick) {
                  const y = noteToY(n.note);
                  ctx.fillStyle = colors.active + "1c";
                  ctx.fillRect(
                    GUTTER_WIDTH,
                    y,
                    canvasWidth - GUTTER_WIDTH,
                    NOTE_HEIGHT,
                  );
                }
              }

              // Active note glow overlay
              for (const n of visibleNotes) {
                if (tick >= n.startTick && tick < n.endTick) {
                  const y = noteToY(n.note) + 1;
                  const x = tickToX(n.startTick);
                  const w = noteWidth(n);
                  ctx.shadowColor = colors.active + "99";
                  ctx.shadowBlur = 12;
                  ctx.fillStyle = colors.active;
                  ctx.strokeStyle = "#ffffff";
                  ctx.lineWidth = 1.5;
                  ctx.beginPath();
                  ctx.roundRect(x, y, w, NOTE_HEIGHT - 2, 2);
                  ctx.fill();
                  ctx.stroke();
                  ctx.shadowColor = "transparent";
                  ctx.shadowBlur = 0;
                }
              }
            }

            // Cursor line
            const cx = tickToX(tick);
            if (cx >= GUTTER_WIDTH && cx <= canvasWidth) {
              ctx.strokeStyle = colors.playhead + "cf";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(cx, 0);
              ctx.lineTo(cx, canvasHeight);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }

      // ── Velocity overlay (cursor line only) ──
      const velOv = velOverlayRef.current;
      if (velOv) {
        const ctx = prepareCanvas(velOv, canvasWidth, velocityHeight);
        if (ctx) {
          ctx.clearRect(0, 0, canvasWidth, velocityHeight);
          clipLane(ctx, canvasWidth, velocityHeight);
          if (tick > 0) {
            const cx = tickToX(tick);
            if (cx >= GUTTER_WIDTH && cx <= canvasWidth) {
              ctx.strokeStyle = colors.playhead + "cf";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(cx, 0);
              ctx.lineTo(cx, velocityHeight);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }

      // ── Ruler overlay (cursor + head triangle) ──
      const rulerOv = rulerOverlayRef.current;
      if (rulerOv) {
        const ctx = prepareCanvas(rulerOv, canvasWidth, RULER_HEIGHT);
        if (ctx) {
          ctx.clearRect(0, 0, canvasWidth, RULER_HEIGHT);
          clipLane(ctx, canvasWidth, RULER_HEIGHT);
          if (tick > 0) {
            const cx = tickToX(tick);
            if (cx >= GUTTER_WIDTH && cx <= canvasWidth) {
              ctx.strokeStyle = colors.playhead;
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(cx, 0);
              ctx.lineTo(cx, RULER_HEIGHT);
              ctx.stroke();

              // Triangle cursor head
              ctx.fillStyle = colors.playhead;
              ctx.beginPath();
              ctx.moveTo(cx - 4, 0);
              ctx.lineTo(cx + 4, 0);
              ctx.lineTo(cx, 6);
              ctx.closePath();
              ctx.fill();
            }
          }
          ctx.restore();
        }
      }
    };

    // Keep the playhead aligned with a newly scrolled grid before paint.
    drawOverlays();
    return () => {
      running = false;
      cancelAnimationFrame(cursorRafRef.current);
    };
  }, [
    velocityHeight,
    colors,
    visibleNotes,
    canvasWidth,
    canvasHeight,
    tickToX,
    noteToY,
    isPlaying,
    noteWidth,
  ]);

  // Center the notes when entering a view, without scrolling on every edit.
  useLayoutEffect(() => {
    if (containerRef.current) {
      const centerNote = Math.floor((minNote + maxNote) / 2);
      const targetY =
        noteToY(centerNote) - containerRef.current.clientHeight / 2;
      containerRef.current.scrollTop = Math.max(0, targetY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSource]);

  // Work in timeline pixels so manual scrolling never feeds back into the cursor.
  useEffect(() => {
    if (!isPlaying || dragState || marquee || velDraw.active) return;
    const scrollContainer = hScrollRef.current;
    if (!scrollContainer) return;

    const width = canvasWidth - GUTTER_WIDTH;
    if (width <= 0) return;
    const cursor = (currentTick / ticksPerBeat) * pixelsPerBeat;
    const left = scrollContainer.scrollLeft;
    if (cursor > left + width * 0.85 || cursor < left) {
      scrollContainer.scrollLeft = Math.max(0, cursor - width * 0.3);
    }
  }, [
    isPlaying,
    currentTick,
    ticksPerBeat,
    canvasWidth,
    pixelsPerBeat,
    dragState,
    marquee,
    velDraw.active,
  ]);

  // ─── Mouse interactions ───────────────────────────────────────────
  const getCanvasCoords = useCallback(
    (e: React.MouseEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvasWidth / rect.width;
      const scaleY = canvasHeight / rect.height;
      return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
      };
    },
    [canvasWidth, canvasHeight],
  );

  const hitTestNote = useCallback(
    (
      x: number,
      y: number,
    ): { note: EditorNote | null; isResizeHandle: boolean } => {
      // Very short drum notes need a few pixels of tolerance. Prefer a
      // direct hit when two notes are closer together than that tolerance.
      let nearest: EditorNote | null = null;
      let distance = 5;
      // Check in reverse order (top-most drawn last)
      for (let i = visibleNotes.length - 1; i >= 0; i--) {
        const n = visibleNotes[i];
        const ny = noteToY(n.note) + 1;
        const nx = tickToX(n.startTick);
        const nw = noteWidth(n);

        if (y < ny - 1 || y >= ny + NOTE_HEIGHT - 1) continue;
        const gap = Math.max(nx - x, x - nx - nw);
        if (gap <= 0) {
          const isResize = x >= nx + nw - Math.min(5, nw * 0.3);
          return { note: n, isResizeHandle: isResize };
        }
        if (gap < distance) {
          nearest = n;
          distance = gap;
        }
      }
      return { note: nearest, isResizeHandle: false };
    },
    [visibleNotes, noteToY, tickToX, noteWidth],
  );

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const { x, y } = getCanvasCoords(e);
      // Dragging empty space with a finger should navigate, not start
      // a marquee or draw over the notes. A pen still behaves like a mouse.
      if (tool === "pan" || readOnly || (e.pointerType === "touch" &&
        tool === "pointer" && x >= GUTTER_WIDTH && !hitTestNote(x, y).note)) {
        pan.current = {
          x: e.clientX, y: e.clientY,
          left: hScrollRef.current?.scrollLeft ?? 0,
          top: containerRef.current?.scrollTop ?? 0,
        };
        return;
      }
      if (x < GUTTER_WIDTH) {
        previewNote(yToNote(y));
        return;
      }

      if (tool === "pointer") {
        const { note: hitNote, isResizeHandle } = hitTestNote(x, y);

        if (hitNote) {
          // Select
          if (e.shiftKey) {
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (next.has(hitNote.id)) next.delete(hitNote.id);
              else next.add(hitNote.id);
              return next;
            });
          } else if (!selectedIds.has(hitNote.id)) {
            setSelectedIds(new Set([hitNote.id]));
          }

          // Preview the note
          previewNote(hitNote.note, hitNote.velocity);

          // Start drag
          const origSelected = new Map<number, EditorNote>();
          const idsToMove = selectedIds.has(hitNote.id)
            ? selectedIds
            : new Set([hitNote.id]);
          for (const n of notes) {
            if (idsToMove.has(n.id)) origSelected.set(n.id, n);
          }
          dragStarted.current = false;
          setDragState({
            type: isResizeHandle ? "resize" : "move",
            noteId: hitNote.id,
            startMouseX: x,
            startMouseY: y,
            origNote: origSelected.get(hitNote.id)!,
            origSelectedNotes: origSelected,
          });
        } else {
          // Click on empty space — start marquee selection
          if (!e.shiftKey) setSelectedIds(new Set());
          setMarquee({
            startX: x,
            startY: y,
            endX: x,
            endY: y,
          });
        }
      } else if (tool === "draw") {
        const notePitch = yToNote(y);
        const tickRaw = xToTick(x);
        if (loop && (tickRaw >= entryLength || tickRaw + offset < 0)) return;
        const tick = sourceTick(
          snapToGrid(tickRaw + (loop ? offset : 0)),
          loop,
        );
        if (notes.some((n) => n.note === notePitch && n.startTick === tick))
          return;

        if (notePitch >= 0 && notePitch <= 127 && tick >= 0) {
          pushHistory("Draw note");
          const newNote: EditorNote = {
            id: nextIdRef.current++,
            note: notePitch,
            velocity: 100,
            startTick: tick,
            endTick: loop ? Math.min(loop, tick + snapTicks) : tick + snapTicks,
          };
          setNotes((prev) => [...prev, newNote]);
          setSelectedIds(new Set([newNote.id]));
          previewNote(notePitch, 100);
        }
      } else if (tool === "erase") {
        const { note: hitNote } = hitTestNote(x, y);
        if (hitNote) {
          pushHistory("Erase note");
          setNotes((prev) => prev.filter((n) => n.id !== hitNote.id));
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(hitNote.id);
            return next;
          });
        }
      }
    },
    [
      tool,
      readOnly,
      loop,
      offset,
      entryLength,
      getCanvasCoords,
      hitTestNote,
      selectedIds,
      notes,
      yToNote,
      xToTick,
      snapToGrid,
      snapTicks,
      previewNote,
      pushHistory,
    ],
  );

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!e.isPrimary) return;
      if (pan.current) {
        const { x, y, left, top } = pan.current;
        if (hScrollRef.current) hScrollRef.current.scrollLeft = left + x - e.clientX;
        if (containerRef.current) containerRef.current.scrollTop = top + y - e.clientY;
        return;
      }
      if (!dragState && !marquee) return;
      const { x, y } = getCanvasCoords(e);

      // Marquee drag
      if (marquee) {
        setMarquee((prev) => (prev ? { ...prev, endX: x, endY: y } : null));

        // Live-select notes within the rectangle
        const mx1 = Math.min(marquee.startX, x);
        const mx2 = Math.max(marquee.startX, x);
        const my1 = Math.min(marquee.startY, y);
        const my2 = Math.max(marquee.startY, y);

        const newSelection = new Set<number>();
        for (const n of visibleNotes) {
          const nx = tickToX(n.startTick);
          const nw = noteWidth(n);
          const ny = noteToY(n.note);
          const nh = NOTE_HEIGHT - 2;

          // Check rectangle intersection
          if (nx + nw > mx1 && nx < mx2 && ny + nh > my1 && ny < my2) {
            newSelection.add(n.id);
          }
        }
        setSelectedIds(newSelection);
        return;
      }

      if (!dragState) return;
      const dx = x - dragState.startMouseX;
      const dy = y - dragState.startMouseY;

      const delta = snapToGrid((dx / pixelsPerBeat) * ticksPerBeat);
      if (!dragStarted.current) {
        if (
          !delta &&
          (dragState.type === "resize" || !Math.round(dy / NOTE_HEIGHT))
        )
          return;
        dragStarted.current = true;
        pushHistory(dragState.type === "resize" ? "Resize note" : "Move note");
      }
      // Preview the chord if pitch changed
      if (dragState.type === "move") {
        const semitoneShift = -Math.round(dy / NOTE_HEIGHT);
        // Check if pitch actually changed from current notes
        const anchorOrig = dragState.origNote;
        const newAnchorPitch = Math.max(
          0,
          Math.min(127, anchorOrig.note + semitoneShift),
        );
        const currentAnchorNote = notes.find((n) => n.id === dragState.noteId);
        const pitchChanged =
          currentAnchorNote && newAnchorPitch !== currentAnchorNote.note;

        if (pitchChanged && onPreviewNote) {
          // Preview ALL selected notes at their new pitches as a chord
          lastPreviewNoteRef.current = -1; // reset dedup to allow chord
          for (const orig of dragState.origSelectedNotes.values()) {
            const newPitch = Math.max(
              0,
              Math.min(127, orig.note + semitoneShift),
            );
            onPreviewNote(newPitch, orig.velocity);
          }
          if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
          previewTimerRef.current = setTimeout(() => {
            lastPreviewNoteRef.current = -1;
          }, 200);
        }
      }

      setNotes((prev) =>
        prev.map((n) => {
          const orig = dragState.origSelectedNotes.get(n.id);
          if (!orig) return n;

          if (dragState.type === "move") {
            const semitoneShift = -Math.round(dy / NOTE_HEIGHT);
            const newNotePitch = Math.max(
              0,
              Math.min(127, orig.note + semitoneShift),
            );
            return {
              ...moveNote(orig, orig.startTick + delta, loop),
              note: newNotePitch,
            };
          } else {
            return {
              ...n,
              openEnd: false,
              endTick: Math.max(n.startTick + 1 / scale, orig.endTick + delta),
            };
          }
        }),
      );
    },
    [
      dragState,
      scale,
      getCanvasCoords,
      snapToGrid,
      ticksPerBeat,
      loop,
      visibleNotes,
      pushHistory,
      noteWidth,
      pixelsPerBeat,
      onPreviewNote,
      marquee,
      notes,
      tickToX,
      noteToY,
    ],
  );

  const finishGridGesture = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    if (pan.current && e.type === "pointerup" && tool === "pointer"
        && Math.hypot(e.clientX - pan.current.x, e.clientY - pan.current.y) < 5) {
      setSelectedIds(new Set());
    }
    pan.current = null;
    setDragState(null);
    setMarquee(null);
    lastPreviewNoteRef.current = -1;
  }, [tool]);

  // ─── Velocity lane pointer handlers ─────────────────────────────────
  const getVelCanvasCoords = useCallback(
    (e: React.MouseEvent) => {
      const canvas = velocityCanvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvasWidth / rect.width;
      const scaleY = velocityHeight / rect.height;
      return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
      };
    },
    [canvasWidth, velocityHeight],
  );

  const velYToVelocity = useCallback((y: number) => {
    const PAD = 4;
    const drawH = velocityHeight - PAD * 2;
    return Math.round(
      Math.max(1, Math.min(127, ((velocityHeight - PAD - y) / drawH) * 127)),
    );
  }, [velocityHeight]);

  const applyVelocityAtX = useCallback(
    (x: number, vel: number) => {
      const ids = new Set<number>();
      for (const n of visibleNotes) {
        if (
          selectedIds.has(n.id) &&
          Math.abs(tickToX(n.startTick) - x) <= 8 &&
          n.velocity !== vel
        ) {
          ids.add(n.id);
        }
      }
      if (!ids.size) return;
      if (!dragStarted.current) {
        dragStarted.current = true;
        pushHistory("Edit velocity");
      }
      setNotes((prev) =>
        prev.map((n) => (ids.has(n.id) ? { ...n, velocity: vel } : n)),
      );
    },
    [selectedIds, tickToX, visibleNotes, pushHistory],
  );

  const handleVelocityPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || !e.isPrimary || readOnly || tool === "pan") return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const { x, y } = getVelCanvasCoords(e);
      if (x < GUTTER_WIDTH) return;
      if (selectedIds.size === 0) return;

      dragStarted.current = false;
      const vel = velYToVelocity(y);
      setVelDraw({ active: true, mouseY: y, mouseX: x });
      applyVelocityAtX(x, vel);
    },
    [getVelCanvasCoords, selectedIds, velYToVelocity, applyVelocityAtX, readOnly, tool],
  );

  const handleVelocityPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!e.isPrimary || (e.pointerType === "touch" && !velDraw.active)) return;
      const { x, y } = getVelCanvasCoords(e);
      if (x < GUTTER_WIDTH) {
        setVelDraw((prev) => ({ ...prev, mouseY: -1, mouseX: -1 }));
        return;
      }

      if (velDraw.active) {
        const vel = velYToVelocity(y);
        setVelDraw({ active: true, mouseY: y, mouseX: x });
        applyVelocityAtX(x, vel);
      } else {
        // Just hovering — show guide line
        setVelDraw((prev) => ({ ...prev, mouseY: y, mouseX: x }));
      }
    },
    [getVelCanvasCoords, velDraw.active, velYToVelocity, applyVelocityAtX],
  );

  const finishVelocityGesture = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary || (e.type === "pointerleave" && e.currentTarget.hasPointerCapture(e.pointerId))) return;
    setVelDraw({ active: false, mouseY: -1, mouseX: -1 });
  }, []);

  // ─── Velocity preset tools ────────────────────────────────────────
  const handleVelocityRampUp = useCallback(() => {
    if (selectedIds.size === 0) return;
    pushHistory("Velocity ramp up");
    const sorted = notes
      .filter((n) => selectedIds.has(n.id))
      .sort((a, b) => a.startTick - b.startTick);
    const count = sorted.length;
    const idToVel = new Map<number, number>();
    sorted.forEach((n, i) => {
      idToVel.set(
        n.id,
        count === 1 ? 127 : Math.round(1 + (126 * i) / (count - 1)),
      );
    });
    setNotes((prev) =>
      prev.map((n) =>
        idToVel.has(n.id) ? { ...n, velocity: idToVel.get(n.id)! } : n,
      ),
    );
  }, [selectedIds, notes, pushHistory]);

  const handleVelocityRampDown = useCallback(() => {
    if (selectedIds.size === 0) return;
    pushHistory("Velocity ramp down");
    const sorted = notes
      .filter((n) => selectedIds.has(n.id))
      .sort((a, b) => a.startTick - b.startTick);
    const count = sorted.length;
    const idToVel = new Map<number, number>();
    sorted.forEach((n, i) => {
      idToVel.set(
        n.id,
        count === 1 ? 127 : Math.round(127 - (126 * i) / (count - 1)),
      );
    });
    setNotes((prev) =>
      prev.map((n) =>
        idToVel.has(n.id) ? { ...n, velocity: idToVel.get(n.id)! } : n,
      ),
    );
  }, [selectedIds, notes, pushHistory]);

  const handleVelocityHumanize = useCallback(() => {
    if (selectedIds.size === 0) return;
    pushHistory("Humanize velocity");
    setNotes((prev) =>
      prev.map((n) => {
        if (!selectedIds.has(n.id)) return n;
        const jitter = Math.round((Math.random() - 0.5) * 30); // ±15
        return {
          ...n,
          velocity: Math.max(1, Math.min(127, n.velocity + jitter)),
        };
      }),
    );
  }, [selectedIds, pushHistory]);

  const handleVelocityFix = useCallback(
    (vel: number) => {
      if (selectedIds.size === 0) return;
      pushHistory(`Set velocity ${vel}`);
      setNotes((prev) =>
        prev.map((n) => (selectedIds.has(n.id) ? { ...n, velocity: vel } : n)),
      );
    },
    [selectedIds, pushHistory],
  );

  // ─── Ruler mouse handler ──────────────────────────────────────────
  const handleRulerMouseDown = useCallback(
    (e: React.MouseEvent) => {
      const canvas = rulerCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvasWidth / rect.width;
      const x = (e.clientX - rect.left) * scaleX;
      if (x < GUTTER_WIDTH) return;

      const tick = snapToGrid(xToTick(x));
      const entry = loop ? tick : sourceToEntry(tick, entryTick, target);
      if (entry === null) return;
      const cursor = Math.max(0, Math.min(entryLength, entry));
      if (e.shiftKey && loopEnabled) {
        const start = Math.max(0, loopStart);
        if (cursor > start) onSetLoopRegion?.(start, cursor);
      } else if ((e.altKey || e.metaKey) && loopEnabled) {
        if (cursor < entryLength)
          onSetLoopRegion?.(
            cursor,
            loopEnd > cursor
              ? loopEnd
              : Math.min(entryLength, cursor + ticksPerMeasure),
          );
      } else {
        onSeek?.(Math.min(entryLength - 1, cursor));
      }
    },
    [
      canvasWidth,
      xToTick,
      snapToGrid,
      onSeek,
      onSetLoopRegion,
      loopEnabled,
      loopStart,
      loopEnd,
      ticksPerMeasure,
      entryLength,
      entryTick,
      loop,
      target,
    ],
  );

  const editSelection = useCallback(
    (action: "cut" | "copy" | "paste" | "duplicate" | "snap") => {
      if (readOnly) return;
      const selection =
        action === "paste"
          ? clipboard
          : notes.filter((n) => selectedIds.has(n.id));
      if (!selection.length) return;
      if (action === "copy" || action === "cut") {
        setClipboard(selection);
        if (action === "cut") {
          pushHistory("Cut notes");
          setNotes(notes.filter((n) => !selectedIds.has(n.id)));
          setSelectedIds(new Set());
        }
        return;
      }
      if (action === "snap") {
        pushHistory("Snap selection");
        setNotes(
          notes.map((n) =>
            selectedIds.has(n.id)
              ? moveNote(n, snapToGrid(n.startTick), loop)
              : n,
          ),
        );
        return;
      }
      const start =
        action === "duplicate"
          ? Math.ceil(
              selection.reduce((a, n) => Math.max(a, n.endTick), 0) / snapTicks,
            ) * snapTicks
          : snapToGrid(loop ? entryTick + offset : currentTick);
      const added = copyNotes(selection, start, loop, nextIdRef.current);
      nextIdRef.current += added.length;
      pushHistory(action === "duplicate" ? "Duplicate notes" : "Paste notes");
      setNotes([...notes, ...added]);
      setSelectedIds(new Set(added.map((n) => n.id)));
    },
    [
      readOnly,
      clipboard,
      notes,
      selectedIds,
      pushHistory,
      snapToGrid,
      snapTicks,
      entryTick,
      offset,
      loop,
      currentTick,
    ],
  );

  // ─── Keyboard shortcuts ───────────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Arrow keys and Space belong to a focused selector, not the notes.
      const target = e.target as HTMLElement;
      if (
        e.defaultPrevented ||
        e.isComposing ||
        target.isContentEditable ||
        target.closest("input, textarea, select, [role=menu]")
      )
        return;
      if (e.code === "Space" && target.closest("button:focus-visible, a"))
        return;
      const key = e.key.toLowerCase();
      if (e.altKey) return;
      if (e.metaKey || e.ctrlKey) {
        if (readOnly) return;
        if (key === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (key === "a") {
          e.preventDefault();
          setSelectedIds(new Set(editableNotes.map((n) => n.id)));
        } else if (["c", "v", "x", "d"].includes(key)) {
          e.preventDefault();
          if (!e.repeat)
            editSelection(
              key === "c"
                ? "copy"
                : key === "v"
                  ? "paste"
                  : key === "x"
                    ? "cut"
                    : "duplicate",
            );
        }
        return;
      }

      // Held keys must not repeatedly flip the transport or track state.
      if (key === "l" || key === "m" || key === "s") {
        e.preventDefault();
        if (e.repeat) return;
        if (key === "l") onToggleLoop?.();
        if (key === "m") onToggleMute?.();
        if (key === "s") onToggleSolo?.();
        return;
      }

      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (e.repeat) return;
        if (isPlaying) onPause?.();
        else onPlay?.();
        return;
      }

      if (readOnly || selectedIds.size === 0) return;
      if (key === "q") {
        e.preventDefault();
        if (!e.repeat) editSelection("snap");
        return;
      }

      const shift = e.shiftKey;
      let handled = true;

      switch (e.key) {
        case "ArrowUp":
          pushHistory(shift ? "Transpose +1 oct" : "Transpose +1 semi");
          setNotes((prev) =>
            prev.map((n) =>
              selectedIds.has(n.id)
                ? { ...n, note: Math.min(127, n.note + (shift ? 12 : 1)) }
                : n,
            ),
          );
          break;
        case "ArrowDown":
          pushHistory(shift ? "Transpose -1 oct" : "Transpose -1 semi");
          setNotes((prev) =>
            prev.map((n) =>
              selectedIds.has(n.id)
                ? { ...n, note: Math.max(0, n.note - (shift ? 12 : 1)) }
                : n,
            ),
          );
          break;
        case "ArrowLeft":
        case "ArrowRight": {
          const delta = e.key === "ArrowLeft" ? -snapTicks : snapTicks;
          pushHistory(delta < 0 ? "Nudge left" : "Nudge right");
          setNotes((prev) =>
            prev.map((n) =>
              selectedIds.has(n.id)
                ? moveNote(n, n.startTick + delta, loop)
                : n,
            ),
          );
          break;
        }
        case "Delete":
        case "Backspace":
          pushHistory(
            `Delete ${selectedIds.size} note${selectedIds.size > 1 ? "s" : ""}`,
          );
          setNotes((prev) => prev.filter((n) => !selectedIds.has(n.id)));
          setSelectedIds(new Set());
          break;
        default:
          handled = false;
      }

      if (handled) e.preventDefault();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedIds,
    editableNotes,
    editSelection,
    loop,
    readOnly,
    snapTicks,
    isPlaying,
    onPlay,
    onPause,
    undo,
    redo,
    pushHistory,
    onToggleLoop,
    onToggleMute,
    onToggleSolo,
  ]);

  // ─── Toolbar actions ──────────────────────────────────────────────
  const handleSave = useCallback(() => {
    if (!isDirty || readOnly) onClose();
    else onSave(rollEdits(notes, roll));
  }, [isDirty, readOnly, notes, roll, onSave, onClose]);

  const handleTranspose = useCallback(
    (semitones: number) => {
      if (selectedIds.size === 0) return;
      pushHistory(`Transpose ${semitones > 0 ? "+" : ""}${semitones}`);
      setNotes((prev) =>
        prev.map((n) =>
          selectedIds.has(n.id)
            ? { ...n, note: Math.max(0, Math.min(127, n.note + semitones)) }
            : n,
        ),
      );
    },
    [selectedIds, pushHistory],
  );

  const handleSelectAll = useCallback(() => {
    setSelectedIds(new Set(editableNotes.map((n) => n.id)));
  }, [editableNotes]);

  const handleDeleteSelected = useCallback(() => {
    pushHistory(
      `Delete ${selectedIds.size} note${selectedIds.size > 1 ? "s" : ""}`,
    );
    setNotes((prev) => prev.filter((n) => !selectedIds.has(n.id)));
    setSelectedIds(new Set());
  }, [selectedIds, pushHistory]);

  // The grid starts at bar 1, beat 1. Durations are zero-based.
  const formatPosition = useCallback(
    (tick: number, duration = false) => {
      const pos = ticksToPosition(
        Math.max(0, Math.floor(tick * scale)),
        ticksPerMeasure * scale,
        ticksPerBeat * scale,
      );
      const offset = duration ? 0 : 1;
      const bar = String(pos.bar + offset).padStart(3, "0");
      const beat = String(pos.beat + offset).padStart(2, "0");
      return `${bar}.${beat}.${String(pos.tick).padStart(3, "0")}`;
    },
    [ticksPerMeasure, ticksPerBeat, scale],
  );

  // ═══════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════
  return (
    <dialog
      ref={dialogRef}
      className="notator-piano-roll-overlay"
      onCancel={(e) => {
        e.preventDefault();
        if (mobileInspector) setMobileInspector(false);
        else if (selectedIds.size) setSelectedIds(new Set());
        else onClose();
      }}
      aria-label={`Piano Roll Editor — ${track.name || `Track ${track.trackIndex + 1}`}`}
      id="piano-roll-editor"
    >
      {/* ─── TOOLBAR ──────────────────────────────────────────────── */}
      <div className="notator-piano-roll-toolbar">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-bold text-notator-text">
            Track {track.trackIndex + 1} · {track.name || "---"}
          </span>
          {!track.loopTicks && (
            <span className="hidden shrink-0 text-[11px] text-notator-text-muted sm:inline">
              {notes.length} {notes.length === 1 ? "note" : "notes"}
            </span>
          )}
        </div>

        <div className="pr-controls">
          <div className="pr-transport" role="group" aria-label="Playback">
            <button
              type="button"
              aria-label="Stop"
              onClick={onStop}
              className="notator-piano-roll-tool-btn"
              title="Stop"
              id="pr-stop"
            >
              <Square size={12} fill="currentColor" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? "Pause" : "Play"}
              onClick={isPlaying ? onPause : onPlay}
              className={`notator-piano-roll-tool-btn ${isPlaying ? "notator-piano-roll-tool-active" : ""}`}
              title={isPlaying ? "Pause (Space)" : "Play (Space)"}
              id="pr-play"
            >
              {isPlaying ? (
                <Pause size={14} fill="currentColor" aria-hidden />
              ) : (
                <Play size={14} fill="currentColor" aria-hidden />
              )}
            </button>
            <span
              role="timer"
              aria-label="Playback position in bars, beats and ticks"
              title="Bar · Beat · Tick"
              className="notator-lcd pr-position"
            >
              {formatPosition(entryTick)}
            </span>
            <button
              type="button"
              aria-label="Loop"
              aria-keyshortcuts="L"
              aria-pressed={loopEnabled}
              onClick={onToggleLoop}
              className={`notator-piano-roll-tool-btn ${loopEnabled ? "notator-piano-roll-tool-active" : ""}`}
              title="Loop playback (L)"
              id="pr-loop"
            >
              <Repeat2 size={16} aria-hidden />
            </button>

            <button
              type="button"
              aria-keyshortcuts="M"
              aria-pressed={isMuted}
              onClick={onToggleMute}
              className="notator-piano-roll-tool-btn pr-mix"
              title={isMuted ? "Unmute this track (M)" : "Mute this track (M)"}
              id="pr-mute"
            >
              Mute
            </button>
            <button
              type="button"
              aria-keyshortcuts="S"
              aria-pressed={isSoloed}
              onClick={onToggleSolo}
              className="notator-piano-roll-tool-btn pr-mix"
              title={isSoloed ? "Turn off solo (S)" : "Solo this track (S)"}
              id="pr-solo"
            >
              Solo
            </button>
          </div>

          <div className="pr-tools" role="group" aria-label="Note tools">
            <label
              htmlFor="snap-select"
              className="flex items-center gap-1.5 text-xs text-notator-text-muted"
            >
              Snap
              <select
                value={snapIndex}
                onChange={(e) => setSnapIndex(Number(e.target.value))}
                className="notator-piano-roll-select"
                id="snap-select"
              >
                {SNAP_OPTIONS.map((opt, i) => (
                  <option key={i} value={i}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-1">
              {(["pointer", "draw", "erase", "pan"] as Tool[]).map((t) => {
                const Icon = { pointer: MousePointer2, draw: Pencil, erase: Eraser, pan: Hand }[t];
                return (
                  <button
                    type="button"
                    key={t}
                    disabled={readOnly && t !== "pan"}
                    aria-pressed={tool === t}
                    aria-label={t}
                    onClick={() => { setTool(t); setMobileInspector(false); }}
                    className={`notator-piano-roll-tool-btn ${tool === t ? "notator-piano-roll-tool-active" : ""}`}
                    id={`tool-${t}`}
                    title={t.charAt(0).toUpperCase() + t.slice(1)}
                  >
                    <Icon size={15} aria-hidden />
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="rounded border border-notator-border px-2 text-[11px] font-bold text-notator-text-muted aria-expanded:bg-notator-surface-active aria-expanded:text-notator-text sm:hidden"
              aria-expanded={mobileInspector}
              aria-controls="piano-roll-inspector"
              onClick={() => setMobileInspector((open) => !open)}
            >
              Inspector
            </button>
          </div>
        </div>

        <div className="flex items-center justify-self-end gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-notator-border-bright px-3 text-xs font-medium text-notator-text-muted hover:bg-notator-surface-hover hover:text-notator-text"
            id="piano-roll-cancel"
          >
            {readOnly ? "Close" : "Cancel"}
          </button>
          <button
            type="button"
            hidden={readOnly}
            onClick={handleSave}
            className={`rounded-md px-4 text-xs font-semibold hover:brightness-110 ${isDirty ? "bg-notator-green text-notator-text-inverse" : "bg-notator-highlight text-white"}`}
            id="piano-roll-save"
          >
            Save
          </button>
        </div>
      </div>

      <div className="pr-context">
        {stepHost && !readOnly && <StepInputBar
          compact host={stepHost}
          tick={Math.round(sourceTick(entryTick + offset, track.loopTicks) * scale)}
          onDraft={n=>{
            const at = n.start/scale;
            if (n.first) {
              const entry = {notes: stepDraft.current, label:"Step input", timestamp:Date.now()};
              setUndoStack(prev=>[...prev,entry].slice(-MAX_HISTORY));
              setRedoStack([]);
            }
            const id = nextIdRef.current++;
            const added:EditorNote={ id,note:n.key,channel:n.channel,velocity:n.velocity,
              startTick:at,endTick:n.end/scale,viaNoteOn:true,releaseVelocity:0 };
            stepDraft.current = [...stepDraft.current,added];
            setNotes(stepDraft.current);
            setSelectedIds(prev=>new Set(n.first?[id]:[...prev,id]));
            if(loop&&at>=loop)setShowSource(true);
          }}
        />}
        {track.loopTicks > 0 && (
          <>
            <div role="group" aria-label="Loop display" className="pr-views">
              {["Repeats", "Source"].map((label, i) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={showSource === (i === 1)}
                  onClick={() => {
                    setShowSource(i === 1);
                    setZoom(null);
                    setSelectedIds(new Set());
                    if (hScrollRef.current) hScrollRef.current.scrollLeft = 0;
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="shrink-0">
              {loop
                ? `${hitCount} ${hitCount === 1 ? "hit" : "hits"} · ${editableNotes.length} source ${editableNotes.length === 1 ? "note" : "notes"}`
                : `${notes.length} stored ${notes.length === 1 ? "note" : "notes"}`}
            </span>
            {!readOnly && (
              <span className="hidden md:inline text-notator-text-muted">
                {loop
                  ? "Edits apply to every repeat."
                  : "Notes past the loop end are silent."}
              </span>
            )}
          </>
        )}
        <span
          className={`ml-auto truncate text-notator-text-muted ${track.loopTicks ? "max-sm:hidden" : ""}`}
        >
          Pattern {target.pattern} · Ch {track.channel + 1}
          {sound && ` · ${sound}`}
        </span>
        {(target.rowMuted || track.params.muted) && (
          <span className="text-notator-amber">
            {track.params.muted ? "Muted in file" : "Muted in arrangement"}
          </span>
        )}
      </div>
      {linked && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-notator-panel px-3 py-1 text-xs text-notator-amber">
          <span>
            Linked to pattern {Math.floor(roll.sourceSlot / 16) - 1}, track{" "}
            {(roll.sourceSlot % 16) + 1}. Edits affect every linked track.
          </span>
          {readOnly && (
            <button
              type="button"
              className="notator-btn rounded"
              onClick={() => setEditSource(true)}
            >
              Edit source
            </button>
          )}
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="bg-notator-panel px-3 py-1 text-xs text-notator-red"
        >
          {error}
        </p>
      )}

      {/* ─── BODY ─────────────────────────────────────────────────── */}
      <div className="pr-body relative flex min-h-0 flex-1 overflow-hidden">
        {/* ─── SIDEBAR ──────────────────────────────────────────── */}
        <div
          id="piano-roll-inspector"
          className={`notator-piano-roll-sidebar ${mobileInspector ? "" : "max-sm:hidden"}`}
        >
          {/* Note Inspector */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Inspector
            </div>
            {selectedNote && overlapping.length > 1 && (
              <label className="mb-2 block text-[11px] text-notator-text-muted">
                Overlapping notes
                <select
                  className="notator-piano-roll-select mt-1 block h-7 w-full"
                  value={selectedNote.id}
                  onChange={(e) =>
                    setSelectedIds(new Set([Number(e.target.value)]))
                  }
                >
                  {overlapping.map((n) => (
                    <option key={n.id} value={n.id}>
                      #{n.id} · Ch {(n.channel ?? roll.defaultChannel) + 1} ·{" "}
                      {formatPosition(n.startTick)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selectedNote ? (
              <RollNoteInspector
                key={selectedNote.id}
                note={selectedNote}
                name={noteName(selectedNote.note)}
                position={formatPosition(selectedNote.startTick)}
                defaultChannel={roll.defaultChannel}
                loop={loop}
                scale={scale}
                onChange={(label, patch) => {
                  pushHistory(label);
                  setNotes((prev) =>
                    prev.map((n) =>
                      n.id === selectedNote.id ? { ...n, ...patch } : n,
                    ),
                  );
                }}
              />
            ) : (
              <div className="text-[11px] text-notator-text-muted">
                {selectedIds.size > 1
                  ? `${selectedIds.size} notes selected`
                  : "No note selected"}
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Timeline
            </div>
            <div className="flex gap-1" role="group" aria-label="Timeline zoom">
              <button
                type="button"
                className="notator-btn rounded flex-1"
                aria-label="Zoom out"
                disabled={pixelsPerBeat <= 12}
                onClick={() => setZoom(Math.max(12, pixelsPerBeat / 1.5))}
              >
                −
              </button>
              <button
                type="button"
                className="notator-btn rounded flex-2"
                aria-pressed={zoom === null}
                onClick={() => setZoom(null)}
              >
                {loop ? "Auto fit" : "Reset"}
              </button>
              <button
                type="button"
                className="notator-btn rounded flex-1"
                aria-label="Zoom in"
                disabled={pixelsPerBeat >= 160}
                onClick={() => setZoom(Math.min(160, pixelsPerBeat * 1.5))}
              >
                +
              </button>
            </div>
          </div>

          {!readOnly && (
            <div className="grid grid-cols-2 gap-1 border-b border-notator-border px-3 py-2">
              {(["cut", "copy", "paste", "duplicate", "snap"] as const).map(
                (action) => (
                  <button
                    key={action}
                    type="button"
                    className={`notator-btn rounded ${action === "snap" ? "col-span-2" : ""}`}
                    disabled={
                      action === "paste" ? !clipboard.length : !selectedIds.size
                    }
                    onClick={() => editSelection(action)}
                  >
                    {action === "snap"
                      ? "Snap selection (Q)"
                      : action === "paste"
                        ? "Paste at cursor"
                        : action[0].toUpperCase() + action.slice(1)}
                  </button>
                ),
              )}
            </div>
          )}

          {/* Transpose */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Transpose
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => handleTranspose(-1)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
              >
                -1 semi
              </button>
              <button
                onClick={() => handleTranspose(1)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
              >
                +1 semi
              </button>
              <button
                onClick={() => handleTranspose(-12)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
              >
                -1 oct
              </button>
              <button
                onClick={() => handleTranspose(12)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
              >
                +1 oct
              </button>
            </div>
          </div>

          {/* Velocity Tools */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Velocity
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={handleVelocityRampUp}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Raise velocity from 1 to 127"
                id="vel-ramp-up"
              >
                ↗ Ramp up
              </button>
              <button
                onClick={handleVelocityRampDown}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Lower velocity from 127 to 1"
                id="vel-ramp-down"
              >
                ↘ Ramp down
              </button>
              <button
                onClick={handleVelocityHumanize}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Add ±15 random jitter to velocities"
                id="vel-humanize"
              >
                Humanize
              </button>
              <button
                onClick={() => handleVelocityFix(127)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Set all selected to velocity 127"
                id="vel-fix-127"
              >
                Fix 127
              </button>
              <button
                onClick={() => handleVelocityFix(100)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Set all selected to velocity 100"
                id="vel-fix-100"
              >
                Fix 100
              </button>
              <button
                onClick={() => handleVelocityFix(64)}
                className="notator-btn rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
                title="Set all selected to velocity 64"
                id="vel-fix-64"
              >
                Fix 64
              </button>
            </div>
            <div className="text-[11px] text-notator-text-muted mt-1.5 opacity-60">
              Select notes, then drag their velocity bars.
            </div>
          </div>

          {/* Loop Region (sidebar control) */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Loop Region
            </div>
            {loopEnabled && loopStart >= 0 && loopEnd > loopStart ? (
              <div className="space-y-1 text-[10px]">
                <div className="flex justify-between">
                  <span className="text-notator-text-dim">START</span>
                  <span className="font-bold tabular-nums text-notator-green">
                    {formatPosition(loopStart)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-notator-text-dim">END</span>
                  <span className="font-bold tabular-nums text-notator-green">
                    {formatPosition(loopEnd)}
                  </span>
                </div>
                <button
                  onClick={() => onSetLoopRegion?.(-1, -1)}
                  className="notator-btn w-full rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text mt-1"
                >
                  Clear Loop Region
                </button>
              </div>
            ) : (
              <div className="text-[11px] text-notator-text-muted">
                {loopEnabled
                  ? "⌥ Click ruler = set start\n⇧ Click = set end"
                  : "Enable loop first"}
              </div>
            )}
          </div>

          {/* Selection */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Selection
            </div>
            <div className="space-y-1">
              <button
                disabled={readOnly}
                onClick={handleSelectAll}
                className="notator-btn w-full rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
              >
                Select All ({editableNotes.length})
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="notator-btn w-full rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text"
                disabled={selectedIds.size === 0}
              >
                Deselect
              </button>
              <button
                onClick={handleDeleteSelected}
                className="notator-btn w-full rounded px-2 py-1 text-[10px] border-notator-red text-notator-red hover:bg-notator-red/20"
                disabled={selectedIds.size === 0}
              >
                Delete ({selectedIds.size})
              </button>
            </div>
          </div>

          {/* History Log */}
          <div className="px-3 py-2 border-b border-notator-border">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              History
            </div>
            <div className="flex gap-1 mb-2">
              <button
                onClick={undo}
                disabled={undoStack.length === 0}
                className="notator-btn flex-1 rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text disabled:opacity-30"
              >
                ↩ Undo ({undoStack.length})
              </button>
              <button
                onClick={redo}
                disabled={redoStack.length === 0}
                className="notator-btn flex-1 rounded px-2 py-1 text-[10px] border-notator-border text-notator-text-dim hover:text-notator-text disabled:opacity-30"
              >
                ↪ Redo ({redoStack.length})
              </button>
            </div>
            <div className="max-h-24 overflow-y-auto space-y-0.5">
              {undoStack.length === 0 && redoStack.length === 0 ? (
                <div className="text-[11px] text-notator-text-muted">
                  No actions yet
                </div>
              ) : (
                <>
                  {[...undoStack]
                    .reverse()
                    .slice(0, 8)
                    .map((entry, i) => (
                      <div
                        key={`u-${i}`}
                        className={`text-[10px] px-1 py-0.5 rounded ${
                          i === 0
                            ? "bg-notator-green/10 text-notator-green"
                            : "text-notator-text-dim"
                        }`}
                      >
                        {i === 0 ? "▸ " : "  "}
                        {entry.label}
                      </div>
                    ))}
                  {redoStack.length > 0 && (
                    <div className="text-[10px] px-1 text-notator-text-dim opacity-50 border-t border-notator-border pt-0.5 mt-0.5">
                      {[...redoStack].reverse().map((entry, i) => (
                        <div key={`r-${i}`} className="line-through">
                          {entry.label}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Keyboard Shortcuts */}
          <div className="px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-widest text-notator-text-dim mb-2">
              Shortcuts
            </div>
            <div className="space-y-0.5 text-[11px] text-notator-text-muted">
              <div>⌘Z undo</div>
              <div>⌘⇧Z redo</div>
              <div>Space play/pause</div>
              <div>L toggle loop</div>
              <div>M toggle mute</div>
              <div>S toggle solo</div>
              <div>↑↓ ±1 semitone</div>
              <div>⇧↑↓ ±1 octave</div>
              <div>←→ move in time</div>
              <div>⌫ delete</div>
              <div>⌘A select all</div>
              <div>⌘X / C / V cut, copy, paste</div>
              <div>⌘D duplicate</div>
              <div>Q snap selection</div>
              <div>Esc close/deselect</div>
              <div>⌥ Click ruler = loop start</div>
              <div>⇧ Click ruler = loop end</div>
            </div>
          </div>
        </div>

        {mobileInspector && (
          <button type="button" className="pr-inspector-dismiss sm:hidden" aria-label="Close inspector"
            onClick={() => setMobileInspector(false)} />
        )}

        {/* ─── CANVAS AREA ──────────────────────────────────────── */}
        <div
          ref={hScrollRef}
          className="@container min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
          onScroll={(e) =>
            setScrollLeft(Math.max(0, e.currentTarget.scrollLeft))
          }
        >
          <div
            className="h-full min-w-full"
            style={{ width: musicWidth + viewport.scrollbar }}
          >
            <div className="sticky left-0 flex h-full w-[100cqw] flex-col">
              {/* Ruler / scrubber */}
              <div
                className="flex-shrink-0 relative"
                style={{ height: RULER_HEIGHT }}
              >
                <canvas
                  ref={rulerCanvasRef}
                  onMouseDown={handleRulerMouseDown}
                  style={{ cursor: "pointer" }}
                />
                <canvas
                  ref={rulerOverlayRef}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    pointerEvents: "none",
                  }}
                />
              </div>

              {/* Main grid */}
              <div
                ref={containerRef}
                className="flex-1 overflow-y-auto overflow-x-hidden relative"
                style={{
                  cursor:
                    tool === "draw"
                      ? "crosshair"
                      : tool === "erase"
                        ? "not-allowed"
                        : "default",
                }}
              >
                <canvas
                  ref={canvasRef}
                  tabIndex={0}
                  aria-label="Note grid"
                  className="touch-none outline-none"
                  style={{cursor: tool === "pan" ? "grab" : undefined}}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={finishGridGesture}
                  onPointerCancel={finishGridGesture}
                  onLostPointerCapture={finishGridGesture}
                />
                <canvas
                  ref={overlayCanvasRef}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    pointerEvents: "none",
                  }}
                />
              </div>

              {/* Velocity lane */}
              <div
                className="border-t border-notator-border flex-shrink-0 relative"
                style={{
                  height: velocityHeight,
                  cursor: selectedIds.size > 0 ? "crosshair" : "default",
                }}
              >
                <canvas
                  ref={velocityCanvasRef}
                  style={{touchAction: selectedIds.size && tool !== "pan" ? "none" : "auto"}}
                  onPointerDown={handleVelocityPointerDown}
                  onPointerMove={handleVelocityPointerMove}
                  onPointerUp={finishVelocityGesture}
                  onPointerCancel={finishVelocityGesture}
                  onLostPointerCapture={finishVelocityGesture}
                  onPointerLeave={finishVelocityGesture}
                />
                <canvas
                  ref={velOverlayRef}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    pointerEvents: "none",
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
