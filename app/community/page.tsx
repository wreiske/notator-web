"use client";

import Link from "next/link";
import { Launch } from "@/components/site/Launch";
import { useSearchParams } from "next/navigation";
import { SongDetail } from "@/components/songs/SongDetail";
import { Suspense, useEffect, useRef, useState } from "react";
import { listSongs } from "@/lib/auth/api";
import { LoginModal } from "@/components/auth/LoginModal";
import { SongCard } from "@/components/songs/SongCard";
import { MobileNav } from "@/components/ui/MobileNav";

const sorts = [
  ["newest", "Newest"],
  ["top-rated", "Top rated"],
  ["most-liked", "Most liked"],
  ["most-played", "Most played"],
] as const;

interface Request {
  search: string;
  sort: (typeof sorts)[number][0];
  page: number;
  debounce?: boolean;
}

interface Result {
  request: Request;
  data: Awaited<ReturnType<typeof listSongs>> | null;
}

const button =
  "rounded-md border border-notator-border-bright bg-notator-surface px-4 py-2 text-sm font-semibold text-notator-text enabled:hover:border-notator-accent disabled:opacity-40";
const grid = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

function Library() {
  const [request, setRequest] = useState<Request>({
    search: "",
    sort: "newest",
    page: 1,
  });
  const [result, setResult] = useState<Result | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const { page, sort, search } = request;
  const query = search.trim();
  const loading = result?.request !== request;
  const data = loading ? null : result.data;

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(
      async () => {
        try {
          const data = await listSongs({
            page,
            sort,
            q: query || undefined,
            limit: 12,
          });
          if (!active) return;
          // A song may have been removed since the previous page loaded.
          const lastPage = Math.max(1, data.pagination.totalPages);
          if (page > lastPage) {
            setRequest({ search, sort, page: lastPage });
            return;
          }
          setResult({ request, data });
        } catch {
          if (active) setResult({ request, data: null });
        }
      },
      request.debounce ? 300 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [request, page, sort, query, search]);

  function clearSearch() {
    setRequest({ search: "", sort, page: 1 });
    searchInput.current?.focus();
  }

  function changePage(next: number) {
    setRequest({ search, sort, page: next });
    resultsHeading.current?.focus({ preventScroll: true });
    resultsHeading.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-notator-bg-deep">
      <MobileNav
        onLoginClick={() => setShowLogin(true)}
        activePage="community"
      />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 font-sans sm:px-6 sm:py-12">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-notator-text">
              Community songs
            </h1>
            <p className="mt-2 text-sm text-notator-text-muted">
              Explore original .SON files, the artists behind them and the gear
              they used.
            </p>
          </div>
          <Link prefetch={false}
            href="/files"
            className="rounded-md bg-notator-green px-4 py-2.5 text-sm font-semibold text-notator-bg-deep hover:brightness-110"
          >
            Share a song ↗
          </Link>
        </header>

        <div className="flex flex-col gap-3 border-b border-notator-border pb-5 md:flex-row md:items-center md:justify-between">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setRequest({ search, sort, page: 1 });
            }}
            className="flex flex-1 gap-2 md:max-w-sm"
          >
            <label htmlFor="community-search" className="sr-only">
              Search by title, artist, year, tag or hardware
            </label>
            <input
              ref={searchInput}
              type="search"
              value={search}
              onChange={(e) =>
                setRequest({
                  search: e.target.value,
                  sort,
                  page: 1,
                  debounce: !!e.target.value.trim(),
                })
              }
              maxLength={256}
              placeholder="Title, artist or gear"
              title="Search by title, artist, year, tag or hardware"
              className="min-w-0 flex-1 rounded-md border border-notator-border-bright bg-notator-panel px-3 py-2 text-base text-notator-text placeholder:text-notator-text-dim sm:text-sm"
              id="community-search"
            />
            <button
              type="submit"
              className="rounded-md bg-notator-highlight px-4 py-2 text-sm font-semibold text-white hover:bg-notator-accent-hover"
              id="community-search-btn"
            >
              Search
            </button>
          </form>

          <div
            role="group"
            aria-label="Sort songs"
            className="grid grid-cols-2 gap-1 rounded-lg border border-notator-border bg-notator-panel p-1 sm:flex"
          >
            {sorts.map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={sort === value}
                onClick={() => setRequest({ search, sort: value, page: 1 })}
                className="min-h-9 flex-1 rounded-md px-2.5 text-sm font-medium whitespace-nowrap text-notator-text-muted hover:bg-notator-surface-hover aria-pressed:bg-notator-surface-active aria-pressed:text-notator-cyan"
                id={`sort-${value}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <section aria-labelledby="results-title" className="py-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2
              ref={resultsHeading}
              tabIndex={-1}
              id="results-title"
              className="scroll-mt-4 font-mono text-xs font-bold tracking-wide text-notator-text-muted uppercase"
              aria-live="polite"
              aria-atomic="true"
            >
              {loading
                ? "Loading songs…"
                : data
                  ? `${data.pagination.total} ${data.pagination.total === 1 ? "song" : "songs"}${data.pagination.totalPages > 1 ? ` · Page ${page} of ${data.pagination.totalPages}` : ""}`
                  : "Community library"}
            </h2>
            {query && (
              <button
                type="button"
                onClick={clearSearch}
                className="text-sm text-notator-accent hover:underline"
              >
                Clear search
              </button>
            )}
          </div>
          {loading ? (
            <div aria-hidden="true" className={grid}>
              {Array.from({ length: 6 }, (_, i) => (
                <div
                  key={i}
                  className="h-40 rounded-lg border border-notator-border bg-notator-panel motion-safe:animate-pulse"
                />
              ))}
            </div>
          ) : !data ? (
            <div className="rounded-lg border border-notator-border bg-notator-panel px-4 py-12 text-center">
              <p role="alert" className="mb-4 text-notator-text-muted">
                We couldn’t load community songs. You can still play a local
                file.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-5">
                <button
                  type="button"
                  className={button}
                  onClick={() => setRequest({ search, sort, page })}
                >
                  Try again
                </button>
                <Link prefetch={false}
                  href="/player"
                  className="text-sm text-notator-accent hover:underline"
                >
                  Open player
                </Link>
              </div>
            </div>
          ) : data.songs.length === 0 ? (
            <div className="rounded-lg border border-notator-border bg-notator-panel px-4 py-12 text-center">
              {query ? (
                <>
                  <p className="mb-2 text-lg font-semibold wrap-anywhere">
                    No songs matched “{query}”
                  </p>
                  <p className="text-sm text-notator-text-muted">
                    Try a title, production year or instrument.
                  </p>
                </>
              ) : (
                <>
                  <p className="mb-2 text-lg font-semibold">
                    No songs shared yet
                  </p>
                  <p className="mb-5 text-sm text-notator-text-muted">
                    You can publish from My Files or share directly from the
                    player.
                  </p>
                  <Link prefetch={false} href="/player" className={button}>
                    Open player
                  </Link>
                </>
              )}
            </div>
          ) : (
            <>
              <div className={grid}>
                {data.songs.map((song) => (
                  <SongCard key={song.id} song={song} />
                ))}
              </div>
              {data.pagination.totalPages > 1 && (
                <nav
                  aria-label="Song pages"
                  className="mt-8 flex flex-wrap items-center justify-center gap-3"
                >
                  <button
                    type="button"
                    onClick={() => changePage(page - 1)}
                    disabled={page <= 1}
                    className={button}
                  >
                    Previous
                  </button>
                  <span className="text-sm text-notator-text-muted tabular-nums">
                    {page} of {data.pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => changePage(page + 1)}
                    disabled={page >= data.pagination.totalPages}
                    className={button}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </section>
      </main>
      <LoginModal isOpen={showLogin} onClose={() => setShowLogin(false)} />
    </div>
  );
}

function CommunityRoute() {
  const params = useSearchParams();
  const song = params.get("song");
  return song ? <SongDetail key={song} id={song} /> : <Library />;
}
export default function CommunityPage() {
  return (
    <Suspense fallback={<Launch page="community" />}>
      <CommunityRoute />
    </Suspense>
  );
}
