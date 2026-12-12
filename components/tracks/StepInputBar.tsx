"use client";
import { useLayoutEffect, useState, useRef } from "react";
import {
  QWERTY_MIDI,
  StepEntry,
  stepLengths,
  type StepNote,
  type StepSource,
} from "@/lib/notator/step-input";
import type { StepInputState } from "@/lib/son-parser/types";

export interface StepPort {
  pattern: number;
  track: number;
  send: (status: number, key: number, velocity: number) => void;
  close: () => void;
}

export interface StepHost {
  identity: string;
  blocked: boolean;
  open: (tick?: number) => StepSource;
  connect: (port: StepPort | null) => void;
  audition: (key: number, velocity: number) => void;
  update: (state: StepInputState, note?: StepNote) => void;
}

interface Props {
  host: StepHost;
  tick?: number;
  onDraft?: (note: StepNote) => void;
  compact?: boolean;
}

export function StepInputBar(props: Props) {
  // Changing the document, editor or target always ends the old gesture.
  return (
    <StepPanel
      key={props.host.identity + String(props.host.blocked)}
      {...props}
    />
  );
}

function StepPanel(props: Props) {
  const { host, compact } = props;
  const handlers = useRef(props);
  const [length, setLength] = useState(96);
  const [gate, setGate] = useState(100);
  const [state, setState] = useState<StepInputState | null>(null);
  const [problem, setProblem] = useState("");
  const [label, setLabel] = useState("");
  const active = useRef<StepEntry | null>(null);
  const held = useRef(new Map<string, number>());
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    handlers.current = props;
  });

  function close() {
    if (active.current) handlers.current.host.connect(null);
    active.current = null;
    held.current.clear();
    setState(null);
  }
  function attempt(fn: () => void) {
    setProblem("");
    try {
      fn();
    } catch (e) {
      close();
      setProblem(
        e instanceof Error ? e.message : "Unable to start Step Input.",
      );
    }
  }
  function sync(entry: StepEntry, note?: StepNote) {
    if (note && entry.source.draft) handlers.current.onDraft?.(note);
    setState(entry.state);
    handlers.current.host.update(entry.state, note);
  }
  function send(status: number, key: number, velocity: number) {
    const entry = active.current;
    if (!entry || handlers.current.host.blocked) return;
    attempt(() => {
      const previous = entry.state;
      const note = entry.midi(status, key, velocity);
      if (note || previous.heldChordCount !== entry.state.heldChordCount)
        sync(entry, note);
    });
  }
  function rest() {
    const entry = active.current;
    if (entry)
      attempt(() => {
        entry.rest();
        sync(entry);
      });
  }
  function toggle() {
    if (active.current) {
      close();
      return;
    }
    if (handlers.current.host.blocked) return;
    attempt(() => {
      const { host, tick } = handlers.current;
      const target = host.open(tick);
      const entry = new StepEntry(target, length, gate);
      active.current = entry;
      bar.current?.focus({ preventScroll: true });
      setLabel(`P${target.pattern} · T${target.track + 1}`);
      setState(entry.state);
      host.connect({
        pattern: target.pattern,
        track: target.track,
        send,
        close,
      });
    });
  }
  function change(ticks: number, percent: number) {
    setLength(ticks);
    setGate(percent);
    const entry = active.current;
    if (entry)
      attempt(() => {
        entry.configure(ticks, percent);
        setState(entry.state);
      });
  }
  useLayoutEffect(() => {
    const heldKeys = held.current;
    return () => {
      if (active.current) handlers.current.host.connect(null);
      active.current = null;
      heldKeys.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const down = (e: KeyboardEvent) => {
      const el = e.target;
      if (host.blocked) return;
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        !(el instanceof HTMLElement) ||
        el.isContentEditable ||
        el.closest('input, textarea, select, [role="menu"], [role="combobox"]')
      )
        return;
      const own = bar.current?.closest('dialog, [role="dialog"]');
      const focused = el.closest('dialog, [role="dialog"]');
      if (
        focused !== own &&
        !(
          own &&
          el === document.body &&
          !document.querySelector("dialog[open]")
        )
      )
        return;
      if (e.shiftKey && e.code === "KeyK" && !host.blocked) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) toggle();
        return;
      }
      const entry = active.current;
      if (!entry) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === "Tab") {
        // Keep native focus traversal available on controls and with Shift.
        if (e.shiftKey || el.closest('a, button, [tabindex="0"]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) rest();
        return;
      }
      const k = e.key.toLowerCase();
      const key = QWERTY_MIDI[k];
      if (key === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || held.current.has(k)) return;
      held.current.set(k, key);
      const { channel } = entry.source;
      send(0x90 | (channel & 15), key, 100);
      if (active.current) handlers.current.host.audition(key, 100);
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const key = held.current.get(k);
      if (key === undefined) return;
      held.current.delete(k);
      send(0x80, key, 0);
    };
    const blur = () => {
      held.current.clear();
      if (active.current?.state.heldChordCount) send(0x80, 0, 0);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  });
  return (
    <div
      ref={bar}
      role="group"
      aria-label="Step Input"
      tabIndex={-1}
      className={`flex flex-wrap items-center gap-1.5 text-[11px] ${compact ? "" : "border-b border-notator-border/40 px-2 py-1.5"}`}
    >
      <button
        type="button"
        id="btn-step-input"
        aria-pressed={!!state}
        disabled={host.blocked}
        aria-keyshortcuts="Shift+K"
        title={
          host.blocked
            ? "Stop playback and recording before entering steps"
            : "Step Input · Shift+K"
        }
        className={`notator-btn rounded px-2 py-1 font-semibold ${state ? "border-notator-cyan bg-notator-cyan/15 text-notator-cyan" : ""}`}
        onClick={toggle}
      >
        {state ? "● Step In" : "Step In"}
      </button>
      {state && (
        <>
          <select
            aria-label="Step note length"
            value={length}
            className="rounded border border-notator-border bg-notator-bg px-1 py-1 text-notator-text"
            onChange={(e) => change(Number(e.target.value), gate)}
          >
            {stepLengths.map(([n, name]) => (
              <option key={n} value={n}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Step gate"
            value={gate}
            className="rounded border border-notator-border bg-notator-bg px-1 py-1 text-notator-text"
            onChange={(e) => change(length, Number(e.target.value))}
          >
            <option value={100}>Normal</option>
            {[90, 85, 75, 50, 25].map((n) => (
              <option key={n} value={n}>
                Gate {n}%
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={rest}
            className="notator-btn rounded px-2 py-1"
            title="Insert a rest · Tab"
          >
            Rest
          </button>
          <span
            aria-live="polite"
            className="tabular-nums text-notator-cyan"
            title="File ticks from bar one · gate length / advance"
          >
            {label} · {state.heldChordCount ? "Chord" : "Next"}{" "}
            {state.cursorFileTick} · {state.gateFileTicks}/{state.stepFileTicks}
          </span>
          <span className="text-notator-text-muted">
            MIDI or A–K · Tab rests · Esc exits
          </span>
        </>
      )}
      {problem && (
        <span role="alert" className="text-notator-red">
          {problem}
        </span>
      )}
    </div>
  );
}
