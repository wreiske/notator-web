"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  TapeInput,
  planStripe,
  saveStripe,
  type TapeStatus,
} from "@/lib/midi/ltc";
import type { RefTrackData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

const button =
  "notator-btn rounded border-notator-border bg-notator-bg px-3 py-1.5 text-xs disabled:opacity-50";
const field =
  "min-w-0 rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text";
const standards = ["24 fps", "25 fps", "29.97 drop", "30 fps"];

export function Monitor({ status }: { status: TapeStatus }) {
  const level = Math.max(0, Math.min(1, status.peak || 0));
  const db = Math.round(Math.log10(level) * 20);
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs tabular-nums">
      <div
        className="h-2 w-14 shrink-0 overflow-hidden rounded-sm bg-notator-bg sm:w-20"
        role="meter"
        aria-label="Timecode input level in dBFS"
        aria-valuemin={-60}
        aria-valuemax={0}
        aria-valuenow={Math.max(-60, db)}
      >
        <div
          className={
            level > 0.96 ? "h-full bg-notator-red" : "h-full bg-notator-green"
          }
          style={{ width: Math.max(0, 100 + (db * 100) / 60) + "%" }}
        />
      </div>
      <span className="hidden w-14 sm:block">
        {level ? db + " dB" : "Silent"}
      </span>
      <span className="w-[12ch] shrink-0 font-mono">
        {status.position ||
          (status.phase === "opening" ? "Opening…" : "No lock")}
      </span>
      {status.speed && (
        <span className="hidden sm:block">
          {Math.round(status.speed * 1000) / 10}%
        </span>
      )}
    </div>
  );
}

export function TapeBar({
  input,
  onOpen,
}: {
  input: TapeInput;
  onOpen: () => void;
}) {
  const status = useSyncExternalStore(input.subscribe, input.get, input.get);
  if (status.phase === "off") return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-notator-border bg-notator-panel px-2 py-1 text-xs text-notator-text">
      <button
        type="button"
        onClick={onOpen}
        className="font-semibold text-notator-cyan"
        title={status.trigger ? "Human Touch settings" : "Tape sync settings"}
      >
        ● {status.trigger ? "Hits" : "LTC"}
      </button>
      <Monitor status={status} />
      <span className="hidden truncate text-notator-text-dim md:block">
        {status.message || status.device}
      </span>
      <button
        type="button"
        onClick={() => input.stop()}
        className="ml-auto shrink-0 rounded border border-notator-border px-2 py-1 font-medium hover:bg-notator-surface"
      >
        Stop input
      </button>
    </div>
  );
}

export function useAudioDevices(phase: TapeStatus["phase"]) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let mounted = true;
    const refresh = () =>
      void media
        .enumerateDevices()
        .then((entries) => {
          if (mounted)
            setDevices(
              entries.filter(
                (d) =>
                  d.kind === "audioinput" &&
                  d.deviceId &&
                  d.deviceId !== "default",
              ),
            );
        })
        .catch(() => {});
    refresh();
    media.addEventListener?.("devicechange", refresh);
    return () => {
      mounted = false;
      media.removeEventListener?.("devicechange", refresh);
    };
  }, [phase]);
  return devices;
}

