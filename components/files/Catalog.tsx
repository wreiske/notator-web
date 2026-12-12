import type { Catalog } from "@/lib/archive/catalog";
import { fileTimestamp, type FileDate } from "@/lib/archive/dates";
import type { FileRecord } from "@/lib/auth/api";
import {
  FileMusic,
  FileWarning,
  ListMusic,
  Piano,
  SlidersHorizontal,
} from "lucide-react";

export const playerLink = (file: FileRecord, shared: boolean) =>
  "/player?file=" +
  encodeURIComponent(file.id) +
  (shared ? "&drive=" + encodeURIComponent(file.user_id) : "");

export const diskLabel = (s: string) => s.replace(/^disk_0*/, "Disk ");
export const formatSize = (n: number | null) =>
  !n
    ? "0 MB"
    : n < 1024
      ? n + " B"
      : n < 1024 * 1024
        ? Math.ceil(n / 1024) + " KB"
        : Number((n / (1024 * 1024)).toFixed(2)) + " MB";

const styles = {
  Arrangement: { Icon: ListMusic, color: "text-notator-accent" },
  Patterns: { Icon: Piano, color: "text-notator-violet" },
  Setup: { Icon: SlidersHorizontal, color: "text-notator-green" },
  "Needs recovery": { Icon: FileWarning, color: "text-notator-amber" },
  Song: { Icon: FileMusic, color: "text-notator-cyan" },
};

export function FileIcon({
  catalog,
  cover,
}: {
  catalog?: Catalog;
  cover?: boolean;
}) {
  const { Icon, color } = styles[catalog?.category ?? "Song"] ?? styles.Song;
  if (!cover)
    return (
      <span
        aria-hidden
        className={
          "flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-current/10 " +
          color
        }
      >
        <Icon size={21} strokeWidth={1.7} />
      </span>
    );
  // A 3½-inch disk label, color coded by the type of file.
  return (
    <div className={"drive-cover " + color} aria-hidden>
      <svg viewBox="0 0 100 100" width="84" height="84" fill="currentColor">
        <path
          d="M8 3H80L97 20V92Q97 97 92 97H8Q3 97 3 92V8Q3 3 8 3Z"
          fillRule="evenodd"
        />
        <path
          d="M22 3h52v27q0 4-4 4H26q-4 0-4-4Z"
          fill="var(--color-notator-text)"
          opacity=".35"
        />
        <path d="M30 3h44v27q0 4-4 4H34q-4 0-4-4Z" fill="#dce5f5" />
        <path d="M58 7h10v21H58z" fill="#2d3c56" />
        <path d="M17 97V48q0-4 4-4h58q4 0 4 4v49z" fill="#f6f9ff" />
        <path
          d="M17 85h66v6H17zM7 86h6v6H7zM87 86h6v6h-6z"
          fill="#283850"
          opacity=".7"
        />
        <path d="M23 55H77M23 64H77M23 73H77" stroke="#b5c6df" />
        <path
          d="M26 65h8m3-8h12m-5 15h9m3-7h13"
          stroke="#304b82"
          strokeWidth="4"
        />
      </svg>
      {catalog?.disk && (
        <span className="absolute top-3 left-4 font-mono text-xs font-medium">
          {diskLabel(catalog.disk)}
        </span>
      )}
    </div>
  );
}

function details(c: Catalog) {
  return [
    ["Original disk", diskLabel(c.disk)],
    [
      "Tempo & meter",
      [c.bpm && c.bpm + " BPM", c.meter, c.bars && c.bars + " bars"]
        .filter(Boolean)
        .join(" · "),
    ],
    ["Hardware", c.hardware?.join(" · ")],
    ["Instruments¹", c.instruments?.join(" · ")],
    ["Sections", c.sections?.join(", ")],
    ["Tracks", c.tracks?.join(", ")],
    [
      "Sequence",
      [
        c.notes != null && c.notes.toLocaleString() + " notes",
        c.channels != null && c.channels + " channels",
        c.patternCount != null && c.patternCount + " patterns",
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    [
      "Setup",
      [
        c.programs != null && c.programs + " program changes",
        c.sysex != null && c.sysex + " SysEx messages",
        c.notepad && "Notepad",
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    ["Identical originals", c.copies?.join(", ")],
  ];
}

export function CatalogDetail({ file }: { file: FileRecord }) {
  const c = file.catalog;
  function dateText(field: FileDate) {
    const stamp = fileTimestamp(file, field);
    return stamp
      ? [stamp.date, stamp.time].filter(Boolean).join(" · ")
      : "Not recorded";
  }
  const rows = [
    ["File", formatSize(file.file_size) + " · Revision " + file.revision],
    [c ? "Created on disk" : "File created", dateText("created")],
    [c ? "Modified on disk" : "File modified", dateText("modified")],
    ["Date added", dateText("added")],
    ["Folder", file.folder === "/" ? null : file.folder],
    ...(c ? details(c) : []),
  ];
  return (
    <div className="space-y-4 font-sans text-sm">
      <div className="flex items-center gap-3">
        <FileIcon catalog={c} />
        <div>
          <h2 className="text-lg font-semibold wrap-anywhere">
            {file.filename}
          </h2>
          <p className="text-sm text-notator-text-dim">
            {c?.category ?? "Notator song"}
          </p>
        </div>
      </div>
      {c?.issue && (
        <p className="rounded-lg bg-notator-amber/10 p-3 text-notator-amber">
          {c.issue}. Original preserved.
          {c.alternate
            ? " Same filename on " + diskLabel(c.alternate) + "."
            : ""}
        </p>
      )}
      {c && file.revision > 1 && (
        <p className="text-notator-text-muted">
          Catalog information describes the original version.
        </p>
      )}
      <dl className="divide-y divide-notator-border border-y border-notator-border">
        {rows.map(([key, value]) =>
          value ? (
            <div
              key={key}
              className="grid gap-1 py-2.5 sm:grid-cols-[8rem_1fr] sm:gap-2"
            >
              <dt className="text-notator-text-dim">{key}</dt>
              <dd className="min-w-0 wrap-anywhere">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {!!c?.instruments?.length && (
        <p className="text-xs text-notator-text-dim">
          ¹ Instrument families are estimated from the original setup and track
          names.
        </p>
      )}
    </div>
  );
}
