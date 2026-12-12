import type { MidiInputMessage } from "./midi-manager";
import type { PlaybackEngine } from "@/lib/playback/engine";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { TapTempoResult } from "@/lib/son-parser/types";

interface TapHost {
  current(): SonDocument | null;
  tempo(bpm: number, save: boolean): void;
  started(): void;
  error(reason: string): void;
}

/** Tap detection is non-consuming. All pre-taps go through normal monitoring.
 * Only the tap which starts Record must be inserted after async audio startup.
 * A Stop key can trigger the final tempo event, but it is never a recorded note. */
export function tempoTap(
  doc: SonDocument,
  engine: PlaybackEngine,
  host: TapHost,
  msg?: Pick<MidiInputMessage, "timestamp" | "port" | "data">,
  remote = false,
  audio?: { timestamp: number; actions: number },
): (TapTempoResult & { launch?: Promise<void> }) | undefined {
  const playing = engine.getState() === "playing";
  // Audio triggering has no MIDI Thru and bypasses the MIDI channel
  // gate. The input driver has already applied the ST retrigger interval.
  if (audio) {
    if (audio.actions & 2) engine.recordTrigger(audio.timestamp);
    if (!(audio.actions & 1) || !engine.acceptsMidiTaps()) return;
  }
  if (msg) {
    const [status, key, velocity] = msg.data;
    if (
      !engine.acceptsMidiTaps() ||
      msg.data.length !== 3 ||
      status >> 4 !== 9 ||
      (remote && !playing) ||
      !doc.acceptsTempoTap(msg.port ?? 0, status, key, velocity)
    )
      return;
  }
  if (["waiting", "locked"].includes(engine.getClockState())) return;
  const timestamp = audio?.timestamp ?? msg?.timestamp ?? performance.now();
  const position = playing ? engine.inputSongTick(timestamp) : 0;
  const result = doc.tapTempo(timestamp, position, playing);
  const cfg = doc.tempoInterpreter();
  // These cues were local Atari PSG sounds. Keep them off the MIDI wire.
  if (cfg?.tapClickSound) engine.getSynth().playClick(false);
  if (result.bpm100 == null && !result.startPlayback) return result;
  if (cfg?.adjustClickSound && result.bpm100 != null)
    engine.getSynth().playClick(true);
  const record = !cfg?.tapStepTicks || cfg.recordTempo;
  const bpm = result.bpm100 != null ? result.bpm100 / 100 : engine.getTempo();
  const armed =
    engine.isRecordingActive() ||
    engine.getRecordArmed() ||
    engine.getPunchActive();
  if (result.startPlayback) {
    engine.setTempo(bpm);
    host.tempo(bpm, !armed);
    const launch = engine
      .start(true)
      .then(() => {
        if (doc !== host.current() || engine.getState() !== "playing") return;
        if (audio && audio.actions & 2) engine.recordTrigger(timestamp);
        if (record) engine.recordTempo(bpm, engine.inputSongTick(timestamp));
        // Thru already played the start note on arrival.
        if (msg && !remote)
          engine.recordIncomingMidi(msg.data, msg.port, timestamp);
        host.started();
      })
      .catch((e: unknown) =>
        host.error(e instanceof Error ? e.message : "Tap start failed."),
      );
    return { ...result, launch };
  }

  engine.adjustTap(timestamp, bpm, result.snappedTick);
  if (record && result.commandTick != null)
    engine.recordTempo(bpm, result.commandTick);
  host.tempo(bpm, !armed);
  return result;
}
