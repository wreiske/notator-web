"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square, RotateCcw, LoaderCircle } from "lucide-react";
import { rhythms } from "@/lib/site/tour";
import mix from "@/lib/site/mix.json";

type State = "off" | "loading" | "playing" | "error";
type Session = {
  context: AudioContext;
  gains: GainNode[];
  cancel: AbortController;
  frame?: number;
};
type Prepare = (context: AudioContext, signal: AbortSignal) => Promise<AudioBuffer[]>;
function dispose(session: Session | null) {
  if (!session) return;
  session.cancel.abort();
  if (session.frame !== undefined) cancelAnimationFrame(session.frame);
  if (session.context.state !== "closed") void session.context.close().catch(() => {});
}

// One AudioContext per active demo. Start all channels on the same audio
// clock, never use UI frames to trigger sound. No prefetch or device access.
function useLoop(prepare: Prepare, enabled: boolean[], seconds: number) {
  const session = useRef<Session | null>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [state, set] = useState<State>("off");
  const targets = useRef(enabled);
  useEffect(() => {
    targets.current = enabled;
    const s = session.current;
    if (s)
      s.gains.forEach((g, i) =>
        g.gain.setTargetAtTime(enabled[i] ? 1 : 0, s.context.currentTime, 0.008),
      );
  }, [enabled]);
  function stop() {
    dispose(session.current);
    session.current = null;
    if (cursor.current) cursor.current.style.left = "0%";
    set("off");
  }
  useEffect(() => {
    const leave = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", leave);
    return () => {
      dispose(session.current);
      session.current = null;
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", leave);
    };
  }, []);
  async function toggle() {
    if (session.current) {
      stop();
      return;
    }
    const cancel = new AbortController();
    try {
      const context = new AudioContext();
      const current: Session = { context, gains: [], cancel };
      session.current = current;
      set("loading");
      const [, buffers] = await Promise.all([context.resume(), prepare(context, cancel.signal)]);
      if (session.current !== current) return;
      const start = context.currentTime + 0.04;
      const duration = Math.min(seconds, ...buffers.map((b) => b.duration));
      current.gains = buffers.map((audio, i) => {
        const src = context.createBufferSource(),
          gain = context.createGain();
        src.buffer = audio;
        src.loop = true;
        src.loopEnd = duration;
        gain.gain.value = targets.current[i] ? 1 : 0;
        src.connect(gain).connect(context.destination);
        src.start(start);
        return gain;
      });
      set("playing");
      function progress() {
        if (session.current !== current || !cursor.current) return;
        const at = Math.max(0, context.currentTime - start) % duration;
        cursor.current.style.left = (at / duration) * 100 + "%";
        current.frame = requestAnimationFrame(progress);
      }
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) progress();
    } catch {
      if (cancel.signal.aborted) return;
      stop();
      set("error");
    }
  }
  return { toggle, state, cursor };
}

function PlayExample({ state, toggle, name }: { state: State; toggle: () => void; name: string }) {
  const Icon = state === "playing" ? Square : state === "loading" ? LoaderCircle : Play;
  const verb = state === "playing" ? "Stop" : state === "loading" ? "Cancel" : "Play";
  return (
    <button
      className="nt-play-example"
      type="button"
      onClick={toggle}
      aria-label={verb + " " + name}
    >
      <Icon size={16} aria-hidden fill={state === "loading" ? "none" : "currentColor"} />
      {verb}
    </button>
  );
}
function ErrorMessage() {
  return (
    <div role="alert" className="nt-sound-error">
      Audio couldn’t start. Check your connection and browser audio permissions, then try Play
      again.
    </div>
  );
}

const stems: Prepare = (context, signal) =>
  Promise.all(
    mix.map(async ({ name }) => {
      const response = await fetch("/listen/mix/" + name + ".mp3", { signal });
      if (!response.ok) throw new Error("Missing audio");
      return context.decodeAudioData(await response.arrayBuffer());
    }),
  );

// Bars 6–9 of the public ALEXA'S.SON demo, grouped by source channels.
// Each point is [onset in ten-thousandths of the excerpt, key, velocity].
const lanes = mix.map(({ label, channels, hits }) => {
  const pitches = hits.map((h) => h[1]);
  const low = Math.min(...pitches),
    span = Math.max(1, Math.max(...pitches) - low);
  const paths = ["", ""];
  for (const [tick, key, velocity] of hits) {
    const x = tick / 10,
      y = Math.round(45 - (36 * (key - low)) / span);
    paths[velocity >= 89 ? 1 : 0] +=
      `M${x} ${y}h${label === "Drums" ? 10 : 19}v5h-${label === "Drums" ? 10 : 19}z`;
  }
  return { label, channels, paths };
});
export function DemoMix() {
  const [mute, setMute] = useState<number[]>([]);
  const [solo, setSolo] = useState<number | null>(null);
  const enabled = lanes.map((_, i) => (solo === null ? !mute.includes(i) : solo === i));
  const { toggle, state, cursor } = useLoop(stems, enabled, (4 * 240) / 93);
  const reset = () => {
    setSolo(null);
    setMute([]);
  };
  return (
    <div className="nt-console" role="group" aria-label="Four-part demo mixer">
      <div className="nt-console-head">
        <PlayExample name="four-bar mix" toggle={toggle} state={state} />
        <div>
          <strong>Alexa’s Song</strong>
          <span>93 BPM · Bars 6–9</span>
        </div>
        <button
          className="nt-revert"
          onClick={reset}
          disabled={solo === null && !mute.length}
          aria-label="Reset mix"
        >
          <RotateCcw size={15} aria-hidden />
          <span>Reset</span>
        </button>
      </div>
      <div className="nt-tracks">
        {lanes.map(({ label, paths, channels }, i) => (
          <div className="nt-lane" key={label}>
            <div className="nt-lane-controls">
              <span title={"MIDI " + channels.join(", ")}>{label}</span>
              <button
                type="button"
                aria-pressed={mute.includes(i)}
                aria-label={"Mute " + label}
                title="Mute"
                onClick={() => {
                  if (solo === i) setSolo(null);
                  setMute((m) => (m.includes(i) ? m.filter((v) => v !== i) : [...m, i]));
                }}
              >
                M
              </button>
              <button
                type="button"
                aria-pressed={solo === i}
                aria-label={"Solo " + label}
                title="Solo"
                onClick={() => {
                  setMute((m) => m.filter((v) => v !== i));
                  setSolo(solo === i ? null : i);
                }}
              >
                S
              </button>
            </div>
            <svg
              aria-hidden="true"
              viewBox="0 0 1000 58"
              preserveAspectRatio="none"
              opacity={enabled[i] ? 1 : 0.18}
            >
              {paths.map((d, j) => (
                <path d={d} key={j} fill="currentColor" opacity={j ? 1 : 0.64} />
              ))}
            </svg>
          </div>
        ))}
        <div aria-hidden className="nt-trace">
          <div ref={cursor} />
        </div>
      </div>
      <div className="nt-console-foot">
        <span>M · Mute &nbsp; S · Solo</span>
        <span role="status">
          {!enabled.some(Boolean)
            ? "All muted"
            : solo !== null
              ? lanes[solo].label + " solo"
              : enabled.filter(Boolean).length + " of 4 parts"}
        </span>
      </div>
      {state === "error" && <ErrorMessage />}
    </div>
  );
}

