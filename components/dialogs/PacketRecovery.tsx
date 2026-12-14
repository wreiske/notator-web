"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { triggerDownload } from "@/lib/notator/download";
import { openTransferCapture } from "@/lib/midi/transfer-bytes";
import type { PacketRecoveryReport } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

type Review = {
  report: PacketRecoveryReport;
  data?: Uint8Array;
  name?: string;
};

export function PacketRecovery({
  doc,
  pattern,
  track,
}: {
  doc: SonDocument;
  pattern: number;
  track: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const capture = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [review, setReview] = useState<Review>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  // Parent remounts on each track reload. Drop late reads even if the same
  // pattern is open in the next song.
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [doc],
  );

  async function check(file?: File, kind: "capture" | "backup" = "backup") {
    const id = ++request.current;
    setReview(undefined);
    setError("");
    setStatus("");
    try {
      if (
        file &&
        kind === "backup" &&
        (!/\.(son|bon)$/i.test(file.name) ||
          !file.size ||
          file.size > 20 * 1024 * 1024)
      )
        throw new Error("Choose a nonempty .SON or .BON file up to 20 MB.");
      if (file)
        setStatus(kind === "capture" ? "Reading capture…" : "Reading backup…");
      const data =
        file &&
        (kind === "capture"
          ? await openTransferCapture(file, true)
          : new Uint8Array(await file.arrayBuffer()));
      if (id !== request.current) return;
      const report = doc.packetRecovery(pattern, track, data, kind);
      setReview({ report, data, name: file?.name });
      setStatus("");
    } catch (e) {
      if (id !== request.current) return;
      setStatus("");
      setError(
        e instanceof Error ? e.message : "Could not read these records.",
      );
    }
  }

  function download() {
    if (!review) return;
    try {
      const bytes = doc.packetRecoveryCopy(
        pattern,
        track,
        review.report.revision,
        review.data,
        review.report.source === "capture" ? "capture" : "backup",
      );
      const prefix =
        review.report.source === "checksum" ? "possible" : "restored";
      triggerDownload(bytes, `${prefix}-lengths-P${pattern}-T${track + 1}.SON`);
      setStatus("Saved a separate copy. The open song is unchanged.");
    } catch (e) {
      setReview(undefined);
      setStatus("");
      setError(e instanceof Error ? e.message : "Check the blocks again.");
    }
  }

  const report = review?.report;
  const guessed = report?.source === "checksum";
  return (
    <section
      aria-label="SysEx block recovery"
      className="space-y-2 border-b border-notator-border px-2.5 pb-3 text-xs leading-relaxed text-notator-text"
    >
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="notator-btn rounded px-2.5 py-1.5"
          onClick={() => check()}
        >
          Check block lengths
        </button>
        <button
          type="button"
          className="notator-btn rounded px-2.5 py-1.5"
          onClick={() => input.current?.click()}
        >
          Compare local backup…
        </button>
        <button
          type="button"
          className="notator-btn rounded px-2.5 py-1.5"
          onClick={() => capture.current?.click()}
        >
          Match MIDI capture…
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept=".son,.SON,.bon,.BON"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void check(file);
          }}
        />
        <input
          ref={capture}
          hidden
          type="file"
          accept=".syx,.SYX,.bin,.BIN,.txt,.TXT"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void check(file, "capture");
          }}
        />
      </div>
      <p className="text-notator-text-muted">
        Check Undo and device checksums, compare a .SON or .BON backup, or match
        the whole track to a .SYX, .BIN or Hatari MIDI log up to 4 MiB. No
        uploads or MIDI sends.
      </p>
      {error && (
        <p role="alert" className="text-notator-amber">
          {error}
        </p>
      )}
      {report && (
        <div className="space-y-2 rounded border border-notator-border bg-notator-surface p-2.5">
          <p role="status" className="break-words font-semibold">
            {guessed
              ? "Device checksum"
              : report.source === "capture"
                ? `Capture matches · ${review.name}`
                : report.source === "undo"
                  ? "Undo matches"
                  : `Backup matches · ${review.name}`}
            {" · "}
            {report.invalid} damaged {report.invalid === 1 ? "block" : "blocks"}
          </p>
          {guessed ? (
            <p>
              The check tries all damaged lengths together in each complete GS,
              U-20/U-220, MT-32 or Kawai K1 message. It checks each patch in a
              K1 bank. Zero padding can leave several possible answers.
            </p>
          ) : report.source === "capture" ? (
            <p>
              All {review.data?.length.toLocaleString()} SysEx bytes fit in
              order. Only count bits can change. A capture can’t verify waits,
              unused bytes or marker flags.
            </p>
          ) : (
            <p>
              All event records match apart from the affected count bits. Only
              those bits will change in the copy.
            </p>
          )}
          <ul className="max-h-36 overflow-y-auto rounded bg-notator-bg px-2 py-1 tabular-nums">
            {report.examples.map(({ eventIndex, block, stored, choices }) => (
              <li key={eventIndex + "-" + block} className="py-0.5">
                Event #{eventIndex} · block {block} · stored {stored} →{" "}
                <span
                  className={
                    choices.length === 1
                      ? "text-notator-cyan"
                      : "text-notator-amber"
                  }
                >
                  {!choices.length
                    ? "no match"
                    : choices.join(" / ") +
                      (choices.length === 1 && choices[0] === 1
                        ? " byte"
                        : " bytes")}
                </span>
              </li>
            ))}
          </ul>
          {report.examples.length < report.invalid && (
            <p>Showing the first {report.examples.length} blocks.</p>
          )}
          {report.ambiguous + report.unmatched > 0 ? (
            <p className="text-notator-amber">
              {report.ambiguous} with multiple lengths · {report.unmatched}{" "}
              without a match.{" "}
              {guessed
                ? "Try a matching capture or backup."
                : "Compare a backup to make a copy."}
            </p>
          ) : (
            <>
              <p className="text-notator-amber">
                {guessed &&
                  "One length fits each block. A checksum cannot prove the original contents. "}
                Verify the copy with MIDI output off before sending any data.
              </p>
              <button
                type="button"
                onClick={download}
                className="notator-btn rounded border-notator-accent px-2.5 py-1.5 text-notator-accent"
              >
                {guessed ? "Download possible .SON" : "Download restored .SON"}
              </button>
            </>
          )}
        </div>
      )}
      {status && (
        <p role="status" className="text-notator-cyan">
          {status}
        </p>
      )}
    </section>
  );
}
