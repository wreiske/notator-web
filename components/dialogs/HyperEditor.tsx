"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ScoreView } from "@/components/score/ScoreView";
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Pencil,
  RotateCcw,
  RefreshCw,
} from "lucide-react";
import {
  songPosition,
  type HyperEdit,
  type HyperPreview,
  type HyperSet,
  type SongData,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SongChange } from "@/lib/playback/engine";
import { watchTrackEdit } from "@/lib/playback/track-edit";
import { hyperBar, lastHyperTick } from "@/lib/notator/hyper";
import { HyperGrid } from "./HyperGrid";
import {
  HyperTools,
  NumberBox,
  LaneConfig,
  field,
  button,
  label,
  check,
} from "./HyperTools";

type Props = {
  doc: SonDocument;
  song: SongData;
  pattern: number;
  track: number;
  cursor: number;
  onUpgrade: () => void;
  onChanged: (change?: SongChange) => void;
};
type Review = { report: HyperPreview; edit: HyperEdit; revision: string };
type Restore = {
  revision: string;
  index: number;
  set: HyperSet;
  track: boolean;
};
const toggles = [
  ["autoInsert", "Auto insert"],
  ["fixedVelocity", "Fixed velocity"],
  ["allChannels", "All channels"],
  ["gridLines", "Grid"],
  ["barFill", "Fill"],
  ["lockScore", "Lock score"],
] as const;
function sourceLabel(slot: number) {
  return "P" + (Math.floor(slot / 16) - 1) + " · T" + ((slot % 16) + 1);
}

