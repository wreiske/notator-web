import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PlaybackEngine } from "@/lib/playback/engine";
import type { AtariServiceCounter } from "@/lib/playback/midi-wire";
import { counterSchedule } from "@/lib/playback/recorded-counter";
import { maxRecordingBytes } from "@/lib/playback/timing-recording";
import type { SongData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

const button = "notator-btn min-h-9 rounded px-3 text-xs";

/** Only appears when running status is already enabled. Loading a
 * recording cannot select a device, enable output or start playback. */
export function CounterCheck({
  engine,
  song,
  doc,
  busy,
}: {
  engine: PlaybackEngine;
  song: SongData;
  doc: SonDocument | null;
  busy: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [{ candidate, error }, setCheck] = useState<{
    candidate?: { text: string; counter: AtariServiceCounter };
    error?: string;
  }>({});
  const [reading, setReading] = useState(false);
  const cancelRead = useCallback(() => {
    generation.current++;
  }, []);
  const enabled = engine.getPlaybackTiming().runningStatus;
  useLayoutEffect(() => {
    setReading(false);
    setCheck({});
    return cancelRead;
  }, [doc, song, enabled, engine, cancelRead]);
  if (!doc || !enabled) return null;
  const blocker = busy
    ? "Stop playback and recording to change the counter."
    : engine.counterBlocker();
  const active = engine.getDinCounter();
  const result = candidate?.counter ?? active;
  const read = async (file: File | string) => {
    if (!doc || blocker || reading) return;
    const attempt = ++generation.current;
    setReading(true);
    try {
      const apply = typeof file === "string";
      if (!apply && file.size > maxRecordingBytes)
        throw new Error("Choose a timing recording up to 2 MB.");
      const text = apply ? file : await file.text();
      if (generation.current !== attempt) return;
      const changes = engine.isUsingArrangement()
        ? song.tempoMap
        : doc.patternTempoMap(song.activePatternIndex);
      const counter = await counterSchedule(text, doc.toBytes(), song, changes);
      if (generation.current !== attempt) return;
      if (apply) {
        engine.useDinCounter(counter);
        setCheck({});
      } else setCheck({ candidate: { text, counter } });
    } catch (e) {
      if (generation.current === attempt) {
        setCheck({
          error: e instanceof Error ? e.message : "Could not read the counter.",
        });
      }
    } finally {
      if (generation.current === attempt) setReading(false);
    }
  };
  return (
    <details className="rounded-lg border border-notator-border px-3 py-1">
      <summary className="cursor-pointer py-2 font-semibold">
        Atari running status{active ? " · Recorded counter" : ""}
      </summary>
      <div className="space-y-2 pb-2">
        <p>
          Notator can forget a repeated status byte while it waits between
          notes. To reproduce a 3.21 run, open its <strong>counter.json</strong>{" "}
          with the same song. The check stays on this device.
        </p>
        {result && (
          <dl className="space-y-1 rounded bg-notator-bg p-2 tabular-nums">
            <div className="flex flex-wrap justify-between gap-x-2">
              <dt>Counter at Start</dt>
              <dd>{result.word}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2">
              <dt>Missed timer services</dt>
              <dd>{result.missed.toLocaleString()}</dd>
            </div>
            {result.launchTick !== undefined && (
              <div className="flex flex-wrap justify-between gap-x-2">
                <dt>Timer before Start</dt>
                <dd>
                  {result.launchTick}{" "}
                  {result.launchTick === 1 ? "tick" : "ticks"}
                  {doc.songFlags().midiClockTxOff
                    ? " · Clock off"
                    : result.launchTick >= 2
                      ? " · Position 0 first"
                      : " · Start directly"}
                </dd>
              </div>
            )}
            {result.startup && (
              <div className="flex flex-wrap justify-between gap-x-2">
                <dt>Start rewind</dt>
                <dd>
                  {result.startup.advanced}{" "}
                  {result.startup.advanced === 1 ? "tick" : "ticks"}
                  {" · "}
                  {result.startup.scanMs.toFixed(2)} ms to scan
                </dd>
              </div>
            )}
            {result.startup?.opening && (
              <div className="flex flex-wrap justify-between gap-x-2">
                <dt>File ticks held for the next scan</dt>
                <dd>{result.startup.opening.waitingTicks}</dd>
              </div>
            )}
          </dl>
        )}
        <p role="status" className="text-notator-text-muted">
          {blocker ??
            (reading
              ? "Checking the song and timing…"
              : candidate
                ? "Recording matches. Apply it for DIN timing on Start. A seek or Continue still uses the estimate."
                : active
                  ? "Start uses this recording for DIN timing. Editing notes, changing timing or switching songs clears it."
                  : "Using the estimated counter. Web MIDI always receives complete messages.")}
        </p>
        {!blocker && (
          <div className="flex flex-wrap gap-2">
            <input
              type="file"
              ref={picker}
              accept=".json,application/json"
              className="hidden"
              aria-label="3.21 counter recording"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void read(file);
              }}
            />
            <button
              type="button"
              disabled={reading}
              className={button}
              onClick={() => picker.current?.click()}
            >
              Check counter…
            </button>
            {candidate && (
              <button
                type="button"
                disabled={reading}
                className={button}
                onClick={() => void read(candidate.text)}
              >
                Use recorded counter
              </button>
            )}
            {active && (
              <button
                type="button"
                disabled={reading}
                className={button}
                onClick={() => {
                  engine.useDinCounter();
                  setCheck({});
                  cancelRead();
                }}
              >
                Use estimated counter
              </button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-notator-amber">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
