"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  labels,
  publishSong,
  updateSong,
  siteLink,
  downloadUserFile,
  type SongPublic,
} from "@/lib/auth/api";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { useAuth } from "@/lib/auth/AuthContext";

interface PublishModalProps {
  isOpen: boolean;
  onClose: () => void;
  songBuffer?: ArrayBuffer | null;
  songFileName: string;
  fileId?: string;
  existing?: SongPublic;
  onPublished?: (songId: string) => void;
}

const field =
  "mt-1.5 w-full rounded-md border border-notator-border-bright bg-notator-bg px-3 py-2 text-sm font-normal text-notator-text placeholder:text-notator-text-dim focus:border-notator-accent";
const secondary =
  "rounded-md border border-notator-border-bright bg-notator-panel px-4 py-2 font-sans text-sm hover:border-notator-accent";
const primary =
  "rounded-md bg-notator-green px-5 py-2 font-sans text-sm font-semibold text-notator-bg-deep hover:brightness-110 disabled:opacity-50";
const split = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];

function PublishModalBody({
  onClose,
  songBuffer,
  songFileName,
  fileId,
  existing,
  onPublished,
}: Omit<PublishModalProps, "isOpen">) {
  const { user } = useAuth();
  const [title, setTitle] = useState(
    existing?.title ?? songFileName.replace(/\.son$/i, "").slice(0, 100),
  );
  const [description, setDescription] = useState(existing?.description ?? "");
  const [year, setYear] = useState(existing?.year ?? "");
  const [tags, setTags] = useState(labels(existing?.tags).join(", "));
  const [hardware, setHardware] = useState(
    labels(existing?.hardware).join(", "),
  );
  const [detected, setDetected] = useState<string[]>([]);
  const [isPublic, setPublic] = useState(
    existing ? !!existing.is_public : true,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SongPublic | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    async function detect() {
      if (existing) return;
      const buffer = fileId
        ? (await downloadUserFile(fileId)).buffer
        : songBuffer;
      if (!buffer || !active) return;
      const [{ parseSongData }, { analyzeDeviceSetup }] = await Promise.all([
        import("@/lib/son-parser/wasm-adapter"),
        import("@/lib/midi/device-setup"),
      ]);
      const song = await parseSongData(buffer);
      if (active)
        setDetected(
          [
            ...new Set(
              analyzeDeviceSetup(song).devices.map((d) => d.displayName),
            ),
          ].slice(0, 20),
        );
    }
    // Hardware suggestions are optional. Unrecognized files remain editable.
    void detect().catch(() => {});
    return () => {
      active = false;
    };
  }, [fileId, songBuffer, existing]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const instruments = split(hardware);
    const tagList = split(tags);
    if (instruments.length > 20 || instruments.some((v) => v.length > 60))
      return setError("Enter up to 20 devices, each 60 characters or fewer.");
    if (tagList.length > 10 || tagList.some((v) => v.length > 30))
      return setError("Enter up to 10 tags, each 30 characters or fewer.");
    setSaving(true);
    setError("");
    try {
      const data = {
        title: title.trim(),
        description: description.trim(),
        year: year.trim(),
        tags: tagList,
        hardware: instruments,
        isPublic,
      };
      const source =
        fileId ??
        (songBuffer
          ? new File(
              [songBuffer],
              /\.son$/i.test(songFileName)
                ? songFileName
                : songFileName + ".SON",
              { type: "application/octet-stream" },
            )
          : null);
      if (!existing && !source) throw new Error("Open a song first.");
      const result = existing
        ? await updateSong(existing.id, data)
        : await publishSong(source!, data);
      setSaved(result.song);
      onPublished?.(result.song.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to save this song.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (saved) {
    const link = siteLink("/community?song=" + encodeURIComponent(saved.id));
    return (
      <NativeDialog
        open
        onClose={onClose}
        title={saved.is_public ? "Song published" : "Private song saved"}
        widthClass="w-[490px]"
        bodyClassName="p-5"
        id="published-dialog"
        footer={
          <>
            <Link
              className="mr-auto text-sm text-notator-cyan"
              href="/files?tab=songs"
              onNavigate={onClose}
            >
              Manage songs
            </Link>
            <button className={primary} onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <p className="wrap-anywhere font-sans text-base font-semibold">
          {saved.title}
        </p>
        {saved.is_public ? (
          <>
            <p className="my-3 font-sans text-sm text-notator-text-muted">
              Anyone can now play and download this song.
            </p>
            <div className="flex gap-2">
              <input
                aria-label="Public song link"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
                className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-2 text-xs"
              />
              <button
                className={secondary}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } catch {
                    setError("Select the link to copy it manually.");
                  }
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <p className="mt-2 font-sans text-sm text-notator-text-muted">
            Only you can access this song in My Files. Separate file links
            remain active until revoked.
          </p>
        )}
      </NativeDialog>
    );
  }

  const selected = split(hardware);
  return (
    <NativeDialog
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={existing ? "Edit song" : "Share a song"}
      subtitle={songFileName}
      widthClass="w-[560px]"
      id="publish-modal"
      bodyClassName="px-5 py-4"
      footer={
        <>
          <button className={secondary} disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={primary}
            form="publish-song-form"
            disabled={saving || !title.trim()}
            id="publish-submit"
          >
            {saving
              ? "Saving…"
              : existing
                ? "Save changes"
                : isPublic
                  ? "Publish song"
                  : "Save privately"}
          </button>
        </>
      }
    >
      <form
        onSubmit={submit}
        id="publish-song-form"
        className="space-y-4 font-sans text-sm font-medium"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_100px] gap-3">
          <label>
            Song title
            <input
              data-dialog-focus=""
              required
              maxLength={100}
              className={field}
              id="publish-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Year made
            <input
              maxLength={4}
              inputMode="numeric"
              pattern="[0-9]{4}"
              placeholder="1992"
              className={field}
              id="publish-year"
              value={year}
              onChange={(e) => setYear(e.target.value)}
            />
          </label>
        </div>
        <label className="block">
          Description
          <textarea
            rows={3}
            maxLength={1000}
            className={field}
            placeholder="How did this song come together?"
            id="publish-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div>
          <label>
            Hardware used
            <input
              className={field}
              placeholder="Atari ST, Kawai K5000, Roland Sound Canvas"
              id="publish-hardware"
              value={hardware}
              onChange={(e) => setHardware(e.target.value)}
            />
          </label>
          <p className="mt-1 text-xs font-normal text-notator-text-dim">
            Separate devices with commas.
            {!!detected.length &&
              " Select suggestions from the file to include them."}
          </p>
          {!!detected.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {detected.map((name) => {
                const included = selected.some(
                  (v) => v.toLowerCase() === name.toLowerCase(),
                );
                return (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={included}
                    className="rounded border border-notator-border-bright px-2 py-1 text-xs text-notator-cyan aria-pressed:bg-notator-surface-active aria-pressed:text-notator-green"
                    onClick={() =>
                      setHardware(
                        (included
                          ? selected.filter(
                              (v) => v.toLowerCase() !== name.toLowerCase(),
                            )
                          : [...selected, name]
                        ).join(", "),
                      )
                    }
                  >
                    {included ? "✓ " : "+ "}
                    {name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <label className="block">
          Tags
          <input
            className={field}
            placeholder="Synth pop, demo, instrumental"
            id="publish-tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        </label>
        <label
          className="flex cursor-pointer items-start gap-3 rounded-md border border-notator-border bg-notator-bg p-3"
          id="publish-visibility"
        >
          <input
            type="checkbox"
            className="mt-1 size-4 accent-notator-green"
            checked={isPublic}
            onChange={(e) => setPublic(e.target.checked)}
          />
          <span>
            Publish to Community
            <span className="mt-1 block text-xs leading-relaxed font-normal text-notator-text-muted">
              {isPublic
                ? `Shown as ${user?.display_name || "Community member"}. Anyone can download the full .SON, including its notes and device data.`
                : "Only you can access this song. Existing file links are separate."}
            </span>
          </span>
        </label>
        {fileId && (
          <p className="text-xs font-normal text-notator-green">
            Uses the file already in your library. No extra storage needed.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-notator-red">
            {error}{" "}
            <Link className="underline" href="/files">
              My Files
            </Link>
          </p>
        )}
      </form>
    </NativeDialog>
  );
}

export function PublishModal({ isOpen, ...props }: PublishModalProps) {
  return isOpen ? <PublishModalBody {...props} /> : null;
}
