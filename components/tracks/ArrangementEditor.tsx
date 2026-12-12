"use client";

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Crosshair,
  Minus,
  Pause,
  Play,
  Plus,
  Square,
  Undo2,
  X,
} from "lucide-react";
import type {
  ArrangementSnapshot,
  ArrangementWrite,
  SignatureChange,
} from "@/lib/son-parser/types";
import type { PlaybackDisplay } from "@/components/transport/PlaybackDisplay";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  addAfter,
  arrangementGrid,
  chainEnds,
  chains,
  followLaunch,
  graphicInsert,
  type ArrangementGrid,
  type Snap,
} from "@/lib/notator/arrangement";
import { lastLocatorTick } from "@/lib/notator/format";
import { ArrangeGraphic } from "./ArrangeGraphic";
import { ArrangeDetails } from "./ArrangeDetails";

interface Props {
  snapshot: ArrangementSnapshot;
  initialIndex: number;
  signatures: SignatureChange[];
  display: PlaybackDisplay;
  range: [number, number];
  playing: boolean;
  onWrite: (
    revision: string,
    changes?: ArrangementWrite[],
  ) => { next: ArrangementSnapshot; indices: (number | undefined)[] };
  onSeek: (tick: number, preview?: boolean) => void;
  onLocate: (side: "left" | "right", tick: number) => void;
  onCont: () => void;
  onStop: () => void;
  onScrub: (from: number, to: number) => void;
  onClose: () => void;
}

const tool =
  "inline-flex min-h-7 min-w-7 items-center justify-center gap-1 rounded border border-notator-border bg-notator-bg px-1.5 font-medium hover:enabled:border-notator-accent aria-pressed:border-notator-accent aria-pressed:bg-notator-accent/10 aria-pressed:text-notator-accent disabled:opacity-40";
const groups = "flex items-center gap-1";

