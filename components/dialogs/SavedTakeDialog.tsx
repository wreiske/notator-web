"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, FileMusic } from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { triggerDownload } from "@/lib/notator/download";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SavedTake, SavedTakeComparison } from "@/lib/son-parser/types";
import { TakeReplay } from "./TakeReplay";
import { GroovePreview } from "./GroovePreview";

function TrackCard({ take, backup }: { take: SavedTake; backup?: string }) {
  return (
    <div
      className={`min-w-0 rounded-lg border p-3 ${
        backup
          ? "border-notator-cyan/40 bg-notator-cyan/5"
          : "border-notator-border bg-notator-surface"
      }`}
    >
      <p className={backup ? "text-notator-cyan" : "text-notator-text-muted"}>
        {backup ?? "Current"}
        {take.muted && " · Muted"}
      </p>
      <h3 className="mb-2 break-words text-sm font-semibold">
        {take.name || (take.events ? "Untitled" : "Empty track")}
      </h3>
      <dl className="space-y-1 text-notator-text-muted">
        {[
          ["Attacks", take.attacks.length],
          ["Events", take.events],
          ["Offsets", take.offsets],
        ].map(([name, value]) => (
          <div key={name} className="flex flex-wrap justify-between gap-1">
            <dt>{name}</dt>
            <dd className="tabular-nums text-notator-text">
              {value.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const timingInfo = {
  available:
    "Both tracks contain the same events. A timing copy uses their order, positions, saved offsets and grid settings from the other take. It keeps the current name, routing and Undo slot.",
  offsetsOnly:
    "The positions are identical. Only the stored timing offsets differ. A timing copy takes those offsets and grid settings from the other take.",
  same: "Every event, position and timing offset is identical. There is no timing to recover.",
  differentEvents:
    "The event data differs. A timing copy needs the same events, including releases, velocities, channels and extensions.",
  unavailable:
    "Timing recovery needs two complete tracks with events in time order.",
};

export function SavedTakeDialog({
  doc,
  filename,
  tempo,
  backupTarget,
  onClose,
}: {
  doc: SonDocument;
  filename: string;
  tempo: number;
  backupTarget?: { pattern: number; track: number };
  onClose: () => void;
}) {
  const [take, setTake] = useState<SavedTakeComparison | undefined>(() =>
    backupTarget ? undefined : doc.savedTake(),
  );
  const [backup, setBackup] = useState<{ data: Uint8Array; name: string }>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  // An old file read must never access a closed WASM document.
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [doc],
  );
  const preview = useMemo(
    () =>
      take && {
        revision: take.revision,
        ppq: take.ppq,
        before: take.current.attacks,
        after: take.saved.attacks,
        changes: [],
      },
    [take],
  );
  const position = backupTarget
    ? `P${backupTarget.pattern} T${backupTarget.track + 1}`
    : take && `P${(take.slot >> 4) - 1} T${(take.slot & 15) + 1}`;
  const other = backupTarget ? "Backup" : "Undo slot";

  async function choose(files: FileList) {
    if (!backupTarget || !files.length) return;
    const id = ++request.current;
    const file = files[0];
    setTake(undefined);
    setBackup(undefined);
    setError("");
    setStatus("");
    if (
      files.length !== 1 ||
      !/\.(son|bon)$/i.test(file.name) ||
      file.size > 20 * 1024 * 1024
    ) {
      setError("Choose one .SON or .BON file up to 20 MB.");
      return;
    }
    setStatus("Comparing…");
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      if (request.current !== id) return;
      const result = doc.compareBackup(
        backupTarget.pattern,
        backupTarget.track,
        data,
      );
      setBackup({ data, name: file.name });
      setTake(result);
      setStatus("");
    } catch (err) {
      if (request.current !== id) return;
      setStatus("");
      setError(
        err instanceof Error ? err.message : "Could not read the backup.",
      );
    }
  }

  function download(kind: "undo" | "timing" | "dynamics") {
    if (!take || !position) return;
    setStatus("");
    try {
      let bytes: Uint8Array;
      if (backupTarget) {
        if (!backup || kind === "undo") return;
        const copy =
          kind === "dynamics" ? doc.backupDynamicsCopy : doc.backupTimingCopy;
        bytes = copy(
          backupTarget.pattern,
          backupTarget.track,
          backup.data,
          take.revision,
        );
      } else {
        bytes =
          kind === "dynamics"
            ? doc.savedDynamicsCopy(take.revision)
            : kind === "timing"
              ? doc.savedTimingCopy(take.revision)
              : doc.savedTakeCopy(take.revision);
      }
      triggerDownload(
        bytes,
        `${filename.replace(/\.(son|bon)$/i, "")}-${kind}-${position.replace(" ", "-")}.SON`,
      );
      setStatus(
        kind === "dynamics"
          ? "Downloaded a copy with timing and velocities."
          : kind === "timing"
            ? "Downloaded a timing copy."
            : "Downloaded a copy with the tracks swapped.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to download this take.",
      );
    }
  }

  return (
    <NativeDialog
      id="saved-take-dialog"
      open
      onClose={onClose}
      title={backupTarget ? "Compare backup" : "Compare Undo track"}
      subtitle={
        position &&
        `${position} · ${backupTarget ? "Same track in another song" : "Saved in this .SON"}`
      }
      widthClass="w-[652px]"
      footer={
        <>
          <span role="status" className="mr-auto text-xs text-notator-cyan">
            {status}
          </span>
          <button
            className="notator-btn rounded px-3 text-xs"
            type="button"
            onClick={onClose}
          >
            Close
          </button>
          {take && !backupTarget && (
            <button
              type="button"
              id="btn-saved-take-copy"
              className="notator-btn inline-flex items-center gap-2 rounded px-3 text-xs"
              onClick={() => download("undo")}
              disabled={!!error}
            >
              <Download aria-hidden size={15} />
              Download Undo copy
            </button>
          )}
          {(take?.timing === "available" || take?.timing === "offsetsOnly") && (
            <button
              type="button"
              id="btn-timing-take-copy"
              className="notator-btn inline-flex items-center gap-2 rounded px-3 text-xs text-notator-cyan"
              onClick={() => download("timing")}
              disabled={!!error}
            >
              <Download aria-hidden size={15} />
              Download timing copy
            </button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-xs leading-relaxed text-notator-text">
        {backupTarget ? (
          <>
            <p>
              Compare {position} with the same pattern and track in a backup at
              the same resolution. Your file stays on this device.
            </p>
            <input
              ref={fileInput}
              type="file"
              accept=".son,.SON,.bon,.BON"
              hidden
              aria-label="Local track backup"
              onChange={(e) => {
                if (e.target.files) void choose(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              data-dialog-focus
              className="flex w-full flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-notator-border-bright bg-notator-surface px-3 py-4 text-notator-cyan hover:border-notator-cyan"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void choose(e.dataTransfer.files);
              }}
            >
              <FileMusic size={16} aria-hidden />
              {backup ? "Change backup" : "Choose or drop a .SON backup"}
              {backup && (
                <span className="min-w-0 break-all text-notator-text">
                  {backup.name}
                </span>
              )}
            </button>
          </>
        ) : take ? (
          <p>
            Notator kept a second version of {position}. Undo and Redo swap
            these tracks, so either version could be newer.
          </p>
        ) : (
          <p className="text-sm">
            There is no alternate track in the Undo slot.
          </p>
        )}
        {take && preview && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <TrackCard take={take.current} />
              <TrackCard take={take.saved} backup={other} />
            </div>
            {preview.before.length || preview.after.length ? (
              <>
                <GroovePreview
                  key={take.revision}
                  preview={preview}
                  bpm={tempo}
                  savedTake
                  savedTakeLabel={other}
                />
                <p className="text-notator-text-muted">
                  Matching attacks share the same tick, pitch, channel and
                  velocity. Listen to timing and accents with local clicks. No
                  MIDI goes to your devices.
                </p>
              </>
            ) : (
              <p>Neither track contains note attacks.</p>
            )}
            {take.velocityChanges ? (
              <section
                aria-label="Timing and dynamics"
                className="space-y-2 rounded-lg border border-notator-cyan/40 bg-notator-cyan/5 p-3"
              >
                <p className="font-semibold text-notator-text">
                  At least {take.velocityChanges.toLocaleString("en-US")} of{" "}
                  {take.saved.attacks.length.toLocaleString("en-US")} note
                  velocities differ
                </p>
                <p>
                  The pitches, channels and releases match. Repeated notes can
                  make individual changes hard to identify. This copy uses the{" "}
                  {backupTarget ? "backup’s" : "Undo slot’s"} velocities, event
                  order, timing and grid settings. It keeps your current track
                  name, routing and Undo slot.
                </p>
                <button
                  type="button"
                  id="btn-dynamics-take-copy"
                  className="notator-btn inline-flex min-h-10 max-w-full items-center gap-2 whitespace-normal rounded px-3 text-xs text-notator-cyan"
                  onClick={() => download("dynamics")}
                  disabled={!!error}
                >
                  <Download aria-hidden size={15} />
                  Download timing and dynamics
                </button>
              </section>
            ) : (
              <p role="status">{timingInfo[take.timing]}</p>
            )}
            {take.replay && (
              <TakeReplay
                key={take.revision}
                replay={take.replay}
                other={other}
              />
            )}
            <p>
              {!backupTarget &&
                `An Undo copy swaps the entire track at ${position} with the Undo slot. `}
              Your open song stays unchanged.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-notator-amber">
            {error}
          </p>
        )}
      </div>
    </NativeDialog>
  );
}
