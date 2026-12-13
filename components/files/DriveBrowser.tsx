"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CircleHelp,
  Download,
  Ellipsis,
  FileSearch,
  LayoutGrid,
  Link2,
  List,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import type { FileRecord, UserPublic } from "@/lib/auth/api";
import { fileDateValue, fileTimestamp } from "@/lib/archive/dates";
import { type FileSort, searchFiles } from "@/lib/archive/search";
import { useAnchoredPopup } from "@/components/ui/useAnchoredPopup";
import { FileIcon, diskLabel, formatSize, playerLink } from "./Catalog";

type View = "list" | "grid";
const viewKey = "notator.driveView";
const initialFilters = {
  category: "",
  hardware: "",
  instruments: "",
  disk: "",
  speed: "",
  status: "",
};
// A trip to the player shouldn't discard a private search. The active login
// owns this state in memory. No queries or file details go in storage or URLs.
type DriveSearch = {
  drive: string;
  folder: string;
  query: string;
  filters: typeof initialFilters;
  order?: FileSort;
};
const lastSearch = new WeakMap<UserPublic, DriveSearch>();
export function readDriveSearch(user: UserPublic, drive: string) {
  const last = lastSearch.get(user);
  return last?.drive === drive ? last : undefined;
}
export function clearDriveSearch(user: UserPublic) {
  lastSearch.delete(user);
}

const speed = (bpm: number) =>
  bpm < 80
    ? "Below 80 BPM"
    : bpm < 120
      ? "80–119 BPM"
      : bpm < 150
        ? "120–149 BPM"
        : "150+ BPM";
const statuses = {
  duplicate: "Has exact copies",
  edited: "Edited",
  sysex: "Contains SysEx",
  notepad: "Has notepad",
  damaged: "Needs recovery",
};
const categories = {
  Arrangement: "Arrangements",
  Patterns: "Patterns",
  Setup: "Setup",
  "Needs recovery": "Needs recovery",
};
const sortLabels = {
  relevance: "Best match",
  name: "Name",
  created: "Created",
  modified: "Modified",
  date: "Date added",
  size: "Size",
  disk: "Disk",
  bpm: "Tempo",
};
const examples = [
  ["track:bass", "Track name"],
  ["gear:hr16", "Hardware"],
  ["instrument:brass", "Instrument family"],
  ["bpm:80-110", "Tempo range"],
  ["disk:2", "Source disk"],
  ["modified:1987", "Year last modified"],
  ["is:sysex", "System exclusive data"],
  ["-is:damaged", "Exclude damaged files"],
];

type DateColumn = "created" | "modified" | "date";

function FileTime({ file, column }: { file: FileRecord; column: DateColumn }) {
  const stamp = fileTimestamp(file, column === "date" ? "added" : column);
  return (
    <div className="drive-date" data-recorded={!!stamp}>
      <span className="drive-date-label">{sortLabels[column]} </span>
      {stamp ? (
        <time dateTime={stamp.iso}>
          {stamp.date}
          {stamp.time && <span> {stamp.time}</span>}
        </time>
      ) : (
        <>
          <span aria-hidden>—</span>
          <span className="sr-only">Not recorded</span>
        </>
      )}
    </div>
  );
}

