"use client";
import { useState, type ReactNode } from "react";
import type {
  HyperEdit,
  HyperLane,
  HyperSet,
  UserGrooveEntry,
} from "@/lib/son-parser/types";
import { hyperTypes, laneName, laneTarget } from "@/lib/notator/hyper";
import { grooveNames, quantizeNames } from "@/lib/notator/timing";

export const field =
  "min-h-7 max-w-full rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[11px] font-medium tabular-nums text-notator-text";
export const button =
  "notator-btn inline-flex min-h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded px-2 py-1 text-[11px] font-medium disabled:opacity-40";
export const label = "flex items-center gap-1.5 text-notator-text-muted";
export const check =
  "flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-notator-text-muted";
export function NumberBox({
  title,
  value,
  min,
  max,
  change,
  wide = false,
}: {
  title: string;
  value: number;
  min: number;
  max: number;
  change: (v: number) => void;
  wide?: boolean;
}) {
  return (
    <label className={label}>
      {title}
      <input
        key={value}
        type="number"
        className={field + (wide ? " w-20" : " w-16")}
        min={min}
        max={max}
        defaultValue={value}
        onBlur={(e) => {
          const el = e.currentTarget;
          const n = Number.isFinite(el.valueAsNumber)
            ? Math.max(min, Math.min(max, Math.round(el.valueAsNumber)))
            : value;
          if (n !== value) change(n);
          el.value = String(n);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.value = String(value);
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
function Target({
  data,
  change,
  convert = false,
}: {
  data: Pick<HyperLane, "statusChannel" | "data1">;
  change: (v: { statusChannel: number; data1: number }) => void;
  convert?: boolean;
}) {
  const { statusChannel, data1 } = data,
    type = statusChannel >> 4;
  return (
    <>
      <label className={label}>
        Type
        <select
          className={field}
          value={Math.max(6, type)}
          onChange={(e) => {
            const next = Number(e.target.value);
            change({
              statusChannel: (next << 4) | (statusChannel & 15),
              data1: next === 7 ? 1 : next === 9 && !data1 ? 36 : data1,
            });
          }}
        >
          {hyperTypes
            .filter(([v]) => !convert || (v >= 8 && v < 15))
            .map(([v, n]) => (
              <option value={v} key={v}>
                {n}
              </option>
            ))}
        </select>
      </label>
      {type >= 7 && type < 15 && (
        <NumberBox
          title="Ch"
          value={(statusChannel & 15) + 1}
          min={1}
          max={16}
          change={(v) =>
            change({ statusChannel: (type << 4) | (v - 1), data1 })
          }
        />
      )}
      {type >= 7 && (type <= 11 || type >= 14) && (
        <NumberBox
          title={
            type === 7
              ? "Command"
              : type === 11
                ? "CC"
                : type === 14
                  ? "Fine"
                  : "Key"
          }
          value={data1}
          min={0}
          max={127}
          change={(v) => change({ statusChannel, data1: v })}
        />
      )}
    </>
  );
}
type ConfigProps = {
  set: HyperSet;
  lane: number;
  update: (patch: Partial<HyperLane>) => void;
};
export function LaneConfig({ set, lane, update }: ConfigProps) {
  const l = set.lanes[lane],
    type = l.statusChannel >> 4;
  return (
    <div className="space-y-2 rounded-lg border border-notator-border bg-notator-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-semibold text-notator-cyan">Lane {lane + 1}</span>
        <input
          key={lane + "-" + l.name}
          className={field + " w-24"}
          aria-label="Instrument name"
          placeholder={laneTarget(l)}
          maxLength={8}
          defaultValue={l.name.trim() === "Name" ? "" : l.name}
          onBlur={(e) => {
            const name = e.currentTarget.value;
            if (name !== l.name && !(name === "" && l.name.trim() === "Name"))
              update({ name });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") {
              e.preventDefault();
              e.currentTarget.value = e.currentTarget.defaultValue;
              e.currentTarget.blur();
            }
          }}
        />
        <Target data={l} change={update} />
        <label className={label}>
          Grid
          <select
            className={field}
            value={l.quantizeIdx}
            onChange={(e) => update({ quantizeIdx: +e.target.value })}
          >
            {quantizeNames.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <NumberBox
          title="Delay"
          value={l.delay}
          min={-127}
          max={127}
          change={(delay) => update({ delay })}
        />
        {type === 9 && (
          <NumberBox
            title="Gate"
            value={l.length}
            min={1}
            max={999}
            change={(length) => update({ length })}
          />
        )}
        <label
          className={check}
          title="Drawing a new hit clears the other adjacent hi-hat lanes in the same time cell."
        >
          <input
            type="checkbox"
            checked={l.hhatChoke}
            onChange={(e) => update({ hhatChoke: e.target.checked })}
          />{" "}
          Hi-hat
        </label>
      </div>
      {type === 15 ? (
        <p className="text-notator-amber">
          Device messages are read-only here. Use the SysEx editor to change the
          dump.
        </p>
      ) : type < 7 ? (
        <p className="text-notator-text-dim">
          Choose a type to show the matching events in this lane.
        </p>
      ) : !l.data1 && type <= 11 ? (
        <p className="text-notator-text-dim">
          Zero matches all values for this event type. Set a note number to draw
          new notes.
        </p>
      ) : null}
    </div>
  );
}

type ToolsProps = {
  set: HyperSet;
  index: number;
  lane: number;
  users: UserGrooveEntry[];
  review: (e: HyperEdit) => void;
  swap: (dest: number) => void;
};
export function HyperTools({
  set,
  index,
  lane,
  users,
  review,
  swap,
}: ToolsProps) {
  const l = set.lanes[lane];
  const [mode, choose] = useState("groove");
  const [groove, setGroove] = useState(-1);
  const [target, setTarget] = useState((index + 1) % 8);
  const [dest, setDest] = useState((lane + 1) % 16);
  const [offset, setOffset] = useState(1);
  const [to, change] = useState({
    statusChannel:
      l.statusChannel >= 128 && l.statusChannel < 240 ? l.statusChannel : 144,
    data1: l.data1,
  });
  const midi = l.statusChannel >= 128 && l.statusChannel < 240;
  const tools: Record<
    string,
    { name: string; fields?: ReactNode; disabled?: boolean; run: () => void }
  > = {
    groove: {
      name: "Groove this instrument",
      fields: (
        <select
          className={field}
          aria-label="Groove"
          value={groove}
          onChange={(e) => setGroove(+e.target.value)}
        >
          {grooveNames.map((name, n) => (
            <option key={n} value={-1 - n}>
              {name}
            </option>
          ))}
          {users.map((u, n) => (
            <option key={n} value={n + 1} disabled={!u.pattern}>
              User {n + 1} ·{" "}
              {u.pattern ? "P" + u.pattern + " T" + (u.track + 1) : "empty"}
            </option>
          ))}
        </select>
      ),
      run: () => review({ kind: "groove", groove, lane }),
    },
    offset: {
      name: "Adjust values",
      fields: (
        <NumberBox
          title="Offset"
          min={-127}
          max={127}
          value={offset}
          change={setOffset}
        />
      ),
      run: () => review({ kind: "offset", delta: offset, lane }),
    },
    clean: {
      name: "Clear overlapping hi-hats",
      fields: (
        <span className="text-notator-text-muted">
          Keep this lane. Clean the adjacent hi-hat lanes.
        </span>
      ),
      disabled: !l.hhatChoke,
      run: () => review({ kind: "clean", lane }),
    },
    copy: {
      name: "Copy events to lane",
      disabled:
        !midi ||
        dest === lane ||
        set.lanes[dest].statusChannel < 128 ||
        set.lanes[dest].statusChannel >= 240,
      run: () => review({ kind: "copy", lane, to: dest }),
    },
    swap: {
      name: "Swap lane positions",
      disabled: dest === lane,
      run: () => swap(dest),
    },
    convert: {
      name: "Convert this instrument",
      disabled: !midi,
      fields: <Target data={to} change={change} convert />,
      run: () => review({ kind: "convert", lane, ...to }),
    },
    bank: {
      name: "Convert all to set",
      fields: (
        <>
          <select
            className={field}
            aria-label="Destination set"
            value={target}
            onChange={(e) => setTarget(+e.target.value)}
          >
            {Array.from({ length: 8 }, (_, i) => (
              <option key={i} value={i} disabled={i === index}>
                Set {i + 1}
              </option>
            ))}
          </select>
          <span className="text-notator-text-dim">
            Lanes convert in order. A hit can move twice.
          </span>
        </>
      ),
      run: () => review({ kind: "convertSet", target }),
    },
  };
  const tool = tools[mode];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className={label}>
        Tools{" "}
        <select
          className={field}
          value={mode}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(tools).map(([v, t]) => (
            <option key={v} value={v}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {tool.fields}
      {(mode === "copy" || mode === "swap") && (
        <select
          aria-label="Destination lane"
          className={field}
          value={dest}
          onChange={(e) => setDest(+e.target.value)}
        >
          {set.lanes.map((l, i) => (
            <option key={i} value={i} disabled={i === lane}>
              {i + 1} · {laneName(l)}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className={button + " text-notator-accent"}
        disabled={tool.disabled}
        onClick={tool.run}
      >
        {mode === "swap" ? "Swap" : "Preview"}
      </button>
    </div>
  );
}