// A small original click track for comparing the timing of the Rust
// previews. Every mix uses the same drums, levels and one-bar duration.
const bar = 240 / 104;
function pulse(context: AudioContext, ticks: number[], beat: boolean) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(rate * bar), rate);
  const data = buffer.getChannelData(0);
  let seed = 1023;
  for (const start of ticks) {
    const offset = Math.round((start * data.length) / 768);
    const length = Math.min(Math.round(rate * (beat ? 0.31 : 0.079)), data.length - offset);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const time = i / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const value = seed / 2147483648 - 1;
      const sample = beat
        ? 0.52 *
          Math.sin(Math.PI * 2 * (49 * time + 2.25 * (1 - Math.exp(-time * 50)))) *
          Math.exp(-time * 17)
        : (value - last) * 0.13 * Math.exp(-time * 63);
      data[offset + i] += sample * Math.min(1, (length - i) / 120);
      last = value;
    }
  }
  return buffer;
}
const grooves: Prepare = async (context) => [
  pulse(context, [0, 192, 384, 576], true),
  ...rhythms.map((r) => pulse(context, r.ticks, false)),
];
const kicks: Prepare = async (context) => [0, 192, 384, 576].map((t) => pulse(context, [t], true));

export function GrooveLab() {
  const [choice, select] = useState(0);
  const { toggle, state, cursor } = useLoop(
    grooves,
    [true, ...rhythms.map((_, i) => i === choice)],
    bar,
  );
  const selected = rhythms[choice];
  return (
    <div className="nt-console nt-groove-lab">
      <div className="nt-console-head">
        <PlayExample name="groove example" toggle={toggle} state={state} />
        <div>
          <strong>Kick &amp; hi-hat</strong>
          <span>104 BPM · 192 ticks per beat</span>
        </div>
      </div>
      <div className="nt-rhythm">
        {selected.ticks.map((t, i) => (
          <i key={i} style={{ left: (t / 768) * 100 + "%" }} />
        ))}
        <div aria-hidden className="nt-trace">
          <div ref={cursor} />
        </div>
      </div>
      <div className="nt-console-modes" role="group" aria-label="Groove options">
        {rhythms.map((r, i) => (
          <button key={i} aria-pressed={choice === i} onClick={() => select(i)}>
            {r.label}
          </button>
        ))}
      </div>
      <div className="nt-console-foot" role="status">
        {selected.hint}
      </div>
      {state === "error" && <ErrorMessage />}
    </div>
  );
}
export function LoopLab() {
  const [hits, set] = useState([true, true, true, true]);
  const { toggle, state, cursor } = useLoop(kicks, hits, bar);
  return (
    <div className="nt-console nt-loop-lab">
      <div className="nt-console-head">
        <PlayExample name="source loop" toggle={toggle} state={state} />
        <div>
          <strong>Kick loop</strong>
          <span>104 BPM · Four beats</span>
        </div>
        <button
          className="nt-revert"
          onClick={() => set([true, true, true, true])}
          disabled={hits.every(Boolean)}
          aria-label="Reset loop"
        >
          <RotateCcw size={15} aria-hidden />
          <span>Reset</span>
        </button>
      </div>
      <div className="nt-beats" role="group" aria-label="Toggle the kick on each beat">
        {hits.map((h, i) => (
          <button
            key={i}
            aria-label={"Beat " + (i + 1)}
            aria-pressed={h}
            onClick={() => set(hits.map((v, j) => (i === j ? !v : v)))}
          >
            {i + 1}
          </button>
        ))}
        <div aria-hidden className="nt-trace">
          <div ref={cursor} />
        </div>
      </div>
      <div className="nt-repeats" aria-hidden>
        {[0, 1, 2, 3].map((j) => (
          <div key={j}>
            {hits.map((h, i) => (
              <i key={i} data-on={h} />
            ))}
          </div>
        ))}
      </div>
      <div className="nt-console-foot" role="status">
        {hits.filter(Boolean).length} hits per bar × 4 bars = {hits.filter(Boolean).length * 4}{" "}
        played hits
      </div>
      {state === "error" && <ErrorMessage />}
    </div>
  );
}
