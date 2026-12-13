"use client";
import Link from "next/link";
import { useRef, useState, useEffect, useId } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import peaks from "@/lib/site/peaks.json";
import { DEMO_FILES } from "@/lib/notator/demos";

const samples = (Object.keys(peaks) as (keyof typeof peaks)[]).map((id) => ({
  ...DEMO_FILES.find((d) => d.id === id)!,
  id,
}));
function stamp(t: number) {
  return Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
}

function Album({ index }: { index: number }) {
  const id = useId();
  const [sky, water, far, near] = [
    ["#fc794c", "#ffbd80", "#b54835", "#25201f"],
    ["#95ceef", "#e7d399", "#518cb2", "#192d42"],
    ["#e6a3ca", "#ffb878", "#ab6190", "#2c2444"],
  ][index];
  return (
    <svg
      className="nt-album"
      width={72}
      height={72}
      role="presentation"
      aria-hidden
      viewBox="0 0 96 96"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={sky} />
          <stop offset="1" stopColor={water} />
        </linearGradient>
      </defs>
      <path d="M0 0h96v96H0z" fill={`url(#${id})`} />
      <circle cx="51" cy="41" r="25" fill="#ffebbe" />
      {[1, 2, 3, 4, 5, 6, 7].map((i) => (
        <path key={i} d={`M0 ${29 + 4 * i}h96`} stroke={sky} strokeWidth={i * 0.28} />
      ))}
      <path fill={far} d="M0 31L18 50 32 39 41 50 47 49 57 56 74 39 78 40 96 26V72H0Z" />
      <path
        fill={near}
        d="M0 24L8 37 15 39 25 52 45 63 60 58 67 51 74 49 83 39 89 37 96 32V96H0Z"
      />
      <path
        fill={water}
        d="M28 60h42l-14 3 5 1-14 2 30 3-22 2-16 1 19 3 25 10-38-8-31 1 15-8 22-1-20-2 13-3z"
      />
      {[10, 16, 22, 78, 86, 92].map((x, i) => (
        <path
          fill={near}
          transform={`translate(${x} ${(i % 3) * 8 + 31})`}
          key={x}
          d="M0 -5l-5 19h2l-4 10h4l-6 10H9l-6-10h4L3 14h2Z"
        />
      ))}
      <path
        d="M19 19l4 1 2 3 3-3 5-1m33-6 3 1 2 2 3-3 4-1"
        stroke={near}
        strokeWidth={1.4}
        fill="none"
      />
    </svg>
  );
}

