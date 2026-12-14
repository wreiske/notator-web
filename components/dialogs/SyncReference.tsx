"use client";

import { memo, useState } from "react";
import type { RefTrackData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

export function TimecodeInput({
  doc,
  code,
  label,
  value,
  setValue,
}: {
  doc: SonDocument;
  code: number;
  label: string;
  value: number;
  setValue: (sf: number) => void;
}) {
  const [entry, setEntry] = useState<string | null>(null);
  const text = value >= 0 ? doc.formatTimecode(code, value, true) : "";
  return (
    <input
      type="text"
      spellCheck={false}
      value={entry ?? text}
      aria-label={label}
      aria-invalid={value < 0}
      title="Hours, minutes, seconds, frames and subframes. You can also enter a subframe count."
      placeholder="00:00:00:00.00"
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setEntry(e.target.value);
        setValue(doc.parseTimecode(code, e.target.value));
      }}
      onBlur={() => {
        if (value >= 0) setEntry(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className="min-w-0 w-full rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[11px] font-mono text-notator-text tabular-nums aria-invalid:border-notator-red"
    />
  );
}

/** C:3d312 is a lookup between points. A running MTC/LTC window can
 * still use the last point as its end. Keep the snap local to this tool. */
export function ReferenceLookup({
  doc,
  reference,
  code,
  currentTick,
  step,
}: {
  doc: SonDocument;
  reference: RefTrackData | null;
  code: number;
  currentTick: number;
  step: number;
}) {
  const points = reference?.events;
  const first = points?.[0]?.smpteSubframes;
  const last = points?.at(-1)?.smpteSubframes;
  const [tick, setTick] = useState(() =>
    String(Math.round(currentTick / step) * step),
  );
  const [time, setTime] = useState(first ?? 0);
  const [snap, setSnap] = useState(false);
  const [result, setResult] = useState("");
  const [entry, setEntry] = useState(0);
  const action =
    "notator-btn min-h-9 flex-1 whitespace-nowrap rounded border-notator-border bg-notator-bg px-2 py-1 text-xs disabled:opacity-50";
  function findTime() {
    const t = Number(tick);
    if (
      !tick.trim() ||
      !Number.isSafeInteger(t / step) ||
      t < -7680 * step ||
      t > (0xffffe - 7680) * step
    )
      return setResult(
        step === 1
          ? "Enter a whole tick in the song."
          : "Enter a whole or half tick in the song.",
      );
    const sf = doc.tickToSmpte(t);
    if (sf < 0) return setResult("That tick is outside the reference.");
    setTime(sf);
    // Clear a partial or invalid previously typed timecode.
    setEntry((n) => n + 1);
    setResult(`Tick ${t} → ${doc.formatTimecode(code, sf, true)} (${sf} sf)`);
  }
  function findTick() {
    if (time < 0) return setResult("Check the timecode format.");
    const sf = snap ? Math.floor((time + 20) / 80) * 80 : time;
    const t = doc.referenceTick(time, snap);
    if (t == null) {
      return setResult(
        last != null && sf >= last
          ? "Choose a time before the last reference point. It closes the final interval."
          : "No song position fits this time. Check the reference and its offset.",
      );
    }
    setTick(String(t));
    const before = first != null && sf < first;
    setResult(
      `${doc.formatTimecode(code, sf, true)} (${sf} sf) → Tick ${t}${before ? " · Lead-in at the first tempo" : ""}`,
    );
  }
  return (
    <section
      aria-label="Tick and timecode lookup"
      className="min-w-0 space-y-2 rounded border border-notator-border/70 bg-notator-surface/40 p-2 text-xs"
    >
      <h3 className="font-semibold text-notator-text">Tick ↔ SMPTE lookup</h3>
      {first == null ? (
        <p className="text-notator-text-muted">
          Create or load a reference to look up positions.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              aria-label="Tick to find"
              type="number"
              step={step}
              min={-7680 * step}
              max={(0xffffe - 7680) * step}
              value={tick}
              onChange={(e) => {
                setTick(e.target.value);
                setResult("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  findTime();
                }
              }}
              className="min-h-9 min-w-0 flex-1 basis-36 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-sm tabular-nums"
            />
            <button type="button" onClick={findTime} className={action}>
              Tick → SMPTE
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="min-w-0 flex-1 basis-36 [&_input]:min-h-9 [&_input]:text-xs">
              <TimecodeInput
                key={entry}
                doc={doc}
                code={code}
                label="Timecode to find"
                value={time}
                setValue={(v) => {
                  setTime(v);
                  setResult("");
                }}
              />
            </div>
            <button
              type="button"
              onClick={findTick}
              disabled={(points?.length ?? 0) < 2}
              className={action}
            >
              SMPTE → Tick
            </button>
          </div>
          {(points?.length ?? 0) < 2 ? (
            <p className="text-notator-text-muted">
              SMPTE → Tick needs two reference points.
            </p>
          ) : (
            <label className="flex min-h-8 cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 accent-notator-cyan"
                checked={snap}
                onChange={(e) => {
                  setSnap(e.target.checked);
                  setResult("");
                }}
              />
              <span>
                Snap timecode like 3.21
                <span className="block text-[11px] text-notator-text-muted">
                  For SMPTE → Tick, subframes 60–79 advance to the next frame.
                  Earlier values use the current frame.
                </span>
              </span>
            </label>
          )}
          <div
            role="status"
            className="min-h-[2lh] font-semibold text-notator-cyan tabular-nums"
          >
            {result}
          </div>
        </>
      )}
    </section>
  );
}

const size = 32;
export const ReferenceGrid = memo(function ReferenceGrid({
  doc,
  reference,
  scale,
  onSeek,
  canSeek,
}: {
  doc: SonDocument;
  reference: RefTrackData;
  scale: number;
  onSeek: (tick: number) => void;
  canSeek: boolean;
}) {
  const [requested, select] = useState(0);
  const count = reference.events.length;
  const pages = Math.ceil(count / size);
  const page = Math.min(requested, pages - 1);
  const start = page * size;
  return (
    <section aria-label="Reference points" className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <strong className="mr-auto">Reference points</strong>
        <span className="tabular-nums text-notator-text-dim">
          {start + 1}–{Math.min(count, start + size)} of {count}
        </span>
        <button
          type="button"
          className="notator-btn px-2 py-1"
          disabled={page === 0}
          onClick={() => select(page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="notator-btn px-2 py-1"
          disabled={page === pages - 1}
          onClick={() => select(page + 1)}
        >
          Next
        </button>
      </div>
      <div
        key={page}
        className="max-h-48 overflow-auto rounded border border-notator-border bg-notator-bg"
      >
        <table className="w-full whitespace-nowrap text-left text-[11px] tabular-nums">
          <thead className="sticky top-0 bg-notator-surface text-[10px] text-notator-text-dim">
            <tr>
              {["#", "Song tick", "BPM", "SMPTE", "Locate"].map((h) => (
                <th key={h} className="px-2 py-1">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {reference.events.slice(start, start + size).map((e, i) => {
              const tick = (e.tick - 7680) / scale;
              return (
                <tr
                  key={start + i}
                  className="border-t border-notator-border/40 hover:bg-notator-surface"
                >
                  <td className="px-2 py-1 text-notator-text-dim">
                    {start + i + 1}
                  </td>
                  <td className="px-2 py-1">{tick}</td>
                  <td className="px-2 py-1 text-notator-cyan">
                    {(e.tempo10000 / 10000).toFixed(4)}
                  </td>
                  <td className="px-2 py-1 font-mono">
                    {e.smpteSubframes == null
                      ? "—"
                      : doc.formatTimecode(
                          reference.header.fpsCode,
                          e.smpteSubframes,
                          true,
                        )}
                  </td>
                  <td className="px-2 py-1">
                    <button
                      type="button"
                      aria-label={"Locate song tick " + tick}
                      className="notator-btn px-2"
                      disabled={!canSeek || tick < 0}
                      onClick={() => onSeek(tick)}
                    >
                      Go
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
});
