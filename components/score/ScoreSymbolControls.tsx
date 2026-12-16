"use client";

import { useEffect, useState } from "react";
import { nextSpelling, spellingChoices, spellingKey } from "@/lib/score/pitch";
import { musicGlyph } from "./MusicGlyph";
import { markRect } from "@/lib/score/mark-layout";
import { GuitarFields } from "./GuitarFields";
import { emptyGrid } from "@/lib/score/guitar";
import { NativeDialog } from "@/components/ui/NativeDialog";
import type {
  NotationSymbol,
  NewScoreSymbol,
  ScoreSymbolEdit,
} from "@/lib/son-parser/types";
import { CLEFS } from "@/lib/score/notation";
import {
  MARKINGS,
  LINES,
  TEMPO_UNITS,
  ROOTS,
  identifySymbol,
} from "@/lib/score/symbols";

const kinds: Record<number, string> = {
  56: "Barline",
  58: "Guitar grid",
  62: "Dynamics",
  63: "Coda / segno",
  64: "Slur",
  65: "Line / ending",
  66: "Ornament",
  67: "Accent",
  68: "Repeat bars",
  69: "Multiple rest",
  70: "Space before",
  71: "Space after",
  72: "Space both",
  73: "Arpeggio",
  74: "Tempo mark",
  75: "Graphic note",
  80: "Clef",
  81: "Clef (lower)",
  82: "Key signature",
  83: "Key signature (lower)",
};
const inputClass =
  "min-w-0 w-full rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-xs text-notator-text tabular-nums";
const btn = "notator-btn rounded px-3 py-1 text-xs";
const keyNames = [
  "C♭",
  "G♭",
  "D♭",
  "A♭",
  "E♭",
  "B♭",
  "F",
  "C",
  "G",
  "D",
  "A",
  "E",
  "B",
  "F♯",
  "C♯",
  "",
  ...[
    "A♭",
    "E♭",
    "B♭",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F♯",
    "C♯",
    "G♯",
    "D♯",
    "A♯",
  ].map((name) => name + " minor"),
];
const clefs = CLEFS.map((c) => c.label);

