import { useLayoutEffect, useRef, useState } from "react";
import { eventPosition } from "@/lib/notator/event-list";
import type { PlaybackEngine } from "@/lib/playback/engine";
import {
  endingBlocker,
  endingSchedule,
  maxRecordingBytes,
  validateEnding,
} from "@/lib/playback/recorded-ending";
import type { AtariInterruptEnding, SongData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

export interface EndingCheckProps {
  song: SongData;
  doc: SonDocument | null;
  atariEnd: boolean;
  allowEnding: boolean;
  onEnding: (ending?: AtariInterruptEnding) => void;
}

const button = "notator-btn min-h-9 rounded px-3 text-xs";
export function EndingCheck({
  engine,
  song,
  doc,
  atariEnd,
  allowEnding,
  onEnding,
  busy,
}: EndingCheckProps & { engine: PlaybackEngine; busy: boolean }) {
  const request = useRef(0),
    picker = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<AtariInterruptEnding>();
  const [error, setError] = useState("");
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [doc],
  );
  if (!doc || !song.atariStop) return null;
  const { lastTick, pollAfter } = song.atariStop;
  const scale = song.fileTickScale;
  const position = (tick: number) =>
    eventPosition(tick * scale, scale, song.signatures);
  const recorded = engine.getRecordedLimit();
  const earlier =
    engine.getArrangeMode() &&
    song.stopTick != null &&
    song.stopTick <= pollAfter;
  const blocker = busy
    ? "Stop playback and recording before loading timer input."
    : endingBlocker(song, engine, allowEnding);
  async function check(file: File) {
    if (!doc) return;
    const id = ++request.current;
    setResult(undefined);
    setError("");
    try {
      if (file.size > maxRecordingBytes)
        throw new Error("Choose a timing recording up to 2 MB.");
      const text = await file.text();
      if (id !== request.current) return;
      const input = await endingSchedule(text, doc.toBytes());
      if (id !== request.current) return;
      const candidate = doc.interruptEnding(input);
      validateEnding(song, candidate);
      setResult(candidate);
    } catch (e) {
      if (id === request.current)
        setError(
          e instanceof Error ? e.message : "Could not read this timing input.",
        );
    }
  }
  const rows: [string, number][] = [
    ["Screen checks after", pollAfter],
    ["Timer check", lastTick],
  ];
  if (engine.getArrangeMode() && song.stopTick != null)
    rows.push(["Saved Stop", song.stopTick]);
  if (recorded != null) rows.push(["Active last tick", recorded]);
  if (result)
    rows.push(
      ["Recorded clock", result.liveTick],
      ["Last event scan", result.lastTick],
    );
  return (
    <details className="rounded-lg border border-notator-border px-3 py-1">
      <summary className="cursor-pointer py-2 font-semibold">
        Atari playback limit
      </summary>
      <div className="space-y-2 pb-2">
        <p>
          {earlier
            ? "The saved Stop comes first."
            : recorded != null
              ? "Using the last event scan from a recording."
              : atariEnd
                ? "Using the fixed timer check."
                : "Atari limit uses the timer check. The current playback setting leaves it off."}{" "}
          Positions use the song’s meter and {192 * scale} ticks per quarter.
        </p>
        <dl className="space-y-1 rounded bg-notator-bg p-2">
          {rows.map(([label, tick]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-2">
              <dt className="text-notator-text-muted">{label}</dt>
              <dd className="tabular-nums">{position(tick)}</dd>
            </div>
          ))}
        </dl>
        <p>
          The Atari could stop early when it drew the screen or finish a little
          later while opening a new row. The .SON doesn’t record those delays.
        </p>
        {recorded != null && (
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => onEnding()}
          >
            Use fixed limit
          </button>
        )}
        {!earlier && (
          <>
            <p className="text-notator-text-muted">
              {blocker || (
                <>
                  With an emulator recording, choose{" "}
                  <strong>ending.json</strong> from the same song. This checks
                  the timing locally.{" "}
                  <a
                    className="underline"
                    href="https://github.com/wreiske/notator-web/blob/main/tools/oracle/321.md#recorded-playback-limits"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Capture instructions
                  </a>
                </>
              )}
            </p>
            {!blocker && (
              <div className="flex flex-wrap gap-2">
                <input
                  type="file"
                  aria-label="Atari timing input"
                  ref={picker}
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void check(file);
                    e.target.value = "";
                  }}
                />
                <button
                  className={button}
                  type="button"
                  onClick={() => picker.current?.click()}
                >
                  Check recording…
                </button>
                {result && (
                  <button
                    className={button}
                    type="button"
                    onClick={() => onEnding(result)}
                  >
                    Use recorded end
                  </button>
                )}
              </div>
            )}
            {result && !blocker && (
              <p role="status">
                {result.displayStop ? "Screen stop" : "Interrupt stop"} ·{" "}
                {Math.abs(result.lastTick - lastTick) * scale} file ticks{" "}
                {result.lastTick < lastTick
                  ? "before"
                  : result.lastTick > lastTick
                    ? "after"
                    : "from"}{" "}
                the fixed check. This choice changes the session only. A music
                edit or timing change clears it.
              </p>
            )}
            {error && (
              <p role="alert" className="text-notator-amber">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
