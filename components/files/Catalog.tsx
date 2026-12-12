import type { Catalog } from "@/lib/archive/catalog";
import type { FileRecord } from "@/lib/auth/api";

export const emptyFilters = {
  category: "",
  hardware: "",
  instruments: "",
  disk: "",
  speed: "",
  copies: "",
};
type Filters = typeof emptyFilters;
const diskLabel = (s: string) => s.replace(/^disk_0*/, "Disk ");
function speed(bpm: number) {
  return bpm < 80
    ? "Below 80 BPM"
    : bpm < 120
      ? "80–119 BPM"
      : bpm < 150
        ? "120–149 BPM"
        : "150+ BPM";
}
export function matchesFile(file: FileRecord, query: string, f: Filters) {
  const c = file.catalog;
  if (f.category && f.category !== c?.category) return false;
  if (f.disk && f.disk !== c?.disk) return false;
  if (f.hardware && !c?.hardware?.includes(f.hardware)) return false;
  if (f.instruments && !c?.instruments?.includes(f.instruments)) return false;
  if (f.speed && (!c?.bpm || speed(c.bpm) !== f.speed)) return false;
  if (f.copies && !c?.copies?.length) return false;
  const parts = [
    file.filename,
    c?.category,
    c?.disk,
    c?.disk && diskLabel(c.disk),
    c?.bpm,
    c?.meter,
    c?.diskDate,
    c?.hardware,
    c?.instruments,
    c?.sections,
    c?.tracks,
    c?.sysex ? "sysex" : "",
    c?.notepad ? "notepad" : "",
  ]
    .flat()
    .join(" ")
    .toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => parts.includes(word));
}

export function ArchiveFilters({
  files,
  matched,
  filters,
  setFilters,
  reset,
}: {
  files: FileRecord[];
  matched: number;
  filters: Filters;
  setFilters: (f: Filters) => void;
  reset: () => void;
}) {
  const catalog = files.flatMap((f) => (f.catalog ? [f.catalog] : []));
  if (!catalog.length) return null;
  const options = [
    ["hardware", "All hardware", catalog.flatMap((c) => c.hardware ?? [])],
    [
      "instruments",
      "All instruments",
      catalog.flatMap((c) => c.instruments ?? []),
    ],
    ["disk", "All disks", catalog.map((c) => c.disk)],
    [
      "speed",
      "All tempos",
      catalog.flatMap((c) => (c.bpm ? [speed(c.bpm)] : [])),
    ],
  ] as const;
  const counts = new Map<string, number>();
  for (const c of catalog)
    counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
  const copies = catalog.filter((c) => c.copies?.length).length;
  return (
    <section
      aria-label="Archive filters"
      className="mb-4 space-y-3 rounded-lg border border-notator-border bg-notator-panel p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">Floppy archive</h2>
        <span role="status" className="font-mono text-xs text-notator-cyan">
          {matched} of {files.length} files
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {["", ...counts.keys()].map((k) => (
          <button
            key={k}
            aria-pressed={filters.category === k}
            className="rounded px-3 py-1.5 text-sm text-notator-text-muted hover:text-white aria-pressed:bg-notator-surface-active aria-pressed:text-notator-cyan"
            onClick={() => setFilters({ ...filters, category: k })}
          >
            {k || "All"} · {k ? counts.get(k) : files.length}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {options.map(([key, title, values]) => (
          <select
            key={key}
            value={filters[key]}
            aria-label={title}
            className="max-w-full min-w-0 rounded border border-notator-border-bright bg-notator-bg p-2 text-sm"
            onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
          >
            <option value="">{title}</option>
            {[...new Set(values)]
              .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
              .map((v) => (
                <option key={v} value={v}>
                  {key === "disk" ? diskLabel(v) : v}
                </option>
              ))}
          </select>
        ))}
        {copies > 0 && (
          <label className="flex items-center gap-2 px-1 text-sm">
            <input
              type="checkbox"
              checked={!!filters.copies}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  copies: e.target.checked ? "yes" : "",
                })
              }
            />
            Has exact copies
          </label>
        )}
        <button
          className="ml-auto rounded px-2 py-1 text-sm text-notator-accent hover:underline"
          onClick={reset}
        >
          Clear filters
        </button>
      </div>
    </section>
  );
}
export function CatalogDetail({ c }: { c: Catalog }) {
  return (
    <div className="mt-1.5 space-y-1 text-xs leading-relaxed text-notator-text-muted">
      <p className="flex flex-wrap gap-x-3 font-mono">
        <span className="text-notator-cyan">{diskLabel(c.disk)}</span>
        <span>{c.category}</span>
        {!!c.bpm && <span>{c.bpm} BPM</span>}
        {!!c.meter && <span>{c.meter}</span>}
        {!!c.bars && <span>{c.bars} bars</span>}
        {!!c.copies?.length && (
          <span className="text-notator-amber">Exact copy</span>
        )}
      </p>
      {c.issue ? (
        <p className="text-notator-amber">
          {c.issue}. Original preserved.
          {c.alternate
            ? " Same filename on " + diskLabel(c.alternate) + "."
            : ""}
        </p>
      ) : (
        <>
          {!!c.hardware?.length && (
            <p className="text-notator-green">{c.hardware.join(" · ")}</p>
          )}
          {!!c.instruments?.length && <p>{c.instruments.join(" · ")}</p>}
          <details>
            <summary className="cursor-pointer text-notator-accent">
              Original file details
            </summary>
            <div className="mt-1 space-y-1 border-l border-notator-border pl-3">
              <p>
                {c.notes?.toLocaleString()} notes · {c.channels} channels ·{" "}
                {c.patternCount} patterns
              </p>
              <p>
                {c.programs} program changes · {c.sysex} SysEx messages
                {c.notepad ? " · Notepad" : ""}
              </p>
              {!!c.sections?.length && (
                <p>Sections · {c.sections.join(", ")}</p>
              )}
              {!!c.tracks?.length && <p>Tracks · {c.tracks.join(", ")}</p>}
              {c.diskDate && <p>Disk timestamp · {c.diskDate}</p>}
              {c.copies?.map((copy) => (
                <p key={copy}>Identical original · {copy}</p>
              ))}
              <p>
                Instrument families are estimates from the original setup and
                track names.
              </p>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
