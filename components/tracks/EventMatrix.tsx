"use client";

import { useEventTick, type EventPlayback } from "./EventTransport";
import { MatrixDivider } from "./MatrixDivider";
import { MatrixField } from "./MatrixField";
import {
  memo,
  useId,
  useState,
  useMemo,
  useRef,
  useLayoutEffect,
  useEffectEvent,
  useImperativeHandle,
  type PointerEvent,
  type CSSProperties,
  type Ref,
} from "react";
import {
  formatTicksAsMs,
  normalizeMouseButton,
  normalizeMouseButtonsMask,
} from "@/lib/notator/mouse-ux";
import { useMouseUx } from "@/lib/ui/mouse-ux-context";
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
  matrixSource,
  matrixStep,
  matrixZoom,
  paintNotes,
  stampDefaults,
  stroke,
  type Attack,
  type MatrixAxis,
  type MatrixPoint,
  type MatrixStroke,
} from "@/lib/notator/event-graphics";
import {
  matrixGrab,
  matrixHeight,
  matrixNavigation,
  mouseMotion,
  nextStamp,
  pressRightButton,
  repeatDelay,
  repeatInterval,
  sampleRightButton,
  stampCommand,
  velocityDrag,
  type MatrixBrush,
  type MatrixCursor,
  type MatrixMotion,
  type MatrixStamp,
} from "@/lib/notator/matrix-mouse";
import {
  sampleVelocity,
  velocityCursor,
  velocityDelay,
  velocityInterval,
} from "@/lib/notator/matrix-velocity";
import type {
  EventEdit,
  EventInfo,
  EventSnapshot,
  MatrixNote,
  SignatureChange,
} from "@/lib/son-parser/types";
import { eventPosition, FIRST_TICK, LAST_TICK } from "@/lib/notator/event-list";
import { midiNoteName } from "@/lib/notator/format";

const keys = 62,
  gutter = 32,
  width = keys * 8 + gutter;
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
  navigate: (code: string, shift: boolean) => boolean;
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
  lengthTimeDisplay?: boolean;
  bpm?: number;
  hiRes1536?: boolean;
  select: (index: number) => void;
  audition?: (key: number, velocity: number) => void;
  edit: (edit: EventEdit) => string | void;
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
  motion?: MatrixMotion;
  source?: Attack;
  template: MatrixStamp;
  stamp?: MatrixStamp;
  points: MatrixPoint[];
  current?: MatrixStroke;
  auditioned?: number;
  initialTop?: number;
  hold?: { cursor: MatrixCursor; timer: number; follow: boolean };
  veloc?: {
    timer: number;
    note?: Attack;
    buttons: number;
    control: boolean;
    reset: boolean;
  };
}
function stopRepeat(drag: Gesture | null) {
  if (drag?.veloc) {
    window.clearTimeout(drag.veloc.timer);
    drag.veloc = undefined;
  }
  if (!drag?.hold) return;
  window.clearTimeout(drag.hold.timer);
  drag.hold = undefined;
}
const clampTop = (n: number) =>
  Math.max(FIRST_TICK, Math.min(LAST_TICK, Math.round(n)));
const lowKey = (n: number) =>
  Math.min(128 - keys, Math.max(0, Math.floor(n / 12) * 12));
