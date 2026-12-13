"use client";

import { useState } from "react";
import { ArrowRight, BookmarkPlus, LocateFixed, VolumeX } from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { formatNotatorPos } from "@/lib/notator/format";
import { chains } from "@/lib/notator/arrangement";
import {
  memoryKey,
  muteSummary,
  type MemoryBank,
  type MemoryCommand,
} from "@/lib/notator/memory-keys";
import type { ArrangeEntryEdit, SignatureChange } from "@/lib/son-parser/types";
import type {
  LocatorRange,
  PerformanceMemories,
} from "@/lib/son-parser/wasm-adapter";

interface Props {
  initial: MemoryBank;
  pattern: number;
  memories: PerformanceMemories;
  signatures?: SignatureChange[];
  scale: number;
  locators: LocatorRange;
  entry?: ArrangeEntryEdit;
  upper: boolean;
  recording: boolean;
  blocked?: string;
  onUse: (command: MemoryCommand) => string;
  onClose: () => void;
}
const options = [
  { value: "locators", label: "Locators" },
  { value: "groups", label: "Mute groups" },
] as const;
const action =
  "inline-flex min-h-8 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-notator-cyan";
export function SongMemoriesDialog({
  initial,
  pattern,
  memories,
  signatures,
  scale,
  locators,
  entry,
  upper,
  recording,
  blocked,
  onUse,
  onClose,
}: Props) {
  const [bank, select] = useState<MemoryBank>(initial);
  const [status, tell] = useState("");
  const locating = bank === "locators";
  const pos = (tick: number) =>
    formatNotatorPos(tick, signatures, scale).compact;
  const current = entry
    ? { low: entry.muteMask, high: entry.muteMaskHi ?? 0 }
    : undefined;
  const unavailable = locating
    ? recording
      ? "Finish recording before changing locators."
      : blocked
    : !entry
      ? "Select a pattern on the Arrange track to use mute groups."
      : undefined;
  const heading = locating
    ? "Current range"
    : entry
      ? `Chain ${chains[entry.chain]} · Pattern ${entry.pattern}${pattern !== entry.pattern ? " · Viewing " + pattern : ""}`
      : "Arrange";
  const range = (r: LocatorRange) => (
    <span className="inline-flex flex-wrap items-center gap-1 font-mono tabular-nums">
      <span>{pos(r.left)}</span>
      <ArrowRight size={12} aria-hidden />
      <span className="sr-only">to</span>
      <span>{pos(r.right)}</span>
    </span>
  );
  function applyMemory(cmd: MemoryCommand) {
    select(cmd.bank);
    try {
      tell(onUse(cmd));
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Song memories"
      widthClass="w-[580px]"
      subtitle="Locators and mute groups are saved in this song."
      bodyClassName="p-3 sm:p-4"
      onKeyDown={(e) => {
        const cmd = memoryKey(e.nativeEvent);
        if (!cmd) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) applyMemory(cmd);
      }}
      footer={
        <div className="flex min-h-8 w-full items-center justify-between gap-3">
          <p role="status" className="text-xs text-notator-text-muted">
            {status || "Add Shift to a shortcut to store the current settings."}
          </p>
          <button
            type="button"
            className={
              action + " border-notator-border hover:bg-notator-surface-hover"
            }
            onClick={onClose}
          >
            Done
          </button>
        </div>
      }
    >
      <SegmentedControl<MemoryBank>
        options={[...options]}
        value={bank}
        onChange={(b) => {
          select(b);
          tell("");
        }}
        ariaLabel="Memory bank"
        variant="bar"
      />
      <div className="mt-3 mb-2 rounded-lg border border-notator-border bg-notator-bg px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-1.5 font-medium">
          <span className="inline-flex items-center gap-1.5 text-notator-cyan">
            {locating ? (
              <LocateFixed size={15} aria-hidden />
            ) : (
              <VolumeX size={15} aria-hidden />
            )}
            {heading}
          </span>
          {locating ? range(locators) : current && muteSummary(current, upper)}
        </div>
        <p className="mt-1 leading-relaxed text-notator-text-muted">
          {unavailable ??
            (locating
              ? "Recall sets both locators and jumps left. Cycle stays as set."
              : recording
                ? "Record changes on tracks 1–15. The full group is saved in Arrange when you keep the take."
                : "Store the selected chain’s Arrange mutes. Track Hide, live mute and solo stay separate.")}
        </p>
      </div>
      <ol className="divide-y divide-notator-border">
        {Array.from({ length: locating ? 8 : 10 }, (_, i) => {
          const key = i + (locating ? 3 : 1);
          const shortcut = (locating ? "" : "Alt+") + "F" + key;
          const pair = memories.locators[i],
            group = memories.groups[i];
          const match = locating
            ? pair?.left === locators.left && pair?.right === locators.right
            : current?.low === group.low &&
              (!upper || current?.high === group.high);
          return (
            <li
              key={shortcut}
              className="flex flex-wrap items-center gap-x-2 gap-y-1.5 py-1.5"
            >
              <kbd
                className={`min-w-14 rounded border px-1 py-1 text-center font-mono text-[11px] font-bold ${match ? "border-notator-cyan/50 bg-notator-cyan/10 text-notator-cyan" : "border-notator-border text-notator-text-muted"}`}
              >
                {shortcut}
              </kbd>
              <div className="min-w-[132px] flex-1 text-xs text-notator-text">
                {locating
                  ? pair
                    ? range(pair)
                    : "Range unavailable"
                  : muteSummary(group, upper)}
                {match && (
                  <span className="sr-only"> Matches current settings</span>
                )}
              </div>
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  className={
                    action +
                    " border-notator-border text-notator-text-muted enabled:hover:bg-notator-surface-hover enabled:hover:text-notator-text"
                  }
                  disabled={!!unavailable || (!locating && recording)}
                  onClick={() => applyMemory({ bank, key, store: true })}
                  aria-label={`Store ${shortcut}`}
                  title={`Store current settings · Shift+${shortcut}`}
                >
                  <BookmarkPlus size={14} aria-hidden /> Store
                </button>
                <button
                  type="button"
                  className={
                    action +
                    " border-notator-cyan/30 bg-notator-cyan/10 text-notator-cyan enabled:hover:bg-notator-cyan/20"
                  }
                  disabled={!!unavailable || (locating && !pair)}
                  onClick={() => applyMemory({ bank, key, store: false })}
                  aria-label={`Recall ${shortcut}`}
                >
                  Recall
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </NativeDialog>
  );
}
