import { trackInputTarget } from "@/lib/notator/track-selection";
import type { SongData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { PlaybackEngine } from "./engine";

export type BufferState = "empty" | "ready" | "recent" | "oversize";
type Report = (state: BufferState, packets: number) => void;

export function reportPerformance(doc: SonDocument, update: Report) {
  const truncated = doc.bufferTruncated();
  const state = doc.bufferSize()
    ? truncated
      ? "recent"
      : "ready"
    : truncated
      ? "oversize"
      : "empty";
  update(state, doc.bufferPacketCount());
}

export function emptySlots(song: SongData, pattern: number): number[] {
  if (pattern < 1 || pattern > 99) return [];
  const count = song.tracks32Mode && pattern < 99 ? 32 : 16;
  const slots: number[] = [];
  for (let index = 0; index < count; index++) {
    const row = trackInputTarget(song, pattern, index)?.source;
    if (
      !row ||
      (!row.recovered &&
        !row.params?.ghostOf &&
        !row.events.length &&
        !row.leadIn.length &&
        !row.symbols.length &&
        !row.tempoEvents.length)
    )
      slots.push(index);
  }
  return slots;
}

/** Only timestamp actual performance input. Preserve the regular Thru
 * path when stopped, and never echo into the raw MIDI Thru route. */
export function monitorPerformance(
  engine: PlaybackEngine,
  doc: SonDocument,
  song: SongData,
  pattern: number,
  slot: number,
  bytes: number[],
  port: number,
  timestamp: number | undefined,
  monitor: boolean,
  listen: boolean,
  update: Report,
) {
  const position =
    listen && bytes[0] >= 0x80 && bytes[0] <= 0xf0
      ? engine.bufferPosition(timestamp)
      : undefined;
  if (!monitor && !position) return;
  const target = trackInputTarget(song, position?.pattern ?? pattern, slot);
  if (!target) return;
  const result = doc.thruProcessMidi(
    target.pattern,
    target.track,
    port,
    bytes,
    engine.getArrangeTranspose(),
    position?.tick,
  );
  if (position) reportPerformance(doc, update);
  if (monitor)
    for (const out of result.thru) engine.liveMessage(out.bytes, out.port);
}

/** The destination follows the real cursor, even when the displayed
 * arrangement row hasn't rendered yet. Rust checks the physical slot. */
export function recoverPerformance(
  engine: PlaybackEngine,
  doc: SonDocument,
  song: SongData,
  slot: number,
  thin = false,
) {
  const position = engine.bufferPosition();
  if (!position) throw Error("Recover during playback, before pressing Stop.");
  const target = trackInputTarget(song, position.pattern, slot);
  if (!target || slot < 0 || slot >= 32)
    throw Error("Choose an empty track in this pattern.");
  const recent = doc.bufferTruncated();
  const packets = doc.bufferPacketCount();
  const result = doc.bufferRecover(
    target.pattern,
    target.track,
    position.tick,
    slot >= 16,
    thin,
  );
  return { ...result, pattern: position.pattern, recent, packets };
}