const black = (key: number) => [1, 3, 6, 8, 10].includes(key % 12);
function pointer(e: PointerEvent<SVGSVGElement>, height: number) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) * width) / Math.max(1, rect.width) - gutter,
    y: ((e.clientY - rect.top) * height) / Math.max(1, rect.height),
  };
}
const MatrixGrid = memo(function MatrixGrid({
  rows,
  lines,
  first,
  top,
  step,
}: {
  rows: number;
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
        height={rows + 20}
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
  rows,
  pitch: key,
  i,
  label: name,
  selected,
}: {
  rows: number;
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
  lengthTimeDisplay,
  bpm = 120,
  hiRes1536 = false,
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
  lengthTimeDisplay?: boolean;
  bpm?: number;
  hiRes1536?: boolean;
}) {
  const x = gutter + (n.key - first) * 8 + 1;
  const y = (n.fileTick - top) / step;
  const end = (n.fileTick + (n.length ?? step * 4) - top) / step;
  const color = draft ? cyan : selected ? highlight : accent;
  const drawHeight = Math.max(2.5, end - y);
  const lengthLabel =
    n.length == null
      ? "missing release"
      : lengthTimeDisplay
        ? `${n.length}t (${formatTicksAsMs(n.length, bpm, hiRes1536)})`
        : `${n.length} ticks`;
  const label =
    (drumNames?.[n.key]?.trim() || midiNoteName(n.key)) +
    " · " +
    eventPosition(n.fileTick, scale, signatures) +
    " · " +
    n.velocity +
    " · " +
    lengthLabel;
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
  lengthTimeDisplay = false,
  bpm = 120,
  hiRes1536 = false,
  select,
  audition,
  edit,
  ref,
}: Props) {
  const { swapMouseButtons } = useMouseUx();
  const { events, fileTickScale: scale, revision } = snapshot;
  const focused = matrixSource(events, focus);
  const at =
    focused?.fileTick ?? events[focus]?.fileTick ?? Math.round(cursor * scale);
  const [zoom, setZoom] = useState(4);
  const step = matrixStep(matrixZoom[zoom]);
  const [rows, setRows] = useState<number>(matrixHeight.normal);
  const sheetId = useId();
  const height = rows + 20;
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
  const [mouse, setMouse] = useState("direct");
  const atari = mouse === "atari";
  const [preview, setPreview] = useState<MatrixStroke>();
  const [hover, setHover] = useState<MatrixPoint & { handle?: string; velocity?: number }>();
  const gesture = useRef<Gesture | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const sampled = useRef<MatrixStamp | undefined>(undefined);
  const field = useRef(velocityCursor(-1));
  const pendingStamp = useRef<{ revision: string; stamp: MatrixStamp } | undefined>(undefined);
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
        atari ? top : 0,
      ),
    [signatures, scale, top, span, step, snap, atari],
  );
  const describe = (note: MatrixPoint) =>
    [
      drumNames?.[note.key]?.trim() || midiNoteName(note.key),
      eventPosition(note.fileTick, scale, signatures),
    ].join(" · ");
  const endOf = (note: MatrixNote) => note.fileTick + (note.length ?? step * 4);
  const visible = (note: MatrixNote) =>
    rows > 0 && note.key >= first &&
    note.key < first + keys &&
    note.fileTick < top + span &&
    endOf(note) >= top;
  const point = (x: number, y: number, native = false) =>
    matrixPoint(first, top, x, y, matrixZoom[zoom], snap, native);
  function scroll(amount: number, fine = false) {
    if (atari && navigate(amount < 0 ? "PageUp" : "PageDown", fine)) return;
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
    if (atari && navigate("KeyZ", delta > 0)) return;
    const target = Math.min(matrixZoom.length - 1, Math.max(0, zoom + delta));
    const next = matrixStep(matrixZoom[target]);
    if (at >= top && at < top + span)
      setTop(clampTop(at - Math.round((at - top) / step) * next));
    setZoom(target);
    setHover(undefined);
  }
  function navigate(code: string, shift: boolean) {
    if (!atari && code !== "NumpadParenLeft" && code !== "NumpadParenRight") return false;
    const next = matrixNavigation({ top, first, zoom }, code, shift, scale, signatures, rows);
    if (!next) return false;
    if (gesture.current || pan.current) return true;
    setFirst(next.first);
    setZoom(next.zoom);
    setTop(clampTop(next.top));
    setHover(undefined);
    return true;
  }
  useImperativeHandle(ref, () => ({ zoom: magnify, scroll, navigate }));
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
    if (gesture.current?.initialTop != null) setTop(gesture.current.initialTop);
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
    const pending = pendingStamp.current;
    sampled.current = pending?.revision === revision ? pending.stamp : undefined;
    pendingStamp.current = undefined;
  }, [revision]);
  useLayoutEffect(() => {
    pendingStamp.current = undefined;
    sampled.current = undefined;
  }, [snapshot.sourceSlot, channel, mouse, scale]);
  useLayoutEffect(() => {
    field.current = velocityCursor(-1);
  }, [snapshot.sourceSlot, channel, mouse, scale, velocity, tool]);
  useLayoutEffect(() => {
    if (gesture.current || pan.current) cancel();
  }, [rows]);
  useLayoutEffect(() => {
    synchronize();
    // The parent dialog calls showModal after this layout effect. Wait
    // for its first measurable frame so a phone can see the focused key.
    if (!scroller.current?.clientWidth && typeof window.requestAnimationFrame === "function") {
      const id = window.requestAnimationFrame(() => synchronize());
      return () => window.cancelAnimationFrame(id);
    }
  }, [focus, revision]);

  function hold(drag: Gesture, cursor: MatrixCursor, initial: MatrixBrush, control: boolean) {
    let brush = initial;
    const initialWait = repeatDelay(scale, !!sampled.current, control, !!drag.source, initial, cursor);
    let due = performance.now() + initialWait;
    const tick = () => {
      if (gesture.current !== drag || !drag.hold) return;
      brush = sampleRightButton(brush, drag.hold.cursor);
      if (drag.hold.follow) drag.stamp = nextStamp(brush.stamp);
      if (brush.view) setTop(brush.view.top);
      drag.points = brush.placed ? [drag.hold.cursor.point] : [];
      drag.current = brush.edit;
      setPreview(drag.current);
      drag.auditioned = brush.placed?.key;
      if (brush.placed) audition?.(brush.placed.key, brush.placed.velocity);
      const interval = repeatInterval(scale, control, brush, drag.hold.cursor);
      // Keep the phase through small scheduling delays. Never replay a
      // backlog of edits after a long stall or a suspended browser tab.
      const now = performance.now();
      // Compute the relative wait before adding a fractional timestamp.
      // Subtracting it again can round a whole interval up by 1 ms.
      const wait = Math.max(interval / 2, interval + Math.min(0, due - now));
      due = now + wait;
      drag.hold.timer = window.setTimeout(tick, Math.ceil(wait));
    };
    drag.hold = {
      cursor,
      follow: atari,
      timer: window.setTimeout(tick, initialWait),
    };
  }

  function holdVelocity(drag: Gesture, buttons: number, control: boolean) {
    const cursor = field.current;
    cursor.index = focused?.index ?? notes[0]?.index ?? -1;
    const delay = velocityDelay(scale, cursor.active, buttons);
    const changes = new Map<number, Attack>();
    drag.veloc = {
      timer: 0,
      buttons,
      control,
      reset: false,
      note: drag.source,
    };
    const sample = () => {
      const input = drag.veloc;
      if (!input?.buttons || !input.note || input.reset) return;
      const { note, buttons, control } = input;
      const entering = cursor.index !== note.index || drag.auditioned == null;
      // A confirmed Ctrl click can reach the numeric editor through
      // successive focus and field dispatches. Don't reset on key hover.
      if (control) {
        if (cursor.index !== note.index)
          sampleVelocity(cursor, changes, note, buttons, false);
        if (!cursor.active)
          sampleVelocity(cursor, changes, note, buttons, false);
        input.reset = true;
      }
      const value = sampleVelocity(cursor, changes, note, buttons, control);
      const current = value ?? changes.get(note.index) ?? note;
      if (entering) {
        select(note.index);
        drag.auditioned = note.key;
        audition?.(note.key, current.velocity);
      }
      if (entering || value) setHover(current);
      drag.stamp = nextStamp(current);
      if (value) {
        drag.current = stroke(...changes.values());
        setPreview(drag.current);
      }
    };
    const tick = () => {
      if (gesture.current !== drag || !drag.veloc) return;
      sample();
      drag.veloc.timer = window.setTimeout(
        tick,
        velocityInterval(scale, drag.veloc.buttons),
      );
    };
    sample();
    drag.veloc.timer = window.setTimeout(tick, delay);
  }

  function start(e: PointerEvent<SVGSVGElement>) {
    const btn = normalizeMouseButton(e.button, swapMouseButtons);
    const btns = normalizeMouseButtonsMask(e.buttons, swapMouseButtons);
    if (gesture.current || pan.current || !e.isPrimary || ![0, 2].includes(btn)) return;
    const { x, y } = pointer(e, height);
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
    const native = atari && e.pointerType === "mouse";
    const useGrab = native && (btn === 2 || tool === "select") && x < keys * 8;
    const grab = useGrab ? matrixGrab(notes, key, top + Math.floor(y) * step, top, step) : undefined;
    const note = useGrab ? grab?.note : mark
      ? matrixSource(events, Number(mark.getAttribute("data-note")))
      : undefined;
    const veloc = native && tool === "select" && velocity;
    let mode = !veloc && btn === 2 ? "draw" : tool;
    if (mode === "select" && !note && !veloc) {
      if (e.detail < 2) return;
      mode = "draw";
    }
    if (mode === "erase" && !note) return;
    const lift = btn === 2 ? note : undefined;
    const sample = native ? sampled.current : focused ?? sampled.current;
    const template = sample ?? stampDefaults(scale, channel < 0 ? 0 : channel);
    const drag: Gesture = {
      pointer: e.pointerId,
      revision,
      mode,
      toggle: btn === 2,
      x,
      y,
      source: mode === "draw" ? lift : note,
      template,
      points: [],
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = drag;
    if (veloc) {
      holdVelocity(drag, btns || (btn === 2 ? 2 : 1), e.ctrlKey);
      return;
    }
    if (mode === "select" && note) {
      if (velocityDrag(velocity, e.altKey, native)) drag.axis = "velocity";
      else if (native ? grab?.handle === "length" : (e.target as Element).closest("[data-resize]"))
        drag.axis = "length";
      if (native)
        drag.motion = { x: Math.floor(x), y: Math.floor(y), note, axis: drag.axis };
      select(note.index);
      sampled.current = note;
      drag.auditioned = note.key;
      audition?.(note.key, note.velocity);
      return;
    }
    if (mode === "erase" && note)
      drag.current = { ...stroke(), erase: [note.index] };
    if (mode === "draw") {
      const p = point(x, y, native && drag.toggle);
      const cursor = { point: p, tick: top + Math.floor(y) * step, top };
      const control = drag.toggle && (native || !!lift) && (e.ctrlKey || e.metaKey);
      const view = native && drag.toggle
        ? {
            first, top, step, scale, signatures, notes, rows, events,
            other: shown.filter(e => !e.note),
            records: events.reduce((count,e) => count + 1 + e.extRecords, 0),
          }
        : undefined;
      const brush = pressRightButton(cursor, template, lift, control, view);
      if (brush.view) {
        if (sample || lift) drag.stamp = nextStamp(brush.stamp);
        drag.initialTop = top;
        setTop(brush.view.top);
      }
      drag.current = brush.edit;
      if (brush.placed) {
        drag.points.push(p);
        drag.auditioned = p.key;
        audition?.(p.key, brush.placed.velocity);
      }
      if (mouse !== "direct" && drag.toggle && e.pointerType === "mouse")
        hold(drag, cursor, brush, control);
    }
    setPreview(drag.current);
  }

  function move(e: PointerEvent<SVGSVGElement>) {
    const { x, y } = pointer(e, height);
    if (pan.current) {
      const from = pan.current;
      if (from.id !== e.pointerId) return;
      if (scroller.current) scroller.current.scrollLeft = from.left + from.x - e.clientX;
      setTop(clampTop(from.top + (from.y - y) * step));
      return;
    }
    const drag = gesture.current;
    const p = point(x, y, atari && e.pointerType === "mouse" && (!drag || drag.toggle));
    if (!drag) {
      const grab = atari && e.pointerType === "mouse" && tool === "select" &&
        x >= 0 && x < keys * 8 && y >= 0 && y < rows
        ? matrixGrab(notes, p.key, top + Math.floor(y) * step, top, step)
        : undefined;
      setHover(x < 0 ? undefined : {
        ...(velocity && grab ? grab.note : p),
        handle: grab?.handle,
      });
      return;
    }
    if (e.pointerId !== drag.pointer || drag.revision !== revision) return;
    const btns = normalizeMouseButtonsMask(e.buttons, swapMouseButtons);
    if (drag.veloc) {
      const inside = x >= 0 && x < keys * 8 && y >= 0 && y < rows;
      drag.veloc.note = inside
        ? matrixGrab(notes, p.key, top + Math.floor(y) * step, top, step)?.note
        : undefined;
      drag.veloc.buttons = btns & 3;
      drag.veloc.control = e.ctrlKey;
      if (!e.ctrlKey) drag.veloc.reset = false;
      setHover(inside ? p : undefined);
      return;
    }
    if (drag.hold) {
      const start = drag.hold.cursor.point;
      const inside = x >= 0 && x < keys * 8 && y >= 0 && y < rows;
      if (inside && drag.hold.follow) {
        drag.hold.cursor = { point: p, tick: top + Math.floor(y) * step, top };
        setHover(p);
        return;
      }
      if (inside && start.key === p.key && start.fileTick === p.fileTick) return;
      stopRepeat(drag);
    }
    if (drag.initialTop != null) return;
    const dx = x - drag.x,
      dy = y - drag.y;
    if (drag.motion && drag.source) {
      drag.motion = mouseMotion(
        drag.motion, drag.source, Math.floor(drag.y), Math.floor(x), Math.floor(y),
        btns, first, top, step, snap,
      );
      const n = drag.motion.note;
      const s = drag.source;
      drag.current = n.key === s.key && n.fileTick === s.fileTick &&
        n.length === s.length && n.velocity === s.velocity ? undefined : stroke(n);
    } else if (drag.mode === "select" && drag.source) {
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
    if ((!commit || drag.revision !== revision) && drag.initialTop != null)
      setTop(drag.initialTop);
    stopRepeat(drag);
    gesture.current = null;
    setPreview(undefined);
    setHover(undefined);
    if (
      commit &&
      drag.revision === revision &&
      drag.current &&
      (drag.current.notes.length || drag.current.erase.length)
    ) {
      const next = edit(drag.initialTop != null ? stampCommand(drag.current, focus) : drag.current);
      const stamp = drag.motion ? nextStamp(drag.motion.note) : drag.stamp;
      if (typeof next === "string" && stamp && next !== revision)
        pendingStamp.current = { revision: next, stamp };
    }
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
        lengthTimeDisplay={lengthTimeDisplay}
        bpm={bpm}
        hiRes1536={hiRes1536}
      />
    );
  }
  return (
    <section
      className="event-matrix shrink-0 border-t border-notator-border-bright bg-notator-bg text-[11px]"
      aria-label="Matrix editor"
      style={{ "--matrix-height": height / (matrixHeight.normal + 20) } as CSSProperties}
    >
      <MatrixDivider rows={rows} target={sheetId} resize={setRows} />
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
          title={atari ? "Hold left for louder, right for softer. Hold both for steps of ten." : "Drag vertically to change velocity. Or hold Alt in Select."}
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
        {atari ? (
          <MatrixField
            field="lowest"
            value={midiNoteName(first)}
            scale={scale}
            change={up => navigate("Lowest", up)}
          />
        ) : (
          <span className="min-w-7 text-center">{midiNoteName(first)}</span>
        )}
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
        {atari ? (
          <MatrixField
            field="zoom"
            value={"1/" + matrixZoom[zoom]}
            scale={scale}
            zoom={zoom}
            change={up => navigate("KeyZ", up)}
          />
        ) : (
          <span className="min-w-10 text-center tabular-nums">1/{matrixZoom[zoom]}</span>
        )}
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
          title={atari ? "Previous bar (Page Up) · Shift for 16 rows" : "Previous bar"}
          onClick={(e) => scroll(-1, e.shiftKey)}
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
          title={atari ? "Next bar (Page Down or C) · Shift for 16 rows" : "Next bar (C)"}
          onClick={(e) => scroll(1, e.shiftKey)}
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
          {last
            ? ` · v${last.velocity} · ${
                last.length == null
                  ? "?"
                  : lengthTimeDisplay
                    ? formatTicksAsMs(last.length, bpm, hiRes1536)
                    : `${last.length} ticks`
              }`
            : velocity && readout?.velocity != null && !preview ? ` · v${readout.velocity}` : ""}
          {preview && last && (preview.notes.length > 1 || preview.erase.length > 1)
            ? ` · +${preview.notes.length} −${preview.erase.length}`
            : null}
        </span>
      </div>
      <div ref={scroller} className="matrix-sheet overflow-x-auto overscroll-contain">
        <svg
          id={sheetId}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label="Notes by pitch and time"
          tabIndex={0}
          className="block h-[clamp(180px,29dvh,340px)] w-full min-w-[680px] touch-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-notator-cyan"
          preserveAspectRatio="none"
          data-grab={hover?.handle}
          style={{ cursor: tool === "pan" ? "grab"
            : hover?.handle ? velocity ? "pointer" : hover.handle === "length" ? "ns-resize" : "grab"
            : undefined }}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={start}
          onPointerMove={move}
          onPointerLeave={() => setHover(undefined)}
          onPointerUp={(e) => finish(e, true)}
          onPointerCancel={(e) => finish(e, false)}
          onLostPointerCapture={(e) => finish(e, false)}
          onKeyDown={(e) => {
            if (e.key === "Control" && gesture.current?.veloc)
              gesture.current.veloc.control = true;
            if (e.key !== "Escape" || !gesture.current) return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }}
          onKeyUp={(e) => {
            const held = gesture.current?.veloc;
            if (e.key === "Control" && held) held.control = held.reset = false;
          }}
        >
          <MatrixGrid rows={rows} first={first} lines={lines} step={step} top={top} />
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
              rows={rows}
              key={key}
              pitch={key}
              i={i}
              label={drumNames?.[key]}
              selected={key === readout?.key}
            />
          ))}
        </svg>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-notator-border px-3 py-1 text-[10px] text-notator-text-muted sm:text-[11px]">
        <label className="matrix-repeat flex items-center gap-2 text-notator-text">
          Mouse
          <select
            aria-label="Matrix mouse mode"
            className="min-h-7 rounded border border-notator-border bg-notator-bg px-2 py-1 text-[11px] text-notator-text"
            value={mouse}
            onChange={(e) => {
              cancel();
              setMouse(e.target.value);
            }}
          >
            <option value="direct">Direct</option>
            <option value="repeat">Right-button repeat</option>
            <option value="atari">Atari mouse</option>
          </select>
        </label>
        <span className="min-w-0 flex-[1_1_300px]">
          {tool === "pan"
            ? "Drag to move through pitches and time."
            : tool === "draw"
            ? "Drag to draw notes. Select a note first to use its velocity, length and channel."
            : tool === "erase"
              ? "Drag over notes to erase. Undo restores the whole stroke."
              : velocity
                ? atari
                  ? "Hold left for louder, right for softer. Hold both for steps of ten. Touch and pen drag vertically."
                  : "Drag up for louder, down for softer."
                : "Drag across for pitch, down for time, or pull the tip to change length."}
          {tool !== "pan" && (
            <span className="matrix-pointer-hint">
              {atari && velocity
                ? " Ctrl + click sets velocity to 1. Esc cancels."
                : atari
                ? " Hold right to lift or place. Ctrl + right acts twice. Hold both during a left drag to change pitch and time. Esc cancels."
                : mouse === "repeat"
                ? " Hold the right button still to place and lift. Release to keep the preview. Esc cancels."
                : " Right-click to draw or erase."}
            </span>
          )}
        </span>
        <span className="ml-auto hidden shrink-0 text-right sm:block">
          Z / Shift+Z · Zoom<br />
          {atari ? "Page Up / Down" : "C / Shift+C"} · Scroll
        </span>
      </div>
    </section>
  );
}
