"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { triggerDownload } from "@/lib/notator/download";
import { midiNoteName } from "@/lib/notator/format";
import { quantizeNames } from "@/lib/notator/timing";
import type { TimingAttack, TimingMemory } from "@/lib/son-parser/types";

const pageSize = 8;
const button =
  "notator-btn inline-flex min-h-9 items-center justify-center gap-1 rounded px-2 disabled:opacity-50";

// Merge only consecutive positions. A chord near the wrap can have
// candidates at both ends of the file, with none between them.
export function tickRanges(ticks: number[]) {
  const ranges = [];
  for (let i = 0; i < ticks.length; i++) {
    const lo = ticks[i];
    while (ticks[i + 1] === ticks[i] + 1) i++;
    ranges.push(lo === ticks[i] ? String(lo) : lo + " to " + ticks[i]);
  }
  return ranges.join(", ") || "None";
}

export function AttackTicks({
  before,
  ticks,
  ppq,
  grid,
  mode,
  filename,
}: {
  before: TimingAttack[];
  ticks: NonNullable<TimingMemory["attackTicks"]>;
  ppq: number;
  grid: number;
  mode: number;
  filename: string;
}) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { ids, single, multiple, outside, none } = useMemo(() => {
    const query = search.trim().toLowerCase();
    const ids: number[] = [];
    let single = 0,
      multiple = 0,
      outside = 0,
      none = 0;
    ticks.forEach(({ off, candidates }, i) => {
      const n = candidates.length;
      const missed = n > 0 && !candidates.includes(off);
      if (!n) none++;
      else if (n === 1) single++;
      else multiple++;
      if (missed) outside++;
      if (
        (filter === "one" && n !== 1) ||
        (filter === "many" && n < 2) ||
        (filter === "none" && n) ||
        (filter === "miss" && !missed)
      )
        return;
      const [at, key, channel] = before[i];
      if (
        query &&
        ![
          midiNoteName(key).toLowerCase(),
          "ch" + (channel + 1),
          String(at),
          String(off),
          ...candidates.map(String),
        ].includes(query)
      )
        return;
      ids.push(i);
    });
    return { ids, single, multiple, outside, none };
  }, [ticks, before, filter, search]);
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(ids.length / pageSize) - 1),
  );
  const start = current * pageSize;
  const rows = ids.slice(start, start + pageSize);

  function report() {
    const header = [
      "saved_tick",
      "ppq",
      "key",
      "channel",
      "velocity",
      "grid",
      "mode",
      "off_tick",
      "count",
      "off_is_possible",
      ...Array.from({ length: 8 }, (_, i) => "input_" + (i + 1)),
    ];
    const data = before.map(([at, key, ch, v], i) => {
      const { off, candidates } = ticks[i];
      return [
        at,
        ppq,
        key,
        ch + 1,
        v,
        quantizeNames[grid],
        mode,
        off,
        candidates.length,
        candidates.includes(off) ? 1 : 0,
        ...Array.from({ length: 8 }, (_, j) => candidates[j] ?? ""),
      ].join(",");
    });
    triggerDownload(
      new Blob([[header.join(","), ...data, ""].join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      filename + ".csv",
    );
  }

  return (
    <details
      id="attack-ticks"
      className="min-w-0 rounded-md border border-notator-border bg-notator-bg"
    >
      <summary className="cursor-pointer px-2 py-2 font-semibold">
        Possible attack ticks before Quantize
        <span className="block font-normal text-notator-text-muted">
          {single} with one answer · {multiple} with several · {none} with none
        </span>
      </summary>
      <div className="space-y-2 px-2 pb-2">
        <p>
          Assume one independent {quantizeNames[grid]} grid pass with no earlier
          offsets. Each row checks one attack in file ticks ({ppq} per beat).
          Releases and the order of a chord can narrow the possibilities.
        </p>
        {!!none && (
          <p className="text-notator-amber">
            This grid alone can’t explain every attack. Check for a different
            mode or a later edit.
          </p>
        )}
        {!!outside && (
          <p className="text-notator-text-muted">
            Off rounds back in steps of eight ticks. The highlighted Off values
            fall outside the possible inputs.
          </p>
        )}
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          <select
            className="h-9 min-w-0 rounded border border-notator-border bg-notator-surface px-2"
            value={filter}
            aria-label="Filter possible attack ticks"
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All attacks ({ticks.length})</option>
            <option value="miss">Off outside range ({outside})</option>
            <option value="one">One tick ({single})</option>
            <option value="many">Several ticks ({multiple})</option>
            <option value="none">No input ({none})</option>
          </select>
          <input
            type="search"
            aria-label="Find an attack by note, tick or channel"
            placeholder="C4, tick or ch1"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
            className="h-9 min-w-0 rounded border border-notator-border bg-notator-surface px-2"
          />
        </div>
        {!rows.length ? (
          <p role="status">No attacks match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table
              aria-label="Possible earlier attacks"
              className="w-full text-right tabular-nums"
            >
              <thead className="text-notator-text-muted">
                <tr>
                  <th scope="col" className="text-left">
                    Note
                  </th>
                  <th scope="col">Saved</th>
                  <th scope="col" className="px-1">
                    Off
                  </th>
                  <th scope="col">Possible</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const [at, key, ch] = before[i];
                  const { off, candidates } = ticks[i];
                  const miss = !!candidates.length && !candidates.includes(off);
                  return (
                    <tr key={i} className="border-t border-notator-border">
                      <td className="py-1 text-left">
                        {midiNoteName(key)}{" "}
                        <span className="text-[10px] text-notator-text-muted">
                          ch{ch + 1}
                        </span>
                      </td>
                      <td>{at}</td>
                      <td
                        className={
                          miss
                            ? "px-1 font-semibold text-notator-amber"
                            : "px-1"
                        }
                      >
                        {off}
                        {miss && (
                          <span className="sr-only"> outside range</span>
                        )}
                      </td>
                      <td>{tickRanges(candidates)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {!!rows.length && (
            <span role="status" className="mr-auto tabular-nums">
              {start + 1}–{start + rows.length} of {ids.length}
            </span>
          )}
          {ids.length > pageSize && (
            <>
              <button
                type="button"
                className={button}
                disabled={!current}
                aria-label="Previous attack ticks"
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className={button}
                disabled={start + rows.length >= ids.length}
                aria-label="Next attack ticks"
                onClick={() => setPage(current + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </>
          )}
          <button type="button" className={button} onClick={report}>
            <Download size={14} /> All ticks CSV
          </button>
        </div>
      </div>
    </details>
  );
}
