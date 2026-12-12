"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getCommunityStats, listSongs, type SongPublic } from "@/lib/auth/api";
import { SongCard } from "@/components/songs/SongCard";
import { useAuth } from "@/lib/auth/AuthContext";
import { LoginModal } from "@/components/auth/LoginModal";
import { MobileNav } from "@/components/ui/MobileNav";
import { DEMO_FILES } from "@/lib/notator/demos";
import type { PlayTrack } from "@/lib/son-parser/types";

const colors = [
  "var(--color-notator-accent)",
  "var(--color-notator-green)",
  "var(--color-notator-violet)",
  "var(--color-notator-amber)",
  "var(--color-notator-cyan)",
  "var(--color-notator-red)",
];

// Four bars of the first playing row, after Notator's setup bar. The preview
// uses the same Rust-generated notes as the player, including track loops.
function lane(track: PlayTrack) {
  const width = 384;
  const notes: { start: number; length: number; pitch: number }[] = [];
  const held = new Map<number, number>();
  for (const event of track.events) {
    if (event.tick >= 4 * 768) break;
    if (event.type === "note_on") {
      held.set(event.note, notes.length);
      notes.push({
        start: event.tick / 8,
        length: width - event.tick / 8,
        pitch: event.note,
      });
    } else if (event.type === "note_off") {
      const index = held.get(event.note);
      if (index === undefined) continue;
      notes[index].length = event.tick / 8 - notes[index].start;
      held.delete(event.note);
    }
  }
  const pitches = notes.map((n) => n.pitch);
  const bottom = Math.min(...pitches);
  const range = Math.max(1, Math.max(...pitches) - bottom);
  return {
    name: track.name,
    path: notes
      .map((n) => {
        const y = 23 - Math.round((20 * (n.pitch - bottom)) / range);
        return `M${n.start} ${y}h${Math.max(2, n.length - 1)}`;
      })
      .join(""),
  };
}

