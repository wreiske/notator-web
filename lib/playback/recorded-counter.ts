import type { SongData, TempoChange } from "@/lib/son-parser/types";
import { AtariServiceCounter, type AtariStartup } from "./midi-wire";
import { readTimingRecording } from "./timing-recording";
import { atariTickRate, stDoubleStep, TempoClock } from "./tempo-clock";

const cyclesPerMs = 8_021_247 / 1000;

/** N:15b56 records file ticks after the clock advance but before the
 * event scan. Convert using the same tempo changes as the scheduler. */
export async function counterSchedule(
  text: string,
  document: Uint8Array,
  song: SongData,
  changes: TempoChange[],
) {
  const { seed, start, skips, launchTick, rewindTick, scanCycles } =
    await readTimingRecording(text, document, "counter");
  const scale = song.fileTickScale;
  const first =
    song.arrangeMode && song.arrangement.length ? (song.startTick ?? 0) : 0;
  if (start !== first * scale || song.transport.cycle || first < 0)
    throw new Error(
      "Choose a capture from the saved Start without Cycle or a pickup.",
    );
  if (typeof seed !== "number" || !Array.isArray(skips))
    throw new Error("Choose counter.json from a 3.21 timing capture.");
  // Older captures start at N:175ce. New ones can also supply the raw
  // clock read at N:174a2 before any initial position bytes. Limit this
  // path to the first sixteenth, when the only possible pointer is zero.
  if (
    launchTick !== undefined &&
    (typeof launchTick !== "number" ||
      start !== 0 ||
      launchTick >= 48 * scale ||
      (stDoubleStep(song.tempo, scale) && launchTick % 2 !== 0))
  )
    throw new Error("Expected a timer reading from the beginning of bar one.");
  let startup: AtariStartup | undefined;
  if (rewindTick !== undefined || scanCycles !== undefined) {
    const stride = stDoubleStep(song.tempo, scale) ? 2 : 1;
    if (
      typeof launchTick !== "number" ||
      typeof rewindTick !== "number" ||
      !Number.isSafeInteger(rewindTick) ||
      rewindTick < launchTick ||
      rewindTick >= 48 * scale ||
      rewindTick % stride !== 0 ||
      typeof scanCycles !== "number" ||
      !Number.isSafeInteger(scanCycles) ||
      scanCycles < 5 * cyclesPerMs ||
      scanCycles > 80 * cyclesPerMs
    )
      throw new Error("Invalid timer readings during the Start rewind.");
    const advanced = rewindTick - launchTick;
    const scanMs = scanCycles / cyclesPerMs;
    // A timer interrupt can be pending at the start of the interval.
    const ticksPerMs = (atariTickRate(song.tempo, scale) * scale) / 1000;
    if (advanced > scanMs * ticksPerMs + stride)
      throw new Error("The clock advanced too far during the Start rewind.");
    startup = { advanced, scanMs };
  }
  const clock = new TempoClock(
    changes,
    song.tempo,
    song.ticksPerBeat,
    undefined,
    scale,
  );
  const end =
    song.arrangeMode && song.stopTick != null
      ? song.stopTick * scale
      : Infinity;
  const services = [];
  const origin = clock.services(first);
  let previous = first * scale;
  for (const row of skips) {
    if (!Array.isArray(row) || row.length !== 3)
      throw new Error("Invalid timer input.");
    const [tick, depth, busy] = row;
    if (
      !Number.isSafeInteger(tick) ||
      tick <= first * scale ||
      tick > 0x100000 ||
      tick < previous ||
      !Number.isInteger(depth) ||
      depth < 0 ||
      depth > 65535 ||
      typeof busy !== "boolean" ||
      (!depth && !busy)
    )
      throw new Error("Invalid busy interrupt in the recording.");
    // The clock stops advancing while the Stop sequence drains. Each
    // additional nested service there reads the same terminal position.
    if (tick === previous && tick >= end) continue;
    previous = tick;
    services.push(clock.services(tick / scale) - origin);
  }
  return new AtariServiceCounter(seed, services, origin, launchTick, startup);
}
