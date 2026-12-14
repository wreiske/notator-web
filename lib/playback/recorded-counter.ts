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
  const {
    seed,
    start,
    skips,
    launchTick,
    rewindTick,
    scanCycles,
    openingScan,
  } = await readTimingRecording(text, document, "counter");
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
  if (openingScan !== undefined) {
    if (!startup) throw new Error("Missing the Start rewind for this scan.");
    startup = {
      ...startup,
      opening: openingWindow(
        openingScan,
        skips,
        clock,
        scale,
        stDoubleStep(song.tempo, scale) ? 2 : 1,
      ),
    };
  }
  return new AtariServiceCounter(seed, services, origin, launchTick, startup);
}

/** At nested N:15b56 entries the processed cursor tells us the
 * earliest tick that might still be in progress. Once N:16074 starts
 * draining, any further file ticks wait for the next outer interrupt.
 * Keep only this initial contiguous group, never a later pause. */
function openingWindow(
  data: unknown,
  skips: readonly (readonly unknown[])[],
  clock: TempoClock,
  scale: number,
  stride: number,
) {
  const invalid = new Error("Invalid Atari opening scan.");
  if (
    !data ||
    typeof data !== "object" ||
    !("drain" in data) ||
    !("heads" in data)
  )
    throw invalid;
  const { drain, heads } = data;
  if (
    typeof drain !== "number" ||
    !Number.isSafeInteger(drain) ||
    !Array.isArray(heads) ||
    !heads.length ||
    heads.length > 192 ||
    heads.length > skips.length
  )
    throw invalid;
  const last = heads.length * stride;
  const next = last + stride;
  const ms = (tick: number) => clock.seconds(tick / scale) * 1000;
  if (
    drain < 1 ||
    drain > last + 1 ||
    ms(next) > 250 ||
    // The service guard can survive the return to zero depth. That
    // interrupt still scans the next batch of notes (N:163fc–16402).
    (skips[heads.length]?.[0] === next && skips[heads.length]?.[1])
  )
    throw invalid;
  const positions: number[] = [],
    times: number[] = [];
  let prev = 0;
  for (const [i, q] of heads.entries()) {
    const t = (i + 1) * stride;
    if (
      skips[i][0] !== t ||
      !skips[i][1] ||
      !Number.isSafeInteger(q) ||
      q < prev ||
      q > t ||
      q > drain
    )
      throw invalid;
    positions.push(ms(q));
    times.push(ms(t));
    prev = q;
  }
  const resume = ms(next),
    cutoff = ms(drain);
  return {
    waitingTicks: Math.max(0, last - drain + 1),
    earliest(due: number) {
      if (due >= resume || due <= 0) return due;
      if (due >= cutoff - 1e-6) return resume;
      // Use the last reading strictly before this tick. At equality a
      // clock or part of a chord may already have left the player.
      let lo = 0,
        hi = positions.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (positions[mid] < due - 1e-6) lo = mid + 1;
        else hi = mid;
      }
      return lo === 0 ? due : Math.max(due, times[lo - 1]);
    },
  };
}
