"use client";

import { CommitNumberInput } from "@/components/ui/CommitInput";
import type { EditorNote } from "@/lib/notator/piano-roll";

interface Props {
  note: EditorNote;
  name: string;
  position: string;
  scale: number;
  loop: number;
  defaultChannel: number;
  onChange: (label: string, patch: Partial<EditorNote>) => void;
}

/** Input values use the original file resolution. An unpaired note's drawn
 * tail is just a guide until the user explicitly creates a release. */
export function RollNoteInspector({
  note,
  name,
  position,
  scale,
  loop,
  defaultChannel,
  onChange,
}: Props) {
  const last = 0xffffe - 0x1e00;
  const start = note.startTick * scale;
  const duration = (note.endTick - note.startTick) * scale;
  const release = note.openEnd
    ? "open"
    : (note.viaNoteOn ?? true)
      ? "zero"
      : "off";
  function field(
    label: string,
    value: number,
    min: number,
    max: number,
    update: (value: number) => Partial<EditorNote>,
  ) {
    return (
      <label className="flex items-center justify-between gap-1 text-notator-text-muted">
        {label}
        <CommitNumberInput
          ariaLabel={label}
          value={value}
          min={min}
          max={max}
          className="w-[76px]"
          onCommit={(v) => onChange(label, update(v))}
        />
      </label>
    );
  }
  return (
    <div className="space-y-1.5 text-[11px]">
      <div className="flex items-center justify-between font-mono font-semibold tabular-nums text-notator-cyan">
        <span>{name}</span>
        <span>{position}</span>
      </div>
      {field("Pitch", note.note, 0, 127, (v) => ({ note: v }))}
      {field("Channel", (note.channel ?? defaultChannel) + 1, 1, 16, (v) => ({
        channel: v - 1,
      }))}
      {field("Velocity", note.velocity, 1, 127, (v) => ({ velocity: v }))}
      {field(
        "Start tick",
        start,
        0,
        Math.min(
          last - (note.openEnd ? 0 : duration),
          loop ? loop * scale - 1 : last,
        ),
        (v) => ({ startTick: v / scale, endTick: (v + duration) / scale }),
      )}
      {!note.openEnd &&
        field("Length", duration, 1, last - start, (v) => ({
          endTick: note.startTick + v / scale,
        }))}
      <div className="text-[10px] text-notator-text-muted">
        {192 * scale} ticks per quarter note
      </div>
      <label className="flex items-center justify-between text-notator-text-muted">
        Release
        <select
          aria-label="Release type"
          className="notator-piano-roll-select h-7 w-[98px]"
          value={release}
          onChange={(e) =>
            onChange("Release type", {
              openEnd: e.target.value === "open",
              viaNoteOn: e.target.value !== "off",
              releaseVelocity: 0,
              endTick: Math.min(last / scale, note.endTick),
            })
          }
        >
          <option value="zero">Note On 0</option>
          <option value="off">Note Off</option>
          <option value="open">None</option>
        </select>
      </label>
      {release === "off" &&
        field("Off velocity", note.releaseVelocity ?? 0, 0, 127, (v) => ({
          releaseVelocity: v,
        }))}
      {release === "open" && (
        <p className="text-notator-amber">
          No release is stored for this note.
        </p>
      )}
    </div>
  );
}
