"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { midiNoteName } from "@/lib/notator/format";
import { triggerDownload } from "@/lib/notator/download";
import type { TimingPreview, UserGrooveEntry } from "@/lib/son-parser/types";

const pageSize = 8;
const button =
  "notator-btn inline-flex min-h-9 items-center justify-center gap-1.5 rounded px-2 disabled:opacity-50";

export function DynamicInputs({
  preview,
  template,
  index,
  base,
  onDownload,
}: {
  preview: TimingPreview;
  template: UserGrooveEntry;
  index: number;
  base: string;
  onDownload: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const { velocityInputs, before } = preview;
  const total = velocityInputs?.length ?? 0;
  const counts = useMemo(() => {
    let unique = 0,
      different = 0,
      several = 0;
    velocityInputs?.forEach(([lo, hi], i) => {
      if (!lo) return;
      if (hi !== lo) several++;
      else {
        unique++;
        if (lo !== before[i][3]) different++;
      }
    });
    return { unique, different, several, none: total - unique - several };
  }, [velocityInputs, before, total]);
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    const ids: number[] = [];
    velocityInputs?.forEach(([lo, hi], i) => {
      const [tick, key, ch, v] = before[i];
      if (filter === "unique" && (!lo || lo !== hi)) return;
      if (filter === "different" && (!lo || lo !== hi || lo === v)) return;
      if (filter === "several" && lo === hi) return;
      if (filter === "none" && lo) return;
      if (
        query &&
        ![
          midiNoteName(key).toLowerCase(),
          String(tick),
          String(key),
          "ch" + (ch + 1),
        ].some((x) => x.includes(query))
      )
        return;
      ids.push(i);
    });
    return ids;
  }, [velocityInputs, before, filter, search]);
  if (!before.length) return null;
  if (!velocityInputs)
    return (
      <p className="text-xs text-notator-text-muted">
        Checking earlier velocities needs a separate template with a regular
        loop or no loop, and a track in time order.
      </p>
    );
  const { unique, different, several, none } = counts;
  const first =
    Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) *
    pageSize;
  const shown = matches.slice(first, first + pageSize);
  const { pattern, track, dynamic, range } = template;
  function report() {
    const rows = before.map(([tick, key, ch, v], i) => {
      const [lo, hi] = velocityInputs![i];
      return [
        tick,
        preview.ppq,
        key,
        ch + 1,
        v,
        lo || "",
        hi || "",
        !lo ? "impossible" : lo === hi ? "unique" : "several",
        index,
        pattern,
        track + 1,
        dynamic,
        range,
      ].join(",");
    });
    const header =
      "tick,ppq,key,channel,current_velocity,possible_low,possible_high,assuming_one_dynamic_pass,user,source_pattern,source_track,dynamic,range_ticks";
    triggerDownload(
      new Blob([[header, ...rows, ""].join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      base + ".csv",
    );
  }
  return (
    <details
      id="dynamic-inputs"
      className="rounded-lg border border-notator-border bg-notator-surface text-xs leading-relaxed text-notator-text"
    >
      <summary className="cursor-pointer px-3 py-2 font-semibold">
        Possible velocities before Dynamic
        <span className="block pt-1 font-normal tabular-nums text-notator-text-muted">
          {unique.toLocaleString()} unique · {several.toLocaleString()} with
          several inputs · {none.toLocaleString()} impossible
        </span>
      </summary>
      <div className="space-y-3 px-3 pb-3">
        <p>
          Assume one pass of User {index} at these ticks, with P{pattern} T
          {track + 1} as the template, Dynamic {dynamic} and range {range}. The
          song cannot confirm this history. Apply runs Dynamic forward again.
        </p>
        {!!none && (
          <p className="text-notator-amber">
            These settings cannot produce every current accent. Check the
            template, range and amount.
          </p>
        )}
        {!none && !!several && (
          <p>
            Some accents have more than one possible input. Look for an earlier
            take in Edit → Compare Undo track or Compare backup.
          </p>
        )}
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <select
            aria-label="Filter possible velocities"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
            className="h-9 min-w-0 rounded border border-notator-border bg-notator-bg px-2"
          >
            <option value="all">All attacks ({total})</option>
            <option value="unique">One input ({unique})</option>
            <option value="different">One, changed ({different})</option>
            <option value="several">Several inputs ({several})</option>
            <option value="none">Impossible ({none})</option>
          </select>
          <input
            type="search"
            aria-label="Find a note or tick"
            placeholder="Note, tick or channel (ch1)"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            className="h-9 min-w-0 rounded border border-notator-border bg-notator-bg px-2"
          />
        </div>
        {shown.length > 0 && (
          <table
            aria-label="Velocities for one Dynamic pass"
            className="w-full table-fixed text-right tabular-nums"
          >
            <thead className="text-notator-text-muted">
              <tr>
                <th scope="col" className="w-[27%] text-left">
                  Tick
                </th>
                <th scope="col" className="w-[17%]">
                  Note
                </th>
                <th scope="col" className="w-[12%]">
                  Ch
                </th>
                <th scope="col" className="w-[19%]">
                  Now
                </th>
                <th scope="col">Before</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => {
                const [tick, key, ch, v] = before[i],
                  [lo, hi] = velocityInputs[i];
                return (
                  <tr key={i} className="border-t border-notator-border">
                    <td className="py-1 text-left">{tick}</td>
                    <td>{midiNoteName(key)}</td>
                    <td>{ch + 1}</td>
                    <td>{v}</td>
                    <td
                      className={
                        !lo
                          ? "text-notator-amber"
                          : lo === hi && lo !== v
                            ? "font-semibold text-notator-cyan"
                            : ""
                      }
                    >
                      {!lo ? "None" : lo === hi ? lo : lo + "–" + hi}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="mr-auto tabular-nums text-notator-text-muted"
            role="status"
          >
            {matches.length
              ? `${first + 1}–${first + shown.length} of ${matches.length}`
              : "No matching attacks"}
          </span>
          {matches.length > pageSize && (
            <>
              <button
                type="button"
                className={button}
                aria-label="Previous velocities"
                disabled={first === 0}
                onClick={() => setPage(first / pageSize - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className={button}
                aria-label="Next velocities"
                disabled={first + pageSize >= matches.length}
                onClick={() => setPage(first / pageSize + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </div>
        {unique === total && !!different && (
          <p>
            The separate song changes {different}{" "}
            {different === 1 ? "velocity" : "velocities"}. We verify it by
            reapplying these settings. Your open song and Undo stay unchanged.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {unique === total && !!different && (
            <button
              type="button"
              className={button + " text-notator-cyan"}
              id="btn-dynamic-input-copy"
              onClick={onDownload}
            >
              <Download size={14} />
              Download possible input .SON
            </button>
          )}
          <button type="button" className={button} onClick={report}>
            <Download size={14} />
            All attacks (.csv)
          </button>
        </div>
      </div>
    </details>
  );
}
