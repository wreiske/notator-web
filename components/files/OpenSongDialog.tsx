"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, CloudUpload, FolderOpen, Search } from "lucide-react";
import { LoginModal } from "@/components/auth/LoginModal";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { fileTimestamp } from "@/lib/archive/dates";
import { searchFiles } from "@/lib/archive/search";
import { useAuth } from "@/lib/auth/AuthContext";
import { listFiles, type FileRecord } from "@/lib/auth/api";
import { diskLabel, FileIcon, formatSize } from "./Catalog";
import { DriveSwitcher } from "./DriveSwitcher";
import { DiskSongs, type OpenDisk } from "./DiskSongs";
import { scanAtariDisk } from "@/lib/son-parser/wasm-adapter";

export type SongChoice =
  | { kind: "library"; file: FileRecord }
  | { kind: "device"; file: File; upload: boolean };

type Choose = (choice: SongChoice) => void;

function LibraryResults({
  drive,
  query,
  onChoose,
}: {
  drive: string;
  query: string;
  onChoose: Choose;
}) {
  const [files, setFiles] = useState<FileRecord[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    listFiles(null, drive).then(
      ({ files }) => {
        if (active) setFiles(files);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [drive, attempt]);

  const matches = useMemo(
    () => searchFiles(files ?? [], query),
    [files, query],
  );
  const duplicates = useMemo(() => {
    const seen = new Set<string>();
    const names = new Set<string>();
    for (const file of files ?? []) {
      const name = file.filename.toLowerCase();
      if (seen.has(name)) names.add(name);
      seen.add(name);
    }
    return names;
  }, [files]);
  if (failed)
    return (
      <p role="alert" className="py-4 text-center text-notator-amber">
        Couldn’t load this drive.{" "}
        <button
          type="button"
          className="underline"
          onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (!matches.length)
    return (
      <p
        role="status"
        className="px-3 py-7 text-center text-notator-text-muted"
      >
        {!files
          ? "Loading songs…"
          : !files.length
            ? "This drive has no songs yet."
            : "No songs match your search."}
      </p>
    );

  return (
    <ul
      key={query}
      aria-label="Songs"
      className="max-h-[min(38dvh,340px)] divide-y divide-notator-border overflow-y-auto overscroll-contain rounded-lg border border-notator-border bg-notator-bg"
    >
      {matches.map((file) => {
        const c = file.catalog;
        const modified = fileTimestamp(file, "modified");
        const added = fileTimestamp(file, "added");
        const stamp = modified ?? added;
        // Separate identical uploads that have the same original timestamp.
        const showAdded =
          modified &&
          !c?.disk &&
          added &&
          duplicates.has(file.filename.toLowerCase());
        const summary = [
          c?.disk
            ? diskLabel(c.disk)
            : file.folder !== "/"
              ? file.folder
              : null,
          c?.issue ? "Needs recovery" : c?.bpm && c.bpm + " BPM",
          file.revision > 1 && "Rev " + file.revision,
          showAdded
            ? "Added " + added.date + " " + added.time
            : formatSize(file.file_size),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={file.id}>
            <button
              type="button"
              disabled={!!c?.issue}
              onClick={() => onChoose({ kind: "library", file })}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left enabled:hover:bg-notator-surface-hover focus-visible:-outline-offset-2 disabled:opacity-60"
            >
              <FileIcon catalog={c} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {file.filename}
                </span>
                <span className="block truncate text-xs text-notator-text-muted">
                  {summary}
                </span>
                {stamp && (
                  <span className="block text-xs text-notator-text-muted min-[460px]:hidden">
                    {modified ? "Modified" : "Added"} {stamp.date} {stamp.time}
                  </span>
                )}
              </span>
              {stamp && (
                <span className="hidden text-right text-xs tabular-nums text-notator-text-muted min-[460px]:block">
                  <span className="block">
                    {modified ? "Modified" : "Added"} {stamp.date}
                  </span>
                  {stamp.time}
                </span>
              )}
              {!c?.issue && (
                <ChevronRight
                  size={16}
                  className="shrink-0 text-notator-text-dim"
                />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function OpenSongDialog({
  initialDrive,
  busy,
  error,
  onClose,
  onChoose,
}: {
  initialDrive?: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onChoose: Choose;
}) {
  const { user, isLoading } = useAuth();
  const [drive, setDrive] = useState(initialDrive ?? user?.id ?? "");
  const [query, setQuery] = useState("");
  const [upload, setUpload] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [invalid, setInvalid] = useState("");
  const [login, setLogin] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [disk, setDisk] = useState<OpenDisk | null>(null);
  const [scanning, setScanning] = useState(false);
  async function readDisk(file: File, recover = false) {
    setInvalid("");
    if (file.size > 4 * 1024 * 1024) {
      setInvalid("Choose an uncompressed .ST floppy image up to 4 MB.");
      return;
    }
    setScanning(true);
    try {
      const index = await scanAtariDisk(await file.arrayBuffer(), recover);
      setDisk({ file, index, recovered: recover });
    } catch (error) {
      setInvalid(
        error instanceof Error ? error.message : "Could not read this disk.",
      );
    } finally {
      setScanning(false);
    }
  }

  function chooseFiles(files: FileList | null) {
    if (!files?.length || busy || scanning) return;
    if (files.length !== 1 || !/\.(son|bon|st)$/i.test(files[0].name)) {
      setInvalid("Choose one .SON song, .BON backup or .ST disk.");
      return;
    }
    const file = files[0];
    if (/\.st$/i.test(file.name)) {
      setUpload(false);
      void readDisk(file);
      return;
    }
    if (upload && files[0].size > 20 * 1024 * 1024) {
      setInvalid(
        "Uploads are limited to 20 MB per song. You can still open the file locally.",
      );
      return;
    }
    setInvalid("");
    const song = /\.bon$/i.test(file.name)
      ? new File([file], file.name.slice(0, -4) + ".SON", {
          type: "application/octet-stream",
          lastModified: file.lastModified,
        })
      : file;
    onChoose({ kind: "device", file: song, upload: !!user && upload });
  }

  return (
    <NativeDialog
      open
      id="open-song"
      title="Open a song"
      onClose={() => {
        if (!busy) onClose();
      }}
      widthClass="w-[620px]"
      bodyClassName="p-4 sm:p-5"
    >
      <fieldset
        disabled={busy || scanning}
        aria-busy={busy || scanning}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
            setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          chooseFiles(e.dataTransfer.files);
        }}
        className="min-w-0 space-y-4 font-sans text-sm"
      >
        {disk ? (
          <DiskSongs
            disk={disk}
            back={() => {
              setInvalid("");
              setDisk(null);
            }}
            recover={() => void readDisk(disk.file, true)}
            onOpen={(file) => onChoose({ kind: "device", file, upload: false })}
            scanning={scanning}
          />
        ) : (
          <div>
            <input
              ref={input}
              type="file"
              hidden
              accept=".son,.SON,.bon,.BON,.st,.ST"
              onChange={(e) => {
                chooseFiles(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => input.current?.click()}
              className={
                "flex w-full flex-wrap items-center justify-center gap-3 rounded-xl border border-dashed px-3 py-5 text-left transition-colors [&>*]:pointer-events-none " +
                (dragging
                  ? "border-notator-accent bg-notator-accent/10"
                  : "border-notator-border-bright bg-notator-bg hover:border-notator-accent hover:bg-notator-surface-hover")
              }
            >
              {upload ? (
                <CloudUpload size={26} className="text-notator-accent" />
              ) : (
                <FolderOpen size={26} className="text-notator-accent" />
              )}
              <span className="min-w-0 flex-1 basis-44">
                <span className="block font-semibold">
                  {dragging
                    ? "Drop to " + (upload ? "upload and open" : "open")
                    : "Drop a .SON, .BON or .ST file here"}
                </span>
                <span className="text-xs text-notator-text-muted">
                  {upload
                    ? "Upload songs to My drive · Disk images open locally"
                    : "Open locally on this device"}
                </span>
              </span>
              <span className="rounded-md bg-notator-highlight px-3 py-2 text-sm font-semibold text-white">
                Choose file
              </span>
            </button>
            {user && (
              <label className="mt-2.5 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={upload}
                  onChange={(e) => setUpload(e.target.checked)}
                />
                Upload a private copy to My drive
              </label>
            )}
          </div>
        )}
        {scanning ? (
          <p role="status" className="text-notator-accent">
            Reading disk…
          </p>
        ) : busy ? (
          <p role="status" className="text-notator-accent">
            Opening song…
          </p>
        ) : (
          (invalid || error) && (
            <p role="alert" className="text-notator-red">
              {invalid || error}
            </p>
          )
        )}
        {disk ? null : user ? (
          <section className="space-y-3 border-t border-notator-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Library</h3>
              <DriveSwitcher
                ownerId={drive}
                onChange={setDrive}
                allowSharing={false}
              />
            </div>
            <label className="relative block">
              <Search
                size={16}
                className="pointer-events-none absolute top-3 left-3 text-notator-text-dim"
              />
              <input
                type="search"
                data-dialog-focus=""
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search library"
                placeholder="Song, track or disk…"
                title="Search songs, tracks, instruments or disks"
                className="h-10 w-full rounded-lg border border-notator-border-bright bg-notator-bg pr-3 pl-9 text-base placeholder:text-notator-text-dim sm:text-sm"
              />
            </label>
            <LibraryResults
              key={drive}
              drive={drive || user.id}
              query={query}
              onChoose={(choice) => {
                setInvalid("");
                onChoose(choice);
              }}
            />
          </section>
        ) : isLoading ? (
          <p role="status">Loading library…</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-notator-border pt-4">
            <div>
              <h3 className="font-semibold">Library</h3>
              <p className="text-xs text-notator-text-muted">
                Sign in for your songs and shared drives.
              </p>
            </div>
            <button
              type="button"
              className="rounded-md border border-notator-border-bright px-4 py-2 font-semibold hover:border-notator-accent"
              onClick={() => setLogin(true)}
            >
              Sign in
            </button>
          </div>
        )}
      </fieldset>
      {login && <LoginModal isOpen onClose={() => setLogin(false)} />}
    </NativeDialog>
  );
}
