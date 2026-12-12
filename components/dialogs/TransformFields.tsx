"use client";

import type {
  TransformSet,
  TransformCondition,
  MultiTransformOptions,
} from "@/lib/son-parser/types";
import {
  condition,
  dimensionLabel,
  dimensions,
  eventTypes,
  bounds,
  type Dimension,
  type TransformTarget,
} from "@/lib/notator/transform";
import { midiNoteName } from "@/lib/notator/format";
import { CommitNumberInput } from "@/components/ui/CommitInput";

export const control =
  "min-w-0 max-w-full rounded-md border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text hover:enabled:border-notator-border-bright disabled:opacity-55";
export const action =
  "notator-btn rounded-md border-notator-border bg-notator-panel px-2.5 py-1.5 text-xs text-notator-text-muted hover:border-notator-border-bright disabled:opacity-45";
export const panel =
  "min-w-0 rounded-lg border border-notator-border bg-notator-panel";
const heading = "px-3 pt-3 pb-2 font-semibold text-notator-text";
const line =
  "flex min-h-11 flex-wrap items-center gap-2 border-t border-notator-border/60 px-3 py-1.5";
type Props = {
  model: TransformSet;
  update: (v: Partial<TransformSet>) => void;
  target: TransformTarget;
};
function Value({
  value,
  onChange,
  label,
  min = -32768,
  max = 32767,
  step = 1,
  disabled = false,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <CommitNumberInput
      ariaLabel={label}
      min={min}
      max={max}
      step={step}
      value={value}
      onCommit={onChange}
      disabled={disabled}
      className={
        (max > 32767 || min < 0 ? "w-[6rem]" : "w-[4rem]") + " h-7 text-xs!"
      }
    />
  );
}
export function ScopeFields({
  channel,
  value,
  onChange,
  pattern,
}: {
  channel: number;
  value?: MultiTransformOptions;
  onChange: (v?: MultiTransformOptions) => void;
  pattern: number;
}) {
  const patch = (p: Partial<MultiTransformOptions>) =>
    value && onChange({ ...value, ...p });
  const label =
    channel % 32 === 0
      ? "Original"
      : String.fromCharCode(65 + (channel >> 5)) + " " + (channel % 32);
  return (
    <div className={panel}>
      <label className="flex cursor-pointer items-center gap-2 px-3 py-2.5">
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) =>
            onChange(
              e.target.checked
                ? {
                    fromPattern: Math.max(1, pattern),
                    toPattern: Math.max(1, pattern),
                    allChannels: false,
                    includeMuted: false,
                  }
                : undefined,
            )
          }
        />
        <span className="font-semibold text-notator-text">Multiple tracks</span>
        <span className="ml-auto text-[11px] text-notator-text-dim">
          {value ? "Includes both patterns" : "Selected track only"}
        </span>
      </label>
      {value && (
        <>
          <div className={line}>
            <span className="mr-auto">Patterns</span>
            <Value
              label="First pattern"
              min={1}
              max={99}
              value={value.fromPattern}
              onChange={(n) =>
                patch({
                  fromPattern: n,
                  toPattern: Math.max(n, value.toPattern),
                })
              }
            />
            <span>to</span>
            <Value
              label="Last pattern"
              min={1}
              max={99}
              value={value.toPattern}
              onChange={(n) =>
                patch({
                  toPattern: n,
                  fromPattern: Math.min(n, value.fromPattern),
                })
              }
            />
            <button
              type="button"
              className={action}
              onClick={() => patch({ fromPattern: 1, toPattern: 99 })}
            >
              All 99
            </button>
          </div>
          <div className={line}>
            <select
              className={control + " flex-auto"}
              aria-label="Track channel filter"
              value={Number(value.allChannels)}
              onChange={(e) => patch({ allChannels: e.target.value === "1" })}
            >
              <option value={0}>Same track channel · {label}</option>
              <option value={1}>All track channels</option>
            </select>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={value.includeMuted}
                onChange={(e) => patch({ includeMuted: e.target.checked })}
              />
              Include muted
            </label>
          </div>
        </>
      )}
    </div>
  );
}
function TestRow({ model: m, target: t, update, k }: { k: Dimension } & Props) {
  const cond: TransformCondition = m[(k + "Cond") as `${Dimension}Cond`];
  const name = dimensionLabel(k, m.statusCond ? m.status : 0);
  const offset = k === "channel" ? 1 : 0;
  const range = cond === "inside" || cond === "outside";
  const [min, max] = bounds(k);
  const [a, b] = m[k];
  const pitch =
    k === "data1" && m.statusCond && [0x80, 0x90, 0xa0].includes(m.status);
  const setBounds = (lo: number, hi: number) => update({ [k]: [lo, hi] });
  const explain =
    cond === "outside"
      ? k === "length"
        ? "All lengths pass in 3.21"
        : "Matches values outside the displayed interval"
      : cond === "inside"
        ? "Matches both endpoints and everything between them"
        : "";
  return (
    <div className={line}>
      <span className="w-24 grow font-medium">{name}</span>
      <select
        aria-label={name + " condition"}
        className={control + " w-[6.4rem]"}
        value={cond}
        onChange={(e) =>
          update(condition(m, k, e.target.value as TransformCondition, t))
        }
      >
        <option value="all">Any</option>
        <option value="equal">Equals</option>
        <option value="inside">Inside</option>
        <option value="outside">Outside</option>
      </select>
      {cond !== "all" && (
        <div
          className="ml-auto flex flex-wrap items-center justify-end gap-1.5"
          title={explain}
        >
          {pitch && (
            <span className="text-[11px] text-notator-cyan">
              {midiNoteName(a)}
              {range ? " – " + midiNoteName(b - 1) : ""}
            </span>
          )}
          <Value
            label={name + (range ? " from" : " equals")}
            min={min + offset}
            max={max + offset}
            value={a + offset}
            onChange={(n) =>
              setBounds(n - offset, range ? Math.max(b, n - offset + 1) : b)
            }
          />
          {range && (
            <>
              <span>to</span>
              <Value
                label={name + " through"}
                min={min + offset}
                max={max + offset}
                value={b - 1 + offset}
                onChange={(n) =>
                  setBounds(Math.min(a, n - offset), n - offset + 1)
                }
              />
            </>
          )}
        </div>
      )}
      {k === "position" && (
        <button
          type="button"
          className={action + " ml-auto"}
          onClick={() =>
            update({ positionCond: "inside", position: [t.left, t.right] })
          }
        >
          {t.fromLocators ? "Use locators" : "Use track"}
        </button>
      )}
    </div>
  );
}
export function MatchFields(p: Props) {
  const { model: m, update } = p;
  return (
    <div className={panel}>
      <h3 className={heading}>Match events</h3>
      <label className={line}>
        Event type
        <select
          className={control + " ml-auto"}
          value={m.statusCond ? m.status : 0}
          onChange={(e) => {
            const n = Number(e.target.value);
            update(
              n
                ? { statusCond: true, status: n, resultStatus: n }
                : { statusCond: false },
            );
          }}
        >
          <option value={0}>Any status</option>
          {eventTypes.map(([n, label]) => (
            <option key={n} value={n}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {dimensions.map((k) => (
        <TestRow key={k} k={k} {...p} />
      ))}
      <p className="border-t border-notator-border/60 px-3 py-2 text-[11px] text-notator-text-dim">
        Ranges include both endpoints. Position starts at tick 0. Length applies
        to note starts.{" "}
        {m.mode === 1 &&
          "Choose Outside to keep a range and remove the rest of that type."}
      </p>
    </div>
  );
}
export function OperationFields({ model: m, update }: Props) {
  const status = m.statusCond ? m.status : 0;
  const kind = (v: number) => dimensionLabel(dimensions[v - 1], status);
  const ops = [
    ["opMul", "Multiply"],
    ["opAdd", "Add"],
    ["opRamp", "Ramp"],
    ["opRandom", "Random"],
    ["opMap", "Map"],
  ] as const;
  return (
    <div className={panel}>
      <h3 className={heading}>Process one value</h3>
      <label className={line}>
        Field
        <select
          className={control + " ml-auto"}
          value={m.process}
          onChange={(e) => update({ process: Number(e.target.value) })}
        >
          <option value={0}>No processing</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {kind(n)}
            </option>
          ))}
        </select>
      </label>
      {!!m.process && (
        <>
          <div className={line}>
            {ops.map(([k, label]) => (
              <label
                key={k}
                className="mr-1 flex cursor-pointer items-center gap-1.5"
              >
                <input
                  type="checkbox"
                  checked={m[k]}
                  onChange={(e) => update({ [k]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
          {(m.opMul || m.opAdd) && (
            <div className={line}>
              {m.opMul && (
                <>
                  <span>Multiply by</span>
                  <Value
                    label="Multiplier"
                    min={-214748.3648}
                    max={214748.3647}
                    step={0.0001}
                    value={m.mul / 10000}
                    onChange={(v) => update({ mul: Math.round(v * 10000) })}
                  />
                </>
              )}
              {m.opAdd && (
                <>
                  <span>Add</span>
                  <Value
                    label="Amount to add"
                    value={m.add}
                    onChange={(v) => update({ add: v })}
                  />
                </>
              )}
            </div>
          )}
          {(m.opRamp || m.opRandom) && (
            <div className={line}>
              <span>Start</span>
              <Value
                label="Start offset"
                value={m.start}
                onChange={(v) => update({ start: v })}
              />
              <span>End</span>
              <Value
                label="End offset"
                value={m.end}
                onChange={(v) => update({ end: v })}
              />
              {m.opRamp && (
                <span className="w-full text-[11px]">
                  {m.positionCond === "inside"
                    ? "Ramp spans the Position interval."
                    : "Ramp advances by one per match. Set Position to Inside for a time-based ramp."}
                </span>
              )}
            </div>
          )}
          {m.opMap && (
            <label className={line}>
              Universal map
              <select
                aria-label="Universal map"
                className={control + " ml-auto"}
                value={m.map}
                onChange={(e) => update({ map: Number(e.target.value) })}
              >
                {[0, 1, 2, 3, 4].map((i) => (
                  <option value={i} key={i}>
                    {i === 4 ? "4 · Drum outputs" : "Map " + i}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
    </div>
  );
}
export function ResultFields({ model: m, update }: Props) {
  const status = m.statusCond ? m.status : 0;
  const dest = m.statusCond ? m.resultStatus : 0;
  const keys = [
    "resultChannel",
    "resultData1",
    "resultData2",
    "resultLength",
  ] as const;
  return (
    <div className={panel}>
      <h3 className={heading}>Result</h3>
      {m.statusCond && (
        <label className={line}>
          Output type
          <select
            className={control + " ml-auto"}
            value={m.resultStatus}
            onChange={(e) => update({ resultStatus: Number(e.target.value) })}
          >
            {eventTypes.map(([n, label]) => (
              <option key={n} value={n}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {m.statusCond && m.status > 0x90 && m.resultStatus === 0x90 && (
        <label className={line}>
          <input
            type="checkbox"
            checked={m.autoNoteOff}
            onChange={(e) => update({ autoNoteOff: e.target.checked })}
          />
          Automatic note-off on live input
        </label>
      )}
      {keys.map((k, i) => {
        const name = dimensionLabel(dimensions[i], dest);
        const length = i === 3;
        const fixed = length ? m[k] > 0 : m[k] >= 0;
        const delta = i === 0 ? 1 : 0;
        const limit = [15, 127, dest === 0x70 ? 32767 : 127, 32767][i];
        const fallback = [0, 60, 100, 48][i];
        return (
          <div key={k} className={line}>
            <span className="mr-auto font-medium">{name}</span>
            <select
              aria-label={"Result " + name}
              className={control}
              value={fixed ? "fixed" : length && m[k] < 0 ? -1 : m[k]}
              onChange={(e) =>
                update({
                  [k]:
                    e.target.value === "fixed"
                      ? fallback
                      : Number(e.target.value),
                })
              }
            >
              <option value={length ? 0 : -1}>Keep original</option>
              <option value="fixed">Fixed value</option>
              {length ? (
                <option value={-1}>Use length</option>
              ) : (
                dimensions.slice(0, 5).map((field, j) => (
                  <option key={field} value={-2 - j}>
                    Use {dimensionLabel(field, status).toLowerCase()}
                    {j + 1 === m.process ? " · processed" : ""}
                  </option>
                ))
              )}
            </select>
            {fixed && (
              <Value
                label={"Fixed " + name}
                min={length ? 1 : delta}
                max={limit + delta}
                value={m[k] + delta}
                onChange={(v) => update({ [k]: v - delta })}
              />
            )}
          </div>
        );
      })}
      <p className="border-t border-notator-border/60 px-3 py-2 text-[11px] text-notator-text-dim">
        Keep original bypasses processing. Use copies the chosen field after
        processing. Positions move directly.
      </p>
    </div>
  );
}
