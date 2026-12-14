"use client";

import { useId, useMemo, useState } from "react";
import { parseReplies, transferCheck } from "@/lib/midi/transfer-check";
import { TransferBytes } from "./TransferBytes";
import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExStream,
} from "@/lib/son-parser/types";

const modes = {
  all: "All replies",
  first: "First reply only",
  none: "No replies",
  bytes: "Test reply bytes",
} as const;
type Mode = keyof typeof modes;

export function TransferCheck({
  steps,
  streams,
  plan,
}: {
  steps: BulkDumpStep[];
  streams: SysExStream[];
  plan: AtariDumpStep[];
}) {
  const [mode, setMode] = useState<Mode>("all");
  const [text, setText] = useState("");
  const [carry, setCarry] = useState(false);
  const help = useId();
  const replies = useMemo(
    () => (mode === "bytes" ? parseReplies(text, carry, plan) : undefined),
    [mode, text, carry, plan],
  );
  const [limit, setLimit] = useState(24);
  const result = useMemo(() => {
    if (!plan.length) return;
    // A document refresh replaces the original steps and plan together.
    if (
      steps.length !== plan.length ||
      steps.some((s, i) => s.eventIndex !== plan[i].eventIndex)
    )
      return;
    if (!plan.some((s) => s.action.kind !== "payload" || s.action.short))
      return null;
    return transferCheck(
      steps,
      streams,
      plan,
      mode === "bytes" ? (replies?.rows ?? []) : mode,
    );
  }, [mode, replies, steps, streams, plan]);
  if (result === undefined) return null;
  if (result === null)
    return (
      <div className="border-b border-notator-border px-2.5 py-0.5">
        <TransferBytes steps={steps} streams={streams} plan={plan} />
      </div>
    );
  const { web, error, original, serial } = result;
  const custom = mode === "bytes";
  const valid = !replies?.error;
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
          Try the whole sequence offline. Replies are assumed to arrive on time.
          Nothing is sent or saved.
        </p>
        <div
          role="group"
          aria-label="Simulated device replies"
          className="flex flex-wrap gap-1"
        >
          {(Object.keys(modes) as Mode[]).map((key) => (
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
        {custom && (
          <div className="space-y-1.5">
            <label className="block font-semibold text-notator-text">
              Reply bytes on ST In 1
              <textarea
                className="mt-1 block min-h-20 w-full resize-y rounded border border-notator-border bg-notator-bg p-2 font-mono text-base font-normal text-notator-text focus:border-notator-cyan focus:outline-none sm:text-xs"
                aria-describedby={help}
                aria-invalid={!valid}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                rows={3}
                placeholder="F0 7D 0A 0B F7"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <p id={help}>
              Use one line of hex per wait in each player. Use a dash for
              silence. Blank lines are ignored. Extra bytes never count toward
              the next wait. F0 counts. F7 only ends SysEx.
            </p>
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-notator-text">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-notator-cyan"
                checked={carry}
                onChange={(event) => setCarry(event.target.checked)}
              />
              Keep ST input status between replies
            </label>
            {carry && (
              <p>
                Use for replies from one device. On 3.21, F7 can leave F0 in
                memory. The next channel status or F0 can end another wait. Byte
                counts still start over on each line.
              </p>
            )}
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className={button}
                onClick={() => setText("F0 7D 0A 0B F7")}
                disabled={!!text}
              >
                Try example
              </button>
              <button
                type="button"
                className={button}
                disabled={!text}
                onClick={() => setText("")}
              >
                Clear replies
              </button>
            </div>
            {replies?.error && (
              <p role="alert" className="text-notator-amber">
                {replies.error}
              </p>
            )}
            {!!replies?.rows.length && (
              <p className="font-mono tabular-nums text-notator-cyan">
                {replies.rows.length}{" "}
                {replies.rows.length === 1 ? "line" : "lines"}
                {" · "}
                {replies.rows.reduce((n, r) => n + r.bytes, 0)} bytes
                {" · "}
                {replies.rows.reduce((n, r) => n + r.counted, 0)} counted
              </p>
            )}
          </div>
        )}
        {valid && (
          <>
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
                {custom && web?.detail && (
                  <span className="block text-notator-amber">{web.detail}</span>
                )}
                {serial && " A duplex serial adapter is required."}
              </div>
            </div>
            {custom && (
              <p>
                A channel status or another F0 can end an interrupted SysEx on
                the Atari. Standard sends require F7.
              </p>
            )}
            <TransferBytes
              steps={steps}
              streams={streams}
              plan={plan}
              result={result}
            />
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
                  {l.timeout && (
                    <span className="text-notator-amber">Timeout</span>
                  )}
                  {l.reply && (
                    <span className="w-full text-notator-text">{l.reply}</span>
                  )}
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
          </>
        )}
      </div>
    </details>
  );
}
