"use client";

import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { triggerDownload } from "@/lib/notator/download";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SavedTake } from "@/lib/son-parser/types";
import { GroovePreview } from "./GroovePreview";

function TrackCard({ take, backup }: { take: SavedTake; backup?: boolean }) {
  return (
    <div
      className={`min-w-0 rounded-lg border p-3 ${
        backup
          ? "border-notator-cyan/40 bg-notator-cyan/5"
          : "border-notator-border bg-notator-surface"
      }`}
    >
      <p className={backup ? "text-notator-cyan" : "text-notator-text-muted"}>
        {backup ? "Undo slot" : "Current"}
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

export function SavedTakeDialog({
  doc,
  filename,
  tempo,
  onClose,
}: {
  doc: SonDocument;
  filename: string;
  tempo: number;
  onClose: () => void;
}) {
  const [take] = useState(() => doc.savedTake());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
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
  const position = take && `P${(take.slot >> 4) - 1} T${(take.slot & 15) + 1}`;
  function download() {
    if (!take || !position) return;
    setStatus("");
    try {
      const bytes = doc.savedTakeCopy(take.revision);
      triggerDownload(
        bytes,
        `${filename.replace(/\.(son|bon)$/i, "")}-undo-${position.replace(" ", "-")}.SON`,
      );
      setStatus("Downloaded a copy with the tracks swapped.");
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
      title="Compare Undo track"
      subtitle={position && `${position} · Saved in this .SON`}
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
          {take && (
            <button
              type="button"
              id="btn-saved-take-copy"
              className="notator-btn inline-flex items-center gap-2 rounded px-3 text-xs"
              onClick={download}
              disabled={!!error}
            >
              <Download aria-hidden size={15} />
              Download Undo copy
            </button>
          )}
        </>
      }
    >
      {take && preview ? (
        <div className="space-y-3 text-xs leading-relaxed text-notator-text">
          <p>
            Notator kept a second version of {position}. Undo and Redo swap
            these tracks, so either version could be newer.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <TrackCard take={take.current} />
            <TrackCard take={take.saved} backup />
          </div>
          {preview.before.length || preview.after.length ? (
            <>
              <GroovePreview preview={preview} bpm={tempo} savedTake />
              <p className="text-notator-text-muted">
                Matching attacks share the same tick, pitch, channel and
                velocity. Listen to timing and accents with local clicks. No
                MIDI goes to your devices.
              </p>
            </>
          ) : (
            <p>
              Neither track contains note attacks. The download includes the
              stored events.
            </p>
          )}
          <p>
            In the download, the Undo slot takes the place of {position} and the
            current track goes into Undo. Your open song stays unchanged.
          </p>
          {error && (
            <p role="alert" className="text-notator-amber">
              {error}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm">There is no alternate track in the Undo slot.</p>
      )}
    </NativeDialog>
  );
}
