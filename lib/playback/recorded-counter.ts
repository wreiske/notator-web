import type { SongData, TempoChange } from "@/lib/son-parser/types";
import { AtariServiceCounter } from "./midi-wire";
import { readTimingRecording } from "./timing-recording";
import { TempoClock } from "./tempo-clock";

/** N:15b56 records file ticks after the clock advance but before the
 * event scan. Convert using the same tempo changes as the scheduler. */
export async function counterSchedule(
  text: string,
  document: Uint8Array,
  song: SongData,
  changes: TempoChange[],
) {
  const { seed, start, skips } = await readTimingRecording(
    text,
    document,
    "counter",
  );
  const scale = song.fileTickScale;
  const first =
    song.arrangeMode && song.arrangement.length ? (song.startTick ?? 0) : 0;
  if (start !== first * scale || song.transport.cycle || first < 0)
    throw new Error(
      "Choose a capture from the saved Start without Cycle or a pickup.",
    );
  if (typeof seed !== "number" || !Array.isArray(skips))
    throw new Error("Choose counter.json from a 3.21 timing capture.");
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
  return new AtariServiceCounter(seed, services, origin);
}
