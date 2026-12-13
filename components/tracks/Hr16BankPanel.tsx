"use client";

import { useEffect, useRef, useState } from "react";
import {
  hrKit,
  hrProfile,
  hrSlot,
  hrSongInfo,
  hrSound,
  type Hr16Library,
  type Hr16Pattern,
} from "@/lib/midi/hr16";
import { hrPreview, playHrPreview } from "@/lib/midi/hr16-preview";
import { downloadMidi } from "@/lib/midi/midi-file-export";
import { SynthFallback } from "@/lib/midi/synth-fallback";

import { BankAudition, type BankActions } from "./BankAudition";
import type { BankHint } from "@/lib/midi/device-setup";
import type { SongData } from "@/lib/son-parser/types";

export type Hr16Export = (
  index: number,
  slot: number,
  song: boolean,
  number: number,
) => Uint8Array | Promise<Uint8Array>;
interface Props {
  library: Hr16Library;
  exportMidi?: Hr16Export;
  source?: SongData;
  actions?: BankActions;
  hint?: BankHint;
  companion?: string;
}

const button =
  "rounded-md border border-notator-border bg-notator-bg px-2.5 py-1.5 font-semibold hover:border-notator-accent disabled:cursor-not-allowed disabled:opacity-50";
const percent = (x: number) => String(x * 100) + "%";

function Rhythm({ pattern }: { pattern: Hr16Pattern }) {
  const width = 768,
    height = 16 * 10;
  const paths = Array.from({ length: 8 }, () => "");
  for (const h of pattern.hits) {
    paths[h.dynamic] +=
      "M" +
      ((h.clock * width) / pattern.clocks).toFixed(2) +
      " " +
      (h.pad * 10 + 1) +
      "v8";
  }
  const beats = pattern.clocks / 96;
  const step = Math.max(1, Math.ceil(beats / 64));
  return (
    <svg
      role="img"
      aria-label={
        pattern.hits.length +
        " hits across " +
        Number(beats.toFixed(3)) +
        " beats"
      }
      viewBox={"0 0 " + width + " " + height}
      preserveAspectRatio="none"
      className="block h-36 w-full rounded bg-notator-bg"
    >
      {Array.from({ length: Math.ceil(beats / step) }, (_, i) => {
        const x = (i * step * width) / beats;
        return (
          <path
            key={i}
            d={"M" + x + " 0v" + height}
            stroke="currentColor"
            opacity={(i * step) % 4 === 0 ? 0.25 : 0.1}
          />
        );
      })}
      {paths.map((d, i) =>
        d ? (
          <path
            key={i}
            d={d}
            className="text-notator-cyan"
            stroke="currentColor"
            strokeWidth={3}
            opacity={0.32 + i * 0.095}
          />
        ) : null,
      )}
    </svg>
  );
}

