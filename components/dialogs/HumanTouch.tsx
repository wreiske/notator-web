"use client";
import { useState, useSyncExternalStore } from "react";
import type { TempoInterpreterConfig } from "@/lib/son-parser/types";
import type { TouchRoute } from "@/lib/midi/human-touch";
import type { TapeInput } from "@/lib/midi/ltc";
import { Monitor, useAudioDevices } from "./TapeSync";
import { midiNoteName } from "@/lib/notator/format";

export interface TouchControls {
  ports: ({ id: string; name: string } | null)[];
  output: TouchRoute | null;
  connect: (route: TouchRoute | null) => boolean;
  listen: (device: string, channel: number, db: number) => void;
}

const action =
  "notator-btn rounded border-notator-border bg-notator-bg px-3 py-1.5 text-xs text-notator-cyan disabled:opacity-50";
const field =
  "min-w-0 rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text";
const panel =
  "space-y-3 rounded border border-notator-border bg-notator-surface p-3";
const muted = "text-[11px] leading-relaxed text-notator-text-dim";

export function HumanTouch({
  cfg,
  edit,
  tap,
  toggleTap,
  stored,
  canSave,
  save,
  input,
  controls,
  playing,
}: {
  cfg: TempoInterpreterConfig;
  edit: (patch: Partial<TempoInterpreterConfig>) => void;
  tap: boolean;
  toggleTap: (on: boolean) => void;
  stored: boolean;
  canSave: boolean;
  save: () => void;
  input: TapeInput;
  controls: TouchControls;
  playing: boolean;
}) {
  const status = useSyncExternalStore(input.subscribe, input.get, input.get);
  const devices = useAudioDevices(status.phase);
  const [db, setDb] = useState(-20);
  const [device, setDevice] = useState("");
  const [side, setSide] = useState(0);
  const [port, setPort] = useState(controls.output?.port ?? 0);
  const [key, setKey] = useState(controls.output?.firstNote ?? 36);
  const [channel, setChannel] = useState(controls.output?.channel ?? 15);
  const [message, setMessage] = useState("");
  const armed = status.phase !== "off";
  const route = controls.ports[port];
  const out = controls.output;
  const trigger = tap && (cfg.audioTriggerAlways || cfg.ctrlFlag);
  const ready = trigger || cfg.audioTriggerAlways;
  return (
    <div className="space-y-3 text-xs text-notator-text">
      <form
        className={panel}
        onSubmit={(e) => {
          e.preventDefault();
          if (!playing && canSave && !armed) save();
        }}
      >
        <h3 className="font-semibold">Human Touch · song settings</h3>
        <fieldset className="space-y-2" disabled={armed || playing || !canSave}>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={trigger}
                onChange={(e) => {
                  edit({ ctrlFlag: e.target.checked });
                  toggleTap(e.target.checked);
                }}
              />
              Follow hits with Tap Sync
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.audioTriggerAlways}
                onChange={(e) => edit({ audioTriggerAlways: e.target.checked })}
              />
              Record hits as notes
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="grid gap-1">
              Channel
              <input
                className={field}
                type="number"
                required
                min={1}
                max={16}
                value={cfg.midiTriggerChannel + 1}
                onChange={(e) =>
                  edit({ midiTriggerChannel: +e.target.value - 1 })
                }
              />
            </label>
            <label className="grid gap-1">
              Key · {midiNoteName(cfg.midiNote)}
              <input
                className={field}
                type="number"
                required
                min={1}
                max={126}
                value={cfg.midiNote}
                onChange={(e) => edit({ midiNote: +e.target.value })}
              />
            </label>
            <label className="grid gap-1">
              Velocity
              <input
                className={field}
                type="number"
                required
                min={1}
                max={127}
                value={cfg.midiVelocity}
                onChange={(e) => edit({ midiVelocity: +e.target.value })}
              />
            </label>
            <label className="grid gap-1">
              Retrigger · ms
              <input
                className={field}
                type="number"
                required
                min={0}
                max={995}
                step={5}
                value={cfg.debounceTicks * 5}
                onChange={(e) => edit({ debounceTicks: +e.target.value / 5 })}
              />
            </label>
          </div>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={cfg.humanTouchSync}
              onChange={(e) => edit({ humanTouchSync: e.target.checked })}
            />
            Automatic drum sync · clock on 2, run on 3
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={action} disabled={stored}>
              Save settings
            </button>
            <span className={muted}>
              {!canSave
                ? "No interpreter storage."
                : armed
                  ? "Stop input to edit."
                  : playing
                    ? "Stop playback to edit."
                    : stored
                      ? "Saved in this song."
                      : "Save to apply to the song."}
            </span>
          </div>
        </fieldset>
        <p className={muted}>
          Tap Sync uses the step and count-in from Tap Tempo. Record writes a
          fixed eight-tick note for each accepted hit. Saving never enables the
          microphone.
        </p>
      </form>
      <section className={panel}>
        <h3 className="font-semibold">Audio trigger input</h3>
        {armed ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-48 truncate">
              {!status.trigger
                ? "Tape sync is active"
                : status.phase === "opening"
                  ? "Waiting for permission…"
                  : status.device}
            </span>
            <Monitor status={status} />
            <button
              type="button"
              className={action}
              onClick={() => input.stop()}
            >
              Stop input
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
                value={side}
                onChange={(e) => setSide(+e.target.value)}
              >
                <option value={0}>Left / mono</option>
                <option value={1}>Right</option>
              </select>
            </label>
            <button
              type="button"
              disabled={!ready || !stored || !canSave}
              className={action}
              onClick={() => controls.listen(device, side, db)}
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
        {(!armed || status.trigger) && (
          <label className="flex items-center gap-3 tabular-nums">
            Threshold
            <input
              className="min-w-0 flex-1"
              type="range"
              min={-50}
              max={-2}
              value={status.threshold ?? db}
              onChange={(e) => {
                setDb(+e.target.value);
                input.setSensitivity(+e.target.value);
              }}
            />
            {status.threshold ?? db} dB
          </label>
        )}
        <p className={muted}>
          {!ready ? "Choose a trigger action and save. " : ""}Requires
          microphone access. Audio stays on this device. Listening continues
          after closing this panel. Use headphones to keep the click from
          triggering another hit.
        </p>
      </section>
      <section className={panel}>
        <h3 className="font-semibold">Gate output · MIDI bridge</h3>
        {out ? (
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Port {"ABCDEF"[out.port]} · Channel {out.channel + 1} · Notes{" "}
              {out.firstNote}–{out.firstNote + 2}
            </span>
            <button
              className={action}
              type="button"
              onClick={() => {
                controls.connect(null);
                setMessage("");
              }}
            >
              {playing ? "Pause & disconnect" : "Disconnect"}
            </button>
          </div>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!playing && route)
                setMessage(
                  controls.connect({
                    id: route.id,
                    port,
                    channel,
                    firstNote: key,
                  })
                    ? ""
                    : "Select a connected MIDI port and a local song.",
                );
            }}
          >
            <label className="grid min-w-0 flex-1 gap-1">
              MIDI port
              <select
                value={port}
                className={field}
                onChange={(e) => setPort(+e.target.value)}
              >
                {controls.ports.map((p, i) => (
                  <option key={i} value={i} disabled={!p}>
                    {"ABCDEF"[i]} · {p?.name || "No MIDI device"}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid w-20 gap-1">
              Channel
              <input
                className={field}
                type="number"
                min={1}
                max={16}
                required
                value={channel + 1}
                onChange={(e) => setChannel(+e.target.value - 1)}
              />
            </label>
            <label className="grid w-20 gap-1">
              First note
              <input
                className={field}
                type="number"
                min={0}
                max={125}
                required
                value={key}
                onChange={(e) => setKey(+e.target.value)}
              />
            </label>
            <button
              type="submit"
              className={action}
              disabled={!route || playing}
            >
              Connect
            </button>
          </form>
        )}
        <p className={muted}>
          Reserve three notes on a dedicated channel for outputs 1–3. Strobes
          use CC 16. Add P_USER 21–25 from the event list.{" "}
          {controls.ports.some(Boolean)
            ? ""
            : "Set up a hardware port in MIDI settings."}
        </p>
        {message && (
          <p role="status" className="text-notator-accent">
            {message}
          </p>
        )}
      </section>
    </div>
  );
}
