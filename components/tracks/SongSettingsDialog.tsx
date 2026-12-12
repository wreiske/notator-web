"use client";

/** Song settings stored in the file: time signature, cycle, click, locators. */

import { useState } from "react";
import type { Transport } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface SongSettingsDialogProps {
  timeSignature: [number, number];
  transport: Transport;
  ticksPerMeasure: number;
  onApply: (timeSignature: [number, number], transport: Transport) => void;
  onClose: () => void;
}

export function SongSettingsDialog({
  timeSignature,
  transport,
  ticksPerMeasure,
  onApply,
  onClose,
}: SongSettingsDialogProps) {
  const [num, setNum] = useState(timeSignature[0]);
  const [den, setDen] = useState(timeSignature[1]);
  const [t, setT] = useState(transport);
  const bar = (tick: number) => Math.floor(tick / ticksPerMeasure) + 1;
  const input =
    "w-16 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-right tabular-nums text-notator-text";

  const timing = t.midiTiming;
  const port = (label: string, key: "clockPort" | "port") =>
    timing && (
      <label className="flex items-center justify-between gap-3 py-1.5">
        <span className="text-notator-text-dim">{label}</span>
        <select
          className="min-w-24 rounded border border-notator-border bg-notator-bg px-2 py-1 text-notator-text"
          value={timing[key]}
          onChange={(e) =>
            setT({
              ...t,
              midiTiming: { ...timing, [key]: Number(e.target.value) },
            })
          }
        >
          {Array.from("ABCDEF", (letter, index) => (
            <option key={letter} value={index}>
              Port {letter}
            </option>
          ))}
        </select>
      </label>
    );

  const check = (
    label: string,
    key: "cycle" | "autodrop" | "playClick" | "midiClick",
  ) => (
    <label className="flex cursor-pointer items-center justify-between py-1.5">
      <span className="text-notator-text-dim">{label}</span>
      <input
        type="checkbox"
        checked={t[key]}
        onChange={(e) => setT({ ...t, [key]: e.target.checked })}
        id={`song-setting-${key}`}
      />
    </label>
  );

  const bars = (
    label: string,
    key: "leftLocator" | "rightLocator" | "countInTicks",
    base: number,
  ) => (
    <label className="flex items-center justify-between py-1">
      <span className="text-notator-text-dim">{label}</span>
      <input
        type="number"
        className={input}
        min={base}
        max={1300}
        value={base === 0 ? Math.floor(t[key] / ticksPerMeasure) : bar(t[key])}
        onChange={(e) =>
          setT({
            ...t,
            [key]: Math.max(0, Number(e.target.value) - base) * ticksPerMeasure,
          })
        }
        onKeyDown={(e) => e.stopPropagation()}
        id={`song-setting-${key}`}
      />
    </label>
  );

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Song Settings"
      widthClass="w-[380px]"
      bodyClassName="px-4 py-3"
      id="song-settings-dialog"
      footer={
        <>
          <button
            type="button"
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
            id="song-settings-apply"
            onClick={() =>
              onApply([Math.max(1, Math.min(99, num)), den], {
                ...t,
                rightLocator: Math.max(
                  t.rightLocator,
                  t.leftLocator + ticksPerMeasure,
                ),
              })
            }
          >
            Apply
          </button>
        </>
      }
    >
      <div className="divide-y divide-notator-border/30">
        <label className="flex items-center justify-between py-1.5">
          <span className="text-notator-text-dim">SIGNATURE</span>
          <span className="flex items-center gap-1">
            <input
              type="number"
              className="w-12 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-right tabular-nums text-notator-text"
              min={1}
              max={99}
              value={num}
              onChange={(e) => setNum(Number(e.target.value))}
              onKeyDown={(e) => e.stopPropagation()}
              id="song-setting-numerator"
            />
            /
            <select
              className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-notator-text"
              value={den}
              onChange={(e) => setDen(Number(e.target.value))}
              id="song-setting-denominator"
            >
              {[2, 4, 8, 16].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </span>
        </label>
        {check("CYCLE", "cycle")}
        {bars("LEFT LOCATOR (BAR)", "leftLocator", 1)}
        {bars("RIGHT LOCATOR (BAR)", "rightLocator", 1)}
        {check("AUTODROP", "autodrop")}
        {check("PLAY CLICK", "playClick")}
        {check("MIDI CLICK", "midiClick")}
        {timing && t.midiClick && (
          <div className="pb-3">
            {port("CLICK OUTPUT", "port")}
            <div className="grid grid-cols-3 gap-2">
              {(["channel", "note", "velocity"] as const).map((key) => {
                const offset = key === "channel" ? 1 : 0;
                const max = offset ? 16 : 127;
                return (
                  <label
                    key={key}
                    className="flex flex-col gap-1 pt-1 capitalize text-notator-text-dim"
                  >
                    {key}
                    <input
                      type="number"
                      min={offset}
                      max={max}
                      className={input + " w-full"}
                      value={timing[key] + offset}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        setT({
                          ...t,
                          midiTiming: {
                            ...timing,
                            [key]:
                              Math.min(
                                max,
                                Math.max(
                                  offset,
                                  Math.trunc(Number(e.target.value)),
                                ),
                              ) - offset,
                          },
                        })
                      }
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}
        {bars("COUNT-IN (BARS)", "countInTicks", 0)}
        {port("MIDI CLOCK OUTPUT", "clockPort")}
      </div>
    </NativeDialog>
  );
}