function BankBrowser({ library, exportMidi, source, actions, hint }: Props) {
  const { memory: m, song } = library;
  const candidate = m.patterns.find((p) => p.number === hint?.program);
  const selected = library.selected ?? candidate?.number;
  const [value, setValue] = useState(() =>
    song !== undefined && m.songs.some((s) => s.number === song)
      ? "s" + song
      : selected !== undefined
        ? "p" + selected
        : m.patterns.length
          ? "p" +
            (m.patterns.find((p) => p.hits.length) ?? m.patterns[0]).number
          : "s" + m.songs[0]?.number,
  );
  const [active, setActive] = useState<"loading" | "playing" | null>(null);
  const [error, setError] = useState("");
  const audio = useRef<SynthFallback | null>(null);
  const playhead = useRef<HTMLDivElement | null>(null);
  const status = useRef<HTMLSpanElement | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const id = useRef<symbol | null>(null);
  const saving = useRef<symbol | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  function stop() {
    id.current = null;
    cancel.current?.();
    cancel.current = null;
    audio.current?.panic();
    setActive(null);
    if (playhead.current) playhead.current.style.left = "0%";
    if (status.current) status.current.textContent = "";
  }
  useEffect(() => {
    const inspector = root.current?.closest(
      "#setup-inspector, #companion-banks",
    );
    const close = () => {
      if (!inspector?.hasAttribute("open")) stop();
    };
    inspector?.addEventListener("toggle", close);
    return () => {
      inspector?.removeEventListener("toggle", close);
      saving.current = null;
      id.current = null;
      cancel.current?.();
      audio.current?.destroy();
      audio.current = null;
    };
  }, []);
  const n = Number(value.slice(1));
  const p = value.startsWith("p")
    ? m.patterns.find((p) => p.number === n)
    : undefined;
  const s = value.startsWith("s")
    ? m.songs.find((s) => s.number === n)
    : undefined;
  const item = p ?? s;
  if (!item) return <p className="px-3 pb-2">No readable patterns or songs.</p>;
  const info = hrSongInfo(m, s ?? { number: 0, steps: [n] });
  const kit = p ? hrKit(m, p) : undefined;
  function choose(next: string) {
    stop();
    setError("");
    saving.current = null;
    setValue(next);
  }
  async function download() {
    if (!exportMidi) return;
    const token = Symbol();
    saving.current = token;
    try {
      setError("");
      const bytes = await exportMidi(library.index, library.slot, !!s, n);
      if (saving.current === token)
        downloadMidi(
          bytes,
          "HR16-" + (s ? "song-" : "pattern-") + hrSlot(n) + ".mid",
        );
    } catch (e) {
      if (saving.current === token)
        setError(e instanceof Error ? e.message : "Could not export MIDI.");
    }
  }
  async function play(pad?: number) {
    stop();
    setError("");
    if (!item) return;
    const token = Symbol();
    id.current = token;
    const synth = (audio.current ??= new SynthFallback());
    setActive("loading");
    try {
      const plan = hrPreview(m, item, pad);
      await synth.init();
      if (token !== id.current) return;
      await synth.preloadForSong([], plan.samples);
      if (token !== id.current) return;
      setActive("playing");
      cancel.current = playHrPreview(
        synth,
        plan,
        (slot, pos) => {
          if (status.current)
            status.current.textContent =
              pad !== undefined
                ? "Pad " + (pad + 1)
                : "Pattern " + hrSlot(slot);
          if (playhead.current && pad === undefined)
            playhead.current.style.left = percent(pos);
        },
        () => {
          setActive(null);
          if (playhead.current) playhead.current.style.left = "0%";
          if (status.current) status.current.textContent = "";
        },
      );
    } catch {
      if (token === id.current) {
        stop();
        setError("Audio preview unavailable.");
      }
    }
  }
  const staged =
    p &&
    hrProfile(
      m,
      p,
      hint?.port ?? library.port,
      hint?.channel ?? (m.channel ? m.channel - 1 : 9),
    );
  const totals = Array<number>(16).fill(0);
  for (const hit of p?.hits ?? []) totals[hit.pad]++;
  return (
    <div ref={root} className="space-y-2 px-3 pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="HR-16 pattern or song"
          className="min-w-0 max-w-full rounded border border-notator-border bg-notator-bg px-2 py-1.5"
          value={value}
          onChange={(e) => choose(e.target.value)}
        >
          {!!m.patterns.length && (
            <optgroup label="Patterns">
              {m.patterns.map((row) => (
                <option key={row.number} value={"p" + row.number}>
                  Pattern {hrSlot(row.number)} · {row.hits.length} hits
                  {row.number === library.selected
                    ? " · Selected"
                    : row.number === candidate?.number
                      ? " · Song PC"
                      : ""}
                </option>
              ))}
            </optgroup>
          )}
          {!!m.songs.length && (
            <optgroup label="Songs">
              {m.songs.map((row) => (
                <option key={row.number} value={"s" + row.number}>
                  Song {hrSlot(row.number)} · {row.steps.length} steps
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button
          type="button"
          className={button + " text-notator-cyan"}
          onClick={() => (active ? stop() : void play())}
          disabled={!active && (!!info.reason || !info.hits)}
        >
          {active === "playing"
            ? "■ Stop"
            : active
              ? "Cancel loading"
              : "▶ Preview"}
        </button>
        {exportMidi && (
          <button
            type="button"
            className={button}
            onClick={download}
            disabled={!!info.reason}
          >
            Save MIDI
          </button>
        )}
        <span ref={status} className="font-mono text-notator-cyan" />
      </div>
      {info.reason ? (
        <p className="text-notator-amber">{info.reason}</p>
      ) : (
        <p className="tabular-nums text-notator-text-muted">
          {info.hits} hits · {Number(info.seconds.toFixed(2))} s · {m.tempo} BPM
          {p ? " · " + p.clocks + " clocks at 96 per beat" : " · One pass"}
        </p>
      )}
      {actions && p && (
        <BankAudition
          key={p.number}
          source={source}
          actions={actions}
          beforePlay={stop}
          parts={staged ? [staged] : []}
        />
      )}
      {error && (
        <p role="alert" className="text-notator-amber">
          {error}
        </p>
      )}
      {s && (
        <div className="flex max-h-48 flex-wrap items-center gap-1 overflow-auto">
          {s.steps.map((step, i) =>
            step >= 100 ? (
              <span className="px-1 font-semibold text-notator-amber" key={i}>
                {step - 50}%
              </span>
            ) : (
              <button
                type="button"
                key={i}
                className={button + " font-mono"}
                aria-label={
                  "Step " + (i + 1) + ", inspect pattern " + hrSlot(step)
                }
                disabled={!m.patterns.some((p) => p.number === step)}
                onClick={() => choose("p" + step)}
              >
                {hrSlot(step)}
              </button>
            ),
          )}
        </div>
      )}
      {p && kit && (
        <>
          {p.clocks !== p.storedBeats * 96 && (
            <p className="text-notator-text-muted">
              The header reads {p.storedBeats}. The clock stream loops after{" "}
              {Number((p.clocks / 96).toFixed(3))} beats.
            </p>
          )}
          <div className="relative overflow-hidden">
            <Rhythm pattern={p} />
            <div
              ref={playhead}
              className="pointer-events-none absolute inset-y-0 left-0 w-px bg-notator-accent"
            />
          </div>
          <p className="text-notator-text-muted">
            {kit.original
              ? m.version
                ? "HR-16 factory layout."
                : "Firmware unknown. Voice suggestions assume the original HR-16 layout."
              : "Voice ROM unconfirmed. Suggestions use pad roles."}{" "}
            Click a pad to listen.
          </p>
          <div className="max-h-64 overflow-auto rounded-md border border-notator-border">
            <table className="w-full whitespace-nowrap text-left tabular-nums">
              <thead className="sticky top-0 z-10 bg-notator-bg text-notator-text-muted">
                <tr>
                  {[
                    "Pad",
                    "Hits",
                    "Key",
                    "Voice",
                    "GM preview",
                    "Level",
                    "Pan",
                    "Tune",
                    "Out",
                  ].map((label) => (
                    <th key={label} className="px-2 py-1.5">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {kit.triggers.map((t, i) => {
                  const pad = p.pads[i];
                  return (
                    <tr
                      key={i}
                      className="border-t border-notator-border hover:bg-notator-bg"
                    >
                      <th scope="row" className="px-2">
                        <button
                          type="button"
                          className="py-1.5 text-notator-cyan hover:underline"
                          onClick={() => void play(i)}
                        >
                          ▶ {t.label}
                        </button>
                      </th>
                      {[
                        totals[i],
                        t.note,
                        hrSlot(pad.voice),
                        t.gm !== undefined
                          ? t.gm + " " + hrSound(t.gm)
                          : "Original key",
                        pad.volume,
                        ["L3", "L2", "L1", "C", "R1", "R2", "R3"][pad.pan],
                        pad.tune,
                        pad.output,
                      ].map((cell, j) => (
                        <td className="px-2" key={j}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="text-notator-text-muted">
        Preview uses GM approximations, saved levels and pan. Tuning and output
        pairs are shown for reference. MIDI saves use original keys on channel{" "}
        {m.channel || 10} with no SysEx.
      </p>
    </div>
  );
}

export function Hr16BankPanel(props: Props) {
  const { library, hint, companion } = props;
  const [open, setOpen] = useState(false);
  const { memory: m, selected, reason, scheduled } = library;
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-notator-border bg-notator-panel">
      <div className="space-y-1 p-3">
        <h3 className="text-sm font-semibold">
          {companion && companion + " · "}Alesis HR-16
          {m.version?.startsWith("B") ? "B" : ""} · Port{" "}
          {String.fromCharCode(65 + library.port)} ·{" "}
          {m.channel ? "Ch " + m.channel : "Omni"}
        </h3>
        <p className="text-notator-text-muted">
          {m.patterns.length} patterns · {m.songs.length} songs ·{" "}
          {companion
            ? "Local bank"
            : scheduled
              ? "In arrangement"
              : "Stored setup"}{" "}
          · {m.receive ? "Triggers on" : "Triggers off"} ·{" "}
          {["MIDI + internal", "Internal", "Tape"][m.clock]} clock
        </p>
        {selected !== undefined && (
          <p className="font-semibold text-notator-cyan">
            {library.inferred ? "Likely pattern" : "Selected pattern"}{" "}
            {hrSlot(selected)} ·{" "}
            {library.inferred ? "Program change" : "SysEx selection"}
          </p>
        )}
        {hint && (
          <p className="text-notator-cyan">
            Song PC {hint.program} · Port {String.fromCharCode(65 + hint.port)}{" "}
            · Ch {hint.channel + 1}.{" "}
            {m.patterns.some((p) => p.number === hint.program)
              ? "Try pattern " +
                hrSlot(hint.program) +
                " and check the pad assignments."
              : "No matching pattern. Select a kit below."}
          </p>
        )}
        {hint &&
          m.songs.some((s) => s.number === hint.program && s.steps.length) && (
            <p className="text-notator-amber">
              That number also selects a drum song in Song mode.
            </p>
          )}
        {companion && (!m.programSelect || m.manual || !m.receive) && (
          <p className="text-notator-amber">
            {m.manual && "Manual Voice/Tune/Mix is enabled. "}
            {!m.programSelect && "Program selection is off. "}
            {!m.receive && "MIDI triggers are off. "}Preview uses the stored
            kit.
          </p>
        )}
        {reason && !companion && <p className="text-notator-amber">{reason}</p>}
        {!!m.invalidPatterns.length && (
          <p className="text-notator-amber">
            Skipped damaged patterns {m.invalidPatterns.map(hrSlot).join(", ")}.
          </p>
        )}
        {!!m.invalidSongs.length && (
          <p className="text-notator-amber">
            Skipped damaged songs {m.invalidSongs.map(hrSlot).join(", ")}.
          </p>
        )}
      </div>
      <details
        className="border-t border-notator-border"
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary className="cursor-pointer px-3 py-2 text-notator-accent">
          Browse kits, patterns and drum songs
        </summary>
        {open && <BankBrowser {...props} />}
      </details>
    </section>
  );
}
