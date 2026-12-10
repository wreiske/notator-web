"use client";

/**
 * PublishModal — Publish a song to the community.
 * Built on shared NativeDialog.
 */

import { useState, type FormEvent } from "react";
import { publishSong } from "@/lib/auth/api";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface PublishModalProps {
  isOpen: boolean;
  onClose: () => void;
  songBuffer: ArrayBuffer | null;
  songFileName: string;
  onPublished?: (songId: string) => void;
}

function PublishModalBody({
  onClose,
  songBuffer,
  songFileName,
  onPublished,
}: Omit<PublishModalProps, "isOpen">) {
  const [title, setTitle] = useState(songFileName.replace(/\.son$/i, ""));
  const [description, setDescription] = useState("");
  const [year, setYear] = useState("");
  const [tags, setTags] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!songBuffer) return;

    setError(null);
    setLoading(true);

    try {
      const file = new File(
        [songBuffer],
        songFileName.endsWith(".SON") || songFileName.endsWith(".son")
          ? songFileName
          : `${songFileName}.SON`,
        { type: "application/octet-stream" },
      );

      const tagList = tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const result = await publishSong(file, {
        title: title.trim(),
        description: description.trim() || undefined,
        year: year.trim() || undefined,
        tags: tagList.length > 0 ? tagList : undefined,
        isPublic,
      });

      onPublished?.(result.song.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish");
    } finally {
      setLoading(false);
    }
  };

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Publish to Community"
      widthClass="w-[460px]"
      bodyClassName="p-4"
      id="publish-modal"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-4 py-1.5 text-xs text-notator-text-muted hover:text-notator-text"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="publish-song-form"
            disabled={loading || !title.trim()}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-5 py-1.5 text-xs text-white hover:bg-notator-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            id="publish-submit"
          >
            {loading ? "Publishing..." : "Publish"}
          </button>
        </>
      }
    >
      <form id="publish-song-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div className="rounded border border-notator-border bg-notator-bg/50 px-3 py-2 text-[11px] text-notator-text-dim">
          📂 {songFileName}
        </div>

        <div>
          <label
            htmlFor="publish-title"
            className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-notator-text-dim"
          >
            Song Title *
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            required
            maxLength={100}
            className="w-full rounded border border-notator-border bg-notator-bg px-3 py-2 font-mono text-sm text-notator-text focus:border-notator-accent focus:outline-none"
            id="publish-title"
          />
        </div>

        <div>
          <label
            htmlFor="publish-description"
            className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-notator-text-dim"
          >
            Description
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            rows={3}
            maxLength={1000}
            placeholder="Tell the community about this song..."
            className="w-full resize-none rounded border border-notator-border bg-notator-bg px-3 py-2 font-mono text-sm text-notator-text placeholder-notator-text-dim focus:border-notator-accent focus:outline-none"
            id="publish-description"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="publish-year"
              className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-notator-text-dim"
            >
              Year Created
            </label>
            <input
              type="text"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="e.g. 1992"
              maxLength={4}
              className="w-full rounded border border-notator-border bg-notator-bg px-3 py-2 font-mono text-sm text-notator-text placeholder-notator-text-dim focus:border-notator-accent focus:outline-none"
              id="publish-year"
            />
          </div>
          <div>
            <label
              htmlFor="publish-tags"
              className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-notator-text-dim"
            >
              Tags
            </label>
            <input
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="ambient, demo, drums"
              className="w-full rounded border border-notator-border bg-notator-bg px-3 py-2 font-mono text-sm text-notator-text placeholder-notator-text-dim focus:border-notator-accent focus:outline-none"
              id="publish-tags"
            />
          </div>
        </div>

        <label
          className="flex cursor-pointer items-center gap-2"
          id="publish-visibility"
        >
          <input
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className="accent-notator-accent"
          />
          <span className="text-xs text-notator-text-muted">
            Share publicly with the community
          </span>
        </label>

        {error && (
          <div className="rounded border border-notator-red/30 bg-notator-red/10 px-3 py-2 text-xs text-notator-red">
            {error}
          </div>
        )}
      </form>
    </NativeDialog>
  );
}

export function PublishModal({ isOpen, ...rest }: PublishModalProps) {
  if (!isOpen) return null;
  return <PublishModalBody {...rest} />;
}
