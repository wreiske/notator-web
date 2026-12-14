// A short description of CPU activity. The file never supplies the answer
// (a last position or MIDI bytes). Ask the Rust player to resolve it.
import type {
  AtariInterruptSchedule,
  AtariInterruptEnding,
  SongData,
} from "@/lib/son-parser/types";
import type { PlaybackEngine } from "./engine";

export const maxRecordingBytes = 2 * 1024 * 1024;
export async function endingSchedule(
  text: string,
  document: Uint8Array,
): Promise<AtariInterruptSchedule> {
  if (text.length > maxRecordingBytes)
    throw new Error("Choose a timing recording up to 2 MB.");
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new Error("Choose ending.json from a 3.21 timing capture.");
  }
  const pairs = (rows: unknown, phase: boolean): boolean =>
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        row.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 0x100000) &&
        (!phase || (row[1] >= 1 && row[1] <= 4)),
    );
  if (
    record?.format !== "notator-3.21-interrupts-v1" ||
    typeof record.songSha256 !== "string" ||
    !pairs(record.busy, true) ||
    !pairs(record.polls, false)
  )
    throw new Error("Choose ending.json from a 3.21 timing capture.");
  const bytes = await crypto.subtle.digest("SHA-256", document.slice());
  const hash = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== record.songSha256)
    throw new Error(
      "The recording belongs to a different song or revision. Open the exact .SON used for the capture.",
    );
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
