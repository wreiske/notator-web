import type {
  NoteMark,
  MidiMeaning,
  NoteMarkKind,
} from "@/lib/son-parser/types";
import { labels, markEffect, nameOfMark } from "@/lib/score/articulation";

function shape({ kind, value: v }: NoteMark) {
  if (!v) return null;
  if (kind === "gate") {
    if (v === 1) return <circle r="2" fill="currentColor" stroke="none" />;
    if (v === 2) return <path d="M-2 -4H2L0 4Z" fill="currentColor" />;
    return <path d="M-6 0H6" strokeWidth="1.7" />;
  }
  if (kind === "fermata")
    return (
      <g transform={v === 2 ? "rotate(180)" : undefined}>
        <path d="M-9 2C-8 -9 8 -9 9 2" strokeWidth="2" />
        <circle r="1.7" cy="1" fill="currentColor" stroke="none" />
      </g>
    );
  if (kind === "hand")
    return v === 1 ? (
      <circle r="4.6" fill="currentColor" />
    ) : (
      <rect x="-4.4" y="-4.4" height="8.8" width="8.8" />
    );
  switch (v) {
    case 1:
      return <path d="M-6 -3.6L6 0 -6 3.6" />;
    case 2:
    case 3:
    case 6:
      return (
        <path
          d="M-4 -4L0 4 4 -4"
          strokeWidth={v === 6 ? 2.5 : 1.5}
          transform={v === 3 ? "rotate(180)" : undefined}
        />
      );
    case 4:
      return <path d="M-3 -4H3L0 4Z" fill="currentColor" />;
    case 5:
      return <path d="M-7 0H7" />;
    case 7:
      return <path d="M-4 4V-4H4V4 M-4 -2H4" />;
    case 8:
      return <circle r="3.3" />;
    default:
      return <path d="M-4 0H4 M0 -4V4" />;
  }
}
export function NoteMarkGlyph({ mark }: { mark: NoteMark }) {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape(mark)}
    </g>
  );
}
export function MarkIcon({ mark }: { mark: NoteMark }) {
  return (
    <svg width="22" height="18" viewBox="-11 -9 22 18" aria-hidden="true">
      <NoteMarkGlyph mark={mark} />
    </svg>
  );
}
export function AttachedPalette({
  mark,
  set,
  meaning,
}: {
  mark: NoteMark;
  set: (m: NoteMark) => void;
  meaning?: MidiMeaning | null;
}) {
  return (
    <div className="col-span-full space-y-2">
      <div
        className="grid grid-cols-4 gap-1"
        aria-label="Note signs"
        role="group"
      >
        {(["accent", "gate", "fermata", "hand"] as NoteMarkKind[]).flatMap(
          (kind) =>
            labels[kind].slice(1).map((_, i) => {
              const choice = { kind, value: i + 1 };
              const selected =
                mark.kind === kind && mark.value === choice.value;
              return (
                <button
                  key={kind + i}
                  type="button"
                  aria-label={nameOfMark(choice)}
                  title={
                    nameOfMark(choice) + " · " + markEffect(choice, meaning)
                  }
                  aria-pressed={selected}
                  onClick={() => set(choice)}
                  className={
                    "grid min-h-8 place-items-center rounded border " +
                    (selected
                      ? "border-notator-cyan bg-notator-cyan/10 text-notator-cyan"
                      : "border-notator-border bg-notator-bg text-notator-text hover:border-notator-cyan/60")
                  }
                >
                  <MarkIcon mark={choice} />
                </button>
              );
            }),
        )}
      </div>
      <label className="flex flex-col gap-1 text-[10px] text-notator-text-muted">
        Enharmonic shift
        <select
          className="w-full min-w-0 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-xs text-notator-text"
          value={mark.kind === "spelling" ? String(mark.value) : ""}
          onChange={(e) =>
            set({ kind: "spelling", value: Number(e.target.value) })
          }
        >
          <option disabled value="">
            Choose shift…
          </option>
          {labels.spelling.map((name, i) => (
            <option key={i} value={i}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <p aria-live="polite" className="text-[10px] font-bold leading-snug">
        {nameOfMark(mark)}
        <br />
        <span className="text-notator-cyan">{markEffect(mark, meaning)}</span>
      </p>
      <p className="text-[10px] leading-snug text-notator-text-dim">
        Click a note to attach. Shift-click for the chord. Use Erase on a sign
        to remove it.
      </p>
    </div>
  );
}
