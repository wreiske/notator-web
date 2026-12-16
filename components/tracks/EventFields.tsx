"use client";

import { maskLabel } from "@/lib/midi/human-touch";
import { handshakeEvent, handshakes } from "@/lib/midi/handshake";
import { useState } from "react";
import type {
  EventEdit,
  EventField,
  EventInfo,
  InsertRecord,
  SignatureChange,
} from "@/lib/son-parser/types";
import { songPosition } from "@/lib/son-parser/types";
import {
  eventLabel,
  eventPosition,
  fileTickForBar,
  FIRST_TICK,
  hasChannel,
  insertChoices,
  LAST_TICK,
  realtime,
} from "@/lib/notator/event-list";
import { midiNoteName, signatureAtTick } from "@/lib/notator/format";
import { formatTicksAsMs } from "@/lib/notator/mouse-ux";
import {
  CommitNumberInput,
  CommitTextInput,
} from "@/components/ui/CommitInput";

const selectClass =
  "min-w-0 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[11px] text-notator-text";

type Change = (field: EventField, value: number) => void;

function CommandValue({
  subtype,
  value,
  label,
  commit,
}: {
  subtype: number;
  value: number;
  label: string;
  commit: (v: number) => void;
}) {
  if (subtype>=21 && subtype<=24) {
    return <span className="inline-flex items-center gap-1">
      {(subtype===24?[3,0]:[0]).map(shift=><select className={selectClass}
        key={shift} aria-label={label+" outputs"+(subtype===24?(shift?" first":" second"):"")}
        value={(value>>shift)&7}
        onChange={e=>commit(((value & ~(7<<shift)) | (Number(e.target.value)<<shift)) & (subtype===24?63:7))}>
        {Array.from({length:8},(_,i)=><option key={i} value={i}>{maskLabel(i)}</option>)}
      </select>)}
    </span>;
  }
  if (subtype === 100 || subtype === 101 || subtype===25) {
    const options =
      subtype === 100
        ? realtime
        : [
            { value: 0, name: "Off" },
            { value: 1, name: "On" },
          ];
    return (
      <select
        className={selectClass}
        aria-label={label}
        value={value}
        onChange={(e) => commit(Number(e.target.value))}
      >
        {!options.some((o) => o.value === value) && (
          <option value={value} disabled>{`Byte ${value}`}</option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
    );
  }
  const tempo = subtype === 1,
    relative = subtype === 2,
    mute = subtype === 3 || subtype === 4;
  return (
    <span className="inline-flex items-center gap-1">
      {mute && "Track"}
      <CommitNumberInput
        ariaLabel={label}
        width={tempo ? 82 : 48}
        min={tempo ? 25 : relative ? -128 : mute ? 1 : 0}
        max={tempo ? 250 : mute ? 16 : 127}
        step={tempo ? 0.0001 : 1}
        value={tempo ? value / 10000 : value}
        onCommit={(v) => commit(tempo ? Math.round(v * 10000) : v)}
      />
      {(tempo || relative) && "BPM"}
    </span>
  );
}

interface RowProps {
  event: EventInfo;
  partner?: EventInfo;
  drumNames?: string[];
  lengthTimeDisplay?: boolean;
  bpm?: number;
  hiRes1536?: boolean;
  onEdit: (edit: EventEdit) => void;
}

/** The three value columns are grouped by message type. One-data-byte
 * messages never expose the unused byte. A bend is a signed 14-bit value. */
export function EventFields({
  event: e,
  partner,
  drumNames,
  lengthTimeDisplay = false,
  bpm = 120,
  hiRes1536 = false,
  onEdit,
}: RowProps) {
  const set: Change = (field, value) =>
    onEdit({ kind: "set", index: e.index, field, value });
  const label = `Event ${e.index}`;
  const title = eventLabel(e, drumNames);
  const cell = "px-2 py-1";
  const midi = e.status >= 8 && e.status <= 14;
  const command = e.commandValue;
  const wait = handshakeEvent(e);
  const attack = e.status === 9 && e.data2 > 0;
  const release = e.note && !attack;
  const text =
    e.status === 7 &&
    ([59, 60, 61].includes(e.data1) || (e.data1 === 65 && e.text != null));
  return (
    <>
      <td className={cell} data-fast="channel" data-heading="Ch">
        {hasChannel(e) ? (
          <CommitNumberInput
            value={e.channel + 1}
            min={1}
            max={16}
            width={39}
            ariaLabel={label + " channel"}
            onCommit={(v) => set("channel", v - 1)}
          />
        ) : (
          "—"
        )}
      </td>
      {wait ? (
        <>
          <td className={cell} data-heading="Command">
            <select
              className={selectClass + " w-16"}
              value={wait.code}
              title={wait.name}
              aria-label={label + " handshake command"}
              aria-describedby={`event-wait-${e.index}`}
              onChange={(event) => set("data1", Number(event.target.value))}
            >
              {Object.values(handshakes).map(({ code, name }) => (
                <option key={code} value={code}>
                  {code === wait.code ? code : `${code} · ${name}`}
                </option>
              ))}
            </select>
          </td>
          <td className={cell} data-heading="Value">
            <CommitNumberInput
              ariaLabel={label + " handshake value"}
              width={48}
              min={0}
              max={255}
              value={wait.value}
              onCommit={(v) => set("data2", v)}
            />
          </td>
        </>
      ) : command != null ? (
        <td className={cell} colSpan={2}>
          <CommandValue
            subtype={e.data1}
            value={command}
            label={label + " " + e.kind}
            commit={(v) => set("command", v)}
          />
        </td>
      ) : e.status === 14 ? (
        <td className={cell} colSpan={2}>
          <CommitNumberInput
            ariaLabel={label + " bend"}
            width={74}
            min={-8192}
            max={8191}
            value={(e.data2 << 7) + e.data1 - 8192}
            onCommit={(v) => set("bend", v)}
          />
        </td>
      ) : midi || e.status === 15 ? (
        <>
          <td className={cell} data-midi-entry={midi ? "data1" : undefined} data-heading={e.note ? "Key" : "Data 1"}>
            <CommitNumberInput
              value={e.data1}
              min={0}
              max={127}
              width={46}
              ariaLabel={label + " data 1"}
              onCommit={(v) => set("data1", v)}
            />
          </td>
          <td className={cell} data-midi-entry={midi ? "data2" : undefined} data-heading={e.note ? "Velocity" : "Data 2"}>
            {![12, 13].includes(e.status) && (
              <CommitNumberInput
                value={e.data2}
                min={attack ? 1 : 0}
                max={127}
                width={46}
                ariaLabel={
                  label +
                  (e.note
                    ? attack
                      ? " velocity"
                      : " release velocity"
                    : " data 2")
                }
                onCommit={(v) => set("data2", v)}
              />
            )}
          </td>
        </>
      ) : (
        <td className={cell + " font-mono text-notator-text-dim"} colSpan={2}>
          {e.status === 7 ? `P_USER ${e.data1}` : "—"}
        </td>
      )}
      <td className={cell + " event-details text-notator-text-dim"}>
        {text ? (
          <CommitTextInput
            value={e.text ?? ""}
            maxLength={80}
            className="min-w-28 w-full"
            ariaLabel={label + " text"}
            onCommit={(v) => onEdit({ kind: "text", index: e.index, text: v })}
          />
        ) : (
          <div className="flex items-center gap-2">
            <span
              id={wait ? `event-wait-${e.index}` : undefined}
              className={wait ? "whitespace-normal leading-snug" : "truncate"}
            >
              {title}
            </span>
            {attack && (
              <label data-fast="length" className="inline-flex items-center gap-1 text-[10px]">
                Len
                <CommitNumberInput
                  ariaLabel={label + " length in file ticks"}
                  width={62}
                  min={0}
                  max={LAST_TICK - e.fileTick}
                  value={partner ? partner.fileTick - e.fileTick : 0}
                  onCommit={(v) => set("length", v)}
                />
                {!partner
                  ? "Open"
                  : lengthTimeDisplay
                    ? formatTicksAsMs(partner.fileTick - e.fileTick, bpm, hiRes1536)
                    : null}
              </label>
            )}
            {release && (
              <select
                className={selectClass}
                aria-label={label + " release encoding"}
                value={e.status === 9 ? 1 : 0}
                onChange={(ev) => set("viaNoteOn", Number(ev.target.value))}
              >
                <option value={0}>Note off</option>
                <option value={1}>Note on · 0</option>
              </select>
            )}
            {e.status === 12 && <span>Patch {e.data1 + 1}</span>}
            {e.status === 7 && e.commandValue != null && (
              <span className="text-[10px] text-notator-text-muted">
                P_USER {e.data1}
              </span>
            )}
          </div>
        )}
      </td>
    </>
  );
}

interface AddProps {
  scale: number;
  signatures: SignatureChange[];
  at: number;
  onEdit: (edit: EventEdit) => void;
}

export function EventComposer({ scale, signatures, at, onEdit }: AddProps) {
  const [tick, setTick] = useState(at);
  const [choice, setChoice] = useState(0);
  const measure = signatureAtTick(signatures, tick / scale).barTicks;
  const choices = insertChoices(scale, measure);
  const [draft, setDraft] = useState<InsertRecord | null>(null);
  const record = draft ?? choices[choice].record;
  const command = record.kind === "command";
  const text = record.kind === "symbol" ? record.symbol.text : null;
  const error =
    record.kind === "symbol" &&
    record.symbol.subtype !== 65 &&
    text != null &&
    !text.trim();
  const update = (patch: Partial<InsertRecord>) =>
    setDraft({ ...record, ...patch } as InsertRecord);
  const fields = (
    label: string,
    value: number,
    change: (v: number) => void,
    min = 0,
    max = 127,
    width = 46,
  ) => (
    <label className="inline-flex items-center gap-1 text-notator-text-dim">
      {label}
      <CommitNumberInput
        min={min}
        max={max}
        value={value}
        width={width}
        ariaLabel={"New event " + label}
        onCommit={change}
      />
    </label>
  );
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 py-0.5 text-[11px]">
      <select
        className={selectClass}
        id="event-insert-kind"
        aria-label="Event type to insert"
        value={choice}
        onChange={(e) => {
          setChoice(Number(e.target.value));
          setDraft(null);
        }}
      >
        {(["MIDI", "Commands", "Score"] as const).map((group) => (
          <optgroup label={group} key={group}>
            {choices.map((o, i) =>
              o.group === group ? (
                <option key={o.label} value={i}>
                  {o.label}
                </option>
              ) : null,
            )}
          </optgroup>
        ))}
      </select>
      {fields(
        "Bar",
        songPosition(signatures, Math.max(0, tick / scale)).bar + 1,
        (b) => setTick(fileTickForBar(b, scale, signatures)),
        1,
        99999,
        52,
      )}
      {fields("Tick", tick, setTick, FIRST_TICK, LAST_TICK, 76)}
      <span className="text-notator-cyan tabular-nums">
        {eventPosition(tick, scale, signatures)}
      </span>
      {record.kind !== "symbol" &&
        (!command || (record.subtype >= 5 && record.subtype <= 12)) &&
        fields(
          "Ch",
          record.channel + 1,
          (v) => update({ channel: v - 1 }),
          1,
          16,
          38,
        )}
      {record.kind === "note" && (
        <>
          {fields("Key", record.key, (v) => update({ key: v }))}
          {midiNoteName(record.key)}
          {fields(
            "Velocity",
            record.velocity,
            (v) => update({ velocity: v }),
            1,
          )}
          {fields(
            "Length",
            record.length,
            (v) => update({ length: v }),
            1,
            LAST_TICK - tick,
            60,
          )}
        </>
      )}
      {record.kind === "midi" &&
        (record.status === 14 ? (
          fields(
            "Bend",
            (record.data2 << 7) + record.data1 - 8192,
            (v) => update({ data1: (v + 8192) & 127, data2: (v + 8192) >> 7 }),
            -8192,
            8191,
            70,
          )
        ) : (
          <>
            {fields(
              record.status === 12
                ? "Program"
                : record.status === 13
                  ? "Pressure"
                  : record.status === 11
                    ? "CC"
                    : "Key",
              record.data1,
              (v) => update({ data1: v }),
            )}
            {![12, 13].includes(record.status) &&
              fields("Value", record.data2, (v) => update({ data2: v }))}
          </>
        ))}
      {command && (
        <CommandValue
          subtype={record.subtype}
          value={record.value}
          label={choices[choice].label}
          commit={(value) => update({ value })}
        />
      )}
      {record.kind === "symbol" && text != null && (
        <input
          aria-label="New symbol text"
          id="event-insert-text"
          maxLength={80}
          className="w-32 rounded border border-notator-border bg-notator-bg px-2 py-1"
          value={text}
          placeholder="Enter text"
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) =>
            update({ symbol: { ...record.symbol, text: e.target.value } })
          }
        />
      )}
      <button
        type="button"
        id="event-insert"
        className="notator-btn rounded border-notator-accent bg-notator-accent/10 px-3 py-1 text-notator-accent disabled:opacity-40"
        disabled={
          !!error ||
          (record.kind === "note" && record.length > LAST_TICK - tick)
        }
        onClick={() => onEdit({ kind: "insert", fileTick: tick, record })}
      >
        Add
      </button>
    </div>
  );
}
