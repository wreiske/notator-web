"use client";

import { useEventTick, type EventPlayback } from "./EventTransport";
import {
  memo,
  useState,
  useMemo,
  useRef,
  useLayoutEffect,
  useEffectEvent,
  useImperativeHandle,
  type PointerEvent,
  type Ref,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  ZoomIn,
  ZoomOut,
  MousePointer2,
  Pencil,
  Eraser,
  Hand,
  LocateFixed,
} from "lucide-react";
import {
  attack,
  axisFor,
  barAt,
  matrixDrag,
  matrixLines,
  matrixPoint,
  matrixRepeat,
  matrixSource,
  matrixStep,
  matrixZoom,
  paintNotes,
  rightButtonPoints,
  stampDefaults,
  stroke,
  type Attack,
  type MatrixAxis,
  type MatrixPoint,
  type MatrixStroke,
} from "@/lib/notator/event-graphics";
import type {
  EventEdit,
  EventInfo,
  EventSnapshot,
  MatrixNote,
  SignatureChange,
} from "@/lib/son-parser/types";
import { eventPosition, FIRST_TICK, LAST_TICK } from "@/lib/notator/event-list";
import { midiNoteName } from "@/lib/notator/format";

const rows = 144,
  keys = 62,
  gutter = 32,
  width = keys * 8 + gutter,
  height = rows + 20;
const ink = "var(--color-notator-text)",
  accent = "var(--color-notator-accent)",
  highlight = "var(--color-notator-amber)",
  cyan = "var(--color-notator-cyan)";
const button =
  "notator-btn inline-flex min-h-7 items-center justify-center gap-1 rounded px-1.5 py-1 text-[11px] disabled:opacity-35 aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan";
const tools = [
  ["select", "Select", MousePointer2],
  ["draw", "Draw", Pencil],
  ["erase", "Erase", Eraser],
  ["pan", "Pan", Hand],
] as const;
type Tool = (typeof tools)[number][0];
export interface MatrixControl {
  zoom: (amount: number) => void;
  scroll: (amount: number, fine?: boolean) => void;
}
interface Props {
  snapshot: EventSnapshot;
  signatures: SignatureChange[];
  shown: EventInfo[];
  focus: number;
  cursor: number;
  playback?: EventPlayback;
  freeze?: () => void;
  snap: number;
  channel: number;
  drumNames?: string[];
  select: (index: number) => void;
  audition?: (key: number, velocity: number) => void;
  edit: (edit: EventEdit) => void;
  ref?: Ref<MatrixControl>;
}
interface Gesture {
  pointer: number;
  revision: string;
  mode: Tool;
  toggle: boolean;
  x: number;
  y: number;
  axis?: MatrixAxis;
  source?: Attack;
  template: Pick<MatrixNote, "velocity" | "length" | "channel" | "index">;
  points: MatrixPoint[];
  current?: MatrixStroke;
  auditioned?: number;
  hold?: { point: MatrixPoint; timer: number };
}
function stopRepeat(drag: Gesture | null) {
  if (!drag?.hold) return;
  window.clearTimeout(drag.hold.timer);
  drag.hold = undefined;
}
const clampTop = (n: number) =>
  Math.max(FIRST_TICK, Math.min(LAST_TICK, Math.round(n)));
const lowKey = (n: number) =>
  Math.min(128 - keys, Math.max(0, Math.floor(n / 12) * 12));
