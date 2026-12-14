"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { ClockCheck } from "@/lib/midi/clock-check";
import {
  getMidiManager,
  NOTATOR_INPUT_LABELS,
  type MidiInputMessage,
} from "@/lib/midi/midi-manager";
import type { UseMidiResult } from "@/lib/midi/use-midi";
import type { TapeInput } from "@/lib/midi/ltc";
import { measureReturn, type AudioReturn } from "@/lib/playback/audio-return";
import type { PlaybackEngine, PlaybackState } from "@/lib/playback/engine";
import { EndingCheck, type EndingCheckProps } from "./EndingCheck";
import { CounterCheck } from "./CounterCheck";

const button = "notator-btn min-h-9 rounded px-3 text-xs";
const hint = "text-notator-text-muted";
const tabs = ["Playback", "Audio return", "MIDI clock"] as const;

function ms(n?: number) {
  return n === undefined || !Number.isFinite(n) ? "—" : n.toFixed(2) + " ms";
}

function Readings({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl
      className={`grid rounded-lg border border-notator-border bg-notator-bg sm:gap-x-3 sm:px-3 ${rows.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"} ${rows.length === 3 ? "grid-cols-3 gap-x-1 px-2" : "grid-cols-2 gap-x-3 px-3"}`}
    >
      {rows.map(([name, value]) => (
        <div key={name} className="flex min-w-0 flex-col justify-between py-2">
          <dt className={hint}>{name}</dt>
          <dd className="wrap-anywhere font-semibold text-notator-text tabular-nums sm:text-sm">
            {value.toLocaleString()}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Schedule({
  engine,
  state,
}: {
  engine: PlaybackEngine;
  state: PlaybackState;
}) {
  const [v, set] = useState(() => engine.getPlaybackTiming());
  useEffect(() => {
    const timer = setInterval(() => set(engine.getPlaybackTiming()), 400);
    return () => clearInterval(timer);
  }, [engine]);
  const ctx = engine.getSynth().getAudioContext();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-notator-cyan">
          {state === "playing"
            ? "Playing"
            : state === "paused"
              ? "Paused"
              : "Stopped"}{" "}
          · {v.buffer === "auto" ? "Automatic" : "Live"} buffer
        </p>
        <button
          type="button"
          className={button}
          onClick={() => {
            engine.resetPlaybackTiming();
            set(engine.getPlaybackTiming());
          }}
        >
          Reset counts
        </button>
      </div>
      <Readings
        rows={[
          ["Note starts", v.attacks],
          ["Late", v.late],
          ["Skipped", v.skipped],
          ["Last queue", v.queueMs ? v.queueMs + " ms" : "—"],
          ["Longest gap", v.maxGapMs ? ms(v.maxGapMs) : "—"],
          ["Gaps over queue", v.overruns],
          ["Worst delay", v.attacks ? ms(v.worstLateMs) : "—"],
          ["Recoveries", v.recoveries],
          [
            "Output estimate",
            ctx?.outputLatency ? ms(1000 * ctx.outputLatency) : "—",
          ],
        ]}
      />
      <p>
        {!v.callbacks
          ? "Play a passage first, then reopen Studio check. Counts stay with this song."
          : v.skipped || v.recoveries || v.late
            ? "The scheduler fell behind. For built-in sounds try Flags → Synth buffer → Automatic, then reset and replay the same passage."
            : v.overruns
              ? "A timer gap exceeded the previous queue. The scheduler caught up without any late or skipped starts."
              : "No late or skipped starts detected in this sample."}
      </p>
      <p className={hint}>
        Each pass checks audible starts against the player clock. Over 1 ms
        late, they play immediately. Over 50 ms late, they are skipped.
        Recoveries jump over a longer backlog without counting individual notes.
      </p>
      {(v.dinEnabled || v.dinMessages > 0) && (
        <section aria-label="DIN cable estimate" className="space-y-2">
          <h3 className="font-semibold">DIN cable estimate</h3>
          <Readings
            rows={[
              ["Paced messages", v.dinMessages],
              ["Cable bytes", v.dinBytes],
              ["Status bytes saved", v.dinSaved],
              ["Longest cable wait", ms(v.dinWaitMs)],
            ]}
          />
          <p className={hint}>
            {v.dinMessages
              ? "The wait counts time behind other messages on the same output. Try separate ports if a busy part delays another. Running status savings depend on the interface."
              : "Play from the start with a MIDI output connected. Recording, external sync and direct sends bypass the queue."}
          </p>
        </section>
      )}
      <p className={hint}>
        The output estimate comes from the browser when available. Use Audio
        return to measure the full trip through the default audio devices.
      </p>
      {v.outputs.length > 0 && (
        <section aria-label="MIDI output timing" className="space-y-2">
          <h3 className="font-semibold">MIDI output timing</h3>
          <p className={hint}>
            Each device counts once across ports A–F. Late means the browser
            submitted a timed message over 1 ms past its target. These readings
            can’t measure the instrument’s response.
          </p>
          {v.outputs.map((port) => (
            <div key={port.id} className="space-y-1">
              <h4 className="wrap-anywhere font-semibold">
                {port.name}
              </h4>
              <Readings
                rows={[
                  ["Timed sends", port.sent],
                  ["Late sends", port.late],
                  ["Worst delay", port.sent ? ms(port.worstMs) : "—"],
                  ["Send errors", port.errors],
                ]}
              />
              {port.local && (
                <Readings
                  rows={[
                    ["Queued locally", port.pending],
                    ["Cancelled", port.cleared],
                    ["Longest stop wait", ms(port.waitMs)],
                  ]}
                />
              )}
              <p className={hint}>
                {port.errors
                  ? "The port rejected MIDI data. Check the connection and permissions before replaying."
                  : port.late
                    ? "Keep the player in front, reset counts and compare the same passage."
                    : port.local
                      ? "This port can’t cancel scheduled MIDI. Stop drops local messages and follows those already sent to the driver."
                      : "This port can cancel scheduled MIDI directly."}
              </p>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function ClockReadings({ port }: { port: number }) {
  const [meter] = useState(() => new ClockCheck());
  const [v, set] = useState(() => meter.read());
  useEffect(() => {
    const manager = getMidiManager();
    const listen = (value: unknown) => {
      const msg = value as MidiInputMessage;
      if (msg.port === port) meter.receive(msg.data[0], msg.timestamp);
    };
    manager.on("midiMessage", listen);
    const timer = setInterval(() => set(meter.read()), 400);
    return () => {
      manager.off("midiMessage", listen);
      clearInterval(timer);
    };
  }, [meter, port]);
  return (
    <>
      <Readings
        rows={[
          ["Pulses", v.pulses],
          ["Last beat", v.bpm ? v.bpm.toFixed(2) + " BPM" : "—"],
          ["Transport", v.transport ?? "—"],
          ["Jitter (95%)", ms(v.jitter)],
          ["Longest gap", ms(v.longest)],
          ["Long gaps", v.gaps ?? "—"],
        ]}
      />
      <p>
        {v.pulses === 0
          ? "Send MIDI clock from your sequencer. This meter only listens."
          : v.intervals < 24
            ? "Waiting for a full beat…"
            : v.grouped
              ? `${v.grouped} intervals share a timestamp. The interface or browser may be grouping pulses.`
              : v.gaps
                ? "Check for tempo changes first. At a steady tempo, try a direct connection and compare again."
                : "No long gaps in this sample."}
      </p>
      <p className={hint}>
        One beat spans 24 intervals. The last {v.intervals} of up to 96
        intervals show how far arrival times vary from the median. Long gaps
        exceed 1½ times that median. Start and Continue reset the count.
      </p>
    </>
  );
}

function MidiClock({
  midi,
  onSettings,
}: {
  midi: UseMidiResult;
  onSettings: () => void;
}) {
  const [port, choose] = useState(0);
  const [run, reset] = useState(0);
  const inputs = midi.portInputIds.flatMap((id, index) => {
    const device =
      id && midi.inputs.find((i) => i.id === id && i.state === "connected");
    return device ? [{ index, device }] : [];
  });
  const current = inputs.find((i) => i.index === port) ?? inputs[0];
  if (!current)
    return (
      <>
        <p>
          {midi.supported
            ? "Choose the device that sends MIDI clock in MIDI Settings. Reopen this meter to read its pulses."
            : "Web MIDI is unavailable here. Use a browser with Web MIDI support or the desktop app."}
        </p>
        {midi.supported && (
          <button type="button" className={button} onClick={onSettings}>
            MIDI settings
          </button>
        )}
      </>
    );
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          Clock input
          <select
            className="min-w-0 rounded border border-notator-border bg-notator-bg px-2 py-2 text-xs"
            value={current.index}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {inputs.map(({ index, device }) => (
              <option key={index} value={index}>
                {NOTATOR_INPUT_LABELS[index]} · {device.name}
              </option>
            ))}
          </select>
        </label>
        <button className={button} type="button" onClick={() => reset(run + 1)}>
          Reset meter
        </button>
      </div>
      <ClockReadings
        key={`${current.index}-${current.device.id}-${run}`}
        port={current.index}
      />
    </>
  );
}

function ReturnTest({ busy }: { busy: boolean }) {
  const pending = useRef<AbortController | null>(null);
  const readout = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AudioReturn>();
  const [error, setError] = useState("");
  useEffect(() => () => pending.current?.abort(), [busy]);
  useEffect(() => {
    if (result || error) readout.current?.scrollIntoView({ block: "nearest" });
  }, [result, error]);
  async function start() {
    if (pending.current || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    setResult(undefined);
    setError("");
    try {
      const data = await measureReturn(controller.signal);
      if (!controller.signal.aborted) setResult(data);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Audio test failed.");
    } finally {
      pending.current = null;
      setRunning(false);
    }
  }
  return (
    <>
      <p>
        Turn down your speakers. Place the mic nearby or use a loopback input.
        Use the system defaults and disable input monitoring.
      </p>
      <p className={hint}>
        This test requests microphone access for four short chirps. It saves and
        uploads no audio. Close the panel to stop.
      </p>
      {busy ? (
        <p className="text-notator-accent">
          Stop playback, recording, sync and any active tape or trigger input
          before testing.
        </p>
      ) : (
        <button
          className={button + " w-full text-notator-accent"}
          type="button"
          onClick={running ? () => pending.current?.abort() : start}
        >
          {running ? "Cancel test" : "Play 4 chirps & listen"}
        </button>
      )}
      <div ref={readout} role="status" className="space-y-2">
        {running && <p>Waiting for the audio return…</p>}
        {error && <p className="text-notator-red">{error}</p>}
        {result && (
          <>
            <Readings
              rows={[
                ["Round trip", ms(result.median)],
                ["Spread", ms(result.spread)],
                [
                  "Detected",
                  result.readings.filter((n) => n !== null).length + " / 4",
                ],
              ]}
            />
            <ol
              aria-label="Chirp delays"
              className={
                hint +
                " grid grid-cols-2 gap-1 text-center tabular-nums sm:grid-cols-4"
              }
            >
              {result.readings.map((n, i) => (
                <li key={i}>{ms(n ?? undefined)}</li>
              ))}
            </ol>
            <p>
              {result.median !== undefined
                ? "Includes the output, the return path and the input."
                : result.spread !== undefined
                  ? "Returns varied by more than 10 ms. Keep the devices still and try again."
                  : "Fewer than three clear returns. Check the input and output, move the mic closer or try a loopback."}
            </p>
          </>
        )}
      </div>
    </>
  );
}

export function StudioCheck({
  engine,
  midi,
  state,
  tape,
  busy,
  onSettings,
  onClose,
  ...ending
}: EndingCheckProps & {
  engine: PlaybackEngine;
  midi: UseMidiResult;
  state: PlaybackState;
  tape: TapeInput;
  busy: boolean;
  onSettings: () => void;
  onClose: () => void;
}) {
  const [tab, select] = useState<(typeof tabs)[number]>("Playback");
  const listening = useSyncExternalStore(
    tape.subscribe,
    tape.active,
    tape.active,
  );
  return (
    <NativeDialog
      open
      id="studio-check"
      onClose={onClose}
      title="Studio check"
      widthClass="w-[560px]"
      bodyClassName="p-3 sm:p-4"
      footer={
        <button type="button" className={button} onClick={onClose}>
          Close
        </button>
      }
    >
      <div
        role="group"
        aria-label="Measurement"
        className="mb-3 grid grid-cols-3 gap-1 rounded-lg border border-notator-border bg-notator-bg p-1"
      >
        {tabs.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => select(name)}
            className={`min-h-10 rounded px-1 font-semibold sm:text-xs ${tab === name ? "bg-notator-cyan/15 text-notator-cyan" : "text-notator-text-muted hover:bg-notator-surface"}`}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="space-y-3 text-xs leading-relaxed">
        {tab === "Playback" ? (
          <>
            <Schedule engine={engine} state={state} />
            <CounterCheck engine={engine} song={ending.song} doc={ending.doc} busy={busy || state !== "stopped"} />
            <EndingCheck {...ending} engine={engine} busy={busy || state !== "stopped"} />
          </>
        ) : tab === "MIDI clock" ? (
          <MidiClock midi={midi} onSettings={onSettings} />
        ) : (
          <ReturnTest busy={busy || listening || state !== "stopped"} />
        )}
      </div>
    </NativeDialog>
  );
}
