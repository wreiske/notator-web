import { useMemo, useState } from "react";
import type {
  SignatureChange,
  Track,
  TrackScoreMetadata,
} from "@/lib/son-parser/types";
import { formatNotatorPos, midiNoteName } from "@/lib/notator/format";
import { eventPosition } from "@/lib/notator/event-list";
import { MARKINGS } from "@/lib/score/symbols";
import type { InspectedMark } from "./ScoreSymbolControls";

interface Entry {
  tick: number;
  type: string;
  detail: string;
  mark?: InspectedMark;
  note?: number;
}
const height = 25;

/** The source list stays editable even for non-printing score marks.
 * Keep a short window mounted instead of silently truncating long parts. */
export function ScoreEventPane({
  track,
  meta,
  signatures,
  scale,
  onSeek,
  onNote,
  onMark,
}: {
  track: Track;
  meta?: TrackScoreMetadata | null;
  signatures?: SignatureChange[];
  scale: number;
  onSeek: (tick: number) => void;
  onNote: (index: number) => void;
  onMark: (s: InspectedMark) => void;
}) {
  const [scroll, setScroll] = useState(0);
  const entries = useMemo(() => {
    const list: Entry[] = [];
    if (meta) {
      for (const n of meta.notes)
        list.push({
          tick: n.fileTick / scale,
          type: "Note",
          detail:
            (meta.drumMap?.names[n.pitch]?.trim() || midiNoteName(n.pitch)) +
            " · " +
            n.velocity,
          note: n.eventIndex,
        });
    } else {
      for (const event of track.events)
        if (event.type === "note_on" && event.velocity > 0) {
          list.push({
            tick: event.tick,
            type: "Note",
            detail: midiNoteName(event.note) + " · " + event.velocity,
          });
        }
    }
    for (const mark of [
      ...track.symbols,
      ...(meta?.repeats ?? []).map((s) => ({ ...s, global: true })),
    ]) {
      list.push({
        mark,
        tick: mark.fileTick == null ? mark.tick : mark.fileTick / scale,
        type: mark.kind,
        detail:
          mark.text ??
          (MARKINGS[mark.subtype]?.[mark.value] || String(mark.value)),
      });
    }
    return list.sort((a, b) => a.tick - b.tick);
  }, [meta, track, scale]);
  const first = Math.max(
    0,
    Math.min(entries.length - 12, Math.floor(scroll / height) - 4),
  );
  return (
    <section className="shrink-0 border-b border-notator-border bg-notator-panel text-[10px]">
      <div className="flex justify-between gap-2 px-3 py-1 text-notator-text-muted">
        <span className="truncate font-bold">
          {track.name || "Track " + (track.trackIndex + 1)} · Source events
        </span>
        <span>{entries.length.toLocaleString()} notes and marks</span>
      </div>
      <div
        className="h-32 overflow-y-auto"
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      >
        <div
          role="list"
          className="relative"
          style={{ height: height * entries.length }}
        >
          {entries.slice(first, first + 16).map((entry, i) => (
            <div
              role="listitem"
              key={first + i}
              aria-setsize={entries.length}
              aria-posinset={first + i + 1}
              className="absolute inset-x-0 flex items-center gap-3 border-t border-notator-border/40 px-3 hover:bg-notator-surface"
              style={{ top: height * (first + i), height }}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                onClick={() =>
                  onSeek(
                    Math.max(
                      0,
                      entry.tick +
                        (entry.mark?.global
                          ? 0
                          : (track.params?.delay ?? 0) / scale),
                    ),
                  )
                }
              >
                <span className="w-24 shrink-0 whitespace-pre tabular-nums text-notator-text-muted">
                  {entry.tick < 0
                    ? eventPosition(entry.tick * scale, scale, signatures)
                    : formatNotatorPos(entry.tick, signatures, scale).formatted}
                </span>
                <span className="w-24 shrink-0 truncate font-semibold text-notator-accent">
                  {entry.type}
                </span>
                <span className="truncate">{entry.detail}</span>
              </button>
              {(entry.mark || entry.note != null) && (
                <button
                  type="button"
                  className="px-2 py-1 text-notator-accent"
                  aria-label={`Edit ${entry.type} at tick ${entry.tick}`}
                  onClick={() =>
                    entry.mark
                      ? onMark(entry.mark)
                      : entry.note != null && onNote(entry.note)
                  }
                >
                  Edit
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
