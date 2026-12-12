import { useState } from "react";
import type { MidiMeaning } from "@/lib/son-parser/types";
import { labels } from "@/lib/score/articulation";
import { MarkIcon } from "@/components/score/NoteMarkGlyph";

function SignedVelocity({
  value,
  name,
  onChange,
}: {
  value: number;
  name: string;
  onChange: (n: number) => void;
}) {
  const [draft, edit] = useState<string>();
  return (
    <input
      aria-label={name + " velocity"}
      type="number"
      min={-127}
      max={127}
      step={1}
      value={draft ?? value}
      onChange={(e) => {
        const text = e.currentTarget.value;
        edit(text);
        if (text !== "")
          onChange(Math.max(-127, Math.min(127, Math.round(Number(text)))));
      }}
      onBlur={() => edit(undefined)}
      className="min-h-8 w-16 max-w-full rounded border border-notator-border bg-notator-bg px-1 text-center text-xs tabular-nums"
    />
  );
}
export function MeaningFields({
  meaning,
  onChange,
}: {
  meaning: MidiMeaning;
  onChange: (value: MidiMeaning) => void;
}) {
  const fixed = !!(meaning.flags & 2);
  const enabled = !!(meaning.flags & 1);
  return (
    <>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-semibold">
        {(
          [
            [1, "MIDI Meaning"],
            [2, "Fixed velocities"],
          ] as const
        ).map(([bit, label]) => (
          <label key={bit} className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              checked={!!(meaning.flags & bit)}
              onChange={(e) =>
                onChange({
                  ...meaning,
                  flags: e.target.checked
                    ? meaning.flags | bit
                    : meaning.flags & ~bit,
                })
              }
            />
            {label}
          </label>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-notator-text-dim">
        {enabled
          ? "Placing a note sign changes MIDI. Existing notes keep their velocity and duration when you save these settings."
          : "New signs affect notation only. Enable MIDI Meaning to change how a note sounds when you attach or remove a sign."}
      </p>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold">
          {fixed ? "Accent replaces velocity" : "Accent adds to velocity"}
        </legend>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {meaning.velocityOffsets.map((v, i) => (
            <label
              key={i}
              className="flex min-w-0 flex-wrap items-center justify-between gap-1 rounded border border-notator-border/60 bg-notator-surface px-1.5 py-1 text-[11px]"
            >
              <span className="flex items-center gap-1">
                <MarkIcon mark={{ kind: "accent", value: i + 1 }} />
                {labels.accent[i + 1]}
              </span>
              <SignedVelocity
                name={labels.accent[i + 1]}
                value={v}
                onChange={(n) => {
                  const velocityOffsets = meaning.velocityOffsets.slice();
                  velocityOffsets[i] = n;
                  onChange({ ...meaning, velocityOffsets });
                }}
              />
            </label>
          ))}
        </div>
        <p className="text-[11px] text-notator-text-dim">
          {fixed
            ? "Velocities stay within 1–127. Removing a fixed accent sets velocity to 64."
            : "Velocities stay within 1–127. Removing an accent subtracts its setting. Use Undo to recover clipped values."}
        </p>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold">
          Staccato divides MIDI length
        </legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {meaning.gateValues.map((v, i) => (
            <label
              key={i}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="flex items-center gap-1">
                <MarkIcon mark={{ kind: "gate", value: i + 1 }} />
                {labels.gate[i + 1]}
              </span>
              <select
                className="min-h-8 rounded border border-notator-border bg-notator-bg px-2 text-xs"
                value={v}
                onChange={(e) => {
                  const gateValues = meaning.gateValues.slice();
                  gateValues[i] = Number(e.target.value);
                  onChange({ ...meaning, gateValues });
                }}
              >
                {[0, 1, 2, 3, 4].map((shift) => (
                  <option value={shift} key={shift}>
                    {shift ? "÷ " + (1 << shift) : "Full length"}
                  </option>
                ))}
                {v > 4 && <option value={v}>Stored {v}</option>}
              </select>
            </label>
          ))}
        </div>
        <p className="text-[11px] text-notator-text-dim">
          The score shows the written length while MIDI Meaning is enabled. Each
          placement divides the current length, down to one file tick.
        </p>
      </fieldset>
    </>
  );
}
