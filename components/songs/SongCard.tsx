"use client";

import Link from "next/link";
import { communityDate, labels, type SongPublic } from "@/lib/auth/api";

export function SongCard({ song }: { song: SongPublic }) {
  const rating = song.avg_rating ?? 0;
  const likes = song.like_count ?? 0;
  const tags = labels(song.tags).slice(0, 3);
  const gear = labels(song.hardware);
  const posted = communityDate(song.created_at);

  return (
    <article
      className="group flex min-w-0 flex-col gap-3 rounded-lg border border-notator-border bg-notator-panel p-4 font-sans transition-colors hover:border-notator-accent hover:bg-notator-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-notator-cyan"
      id={`song-card-${song.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            className="line-clamp-2 text-base font-semibold wrap-anywhere text-notator-text group-hover:text-notator-accent"
            title={song.title}
          >
            <Link prefetch={false}
              className="hover:underline"
              href={`/community?song=${encodeURIComponent(song.id)}`}
            >
              {song.title}
            </Link>
          </h3>
          <p className="mt-0.5 truncate text-sm text-notator-text-muted">
            {song.author_name || "Community member"}
            {song.year && ` · ${song.year}`}
          </p>
        </div>
        <Link prefetch={false}
          aria-label={`Play ${song.title}`}
          href={`/player?song=${encodeURIComponent(song.id)}`}
          className="flex size-10 shrink-0 items-center justify-center rounded-md bg-notator-surface-active text-notator-cyan group-hover:bg-notator-green group-hover:text-notator-bg"
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path d="M5 3v14l12-7z" />
          </svg>
        </Link>
      </div>

      {song.description && (
        <p className="line-clamp-2 text-sm leading-relaxed wrap-anywhere text-notator-text-muted">
          {song.description}
        </p>
      )}
      {gear.length > 0 && (
        <p className="line-clamp-2 font-mono text-xs leading-relaxed wrap-anywhere text-notator-cyan">
          {gear.join(" · ")}
        </p>
      )}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="max-w-full truncate rounded bg-notator-surface-active px-2 py-0.5 font-mono text-[11px] text-notator-text-muted"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-notator-border pt-3 text-xs text-notator-text-dim tabular-nums">
        <span>
          {song.play_count} {song.play_count === 1 ? "play" : "plays"}
        </span>
        <span>
          {likes} {likes === 1 ? "like" : "likes"}
        </span>
        {rating > 0 && (
          <span className="text-notator-amber">
            <span aria-hidden="true">★ </span>
            {rating.toFixed(1)}
            <span className="sr-only"> out of 5 stars</span>
          </span>
        )}
        <Link prefetch={false}
          className="ml-auto text-notator-accent hover:underline"
          href={`/community?song=${encodeURIComponent(song.id)}`}
        >
          Song details →
        </Link>
        {posted && <span className="sr-only">Shared {posted}</span>}
      </div>
    </article>
  );
}
