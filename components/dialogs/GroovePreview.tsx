"use client";

import { ChevronLeft, ChevronRight, Play, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  boundaryJump,
  changedAttack,
  compareAttacks,
  rhythmGuide,
  timingChanges,
  timingWindows,
} from "@/lib/notator/timing";
import { midiNoteName } from "@/lib/notator/format";
import type {
  TimingAttack,
  TimingChange,
  TimingPreview,
} from "@/lib/son-parser/types";

function Lane({
  hits,
  start,
  length,
  color,
}: {
  hits: TimingAttack[];
  start: number;
  length: number;
  color: string;
}) {
  const marks = new Map<number, number>();
  for (const [tick, , , velocity] of hits) {
    if (tick < start || tick >= start + length) continue;
    marks.set(tick, Math.max(marks.get(tick) ?? 0, velocity));
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 640 32"
      preserveAspectRatio="none"
      className={`h-8 w-full rounded bg-notator-bg ${color}`}
    >
      {Array.from({ length: 16 }, (_, i) => (
        <line
          key={i}
          x1={40 * i}
          x2={40 * i}
          y1="0"
          y2="32"
          stroke="currentColor"
          opacity={i % 4 === 0 ? 0.4 : 0.14}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {[...marks].map(([tick, v]) => {
        const x = 1 + (637 * (tick - start)) / length;
        return (
          <line
            key={tick}
            x1={x}
            x2={x}
            y1={29 - (v * 26) / 127}
            y2={30}
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function label(c: TimingChange) {
  const [, status, key, ch] = c;
  const kind =
    status === 8 || status === 9
      ? midiNoteName(key) + (changedAttack(c) ? "" : " off")
      : status === 11
        ? `CC ${key}`
        : status === 10
          ? `Pressure ${midiNoteName(key)}`
          : status === 12
            ? `Program ${key + 1}`
            : status === 13
              ? "Pressure"
              : status === 14
                ? "Pitch bend"
                : status === 15
                  ? "SysEx"
                  : status === 7
                    ? `P_USER ${key}`
                    : `Event ${c[0] + 1}`;
  return status >= 8 && status <= 14 ? `${kind} · Ch ${ch + 1}` : kind;
}

function Changes({
  items,
  show,
}: {
  items: TimingChange[];
  show: (tick: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const size = 8;
  const start = offset < items.length ? offset : 0;
  if (!items.length) return null;
  return (
    <details className="text-xs text-notator-text-muted">
      <summary className="cursor-pointer rounded py-1 font-medium text-notator-cyan">
        Inspect {items.length.toLocaleString()} changed{" "}
        {items.length === 1 ? "event" : "events"}
      </summary>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right tabular-nums">
          <thead>
            <tr>
              <th className="text-left">Event</th>
              <th>Before</th>
              <th>After</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(start, start + size).map((c) => {
              const [id, , , , a, b, old, next] = c;
              const shift = b - a;
              const tick = (at: number) =>
                changedAttack(c) ? (
                  <button
                    type="button"
                    className="rounded px-1 text-notator-cyan underline decoration-dotted underline-offset-2"
                    title="Show this rhythm window"
                    aria-label={`Show tick ${at} for event ${id + 1}`}
                    onClick={() => show(at)}
                  >
                    {at}
                  </button>
                ) : (
                  at
                );
              return (
                <tr key={id} className="border-t border-notator-border">
                  <td className="py-1 text-left text-notator-text">
                    {label(c)}
                  </td>
                  <td>{tick(a)}</td>
                  <td>{tick(b)}</td>
                  <td className="pl-2">
                    {old === next
                      ? `${shift > 0 ? "+" : ""}${shift} ticks`
                      : `Vel ${old} → ${next}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {items.length > size && (
        <div className="mt-1 flex items-center justify-end gap-2 tabular-nums">
          <button
            type="button"
            aria-label="Previous changes"
            className="notator-btn rounded"
            disabled={start === 0}
            onClick={() => setOffset(start - size)}
          >
            <ChevronLeft size={14} />
          </button>
          {start + 1}–{Math.min(items.length, start + size)} of {items.length}
          <button
            type="button"
            aria-label="Next changes"
            className="notator-btn rounded"
            disabled={start + size >= items.length}
            onClick={() => setOffset(start + size)}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </details>
  );
}

export function GroovePreview({
  preview,
  bpm,
  savedTake = false,
  savedTakeLabel = "Undo slot",
}: {
  preview: TimingPreview;
  bpm: number;
  savedTake?: boolean;
  savedTakeLabel?: string;
}) {
  const { length, starts } = useMemo(() => timingWindows(preview), [preview]);
  const changes = useMemo(() => timingChanges(preview), [preview]);
  const jump = useMemo(() => boundaryJump(preview), [preview]);
  const comparison = useMemo(() => {
    if (!savedTake) return;
    const { matches, different } = compareAttacks(
      preview.before,
      preview.after,
    );
    const windows = new Set(
      Array.from(different, (tick) => Math.floor(tick / length) * length),
    );
    return { matches, windows };
  }, [savedTake, preview, length]);
  const [page, setPage] = useState(0);
  const index = Math.min(page, starts.length - 1);
  const start = starts[index];
  const nextDiff =
    comparison &&
    (starts.find((n) => n > start && comparison.windows.has(n)) ??
      starts.find((n) => n < start && comparison.windows.has(n)));
  const [playing, setPlaying] = useState<"before" | "after" | null>(null);
  const [problem, setProblem] = useState("");
  const audio = useRef<AudioContext | null>(null);
  const current = useRef<AudioBufferSourceNode | null>(null);
  const generation = useRef(0);
  const silence = useCallback(() => {
    generation.current++;
    current.current?.stop();
    current.current = null;
  }, []);
  useEffect(() => {
    return () => {
      silence();
      void audio.current?.close();
      audio.current = null;
    };
  }, [silence]);
  useEffect(() => {
    silence();
    setPlaying(null);
  }, [preview.revision, start, bpm, silence]);

  const listen = async (side: "before" | "after") => {
    silence();
    const id = generation.current;
    setProblem("");
    if (side === playing) {
      setPlaying(null);
      return;
    }
    setPlaying(side);
    try {
      const ctx = (audio.current ??= new AudioContext());
      await ctx.resume();
      if (id !== generation.current) return;
      const data = rhythmGuide(
        preview[side],
        start,
        length,
        preview.ppq,
        bpm,
        ctx.sampleRate,
      );
      const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      node.onended = () => {
        node.disconnect();
        if (current.current === node) {
          current.current = null;
          setPlaying(null);
        }
      };
      current.current = node;
      node.start();
    } catch {
      if (id === generation.current) {
        setPlaying(null);
        setProblem("This browser couldn’t start the rhythm preview.");
      }
    }
  };
  return (
    <section
      aria-label="Timing preview"
      className="space-y-2 rounded-lg border border-notator-border bg-notator-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-notator-text">
            {comparison
              ? `${comparison.matches.toLocaleString()} matching ${comparison.matches === 1 ? "attack" : "attacks"}`
              : preview.before.length === 1
                ? changes
                  ? "1 attack changed"
                  : "Attack unchanged"
                : `${changes.toLocaleString()} of ${preview.before.length.toLocaleString()} attacks changed`}
          </h3>
          <span className="text-[11px] text-notator-text-muted">
            Hear timing and accents at {Math.round(bpm)} BPM · {preview.ppq} PPQ
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
          {nextDiff != null && (
            <button
              type="button"
              className="notator-btn rounded"
              onClick={() => setPage(starts.indexOf(nextDiff))}
            >
              Next difference
            </button>
          )}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous rhythm window"
              className="notator-btn rounded"
              disabled={index === 0}
              onClick={() => setPage(index - 1)}
            >
              <ChevronLeft size={15} />
            </button>
            <span className="min-w-28 text-center">
              Ticks {start}–{start + length - 1}
            </span>
            <button
              type="button"
              aria-label="Next rhythm window"
              className="notator-btn rounded"
              disabled={index + 1 >= starts.length}
              onClick={() => setPage(index + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>
      {(["before", "after"] as const).map((side) => (
        <div
          key={side}
          className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2"
        >
          <button
            className="notator-btn flex items-center justify-center gap-1 whitespace-nowrap rounded"
            type="button"
            aria-pressed={playing === side}
            onClick={() => void listen(side)}
            disabled={!preview[side].length}
          >
            {playing === side ? <Square size={12} /> : <Play size={12} />}{" "}
            {savedTake
              ? side === "before"
                ? "Current"
                : savedTakeLabel
              : side === "before"
                ? "Before"
                : "After"}
          </button>
          <Lane
            hits={preview[side]}
            start={start}
            length={length}
            color={
              side === "before"
                ? "text-notator-text-muted"
                : "text-notator-cyan"
            }
          />
        </div>
      ))}
      {preview.lastTick && (
        <p role="alert" className="rounded border border-notator-amber/40 bg-notator-amber/10 p-2 text-xs text-notator-amber">
          This track touches the last usable file tick. Moving a release one tick
          further can write an end marker in Notator 3.21. The web editor reserves
          that value. Check the final notes and releases before applying.
        </p>
      )}
      {jump && (
        <p
          role="alert"
          className="rounded border border-notator-amber/40 bg-notator-amber/10 p-2 text-xs text-notator-amber"
        >
          This edit wraps {label(jump)} from tick {jump[4]} to {jump[5]} across
          the file boundary, as in Notator 3.21. It may fall outside the
          pattern. Cancel to keep the current timing or use Undo after applying.
        </p>
      )}
      <Changes
        key={preview.revision}
        items={preview.changes}
        show={(at) =>
          setPage(Math.max(0, starts.indexOf(Math.floor(at / length) * length)))
        }
      />
      {preview.adaptive && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-notator-text-muted">
          Choices by slot
          {preview.adaptive.chosen.map((n, i) =>
            n > 0 ? (
              <span key={i}>
                #{i + 1} · {n}
              </span>
            ) : null,
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="text-notator-red">
          {problem}
        </p>
      )}
    </section>
  );
}
