"use client";
import {
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import type {
  HyperEdit,
  HyperPointer,
  HyperSnapshot,
} from "@/lib/son-parser/types";
import {
  gridCenters,
  laneName,
  lanePath,
  lanePointer,
  laneTarget,
  type HyperBar,
} from "@/lib/notator/hyper";
import { quantizeNames } from "@/lib/notator/timing";

type Props = {
  snapshot: HyperSnapshot;
  score?: ReactNode;
  bar: HyperBar;
  selected: number;
  readOnly: boolean;
  fixed: number;
  fit: boolean;
  erase: boolean;
  onSelect: (lane: number) => void;
  onEdit: (edit: HyperEdit, revision: string) => void;
};
type Gesture = {
  pointer: number;
  revision: string;
  lane: number;
  startY: number;
  offset: boolean;
  delta: number;
  stroke: Extract<HyperEdit, { kind: "stroke" }>;
};
function atPointer(
  e: PointerEvent<HTMLDivElement>,
  bar: HyperBar,
  zoom: number,
) {
  const rect = e.currentTarget.getBoundingClientRect();
  return lanePointer(
    e.clientX - rect.left,
    e.clientY - rect.top,
    rect.width,
    rect.height,
    bar,
    zoom,
  );
}
function sample(g: Gesture, point: HyperPointer, y: number) {
  if (g.offset) {
    g.delta = Math.min(127, Math.max(-127, Math.round(g.startY - y)));
    return;
  }
  const points = g.stroke.points,
    prev = points.at(-1);
  if (prev?.fileTick === point.fileTick && prev.value === point.value) return;
  if (prev?.fileTick === point.fileTick) points[points.length - 1] = point;
  else points.push(point);
}
export function HyperGrid({
  snapshot,
  score,
  bar,
  selected,
  readOnly,
  fixed,
  fit,
  erase,
  onSelect,
  onEdit,
}: Props) {
  const { set } = snapshot;
  const gesture = useRef<Gesture | null>(null);
  const [paint, setPaint] = useState<Gesture | null>(null);
  const [focus, setFocus] = useState<{
    lane: number;
    point: HyperPointer;
  } | null>(null);
  const zoom = snapshot.zoom[set.zoomIdx];
  const span = Math.max(1, bar.end - bar.start),
    width = Math.max(1, Math.round((span / zoom) * 3));
  const beats = Array.from(
    { length: Math.ceil(span / Math.max(1, bar.beatTicks)) },
    (_, i) => i,
  );
  const height = Math.min(104, Math.max(38, set.laneHeight * 5));
  const column = Math.max(2, Math.round(set.penWidth * 0.65));
  const left = (t: number) => (100 * (t - bar.start)) / span + "%";
  const preview = paint?.revision === snapshot.revision ? paint : null;
  const point = focus?.point;
  function down(e: PointerEvent<HTMLDivElement>, lane: number) {
    if (!e.isPrimary || gesture.current || ![0, 2].includes(e.button)) return;
    onSelect(lane);
    const p = atPointer(e, bar, zoom);
    setFocus({ lane, point: p });
    e.currentTarget.focus({ preventScroll: true });
    if (
      readOnly ||
      set.lanes[lane].statusChannel < 0x70 ||
      set.lanes[lane].statusChannel >= 0xf0
    )
      return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const g: Gesture = {
      pointer: e.pointerId,
      revision: snapshot.revision,
      lane,
      startY: e.clientY,
      offset: e.ctrlKey || e.metaKey,
      delta: 0,
      stroke: {
        kind: "stroke",
        lane,
        start: bar.start,
        fixed,
        force: e.shiftKey,
        alt: e.altKey,
        erase: e.button === 2 || erase,
        points: [p],
      },
    };
    gesture.current = g;
    setPaint({ ...g });
  }
  function move(e: PointerEvent<HTMLDivElement>, lane: number) {
    const g = gesture.current;
    const p = atPointer(e, bar, zoom);
    if (!g || g.pointer !== e.pointerId) {
      if (!g) setFocus({ lane, point: p });
      return;
    }
    sample(g, p, e.clientY);
    setPaint({ ...g });
    setFocus({ lane, point: p });
  }
  function clear() {
    gesture.current = null;
    setPaint(null);
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    sample(g, atPointer(e, bar, zoom), e.clientY);
    clear();
    if (readOnly) return;
    onEdit(
      g.offset ? { kind: "offset", lane: g.lane, delta: g.delta } : g.stroke,
      g.revision,
    );
  }
  function key(
    e: KeyboardEvent<HTMLDivElement>,
    lane: number,
    centers: number[],
  ) {
    if (e.key === "Escape" && gesture.current) {
      e.preventDefault();
      clear();
      return;
    }
    if (!centers.length || e.ctrlKey || e.metaKey || e.altKey) return;
    const first = centers[0];
    const p =
      focus?.lane === lane ? focus.point : { fileTick: first, value: fixed };
    let { fileTick, value } = p;
    const magnitude = e.shiftKey ? 8 : 1;
    switch (e.key) {
      case "ArrowLeft":
        fileTick = centers.findLast((t) => t < fileTick) ?? first;
        break;
      case "ArrowRight":
        fileTick = centers.find((t) => t > fileTick) ?? centers.at(-1)!;
        break;
      case "Home":
        fileTick = first;
        break;
      case "End":
        fileTick = centers.at(-1)!;
        break;
      case "ArrowUp":
        value = Math.min(127, value + magnitude);
        break;
      case "ArrowDown":
        value = Math.max(0, value - magnitude);
        break;
      case "Enter":
      case " ":
      case "Delete":
      case "Backspace":
        if (!readOnly && !e.repeat)
          onEdit(
            {
              kind: "stroke",
              lane,
              points: [p],
              start: bar.start,
              fixed,
              force: e.shiftKey,
              alt: false,
              erase: erase || e.key === "Delete" || e.key === "Backspace",
            },
            snapshot.revision,
          );
        break;
      default:
        return;
    }
    e.preventDefault();
    onSelect(lane);
    setFocus({ lane, point: { fileTick, value } });
  }
  return (
    <div className="space-y-1.5">
      <div className="max-h-[min(46dvh,520px)] min-h-36 overflow-auto overscroll-contain rounded-lg border border-notator-border bg-notator-bg">
        <div
          className="isolate grid grid-cols-[min(36vw,168px)_minmax(0,1fr)]"
          style={{
            minWidth: fit ? "100%" : "calc(min(36vw,168px) + " + width + "px)",
          }}
        >
          <div className="sticky left-0 top-0 z-30 flex h-7 items-center border-b border-r border-notator-border bg-notator-surface px-2 font-semibold text-notator-text-muted">
            Instrument
          </div>
          <div className="sticky top-0 z-20 h-7 border-b border-notator-border bg-notator-surface text-[10px] font-semibold text-notator-text-muted tabular-nums">
            {beats.map((i) => (
              <span
                key={i}
                style={{ left: left(bar.start + i * bar.beatTicks) }}
                className="absolute inset-y-0 flex items-center border-l border-notator-border pl-1.5"
              >
                {i %
                  Math.max(
                    1,
                    Math.ceil(
                      beats.length / (fit ? 12 : Math.max(1, width / 36)),
                    ),
                  ) ===
                0
                  ? bar.bar
                    ? i + 1
                    : "−" + (beats.length - i)
                  : ""}
              </span>
            ))}
          </div>
          {set.lanes.map((l, i) => {
            const active = i === selected;
            const enabled = l.statusChannel >= 0x70;
            const editable = enabled && l.statusChannel < 0xf0 && !readOnly;
            const name = laneName(l);
            const info = [
              l.name.trim() && l.name.trim() !== "Name" ? laneTarget(l) : "",
              quantizeNames[l.quantizeIdx],
              set.allChannels ? "" : "Ch " + ((l.statusChannel & 15) + 1),
            ]
              .filter(Boolean)
              .join(" · ");
            const hits = snapshot.lanes[i];
            const centers = gridCenters(snapshot, l, bar);
            const g = preview?.lane === i ? preview : null;
            const d = lanePath(hits, bar, width, height, g?.delta);
            const pending =
              g && !g.offset
                ? g.stroke.points.map((p) => ({
                    ...p,
                    channel: 0,
                    eventIndex: 0,
                    key: l.data1,
                  }))
                : null;
            const current = focus?.lane === i ? focus.point : null;
            const y =
              height - Math.round((height * (current?.value ?? 0)) / 127);
            const label = "Lane " + (i + 1) + " · " + name;
            return (
              <div key={i} className="contents">
                <button
                  type="button"
                  aria-label={label + " · " + hits.length + " events"}
                  aria-pressed={active}
                  onClick={() => onSelect(i)}
                  className={
                    "sticky left-0 z-10 flex min-w-0 items-center gap-2 border-b border-r border-notator-border px-2 text-left hover:bg-notator-surface-hover " +
                    (active
                      ? "bg-notator-surface-active text-notator-cyan"
                      : "bg-notator-panel text-notator-text")
                  }
                  style={{ height }}
                >
                  <span className="shrink-0 font-mono text-[10px] text-notator-text-dim">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{name}</span>
                    {enabled && (
                      <span className="block truncate text-[10px] text-notator-text-dim">
                        {info}
                      </span>
                    )}
                  </span>
                  {l.hhatChoke && (
                    <span
                      className="text-[9px] font-bold text-notator-amber"
                      title="Hi-hat group"
                    >
                      HH
                    </span>
                  )}
                  {hits.length > 0 && (
                    <span className="font-mono text-[10px] text-notator-text-muted">
                      {hits.length}
                    </span>
                  )}
                </button>
                <div
                  role="slider"
                  aria-label={label + " value"}
                  aria-valuemin={0}
                  aria-valuemax={127}
                  aria-valuenow={current?.value ?? fixed}
                  aria-valuetext={
                    "Tick " +
                    (current?.fileTick ?? centers[0] ?? bar.start) +
                    ", value " +
                    (current?.value ?? fixed)
                  }
                  aria-disabled={!editable}
                  tabIndex={editable ? 0 : -1}
                  className={
                    "relative select-none overflow-hidden border-b border-notator-border/70 outline-offset-[-2px] " +
                    (active
                      ? "bg-notator-cyan/5 "
                      : i % 2
                        ? "bg-notator-panel/40 "
                        : "") +
                    (editable
                      ? "touch-none cursor-crosshair hover:bg-notator-cyan/5 focus-visible:outline-2 focus-visible:outline-notator-accent"
                      : "cursor-default")
                  }
                  style={{ height }}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={(e) => down(e, i)}
                  onPointerMove={(e) => move(e, i)}
                  onPointerUp={finish}
                  onPointerCancel={clear}
                  onLostPointerCapture={clear}
                  onPointerLeave={() => {
                    if (!gesture.current) setFocus(null);
                  }}
                  onFocus={() => {
                    if (!gesture.current) {
                      onSelect(i);
                      setFocus({
                        lane: i,
                        point: {
                          fileTick: centers[0] ?? bar.start,
                          value: fixed,
                        },
                      });
                    }
                  }}
                  onKeyDown={(e) => key(e, i, centers)}
                >
                  <svg
                    className="pointer-events-none block h-full w-full"
                    preserveAspectRatio="none"
                    viewBox={"0 0 " + width + " " + height}
                    aria-hidden
                  >
                    {enabled && (set.gridLines || active) && (
                      <path
                        d={centers
                          .map(
                            (t) =>
                              "M" +
                              Math.round(((t - bar.start) * width) / span) +
                              " 0v" +
                              height,
                          )
                          .join("")}
                        stroke="currentColor"
                        vectorEffect="non-scaling-stroke"
                        className="text-notator-border opacity-60"
                        strokeDasharray="2 3"
                      />
                    )}
                    <path
                      d={beats
                        .map(
                          (j) =>
                            "M" +
                            Math.round((j * bar.beatTicks * width) / span) +
                            " 0v" +
                            height,
                        )
                        .join("")}
                      stroke="currentColor"
                      vectorEffect="non-scaling-stroke"
                      className="text-notator-border-bright"
                    />
                    <g transform={"translate(" + column / 2 + " 0)"}>
                      <path
                        d={d}
                        stroke="currentColor"
                        strokeWidth={set.barFill ? column : 2}
                        className={
                          active ? "text-notator-cyan" : "text-notator-accent"
                        }
                      />
                      {pending && (
                        <path
                          d={lanePath(pending, bar, width, height)}
                          stroke="currentColor"
                          strokeWidth={column}
                          className={
                            g?.stroke.erase
                              ? "text-notator-red"
                              : "text-notator-amber"
                          }
                        />
                      )}
                    </g>
                  </svg>
                  {current && (
                    <span
                      className="pointer-events-none absolute inset-y-0 w-px bg-notator-amber"
                      style={{ left: left(current.fileTick) }}
                    >
                      <span
                        className="absolute -left-1 size-2 rounded-full bg-notator-amber"
                        style={{ top: y - 4 }}
                      />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {score}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-notator-text-dim">
        <span>
          Drag to draw · Right-click to erase · Shift inserts · Ctrl-drag
          adjusts the lane
        </span>
        <span className="font-mono tabular-nums text-notator-cyan">
          {preview?.offset
            ? "Offset " + preview.delta
            : point
              ? "Tick " + point.fileTick + " · Value " + point.value
              : "Arrows to move · Enter to draw"}
        </span>
      </div>
    </div>
  );
}
