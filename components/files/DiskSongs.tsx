"use client";
import { ArrowLeft, FileMusic, HardDrive, Search } from "lucide-react";
import type { DiskCatalog, DiskSong } from "@/lib/son-parser/wasm-adapter";
import { formatSize } from "./Catalog";

export interface OpenDisk {
  file: File;
  index: DiskCatalog;
  recovered: boolean;
}

const source = {
  song: "Song",
  backup: "Backup",
  lostChain: "Recovered chain",
  contiguous: "Recovered file",
  notesOnly: "Notes only",
} as const;

export function diskFilename(disk: string, item: DiskSong) {
  if (item.origin === "song" || item.origin === "backup")
    return item.name + ".SON";
  const stem =
    disk
      .replace(/\.st$/i, "")
      .replace(/[^a-z0-9_-]+/gi, "_")
      .slice(0, 48) || "Disk";
  return (
    stem +
    "-C" +
    item.cluster +
    (item.origin === "notesOnly" ? "-notes" : "") +
    ".SON"
  );
}

export function DiskSongs({
  disk,
  back,
  recover,
  onOpen,
  scanning,
}: {
  disk: OpenDisk;
  back: () => void;
  recover: () => void;
  onOpen: (file: File) => void;
  scanning: boolean;
}) {
  const { songs, unreadable, tablesDiffer } = disk.index;
  return (
    <section className="space-y-3" aria-label="Atari disk songs">
      <div className="flex items-center gap-2">
        <HardDrive size={20} className="shrink-0 text-notator-accent" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{disk.file.name}</h3>
          <p className="text-xs text-notator-text-muted">
            {songs.length} {songs.length === 1 ? "entry" : "entries"} · Opens
            locally on this device
          </p>
        </div>
        <button
          type="button"
          className="flex items-center gap-1 rounded-md border border-notator-border px-2 py-1.5 text-xs hover:border-notator-accent"
          onClick={back}
        >
          <ArrowLeft size={14} />
          Back
        </button>
      </div>
      {(tablesDiffer || unreadable > 0) && (
        <p className="rounded-md bg-notator-amber/10 p-2.5 text-xs text-notator-amber">
          {tablesDiffer ? "The two disk allocation tables disagree. " : ""}
          {unreadable > 0 && (
            <>
              {unreadable}{" "}
              {unreadable === 1 ? "song entry is" : "song entries are"}{" "}
              unreadable.
            </>
          )}
        </p>
      )}
      {songs.length > 0 ? (
        <ul className="max-h-[42dvh] divide-y divide-notator-border overflow-y-auto overscroll-contain rounded-lg border border-notator-border">
          {songs.map((item, i) => {
            const filename = diskFilename(disk.file.name, item);
            const named = item.origin === "song" || item.origin === "backup";
            return (
              <li key={item.cluster + "-" + i}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-notator-surface-hover focus-visible:outline-offset-[-2px]"
                  onClick={() =>
                    onOpen(
                      new File([item.bytes], filename, {
                        type: "application/octet-stream",
                      }),
                    )
                  }
                >
                  <FileMusic
                    size={20}
                    className={
                      "shrink-0 " +
                      (named ? "text-notator-cyan" : "text-notator-amber")
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {named
                        ? item.folder +
                          item.name +
                          (item.origin === "backup" ? ".BON" : ".SON")
                        : item.name}
                    </span>
                    <span className="block text-xs text-notator-text-muted">
                      {source[item.origin]} · {item.tracks} tracks ·{" "}
                      {item.notes.toLocaleString()} notes
                      {item.sysex ? " · SysEx" : ""}
                    </span>
                    {item.modified && (
                      <span className="block text-xs tabular-nums text-notator-text-dim">
                        {item.modified}
                      </span>
                    )}
                    {item.damagedTracks > 0 && (
                      <span className="block text-xs text-notator-amber">
                        {item.damagedTracks} damaged tracks
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-notator-text-dim">
                    {formatSize(item.size)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-3 text-center text-sm text-notator-text-dim">
          No readable {disk.recovered ? "songs" : "named songs"} found.
        </p>
      )}
      {disk.recovered ? (
        <p className="text-xs leading-relaxed text-notator-text-muted">
          Recovery results use cluster numbers because their original names are
          unknown. They may include older versions. Notes-only copies contain
          surviving pairs of notes in a fresh song. Open them in Pattern mode.
        </p>
      ) : (
        <div className="space-y-1.5 border-t border-notator-border pt-3">
          <button
            type="button"
            disabled={scanning}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-notator-accent hover:underline"
            onClick={recover}
          >
            <Search size={15} />
            Search for lost songs
          </button>
          <p className="text-xs text-notator-text-muted">
            Scan unused clusters for older or deleted songs. The disk image
            stays on your device and is never modified.
          </p>
        </div>
      )}
    </section>
  );
}
