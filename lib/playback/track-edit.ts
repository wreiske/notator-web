import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SongChange } from "./engine";

/** Bracket a single-track operation, including Undo. An index or a command
 * name alone cannot tell us whether it changed a loop, routing or tempo.
 * A track created or removed during this operation needs a full refresh. */
export function watchTrackEdit(
  doc: SonDocument,
  pattern: number,
  track: number,
): () => SongChange {
  const before = doc.nonNoteRevision(pattern, track);
  return () => {
    const after = doc.nonNoteRevision(pattern, track);
    return before && after && before[0] === after[0] && before[1] === after[1]
      ? { notes: after[0] }
      : "music";
  };
}
