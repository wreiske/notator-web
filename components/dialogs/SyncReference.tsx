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
