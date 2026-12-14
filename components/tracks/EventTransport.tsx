"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import {
  Pause,
  Play,
  SkipBack,
  Square,
  LocateFixed,
  Crosshair,
} from "lucide-react";
import type { PlaybackDisplay } from "@/components/transport/PlaybackDisplay";
import type { EventInfo, SignatureChange } from "@/lib/son-parser/types";
import { eventPosition } from "@/lib/notator/event-list";
import {
  eventCueTick,
  eventSourceTick,
  type EventTimeline,
} from "@/lib/notator/event-playback";

export interface EventPlayback {
  display: PlaybackDisplay;
  timeline: EventTimeline;
  selectChain: (chain: number) => void;
  playing: boolean;
  muted: boolean;
  soloed: boolean;
  blocked: boolean;
  arrange?: { enabled: boolean; toggle: () => void };
  toggleMute: () => void;
  toggleSolo: () => void;
  start: () => void;
  cont: () => void;
  stop: () => void;
  cue: (
    songTick: number,
    held: boolean,
  ) => { slide: (dy: number) => number; release: () => void } | undefined;
  preview: (event: EventInfo) => void;
}

const empty = () => () => {};
export function useEventTick(playback?: EventPlayback) {
  return useSyncExternalStore(
    playback?.display.subscribe ?? empty,
    () =>
      playback
        ? eventSourceTick(playback.timeline, playback.display.snapshot().song)
        : null,
    () => null,
  );
}

function Counter({
  playback,
  signatures,
}: {
  playback: EventPlayback;
  signatures: SignatureChange[];
}) {
  const tick = useEventTick(playback);
  return (
    <span
      className="w-[15ch] shrink-0 overflow-hidden rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-center font-mono text-notator-cyan tabular-nums"
      title="Source position in this track"
    >
      {tick == null
        ? "Off pattern"
        : eventPosition(Math.floor(tick), playback.timeline.scale, signatures)}
    </span>
  );
}

export function eventTransportKey(code: string) {
  switch (code) {
    case "KeyA":
      return "arrange";
    case "Numpad0":
    case "Digit0":
      return "start";
    case "NumpadEnter":
      return "stop";
    case "Period":
    case "NumpadDecimal":
      return "cont";
    case "Backslash":
    case "IntlBackslash":
      return "cue";
    case "KeyL":
      return "catch";
    case "KeyO":
      return "solo";
    case "KeyM":
      return "mute";
  }
}

export function cuePosition(playback: EventPlayback, event?: EventInfo) {
  return event
    ? eventCueTick(
        playback.timeline,
        playback.display.snapshot().song,
        event.fileTick,
      )
    : null;
}

type Gesture = {
  id: number;
  x: number;
  y: number;
  row: number;
  offset: number;
  held?: ReturnType<EventPlayback["cue"]>;
};
interface Props {
  playback: EventPlayback;
  signatures: SignatureChange[];
  focused?: EventInfo;
  visible: EventInfo[];
  catching: boolean;
  locate: (index: number) => void;
  act: (action: NonNullable<ReturnType<typeof eventTransportKey>>) => void;
  follow: () => void;
}

const button =
  "notator-btn inline-flex h-7 items-center justify-center gap-1 rounded px-2 text-[11px] disabled:opacity-40";
const toggle =
  button + " aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan";