function DemoMatrix() {
  const [lanes, setLanes] = useState<ReturnType<typeof lane>[]>([]);
  const [failed, setFailed] = useState(false);
  const demo = DEMO_FILES[0];
  useEffect(() => {
    const request = new AbortController();
    async function load() {
      const [{ openSonDocument }, response] = await Promise.all([
        import("@/lib/son-parser/wasm-adapter"),
        fetch(demo.path, { signal: request.signal }),
      ]);
      if (!response.ok) throw new Error("Preview unavailable");
      const doc = await openSonDocument(await response.arrayBuffer());
      try {
        if (!request.signal.aborted) {
          setLanes(
            doc
              .rowTracks(1)
              .map(lane)
              .filter((row) => row.path)
              .slice(0, 6),
          );
        }
      } finally {
        doc.close();
      }
    }
    load().catch(() => {
      if (!request.signal.aborted) setFailed(true);
    });
    return () => request.abort();
  }, [demo]);

  return (
    <Link
      href={`/player?demo=${demo.id}`}
      aria-label="Open Alexa’s Song in the player"
      className="group block overflow-hidden rounded-lg border border-notator-border-bright bg-notator-panel font-mono shadow-[var(--floating-shadow)] transition-colors hover:border-notator-accent"
    >
      <div className="flex items-center justify-between border-b border-notator-border bg-notator-surface px-4 py-3 text-xs font-bold">
        <span>{demo.name}</span>
        <span className="text-notator-text-muted">{demo.bpm} BPM · 4/4</span>
      </div>
      <div className="flex min-h-60 flex-col bg-notator-bg" aria-hidden="true">
        {lanes.length ? (
          <>
            <div className="flex border-b border-notator-border text-[10px] text-notator-text-dim">
              <span className="w-24 px-3 py-1">TRACK</span>
              {[2, 3, 4, 5].map((bar) => (
                <span
                  key={bar}
                  className="flex-1 border-l border-notator-border py-1 pl-1"
                >
                  {bar}
                </span>
              ))}
            </div>
            {lanes.map(({ name, path }, i) => (
              <div
                key={i}
                className="flex flex-1 items-stretch border-b border-notator-border/70"
                style={{ color: colors[i] }}
              >
                <div className="flex w-24 shrink-0 items-center gap-2 px-3 text-[11px]">
                  <span className="h-3 w-1 shrink-0 bg-current" />
                  {name}
                </div>
                <svg
                  className="min-w-0 flex-1"
                  viewBox="0 0 384 27"
                  preserveAspectRatio="none"
                  fill="none"
                >
                  {Array.from({ length: 16 }, (_, x) => (
                    <path
                      key={x}
                      d={`M${24 * x} 0v27`}
                      stroke="var(--color-notator-border-bright)"
                      opacity={x % 4 ? 0.2 : 0.65}
                    />
                  ))}
                  <path d={path} stroke="currentColor" strokeWidth="2.5" />
                </svg>
              </div>
            ))}
          </>
        ) : (
          <div className="m-auto text-xs text-notator-text-muted">
            {failed ? "Preview unavailable" : "Reading demo…"}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between px-4 py-3 text-xs font-bold text-notator-green">
        <span>Open demo</span>
        <span aria-hidden="true">↗</span>
      </div>
    </Link>
  );
}

export default function HomePage() {
  const { isAuthenticated } = useAuth();
  const [stats, setStats] = useState<Awaited<
    ReturnType<typeof getCommunityStats>
  > | null>(null);
  const [featured, setFeatured] = useState<SongPublic[]>([]);
  const [showLogin, setShowLogin] = useState(false);
  useEffect(() => {
    getCommunityStats()
      .then(setStats)
      .catch(() => {});
    listSongs({ sort: "top-rated", limit: 6 })
      .then((data) => setFeatured(data.songs))
      .catch(() => {});
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-notator-bg-deep">
      <MobileNav onLoginClick={() => setShowLogin(true)} activePage="home" />
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 sm:px-6">
        <section className="grid items-center gap-9 py-12 md:grid-cols-[.93fr_1.07fr] md:py-20 lg:gap-14">
          <div>
            <p className="mb-4 text-xs font-bold uppercase tracking-[.18em] text-notator-green">
              Notator SL · Creator
            </p>
            <h1 className="font-sans text-[2.7rem] font-semibold leading-[1.05] tracking-[-.045em] sm:text-5xl md:text-[2.55rem] lg:text-[3.16rem]">
              Play your{" "}
              <span className="whitespace-nowrap text-notator-accent">
                Atari ST
              </span>{" "}
              songs again.
            </h1>
            <p className="mt-5 max-w-md font-sans text-base leading-relaxed text-notator-text-muted">
              Open an original .SON file, edit the score and hear it with the
              built-in synth or your own MIDI gear.
            </p>
            <div className="mt-7 flex flex-wrap gap-3 text-sm font-bold">
              <Link
                href="/player"
                id="cta-open-player"
                className="rounded bg-notator-green px-5 py-3 text-notator-bg-deep hover:brightness-110"
              >
                ▶ Open player
              </Link>
              <Link
                href="/community"
                id="cta-community"
                className="rounded border border-notator-border-bright px-4 py-3 hover:border-notator-accent"
              >
                Browse songs
              </Link>
            </div>
            <p className="mt-4 text-xs text-notator-text-dim">
              Local files stay in your browser. No sign-in required.
            </p>
          </div>
          <DemoMatrix />
        </section>
        <section className="border-t border-notator-border py-8">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="font-sans text-2xl font-semibold tracking-tight">
              Explore the sequencer
            </h2>
            <Link
              href="/player"
              className="text-xs text-notator-accent hover:underline"
            >
              All demos →
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[DEMO_FILES[1], DEMO_FILES[2], DEMO_FILES[4]].map((demo) => (
              <Link
                key={demo.id}
                href={`/player?demo=${demo.id}`}
                className="rounded border border-notator-border bg-notator-panel p-4 hover:border-notator-accent"
              >
                <div className="mb-3 flex justify-between text-xs text-notator-accent">
                  {demo.name}
                  <span>↗</span>
                </div>
                <div className="flex items-center justify-between gap-1 text-sm font-bold">
                  {demo.desc}
                  <span className="text-[10px] font-normal text-notator-text-muted">
                    {demo.bpm} BPM
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
        {featured.length > 0 && (
          <section className="border-t border-notator-border py-8">
            <h2 className="mb-5 font-sans text-2xl font-semibold">
              Community favorites
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {featured.map((song) => (
                <SongCard key={song.id} song={song} />
              ))}
            </div>
          </section>
        )}
        <section className="flex flex-wrap items-center justify-between gap-5 border-t border-notator-border py-8">
          <div>
            <h2 className="font-sans text-2xl font-semibold tracking-tight">
              Archive your collection
            </h2>
            <p className="mt-2 font-sans text-sm text-notator-text-muted">
              Get 20 MB free with your email. Keep songs private, share a link or publish your music and studio setup.
            </p>
            {stats && (
              <p className="mt-3 text-xs text-notator-text-dim">
                {stats.users} members · {stats.songs} songs · {stats.plays}{" "}
                plays · {stats.comments} comments
              </p>
            )}
          </div>
          {isAuthenticated ? (
            <Link href="/files" className="text-notator-accent">
              My files →
            </Link>
          ) : (
            <button
              id="cta-join"
              onClick={() => setShowLogin(true)}
              className="rounded border border-notator-border-bright px-4 py-3 text-sm font-bold hover:border-notator-accent"
            >
              Join the community
            </button>
          )}
        </section>
      </main>
      <footer className="border-t border-notator-border px-5 py-5 text-center text-xs text-notator-text-dim">
        Notator Online · A tribute to C-Lab and eMagic
      </footer>
      <LoginModal isOpen={showLogin} onClose={() => setShowLogin(false)} />
    </div>
  );
}
