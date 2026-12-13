"use client";

/** Song settings stored in the file: time signature, cycle, click, locators. */

import { useState } from "react";
import { formatNotatorPos, METER_GROUPS, meterWarning, parseNotatorPos } from "@/lib/notator/format";
import type { SignatureChange, Transport } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface SongSettingsDialogProps {
  timeSignature: [number, number];
  transport: Transport;
  ticksPerMeasure: number;
  signatures?: SignatureChange[];
  fileTickScale?: number;
  previewMeter?: (n: number, d: number) => SignatureChange[] | null;
  onApply: (timeSignature: [number, number], transport: Transport, barTicks: number) => void;
  onClose: () => void;
}

export function SongSettingsDialog({
  timeSignature,
  transport,
  ticksPerMeasure: originalBar,
  signatures: originalMeters,
  previewMeter,
  fileTickScale = 1,
  onApply,
  onClose,
}: SongSettingsDialogProps) {
  const [num, setNum] = useState(timeSignature[0]);
  const [den, setDen] = useState(timeSignature[1]);
  const [t, setT] = useState(transport);
  const [preview, setPreview] = useState<SignatureChange[] | null>(null);
  const signatures = preview ?? originalMeters;
  const ticksPerMeasure = preview?.[0]?.barTicks ?? originalBar;
  const initial = (tick: number) =>
    formatNotatorPos(tick, signatures, fileTickScale).compact;
  const [left, setLeft] = useState(() => initial(transport.leftLocator));
  const [right, setRight] = useState(() => initial(transport.rightLocator));
  const leftTick = parseNotatorPos(left, signatures, fileTickScale);
  const rightTick = parseNotatorPos(right, signatures, fileTickScale);
  const changeMeter = (n: number, d: number) => {
    setNum(n);
    setDen(d);
    if (!Number.isInteger(n) || n < 1 || n > 99) return;
    const original = n === timeSignature[0] && d === timeSignature[1];
    const next = original ? originalMeters : previewMeter?.(n, d);
    if (!next?.length) return;
    // Preserve the musical instant, including 1/1536 half ticks.
    // Leave incomplete text intact so the user can finish editing it.
    if (leftTick !== null) setLeft(formatNotatorPos(leftTick, next, fileTickScale).compact);
    if (rightTick !== null) setRight(formatNotatorPos(rightTick, next, fileTickScale).compact);
    setPreview(original ? null : next);
  };
  const error =
    leftTick === null || rightTick === null
      ? "Enter a bar number or a valid bar.beat.16th.tick position."
      : leftTick >= rightTick
        ? "The right locator must come after the left."
        : null;
  const maxCountTicks = 0x7fff / fileTickScale;
  const [countBars, setCountBars] = useState<string | undefined>();
  const defaultCount = preview ? ticksPerMeasure : t.countInTicks;
  const countInTicks = Math.min(maxCountTicks, countBars === undefined
    ? defaultCount
    : Math.round(Math.max(0, Number(countBars)) * ticksPerMeasure * fileTickScale) / fileTickScale);
  const warning = Number.isInteger(num) && num >= 1 && num <= 99
    ? meterWarning(originalMeters, preview, num, den) : "";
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

  const locator = (which: "left" | "right") => {
    const isLeft = which === "left";
    return (
      <label className="flex items-center justify-between py-1">
        <span className="text-notator-text-dim">
          {isLeft ? "LEFT" : "RIGHT"} LOCATOR
        </span>
        <input
          className={input + " min-w-32"}
          id={`song-setting-${which}Locator`}
          value={isLeft ? left : right}
          aria-invalid={(isLeft ? leftTick : rightTick) === null}
          aria-describedby="locator-help"
          onChange={(e) => (isLeft ? setLeft : setRight)(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
    );
  };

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
            disabled={!!error || !Number.isInteger(num) || num < 1 || num > 99}
            onClick={() => {
              if (!error && leftTick !== null && rightTick !== null) {
                onApply([num, den], {
                  ...t,
                  countInTicks,
                  leftLocator: leftTick,
                  rightLocator: rightTick,
                }, ticksPerMeasure);
              }
            }}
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
              aria-label="Beats per bar"
              value={num || ""}
              onChange={(e) => changeMeter(Number(e.target.value), den)}
              onKeyDown={(e) => e.stopPropagation()}
              id="song-setting-numerator"
            />
            /
            <select
              className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-notator-text"
              aria-label="Meter denominator"
              value={den}
              onChange={(e) => changeMeter(num, Number(e.target.value))}
              id="song-setting-denominator"
            >
              {METER_GROUPS.map(({ label, values }) => (
                <optgroup key={label} label={label}>
                  {values.map(d => <option key={d} value={d}>{d}</option>)}
                </optgroup>
              ))}
            </select>
          </span>
        </label>
        {warning && <p role="alert" className="py-2 text-xs text-notator-red">{warning}</p>}
        {check("CYCLE", "cycle")}
        {locator("left")}
        {locator("right")}
        <p
          id="locator-help"
          aria-live="polite"
          className={`py-1 text-xs ${error ? "text-notator-red" : "text-notator-text-dim"}`}
        >
          {error ??
            (preview ? "Locator times are unchanged. Bar numbers reflect the new meter."
                     : "Bar.beat.16th.tick in the current meter. The right locator is exclusive.")}
        </p>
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
        <label className="flex items-center justify-between py-1">
          <span className="text-notator-text-dim">COUNT-IN (BARS)</span>
          <input
            type="number"
            className={input}
            min={0}
            max={maxCountTicks / ticksPerMeasure}
            step="any"
            value={countBars ?? Number((countInTicks / ticksPerMeasure).toFixed(4))}
            onChange={(e) => setCountBars(e.target.value)}
            onBlur={() => {
              if (countBars !== undefined) setCountBars(String(Number((countInTicks / ticksPerMeasure).toFixed(7))));
            }}
            onKeyDown={(e) => e.stopPropagation()}
            id="song-setting-countInTicks"
          />
        </label>
        {port("MIDI CLOCK OUTPUT", "clockPort")}
      </div>
    </NativeDialog>
  );
}
