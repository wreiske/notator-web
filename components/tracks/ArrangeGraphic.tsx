"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import { GripVertical, Plus } from "lucide-react";
import type { PlaybackDisplay } from "@/components/transport/PlaybackDisplay";
import type {
  ArrangeEntryEdit,
  ArrangementWrite,
} from "@/lib/son-parser/types";
import {
  chains,
  graphicInsert,
  graphicMove,
  resizeChain,
  type ArrangementGrid,
  type Snap,
} from "@/lib/notator/arrangement";

const colors = [
  "text-notator-cyan bg-notator-cyan/10 border-notator-cyan/60",
  "text-notator-green bg-notator-green/10 border-notator-green/60",
  "text-notator-amber bg-notator-amber/10 border-notator-amber/60",
  "text-notator-accent bg-notator-accent/10 border-notator-accent/60",
];
const gutter = 52;

type Drag = {
  id: number;
  kind: "move" | "copy" | "resize" | "ruler" | "left" | "right" | "scrub";
  x: number;
  y: number;
  anchor: number;
  offset: number;
  chain: number;
  index: number;
  revision: string;
  last: number;
};
type Cursor = {
  x: number;
  y: number;
  label: string;
  tick: number;
  chain: number;
};

interface Props {
  entries: ArrangeEntryEdit[];
  tracks32: boolean;
  revision: string;
  ends: (number | undefined)[];
  grid: ArrangementGrid;
  lanes: number[];
  selected: number;
  snap: Snap;
  bars: number;
  display: PlaybackDisplay;
  range: [number, number];
  catchPlayhead: boolean;
  playing: boolean;
  onSelect: (index: number) => void;
  onRename: () => void;
  onChange: (changes: ArrangementWrite[], keep?: boolean) => void;
  onError: (msg: string) => void;
  onSeek: (tick: number, preview?: boolean) => void;
  onScrub: (from: number, to: number) => void;
  onLocate: (side: "left" | "right", tick: number) => void;
  onFollow: (follow: boolean) => void;
}

function Playhead({
  display,
  grid,
  first,
  pitch,
  follow,
}: {
  display: PlaybackDisplay;
  grid: ArrangementGrid;
  first: number;
  pitch: number;
  follow: boolean;
}) {
  const tick = useSyncExternalStore(
    display.subscribe,
    () => display.snapshot().song,
    () => 0,
  );
  const ref = useRef<HTMLDivElement>(null);
  const top = (grid.bar(tick) - first) * pitch;
  useLayoutEffect(() => {
    const scroll = ref.current?.parentElement?.parentElement;
    if (!scroll || !follow) return;
    if (
      top < scroll.scrollTop ||
      top > scroll.scrollTop + scroll.clientHeight - 6
    )
      scroll.scrollTop = Math.max(0, top - scroll.clientHeight * 0.2);
  }, [top, follow]);
  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 z-20 h-[2px] bg-notator-green"
      style={{ top }}
    >
      <span className="absolute -top-1 left-0 size-2.5 rotate-45 bg-notator-green" />
    </div>
  );
}