const black = (key: number) => [1, 3, 6, 8, 10].includes(key % 12);
function pointer(e: PointerEvent<SVGSVGElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) * width) / Math.max(1, rect.width) - gutter,
    y: ((e.clientY - rect.top) * height) / Math.max(1, rect.height),
  };
}
const MatrixGrid = memo(function MatrixGrid({
  lines,
  first,
  top,
  step,
}: {
  lines: ReturnType<typeof matrixLines>;
  first: number;
  top: number;
  step: number;
}) {
  const pitches = Array.from({ length: keys }, (_, i) => first + i);
  return (
    <>
      <rect width={width} height={rows} fill="var(--color-notator-bg-deep)" />
      {pitches.map((key, i) => (
        <rect
          key={key}
          x={gutter + 8 * i}
          y={0}
          width={8}
          height={rows}
          fill={black(key) ? "transparent" : ink}
          opacity={0.045}
          stroke={ink}
          strokeWidth={key % 12 === 0 ? 0.8 : 0.3}
        />
      ))}
      <rect
        width={gutter}
        height={height}
        fill="var(--color-notator-surface)"
      />
      {lines.map(({ tick, beat, label }) => {
        const y = (tick - top) / step;
        return (
          <g key={tick} pointerEvents="none">
            <line
              x1={label ? 0 : gutter}
              y1={y}
              x2={width}
              y2={y}
              stroke={label ? accent : ink}
              strokeOpacity={label ? 0.7 : beat ? 0.38 : 0.18}
              strokeDasharray={beat ? undefined : "1 2"}
              strokeWidth={label ? 0.8 : 0.5}
            />
            {label && (
              <text
                x={gutter - 4}
                y={y + 7}
                fontSize={6}
                fontWeight="bold"
                textAnchor="end"
                fill={accent}
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
});
const MatrixKey = memo(function MatrixKey({
  pitch: key,
  i,
  label: name,
  selected,
}: {
  pitch: number;
  i: number;
  label?: string;
  selected: boolean;
}) {
  const label = midiNoteName(key);
  const dark = black(key),
    x = gutter + 8 * i;
  return (
    <g key={key} className="cursor-pointer">
      <title>{name?.trim() || label}</title>
      <rect
        x={x}
        y={rows}
        width={8}
        height={dark ? 12 : 20}
        fill={selected ? "#46d3e7" : dark ? "#162134" : "#edf2fa"}
        stroke="#162134"
        strokeWidth={0.4}
      />
      {key % 12 === 0 && (
        <text
          x={x + 4}
          y={rows + 17}
          fontSize={4.6}
          fontWeight="bold"
          textAnchor="middle"
          fill="#162134"
        >
          {label}
        </text>
      )}
    </g>
  );
});
const NoteShape = memo(function NoteShape({
  n,
  first,
  top,
  step,
  scale,
  signatures,
  drumNames,
  selected,
  changingNote,
  draft,
  tool,
  velocity,
}: {
  n: MatrixNote;
  first: number;
  top: number;
  step: number;
  scale: number;
  signatures: SignatureChange[];
  drumNames?: string[];
  selected: boolean;
  changingNote: boolean;
  draft: boolean;
  tool: Tool;
  velocity: boolean;
}) {
  const x = gutter + (n.key - first) * 8 + 1;
  const y = (n.fileTick - top) / step;
  const end = (n.fileTick + (n.length ?? step * 4) - top) / step;
  const color = draft ? cyan : selected ? highlight : accent;
  const drawHeight = Math.max(2.5, end - y);
  const label =
    (drumNames?.[n.key]?.trim() || midiNoteName(n.key)) +
    " · " +
    eventPosition(n.fileTick, scale, signatures) +
    " · " +
    n.velocity +
    " · " +
    (n.length == null ? "missing release" : n.length + " ticks");
  return (
    <g
      data-note={n.index}
      opacity={changingNote && !draft ? 0.18 : 1}
      className={
        draft
          ? "pointer-events-none"
          : tool === "erase"
            ? "cursor-crosshair"
            : velocity
              ? "cursor-ns-resize"
              : "cursor-grab"
      }
    >
      <title>{label}</title>
      <rect
        x={x}
        y={y}
        width={6}
        height={drawHeight}
        rx={0.8}
        fill={color}
        fillOpacity={selected || draft ? 1 : 0.48 + n.velocity / 250}
        stroke={color}
        strokeWidth={0.5}
        strokeDasharray={n.length == null ? "2 1" : undefined}
      />
      {!draft && tool === "select" && !velocity && n.length != null && (
        <rect
          x={x}
          y={y + drawHeight - Math.min(3.2, drawHeight * 0.4)}
          width={6}
          height={Math.min(3.2, drawHeight * 0.4)}
          data-resize
          className="cursor-ns-resize"
          fill="currentColor"
          opacity=".4"
        />
      )}
    </g>
  );
});
function MatrixPlayhead({
  playback,
  cursor,
  top,
  step,
  span,
}: {
  playback?: EventPlayback;
  cursor: number;
  top: number;
  step: number;
  span: number;
}) {
  const live = useEventTick(playback);
  const tick = playback ? live : cursor;
  if (tick == null || tick < top || tick >= top + span) return null;
  const y = (tick - top) / step;
  return (
    <line
      x1={gutter}
      x2={width}
      y1={y}
      y2={y}
      stroke={cyan}
      strokeWidth={0.65}
      pointerEvents="none"
      data-playhead="events"
    />
  );
}
export function EventMatrix({
  playback,
  freeze,
  snapshot,
  shown,
  signatures,
  focus,
  cursor,
  snap,
  channel,
  drumNames,
  select,
  audition,
  edit,
  ref,
}: Props) {
  const { events, fileTickScale: scale, revision } = snapshot;
  const focused = matrixSource(events, focus);
  const at =
    focused?.fileTick ?? events[focus]?.fileTick ?? Math.round(cursor * scale);
  const [zoom, setZoom] = useState(4);
  const step = matrixStep(matrixZoom[zoom]);
  const span = rows * step;
  const [first, setFirst] = useState(() =>
    focused && (focused.key < 36 || focused.key >= 36 + keys)
      ? lowKey(focused.key - 24)
      : 36,
  );
  const [top, setTop] = useState(() =>
    clampTop(
      Math.max(barAt(signatures, scale, at).start, at - Math.floor(span / 2)),
    ),
  );
  const [tool, setTool] = useState<Tool>("select");
  const [velocity, setVelocity] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [preview, setPreview] = useState<MatrixStroke>();
  const [hover, setHover] = useState<MatrixPoint>();
  const gesture = useRef<Gesture | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const sampled = useRef<Attack | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const bar = barAt(signatures, scale, top);
  const pitches = Array.from({ length: keys }, (_, i) => first + i);
  const notes = useMemo(
    () =>
      shown
        .filter(attack)
        .map((e) => matrixSource(events, e.index))
        .filter((n): n is Attack => !!n),
    [shown, events],
  );
  const lines = useMemo(
    () =>
      matrixLines(
        signatures,
        scale,
        top,
        span,
        Math.max(step * 4, snap || 48 * scale),
      ),
    [signatures, scale, top, span, step, snap],
  );
  const describe = (note: MatrixPoint) =>
    [
      drumNames?.[note.key]?.trim() || midiNoteName(note.key),
      eventPosition(note.fileTick, scale, signatures),
    ].join(" · ");
  const endOf = (note: MatrixNote) => note.fileTick + (note.length ?? step * 4);
  const visible = (note: MatrixNote) =>
    note.key >= first &&
    note.key < first + keys &&
    note.fileTick < top + span &&
    endOf(note) >= top;
  const point = (x: number, y: number) =>
    matrixPoint(first, top, x, y, matrixZoom[zoom], snap);
  function scroll(amount: number, fine = false) {
    let tick = top;
    for (let i = 0; i < Math.abs(amount); i++) {
      if (fine) tick += Math.sign(amount) * Math.max(step * 8, snap);
      else
        tick =
          amount < 0
            ? barAt(signatures, scale, tick - 1).start
            : barAt(signatures, scale, tick).end;
    }
    setTop(clampTop(tick));
    setHover(undefined);
  }
  function magnify(delta: number) {
    const target = Math.min(matrixZoom.length - 1, Math.max(0, zoom + delta));
    const next = matrixStep(matrixZoom[target]);
    if (at >= top && at < top + span)
      setTop(clampTop(at - Math.round((at - top) / step) * next));
    setZoom(target);
    setHover(undefined);
  }
  useImperativeHandle(ref, () => ({ zoom: magnify, scroll }));
  function reveal(tick: number, key?: number) {
    if (tick < top || tick >= top + span)
      setTop(
        clampTop(
          Math.max(
            barAt(signatures, scale, tick).start,
            tick - Math.floor(span / 2),
          ),
        ),
      );
    if (key == null) return;
    let low = first;
    if (key < first || key >= first + keys) {
      low = lowKey(key - 24);
      setFirst(low);
    }
    const el = scroller.current;
    if (el && el.scrollWidth > el.clientWidth) {
      const x = ((gutter + 8 * (key - low) + 4) * el.scrollWidth) / width;
      if (x < el.scrollLeft + 8 || x > el.scrollLeft + el.clientWidth - 8)
        el.scrollLeft = x - el.clientWidth / 2;
    }
  }
  function cancel() {
    stopRepeat(gesture.current);
    gesture.current = null;
    pan.current = null;
    setPreview(undefined);
    setHover(undefined);
  }
  useLayoutEffect(() => {
    const hide = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hide);
      stopRepeat(gesture.current);
    };
  }, []);

  // A selection in the table can be many pages from the visible Matrix.
  // Manual navigation should remain independent until the selection changes.
  const synchronize = useEffectEvent(() => {
    if (gesture.current && gesture.current.revision !== revision) {
      cancel();
    }
    if (focus >= 0 && !gesture.current) reveal(at, focused?.key);
  });
  useLayoutEffect(() => {
    sampled.current = undefined;
  }, [revision, channel]);
  useLayoutEffect(() => {
    synchronize();
  }, [focus, revision]);

  function hold(drag: Gesture, at: MatrixPoint, replace: boolean) {
    let repeats = 0;
    const tick = () => {
      if (gesture.current !== drag || !drag.hold) return;
      drag.points = rightButtonPoints(at, drag.source, replace, ++repeats);
      drag.current = paintNotes(drag.points, drag.template, drag.source, true);
      setPreview(drag.current);
      const note = drag.current.notes[0];
      drag.auditioned = note?.key;
      if (note) audition?.(note.key, note.velocity);
      drag.hold.timer = window.setTimeout(tick, matrixRepeat.interval);
    };
    drag.hold = { point: at, timer: window.setTimeout(tick, matrixRepeat.delay) };
  }

  function start(e: PointerEvent<SVGSVGElement>) {
    if (gesture.current || pan.current || !e.isPrimary || ![0, 2].includes(e.button)) return;
    const { x, y } = pointer(e);
    const mark = (e.target as Element).closest("[data-note]");
    if (tool === "pan" || (e.pointerType === "touch" && tool === "select" && !mark && y < rows)) {
      e.preventDefault();
      freeze?.();
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = { id: e.pointerId, x: e.clientX, y, left: scroller.current?.scrollLeft ?? 0, top };
      setHover(undefined);
      return;
    }
    if (x < 0 || y < 0) return;
    e.preventDefault();
    freeze?.();
    e.currentTarget.focus({ preventScroll: true });
    const { key } = point(x, y);
    if (y >= rows) {
      audition?.(key, focused?.velocity ?? 80);
      setHover({ key, fileTick: at });
      return;
    }
    const note = mark
      ? matrixSource(events, Number(mark.getAttribute("data-note")))
      : undefined;
    let mode = e.button === 2 ? "draw" : tool;
    if (mode === "select" && !note) {
      if (e.detail < 2) return;
      mode = "draw";
    }
    if (mode === "erase" && !note) return;
    const lift = e.button === 2 && note;
    const sample = focused ?? sampled.current;
    const template = sample ?? stampDefaults(scale, channel < 0 ? 0 : channel);
    const drag: Gesture = {
      pointer: e.pointerId,
      revision,
      mode,
      toggle: e.button === 2,
      x,
      y,
      source: mode === "draw" ? lift || undefined : note,
      template,
      points: [],
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = drag;
    if (mode === "select" && note) {
      if (e.altKey || velocity) drag.axis = "velocity";
      else if ((e.target as Element).closest("[data-resize]"))
        drag.axis = "length";
      select(note.index);
      sampled.current = note;
      drag.auditioned = note.key;
      audition?.(note.key, note.velocity);
      return;
    }
    if (mode === "erase" && note)
      drag.current = { ...stroke(), erase: [note.index] };
    if (mode === "draw") {
      const p = point(x, y);
      const replace = e.ctrlKey || e.metaKey;
      drag.points = rightButtonPoints(p, drag.source, replace);
      if (drag.points.length) {
        drag.auditioned = p.key;
        audition?.(p.key, (lift || template).velocity);
      }
      drag.current = paintNotes(
        drag.points,
        template,
        drag.source,
        drag.toggle,
      );
      if (repeat && drag.toggle && e.pointerType === "mouse") hold(drag, p, replace);
    }
    setPreview(drag.current);
  }

  function move(e: PointerEvent<SVGSVGElement>) {
    const { x, y } = pointer(e);
    if (pan.current) {
      const from = pan.current;
      if (from.id !== e.pointerId) return;
      if (scroller.current) scroller.current.scrollLeft = from.left + from.x - e.clientX;
      setTop(clampTop(from.top + (from.y - y) * step));
      return;
    }
    const p = point(x, y);
    const drag = gesture.current;
    if (!drag) {
      setHover(x < 0 ? undefined : p);
      return;
    }
    if (e.pointerId !== drag.pointer || drag.revision !== revision) return;
    if (drag.hold) {
      const start = drag.hold.point;
      if (x >= 0 && x < keys * 8 && y >= 0 && y < rows &&
          start.key === p.key && start.fileTick === p.fileTick) return;
      stopRepeat(drag);
    }
    const dx = x - drag.x,
      dy = y - drag.y;
    if (drag.mode === "select" && drag.source) {
      drag.axis ??= axisFor(dx, dy);
      if (!drag.axis) return;
      const value = matrixDrag(
        drag.source,
        drag.axis,
        drag.axis === "pitch" ? dx : dy,
        step,
        snap,
      );
      drag.current = stroke(value);
    } else if (drag.mode === "erase" && drag.current) {
      const found = notes.find(
        (n) =>
          n.key === p.key &&
          n.fileTick <= top + y * step &&
          endOf(n) >= top + y * step &&
          !drag.current?.erase.includes(n.index),
      );
      if (!found) return;
      drag.current = {
        ...drag.current,
        erase: [...drag.current.erase, found.index],
      };
    } else if (drag.mode === "draw") {
      if (x < 0 || x >= keys * 8 || y < 0 || y >= rows) return;
      const last = drag.points.at(-1);
      if (last?.fileTick === p.fileTick && last?.key === p.key) return;
      if (!last && Math.abs(dx) + Math.abs(dy) < 1) return;
      drag.points.push(p);
      drag.current = paintNotes(
        drag.points,
        drag.template,
        drag.source,
        drag.toggle,
      );
    }
    const note = drag.current?.notes.at(-1);
    if (note && drag.auditioned !== note.key) {
      audition?.(note.key, note.velocity);
      drag.auditioned = note.key;
    }
    setPreview(drag.current);
  }
  function finish(e: PointerEvent<SVGSVGElement>, commit: boolean) {
    if (pan.current?.id === e.pointerId) pan.current = null;
    const drag = gesture.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    stopRepeat(drag);
    gesture.current = null;
    setPreview(undefined);
    setHover(undefined);
    if (
      commit &&
      drag.revision === revision &&
      drag.current &&
      (drag.current.notes.length || drag.current.erase.length)
    )
      edit(drag.current);
  }
  const last = preview?.notes.at(-1);
  const readout = last ?? hover ?? focused;
  const changing = new Set([
    ...(preview?.erase ?? []),
    ...(preview?.notes.map((n) => n.index) ?? []),
  ]);
  function paint(n: MatrixNote, id: string, draft = false) {
    return (
      <NoteShape
        key={id}
        n={n}
        first={first}
        top={top}
        step={step}
        scale={scale}
        drumNames={drumNames}
        signatures={signatures}
        selected={n.index != null && n.index === focused?.index}
        changingNote={n.index != null && changing.has(n.index)}
        draft={draft}
        tool={tool}
        velocity={velocity}
      />
    );
  }
  return (
    <section
      className="event-matrix shrink-0 border-t border-notator-border-bright bg-notator-bg text-[11px]"
      aria-label="Matrix editor"
    >
      <div className="matrix-toolbar flex items-center gap-1 overflow-x-auto border-b border-notator-border bg-notator-surface px-2 py-1 whitespace-nowrap">
        <div className="matrix-modes flex items-center gap-1">
        {tools.map(([mode, label, Icon]) => (
          <button
            type="button"
            key={mode}
            className={button}
            aria-pressed={tool === mode && !(mode === "select" && velocity)}
            onClick={() => { setTool(mode); setVelocity(false); }}
          >
            <Icon size={12} />
            {label}
          </button>
        ))}
        <button
          className={button}
          type="button"
          title="Drag vertically to change velocity. Or hold Alt in Select."
          aria-pressed={velocity && tool === "select"}
          onClick={() => {
            setTool("select");
            setVelocity(!velocity || tool !== "select");
          }}
        >
          Velocity
        </button>
        </div>
        <div className="matrix-navigation flex items-center gap-1">
        <button
          type="button"
          className={button}
          onClick={() => setFirst(lowKey(first === 66 ? 60 : first - 12))}
          disabled={first <= 0}
          aria-label="Lower octave"
        >
          <ChevronLeft size={13} />
        </button>
        <span className="min-w-7 text-center">{midiNoteName(first)}</span>
        <button
          type="button"
          className={button}
          onClick={() => setFirst(lowKey(first + 12))}
          disabled={first + keys >= 128}
          aria-label="Higher octave"
        >
          <ChevronRight size={13} />
        </button>
        <button
          className={button}
          type="button"
          aria-label="Zoom out"
          disabled={!zoom}
          title="Zoom out (Z)"
          onClick={() => magnify(-1)}
        >
          <ZoomOut size={13} />
        </button>
        <span className="min-w-10 text-center tabular-nums">
          1/{matrixZoom[zoom]}
        </span>
        <button
          className={button}
          type="button"
          aria-label="Zoom in"
          title="Zoom in (Shift+Z)"
          disabled={zoom === matrixZoom.length - 1}
          onClick={() => magnify(1)}
        >
          <ZoomIn size={13} />
        </button>

        <button
          className={button}
          type="button"
          aria-label="Previous bar"
          disabled={top <= FIRST_TICK}
          title="Previous bar"
          onClick={() => scroll(-1)}
        >
          <ChevronUp size={13} />
        </button>
        <span className="min-w-12 text-center tabular-nums">
          {bar.bar < 1 ? "Pickup" : "Bar " + bar.bar}
        </span>
        <button
          className={button}
          type="button"
          aria-label="Next bar"
          disabled={top + span > LAST_TICK}
          title="Next bar (C)"
          onClick={() => scroll(1)}
        >
          <ChevronDown size={13} />
        </button>
        <button
          className={button}
          type="button"
          aria-label="Locate selected event"
          title="Return to selected event"
          onClick={() => reveal(at, focused?.key)}
        >
          <LocateFixed size={13} />
        </button>
        </div>
        <span className="matrix-readout ml-auto pr-1 text-notator-cyan tabular-nums">
          {preview && !preview.erase.length && !last
            ? "No change"
            : preview?.erase.length && !last
            ? `Erase ${preview.erase.length}`
            : readout
              ? describe(readout)
              : null}
          {last ? ` · v${last.velocity} · ${last.length ?? "?"} ticks` : ""}
        </span>
      </div>
      <div ref={scroller} className="matrix-sheet overflow-x-auto overscroll-contain">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label="Notes by pitch and time"
          tabIndex={0}
          className="block h-[clamp(180px,29dvh,340px)] w-full min-w-[680px] touch-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-notator-cyan"
          preserveAspectRatio="none"
          style={{ cursor: tool === "pan" ? "grab" : undefined }}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={start}
          onPointerMove={move}
          onPointerLeave={() => setHover(undefined)}
          onPointerUp={(e) => finish(e, true)}
          onPointerCancel={(e) => finish(e, false)}
          onLostPointerCapture={(e) => finish(e, false)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !gesture.current) return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }}
        >
          <MatrixGrid first={first} lines={lines} step={step} top={top} />
          {readout && readout.key >= first && readout.key < first + keys && (
            <rect
              x={gutter + (readout.key - first) * 8}
              width={8}
              height={rows}
              fill={cyan}
              opacity={0.13}
              pointerEvents="none"
            />
          )}
          {notes.filter(visible).map((n) => paint(n, String(n.index)))}
          {preview?.notes
            .filter(visible)
            .map((n, i) => paint(n, "ghost" + i, true))}
          <MatrixPlayhead
            playback={playback}
            cursor={cursor * scale}
            top={top}
            span={span}
            step={step}
          />
          <rect
            x={gutter}
            y={rows}
            width={keys * 8}
            height={20}
            fill="#edf2fa"
          />
          {pitches.map((key, i) => (
            <MatrixKey
              key={key}
              pitch={key}
              i={i}
              label={drumNames?.[key]}
              selected={key === readout?.key}
            />
          ))}
        </svg>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 border-t border-notator-border px-3 py-1 text-[10px] text-notator-text-muted">
        <label className="matrix-repeat flex cursor-pointer items-center gap-1 py-1 text-notator-text"
          title="Hold the right mouse button still to alternate between placing and lifting a note.">
          <input type="checkbox" checked={repeat}
            onChange={(e) => {
              cancel();
              setRepeat(e.target.checked);
            }} />
          Right-button repeat
        </label>
        <span>
          {tool === "pan"
            ? "Drag to move through pitches and time."
            : tool === "draw"
            ? "Drag to draw notes. Select a note first to use its velocity, length and channel."
            : tool === "erase"
              ? "Drag over notes to erase. Undo restores the whole stroke."
              : velocity
                ? "Drag up for louder, down for softer."
                : "Drag across for pitch, down for time, or pull the tip to change length."}
          {tool !== "pan" && (
            <span className="matrix-pointer-hint">
              {repeat
                ? " Hold the right button still to place and lift. Release to keep the preview. Esc cancels."
                : " Right-click to draw or erase."}
            </span>
          )}
        </span>
        <span className="ml-auto hidden sm:inline">
          Z / Shift+Z · Zoom　 C / Shift+C · Scroll
        </span>
      </div>
    </section>
  );
}