export function Listen() {
  const audio = useRef<HTMLAudioElement>(null);
  const [index, select] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(32);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const current = samples[index];
  const title = current.name;
  const cells = peaks[current.id];
  const displayedTime = time >= length - 0.01 ? Math.round(length) : time;
  const position = Math.min(100, (time / length) * 100);
  const changeId = useRef(0);
  const pendingSeek = useRef<number | null>(null);
  useEffect(() => {
    const element = audio.current!;
    const stop = () => element.pause();
    window.addEventListener("pagehide", stop);
    return () => {
      stop();
      window.removeEventListener("pagehide", stop);
    };
  }, []);
  function play() {
    const el = audio.current!;
    const attempt = ++changeId.current;
    setPending(true);
    setError(false);
    if (el.error) el.load();
    if (el.ended) el.currentTime = 0;
    el.play().catch(() => {
      if (audio.current === el && changeId.current === attempt) {
        setError(true);
        setPlaying(false);
        setPending(false);
      }
    });
  }
  function toggle() {
    const el = audio.current!;
    if (!el.paused || pending) {
      changeId.current++;
      el.pause();
      setPlaying(false);
      setPending(false);
    } else play();
  }
  function change(i: number) {
    const next = (i + samples.length) % samples.length;
    if (next === index) return;
    const el = audio.current!;
    const resume = !el.paused || pending;
    changeId.current++;
    el.pause();
    pendingSeek.current = null;
    select(next);
    setTime(0);
    setLength(32);
    setError(false);
    el.preload = "none";
    el.src = "/listen/" + samples[next].id + ".mp3";
    if (resume) play();
  }
  return (
    <section className="nt-deck" aria-label="Listen to a song preview">
      <noscript>
        <a href={"/listen/" + current.id + ".mp3"}>Listen to {current.name} (MP3) ↗</a>
      </noscript>
      <audio
        ref={audio}
        preload="none"
        src={"/listen/" + samples[0].id + ".mp3"}
        muted={muted}
        onPlaying={() => {
          setPlaying(true);
          setPending(false);
          setError(false);
        }}
        onWaiting={() => {
          if (!audio.current?.paused) setPending(true);
        }}
        onPause={() => {
          if (audio.current?.paused) {
            setPlaying(false);
            setPending(false);
          }
        }}
        onEnded={() => {
          setTime(length);
          setPlaying(false);
          setPending(false);
        }}
        onError={() => {
          setError(true);
          setPlaying(false);
          setPending(false);
        }}
        onLoadedMetadata={(e) => {
          if (pendingSeek.current !== null) {
            e.currentTarget.currentTime = pendingSeek.current;
            pendingSeek.current = null;
          }
        }}
        onTimeUpdate={(e) => {
          if (pendingSeek.current === null) setTime(e.currentTarget.currentTime);
        }}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0)
            setLength(e.currentTarget.duration);
        }}
      />
      <div className="nt-record">
        <Album index={index} />
        <div>
          <div className="nt-filename" aria-live="polite">
            {title} <ChevronDown size={15} aria-hidden />
            <select
              aria-label="Choose a demo song"
              value={index}
              onChange={(e) => change(Number(e.target.value))}
            >
              {samples.map(({ name }, i) => (
                <option value={i} key={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <p>
            {error ? (
              <span role="alert">Can’t play preview</span>
            ) : (
              <>
                Demo {String(index + 1).padStart(2, "0")} <b>·</b> {current.bpm} BPM
              </>
            )}
          </p>
        </div>
      </div>
      <div className="nt-transport">
        <button type="button" aria-label="Previous demo" onClick={() => change(index - 1)}>
          <SkipBack size={19} fill="currentColor" />
        </button>
        <button
          type="button"
          className="nt-play"
          aria-label={(playing || pending ? "Pause" : "Play") + " preview of " + title}
          onClick={toggle}
          aria-busy={pending}
        >
          {playing || pending ? (
            <Pause fill="currentColor" size={21} />
          ) : (
            <Play fill="currentColor" size={22} />
          )}
        </button>
        <button type="button" aria-label="Next demo" onClick={() => change(index + 1)}>
          <SkipForward size={19} fill="currentColor" />
        </button>
      </div>
      <div className="nt-audio">
        <div className="nt-wave">
          <svg
            viewBox={`0 0 ${cells.length * 4} 100`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {cells.map((h, i) => (
              <rect
                x={i * 4}
                y={(100 - h) / 2}
                rx="1"
                height={h}
                width="2.36"
                key={i}
                fill={(i / cells.length) * 100 <= position ? "var(--nt-signal)" : "currentColor"}
              />
            ))}
          </svg>
          <i style={{ left: position + "%" }} />
          <input
            type="range"
            min={0}
            max={length}
            step="0.1"
            value={Math.min(length, time)}
            aria-label="Seek in preview"
            aria-valuetext={stamp(displayedTime) + " of " + stamp(Math.round(length))}
            onChange={(e) => {
              const at = Number(e.target.value);
              const el = audio.current!;
              if (el.readyState === 0) {
                if (pendingSeek.current === null && el.networkState !== el.NETWORK_LOADING) {
                  el.preload = "auto";
                  el.load();
                }
                pendingSeek.current = at;
              } else el.currentTime = at;
              setTime(at);
            }}
          />
        </div>
        <span className="nt-counter">
          <span>{stamp(displayedTime)}</span> / {stamp(Math.round(length))}
        </span>
        <button
          type="button"
          aria-label={muted ? "Unmute preview" : "Mute preview"}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
        </button>
      </div>
      <Link
        className="nt-in-player"
        href={"/player?demo=" + current.id}
        prefetch={false}
        aria-label={"Open " + title + " in player"}
      >
        Open in player <ArrowUpRight size={17} aria-hidden />
      </Link>
    </section>
  );
}
