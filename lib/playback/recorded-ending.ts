// A short description of CPU activity. The file never supplies the answer
// (a last position or MIDI bytes). Ask the Rust player to resolve it.
import type {
  AtariInterruptSchedule,
  AtariInterruptEnding,
  SongData,
} from "@/lib/son-parser/types";
import type { PlaybackEngine } from "./engine";
import { readTimingRecording } from "./timing-recording";
export { maxRecordingBytes } from "./timing-recording";

export async function endingSchedule(
  text: string,
  document: Uint8Array,
): Promise<AtariInterruptSchedule> {
  const record = await readTimingRecording(text, document, "ending");
  const pairs = <P extends boolean>(
    rows: unknown,
    phase: P,
  ): rows is [number, P extends true ? 1 | 2 | 3 | 4 : number][] =>
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        row.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 0x100000) &&
        (!phase || (row[1] >= 1 && row[1] <= 4)),
    );
  if (!pairs(record.busy, true) || !pairs(record.polls, false))
    throw new Error("Choose ending.json from a 3.21 timing capture.");
  return { busy: record.busy, polls: record.polls };
}

export function validateEnding(song: SongData, ending: AtariInterruptEnding) {
  const scale = song.fileTickScale;
  if (
    !song.atariStop ||
    ending.liveTick <= song.atariStop.pollAfter ||
    ending.lastTick < ending.startTick ||
    ending.lastTick > ending.liveTick ||
    ending.liveTick * scale > 0xfffff - 7680
  )
    throw new Error("The timing falls outside this song’s playback range.");
}

export function endingBlocker(
  song: SongData,
  engine: Pick<
    PlaybackEngine,
    "getSyncMode" | "getTempo" | "getArrangeMode" | "getCycle" | "getLocators"
  >,
  enabled: boolean,
) {
  if (!enabled || engine.getSyncMode() !== "internal")
    return "Use internal sync and Atari ST timing. Turn off the player loop and any pattern length override.";
  if (
    song.tempoMap.some((t) => t.bpm !== song.tempo) ||
    (!song.transport.cycle && song.startTick)
  )
    return "Replay requires a constant tempo and a start from bar one or the saved Cycle locator.";
  if (
    (song.arrangeMode != null &&
      engine.getArrangeMode() !== song.arrangeMode) ||
    engine.getTempo() !== song.tempo ||
    engine.getCycle() !== song.transport.cycle ||
    (song.transport.cycle &&
      (engine.getLocators().left !== song.transport.leftLocator ||
        engine.getLocators().right !== song.transport.rightLocator))
  )
    return "Restore the saved tempo, Arrange switch, Cycle and locators before replaying this input.";
}
