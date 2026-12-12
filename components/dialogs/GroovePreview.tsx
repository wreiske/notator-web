"use client";

import { ChevronLeft, ChevronRight, Play, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  rhythmGuide,
  timingChanges,
  timingWindows,
} from "@/lib/notator/timing";
import type { TimingAttack, TimingPreview } from "@/lib/son-parser/types";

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

export function GroovePreview({
  preview,
  bpm,
}: {
  preview: TimingPreview;
  bpm: number;
}) {
  const { length, starts } = useMemo(() => timingWindows(preview), [preview]);
  const changes = useMemo(() => timingChanges(preview), [preview]);
  const [page, setPage] = useState(0);
  const index = Math.min(page, starts.length - 1);
  const start = starts[index];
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
            {changes.toLocaleString()} of{" "}
            {preview.before.length.toLocaleString()} attacks changed
          </h3>
          <span className="text-[11px] text-notator-text-muted">
            Hear timing and accents at {Math.round(bpm)} BPM · {preview.ppq} PPQ
          </span>
        </div>
        <div className="flex items-center gap-1 text-xs tabular-nums">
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
      {(["before", "after"] as const).map((side) => (
        <div
          key={side}
          className="grid grid-cols-[92px_1fr] items-center gap-2"
        >
          <button
            className="notator-btn flex items-center justify-center gap-1.5 rounded"
            type="button"
            aria-pressed={playing === side}
            onClick={() => void listen(side)}
            disabled={!preview[side].length}
          >
            {playing === side ? <Square size={12} /> : <Play size={12} />}{" "}
            {side === "before" ? "Before" : "After"}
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
