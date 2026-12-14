"use client";

import type { EventCounts, TimingMemory } from "@/lib/son-parser/types";
import { quantizeModes, quantizeNames } from "@/lib/notator/timing";

function total(c: EventCounts) {
  return c.attacks + c.releases + c.other;
}

function format(n: number) {
  return n.toLocaleString();
}

function counted(n: number, name: string) {
  return `${format(n)} ${name}${n === 1 ? "" : "s"}`;
}

export function TimingMemoryPanel({
  memory,
  mode,
  onReview,
  onDownload,
  busy,
  group,
}: {
  memory: TimingMemory;
  mode: number;
  onReview: (mode: number) => void;
  onDownload?: () => void;
  busy: boolean;
  group: boolean;
}) {
  const { stored, back, choices, undoAttacks, matchingNow, gridReplay } = memory;
  const selected = choices.find((c) => c.mode === (mode < 3 ? 1 : mode));
  const title = group ? "Selected track only" : "Timing memory";
  if (back) {
    const moved = total(back.changed);
    if (!moved && !total(stored)) return null;
    return (
      <div className="space-y-1 rounded-lg border border-notator-border bg-notator-surface px-3 py-2 text-xs leading-relaxed">
        <strong className={moved ? "text-notator-amber" : "text-notator-text"}>
          {title}
        </strong>
        {moved ? (
          <p>
            Switching Quantize off after this edit would leave {format(moved)}{" "}
            event {moved === 1 ? "position" : "positions"} different from this
            take. Use Undo to get this take back.
          </p>
        ) : (
          <p>
            Switching Quantize off after this edit would return every event to
            its current tick.
          </p>
        )}
        {back.largest && (
          <p className="text-notator-text-muted tabular-nums">
            Largest difference · event {format(back.largest[0] + 1)} · tick{" "}
            {format(back.largest[1])} → {format(back.largest[2])}
          </p>
        )}
        {!!total(stored) && (
          <button
            type="button"
            id="btn-review-offsets"
            className="notator-btn rounded px-2 py-1 text-xs"
            onClick={() => onReview(back.mode)}
          >
            Review {format(total(stored))} saved{" "}
            {total(stored) === 1 ? "offset" : "offsets"}
          </button>
        )}
      </div>
    );
  }
  if (!selected) return null;
  return (
    <section
      aria-label="Timing memory"
      className="space-y-2 rounded-lg border border-notator-border bg-notator-surface p-3 text-xs leading-relaxed"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="font-semibold text-notator-text">
          {title} · {format(total(stored))} saved{" "}
          {total(stored) === 1 ? "offset" : "offsets"}
        </h3>
        <span className="text-notator-text-muted tabular-nums">
          {counted(stored.attacks, "attack")} ·{" "}
          {counted(stored.releases, "release")}· {format(stored.other)} other
        </span>
      </div>
      <p>
        {total(stored)
          ? "The file doesn’t say which mode wrote these offsets. Choose how to read them, then listen below. Musical I, II and Capture read them together in pairs."
          : "No displacement remains in this track. Off can still adjust the order or length of overlapping notes."}
      </p>
      {undoAttacks != null && (
        <p className="text-notator-text-muted">
          Matching attacks in the Undo slot · {format(matchingNow ?? 0)} of{" "}
          {format(undoAttacks)}. Either take can be newer.
        </p>
      )}
      {gridReplay && (
        <div
          role="group"
          aria-label="Saved grid replay"
          className="space-y-1 rounded-md border border-notator-border bg-notator-bg p-2"
        >
          <p className="flex flex-wrap justify-between gap-x-2 font-medium">
            <span>Saved grid · {quantizeNames[gridReplay.index]}</span>
            <span>Exact replays · {gridReplay.matches.length} of 6</span>
          </p>
          {gridReplay.matches.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {gridReplay.matches.map((i) => (
                <button
                  key={i}
                  type="button"
                  className="notator-btn min-h-8 rounded-md px-2 text-xs aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan"
                  aria-pressed={i === mode}
                  onClick={() => onReview(i)}
                >
                  {quantizeModes[i]}
                </button>
              ))}
            </div>
          )}
          <p className="text-notator-text-muted">
            {gridReplay.matches.length
              ? "Choose a mode to preview Off. Reapplying this grid in the same mode recreates every saved event. The original performance may still differ."
              : "Switching Off and back to this grid changes at least one event in every mode. Rounding or later edits can cause this. Try a backup for an exact comparison."}
          </p>
        </div>
      )}
      <div
        role="group"
        aria-label="Read offsets with"
        className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
      >
        {choices.map((choice) => (
          <button
            key={choice.mode}
            type="button"
            aria-pressed={choice === selected}
            className="flex min-w-0 flex-col rounded-md border border-notator-border bg-notator-bg px-2 py-1.5 text-left tabular-nums hover:border-notator-border-bright aria-pressed:border-notator-cyan aria-pressed:bg-notator-cyan/10 aria-pressed:text-notator-cyan"
            onClick={() => onReview(choice.mode)}
          >
            <span className="font-medium">
              {choice.mode === 1 ? "Linked notes" : quantizeModes[choice.mode]}
            </span>
            <span className="text-[11px]">
              {format(total(choice.changed))} moved
            </span>
            {choice.matching != null && (
              <span className="text-[11px]">
                {format(choice.matching)}{" "}
                {choice.matching === 1 ? "matches" : "match"} Undo
              </span>
            )}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="text-notator-text-muted tabular-nums">
        Moves {counted(selected.changed.attacks, "attack")},{" "}
        {counted(selected.changed.releases, "release")} and{" "}
        {counted(selected.changed.other, "other event")}.
        {selected.remaining > 0 &&
          ` Leaves ${format(selected.remaining)} ${selected.remaining === 1 ? "offset" : "offsets"} in the track.`}
      </p>
      {onDownload && (
        <button
          disabled={busy}
          id="btn-download-off-copy"
          type="button"
          onClick={onDownload}
          className="notator-btn rounded px-3 py-1 text-xs"
        >
          {busy ? "Preparing copy…" : "Download preview as .SON"}
        </button>
      )}
    </section>
  );
}
