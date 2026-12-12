"use client";

import type { ReactNode } from "react";
import type {
  AttrFilterMode,
  NoteAttrParams,
  ProcessDataParams,
  QuantizeModeName,
  UserGrooveEntry,
} from "@/lib/son-parser/types";
import { labels as signNames } from "@/lib/score/articulation";
import { NOTEHEADS } from "@/lib/score/notation";
import { FIRST_TICK, LAST_TICK } from "@/lib/notator/event-list";
import { midiNoteName } from "@/lib/notator/format";
import {
  grooveNames,
  quantizeModes,
  quantizeNames,
} from "@/lib/notator/timing";
import { CommitNumberInput } from "@/components/ui/CommitInput";

const field =
  "min-w-0 max-w-full rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text hover:enabled:border-notator-border-bright disabled:opacity-55";
const group =
  "overflow-hidden rounded-lg border border-notator-border bg-notator-panel divide-y divide-notator-border/75";
const row =
  "flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-1.5";
const modes: QuantizeModeName[] = [
  "musicalI",
  "musicalII",
  "capture",
  "onAndOff",
  "on",
  "all",
];
const sequence = (n: number, first = 0) =>
  Array.from({ length: n }, (_, i) => i + first);

function Check({
  checked,
  label,
  onChange,
  children,
}: {
  checked: boolean;
  label: string;
  onChange: (v: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className={row}>
      <label className="flex min-h-7 flex-auto cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span
          className={
            checked
              ? "font-medium text-notator-text"
              : "text-notator-text-muted"
          }
        >
          {label}
        </span>
      </label>
      {children && (
        <fieldset
          disabled={!checked}
          className="flex min-w-0 flex-wrap items-center justify-end gap-1.5"
        >
          {children}
        </fieldset>
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  wide = false,
  pitch = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  wide?: boolean;
  pitch?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-1">
      {pitch && (
        <span aria-hidden className="text-[10px] text-notator-text-dim">
          {midiNoteName(value)}
        </span>
      )}
      <CommitNumberInput
        className={wide ? "h-8 w-[5.4rem] !text-xs" : "h-8 w-14 !text-xs"}
        value={value}
        onCommit={onChange}
        min={min}
        max={max}
        ariaLabel={label}
      />
    </div>
  );
}

type Data = Required<ProcessDataParams>;
export function DataFields({
  p,
  patch,
  grooves,
}: {
  p: Data;
  patch: (p: Partial<Data>) => void;
  grooves: UserGrooveEntry[];
}) {
  return (
    <div className="grid gap-2 text-xs">
      <div className={group}>
        <Check
          label="Limit to ticks"
          checked={p.enRange}
          onChange={(enRange) => patch({ enRange })}
        >
          <NumberField
            wide
            label="Start tick"
            value={p.rangeStart}
            min={FIRST_TICK}
            max={LAST_TICK}
            onChange={(rangeStart) => patch({ rangeStart })}
          />
          <span aria-hidden>–</span>
          <NumberField
            wide
            label="End tick (excluded)"
            value={p.rangeEnd}
            min={FIRST_TICK + 1}
            max={LAST_TICK + 1}
            onChange={(rangeEnd) => patch({ rangeEnd })}
          />
        </Check>
        <Check
          label="Quantize"
          checked={p.enQuantize}
          onChange={(enQuantize) => patch({ enQuantize })}
        >
          <select
            aria-label="Quantize grid"
            className={field}
            value={p.quantizeIdx}
            onChange={(e) => patch({ quantizeIdx: Number(e.target.value) })}
          >
            {[...quantizeNames, "Off"].map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Quantize mode"
            className={field}
            value={p.quantizeMode}
            onChange={(e) =>
              patch({ quantizeMode: e.target.value as QuantizeModeName })
            }
          >
            {modes.map((v, i) => (
              <option key={v} value={v}>
                {quantizeModes[i]}
              </option>
            ))}
          </select>
        </Check>
        <Check
          label="Groove"
          checked={p.enGroove}
          onChange={(enGroove) => patch({ enGroove })}
        >
          <select
            aria-label="Groove template"
            className={field + " w-48"}
            value={p.groove}
            onChange={(e) => patch({ groove: Number(e.target.value) })}
          >
            <option value={0} disabled={p.enRange}>
              Reapply track grid
            </option>
            <optgroup label="Preset grooves">
              {grooveNames.map((name, i) => (
                <option key={i} value={-i - 1}>
                  {name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Song templates">
              {grooves.map((template, i) => (
                <option key={i} value={i + 1} disabled={!template.pattern}>
                  User {i + 1} ·{" "}
                  {template.pattern
                    ? "P" + template.pattern + " / T" + (template.track + 1)
                    : "Empty"}
                </option>
              ))}
            </optgroup>
          </select>
        </Check>
        <Check
          label="Delay"
          checked={p.enDelay}
          onChange={(enDelay) => patch({ enDelay })}
        >
          <NumberField
            wide
            label="Delay in file ticks"
            value={p.delay}
            min={-32000}
            max={32000}
            onChange={(delay) => patch({ delay })}
          />{" "}
          ticks
        </Check>
        <Check
          label="Reset timing memory"
          checked={p.enSubtickReset}
          onChange={(enSubtickReset) => patch({ enSubtickReset })}
        />
      </div>
      <div className={group}>
        <Check
          label="MIDI channel"
          checked={p.enChannel}
          onChange={(enChannel) => patch({ enChannel })}
        >
          <NumberField
            label="Output MIDI channel"
            value={p.channel}
            min={1}
            max={16}
            onChange={(channel) => patch({ channel })}
          />
        </Check>
        <Check
          label="Transpose"
          checked={p.enTranspose}
          onChange={(enTranspose) => patch({ enTranspose })}
        >
          <NumberField
            label="Transpose by semitones"
            value={p.transpose}
            min={-96}
            max={96}
            onChange={(transpose) => patch({ transpose })}
          />{" "}
          semitones
        </Check>
        <Check
          label="Keep keys"
          checked={p.enKeyRange}
          onChange={(enKeyRange) => patch({ enKeyRange })}
        >
          <NumberField
            pitch
            label="Lowest key"
            value={p.keyLowest}
            min={0}
            max={127}
            onChange={(keyLowest) => patch({ keyLowest })}
          />
          <span aria-hidden>–</span>
          <NumberField
            pitch
            label="Highest key"
            value={p.keyHighest}
            min={1}
            max={127}
            onChange={(keyHighest) => patch({ keyHighest })}
          />
        </Check>
      </div>
      <div className={group}>
        <Check
          label="Velocity offset"
          checked={p.enVelocity}
          onChange={(enVelocity) => patch({ enVelocity })}
        >
          <NumberField
            label="Add to velocity"
            value={p.velocityOff}
            min={-127}
            max={127}
            onChange={(velocityOff) => patch({ velocityOff })}
          />
        </Check>
        <Check
          label="Dynamics"
          checked={p.enCompress}
          onChange={(enCompress) => patch({ enCompress })}
        >
          <select
            aria-label="Velocity compression"
            className={field}
            value={p.compress}
            onChange={(e) => patch({ compress: Number(e.target.value) })}
          >
            {[
              "Expand ×4",
              "Expand ×2",
              "Unchanged",
              "Compress ½",
              "Compress ¼",
              "Compress ⅛",
              "Fix at 64",
            ].map((label, i) => (
              <option key={i} value={i - 2}>
                {label}
              </option>
            ))}
          </select>
        </Check>
        <Check
          label="Crescendo"
          checked={p.enCrescendo}
          onChange={(enCrescendo) => patch({ enCrescendo })}
        >
          <NumberField
            label="Starting velocity"
            value={p.crescStart}
            min={1}
            max={127}
            onChange={(crescStart) => patch({ crescStart })}
          />
          <span aria-hidden>→</span>
          <NumberField
            label="Ending velocity"
            value={p.crescEnd}
            min={1}
            max={127}
            onChange={(crescEnd) => patch({ crescEnd })}
          />
        </Check>
      </div>
    </div>
  );
}

type FilterProps = {
  label: string;
  mode: AttrFilterMode;
  lo: number;
  hi: number;
  min: number;
  max: number;
  exclusive?: boolean;
  onMode: (v: AttrFilterMode) => void;
  onLo: (v: number) => void;
  onHi: (v: number) => void;
};
function Filter({
  label,
  mode,
  lo,
  hi,
  min,
  max,
  exclusive,
  onMode,
  onLo,
  onHi,
}: FilterProps) {
  return (
    <div className={row}>
      <label className="flex flex-auto items-center justify-between gap-2 text-notator-text-muted">
        {label}
        <select
          aria-label={label + " filter"}
          className={field + " w-24"}
          value={mode}
          onChange={(e) => onMode(e.target.value as AttrFilterMode)}
        >
          <option value="all">All</option>
          <option value="equal">Equals</option>
          <option value="inside">Inside</option>
          <option value="outside">Outside</option>
        </select>
      </label>
      {mode !== "all" && (
        <div className="ml-auto inline-flex items-center gap-1">
          <NumberField
            wide={max > 127}
            pitch={label === "Pitch"}
            label={label + (mode === "equal" ? " value" : " lower limit")}
            min={min}
            max={exclusive ? max - 1 : max}
            value={lo}
            onChange={onLo}
          />
          {mode !== "equal" && (
            <>
              <span>–</span>
              <NumberField
                wide={max > 127}
                pitch={label === "Pitch"}
                label={label + " upper limit"}
                min={exclusive ? min + 1 : min}
                max={max}
                value={hi}
                onChange={onHi}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

type Attrs = Required<NoteAttrParams>;
type Key = Extract<keyof Attrs, `attr${number}${string}`>;
const list = (labels: readonly string[], step = 1) =>
  labels.map((label, i) => [i * step, label] as const);
const marks: (readonly [
  Key,
  string,
  ReadonlyArray<readonly [number, string]>,
])[] = [
  ["attr8Glyph", "Notehead", list(NOTEHEADS.map(([, label]) => label))],
  ["attr7Stem", "Stem", list(["Auto", "Up", "Down", "Hidden"], 4)],
  ["attr6Dir", "Tie direction", list(["Auto", "Up", "Down"], 32)],
  ["attr5Flag", "Size", list(["Standard", "Miniature"], 16)],
  [
    "attr1Enharmonic",
    "Enharmonic shift",
    sequence(5, -2).map((n) => [n, n === 0 ? "Auto" : String(n)]),
  ],
  ["attr2Flag", "Courtesy accidental", list(["Off", "On"], 8)],
  ["attr3Mode", "Accidental gap", list(["Default", "1", "2", "3"], 32)],
  [
    "attr4Offset",
    "Horizontal offset",
    sequence(31, -15).map((n) => [n, n === 0 ? "Auto" : String(n)]),
  ],
  ["attr9Glyph", "Gate mark", list(signNames.gate.slice(0,3))],
  [
    "attr10Glyph",
    "Velocity mark",
    list([...signNames.accent, "Stopped (10)"]),
  ],
];

export function AttributeFields({
  p,
  patch,
}: {
  p: Attrs;
  patch: (p: Partial<Attrs>) => void;
}) {
  return (
    <div className="grid gap-3 text-xs">
      <div className={group}>
        <label className={row + " text-notator-text-muted"}>
          MIDI channel
          <select
            className={field + " w-24"}
            value={p.channelEqual ?? ""}
            onChange={(e) =>
              patch({
                channelEqual:
                  e.target.value === "" ? null : Number(e.target.value),
              })
            }
          >
            <option value="">All</option>
            {sequence(16).map((n) => (
              <option value={n} key={n}>
                {n + 1}
              </option>
            ))}
          </select>
        </label>
        <Filter
          label="Pitch"
          mode={p.pitchMode}
          min={0}
          max={127}
          lo={p.pitchLo}
          hi={p.pitchHi}
          onMode={(pitchMode) => patch({ pitchMode })}
          onLo={(pitchLo) => patch({ pitchLo })}
          onHi={(pitchHi) => patch({ pitchHi })}
        />
        {p.pitchMode === "equal" && (
          <Check
            label="Match any octave"
            checked={p.pitchAnyOctave}
            onChange={(pitchAnyOctave) => patch({ pitchAnyOctave })}
          />
        )}
        <Filter
          label="Velocity"
          mode={p.velocityMode}
          min={1}
          max={127}
          lo={p.velocityLo}
          hi={p.velocityHi}
          onMode={(velocityMode) => patch({ velocityMode })}
          onLo={(velocityLo) => patch({ velocityLo })}
          onHi={(velocityHi) => patch({ velocityHi })}
        />
        <Filter
          label="Position"
          mode={p.positionMode}
          min={FIRST_TICK}
          max={LAST_TICK + 1}
          lo={p.positionStart}
          hi={p.positionEnd}
          exclusive
          onMode={(positionMode) => patch({ positionMode })}
          onLo={(positionStart) => patch({ positionStart })}
          onHi={(positionEnd) => patch({ positionEnd })}
        />
        <Filter
          label="Length"
          mode={p.lengthMode}
          min={0}
          max={0xffffe}
          lo={p.lengthLo}
          hi={p.lengthHi}
          onMode={(lengthMode) => patch({ lengthMode })}
          onLo={(lengthLo) => patch({ lengthLo })}
          onHi={(lengthHi) => patch({ lengthHi })}
        />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {marks.map(([key, label, items]) => (
          <label
            key={key}
            className="flex min-w-0 flex-col justify-end gap-1 text-[11px] text-notator-text-muted"
          >
            {label}
            <select
              className={
                field + (p[key] == null ? "" : " border-notator-cyan/70")
              }
              value={p[key] ?? ""}
              onChange={(e) =>
                patch({
                  [key]: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            >
              <option value="">Keep existing</option>
              {items.map(([n, name]) => (
                <option key={n} value={n}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}