export function HyperEditor({
  doc,
  song,
  pattern,
  track,
  cursor,
  onUpgrade,
  onChanged,
}: Props) {
  const read = (i: number) => doc.hyperSnapshot(pattern, track, i);
  const [data, setData] = useState(() => read(0));
  const [lane, select] = useState(() => data?.set.topLane ?? 0);
  const [bar, setBar] = useState(() =>
    Math.max(1, songPosition(song.signatures, cursor).bar + 1),
  );
  const [review, setReview] = useState<Review | null>(null);
  const [restore, setRestore] = useState<Restore | null>(null);
  const [notice, tell] = useState("");
  const [fit, setFit] = useState(true);
  const [fixed, setFixed] = useState(64);
  const [erase, setErase] = useState(false);
  const [users] = useState(() => doc.userGrooves());
  if (!data)
    return (
      <div className="space-y-3 rounded-lg border border-notator-border bg-notator-panel p-4">
        <h3 className="text-sm font-semibold">Hyper Edit needs a 3.21 setup</h3>
        <p className="max-w-prose text-xs text-notator-text-muted">
          This song has no usable Hyper Edit bank or the track link is broken.
          Upgrading the open song adds the original sets to older files. It can
          also update other setup data. Save a copy to keep the original format.
        </p>
        <button
          className={button}
          type="button"
          onClick={() => {
            onUpgrade();
            setData(read(0));
          }}
        >
          Upgrade open song to 3.21
        </button>
      </div>
    );

  const current = data;
  const index = current.setIndex;
  const shown = review?.report.snapshot ?? current;
  const set = shown.set;
  const scale = shown.fileTickScale;
  const bounds = hyperBar(song.signatures, song.ticksPerMeasure, scale, bar);
  function navigate(n: number) {
    const next = hyperBar(song.signatures, song.ticksPerMeasure, scale, n);
    if (n < 0 || next.start > lastHyperTick || next.end <= next.start) {
      tell("That bar is outside the editable song.");
      return;
    }
    setBar(n);
  }
  function safe(action: () => void) {
    try {
      action();
    } catch (error) {
      tell(error instanceof Error ? error.message : String(error));
    }
  }
  function load(i: number) {
    safe(() => {
      const next = read(i);
      if (!next) throw Error("Could not read this set. Check the track link.");
      setReview(null);
      setData(next);
      select(next.set.topLane);
      tell("");
    });
  }
  function fresh() {
    const latest = read(index);
    if (!latest || latest.revision !== current.revision)
      throw Error("The song changed. Reload the lanes to continue.");
    return latest;
  }
  function done(
    i: number,
    message: string,
    backup?: Omit<Restore, "revision">,
    change: SongChange = "notation",
  ) {
    const next = read(i);
    setData(next);
    setReview(null);
    tell(message);
    setRestore(backup && next ? { ...backup, revision: next.revision } : null);
    onChanged(change);
  }
  function update(patch: Partial<HyperSet>, newLane?: number) {
    safe(() => {
      fresh();
      const sets = doc.hyperSets();
      if (!sets) throw Error("Set unavailable.");
      sets[index] = { ...current.set, ...patch };
      if (!doc.setHyperSets(sets)) throw Error("Could not save the set.");
      if (newLane != null) select(newLane);
      done(index, "Set saved in the open song.", {
        set: current.set,
        index,
        track: false,
      });
    });
  }
  function swap(to: number) {
    const lanes = [...set.lanes];
    [lanes[lane], lanes[to]] = [lanes[to], lanes[lane]];
    update({ lanes }, to);
  }
  function apply(edit: HyperEdit, revision: string, report?: HyperPreview) {
    safe(() => {
      const change = watchTrackEdit(doc, pattern, track);
      const changed = doc.applyHyperEdit(pattern, track, index, revision, edit);
      if (!changed) {
        tell("No matching events changed.");
        setReview(null);
        return;
      }
      done(
        report?.snapshot.setIndex ?? index,
        report?.trackChanged === false
          ? "Lane definition updated."
          : "Track updated.",
        report?.setChanged
          ? { index, set: current.set, track: report.trackChanged }
          : undefined,
        change(),
      );
    });
  }
  function preview(edit: HyperEdit) {
    safe(() => {
      const report = doc.previewHyperEdit(
        pattern,
        track,
        index,
        current.revision,
        edit,
      );
      if (!report.trackChanged && !report.setChanged) {
        tell("This command leaves the track and set unchanged.");
        return;
      }
      tell("");
      setReview({ edit, report, revision: current.revision });
    });
  }
  const canRestore =
    restore?.revision === current.revision && restore.index === index;
  function undo() {
    safe(() => {
      const before = fresh();
      const change = watchTrackEdit(doc, pattern, track);
      if (canRestore) {
        const sets = doc.hyperSets();
        if (!sets || (restore.track && !before.canUndo))
          throw Error("Undo changed. Reload the lanes.");
        sets[index] = restore.set;
        if (!doc.setHyperSets(sets))
          throw Error("Could not restore the instrument settings.");
        if (restore.track) doc.undoTrack();
        done(index, "Previous edit restored.", {
          index,
          set: current.set,
          track: restore.track,
        }, restore.track ? change() : "notation");
      } else {
        if (!before.canUndo || doc.undoTrack() !== before.sourceSlot)
          throw Error("This track no longer has Undo.");
        done(index, "Swapped the track with its Undo copy.", undefined, change());
      }
    });
  }
  const report = review?.report;
  return (
    <section
      aria-label="Hyper Edit"
      className="space-y-2"
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          (e.target as HTMLElement).closest("input,select,textarea")
        )
          return;
        if (e.key === "Escape" && review) {
          e.preventDefault();
          setReview(null);
        } else if (
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === "z" &&
          !review
        ) {
          e.preventDefault();
          if (canRestore || current.canUndo) undo();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="mr-auto flex items-center gap-2">
          <label className={label}>
            Set{" "}
            <select
              disabled={!!report}
              className={field}
              value={shown.setIndex}
              onChange={(e) => load(+e.target.value)}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          <strong>{sourceLabel(shown.sourceSlot)}</strong>
          {shown.sourceSlot !== (pattern + 1) * 16 + track && (
            <span className="text-notator-amber">Linked source</span>
          )}
          <span className="text-notator-text-dim">{scale * 192} PPQ</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous bar"
            disabled={bar === 0}
            className={button}
            onClick={() => navigate(bar - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          <NumberBox
            title="Bar"
            value={bar}
            min={0}
            max={1048575}
            change={navigate}
            wide
          />
          <button
            type="button"
            aria-label="Next bar"
            disabled={bounds.end > lastHyperTick}
            className={button}
            onClick={() => navigate(bar + 1)}
          >
            <ChevronRight size={14} />
          </button>
          <span className="w-12 text-center text-notator-text-dim">
            {bar ? bounds.beats + "/" + bounds.denominator : "Pickup"}
          </span>
        </div>
        <button
          type="button"
          className={button}
          disabled={!!report}
          aria-label="Reload lanes"
          title="Reload lanes"
          onClick={() => load(index)}
        >
          <RefreshCw size={13} />
        </button>
        <button
          type="button"
          className={button}
          onClick={undo}
          disabled={!!report || (!canRestore && !current.canUndo)}
        >
          <RotateCcw size={13} />
          {canRestore ? "Undo set" : "Track undo"}
        </button>
      </div>
      {report && review ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border border-notator-amber/50 bg-notator-amber/5 p-2"
          role="status"
        >
          <div className="mr-auto">
            <p className="font-semibold text-notator-amber">
              Preview · {report.eventsBefore} → {report.eventsAfter} events
              {report.setChanged ? " · Set changes" : ""}
            </p>
            {(report.openNotes > 0 || report.unmatchedReleases > 0) && (
              <p className="text-notator-red">
                This leaves {Math.max(0, report.openNotes)} additional open
                notes and {Math.max(0, report.unmatchedReleases)} additional
                unmatched releases.
              </p>
            )}
          </div>
          <button
            type="button"
            className={button}
            onClick={() => setReview(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className={button + " text-notator-green"}
            onClick={() => apply(review.edit, review.revision, report)}
          >
            Apply changes
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex gap-1">
            <button
              type="button"
              className={button + (!erase ? " text-notator-cyan" : "")}
              aria-pressed={!erase}
              onClick={() => setErase(false)}
            >
              <Pencil size={12} />
              Draw
            </button>
            <button
              type="button"
              className={button + (erase ? " text-notator-red" : "")}
              aria-pressed={erase}
              onClick={() => setErase(true)}
            >
              <Eraser size={12} />
              Erase
            </button>
          </div>
          {toggles.map(([k, n]) => (
            <label key={k} className={check}>
              <input
                type="checkbox"
                checked={set[k]}
                onChange={(e) => update({ [k]: e.target.checked })}
              />
              {n}
            </label>
          ))}
          {set.fixedVelocity && (
            <NumberBox
              title="Velocity"
              min={1}
              max={127}
              value={fixed}
              change={setFixed}
            />
          )}
          <label className={check}>
            <input
              type="checkbox"
              checked={fit}
              onChange={(e) => setFit(e.target.checked)}
            />
            Fit bar
          </label>
          <label className={label}>
            Zoom{" "}
            <select
              className={field}
              value={set.zoomIdx}
              onChange={(e) => update({ zoomIdx: +e.target.value })}
            >
              {shown.zoom.map((n, i) => (
                <option key={i} value={i}>
                  {n} {n === 1 ? "tick" : "ticks"}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <HyperGrid
        key={shown.setIndex + "-" + bar}
        snapshot={shown}
        score={
          set.lockScore && bar > 0 && !report ? (
            <LockedScore
              doc={doc}
              song={song}
              slot={current.sourceSlot}
              start={bounds.start / scale}
              end={bounds.end / scale}
              scale={scale}
            />
          ) : null
        }
        bar={bounds}
        selected={lane}
        onSelect={(i) => {
          if (!review) select(i);
        }}
        fit={fit}
        erase={erase}
        fixed={fixed}
        readOnly={!!review}
        onEdit={apply}
      />
      <div hidden={!!report} className="space-y-2">
        <LaneConfig
          set={current.set}
          lane={lane}
          update={(change) =>
            update({
              lanes: current.set.lanes.map((l, i) =>
                i === lane ? { ...l, ...change } : l,
              ),
            })
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <HyperTools
            key={[
              index,
              lane,
              current.set.lanes[lane].statusChannel,
              current.set.lanes[lane].data1,
            ].join("-")}
            users={users}
            lane={lane}
            set={current.set}
            index={index}
            swap={swap}
            review={preview}
          />
          <div className="ml-auto flex gap-2">
            <NumberBox
              title="Height"
              min={4}
              max={24}
              value={current.set.laneHeight}
              change={(laneHeight) => update({ laneHeight })}
            />
            <NumberBox
              title="Pen"
              min={1}
              max={16}
              value={current.set.penWidth + 1}
              change={(pen) => update({ penWidth: pen - 1 })}
            />
          </div>
        </div>
      </div>
      <div className="flex min-h-4 flex-wrap items-center gap-x-3 gap-y-1 text-notator-text-dim">
        <span role="status" className="mr-auto text-notator-cyan">
          {notice}
        </span>
        <span>
          Bar 0 shows pickups · Alt protects existing hits · Alt + erase targets
          the exact tick
        </span>
      </div>
    </section>
  );
}

function LockedScore({
  doc,
  song,
  slot,
  start,
  end,
  scale,
}: Pick<Props, "doc" | "song"> & {
  slot: number;
  start: number;
  end: number;
  scale: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, size] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const left = el.firstElementChild?.getBoundingClientRect().width || 0;
      const width = el.getBoundingClientRect().width - left;
      if (width > 0 && left > 0)
        size((old) =>
          old?.left === left && old.width === width ? old : { left, width },
        );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const score = useMemo(() => {
    const pattern = Math.floor(slot / 16) - 1;
    const track = song.patterns
      .find((p) => p.index === pattern)
      ?.tracks.find((t) => t.slot === slot);
    if (!track) return null;
    return {
      tracks: [track],
      trackMetaBySlot: {
        [track.trackIndex]: doc.trackScoreMetadata(pattern, track.trackIndex),
      },
      options: {
        staffMode: "auto" as const,
        displayQuantize: 6,
        keyFifths: null,
        fileTickScale: scale,
        range: { start, end },
        graphics: doc.globalScoreParams(),
      },
    };
  }, [doc, song, slot, start, end, scale]);
  if (!score) return null;
  return (
    <div
      ref={ref}
      className="pointer-events-none sticky bottom-0 z-10 col-span-2 min-w-0 border-t border-notator-border bg-notator-panel"
    >
      <div aria-hidden className="absolute h-px w-[min(36vw,168px)]" />
      {box && (
        <ScoreView
          {...score}
          hyperBar={box}
          signatures={song.signatures}
          totalTicks={end}
          ticksPerMeasure={song.ticksPerMeasure}
          currentTick={start}
          isPlaying={false}
          compact
          output
          zoom={Math.min(0.72, box.left / 220)}
        />
      )}
    </div>
  );
}