export function ArrangeGraphic({
  entries,
  tracks32,
  ends,
  grid,
  lanes,
  selected,
  revision,
  snap,
  bars,
  display,
  range,
  catchPlayhead,
  playing,
  onSelect,
  onRename,
  onChange,
  onError,
  onSeek,
  onScrub,
  onLocate,
  onFollow,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const gesture = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [view, setView] = useState({ height: 460, scroll: 0 });
  const first = Math.min(0, Math.floor(grid.bar(entries[0]?.tick ?? 0)));
  const last = Math.max(
    first + bars,
    Math.ceil(grid.bar(Math.max(entries.at(-1)?.tick ?? 0, range[1]))) +
      Math.max(8, Math.ceil(bars / 2)),
  );
  const pitch = Math.max(6, view.height / bars);
  const y = (tick: number) => (grid.bar(tick) - first) * pitch;
  const stop = entries.find((e) => e.pattern === 0)?.tick;
  const left = Math.max(first, Math.floor(view.scroll / pitch) + first - 2);
  const right = Math.min(last, left + bars + 6);
  const time = entries[selected]?.tick;
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const size = () =>
      setView({ height: root.clientHeight || 460, scroll: root.scrollTop });
    size();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(size);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || time === undefined || gesture.current) return;
    const top = (grid.bar(time) - first) * pitch;
    if (top < root.scrollTop || top > root.scrollTop + root.clientHeight - 20)
      root.scrollTop = Math.max(0, top - root.clientHeight * 0.2);
  }, [time, pitch, first, grid]);
  function locate(e: { clientX: number; clientY: number }) {
    const box = board.current!.getBoundingClientRect();
    const x = e.clientX - box.left;
    const local = Math.min(box.height, Math.max(0, e.clientY - box.top));
    const lane = Math.floor(
      ((x - gutter) / Math.max(1, box.width - gutter)) * lanes.length,
    );
    const chain = lanes[Math.max(0, Math.min(lanes.length - 1, lane))];
    return { x, y: local, chain, at: first + local / pitch };
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (gesture.current || ![0, 2].includes(e.button)) return;
    const el = e.target as HTMLElement;
    const target = el.closest<HTMLElement>("[data-launch]");
    const at = locate(e);
    const ruler = at.x < gutter;
    const index = target ? Number(target.dataset.launch) : selected;
    const item = entries[index];
    if (!ruler && !target) {
      if (e.button === 2) {
        e.preventDefault();
        onChange([
          graphicInsert(
            entries,
            selected,
            grid.snap(grid.time(at.at), snap),
            at.chain,
          ),
        ]);
      }
      return;
    }
    e.preventDefault();
    if (catchPlayhead) onFollow(false);
    if (!ruler) {
      if (e.button === 2) {
        onSelect(index);
        return;
      }
      target?.focus({ preventScroll: true });
      onSelect(index);
    }
    const kind = ruler
      ? e.shiftKey
        ? e.button === 2
          ? "right"
          : "left"
        : e.button === 2
          ? "scrub"
          : "ruler"
      : el.closest("[data-resize]")
        ? "resize"
        : e.shiftKey
          ? "copy"
          : "move";
    const anchor =
      kind === "resize"
        ? (ends[index] ?? 0)
        : ruler
          ? grid.time(at.at)
          : item.tick + item.upbeatTicks;
    const start = grid.time(at.at);
    gesture.current = {
      id: e.pointerId,
      kind,
      anchor,
      offset: at.at - grid.bar(anchor),
      x: e.clientX,
      y: e.clientY,
      index,
      chain: at.chain,
      revision,
      last: start,
    };
    (target ?? board.current)?.setPointerCapture?.(e.pointerId);
    if (kind === "scrub" && !playing) onScrub(start - 1 / grid.scale, start);
  }
  function motion(e: PointerEvent<HTMLDivElement>, commit: boolean) {
    const drag = gesture.current;
    if (!drag || drag.id !== e.pointerId) return;
    if (commit) {
      gesture.current = null;
      setCursor(null);
    }
    if (drag.revision !== revision) {
      if (commit) onError("The arrangement changed during the drag.");
      return;
    }
    const r = scroller.current;
    if (!commit && r) {
      const b = r.getBoundingClientRect();
      if (e.clientY < b.top + 16) r.scrollTop -= Math.max(5, pitch / 3);
      if (e.clientY > b.bottom - 16) r.scrollTop += Math.max(5, pitch / 3);
    }
    const at = locate(e);
    const ruler =
      drag.kind === "ruler" ||
      drag.kind === "scrub" ||
      drag.kind === "left" ||
      drag.kind === "right";
    if (!ruler && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) {
      if (!commit) setCursor(null);
      return;
    }
    const raw = grid.time(ruler ? at.at : at.at - drag.offset);
    const tick = drag.kind === "scrub" ? raw : grid.snap(raw, snap);
    const chain = drag.kind === "resize" ? drag.chain : at.chain;
    if (drag.kind === "scrub" && tick !== drag.last && !playing)
      onScrub(drag.last, tick);
    drag.last = tick;
    if (!commit) {
      const label = ruler
        ? drag.kind === "scrub"
          ? "Listen"
          : drag.kind === "ruler"
            ? "Go to"
            : drag.kind === "left"
              ? "L"
              : "R"
        : (drag.kind === "resize"
            ? "End"
            : drag.kind === "copy"
              ? "Copy"
              : "Move") +
          " " +
          chains[chain];
      setCursor({
        tick,
        chain,
        x: Math.max(4, Math.min(at.x, board.current!.clientWidth - 138)),
        y: y(tick),
        label: label + " · " + grid.format(tick),
      });
      return;
    }
    try {
      switch (drag.kind) {
        case "ruler":
        case "scrub":
          onSeek(tick, drag.kind === "scrub" && !playing);
          break;
        case "left":
        case "right":
          onLocate(drag.kind, tick);
          break;
        case "resize":
          onChange(resizeChain(entries, drag.index, tick), true);
          break;
        case "move":
          onChange([graphicMove(entries, drag.index, tick, chain)]);
          break;
        case "copy":
          onChange([graphicInsert(entries, drag.index, tick, chain)]);
          break;
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }
  function cancel() {
    gesture.current = null;
    setCursor(null);
  }
  return (
    <div className="flex h-full min-h-0 flex-col" id="arrange-graphic">
      <div className="flex h-8 shrink-0 items-stretch border-b border-notator-border bg-notator-surface">
        <span
          style={{ width: gutter }}
          className="grid place-items-center text-[10px] font-bold uppercase tracking-wide text-notator-text-muted"
        >
          Bar
        </span>
        {lanes.map((n) => (
          <button
            key={n}
            type="button"
            title={`Insert on chain ${chains[n]} at the playhead`}
            aria-label={`Insert on chain ${chains[n]} at the playhead`}
            onClick={() =>
              onChange([
                graphicInsert(
                  entries,
                  selected,
                  grid.snap(display.snapshot().song, snap),
                  n,
                ),
              ])
            }
            className={`flex min-w-0 flex-1 items-center justify-center gap-1 border-l text-[11px] font-bold ${colors[n]} hover:underline`}
          >
            {chains[n]}
            <Plus size={12} aria-hidden />
          </button>
        ))}
      </div>
      <div
        ref={scroller}
        onScroll={(e) => {
          const scroll = e.currentTarget.scrollTop;
          setView((v) => ({ ...v, scroll }));
        }}
        onWheel={() => onFollow(false)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-notator-bg-deep"
        role="region"
        aria-label="Arrangement timeline"
        tabIndex={0}
      >
        <div
          ref={board}
          style={{ height: (last - first) * pitch }}
          className="relative select-none"
          onPointerDown={begin}
          onPointerMove={(e) => motion(e, false)}
          onPointerUp={(e) => motion(e, true)}
          onPointerCancel={cancel}
          onLostPointerCapture={(e) => {
            if (e.pointerId === gesture.current?.id) cancel();
          }}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>(
              "[data-launch]",
            );
            if (row) {
              onSelect(Number(row.dataset.launch));
              onRename();
              return;
            }
            const at = locate(e);
            if (at.x >= gutter)
              onChange([
                graphicInsert(
                  entries,
                  selected,
                  grid.snap(grid.time(at.at), snap),
                  at.chain,
                ),
              ]);
          }}
        >
          <div
            style={{ width: gutter }}
            className="absolute inset-y-0 left-0 touch-none cursor-crosshair border-r border-notator-border bg-notator-surface/75"
            title="Seek · Right-drag to scrub · Shift-click to set L · Shift-right-click to set R"
          />
          {Array.from({ length: Math.max(0, right - left + 1) }, (_, i) => {
            const b = left + i;
            const heavy = b % 4 === 0;
            return (
              <div
                key={b}
                style={{ top: (b - first) * pitch }}
                className={`absolute inset-x-0 pointer-events-none border-t ${heavy ? "border-notator-border-bright" : "border-notator-border/50"}`}
              >
                {(pitch >= 15 || heavy) && (
                  <span
                    className={`absolute left-2 font-mono text-[10px] tabular-nums ${heavy ? "font-bold text-notator-text" : "text-notator-text-dim"}`}
                  >
                    {b + 1}
                  </span>
                )}
              </div>
            );
          })}
          <div
            className="absolute inset-y-0 right-0 flex"
            style={{ left: gutter }}
          >
            {lanes.map((n) => (
              <div
                className="relative min-w-0 flex-1 border-r border-dashed border-notator-border"
                key={n}
              >
                {entries.map((e, i) => {
                  if (e.chain !== n) return null;
                  const top = y(e.tick);
                  const end =
                    ends[i] !== undefined
                      ? y(ends[i]!)
                      : (last - first) * pitch;
                  if (
                    end < view.scroll - 80 ||
                    top > view.scroll + view.height + 80
                  )
                    return null;
                  const height = e.pattern
                    ? Math.max(6, end - top - 2)
                    : Math.max(10, Math.min(23, end - top));
                  const label = e.pattern
                    ? `P${e.pattern} · ${e.name || "Untitled"}`
                    : "Stop";
                  const muted = e.muteMask || (tracks32 && e.muteMaskHi);
                  const stripe = Math.abs(y(e.tick + e.upbeatTicks) - top);
                  return (
                    <button
                      key={i}
                      type="button"
                      data-launch={i}
                      aria-pressed={i === selected}
                      aria-label={`Chain ${chains[n]}, ${grid.format(e.tick)}, ${label}`}
                      onClick={(ev) => {
                        if (ev.detail === 0) onSelect(i);
                      }}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") {
                          ev.preventDefault();
                          onSelect(i);
                          onRename();
                        }
                      }}
                      title={
                        label +
                        " · " +
                        grid.format(e.tick) +
                        (e.upbeatTicks > 0
                          ? " · pickup"
                          : e.upbeatTicks < 0
                            ? " · cut"
                            : "")
                      }
                      style={{ top, height }}
                      className={`absolute inset-x-0.5 cursor-grab touch-pan-y rounded-sm border text-left active:cursor-grabbing ${!e.pattern ? "z-10 border-notator-red bg-notator-surface text-notator-red" : colors[n]} ${selected === i ? "z-10 ring-2 ring-inset ring-current" : "hover:brightness-110"} ${stop != null && e.tick > stop ? "opacity-50" : ""}`}
                    >
                      {stripe > 0 && e.pattern !== 0 && (
                        <span
                          aria-hidden
                          style={{
                            height: Math.max(2, Math.min(height, stripe)),
                            backgroundImage:
                              "repeating-linear-gradient(-45deg,currentColor 0 1px,transparent 1px 4px)",
                          }}
                          className={`absolute inset-x-0 top-0 opacity-50 ${e.upbeatTicks < 0 ? "text-notator-red" : "text-current"}`}
                        />
                      )}
                      <span className="absolute inset-0 overflow-clip">
                        <span className="sticky top-0 flex min-w-0 items-center gap-1 px-1 py-px text-[10px] leading-tight">
                          <GripVertical
                            aria-hidden
                            size={12}
                            className="shrink-0 touch-none opacity-70"
                          />
                          <strong>
                            {e.pattern ? `P${e.pattern}` : "Stop"}
                          </strong>
                          <span className="min-w-0 truncate">
                            {e.name === "pattern:" ? "" : e.name}
                          </span>
                        </span>
                        {height >= 42 && (
                          <span className="flex gap-1 px-2 text-[10px] tabular-nums">
                            {e.transpose !== 0 && (
                              <span>
                                {e.transpose > 0 ? "+" : ""}
                                {e.transpose} st
                              </span>
                            )}
                            {!!muted && <span>M</span>}
                            {e.upbeatTicks !== 0 && (
                              <span>{e.upbeatTicks > 0 ? "↑" : "✂"}</span>
                            )}
                          </span>
                        )}
                      </span>
                      {e.pattern !== 0 &&
                        ends[i] !== undefined &&
                        height >= 16 && (
                          <span
                            data-resize=""
                            aria-hidden
                            title="Drag to change length"
                            className="absolute inset-x-1 bottom-0 grid h-2 touch-none cursor-ns-resize place-items-center rounded hover:bg-current/20"
                          >
                            <span className="h-0.5 w-4 rounded bg-current opacity-80" />
                          </span>
                        )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {stop != null && (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-notator-red"
              style={{ top: y(stop) }}
            >
              <span className="absolute right-1 -top-4 rounded-sm bg-notator-surface px-1 text-[10px] font-bold text-notator-red">
                Stop
              </span>
            </div>
          )}
          {range.map((pos, i) => (
            <span
              key={i}
              style={{ top: y(pos) }}
              className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-notator-amber/70"
            >
              <b className="absolute left-8 -top-0.5 text-[10px] text-notator-amber">
                {i === 0 ? "L" : "R"}
              </b>
            </span>
          ))}
          <Playhead
            display={display}
            grid={grid}
            first={first}
            pitch={pitch}
            follow={!cursor && catchPlayhead && playing}
          />
          {cursor && (
            <div
              className="pointer-events-none absolute inset-x-0 z-30 border-t-2 border-notator-accent"
              style={{ top: cursor.y }}
            >
              <span
                className="absolute -top-6 whitespace-nowrap rounded border border-notator-accent bg-notator-surface px-2 py-1 font-mono text-notator-text shadow"
                style={{ left: cursor.x }}
              >
                {cursor.label}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
