import type { SongData, Track } from "@/lib/son-parser/types";

/** The grid has fixed track numbers, but each pattern stores only occupied
 * slots. In 32-track mode the second pattern supplies tracks 17–32. */
export function buildPatternTracksView(
  data: SongData,
  patternIndex: number,
  tracks32: boolean,
): Track[] {
  const base =
    data.patterns.find((p) => p.index === patternIndex)?.tracks ?? [];
  if (!tracks32 || patternIndex >= 99) return base;
  const upper =
    data.patterns.find((p) => p.index === patternIndex + 1)?.tracks ?? [];
  return [
    ...base,
    ...upper.map((t) => ({ ...t, trackIndex: t.trackIndex + 16 })),
  ];
}

/** Only use the first occupied row until the user chooses a track. Keep the
 * chosen slot through gaps so the score can resume when the part returns. */
export function trackSelection(tracks: Track[], preferredSlot: number | null) {
  const slot = preferredSlot ?? tracks[0]?.trackIndex ?? 0;
  return { slot, index: tracks.findIndex((track) => track.trackIndex === slot) };
}

/** An empty slot is a valid input destination. An unavailable second bank
 * must never alias the lower bank of the last pattern. Resolve from the
 * pattern supplied by the engine, which may be ahead of the rendered view. */
export function trackInputTarget(
  song: SongData | null,
  pattern: number,
  slot: number,
) {
  if (!song || (slot >= 16 && (!song.tracks32Mode || pattern >= 99))) return null;
  const target = pattern + Math.floor(slot / 16);
  const track = slot % 16;
  const source = song.patterns
    .find((p) => p.index === target)
    ?.tracks.find((t) => t.trackIndex === track);
  return { pattern: target, track, source };
}
