"use client";

import { useRef, useState } from "react";
import type { NewScoreSymbol } from "@/lib/son-parser/types";
import {
  emptyGrid,
  setFret,
  shapes,
  stringMark,
  stringName,
  strings,
} from "@/lib/score/guitar";
import { chordFields } from "@/lib/score/symbols";

export function GuitarFields({
  mark,
  update,
}: {
  mark: NewScoreSymbol;
  update: (patch: Partial<NewScoreSymbol>) => void;
}) {
  const grid = mark.fingering ?? emptyGrid;
  const [active, setActive] = useState(0);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const { root, above, below } = chordFields(mark.text ?? null, mark.value);
  const name = root + above + below;
  return (
    <div className="col-span-full mx-auto w-full max-w-56 space-y-2">
      <div
        className="grid grid-cols-2 gap-1"
        role="group"
        aria-label="Grid position"
      >
        {[-13, 17].map((y) => (
          <button
            key={y}
            type="button"
            aria-pressed={(mark.yOffset || -13) === y}
            className="notator-btn rounded px-1 py-1 text-[11px] aria-pressed:border-notator-accent aria-pressed:text-notator-accent"
            onClick={() => update({ yOffset: y })}
          >
            {y < 0 ? "Above staff" : "Below staff"}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <select
          aria-label="Use a guitar shape"
          className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-1 py-1 text-xs text-notator-text"
          value=""
          onChange={(e) => {
            const shape = shapes.find((s) => s.name === e.target.value);
            if (shape)
              update({
                value: shape.value,
                text: shape.name.length > 1 ? " |" + shape.name.slice(1) : "",
                fingering: shape.fingering.slice(),
              });
          }}
        >
          <option value="">Shapes…</option>
          {shapes.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="notator-btn rounded px-1.5 py-1 text-xs"
          onClick={() => update({ fingering: [...emptyGrid] })}
          disabled={grid.every((v) => !v)}
        >
          Clear
        </button>
      </div>
      <div className="flex items-center justify-between gap-1">
        <strong
          className="truncate text-sm font-semibold text-notator-text"
          title={name}
        >
          {name}
        </strong>
        <span
          aria-live="polite"
          className="shrink-0 font-mono tracking-wider text-notator-cyan"
        >
          {grid.map(stringMark).join(" ")}
        </span>
      </div>
      <div
        className="grid grid-cols-6 rounded border border-notator-border bg-notator-bg py-1 text-notator-text"
        role="group"
        aria-label="Guitar fingering, low E to high E"
      >
        {strings.map((s, i) => (
          <span
            key={s}
            className="text-center font-mono text-[11px] text-notator-text-muted"
          >
            {i === 5 ? "e" : s.slice(-1)}
          </span>
        ))}
        {Array.from({ length: 36 }, (_, index) => {
          const i = index % 6,
            f = Math.floor(index / 6);
          const selected = f !== 0 && grid[i] === f + 2;
          const label =
            strings[i] +
            (f
              ? ", fret " + f
              : ", " + stringName(grid[i]) + ". Cycle open, muted, blank");
          return (
            <button
              key={index}
              type="button"
              tabIndex={active === index ? 0 : -1}
              ref={(el) => {
                buttons.current[index] = el;
              }}
              aria-label={label}
              title={label}
              aria-pressed={f ? selected : undefined}
              className="relative flex aspect-square min-h-6 items-center justify-center rounded-sm text-sm hover:bg-notator-cyan/15 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-notator-accent"
              onFocus={() => setActive(index)}
              onClick={() => {
                setActive(index);
                update({ fingering: setFret(grid, i, f) });
              }}
              onKeyDown={(e) => {
                const move: Record<string, number> = {
                  ArrowLeft: i ? -1 : 0,
                  ArrowRight: i < 5 ? 1 : 0,
                  ArrowUp: f ? -6 : 0,
                  ArrowDown: f < 5 ? 6 : 0,
                  Home: -i,
                  End: 5 - i,
                };
                if (!(e.key in move)) return;
                e.preventDefault();
                e.stopPropagation();
                buttons.current[index + move[e.key]]?.focus();
              }}
            >
              {f ? (
                <>
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-1/2 border-l border-notator-text-muted"
                  />
                  <span
                    aria-hidden
                    className={
                      (i === 0 ? "left-1/2" : "left-0") +
                      " " +
                      (i === 5 ? "right-1/2" : "right-0") +
                      " absolute inset-y-0 border-b border-notator-border-bright " +
                      (f === 1 ? "border-t-2 border-t-notator-text" : "")
                    }
                  />
                  {selected && (
                    <span
                      aria-hidden
                      className="relative size-3.5 rounded-full bg-notator-cyan ring-1 ring-notator-bg"
                    />
                  )}
                </>
              ) : (
                <span
                  aria-hidden
                  className={
                    grid[i] === 1 || grid[i] === 2
                      ? "text-base font-bold text-notator-cyan"
                      : "text-notator-text-dim"
                  }
                >
                  {grid[i] > 2 ? "–" : stringMark(grid[i])}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="text-[10px] leading-snug text-notator-text-muted">
        Click above the nut to cycle open, muted or blank. Click a fret again to
        clear it.
      </p>
    </div>
  );
}