function SearchHelp({ insert }: { insert: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const { rootRef, panelRef } = useAnchoredPopup(
    open ? 1 : null,
    () => setOpen(false),
    "end",
  );
  return (
    <div ref={rootRef}>
      <button
        type="button"
        className="drive-icon"
        aria-expanded={open}
        aria-label="Search tips"
        title="Search tips"
        onClick={() => setOpen(!open)}
      >
        <CircleHelp size={17} />
      </button>
      {open && (
        <div
          ref={panelRef}
          popover="manual"
          className="notator-popup w-80 p-3 text-sm"
        >
          <h3 className="px-2 pt-1 font-semibold">Search tips</h3>
          <p className="px-2 pt-1 pb-2 text-xs leading-relaxed text-notator-text-muted">
            Combine terms with spaces. Use quotes for a phrase like “synth
            bass”. Select an example to add it to your search.
          </p>
          {examples.map(([query, label]) => (
            <button
              type="button"
              key={query}
              className="flex w-full flex-wrap items-center justify-between gap-x-2 rounded-md p-2 text-xs hover:bg-notator-surface-hover"
              onClick={() => {
                setOpen(false);
                insert(query);
              }}
            >
              <code className="text-notator-accent">{query}</code>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type BrowserProps = {
  drive: string;
  folder: string;
  files: FileRecord[];
  onDetails: (file: FileRecord) => void;
  onDownload: (file: FileRecord) => void;
  working: boolean;
};

export function DriveBrowser({
  drive,
  folder,
  files,
  onDetails,
  onDownload,
  working,
}: BrowserProps) {
  const [view, setView] = useState<View>(() => {
    try {
      if (localStorage.getItem(viewKey) === "grid") return "grid";
    } catch {}
    return "list";
  });
  const { user } = useAuth();
  const [previous] = useState(() => {
    const last = user && readDriveSearch(user, drive);
    return last?.folder === folder ? last : undefined;
  });
  const [query, setQuery] = useState(previous?.query ?? "");
  const [filters, setFilters] = useState(previous?.filters ?? initialFilters);
  const [expanded, setExpanded] = useState(false);
  const [order, setOrder] = useState<FileSort | undefined>(previous?.order);
  useEffect(() => {
    if (user) lastSearch.set(user, { drive, folder, query, filters, order });
  }, [user, drive, folder, query, filters, order]);
  const searchRef = useRef<HTMLInputElement>(null);
  const grid = view === "grid";
  const hasQuery = !!query.trim();
  const filterCount = Object.entries(filters).filter(
    ([key, value]) => key !== "category" && value,
  ).length;
  const filtering = !!(filterCount || hasQuery || filters.category);
  const reset = () => {
    setQuery("");
    setFilters(initialFilters);
    if (order?.by === "relevance") setOrder(undefined);
    searchRef.current?.focus();
  };
  const catalog = useMemo(
    () => files.flatMap((f) => (f.catalog ? [f.catalog] : [])),
    [files],
  );
  const dates = useMemo(() => {
    const columns: DateColumn[] = [];
    if (files.some((file) => fileDateValue(file, "created") != null))
      columns.push("created");
    if (files.some((file) => fileDateValue(file, "modified") != null))
      columns.push("modified");
    // Leave room for instruments on archived disks while still showing
    // Date added on ordinary drives or when explicitly sorted that way.
    if (
      !columns.length ||
      (columns.length < 2 && (!catalog.length || order?.by === "date"))
    )
      columns.push("date");
    return columns;
  }, [files, catalog, order?.by]);
  const options = useMemo(() => {
    function unique(values: string[]) {
      return [...new Set(values)].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      );
    }
    return [
      [
        "hardware",
        "Hardware",
        unique(catalog.flatMap((c) => c.hardware ?? [])),
      ],
      [
        "instruments",
        "Instruments",
        unique(catalog.flatMap((c) => c.instruments ?? [])),
      ],
      ["disk", "Disk", unique(catalog.map((c) => c.disk).filter(Boolean))],
      [
        "speed",
        "Tempo",
        [
          ...new Set(
            catalog
              .flatMap((c) => (c.bpm ? [c.bpm] : []))
              .sort((a, b) => a - b)
              .map(speed),
          ),
        ],
      ],
      [
        "status",
        "File status",
        Object.keys(statuses).filter(
          (key) => key === "edited" || catalog.length,
        ),
      ],
    ] as const;
  }, [catalog]);

  const sort: FileSort =
    order ??
    (hasQuery
      ? { by: "relevance", direction: "desc" }
      : { by: "name", direction: "asc" });
  const changeSort = (by: FileSort["by"]) =>
    setOrder({
      by,
      direction:
        sort.by === by
          ? sort.direction === "asc"
            ? "desc"
            : "asc"
          : by === "name" || by === "disk"
            ? "asc"
            : "desc",
    });
  const results = useMemo(() => {
    const scope = files.filter(
      ({ catalog: c }) =>
        (!filters.disk || c?.disk === filters.disk) &&
        (!filters.hardware || c?.hardware?.includes(filters.hardware)) &&
        (!filters.instruments ||
          c?.instruments?.includes(filters.instruments)) &&
        (!filters.speed || (c?.bpm && speed(c.bpm) === filters.speed)),
    );
    const base = filters.status
      ? searchFiles(scope, "is:" + filters.status)
      : scope;
    return searchFiles(base, query, { by: sort.by, direction: sort.direction });
  }, [files, filters, query, sort.by, sort.direction]);
  const matched = filters.category
    ? results.filter((f) => f.catalog?.category === filters.category)
    : results;
  const sortedHeading = (by: FileSort["by"]) => (
    <button
      type="button"
      onClick={() => changeSort(by)}
      className="inline-flex items-center gap-1 py-2.5 hover:text-notator-accent"
      aria-label={
        "Sort by " +
        sortLabels[by] +
        (sort.by === by
          ? ", currently " +
            (sort.direction === "asc" ? "ascending" : "descending")
          : "")
      }
    >
      {sortLabels[by]}
      {sort.by === by &&
        (sort.direction === "asc" ? (
          <ArrowUp size={13} />
        ) : (
          <ArrowDown size={13} />
        ))}
    </button>
  );
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.isComposing ||
        document.querySelector("dialog[open]")
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input,textarea,select,[popover]"))
      )
        return;
      if (
        (event.key === "/" && !event.ctrlKey && !event.metaKey) ||
        (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey))
      ) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <section aria-label="Drive files" className="drive-browser">
      <div className="drive-tools">
        <div className="drive-search">
          <Search size={18} className="shrink-0 text-notator-text-dim" />
          <input
            type="search"
            aria-label="Search files"
            aria-keyshortcuts="/ Meta+K Control+K"
            autoComplete="off"
            spellCheck={false}
            ref={searchRef}
            placeholder={catalog.length ? "Files, tracks or gear…" : "Search files…"}
            title={catalog.length ? "Search files, tracks or hardware" : "Search files"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim() && order?.by === "relevance")
                setOrder(undefined);
            }}
          />
          {query ? (
            <button
              type="button"
              className="drive-icon"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setOrder(order?.by === "relevance" ? undefined : order);
                searchRef.current?.focus();
              }}
            >
              <X size={17} />
            </button>
          ) : (
            <kbd className="hidden rounded border border-notator-border px-1.5 text-xs text-notator-text-dim sm:block">
              /
            </kbd>
          )}
          <SearchHelp
            insert={(value) => {
              setQuery((query.trim() + " " + value).trim());
              searchRef.current?.focus();
            }}
          />
        </div>
        <button
          type="button"
          aria-controls="drive-filters"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="drive-filter-btn"
        >
          <SlidersHorizontal size={16} /> Filters{" "}
          {filterCount > 0 && (
            <span className="font-mono text-xs">{filterCount}</span>
          )}
        </button>
        <div className="drive-sort">
          <select
            aria-label="Sort files by"
            value={sort.by}
            onChange={(e) => changeSort(e.target.value as FileSort["by"])}
          >
            {Object.entries(sortLabels).map(
              ([key, label]) =>
                (key !== "relevance" || hasQuery) &&
                ((key !== "created" && key !== "modified") ||
                  dates.includes(key)) &&
                (catalog.length || !["disk", "bpm"].includes(key)) && (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ),
            )}
          </select>
          <button
            type="button"
            aria-label={
              sort.direction === "asc" ? "Sort descending" : "Sort ascending"
            }
            title={
              sort.direction === "asc" ? "Sort descending" : "Sort ascending"
            }
            className="drive-icon"
            onClick={() => changeSort(sort.by)}
          >
            {sort.direction === "asc" ? (
              <ArrowUp size={16} />
            ) : (
              <ArrowDown size={16} />
            )}
          </button>
        </div>
        <div className="drive-views" role="group" aria-label="View">
          {(["list", "grid"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-label={key === "list" ? "List view" : "Grid view"}
              title={key === "list" ? "List view" : "Grid view"}
              aria-pressed={view === key}
              onClick={() => {
                setView(key);
                try {
                  localStorage.setItem(viewKey, key);
                } catch {
                  /* View still changes for this session. */
                }
              }}
            >
              {key === "list" ? <List size={19} /> : <LayoutGrid size={17} />}
            </button>
          ))}
        </div>
      </div>
      <div id="drive-filters" hidden={!expanded} className="drive-filters">
        {options.map(([key, label, values]) =>
          values.length ? (
            <label key={key}>
              {label}
              <select
                aria-label={label}
                value={filters[key]}
                onChange={(e) =>
                  setFilters({ ...filters, [key]: e.target.value })
                }
              >
                <option value="">All</option>
                {values.map((v) => (
                  <option key={v} value={v}>
                    {key === "disk"
                      ? diskLabel(v)
                      : key === "status"
                        ? statuses[v as keyof typeof statuses]
                        : v}
                  </option>
                ))}
              </select>
            </label>
          ) : null,
        )}
      </div>
      {!expanded && filterCount > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map(
            ([key, label]) =>
              filters[key] && (
                <button
                  key={key}
                  className="flex items-center gap-2 rounded-md bg-notator-accent/10 px-2 py-1 text-xs text-notator-accent"
                  aria-label={"Remove " + label + " filter"}
                  onClick={() => setFilters({ ...filters, [key]: "" })}
                >
                  {key === "disk"
                    ? diskLabel(filters.disk)
                    : key === "status"
                      ? statuses[filters.status as keyof typeof statuses]
                      : filters[key]}
                  <X size={14} />
                </button>
              ),
          )}
        </div>
      )}
      <div className="drive-categories">
        {!!catalog.length && (
          <div
            className="flex flex-wrap gap-1"
            role="group"
            aria-label="File category"
          >
            {[["", "All files"], ...Object.entries(categories)].map(
              ([key, label]) => {
                if (
                  key &&
                  filters.category !== key &&
                  !catalog.some((c) => c.category === key)
                )
                  return null;
                const count = key
                  ? results.filter((f) => f.catalog?.category === key).length
                  : results.length;
                return (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={filters.category === key}
                    onClick={() => setFilters({ ...filters, category: key })}
                  >
                    {label} <span>{count}</span>
                  </button>
                );
              },
            )}
          </div>
        )}
        <div className="ml-auto flex items-center gap-3 text-xs">
          <span
            className={
              catalog.length && !filtering ? "sr-only" : "text-notator-text-dim"
            }
            role="status"
          >
            {filtering ? matched.length + " of " : ""}
            {files.length} {files.length === 1 ? "file" : "files"}
          </span>
          {filtering && (
            <button
              type="button"
              className="font-medium text-notator-accent hover:underline"
              onClick={reset}
            >
              Clear all
            </button>
          )}
        </div>
      </div>
      {!matched.length ? (
        <div className="rounded-xl border border-dashed border-notator-border-bright py-14 text-center">
          <FileSearch className="mx-auto text-notator-text-dim" size={32} />
          <h2 className="mt-4 text-lg font-semibold">No matching files</h2>
          <p className="mt-1 text-sm text-notator-text-muted">
            Try a shorter name or remove a filter.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-4 text-sm font-medium text-notator-accent hover:underline"
          >
            Clear search and filters
          </button>
        </div>
      ) : (
        <div
          data-catalog={!!catalog.length}
          data-dates={dates.length}
          className={grid ? "drive-grid" : "drive-list"}
        >
          {!grid && (
            <div className="drive-columns drive-head">
              <div>{sortedHeading("name")}</div>
              {!!catalog.length && (
                <>
                  <span className="drive-gear">Hardware &amp; instruments</span>
                  <div className="drive-tempo">{sortedHeading("bpm")}</div>
                  <div className="drive-disk">{sortedHeading("disk")}</div>
                </>
              )}
              {dates.map((column) => (
                <div className="drive-date" key={column}>
                  {sortedHeading(column)}
                </div>
              ))}
              <div className="drive-size">{sortedHeading("size")}</div>
              <span className="sr-only">Actions</span>
            </div>
          )}
          {matched.map((file) => {
            const c = file.catalog;
            const gear = c?.hardware?.join(" · ");
            const instruments = c?.instruments?.join(" · ");
            const title = (
              <span className="truncate">
                {file.filename.replace(/\.son$/i, "")}
                <span className="font-normal text-notator-text-dim">
                  {file.filename.match(/\.son$/i)?.[0]}
                </span>
              </span>
            );
            return (
              <article
                key={file.id}
                id={"file-" + file.id}
                className={grid ? "drive-tile" : "drive-columns drive-row"}
              >
                <div className="drive-file">
                  <FileIcon cover={grid} catalog={c} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {c?.issue ? (
                        <button
                          type="button"
                          className="drive-title"
                          title={file.filename}
                          onClick={() => onDetails(file)}
                        >
                          {title}
                        </button>
                      ) : (
                        <Link
                          prefetch={false}
                          className="drive-title"
                          title={"Open " + file.filename + " in player"}
                          href={playerLink(file, drive !== user?.id)}
                        >
                          {title}
                        </Link>
                      )}
                      {!!file.is_shared && (
                        <span
                          title="File link active"
                          aria-label="File link active"
                          role="img"
                        >
                          <Link2 className="text-notator-green" size={16} />
                        </span>
                      )}
                    </div>
                    <div className="drive-meta">
                      <span className={c?.issue ? "text-notator-amber" : ""}>
                        {c?.category ??
                          (file.folder !== "/" ? file.folder : "Notator song")}
                      </span>
                      {file.revision > 1 && <span>Rev {file.revision}</span>}
                      {!!c?.copies?.length && <span>Exact copy</span>}
                      {!grid && c?.disk && (
                        <span className="md:hidden">{diskLabel(c.disk)}</span>
                      )}
                      {!grid && (
                        <span className="sm:hidden">
                          {formatSize(file.file_size)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {!!catalog.length && (
                  <>
                    <div
                      className="drive-gear"
                      title={[gear, instruments].filter(Boolean).join(" / ")}
                    >
                      <div className="truncate">
                        {gear || instruments || c?.issue || "—"}
                      </div>
                      {gear && instruments && (
                        <div className="truncate text-xs text-notator-text-dim">
                          {instruments}
                        </div>
                      )}
                    </div>
                    <div className="drive-tempo">
                      {c?.bpm ? c.bpm + " BPM" : "—"}
                      {c?.meter && <span>{c.meter}</span>}
                    </div>
                    {!grid && (
                      <div className="drive-disk">
                        {c?.disk ? diskLabel(c.disk) : "—"}
                      </div>
                    )}
                  </>
                )}
                {dates.map((column) => (
                  <FileTime key={column} file={file} column={column} />
                ))}
                <div className="drive-size">{formatSize(file.file_size)}</div>
                <div className="drive-actions">
                  <button
                    type="button"
                    className="drive-icon"
                    title="Download"
                    aria-label={"Download " + file.filename}
                    disabled={working}
                    onClick={() => onDownload(file)}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    type="button"
                    className="drive-icon"
                    title="Details and actions"
                    aria-label={"Details and actions for " + file.filename}
                    onClick={() => onDetails(file)}
                  >
                    <Ellipsis size={19} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