export function defaultMark(subtype: number): NewScoreSymbol {
  const defaults: Record<number, number> = {
    56: 4,
    62: 5,
    63: 1,
    64: 67,
    65: 4,
    66: 5,
    67: 1,
    68: 1,
    69: 2,
    70: 8,
    71: 8,
    72: 8,
    73: 4,
    74: 120,
    75: 60,
    80: 1,
    81: 2,
    82: 7,
    83: 7,
  };
  const s: NewScoreSymbol = { subtype, tick: 0, value: defaults[subtype] ?? 0 };
  if (subtype === 64 || subtype === 65) s.lengthTicks = 384;
  if (subtype === 64) {
    s.yOffset = -3;
    s.y2Offset = 0;
  }
  if (subtype === 59 || subtype === 60) s.yOffset = -10;
  if (subtype === 60) s.textPosition = 4;
  if (subtype === 61) s.yOffset = 12;
  if (subtype === 62) s.yOffset = 10;
  if (subtype === 65) s.yOffset = 14;
  if (subtype === 58) {
    s.fingering = [...emptyGrid];
    s.yOffset = -13;
  }
  if ([63, 66, 67, 74].includes(subtype)) s.yOffset = -3;
  if (subtype === 73) s.xOffset = -2;
  return s;
}
function NumberBox({
  label,
  value,
  min = 0,
  max = 255,
  step = 1,
  set,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  set: (value: number) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      {label}
      <input
        type="number"
        className={inputClass}
        min={min}
        max={max}
        step={step}
        required
        key={value}
        defaultValue={value}
        onBlur={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (e.currentTarget.validity.valid && Number.isFinite(n)) set(n);
          else e.currentTarget.value = String(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
function Choice({
  label,
  options,
  value,
  set,
}: {
  label: string;
  options: string[];
  value: number;
  set: (value: number) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      {label}
      <select
        className={inputClass}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
      >
        {!options[value] && <option value={value}>Stored {value}</option>}
        {options.map((name, i) =>
          name && !(i === 0 && name === options[1] && value !== 0) ? (
            <option key={i} value={i}>
              {i === 0 && name === options[1] ? name + " (0)" : name}
            </option>
          ) : null,
        )}
      </select>
    </label>
  );
}

/** A single tab stop for the visual partbox. The labelled select also
 * exposes the saved value when it aliases another sign or has no glyph. */
function MarkButtons({
  mark,
  update,
}: {
  mark: NewScoreSymbol;
  update: (patch: Partial<NewScoreSymbol>) => void;
}) {
  const { subtype, value } = mark;
  if (![62, 63, 66, 67].includes(subtype)) return null;
  const variants = MARKINGS[subtype];
  const choices = variants.flatMap((name, i) => {
    if (!i || !name) return [];
    const drawing = musicGlyph(subtype, i);
    const size = markRect({ subtype, value: i });
    return drawing && size ? [{ i, name, drawing, size }] : [];
  });
  const selected = choices.find(
    (c) => c.i === value || (!value && variants[0] === c.name),
  )?.i;
  return (
    <div
      role="group"
      aria-label={kinds[subtype] + " symbols"}
      className="col-span-full grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1"
      onKeyDown={(e) => {
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const i = buttons.indexOf(e.target as HTMLButtonElement);
        if (i < 0) return;
        const columns = buttons.filter(
          (b) => b.offsetTop === buttons[0].offsetTop,
        ).length;
        const key: Record<string, number> = {
          ArrowLeft: i - 1,
          ArrowRight: i + 1,
          ArrowUp: i - columns,
          ArrowDown: i + columns,
          Home: 0,
          End: buttons.length - 1,
        };
        if (!(e.key in key)) return;
        e.stopPropagation();
        e.preventDefault();
        const next =
          buttons[Math.max(0, Math.min(buttons.length - 1, key[e.key]))];
        next.focus();
        next.click();
      }}
    >
      {choices.map(({ i, name, drawing, size }) => {
        const pressed = selected === i;
        const ratio = Math.min(28 / size.width, 23 / size.height, 1.5);
        return (
          <button
            type="button"
            key={i}
            title={name}
            aria-label={name}
            aria-pressed={pressed}
            tabIndex={i === (selected ?? choices[0].i) ? 0 : -1}
            onClick={() => {
              if (!pressed) update({ value: i });
            }}
            className={
              "flex h-9 items-center justify-center rounded border transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-notator-accent " +
              (pressed
                ? "bg-notator-accent/15 border-notator-accent text-notator-accent"
                : "bg-notator-bg border-notator-border text-notator-text hover:border-notator-accent")
            }
          >
            <svg
              aria-hidden="true"
              width={Math.max(3, size.width * ratio)}
              height={Math.max(2, size.height * ratio)}
              viewBox={drawing.viewBox}
              preserveAspectRatio="none"
              fill="currentColor"
            >
              {drawing.body}
            </svg>
          </button>
        );
      })}
    </div>
  );
}

export function TextStyleFields({
  mark,
  update,
}: {
  mark: Pick<NewScoreSymbol, "subtype" | "fontStyle" | "textPosition">;
  update: (patch: Partial<Pick<NewScoreSymbol, "fontStyle" | "textPosition">>) => void;
}) {
  const s = mark.subtype;
  return (
    <>
      {(s === 60 || s === 61) && (
        <Choice
          label="Font style"
          options={Array.from({ length: 16 }, (_, i) => "Style " + (i + 1))}
          value={mark.fontStyle ?? 0}
          set={(fontStyle) => update({ fontStyle })}
        />
      )}
      {s === 60 && (
        <Choice
          label="Text position"
          options={["Center on note", "Left margin", "Right margin", "Line center", "Note left edge"]}
          value={mark.textPosition ?? 0}
          set={(textPosition) => update({ textPosition })}
        />
      )}
    </>
  );
}

function MarkFields({
  mark,
  update,
  editing = false,
  scale = 1,
}: {
  mark: NewScoreSymbol;
  update: (patch: Partial<NewScoreSymbol>) => void;
  editing?: boolean;
  scale?: number;
}) {
  const { subtype: s, value, kind = 0 } = mark;
  const chord = s === 58 || s === 59;
  const name = mark.text ?? "";
  const [upper, lower] = name.includes("|") ? name.split("|", 2) : ["", name];
  const setQuality = (a: string, b: string) => {
    // The original dialog reserves at least one space before the divider.
    const above = a.replaceAll("|", "");
    const below = b.replaceAll("|", "");
    update({
      text:
        s === 58 && !above.trim() && !below.trim()
          ? ""
          : (above || " ") + "|" + below,
    });
  };
  const variants =
    MARKINGS[s] ??
    (s === 80 || s === 81
      ? clefs
      : s === 82 || s === 83
        ? keyNames
        : undefined);
  const span = s === 64 || s === 65;
  const setKind = (k: number) => {
    const next: Partial<NewScoreSymbol> = { kind: k };
    if (s === 65 && k !== kind) {
      if (k >= 2 !== kind >= 2) next.value = k >= 2 ? 64 : 4;
      if (k === 3) {
        next.value = 56;
        next.text = mark.text || "1.";
        next.yOffset = -9;
      } else if (kind === 3) {
        next.text = null;
        next.yOffset = 14;
        if (k >= 2) next.value = 64;
      }
    }
    update(next);
  };
  const simpleLabel: Record<number, string> = {
    64: "Curvature",
    65: kind < 2 ? "Opening" : kind === 3 ? "Hook height" : "Slope",
    69: "Bars",
    73: "Height",
    74: "BPM",
    75: "Pitch",
    70: "Before",
    71: "After",
    72: "Width",
  };
  return (
    <>
      <TextStyleFields mark={mark} update={update} />
      {s === 65 && (
        <Choice label="Line style" options={LINES} value={kind} set={setKind} />
      )}
      {s === 74 && (
        <Choice label="Beat" options={TEMPO_UNITS} value={kind} set={setKind} />
      )}
      {variants ? (
        <Choice
          label="Mark"
          options={variants}
          value={value}
          set={(value) => update({ value })}
        />
      ) : chord ? (
        <Choice
          label="Chord root"
          options={[
            ...ROOTS,
            "",
            "",
            "",
            "",
            ...ROOTS.map((r) => r.toLowerCase()),
          ]}
          value={value}
          set={(value) => update({ value })}
        />
      ) : s === 60 || s === 61 ? (
        <fieldset className="col-span-full">
          <legend className="mb-1 text-xs font-semibold">Text effects</legend>
          <div className="flex flex-wrap gap-1">
            {(
              [
                [1, "Bold"],
                [2, "Light"],
                [4, "Italic"],
                [8, "Underline"],
                [16, "Outline"],
                [64, "Box"],
              ] as const
            ).map(([bit, label]) => (
              <button
                className="notator-btn rounded px-2 py-1 text-xs aria-pressed:border-notator-accent aria-pressed:bg-notator-accent/15 aria-pressed:text-notator-accent"
                key={bit}
                type="button"
                aria-pressed={!!(value & bit)}
                onClick={() => update({ value: value ^ bit })}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      ) : s === 75 && !editing ? null : (
        <NumberBox
          label={simpleLabel[s] ?? "Value"}
          value={value}
          min={s === 69 || s === 74 ? 1 : 0}
          max={s === 75 || span ? 127 : 255}
          set={(value) => update({ value })}
        />
      )}
      <MarkButtons mark={mark} update={update} />
      {span && (
        <NumberBox
          label="Length in ticks"
          min={editing ? 1 / scale : 1}
          max={Math.floor(65535 / scale)}
          step={editing ? 1 / scale : 1}
          value={mark.lengthTicks ?? 384}
          set={(lengthTicks) => update({ lengthTicks })}
        />
      )}
      {chord && (
        <>
          <Choice
            label="Enharmonic shift"
            options={spellingChoices}
            value={mark.spelling ?? 0}
            set={(spelling) => update({ spelling })}
          />
          <label className="flex flex-col gap-1">
            Upper chord text
            <input
              className={inputClass}
              value={upper === " " ? "" : upper}
              maxLength={25}
              placeholder="e.g. 7"
              onChange={(e) => setQuality(e.target.value, lower)}
            />
          </label>
          <label className="flex flex-col gap-1">
            Lower chord text
            <input
              className={inputClass}
              value={lower}
              maxLength={20}
              placeholder="e.g. m"
              onChange={(e) => setQuality(upper, e.target.value)}
            />
          </label>
        </>
      )}
      {span && (s === 64 || kind >= 2) && (
        <p className="col-span-full text-xs text-notator-text-muted">
          {s === 64
            ? "64 gives a level curve. Higher values bend upward. End rise moves the tip by half a staff space per step."
            : kind === 3
              ? "64 hides the hook. Lower values extend it down, higher values up."
              : "64 draws a level line. Higher values raise the right end."}
        </p>
      )}
      {s === 58 && <GuitarFields mark={mark} update={update} />}
      {((s === 65 && kind === 3) || s === 60 || s === 61) && (
        <label className="col-span-full flex flex-col gap-1">
          {s === 65 ? "Ending label" : "Text"}
          <input
            className={inputClass}
            value={mark.text ?? ""}
            maxLength={80}
            onChange={(e) => update({ text: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

export function MarkPalette({
  mark,
  set,
  activate,
}: {
  mark: NewScoreSymbol;
  set: (mark: NewScoreSymbol) => void;
  activate: () => void;
}) {
  return (
    <div className="col-span-full grid grid-cols-2 gap-2 rounded border border-notator-border p-2 text-[10px] text-notator-text-muted md:grid-cols-1">
      <label className="flex flex-col gap-1">
        Symbol
        <select
          className={inputClass}
          value={mark.subtype}
          onChange={(e) => {
            activate();
            set(defaultMark(Number(e.target.value)));
          }}
        >
          {Object.entries(kinds).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <MarkFields
        mark={mark}
        update={(patch) => {
          activate();
          set({ ...mark, ...patch });
        }}
      />
      <span className="col-span-full leading-relaxed">
        {mark.subtype === 75
          ? "Click a pitch to place a silent note."
          : mark.subtype === 56
            ? "Applies to all parts."
            : "Click the staff to place. Select a mark to edit."}
      </span>
    </div>
  );
}

export type InspectedMark = NotationSymbol & { global?: boolean };
export interface SymbolSelection {
  symbol: InspectedMark;
  apply: (patch: ScoreSymbolEdit) => boolean;
}
export function symbolDraft(s: InspectedMark, scale: number): NewScoreSymbol {
  return {
    subtype: s.subtype,
    tick: (s.fileTick ?? s.tick * scale) / scale,
    lengthTicks: (s.lengthFileTicks ?? s.lengthTicks * scale) / scale,
    text: s.text,
    ...(s.fingering && { fingering: s.fingering.slice() }),
    ...((s.subtype === 58 || s.subtype === 59) && {
      spelling: (s.parameters?.[5] ?? 0) & 7,
    }),
    value: s.value,
    channel: s.channel ?? 0,
    fontStyle: s.fontStyle ?? 0,
    textPosition: s.textPosition ?? 0,
    kind:
      s.subtype === 65
        ? (s.parameters?.[5] ?? 0) & 7
        : s.subtype === 74
          ? (s.parameters?.[2] ?? 0)
          : 0,
    xOffset: s.xOffset ?? 0,
    yOffset: s.yOffset ?? 0,
    x2Offset: (s.parameters?.[4] ?? 64) - 64,
    y2Offset: s.subtype === 64 ? (s.parameters?.[5] ?? 64) - 64 : 0,
  };
}
export function symbolPatch(
  s: InspectedMark,
  draft: NewScoreSymbol,
  scale: number,
): ScoreSymbolEdit {
  const before = symbolDraft(s, scale);
  const patch = identifySymbol(s);
  if (before.tick !== draft.tick) patch.fileTick = draft.tick * scale;
  if (before.lengthTicks !== draft.lengthTicks)
    patch.lengthFileTicks = (draft.lengthTicks ?? 0) * scale;
  if (before.channel !== draft.channel) patch.channel = draft.channel;
  if (before.value !== draft.value) patch.value = draft.value;
  if (draft.fingering && before.fingering?.join() !== draft.fingering.join())
    patch.fingering = draft.fingering;
  if (before.spelling !== draft.spelling) patch.spelling = draft.spelling;
  if (before.kind !== draft.kind) patch.kind = draft.kind;
  if (before.text !== draft.text && draft.text != null) patch.text = draft.text;
  if (before.fontStyle !== draft.fontStyle) patch.fontStyle = draft.fontStyle;
  if (before.textPosition !== draft.textPosition) patch.textPosition = draft.textPosition;
  if (before.xOffset !== draft.xOffset || before.yOffset !== draft.yOffset)
    patch.offset = [draft.xOffset ?? 0, draft.yOffset ?? 0];
  if (before.x2Offset !== draft.x2Offset || before.y2Offset !== draft.y2Offset)
    patch.endOffset = [draft.x2Offset ?? 0, draft.y2Offset ?? 0];
  return patch;
}

export function SymbolInspector({
  selection,
  scale,
  onClose,
}: {
  selection: SymbolSelection;
  scale: number;
  onClose: () => void;
}) {
  const { symbol: s, apply } = selection;
  const [draft, set] = useState(() => symbolDraft(s, scale));
  const [error, setError] = useState("");
  const update = (patch: Partial<NewScoreSymbol>) =>
    set((before) => ({ ...before, ...patch }));
  useEffect(() => {
    if (s.subtype !== 58 && s.subtype !== 59) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("input,textarea,select,[contenteditable]")
      )
        return;
      const delta = spellingKey(e);
      if (delta == null) return;
      e.preventDefault();
      set((before) => ({
        ...before,
        spelling: nextSpelling(before.spelling ?? 0, delta),
      }));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [s.subtype]);
  const span = s.subtype === 64 || s.subtype === 65;
  const styled = s.subtype === 60 || s.subtype === 61;
  const offsets =
    ((s.subtype >= 58 && s.subtype <= 67) ||
      s.subtype === 73 ||
      s.subtype === 74) &&
    s.parameters != null;
  const submit = (remove: boolean) => {
    if (
      apply(
        remove
          ? { ...identifySymbol(s), delete: true }
          : symbolPatch(s, draft, scale),
      )
    )
      onClose();
    else
      setError(
        "Couldn't edit this mark. Check the source position and use up to 80 encoded Atari ST bytes for text.",
      );
  };
  return (
    <NativeDialog
      open
      title={s.global ? "Barline" : s.kind}
      subtitle={s.global ? "All parts" : "Source event · All loop repetitions"}
      onClose={onClose}
      widthClass="w-[408px]"
      footer={
        <>
          <button
            type="button"
            className={btn + " mr-auto text-red-500"}
            onClick={() => submit(true)}
          >
            Remove
          </button>
          <button type="button" className={btn} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={btn + " border-notator-accent text-notator-accent"}
            onClick={() => submit(false)}
          >
            Apply
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 text-[11px] text-notator-text-muted">
        <NumberBox
          label="Source tick"
          value={draft.tick}
          min={-0x1e00 / scale}
          step={1 / scale}
          max={Math.floor((0xffffe - 0x1e00) / scale)}
          set={(tick) => update({ tick })}
        />
        {!s.global && !styled && (
          <NumberBox
            label="Staff"
            min={1}
            max={8}
            value={(draft.channel ?? 0) + 1}
            set={(v) => update({ channel: v - 1 })}
          />
        )}
        <MarkFields mark={draft} update={update} editing scale={scale} />
        {offsets && (
          <>
            <NumberBox
              label="X offset"
              min={-64}
              max={63}
              value={draft.xOffset ?? 0}
              set={(xOffset) => update({ xOffset })}
            />
            <NumberBox
              label="Y offset"
              min={-64}
              max={63}
              value={draft.yOffset ?? 0}
              set={(yOffset) => update({ yOffset })}
            />
          </>
        )}
        {span && (
          <NumberBox
            label="End X offset"
            min={-64}
            max={63}
            value={draft.x2Offset ?? 0}
            set={(x2Offset) => update({ x2Offset })}
          />
        )}
        {s.subtype === 64 && (
          <NumberBox
            label="End rise"
            min={-64}
            max={63}
            value={draft.y2Offset ?? 0}
            set={(y2Offset) => update({ y2Offset })}
          />
        )}
        {error && (
          <p role="alert" className="col-span-full text-notator-amber">
            {error}
          </p>
        )}
      </div>
    </NativeDialog>
  );
}
