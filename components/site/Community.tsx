"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Play } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { SiteLogin } from "./SiteLogin";
import { listSongs, getCommunityStats, labels, type SongPublic } from "@/lib/auth/api";

export function DriveLink() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const [show, setShow] = useState(false);
  if (isAuthenticated)
    return (
      <Link className="nt-button nt-action" href="/files" prefetch={false}>
        My files <ArrowUpRight size={18} aria-hidden />
      </Link>
    );
  return (
    <>
      <button
        type="button"
        id="cta-join"
        className="nt-button nt-action"
        onClick={() => setShow(true)}
      >
        Create free account <ArrowUpRight size={18} aria-hidden />
      </button>
      {show && <SiteLogin onClose={() => setShow(false)} onSuccess={() => router.push("/files")} />}
    </>
  );
}

export function CommunitySongs() {
  const anchor = useRef<HTMLDivElement>(null);
  const [songs, setSongs] = useState<SongPublic[]>([]);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getCommunityStats>>>();
  useEffect(() => {
    let stale = false;
    function load() {
      listSongs({ sort: "top-rated", limit: 6 })
        .then(({ songs }) => {
          if (!stale) setSongs(songs);
        })
        .catch(() => {});
      getCommunityStats()
        .then((info) => {
          if (!stale) setStats(info);
        })
        .catch(() => {});
    }
    if (!window.IntersectionObserver || !anchor.current) {
      load();
      return () => {
        stale = true;
      };
    }
    const watch = new IntersectionObserver(
      (items) => {
        if (items.some((i) => i.isIntersecting)) {
          watch.disconnect();
          load();
        }
      },
      { rootMargin: "600px" },
    );
    watch.observe(anchor.current);
    return () => {
      stale = true;
      watch.disconnect();
    };
  }, []);
  return (
    <div ref={anchor}>
      {songs.length > 0 && (
        <ul className="nt-faves">
          {songs.map((song, i) => (
            <li key={song.id}>
              <span className="nt-serial" aria-hidden>
                0{i + 1}
              </span>
              <Link
                prefetch={false}
                className="nt-songname"
                href={"/community?song=" + encodeURIComponent(song.id)}
              >
                <strong>{song.title}</strong>
                <span>
                  {song.author_name || "Community member"}
                  {song.year ? " · " + song.year : ""}
                </span>
                {labels(song.hardware).length > 0 && (
                  <small>{labels(song.hardware).join(" / ")}</small>
                )}
              </Link>
              <Link
                className="nt-stream"
                prefetch={false}
                aria-label={"Play " + song.title}
                href={"/player?song=" + encodeURIComponent(song.id)}
              >
                <Play size={16} fill="currentColor" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {stats && stats.songs > 0 && (
        <p className="nt-counts">
          {stats.users} members · {stats.songs} songs · {stats.plays} plays · {stats.comments}{" "}
          comments
        </p>
      )}
    </div>
  );
}