export function EventTransport({
  playback,
  signatures,
  focused,
  visible,
  catching,
  locate,
  act,
  follow,
}: Props) {
  const { playing, blocked } = playback;
  const [tempo, setTempo] = useState<number>();
  const gesture = useRef<Gesture | null>(null);
  const skipClick = useRef(false);
  const unavailable = cuePosition(playback, focused) == null;
  function finish() {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.held) {
      g.held.release();
      setTempo(undefined);
    }
  }
  useEffect(() => {
    function cancel() {
      skipClick.current = true;
      finish();
    }
    function visibility() {
      if (document.hidden) cancel();
    }
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", visibility);
      const prev = gesture.current;
      gesture.current = null;
      prev?.held?.release();
    };
  }, []);
  function begin(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || gesture.current || ![0, 2].includes(e.button)) return;
    const right = e.button === 2;
    skipClick.current = right;
    if (blocked || !focused || (!right && playing)) return;
    const pos = cuePosition(playback, focused);
    if (right && pos == null) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const held = right && pos != null ? playback.cue(pos, true) : undefined;
    if (right && !held) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      return;
    }
    if (held) follow();
    gesture.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      row: visible.indexOf(focused),
      offset: 0,
      held,
    };
  }
  function drag(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dy = e.clientY - g.y,
      dx = e.clientX - g.x;
    if (g.held) {
      setTempo(g.held.slide(dy));
      return;
    }
    const offset = Math.trunc((Math.abs(dx) > Math.abs(dy) ? dx : dy) / 8);
    if (g.offset === offset) return;
    skipClick.current = true;
    const row = (n: number) =>
      Math.min(visible.length - 1, Math.max(0, g.row + n));
    const before = row(g.offset);
    g.offset = offset;
    const at = row(offset);
    const event = visible[at];
    if (!event || at === before) return;
    locate(event.index);
    playback.preview(event);
  }
  return (
    <div
      className="ml-auto flex shrink-0 items-center gap-1 pl-3"
      role="group"
      aria-label="Event playback"
    >
      {playback.timeline.choices && (
        <select
          aria-label="Monitor arrangement chain"
          className="h-7 rounded border border-notator-border bg-notator-bg px-1 text-notator-text"
          title="Follow one copy of this pattern. Auto follows the first active chain."
          value={playback.timeline.chain}
          onChange={(event) => {
            playback.selectChain(Number(event.target.value));
            follow();
          }}
        >
          {Array.from(playback.timeline.choices.keys())
            .sort((a, b) => a - b)
            .map((n) => (
              <option value={n} key={n}>
                {n < 0 ? "Auto" : "Chain " + "ABCD"[n]}
              </option>
            ))}
        </select>
      )}
      <Counter playback={playback} signatures={signatures} />
      {playback.arrange && (
        <button
          type="button"
          className={toggle}
          aria-keyshortcuts="A"
          aria-pressed={playback.arrange.enabled}
          disabled={blocked}
          title="Switch between Arrange and this pattern · A"
          onClick={() => act("arrange")}
        >
          Arrange
        </button>
      )}
      <button
        type="button"
        className={button}
        disabled={blocked}
        title="Start · 0"
        aria-label="Start"
        aria-keyshortcuts="0"
        onClick={() => act("start")}
      >
        <SkipBack size={13} />
      </button>
      <button
        type="button"
        className={button}
        disabled={blocked && !playing}
        title="Continue or pause · ."
        aria-label={playing ? "Pause" : "Continue"}
        aria-keyshortcuts="."
        onClick={() => act("cont")}
      >
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <button
        type="button"
        className={button}
        title="Stop · Numpad Enter"
        aria-label="Stop"
        onClick={() => act("stop")}
      >
        <Square size={12} />
      </button>
      <button
        type="button"
        className={
          button + " min-w-20 touch-none select-none text-notator-accent"
        }
        aria-label="Cue"
        aria-keyshortcuts="\"
        disabled={blocked || (!playing && unavailable)}
        title={
          unavailable && !playing
            ? "Select an event within the playing part of the track"
            : "Cue from this event (\\). Drag to audition rows. Hold the right button and drag vertically for temporary tempo."
        }
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={begin}
        onPointerMove={drag}
        onPointerUp={(e) => {
          if (gesture.current?.id === e.pointerId) finish();
        }}
        onPointerCancel={() => {
          skipClick.current = true;
          finish();
        }}
        onLostPointerCapture={finish}
        onClick={(e) => {
          if (!skipClick.current || !e.detail) act("cue");
          skipClick.current = false;
        }}
      >
        <Crosshair size={13} />
        {tempo == null ? "Cue · \\" : Math.round(tempo) + " BPM"}
      </button>
      <button
        type="button"
        className={toggle}
        aria-pressed={catching}
        aria-keyshortcuts="L"
        title="Follow this track · L"
        onClick={() => act("catch")}
      >
        <LocateFixed size={13} />
        Catch
      </button>
      <button
        type="button"
        className={
          button +
          " aria-pressed:text-notator-amber aria-pressed:border-notator-amber"
        }
        aria-keyshortcuts="O"
        aria-pressed={playback.soloed}
        onClick={() => act("solo")}
        title="Solo this track · O"
      >
        Solo
      </button>
      <button
        type="button"
        className={
          button +
          " aria-pressed:text-notator-red aria-pressed:border-notator-red"
        }
        aria-keyshortcuts="M"
        aria-pressed={playback.muted}
        onClick={() => act("mute")}
        title="Mute this track · M"
      >
        Mute
      </button>
    </div>
  );
}
