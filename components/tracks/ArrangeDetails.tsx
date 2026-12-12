"use client";

import { useRef, useState, type PointerEvent } from "react";
import {
  CommitNumberInput,
  CommitTextInput,
} from "@/components/ui/CommitInput";
import { CopyPlus, Trash2 } from "lucide-react";
import type {
  ArrangeEntryEdit as Entry,
  ArrangementWrite,
} from "@/lib/son-parser/types";
import {
  changePickup,
  chains,
  copyParameters,
  duplicateLaunch,
  paintMute,
  removeLaunch,
  resizeChain,
  type ArrangementGrid,
  type CopyFields,
} from "@/lib/notator/arrangement";
import { lastLocatorTick } from "@/lib/notator/format";

interface Props {
  revision: string;
  entries: Entry[];
  index: number;
  end?: number;
  grid: ArrangementGrid;
  tracks32: boolean;
  onChange: (changes: ArrangementWrite[], keep?: boolean) => void;
  onError: (msg: string) => void;
}
const select =
  "h-7 min-w-0 rounded border border-notator-border bg-notator-bg px-1.5 text-notator-text";
const field = "h-7 w-full min-w-0 font-mono tabular-nums";
const action =
  "inline-flex min-h-7 items-center justify-center gap-1 rounded border border-notator-border bg-notator-bg px-1.5 hover:enabled:border-notator-accent disabled:opacity-50";

function muted(e: Entry, t: number) {
  return !!(((t >= 16 ? e.muteMaskHi : e.muteMask) ?? 0) & (1 << (t % 16)));
}

/** Collect a stroke as one edit. Interpolate skipped cells while dragging
 * quickly and leave the saved track untouched on lost capture. */
