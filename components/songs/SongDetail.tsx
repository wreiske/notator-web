"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  getSong,
  communityDate,
  getComments,
  addComment,
  toggleLike,
  rateSong,
  labels,
  siteLink,
  type CommentPublic,
} from "@/lib/auth/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { LoginModal } from "@/components/auth/LoginModal";
import { MobileNav } from "@/components/ui/MobileNav";

const button =
  "rounded-md border border-notator-border-bright bg-notator-panel px-4 py-2 text-sm font-medium hover:border-notator-accent disabled:opacity-50";
type Detail = Awaited<ReturnType<typeof getSong>>;

function Song({ id, login }: { id: string; login: () => void }) {
  const { user } = useAuth();
  const [details, setDetails] = useState<Detail | null>(null);
  const [comments, setComments] = useState<CommentPublic[]>([]);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!/^[\w-]+$/.test(id)) throw Error("Invalid song link.");
      const data = await getSong(id);
      if (!active) return;
      setDetails(data);
      if (data.song.is_public) {
        const result = await getComments(id);
        if (active) setComments(result.comments);
      }
    }
    load().catch((err) => {
      if (active)
        setError(err instanceof Error ? err.message : "Song unavailable.");
    });
    return () => {
      active = false;
    };
  }, [id]);

  function react(fn: () => Promise<void>) {
    if (!user) return login();
    setError("");
    setBusy(true);
    fn()
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Please retry."),
      )
      .finally(() => setBusy(false));
  }

  if (!details)
    return (
      <p className="mt-8 text-notator-text-muted" role="status">
        {error || "Loading song…"}
      </p>
    );
  const { song, userLiked, userRating } = details;
  const hardware = labels(song.hardware);
  return (
    <article>
      <div className="mt-7 mb-5 flex flex-wrap items-center justify-between gap-5">
        <div className="min-w-0">
          <h1 className="text-4xl font-semibold tracking-tight wrap-anywhere">
            {song.title}
          </h1>
          <p className="mt-2 text-notator-text-muted">
            <Link prefetch={false}
              className="hover:text-notator-cyan hover:underline"
              href={"/profile?id=" + encodeURIComponent(song.user_id)}
            >
              {song.author_name || "Community member"}
            </Link>
            {song.year && ` · Produced in ${song.year}`}
          </p>
        </div>
        <Link prefetch={false}
          href={"/player?song=" + id}
          className="rounded-md bg-notator-green px-5 py-3 font-semibold text-notator-bg-deep hover:brightness-110"
        >
          ▶ Open in player
        </Link>
      </div>
      <div className="divide-y divide-notator-border rounded-lg border border-notator-border bg-notator-panel px-5">
        {song.description && (
          <p className="py-5 leading-relaxed whitespace-pre-wrap wrap-anywhere text-notator-text-muted">
            {song.description}
          </p>
        )}
        {hardware.length > 0 && (
          <div className="py-5">
            <h2 className="mb-3 font-mono text-xs tracking-wider text-notator-text-dim uppercase">
              Original setup
            </h2>
            <div className="flex flex-wrap gap-2">
              {hardware.map((device) => (
                <span
                  key={device}
                  className="rounded border border-notator-border bg-notator-surface px-2.5 py-1 font-mono text-sm wrap-anywhere text-notator-cyan"
                >
                  {device}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-3 py-4 text-sm text-notator-text-dim">
          <span>
            {song.play_count} {song.play_count === 1 ? "play" : "plays"}
          </span>
          <span>
            {song.is_public ? "Shared" : "Saved"}{" "}
            {communityDate(song.created_at)}
          </span>
          {labels(song.tags).map((tag) => (
            <span key={tag} className="wrap-anywhere text-notator-accent">
              #{tag}
            </span>
          ))}
        </div>
      </div>
      {song.is_public ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            className={button + " aria-pressed:text-notator-green"}
            disabled={busy}
            aria-pressed={userLiked}
            onClick={() =>
              react(async () => {
                const l = await toggleLike(id);
                setDetails({
                  ...details,
                  userLiked: l.liked,
                  song: { ...song, like_count: l.likeCount },
                });
              })
            }
          >
            {userLiked ? "♥ Liked" : "♡ Like"} · {song.like_count ?? 0}
          </button>
          <div
            role="group"
            aria-label="Rate this song"
            className="flex items-center"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                disabled={busy}
                key={n}
                aria-label={`Rate ${n} out of 5`}
                aria-pressed={userRating === n}
                className={
                  "px-1 py-2 text-xl hover:text-notator-amber " +
                  (userRating >= n
                    ? "text-notator-amber"
                    : "text-notator-text-dim")
                }
                onClick={() =>
                  react(async () => {
                    const r = await rateSong(id, n);
                    setDetails({
                      ...details,
                      userRating: r.userRating,
                      song: {
                        ...song,
                        avg_rating: r.avgRating,
                        rating_count: r.ratingCount,
                      },
                    });
                  })
                }
              >
                ★
              </button>
            ))}
            <span className="ml-2 text-sm text-notator-text-dim">
              {song.rating_count
                ? song.avg_rating?.toFixed(1) + " (" + song.rating_count + ")"
                : "Unrated"}
            </span>
          </div>
          <button
            className={button + " sm:ml-auto"}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  siteLink("/community?song=" + id),
                );
                setCopied(true);
              } catch {
                setError("Copy the song URL from the address bar.");
              }
            }}
          >
            {copied ? "Link copied" : "Copy link"}
          </button>
        </div>
      ) : (
        <p className="mt-4 text-notator-amber">
          Only you can access this song.
        </p>
      )}
      {user?.id === song.user_id && (
        <Link prefetch={false}
          href="/files?tab=songs"
          className="mt-4 inline-block text-sm text-notator-cyan"
        >
          Manage my songs →
        </Link>
      )}
      {error && (
        <p className="my-3 text-notator-red" role="alert">
          {error}
        </p>
      )}
      {!!song.is_public && (
        <section className="mt-8 border-t border-notator-border pt-6">
          <h2 className="mb-4 text-xl font-semibold">Comments</h2>
          {user ? (
            <form
              className="mb-5 flex items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                react(async () => {
                  const result = await addComment(id, comment.trim());
                  setComments((items) => [result.comment, ...items]);
                  setComment("");
                });
              }}
            >
              <textarea
                aria-label="Comment"
                className="min-w-0 flex-1 rounded-md border border-notator-border-bright bg-notator-panel p-3 text-sm"
                rows={2}
                placeholder="Add a comment…"
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <button disabled={busy || !comment.trim()} className={button}>
                Post
              </button>
            </form>
          ) : (
            <button className={button + " mb-3"} onClick={login}>
              Sign in to comment
            </button>
          )}
          {comments.map((c) => (
            <div className="border-b border-notator-border py-4" key={c.id}>
              <p className="text-sm font-semibold">
                {c.author_name || "Community member"}{" "}
                <time className="ml-2 text-xs font-normal text-notator-text-dim">
                  {communityDate(c.created_at)}
                </time>
              </p>
              <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-notator-text-muted">
                {c.body}
              </p>
            </div>
          ))}
        </section>
      )}
    </article>
  );
}

export function SongDetail({ id }: { id: string }) {
  const { user, isLoading } = useAuth();
  const [login, setLogin] = useState(false);
  return (
    <>
      <MobileNav activePage="community" onLoginClick={() => setLogin(true)} />
      <main className="mx-auto max-w-3xl px-5 py-10 font-sans">
        <Link prefetch={false}
          href="/community"
          className="text-sm text-notator-accent hover:underline"
        >
          ← Community songs
        </Link>
        {!isLoading && (
          <Song
            key={id + ":" + (user?.id ?? "guest")}
            id={id}
            login={() => setLogin(true)}
          />
        )}
      </main>
      <LoginModal isOpen={login} onClose={() => setLogin(false)} />
    </>
  );
}
