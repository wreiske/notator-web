"use client";

import { useMemo, useState } from "react";
import { transferCheck, type ReplyChoice } from "@/lib/midi/transfer-check";
import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExStream,
} from "@/lib/son-parser/types";

const modes = {
  all: "All replies",
  first: "First reply only",
  none: "No replies",
} as const;

export function TransferCheck({
  steps,
  streams,
  plan,
}: {
  steps: BulkDumpStep[];
  streams: SysExStream[];
  plan: AtariDumpStep[];
}) {
  const [mode, setMode] = useState<ReplyChoice>("all");
  const [limit, setLimit] = useState(24);
  const result = useMemo(() => {
    if (!plan.some((s) => s.action.kind !== "payload" || s.action.short))
      return;
    // A document refresh replaces the original steps and plan together.
    if (
      steps.length !== plan.length ||
      steps.some((s, i) => s.eventIndex !== plan[i].eventIndex)
    )
      return;
    return transferCheck(steps, streams, plan, mode);
  }, [mode, steps, streams, plan]);
  if (!result) return null;
  const { web, error, original, serial } = result;
  const unusual =
    original.short +
    original.skipped +
    original.immediate +
    original.readsEnd +
    original.extraEox;
  const button = "notator-btn min-h-9 rounded px-2 py-1 text-[11px]";
  return (
    <details
      className="border-b border-notator-border text-[11px] leading-relaxed text-notator-text-muted"
      aria-label="Offline transfer check"
    >
      <summary className="cursor-pointer px-2.5 py-2 font-semibold text-notator-accent">
        Check device replies · Offline
        {unusual > 0 && (
          <span className="ml-2 text-notator-amber">
            3.21 handles this sequence differently
          </span>
        )}
      </summary>
      <div className="space-y-2 px-2.5 pb-3">
        <p>
          Try the whole sequence without a connection. Each simulated reply
          supplies the requested bytes in time. Nothing is sent or saved.
        </p>
        <div
          role="group"
          aria-label="Simulated device replies"
          className="flex flex-wrap gap-1"
        >
          {(Object.keys(modes) as ReplyChoice[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
              className={
                button +
                (mode === key
                  ? " border-notator-accent bg-notator-accent/15 text-notator-accent"
                  : " text-notator-text")
              }
            >
              {modes[key]}
            </button>
          ))}
        </div>
        <div role="status" className="grid gap-2 sm:grid-cols-2">
          <div className="rounded border border-notator-border bg-notator-surface p-2">
            <strong className="block text-notator-text">
              Notator 3.21 · {original.bytes.toLocaleString("en-US")} bytes
            </strong>
            {original.timeouts
              ? `Continues after ${original.timeouts} ${original.timeouts === 1 ? "timeout" : "timeouts"}.`
              : "No timeout."}
            {original.short > 0 &&
              " A two-byte payload leaves the packet open."}
            {original.readsEnd > 0 &&
              " A final wait can make 3.21 read the track end as data. Check for a missing packet."}
            {original.extraEox > 0 &&
              " An interrupted restart adds an extra F7."}
            {original.skipped > 0 &&
              " A wait outside a packet chain is ignored."}
            {original.immediate > 0 &&
              " EOX values below 128 time out immediately."}
          </div>
          <div className="rounded border border-notator-border bg-notator-surface p-2">
            <strong className="block text-notator-text">
              {serial ? "Serial MIDI" : "Web MIDI"}
              {web && " · " + web.bytes.toLocaleString("en-US") + " bytes"}
            </strong>
            {error ||
              (web?.stopped
                ? `Stops at wait ${web.stopped}.`
                : "Sequence completes.")}
            {web?.close && " The adapter sends F7 to close the packet."}
            {serial && " A duplex serial adapter is required."}
          </div>
        </div>
        <p className="font-semibold text-notator-text">
          3.21 sequence · tick positions before reply delays
        </p>
        <ol
          className="max-h-40 overflow-auto rounded border border-notator-border divide-y divide-notator-border/50"
          tabIndex={0}
          aria-label="3.21 transfer order"
        >
          {original.lines.slice(0, limit).map((l) => (
            <li
              key={l.eventIndex}
              className="flex flex-wrap items-baseline gap-x-2 px-2 py-1"
            >
              <span className="min-w-14 font-mono tabular-nums text-notator-cyan">
                Tick {l.tick}
              </span>
              <span>
                {l.text}
                {l.saved !== l.tick && ` · saved at ${l.saved}`}
              </span>
              {l.timeout && <span className="text-notator-amber">Timeout</span>}
            </li>
          ))}
          {limit < original.lines.length && (
            <li>
              <button
                type="button"
                className={button}
                onClick={() => setLimit((n) => n + 24)}
              >
                Show more steps
              </button>
            </li>
          )}
        </ol>
      </div>
    </details>
  );
}