export function TapeSync({
  input,
  doc,
  reference,
  indexed,
  following,
  playing,
  setFollow,
  start,
  openRef,
}: {
  input: TapeInput;
  doc: SonDocument;
  reference: RefTrackData | null;
  indexed: boolean;
  following: boolean;
  playing: boolean;
  setFollow: (value: boolean) => void;
  start: (device: string, channel: number) => void;
  openRef: () => void;
}) {
  const status = useSyncExternalStore(input.subscribe, input.get, input.get);
  const [device, setDevice] = useState("");
  const devices = useAudioDevices(status.phase);
  const [channel, setChannel] = useState(0);
  const [rate, setRate] = useState(48000);
  const [roll, setRoll] = useState(3);
  const [result, setResult] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const job = useRef<AbortController | null>(null);
  const active = status.phase !== "off";
  const busy = progress !== null;
  useEffect(
    () => () => {
      job.current?.abort();
      job.current = null;
    },
    [doc],
  );
  if (!indexed || !reference)
    return (
      <div className="space-y-3 rounded border border-notator-border bg-notator-surface p-4 text-xs">
        <p>
          Create or load a Sync Reference with increasing timecode positions to
          follow tape or export a timecode WAV.
        </p>
        <button type="button" className={button} onClick={openRef}>
          Open Sync Ref
        </button>
      </div>
    );
  const ref = reference;
  const code = ref.header.fpsCode;
  let stripe = null;
  let error = "";
  try {
    stripe = planStripe(doc, ref, rate, roll);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const write = async () => {
    if (!stripe || job.current) return;
    const controller = (job.current = new AbortController());
    setResult("");
    setProgress(0);
    try {
      await saveStripe(
        doc,
        stripe,
        ref.header.name,
        controller.signal,
        setProgress,
      );
      if (job.current === controller) setResult("Timecode WAV ready.");
    } catch (e) {
      if (job.current === controller)
        setResult(
          e instanceof Error && e.name === "AbortError"
            ? "Export cancelled."
            : e instanceof Error
              ? e.message
              : String(e),
        );
    } finally {
      if (job.current === controller) {
        job.current = null;
        setProgress(null);
      }
    }
  };
  return (
    <div className="space-y-3 text-xs text-notator-text">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong>
          {ref.header.name || "Sync Reference"} · {standards[code]}
        </strong>
        <span className="font-mono">
          {doc.formatTimecode(code, ref.events[0].smpteSubframes!)} –{" "}
          {doc.formatTimecode(code, ref.events.at(-1)!.smpteSubframes!)}
        </span>
      </div>
      <section className="space-y-3 rounded border border-notator-border bg-notator-surface p-3">
        <h3 className="font-semibold">Follow an LTC audio signal</h3>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={following}
            disabled={playing || active}
            onChange={(e) => setFollow(e.target.checked)}
          />
          Follow timecode for this song
        </label>
        {active ? (
          <div className="space-y-2">
            <div className="truncate">
              {status.trigger ? "Human Touch is active" : status.phase === "opening"
                ? "Waiting for audio permission…"
                : status.device +
                  " · " +
                  (status.input ? "Right" : "Left / mono")}
            </div>
            <Monitor status={status} />
            <button
              type="button"
              className={button}
              onClick={() => input.stop()}
            >
              {status.phase === "opening" ? "Cancel" : "Stop input"}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-0 flex-1 gap-1">
              Audio input
              <select
                className={field}
                value={device}
                onChange={(e) => setDevice(e.target.value)}
              >
                <option value="">System default</option>
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Input " + (i + 1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Channel
              <select
                className={field}
                value={channel}
                onChange={(e) => setChannel(Number(e.target.value))}
              >
                <option value={0}>Left / mono</option>
                <option value={1}>Right</option>
              </select>
            </label>
            <button
              type="button"
              className={button + " text-notator-cyan"}
              disabled={playing || !following}
              onClick={() => start(device, channel)}
            >
              Enable input
            </button>
          </div>
        )}
        {status.message && (
          <p role="status" className="text-notator-accent">
            {status.message}
          </p>
        )}
        <p className="text-[11px] leading-relaxed text-notator-text-dim">
          {playing && !active ? "Stop playback to connect. " : ""}Audio stays on
          this device. Enabling input requests microphone access and lets tape
          start playback. Input stays on after you close this panel. Stop input
          to return to MIDI Time Code on ST In.
        </p>
      </section>
      <section className="space-y-3 rounded border border-notator-border bg-notator-surface p-3">
        <h3 className="font-semibold">Export a timecode WAV</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            Sample rate
            <select
              disabled={busy}
              className={field}
              value={rate}
              onChange={(e) => {
                setRate(Number(e.target.value));
                setResult("");
              }}
            >
              {[44100, 48000, 96000].map((v) => (
                <option key={v} value={v}>
                  {v / 1000} kHz
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Pre & post-roll
            <select
              disabled={busy}
              className={field}
              value={roll}
              onChange={(e) => {
                setRoll(Number(e.target.value));
                setResult("");
              }}
            >
              {[0, 1, 3, 5, 10, 30].map((v) => (
                <option key={v} value={v}>
                  {v} seconds
                </option>
              ))}
            </select>
          </label>
          {busy ? (
            <button
              type="button"
              className={button}
              onClick={() => job.current?.abort()}
            >
              Cancel · {Math.round(progress * 100)}%
            </button>
          ) : (
            <button
              type="button"
              className={button + " text-notator-cyan"}
              disabled={!stripe}
              onClick={() => void write()}
            >
              Save WAV…
            </button>
          )}
        </div>
        {stripe && (
          <p>
            Starts at{" "}
            <span className="font-mono">
              {doc.formatTimecode(code, stripe.first * 80)}
            </span>{" "}
            · 16-bit mono · {(stripe.samples / rate).toFixed(1)} s ·{" "}
            {((stripe.samples * 2 + 44) / 1000000).toFixed(1)} MB
          </p>
        )}
        {(error || result) && (
          <p role="status" className="text-notator-cyan">
            {error || result}
          </p>
        )}
        <p className="text-[11px] text-notator-text-dim">
          Route to a dedicated sync track. Keep this signal out of your speakers
          and music mix.
        </p>
      </section>
    </div>
  );
}