function Mutes({
  entry,
  tracks32,
  update,
}: {
  entry: Entry;
  tracks32: boolean;
  update: (e: Entry) => void;
}) {
  const stroke = useRef<{
    id: number;
    last: number;
    value: boolean;
    next: Entry;
    base: Entry;
  } | null>(null);
  const [pending, setPending] = useState<Entry | null>(null);
  const clear = () => {
    stroke.current = null;
    setPending(null);
  };
  function drag(e: PointerEvent<HTMLDivElement>) {
    const s = stroke.current;
    if (!s || s.id !== e.pointerId) return;
    const el = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-mute]");
    if (!el || !e.currentTarget.contains(el)) return;
    const cell = Number(el.dataset.mute);
    if (cell === s.last) return;
    for (let t = Math.min(s.last, cell); t <= Math.max(s.last, cell); t++)
      s.next = paintMute(s.next, t, s.value);
    s.last = cell;
    setPending(s.next);
  }
  return (
    <div
      className="grid touch-none select-none grid-cols-8 gap-1"
      aria-label="Track mutes"
      role="group"
      onPointerDown={(ev) => {
        if (ev.button !== 0 || stroke.current) return;
        const target = (ev.target as HTMLElement).closest<HTMLElement>(
          "[data-mute]",
        );
        if (!target) return;
        const last = Number(target.dataset.mute);
        const value = !muted(entry, last);
        const next = paintMute(entry, last, value);
        target.focus({ preventScroll: true });
        ev.currentTarget.setPointerCapture?.(ev.pointerId);
        stroke.current = { id: ev.pointerId, last, value, next, base: entry };
        setPending(next);
      }}
      onPointerMove={drag}
      onPointerUp={(ev) => {
        if (stroke.current?.id !== ev.pointerId) return;
        drag(ev);
        const { next, base } = stroke.current;
        clear();
        if (entry === base) update(next);
      }}
      onLostPointerCapture={clear}
      onPointerCancel={clear}
    >
      {Array.from({ length: tracks32 ? 32 : 16 }, (_, i) => (
        <button
          type="button"
          key={i}
          aria-pressed={muted(pending ?? entry, i)}
          data-mute={i}
          aria-label={`Mute track ${i + 1}`}
          className="grid h-7 place-items-center rounded-sm border border-notator-border bg-notator-bg text-[11px] tabular-nums text-notator-text-muted hover:border-notator-accent aria-pressed:border-notator-red aria-pressed:bg-notator-red/20 aria-pressed:font-bold aria-pressed:text-notator-red"
          onClick={(ev) => {
            if (!ev.detail) update(paintMute(entry, i, !muted(entry, i)));
          }}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
}

function CopySettings({ entries, index, tracks32, grid, onChange }: Props) {
  const [field, setField] = useState<CopyFields>("mutes");
  const [mode, setMode] = useState("pattern");
  const [checked, setChecked] = useState<number[]>([]);
  const items = entries.flatMap((e, i) =>
    !e.pattern || i === index ? [] : [i],
  );
  const targets = items.filter((i) =>
    mode === "pattern"
      ? entries[i].pattern === entries[index].pattern
      : mode === "chain"
        ? entries[i].chain === entries[index].chain
        : checked.includes(i),
  );
  if (!items.length) return null;
  return (
    <details className="border-t border-notator-border pt-2">
      <summary className="cursor-pointer font-semibold text-notator-text-muted hover:text-notator-text">
        Copy settings to other entries
      </summary>
      <div className="mt-2 grid gap-1.5">
        <select
          aria-label="Settings to copy"
          className={select}
          value={field}
          onChange={(e) => setField(e.target.value as CopyFields)}
        >
          <option value="mutes">Track mutes</option>
          <option value="transpose">Transpose</option>
          <option value="upbeat">Pickup or cut</option>
          <option value="all">Mutes, transpose and pickup</option>
        </select>
        <select
          aria-label="Copy destination"
          className={select}
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="pattern">
            All other uses of P{entries[index].pattern}
          </option>
          <option value="chain">
            Other entries on {chains[entries[index].chain]}
          </option>
          <option value="choose">Choose entries…</option>
        </select>
        {mode === "choose" && (
          <div className="max-h-32 overflow-y-auto rounded border border-notator-border p-1">
            {items.map((i) => (
              <label
                className="flex items-center gap-1.5 p-1 hover:bg-notator-surface-hover"
                key={i}
              >
                <input
                  type="checkbox"
                  checked={checked.includes(i)}
                  onChange={(ev) =>
                    setChecked(
                      ev.target.checked
                        ? [...checked, i]
                        : checked.filter((v) => v !== i),
                    )
                  }
                />
                <span className="truncate">
                  {chains[entries[i].chain]} · {grid.format(entries[i].tick)} ·
                  P{entries[i].pattern} {entries[i].name}
                </span>
              </label>
            ))}
          </div>
        )}
        <button
          className={action}
          type="button"
          disabled={!targets.length}
          onClick={() =>
            onChange(
              copyParameters(entries, index, targets, field, tracks32),
              true,
            )
          }
        >
          Copy to {targets.length} {targets.length === 1 ? "entry" : "entries"}
        </button>
      </div>
    </details>
  );
}

export function ArrangeDetails(props: Props) {
  const { entries, index, end, grid, tracks32, onChange, onError } = props;
  const e = entries[index];
  const [closeGap, setCloseGap] = useState(true);
  if (!e)
    return (
      <p className="p-4 text-notator-text-muted">
        Use Add entry to start an arrangement.
      </p>
    );
  const limit = lastLocatorTick(grid.scale);
  const update = (entry: Entry) => onChange([{ index, entry }]);
  const resize = (tick: number) => {
    try {
      onChange(resizeChain(entries, index, tick), true);
    } catch (err) {
      onError((err as Error).message);
    }
  };
  const position = (text: string, fn: (tick: number) => void) => {
    const tick = grid.parse(text);
    if (tick == null)
      onError("Enter a valid bar, beat, sixteenth and tick, such as 5.2.1.1.");
    else fn(tick);
  };
  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-[3.8rem_3.6rem_minmax(0,1fr)] gap-2">
        <label className="grid gap-1">
          Chain
          <select
            aria-label="Entry chain"
            className={select}
            value={e.chain}
            onChange={(ev) => update({ ...e, chain: Number(ev.target.value) })}
          >
            {chains.map((c, i) => (
              <option key={i} value={i}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          Pattern
          <CommitNumberInput
            ariaLabel="Entry pattern"
            className={field}
            min={0}
            max={99}
            value={e.pattern}
            onCommit={(pattern) => update({ ...e, pattern })}
          />
        </label>
        <label className="grid gap-1">
          Name
          <CommitTextInput
            ariaLabel="Entry name"
            id="arrange-entry-name"
            className={field}
            maxLength={9}
            placeholder="Untitled"
            value={e.name}
            onCommit={(name) => update({ ...e, name })}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1">
          Start
          <CommitTextInput
            ariaLabel="Entry start"
            className={field}
            value={grid.format(e.tick)}
            onCommit={(text) =>
              position(text, (tick) => update({ ...e, tick }))
            }
          />
        </label>
        <label className="grid gap-1">
          Start in ticks
          <CommitNumberInput
            ariaLabel="Entry start in ticks"
            className={field}
            value={e.tick}
            min={-7680 / grid.scale}
            max={limit}
            step={1 / grid.scale}
            onCommit={(tick) => update({ ...e, tick })}
          />
        </label>
      </div>
      {e.pattern === 0 ? (
        <p className="rounded bg-notator-red/10 px-2 py-1.5 leading-relaxed text-notator-red">
          Pattern 0 stops the whole arrangement here, including the other
          chains.
        </p>
      ) : (
        <>
          {end != null ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1">
                End
                <CommitTextInput
                  ariaLabel="Entry end"
                  className={field}
                  value={grid.format(end)}
                  onCommit={(text) => position(text, resize)}
                />
              </label>
              <label className="grid gap-1">
                Length in ticks
                <CommitNumberInput
                  ariaLabel="Entry length"
                  className={field}
                  min={1 / grid.scale}
                  max={limit - e.tick}
                  step={1 / grid.scale}
                  value={end - e.tick}
                  onCommit={(ticks) => resize(e.tick + ticks)}
                />
              </label>
            </div>
          ) : (
            <p className="text-notator-text-muted">
              No later entry on {chains[e.chain]}. This pattern runs until the
              song stops.
            </p>
          )}
          <div>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1">
                Upbeat in ticks
                <CommitNumberInput
                  ariaLabel="Entry upbeat"
                  className={field}
                  value={e.upbeatTicks}
                  min={-limit}
                  max={7680 / grid.scale}
                  step={1 / grid.scale}
                  onCommit={(up) => update(changePickup(e, up))}
                />
              </label>
              <label className="grid gap-1">
                Transpose
                <CommitNumberInput
                  ariaLabel="Entry transpose"
                  className={field}
                  min={-63}
                  max={64}
                  value={e.transpose}
                  onCommit={(transpose) => update({ ...e, transpose })}
                />
              </label>
            </div>
            <p className="mt-1 text-[10px] text-notator-text-muted">
              + pickup · − cut · Bar 1 at {grid.format(e.tick + e.upbeatTicks)}
            </p>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <strong>Track mutes</strong>
              <button
                type="button"
                className="text-notator-accent hover:underline"
                onClick={() =>
                  update({
                    ...e,
                    muteMask: 0,
                    muteMaskHi: tracks32 ? 0 : e.muteMaskHi,
                  })
                }
              >
                Unmute all
              </button>
            </div>
            <Mutes entry={e} tracks32={tracks32} update={update} />
          </div>
          <CopySettings key={props.revision} {...props} />
        </>
      )}
      <div className="space-y-2 border-t border-notator-border pt-2">
        <div className="flex gap-2">
          {e.pattern !== 0 && (
            <button
              className={action + " flex-1"}
              type="button"
              title="Make an exact copy after this entry"
              onClick={() => {
                try {
                  onChange(
                    duplicateLaunch(
                      entries,
                      index,
                      grid.time(grid.bar(e.tick) + 4),
                    ),
                  );
                } catch (err) {
                  onError((err as Error).message);
                }
              }}
            >
              <CopyPlus size={13} aria-hidden />
              Duplicate
            </button>
          )}
          <button
            type="button"
            className={action + " flex-1 text-notator-red"}
            onClick={() => onChange(removeLaunch(entries, index, closeGap))}
          >
            <Trash2 size={13} aria-hidden />
            Delete
          </button>
        </div>
        {e.pattern !== 0 && end != null && (
          <label className="flex items-center gap-2 text-notator-text-muted">
            <input
              type="checkbox"
              checked={closeGap}
              onChange={(ev) => setCloseGap(ev.target.checked)}
            />
            Close gap on {chains[e.chain]} when deleting
          </label>
        )}
      </div>
    </div>
  );
}