function ArrangeList({
  origin,
  selected,
  onSelect,
  onSeek,
  grid,
  onRename,
}: {
  origin: ArrangementSnapshot;
  selected: number;
  onSelect: (n: number) => void;
  onSeek: (tick: number) => void;
  onRename: () => void;
  grid: ArrangementGrid;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    const item = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !item) return;
    if (item.offsetTop < el.scrollTop + 32) el.scrollTop = item.offsetTop - 32;
    else if (
      item.offsetTop + item.offsetHeight >
      el.scrollTop + el.clientHeight
    )
      el.scrollTop = item.offsetTop + item.offsetHeight - el.clientHeight;
  }, [selected, origin]);
  return (
    <div
      ref={list}
      tabIndex={0}
      role="region"
      aria-label="Arrangement entries"
      className="relative h-full overflow-auto bg-notator-bg-deep"
    >
      <div id="arrangement-table" className="min-w-[450px]">
        <div className="sticky top-0 z-10 grid h-8 grid-cols-[2.5rem_6.5rem_3rem_3rem_minmax(5rem,1fr)_3rem_4rem] items-center border-b border-notator-border bg-notator-surface pr-2 text-[10px] uppercase text-notator-text-muted">
          <span />
          <span>Start</span>
          <span>Chain</span>
          <span>Pat.</span>
          <span>Name</span>
          <span>Trp.</span>
          <span>Upbeat</span>
        </div>
        {origin.entries.map((e, i) => (
          <div
            key={i}
            aria-current={i === selected}
            className="flex min-h-9 items-center border-b border-notator-border/50 hover:bg-notator-surface-hover aria-[current=true]:bg-notator-accent/15 aria-[current=true]:text-notator-accent"
          >
            <button
              type="button"
              className="grid size-8 mx-1 place-items-center rounded text-notator-text-muted hover:text-notator-accent"
              onClick={() => onSeek(e.tick)}
              aria-label={"Seek to " + grid.format(e.tick)}
            >
              <Crosshair size={14} aria-hidden />
            </button>
            <button
              type="button"
              aria-pressed={i === selected}
              className="grid min-h-9 flex-1 grid-cols-[6.5rem_3rem_3rem_minmax(5rem,1fr)_3rem_4rem] items-center pr-2 text-left tabular-nums"
              onClick={() => onSelect(i)}
              onDoubleClick={onRename}
            >
              <span>{grid.format(e.tick)}</span>
              <strong>{chains[e.chain]}</strong>
              <span className={e.pattern ? "" : "text-notator-red"}>
                {e.pattern || "Stop"}
              </span>
              <span className="truncate">{e.name}</span>
              <span>{e.pattern ? e.transpose : ""}</span>
              <span>{e.pattern ? e.upbeatTicks : ""}</span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ArrangementEditor({
  snapshot,
  initialIndex,
  signatures,
  display,
  range,
  playing,
  onWrite,
  onLocate,
  onSeek,
  onCont,
  onStop,
  onScrub,
  onClose,
}: Props) {
  const [origin, setOrigin] = useState(snapshot);
  const [selected, setSelected] = useState(initialIndex);
  const [view, setView] = useState<"graphic" | "list">("graphic");
  const [lanes, setLanes] = useState([0, 1, 2, 3]);
  const [snap, setSnap] = useState<Snap>("bar");
  const [follow, setFollow] = useState(false);
  const [bars, setBars] = useState(17);
  const [error, setError] = useState("");
  const priorIndex = useRef(initialIndex);
  const { entries, tracks32, fileTickScale: scale } = origin;
  const stale = origin.revision !== snapshot.revision;
  const grid = useMemo(
    () => arrangementGrid(signatures, scale),
    [signatures, scale],
  );
  const ends = useMemo(() => chainEnds(entries), [entries]);
  const current = entries[selected];
  const stop = entries.find((e) => !e.pattern)?.tick;
  function select(index: number, source = entries) {
    index = Math.max(0, Math.min(source.length - 1, index));
    const chain = source[index]?.chain;
    if (chain != null && !lanes.includes(chain))
      setLanes([...lanes, chain].sort());
    setSelected(index);
    setError("");
  }
  function rename() {
    requestAnimationFrame(() => {
      const el = document.getElementById(
        "arrange-entry-name",
      ) as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
  }
  function write(changes?: ArrangementWrite[], keep = false) {
    if (stale || changes?.length === 0) return;
    try {
      const { next, indices } = onWrite(origin.revision, changes);
      const index = changes
        ? keep
          ? followLaunch(selected, changes, indices)
          : (indices[0] ?? selected)
        : priorIndex.current;
      if (next.revision !== origin.revision) priorIndex.current = selected;
      setOrigin(next);
      select(index, next.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  function locate(side: "left" | "right", at: number) {
    if (at < 0 || at > lastLocatorTick(scale))
      return setError("Choose a position in the song from bar 1 onward.");
    if (side === "left" ? at >= range[1] : at <= range[0])
      return setError("The right locator must follow the left locator.");
    setError("");
    onLocate(side, at);
  }
  function seek(at: number, preview?: boolean) {
    setError("");
    onSeek(Math.min(at, stop ?? Infinity), preview);
  }
  function keyboard(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      e.altKey ||
      (e.target as HTMLElement).closest(
        "input,select,textarea,[contenteditable=true]",
      )
    )
      return;
    if (e.ctrlKey || e.metaKey) {
      if (e.code === "KeyZ") {
        e.preventDefault();
        if (snapshot.canUndo && !e.repeat) write();
      }
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      select(selected + (e.key === "ArrowUp" ? -1 : 1));
    } else if (e.code === "KeyK" && !e.repeat) {
      e.preventDefault();
      setView(view === "graphic" ? "list" : "graphic");
    } else if (e.key === "F2" && current) {
      e.preventDefault();
      rename();
    }
  }

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Arrangement"
      subtitle={`${entries.length} ${entries.length === 1 ? "entry" : "entries"} · ${tracks32 ? 32 : 16} tracks · ${scale * 192} PPQ`}
      widthClass="w-[1040px]"
      bodyClassName="p-0"
      id="arrangement-dialog"
      closeButtonId="arrangement-close"
      footer={
        <>
          <span className="mr-auto hidden max-w-[80%] text-[10px] leading-relaxed text-notator-text-muted sm:block">
            {view === "graphic"
              ? "Drag a block to move it or its bottom edge to resize. Shift-drag to reuse the pattern. Double-click a gap to insert."
              : "Select a row to edit it. Double-click to rename. Use the crosshair to seek."}
          </span>
          <button type="button" className={tool + " px-3"} onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div onKeyDown={keyboard}>
        <div className="flex flex-wrap items-center gap-2 border-b border-notator-border bg-notator-surface p-2">
          <SegmentedControl
            value={view}
            onChange={setView}
            ariaLabel="Arrangement view"
            options={[
              { value: "graphic", label: "Graphic" },
              { value: "list", label: "List" },
            ]}
          />
          <div className={groups}>
            <button
              data-dialog-focus
              type="button"
              onClick={onCont}
              disabled={stale || !entries.length}
              className={tool + " text-notator-green"}
            >
              {playing ? (
                <Pause size={13} aria-hidden />
              ) : (
                <Play size={13} aria-hidden />
              )}
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={onStop}
              className={tool + " text-notator-red"}
              aria-label="Stop playback"
            >
              <Square size={12} aria-hidden />
            </button>
          </div>
          <div className={"ml-auto " + groups}>
            <button
              id="arrangement-add"
              type="button"
              disabled={stale}
              className={tool + " text-notator-accent"}
              title="Make room for a new entry on the selected chain"
              onClick={() => write(addAfter(entries, selected, grid))}
            >
              <Plus size={13} aria-hidden />
              Add entry
            </button>
            <button
              type="button"
              disabled={stale}
              className={tool}
              title="End the song at the playhead"
              onClick={() => {
                const tick = grid.snap(display.snapshot().song, snap);
                const chain = [current?.chain ?? 0, ...lanes, 0, 1, 2, 3].find(
                  (n) => !entries.some((e) => e.chain === n && e.tick === tick),
                );
                if (chain === undefined)
                  return setError(
                    "Move the playhead to an empty position before adding a stop.",
                  );
                const w = graphicInsert(entries, selected, tick, chain, 0);
                if (w.entry) w.entry.name = "Stop";
                write([w]);
              }}
            >
              + Stop
            </button>
            <button
              type="button"
              disabled={stale || !snapshot.canUndo}
              className={tool}
              aria-label="Undo or redo arrangement edit"
              title="Undo or redo the last gesture (Ctrl or ⌘ Z)"
              onClick={() => write()}
            >
              <Undo2 size={13} aria-hidden />
              Undo
            </button>
          </div>
        </div>
        {(error || stale) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-b border-notator-red bg-notator-red/10 px-3 py-2 text-notator-red"
          >
            {stale ? (
              <>
                <span>
                  The arrangement changed in another editor. Reload to continue.
                </span>
                <button
                  type="button"
                  className={tool}
                  onClick={() => {
                    setOrigin(snapshot);
                    select(selected, snapshot.entries);
                  }}
                >
                  Reload
                </button>
              </>
            ) : (
              <>
                <span>{error}</span>
                <button
                  type="button"
                  className={tool}
                  aria-label="Dismiss error"
                  onClick={() => setError("")}
                >
                  <X size={13} />
                </button>
              </>
            )}
          </div>
        )}
        <div
          inert={stale}
          className="grid min-h-0 grid-cols-1 md:grid-cols-[minmax(0,1fr)_286px]"
        >
          <section
            className="flex h-[clamp(285px,58dvh,620px)] min-w-0 flex-col"
            aria-label="Edit arrangement"
          >
            {view === "graphic" && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-notator-border px-2 py-1.5">
                <div className={groups}>
                  {chains.map((c, i) => (
                    <button
                      type="button"
                      className={tool}
                      aria-label={`Show chain ${c}`}
                      aria-pressed={lanes.includes(i)}
                      disabled={lanes.length === 1 && lanes[0] === i}
                      key={c}
                      onClick={() =>
                        setLanes(
                          lanes.includes(i)
                            ? lanes.filter((n) => n !== i)
                            : [...lanes, i].sort(),
                        )
                      }
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1 text-notator-text-muted">
                  Snap
                  <select
                    value={snap}
                    className="h-7 rounded border border-notator-border bg-notator-bg px-1.5 text-notator-text"
                    onChange={(e) => setSnap(e.target.value as Snap)}
                  >
                    <option value="bar">Bar</option>
                    <option value="beat">Beat</option>
                    <option value="sixteenth">1/16</option>
                    <option value="tick">Tick</option>
                  </select>
                </label>
                <div className={"ml-auto " + groups}>
                  <button
                    type="button"
                    className={tool}
                    disabled={bars >= 51}
                    onClick={() =>
                      setBars(Math.min(51, bars + Math.ceil(bars / 4)))
                    }
                    aria-label="Zoom out"
                  >
                    <Minus size={12} />
                  </button>
                  <button
                    type="button"
                    className="w-14 tabular-nums hover:text-notator-accent"
                    onClick={() => setBars(17)}
                    title="Reset zoom"
                  >
                    {bars} bars
                  </button>
                  <button
                    type="button"
                    className={tool}
                    disabled={bars <= 2}
                    onClick={() =>
                      setBars(Math.max(2, bars - Math.ceil(bars / 5)))
                    }
                    aria-label="Zoom in"
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    type="button"
                    className={tool}
                    aria-pressed={follow}
                    onClick={() => setFollow(!follow)}
                    title="Follow playback"
                  >
                    Catch
                  </button>
                </div>
              </div>
            )}
            <div className="min-h-0 flex-1">
              {view === "graphic" ? (
                <ArrangeGraphic
                  entries={entries}
                  tracks32={tracks32}
                  ends={ends}
                  grid={grid}
                  selected={selected}
                  lanes={lanes}
                  revision={origin.revision}
                  snap={snap}
                  bars={bars}
                  display={display}
                  range={range}
                  playing={playing}
                  catchPlayhead={follow}
                  onSelect={(i) => select(i)}
                  onRename={rename}
                  onChange={write}
                  onError={setError}
                  onFollow={setFollow}
                  onScrub={onScrub}
                  onLocate={locate}
                  onSeek={seek}
                />
              ) : (
                <ArrangeList
                  origin={origin}
                  selected={selected}
                  onSelect={(i) => select(i)}
                  onSeek={seek}
                  onRename={rename}
                  grid={grid}
                />
              )}
            </div>
            {view === "graphic" && (
              <p className="border-t border-notator-border px-2 py-1.5 text-[10px] leading-relaxed text-notator-text-muted">
                Click a bar to seek. Right-drag to listen while stopped.
                Shift-click sets L, Shift-right-click sets R.
              </p>
            )}
          </section>
          <aside className="min-w-0 border-t border-notator-border bg-notator-surface md:flex md:h-[clamp(285px,58dvh,620px)] md:flex-col md:border-l md:border-t-0">
            <div className="flex shrink-0 items-center gap-1 border-b border-notator-border px-2 py-1.5">
              <strong className="mr-auto tabular-nums">
                {current
                  ? `${chains[current.chain]} · ${selected + 1} / ${entries.length}`
                  : "Entry"}
              </strong>
              <button
                type="button"
                className={tool}
                disabled={!current}
                onClick={() => seek(current.tick)}
                title="Locate this pattern"
                aria-label="Seek to selected entry"
              >
                <Crosshair size={14} />
              </button>
              <button
                type="button"
                className={tool}
                disabled={!selected}
                onClick={() => select(selected - 1)}
                aria-label="Previous entry"
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className={tool}
                disabled={selected >= entries.length - 1}
                onClick={() => select(selected + 1)}
                aria-label="Next entry"
              >
                <ArrowDown size={14} />
              </button>
            </div>
            <div className="min-h-0 md:overflow-y-auto">
              {tracks32 && (
                <p className="px-3 pt-2 text-[10px] text-notator-text-muted">
                  In 32-track mode, tracks 17–32 use the next chain. D and
                  pattern 99 only play the lower bank.
                </p>
              )}
              {current &&
                stop != null &&
                current.tick >= stop &&
                current.pattern !== 0 && (
                  <p className="px-3 pt-2 text-notator-amber">
                    This entry is at or beyond the song stop.
                  </p>
                )}
              <ArrangeDetails
                key={selected}
                revision={origin.revision}
                entries={entries}
                index={selected}
                end={ends[selected]}
                grid={grid}
                tracks32={tracks32}
                onChange={write}
                onError={setError}
              />
            </div>
          </aside>
        </div>
      </div>
    </NativeDialog>
  );
}
